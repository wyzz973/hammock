/**
 * gemini-live 协议族：Google Gemini Live API 的经典接口 BidiGenerateContent（WebSocket），模型 gemini-live-1。
 *
 * ⚠ 未经真实接口验证：手头没有 Gemini 的密钥。按官方文档实现（2026-12-21 读取；ai.google.dev 的页面现在跳到 aistudio.google.com/docs）：
 *   WebSocket 参考   https://aistudio.google.com/api-reference/live
 *   函数参考         https://aistudio.google.com/api-reference/generate-content （FunctionDeclaration.behavior、FunctionResponse.willContinue / scheduling）
 *   入门（裸 WebSocket） https://aistudio.google.com/docs/live-api/get-started-websocket
 *   工具             https://aistudio.google.com/docs/live-api/tools
 *   会话管理         https://aistudio.google.com/docs/live-api/session-management
 *   能力             https://aistudio.google.com/docs/live-api/capabilities
 *
 * 线上的形态：
 *   wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=<密钥>
 *   第一条（也只有第一条）是 { setup }：model 写成 models/<模型>、generationConfig（只要 AUDIO；speechConfig 的音色和 languageCode）、
 *   systemInstruction（语音前台写的说明，原样）、tools（三个函数，NON_BLOCKING）、inputAudioTranscription / outputAudioTranscription
 *   （都开）、sessionResumption（续接用）、contextWindowCompression（滑动窗口；不开的话纯音频会话 15 分钟就被结束）。
 *   收到 setupComplete 之后 connect 才返回。上行 realtimeInput.audio（audio/pcm;rate=16000），下行 serverContent：
 *   modelTurn.parts[].inlineData 是它的声音（24 kHz），inputTranscription / outputTranscription 是两边的转写，
 *   interrupted（用户开口打断了它：还没放的声音作废）、generationComplete（生成完了）、turnComplete（这一轮结束）。
 *
 * 对上层（contract 的 VoiceSession）的映射：
 *   'agent_speech' / 'agent_audio' / 'agent_text'：一轮 modelTurn 一个 itemId；generationComplete（或被打断、turnComplete）时停、定稿。
 *   'interrupted'：serverContent.interrupted 原样转上去，带被打断那一轮的 itemId。
 *   'user_speech'：服务器的 voiceActivity（发的话）为准；没有时，模型闲着时出现用户的转写算开口，
 *     模型正在说时出现的转写先不算（可能是迟到的转写，回合制的上层会因为 user_speech start 清掉它的声音），等 interrupted 再算；
 *     模型开始回应（或 voiceActivity 结束、转写停了 userHangoverMs）算说完。
 *   'user_text'：inputTranscription 是增量，拼起来；interimInputTranscription 是临时的，替换上一段临时文字。
 *     定稿（final）和 'user_turn' 在模型这一轮结束（turnComplete）、被下一句打断、或者模型一直没回应时发：
 *     addressed 为 true 表示模型对这一句有了回应（出声、出字或调用函数），为 false 表示它没有回应（proactive audio 让它可以不理）。
 *   函数调用（非阻塞）：toolCall 里的 delegate → 'delegate'（turnId 是模型这一轮在回应的那一句；回合制，对得上），
 *     stop → 'stop'，end_conversation → 'end'。stop / end_conversation 由连接器马上回 { ok: true }（SILENT，不另外出声）。
 *   resolve(id)：accepted → FunctionResponse { status: 'accepted' }，willContinue true（同一个调用之后还会回）、SILENT；
 *     rejected → { status: 'rejected', message }，willContinue false（调用结束）、WHEN_IDLE（让它说出来）。
 *   say()：同一个 delegate 调用的后续回复 { say: text }，willContinue true，scheduling WHEN_IDLE（它说完手上这句再说，不抢话）；
 *   note()：{ note: text }，willContinue true，SILENT。文档：willContinue 把一个非阻塞的函数调用变成“生成器”，可以回很多次。
 *     回的是最近一个还开着的 delegate 调用。一个开着的都没有时（例如事情是打字交给会话的，
 *     或续接之后）退到 clientContent：say 写成一条 user 文字并 turnComplete（让它回应；它正在说时等这一轮结束再发，免得打断），
 *     note 在它闲着时写成 turnComplete: false 的 user 文字（文档推荐的“追加背景、不触发回应”的写法；clientContent 会打断正在生成的话，
 *     所以它在说时先攒着，这一轮结束再发）。这时它看到的是“用户说的话”。
 *   interrupt()：空操作。经典接口没有截断（服务器只把已经发给客户端的内容记进历史，不知道放到哪儿了）；打断由服务器的语音活动检测做。
 *   setMuted(true)：发 audioStreamEnd（文档：麦克风关了时发，冲掉缓存的音频），静音期间不上送；没有显式的静音事件。
 *   上行音频停了超过 streamPauseMs（例如没有回声消除、它说话时上层暂停送麦克风）也发一次 audioStreamEnd。
 *
 * 连接寿命和续接：
 *   服务器 120 秒收不到客户端消息就以 1008 关掉（ping/pong 不算），所以 keepaliveIdleMs 没发过东西就发 100 毫秒的静音（按音频计费）。
 *   一条连接大约 60 分钟，快到时服务器发 goAway { timeLeft }：等它不在说话、手上有 resumable 的续接句柄时
 *   （最晚 timeLeft 前几秒），悄悄开一条新连接，setup 里带 sessionResumption.handle，收到 setupComplete 后换过去、关旧的。
 *   上层看到的还是同一个 VoiceSession。续接之后旧连接上还开着的 delegate 调用不再回（文档没说续接后调用还在不在），
 *   后续的 say / note 走 clientContent。没有句柄或续接失败：'error'（fatal，reason limit）然后 'close'。
 *   gemini-live-1 的 transparent 续接会被拒，不用；句柄在没有连接时 1 小时内有效。
 */
