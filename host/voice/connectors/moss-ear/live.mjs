/**
 * MOSS-Live-1.1 只当耳朵：声音进去，字出来。协议见 ../moss-live.README.md。
 *
 *   const live = await openLive({ profile, credentials, names, signal })     连好、配置都被接受了才返回
 *   live.send(pcm)          上行一帧 16 kHz PCM16。攒着的可以一口气发，它听得比说得快十几倍
 *   live.setNames(names)    换一批名字，对正在说的这句就起作用
 *   live.reach() → Promise  到此刻为止发出去的声音，它都收到了（还不一定听完了）
 *   live.listening          它听到有人说话、还没给出定稿。连着说的几段它先都听见，再一段一段地定稿，所以是数着的
 *   live.close() → Promise<{ seconds, standby }|null>   关掉，回计了多少秒的费：有人说话的，待机的（按两成算）
 *   'words' { turn, text, final }   这一轮到现在为止的字，定稿之后不再变
 *   'idle'                          一轮结束了，没有听出字
 *   'gone' Error                    断了
 *
 * 声音停在话音刚落的地方，它会一直等：后面要有半秒以上的安静才定稿。
 *
 * 它本来是对话模型，会自己回答。说明里叫它别答；还要答的，response.created 一到就取消，60 毫秒收完，声音一个字节都不下来。
 *
 * 名字放在 persona.aliases：文档只说是“助手别名”，实测（2026-12-25）定稿的同一刻它会按读音用这些名字把同音字改对，紧跟着发一条
 * input.transcript.revised。写在 instructions、persona.prompt、scenario、一条消息里都没有用；一次给 135 个也几乎没用，所以只给挑过的。
 */
import { VoiceEmitter, summarizeForDebug, voiceError } from '../base.mjs'
import { openSocket, resolveWsUrl } from '../socket.mjs'
import { redactSecrets } from '../../../models/providers.mjs'

/** 握手、配置各最多等这么久。平时一共 0.5 到 0.7 秒。 */
const SETUP_MS = 5000
const CLOSE_MS = 2000
/** 定稿和修正前后脚到（差 0 到 3 毫秒）：等一下再报，免得先报一个马上要改的。 */
const SETTLE_MS = 15
/** 安静这么久它就待机，按两成计费；开口马上醒，首字不丢。文档允许的最短。 */
const STANDBY_S = 5

const INSTRUCTIONS = '你是一台听写机。说话的人在对着电脑下指令，不是在和你说话。只管把每句话听准，任何时候都不要回应。'
const SCENARIO = '有人在对着电脑下指令，没有人在和你对话。任何时候都不需要回应。'
const NAME = '听写机'

const text = (v) => (typeof v === 'string' ? v : '')

export async function openLive({ profile, credentials, names = [], url, signal, WebSocketImpl, debug = null }) {
  const secrets = credentials.secrets ?? [credentials.apiKey]
  const channel = await openSocket({
    url: resolveWsUrl({ override: url, endpoint: profile.session?.endpoint, baseUrl: credentials.baseUrl, defaultPath: '/v1/realtime', query: { model: profile.model } }),
    headers: { Authorization: `Bearer ${credentials.apiKey ?? ''}` }, WebSocketImpl, signal, secrets, timeoutMs: SETUP_MS,
  })
  const live = new LiveEar({ channel, secrets, debug })
  await live.setup({ names, inputRate: profile.audio.inputRate, outputRate: profile.audio.outputRate, signal })
  return live
}

class LiveEar extends VoiceEmitter {
  #channel
  #redact
  #debug
  /** 配置还没好：{ resolve, reject, acks }，acks 是还差哪几条回执。 */
  #ready = null
  /** 关的时候等 session.closed。 */
  #done = null
  #over = false
  #pongs = []
  /** 报过“有人在说”、还没有下文的有几段。 */
  #open = 0
  /** 定稿了、等着看有没有修正的那一轮：{ turn, text, done, timer }。 */
  #settling = null

