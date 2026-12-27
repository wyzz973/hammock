/**
 * 动手：一条指令 → 真鼠标、真键盘。屏幕上的画和字幕在 ink.mjs，滑块拖到哪儿怎么算在 dial.mjs。
 *
 * 每一条都是：找到目标 → 过闸门（收不回来的先问）→ 鼠标滑过去 → 落点还是模型看到的那个样子才按下去。
 * 要等下一次看画面才知道成没成，所以这里只说“做了没有、为什么没做”，不说“成了”。
 */
import { EYE, aim, around, boxOf, follow, hasTwin, insideText, lineOf, named, oneWord, openPoint, roomFor, sameLater, textBox, viewOf } from './aim.mjs'
import { amountAt, amountsIn, changedAmount, closestStop, isAmount, nextStop, numberIn, onTrack, pastEnd, rangeOf, slack } from './dial.mjs'
import { Ink } from './ink.mjs'
import { SURE_NAME, centredOn, gap, middle, pickThing, pin, plain } from './match.mjs'
import { SAME, pause, signsOf } from './eyes.mjs'
import { modelSpace, pictureMap } from '../models/dialects/screen.mjs'
import { namesOf } from './risk.mjs'
import { itemOf } from '../actions/gate.mjs'
import { stepTitle } from '../actions/targets.mjs'
import { soundsLike } from '../core/pinyin.mjs'

/** 只写了名字、还没出现的，最多等它这么久。 */
const APPEAR_MS = 1500
/** 画面没有动静时，模型说等多久也最多等这么久。 */
const IDLE_WAIT_MS = 1500
/** 点开菜单之后，里面的选项最多等它这么久。 */
const MENU_MS = 700
/** 滚到头、滚到看见某几个字：一次滚这一屏的几成，最多滚这么多次、这么久。留两成重着，正好卡在边上的字不会漏掉。 */
const SCROLL_PART = 0.8
const SCROLL_TIMES = 60
const SCROLL_MS = 20_000
/** 拖完了，拿不准是画了一笔还是搬了一样东西：最多再等这么久。 */
const STROKE_MS = 300
/** 滚动时，变的地方离鼠标这么远以内，才算鼠标底下那一块动了：正底下可能刚好是一片空白。 */
const ROLLED = 100
/** mouse_down 之后最多按着看这么多轮：忘了松开的，替它松开。 */
const HELD_ROUNDS = 3
/** 守着画面时变得比这还少（时钟、闪动的光标），不算变。 */
const WATCH_SHARE = 0.0005
/** 守着一直在动的画面（放着视频），又没有新的字和按钮：问过几次之后，最多隔这么久再问一次。 */
const WATCH_GAP_MS = 1500
/** 只说了样子、没说挨着谁：照样子就认得出来。 */
const looksOnly = (target) => Boolean(target?.look && target.name && !target.beside)
/** 照样子接着点：这么久没有新的就回来；一口气最多点这么久。 */
const CHASE_IDLE_MS = 2500
const CHASE_MS = 60_000
/** 一连点了这么多个一样的，提醒它可以交给本机。 */
const SAME_TIMES = 3
/** 按住把手之后先往哪边试着挪：[横 0 竖 1, 几个点]。一格一格跳的滑块，挪少了数不变，再挪远一点。 */
const NUDGES = [[0, 24], [0, 80], [0, -80], [1, -24], [1, -80], [1, 80]]
/** 之后最多再挪几次。 */
const DIAL_STEPS = 12
/** 为什么停下来的，告诉模型。 */
const CHASED = { idle: '一会儿没有新的了，看看是不是完了', again: '点过的那几处又变回了原样，没有再点：看清楚现在要的是不是还是这样点它，不是就换；是就再写一次 chase', time: '点了一分钟了，还有就接着写 chase', window: '最前面换了窗口，停下来了', user: '他自己动了鼠标，停下来了', max: '先点这几个，看看点得对不对：对就再写一次同样的 chase，这回会多点一些；不对就换' }
/**
 * 手快，眼睛要跟得上：头一回只点几个就停下来，让模型看一眼点得对不对。它看过还这样写，下一回才放开一些，再下一回再放开一些。
 * most：一回最多点几个；each：每一处最多点几次（打地鼠会从同一个洞里再冒出来；点了没用的，过一会儿变回原样，看着也像又冒出来了）。
 */
const CHASE_TRUST = [{ most: 3, each: 1 }, { most: 12, each: 2 }, { most: 60, each: 9 }, { each: 99 }]
/** 整块屏变了不到这么多，才说得清是哪几处变了。 */
const FEW = 0.1
/** 菜单栏占的这一条（带刘海的也够）：钟走一格、电量变一格，不算等到了。 */
const MENU_BAR = 48
/** 画面分成多少列格子算“变了多少”（驱动的规矩）。 */
const GRID_COLS = 96
/** 在画布上点工具、点颜色：它自己那一小块变了，看它周围这么大一圈还是不是老样子。 */
const AROUND = 90
/** 离画过的地方这么近的，也算在里面：树干贴着树底下起笔，星星挨着树尖。 */
const BESIDE = 48
/**
 * 画一笔拐弯的：按住这么久再走，每个拐角停这么久，收笔时沿着来路往回带这么长（点）。系统的画笔把落笔、收笔时马上拐弯的
 * 一小段当成手抖去掉，尖角落在两帧中间就画圆了：真机上的“无边记”里，小五角星少了尖，小菱形只剩一个勾（2026-12-24 一项一项量的，
 * 少了哪一样都会断）。往回带的那点和刚画的重在一起，去掉的就是它；不去掉也看不出来。
 */
const PEN = { holdMs: 120, cornerMs: 24 }
const PEN_TAIL = 8
/** 点了会弹出一片控件的按钮（颜色面板）：下回点完，最多等它弹出来这么久。 */
const PANEL_MS = 1200
/** 冒出来这么多个新控件，才算弹出了一片。 */
const PANEL_SIZE = 4
/** 点了会弹出菜单的。 */
const MENUS = new Set(['AXPopUpButton', 'AXMenuButton', 'AXMenuBarItem', 'AXMenuItem', 'AXComboBox'])
const DIALS = new Set(['AXSlider', 'AXIncrementor', 'AXStepper', 'AXScrollBar'])
const ON = /^(?:on|true|yes|开|打开|开启|勾上|勾选|选中)$/i
const OFF = /^(?:off|false|no|关|关闭|关掉|不勾|取消)$/i
/** 上网搜用哪家。%s 换成要查的。 */
export const SEARCH_URL = 'https://www.bing.com/search?q=%s'
/** 输入框里已经有这么多字，就不整个换掉：多半是一篇文章，不是一个框。 */
const LONG_TEXT = 200
const TEXT_ROLES = new Set(['AXTextField', 'AXTextArea', 'AXSearchField', 'AXSecureTextField', 'AXComboBox'])
/** 这些不是能打字的地方，不在上面全选。 */
const NOT_FIELDS = new Set(['AXButton', 'AXLink', 'AXMenuItem', 'AXMenuButton', 'AXPopUpButton', 'AXCheckBox', 'AXRadioButton', 'AXSwitch', 'AXSlider', 'AXTab'])
/** 这些要指着一样东西做。 */
const POINTS_AT = new Set(['click', 'hold', 'chase', 'down', 'up', 'hover', 'fill', 'set', 'drag', 'ink', 'label'])
/** 做完这些，画面多半整个换了：先等它停下来，后面的才好接着做。 */
const SWITCHES = new Set(['open', 'url', 'search', 'window'])
/** 画完还留在屏幕上的，这些动作之后就不在原来的地方了，擦掉。 */
const MOVES_THINGS = new Set(['click', 'hold', 'chase', 'down', 'up', 'set', 'drag', 'press', 'scroll', 'open', 'url', 'search', 'window'])

/** 驱动报的错，用模型看得懂的话说。 */
const WHY = {
  LOOK_CHANGED: '那个地方和你看到的不一样了，没有点',
  APP_NOT_ALLOWED: '这个应用不在允许操作的名单里',
  SECURE_INPUT: '正在输密码，不能替他打字，请他自己来',
  INPUT_BUSY: '他正按着鼠标',
  WINDOW_NOT_FOUND: '这个窗口已经没有了',
  SYSTEM_DIALOG: '那儿是系统弹出来的询问（授权、密码这类），只有他本人能答，没有动',
}
/** 打字、按键的。这时候最前面要是不许看的应用，字就进到它里面去了。 */
const KEYS = new Set(['type', 'press', 'fill', 'set'])
/** 做了这些，刚点中的那一项还是它（菜单里再点一下，由 #pick 自己定）。 */
const KEEPS_PICKED = new Set(['click', 'hover', 'scroll'])
const MEDIA_KEYS = new Set(['playpause', 'next', 'previous', 'mute', 'volumeup', 'volumedown', 'brightnessup', 'brightnessdown'])
/** 不许看的应用（密码管理器）：图里没有它，看着是后面的东西，点下去、打字却会进到它里面。 */
const handsOff = (app) => ({ ok: false, note: `那儿是“${app.name || '一个应用'}”，它不许你看，也不许你动。做别的先切到别的应用；要动的就是它，请他自己来`, then: 'look' })
/** 从前到后，这一点上头一个窗口是不是不许看的。 */
function shutAt(look, [x, y]) {
  const top = (look.windows ?? []).find((w) => w.width && x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height)
  return top?.hidden ? top : null
}
/** 这几样换个做法也没用，停下来告诉他。 */
export const FATAL = new Set(['PERMISSION_DENIED', 'SESSION_LOCKED', 'NATIVE_CLOSED'])

/**
 * @typedef {Object} Done
 * @property {boolean} ok
 * @property {string} [note]        给模型看的一句
 * @property {boolean} [gui]        动过真键鼠或者切了应用：画面可能变了
 * @property {number} [from]        从这一刻起看效果
 * @property {boolean} [typed]      打过字：控件的值变了，要重读
 * @property {'look'} [then]        后面的先别做，看一眼再问
 * @property {number[]} [zoom]      下一眼带上这一块的大图
 * @property {boolean} [evident]    成没成当场就知道，不用再看一眼核对
 * @property {string} [by]          落点是靠什么定的：list 控件清单，name 认出来的字，spot 看得准的那个，shape 旁边的图形，place 照写的位置，guess 都没有，猜的
 * @property {string} [denied]      用户没同意；是给他看的一句
 * @property {string} [fatal]       做不下去的错误码
 */

export class Hands {
  #native; #eyes; #gate; #shell; #space; #only; #now; #findLine; #searchUrl; #watchMs; #eye; #findSpot; #signal = null; #waits = null
  #pins = new Map() // 这一轮里找过的：要点什么 → 在哪儿（还在找的是 Promise）
  #wrote = false // 刚在这儿打过字：接着按回车就是发出去
  #before = null // 这一轮里上一条动了手的：{ verb, from, field, seq }
  #canvas = null // 正在哪个窗口的画布上画：{ windowId, zone }。zone 是这一轮里画过的地方，模型还没看见画上去的样子
  #panels = new Map() // 哪个应用的哪个按钮，点了会弹出一片控件 → 那一片在哪儿
  #acts = 0 // 这一轮里动了几下手
  #rolls = [] // 其中滚的是哪几处
  #shown = [] // 模型更早看过的几张，近的在前
  #said = ''
  #blind = false // 这一轮里换过画面，模型还没看见新的
  #mouse = null   // 这一轮里鼠标停在哪儿
  #base = null    // 模型看到的那一眼
  #picked = null  // 刚点中的：{ names, menu } 右键点的、点开“更多”菜单的（menu）是哪一项，或者选中了哪一项；{ words } 双击选中了字，{ line } 三击选中的是哪一行
  #pressed = null // 这一轮里刚点过的控件，点之前的样子
  #held = null    // mouse_down 按着还没松开的：{ aimed, rounds }
  #same = null    // 一连几下都是同一种点法、点同一种样子的：{ key, n }
  #trust = null   // 刚才照样子接着点的是什么、放开到第几档了：{ key, level }。中间做过别的就不算了
  #presses = []   // 这一轮里按过哪儿：{ how, point }。how 是怎么按的（左键点一下、双击、按着拖……），换一种按法不算同一回事
  #dead = []      // 按过、画面没有反应的：{ how, point, times }。画面一变就全不作数了
  #known = new Map() // 这件事里认准过的样子：叫什么 → 驱动记着的那个样子的编号
  #learning = []  // 刚照着样子点下去的：{ name, id }。画面有反应了，才算认准了
  #fresh = []     // 和上一眼比，新变了样的几小处；自己按的那儿变了是应该的，不算

