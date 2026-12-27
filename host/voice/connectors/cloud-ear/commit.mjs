/**
 * 实时听写里“提交式”的那一族（OpenAI、豆包）：一条 JSON 一件事，声音用 base64 带着；说一声 commit，到此刻为止的就定稿，连接不断。
 * 配置长什么样写在档案的 session.live.setup 里（填空见 ../fill.mjs），里面要把它自己的断句关掉：哪儿算一句，只听本机的。
 */
import { failureOf } from '../../../models/connectors/base.mjs'
import { redactSecrets } from '../../../models/providers.mjs'
import { VoiceEmitter, summarizeForDebug, voiceError } from '../base.mjs'
import { openSocket, resolveWsUrl } from '../socket.mjs'
import { BEARER, fill, termsOf, urlOf, valuesOf } from '../fill.mjs'
import { Sender } from './sender.mjs'

/** 握手、配置各最多等这么久。 */
const SETUP_MS = 5000
const CLOSE_MS = 2000
const COMMIT = 'input_audio_buffer.commit'
const HEARD = 'conversation.item.input_audio_transcription.'
/** 这几种只耽误这一段；别的（没钱、密钥不对、太忙……）等下去也没用，算断了。那边出了故障也还能接着说，真断了它会关连接。 */
const ONE_TURN = new Set([null, 'bad_request', 'refused', 'too_long', 'no_vision', 'down'])

const text = (v) => (typeof v === 'string' ? v : '')

/**
 * 几家只差这几样：hello、ready 配置和它的回执；soft、read 没定稿的字在哪个事件里、怎么读出这一段到现在的全部；renames 说到一半能不能换名字，
 * 不能的，配置留到第一次送声音之前才发，那时名字已经照听到的字挑过一遍了；bye 关之前要说的话。
 */
export const DIALECTS = Object.freeze({
  openai: { hello: 'session.update', ready: 'session.updated', soft: 'delta', read: (m, before) => before + text(m.delta), renames: true },
  doubao: { hello: 'session.create', ready: 'session.created', soft: 'partial', read: (m) => text(m.partial_transcript), bye: 'session.close' },
})

/** spec 是档案的 session.live：dialect、endpoint、setup，可以有 headers、query、model、terms、languages、pace、leastMs（一段至少这么长才收，不够的补安静）。 */
export async function open({ spec, name, profile, credentials, locale, url, signal, WebSocketImpl, debug = null }) {
  const secrets = credentials.secrets ?? [credentials.apiKey]
  const values = valuesOf({ spec, profile, credentials, locale })
  const channel = await openSocket({
    url: resolveWsUrl({ override: url ?? urlOf(spec, credentials.baseUrl), query: fill(spec.query ?? {}, values) }),
    headers: fill(spec.headers ?? BEARER, values) ?? {}, WebSocketImpl, signal, secrets, timeoutMs: SETUP_MS,
  })
  const live = new CommitEar({ channel, spec, name, values, secrets, debug })
  if (DIALECTS[spec.dialect].renames) await live.configure(signal)
  return live
}

class CommitEar extends VoiceEmitter {
  #channel
  #spec
  #d
  #name
  #values
  #debug
  #redact
  #sender
  #names = []
  /** 告诉过它名字：以后没有名字了也要说一声。 */
  #told = false
  /** 配置的回执，没发过是 null。 */
  #setup = null
  #ready = false
  /**
   * 提交了、还没有下文的，先提交的在前：{ id, event, said, promise, resolve }。有的家攒到五六十秒会自己提交一段，也排在里面，
   * event 是 null：它的稿子可能在我们又提交之后才到，不排着的话，会被当成我们那段的。
   */
  #owed = []
  /** 没定稿的几段到现在的字；定稿了几段。 */
  #soft = new Map()
  #done = 0
  /** 送了多少字节：上次提交之后的，一共的。 */
  #fresh = 0
  #bytes = 0
  #tokens = 0
  #events = 0
  #bye = null
  #over = false