import {
  EarlyEmitter, Timers, voiceError, codesIn, pcmToBase64, base64ToPcm, summarizeForDebug, FRONT_TOOL_SPECS, pcmBytes,
} from './base.mjs'
import { openSocket, dialOf } from './socket.mjs'
import { redactSecrets } from '../../models/providers.mjs'

const GEMINI_LIVE_PATH = '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

export const DEFAULT_TIMING = Object.freeze({
  userHangoverMs: 1500,      // 用户的转写停了这么久、模型也没回应，算这一句说完
  lateTranscriptMs: 800,     // 它开口后这么久以内到的用户转写，没有打断的话算上一句迟到的尾巴
  turnReactionMs: 2500,      // 说完之后再等这么久，模型还没回应就报 addressed false
  keepaliveIdleMs: 45000,    // 这么久没发过任何客户端消息就发一段静音（服务器 120 秒超时）
  keepaliveCheckMs: 5000,
  streamPauseMs: 1000,       // 上行音频停了这么久就发 audioStreamEnd
  goAwaySafetyMs: 3000,      // goAway 之后最晚在 timeLeft 前这么久换连接
  setupTimeoutMs: 15000,
  reconnectTimeoutMs: 10000,
})

/** 语音前台给的语言 → Gemini 的 BCP-47（中文只认 zh-Hans / zh-Hant）。 */
export function mapLanguage(language) {
  const l = String(language || '').trim()
  if (!l) return undefined
  if (/^(zh(-cn|-sg|-hans.*)?|cmn(-.*)?)$/i.test(l)) return 'zh-Hans'
  if (/^zh-(tw|hk|mo|hant.*)$/i.test(l)) return 'zh-Hant'
  return l
}

/** google.protobuf.Duration 的 JSON（"57.5s"）或 { seconds, nanos } → 毫秒。 */
export function parseDuration(v) {
  if (v == null) return null
  if (typeof v === 'number') return v * 1000
  if (typeof v === 'string') {
    const m = /^(-?\d+(?:\.\d+)?)s$/.exec(v.trim())
    return m ? Math.round(Number(m[1]) * 1000) : null
  }
  if (typeof v === 'object') return Math.round((Number(v.seconds) || 0) * 1000 + (Number(v.nanos) || 0) / 1e6)
  return null
}

/** 三个函数的声明（非阻塞：它可以边等边说）。没有参数的函数不带 parameters。 */
export function functionDeclarations() {
  return FRONT_TOOL_SPECS.map((t) => {
    const d = { name: t.name, description: t.description, behavior: 'NON_BLOCKING' }
    if (Object.keys(t.parameters?.properties || {}).length) d.parametersJsonSchema = JSON.parse(JSON.stringify(t.parameters))
    return d
  })
}

/** setup 消息。handle 给了就是续接。 */
function buildSetup({ profile, instructions, voice, language, handle }) {
  const generationConfig = { responseModalities: ['AUDIO'] }
  const speechConfig = {}
  if (voice) {
    speechConfig.voiceConfig = /^voice(key)?_/.test(voice) ? { voice } : { prebuiltVoiceConfig: { voiceName: voice } }
  }
  const lang = mapLanguage(language)
  if (lang) speechConfig.languageCode = lang
  if (Object.keys(speechConfig).length) generationConfig.speechConfig = speechConfig
  const setup = {
    model: String(profile.model).startsWith('models/') ? profile.model : `models/${profile.model}`,
    generationConfig,
  }
  if (instructions) setup.systemInstruction = { parts: [{ text: instructions }] }
  setup.tools = [{ functionDeclarations: functionDeclarations() }]
  setup.inputAudioTranscription = {}
  setup.outputAudioTranscription = {}
  setup.sessionResumption = handle ? { handle } : {}
  // 每说一轮，前面的都重新算一遍钱；不写明的话要攒到上下文的八成才压。两个数字没拿真的试过
  setup.contextWindowCompression = { triggerTokens: 12000, slidingWindow: { targetTokens: 4000 } }
  return { setup }
}

