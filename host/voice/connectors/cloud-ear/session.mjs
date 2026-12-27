/**
 * 云端听写的会话：只听不说，用法和 on-device 一样（heard、speaking、hint、setMuted 进来，user_speech、user_text、user_turn 出去），
 * 只是交给会话的字换成云端听的。哪一家、怎么连，由建它的人给的两个函数定，这里不知道：open 连实时的，ask 问整段的，可以只有一个。
 * 比 on-device 多：
 *
 *   session.appendAudio(pcm)   麦克风的每一帧
 *   'source' { source, why? }  交出去的字换了一家：档案的 provider，或者 'local' 加上为什么：no_key、no_base（有密钥，还差地址）、auth、
 *            billing、region、model（用不了这个型号）、busy（说请求太多）、certificate（这台电脑不认它的证书）、down（那边出了故障）、
 *            unreachable、slow、long（这句超过它收的长度）、capped（这一小时听得够多了）
 *   'ear'    { turnId, via, ms, local, live?, upload? }   一句话定下来了：用的谁的（live、upload、local；stop 是照本机的“停”算，short 是
 *            云端没听出来、一两个字的照本机的，none 是云端说没有话）、停下之后多久、各自听成了什么。进轨迹，好回头看
 *   'usage'  { final: true, via: 'live'|'upload', seconds, standby?, tokens? }
 *
 * 一句话有三只耳朵在听：
 *   本机听写  什么时候算一句、说完没有，全听它的（on-device.mjs 原样拿来用）。它的字只在云端的到之前先显示着，不交给会话。
 *             喊停例外：前台看见没定稿的“停”就先停手，不等
 *   实时      交出去的字。停下约 0.5 秒定稿，赶在“算说完了”（0.8 秒）前面，所以平时不多等
 *   整段      整句送过去再问。两样都有的时候它是备用，慢一两秒：实时的连不上、没听出来、迟迟不回，或者和本机听的对不上。
 *             一两个字的最容易听错，本机一听完就先问着，对得上就不要了。只有它的时候，他每停一下就把说到现在的问一遍
 * 都不行才交本机听到的，并且报 source，不悄悄顶。
 *
 * 声音什么时候出这台机器：本机真听出了字，才把这句从头补过去、接着送到说完；关门、敲键盘、咳嗽都不送。连接在声音持续 0.24 秒时先建好
 * （要半秒，这时不带声音），说完 5 秒没有下一句就断开。
 *
 * 实时接口的事件里没有时间，分不出哪一轮是哪一句的。所以一句一句地送：前一句没有着落，后一句的声音先攒着。
 *
 * 数字是 2026-12-25 用合成的普通话、对着 MOSS 量的，题目和跑法在 bench/ear/，结果在 host/voice/README.md 的“MOSS 听写”。
 */
import { splitClauses } from '../../../core/clauses.mjs'
import { soundTail, sounds } from '../../../core/sound.mjs'
import { isStopSaid } from '../../../core/stop-phrases.mjs'
import { NOTHING_HEARD, addHeard } from '../../hearing/ear.mjs'
import { MAX_TERMS, addNames, apart, closestNames, respell, tooCommon } from '../../hearing/names.mjs'
import { toSimplified } from '../../hearing/simplified.mjs'
import { VoiceEmitter, mostChars, voiceError } from '../base.mjs'
import { OnDeviceSession, closed } from '../on-device.mjs'

/** 照 MOSS 量的定。giveUpMs 和 leadMs 各家不一样，档案的 session.timing 能盖过去。 */
export const TIMING = Object.freeze({
  ringMs: 1600,             // 本机听出第一个字比开口晚 0.5 到 0.8 秒：平时留着最近这么久，听出来了从这里补起
  leadMs: null,             // 从开口往前只补这么久；不写就把留着的都补过去。只能照说话的速度收的要写 300：补多了，说完了还追不上
  connectMs: 240,           // 声音持续这么久就先连上。敲一下键盘、碰一下杯子都不到
  noiseMs: 1500,            // 停下这么久还没有字：不是说话
  humMs: 4000,              // 一直响着、一直没有字：放着音乐之类的
  deafMs: 300_000,          // 刚为杂音白连过一次：这么久之内等听出字了再连
  startMs: 300,             // 声音都收到了，它报“有人在说”还要晚几十毫秒
  hedgeMs: 700,             // 算说完了，实时的还没定稿：再等这么久就同时去问整段转写。量过的 89 句里最慢的一句是 0.65 秒
  giveUpMs: 4500,           // 算说完了这么久，两边都没有字：用本机的
  sourMs: 30_000,           // 刚白等过一场：这么久之内不再干等，实时的最多等 graceMs，整段的先不问。云端一赶上就恢复
  graceMs: 300,
  refusedMs: 300_000,       // 密钥不对、余额不足、用不了这个型号：过这么久再试
  busyMs: 60_000,           // 说请求太多了：这么久之内不抢先问，只问说完的整句
  lingerMs: 5000,           // 说完之后这么久没有下一句就断开。不能再长：MOSS 要静 5 秒才按待机算钱，重连又是趁他说话的时候做的，不耽误
  liveMsPerHour: 1_200_000, // 实时的一小时最多连这么久，MOSS 是 ¥0.25 一分钟：旁边一直放着节目时会没完没了地听。超了走整段转写，¥2 一小时
})

