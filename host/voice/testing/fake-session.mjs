import { appendFileSync } from 'node:fs'

/**
 * 可编排的假 VoiceSession（contract “语音前台”一节的 VoiceSession 形态），给语音前台的测试用，不连任何厂商、不出声。
 *
 * 进程内（单元测试、进程内端到端）：
 *   const create = fakeSessionFactory({ profile?, failures?: [错误或 code, …] })
 *   new VoiceFront({ …, createSession: create, listProfiles: async () => [create.profile] })
 *   create.created            每次建出来的 FakeVoiceSession
 *   create.calls              每次 createSession 收到的 { profileId, options }
 *   create.holdNext()         下一次建会话先挂着，返回 { release(), fail(err) }（测“连接中”的各种情况）
 *
 * FakeVoiceSession：
 *   calls       语音前台对它做的每件事，按顺序：{ method: 'say'|'note'|'resolve'|'interrupt'|'setMuted'|'close', …参数 }
 *   frames      上送的麦克风帧：{ count, bytes }（帧本身不留）
 *   video       协商下来的视频参数：createSession 给了 video 选项、档案 capabilities.vision 为 'screen' 时照单全收，否则 null
 *   videoFrames 收到的屏幕画面：[{ keyframe, captureMs, bytes }]（画面本身不留）
 *   emit(type, payload)        模拟服务器的事件
 *   便捷：userSays(text)、agentSays(itemId, text)、delegate(request, mode?)、drop()
 *   failSay     true：say() 同步抛错；'reject'：say() 返回被拒的 Promise
 *   emitCloseOnClose  缺省 true：语音前台调 close() 时也发一个 close 事件（真连接器多半会），验证它不把自己关的当成断线
 *
 * 当作模块整体替换 host/voice/index.mjs（主机的测试钩子 HAMMOCK_VOICE_MODULE）：导出 listVoiceProfiles 和
 * createVoiceSession，行为由环境变量编排：
 *   FAKE_VOICE_SCRIPT   JSON 数组：会话建好后依次发出的事件 [{ $delay?, $on?, $match?, event, …payload }]。
 *                       $on 是方法名（say、note、resolve…）：等语音前台调用了它（$match 给了时还要参数的 text 里含这段字）再发
 *   FAKE_VOICE_LOG      文件路径：语音前台对会话做的每件事追加成一行 JSON（麦克风帧不记）
 *   FAKE_VOICE_FAIL     建会话时抛这个 code 的错（例如 VOICE_AUTH）
 *   FAKE_VOICE_PROFILE  JSON：覆盖假档案的字段（例如 {"capabilities":{"fullDuplex":true}}）
 */

/** 假档案（contract 的 VoiceProfile 形态）。 */
export const FAKE_VOICE_PROFILE = Object.freeze({
  id: 'fake-voice',
  label: '假语音模型',
  vendor: 'test',
  provider: 'test',
  connector: 'openai-realtime',
  model: 'fake-realtime',
  audio: Object.freeze({ inputRate: 24000, outputRate: 24000 }),
  capabilities: Object.freeze({ fullDuplex: false, delegation: 'tool', truncate: true, serverAec: false }),
  session: Object.freeze({}),
  tier: 'untested',
})

/** 合并档案：capabilities、audio、session 逐字段覆盖。 */
export function fakeProfile(overrides = {}) {
  const base = FAKE_VOICE_PROFILE
  return {
    ...base, ...overrides,
    audio: { ...base.audio, ...(overrides.audio ?? {}) },
    capabilities: { ...base.capabilities, ...(overrides.capabilities ?? {}) },
    session: { ...base.session, ...(overrides.session ?? {}) },
  }
}

/** 带 code 的错误（形态同 host/voice/connectors/base.mjs 的 voiceError）。 */
export function fakeVoiceError(code, message = `假的 ${code}`, extra = {}) {
  return Object.assign(new Error(message), { name: 'VoiceError', code, ...extra })
}

export class FakeVoiceSession {
  #listeners = new Map()
  #onCall
  #itemSeq = 0
  #callSeq = 0

  constructor({ profile = FAKE_VOICE_PROFILE, options = {}, failSay = false, emitCloseOnClose = true, onCall = null, video = undefined } = {}) {
    this.profile = profile
    this.audio = { inputRate: profile.audio.inputRate, outputRate: profile.audio.outputRate }
    this.options = options
    const v = options.video
    this.video = video !== undefined ? video
      : v && profile.capabilities?.vision === 'screen' ? { codec: 'h264', fps: v.fps, maxLongSide: v.maxLongSide, bitrateKbps: v.bitrateKbps, keyframeIntervalMs: v.keyframeIntervalMs } : null
    this.calls = []
    this.frames = { count: 0, bytes: 0 }
    this.videoFrames = []
    this.muted = false
    this.closed = false
    this.failSay = failSay
    this.emitCloseOnClose = emitCloseOnClose
    this.#onCall = onCall
  }

  #record(method, args = {}) {
    const entry = { method, ...args }
    this.calls.push(entry)
    try { this.#onCall?.(entry) } catch {}
    return entry
  }

