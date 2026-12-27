/**
 * 会话连接器的公共部分。
 *
 * 会话连接器把一家厂商的实时语音接口包成 contract 里的 VoiceSession（host/core/contract.mjs 的“语音前台”一节）。
 * 一个协议族一个文件（host/voice/connectors/<协议族>.mjs），导出
 *
 *   export async function connect({ profile, credentials, instructions, language, voice, textOnly?, signal, WebSocketImpl, url?, debug? })
 *     → VoiceSession（连接建立、会话配置被服务器接受之后才返回；失败抛 voiceError）
 *
 *   profile        VoiceProfile（已剥掉下划线字段）
 *   credentials    { name, baseUrl, apiKey, keySource, secrets }   secrets 是清洗报错用的全部已知密钥，只在内存里
 *   textOnly       只要文字、不生成声音（档案 capabilities.textOnly 为 true 的才会给）
 *   url            可选：直接给 WebSocket 地址（命令行的 --url，指向假服务器），优先于档案和 provider 推出的地址
 *   debug          可选：(direction: 'in'|'out', message: Object) => void   原始消息的旁路（音频字段已换成字节数），给命令行看
 *
 * 这里放各协议族共用的东西（连接用的 WebSocket 在 ./socket.mjs）：
 *   VoiceEmitter       VoiceSession.on / emit 的实现；一个监听器抛错不影响别的监听器。EarlyEmitter 另外把没人听时的先存着
 *   Timers             一个会话的钟和计时器，收尾时一起清
 *   voiceError         带 code 的错误：VOICE_CONFIG / VOICE_AUTH / VOICE_CONNECT / VOICE_PROTOCOL
 *   failureCode        出的错是哪一种，归成界面认得的代号；codesIn 找出回应里写着的代号；troubleOf 是换成本机听写时说的哪种毛病
 *   errorBody          报错的正文：只等一小会儿，只收一点
 *   FRONT_TOOL_SPECS   语音前台交给模型的三个函数（delegation 为 'tool' 的连接器照此声明）
 *   pcmToBase64 / base64ToPcm / pcmMs / mostChars
 */
import { failureOf } from '../../models/connectors/base.mjs'

// ───────────────────────── 事件 ─────────────────────────

/**
 * VoiceSession 的事件发射器。
 *   on(type, listener) → off()      同一个函数注册两次就会被调两次，各自的 off 只取消自己那一次
 *   emit(type, payload) → boolean   有没有监听器；一个监听器抛错不影响别的监听器，错误交给 onListenerError
 */
export class VoiceEmitter {
  #listeners = new Map()
  #onListenerError

  /** @param {{ onListenerError?: (err: unknown, type: string) => void }} [options] */
  constructor({ onListenerError } = {}) {
    this.#onListenerError = onListenerError || ((err, type) => {
      console.error(`[voice] '${type}' 事件的监听器出错：`, err)
    })
  }

  on(type, listener) {
    if (typeof listener !== 'function') throw new TypeError(`on('${type}') 需要一个函数`)
    let set = this.#listeners.get(type)
    if (!set) this.#listeners.set(type, (set = new Set()))
    const entry = { listener }
    set.add(entry)
    return () => { set.delete(entry) }
  }

  emit(type, payload) {
    const set = this.#listeners.get(type)
    if (!set || set.size === 0) return false
    for (const entry of [...set]) {
      try {
        entry.listener(payload)
      } catch (err) {
        try { this.#onListenerError(err, type) } catch {}
      }
    }
    return true
  }

  listenerCount(type) {
    return this.#listeners.get(type)?.size ?? 0
  }
}

/** 连接建好之后、调用方挂上监听器之前出的事件先存着；connect 返回之前叫一声 release，下一轮事件循环按先后补发。 */
export class EarlyEmitter extends VoiceEmitter {
  #held = []

  emit(type, payload) {
    if (!this.#held) return super.emit(type, payload)
    this.#held.push([type, payload])
    return false
  }

  release() {
    setImmediate(() => {
      while (this.#held.length) super.emit(...this.#held.shift())
      this.#held = null
    })
  }
}

// ───────────────────────── 计时 ─────────────────────────

/** 真的钟。计时器不拖着进程不退。 */
const REAL_CLOCK = Object.freeze({
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const t = setTimeout(fn, ms)
    t.unref?.()
    return t
  },
  clearTimeout: (t) => clearTimeout(t),
})

/** 一个会话的钟和计时器：收尾时一起清。clock 测试时换成假的。 */
export class Timers {
  #clock
  #waiting = new Set()

  constructor(clock) { this.#clock = clock ?? REAL_CLOCK }

  now() { return this.#clock.now() }

  after(ms, fn) {
    const h = this.#clock.setTimeout(() => {
      this.#waiting.delete(h)
      fn()
    }, Math.max(0, ms))
    this.#waiting.add(h)
    return h
  }