  /**
   * @param {Object} deps
   * @param {{request:Function}} deps.native
   * @param {import('./eyes.mjs').Eyes} deps.eyes
   * @param {import('./risk.mjs').ScreenGate} deps.gate
   * @param {{send:(msg:Object)=>void}} deps.shell
   * @param {string} [deps.coordSpace]          模型写位置用的约定
   * @param {string[]|null} [deps.onlyBundleIds]   只许动这些应用（测试用）
   * @param {Function|null} [deps.route]           在地图上找路（models/screen.mjs 的 route）
   * @param {string} [deps.searchUrl]              上网搜用的网址
   * @param {Object|(()=>Object)} [deps.eye]   写位置的模型看得多准：{near, snap, precise}（档案里量出来的，见 match.mjs）。会换人写的，给现取的函数
   * @param {Function|null} [deps.spot]            请看得准的模型找一样东西（models/screen.mjs 的 spot）
   * @param {Function|null} [deps.along]           请看得准的模型沿着一条线描（models/screen.mjs 的 along）
   */
  constructor({ native, eyes, gate, shell, coordSpace = 'view-px', onlyBundleIds = null, route = null, searchUrl = SEARCH_URL, watchMs = 10 * 60_000, now = Date.now, eye = null, spot = null, along = null }) {
    this.#watchMs = watchMs
    this.#searchUrl = searchUrl
    this.#findSpot = spot
    this.#findLine = along
    this.#eye = () => ({ ...EYE, ...(typeof eye === 'function' ? eye() : eye) })
    this.#native = native
    this.#eyes = eyes
    this.#gate = gate
    this.#shell = shell
    this.#space = coordSpace
    this.#only = onlyBundleIds?.length ? onlyBundleIds : null
    this.#now = now
    /** 说的和画的。 */
    this.ink = new Ink({ shell, eyes, space: coordSpace, now, route, aim: (target, look) => this.#aim(target, look), room: (target, look) => this.#room(target, look), waits: () => this.#waits })
  }

  /** 新的一轮：模型刚看过这一眼。它写的编号、位置说的都是这一眼里的。 */
  begin(look = null) {
    this.#learn(look)
    if (this.#held && ++this.#held.rounds > HELD_ROUNDS) void this.release()
    if (this.#base) this.#shown = [this.#base.seq, ...this.#shown].slice(0, 3)
    this.#acts = 0
    this.#presses = []; this.#rolls = []
    this.#pins.clear()
    this.#before = null; this.#pressed = null; this.#blind = false; this.#base = look
    this.#mouse = look?.cursor ? [look.cursor.x, look.cursor.y] : null
    this.#canvas = this.#canvas && String(look?.front?.windowId) === this.#canvas.windowId ? { windowId: this.#canvas.windowId, zone: null } : null
  }

  /** 换了一件事、停过手：中间他自己可能点过别的，刚才点中的是谁不作数了。 */
  fresh() { this.#picked = null; this.ink.fresh(); this.#canvas = null; this.#shown = []; this.#dead = []; this.#known.clear(); this.#learning = []; this.#trust = null; this.#same = null }

  /** 变的地方里有没有刚按的那几处。 */
  felt(changed) { return Boolean(changed?.share && changed.box) && this.#presses.some(({ point: [x, y] }) => (changed.parts?.length ? changed.parts : [changed.box]).some((box) => touch(box, [x - 24, y - 24, 48, 48]))) }

  /**
   * 上一轮动过手之后又看了一眼。画面没有反应的（still），按过的那几处记下来，下回找同一样东西绕开它们。
   * 勾上一个框，整块屏上只差那么一小格：变的地方就在按的那儿（changed.parts），算有反应。没动过手、只是又看了一眼的，still 是 null。
   * @returns {{dead:string[], lines:string[], stayed:string[]}}   dead：哪几处按了没反应，写成模型写位置的样子；lines：是哪几条指令；stayed：画面别处变了，拖的那样东西却还在原处的，叫什么
   */
  reacted(still, look) {
    const presses = this.#presses.splice(0), { changed, picture } = look
    const boxes = changed?.share ? (changed.parts?.length ? changed.parts : [changed.box].filter(Boolean)) : []
    const near = (box, { point: [x, y] }) => touch(box, [x - 24, y - 24, 48, 48])
    this.#fresh = changed?.share < FEW && changed.parts ? changed.parts.filter((box) => !presses.some((p) => near(box, p))) : []
    const stayed = still === false ? presses.filter((p) => p.grabbed && !boxes.some((box) => touch(box, p.grabbed.rect))).map((p) => p.grabbed.name) : []
    if (still === null) { if (changed?.share >= 0.002) this.#dead = []; return { dead: [], lines: [], stayed } }
    for (const { name, id } of this.#learning.splice(0)) if (!still) void id.then((v) => { if (v) this.#known.set(name, v) })
    if (!still) { this.#dead = []; return { dead: [], lines: [], stayed } }
    const dead = presses.filter((p) => !boxes.some((box) => near(box, p)))
    for (const { how, point } of dead) {
      const same = this.#dead.find((d) => d.how === how && Math.hypot(d.point[0] - point[0], d.point[1] - point[1]) <= 3)
      if (same) same.times++; else this.#dead.push({ how, point, times: 1 })
    }
    return { dead: picture ? dead.map(({ point }) => modelSpace(this.#space, picture).out(...pictureMap(look.display, picture).toPicture(...point)).join(',')) : [], lines: dead.map((p) => p.line), stayed }
  }

  /**
   * 上一轮光是在滚：鼠标底下那一块动了没有。
   * @returns {boolean|null}   null：没滚过，还做了别的，或者不知道哪儿变了
   */
  rolled({ changed }) {
    const rolls = this.#rolls.splice(0)
    return changed && rolls.length && rolls.length === this.#acts ? rolls.some((point) => rolledAt(point, changed)) : null
  }

  /** 还按着的鼠标键松开。这件事完了、停了，都要叫一声；没按着就什么都不做。 */
  async release() {
    if (!this.#held) return
    this.#held = null
    await this.#native.request('screenInput', { do: 'up', button: 'left' }, { timeoutMs: 3000 }).catch(() => {})
  }

  /** 上一轮只点了一个按钮，这一眼里多出一片控件（颜色面板、工具条）：记下来。下回点完它，等那一片出来了再做后面的。 */
  #learn(look) {
    const box = this.#before?.verb === 'click' && this.#acts === 1 && this.#pressed ? newcomers(look, this.#base) : null
    if (box) this.#panels.set(panelKey(this.#pressed, look), box)
  }

  /** 正在画布上一笔一笔地画。 */
  get drawing() { return Boolean(this.#canvas) }

  /** 他还没说完时，这一条能不能先做。said：他到现在为止说的。 */
  early(command, look, said) {
    const { target } = command
    const aimed = target ? this.#aim(target, this.#base && (target.id !== undefined || target.point) ? this.#base : look) : null
    if (aimed && !aimed.ok && !aimed.absent) return false
    return this.#gate.early(command, { look, aimed: aimed?.ok ? aimed : null, writing: this.#wrote, picked: this.#picked, said })
  }

  /**
   * 模型刚写出来的一条：要动的东西清单里认不准的，马上开始找（认出来的字、请看得准的那个看一眼），不等前面几条做完。
   * 轮到它的时候多半已经有答案了。只看，不动手。
   */
  foresee(command, { said = '', signal = null } = {}) {
    const base = this.#base
    if (!base?.picture || !POINTS_AT.has(command.verb) || this.drawing || command.path?.length > 2 || command.along) return
    for (const target of command.path ?? [command.verb === 'set' ? gripOf(command) : command.target]) {
      if (!target?.name) continue
      const aimed = this.#aim(target, base)
      if (aimed.ok ? !aimed.sure : target.look && aimed.absent) void this.#pin(target, aimed.ok ? aimed.point : null, base, { said, signal, how: howOf(command) })
    }
  }

  /**
   * @param {import('../models/dialects/screen.mjs').Command} command
   * @param {{look:import('./eyes.mjs').Look, signal:AbortSignal, waits?:AbortSignal, sure?:boolean, idle?:number}} ctx
   *        look：模型看到的那一眼，或者在它之后又看过的一眼；sure：刚因为“和看到的不一样”重来过，不再比对
   *        idle：守着画面时，连着看了几次都还没等到；said：他要的是什么，确认卡上写删的是哪个时对一下
   *        signal 停的是已经在动的手；waits 只停等着的（等它出现、等他点头、等字幕读完）：他又开口时，手上这一下做完，别的不等了
   * @returns {Promise<Done & {look?:import('./eyes.mjs').Look}>}   look：中间又看过一眼，后面的指令用这个
   */
  async do(command, { look, signal, waits = signal, sure = false, idle = 0, said = '' }) {
    this.#signal = signal
    this.#waits = waits
    this.#said = said
    const { verb } = command
    if (MOVES_THINGS.has(verb)) this.ink.clear()
    try {
      const stop = await this.#pace(verb, look)
      if (stop) return stop
      const keys = KEYS.has(verb) || (verb === 'hold' && Boolean(command.key))
      if (keys && look.front?.hidden && !MEDIA_KEYS.has(command.key)) return handsOff(look.front)
      // 键盘不在这个窗口（系统弹窗一出来就抢走了，一个回车就替他答应了，驱动会拦）：先把它拿回来
      if (keys && look.front?.active === false && look.front.windowId && !MEDIA_KEYS.has(command.key)) await this.#native.request('raiseWindow', { windowId: String(look.front.windowId) }, { signal, timeoutMs: 4000 }).catch(() => {})
      const hand = `_${verb}` in this ? this : this.ink
      const done = await hand[`_${verb}`](command, look, sure, idle)
      if (done.gui) this.#acts++
      if (done.gui && verb !== 'chase') this.#trust = null
      if (done.gui) this.#suggest(command, done)
      if (done.gui && done.ok) this.#before = { verb, from: done.from, field: done.field, opens: done.opens, item: done.item, panel: done.panel, bar: Boolean(done.opens && this.#mouse && inMenuBar(this.#mouse, look)), seq: look.seq, keys: verb === 'type' || (verb === 'press' && !command.modifiers.length) }
      if (done.gui && !KEEPS_PICKED.has(verb)) this.#picked = null
      const switched = done.ok && (SWITCHES.has(verb) || Boolean(done.app)) // app：点的是程序坞里的图标，和 open 一样
      if (switched) { this.#eyes.display = null; this.#canvas = null } // 又跟着最前面的窗口看
      if (done.already) return done // 本来就在最前面：画面不会变，等不来什么
      if (switched) this.#blind = true
      if (verb !== 'type' && verb !== 'fill' && done.gui) this.#wrote = false
      if ((verb === 'type' || verb === 'fill') && done.ok) this.#wrote = !/\n\s*$/.test(command.text)
      if (!switched || done.then) return done
      // 后面写的多半要在新的画面上做：等它停下来。他又开口了就不等
      const seen = await this.#arrived(done, look).catch(() => null)
      // waited：等满了，画面还是动手之前的样子，会话不用再等第二遍。since：变没变，要和切过去之前的样子比
      return seen ? { ...done, look: seen, waited: seen.at <= done.from, since: look.seq } : done
    } catch (err) {
      if (signal?.aborted || waits?.aborted) return { ok: false, note: '没做完就停了', aborted: true }
      if (FATAL.has(err?.code)) return { ok: false, fatal: err.code, note: err.rawMessage ?? err.message, error: err }
      return { ok: false, then: 'look', gui: true, note: WHY[err?.code] ?? `没做成（${err?.rawMessage ?? err?.message ?? err}）`, changed: err?.code === 'LOOK_CHANGED' }
    }
  }

  /**
   * 切到了别的窗口：等画面停下来，看一眼。系统说窗口到前面了，图里可能还没画出来（刚启动的应用多半这样）：屏幕上那一块
   * 要是一点没变，就再等等。照着没画出来的那一眼去对，后面每一步都会对不上。
   */
  async #arrived({ from, slow, app }, was) {
    const until = this.#now() + (slow ? 2500 : 700)
    // 点了程序坞的图标，应用要过一会儿才出来：换了窗口、或者最前面就是它了，才算到了
    const absent = (seen) => app && seen.front?.name !== app && String(seen.front?.windowId) === String(was.front?.windowId)
    const patient = slow ? until : this.#now() + 300 // 本来就露在外面的窗口，拿到前面来也不会变多少：不久等
    for (let after = from; ;) {
      const seen = await this.#eyes.look({ after, quietMs: 160, timeoutMs: Math.max(0, until - this.#now()), since: was.seq, signal: this.#waits })
      if (this.#waits?.aborted || this.#now() >= patient || !(absent(seen) || unpainted(seen, was))) return seen
      after = this.#now()
    }
  }

  // ───────────── 鼠标 ─────────────

  async _click(command, look, sure) {
    const found = await this.#find(command.target, look, { how: howOf(command) })
    if (!found.ok) return found
    const at = await this.#onWords(command, found)
    if (!at.ok) return at
    const turned = this.#turned(command, at.aimed)
    if (turned) return turned
    if (at.words) { // 正好选中这几个字：点在开头，按住 shift 点在末尾
      const [x, y, , h] = at.words[0]
      const done = await this.#pressOn({ ...command, count: 1 }, { ...at, aimed: { ...at.aimed, point: [x, y + h / 2] } }, sure)
      if (done.ok) { await this.#upTo(at.words); this.#picked = { words: true } }
      return done
    }
    const done = await this.#pressOn(command, at, sure)
    if (done.ok && at.line) this.#picked = { words: true, line: at.line }
    return done
  }

  /** 一个一个地点一样的东西，每个都要回来问一次：点到第三个，告诉它可以交给本机接着点。 */
  #suggest(command, done) {
    const { verb, target, line } = command
    const key = done.ok && ['click', 'hold'].includes(verb) && looksOnly(target) && ['fresh', 'like', 'spot'].includes(done.by) ? `${howOf(command)} ${plain(target.name)}` : null
    this.#same = key ? { key, n: this.#same?.key === key ? this.#same.n + 1 : 1 } : null
    if (this.#same?.n === SAME_TIMES && this.#native.supports?.('screen-reflex')) done.note = [done.note, `这样的已经点了 ${SAME_TIMES} 个。后面要是都这样点，就写 chase ${line.replace(/\s+\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?/, '')}：再冒出来的本机接着点，不用每个都回来问你`].filter(Boolean).join('。')
  }

  /** 从光标那儿一直选到这几个字的末尾。 */
  async #upTo(words) {
    const [x, y, w, h] = words.at(-1)
    await this.#input({ do: 'click', x: x + w, y: y + h / 2, button: 'left', count: 1, modifiers: ['shift'] })
    this.#mouse = [x + w, y + h / 2]
    this.#pressed = null
  }

  /** 三击选中的一行带着行尾的换行：直接打字，下一行就并上来了。打字之前重新选一次，只选这一行的字。要删掉的不管，整行都没了才对。 */
  async #keepBreak(look) {
    const { text, point, radius } = this.#picked.line
    const words = await this.#locate(text, look, point, radius)
    if (!words.length) return
    await this.#input({ do: 'key', key: 'left' }) // 光标收到行首。不能用鼠标点：点在选中的字里面，应用先当是要拖它（真机上的“文本编辑”）
    await this.#upTo(words)
  }

  /**
   * 要点的是一段字里的几个（“把 hello 改成 hi”，双击 hello）：点在那几个字上。点这一大段的正中间，选中的是别的词，
   * 接着打字就把别的词换掉了（真机上的“文本编辑”就是这样）。在正文里、在输入框里双击，好几处又没写是哪一处的、
   * 找不准的，不点；别的（一行标题、一个链接、点一下单行的框）点哪儿都行，找不准就照旧点正中间。
   * 在输入框里双击，要选中的就是写的这几个字，一个不多一个不少：words 是它们占的地方，一行一块。
   */
  async #onWords({ target: { name, point, look: looks }, count = 1, button = 'left' }, at) {
    const { aimed } = at
    if (looks || (aimed.by && count < 2)) return at // 说的是样子；或者已经照画面里的字找准了
    const box = name ? textBox(aimed, name, at.look) : null
    if (aimed.by && !box) return at
    const pick = Boolean(box) && count === 2 && button === 'left'
    const times = name ? insideText(box ?? aimed.item, name, pick) : 0
    if (!times) return at
    const must = !point && box && (count > 1 || box.bounds[3] > 40)
    const radius = reach((box ?? aimed.item).bounds, aimed.point)
    if (times > 1 && must) return { ok: false, note: `这段字里有 ${times} 处“${name}”，没有点。写上位置说是哪一处`, then: 'look' }
    const words = await this.#locate(name, at.look, aimed.point, point ? 140 : radius)
    if (words.length) {
      const line = box && count === 3 ? lineOf(name, box.value) : null
      return { ...at, aimed: { ...aimed, point: middle(words[0]), rect: words[0] }, ...(pick && !oneWord(name, box.value) ? { words } : {}), ...(line ? { line: { text: line, point: middle(words[0]), radius } } : {}) }
    }
    return !must ? at : { ok: false, note: `没找准“${name}”在这段字里的哪儿，没有点。看图写上它的位置`, then: 'look' }
  }

  /**
   * 点一下换一个样子的按钮（循环方式、倍速）：刚点完它就变成要的那个了，它以为还要再点那个名字。再点一下就又换走了。
   * 只管同一轮里紧接着的：那是没看见结果时写的。
   */
  #turned({ target, count = 1, button = 'left' }, { element }) {
    const was = this.#pressed
    if (!was || !target.name || count !== 1 || button !== 'left' || !element?.bounds || element.role !== was.role || apart(element, was) > 3) return null
    return !named(was, target.name) && named({ label: element.label, value: element.value }, target.name) ? { ok: true, evident: true, note: `点完它已经是“${target.name}”了，没有再点` } : null
  }

  /** 找到了：滑过去，过闸门，按下去。 */
  async #pressOn(command, at, sure) {
    const { aimed } = at
    const way = this.#way(aimed)
    const [x, y] = way.at(-1)
    this.#show(command, aimed, 'click', way)
    const [, under] = await Promise.all([this.#glide(way, at.seen, sure, { aimed }), this.#eyes.at(x, y, this.#signal)])
    if (under?.hidden) return handsOff(under)
    const no = await this.#ask(command, { look: at.look, aimed, under: under?.element ?? null })
    if (no) return no
    // 框里选中着字：点在选中的里面，苹果自己的文本框先当是要拖它，光标不动，接着打字就错了地方。先按 ← 收起来
    if (under?.element?.picked && command.count === 1 && command.button === 'left') await this.#input({ do: 'key', key: 'left' })
    const single = command.button === 'left' && command.count === 1
    const panel = single && aimed.element ? this.#panels.get(panelKey(aimed.element, at.look)) : null
    const was = panel ? await this.#eyes.settle({ timeoutMs: 0, signal: this.#signal }) : null
    const { from, at: ended } = await this.#input({ do: 'click', x, y, button: command.button, count: command.count, ...(command.modifiers ? { modifiers: command.modifiers } : {}), ...(command.holdMs ? { holdMs: command.holdMs } : {}) })
    this.#presses.push({ how: howOf(command), point: [x, y], line: command.line })
    if (looksOnly(command.target) && aimed.rect && (aimed.by === 'spot' || aimed.by === 'fresh')) this.#learning.push({ name: plain(command.target.name), id: this.#alike({ sample: { seq: at.seen.seq, rect: aimed.rect }, max: 1 }).then((got) => got.sample) })
    const out = was ? await this.#unfolded(panel, was, at.look) : null
    const opens = command.button === 'right' || MENUS.has(aimed.element?.role) || MENUS.has(under?.element?.role) || inMenuBar([x, y], at.look)
    const other = otherThan(command.target.name, aimed.element ?? under?.element)
    this.#pick(command, aimed, at.look, opens)
    this.#pressed = aimed.element?.bounds && single ? aimed.element : null
    const app = under?.element?.role === 'AXDockItem' && command.button === 'left' ? under.element.label : null
    return { ok: true, gui: true, from: from ?? ended, by: aimed.by ?? (aimed.sure ? 'list' : 'place'), ...(other ? { note: `点到的是“${other}”` } : {}), field: TEXT_ROLES.has(aimed.element?.role), opens, item: aimed.element?.role === 'AXMenuItem' ? aimed.element : null, ...(app ? { app, slow: true } : {}), ...at.late, ...(out ? { look: out, panel } : {}) }
  }

  /** 点了会弹出一片控件的按钮：等那儿变了样、停下来，再读一遍，后面要点的就在里面。没弹出来是 null。 */
  async #unfolded(panel, was, look) {
    const when = await this.#eyes.waitChange({ since: was.seq, ms: PANEL_MS, share: shareOf(panel, was.display), signal: this.#waits })
    if (when === null) return null
    // 不要图：驱动只替模型看过的几张多留一会儿，别把它们挤掉
    const seen = await this.#eyes.look({ after: when, quietMs: 100, timeoutMs: 500, reread: true, picture: false, signal: this.#waits })
    return { ...seen, picture: look.picture }
  }

  /** 记下刚点中的是哪一项：接着点菜单里的“删除”、按 delete，动的就是它。 */
  #pick({ button = 'left', count = 1 }, aimed, look, opens) {
    const { element } = aimed
    if (element?.role === 'AXMenuItem' && this.#picked?.menu) return // 在它的菜单里往下点
    if (button === 'right') this.#picked = { names: namesOf(aimed, look), menu: true }
    else if (opens) { // 每一行自己的“更多”：当成一行一个的按钮，看它那一行写着什么
      const asButton = (e) => (e.role === element.role ? { ...e, role: 'AXButton' } : e)
      const row = element && !inMenuBar(aimed.point, look) ? itemOf(asButton(element), { ...viewOf(look), elements: look.controls.elements.map(asButton) }) : null
      this.#picked = row ? { names: [row.text], menu: true } : null
    } else if (count > 1) this.#picked = { words: true }
    else if (TEXT_ROLES.has(element?.role)) this.#picked = null
    // 有的应用里，一条日程、一张卡片也是按钮。真的按钮（“排序”）也会记下来，用的时候要他提到过才算
    else this.#picked = { names: namesOf(aimed, look), ...(NOT_FIELDS.has(element?.role) ? { loose: true } : {}) }
  }

  async _hover(command, look, sure) {
    const at = await this.#find(command.target, look, { blank: Boolean(this.#held) })
    if (!at.ok) return at
    const way = this.#way(at.aimed)
    this.#show(command, at.aimed, 'move', way)
    const { from, at: ended } = await this.#glide(way, at.seen, sure || Boolean(this.#held), { aimed: at.aimed }) // 按着拖过来的：它自己盖着落点，比不了
    if (command.modifiers) await this.#input({ do: 'move', x: way.at(-1)[0], y: way.at(-1)[1], modifiers: command.modifiers })
    return { ok: true, gui: true, from: from ?? ended, ...at.late }
  }

  /**
   * 认准一个，后面长得一样的接着点：驱动每来一张新画面就照样子找，找到马上点。第一个和平常一样找，找准了才开始。
   * 收不回来的不许连着点。换了窗口、他动了手、叫停、一会儿没有新的，都会停下来；点几个就让模型看一眼（CHASE_TRUST）。
   * 不会的驱动，就只点这一个。
   */
  async _chase({ act: { ms, ...act } }, look, sure) {
    if (act.verb === 'hold') act = { ...act, verb: 'click', button: 'left', count: 1, holdMs: ms }
    const at = await this.#find(act.target, look, { how: howOf(act) })
    if (!at.ok) return at
    const { aimed } = at, under = await this.#eyes.at(...aimed.point, this.#signal)
    if (under?.hidden) return handsOff(under)
    if (this.#gate.risky(act, { look: at.look, aimed, under: under?.element ?? null, writing: this.#wrote, picked: this.#picked })) return { ok: false, note: '这是收不回来的，不能连着点。一个一个写，每个都先问他', then: 'look' }
    // 样子学错了，后面就一路点错：是猜的、旁边的图形中心不在这儿的，都不拿来当样子
    const rect = ['shape', 'guess'].includes(aimed.by) ? null : aimed.rect ?? centredOn(await this.#eyes.shapes(aimed.point, 8, this.#waits), aimed.point)?.bounds ?? null
    if (!rect || !this.#native.supports?.('screen-reflex')) return { ...await this.#pressOn(act, at, sure), then: 'look', note: '只点了这一个，后面的再看' }
    this.#show(act, { ...aimed, rect }, 'click')
    const { front } = at.look, key = `${howOf(act)} ${plain(act.target.name)}`, level = this.#trust?.key === key ? Math.min(CHASE_TRUST.length - 1, this.#trust.level + 1) : 0, { most, each } = CHASE_TRUST[level]
    this.#trust = { key, level }
    const off = this.#native.onEvent?.((frame) => { if (frame.event === 'reflex.did') this.#shell.send({ type: 'pointer', x: frame.x, y: frame.y, kind: 'click', ms: 0 }) })
    try {
      const { done, ended, left = [] } = await this.#native.request('reflex', {
        sample: { seq: at.seen.seq, rect }, act: { button: act.button, count: act.count, ...(act.modifiers ? { modifiers: act.modifiers } : {}), ...(act.holdMs ? { holdMs: act.holdMs } : {}) },
        ...(front?.windowId ? { windowId: String(front.windowId) } : {}), ...(most ? { max: most } : {}), same: each, idleMs: CHASE_IDLE_MS, totalMs: CHASE_MS, ...(this.#only ? { onlyBundleIds: this.#only } : {}),
      }, { signal: this.#signal, timeoutMs: CHASE_MS + 5000 })
      const last = done.at(-1)
      // 等了一会儿没有新的，点过的那儿却还是那个样子：没点动。因为别的停下来的，那儿可能是又冒出来的一个，说不准就不说
      const stuck = ended !== 'idle' ? 0 : left.filter(([x, y, w, h]) => done.some((d) => holdsPoint([x - 3, y - 3, w + 6, h + 6], [d.x, d.y]))).length
      if (last) this.#mouse = [last.x, last.y]
      return { ok: done.length > 0, gui: done.length > 0, from: last?.at, by: 'like', then: 'look', note: done.length ? `照它的样子点了 ${done.length} 个。${CHASED[ended] ?? ''}${stuck ? `。有 ${stuck} 个点了还是老样子` : ''}` : '没有点到：画面里没有和它一样的了' }
    } catch (err) {
      const done = err?.details?.done ?? [], last = done.at(-1)
      if (!last || this.#signal?.aborted) throw err
      this.#mouse = [last.x, last.y] // 点了几个才出的岔子：点过的算数，得让它知道
      return { ok: false, gui: true, from: last.at, by: 'like', then: 'look', note: `照它的样子点了 ${done.length} 个，后面的没点：${WHY[err.code] ?? err.rawMessage ?? err.message}` }
    } finally { off?.() }
  }

  /** 按住不动，到时间松开：一样东西，或者键盘上的一个键。 */
  async _hold(command, look, sure) {
    if (!command.key) return this._click({ ...command, verb: 'click', button: 'left', count: 1, holdMs: command.ms }, look, sure)
    const { key, modifiers, ms, line } = command
    const no = await this.#ask({ verb: 'press', key, modifiers, times: 1, line }, { look })
    if (no) return no
    this.#shell.send({ type: 'step', title: stepTitle({ kind: 'key', args: { key, modifiers } }).replace('正在按', '正在按住') })
    const { from, at: ended } = await this.#input({ do: 'key', key, modifiers, holdMs: ms })
    return { ok: true, gui: true, typed: true, from: from ?? ended }
  }

  /** 只按下，不松开。松开之前鼠标走到哪儿都是拖着的。 */
  async _down(command, look, sure) {
    if (this.#held) return { ok: false, note: '鼠标已经按着了，先 mouse_up', then: 'look' }
    const at = await this.#find(command.target, look)
    if (!at.ok) return at
    const way = this.#way(at.aimed), [x, y] = way.at(-1)
    this.#show(command, at.aimed, 'drag', way)
    const [, under] = await Promise.all([this.#glide(way, at.seen, sure, { aimed: at.aimed }), this.#eyes.at(x, y, this.#signal)])
    if (under?.hidden) return handsOff(under)
    const { from, at: ended } = await this.#input({ do: 'down', x, y, button: 'left', ...(command.modifiers ? { modifiers: command.modifiers } : {}) })
    this.#held = { aimed: at.aimed, rounds: 0 }
    return { ok: true, gui: true, from: from ?? ended, by: at.aimed.by, ...at.late }
  }

  /** 松开。写了在哪儿的，先拖过去。搬到收不回来的地方（废纸篓）先问；不同意就回到按下的地方再松。 */
  async _up(command, look, sure) {
    const { aimed: start } = this.#held ?? {}
    if (!start) return { ok: false, note: '鼠标没有按着', then: 'look' }
    let drop = null
    if (command.target) {
      const at = await this.#find(command.target, look, { blank: true })
      if (!at.ok) return at
      drop = at.aimed
      const [x, y] = drop.point
      this.#show(command, drop, 'drag')
      await this.#input({ do: 'move', x, y, durationMs: 160 })
      this.#mouse = [x, y]
    }
    const no = await this.#ask({ verb: 'drag', line: command.line, risky: command.risky }, { look, aimed: start, drop: drop ?? { ok: true, name: '', point: this.#mouse ?? start.point, rect: null, element: null } })
    const [x, y] = no ? start.point : drop?.point ?? this.#mouse ?? start.point
    this.#held = null
    const { from, at: ended } = await this.#input({ do: 'up', x, y, button: 'left', ...(no ? { durationMs: 120 } : {}) })
    this.#mouse = [x, y]
    return no ?? { ok: true, gui: true, from: from ?? ended }
  }

  async _drag(command, look, sure) {
    const stops = []
    let last = look
    let seen = null
    const bends = command.path.length > 2 // 一笔拐好几个弯的是在画画
    // 刚选了颜色、换了工具：面板收起来、工具亮起来都要一会儿，停了再下笔
    if ((bends || this.drawing) && this.#before?.verb === 'click') await this.#eyes.settle({ after: this.#before.from, quietMs: 80, timeoutMs: 400, signal: this.#waits })
    const line = command.along ? await this.#lineOf(command, look) : null
    if (command.along && !line) return { ok: false, note: `没看清${called(command.along)}怎么走，没有拖。拐几个弯就写几个 to`, then: 'look' }
    if (line) { stops.push(line.from, line.to); seen = look } else for (const target of command.path) {
      const at = await this.#find(target, last, { exact: bends || this.drawing, bends, blank: true, how: stops.length ? '' : howOf(command) }) // 那些名字是它给每个点起的，屏幕上没有这几个字
      if (!at.ok) return at
      last = at.look
      seen ??= at.seen
      stops.push(at.aimed)
    }
    const path = [stops[0].point, ...line?.points ?? [], ...stops.slice(1).map((s) => s.point)]
    const shut = stops.map((s) => (s.item ? null : shutAt(last, s.point))).find(Boolean)
    if (shut) return handsOff(shut)
    this.#show(command, stops[0], 'drag', [path[0]])
    const no = await this.#ask(command, { look: last, aimed: stops[0], drop: stops.at(-1) })
    if (no) return no
    const free = stops.every((s) => !s.item)
    await this.#glide([path[0]], seen, sure, { aimed: stops[0], bends })
    const was = free ? await this.#eyes.settle({ timeoutMs: 0, signal: this.#signal }) : null
    const length = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0)
    const pen = bends && free
    const { from, at: ended } = await this.#input({ do: 'drag', path: pen ? withTail(path) : path, durationMs: Math.round(Math.min(900, 180 + length * 0.5)), ...(pen ? PEN : {}), ...(command.holdMs ? { holdMs: command.holdMs } : {}), ...(command.modifiers ? { modifiers: command.modifiers } : {}) })
    this.#mouse = path.at(-1)
    // 拖的是一样东西（不是在画布上画）：拖完它该不在原处了
    this.#presses.push({ how: howOf(command), point: path[0], line: command.line, ...(stops[0].name && !bends && !this.drawing ? { grabbed: { name: called({ name: stops[0].name, look: command.path[0].look }), rect: stops[0].rect ?? [path[0][0] - 12, path[0][1] - 12, 24, 24] } } : {}) })
    await this.#stroke(path, length, was, from ?? ended, ended)
    return { ok: true, gui: true, from: from ?? ended, by: stops.at(-1).by, ...(last !== look ? { look: last } : {}) }
  }

  /**
   * 那条线怎么走，连两头一起，问一次。本机认得准的那一头（有名字、有控件）用本机的；认不准的用它描的头尾，贴到旁边那个图形的正中间。
   * points 是两头之间的点（屏幕点），紧挨着两头的不要：手已经在那儿了。看不清是 null。
   */
  async #lineOf({ path, along }, look) {
    const map = look.picture?.data ? pictureMap(look.display, look.picture) : null
    if (!map || !this.#findLine) return null
    const ends = [path[0], path.at(-1)].map((target) => ({ target, aimed: this.#aim(target, look) }))
    const [from, to] = ends.map(({ target, aimed }) => ({ name: target.name, ...(aimed.ok ? { at: map.toPicture(...aimed.point) } : {}) }))
    const found = await this.#findLine({ picture: look.picture, name: along.name || '这两头之间的那条线', from, to, signal: this.#waits })
    if (!found) return null
    const points = found.points.map((p) => map.toScreen(...p))
    const [a, b] = await Promise.all(ends.map(async ({ target, aimed }, i) => {
      if (aimed.ok && aimed.sure) return aimed
      const point = points.at(i ? -1 : 0), shape = centredOn(await this.#eyes.shapes(point, 8, this.#waits), point)
      return this.#landed(target, shape ? { point: middle(shape.bounds), rect: shape.bounds, by: 'spot' } : { point, rect: null, by: 'spot' }, look)
    }))
    return { from: a, to: b, points: points.slice(1, -1).filter(([x, y]) => [a, b].every((s) => Math.hypot(s.point[0] - x, s.point[1] - y) > 6)) }
  }

  /**
   * 刚才那一下是不是在画布上画了一笔：两头都不是控件，变的只有沿着它走过的那一溜。记下画过的地方，接着画的时候用。
   * 变了一大片的（地图、画布整个被拖走了）不是：那之后，照着旧画面写的位置全都不对了。只有两头变了、中间没变的也不是：
   * 那是把一样东西搬了过去，下一回拖别的，还得把它在哪儿找准。沿路什么都没变的，正画着就当是还没显出来。
   */
  async #stroke(path, length, was, from, ended) {
    /** 沿着这条路，两头变了没有，中间是不是一路都变了。旧驱动说不清变了哪几处的，变了就算画上了。 */
    const trail = ({ changed: { share, parts }, display }) => {
      if (!parts) return { ends: share > 0, middle: share > 0 }
      const cell = display.width / GRID_COLS
      const on = (k) => { const [x, y] = pointAt(path, length * k); return parts.some((box) => touch(box, [x - cell, y - cell, cell * 2, cell * 2], 0)) }
      return { ends: on(0) || on(1), middle: [0.3, 0.5, 0.7].every(on) }
    }
    let now = was && await this.#eyes.settle({ after: from, timeoutMs: 120, since: was.seq, signal: this.#signal })
    // 画面总比手慢一点：中间没变的，也可能是这一笔还没画完。等松了手之后的画面，再看一次
    if (now?.changed?.share && !trail(now).middle) now = await this.#eyes.settle({ after: ended, quietMs: 40, timeoutMs: STROKE_MS, since: was.seq, signal: this.#signal })
    if (!now?.changed || String(now.front?.windowId) !== String(was.front?.windowId)) { this.#canvas = null; return }
    const cell = now.display.width / GRID_COLS, most = (length / cell * 4 + 40) / (GRID_COLS * now.display.height / cell), { ends, middle: drawn } = trail(now)
    if (now.changed.share > most || (ends && !drawn)) { this.#canvas = null; return }
    if (!drawn && !this.#canvas) return // 沿路什么都没留下
    const zone = around(path.map(([x, y]) => [x, y, 0, 0]))
    this.#canvas = { windowId: String(now.front?.windowId), zone: this.#canvas?.zone ? around([this.#canvas.zone, zone]) : zone }
  }

  /** 落点在这一轮画过的地方里，还是那个窗口，也没有新的窗口冒出来盖着它：画面变了是自己画的，不用比对。 */
  async #mine(point, look) {
    const { windowId } = this.#canvas ?? {}
    if (this.#before?.opens || !this.#painted(point)) return false
    const now = await this.#eyes.settle({ timeoutMs: 0, signal: this.#signal })
    const known = new Set((look.windows ?? []).map((w) => String(w.windowId)))
    return String(now?.front?.windowId) === windowId && (now.windows ?? []).every((w) => known.has(String(w.windowId)))
  }

  async _scroll(command, look) {
    let point = null
    if (command.target) {
      const at = await this.#find(command.target, look, { exact: true }) // 在那一片里就行，不用对准
      if (!at.ok) return at
      point = at.aimed.point
    } else point = middleOfFront(look)
    if (command.until) return this.#scrollUntil(command, point, look)
    this.#shell.send({ type: 'step', title: `正在向${command.dy < 0 ? '上' : command.dy > 0 ? '下' : command.dx < 0 ? '左' : '右'}滚动` })
    const { scale } = pictureMap(look.display, look.picture)
    this.#rolls.push(point)
    const { from, at: ended } = await this.#input({ do: 'scroll', ...(point ? { x: point[0], y: point[1] } : {}), dx: Math.round(command.dx / scale), dy: Math.round(command.dy / scale), ...(command.modifiers ? { modifiers: command.modifiers } : {}) })
    return { ok: true, gui: true, evident: true, from: from ?? ended }
  }

  /**
   * 一直滚：滚到头，或者滚到看见那几个字（until）。一屏一屏地滚，每屏自己看一眼，不用回去问模型。
   * 鼠标底下那一块不再动了就是到头了。
   */
  async #scrollUntil({ dx, dy, until }, point, look) {
    const words = typeof until === 'string' ? until : null
    const sees = async (at) => words && pickThing({ name: words }, [...at.controls.elements, ...at.controls.texts, ...(await this.#eyes.text(at)).lines], null, { near: 0, all: true }).score >= SURE_NAME
    if (await sees(look)) return { ok: true, evident: true, note: `画面上已经有“${words}”了，没有滚` }
    this.#shell.send({ type: 'step', title: words ? `正在查找“${words}”` : `正在滚动到${dy < 0 ? '顶部' : dy > 0 ? '底部' : '边缘'}` })
    const [, , width, height] = around([look.front?.width ? [0, 0, Math.min(look.front.width, look.display.width), Math.min(look.front.height, look.display.height)] : [0, 0, look.display.width, look.display.height]])
    const step = { dx: Math.sign(dx) * Math.round(width * SCROLL_PART), dy: Math.sign(dy) * Math.round(height * SCROLL_PART) }
    let seen = look
    let first = null
    for (let i = 0, end = this.#now() + SCROLL_MS; i < SCROLL_TIMES && this.#now() < end && !this.#waits?.aborted; i++) {
      const { from, at: ended } = await this.#input({ do: 'scroll', ...(point ? { x: point[0], y: point[1] } : {}), ...step })
      first ??= from ?? ended
      const was = seen
      seen = await this.#eyes.look({ after: from ?? ended, quietMs: words ? 60 : 40, timeoutMs: 400, since: was.seq, reread: true, signal: this.#waits })
      const done = { gui: true, evident: true, from: first, look: seen, since: look.seq }
      if (seen.changed && (seen.changed.share <= SAME || !rolledAt(point, seen.changed))) return words ? { ...done, ok: false, note: `滚到头了，也没看见“${words}”`, then: 'look' } : { ...done, ok: true, note: i ? '滚到头了' : '本来就在头上，滚不动了' }
      if (await sees(seen)) return { ...done, ok: true, note: `看见“${words}”了` }
    }
    return { ok: !words, gui: true, from: first, look: seen, note: words ? `滚了很久还没看见“${words}”` : '滚了很久还没到头', then: 'look' }
  }

  // ───────────── 键盘 ─────────────

  async _type(command, look) {
    // 换了应用还没看过：光标要是停在一段写好的东西里，先看清楚再打
    const into = this.#blind && !this.#before?.fresh ? look.controls.elements.find((e) => e.focused && TEXT_ROLES.has(e.role)) : null
    if (String(into?.value ?? '').trim()) return { ok: false, note: `光标在“${into.label || '一段文字'}”里，里面已经有字了，没有直接往下打`, then: 'look' }
    const no = await this.#ask(command, { look })
    if (no) return no
    this.#shell.send({ type: 'step', title: stepTitle({ kind: 'type', args: { text: command.text } }) })
    if (this.#picked?.line && !command.text.endsWith('\n')) await this.#keepBreak(look)
    const { from, at: ended } = await this.#input({ do: 'type', text: command.text })
    return { ok: true, gui: true, typed: true, from: from ?? ended }
  }

  async _press(command, look) {
    const no = await this.#ask(command, { look })
    if (no) return no
    this.#shell.send({ type: 'step', title: stepTitle({ kind: 'key', args: { key: command.key, modifiers: command.modifiers } }) })
    let first = null
    let last = null
    for (let i = 0; i < command.times; i++) {
      if (i) await pause(24, this.#signal)
      if (this.#signal?.aborted) break
      last = await this.#input({ do: 'key', key: command.key, modifiers: command.modifiers })
      first ??= last.from ?? last.at
    }
    return { ok: true, gui: true, typed: true, from: first }
  }

  async _fill(command, look, sure) {
    const at = await this.#find(command.target, look)
    if (!at.ok) return at
    const { aimed } = at
    const { element } = aimed
    const had = String(element?.value ?? '')
    if (had.length > LONG_TEXT) return { ok: false, note: `“${aimed.name}”里已经有 ${had.length} 个字，没有整个换掉。只改一处的话，double_click 要改的那几个字再 type`, then: 'look' }
    if (element?.role === 'AXPopUpButton' || DIALS.has(element?.role)) return this._set({ ...command, value: command.text }, look, sure)
    const way = this.#way(aimed)
    this.#show(command, aimed, 'type', way)
    const [, under] = await Promise.all([this.#glide(way, at.seen, sure, { aimed }), this.#eyes.at(...way.at(-1), this.#signal)])
    if (NOT_FIELDS.has(under?.element?.role) && !TEXT_ROLES.has(element?.role)) return { ok: false, note: `那儿是一个${kindOf(under.element)}，不是输入框`, then: 'look' }
    const no = await this.#ask(command, { look: at.look, aimed })
    if (no) return no
    const [x, y] = way.at(-1)
    const first = await this.#input({ do: 'click', x, y, button: 'left', count: 1 })
    await pause(50, this.#signal)
    await this.#input({ do: 'key', key: 'a', modifiers: ['command'] })
    if (command.text) await this.#input({ do: 'type', text: command.text })
    else await this.#input({ do: 'key', key: 'delete' })
    const box = aimed.item?.role && aimed.item.role !== 'AXSecureTextField' ? { filled: { item: aimed.item, controls: at.look.controls, text: command.text } } : {}
    return { ok: true, gui: true, typed: true, from: first.from ?? first.at, ...box, ...at.late }
  }

  // ───────────── 滑块、开关、下拉 ─────────────

  async _set(command, look, sure) {
    const { value, line, target } = command
    // 滑块、开关自己多半没有名字，或者叫别的：编号指着的就是它时听编号的；名字对上的是旁边那几个字，就找紧挨着的那个
    const it = target.id !== undefined ? (this.#base ?? look).controls.elements.find((e) => e.id === String(target.id)) : null
    const at = await this.#find(isSettable(it) ? { ...target, name: undefined } : gripOf(command), look)
    if (!at.ok) return at
    const beside = at.aimed.element && (isSettable(at.aimed.element) || TEXT_ROLES.has(at.aimed.element.role)) ? null : besideOf(at.aimed, at.look)
    if (beside) at.aimed = { ...at.aimed, element: beside, item: beside, rect: beside.bounds, point: middle(beside.bounds) }
    if (target.name) at.aimed.name = target.name
    const { element } = at.aimed
    const press = (found) => this.#pressOn({ verb: 'click', target, button: 'left', count: 1, line }, found, sure)
    if (typeof element?.checked === 'boolean') {
      if (ON.test(value) === OFF.test(value)) return { ok: false, note: `“${at.aimed.name}”只能写 on 或 off`, then: 'look' }
      return element.checked === ON.test(value) ? { ok: true, evident: true, note: '本来就是这样' } : press(at)
    }
    if (element?.role === 'AXPopUpButton') {
      const opened = await press(at)
      if (!opened.ok) return opened
      this.#before = { verb: 'click', from: opened.from, opens: true, seq: look.seq }
      const item = await this.#find({ name: value }, at.look)
      return item.ok ? press(item) : { ...item, gui: true, from: opened.from }
    }
    if (DIALS.has(element?.role)) return this.#slide(command, at, sure)
    // 画出来的开关，读不到它现在开着没有：点一下，让它自己看
    if (target.look && ON.test(value) !== OFF.test(value) && !TEXT_ROLES.has(element?.role)) {
      const done = await press(at)
      return done.ok ? { ...done, note: '读不到它原来开着没有，点了一下。看画面，反了就再点一下' } : done
    }
    // 画出来的滑块、旋钮：按住它，看着旁边的数拖
    if (isAmount(value) && !TEXT_ROLES.has(element?.role)) {
      const grip = target.look ? at : await this.#find({ name: `调“${target.name}”的滑块`, look: true, grip: true }, at.look)
      if (grip.ok) return this.#dial(command, grip, sure)
    }
    if (element && !TEXT_ROLES.has(element.role)) return { ok: false, note: `“${at.aimed.name}”是一个${kindOf(element)}，调不了数`, then: 'look' }
    return this._fill({ ...command, verb: 'fill', text: value }, look, sure)
  }

  /** 滑块：从现在的地方拖到按比例该在的地方，读回来差一点再补一下。 */
  async #slide(command, { aimed, look, seen }, sure) {
    const asked = numberIn(command.value)
    if (!Number.isFinite(asked)) return { ok: false, note: '滑块要写一个数', then: 'look' }
    let { element } = aimed
    const valueOf = () => Number.parseFloat(element.value)
    const [min, max] = rangeOf(element, asked)
    const part = /[%％]\s*$/.test(command.value) ? min + ((max - min) * asked) / 100 : max <= 1 && asked > 1 ? asked / 100 : asked
    const want = Math.min(max, Math.max(min, part))
    const enough = slack(element, min, max)
    if (Math.abs(valueOf() - want) <= enough) return { ok: true, evident: true, note: '本来就是这样' }
    const no = await this.#ask(command, { look, aimed })
    if (no) return no
    let from = null
    let now = look
    /** 拖到这个数该在的地方，读回现在的数。读不回来是 null。 */
    const drag = async (to) => {
      const path = [Number.isFinite(valueOf()) ? valueOf() : min, to].map((v) => onTrack(element.bounds, (Math.min(max, Math.max(min, v)) - min) / (max - min)))
      if (to >= max || to <= min) path[1] = pastEnd(element.bounds, path[1], to >= max)
      this.#show(command, { ...aimed, point: path[1] }, 'drag', [path[0]])
      await this.#glide([path[0]], from ? now : seen, sure || Boolean(from), { aimed })
      const got = await this.#input({ do: 'drag', path, durationMs: 160 })
      this.#mouse = path[1]
      from ??= got.from ?? got.at
      now = await this.#eyes.look({ after: got.at, quietMs: 40, timeoutMs: 260, reread: true, signal: this.#signal })
      const same = now.controls.elements.filter((e) => e.role === element.role && e.bounds).sort((a, b) => apart(a, element) - apart(b, element))[0]
      if (!same || apart(same, element) > 40) return null
      element = same
      return Number.isFinite(valueOf()) ? valueOf() : null
    }
    const mid = (min + max) / 2
    let to = want
    let best = null
    for (let i = 0; i < 4; i++) {
      const at = await drag(to)
      if (at === null) return { ok: true, gui: true, typed: true, from, look: now }
      if (Math.abs(at - want) <= enough) return { ok: true, gui: true, typed: true, evident: true, from, look: now }
      const miss = Math.abs(at - want)
      if (best && miss >= best.miss) { // 补了反而更远：这个滑块一格就有这么大，回到最近的那一格
        if (miss > best.miss) await drag(best.to)
        break
      }
      best = { to, miss }
      // 圆钮的半径估得不准时，偏多少和离正中间多远成正比
      const k = (at - mid) / (to - mid)
      to = Math.abs(to - mid) > (max - min) / 20 && k > 0.5 && k < 2 ? mid + (want - mid) / k : to + want - at
    }
    return { ok: true, gui: true, typed: true, from, look: now, note: `拖到了 ${element.value}，没有正好是 ${command.value}` }
  }

  /**
   * 画出来的滑块、旋钮、能拖着改的数：读不到控件，就像人那样调。按住把手，挪一点，看哪个数跟着变，照它变的快慢挪到要的数再松手。
   * 横着挪没有数在变，就竖着挪（旋钮多半是竖着拖的）。一直没有数在变的，放回原处松开，告诉它读不到。
   */
  async #dial(command, { aimed, look, seen }, sure) {
    const [{ value: want }] = amountsIn(command.value)
    const no = await this.#ask(command, { look, aimed })
    if (no) return no
    const { display } = look, way = this.#way(aimed), start = way.at(-1)
    this.#show(command, aimed, 'drag', way)
    const [, under] = await Promise.all([this.#glide(way, seen, sure, { aimed }), this.#eyes.at(...start, this.#signal)])
    if (under?.hidden) return handsOff(under)
    const spot = (axis, p) => (axis === 0 ? [start[0] + p, start[1]] : [start[0], start[1] + p])
    const room = [[display.x + 2 - start[0], display.x + display.width - 3 - start[0]], [display.y + 2 - start[1], display.y + display.height - 3 - start[1]]]
    let { from, at: when } = await this.#input({ do: 'down', x: start[0], y: start[1], button: 'left' })
    from ??= when
    this.#held = { aimed, rounds: 0 }
    let where = [0, 0]
    /** 等画面跟上，再认一遍字。 */
    const read = async () => { await this.#eyes.settle({ after: when, quietMs: 30, timeoutMs: 160, signal: this.#signal }); return (await this.#eyes.read(display, this.#signal)).lines }
    const go = async (axis, p) => {
      const to = spot(axis, p)
      when = (await this.#input({ do: 'move', x: to[0], y: to[1], durationMs: Math.round(Math.min(140, 30 + Math.hypot(to[0] - start[0] - where[0], to[1] - start[1] - where[1]) * 0.3)) })).at
      where = [to[0] - start[0], to[1] - start[1]]
      this.#mouse = to
      return read()
    }
    try {
      const before = await read()
      let axis = 0, amount = null
      for (const [turn, p] of NUDGES) {
        if (p <= room[turn][0] || p >= room[turn][1]) continue
        amount = changedAmount(before, await go(turn, p), { near: start, shift: turn === 0 ? [p, 0] : [0, p] })
        if (amount) { axis = turn; break }
        if (this.#signal?.aborted) break
      }
      if (!amount) {
        await go(0, 0)
        return { ok: false, gui: true, from, note: '按住它拖了拖，旁边没有哪个数跟着变，已经放回原处。是输入框就写 fill；是滑块就照着画面写 drag，拖完看一眼', then: 'look' }
      }
      const seenAt = new Map([[0, amount.was], [where[axis], amount.now]]), near = (v) => Math.abs(v - want) < amount.step / 2
      let last = { bounds: amount.bounds, k: amount.k }
      for (let i = 0; i < DIAL_STEPS && !near(seenAt.get(where[axis])) && !this.#signal?.aborted; i++) {
        const p = nextStop(seenAt, want, room[axis], i)
        if (p === null) break
        const moved = p - where[axis], lines = await go(axis, p)
        const got = amountAt(lines, last, axis === 0 ? [moved, 0] : [0, moved])
        if (!got) break
        seenAt.set(p, got.value)
        last = { ...last, bounds: got.bounds }
      }
      const [best, value] = closestStop(seenAt, want)
      if (best !== where[axis]) await go(axis, best)
      const [x, y] = spot(axis, best)
      this.#held = null
      when = (await this.#input({ do: 'up', x, y, button: 'left' })).at
      // 有的滑块松手时会自己吸到格子上
      const now = amountAt(await read(), last)?.value ?? value
      return near(now) ? { ok: true, gui: true, typed: true, evident: true, from, note: `现在是 ${now}` } : { ok: true, gui: true, typed: true, from, note: `拖到了 ${now}，没有正好是 ${command.value}` }
    } finally { await this.release() }
  }

  async _volume(command) {
    this.#shell.send({ type: 'step', title: command.to === 'mute' ? '正在静音' : '正在调节音量' })
    const { to } = command
    const got = await this.#native.request('systemVolume', typeof to === 'number' ? { set: to / 100 } : { up: { step: 0.1 }, down: { step: -0.1 }, mute: { muted: true }, unmute: { muted: false } }[to], { signal: this.#signal, timeoutMs: 2000 })
    return { ok: true, gui: true, evident: true, note: got.muted ? '现在是静音' : `现在的音量是 ${Math.round(got.volume * 100)}` }
  }

  // ───────────── 应用和窗口 ─────────────

  async _open(command, look) {
    this.#shell.send({ type: 'step', title: stepTitle({ kind: 'open_app', args: { app: command.app } }) })
    const from = this.#now()
    let got
    try {
      got = await this.#native.request('openForward', { app: command.app, ...(this.#only ? { onlyBundleIds: this.#only } : {}) }, { signal: this.#signal, timeoutMs: 8000 })
    } catch (err) {
      if (err?.code !== 'APP_NOT_FOUND') throw err
      const like = (err.details?.candidates ?? []).map((c) => c.name ?? c).slice(0, 5)
      // 转写成了同音字（“被忘录”），只有一个听起来一样的，就是它
      const same = like.filter((name) => soundsLike(name.replace(/\s/g, ''), command.app.replace(/\s/g, '')))
      if (same.length === 1 && same[0] !== command.app) return this._open({ ...command, app: same[0] }, look)
      return { ok: false, note: `电脑上没有叫“${command.app}”的应用${like.length ? `，像的有：${like.join('、')}` : ''}`, then: 'look' }
    }
    if (got.front && !got.launched && look.front && look.front.pid === got.pid) return { ok: true, gui: true, already: true, evident: true }
    return { ok: true, gui: true, from, slow: got.launched, evident: got.front === true, note: got.front === false ? '开了，还没到最前面' : undefined }
  }

  _search(command) {
    return this._url({ url: this.#searchUrl.replace('%s', encodeURIComponent(command.text)) }, `正在搜索“${command.text}”`)
  }

  async _url(command, title = null) {
    let host = command.url
    try { host = new URL(command.url).host } catch { return { ok: false, note: '网址不对', then: 'look' } }
    if (!/^https?:/i.test(command.url)) return { ok: false, note: '只能打开 http、https 的网址', then: 'look' }
    this.#shell.send({ type: 'step', title: typeof title === 'string' ? title : stepTitle({ kind: 'open_app', args: { app: host.replace(/^www\./, '') } }) })
    const from = this.#now()
    await this.#native.request('openForward', { url: command.url, ...(this.#only ? { onlyBundleIds: this.#only } : {}) }, { signal: this.#signal, timeoutMs: 8000 })
    return { ok: true, gui: true, from, slow: true }
  }

  async _window(command, look) {
    const list = look.windows ?? []
    const want = command.title
    const hit = list.find((w) => w.title === want) ?? list.find((w) => named({ label: w.title }, want)) ?? list.find((w) => named({ label: w.name }, want) || named({ label: `${w.name}${w.title}` }, want))
    if (!hit) return { ok: false, note: `没有叫“${want}”的窗口，开着的有：${list.slice(0, 8).map((w) => w.title || w.name).join('、') || '没有'}`, then: 'look' }
    this.#shell.send({ type: 'step', title: stepTitle({ kind: 'use_window', args: { window: hit.title || hit.name } }) })
    const from = this.#now()
    const got = await this.#native.request('raiseWindow', { windowId: hit.windowId }, { signal: this.#signal, timeoutMs: 4000 })
    if (got.front && String(look.front?.windowId) === String(hit.windowId)) return { ok: true, gui: true, already: true, evident: true }
    return { ok: true, gui: true, from, evident: got.front === true }
  }

  /** 换一块屏看：他说的东西在别的屏上。换过应用、窗口，又跟着最前面的走。 */
  _screen(command, look) {
    const to = look.displays?.[command.n - 1]
    if (!to) return { ok: false, note: `没有第 ${command.n} 块屏，一共 ${look.displays?.length || 1} 块`, then: 'look' }
    this.#eyes.display = to.id
    return { ok: true, then: 'look' }
  }

  // ───────────── 等、凑近看 ─────────────

  async _wait(command, look) {
    // 刚做完一步就写 wait 的：做完本来就要等画面停下来再看，不用另外等
    if (this.#before) return { ok: true, then: 'look' }
    this.#shell.send({ type: 'step', title: '正在等待' })
    // 看不出在加载、画面也没有在动的，多半等不来什么
    const ms = look.controls.loading || look.quiet === false ? command.ms : Math.min(command.ms, IDLE_WAIT_MS)
    const at = await this.#eyes.waitChange({ since: look.seq, ms, signal: this.#waits })
    return { ok: true, then: 'look', ...(at ? { from: at - 1 } : { note: '等满了，画面没有变' }) }
  }

  /** 守着画面：一变就回来给它看，不管要等多久。放着视频这种一直在动的，等到有了新的字、新的按钮，或者隔一会儿再看。 */
  async _watch(command, look, sure, idle) {
    if (this.#before) return { ok: true, then: 'look', watched: 0, note: '前面刚动过手，先给你看一眼，还没开始等。要等的已经在画面上了，就直接做；真的还没有，再写 watch' }
    const what = command.text.replace(/^(?:正在)?等/, '')
    this.#shell.send({ type: 'step', title: what ? `正在等待${what}` : '正在等待屏幕变化' })
    const began = this.#now()
    const back = (more) => ({ ok: true, then: 'look', watched: this.#now() - began, ...more })
    // 冒出一个小红点、亮了一盏小灯，只占一两格，也是来了；菜单栏上的钟走一格不算
    const enough = ({ share, parts = [] }, { y }) => share >= WATCH_SHARE || parts.some((p) => p[1] + p[3] > y + MENU_BAR)
    const at = await this.#eyes.waitChange({ since: look.seq, ms: this.#watchMs, enough, signal: this.#waits })
    if (this.#waits?.aborted) return { ...back(), ok: false, aborted: true, note: '没等完就停了' }
    if (!at) return back({ note: '等了很久，画面一直没有变' })
    const signs = signsOf(look)
    for (const until = began + Math.min(WATCH_GAP_MS, idle * 60); !this.#waits?.aborted && this.#now() < until;) {
      const seen = await this.#eyes.look({ picture: false, reread: true, signal: this.#waits })
      if (signsOf(seen) !== signs) break
      await pause(Math.min(120, until - this.#now()), this.#waits)
    }
    return back({ from: at - 1, note: '画面变了，看看是不是等到了；等到了要做的，还没有做' })
  }

  async _zoom(command, look) {
    const aimed = this.#aim(command.target, look)
    if (!aimed.ok) return { ok: false, note: aimed.why, then: 'look' }
    this.#shell.send({ type: 'step', title: '正在放大查看' })
    const { display } = look
    const [x, y, w, h] = aimed.rect ?? [aimed.point[0] - 200, aimed.point[1] - 125, 400, 250]
    // 太小的一块放大了也没有上下文
    const width = Math.min(display.width, Math.max(w + 24, 240))
    const height = Math.min(display.height, Math.max(h + 24, 150))
    const left = Math.min(Math.max(display.x, x + w / 2 - width / 2), display.x + display.width - width)
    const top = Math.min(Math.max(display.y, y + h / 2 - height / 2), display.y + display.height - height)
    return { ok: true, then: 'look', zoom: [left, top, width, height] }
  }

  // ───────────── 里面用的 ─────────────

  /**
   * 一轮里接着做下一条之前，等上一条有了反应：点了“新建”马上打字，字会打进原来那一条里。
   * 没换过画面的，等得很短，画面没反应也照做（点进一个本来就有光标的框，什么都不会变）；换过应用、模型还没看过的，
   * 按了没反应就不能再往下猜，先给它看一眼。
   */
  async #pace(verb, look) {
    const before = this.#before
    if (!before || SWITCHES.has(before.verb) || !['click', 'hold', 'down', 'up', 'type', 'press', 'fill', 'set', 'drag', 'hover', 'scroll'].includes(verb)) return null
    const typing = verb === 'type' || verb === 'press'
    if (typing && before.keys) return null
    if (this.#blind) {
      const seen = await this.#eyes.settle({ after: before.from, quietMs: 100, timeoutMs: 900, since: before.seq, signal: this.#waits })
      if (!seen) return { ok: false, aborted: true, note: '没做完就停了' }
      if (seen.changed && seen.changed.share < 0.002) return { ok: false, note: '上一步做了没有反应，这一步先没做', then: 'look' }
      before.fresh = true
      return null
    }
    if (typing && before.field) await pause(50 - (this.#now() - before.from), this.#signal)
    else await this.#eyes.settle({ after: before.from, ...(typing ? { quietMs: 60, timeoutMs: 350 } : { timeoutMs: 120 }), signal: this.#waits })
    return null
  }

  #aim(target, look, tight = false) { return aim(target, look, { coordSpace: this.#space, tight, near: this.#eye().near }) }

  /** 这几个字在屏幕上占的地方（驱动先问控件，再认字）。没给位置就在最前面那个窗口里找。找不到、驱动不会，都是空的。 */
  async #locate(text, look, near = null, radius = 180) {
    if (!text) return []
    try {
      const got = await this.#native.request('locateText', { text, ...(near ? { x: near[0], y: near[1], radius } : {}), timeoutMs: near ? 250 : 650 }, { signal: this.#waits, timeoutMs: 1500 })
      const { x, y, width, height } = look.display
      return (got.rects ?? []).filter((r) => { const [a, b] = middle(r); return a >= x && b >= y && a < x + width && b < y + height }) // 正看着别的屏，最前面那个窗口不在这儿
    } catch { return [] }
  }

  /** 要画的地方：正好是那几个字、那个图形，贴得准才好看。 */
  async #room(target, look) {
    const { aimed, seen } = await this.#current(target, look, { tight: true })
    if (aimed.ok ? aimed.rect : !aimed.absent) return { aimed, rects: aimed.ok ? [aimed.rect] : [] }
    // 先问驱动这几个字占哪儿：跨了行的，一行一块
    const inside = aimed.element?.bounds
    const rects = target.look ? [] : aimed.ok ? await this.#locate(aimed.name, look, aimed.point, inside && !target.point ? reach(inside, aimed.point) : 140) : await this.#locate(target.name, look)
    if (rects.length) return { aimed: aimed.ok ? aimed : { ok: true, name: target.name, point: middle(rects[0]), rect: rects[0], element: null }, rects }
    const got = target.name ? await this.#pin(target, aimed.ok ? aimed.point : null, seen) : null
    if (got?.point) { const there = this.#landed(target, got, look); return { aimed: there, rects: [got.rect ?? roomFor(there)] } }
    return { aimed, rects: aimed.ok ? [roomFor(aimed)] : [] }
  }

  /** 找目标；清单里认不准的接着找凭据；只写了是什么、还没出现的，等它出现。 */
  async #find(target, look, { exact = false, bends = false, blank = false, how = '' } = {}) {
    if (this.#before?.opens && target.name && target.id === undefined && !target.point) {
      const item = await this.#emerging(target.name, look)
      if (item) return item
    }
    const now = await this.#current(target, look, { bends })
    const found = (aimed, at, seen) => ({ ok: true, aimed, look: at, seen, late: at !== look ? { look: at } : {} })
    const { aimed } = now
    if (aimed.ok) {
      const bare = !target.name // 只写了位置
      if (exact || aimed.sure || (bare && (!how || how.startsWith('drag') || this.#canvas)) || this.#painted(aimed.point)) return found(aimed, now.look, now.seen)
      const got = await this.#pin(target, aimed.point, now.seen, { how })
      if (got?.dead) return { ok: false, note: deadNote(target), then: 'look' }
      // 拖到的地方常常是一块空的：图里没有这样东西，那儿也什么都没有，就是那一点
      if (got?.missing && !(blank && !aimed.item)) return { ok: false, note: `整块屏上都没找着${called(target)}，这一步没有做`, then: 'look' }
      return found(got?.point && !(bare && !got.rect) ? this.#landed(target, got, now.look) : aimed, now.look, now.seen)
    }
    if (!aimed.absent) return { ok: false, note: aimed.why, then: 'look' }
    return await this.#awaited(target, look, found, how) ?? { ok: false, note: target.look ? `没找着${called(target)}。图上看得见它的话，照着图把位置也写上` : aimed.why, then: 'look' }
  }

  /** 只写了是什么：在画面里找，没有就等它出来。字，认得出就算；没有字的，请看得准的那个看，画面没变就不问第二遍。 */
  async #awaited(target, look, found, how) {
    const until = this.#now() + APPEAR_MS
    const fresh = () => this.#eyes.look({ after: this.#now() - 30, quietMs: 60, timeoutMs: 180, reread: true, signal: this.#waits })
    let seen = this.#before && look.at < this.#before.from ? await fresh() : look
    let asked = null, alike = 0
    for (;;) {
      const aimed = seen === look ? null : this.#aim({ ...target, id: undefined }, seen)
      if (aimed?.ok) return found(aimed, seen, seen)
      // 画面上是个听着差不多的名字（听写写错了字）：是不是同一个，让它看着画面定，不用干等，也不用请人找一个没有的
      if (aimed?.alike && ++alike > 1) return { ok: false, note: aimed.why, then: 'look' }
      const ask = Boolean(target.look) && (asked === null || seen.seq !== asked)
      if (ask) asked = seen.seq
      const got = await this.#pin(target, null, seen, { ask, how })
      if (got?.point) return found(this.#landed(target, got, seen), seen, seen)
      if (got?.dead) return { ok: false, note: deadNote(target), then: 'look' }
      if (this.#waits?.aborted || this.#now() >= until) break
      seen = await fresh()
    }
    if (target.look || alike || this.#waits?.aborted) return null
    // 等了一会儿，字也没认出来（写成了图案、艺术字）：最后请看得准的那个在现在的画面里找一次
    const got = await this.#pin(target, null, seen, { how })
    return got?.point ? found(this.#landed(target, got, seen), seen, seen) : null
  }

  /**
   * 这一眼里，它说的是哪一样、正中间在哪儿（match.mjs 的 pin）。同一样东西只找一遍：foresee 开了头的，这儿接着等。
   * @returns {Promise<Awaited<ReturnType<typeof pin>>>}
   */
  #pin(target, point, look, { ask = true, said = this.#said, signal = this.#waits, how = '' } = {}) {
    const not = this.#dead.filter((d) => d.how === how)
    const key = JSON.stringify([look.seq, target.name, Boolean(target.look), Boolean(target.grip), target.beside ?? '', point, ask, not.length ? how : ''])
    if (!this.#pins.has(key)) this.#pins.set(key, this.#evidence(target, point, look, { ask, said, signal, not }).catch(() => null))
    return this.#pins.get(key)
  }

  async #evidence(target, point, look, { ask, said, signal, not }) {
    const { lines, complete } = await this.#eyes.text(look)
    // 整块屏没认成的（驱动不会），就只在它写的那一点附近认
    const near = lines.length || complete || target.look ? [] : (await this.#locate(target.name, look, point, 60)).map((bounds) => ({ text: target.name, bounds, ocr: true }))
    const { elements = [], texts = [] } = look.controls ?? {}
    const map = look.picture ? pictureMap(look.display, look.picture) : null
    const spot = ask && this.#findSpot && look.picture?.data ? async ({ name, look: looks, beside, grip }) => {
      const got = await this.#findSpot({ picture: look.picture, name, look: looks, beside, said, signal, ...(grip ? { grip } : {}), ...(not.length ? { not: not.map((d) => map.toPicture(...d.point)) } : {}) })
      return got && { point: got.point && map.toScreen(...got.point) }
    } : null
    const { front } = look, sample = looksOnly(target) ? this.#known.get(plain(target.name)) : null
    const like = sample ? async () => (await this.#alike({ sample: { id: sample } })).found.map((f) => f.bounds) : null
    return pin(target, point, { things: [...elements, ...texts, ...lines, ...near], all: complete, front: front?.width ? [front.x, front.y, front.width, front.height] : null, eye: this.#eye(), shapes: (at, radius) => this.#eyes.shapes(at, radius, signal), spot, not, fresh: look === this.#base ? this.#fresh : [], like })
  }

  /** 和一个样子长得一样的，都在哪儿（驱动的 findLike）。不会的、没找成的是空的。 */
  async #alike(params) {
    if (!this.#native.supports?.('screen-like')) return { sample: null, found: [] }
    try { return await this.#native.request('findLike', { timeoutMs: 120, ...params }, { signal: this.#waits, timeoutMs: 1000 }) } catch { return { sample: null, found: [] } }
  }

  /** 找到的，写成和 aim 一样的样子：滑过去、过闸门、按下去都用它。 */
  #landed(target, { point, rect, thing, by }, look) {
    const under = () => (look.controls?.elements ?? []).filter((e) => e.bounds && holdsPoint(e.bounds, point)).sort((a, b) => a.bounds[2] * a.bounds[3] - b.bounds[2] * b.bounds[3])[0] ?? null
    return { ok: true, sure: by !== 'guess', name: target.name, point: rect ? openPoint(rect, look) : point, rect, element: thing?.role ? thing : under(), item: thing && !thing.ocr ? thing : null, by }
  }

  /** 在画过的那一块里：“红球”“星星里面”是它给画起的名字，屏幕上没有这几个字，不用找。 */
  #painted([x, y]) {
    const [left, top, width, height] = this.#canvas?.zone ?? []
    return left !== undefined && x >= left - BESIDE && y >= top - BESIDE && x <= left + width + BESIDE && y <= top + height + BESIDE
  }

  /**
   * 目标现在在哪儿。编号和位置说的是模型看到的那一眼；这一轮里前面动过手，它可能已经挪了地方（拖走一个文件，后面的往前挤；
   * 勾掉一条，下面的往上移）。它那儿的画面变了，就重新读一遍，照它自己的名字找；说不准是哪个了，就不动。
   *
   * bends：一笔拐好几个弯，写的是笔尖经过的地方。模型看的时候那儿还盖着颜色面板，选完颜色它收起来了，也照写的位置画。
   * @returns {Promise<{aimed:Object, look:Object, seen:Object}>}   seen：落点该和哪一眼里的样子一样
   */
  async #current(target, look, { tight = false, bends = false } = {}) {
    // 刚弹出来的那一片里的（颜色面板上的一格）：模型看的那张图里还没有它，位置是照上回弹出来时写的
    const { panel } = this.#before ?? {}
    if (panel && target.id === undefined && target.point) {
      const there = this.#aim(target, look, tight)
      if (there.ok && there.item && touch(there.item.bounds, panel, 0)) return { aimed: there, look, seen: look }
    }
    const from = this.#base && (target.id !== undefined || target.point || target.rect) ? this.#base : look
    let aimed = this.#aim(target, from, tight)
    // 画布上画出来的东西，有的应用也报成一张图：画上去一笔它就大一圈，不能跟着它挪
    const bare = () => ({ ...this.#aim({ point: target.point }, { ...from, controls: null }), name: target.name ?? '' })
    if (target.point && aimed.item && ((this.#canvas || bends) && aimed.item.role === 'AXImage' || bends && target.name && !named(aimed.item, target.name))) aimed = bare()
    const before = this.#before
    if (!aimed.ok || !before || (this.#canvas && !aimed.item && target.point)) return { aimed, look, seen: from }
    let to = look
    if (look.at < before.from) { // 上一步之后还没看过
      const [x, y] = aimed.point
      // 好几行都有一样的：行要是挪了，老地方看着还是一个样，非得重新读一遍才知道是不是那一行
      if (!aimed.item || !hasTwin(aimed.item, from.controls)) {
        const now = await this.#eyes.settle({ after: before.from, timeoutMs: 0, since: look.seq, signal: this.#waits })
        if (!now?.changed || now.changed.share <= SAME || !touch(now.changed.box, aimed.rect ?? [x - 12, y - 12, 24, 24])) return { aimed, look, seen: from }
      }
      to = await this.#eyes.look({ after: before.from, quietMs: 80, timeoutMs: 400, reread: true, signal: this.#waits })
    }
    if (to === from || !aimed.item) return { aimed, look: to, seen: from }
    const item = sameLater(aimed.item, from.controls, to.controls)
    // 画画时盖着那儿的面板收起来了，露出来的是画布：照写的位置
    if (!item && target.point && (bends || this.#painted(aimed.point))) return { aimed: bare(), look: to, seen: from }
    // 它写的位置是猜的：那儿原来就不叫这个名字。画面换过了，照名字在新的画面里找，不能照旧位置点
    if (target.name && !named(aimed.item, target.name)) {
      const there = this.#aim({ name: target.name }, to, tight)
      return { aimed: there.ok ? there : { ok: false, why: `画面换了，现在没看见“${target.name}”，这一步没有做` }, look: to, seen: to }
    }
    if (!item) return { aimed: { ok: false, why: `前面那一步之后画面变了，找不准“${aimed.name}”现在在哪儿，这一步没有做` }, look: to, seen: to }
    const now = follow(aimed, item)
    const { came, gone } = coverings(aimed.item, from.controls, to.controls)
    return { aimed: now, look: to, seen: now.moved || (gone && !came) ? to : from }
  }

  /**
   * 刚点开的菜单、下拉：选项在新冒出来的那些里找，不要认成原来画面上同名的字。太长、没露出来的，在菜单里滚着找。
   * @returns {Promise<Object|null>}   null：没看见新的菜单，照平常的找
   */
  async #emerging(name, look) {
    const spot = (x) => [x.role ?? '', x.label ?? x.text, x.value ?? '', ...(x.bounds ?? []).map(Math.round)].join('|')
    const old = new Set([...look.controls.elements, ...look.controls.texts].map(spot))
    const fresh = (list) => list.filter((x) => !old.has(spot(x)))
    const { item, from } = this.#before // item：点的是菜单里的一项
    const find = async (after) => {
      const seen = await this.#eyes.look({ after, quietMs: 60, timeoutMs: 200, reread: true, signal: this.#waits })
      const elements = fresh(seen.controls.elements)
      const aimed = this.#aim({ name }, { ...seen, controls: { ...seen.controls, elements, texts: fresh(seen.controls.texts) } })
      const options = elements.filter((e) => e.role === 'AXMenuItem' && e.bounds)
      return { seen, options, hit: aimed.ok ? { ok: true, aimed, look: seen, seen, late: { look: seen } } : null }
    }
    let list = null
    for (const until = this.#now() + MENU_MS; !this.#waits?.aborted && this.#now() < until;) {
      const got = await find(from)
      if (got.hit) return got.hit
      // 菜单收起来了：点的那一项底下没有子菜单
      if (item && !got.seen.controls.elements.some((e) => e.role === item.role && e.label === item.label)) return null
      if (got.options.length > 1 && list?.length === got.options.length) break // 都出来了，里面没有
      list = got.options
      await pause(40, this.#waits)
    }
    if (!(list?.length > 1)) return null
    const labels = (options) => options.map((e) => e.label).join('\n')
    const seenAll = new Set(list.map((e) => e.label))
    const box = around(list.map((e) => e.bounds))
    const [x, y] = middle(box)
    for (const down of list.length < 4 ? [] : waysTo(name, list)) {
      for (let was = '', now = labels(list), i = 0; now !== was && i < 20 && !this.#waits?.aborted; i++) {
        const { from: rolled, at } = await this.#input({ do: 'scroll', x, y, dx: 0, dy: Math.round(down * box[3] * 0.7) })
        this.#mouse = [x, y]
        const got = await find(rolled ?? at)
        if (got.hit) return got.hit
        ;[was, now] = [now, labels(got.options)]
        for (const e of got.options) seenAll.add(e.label)
      }
    }
    return { ok: false, note: `打开的菜单里没有“${name}”，有：${[...seenAll].slice(0, 12).join('、')}${seenAll.size > 12 ? '……' : ''}`, then: 'look' }
  }

  /**
   * 走过去要经过的点，最后一个是落点。一般直着过去；刚点开菜单的，不能斜着穿过旁边的菜单标题（一蹭到，打开的就换成那个了），
   * 也不能斜着划出子菜单：从菜单栏下来先竖着走，往旁边弹出来的先横着走。要点的就在正下面，直着下去就到了。
   */
  #way({ point: [x, y], rect, element }) {
    const from = this.#mouse
    if (!this.#before?.opens || !from) return [[x, y]]
    const r = rect ?? element?.bounds
    if (r && from[0] > r[0] + 4 && from[0] < r[0] + r[2] - 4) return [[from[0], y]]
    return this.#before.bar ? [[from[0], y], [x, y]] : [[x, from[1]], [x, y]]
  }

  /**
   * 鼠标滑过去。落点周围和模型看到的不一样了，就不动：先等画面停一下再对一次（菜单正在收起来，盖着它），还不一样才算。
   * 有两种不一样是应该的，控件还是那个、没挪地方，就按现在的样子对：模型看的时候有个下拉盖着它，现在才收完；
   * 要对的那一眼是这一轮里我们自己补看的，模型没见过，它是照名字找来的。
   */
  async #glide(way, look, sure, { aimed, bends = false } = {}) {
    const [x, y] = way.at(-1)
    const legs = legsOf(this.#mouse, way)
    const free = !aimed?.item && (this.#canvas || bends)
    if (free && this.#canvas && !sure) sure = await this.#mine([x, y], look)
    const go = async (seen, how) => {
      let got
      for (const [i, [px, py]] of way.entries()) {
        got = await this.#input({ do: 'move', x: px, y: py, durationMs: legs[i], ...(sure || i ? {} : { expect: { seq: seen.seq, x, y, ...how } }) })
        this.#mouse = [px, py]
      }
      return got
    }
    const changed = (err) => { if (err?.code !== 'LOOK_CHANGED' || !this.#before) throw err }
    /** 画布上的，不一样也可能是应该的，再换两种比法。 */
    const canvas = async () => {
      // 换工具、换颜色：点过的亮了，原来亮着的暗了。周围一大圈还是老样子，那就还是它
      try { return await go(look, { radius: AROUND }) } catch (err) { changed(err) }
      // 模型写的时候那儿还盖着颜色面板，现在收起来了：和它更早看过的、没盖着的时候一样，就是那儿
      for (const seq of this.#shown) try { return await go({ seq }) } catch (err) { changed(err) }
      return null
    }
    try { return await go(look) } catch (err) { changed(err) }
    const early = free && await canvas()
    if (early) return early
    await this.#eyes.settle({ after: this.#before.from, quietMs: 120, timeoutMs: 600, signal: this.#waits })
    try { return await go(look) } catch (err) {
      changed(err)
      const late = free && await canvas()
      if (late) return late
      if (!aimed?.item || !look.controls) throw err
      const now = await this.#eyes.look({ after: this.#before.from, reread: true, signal: this.#waits })
      const item = sameLater(aimed.item, look.controls, now.controls)
      const { came, gone } = coverings(aimed.item, look.controls, now.controls)
      if (!item || follow(aimed, item).moved || came || !(gone || look !== this.#base)) throw err
      return go(now)
    }
  }

  #input(params) {
    return this.#native.request('screenInput', { ...params, ...(this.#only ? { onlyBundleIds: this.#only } : {}) }, { signal: this.#signal, timeoutMs: 15_000 })
  }

  /** 收不回来的先问。同意了、不用问的，返回 null。 */
  async #ask(command, ctx) {
    const answer = await this.#gate.pass(command, { ...ctx, writing: this.#wrote, picked: this.#picked, said: this.#said, signal: this.#waits })
    if (answer.allowed) return null
    return { ok: false, note: answer.detail, ...(answer.cancelled ? { aborted: true } : { denied: answer.notice }) }
  }

  /** 告诉外壳：正在做什么，鼠标往哪儿去。 */
  #show(command, aimed, kind, way = [aimed.point]) {
    const element = aimed.element ?? (aimed.name ? { role: 'AXButton', label: aimed.name } : null)
    const verb = { fill: 'set_value', drag: 'drag', hover: 'hover' }[command.verb] ?? 'click'
    this.#shell.send({ type: 'step', title: stepTitle({ kind: verb, args: {} }, element && aimed.name ? { ...element, label: aimed.name } : element) })
    this.#shell.send({
      type: 'pointer', x: way.at(-1)[0], y: way.at(-1)[1], kind, ms: legsOf(this.#mouse, way).reduce((a, b) => a + b, 0),
      ...(aimed.rect ? { rect: boxOf(aimed.rect) } : {}),
    })
  }
}

/** 这一眼比上一眼多出来一片控件（颜色面板、工具条），在哪儿。没多出几个、换了窗口的，是 null。 */
export function newcomers(look, was) {
  if (!look || !was || String(look.front?.windowId) !== String(was.front?.windowId)) return null
  const called = (e) => `${e.role}|${e.label ?? ''}`
  const old = new Set(was.controls.elements.map(called))
  const came = look.controls.elements.filter((e) => e.bounds && !old.has(called(e)))
  return came.length >= PANEL_SIZE ? around(came.map((e) => e.bounds)) : null
}
/** 这一片要是画出来了，画面至少变这么多。 */
export const shareOf = ([, , width, height], display) => (width * height * 0.4) / (display.width * display.height)
/** 沿着这条线走这么远，走到了哪儿。 */
function pointAt(path, far) {
  for (let i = 1; i < path.length; i++) {
    const [[x, y], [px, py]] = [path[i], path[i - 1]], leg = Math.hypot(x - px, y - py)
    if (far <= leg && leg) return [px + ((x - px) * far) / leg, py + ((y - py) * far) / leg]
    far -= leg
  }
  return path.at(-1)
}
/** 收笔时沿着来路往回带一点。 */
function withTail(path) {
  const [[x, y], [px, py]] = [path.at(-1), path.at(-2)]
  const far = Math.hypot(px - x, py - y)
  const k = Math.min(1, PEN_TAIL / far)
  return far < 1 || path.length >= 512 ? path : [...path, [x + (px - x) * k, y + (py - y) * k]]
}
/** 认一个按钮：同一个应用里叫这个名字的。 */
const panelKey = (element, look) => `${look.front?.pid}|${element.role}|${element.label ?? ''}`
/** 滑多久：看得见它过去，又不耽误事。 */
export const glideMs = (distance) => Math.round(Math.min(140, 40 + Math.sqrt(distance) * 3))
/** 每一段走多久。 */
const legsOf = (from, way) => way.map(([x, y], i) => { const [a, b] = way[i - 1] ?? from ?? [x, y]; return glideMs(Math.hypot(x - a, y - b)) })
/** 长菜单先往哪头滚：1 是往下。时间、数字、字母排好了的，看要找的在哪一头。 */
function waysTo(name, options) {
  const order = new Intl.Collator('zh-CN', { numeric: true }).compare
  const sorted = options.every((e, i) => !i || order(options[i - 1].label, e.label) <= 0)
  return sorted && order(name, options[0].label) < 0 ? [-1] : sorted ? [1] : [1, -1]
}
/** 模型说点的是甲，那儿其实叫乙：乙的名字。没有名字的、名字太长的（一整块内容）、对得上的，是 null。 */
function otherThan(name, element) {
  const label = String(element?.label ?? '').trim()
  return name && label && label.length <= 40 && !named(element, name) ? label : null
}
/** 在菜单栏里。 */
const inMenuBar = ([, y], look) => y - look.display.y < 40 && y >= look.display.y && look.front?.y > y
const holdsPoint = ([x, y, w, h], [px, py]) => px >= x && px < x + w && py >= y && py < y + h
/** 是怎么按的。同一处，左键点一下没反应，双击、右键、按住说不定就有：各算各的。 */
const howOf = ({ verb, act, button = 'left', count = 1, modifiers = [], ms, holdMs }) => (act ? howOf(act) : verb === 'drag' ? 'drag' : verb === 'hold' || holdMs ? 'hold' : `${button}${count}`) + [...modifiers].sort().join('')
const deadNote = (target) => `${called(target)}那儿刚才按过，画面没有反应，没有再按同一处。看清楚它是不是在别的地方；就是它的话，换一种办法：双击、右键、键盘，或者先点一下它旁边`

/** 跟模型说起一样东西：照它自己的写法。 */
const called = ({ name, look, beside }) => `${look ? `[${name}]` : `“${name}”`}${beside ? `（“${beside}”那一行的）` : ''}`

/** 要拖着调的，抓的是把手，不是整条滑轨。 */
const gripOf = ({ target, value }) => (target?.look && isAmount(value) ? { ...target, grip: true } : target)
/** 能用 set 调的。 */
const isSettable = (e) => Boolean(e) && (typeof e.checked === 'boolean' || e.role === 'AXPopUpButton' || DIALS.has(e.role))
/** 紧挨着这几个字的滑块、开关、下拉：在它右边，或者就在它下面。分不清是哪个，是 null。 */
function besideOf({ rect }, look) {
  if (!rect) return null
  const [x, y, w, h] = rect
  const near = look.controls.elements.filter((e) => isSettable(e) && e.bounds && e.bounds[1] + e.bounds[3] / 2 > y).map((e) => {
    const [x2, y2, w2, h2] = e.bounds
    const right = y2 < y + h && y < y2 + h2 && x2 >= x
    return { e, far: right ? Math.max(0, x2 - x - w) / 4 : x2 < x + w && x < x2 + w2 ? y2 - y - h : Infinity }
  }).filter((c) => c.far <= 48).sort((a, b) => a.far - b.far)
  return near.length && !(near[1]?.far - near[0].far < 6) ? near[0].e : null
}
/** 两块地方挨着没有。 */
const touch = ([x, y, w, h], [x2, y2, w2, h2], by = 4) => x < x2 + w2 + by && x2 < x + w + by && y < y2 + h2 + by && y2 < y + h + by
const apart = (a, b) => Math.hypot(a.bounds[0] - b.bounds[0], a.bounds[1] - b.bounds[1])
/**
 * 前后两眼之间，它上面盖着的东西怎么变了：gone 原来盖着的收走了（打开的下拉、弹出来的小窗），came 有新的盖上来了。
 * 收走了、又没有新的盖上来，那一块变了样是应该的。
 */
function coverings(item, from, to) {
  const all = (c) => [...c.elements, ...(c.texts ?? [])].filter((x) => x.bounds)
  const key = (x) => [x.role, x.label ?? x.text, ...x.bounds.map(Math.round)].join('|')
  const itself = (x) => x.role === item.role && apart(x, item) <= 3
  const over = (these, those) => {
    const there = new Set(all(those).map(key))
    return all(these).some((x) => !itself(x) && touch(x.bounds, item.bounds, 0) && !there.has(key(x)))
  }
  return { gone: over(from, to), came: over(to, from) }
}
/** 换到最前面来的这个窗口，图里还没画出来：它占的那一块，和切过去之前差不到一成多一点。看不出来的算画好了。 */
function unpainted({ front, display, changed }, was) {
  if (!changed || !front?.width || String(front.windowId) === String(was.front?.windowId)) return false
  const seen = (from, size, low, high) => Math.max(0, Math.min(from + size, low + high) - Math.max(from, low))
  const area = seen(front.x, front.width, display.x, display.width) * seen(front.y, front.height, display.y, display.height)
  return changed.share * display.width * display.height < area * 0.12
}

function kindOf(element) {
  return { AXButton: '按钮', AXLink: '链接', AXMenuItem: '菜单项', AXCheckBox: '勾选框', AXPopUpButton: '下拉菜单' }[element?.role] ?? '控件'
}

/** 从这一点往四周找多远，才够得着这一整块。 */
const reach = ([x, y, w, h], [px, py]) => Math.min(2000, Math.ceil(Math.max(px - x, x + w - px, py - y, y + h - py)) + 20)

/** 滚了一下，鼠标底下那一块动了没有。别处有个数在跳、有段动画，不算它动。不知道鼠标在哪儿的，画面变了就算。 */
function rolledAt(point, changed) {
  const boxes = !changed.share ? [] : changed.parts?.length ? changed.parts : [changed.box].filter(Boolean)
  return changed.share > 0 && (!point || !boxes.length || boxes.some((box) => gap(box, point) <= ROLLED))
}

/** 没说在哪儿滚：最前面那个窗口的正中间（鼠标可能正停在侧栏上）；它在别的屏上，就是这块屏上最前面的那个。 */
function middleOfFront(look) {
  const { front, windows, display } = look
  for (const w of [front, ...windows]) {
    if (!w?.width) continue
    const left = Math.max(w.x, display.x), right = Math.min(w.x + w.width, display.x + display.width)
    const top = Math.max(w.y, display.y), bottom = Math.min(w.y + w.height, display.y + display.height)
    if (right - left >= 80 && bottom - top >= 80) return w === front ? openPoint([left, top, right - left, bottom - top], look) : [(left + right) / 2, (top + bottom) / 2]
  }
  return null
}
