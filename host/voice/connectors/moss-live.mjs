/**
 * moss-live 协议族：模思 MOSS-Live-1.1 的实时接口（WebSocket）。真全双工，有函数调用，能一字不差地念指定的话，能看屏幕共享。
 * 对照官方接口参考（https://platform.moss.cn/docs/reference/moss-live ，2026-12-22 读取）实现，并用真实连接核实过
 * （实测的时间、结论和坑见同目录的 moss-live.README.md）。它另有“交给自己的后端”的委托通道，比函数调用慢，不用（README 里有数字）。
 *
 * 线上格式：
 *   wss://api.mosi.cn/v1/realtime?model=moss-live-1.1，握手带 Authorization: Bearer <密钥>
 *   文本帧都是 JSON：客户端发 { action, ...字段 }（字段和 action 平级），服务器发 { action, data }；声音和画面走二进制帧
 *   上行 16 kHz PCM16 单声道；发过 media.mode tagged-v1 之后每帧前面加一个字节 0x00（屏幕画面是 0x06 加帧头，见 appendVideo）
 *   下行按 media.configure 配成档案的 outputRate；每段声音之前来一条 response.audio.context，紧跟一个二进制帧（不带前缀）
 *
 * 建会话（回执都到齐、配置被接受之后 connect 才返回）：
 *   attach_session → session_attached；（给了音色时）change_voice → voice_changed；
 *   session.update（说明原样、函数、接话积极度、回复语言、待机）→ session.updated，data.error 非空 = 这次配置整个没生效 → VOICE_PROTOCOL；
 *   media.mode + media.configure（给了 video 选项时带上画面）→ media.configured（data.error 同上）；mic_state。
 *   握手 429（同一账号最多同时 3 条连接）退避重试最多 3 次、总共不超过 8 秒；402 是余额不足。
 *
 * 对上层（contract 的 VoiceSession）的映射：
 *   input.speech.started / stopped            → 'user_speech'
 *   input.transcript.updated / done           → 'user_text'（turnId 是服务器给的 turn；定稿之后的迟到更新丢掉）
 *   input.completed                           → 'user_turn'（outcome response → addressed true，no_response → false；
 *                                               文字取同一个 turn 的 input.transcript.done；没有 turn 的那种不发）
 *   response.created（没有 client_event_id）  → 'agent_reply'：它自己要回应用户的一句话，还没出声（轮次编号和用户那句是同一个）
 *   response.audio.started / audio.done       → 'agent_speech' start / stop（itemId 是 run_id；stop 指生成完，不是放完）
 *   response.audio.context + 二进制帧          → 'agent_audio'
 *   output.transcript.updated / done           → 'agent_text'（被打断的那句，定稿是 response.interrupted 给的“用户实际听到的文字”）
 *   response.audio.stop、response.interrupted  → 'interrupted'（每句只发一次；上层自己 interrupt() 掉的那句不再发）
 *   函数调用：response.function_call_arguments.done（response.done 里会再出现一次，按 call_id 去重）
 *     前台的三个函数 computer_task（= delegate）、stop_task（= stop）、end_conversation → 'delegate' / 'stop' / 'end'；
 *       都是 async_effect（它先应一声、这一轮就结束）。MOSS 把 delegate 当保留字，名字可用 session.quirks.toolNames 改。
 *     turnId：异步调用的 task_id 实测形如 “<引出它的那次回复的 run_id>.call_<…>”（文档说按不透明值处理，所以只当线索），
 *       再由 input.completed 的 run_id 对到用户的 turn；对不上就不填。
 *   session.closed                            → 'usage'（final: true，字段照抄 MOSS 的 usage，另加 seconds）
 *
 * 上层调用（我们自己发起的回应——say 的 speech / instructions——都要等正在进行的回应结束再发，见“回应的排队”）：
 *   say({ verbatim: true })  → response.create { speech }：一字不差地念。单条最多 2000 字，更长的按句子拆成几条依次发（最多 8 条）
 *   say()                    → 有没回完的“交出去”的调用：function_call_output + response.create { call_ids }；没有：response.create { instructions }
 *   note()                   → session.thinking.append（实测不出声）
 *   answered({ text })       → conversation.item.create { role: 'assistant' }：历史里记一句它说过的话，不出声
 *   resolve(id, accepted)    → 马上回 function_call_output，不跟 response.create（实测不会引出第二遍应答），
 *                               把这次调用了结（异步函数在服务器那边有 120 秒的执行时限）
 *   resolve(id, rejected)    → 带 text：function_call_output + response.create { call_ids }，让它说出来；
 *                               不带 text：只了结、不出声（语音前台自己会用 say 说）
 *   interrupt({ playedMs })  → 这一句还没结束时 response.cancel；回执模式是 client 时另发 playback.stopped（带放到哪儿）
 *   setMuted()               → mic_state；静音期间不上送
 *   setVideo() / appendVideo() → video.state / 带帧头的二进制帧（connect 给了 video 选项才协商；协商结果在 session.video）
 *   close()                  → session.close，等 session.closed（最多 5 秒），再断开
 *
 * 回放回执（档案 session.quirks.playback）：缺省 'server'：服务器按实时速度代为确认，客户端不回执。
 *   'client'：连接器按每段的 duration_ms 模拟播放进度，逐段回 playback.chunk.completed，一句发完再回 playback.completed；
 *   被打断时用上层给的 playedMs 回 playback.stopped（上层没报就用模拟的进度）。为什么缺省用 server 见 README。
 */
import { EarlyEmitter, Timers, voiceError, frontTools, summarizeForDebug, pcmMs } from './base.mjs'
import { openSocket, dialOf } from './socket.mjs'
import { redactSecrets } from '../../models/providers.mjs'

/** 计时（毫秒）。测试可以用 connect 的 timing 参数覆盖。 */
export const DEFAULT_TIMING = Object.freeze({
  startTimeoutMs: 15000,      // 等会话配置完成（几条回执）
  voiceTimeoutMs: 3000,       // 等 voice_changed（等不到也继续）
  closeTimeoutMs: 5000,       // session.close 之后等 session.closed（文档：最多等 5 秒）
  retryDelaysMs: [1000, 2000, 4000], // 握手 429 的退避（最多重试 3 次）
  retryBudgetMs: 8000,        // 重试总共不超过这么久
  turnTextWaitMs: 1500,       // input.completed 先于 input.transcript.done 到时，最多等定稿文字这么久
  replyAckWaitMs: 1500,       // 回了函数结果、等 conversation.item.created 最多这么久，之后不管有没有确认都请求回应
  stopReportWaitMs: 2000,     // client 回执：服务器叫停之后等上层报告放到哪儿，等不到就按模拟的进度报
  responseStartWaitMs: 3000,  // 发出 response.create 之后等 response.created 最多这么久（等不到就当它没了）
  replyResumeWaitMs: 4000,    // 回了函数结果、请求了 call_ids 之后，原来那次回应这么久没有任何动静就不再等它（实测不出声时约 0.7 秒结束；
                              // 它要开口把结果说出来时，开口前可以静 2 秒多——1.5 秒就放行的话，下一句会叠在它正要说的那句上）
  queueMaxWaitMs: 15000,      // 排队等当前回应结束的 say 最多等这么久，之后照发
  runStaleMs: 30000,          // 一句回应这么久没有任何动静，就不再当它“还在进行”
})

/** 前台三个函数在 MOSS 上的名字（delegate 是保留字）。 */
const DEFAULT_TOOL_NAMES = Object.freeze({ delegate: 'computer_task', stop: 'stop_task', end_conversation: 'end_conversation' })
/** 前台三个函数的执行方式：都用异步，它先应一声、这一轮就结束，不卡住对话。 */
const DEFAULT_TOOL_MODES = Object.freeze({ delegate: 'async_effect', stop: 'async_effect', end_conversation: 'async_effect' })
/** MOSS 不让用的函数名（实测 delegate 会让整个会话配置被拒）。 */
const RESERVED_TOOL_NAMES = Object.freeze(['delegate'])
const TOOL_MODES = ['sync', 'async_query', 'async_effect']
const TOOL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/** session.update 的 reply_language 认的语言。 */
const REPLY_LANGUAGES = Object.freeze(['zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'ru', 'it', 'pt', 'tr', 'el', 'id', 'ms'])
/** 文档给的长度上限（Unicode 字符）。 */
export const LIMITS = Object.freeze({
  instructions: 16000,        // session.instructions
  speech: 2000,               // response.create 的 speech
  responseInstructions: 4000, // response.create 的 instructions
  append: 2000,               // session.thinking.append
  speechQueue: 8,             // interrupt: false 的回复最多排队 8 条
  output: 8000,               // function_call_output（文档没写上限，按消息的上限截）
})
/** 屏幕画面帧头的类型字节。 */
const VIDEO_TAG = Object.freeze({ camera: 0x05, screen: 0x06 })

const DEFAULT_ACCEPTED = '已经开始做了，做完会再告诉你。'
const DEFAULT_REJECTED = '没有交出去。'
const STOP_OUTPUT = '已经停下了。'
const END_OUTPUT = '好的。'
const TRUNCATED_NOTE = '\n（后面还有，太长被截断了）'

// ───────────────────────── 小工具 ─────────────────────────

const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '；', ';', '…', '\n'])
const CLAUSE_END = new Set(['，', ',', '、', '：', ':', ' '])