/** 连接关闭码 → { code（VOICE_*）, reason（'close' 事件的 reason）, text, codes?（它在 HTTP 那边的代号） }。 */
export function describeClose(code, reasonText = '') {
  const r = String(reasonText || '')
  if (code === 1000) return { code: 'VOICE_CONNECT', reason: 'remote', text: '服务器结束了会话' }
  if (code === 1008) {
    if (/inactiv/i.test(r)) return { code: 'VOICE_CONNECT', reason: 'idle', text: '120 秒没有客户端消息，服务器关掉了会话' }
    if (/api[ _-]?key|permission|unauth|credential|forbidden|expired/i.test(r)) return { code: 'VOICE_AUTH', reason: 'error', text: '密钥被拒绝' }
    return { code: 'VOICE_CONNECT', reason: 'error', text: '服务器按策略关掉了会话' }
  }
  if (code === 1007) return { code: 'VOICE_PROTOCOL', reason: 'error', text: '服务器说消息格式或参数不对' }
  if (code === 1011) {
    // 先认额度：“You exceeded your current quota”里也有 exceed
    if (/resource|quota|(?<![a-z])rate(?![a-z])/i.test(r)) return { code: 'VOICE_CONNECT', codes: ['RESOURCE_EXHAUSTED'], reason: 'error', text: '被限流或额度用完' }
    if (/deadline|duration|maximum|exceed/i.test(r)) return { code: 'VOICE_CONNECT', reason: 'limit', text: '会话到了时长上限' }
    return { code: 'VOICE_CONNECT', reason: 'dropped', text: '服务器内部出错' }
  }
  return { code: 'VOICE_CONNECT', reason: 'dropped', text: '连接意外断开' }
}

class GeminiLiveSession {
  #profile
  #credentials
  #instructions
  #voice
  #language
  #debug
  #T
  #url
  #headers
  #WebSocketImpl
  #emitter = new EarlyEmitter()
  #channel = null
  #offs = []
  #timers
  #tag = Math.random().toString(36).slice(2, 6)
  #finished = false
  #closing = false
  #closePromise = null
  #muted = false
  #lastSendAt = 0
  #lastAudioAt = 0
  #streamEnded = true
  #keepaliveTimer = null
  #pauseTimer = null

  // 续接
  #handle = null
  #goAway = null
  #reconnecting = false
  reconnects = 0

  // 轮次
  #seq = { in: 0, out: 0 }
  #user = null          // { itemId, final, interim, announced, stopped, responded, timer, reactionTimer }
  #model = null         // { itemId, text, speaking, done, respondsTo, hadOutput, startWall }
  #overlap = []         // 它回应时冒出来的用户转写，等 interrupted 或 turnComplete 再决定归哪一句

  // 函数调用
  #calls = new Map()    // id → { id, name, open, resolved }
  #callOrder = []
  #deferred = []        // 等它这一轮结束再发的 clientContent

  constructor({ profile, credentials, instructions, voice, language, debug, clock, timing, url, headers, WebSocketImpl }) {
    this.#profile = profile
    this.#credentials = credentials
    this.#instructions = instructions
    this.#voice = voice
    this.#language = language
    this.#debug = typeof debug === 'function' ? debug : null
    this.#timers = new Timers(clock)
    this.#T = { ...DEFAULT_TIMING, ...(profile?.session?.quirks?.timing || {}), ...(timing || {}) }
    this.#url = url
    this.#headers = headers
    this.#WebSocketImpl = WebSocketImpl
    const audio = Object.freeze({ inputRate: profile.audio.inputRate, outputRate: profile.audio.outputRate })
    this.api = Object.freeze({
      profile,
      audio,
      appendAudio: (pcm) => this.appendAudio(pcm),
      setMuted: (muted) => this.setMuted(muted),
      say: (args) => this.say(args),
      note: (args) => this.note(args),
      resolve: (id, args) => this.resolve(id, args),
      interrupt: (args) => this.interrupt(args),
      close: (reason) => this.close(reason),
      on: (type, listener) => this.#emitter.on(type, listener),
    })
  }

  // ── 小工具 ──