  /** 某一种调用。 */
  of(method) { return this.calls.filter((c) => c.method === method) }
  /** say 的文字。 */
  says() { return this.of('say').map((c) => c.text) }
  notes() { return this.of('note').map((c) => c.text) }

  // ── contract 的 VoiceSession ──

  appendAudio(pcm) {
    this.frames.count++
    this.frames.bytes += pcm?.length ?? 0
  }

  setMuted(muted) {
    this.muted = Boolean(muted)
    this.#record('setMuted', { muted: this.muted })
  }

  setVideo({ source, enabled } = {}) {
    this.#record('setVideo', { source, enabled })
  }

  appendVideo({ source, data, keyframe, captureMs } = {}) {
    this.videoFrames.push({ source, keyframe, captureMs, bytes: data?.length ?? 0 })
  }

  say({ text, verbatim } = {}) {
    this.#record('say', { text, ...(verbatim !== undefined ? { verbatim } : {}) })
    if (this.failSay === true) throw new Error('say 失败（假）')
    if (this.failSay === 'reject') return Promise.reject(new Error('say 失败（假）'))
    return Promise.resolve()
  }

  note({ text } = {}) {
    this.#record('note', { text })
    return Promise.resolve()
  }

  answered({ text } = {}) {
    this.#record('answered', { text })
  }

  resolve(id, result = {}) {
    this.#record('resolve', { id, ...result })
  }

  interrupt(args = {}) {
    this.#record('interrupt', { ...args })
  }

  /** 以应用的名义催它（自己动手的连接器才有）。 */
  prompt({ text, cancelCurrent } = {}) {
    this.#record('prompt', { text, ...(cancelCurrent !== undefined ? { cancelCurrent } : {}) })
  }

  async close(reason) {
    if (this.closed) return
    this.closed = true
    this.#record('close', { reason: reason ?? null })
    if (this.emitCloseOnClose) this.emit('close', { code: 1000, reason: 'client' })
  }

  on(type, listener) {
    let set = this.#listeners.get(type)
    if (!set) this.#listeners.set(type, (set = new Set()))
    const entry = { listener }
    set.add(entry)
    return () => { set.delete(entry) }
  }