/**
 * 把文字截到 max 个字符（Unicode 码点）以内，尽量截在句末，其次截在分句处，都找不到才硬截。不改写、不加省略号。
 * @returns {{ text: string, truncated: boolean }}
 */
export function fitChars(text, max) {
  const s = String(text ?? '').trim()
  const chars = [...s]
  if (chars.length <= max) return { text: s, truncated: false }
  const head = chars.slice(0, max)
  const floor = Math.floor(max / 2)
  let cut = -1
  for (let i = head.length - 1; i >= floor && cut < 0; i--) {
    const ch = head[i]
    if (SENTENCE_END.has(ch) || (ch === '.' && (chars[i + 1] === undefined || /\s/.test(chars[i + 1])))) cut = i + 1
  }
  for (let i = head.length - 1; i >= floor && cut < 0; i--) if (CLAUSE_END.has(head[i])) cut = i + 1
  if (cut < 0) cut = max
  return { text: head.slice(0, cut).join('').trimEnd(), truncated: true }
}

/** 按句子把长文字拆成每段不超过 max 个字符的几段（一字不差地念的那条路用）。 */
export function splitSpeech(text, max = LIMITS.speech) {
  const out = []
  let rest = String(text ?? '').trim()
  while (rest) {
    const { text: piece } = fitChars(rest, max)
    if (!piece) break
    out.push(piece)
    rest = rest.slice(piece.length).trim()
  }
  return out
}

/** contract 的 language（'zh'、'zh-CN'、'en-US' …）→ reply_language；认不出的不填（跟随用户的语言）。 */
export function replyLanguage(language) {
  if (language == null) return undefined
  const s = String(language).trim().toLowerCase()
  if (!s || s === 'auto') return undefined
  const primary = s.split(/[-_]/)[0]
  const code = { cmn: 'zh', yue: 'zh', zho: 'zh', chi: 'zh' }[primary] ?? primary
  return REPLY_LANGUAGES.includes(code) ? code : undefined
}

/** 函数的结果：超过 max 时截断并在末尾注明。 */
export function fitContext(text, max) {
  const s = String(text ?? '')
  const chars = [...s]
  if (chars.length <= max) return { text: s, truncated: false }
  const keep = max - [...TRUNCATED_NOTE].length
  return { text: chars.slice(0, keep).join('') + TRUNCATED_NOTE, truncated: true }
}

/**
 * 屏幕或摄像头画面的帧头（10 字节）：类型（0x06 屏幕 / 0x05 摄像头）、采集时刻（uint64 小端，单位是 16 kHz 的采样数，
 * 和上行音频同一条时间轴：1 秒 = 16000）、标志（第 0 位关键帧，第 1 位后面还有分片，第 2 位接续上一分片）。
 */
export function videoFrameHeader({ source = 'screen', captureMs = 0, keyframe = false, more = false, continuation = false } = {}) {
  const tag = VIDEO_TAG[source]
  if (tag === undefined) throw voiceError('VOICE_CONFIG', `画面来源只能是 screen 或 camera：${source}`)
  const h = Buffer.alloc(10)
  h[0] = tag
  const samples = Number.isFinite(captureMs) && captureMs > 0 ? Math.round(captureMs * 16) : 0
  h.writeBigUInt64LE(BigInt(samples), 1)
  h[9] = (keyframe ? 1 : 0) | (more ? 2 : 0) | (continuation ? 4 : 0)
  return h
}

/** connect 的 video 选项 → media.configure 的 video。 */
export function videoConfigure(video = {}) {
  const stream = { codecs: Array.isArray(video.codecs) && video.codecs.length ? [...video.codecs] : ['h264'] }
  if (video.fps != null) stream.fps = video.fps
  if (video.bitrateKbps != null) stream.bitrate_kbps = video.bitrateKbps
  if (video.keyframeIntervalMs != null) stream.keyframe_interval_ms = video.keyframeIntervalMs
  if (video.maxLongSide != null) stream.max_long_side = video.maxLongSide
  const out = { stream }
  if (video.sampleLongSide != null) out.max_long_side = video.sampleLongSide
  if (video.sampleIntervalMs != null) out.interval_ms = video.sampleIntervalMs
  if (video.jpegQuality != null) out.jpeg_quality = video.jpegQuality
  return out
}

/** media.configured 的 data.video → session.video（没协商出编码时 null）。 */
export function negotiatedVideo(data) {
  const v = data?.video
  const s = v?.stream
  if (!s || typeof s.codec !== 'string' || !s.codec) return null
  return Object.freeze({
    codec: s.codec,
    fps: num(s.fps),
    maxLongSide: num(s.max_long_side),
    bitrateKbps: num(s.bitrate_kbps),
    keyframeIntervalMs: num(s.keyframe_interval_ms),
    sampleLongSide: num(v.max_long_side),
    sampleIntervalMs: num(v.interval_ms),
    jpegQuality: num(v.jpeg_quality),
  })
}

function num(v) {
  return Number.isFinite(v) ? v : null
}

function str(v) {
  return v == null || v === '' ? null : String(v)
}

/** task_id 里的 run_id（实测形如 “run-<uuid>.call_<hex>”；不是这个形状就是 null）。 */
export function runIdOfTask(taskId) {
  const m = /^(run-[^.]+)\.call_/.exec(String(taskId ?? ''))
  return m ? m[1] : null
}

/** 服务器 error 的 code → contract 的错误码。 */
function mapVendorError(code) {
  const s = String(code ?? '')
  if (/auth|api[_-]?key|permission|unauthori|forbidden/i.test(s)) return 'VOICE_AUTH'
  if (/capacity|queue_full|rate|quota|unavailable|server_error|billing|credit/i.test(s)) return 'VOICE_CONNECT'
  return 'VOICE_PROTOCOL'
}

// ───────────────────────── 档案与工具 ─────────────────────────

/** 从档案读出连接器的设置；不合格时抛 VOICE_CONFIG。 */
export function readSettings(profile) {
  const bad = (what) => { throw voiceError('VOICE_CONFIG', `语音档案 ${profile?.id ?? '?'} ${what}`) }
  if (profile?.audio?.inputRate !== 16000) bad(`的 audio.inputRate 只能是 16000（MOSS 上行 PCM16 固定 16 kHz），现在是 ${profile?.audio?.inputRate}`)
  if (![16000, 24000].includes(profile?.audio?.outputRate)) bad(`的 audio.outputRate 只能是 16000 或 24000，现在是 ${profile?.audio?.outputRate}`)
  const session = profile.session || {}
  const q = session.quirks || {}
  const playback = q.playback ?? 'server'
  if (!['server', 'client'].includes(playback)) bad(`的 session.quirks.playback 只能是 server 或 client：${playback}`)
  const scenario = q.scenario ?? 'normal'
  if (!['eager', 'normal', 'cautious'].includes(scenario)) bad(`的 session.quirks.scenario 只能是 eager、normal 或 cautious：${scenario}`)
  const names = { ...DEFAULT_TOOL_NAMES, ...(q.toolNames || {}) }
  for (const [k, v] of Object.entries(names)) {
    if (typeof v !== 'string' || !TOOL_NAME.test(v)) bad(`的 session.quirks.toolNames.${k} 不是合法的函数名：${v}`)
    if (RESERVED_TOOL_NAMES.includes(v)) bad(`的 session.quirks.toolNames.${k} 用了 ${v}：MOSS 把它当保留字，会话配置会被拒`)
  }
  const modes = { ...DEFAULT_TOOL_MODES, ...(q.toolModes || {}) }
  for (const [k, v] of Object.entries(modes)) if (!TOOL_MODES.includes(v)) bad(`的 session.quirks.toolModes.${k} 只能是 ${TOOL_MODES.join('、')}：${v}`)
  let idleSeconds = 20
  let wake = null
  const standby = session.standby
  if (standby === false || standby === null) idleSeconds = 0
  else if (standby && typeof standby === 'object') {
    if (standby.idleSeconds === 0 || standby.idleSeconds === null || standby.idleSeconds === false) idleSeconds = 0
    else if (standby.idleSeconds !== undefined) {
      if (!Number.isFinite(standby.idleSeconds) || standby.idleSeconds < 5 || standby.idleSeconds > 60) bad(`的 session.standby.idleSeconds 只能是 5 到 60 秒（0 关闭）：${standby.idleSeconds}`)
      idleSeconds = Math.round(standby.idleSeconds)
    }
    if (standby.wake !== undefined && standby.wake !== null) {
      if (!['speech', 'speech_and_vision', 'none'].includes(standby.wake)) bad(`的 session.standby.wake 只能是 speech、speech_and_vision 或 none：${standby.wake}`)
      wake = standby.wake
    }
  }
  return { playback, scenario, names, modes, idleSeconds, wake, tagged: q.taggedAudio !== false }
}