  #secrets() {
    return this.#credentials?.secrets || [this.#credentials?.apiKey].filter(Boolean)
  }

  #redact(text) {
    return redactSecrets(String(text ?? ''), this.#secrets())
  }

  #send(msg, ch = this.#channel) {
    if (!ch || this.#finished) return false
    if (this.#debug) {
      try { this.#debug('out', summarizeForDebug(msg)) } catch {}
    }
    const ok = ch.sendJson(msg)
    if (ok && ch === this.#channel) this.#lastSendAt = this.#timers.now()
    return ok
  }

  #nextItem(kind) {
    this.#seq[kind] += 1
    return `${kind}-${this.#tag}-${this.#seq[kind]}`
  }

  // ── 连接 ──

  /**
   * 开一条连接、发 setup、等 setupComplete。成功返回 { ch, route }；失败抛 voiceError（连接已关）。
   * 监听器从头挂到尾（中途摘掉再挂会漏消息）：setupComplete 之前在这里处理，之后的消息先存进 route.pending，
   * 等 #attach 把 route.sink 接上再按顺序交给会话。
   */
  async #openOne({ signal, handle, timeoutMs }) {
    const ch = await openSocket({ url: this.#url, headers: this.#headers, WebSocketImpl: this.#WebSocketImpl, signal, secrets: this.#secrets() })
    const route = { completed: false, pending: [], sink: null, closeSink: null, errorSink: null, closed: null, offs: [] }
    let settle
    const done = new Promise((resolve, reject) => { settle = { resolve, reject } })
    route.offs.push(ch.onJson((msg) => {
      if (route.completed) {
        if (route.sink) route.sink(msg)
        else route.pending.push(msg)
        return
      }
      if (this.#debug) {
        try { this.#debug('in', summarizeForDebug(msg)) } catch {}
      }
      if (msg?.setupComplete !== undefined) {
        route.completed = true
        settle.resolve()
      } else if (msg?.error) {
        const e = msg.error
        const text = this.#redact(`${e.status || e.code || ''} ${e.message || ''}`.trim()).slice(0, 300)
        settle.reject(voiceError(/permission|unauth|api.?key/i.test(text) ? 'VOICE_AUTH' : 'VOICE_PROTOCOL', `Gemini Live 拒绝了会话配置：${text}`, { codes: codesIn(e) }))
      }
    }))
    route.offs.push(ch.onClose((info) => {
      if (route.completed) {
        if (route.closeSink) route.closeSink(info)
        else route.closed = info
        return
      }
      const d = describeClose(info?.code, info?.reason)
      const why = info?.reason ? `：${this.#redact(info.reason).slice(0, 200)}` : ''
      settle.reject(voiceError(d.code === 'VOICE_AUTH' ? 'VOICE_AUTH' : info?.code === 1007 ? 'VOICE_PROTOCOL' : 'VOICE_CONNECT',
        `Gemini Live 在会话配置完成之前关了连接（关闭码 ${info?.code}${why}）`, { codes: d.codes, closeCode: info?.code, retryable: info?.code !== 1007 && info?.code !== 1008 }))
    }))
    route.offs.push(ch.onError((err) => { if (route.completed) route.errorSink?.(err) }))
    const timer = this.#timers.after(timeoutMs, () => settle.reject(voiceError('VOICE_CONNECT', `Gemini Live：${Math.round(timeoutMs / 1000)} 秒内没有收到 setupComplete`, { retryable: true })))
    const onAbort = () => settle.reject(voiceError('VOICE_CONNECT', 'Gemini Live：连接被取消', { aborted: true }))
    signal?.addEventListener('abort', onAbort, { once: true })
    this.#send(buildSetup({ profile: this.#profile, instructions: this.#instructions, voice: this.#voice, language: this.#language, handle }), ch)
    try {
      await done
    } catch (err) {
      for (const off of route.offs) off()
      try { ch.terminate?.() } catch {}
      throw err
    } finally {
      this.#timers.cancel(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    return { ch, route }
  }

  /** 让这条连接成为当前连接，把存着的消息交给会话。 */
  #attach(ch, route) {
    for (const off of this.#offs.splice(0)) off()
    this.#channel = ch
    this.#offs = route.offs
    this.#lastSendAt = this.#timers.now()
    route.sink = (msg) => { if (ch === this.#channel) this.#onMessage(msg) }
    route.closeSink = (info) => { if (ch === this.#channel) this.#onSocketClose(info) }
    route.errorSink = (err) => { if (ch === this.#channel) this.#onSocketError(err) }
    for (const msg of route.pending.splice(0)) route.sink(msg)
    if (route.closed) route.closeSink(route.closed)
  }

  async start({ signal }) {
    const { ch, route } = await this.#openOne({ signal, handle: null, timeoutMs: this.#T.setupTimeoutMs })
    this.#attach(ch, route)
    this.#armKeepalive()
    this.#emitter.release()
    return this.api
  }

  #armKeepalive() {
    this.#timers.cancel(this.#keepaliveTimer)
    this.#keepaliveTimer = this.#timers.after(this.#T.keepaliveCheckMs, () => {
      this.#keepaliveTimer = null
      if (this.#finished) return
      if (this.#timers.now() - this.#lastSendAt >= this.#T.keepaliveIdleMs && !this.#reconnecting) {
        // 保活：100 毫秒的静音（服务器 120 秒收不到客户端消息就关；ping/pong 不算）
        this.#send({ realtimeInput: { audio: { data: pcmToBase64(Buffer.alloc(pcmBytes(100, this.#profile.audio.inputRate))), mimeType: this.#mime() } } })
      }
      this.#armKeepalive()
    })
  }

  #mime() {
    return `audio/pcm;rate=${this.#profile.audio.inputRate}`
  }

  // ── 上层调用 ──

  appendAudio(pcm) {
    if (this.#finished || this.#closing || this.#muted || !pcm) return
    let buf = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm.buffer ? new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) : pcm)
    if (buf.length % 2) buf = buf.subarray(0, buf.length - 1)
    if (!buf.length) return
    this.#send({ realtimeInput: { audio: { data: pcmToBase64(buf), mimeType: this.#mime() } } })
    this.#streamEnded = false
    this.#timers.cancel(this.#pauseTimer)
    this.#pauseTimer = this.#timers.after(this.#T.streamPauseMs, () => {
      this.#pauseTimer = null
      this.#endStream()
    })
  }

  #endStream() {
    if (this.#streamEnded || this.#finished) return
    this.#streamEnded = true
    this.#send({ realtimeInput: { audioStreamEnd: true } })
  }

  setMuted(muted) {
    const m = Boolean(muted)
    if (m === this.#muted) return
    this.#muted = m
    if (m) {
      this.#timers.cancel(this.#pauseTimer)
      this.#pauseTimer = null
      this.#endStream()
    }
  }

  /** 最近一个还开着的 delegate 调用。 */
  #openCall() {
    return this.#callOrder.findLast((c) => c.name === 'delegate' && c.open) ?? null
  }

  #respond(call, response, { willContinue, scheduling }) {
    const fr = { id: call.id, name: call.name, response }
    if (willContinue !== undefined) fr.willContinue = willContinue
    if (scheduling) fr.scheduling = scheduling
    if (willContinue === false) call.open = false
    this.#send({ toolResponse: { functionResponses: [fr] } })
  }

  /** verbatim 忽略：没有“一字不差地念”的通道，capabilities.verbatim 为 false。 */
  say({ text } = {}) {
    if (this.#finished || this.#closing) return
    const content = String(text ?? '').trim()
    if (!content) return
    const call = this.#openCall()
    if (call) {
      this.#respond(call, { say: content }, { willContinue: true, scheduling: this.#profile.session?.quirks?.sayScheduling === 'INTERRUPT' ? 'INTERRUPT' : 'WHEN_IDLE' })
      return
    }
    this.#clientText(content, true)
  }

  note({ text } = {}) {
    if (this.#finished || this.#closing) return
    const content = String(text ?? '').trim()
    if (!content) return
    const call = this.#openCall()
    if (call) {
      this.#respond(call, { note: content }, { willContinue: true, scheduling: 'SILENT' })
      return
    }
    this.#clientText(content, false)
  }

  /** clientContent 的退路：它正在生成时先攒着（clientContent 会打断正在生成的话），这一轮结束再发。 */
  #clientText(text, turnComplete) {
    const msg = { clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete } }
    if (this.#model) {
      this.#deferred.push(msg)
      return
    }
    this.#send(msg)
  }

  #flushDeferred() {
    if (!this.#deferred.length || this.#model) return
    // 攒着的背景（turnComplete false）和要它回应的话合成一条，按原来的顺序
    const parts = []
    let turnComplete = false
    for (const m of this.#deferred.splice(0)) {
      parts.push(...m.clientContent.turns[0].parts)
      turnComplete = turnComplete || m.clientContent.turnComplete
    }
    this.#send({ clientContent: { turns: [{ role: 'user', parts }], turnComplete } })
  }

  resolve(id, { status, text } = {}) {
    if (this.#finished || this.#closing) return
    const call = this.#calls.get(String(id))
    if (!call || call.name !== 'delegate' || call.resolved || !call.open) return
    call.resolved = status === 'rejected' ? 'rejected' : 'accepted'
    const message = String(text ?? '').trim()
    if (call.resolved === 'rejected') {
      this.#respond(call, message ? { status: 'rejected', message } : { status: 'rejected' }, { willContinue: false, scheduling: 'WHEN_IDLE' })
    } else {
      this.#respond(call, message ? { status: 'accepted', message } : { status: 'accepted' }, { willContinue: true, scheduling: 'SILENT' })
    }
  }

  /** 经典接口没有截断：空操作。 */
  interrupt() {}

  close(reason) {
    if (this.#closePromise) return this.#closePromise
    const why = reason ? String(reason) : 'client'
    this.#closePromise = (async () => {
      if (this.#finished) return
      this.#closing = true
      const ch = this.#channel
      if (ch) {
        try { await ch.close(1000, '') } catch {}
      }
      this.#finish({ code: 1000, reason: why })
    })()
    return this.#closePromise
  }

  // ── 服务器消息 ──

  #onMessage(msg) {
    if (this.#finished || !msg || typeof msg !== 'object') return
    if (this.#debug) {
      try { this.#debug('in', summarizeForDebug(msg)) } catch {}
    }
    if (msg.serverContent) this.#onServerContent(msg.serverContent)
    if (msg.toolCall) this.#onToolCall(msg.toolCall)
    if (msg.toolCallCancellation) {
      for (const id of msg.toolCallCancellation.ids || []) {
        const c = this.#calls.get(String(id))
        if (c) c.open = false
      }
    }
    if (msg.voiceActivity) this.#onVoiceActivity(msg.voiceActivity)
    if (msg.sessionResumptionUpdate) {
      const u = msg.sessionResumptionUpdate
      if (u.resumable && u.newHandle) {
        this.#handle = u.newHandle
        this.#maybeRotate()
      }
    }
    if (msg.goAway) this.#onGoAway(msg.goAway)
    if (msg.usageMetadata) this.#emitter.emit('usage', { vendor: 'google', ...msg.usageMetadata })
    if (msg.error) {
      const e = msg.error
      this.#emitter.emit('error', { code: 'VOICE_PROTOCOL', codes: codesIn(e), message: this.#redact(`Gemini Live 报错：${e.status || e.code || ''} ${e.message || ''}`.trim()).slice(0, 400), fatal: false })
    }
  }

  // 用户这一侧

  #startUser({ announce }) {
    const u = { itemId: this.#nextItem('in'), final: '', interim: '', announced: false, stopped: false, responded: false, timer: null, reactionTimer: null }
    this.#user = u
    if (announce) this.#announceUser(u)
    return u
  }

  #announceUser(u) {
    if (u.announced) return
    u.announced = true
    this.#emitter.emit('user_speech', { phase: 'start', itemId: u.itemId })
  }

  /** 用户不说了（不定稿）：voiceActivity 结束、模型开始回应、转写停了。 */
  #stopUserSpeech(u) {
    if (!u || u.stopped) return
    u.stopped = true
    this.#timers.cancel(u.timer)
    u.timer = null
    if (u.announced) this.#emitter.emit('user_speech', { phase: 'stop', itemId: u.itemId })
  }

  #userText(u) {
    return `${u.final}${u.interim}`.trim()
  }

  /** 定稿：user_text final，然后 user_turn。 */
  #finalizeUser(u, addressed) {
    if (!u) return
    this.#stopUserSpeech(u)
    this.#timers.cancel(u.reactionTimer)
    if (this.#user === u) this.#user = null
    const text = this.#userText(u)
    if (!text) return
    this.#emitter.emit('user_text', { text, final: true, itemId: u.itemId, turnId: u.itemId })
    this.#emitter.emit('user_turn', { turnId: u.itemId, text, addressed: Boolean(addressed) })
  }

  #onUserTranscript(text, { interim }) {
    if (typeof text !== 'string' || !text) return
    const u = this.#user
    if (this.#model && (!u || u.stopped)) {
      // 它正在回应时冒出来的转写：可能是上一句迟到的尾巴（转写和别的消息之间不保证顺序），也可能是用户压着它开口
      // （那样随后会有 interrupted）。先存着，不发 user_speech（回合制的上层会因为它清掉声音）：
      // interrupted 来了算新的一句；这一轮正常结束时，它开口后 lateTranscriptMs 内到的算上一句的尾巴，之后的算新的一句
      this.#overlap.push({ text, interim, at: this.#timers.now() })
      return
    }
    let cur = u
    if (!cur || cur.stopped) {
      // 上一句已经说完、模型也闲着：这是新的一句
      if (cur) this.#finalizeUser(cur, cur.responded)
      cur = this.#startUser({ announce: true })
    }
    this.#appendUser(cur, text, interim)
  }

  #appendUser(u, text, interim) {
    if (interim) u.interim = text
    else {
      u.final += text
      u.interim = ''
    }
    this.#emitter.emit('user_text', { text: this.#userText(u), final: false, itemId: u.itemId, turnId: u.itemId })
    if (!u.stopped) {
      this.#timers.cancel(u.timer)
      u.timer = this.#timers.after(this.#T.userHangoverMs, () => this.#userQuiet(u))
    }
  }

  /** 转写停了 userHangoverMs：算说完；模型还没回应就再等 turnReactionMs，仍没有就报 addressed false。 */
  #userQuiet(u) {
    u.timer = null
    if (this.#user !== u) return
    this.#stopUserSpeech(u)
    if (u.responded) return
    u.reactionTimer = this.#timers.after(this.#T.turnReactionMs, () => {
      if (this.#user === u && !u.responded) this.#finalizeUser(u, false)
    })
  }

  #onVoiceActivity(v) {
    if (v.type === 'ACTIVITY_START') {
      let u = this.#user
      if (!u || u.stopped) {
        if (u) this.#finalizeUser(u, u.responded)
        u = this.#startUser({ announce: true })
      } else {
        this.#announceUser(u)
      }
    } else if (v.type === 'ACTIVITY_END') {
      const u = this.#user
      if (u) this.#userQuiet(u)
    }
  }

  // 它这一侧

  #ensureModel() {
    if (this.#model) return this.#model
    const u = this.#user
    const m = { itemId: this.#nextItem('out'), text: '', speaking: false, done: false, respondsTo: u ? u.itemId : null, hadOutput: false, startWall: this.#timers.now() }
    this.#model = m
    if (u) {
      // 模型开始回应：用户这一句说完了，而且是对它说的
      u.responded = true
      this.#timers.cancel(u.reactionTimer)
      this.#stopUserSpeech(u)
    }
    return m
  }

  #startSpeaking(m) {
    if (m.speaking || m.done) return
    m.speaking = true
    this.#emitter.emit('agent_speech', { phase: 'start', itemId: m.itemId })
  }

  #endGeneration(m) {
    if (!m || m.done) return
    m.done = true
    if (m.speaking) this.#emitter.emit('agent_speech', { phase: 'stop', itemId: m.itemId })
    m.speaking = false
    if (m.text.trim()) this.#emitter.emit('agent_text', { text: m.text.trim(), final: true, itemId: m.itemId })
  }

  #onServerContent(sc) {
    if (sc.interrupted) this.#onInterrupted()
    if (sc.inputTranscription?.text) this.#onUserTranscript(sc.inputTranscription.text, { interim: false })
    if (sc.interimInputTranscription?.text) this.#onUserTranscript(sc.interimInputTranscription.text, { interim: true })
    const parts = sc.modelTurn?.parts || []
    for (const part of parts) {
      const data = part?.inlineData
      if (data && typeof data.data === 'string' && /^audio\//i.test(data.mimeType || 'audio/pcm')) {
        const m = this.#ensureModel()
        if (m.done) continue // 这一轮已经生成完或被打断：迟到的声音不要
        m.hadOutput = true
        this.#startSpeaking(m)
        const pcm = base64ToPcm(data.data)
        if (pcm.length) this.#emitter.emit('agent_audio', { pcm, itemId: m.itemId })
      }
    }
    if (sc.outputTranscription?.text) {
      const m = this.#ensureModel()
      if (!m.done) {
        m.hadOutput = true
        this.#startSpeaking(m)
        m.text += sc.outputTranscription.text
        this.#emitter.emit('agent_text', { text: m.text.trim(), final: false, itemId: m.itemId })
      }
    }
    if (sc.generationComplete) this.#endGeneration(this.#model)
    if (sc.turnComplete) this.#onTurnComplete()
  }

  #onInterrupted() {
    const m = this.#model
    if (m && !m.done) {
      this.#emitter.emit('interrupted', { itemId: m.itemId })
      this.#endGeneration(m)
    }
    // clientContent 也会打断生成，但它在说时我们不发 clientContent（#clientText 先攒着），所以这里一定是用户开口。
    // 它在回应的那一句到此定稿，新的一句开始；它说话时存着的转写就是这新的一句的开头
    const u = this.#user
    if (u && !u.stopped) {
      this.#announceUser(u) // voiceActivity 已经开了头的一句
      for (const o of this.#overlap.splice(0)) this.#appendUser(u, o.text, o.interim)
      return
    }
    if (u) this.#finalizeUser(u, u.responded)
    const nu = this.#startUser({ announce: true })
    for (const o of this.#overlap.splice(0)) this.#appendUser(nu, o.text, o.interim)
  }

  #onTurnComplete() {
    const m = this.#model
    this.#model = null
    if (m) this.#endGeneration(m)
    const overlap = this.#overlap.splice(0)
    const late = []
    const fresh = []
    for (const o of overlap) (m && o.at - m.startWall < this.#T.lateTranscriptMs ? late : fresh).push(o)
    const u = this.#user
    if (u) {
      for (const o of late) this.#appendUser(u, o.text, o.interim)
      if (m && m.respondsTo === u.itemId) this.#finalizeUser(u, m.hadOutput || u.responded)
      else if (!m && u.stopped) this.#finalizeUser(u, false) // 这一轮它什么都没说：没理这一句
    } else {
      fresh.unshift(...late)
    }
    if (fresh.length) {
      // 它说话时用户说了别的、但没有打断它：它说完了，这才算新的一句
      const nu = this.#user && !this.#user.stopped ? this.#user : this.#startUser({ announce: true })
      for (const o of fresh) this.#appendUser(nu, o.text, o.interim)
    }
    this.#flushDeferred()
    this.#maybeRotate()
  }

  // 函数调用

  #onToolCall(tc) {
    for (const fc of tc.functionCalls || []) {
      if (!fc || typeof fc.name !== 'string') continue
      const id = fc.id != null ? String(fc.id) : `call-${this.#tag}-${this.#callOrder.length + 1}`
      const call = { id, name: fc.name, open: true, resolved: null }
      this.#calls.set(id, call)
      this.#callOrder.push(call)
      if (this.#callOrder.length > 50) for (const old of this.#callOrder.splice(0, 10)) this.#calls.delete(old.id)
      const m = this.#ensureModel()
      m.hadOutput = true
      const args = fc.args && typeof fc.args === 'object' ? fc.args : {}
      if (fc.name === 'delegate') {
        const payload = { id, request: typeof args.request === 'string' ? args.request.trim() : '', mode: args.mode === 'guide' ? 'guide' : 'act' }
        if (m.respondsTo) payload.turnId = m.respondsTo
        this.#emitter.emit('delegate', payload)
      } else if (fc.name === 'stop') {
        this.#emitter.emit('stop', { id })
        this.#respond(call, { ok: true }, { scheduling: 'SILENT' })
        call.open = false
      } else if (fc.name === 'end_conversation') {
        this.#emitter.emit('end', { id })
        this.#respond(call, { ok: true }, { scheduling: 'SILENT' })
        call.open = false
      } else {
        this.#respond(call, { error: `unknown function: ${fc.name}` }, { scheduling: 'SILENT' })
        call.open = false
      }
    }
  }

  // ── 续接 ──

  #onGoAway(g) {
    const left = parseDuration(g?.timeLeft)
    const now = this.#timers.now()
    const leftMs = left == null ? 10000 : left
    this.#goAway = { deadline: now + Math.max(0, leftMs - Math.min(this.#T.goAwaySafetyMs, leftMs / 2)) }
    this.#timers.cancel(this.#goAway.timer)
    this.#goAway.timer = this.#timers.after(this.#goAway.deadline - now, () => this.#rotate(true))
    this.#maybeRotate()
  }

  /** 有 goAway 在等：它闲着、手上有句柄就换。 */
  #maybeRotate() {
    if (!this.#goAway || this.#reconnecting || this.#finished) return
    if (this.#model || !this.#handle) return
    this.#rotate(false)
  }

  async #rotate(force) {
    if (!this.#goAway || this.#reconnecting || this.#finished || this.#closing) return
    if (!force && (this.#model || !this.#handle)) return
    const handle = this.#handle
    this.#timers.cancel(this.#goAway.timer)
    this.#goAway = null
    if (!handle) {
      this.#fatal({ code: 'VOICE_CONNECT', reason: 'limit', message: 'Gemini Live：连接快到时长上限了，但手上没有可以续接的句柄' })
      return
    }
    this.#reconnecting = true
    let next
    try {
      next = await this.#openOne({ handle, timeoutMs: this.#T.reconnectTimeoutMs })
    } catch (err) {
      this.#reconnecting = false
      if (!this.#finished) this.#fatal({ code: err?.code || 'VOICE_CONNECT', reason: 'limit', message: `Gemini Live：续接失败：${err?.message ?? err}` })
      return
    }
    this.#reconnecting = false
    if (this.#finished || this.#closing) {
      next.ch.close(1000, '').catch(() => {})
      return
    }
    const old = this.#channel
    // 旧连接上没说完的这一轮、还开着的函数调用到此为止（续接之后不再回旧的调用）
    if (this.#model) {
      this.#endGeneration(this.#model)
      this.#model = null
    }
    for (const c of this.#callOrder) c.open = false
    this.#attach(next.ch, next.route)
    this.reconnects += 1
    old?.close(1000, '').catch(() => {})
    this.#flushDeferred()
  }

  // ── 结束 ──

  #fatal({ code, reason, message }) {
    if (this.#finished) return
    this.#emitter.emit('error', { code, message: this.#redact(message), fatal: true, reason })
    const ch = this.#channel
    this.#finish({ code: 1000, reason })
    ch?.close(1000, '').catch(() => {})
  }

  #onSocketClose(info) {
    if (this.#finished || this.#closing) return
    const d = describeClose(info?.code, info?.reason)
    const why = info?.reason ? `：${this.#redact(info.reason).slice(0, 200)}` : ''
    this.#emitter.emit('error', { code: d.code, codes: d.codes, message: `Gemini Live：${d.text}（关闭码 ${info?.code}${why}）`, fatal: true, reason: d.reason, closeCode: info?.code })
    this.#finish({ code: info?.code ?? 1006, reason: d.reason })
  }

  #onSocketError(err) {
    if (this.#finished || this.#closing) return
    this.#emitter.emit('error', { code: err?.code || 'VOICE_CONNECT', message: this.#redact(err?.message || String(err)), fatal: false })
  }

  #finish({ code, reason }) {
    if (this.#finished) return
    if (this.#model) {
      this.#endGeneration(this.#model)
      this.#model = null
    }
    if (this.#user) {
      const u = this.#user
      this.#user = null
      this.#stopUserSpeech(u)
      const text = this.#userText(u)
      if (text) this.#emitter.emit('user_text', { text, final: true, itemId: u.itemId, turnId: u.itemId })
    }
    this.#finished = true
    this.#timers.clear()
    for (const off of this.#offs.splice(0)) off()
    this.#emitter.emit('close', { code, reason })
  }
}

/**
 * 建一个 gemini-live 会话（参数见 base.mjs 的开头）。setupComplete 之后才返回 VoiceSession。
 * 另外两个只给测试用的参数：clock（{ now, setTimeout, clearTimeout }）和 timing（覆盖 DEFAULT_TIMING）。
 */
export async function connect({ profile, credentials, instructions = '', language, voice, signal, WebSocketImpl, url, debug, clock, timing } = {}) {
  if (!profile || profile.connector !== 'gemini-live') {
    throw voiceError('VOICE_CONFIG', `gemini-live 连接器收到的档案不对：${profile?.id ?? '（没有档案）'}`)
  }
  if (profile.audio?.outputRate !== 24000) throw voiceError('VOICE_CONFIG', `语音档案 ${profile.id}：Gemini Live 的输出固定 24000`)
  if (![16000, 24000].includes(profile.audio?.inputRate)) throw voiceError('VOICE_CONFIG', `语音档案 ${profile.id}：输入采样率只能是 16000（推荐）或 24000`)
  if (/duplex/i.test(String(profile.model))) {
    throw voiceError('VOICE_CONFIG', `语音档案 ${profile.id}：${profile.model} 只能走新的 Live Interactions 接口，这个连接器只实现了经典的 BidiGenerateContent`)
  }
  const creds = credentials || {}
  // 密钥放在网址参数里是入门文档的写法
  const dial = dialOf({ profile, credentials: creds, url }, { endpoint: GEMINI_LIVE_PATH, headers: {}, query: { key: '$key' } })
  const session = new GeminiLiveSession({
    profile, credentials: creds, instructions: String(instructions ?? ''), voice: voice ?? profile.session?.voice,
    language: language ?? profile.session?.language, debug, clock, timing, ...dial, WebSocketImpl,
  })
  return session.start({ signal })
}

export default { connect }