  constructor({ channel, spec, name, values, secrets, debug }) {
    super()
    this.#channel = channel
    this.#spec = spec
    this.#d = DIALECTS[spec.dialect]
    this.#name = name
    this.#values = values
    this.#debug = debug
    this.#redact = (s) => redactSecrets(String(s ?? ''), secrets).slice(0, 300)
    this.#sender = new Sender({ rate: values.rate, pace: spec.pace, held: true, write: (pcm) => this.#write(pcm) })
    channel.onJson((msg) => this.#onMessage(msg))
    channel.onClose(({ code, reason } = {}) => this.#gone(voiceError('VOICE_CONNECT', `${name} 断开了（${code ?? '?'}${reason ? ` ${this.#redact(reason)}` : ''}）`)))
    channel.onError((err) => this.#gone(err))
  }

  /** 发配置，等它说收下了。 */
  configure(signal) {
    if (this.#setup) return this.#setup.promise
    const setup = this.#setup = Promise.withResolvers()
    const late = setTimeout(() => this.#gone(voiceError('VOICE_CONNECT', `${this.#name} 迟迟没有接受配置`)), SETUP_MS)
    const onAbort = () => this.#gone(voiceError('VOICE_CONNECT', '连接被取消', { aborted: true }))
    signal?.addEventListener('abort', onAbort, { once: true })
    const done = () => { clearTimeout(late); signal?.removeEventListener('abort', onAbort) }
    setup.promise.then(done, done)
    this.#sendSetup()
    return setup.promise
  }

  send(pcm) {
    if (this.#over) return
    if (!this.#setup) this.configure().catch(() => {}) // 不收的话由 gone 报
    this.#sender.push(pcm)
  }

  setNames(names) {
    this.#names = names
    if (this.#setup && this.#d.renames) this.#sender.after(() => this.#sendSetup())
  }

  flush() {
    const { promise, resolve } = Promise.withResolvers()
    this.#sender.after(() => {
      if (this.#fresh === 0) { resolve(this.#owed.at(-1)?.promise); return } // 没有新的声音：空着提交会报错
      const short = ((this.#spec.leastMs ?? 0) * this.#values.rate * 2) / 1000 - this.#fresh
      if (short > 0) this.#write(Buffer.alloc(short))
      this.#fresh = 0
      this.#owed.push({ id: null, event: this.#send({ type: COMMIT }), said: null, promise, resolve })
    })
    return promise
  }

  async close() {
    if (this.#over) return null
    const usage = { seconds: this.#bytes / 2 / this.#values.rate, ...(this.#tokens ? { tokens: this.#tokens } : {}) }
    if (this.#d.bye && this.#ready) {
      const bye = this.#bye = Promise.withResolvers()
      this.#send({ type: this.#d.bye })
      const late = setTimeout(bye.resolve, CLOSE_MS)
      await bye.promise
      clearTimeout(late)
    }
    this.#hangUp()
    return usage
  }

  #sendSetup() {
    const terms = termsOf(this.#names, this.#spec.terms)
    this.#send({ type: this.#d.hello, session: fill(this.#spec.setup, { ...this.#values, terms: terms ?? (this.#told ? [] : undefined) }) })
    this.#told ||= terms !== undefined
  }

  #write(pcm) {
    this.#fresh += pcm.length
    this.#bytes += pcm.length
    this.#send({ type: 'input_audio_buffer.append', audio: pcm.toString('base64') })
  }

  /** 每条带一个编号，回这个编号：它报错的时候会说是哪一条。 */
  #send(msg) {
    const event_id = `e${++this.#events}`
    if (this.#over) return event_id
    if (this.#debug) { try { this.#debug('out', summarizeForDebug({ event_id, ...msg })) } catch {} }
    this.#channel.sendJson({ event_id, ...msg })
    return event_id
  }

  #hangUp() {
    this.#over = true
    this.#setup?.reject(voiceError('VOICE_CONNECT', '关掉了', { aborted: true }))
    this.#sender.stop()
    void Promise.resolve(this.#channel.close(1000)).catch(() => {})
  }

  #gone(err) {
    if (this.#over) return
    const opening = this.#d.renames && !this.#ready // open() 还等着：由它抛
    this.#setup?.reject(err)
    this.#hangUp()
    if (this.#bye) this.#bye.resolve()
    else if (!opening) this.emit('gone', err)
  }

  #onMessage(msg) {
    if (this.#over || !msg || typeof msg !== 'object') return
    if (this.#debug) { try { this.#debug('in', summarizeForDebug(msg)) } catch {} }
    switch (msg.type) {
      case this.#d.ready:
        if (this.#ready) return
        this.#ready = true
        this.#setup?.resolve()
        this.#sender.release()
        return
      case 'input_audio_buffer.committed':
        this.#onCommitted(msg.item_id ?? null)
        return
      case HEARD + this.#d.soft: {
        const id = this.#idOf(msg)
        const said = this.#d.read(msg, this.#soft.get(id) ?? '')
        this.#soft.set(id, said)
        // 前面还有一段没有下文：先不报，免得次序乱了
        if (said && (!this.#owed.length || this.#owed[0].id === id)) this.emit('words', { turn: id, text: said, final: false })
        return
      }
      case HEARD + 'completed':
        this.#tokens += Number(msg.usage?.total_tokens) || 0
        this.#settle(msg, text(msg.transcript).trim())
        return
      case HEARD + 'failed':
      case 'error':
      case 'session.failed':
        this.#onTrouble(msg)
        return
      case 'session.closed':
        this.#gone(voiceError('VOICE_CONNECT', `${this.#name} 结束了会话`))
        return
      default:
    }
  }

  /** 没给编号的，按第几段算。 */
  #idOf(msg) { return String(msg.item_id ?? `#${this.#done}`) }

  #onCommitted(id) {
    const ours = this.#owed.find((x) => x.id === null)
    if (ours) { ours.id = id; return }
    if (id === null) return
    const { promise, resolve } = Promise.withResolvers()
    // 我们的提交和它自己的撞在一起时，前一条回执可能对错了号：前面的都等到这一段也有下文，才算定稿
    for (const x of this.#owed) x.until = promise
    this.#owed.push({ id, event: null, said: null, promise, resolve })
  }

  /** 一段有下文了。先提交的先报：几段的下文不一定按次序回来。 */
  #settle(msg, said) {
    const id = this.#idOf(msg)
    const numbered = msg.item_id !== undefined && msg.item_id !== null
    const one = this.#owed.find((x) => x.said === null && (!numbered || x.id === msg.item_id))
    if (!one) { this.#report(id, said); return } // 带着编号又没有回执过的，是它自己提交的，不能抵我们那段
    Object.assign(one, { id, said })
    this.#clear()
  }

  #clear() {
    while (this.#owed.length && this.#owed[0].said !== null) {
      const { id, said, resolve, until } = this.#owed.shift()
      this.#report(id, said)
      resolve(until)
    }
  }

  #report(id, said) {
    this.#done++
    this.#soft.delete(id)
    if (said) this.emit('words', { turn: id, text: said, final: true })
  }

  #onTrouble(msg) {
    const e = msg.error && typeof msg.error === 'object' ? msg.error : msg
    const err = voiceError('VOICE_PROTOCOL', `${this.#name} 报错：${this.#redact([e.code, e.message].filter(Boolean).join('：'))}`, { codes: [e.code, e.type].filter(Boolean).map(String) })
    if (!this.#ready || msg.type === 'session.failed' || !ONE_TURN.has(failureOf(err))) { this.#gone(err); return }
    if (msg.type === HEARD + 'failed') { this.#settle(msg, ''); return } // 这一段没转出来：当它没话可说
    const refused = this.#owed.find((x) => x.event && x.said === null && [e.event_id, msg.event_id].includes(x.event)) // 这次提交它没收
    if (refused) { refused.said = ''; this.#clear() }
  }
}