/** 线上的函数定义。文档建议同一应用的工具定义逐字不变（顺序也不变），这里的顺序是确定的。 */
export function wireTools({ names = DEFAULT_TOOL_NAMES, modes = DEFAULT_TOOL_MODES } = {}) {
  const front = frontTools(names)
  return { front, wire: front.specs.map((spec) => toWire(spec, modes[front.fromWire(spec.name)] ?? 'async_effect')) }
}

function toWire(spec, mode) {
  return {
    type: 'function',
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    execution_mode: mode,
    // async_query 必须只读，async_effect 必须不是只读，否则整个 session.update 被拒；同步的不填（填 true 会复用同一轮的结果）
    ...(mode === 'async_query' ? { read_only: true } : mode === 'async_effect' ? { read_only: false } : {}),
  }
}

// ───────────────────────── 会话 ─────────────────────────

class MossLiveSession {
  #profile
  #credentials
  #instructions
  #language
  #voice
  #debug
  #T
  #S
  #emitter = new EarlyEmitter()
  #channel = null
  #offs = []
  #timers
  #tag = Math.random().toString(36).slice(2, 6)
  #seq = 0

  #front = null
  #videoWanted
  #video = null
  #videoOn = { screen: false, camera: false }
  #videoKeyed = { screen: false, camera: false }

  #phase = 'connecting'     // connecting → live → closing → closed
  #setupWaiter = null
  #setupError = null
  #muted = false
  #closePromise = null
  #closeWaiter = null
  #socketClosed = false
  #serverClosed = null
  #closingNotice = null
  #sessionId = null
  #usageSent = false

  #turns = new Map()        // 用户的 turn → { id, text, done, completed, emitted, addressed, timer }
  #runTurn = new Map()      // run_id → 用户的 turn（input.completed 给的）
  #lastTurn = null
  #runs = new Map()         // run_id → 它的一句
  #pendingCtx = null
  #lastAudioRun = null
  #playhead = 0

  #delegates = new Map()    // 上层看到的委托编号（就是 call_id）→ 记录，只有“交出去”的那些
  #calls = new Map()        // call_id → 记录（所有函数调用都在这里，去重用）
  #taskCalls = new Map()    // task_id → 最新的 call_id（改参后的新版本）
  #awaitingAck = new Map()  // 已经回了结果、还没收到 conversation.item.created 的 call_id → { reply }
  #readyReplies = []        // 已确认写入、要请求回应的 call_id
  #replyTimer = null
  #flushScheduled = false

  #active = new Map()       // 已经开始（response.created）、还没结束的回应：run_id → 记录
  #inflight = new Map()     // 我们发出、还没等到 response.created 的 response.create：event_id → { timer }
  #queue = []               // 等当前回应结束再发的 response.create：{ response, kind, at }
  #queueTimer = null
  #drainScheduled = false