  cancel(h) {
    if (h == null) return
    this.#clock.clearTimeout(h)
    this.#waiting.delete(h)
  }

  clear() {
    for (const h of this.#waiting) this.#clock.clearTimeout(h)
    this.#waiting.clear()
  }
}

// ───────────────────────── 错误 ─────────────────────────

/**
 * 带 code 的错误，contract 约定的四种。message 必须已经不含密钥（openSocket 和各连接器负责清洗）。
 * extra 浅合并到错误对象上（例如 status、reason、retryable、aborted）；extra.cause 作为 Error 的 cause。
 *
 *   VOICE_CONFIG    档案、参数、协议族文件、没配密钥（此时 reason: 'no_key'）
 *   VOICE_AUTH      密钥被拒（握手 401/403，或服务器在会话里报鉴权错误）
 *   VOICE_CONNECT   网络、地址、超时、限流、服务器主动断开
 *   VOICE_PROTOCOL  服务器的消息和协议对不上、配置没被接受
 */
export function voiceError(code, message, extra = {}) {
  const { cause, ...rest } = extra || {}
  const err = new Error(String(message), cause !== undefined ? { cause } : undefined)
  err.name = rest.aborted ? 'AbortError' : 'VoiceError'
  err.code = code
  Object.assign(err, rest)
  return err
}

const CODE_KEYS = new Set(['code', 'type', 'status', 'title', 'category', 'err_code', 'error_code'])
/** 报错里写着的代号，各家放的地方不一样：有的只写在 type 里。said 是解析好的，或者还是一段字。抛错、发 error 事件都带上，叫 codes。 */
export function codesIn(said) {
  const found = []
  const walk = (v, key, depth) => {
    if (v && typeof v === 'object') {
      if (depth < 4) for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? key : k, depth + 1)
    } else if (v != null && CODE_KEYS.has(key)) found.push(String(v))
  }
  try { walk(typeof said === 'string' ? JSON.parse(said) : said, '', 0) } catch { /* 不是 JSON */ }
  return found
}

/** 有的服务状态码早就回了，正文迟迟不结束。 */
const ERROR_BODY_MS = 500
const ERROR_BODY_BYTES = 8192
/** 报错的正文。状态码已经到手，正文只为认出代号、写进日志：等不到、收不完的，有多少算多少。 */
export async function errorBody(stream) {
  if (!stream) return ''
  const reader = stream.getReader()
  const stop = () => reader.cancel().catch(() => {}) // 正等着的那次 read 会回 done
  const late = setTimeout(stop, ERROR_BODY_MS)
  const chunks = []
  try {
    for (let size = 0; size < ERROR_BODY_BYTES;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
    }
  } catch { /* 断在半路 */ }
  clearTimeout(late)
  void stop()
  return Buffer.concat(chunks).toString('utf8', 0, ERROR_BODY_BYTES)
}

/**
 * 这一家为什么不行，归成 docs/dev/product-contract.md 第 4 节的代号；说不清的是 null。
 * @param {Object} [own]   档案的 session.errors，先认它：这一家自己的代号、状态码是哪一种，'*' 是没列的都算什么
 */
export function failureCode(err, own = {}) {
  if (err?.code === 'VOICE_CONFIG' && err.reason === 'no_key') return 'no_key'
  const said = (err?.codes ?? []).filter((c) => !/^[1-5]\d\d$/.test(c)) // 正文里抄了一遍的状态码不算
  const mine = [...said, String(err?.status), err?.code, '*'].find((c) => own[c])
  return own[mine] ?? failureOf(err) ?? (err?.code === 'VOICE_AUTH' ? 'bad_key' : null)
}

/** 换成本机听写时说的那几种毛病（source 事件的 why，字幕照它写）里，由代号定的。 */
const TROUBLE_OF = Object.freeze({
  bad_key: 'auth', no_money: 'billing', region: 'region', no_access: 'model', no_model: 'model', busy: 'busy', slow: 'slow', certificate: 'certificate', down: 'down',
})
/** 代号 → 是哪种毛病；没列的都算连不上。 */
export const troubleOf = (code) => TROUBLE_OF[code] ?? 'unreachable'

// ───────────────────────── 语音前台的三个函数 ─────────────────────────

/**
 * 语音前台交给模型的三个函数。与厂商无关的形态：{ name, description, parameters }，
 * parameters 是 JSON Schema（只用各家都认的那一小部分：type、properties、required、enum、description）。
 * 各连接器自己换成厂商的写法（例如 OpenAI Realtime 的 { type: 'function', name, description, parameters }）。
 */
export const FRONT_TOOL_SPECS = Object.freeze([
  Object.freeze({
    name: 'delegate',
    description:
      'Hand the request to the computer: call this for anything that has to be done on the computer, or any question that needs a look at the screen to answer, and write what the user wants as one complete sentence. '
      + '凡是要在电脑上做的事、或者要看屏幕才能回答的问题，都调用它，并把用户的意思写成完整的一句话。',
    parameters: Object.freeze({
      type: 'object',
      properties: {
        request: {
          type: 'string',
          description:
            "What the user wants, as one complete, self-contained sentence in the user's language (resolve 'this', 'that', 'it' from the conversation). "
            + '用用户的语言把用户想要的写成完整、能独立看懂的一句话（把“这个”“那个”换成对话里指的东西）。',
        },
        mode: {
          type: 'string',
          enum: ['act', 'guide'],
          description:
            'act (default): do it on the computer. guide: only show the user where and how, without doing it. '
            + 'act（缺省）：直接在电脑上做；guide：只指给用户看在哪里、怎么做，不动手。',
        },
      },
      required: ['request'],
    }),
  }),
  Object.freeze({
    name: 'stop',
    description:
      'Stop what the computer is doing right now; call this as soon as the user asks to stop, wait or leave it. '
      + '用户要停下、别动、先等等时，马上调用它，停下电脑上正在做的事。',
    parameters: Object.freeze({ type: 'object', properties: {} }),
  }),
  Object.freeze({
    name: 'end_conversation',
    description:
      'End this voice conversation when the user says they are done or says goodbye. '
      + '用户表示聊完了、说再见时调用它，结束这次语音对话。',
    parameters: Object.freeze({ type: 'object', properties: {} }),
  }),
])

/**
 * 三个函数在线上叫什么。函数名不要在连接器里写死成字符串：有的厂商把某些名字当保留字
 * （实测 MOSS 把 delegate 当保留字，会话配置直接被拒），所以从 FRONT_TOOL_SPECS 取，允许按厂商改名。
 *
 *   const tools = frontTools({ delegate: 'hand_over' })   // 档案 session.quirks.toolNames
 *   tools.specs              [{ name: 线上的名字, description, parameters }]
 *   tools.fromWire('hand_over') → 'delegate'               不认识的名字返回 null
 *   tools.toWire('delegate')    → 'hand_over'
 *
 * @param {Record<string,string>} [rename]   语音前台的名字（delegate / stop / end_conversation）→ 线上的名字
 */
export function frontTools(rename = {}) {
  const toWire = new Map()
  const fromWire = new Map()
  const specs = FRONT_TOOL_SPECS.map((spec) => {
    const wire = typeof rename?.[spec.name] === 'string' && rename[spec.name] ? rename[spec.name] : spec.name
    if (fromWire.has(wire)) throw voiceError('VOICE_CONFIG', `函数改名后重名：${wire}`)
    toWire.set(spec.name, wire)
    fromWire.set(wire, spec.name)
    return { name: wire, description: spec.description, parameters: structuredClone(spec.parameters) }
  })
  return {
    specs,
    toWire: (name) => toWire.get(name) ?? null,
    fromWire: (wire) => fromWire.get(wire) ?? null,
  }
}

// ───────────────────────── PCM ─────────────────────────

/** PCM16 字节 → base64。 */
export function pcmToBase64(buf) {
  if (typeof buf === 'string') return buf
  return Buffer.from(buf.buffer ? Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength) : buf).toString('base64')
}

/** base64 → PCM16 字节（Buffer）。 */
export function base64ToPcm(str) {
  return Buffer.from(String(str ?? ''), 'base64')
}

/** PCM16 单声道的字节数 → 毫秒。 */
export function pcmMs(bytes, rate) {
  return rate > 0 ? Math.round((bytes / 2 / rate) * 1000) : 0
}

/** 这么长的声音里最多说得出多少字：说得最快的英文，连空格一秒也不到 30 个，再留一小段话的余量。多过这个的不是他说的。 */
export const mostChars = (seconds) => 200 + 40 * seconds

/** 毫秒 → PCM16 单声道的字节数（取偶数）。 */
export function pcmBytes(ms, rate) {
  return Math.max(0, Math.round((ms * rate) / 1000)) * 2
}

/** 给 debug 旁路用：把消息里的大段 base64 音频换成字节数（不改原对象）。 */
export function summarizeForDebug(message) {
  return JSON.parse(JSON.stringify(message, (key, value) => (
    typeof value === 'string' && value.length > 200 && /^[A-Za-z0-9+/=]+$/.test(value.slice(0, 200))
      ? `<base64 ${Math.floor((value.length * 3) / 4)} bytes>`
      : value
  )))
}