const FRAME_MS = 20
/**
 * 本机一听到说全了的一段停住，就逼实时的定稿：说到一半的分句也能早点交出去。有 flush 的说一声就行；没有的（MOSS）要听到半秒安静
 * 才定稿，没定稿的字又比人说话晚一两秒，就把这半秒安静一口气补给它：这么多帧。
 */
const HUSH_FRAMES = 30
/** 还在说的时候，隔这么久挑一次名字（一次要和几百个比读音）；停下来马上挑：定稿的那一刻就要用。 */
const NAMES_EVERY_MS = 250
/** 这么短的，差一个音就是另一个口令。 */
const SHORT = 3
/** 长的句子，两边听的差过这么多，就不敢信实时的。平时同一句话差 0.05 上下。 */
const FAR = 0.25
/** 没有实时的时候，他一停就先问着；说得比这还久的等说完再问：每停一下都把整句重传一遍，传的比说的多好几倍。 */
const AHEAD_FRAMES = 10_000 / FRAME_MS
/** 对齐花的时间是字数的平方：说到这么长，没定稿的几个字就不显示了。 */
const LONG = 300
/** 不是等一等就好的。 */
const REFUSED = new Set(['auth', 'billing', 'region', 'model'])
/** 用不了是为什么：缺省只分得出三种。报错说得更细的厂商，建会话的时候另给 whyOf。 */
const plainWhy = (err) => (err?.status === 402 ? 'billing' : err?.code === 'VOICE_AUTH' ? 'auth' : 'unreachable')

const ENDED = /[，。；！？,;!?]\s*$/u
const bare = (text) => String(text ?? '').replace(/[\s\p{P}\p{S}]+/gu, '')
const asks = (text) => /[?？]\s*$/.test(text)
const isShort = (...texts) => texts.every((t) => sounds(t).length <= SHORT)
const doubtful = (said, local) => apart(said, local) > (isShort(said, local) ? 0 : FAR)
const hanCount = (text) => text.match(/\p{Script=Han}/gu)?.length ?? 0

/** said 后面接上 local 比它多听到的那一截，原来在哪儿断句还在哪儿断。对不上的按字数算：只是先显示着。 */
function extend(said, local) {
  if (said.length > LONG) return said
  const tail = soundTail(said, local)
  let at = tail === null ? sounds(local)[sounds(said).length]?.from ?? local.length : local.length - tail.length
  if (/\d[:：]$/.test(local.slice(0, at)) && /^\d\d/.test(local.slice(at))) at += 2 // “十”说的是整个 10:00
  if (at >= local.length) return said
  const before = local.slice(0, at)
  return said + (ENDED.test(said) ? '' : ENDED.test(before) ? '，' : /\s$/.test(before) ? ' ' : '') + local.slice(at)
}

/**
 * 没有 flush 的，逼它定稿之后，没定稿的那几条会从这句话的开头重新报起，还落后一两秒。told 是已经定稿的，回 text 里真正多出来的那一截；
 * 对不上的是新说的，原样留着。
 */
function unheard(told, text) {
  if (!told) return text
  if (told.length > LONG || soundTail(text, told) !== null) return ''
  return soundTail(told, text) ?? text
}

export class CloudEarSession {
  #emitter = new VoiceEmitter()
  #inner
  #o
  #t
  #now
  #setTimeout
  #clearTimeout
  #knows
  #simplify
  #muted = false
  #closed = false

  /** 还没有着落的几句，先说的在前。只有第一句的声音在送；最后一句没有 ended 的话，是正在说的。 */
  #said = []
  #sounding = false
  #stoppedAt = -Infinity
  /** 还没听出字来的声音，最近的一段；这一阵响起来之后有几帧。 */
  #ring = []
  #fresh = 0
  #names = []
  #timers = {}