  constructor({ profile, credentials, instructions, language, voice, debug, clock, timing, video }) {
    this.#profile = profile
    this.#credentials = credentials || {}
    this.#instructions = instructions
    this.#language = language
    this.#voice = voice
    this.#debug = typeof debug === 'function' ? debug : null
    this.#timers = new Timers(clock)
    this.#T = { ...DEFAULT_TIMING, ...(profile?.session?.quirks?.timing || {}), ...(timing || {}) }
    this.#S = readSettings(profile)
    const vision = profile?.capabilities?.vision ?? 'none'
    this.#videoWanted = video && typeof video === 'object' && vision !== 'none' ? video : null
    if (this.#videoWanted) this.#S.tagged = true // 画面必须用 tagged-v1
    const audio = Object.freeze({ inputRate: profile.audio.inputRate, outputRate: profile.audio.outputRate })
    const self = this
    this.api = Object.freeze({
      profile,
      audio,
      get video() { return self.#video },
      get sessionId() { return self.#sessionId },
      appendAudio: (pcm) => this.appendAudio(pcm),
      setMuted: (muted) => this.setMuted(muted),
      say: (args) => this.say(args),
      note: (args) => this.note(args),
      answered: (args) => this.answered(args),
      resolve: (id, args) => this.resolve(id, args),
      interrupt: (args) => this.interrupt(args),
      setVideo: (args) => this.setVideo(args),
      appendVideo: (args) => this.appendVideo(args),
      close: (reason) => this.close(reason),
      on: (type, listener) => this.#emitter.on(type, listener),
    })
  }

  // ── 连接 ──

  #secrets() {
    const c = this.#credentials
    return [...new Set([c.apiKey, ...(c.secrets || [])])].filter((s) => typeof s === 'string' && s.length >= 6)
  }

  #sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      const aborted = () => voiceError('VOICE_CONNECT', 'MOSS：连接被取消', { aborted: true })
      if (signal?.aborted) { reject(aborted()); return }
      const onAbort = () => { this.#timers.cancel(h); reject(aborted()) }
      const h = this.#timers.after(ms, () => { signal?.removeEventListener('abort', onAbort); resolve() })
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** 握手；429（连接数已满）退避重试，402（余额不足）换一句看得懂的话。 */
  async #openWithRetry({ url, headers, signal, WebSocketImpl }) {
    const T = this.#T
    const secrets = this.#secrets()
    const started = this.#timers.now()
    for (let attempt = 0; ; attempt++) {
      try {
        return await openSocket({ url, headers, WebSocketImpl, signal, secrets })
      } catch (err) {
        if (err?.status === 402) {
          throw voiceError('VOICE_CONNECT', `MOSS 账户余额不足，连不上（${err.message}）。请到 MOSS 控制台充值`, { status: 402, reason: 'billing', cause: err })
        }
        if (err?.status !== 429) throw err
        const delay = T.retryDelaysMs[attempt]
        const elapsed = this.#timers.now() - started
        if (delay == null || elapsed + delay > T.retryBudgetMs) {
          throw voiceError('VOICE_CONNECT', `MOSS 的连接数已满，重试 ${attempt} 次仍然不行（同一账号最多同时 3 条连接）：${err.message}`, {
            status: 429, retryable: true, attempts: attempt + 1, cause: err,
          })
        }
        this.#debugLog({ type: 'connect.retry', status: 429, attempt: attempt + 1, delayMs: delay })
        await this.#sleep(delay, signal)
      }
    }
  }

  async open({ url, headers, signal, WebSocketImpl }) {
    this.#channel = await this.#openWithRetry({ url, headers, signal, WebSocketImpl })
    const ch = this.#channel
    this.#offs.push(ch.onJson((msg) => this.#onMessage(msg)))
    this.#offs.push(ch.onBinary((buf) => this.#onBinary(buf)))
    this.#offs.push(ch.onClose((info) => this.#onSocketClose(info)))
    this.#offs.push(ch.onError((err) => this.#onSocketError(err)))

    const T = this.#T
    const deadline = this.#timers.after(T.startTimeoutMs, () => {
      this.#failSetup(voiceError('VOICE_CONNECT', `MOSS：${Math.round(T.startTimeoutMs / 1000)} 秒内会话配置没有完成`, { retryable: true }))
    })
    const onAbort = () => this.#failSetup(voiceError('VOICE_CONNECT', 'MOSS：连接被取消', { aborted: true }))
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      // 1. 建会话
      this.#send({ action: 'attach_session', session_id: null, delegation: { type: 'none' } })
      this.#sessionId = str((await this.#expect('session_attached')).session_id)
      // 2. 音色（可选）
      if (typeof this.#voice === 'string' && this.#voice.trim()) {
        this.#send({ action: 'change_voice', voice_name: this.#voice.trim() })
        await this.#expect('voice_changed', { timeoutMs: T.voiceTimeoutMs, optional: true })
      }
      // 3. 会话配置
      const update = this.#sessionUpdate()
      this.#send({ action: 'session.update', session: update })
      const updated = await this.#expect('session.updated')
      if (typeof updated.error === 'string' && updated.error) {
        throw voiceError('VOICE_PROTOCOL', `MOSS 没有接受会话配置：${this.#redact(updated.error).slice(0, 300)}`, { vendorError: updated.error })
      }
      if (Array.isArray(updated.tools)) {
        const missing = update.tools.map((t) => t.name).filter((n) => !updated.tools.includes(n))
        if (missing.length) throw voiceError('VOICE_PROTOCOL', `MOSS 的会话配置回执里少了函数：${missing.join('、')}`)
      }
      // 4. 媒体
      if (this.#S.tagged) this.#send({ action: 'media.mode', binary_protocol: 'tagged-v1' })
      const media = {
        action: 'media.configure',
        input_audio: { format: 'pcm16', sample_rate: this.#profile.audio.inputRate },
        output_audio: { format: 'pcm16', sample_rate: this.#profile.audio.outputRate },
        playback: this.#S.playback,
      }
      if (this.#videoWanted) media.video = videoConfigure(this.#videoWanted)
      this.#send(media)
      const configured = await this.#expect('media.configured')
      if (typeof configured.error === 'string' && configured.error) {
        throw voiceError('VOICE_PROTOCOL', `MOSS 没有接受媒体配置：${this.#redact(configured.error).slice(0, 300)}`, { vendorError: configured.error })
      }
      const out = configured.output_audio
      if (out && ((out.format && out.format !== 'pcm16') || (out.sample_rate && out.sample_rate !== this.#profile.audio.outputRate))) {
        throw voiceError('VOICE_PROTOCOL', `MOSS 下行声音的格式和要的不一样：${out.format} ${out.sample_rate} Hz（要 pcm16 ${this.#profile.audio.outputRate} Hz）`)
      }
      if (configured.playback === 'server' || configured.playback === 'client') this.#S.playback = configured.playback
      if (this.#videoWanted) this.#video = negotiatedVideo(configured)
      // 5. 开麦
      this.#send({ action: 'mic_state', enabled: !this.#muted })
      this.#phase = 'live'
    } catch (err) {
      this.#phase = 'closed'
      this.#timers.clear()
      for (const off of this.#offs.splice(0)) off()
      try { this.#channel.terminate?.() } catch {}
      throw err
    } finally {
      this.#timers.cancel(deadline)
      signal?.removeEventListener('abort', onAbort)
    }
    this.#emitter.release()
    return this.api
  }

  #sessionUpdate() {
    const S = this.#S
    const { front, wire } = wireTools({ names: S.names, modes: S.modes })
    this.#front = front
    const update = { instructions: this.#instructions, tools: wire, scenario: { preset: S.scenario } }
    const lang = replyLanguage(this.#language)
    if (lang) update.reply_language = lang
    if (S.idleSeconds) update.idle_timeout_s = S.idleSeconds
    if (S.wake) update.wake_policy = { type: S.wake }
    return update
  }

  /** 等一条配置回执。optional 为 true 时超时不算错（返回 null）。 */
  #expect(action, { timeoutMs = null, optional = false } = {}) {
    if (this.#setupError) return Promise.reject(this.#setupError)
    return new Promise((resolve, reject) => {
      const w = { action, resolve, reject, timer: null }
      if (timeoutMs != null) {
        w.timer = this.#timers.after(timeoutMs, () => {
          if (this.#setupWaiter !== w) return
          this.#setupWaiter = null
          if (optional) {
            this.#debugLog({ type: 'setup.timeout', action, optional: true })
            resolve(null)
          } else {
            reject(voiceError('VOICE_CONNECT', `MOSS：等 ${action} 超时`, { retryable: true }))
          }
        })
      }
      this.#setupWaiter = w
    })
  }

  #failSetup(err) {
    if (this.#phase !== 'connecting' || this.#setupError) return
    this.#setupError = err
    const w = this.#setupWaiter
    if (!w) return
    this.#setupWaiter = null
    this.#timers.cancel(w.timer)
    w.reject(err)
  }

  // ── 小工具 ──

  #id(kind) {
    this.#seq += 1
    return `${kind}_${this.#tag}_${this.#seq}`
  }

  #debugLog(entry) {
    if (!this.#debug) return
    try { this.#debug('out', entry) } catch {}
  }

  #send(msg) {
    if (!this.#channel || this.#socketClosed || this.#phase === 'closed') return false
    if (this.#debug) {
      try { this.#debug('out', summarizeForDebug(msg)) } catch {}
    }
    return this.#channel.sendJson(msg)
  }

  #redact(text) {
    return redactSecrets(String(text ?? ''), this.#secrets())
  }

  get #live() {
    return this.#phase === 'live'
  }

  // ── 上层调用：声音 ──

  appendAudio(pcm) {
    if (!this.#live || this.#muted || !pcm || this.#socketClosed) return
    let buf = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm.buffer ? new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) : pcm)
    if (buf.length % 2) buf = buf.subarray(0, buf.length - 1)
    if (!buf.length) return
    if (this.#S.tagged) {
      const framed = Buffer.allocUnsafe(buf.length + 1)
      framed[0] = 0x00
      buf.copy(framed, 1)
      buf = framed
    }
    this.#channel.sendBinary(buf)
  }

  setMuted(muted) {
    const m = Boolean(muted)
    if (m === this.#muted) return
    this.#muted = m
    if (this.#live) this.#send({ action: 'mic_state', enabled: !m })
  }

  // ── 函数结果与回应 ──

  /**
   * 回一次函数调用的结果。reply 为 true 时要它接着回应：文档要求 response.create 的 call_ids 只能填
   * “已回传结果并收到 conversation.item.created 确认的”，所以先记下，等确认到了再一起请求（#flushReplies）。
   */
  #callOutput(rec, output, { reply = false } = {}) {
    rec.open = false
    const raw = typeof output === 'string' ? output : JSON.stringify(output ?? null)
    const text = fitContext(raw, LIMITS.output).text || '（空）'
    this.#awaitingAck.set(rec.callId, { reply })
    if (reply) this.#armReplyTimer()
    this.#send({ action: 'conversation.item.create', item: { type: 'function_call_output', call_id: rec.callId, output: text } })
  }

  #armReplyTimer() {
    if (this.#replyTimer != null) return
    this.#replyTimer = this.#timers.after(this.#T.replyAckWaitMs, () => {
      this.#replyTimer = null
      // 等不到确认的那些就不等了（服务器多半报了错）；已经确认的照样请求回应
      for (const [id, a] of this.#awaitingAck) if (a.reply) this.#awaitingAck.delete(id)
      this.#flushReplies()
    })
  }

  /**
   * 接连回来的几个结果合并成一次 response.create：还有要回应、但没收到确认的结果时先不发；
   * 都确认了，下一轮事件循环（同一批里同步回的结果都已经发出去了）把所有已确认的 call_id 放进同一个 call_ids。
   */
  #flushReplies() {
    if (this.#replyAwaited()) return
    if (!this.#readyReplies.length) {
      this.#scheduleDrain() // 不要回应的结果都确认了：排着队的 say 可以走了
      return
    }
    if (this.#flushScheduled) return
    this.#flushScheduled = true
    this.#timers.after(0, () => {
      this.#flushScheduled = false
      if (this.#replyAwaited()) return
      const ids = this.#readyReplies.splice(0)
      this.#timers.cancel(this.#replyTimer)
      this.#replyTimer = null
      if (ids.length) this.#sendResponse({ call_ids: ids }, 'reply')
      else this.#scheduleDrain()
    })
  }

  /** 还有要回应、但服务器还没确认写入的结果。 */
  #replyAwaited() {
    for (const a of this.#awaitingAck.values()) if (a.reply) return true
    return false
  }

  #onItemCreated(data) {
    const item = data?.item || {}
    const callId = str(item.call_id)
    if (callId && this.#awaitingAck.has(callId)) {
      const { reply } = this.#awaitingAck.get(callId)
      this.#awaitingAck.delete(callId)
      if (reply) this.#readyReplies.push(callId)
      this.#flushReplies()
      return
    }
  }

  // ── 回应的排队 ──
  //
  // 实测（2026-12-22）：回了函数结果（function_call_output + response.create call_ids）之后立刻再发一条
  // response.create 的 instructions，那一条会石沉大海，之后再也没有动静；等那次回应 response.ended 之后再发就好。
  // 所以我们自己发起的回应（say 的 speech / instructions）一律先看“有没有回应正在进行”：
  //   有 → 排队，等它结束（response.ended / response.interrupted / response.cancelled）再按顺序一条一条发。
  // “正在进行”：response.created 之后、结束之前的回应（不管是谁引出的）；我们发了 response.create 还没等到 response.created；
  // 回了要回应的函数结果、还没把 call_ids 的回应请求发出去。函数结果的续答（call_ids）本身不排队，是文档规定的流程。

  #busy() {
    if (this.#inflight.size || this.#replyAwaited() || this.#readyReplies.length || this.#flushScheduled) return true
    const now = this.#timers.now()
    for (const r of this.#active.values()) if (now - r.lastAt < this.#T.runStaleMs) return true
    return false
  }

  /**
   * 发一条 response.create，记成“发出去还没开始”，等 response.created 对上 event_id。
   * 例外是函数结果的续答（call_ids）：实测（2026-12-22，整条链路的消息时序）那次回应还停在调用上等结果的，
   * 结果和 call_ids 回去之后是同一次回应接着走完（约 0.7 秒后 response.ended），服务器不会为 call_ids 另发 response.created。
   * 一律等 response.created 的话，要到 responseStartWaitMs（3 秒）才放行排着的下一句，白等 3 秒。
   * 所以：发出这些调用的回应都还开着时，不登记“还没开始”，排着的下一句在那次回应结束时就走。
   */
  #sendResponse(response, kind) {
    const eventId = this.#id(kind)
    if (kind === 'reply' && Array.isArray(response?.call_ids) && response.call_ids.length && response.call_ids.every((id) => this.#resumes(id))) {
      this.#send({ action: 'response.create', event_id: eventId, response })
      // 兜底：那次回应正常约 0.7 秒就结束。过了 replyResumeWaitMs 还没有任何动静（没结束、也没出声、没再调工具），
      // 就不再当它“正在进行”，放行排着的下一句——否则要等到 queueMaxWaitMs（15 秒）。
      const runs = [...new Set(response.call_ids.map((id) => this.#calls.get(String(id))?.runId))].map((id) => this.#active.get(id)).filter(Boolean)
      const sentAt = this.#timers.now()
      this.#timers.after(this.#T.replyResumeWaitMs, () => {
        let released = false
        for (const r of runs) {
          if (r.ended || this.#active.get(r.id) !== r || r.lastAt > sentAt) continue
          this.#debugLog({ type: 'response.resume_timeout', runId: r.id })
          this.#active.delete(r.id)
          released = true
        }
        if (released) this.#scheduleDrain()
      })
      return eventId
    }
    const timer = this.#timers.after(this.#T.responseStartWaitMs, () => {
      if (!this.#inflight.delete(eventId)) return
      this.#debugLog({ type: 'response.lost', eventId, kind })
      this.#scheduleDrain()
    })
    this.#inflight.set(eventId, { timer, kind })
    this.#send({ action: 'response.create', event_id: eventId, response })
    return eventId
  }

  /** 这个调用的结果回去之后，是不是原来那次回应接着走（它还开着）。 */
  #resumes(callId) {
    const runId = this.#calls.get(String(callId))?.runId
    const r = runId ? this.#active.get(runId) : null
    if (!r || r.ended || r.cancelSent || r.serverStopped) return false
    r.lastAt = this.#timers.now()
    return true
  }

  /** 没有回应在进行就马上发，否则排队。返回 'sent' 或 'queued'。 */
  #enqueue(response, kind) {
    if (!this.#busy() && !this.#queue.length) {
      this.#sendResponse(response, kind)
      return 'sent'
    }
    this.#queue.push({ response, kind, at: this.#timers.now() })
    if (this.#queue.length === 1) this.#armQueueTimer()
    if (!this.#busy()) this.#scheduleDrain() // 前面还有排着的、但已经没有回应在进行：按顺序接着发
    this.#debugLog({ type: 'response.queued', kind, waiting: this.#queue.length })
    return 'queued'
  }

  #armQueueTimer() {
    this.#timers.cancel(this.#queueTimer)
    this.#queueTimer = null
    const head = this.#queue[0]
    if (!head) return
    const wait = head.at + this.#T.queueMaxWaitMs - this.#timers.now()
    this.#queueTimer = this.#timers.after(wait, () => {
      this.#queueTimer = null
      this.#debugLog({ type: 'response.queue_timeout', kind: this.#queue[0]?.kind })
      this.#drain(true)
    })
  }

  #scheduleDrain() {
    if (this.#drainScheduled || !this.#queue.length) return
    this.#drainScheduled = true
    this.#timers.after(0, () => {
      this.#drainScheduled = false
      this.#drain(false)
    })
  }

  /** 发出排在最前面的一条（force：不管有没有回应在进行）。 */
  #drain(force) {
    if (!this.#queue.length || !this.#live) return
    if (!force && this.#busy()) return
    const item = this.#queue.shift()
    this.#sendResponse(item.response, item.kind)
    this.#armQueueTimer()
  }

  // ── 上层调用：说、只让它知道、回应委托 ──

  /** 还开着的“交出去”的调用里最近的一个（say 的落点）。 */
  #openDelegate() {
    let best = null
    for (const rec of this.#delegates.values()) if (rec.open && (!best || rec.at >= best.at)) best = rec
    return best
  }

  say({ text, verbatim } = {}) {
    if (!this.#live) return null
    const content = String(text ?? '').trim()
    if (!content) return null
    if (verbatim === true && this.#profile.capabilities?.verbatim !== false) {
      const pieces = splitSpeech(content, LIMITS.speech).slice(0, LIMITS.speechQueue)
      let queued = false
      for (const piece of pieces) if (this.#enqueue({ speech: piece, interrupt: false }, 'say') === 'queued') queued = true
      return { via: 'speech', pieces: pieces.length, queued }
    }
    const target = this.#openDelegate()
    if (target) {
      this.#callOutput(target, content, { reply: true })
      return { via: 'call', id: target.callId }
    }
    const state = this.#enqueue({ instructions: fitChars(content, LIMITS.responseInstructions).text, interrupt: false }, 'say')
    return { via: 'instructions', queued: state === 'queued' }
  }

  note({ text } = {}) {
    if (!this.#live) return null
    const content = fitChars(String(text ?? ''), LIMITS.append).text
    if (!content) return null
    this.#send({ action: 'session.thinking.append', event_id: this.#id('note'), content })
    return { via: 'thinking' }
  }

  answered({ text } = {}) {
    const content = String(text ?? '').trim()
    if (this.#live && content) this.#send({ action: 'conversation.item.create', item: { type: 'message', id: this.#id('said'), role: 'assistant', content } })
  }

  resolve(id, { status, text } = {}) {
    if (!this.#live) return
    const rec = this.#delegates.get(String(id))
    if (!rec || rec.resolved) return
    rec.resolved = status === 'rejected' ? 'rejected' : 'accepted'
    if (!rec.open) return // 已经被 say 了结过
    const content = String(text ?? '').trim()
    if (rec.resolved === 'accepted') this.#callOutput(rec, content || DEFAULT_ACCEPTED)
    else this.#callOutput(rec, content || DEFAULT_REJECTED, { reply: Boolean(content) })
  }

  // ── 上层调用：打断 ──

  /** 上层给的 itemId，或者最近一句开口了、还没被叫停的。 */
  #runToInterrupt(itemId) {
    if (itemId != null && itemId !== '') return this.#runs.get(String(itemId)) || null
    let best = null
    for (const r of this.#runs.values()) if (r.speechStarted && !r.cancelled && (!best || r.order > best.order)) best = r
    return best
  }

  interrupt({ playedMs, itemId } = {}) {
    if (!this.#live) return
    const run = this.#runToInterrupt(itemId)
    if (!run || run.cancelled) return
    run.cancelled = true
    if (!run.ended && !run.serverStopped && !run.cancelSent) {
      run.cancelSent = true
      this.#send({ action: 'response.cancel', run_id: run.id })
    }
    if (this.#S.playback === 'client') this.#reportStopped(run, Number.isFinite(playedMs) ? Math.max(0, playedMs) : null)
    this.#stopSpeech(run)
  }

  // ── 上层调用：屏幕画面 ──

  setVideo({ source = 'screen', enabled } = {}) {
    if (!this.#live || !this.#video || VIDEO_TAG[source] === undefined) return false
    const on = Boolean(enabled)
    this.#videoOn[source] = on
    this.#videoKeyed[source] = false
    this.#send({ action: 'video.state', source, enabled: on })
    return true
  }

  /** 一整帧编码好的画面（按 session.video 的 codec）。打开之后的第一帧必须是关键帧，之前到的帧丢掉。 */
  appendVideo({ source = 'screen', data, keyframe = false, captureMs = 0 } = {}) {
    if (!this.#live || !this.#video || !this.#videoOn[source] || !data?.length || this.#socketClosed) return false
    if (!this.#videoKeyed[source]) {
      if (!keyframe) return false
      this.#videoKeyed[source] = true
    }
    const header = videoFrameHeader({ source, captureMs, keyframe })
    this.#channel.sendBinary(Buffer.concat([header, Buffer.isBuffer(data) ? data : Buffer.from(data)]))
    return true
  }

  // ── 上层调用：关闭 ──

  close(reason) {
    if (this.#closePromise) return this.#closePromise
    const why = reason ? String(reason) : 'client'
    this.#closePromise = (async () => {
      if (this.#phase === 'closed') return
      this.#phase = 'closing'
      if (!this.#socketClosed && !this.#serverClosed) {
        const done = new Promise((resolve) => { this.#closeWaiter = resolve })
        const timer = this.#timers.after(this.#T.closeTimeoutMs, () => this.#closeWaiter?.())
        if (this.#debug) { try { this.#debug('out', { action: 'session.close' }) } catch {} }
        this.#channel.sendJson({ action: 'session.close' })
        await done
        this.#timers.cancel(timer)
        this.#closeWaiter = null
      }
      if (!this.#socketClosed) {
        try { await this.#channel.close(1000, '') } catch {}
      }
      this.#finish({ code: 1000, reason: why })
    })()
    return this.#closePromise
  }

  // ── 服务器消息 ──

  #onMessage(msg) {
    if (this.#phase === 'closed' || !msg || typeof msg !== 'object') return
    if (this.#debug) {
      try { this.#debug('in', summarizeForDebug(msg)) } catch {}
    }
    const action = typeof msg.action === 'string' ? msg.action : (typeof msg.type === 'string' ? msg.type : '')
    const data = msg.data && typeof msg.data === 'object' ? msg.data : {}
    const w = this.#setupWaiter
    if (w) {
      if (action === w.action) {
        this.#setupWaiter = null
        this.#timers.cancel(w.timer)
        w.resolve(data)
        return
      }
      if (action === 'error') {
        this.#setupWaiter = null
        this.#timers.cancel(w.timer)
        w.reject(this.#vendorError(data, `等 ${w.action} 时`))
        return
      }
    } else if (this.#phase === 'connecting' && action === 'error') {
      this.#failSetup(this.#vendorError(data, '会话配置时'))
      return
    }
    switch (action) {
      case 'input.speech.started': return this.#emitter.emit('user_speech', { phase: 'start' })
      case 'input.speech.stopped': return this.#emitter.emit('user_speech', { phase: 'stop' })
      case 'input.transcript.updated': return this.#onUserText(data, false)
      case 'input.transcript.done': return this.#onUserText(data, true)
      case 'input.transcript.revised': return this.#onUserRevised(data)
      case 'input.completed': return this.#onInputCompleted(data)
      case 'response.created': return this.#onResponseCreated(data)
      case 'response.audio.started': return this.#startSpeech(this.#run(data.run_id, data))
      case 'response.audio.context': this.#pendingCtx = data; return
      case 'response.audio.done': return this.#onAudioDone(data)
      case 'response.audio.stop': return this.#onAudioStop(data)
      case 'output.transcript.updated': return this.#onAgentText(data, false)
      case 'output.transcript.done': return this.#onAgentText(data, true)
      case 'response.ended': return this.#onResponseEnded(data)
      case 'response.interrupted': return this.#onResponseInterrupted(data)
      case 'response.cancelled': return this.#onResponseCancelled(data)
      case 'response.function_call_arguments.done': return this.#onFunctionCall(data)
      case 'response.done': return this.#onResponseDone(data)
      case 'conversation.item.created': return this.#onItemCreated(data)
      case 'response.function_call.cancel_requested': return this.#onCallCancelRequested(data)
      case 'session.closing':
        this.#closingNotice = data
        return
      case 'session.closed': return this.#onServerClosed(data)
      case 'error': return this.#onServerError(data)
      default:
        // 待机和唤醒（session.paused、session.resumed）、回执（*.appended、voice_changed、conversation.item.deleted、session.tool_task.updated、pong……）只进 debug
        return
    }
  }

  #vendorError(data, when) {
    const e = data?.error && typeof data.error === 'object' ? data.error : data || {}
    const code = str(e.code)
    const detail = [code, e.message].filter(Boolean).join('：') || '（没有说明）'
    return voiceError(mapVendorError(code), this.#redact(`MOSS ${when}报错：${detail}`).slice(0, 500), { vendorCode: code })
  }

  #onServerError(data) {
    const e = data?.error && typeof data.error === 'object' ? data.error : data || {}
    const code = str(e.code)
    // 回应请求被拒（参数不对、排队满了、目标不存在）：错误里没有 event_id，按最早发出、还没开始的那条算，免得一直占着“正在进行”
    if (/invalid_response_request|response_queue_full/.test(code ?? '') && this.#inflight.size) {
      const [eventId, f] = this.#inflight.entries().next().value
      this.#timers.cancel(f.timer)
      this.#inflight.delete(eventId)
      this.#scheduleDrain()
    }
    const message = this.#redact(`MOSS 报错：${[code, e.message].filter(Boolean).join('：') || '（没有说明）'}`).slice(0, 500)
    this.#emitter.emit('error', { code: mapVendorError(code), message, fatal: false, vendorCode: code, clientEventId: str(e.client_event_id) })
  }

  // ── 用户这一侧 ──

  #turn(id) {
    let t = this.#turns.get(id)
    if (!t) {
      t = { id, text: '', done: false, completed: null, emitted: false, addressed: null, timer: null }
      this.#turns.set(id, t)
      if (this.#turns.size > 64) {
        for (const [k, old] of this.#turns) {
          if (this.#turns.size <= 48) break
          this.#timers.cancel(old.timer)
          this.#turns.delete(k)
        }
      }
    }
    return t
  }

  #onUserText(data, final) {
    const turnId = str(data.turn) ?? this.#lastTurn
    const text = typeof data.text === 'string' ? data.text : ''
    let t = null
    if (turnId) {
      this.#lastTurn = turnId
      t = this.#turn(turnId)
      if (t.done) return // 定稿之后不再变（迟到的更新、重复的定稿）
      t.text = text
      if (final) t.done = true
    }
    this.#emitter.emit('user_text', { text, final, ...(turnId ? { turnId } : {}) })
    if (final && t?.completed && !t.emitted) this.#emitTurn(t)
  }

  /** 已定稿的文字被修订：还没发 user_turn 的话用修订后的文字；user_text 定稿后不再变（contract），只进 debug。 */
  #onUserRevised(data) {
    const turnId = str(data.turn)
    if (!turnId || typeof data.text !== 'string') return
    const t = this.#turn(turnId)
    if (!t.emitted) t.text = data.text
  }

  #onInputCompleted(data) {
    const turnId = str(data.turn)
    const runId = str(data.run_id)
    if (!turnId) return // 没有有效转写的那种（实测会单独来一条 { outcome: 'no_response' }）
    if (runId) this.#runTurn.set(runId, turnId)
    const addressed = data.outcome === 'response'
    const t = this.#turn(turnId)
    if (t.emitted) {
      // 同一句先说不回应、后来又决定回应：再发一次，让上层知道
      if (addressed && !t.addressed) {
        t.addressed = true
        if (t.text.trim()) this.#emitter.emit('user_turn', { turnId, text: t.text.trim(), addressed: true })
      }
      return
    }
    t.completed = { addressed }
    if (t.done) {
      this.#emitTurn(t)
      return
    }
    // 回应的决定先到、定稿的文字还没到：等一会儿
    if (t.timer == null) {
      t.timer = this.#timers.after(this.#T.turnTextWaitMs, () => {
        t.timer = null
        if (!t.emitted && t.text.trim()) this.#emitTurn(t)
      })
    }
  }

  #emitTurn(t) {
    if (t.emitted || !t.completed) return
    this.#timers.cancel(t.timer)
    t.timer = null
    t.emitted = true
    t.addressed = t.completed.addressed
    const text = t.text.trim()
    if (!text) return
    this.#emitter.emit('user_turn', { turnId: t.id, text, addressed: t.addressed })
  }

  /** 引出这次函数调用的那句用户的话（对不上就是 null）。 */
  #userTurnOfRun(runId) {
    if (!runId) return null
    const turn = this.#runTurn.get(runId)
    return turn && this.#turns.has(turn) ? turn : null
  }

  // ── 它这一侧 ──

  #run(runId, data = {}) {
    const id = str(runId) ?? this.#lastAudioRun ?? 'run-unknown'
    let r = this.#runs.get(id)
    if (!r) {
      this.#seq += 1
      r = {
        id, order: this.#seq, turnId: str(data.turn_id), kind: str(data.kind), clientEventId: str(data.client_event_id),
        speechStarted: false, speechStopped: false, text: '', textFinal: false, audioDone: false,
        ended: false, serverStopped: false, interruptedSent: false, cancelled: false, cancelSent: false, replying: false,
        chunks: [], ackTimers: new Set(), stopTimer: null, stoppedReported: false, completedSent: false,
        lastAt: this.#timers.now(),
      }
      this.#runs.set(id, r)
      if (this.#runs.size > 64) {
        for (const [k, old] of this.#runs) {
          if (this.#runs.size <= 48) break
          if (old.ended || old.cancelled || old.serverStopped) { this.#clearRunTimers(old); this.#runs.delete(k) }
        }
      }
    }
    if (!r.turnId && data.turn_id != null) r.turnId = str(data.turn_id)
    r.lastAt = this.#timers.now()
    return r
  }

  #onResponseCreated(data) {
    const r = this.#run(data.run_id, data)
    r.kind = str(data.kind) ?? r.kind
    r.clientEventId = str(data.client_event_id) ?? r.clientEventId
    if (r.clientEventId && this.#inflight.has(r.clientEventId)) {
      this.#timers.cancel(this.#inflight.get(r.clientEventId).timer)
      this.#inflight.delete(r.clientEventId)
    }
    if (!r.ended) this.#active.set(r.id, r)
    if (!r.clientEventId && r.turnId && !r.replying) {
      r.replying = true
      this.#emitter.emit('agent_reply', { turnId: r.turnId, itemId: r.id })
    }
  }

  /** 一句回应结束了：不再算“正在进行”，排着队的可以走了。 */
  #runOver(r) {
    r.ended = true
    this.#active.delete(r.id)
    this.#scheduleDrain()
  }

  #startSpeech(r) {
    if (r.speechStarted || r.cancelled || r.cancelSent || r.serverStopped) return
    r.speechStarted = true
    this.#emitter.emit('agent_speech', { phase: 'start', itemId: r.id })
  }

  #stopSpeech(r) {
    if (!r.speechStarted || r.speechStopped) return
    r.speechStopped = true
    this.#emitter.emit('agent_speech', { phase: 'stop', itemId: r.id })
  }

  #onBinary(buf) {
    if (this.#phase === 'closed' || !buf?.length) return
    const ctx = this.#pendingCtx
    this.#pendingCtx = null
    const r = this.#run(ctx?.run_id ?? this.#lastAudioRun, ctx || {})
    this.#lastAudioRun = r.id
    if (this.#debug) {
      try { this.#debug('in', { binary: 'audio', bytes: buf.length, run_id: r.id, chunk_id: ctx?.chunk_id ?? null }) } catch {}
    }
    if (r.cancelled || r.cancelSent || r.serverStopped) return // 已经叫停的那句，后面到的声音作废
    this.#startSpeech(r)
    this.#emitter.emit('agent_audio', { pcm: buf, itemId: r.id })
    if (this.#S.playback === 'client' && ctx) this.#trackPlayback(r, ctx, buf.length)
  }

  // client 回执：按收到的时长模拟播放进度
  #trackPlayback(r, ctx, bytes) {
    const now = this.#timers.now()
    const dur = Number.isFinite(ctx.duration_ms) && ctx.duration_ms > 0 ? ctx.duration_ms : pcmMs(bytes, this.#profile.audio.outputRate)
    const start = Math.max(now, this.#playhead)
    const chunk = { id: str(ctx.chunk_id), turnId: str(ctx.turn_id) ?? r.turnId, start, end: start + dur, dur, acked: false }
    this.#playhead = chunk.end
    r.chunks.push(chunk)
    const h = this.#timers.after(chunk.end - now, () => {
      r.ackTimers.delete(h)
      this.#ackChunk(r, chunk)
      this.#maybePlaybackCompleted(r)
    })
    r.ackTimers.add(h)
  }

  #ackChunk(r, chunk) {
    if (chunk.acked || r.stoppedReported) return
    chunk.acked = true
    this.#send({ action: 'playback.chunk.completed', run_id: r.id, turn_id: chunk.turnId ?? r.turnId ?? '', chunk_id: chunk.id ?? '' })
  }

  #maybePlaybackCompleted(r) {
    if (this.#S.playback !== 'client' || !r.audioDone || r.stoppedReported || r.completedSent || r.serverStopped) return
    if (r.chunks.some((c) => !c.acked)) return
    r.completedSent = true
    this.#send({ action: 'playback.completed', run_id: r.id, turn_id: r.turnId ?? '' })
  }

  #clearRunTimers(r) {
    for (const h of r.ackTimers) this.#timers.cancel(h)
    r.ackTimers.clear()
    this.#timers.cancel(r.stopTimer)
    r.stopTimer = null
  }

  /** client 回执：报告这一句放到了哪儿（先补齐放完的块，再报队首块放了多少）。playedMs 为 null 时用模拟的进度。 */
  #reportStopped(r, playedMs) {
    this.#clearRunTimers(r)
    if (r.stoppedReported || !r.chunks.length || r.completedSent) return
    const now = this.#timers.now()
    let partial = 0
    if (playedMs == null) {
      for (const c of r.chunks) {
        if (c.end <= now) this.#ackChunk(r, c)
        else if (c.start <= now) partial = now - c.start
      }
    } else {
      let acc = 0
      for (const c of r.chunks) {
        if (acc + c.dur <= playedMs) this.#ackChunk(r, c)
        else if (acc < playedMs) partial = playedMs - acc
        acc += c.dur
      }
    }
    r.stoppedReported = true
    this.#playhead = now
    this.#send({ action: 'playback.stopped', run_id: r.id, turn_id: r.turnId ?? '', played_audio_ms: Math.round(partial), reason: 'interrupted' })
  }

  #onAudioDone(data) {
    const r = this.#run(data.run_id, data)
    r.audioDone = true
    this.#stopSpeech(r)
    this.#maybePlaybackCompleted(r)
  }

  #onAudioStop(data) {
    const r = this.#run(data.run_id, data)
    if (r.serverStopped) return
    r.serverStopped = true
    if (!r.cancelled && !r.interruptedSent && r.speechStarted) {
      r.interruptedSent = true
      this.#emitter.emit('interrupted', { itemId: r.id, reason: str(data.reason) })
    }
    this.#stopSpeech(r)
    if (this.#S.playback === 'client' && !r.stoppedReported) {
      if (r.cancelled) {
        this.#reportStopped(r, null)
        return
      }
      // 等上层清掉声音、带着实际放出的毫秒数来 interrupt()；等不到就按模拟的进度报
      for (const h of r.ackTimers) this.#timers.cancel(h)
      r.ackTimers.clear()
      this.#timers.cancel(r.stopTimer)
      r.stopTimer = this.#timers.after(this.#T.stopReportWaitMs, () => {
        r.stopTimer = null
        this.#reportStopped(r, null)
      })
    }
  }

  #onAgentText(data, final) {
    const r = this.#run(data.run_id, data)
    if (r.textFinal || (r.cancelled && !r.speechStarted)) return // 还没出声就取消了的，没有字幕
    const text = typeof data.text === 'string' ? data.text : ''
    r.text = text
    if (final) r.textFinal = true
    this.#emitter.emit('agent_text', { text, final, itemId: r.id })
  }

  #finalizeText(r, text) {
    if (r.textFinal) return
    const t = typeof text === 'string' ? text : r.text
    r.textFinal = true
    if (t && !(r.cancelled && !r.speechStarted)) this.#emitter.emit('agent_text', { text: t, final: true, itemId: r.id })
  }