  listenerCount(type) { return this.#listeners.get(type)?.size ?? 0 }

  // ── 模拟服务器 ──

  emit(type, payload = {}) {
    for (const { listener } of [...(this.#listeners.get(type) ?? [])]) listener(payload)
  }

  /** 用户说了一句话：开始说、逐步出字、定稿、说完。 */
  userSays(text, { partial = true, itemId = `u_${++this.#itemSeq}` } = {}) {
    this.emit('user_speech', { phase: 'start' })
    if (partial && text.length > 1) this.emit('user_text', { text: text.slice(0, Math.ceil(text.length / 2)), final: false, itemId })
    this.emit('user_text', { text, final: true, itemId })
    this.emit('user_speech', { phase: 'stop' })
    return itemId
  }

  /** 它说一句话：开始说、几块声音、字、说完。bytes 是每块声音的字节数。 */
  agentSays(itemId, text, { chunks = 2, bytes = 4800, stop = true } = {}) {
    this.emit('agent_speech', { phase: 'start', itemId })
    for (let i = 0; i < chunks; i++) {
      this.emit('agent_audio', { pcm: Buffer.alloc(bytes), itemId })
      if (text) this.emit('agent_text', { text: text.slice(0, Math.ceil(((i + 1) * text.length) / chunks)), final: false, itemId })
    }
    if (text) this.emit('agent_text', { text, final: true, itemId })
    if (stop) this.emit('agent_speech', { phase: 'stop', itemId })
  }

  /** 模型交来一件事。返回调用编号。 */
  delegate(request, mode = 'act', id = `call_${++this.#callSeq}`) {
    this.emit('delegate', { id, request, mode })
    return id
  }

  /** 连接意外断开。 */
  drop({ code = 1006, reason = 'network' } = {}) {
    this.emit('error', { code: 'dropped', message: '连接断了（假）', fatal: true })
    this.emit('close', { code, reason })
  }
}

/**
 * createVoiceSession 的假实现。
 * @param {Object} [options]
 * @param {Object} [options.profile]
 * @param {Array<Error|string|null>} [options.failures]   第 n 次建会话怎么失败：错误对象、code 字符串，null 表示这次成功
 * @param {Object} [options.sessionOptions]               传给每个 FakeVoiceSession 的选项
 */
export function fakeSessionFactory({ profile = FAKE_VOICE_PROFILE, failures = [], sessionOptions = {} } = {}) {
  const created = []
  const calls = []
  const holds = []
  let attempt = 0
  const create = async (profileId, options = {}) => {
    calls.push({ profileId, options })
    const n = attempt++
    const hold = holds.shift()
    if (hold) {
      await new Promise((resolve, reject) => {
        hold.release = resolve
        hold.fail = reject
        if (hold.pending) hold.pending.forEach((fn) => fn())
        options.signal?.addEventListener('abort', () => reject(fakeVoiceError('VOICE_CONNECT', '连接被取消', { aborted: true })), { once: true })
      })
    }
    if (options.signal?.aborted) throw fakeVoiceError('VOICE_CONNECT', '连接被取消', { aborted: true })
    const failure = failures[n]
    if (failure) throw typeof failure === 'string' ? fakeVoiceError(failure) : failure
    const session = new FakeVoiceSession({ profile: { ...profile, id: profileId ?? profile.id }, options, ...sessionOptions })
    created.push(session)
    return session
  }
  create.created = created
  create.calls = calls
  create.profile = profile
  /** 下一次建会话先挂着。release()/fail(err) 在挂上之前调用也行。 */
  create.holdNext = () => {
    const hold = { release: null, fail: null, pending: null }
    holds.push(hold)
    const later = (fn) => { if (hold.release) fn(); else (hold.pending ??= []).push(fn) }
    return {
      release: () => later(() => hold.release()),
      fail: (err) => later(() => hold.fail(err)),
    }
  }
  return create
}

// ───────────────────────── 可控的时钟 ─────────────────────────

/**
 * 给语音前台注入的时钟：now、setTimeout、clearTimeout 都是假的，时间只在 advance() 时走。
 * advance 按到期顺序执行计时器（执行中新加的、在这段时间里到期的也执行），每执行一个就让出一次，让 Promise 的后续跑完。
 */
export function createFakeClock(start = 1_000_000) {
  let t = start
  let seq = 0
  const timers = new Map()
  const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r)) }
  return {
    now: () => t,
    setTimeout: (fn, ms = 0) => {
      const id = ++seq
      timers.set(id, { at: t + Math.max(0, Number(ms) || 0), fn, seq: id })
      return id
    },
    clearTimeout: (id) => { timers.delete(id) },
    /** 现在挂着几个计时器。 */
    pending: () => timers.size,
    /** 让 Promise 的后续跑完（不走时间）。 */
    flush,
    /** 时间往前走 ms 毫秒。 */
    async advance(ms) {
      const end = t + ms
      await flush()
      for (;;) {
        let next = null
        for (const [id, tm] of timers) {
          if (tm.at <= end && (!next || tm.at < next.tm.at || (tm.at === next.tm.at && tm.seq < next.tm.seq))) next = { id, tm }
        }
        if (!next) break
        timers.delete(next.id)
        t = Math.max(t, next.tm.at)
        next.tm.fn()
        await flush()
      }
      t = end
      await flush()
    },
  }
}

// ───────────────────────── 当作模块用（主机的测试钩子） ─────────────────────────

function envProfile(profileId) {
  let overrides = {}
  try { overrides = process.env.FAKE_VOICE_PROFILE ? JSON.parse(process.env.FAKE_VOICE_PROFILE) : {} } catch {}
  return fakeProfile({ ...overrides, id: profileId || overrides.id || FAKE_VOICE_PROFILE.id })
}

function logCall(entry) {
  const file = process.env.FAKE_VOICE_LOG
  if (!file) return
  try { appendFileSync(file, JSON.stringify(entry) + '\n') } catch {}
}

/** 按 FAKE_VOICE_SCRIPT 依次发事件。 */
async function runScript(session, script) {
  const waiters = new Set()
  const matches = (step, c) => c.method === step.$on && (!step.$match || String(c.text ?? '').includes(step.$match))
  const seen = []
  const onCall = (c) => { seen.push(c); for (const w of [...waiters]) w(c) }
  session.__onCall = onCall
  for (const { $delay = 0, $on, $match, event, ...payload } of script) {
    if ($on && !seen.some((c) => matches({ $on, $match }, c))) {
      await new Promise((resolve) => {
        const w = (c) => { if (matches({ $on, $match }, c)) { waiters.delete(w); resolve() } }
        waiters.add(w)
      })
    }
    if ($delay) await new Promise((r) => setTimeout(r, $delay))
    if (session.closed) return
    if (event === 'agent_audio') payload.pcm = Buffer.alloc(Number(payload.bytes) || 4800)
    session.emit(event, payload)
  }
}

export async function listVoiceProfiles() {
  return [envProfile(process.env.HAMMOCK_VOICE_PROFILE)]
}

export async function createVoiceSession(profileId, options = {}) {
  const code = process.env.FAKE_VOICE_FAIL
  logCall({ method: 'create', profileId, hasInstructions: Boolean(options.instructions) })
  if (code) throw fakeVoiceError(code, `假的连接失败（${code}）`, code === 'VOICE_CONFIG' ? { reason: 'no_key' } : {})
  let session = null
  session = new FakeVoiceSession({
    profile: envProfile(profileId),
    options,
    onCall: (c) => { logCall(c); session?.__onCall?.(c) },
  })
  let script = []
  try { script = process.env.FAKE_VOICE_SCRIPT ? JSON.parse(process.env.FAKE_VOICE_SCRIPT) : [] } catch {}
  void runScript(session, script)
  return session
}