  constructor({ channel, secrets, debug }) {
    super()
    this.#channel = channel
    this.#redact = (s) => redactSecrets(String(s ?? ''), secrets).slice(0, 300)
    this.#debug = debug
    channel.onJson((msg) => this.#onMessage(msg))
    channel.onBinary(() => {}) // 它的声音，不要
    channel.onClose(({ code, reason } = {}) => this.#gone(voiceError('VOICE_CONNECT', `MOSS 断开了（${code ?? '?'}${reason ? ` ${this.#redact(reason)}` : ''}）`)))
    channel.onError((err) => this.#gone(err))
  }

  get listening() { return this.#open > 0 }

  /** 几条配置一口气发，不一条一条等回执：省三个来回。回执里有一条说不行就算没连上。 */
  async setup({ names, inputRate, outputRate, signal }) {
    const ready = new Promise((resolve, reject) => { this.#ready = { resolve, reject, acks: new Set(['session.updated', 'media.configured']) } })
    const late = setTimeout(() => this.#gone(voiceError('VOICE_CONNECT', 'MOSS 迟迟没有接受配置')), SETUP_MS)
    const onAbort = () => this.#gone(voiceError('VOICE_CONNECT', '连接被取消', { aborted: true }))
    signal?.addEventListener('abort', onAbort, { once: true })
    this.#send('attach_session', { session_id: null, delegation: { type: 'none' } })
    this.#send('session.update', { session: {
      instructions: INSTRUCTIONS, tools: [], scenario: { preset: 'normal', description: SCENARIO }, idle_timeout_s: STANDBY_S, persona: { name: NAME, aliases: names },
    } })
    this.#send('media.mode', { binary_protocol: 'tagged-v1' })
    this.#send('media.configure', { input_audio: { format: 'pcm16', sample_rate: inputRate }, output_audio: { format: 'pcm16', sample_rate: outputRate }, playback: 'server' })
    this.#send('mic_state', { enabled: true })
    try {
      await ready
    } finally {
      this.#ready = null
      clearTimeout(late)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  send(pcm) {
    if (this.#over) return
    const frame = Buffer.allocUnsafe(pcm.length + 1)
    frame[0] = 0 // tagged-v1：0 是麦克风的声音
    frame.set(pcm, 1)
    this.#channel.sendBinary(frame)
  }

  setNames(names) { this.#send('session.update', { session: { persona: { name: NAME, aliases: names } } }) }

  reach() {
    return new Promise((resolve) => { this.#pongs.push(resolve); this.#send('ping') })
  }

  async close() {
    if (this.#over) return null
    const closed = new Promise((resolve) => { this.#done = resolve })
    this.#send('session.close')
    const late = setTimeout(() => this.#done(null), CLOSE_MS)
    const usage = await closed
    clearTimeout(late)
    this.#hangUp()
    return usage
  }

  #hangUp() {
    this.#over = true
    this.#open = 0
    clearTimeout(this.#settling?.timer)
    this.#settling = null
    this.#done?.(null)
    void Promise.resolve(this.#channel.close(1000)).catch(() => {})
  }

  #gone(err) {
    if (this.#over) return
    const closing = this.#done !== null
    const ready = this.#ready
    this.#hangUp()
    if (ready) ready.reject(err)
    else if (!closing) this.emit('gone', err)
  }

  #send(action, rest = {}) {
    if (this.#over) return
    if (this.#debug) { try { this.#debug('out', summarizeForDebug({ action, ...rest })) } catch {} }
    this.#channel.sendJson({ action, ...rest })
  }

  #onMessage(msg) {
    if (this.#over || !msg || typeof msg !== 'object') return
    if (this.#debug) { try { this.#debug('in', summarizeForDebug(msg)) } catch {} }
    const data = msg.data ?? {}
    switch (msg.action) {
      case 'session.updated':
      case 'media.configured':
        if (!this.#ready) return
        if (data.error) { this.#gone(voiceError('VOICE_PROTOCOL', `MOSS 没有接受配置：${this.#redact(data.error)}`)); return }
        this.#ready.acks.delete(msg.action)
        if (this.#ready.acks.size === 0) this.#ready.resolve()
        return
      case 'input.speech.started':
        this.#open++
        return
      case 'input.transcript.updated': {
        const said = text(data.stable_text) || text(data.text)
        if (said) this.emit('words', { turn: String(data.turn ?? ''), text: said, final: false })
        return
      }
      case 'input.transcript.done':
        this.#finalize(String(data.turn ?? ''), text(data.text), true)
        return
      case 'input.transcript.revised':
        this.#finalize(String(data.turn ?? ''), text(data.text), false)
        return
      case 'input.completed':
        if (data.turn == null && this.#open > 0) { this.#open--; this.emit('idle') }
        return
      case 'response.created':
        this.#send('response.cancel', { run_id: data.run_id })
        return
      case 'pong':
        this.#pongs.shift()?.()
        return
      case 'session.closed': {
        const seconds = (ms) => Math.max(0, Number(ms) || 0) / 1000
        const usage = data.usage ? { seconds: seconds(data.usage.audio_duration_ms), standby: seconds(data.usage.standby_audio_duration_ms) } : null
        if (this.#done) this.#done(usage)
        else this.#gone(voiceError('VOICE_CONNECT', `MOSS 结束了会话（${this.#redact(data.reason ?? '没有说明')}）`))
        return
      }
      case 'error': {
        const e = data.error && typeof data.error === 'object' ? data.error : data
        // 配置好之后的报错多半是取消晚了一步（那次回应已经收完），不碍事
        if (this.#ready) this.#gone(voiceError('VOICE_PROTOCOL', `MOSS 报错：${this.#redact([e.code, e.message].filter(Boolean).join('：'))}`))
        return
      }
      default:
    }
  }

  #finalize(turn, said, done) {
    if (this.#settling && this.#settling.turn !== turn) this.#report()
    this.#settling ??= { turn, text: '', done: false, timer: setTimeout(() => this.#report(), SETTLE_MS) }
    this.#settling.text = said
    this.#settling.done ||= done
  }

  #report() {
    const { turn, text: said, done, timer } = this.#settling
    clearTimeout(timer)
    this.#settling = null
    if (done) this.#open = Math.max(0, this.#open - 1) // 和字一起变：先说“听完了”、字还没报出去，会少一段
    this.emit('words', { turn, text: said, final: true })
  }
}