  #onResponseEnded(data) {
    const r = this.#run(data.run_id, data)
    // 我们没叫停，它也没出声：服务器自己撤了
    if (data.status === 'aborted' && r.replying && !r.cancelled && !r.cancelSent && !r.speechStarted) {
      this.#emitter.emit('agent_reply', { turnId: r.turnId, itemId: r.id, withdrawn: true })
    }
    this.#runOver(r)
    this.#stopSpeech(r)
    this.#finalizeText(r)
    if (data.status === 'failed') {
      this.#emitter.emit('error', { code: 'VOICE_PROTOCOL', message: 'MOSS：这一句回应生成失败', fatal: false, itemId: r.id })
    }
  }

  /** response.cancel 撤回了一条还没开始的请求。 */
  #onResponseCancelled(data) {
    const id = str(data.client_event_id)
    const f = id ? this.#inflight.get(id) : null
    if (f) {
      this.#timers.cancel(f.timer)
      this.#inflight.delete(id)
    }
    this.#scheduleDrain()
  }

  #onResponseInterrupted(data) {
    const r = this.#run(data.run_id, data)
    this.#runOver(r)
    if (!r.cancelled && !r.interruptedSent && r.speechStarted) {
      r.interruptedSent = true
      this.#emitter.emit('interrupted', { itemId: r.id, reason: str(data.reason) })
    }
    this.#stopSpeech(r)
    // 被打断的那句，定稿是“用户实际听到的文字”
    this.#finalizeText(r, typeof data.text === 'string' ? data.text : undefined)
  }

  // ── 函数调用 ──

  #onResponseDone(data) {
    const output = Array.isArray(data?.response?.output) ? data.response.output : []
    for (const item of output) {
      if (item?.type === 'function_call') this.#onFunctionCall({ ...item, response_id: data.response?.id })
    }
  }

  #onFunctionCall(data) {
    const callId = str(data.call_id)
    if (!callId || this.#calls.has(callId)) return
    const name = str(data.name)
    const front = this.#front?.fromWire(String(name ?? '')) ?? null
    const taskId = str(data.task_id)
    const turnId = this.#userTurnOfRun(runIdOfTask(taskId)) ?? this.#userTurnOfRun(str(data.response_id))
    const rec = {
      callId, front, open: true, resolved: null, at: this.#timers.now(),
      // 发出这次调用的那次回应：同步工具的回应停在这里等结果，结果回去之后是它接着走（见 #sendResponse）
      runId: str(data.response_id) ?? runIdOfTask(taskId) ?? null,
    }
    this.#calls.set(callId, rec)
    let args = {}
    try {
      const parsed = typeof data.arguments === 'string' ? JSON.parse(data.arguments || '{}') : (data.arguments || {})
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed
    } catch {
      this.#emitter.emit('error', { code: 'VOICE_PROTOCOL', message: `MOSS：函数 ${name} 的参数不是 JSON`, fatal: false })
    }
    if (front === 'delegate') {
      const prev = taskId ? this.#taskCalls.get(taskId) : null
      if (taskId) this.#taskCalls.set(taskId, callId)
      this.#delegates.set(callId, rec)
      const request = typeof args.request === 'string' ? args.request.trim() : ''
      this.#emitter.emit('delegate', {
        id: callId, request, mode: args.mode === 'guide' ? 'guide' : 'act',
        ...(turnId ? { turnId } : {}),
        ...(prev && prev !== callId ? { revisionOf: prev } : {}),
      })
      return
    }
    if (front === 'stop') {
      this.#callOutput(rec, STOP_OUTPUT)
      this.#emitter.emit('stop', { id: callId })
      return
    }
    if (front === 'end_conversation') {
      this.#callOutput(rec, END_OUTPUT)
      this.#emitter.emit('end', { id: callId })
      return
    }
    this.#callOutput(rec, '没有这个功能。')
    this.#emitter.emit('error', { code: 'VOICE_PROTOCOL', message: `MOSS 调用了没有声明的函数：${name}`, fatal: false })
  }

  /** 服务器要求停止一次调用：被模型取消、被新版本替代或超时。“交出去”的那件事被取消时当成用户要停下。 */
  #onCallCancelRequested(data) {
    const rec = this.#calls.get(str(data.call_id))
    if (!rec || !rec.open) return
    rec.open = false
    this.#awaitingAck.delete(rec.callId)
    if (rec.front !== 'delegate') return
    const reason = String(data.reason ?? '')
    if (/supersed|revis|replac|新版本|替代|timeout|timed|超时/i.test(reason)) return
    this.#emitter.emit('stop', { id: rec.callId })
  }

  // ── 结束 ──

  #onServerClosed(data) {
    this.#serverClosed = data || {}
    this.#emitUsage(data?.usage)
    if (this.#phase === 'connecting') {
      this.#failSetup(voiceError('VOICE_CONNECT', 'MOSS：会话配置完成之前服务器就结束了会话'))
      return
    }
    if (this.#phase === 'closing') {
      this.#closeWaiter?.()
      return
    }
    // 服务器主动结束（到了 60 分钟上限，或者别的原因）：服务器发完 session.closed 会自己断，不断的话我们来断
    const ch = this.#channel
    this.#timers.after(500, () => { if (!this.#socketClosed) ch.close(1000, '').catch(() => {}) })
  }

  #emitUsage(usage) {
    if (this.#usageSent || !usage || typeof usage !== 'object') return
    this.#usageSent = true
    this.#emitter.emit('usage', {
      vendor: 'moss', final: true, sessionId: this.#sessionId,
      seconds: Number.isFinite(usage.total_duration_ms) ? usage.total_duration_ms / 1000 : null,
      ...usage,
    })
  }

  #serverCloseReason() {
    const n = this.#closingNotice
    const s = `${n?.code ?? ''} ${n?.reason ?? ''}`
    if (/limit|duration|expire|max|时长|上限/i.test(s)) return 'limit'
    return 'remote'
  }

  #onSocketClose(info) {
    this.#socketClosed = true
    const code = info?.code ?? 1006
    const why = info?.reason ? `：${this.#redact(info.reason).slice(0, 200)}` : ''
    if (this.#phase === 'connecting') {
      this.#failSetup(voiceError('VOICE_CONNECT', `MOSS：会话配置完成之前连接就断了（关闭码 ${code}${why}）`, { closeCode: code, retryable: true }))
      return
    }
    if (this.#phase === 'closing') {
      this.#closeWaiter?.()
      return
    }
    if (this.#phase === 'closed') return
    if (this.#serverClosed) {
      const reason = this.#serverCloseReason()
      const text = reason === 'limit' ? '会话到了时长上限（单次连接最长 60 分钟），服务器结束了会话' : '服务器结束了会话'
      this.#emitter.emit('error', { code: 'VOICE_CONNECT', message: `MOSS：${text}`, fatal: true, reason, vendorReason: str(this.#closingNotice?.reason) })
      this.#finish({ code, reason })
      return
    }
    this.#emitter.emit('error', { code: 'VOICE_CONNECT', message: `MOSS：连接意外断开（关闭码 ${code}${why}）`, fatal: true, reason: 'dropped' })
    this.#finish({ code, reason: 'dropped' })
  }

  #onSocketError(err) {
    if (this.#phase !== 'live') return
    this.#emitter.emit('error', { code: err?.code || 'VOICE_CONNECT', message: this.#redact(err?.message || String(err)), fatal: false })
  }

  #finish({ code, reason }) {
    if (this.#phase === 'closed') return
    for (const r of this.#runs.values()) {
      this.#clearRunTimers(r)
      this.#stopSpeech(r)
      if (!r.textFinal && r.text) this.#finalizeText(r)
    }
    for (const t of this.#turns.values()) {
      if (!t.emitted && t.completed && t.text.trim()) this.#emitTurn(t)
      this.#timers.cancel(t.timer)
    }
    this.#phase = 'closed'
    this.#timers.clear()
    for (const off of this.#offs.splice(0)) off()
    this.#emitter.emit('close', { code, reason })
  }
}

