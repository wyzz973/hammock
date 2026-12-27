/**
 * 接管整台电脑的会话：听他说，看着整块屏，一条一条地做，做完看一眼再问（docs/dev/screen.md 第 6 节）。
 *
 *   他开口 → 看一眼（画面 + 最前面窗口的控件）→ 问模型 → 写完一条做一条 → 看一眼 → ……→ 做完
 *
 * 他说话的每个停顿都会交过来：没说完就开始问、撤得回来的先做，收不回来的压着，等他说完马上做。
 * 他又说了别的：没做的都不要了，带着新的话和现在的画面重新问。
 *
 * 几句最常说的（“打开备忘录”“点保存”）本机自己认得出来，不问模型，做完看一眼就算完（quick.mjs）。
 */
import { MAX_DRAWING_ACTIONS, MAX_SCREEN_ACTIONS } from '../models/dialects/screen.mjs'
import { askPermissions, missingPermission } from '../native/permissions.mjs'
import { sameLater } from './aim.mjs'
import { afresh, circling, placeOf, retrace, strides } from './circles.mjs'
import { Eyes, pause, signsOf } from './eyes.mjs'
import { Hands, newcomers, shareOf } from './hands.mjs'
import { plain } from './match.mjs'
import { quick } from './quick.mjs'
import { ScreenGate } from './risk.mjs'
import { controlsOf, isStopSaid, isSureStop } from '../core/stop-phrases.mjs'
import { Round } from './round.mjs'
import { callIt, permissionCard, troubleCard } from './trouble.mjs'

const DEFAULTS = {
  confirmTimeoutMs: 30_000,
  /** 一件事最多问这么多次、做这么久。到了就停下来告诉他。 */
  maxRounds: 40,
  maxMs: 5 * 60_000,
  watchMs: 30 * 60_000, // 一件事里守着画面等，最多等这么久
  /** 停下之后这么久之内说“继续”，接着原来的做。 */
  resumeMs: 60_000,
  /** 他碰了一下鼠标：等这么久再接着动。 */
  nudgeMs: 800,
  /** 历史留多少轮；超过上限一次剪到一半，前缀缓存只断一次。 */
  maxTurns: 24,
  keepTurns: 12,
  permissionPollMs: 1000,
  /** 直接从包里起的驱动，每问一次要另起两个进程：隔久一点。 */
  freshPollMs: 3000,
  permissionWaitMs: 10 * 60_000,
}

const STOP = /^(?:停|停下|停下来|停一下|停止|别动|别动了|别弄了|住手|暂停|stop)$/
/** “别翻了”“先别发” */
const DONT = /^(?:先别再?[动弄点做搞滚翻找打写画拖删发看搜按填改放念]了?|别再?[动弄点做搞滚翻找打写画拖删发看搜按填改放念]了)$/
/** 整句就是在叫停：“停”“等一下，先别弄了”“行了，停一下”“别翻了”。不出声的，叫它别说了也是停。 */
const halts = (text) => isStopSaid(text) || Boolean(controlsOf(text)?.some((kind) => kind === 'hands' || kind === 'quiet')) || DONT.test(plain(text))
const GO_ON = /^(?:继续|接着做|接着|接着来|继续做|继续吧|goon|continue)$/
const goesOn = (text) => GO_ON.test(plain(text)) || Boolean(controlsOf(text)?.every((kind) => kind === 'continue'))
/** 确认卡开着时，他嘴上说的“不”算数，“好”不算：点头只认点击和键盘。 */
const NO = /^(?:不|不要|不用|不了|别|别发|别删|不发|不删|不付|取消|算了|先不|等等|no|cancel)/
const YES = /^(?:确认|确定|可以|好|好的|行|是|是的|对|发|发吧|发送|删|删吧|删除|付|付吧|ok|yes|sure)$/

/** 一件事看了这么多次还没完，让它停下来想一想。 */
const LONG_ROUNDS = 10
/** 做完之后，画面多久算停、最多等多久。 */
const SETTLE = { quietMs: 130, timeoutMs: 700 }
/** 这几个快捷键会开出、关掉一个窗口或者标签页：菜单栏先闪一下，窗口零点几秒以后才来。 */
const OPENERS = new Set(['n', 't', 'o', 'w', 'p', ',', 'space'])
const opensWindow = ({ verb, key, modifiers }) => verb === 'press' && Boolean(modifiers?.includes('command')) && OPENERS.has(key)
/** 按下之后最多等它这么久；变了这么多就算来了。 */
const OPENS_MS = 1000
/** 控件已经读到一片新的，图里还没画出来：最多再等这么久。 */
const PAINT_MS = 600
const OPENED = 0.01
/**
 * 点完只变了一点点、或者什么都没变：驱动说的“停了”看不出这么小的动静，后面可能还有（一盏灯灭了，隔一两帧另一盏才亮；网页慢半拍才有反应）。
 * 再等这么久，又变了就重新看。变的就在按的那儿，说明已经有反应了，少等一会儿。
 */
const SLIGHT = 0.004
const REACT_MS = [90, 250]
const TINY = 0.0001
const PRESSES = new Set(['click', 'hold', 'up', 'drag', 'set'])
/** 变的只是菜单栏上闪的那一下，或者零零星星几个点（菜单栏加上一闪一闪的光标）：还没见效。 */
function onlyFlashed({ share, box }, { y, width, height }) {
  if (share >= OPENED) return false
  const [, top, w, h] = box ?? [0, 0, 0, 0]
  return !w || top + h <= y + 44 || share * width * height < 0.1 * w * h
}
/** 画面一直停不下来（放着视频、转着广告）：上一次等满了都没停，这一次就只等它有反应。 */
const RESTLESS_MS = 300
const WATCH_RESTLESS_MS = 160
const SETTLES = { scroll: { quietMs: 110, timeoutMs: 500 }, hover: { quietMs: 120, timeoutMs: 400 }, wait: { quietMs: 150, timeoutMs: 700 }, watch: { quietMs: 60, timeoutMs: 400 }, open: { quietMs: 180, timeoutMs: 1500 }, url: { quietMs: 250, timeoutMs: 2000 }, search: { quietMs: 250, timeoutMs: 2000 } }

/** 本机自己认出来的，装成模型写的样子。整句都在这儿的，等他说完就算做完。 */
async function* handed({ commands, whole }, round) {
  for (const command of commands) yield { type: 'command', command }
  if (whole && await round.untilFinal()) yield { type: 'command', command: { verb: 'done', summary: '', line: 'done' } }
}

