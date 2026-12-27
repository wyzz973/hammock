/**
 * 会话连接器：本机听写（协议族 on-device，docs/dev/screen.md 第 4 节）。
 *
 * 不连任何服务，也没有模型：音频进程的本机听写听到什么，这里整理成一句一句的话，用 VoiceSession 的用户事件报给语音前台。
 * 不出声、没有工具、没有画面。所以多两个入口，少一整套出口：
 *
 *   session.heard({ n, text, final })   音频进程的 heard。一段话到现在为止的字，停顿 0.2 秒定稿；定稿是空的，说明先给的字不作数
 *   session.speaking(on)                音频进程的 speaking：开口、停下。比字早，用来知道他还在说
 *   session.hint(names)                 屏幕上看得见的名字。听写把它们写成同音字的，换回屏幕上的写法（../hearing/names.mjs）。系统的识别自己有个
 *                                       收提示词的入口（contextualStrings），对现在用的这一种不起作用（2026-12-25 试过）
 *   say() 一律失败，前台据此把要说的话写成字幕；note、interrupt、resolve、画面那几样什么也不做
 *
 * 一句话：
 *   第一次有字      user_speech start。只有声音没有字的（关门、咳嗽）不报：一直开着听，不能响一声就把会话叫起来
 *   字变了          user_text { text, stable, final: false }。text 从句首给全，stable 是到第几个字为止不会再变（定稿的几段），
 *                   后面的是还在说的几个字，会回头改
 *   0.6 秒没有声音  （停在半句上的等 1.2 秒）user_speech stop、user_text { final: true }、user_turn { addressed: true }。是不是叫它做事，由动手的模型看着画面判断
 *   不作数          user_text 定稿成空的，不报 user_turn：先给的字收回了、静音时话说到一半、中间漏听了一段（再报一个 clipped）
 */
import { countWords, isComplete } from '../../core/clauses.mjs'
import { NOTHING_HEARD, addHeard } from '../hearing/ear.mjs'
import { addNames, closestNames, respell } from '../hearing/names.mjs'
import { VoiceEmitter, voiceError } from './base.mjs'

/** 不要密钥：index.mjs 看到它就不去读本机存的那些。 */
export const needsCredentials = false

/** 听写定稿之后这么久没有新的声音，这句话就说完了。没有量过，照约定取的：短了会把停一下再说的话切成两句，长了每句都多等。 */
export const TURN_END_MS = 600
/** 停在半句上的（“帮我找一把”“把音量调到”）多半在想词，多等一会儿：当成说完了，压着的步骤会照着半句话做。 */
export const HALF_END_MS = 1200
/** 说完一段之后又有声音，却一直没有字：是杂音，不再等。没有量过；第一个字比开口晚多少见 host/voice/README.md 的实测。 */
export const NOISE_MS = 1500
/** 停下之后，没定稿的字最多等这么久。听写催 3 秒不回就会自己重开，那一段从此没有下文。 */
export const LOST_MS = 3500
/** 一句话最长多少个字：旁边放着播客时没有停够 0.6 秒的时候，而每次都从句首给全。 */
export const MAX_CHARS = 400

/** 这句话说完了：末尾的逗号换成句号。听写听出是在问的，留着问号；整句没有一个汉字的用英文标点。云端听写也用。 */
export function closed(text, asking) {
  const body = text.replace(/[\s，]+$/u, '')
  if (!body) return ''
  const latin = !/\p{Script=Han}/u.test(body)
  return body + (asking ? (latin ? '?' : '？') : (latin ? '.' : '。'))
}

export class OnDeviceSession {
  #emitter = new VoiceEmitter()
  #knows
  #setTimeout
  #clearTimeout
  #seq = 0
  /** 正在说的这一句：{ id, heard, draft, asking, sent, broken }。id 在第一次有字时才给；broken 是中间漏听了一段，这句已经作废。 */
  #turn = null
  /** 上一段定稿的编号；null 是刚开始听，编号从哪儿起都行。 */
  #last = null
  #sounding = false
  #names = []
  #timer = null
  #muted = false
  #closed = false

  constructor({ profile, knows = () => false, setTimeout: setT = globalThis.setTimeout, clearTimeout: clearT = globalThis.clearTimeout }) {
    this.profile = profile
    this.audio = { inputRate: profile.audio.inputRate, outputRate: profile.audio.outputRate }
    this.video = null
    this.#knows = knows
    this.#setTimeout = (fn, ms) => setT(fn, ms)
    this.#clearTimeout = (h) => clearT(h)
  }