/**
 * 建一个 moss-live 会话（参数见 base.mjs 的开头）。连接建立、会话配置被服务器接受之后才返回 VoiceSession。
 * 另外的可选参数：
 *   video    { fps, maxLongSide, bitrateKbps, keyframeIntervalMs, sampleLongSide?, sampleIntervalMs?, jpegQuality?, codecs? }
 *            档案的 capabilities.vision 不是 'none' 时才在 media.configure 里协商画面；协商结果在 session.video
 *            （实测服务器会把上传的长边和码率压到 standard 预设的上限 960、1200 kbit/s）
 *   clock    { now, setTimeout, clearTimeout }（测试用）
 *   timing   覆盖 DEFAULT_TIMING（测试用）
 */
export async function connect({ profile, credentials, instructions = '', language, voice, signal, WebSocketImpl, url, debug, video, clock, timing } = {}) {
  if (!profile || profile.connector !== 'moss-live') {
    throw voiceError('VOICE_CONFIG', `moss-live 连接器收到的档案不对：${profile?.id ?? '（没有档案）'}`)
  }
  const text = String(instructions ?? '')
  if ([...text].length > LIMITS.instructions) {
    throw voiceError('VOICE_CONFIG', `给 MOSS 的说明太长：${[...text].length} 字（最多 ${LIMITS.instructions}）`)
  }
  const creds = { ...credentials, baseUrl: credentials?.baseUrl || 'https://api.mosi.cn' }
  const dial = dialOf({ profile, credentials: creds, url }, { endpoint: '/v1/realtime', query: { model: '$model' } })
  const session = new MossLiveSession({
    profile, credentials: creds, instructions: text, language, voice: voice ?? profile.session?.voice, debug, clock, timing, video,
  })
  return session.open({ ...dial, signal, WebSocketImpl })
}

export default { connect }