  #live = null
  #opening = null
  /** 上次告诉它的名字。 */
  #told = ''
  /** 这条连接上，前面几句用过的轮次：迟到的修正不能算到后一句头上。 */
  #spent = new Set()
  /** 连着的几段时间 { from, to }，还连着的 to 是 null。 */
  #spans = []
  /** 上一句话什么时候有的着落；为杂音白连过，到什么时候为止不再抢先连。 */
  #usedAt = -Infinity
  #deafUntil = -Infinity

  #source
  /** 最近一次用不了云端是为什么。 */
  #trouble = null
  #refusedUntil = -Infinity
  #busyUntil = -Infinity
  #sourUntil = -Infinity

  /**
   * @param {Object} o
   * @param {Function} [o.open]   连实时的：({ profile, credentials, url, signal, WebSocketImpl, debug }) → Promise<live>。live 有 send(pcm)、
   *   setNames(names)、close() → Promise<用量|null>，报 'words' { turn, text（这一轮到现在的全部）, final } 和 'gone' Error。
   *   有 flush() → Promise 的：到此刻为止的都定稿、都报完了才回（没听出字也回，断了就不回）；一轮就是两次 flush 之间，前一轮定稿之前
   *   不报后一轮的，不然拼出来次序是反的。没有的要像 MOSS 那样有 reach()、listening 和 'idle'
   * @param {Function} [o.ask]    问整段的：({ profile, credentials, pcm, names, signal }) → Promise<{ text, seconds }>
   * @param {(err:Error)=>string} [o.whyOf]   那两个失败了是为什么，回 source 里的一种
   * @param {string} [o.lacking]  没有 credentials 是差什么：no_key 或者 no_base
   * @param {Function} [o.warm]   没有实时的：有人出声了，先把连接连好
   * @param {boolean} [o.early]   没有实时的：他说到一半先问的那几次回来了，就把字交出去
   * @param {boolean} [o.hintShort]   一两个字的，把本机听到的也当名字给它
   * @param {number} [o.longestS]     整段最多收多少秒
   */
  constructor({ profile, credentials = null, lacking = 'no_key', language = 'zh-CN', url, WebSocketImpl, debug = null, knows = () => false, timing = {}, now = Date.now,
    setTimeout: setT = globalThis.setTimeout, clearTimeout: clearT = globalThis.clearTimeout,
    open = null, ask = null, whyOf = plainWhy, warm = null, early = false, hintShort = false, longestS = Infinity }) {
    this.profile = profile
    this.audio = { inputRate: profile.audio.inputRate, outputRate: profile.audio.outputRate }
    this.video = null
    this.#source = profile.provider
    this.#o = {
      open, ask, whyOf, warm, early: early && !open, hintShort, longest: longestS * (1000 / FRAME_MS),
      still: Buffer.alloc((FRAME_MS * profile.audio.inputRate * 2) / 1000), to: { profile, credentials }, lacking, extra: { url, WebSocketImpl, debug },
    }
    this.#t = { ...TIMING, ...timing }
    this.#now = now
    this.#setTimeout = (fn, ms) => setT(fn, ms)
    this.#clearTimeout = (h) => clearT(h)
    this.#knows = knows
    this.#simplify = /^zh-(?:TW|HK|MO|Hant)/i.test(language) ? (s) => s : toSimplified
    this.#inner = new OnDeviceSession({ profile, knows, setTimeout: setT, clearTimeout: clearT })
    this.#inner.on('user_speech', (p) => this.#emitter.emit('user_speech', p))
    this.#inner.on('user_text', (p) => this.#onLocal(p))
    this.#inner.on('clipped', () => this.#emitter.emit('clipped', {}))
    // 等调用的人订阅好事件
    if (!credentials) setImmediate(() => { if (!this.#closed) this.#from('local', lacking) })
  }

  on(type, listener) { return this.#emitter.on(type, listener) }

  // ───────────── 进来的 ─────────────

  appendAudio(pcm) {
    if (this.#closed || this.#muted) return
    const u = this.#talking
    if (u) {
      u.frames.push(pcm)
      this.#pump()
      return
    }
    this.#ring.push(pcm)
    this.#fresh++
    if (this.#ring.length > this.#t.ringMs / FRAME_MS) this.#ring.shift()
  }

  speaking(on) {
    if (this.#closed || this.#muted) return
    this.#sounding = on
    if (!on) this.#stoppedAt = this.#now()
    const u = this.#talking
    if (u) {
      if (on) this.#resumed(u)
      else this.#paused(u)
    } else {
      // 还不知道是不是在说话
      if (on && this.#timers.noise == null) this.#fresh = 0
      if (!on) this.#cancel(this.#timers, 'connect')
      else if (this.#now() >= this.#deafUntil) this.#after(this.#timers, 'connect', this.#t.connectMs, () => this.#connect())
      this.#after(this.#timers, 'noise', on ? this.#t.humMs : this.#t.noiseMs, () => this.#onNoise())
    }
    this.#inner.speaking(on)
  }

  heard(piece) {
    if (!this.#closed) this.#inner.heard(piece)
  }

  hint(names) {
    this.#names = addNames(this.#names, names)
    this.#inner.hint(names)
    if (this.#said[0]) this.#pickNames(this.#said[0], true)
  }

  /** 静音：说好了的接着等云端定稿，说到一半的作废（on-device 判的），别的声音一概不留。 */
  setMuted(muted) {
    if (this.#closed || this.#muted === Boolean(muted)) return
    this.#muted = Boolean(muted)
    this.#sounding = false
    this.#ring = []
    for (const key of ['connect', 'noise']) this.#cancel(this.#timers, key)
    this.#inner.setMuted(muted)
    if (muted && this.#said.length === 0) this.#hangUp()
  }

  // ───────────── 一句话：开头、停顿、说完 ─────────────

  get #talking() {
    const u = this.#said.at(-1)
    return u && !u.ended ? u : null
  }

  /** 本机听出字来了：真的有人在说话。 */
  #begin(id, local) {
    for (const key of ['connect', 'noise', 'linger']) this.#cancel(this.#timers, key)
    this.#deafUntil = -Infinity
    const u = {
      // 本机听到的：字，到第几个字为止不会再变，最后几个字是不是还在变
      id, local, firm: 0, draft: true, ended: false,
      // 声音，送出去了几帧，停下的时候有几帧（还在说是 null），停下之前的它听完了没有：{ ok }
      frames: this.#lead(), sent: 0, quiet: null, stoppedAt: null, mark: null,
      // 送到第几帧的时候逼它定稿；逼过没有，接着说就重新算；有 flush 的，定稿到第几帧了
      hushAt: [], hushed: false, flushed: -1,
      // 挑出来的名字，什么时候挑的
      names: [], pickedAt: -Infinity,
      // 实时的：几轮 { id, text, asking, final }，交出去到第几个字，最近显示的
      turns: [], given: 0, shown: null,
      // 整段转写 { frames, ctl, text, asking, failed }，边说边交的时候前一次还没回来的；等得久了，等够了
      asked: null, older: null, late: false, over: false, timers: {},
    }
    this.#ring = []
    this.#said.push(u)
    this.#connect()
    if (!this.#sounding) this.#paused(u) // 一两个字的，停下之后才听出来
    return u
  }

  /** 从哪儿补起。 */
  #lead() {
    if (this.#t.leadMs === null) return this.#ring
    return this.#ring.slice(-Math.max(1, Math.min(this.#ring.length, this.#fresh + Math.ceil(this.#t.leadMs / FRAME_MS))))
  }

  #resumed(u) {
    u.quiet = null
    u.mark = null
    u.hushed = false
    if (!this.#o.early) this.#unask(u)
  }

  /** 他停下了。可能只是换口气，也可能说完了。 */
  #paused(u) {
    u.quiet = u.frames.length
    u.stoppedAt = this.#stoppedAt
    this.#pickNames(u, true)
    this.#pump()
    if (this.#liveOff && u.quiet <= AHEAD_FRAMES) this.#askAhead(u) // 他接着说就作废
  }

  #onLocal({ text, stable = 0, final, turnId }) {
    const u = this.#talking ?? this.#begin(turnId, text)
    if (!final) {
      Object.assign(u, { local: text, firm: stable, draft: stable < text.length })
      this.#pickNames(u, !u.draft)
      this.#show(u)
      if (!u.draft && u.quiet !== null) {
        if (ENDED.test(text)) this.#hush(u)
        if (isShort(text)) this.#askAhead(u)
      }
      this.#pump()
      return
    }
    u.ended = true
    if (!text) { this.#finish(u, { text: '', via: 'void' }); return } // 收回了、漏听了一段、说到一半静音了
    u.local = text
    u.quiet ??= u.frames.length
    this.#settle(u)
    if (!this.#said.includes(u)) return
    this.#hush(u)
    this.#pump()
    this.#after(u.timers, 'late', this.#t.hedgeMs, () => { u.late = true; this.#settle(u) })
    this.#after(u.timers, 'over', this.#sour ? this.#t.graceMs : this.#t.giveUpMs, () => { u.over = true; this.#settle(u) })
  }

  /** 响了一阵，一个字都没有。为它建的连接关掉；刚说过话的，照说话的那条规矩断。 */
  #onNoise() {
    if (this.#said.length || this.#now() - this.#usedAt < this.#t.lingerMs) return
    if (!this.#liveOff || !this.#o.open) this.#deafUntil = this.#now() + this.#t.deafMs
    this.#hangUp()
  }

  // ───────────── 实时 ─────────────

  #connect() {
    if (!this.#o.open) { if (this.#reachable && !this.#sour) this.#o.warm?.(); return }
    if (!this.#liveOff || !this.#reachable || this.#overused) return
    const opening = this.#opening = new AbortController()
    const from = this.#now()
    this.#o.open({ ...this.#o.to, ...this.#o.extra, signal: opening.signal }).then((live) => {
      if (this.#opening !== opening) { void live.close(); return }
      this.#opening = null
      this.#live = live
      this.#told = ''
      this.#spent = new Set()
      this.#spans.push({ from, to: null })
      const on = (type, fn) => live.on(type, (p) => { if (this.#live === live) fn(p) })
      on('words', (w) => this.#onWords(w))
      on('idle', () => { if (this.#said[0]) this.#heardMore(this.#said[0]) })
      on('gone', (err) => { this.#hangUp(); this.#onLiveLost(err) })
      if (this.#said[0]) this.#pickNames(this.#said[0], true)
      this.#pump()
    }, (err) => {
      if (this.#opening !== opening) return
      this.#opening = null
      this.#onLiveLost(err)
    })
  }

  /** 连不上，或者断了：这一句改问整段转写，下一句再连。 */
  #onLiveLost(err) {
    this.#blame(err)
    const u = this.#said[0]
    if (!u) return
    if (u.quiet !== null && this.#askable(u)) this.#ask(u)
    this.#show(u)
    this.#settle(u)
  }

  #hangUp() {
    this.#opening?.abort()
    this.#opening = null
    this.#cancel(this.#timers, 'linger')
    const live = this.#live
    if (!live) return
    this.#live = null
    this.#spans.at(-1).to = this.#now()
    void live.close().then((usage) => { if (usage) this.#emitter.emit('usage', { final: true, via: 'live', ...usage }) }, () => {})
  }

  #linger(ms = this.#t.lingerMs) {
    // 正好又有声音、还没听出字来：等看清楚是不是在说话
    this.#after(this.#timers, 'linger', ms, () => (this.#timers.noise != null ? this.#linger(this.#t.startMs) : this.#hangUp()))
  }

  get #liveOff() { return !this.#live && !this.#opening }
  /** 有密钥，也没有刚被拒绝过。 */
  get #reachable() { return Boolean(this.#o.to.credentials) && this.#now() >= this.#refusedUntil }
  get #sour() { return this.#now() < this.#sourUntil }
  /** 上一句没问成，用的本机的，这句的实时也没连上：照样去问，只是多半还得用本机的。因为太长才用了本机的不算。 */
  get #failing() { return this.#liveOff && (this.#sour || (this.#source === 'local' && this.#trouble !== null)) }
  #askable(u) { return Boolean(this.#o.ask) && this.#reachable && !this.#sour && !(u.quiet > this.#o.longest) }
  /** 只有实时的，这一小时又连够了。 */
  get #capped() { return !this.#o.ask && this.#liveOff && this.#overused }
  get #overused() {
    const since = this.#now() - 3_600_000
    this.#spans = this.#spans.filter((s) => s.to === null || s.to > since)
    return this.#spans.reduce((sum, s) => sum + (s.to ?? this.#now()) - Math.max(s.from, since), 0) > this.#t.liveMsPerHour
  }

  /** 第一句攒着的声音都送过去。 */
  #pump() {
    const u = this.#said[0]
    if (!u || !this.#live) return
    for (;;) {
      if (u.hushAt[0] === u.sent) {
        u.hushAt.shift()
        this.#nudge(u)
      }
      if (u.sent === u.frames.length) break
      this.#live.send(u.frames[u.sent++])
    }
    if (u.quiet !== null && !u.mark && !this.#live.flush) this.#confirm(u)
  }

  /** 逼它把到此刻为止的都定稿。 */
  #nudge(u) {
    const live = this.#live
    if (!live.flush) {
      for (let i = 0; i < HUSH_FRAMES; i++) live.send(this.#o.still)
      return
    }
    const upTo = u.sent
    void live.flush().then(() => {
      if (this.#live !== live || !this.#said.includes(u)) return
      u.flushed = upTo
      this.#heardMore(u)
    }, () => {})
  }

  #hush(u) {
    if (u.hushed) return
    u.hushed = true
    u.hushAt.push(u.frames.length)
  }

  /**
   * 没有 flush 的：他停下了，它听完了没有。声音还堵在路上的时候，“它没在听”不等于“它听完了”。发个 ping 过去，回来了，停下之前的就都收到了；
   * 很短的一声，它报“有人在说”比 pong 还晚一点，再等一小会儿。
   */
  #confirm(u) {
    const mark = u.mark = { ok: false }
    const sure = () => {
      if (u.mark !== mark) return
      mark.ok = true
      this.#heardMore(u)
    }
    void this.#live.reach().then(() => {
      if (u.mark !== mark) return
      if (this.#live?.listening) sure()
      else this.#after(u.timers, 'start', this.#t.startMs, sure)
    })
  }

  #onWords({ turn, text, final }) {
    const u = this.#said[0]
    if (!u || this.#spent.has(turn)) return
    let t = u.turns.find((x) => x.id === turn)
    if (t?.final && !final) return
    const total = u.turns.reduce((sum, x) => sum + (x === t ? 0 : x.text.length), text.length)
    if (total > mostChars((u.frames.length * FRAME_MS) / 1000)) { // 每来一条都要从头对一遍，由着它报，整个主机会卡住
      this.#hangUp()
      this.#onLiveLost(voiceError('VOICE_PROTOCOL', `实时听写报了 ${total} 个字，说不了这么多`))
      return
    }
    if (!t) u.turns.push(t = { id: turn, text: '', asking: false, final: false })
    t.text = this.#simplify(text)
    this.#pickNames(u, final)
    Object.assign(t, { text: respell(t.text, u.names, u.local), asking: asks(text), final })
    this.#heardMore(u)
  }

  #heardMore(u) {
    this.#show(u)
    this.#settle(u)
  }

  /**
   * 按听到的字重新挑一批名字；变了就告诉它。soon：不等间隔。两个汉字的不告诉实时的：它见着同音就换，屏幕上有个“宝存”，
   * “点保存”就成了“点宝存”。
   */
  #pickNames(u, soon = false) {
    if (!soon && this.#now() - u.pickedAt < NAMES_EVERY_MS) return
    u.pickedAt = this.#now()
    u.names = closestNames(this.#names, `${u.local} ${u.turns.map((t) => t.text).join(' ')}`)
    if (u !== this.#said[0] || !this.#live) return
    const names = u.names.filter((n) => !tooCommon(n))
    const told = names.join('\n')
    if (told === this.#told) return
    this.#told = told
    this.#live.setNames(names)
  }

  /** 实时的听到的：all 是全部，firm 是到第几个字为止不会再变——定稿的几轮，加上没定稿的一轮里它已经断了句的。 */
  #words(turns) {
    let heard = NOTHING_HEARD
    let firm = null
    for (const t of turns) {
      const before = heard.text.length
      const more = t.final || this.#live?.flush ? t.text : unheard(heard.text, t.text)
      heard = addHeard(heard, more, { knows: this.#knows })
      if (t.final) continue
      if (more && !ENDED.test(more)) heard = { ...heard, text: heard.text.replace(/，$/, '') } // 按字面像说全了，它还没断句
      firm ??= Math.max(before, splitClauses(heard.text).rest.start)
    }
    return { all: heard.text, firm: firm ?? heard.text.length }
  }

  /** 实时的把停下之前的都听完了：给出字，一个字都没听出来是空的。还没听完是 null。听完了还没定稿的，是它落后的那几条，不要。 */
  #whole(u) {
    const live = this.#live
    if (u !== this.#said[0] || !live) return null
    if (live.flush ? u.quiet === null || u.flushed < u.quiet : !u.mark?.ok || live.listening) return null
    return this.#words(u.turns.filter((t) => t.final)).all
  }

  // ───────────── 整段转写 ─────────────

  /** 他只是停下了，还不一定说完：先问着。 */
  #askAhead(u) {
    if (this.#askable(u) && this.#now() >= this.#busyUntil) this.#ask(u)
  }

  #ask(u) {
    if (u.asked?.frames === u.quiet) return
    if (this.#o.early && u.asked?.text === null) { // 前一次的还没回来：留着，回来了照样往外交
      u.older?.ctl.abort()
      u.older = u.asked
      u.asked = null
    }
    this.#unask(u)
    const asked = u.asked = { frames: u.quiet, ctl: new AbortController(), text: null, asking: false, failed: false }
    // 一两个字的，把本机听到的也给它对照：没有上下文，它最容易听错（MOSS 33 条里整句对的从 17 条到 22 条，自然的声音 16 条全对）
    const names = [...(this.#o.hintShort && isShort(u.local) ? [bare(u.local)] : []), ...u.names].filter(Boolean).slice(0, MAX_TERMS)
    this.#o.ask({ ...this.#o.to, pcm: Buffer.concat(u.frames.slice(0, u.quiet)), names, signal: asked.ctl.signal }).then(({ text, seconds }) => {
      this.#emitter.emit('usage', { final: true, via: 'upload', seconds })
      asked.asking = asks(text)
      asked.text = addHeard(NOTHING_HEARD, respell(this.#simplify(text), u.names, u.local), { knows: this.#knows }).text
    }, (err) => {
      asked.text = ''
      asked.failed = true
      if (!asked.ctl.signal.aborted) this.#blame(err)
    }).then(() => {
      if (this.#o.early && (u.asked === asked || u.older === asked)) this.#sayEarly(u, asked)
      if (u.asked === asked) this.#settle(u)
    })
  }

  /** 边说边交：说到那儿为止的都听出来了，比已经交出去的多出来的那一截当成又定稿了一轮。 */
  #sayEarly(u, asked) {
    if (u.ended || !asked.text) return
    const told = this.#words(u.turns).all
    const more = told ? soundTail(told, asked.text) : asked.text
    if (!more) return
    u.turns.push({ id: `p${asked.frames}`, text: more, asking: asked.asking, final: true })
    this.#show(u)
  }

  /** 问过整句的那一次。边说边交的时候，手上这次可能只问到他前一回停下。 */
  #full(u) { return this.#o.early && u.asked?.frames !== u.quiet ? null : u.asked }

  #unask(u) {
    u.asked?.ctl.abort()
    u.asked = null
  }

  #blame(err) {
    this.#trouble = this.#o.whyOf(err)
    if (REFUSED.has(this.#trouble)) this.#refusedUntil = this.#now() + this.#t.refusedMs
    if (this.#trouble === 'busy') this.#busyUntil = this.#now() + this.#t.busyMs
    this.#emitter.emit('error', { code: err?.code ?? 'VOICE_CONNECT', message: String(err?.message ?? err).slice(0, 300), fatal: false })
  }

  // ───────────── 出去的 ─────────────

  /** 说到现在的字：云端说到的用它的，还没说到的接上本机先听到的。stable 只到云端说定的为止，本机的一个字都不交。 */
  #show(u) {
    if (u.ended) return
    const whole = this.#whole(u)
    const { all, firm } = whole === null ? this.#words(u.turns) : { all: whole, firm: whole.length }
    let text = u.local
    let stable = 0
    // 和本机听的对不上：先不往外交。停下了就再问一遍
    if (whole === null ? firm > u.given && soundTail(all.slice(0, firm), u.local) !== null : !doubtful(whole, u.local)) u.given = firm
    else if (whole !== null && this.#askable(u)) this.#ask(u)
    if (all) {
      stable = Math.min(u.given, all.length)
      // 接缝可能正好在一个名字中间
      text = whole ?? all.slice(0, stable) + respell(extend(all, u.local).slice(stable), u.names, u.local)
    } else if (!this.#reachable || this.#capped || this.#failing) stable = u.firm // 只剩本机的：照 on-device 的规矩边说边交
    // 本机那一段定稿了，字没变也再报一次：前台第二次看到“停”就当真，不用等
    const sign = `${stable} ${u.draft} ${text}`
    if (sign === u.shown) return
    u.shown = sign
    this.#emitter.emit('user_text', { text, stable, final: false, turnId: u.id })
  }

  /** 他说完了：手上的字够不够交。 */
  #settle(u) {
    if (u !== this.#said[0] || !u.ended) return
    const live = this.#whole(u)
    if (live && !doubtful(live, u.local)) { this.#finish(u, { text: live, via: 'live' }); return }
    const coming = live === null && !this.#liveOff && !u.over // 实时的还可能来
    if (coming && !(u.late && this.#askable(u))) return
    if (this.#askable(u) && !u.over) {
      this.#ask(u)
      if (u.asked.text === null) return
    }
    const asked = this.#full(u)
    const upload = asked?.text ?? ''
    if (live || upload) {
      // 两份都是云端听的：听起来和本机更像的那份。一样像的用整段的，它更准
      const first = !upload || (live && apart(live, u.local) < apart(upload, u.local))
      this.#finish(u, first ? { text: live, via: 'live' } : { text: upload, via: 'upload' })
    } else if (coming) {
      // 整段的没听出来，再等等实时的
    } else this.#finish(u, this.#nothing(u, live, asked) ?? { text: u.local, via: 'local' })
  }

  /** 听完了，说没有话。没听成的回 null。 */
  #nothing(u, live, asked) {
    const heard = asked && !asked.failed
    if (this.#o.open && this.#o.ask) return live === '' && heard ? { text: '', via: 'none' } : null // 两边都说没有话才算
    if (this.#o.open ? live !== '' : !heard || asked.text === null) return null
    return isShort(u.local) ? { text: u.local, via: 'short' } : { text: '', via: 'none' } // 只有一边的：一两个字的它常听不出来，没有另一份可以对
  }

  /** 这句有着落了。via：用的是谁的；short 是它没听出来、照本机的，none 是它说没有话，void 是本机说不作数。 */
  #finish(u, { text, via }) {
    const whole = this.#whole(u)
    const live = this.#o.open ? whole ?? this.#words(u.turns).all : ''
    const upload = this.#full(u)?.text
    const liveOff = this.#liveOff
    let said = text
    if (via === 'live') said = closed(text, u.turns.findLast((t) => t.final).asking)
    if (via === 'upload') said = closed(text, u.asked.asking)
    // 本机听到整句就是一声“停”，云端却写成了别的：当他在喊停。听错了不过停一下，漏了它会接着动他的电脑
    if (['live', 'upload', 'none'].includes(via) && isStopSaid(u.local) && !isStopSaid(said) && hanCount(said) <= hanCount(u.local) + 1) [said, via] = [u.local, 'stop']

    this.#said = this.#said.filter((x) => x !== u)
    for (const key of Object.keys(u.timers)) this.#cancel(u.timers, key)
    this.#unask(u)
    u.older?.ctl.abort()
    this.#usedAt = this.#now()
    for (const t of u.turns) this.#spent.add(t.id)
    if (whole === null || this.#overused) this.#hangUp() // 它那边还有没说完的，留着会算到下一句头上
    if (via === 'local') {
      const limit = !this.#o.ask && this.#overused ? 'capped' : !this.#o.open && u.quiet > this.#o.longest ? 'long' : null
      if (!limit && u.late) this.#sourUntil = this.#now() + this.#t.sourMs
      this.#from('local', !this.#o.to.credentials ? this.#o.lacking : limit ?? ((liveOff && this.#trouble) || 'slow'))
    } else if (via === 'live' || via === 'upload') {
      this.#sourUntil = -Infinity
      this.#trouble = null
      this.#from(this.profile.provider)
    }
    if (via !== 'void') this.#emitter.emit('ear', { turnId: u.id, via, ms: u.stoppedAt === null ? null : this.#now() - u.stoppedAt, local: u.local, ...(live ? { live } : {}), ...(upload ? { upload } : {}) })
    this.#emitter.emit('user_text', { text: said, final: true, turnId: u.id })
    if (said) this.#emitter.emit('user_turn', { turnId: u.id, text: said, addressed: true })
    if (via === 'none') this.#emitter.emit('clipped', {}) // 说了话，云端没听出来：请他再说一遍

    const next = this.#said[0]
    if (!next) {
      if (this.#muted) this.#hangUp()
      else this.#linger()
      return
    }
    this.#connect()
    this.#pickNames(next, true)
    this.#pump()
    if (next.quiet !== null && this.#liveOff && this.#askable(next)) this.#ask(next)
    this.#settle(next)
  }

  #from(source, why = null) {
    if (this.#source === source) return
    this.#source = source
    this.#emitter.emit('source', { source, ...(why ? { why } : {}) })
  }

  // ───────────── 计时 ─────────────

  #after(timers, key, ms, fn) {
    this.#cancel(timers, key)
    timers[key] = this.#setTimeout(() => { timers[key] = null; if (!this.#closed) fn() }, ms)
    timers[key]?.unref?.()
  }

  #cancel(timers, key) {
    if (timers[key] != null) this.#clearTimeout(timers[key])
    timers[key] = null
  }

  // ───────────── VoiceSession 的其余部分 ─────────────

  async say() {
    throw voiceError('VOICE_PROTOCOL', '听写不出声：要说的话写成字幕')
  }

  async note() {}
  resolve() {}
  interrupt() {}
  setVideo() {}
  appendVideo() {}

  async close(reason = null) {
    if (this.#closed) return
    this.#closed = true
    for (const u of this.#said) {
      this.#unask(u)
      u.older?.ctl.abort()
      for (const key of Object.keys(u.timers)) this.#cancel(u.timers, key)
    }
    this.#said = []
    for (const key of Object.keys(this.#timers)) this.#cancel(this.#timers, key)
    this.#hangUp()
    void this.#inner.close(reason)
    this.#emitter.emit('close', { reason })
  }
}