  on(type, listener) { return this.#emitter.on(type, listener) }

  // ───────────── 听到的 ─────────────

  heard({ n, text = '', final = false }) {
    if (this.#closed || this.#muted) return
    const skipped = this.#last !== null && n > this.#last + 1
    if (final) this.#last = n
    if (skipped && this.#turn) this.#break()
    const turn = this.#turn ?? (text ? (this.#turn = { id: null, heard: NOTHING_HEARD, draft: '', asking: false, sent: null, broken: false }) : null)
    if (!turn) return
    const said = respell(text, closestNames(this.#names, text))
    turn.draft = final ? '' : said
    if (final && text) {
      turn.heard = addHeard(turn.heard, said, { knows: this.#knows })
      turn.asking = /[?？]\s*$/.test(text)
    }
    this.#show(turn)
    // 先给的字收回了，这句又没有别的；或者长得不像一句话了
    if (final && (!turn.heard.text || turn.heard.text.length >= MAX_CHARS)) this.#finish()
    else this.#wait()
  }

  speaking(on) {
    if (this.#closed || this.#muted) return
    this.#sounding = on
    this.#wait()
  }

  hint(names) { this.#names = addNames(this.#names, names) }

  /** 把说到现在的字报出去；和上次一样就不报。 */
  #show(turn) {
    if (turn.broken) return
    const stable = turn.heard.text.length
    // 还在说的几个字接在后面，接法和定稿时一样；末尾的逗号是“说全了”的意思，它还不算
    const text = turn.draft ? addHeard(turn.heard, turn.draft, { knows: this.#knows }).text.replace(/，$/, '') : turn.heard.text
    if (`${stable} ${text}` === turn.sent || countWords(text) === 0) return
    turn.sent = `${stable} ${text}`
    if (!turn.id) {
      turn.id = String(++this.#seq)
      this.#emitter.emit('user_speech', { phase: 'start' })
    }
    this.#emitter.emit('user_text', { text, stable, final: false, turnId: turn.id })
  }

  /** 再等多久没有动静，这句话就到此为止。还在说着的不定：等他停下。 */
  #wait() {
    if (this.#timer !== null) this.#clearTimeout(this.#timer)
    this.#timer = null
    const turn = this.#turn
    if (!turn || (this.#sounding && turn.draft)) return
    const { text } = turn.heard
    const ms = turn.draft ? LOST_MS : this.#sounding ? NOISE_MS : countWords(text) > 1 && !isComplete(text) && !this.#knows(text) ? HALF_END_MS : TURN_END_MS
    this.#timer = this.#setTimeout(() => { this.#timer = null; this.#finish() }, ms)
  }

  /** 这句话说完了。只算定稿的字：没等到定稿的不能当真。 */
  #finish() {
    const turn = this.#take()
    if (!turn?.id || turn.broken) return
    const text = closed(turn.heard.text, turn.asking && !turn.draft)
    this.#end(turn, text)
    if (text) this.#emitter.emit('user_turn', { turnId: turn.id, text, addressed: true })
  }

  /** 中间漏听了一段。漏的可能正好是“不要”，照着剩下的做比不做糟得多：这句作废，请他再说一遍，停够了再从头听。 */
  #break() {
    const turn = this.#turn
    if (turn.broken) return
    if (turn.id) {
      this.#end(turn, '')
      this.#emitter.emit('clipped', {})
    }
    turn.broken = true
  }

  #end(turn, text) {
    this.#emitter.emit('user_speech', { phase: 'stop' })
    this.#emitter.emit('user_text', { text, final: true, turnId: turn.id })
  }

  #take() {
    const turn = this.#turn
    this.#turn = null
    this.#wait()
    return turn
  }

  // ───────────── VoiceSession 的其余部分 ─────────────

  /** 静音：说好了的马上算说完（说完“点下一页”就点静音是正常用法），说到一半的作废。 */
  setMuted(muted) {
    if (this.#closed || this.#muted === Boolean(muted)) return
    this.#muted = Boolean(muted)
    this.#sounding = false
    this.#last = null // 静音时作废的一段也占一个编号，不是漏听
    if (!this.#turn?.draft) { this.#finish(); return }
    const turn = this.#take()
    if (turn.id && !turn.broken) this.#end(turn, '')
  }

  async say() {
    throw voiceError('VOICE_PROTOCOL', '本机听写不出声：要说的话写成字幕')
  }

  async note() {}
  resolve() {}
  interrupt() {}
  appendAudio() {}
  setVideo() {}
  appendVideo() {}

  async close(reason = null) {
    if (this.#closed) return
    this.#closed = true
    this.#take()
    this.#emitter.emit('close', { reason })
  }
}

/** 没有什么可连的，马上就好。knows：本机直接认得出的短口令（同步），按字面像没说完的“全选”靠它认出来。 */
export async function connect({ signal, ...options }) {
  if (signal?.aborted) throw voiceError('VOICE_CONNECT', '连接被取消', { aborted: true })
  return new OnDeviceSession(options)
}