/** 填完要点一下才算数的那种按钮。 */
const commits = (look) => new Set((look?.controls.elements ?? []).filter((e) => e.role === 'AXButton' && e.enabled !== false && COMMIT.test(String(e.label ?? '').trim())).map((e) => e.label))
const COMMIT = /^(?:完成|好|好的|确定|确认|保存|存储|添加|创建|新建|提交|应用|done|ok|save|add|create|submit|apply)$/i

/** 最后一步是打字的：打的字在界面上读得到，就是做成了。这一轮里才弹出来的表单，“完成”“保存”还等着点，不算。 */
function proved({ last: command, from }, look) {
  if (command?.verb !== 'type' && command?.verb !== 'fill') return false
  const before = commits(from)
  if ([...commits(look)].some((label) => !before.has(label))) return false
  const want = plain(command.text)
  return want.length > 1 && look.controls.elements.some((e) => plain(e.value).includes(want) && (command.verb === 'type' ? e.focused : true))
}

/** 说做完了，自己又说还有下一步：“已切到备忘录，接下来把价钱抄进去”。引号里的是界面上的名字，不算；“接下来你点……”是教他自己做，也不算。 */
const unfinished = (summary) => /(?:接下来|下一步)(?!.{0,2}[你您请])|(?:准备|马上|正要|待会儿?|这就)(?:把|将|去|再|给|来)/.test(String(summary ?? '').replace(/[“"「『《][^”"」』》]*[”"」』》]/g, ''))

/** 只剩字母、数字和汉字：框里常常会自己加上空格、横线、货币符号。 */
const bare = (text) => String(text ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
/** 一听就是在叫谁做事的开头。 */
const ORDER = /^(?:请|麻烦|劳驾|帮我|给我|替我|把|将|圈|划|标|点(?!头)|打开|关掉|关闭|删|搜|找|查|念|读|告诉我)/

/**
 * 填完再看一眼，框里是什么：不生效、少了字、被改成别的了，都写给模型看。后面又点了别的、按了回车的不算：框多半已经清空了。
 */
function checkFilled(did, look) {
  for (let i = did.length - 1; i >= 0 && did[i].filled; i--) {
    const { item, controls, text } = did[i].filled
    const now = sameLater(item, controls, look.controls)
    if (now && bare(now.value) !== bare(text)) did[i].note = now.value ? `里面现在是“${String(now.value).slice(0, 60)}”` : '里面还是空的，没填进去'
  }
}

export class ScreenSession {
  #native; #shell; #planner = null; #building = null; #getPlanner; #tracer; #o; #now
  #eyes; #hands = null; #gate
  #state = 'idle'; #display = null
  #listeners = new Map(); #offNative; #disposed = false

  #heard = []            // 他说的，还没交给模型的、交过的都在：{ id, text, final, told, guide }
  #turns = []            // 以前几轮：{ seen, wrote }
  #did = []; #notes = [] // 下一次问的时候带上
  #last = null           // 上一条动过手的：{ verb, from, typed, seq, waited }
  #zoom = null
  #signs = ''            // 上一眼里控件的值和状态
  #was = null            // 模型看过的上一眼
  #place = null          // 上一眼是哪个画面
  #counted = new WeakSet() // 数过的没做成的步骤：问到一半被打断的，下次还会再看见它
  #task = null           // 手上这件事
  #life = null           // 整件事的中止
  #round = null
  #loop = null
  #watching = false     // 守着画面，手上没有动作：他可以用他的电脑
  #pause = null
  #asking = null
  #halted = null         // 说到一半就停了手的是哪一句
  #softUntil = 0
  #restless = false      // 上一眼等满了画面也没停
  #standsIn = new Set()  // 换过模型的几种原因，都跟他说过了
  #heeded = new Set()    // 告诉过他的系统弹窗
  #used = false          // 用过驱动没有：没用过的，收尾时不去叫醒它

  /**
   * @param {Object} deps
   * @param {Object} deps.native     NativeHelperClient，或者同样接口的假驱动
   * @param {{send:(msg:Object)=>void}} deps.shell
   * @param {Object|(()=>Promise<Object>)} deps.planner    models/screen.mjs 的 createScreenPlanner 给的，或者拿它的函数（第一次开口才建）
   * @param {Object} [deps.tracer]
   * @param {Object} [deps.options]  DEFAULTS 里的，加上 excludeBundleIds、onlyBundleIds、searchUrl、now（墙上时钟）、openSettings（打开系统设置）、
   *                                 settingsWindow（有我们自己的设置窗口可开）
   */
  constructor({ native, shell, planner, tracer = null, options = {} }) {
    this.#native = native
    this.#shell = shell
    this.#getPlanner = typeof planner === 'function' ? planner : async () => planner
    this.#tracer = tracer ?? { event() {} }
    this.#o = { ...DEFAULTS, ...options }
    this.#now = options.now ?? Date.now
    this.#eyes = new Eyes({ native, maxLongSide: options.maxLongSide ?? 1600, excludeBundleIds: options.excludeBundleIds ?? [] })
    this.#gate = new ScreenGate({ shell, confirmTimeoutMs: this.#o.confirmTimeoutMs, tracer: this.#tracer })
    this.#offNative = native.onEvent?.((frame) => this.#onNative(frame)) ?? (() => {})
  }

  get state() { return this.#state }
  /** 停在哪张卡上：{ reason, message, permission? } | null */
  get paused() { return this.#pause }
  get history() { return this.#turns }

  /** 事件：state { state }；round { n, firstTokenMs, ms, commands }；did { line, ok, note, ms }；idle { outcome, summary, rounds, actions }；unready { error } */
  on(event, fn) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set())
    this.#listeners.get(event).add(fn)
    return () => this.#listeners.get(event).delete(fn)
  }

  #emit(event, data = {}) { for (const fn of [...(this.#listeners.get(event) ?? [])]) { try { fn(data) } catch {} } }

  /** 还没人开口：驱动先起来，模型的连接先建好。缺权限的现在就说，不等他说了话才发现。不看屏幕。 */
  async prepare() {
    try {
      const planner = await this.#ready()
      planner.prepare?.()
      const states = await askPermissions(this.#native)
      const lacking = Object.keys(states).find((p) => states[p] && states[p] !== 'given')
      if (!lacking || this.#loop || this.#task || this.#pause || this.#disposed) return
      this.#hangUp(permissionCard(lacking, states[lacking]))
    } catch (err) { this.#unready(err) }
  }

  /** 提前准备没做成。他还没要做什么，先不打扰他：真开口了会再试一次，还不行再告诉他。 */
  #unready(error) {
    if (this.#disposed || error?.code === 'SESSION_LOCKED') return
    this.#tracer.event('screen.unready', { code: error?.code ?? null, error: String(error?.message ?? error).slice(0, 200) })
    this.#emit('unready', { error })
  }

  // ───────────── 外壳、语音前台、驱动发来的 ─────────────

  handle(msg) {
    if (this.#disposed) return
    switch (msg?.type) {
      case 'hello': this.#eyes.shellWindows = msg.windowIds; return
      case 'summon': void this.#warm(); return
      case 'intent': return this.#onIntent(msg)
      case 'retract': return this.#onRetract(msg.turnId)
      case 'hold': this.#softUntil = Math.max(this.#softUntil, Date.now() + 1500); return
      case 'confirm_result': this.#gate.resolve(msg.id, msg.decision); return
      case 'stop': return this.stop(msg.source ?? 'button')
      case 'resume': return this.#onResume()
      case 'open_settings': return this.#onOpenSettings()
      case 'cancel': case 'dismiss': if (!this.#loop && this.#state !== 'idle') this.#setState('idle'); return
      default:
    }
  }

  get #busy() { return Boolean(this.#loop || (this.#task && !this.#task.stopped)) }

  /** 停手：没做的都作废，按着的键马上松开。 */
  stop(source = 'button') {
    const busy = this.#loop || this.#task
    this.#asking = null
    this.#gate.cancelAll()
    this.#life?.abort(new Error('停了'))
    if (source !== 'esc') void this.#native.stop?.().catch?.(() => {})
    this.#hands?.ink.clear()
    this.#hands?.fresh()
    void this.#hands?.release()
    this.#heard = this.#heard.filter((h) => h.told)
    if (!busy) { if (this.#state !== 'idle') this.#setState('idle'); return }
    if (this.#task) { this.#task.stoppedAt = Date.now(); this.#task.stopped = true }
    this.#notes = ['他叫停了。上面没做完的不要再接着做，除非他说继续。']
    this.#setState('stopped')
    this.#over('stopped')
  }

  /** 这几个字本机自己就认得出（同步），不用等下半句：语音前台拿它断句。 */
  localCommand(text) {
    const key = plain(text)
    return STOP.test(key) || (this.#busy && halts(text)) || (goesOn(text) && Boolean(this.#pause || this.#task?.stopped))
  }

  dispose() {
    if (this.#disposed) return
    this.#disposed = true
    this.#asking = null
    this.#life?.abort(new Error('关了'))
    this.#gate.cancelAll()
    void this.#hands?.release()
    this.#offNative()
    if (!this.#used) return
    void this.#native.request?.('watchInput', { on: false }).catch(() => {})
    void this.#native.request?.('stopScreen', {}).catch(() => {})
  }

  #onIntent({ text, final = true, turnId = null, source = 'text', mode = 'act' }) {
    const said = String(text ?? '').trim()
    const key = plain(said)
    if (!key) return
    // 说到一半就停了手的那句：后面没有新的内容就当没听见
    if (turnId && this.#halted === turnId) { if (halts(said)) return; this.#halted = null }
    if (final && this.#gate.waiting && NO.test(key) && !STOP.test(key)) { this.#forget(turnId); this.#gate.denyAll(); return }
    // 没说完的，要说到能断定是叫停才停。手上没有事的时候说“暂停”，说的是屏幕上正在放的
    if (final ? halts(said) && (this.#busy || !key.startsWith('暂停')) : this.#busy && isSureStop(said)) {
      this.#forget(turnId)
      if (!final) this.#halted = turnId
      return this.stop(source === 'voice' ? 'voice' : 'button')
    }
    if (final && goesOn(said) && (this.#pause || this.#task?.stopped)) { this.#forget(turnId); return this.#onResume() }
    if (final && this.#gate.waiting && YES.test(key)) { this.#forget(turnId); this.#say('请在卡片上点按确认'); return }
    let h = turnId ? this.#heard.find((x) => x.id === turnId) : null
    if (!h) this.#heard.push(h = { id: turnId ?? `t${this.#heard.length + 1}-${Date.now()}`, text: '', final: false, told: null, guide: mode === 'guide' })
    if (h.text === said && h.final === final) return
    h.text = said
    h.final ||= final
    h.at ??= Date.now()
    if (final) h.finalAt = Date.now()
    if (final && !this.#loop && h.told && plain(h.told.text) === key) { this.#heardOut(h); return }
    const round = this.#round
    if (round && !round.dropped) {
      // 问的就是这句，他只是说完了：压着的可以做了
      if (final && !round.final && round.key === key && round.about === h) { round.finish(); return }
      round.drop()
    }
    this.#kick()
  }

  /** 他说完了，话早就给过模型、写出来的也做了：手上还有没做完的就接着做，没有就到此为止。 */
  #heardOut(h) {
    h.told = { text: h.text, final: true }
    const task = this.#task
    if (!task) return
    if (h.answer === 'none') { this.#heard = this.#heard.filter((x) => x !== h); this.#over(h.kept ? 'done' : 'none'); return }
    ;(task.asks ??= []).push(h)
    task.more = true
    this.#kick()
  }

  #forget(turnId) { if (turnId) this.#heard = this.#heard.filter((h) => h.id !== turnId) }

  /** 这句不算数（不是对它说的、没听完就断了）。 */
  #onRetract(turnId) {
    const h = this.#heard.find((x) => x.id === turnId)
    if (!h) return
    this.#heard = this.#heard.filter((x) => x !== h)
    if (this.#round?.about === h && !this.#round.final) this.#round.drop()
    if (!this.#loop && this.#state === 'listening') this.#setState('idle')
  }

  #onResume() {
    const task = this.#task
    if (this.#loop && !this.#life.signal.aborted) return
    if (task?.stopped && Date.now() - task.stoppedAt > this.#o.resumeMs) { this.#task = null; return }
    if (!task) { if (this.#pause) this.#recheck(); return }
    this.#notes = this.#notes.filter((n) => !n.startsWith('他叫停了'))
    this.#notes.push(task.stopped ? '他说继续：看清现在的画面，接着做没做完的。' : '接着做。先看清现在的画面，他可能动过。')
    task.stopped = false
    task.more = true
    task.startedAt = Date.now() - task.spent
    this.#pause = null
    this.#asking = null
    this.#kick()
  }

  #onNative(frame) {
    if (frame?.event === 'stop' && frame.source === 'esc') { if (this.#loop) this.stop('esc'); return }
    if (frame?.event !== 'user.input' || !this.#loop || this.#gate.waiting) return
    if (frame.kind === 'move' || this.#watching) { this.#softUntil = Date.now() + this.#o.nudgeMs * (frame.kind === 'move' ? 1 : 3); return }
    if (!this.#task?.acted) return // 还没动手：他点他的，不碍事
    this.#gate.cancelAll()
    this.#life?.abort(new Error('他动了键鼠'))
    void this.#native.stop?.().catch?.(() => {})
    this.#hangUp(null)
  }

  // ───────────── 循环 ─────────────

  /** 他刚开口：先把连接、采集、控件都准备好。 */
  async #warm() {
    try {
      const planner = await this.#ready()
      planner.prepare?.()
      if (!this.#loop) await this.#eyes.warm()
    } catch (err) { this.#unready(err) }
  }

  async #ready() {
    this.#used = true
    // 一打开就先建着。没建完他就开了口，等那一个，不各建各的：会多连一次，谁在歇着也从头记。等来的没建成，自己再建
    while (this.#building) await this.#building.catch(() => {})
    if (!this.#planner) {
      this.#building = (async () => { this.#planner = await this.#getPlanner() })().finally(() => { this.#building = null })
      await this.#building
    }
    this.#hands ??= new Hands({
      native: this.#native, eyes: this.#eyes, gate: this.#gate, shell: this.#shell,
      coordSpace: this.#planner.profile?.capabilities?.coordSpace, onlyBundleIds: this.#o.onlyBundleIds, route: this.#planner.route ?? null, searchUrl: this.#o.searchUrl ?? undefined,
      eye: () => ({ ...this.#planner.profile?.tuning?.eye, precise: this.#planner.precise ?? Boolean(this.#planner.profile?.tuning?.precise) }), spot: this.#planner.spot ?? null, along: this.#planner.along ?? null,
    })
    return this.#planner
  }

  #kick() {
    if (this.#loop || this.#disposed) return
    this.#pause = null
    this.#asking = null
    this.#loop = this.#run().finally(() => {
      this.#loop = null
      // 收尾的这一小会儿里他又说了话，或者说了继续
      if (!this.#disposed && !this.#pause && (this.#untold().length || (this.#task?.more && !this.#task.stopped))) this.#kick()
    })
  }

  /** 还没交给模型的话。 */
  #untold() { return this.#heard.filter((h) => !h.told || h.told.text !== h.text || h.told.final !== h.final) }

  async #run() {
    const life = this.#life = new AbortController()
    const { signal } = life
    if (!this.#task || this.#task.stopped) { this.#eyes.display = null; this.#hands?.fresh() }
    const task = this.#task = this.#task && !this.#task.stopped ? this.#task : { startedAt: Date.now(), spent: 0, rounds: 0, actions: 0, same: new Map(), idle: 0, watches: 0, watched: 0 }
    try {
      await this.#ready()
      void this.#native.request('watchInput', { on: true }).catch(() => {})
      while (!signal.aborted && (this.#untold().length || task.more)) {
        if (task.watched > this.#o.watchMs) { this.#fail('等待超时，已停止'); return }
        if (task.rounds - task.watches >= this.#o.maxRounds || Date.now() - task.startedAt > this.#o.maxMs) { this.#fail('步骤过多，已停止。请拆分任务后重试'); return }
        this.#setState(task.acted ? 'acting' : 'planning')
        const seen = await this.#see(signal)
        if (signal.aborted) return
        // 它说做完了，本机自己就能核对出来的，不用再问一次
        const { claim } = task
        task.claim = null
        task.checking = null
        if (claim && !seen.said.length) {
          if (proved(claim, seen.look) || (claim.local && seen.moved)) { this.#over('done', claim.summary); return }
          // 不说清楚这一眼是来核对的，它会以为事情还没开始：“弹窗出来就关掉”，关掉了又接着等
          task.checking = claim
          seen.notes.push('你刚才说做完了，这是做完之后的画面。成了就写 done，没成接着做。')
        }
        await this.#turn(seen, task, signal, this.#byHand(seen, task))
      }
      // 他还没说完，手上没别的了：听着。画面先看好，等他一说完就能问
      if (!signal.aborted && this.#task === task && task.open) {
        this.#setState('listening')
        if (this.#last) await this.#eyes.look({ ...this.#settling(), picture: false, signal }).then(() => { this.#last = null }, () => {})
      }
    } catch (err) {
      if (!signal.aborted) this.#trouble(err)
    } finally {
      task.spent = Date.now() - task.startedAt
    }
  }

  /** 刚动过手的，等画面停了再看。 */
  #settling() {
    const last = this.#last
    if (!last) return {}
    if (last.waited) return { ...(last.seq ? { since: last.seq } : {}), reread: true }
    const wait = { ...SETTLE, ...SETTLES[last.verb] }
    if (this.#restless && !['open', 'url', 'search'].includes(last.verb)) wait.timeoutMs = Math.min(wait.timeoutMs, last.verb === 'watch' ? WATCH_RESTLESS_MS : RESTLESS_MS)
    return { after: last.from, ...wait, ...(last.seq ? { since: last.seq } : {}), reread: Boolean(last.typed) }
  }

  /** 看一眼，和他的话、上几步的结果放在一起。 */
  async #see(signal) {
    const t0 = performance.now()
    const last = this.#last
    const look = await this.#unfolded(await this.#eyes.look({ ...this.#settling(), ...(this.#zoom ? { zoom: this.#zoom } : {}), signal }), last, signal)
    this.#was = look
    this.#last = null
    this.#zoom = null
    if (last) this.#restless = look.quiet === false
    this.#display = look.display.id
    this.#heed(look)
    const said = this.#untold()
    const task = this.#task
    const did = this.#did.splice(0)
    const notes = this.#notes.splice(0)
    // 一个字的改动在画面上只有一点点，控件里的值看得出来
    const signs = signsOf(look)
    const rolled = last ? this.#hands.rolled(look) : null
    const still = last && look.changed && (rolled !== null ? !rolled : look.changed.share < 0.002 && (last.typed ? look.changed.share === 0 : true)) && signs === this.#signs
    this.#signs = signs
    const { dead, lines: missed, stayed } = this.#hands.reacted(last ? Boolean(still) : null, look)
    const place = placeOf(look)
    const stays = place === this.#place // 窗口、控件、看得见的字都没变
    this.#place = place
    checkFilled(did, look)
    const acts = did.filter((d) => !/^(?:wait|watch|zoom)\b/.test(d.line)) // 等着的不算试过
    // 一步都没做成（没找准、不让点），画面也还是老样子：照原样再写一遍，还是不成
    const refused = !last && stays && acts.length > 0 && acts.every((d) => !d.ok && !this.#counted.has(d))
    const slight = !refused && rolled !== false && look.changed?.share > 0 // 变了一点点：也许已经成了（字大了一号、数加了一），不能说没有用
    if (refused || (still && acts.some((d) => d.ok))) {
      if (!refused) notes.push(rolled === false || (last.verb === 'scroll' && !slight) ? '滚了，鼠标底下那一块没有动：那儿滚不了，或者已经到头了。要滚的是别的一块，就把目标写成那一块里的一样东西。'
        : slight ? '做完之后画面只变了一点点（勾上、选中也就这么大一块）：先看清楚成了没有，不要急着再点。'
          : `做完之后画面没有变化。${dead.length ? `按的是 ${dead.join('、')}，那儿没有反应。` : ''}`)
      for (const d of acts) { task.same.set(d.line, (task.same.get(d.line) ?? 0) + 1); this.#counted.add(d) }
      const times = Math.max(...acts.map((d) => task.same.get(d.line)))
      const { line } = acts.find((d) => task.same.get(d.line) === times), all = [...new Set(acts.filter((d) => task.same.get(d.line) === times).map((d) => `“${d.line}”`))].slice(0, 3).join('、')
      task.flat = slight ? 0 : (task.flat ?? 0) + 1
      if (times > 1) { task.think = true; notes.push(slight ? `${all}已经做过 ${times} 次，每次画面都只变了一点点。先看清楚是不是已经成了、次数够了没有；没成再换个办法。` : `${all}已经试过 ${times} 次都没有用，换个办法。`) }
      else if (task.flat > 1) { task.think = true; notes.push(`连着 ${task.flat} 轮都没有反应。先看清楚要的东西在哪一块里、现在点得着滚得动的是哪几块，再换个办法。`) }
      task.stuck = { line, times }
    } else if (last && !still) { task.stuck = null; task.flat = 0; task.same.clear() }
    // ✓ 是“做了”。做了没有反应的改过来：以后往回看，不能只看见一串 ✓
    for (const d of did) if (d.ok) {
      if (rolled === false && /^\S*scroll\b/.test(d.line)) Object.assign(d, { ok: false, note: '鼠标底下那一块没有动' })
      else if (!slight && missed.includes(d.line)) Object.assign(d, { ok: false, note: '按下去没有反应' })
    }
    if (stayed.length) notes.push(`${stayed.join('、')}拖完还在原来的地方，和拖之前一样。要是本来该拖走的，就是没拖成：看清楚抓在哪儿、要放到哪儿，再拖一次。`)
    // 做了很久还没完：多半是走错了路，或者要的东西根本没有
    const steps = task.tries ?? 0
    if (steps && steps % LONG_ROUNDS === 0 && steps !== task.nagged && !task.idle) { task.nagged = steps; task.think = true; notes.push(`已经看了 ${steps} 次画面还没做完。想一想是不是走错了路；要的东西就是没有的话，直接告诉他现在是什么情况，然后 done。`) }
    // 他还没说完时先做的，话说全了要回头对一遍：“把广告都勾上”，先勾了三封，接着他才说是哪三家的
    // 每次都列，说全了的那一次最要紧：半句时又问过一次就不提了的话，它只会照着前半句接着做
    const again = [] // 每次现写的：没问成的时候不留着，留着下次就写了两遍
    const early = [...new Set(said.flatMap((h) => h.early ?? []))]
    if (early.length) again.push(`他还没说完时，你照前半句先做了：${early.join('；')}。这些不用再做一遍。现在话更全了，一个一个对一下：不是他要的先改回来（勾错的再点一下取消），再往下做。`)
    if (said.some((h) => h.guide)) again.push('他要你指给他看：圈出来、说清楚，不要替他点。')
    this.#tracer.event('screen.look', { ms: Math.round(performance.now() - t0), changed: look.changed?.share ?? null, controls: look.controls.elements.length, texts: look.controls.texts.length, after: last?.verb ?? null })
    return {
      heard: said,
      said: said.map((h) => ({ text: h.text, final: h.final, ...(h.kept ? { again: h.early?.length ? 'check' : true } : {}) })),
      did, notes: [...notes, ...again], carry: notes, goal: this.#goal(said), moved: Boolean(last) && !still,
      look: { ...look, at: this.#now(), ink: this.#hands.ink.shown },
    }
  }

  /**
   * 拍早了的：⌘N 之后只是菜单栏闪了一下，最前面还是原来那个窗口；点开颜色面板，控件已经读到一百多个，图里那一块还没画出来
   * （真机上的“无边记”）。再等等，免得照着旧画面白问一次。
   */
  async #unfolded(look, last, signal) {
    const panel = last && look.changed ? newcomers(look, this.#was) : null
    const unpainted = panel && look.changed.share < shareOf(panel, look.display) ? { ms: PAINT_MS, share: shareOf(panel, look.display) } : null
    const left = last?.opens ? OPENS_MS - (performance.now() - last.opens) : 0
    const unopened = left > 0 && look.changed && onlyFlashed(look.changed, look.display) && String(look.front?.windowId) === last.window ? { ms: left, share: OPENED } : null
    const slight = last && !last.typed && !last.waited && PRESSES.has(last.verb) && look.quiet !== false && look.changed && look.changed.share < SLIGHT ? { ms: REACT_MS[this.#hands.felt(look.changed) ? 0 : 1], share: TINY } : null
    const wait = unopened ?? unpainted ?? slight
    if (!wait) return look
    const at = await this.#eyes.waitChange({ since: look.seq, ...wait, signal })
    return at === null ? look : this.#eyes.look({ after: at, ...SETTLE, ...(last.seq ? { since: last.seq } : {}), ...(this.#zoom ? { zoom: this.#zoom } : {}), reread: true, signal })
  }

  /** 系统弹出来问他的（授权、密码）：不能替他答应，也点不了。告诉他，一个弹窗只说一次。 */
  #heed(look) {
    for (const { windowId } of look.systemDialogs ?? []) {
      if (this.#heeded.has(windowId)) continue
      this.#heeded.add(windowId)
      this.#tracer.event('screen.system_dialog', {})
      this.#say('出现系统弹窗，请手动处理')
    }
  }

  /** 他要的是什么：这件事里说完了的话。刚说的那句上面已经写了，不重复。 */
  #goal(said) {
    const before = (this.#task.asks ?? []).filter((h) => !said.includes(h)).map((h) => h.text)
    return before.slice(-4).join('”，后来又说：“') || null
  }

  /**
   * 整句或者开头几段本机自己认得出来的，不问模型。只管一件新的事的第一句：做到一半插进来的话，要看着前后文才懂。
   * @returns {{commands:Object[], whole:boolean}|null}
   */
  #byHand({ heard, look }, task) {
    const [h] = heard
    if (heard.length !== 1 || h.guide || h.quick || h.told || task.rounds || task.asks?.length) return null
    const got = quick(h.text, look, { inks: this.#hands.ink.shown.length })
    if (got) { h.quick = true; this.#tracer.event('screen.quick', { verbs: got.commands.map((c) => c.verb).join(','), whole: got.whole }) }
    return got
  }

  /** 又绕回来了的不做，告诉它，让它先想一想；还绕就停下来（#next）。 */
  #circling(command, look, task) {
    const { again, note } = circling(command, look, task)
    if (!again) { if (note) this.#notes.push(note); return false }
    task.circles = (task.circles ?? 0) + 1
    task.think = true
    this.#did.push({ line: command.line, ok: false, note })
    this.#tracer.event('screen.circling', { n: task.circles })
    return true
  }

  /** 问一次，边收边做。local：不用问，照这个做。 */
  async #turn(seen, task, signal, local = null) {
    const { heard } = seen
    const about = heard.at(-1) ?? null
    const round = this.#round = new Round({ signal, final: !about || about.final, key: plain(about?.text) })
    round.about = about
    const n = ++task.rounds
    const t0 = performance.now()
    const wrote = []
    const got = { gui: 0, evident: true, last: null, spoke: '', drew: false, done: null, none: false, look: false, denied: null }
    this.#hands.begin(seen.look)
    let look = seen.look
    let first = null
    let bad = 0
    const { think } = task
    task.think = false
    task.more = false
    if (heard.length) { this.#hands.ink.skipReading(); retrace(heard, task) }
    const said = [seen.goal, ...seen.said.map((h) => h.text)].filter(Boolean).join('。')
    try {
      round.read(local ? handed(local, round) : this.#planner.ask({ turns: this.#turns, now: seen, think, signal: round.signal }),
        (item) => { if (item.type === 'command') this.#hands.foresee(item.command, { said, signal: round.signal }) })
      for (let item; (item = await round.next());) {
        if (item.type === 'model') {
          if (item.phase === 'stand_in') { this.#standIn(item); continue }
          if (item.phase === 'first_token') first = item.ms
          continue
        }
        if (item.type === 'error') { bad++; this.#notes.push(`这一行读不懂，没有做：${item.message}`); continue }
        const command = item.type === 'prose' ? { verb: 'say', text: item.text, line: `say ${JSON.stringify(item.text)}` } : item.command
        const { verb } = command
        if (verb === 'none') { got.none = true; wrote.push(command.line); continue }
        if (verb === 'pick') { got.picked = true; wrote.push(command.line); continue } // 写给它自己看的：先挑好，后面才不会顺手多点几个
        // 他还没说完：收不回来的先压着
        if (!round.final && (verb === 'done' || !this.#hands.early(command, look, about?.text)) && !await round.untilFinal()) break
        if (verb === 'done') { got.done = command; wrote.push(command.line); break }
        const moves = !['say', 'ink', 'route', 'label', 'clear', 'wait', 'watch', 'zoom', 'screen'].includes(verb)
        if (moves) {
          if (got.gui >= (this.#hands.drawing ? MAX_DRAWING_ACTIONS : MAX_SCREEN_ACTIONS)) { got.look = true; break }
          if (!got.gui && this.#circling(command, seen.look, task)) { wrote.push(command.line); got.look = true; break }
          await pause(this.#softUntil - Date.now(), round.signal)
          if (round.dropped) break
          if (!task.acted || this.#state !== 'acting') { task.acted = true; this.#setState('acting') }
        }
        const started = performance.now()
        this.#watching = verb === 'watch'
        const done = await this.#hands.do(command, { look, signal: moves ? signal : round.signal, waits: round.signal, sure: task.moved === n - 1, idle: task.idle, said }).finally(() => { this.#watching = false })
        if (done.watched !== undefined) { got.watched = true; task.watched += done.watched; task.startedAt += done.watched }
        this.#acted(command, done, started, round)
        if (done.aborted && !done.ok && !done.gui) break
        wrote.push(command.line)
        if (done.look) look = { ...done.look, ink: this.#hands.ink.shown }
        if (done.gui) {
          if (done.ok && about && !round.final && /^(?:click|set|fill|type|url|search)$/.test(verb)) (about.early ??= []).push(command.line)
          got.gui++
          got.last = command
          task.actions++
          got.evident &&= Boolean(done.evident)
        }
        if (done.from) this.#last = { verb, from: done.from, typed: done.typed || this.#last?.typed, seq: this.#last?.seq ?? done.since ?? look.seq, waited: Boolean(done.waited), ...(opensWindow(command) ? { opens: performance.now(), window: String(look.front?.windowId) } : {}) }
        if (done.ok && done.gui && strides(command, look, task.words ??= new Set())) afresh(task)
        if (done.fatal) throw Object.assign(done.error, { fatal: true })
        if (verb === 'say') got.spoke = command.text
        else if (done.drew) got.drew = true
        else this.#did.push({ line: command.line, ok: done.ok, ...(done.note ? { note: done.note } : {}), ...(done.filled ? { filled: done.filled } : {}) })
        if (done.changed) task.moved = n
        if (done.zoom) this.#zoom = done.zoom
        if (done.denied) { got.denied = done.denied; break }
        if (done.then === 'look') { got.look = true; break }
      }
      // 路线还在找：画好了再算完。他又开口了就不等
      const drawn = await this.#hands.ink.drawn()
      if (drawn?.said) got.spoke = drawn.said
      if (drawn?.note) this.#did.push({ line: drawn.line, ok: drawn.ok, note: drawn.note })
    } finally {
      round.close()
      this.#round = null
      this.#keep(seen, wrote, round, bad)
    }
    // 后半句没认出来，或者没做成：整句再给模型看一遍，做过的它看得到
    if (local && about && (!local.whole || this.#did.at(-1)?.ok === false)) about.told = { text: '', final: false }
    if (signal.aborted) return
    // 只是守着画面的这一轮，不算做了一步
    if (got.watched && !got.gui && !got.spoke && !got.drew) { task.idle++; task.watches++ } else {
      task.idle = 0
      if (round.final && wrote.some((line) => !/^none\b/.test(line))) task.tries = (task.tries ?? 0) + 1 // 他还在说的时候问的，不算做了很久
    }
    if (think && got.gui && !got.done) this.#notes.push('这是停下来想过以后换的路：先顺着它走，不要马上又换回去。')
    this.#dim()
    this.#tracer.event('screen.round', { n, ms: Math.round(performance.now() - t0), firstTokenMs: first, commands: wrote.length, gui: got.gui, words: heard.length, final: round.final, think })
    this.#emit('round', { n, firstTokenMs: first, ms: Math.round(performance.now() - t0), commands: wrote.length })
    this.#next(got, { task, round, about, wrote, bad, local, look })
  }

  /**
   * 记进历史。一行都没写出来就被打断的，不算问过，话留着下次再给；只写了 none 的（不是叫它做事、还听不出要做什么），
   * 话算给过了，但不留在历史里。
   */
  #keep(seen, wrote, round, bad) {
    const kept = bad > 0 || wrote.some((line) => !/^none\b/.test(line))
    if (!kept) {
      this.#did.unshift(...seen.did)
      this.#notes.unshift(...seen.carry)
      if (!wrote.length) return
    }
    seen.heard.forEach((h, i) => {
      // 问的时候他还没说完，写着写着说完了，话还是那句：这一轮答的就是整句
      h.told = h === round.about && round.final ? { text: h.text, final: true } : { text: seen.said[i].text, final: seen.said[i].final }
      h.answer = kept ? 'more' : 'none'
      h.kept ||= kept
    })
    if (!kept) return
    // 一直守着画面的，只留最近一次
    const idle = (turn) => /^watch\b[^\n]*$/.test(turn?.wrote ?? '') && !turn.seen.said.length
    const turn = { seen, wrote: wrote.join('\n') }
    if (idle(turn) && idle(this.#turns.at(-1))) this.#turns.pop()
    this.#turns.push(turn)
    if (this.#turns.length > this.#o.maxTurns) this.#turns.splice(0, this.#turns.length - this.#o.keepTurns)
    // 图只有最近一轮还用得上
    const old = this.#turns.at(-2)
    if (old?.seen.look) old.seen = { said: old.seen.said, did: old.seen.did, notes: old.seen.notes, look: { front: old.seen.look.front } }
  }

  /** 这一轮完了，接下来怎么办。 */
  #next(got, { task, round, about, wrote, bad, local = null, look = null }) {
    if (about) task.about = about
    const waiting = task.about && !task.about.final // 他还在说
    task.claimed = null
    if (got.none && task.checking && !about && !got.gui && !got.spoke && !got.done) return this.#over('done', task.checking.summary) // 核对过了，没有要再做的
    // 没有新的话，事情也没说完，它却写 none：多半是在等什么。问清楚一次，还是 none 就算做完了
    if (got.none && !about && !got.gui && !got.spoke && !got.done && task.asks?.length && !task.blank) {
      task.blank = task.more = task.think = true // 快的那个没主意了：请想得细的看一眼
      this.#notes.push('他没有说新的话。没做完就接着做，在等什么就写 watch，都好了就写 done。')
      return
    }
    if (got.none && !got.gui && !got.spoke && !got.done) {
      if (waiting) { task.open = true; return } // 等他说完，或者接着说
      if (about?.kept) return this.#over('done') // 前半句就把事做完了
      // 叫它做事却没人理，是最糟的：头一句再问一次，真是闲话它还会写 none。做到一半插进来的，像是在叫它做事才再问
      if (about && !task.blank && (ORDER.test(about.text) || !task.asks?.some((h) => h !== about))) {
        task.blank = task.more = task.think = true
        about.told = null
        this.#notes.push('再看一眼他这句：是叫你做事、问屏幕上的东西，就去做、去答，画面上没有也 say 一声。是跟别人说的、自言自语、说电脑外面的事，还是写 none。')
        return
      }
      this.#heard = this.#heard.filter((h) => h !== about)
      task.asks = task.asks?.filter((h) => h !== about)
      if (!task.asks?.length) return this.#over('none')
      // 他插了一句别的，原来的事还没做完
      if (task.open) { task.open = false; task.more = true; this.#notes.push('他刚才那句不是叫你做事。接着做原来没做完的。') } else this.#over('none')
      return
    }
    // 整句给它看过了，才算进“他要的”。答到一半他又往下说的，下一轮再看
    if (about?.final && about.told?.final && about.told.text === about.text && !task.asks?.includes(about)) (task.asks ??= []).push(about)
    if (round.dropped && !got.done && !got.denied) { task.open = true; return } // 有新的话，马上再问
    task.open = false
    if (got.denied) return this.#over('denied', got.denied)
    if (got.done && !bad && unfinished(got.done.summary) && !(task.hasty > 1)) {
      task.hasty = (task.hasty ?? 0) + 1
      task.more = true
      this.#notes.push(`你写了 done，可你自己说的是“${got.done.summary}”。还没做的接着做，全做完了再写 done。`)
      return
    }
    if (got.done && !bad) { // 有一行没读懂就写 done 的，那一样还没做
      // 刚动过手、还没看见结果的，看一眼再说；看过之后它还说做完了，就是做完了
      if (got.gui && !got.evident) { task.more = true; task.claim = { summary: got.done.summary, last: got.last, from: look, local: Boolean(local) }; task.claimed = wrote; return }
      return this.#over(got.gui || task.acted ? 'done' : 'answered', got.done.summary || got.spoke, { spoke: Boolean(got.spoke) })
    }
    if (got.look || bad) { task.more = true } else if (got.gui) { if (waiting) task.open = true; else task.more = true } else if (got.spoke || got.drew) {
      if (!waiting) return this.#over(task.acted ? 'done' : 'answered', got.spoke, { spoke: true })
      task.open = true
    } else if (!wrote.length || got.picked) {
      // 一个字都没写，或者挑好了还没动手
      if (task.empty) return this.#fail('模型未响应，请重试')
      task.empty = true
      task.more = true
      return
    }
    task.empty = false
    if (task.circles > 2) return this.#fail('未找到目标，已停止。请换个说法重试')
    // 换了办法的，让它做完
    if (task.stuck?.times >= 4 && wrote.includes(task.stuck.line)) this.#fail('多次操作无响应，已停止。请换个说法重试')
  }

  /** 这件事完了。 */
  #over(outcome, summary = '', { spoke = false } = {}) {
    const task = this.#task
    if (!task) return
    task.more = false
    task.open = false
    void this.#hands?.release()
    if (outcome !== 'stopped') {
      this.#task = null
      this.#heard = this.#heard.filter((h) => !h.told || !h.final)
      this.#setState('idle')
      if (outcome === 'done') {
        this.#shell.send({ type: 'done', summary: summary || '已完成', ...(spoke || !summary ? { quiet: true } : {}) })
      } else if (outcome === 'answered' && !spoke && summary) this.#say(summary)
      else if (outcome === 'denied') this.#say(summary)
    }
    this.#emit('idle', { outcome, summary, rounds: task.rounds, actions: task.actions, ms: Date.now() - task.startedAt })
  }

  // ───────────── 停在半路 ─────────────

  #fail(message) {
    const task = this.#task
    this.#task = null
    if (task) task.more = task.open = false
    void this.#hands?.release()
    this.#setState('idle')
    this.#shell.send({ type: 'fail', message })
    this.#emit('idle', { outcome: 'failed', summary: message, rounds: task?.rounds ?? 0, actions: task?.actions ?? 0, ms: task ? Date.now() - task.startedAt : 0 })
  }

  /** 停下，进度留着。pause 是 null：他自己动了键鼠。 */
  #hangUp(reason) {
    this.#pause = reason ?? { reason: 'user' }
    void this.#hands?.release()
    const task = this.#task
    if (task) { task.more = false; task.open = false }
    this.#did.push(...(reason ? [] : [{ line: '（他自己动了键鼠，后面的没有做）', ok: false }]))
    this.#setState('yielded')
    this.#emit('idle', { outcome: 'yielded', summary: reason?.message ?? '', rounds: task?.rounds ?? 0, actions: task?.actions ?? 0, ms: task ? Date.now() - task.startedAt : 0 })
    if (reason?.permission) void this.#awaitPermission()
  }

  #trouble(err) {
    this.#tracer.event('screen.trouble', { code: err?.code ?? null })
    this.#emit('trouble', { error: err })
    const permission = missingPermission(err)
    if (permission) { this.#hangUp(permissionCard(permission, this.#task?.granted === permission ? 'stale' : 'missing')); return }
    // 模型那边断了一下：什么都没做的话自己再试一次
    if (err?.retryable !== false && err?.name === 'ModelError' && this.#task && !this.#task.retried) { this.#task.retried = true; this.#task.more = true; return }
    this.#hangUp(troubleCard(err, { settingsWindow: this.#o.settingsWindow }))
  }

  /** 看得准的那个请不动了：点得不如平常准，要告诉他。同一个原因只说一次。 */
  #dim() {
    const { who, why } = this.#planner.dim ?? {}
    if (!why || this.#standsIn.has(`dim ${why}`)) return
    this.#standsIn.add(`dim ${why}`)
    this.#tracer.event('screen.dim', { why })
    this.#say(`${callIt(who)} ${why}，点击精度可能下降`)
  }

  /** 平常用的模型不行了，换备用模型：告诉他为什么、换成了谁。同一个原因只说一次。 */
  #standIn({ from, to, why, blur }) {
    this.#tracer.event('screen.stand_in', { why })
    if (this.#standsIn.has(why)) return
    this.#standsIn.add(why)
    this.#say(`${callIt(from)} ${why ?? '出错'}，已切换到 ${callIt(to)}${blur ? '，点击精度可能下降' : ''}`)
  }

  /** 停在“需要……权限”那张卡上：隔一会儿问一次，给了就接着做。 */
  async #awaitPermission() {
    const asking = this.#asking = {}
    const { permission } = this.#pause
    const until = Date.now() + this.#o.permissionWaitMs
    while (Date.now() < until) {
      await pause(this.#native.config?.inPlace ? this.#o.freshPollMs : this.#o.permissionPollMs)
      if (this.#asking !== asking || this.#disposed) return
      const state = (await askPermissions(this.#native).catch(() => null))?.[permission]
      if (this.#asking !== asking) return
      // 换档要先去掉再加：中间那一会儿是没有，卡上还写着怎么换
      if (state === 'partly' || state === 'stale') this.#reword(permissionCard(permission, state))
      if (state === 'stale') return
      if (state !== 'given') continue
      if (!this.#task) { this.#recheck(); return }
      this.#task.granted = permission
      this.#onResume()
      return
    }
  }

  /** 还停在那张卡上，说法换了。 */
  #reword(card) {
    if (card.message === this.#pause.message) return
    this.#pause = card
    this.#setState('yielded', true)
  }

  /** 手上没有事，只是缺权限停着：再看一遍，还缺就接着要。 */
  #recheck() {
    this.#pause = null
    this.#asking = null
    this.#setState('idle')
    void this.prepare()
  }

  #onOpenSettings() {
    const permission = this.#pause?.permission
    if (!permission) return
    void this.#awaitPermission()
    void Promise.resolve(this.#o.openSettings?.(permission)).catch((err) => {
      // 驱动报的是交给它的那几句（permissionGuideParams）；超时这类是英文，不给他看
      const raw = err?.rawMessage ?? ''
      this.#say(/\p{Script=Han}/u.test(raw) ? raw : '无法打开系统设置')
    })
  }

  // ───────────── 说出去 ─────────────

  #setState(state, again = false) {
    if (state === this.#state && state !== 'stopped' && !again) return
    this.#state = state
    const stop = state === 'yielded' && this.#pause?.message ? this.#pause : null
    this.#shell.send({ type: 'state', state, ...(this.#display !== null ? { display: this.#display } : {}), ...(stop ? { pause: stop } : {}) })
    this.#tracer.event('screen.state', { state })
    this.#emit('state', { state })
    this.#o.onRunning?.(['planning', 'acting', 'listening'].includes(state))
  }

  #say(text) {
    this.#shell.send({ type: 'caption', text, final: true })
  }

  #acted(command, done, started, round) {
    const ms = Math.round(performance.now() - started)
    this.#tracer.event('screen.did', { verb: command.verb, ok: done.ok, ms, ...(done.by ? { by: done.by } : {}), ...(done.changed ? { changed: true } : {}), ...(round.about?.finalAt ? { sinceFinalMs: Date.now() - round.about.finalAt } : {}) })
    this.#emit('did', { line: command.line, verb: command.verb, ok: done.ok, by: done.by, note: done.note, ms, at: Date.now() })
  }
}
