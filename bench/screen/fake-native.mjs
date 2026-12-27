import { NativeError } from '../../host/native/native-helper.mjs'
import { Browser } from './browser.mjs'
import { DESK_ROOT, deskPage } from './desk/page.mjs'
import { diffGrids, Eye, GRID, jpegSize } from './eye.mjs'
import { keyEvent, modifierBits } from './keys.mjs'
import { checked, isMedia } from './params.mjs'

/**
 * 假驱动：对外和 NativeHelperClient 一样（request、supports、onEvent、ensureConnected、stop、close），
 * 实现 docs/dev/screen.md 第 2 节，背后是无窗口浏览器里的一块假桌面。会话分不出它和真电脑的区别。
 *
 *   const native = await FakeNative.open()
 *   const look = await native.request('lookScreen', { quietMs: 120, timeoutMs: 800 })
 *   await native.request('screenInput', { do: 'click', x: 300, y: 200, expect: { seq: look.seq } })
 *   await native.desk.state()     // 判对错用：每个应用的状态、做过什么
 *   await native.close()
 *
 * 和真的一样的地方：只在画面变了时有新帧；整块屏 1512 × 982 点，图宽 1600 像素（所以像素和点不是一比一）；
 * 键鼠照约定的节奏一下一下发；`expect` 真的比对画面；画布应用在 frontElements 里什么都没有；
 * 参数和报错和真驱动一样严（params.mjs）。
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const SIZE = { width: 1512, height: 982 }
/** 1512 点宽的屏出 1600 像素宽的图，和真机缩小之后一样大。 */
const SCALE = 1600 / 1512
/** 流里两帧最少隔多久，和真的 15 帧差不多。 */
const FRAME_GAP = 62
/** 一帧从画出来到落进我们手里的时间，留点余量：在这之内的“没有新帧”还不能说画面没变。 */
const LAG = 45
/** 格子里变了这么多才算“在动”。 */
const MOVING = 0.004
const KEEP = 24
/** 真机上在一点附近认一次字、把整块屏认一遍要多久。 */
const OCR_MS = 60
const READ_MS = 300
/** 指针在画面里占的地方（相对尖端），比画面时不看。 */
const POINTER = { x: -12, y: -14, w: 38, h: 46 }

export const FEATURES = Object.freeze(['esc-stop', 'screen', 'stop'])

const refusal = (code, message, details) => Object.assign(new NativeError(code, message), { details })

export class FakeNative {
  #options; #browser = null; #ownBrowser = true; #page = null; #eye = null; #opening = null; #closed = false
  #listeners = new Set(); #inflight = new Map(); #reqId = 0
  // 画面
  #streaming = null; #idleTimer = null; #muted = 0; #frames = []; #given = []; #shown = []; #seq = 0; #pending = null; #pendingTimer = null; #waiters = new Set(); #eyeChain = Promise.resolve(); #still = null; #movedAt = 0; #trackLog = []
  // 键鼠
  #inputs = Promise.resolve(); #held = null; #keysHeld = []; #userHolds = false; #watching = false; #lastUserEvent = 0; #userTravel = []; #generation = 0
  #denied = new Set()
  #kept = [] // 上一次看的时候说了不进画面的应用：它们的控件也不给
  /** 每个方法用了多久，逐次记下来：[{ method, do, ok, ms, at }]，at 是做完的那一刻。 */
  timings = []
  cursor

  /**
   * @param {object} [options]
   * @param {Browser} [options.browser] 几块桌面合用一个浏览器；不给就自己开一个
   * @param {number} [options.now] 假桌面的钟从哪一刻走起；缺省 2026-12-23（周三）10:08
   * @param {object} [options.data] 各应用的开始状态：{ notes: { notes: [...] }, … }
   * @param {object} [options.sys] 系统开关：{ volume, dark, … }
   * @param {{ look?: number, elements?: number }} [options.pad] 让看一眼、读控件至少花这么多毫秒，和真机差不多
   * @param {Record<string, { type: string, body: string }>} [options.virtual] 假桌面之外再放几个文件（内嵌的网页用）
   */
  constructor(options = {}) {
    this.#options = { now: new Date(2026, 11, 23, 10, 8).getTime(), data: {}, sys: {}, pad: {}, ...options }
    this.cursor = { ...(options.cursor ?? { x: 756, y: 560 }) }
    this.desk = new Desk(this)
  }

  static async open(options) { const native = new FakeNative(options); await native.ensureConnected(); return native }

  get features() { return this.#page ? [...FEATURES] : [] }
  supports(feature) { return this.features.includes(feature) }
  get page() { return this.#page }
  get eye() { return this.#eye }

  onEvent(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener) }
  #emit(frame) { for (const fn of [...this.#listeners]) { try { fn(frame) } catch {} } }

  ensureConnected() {
    if (this.#closed) return Promise.reject(new NativeError('NATIVE_CLOSED', 'Native client is disposed'))
    this.#opening ??= this.#open()
    return this.#opening
  }

  async #open() {
    const o = this.#options
    this.#ownBrowser = !o.browser
    this.#browser = o.browser ?? await Browser.launch({ ...SIZE, scale: SCALE, ...(o.executable ? { executable: o.executable } : {}) })
    try {
      const boot = { now: o.now, data: o.data, sys: o.sys, pointer: this.cursor, ...o.boot }
      ;[this.#page, this.#eye] = await Promise.all([
        this.#browser.newPage({ path: '/index.html', root: DESK_ROOT, virtual: { '/index.html': { type: 'text/html; charset=utf-8', body: deskPage() }, ...o.virtual }, init: `if (location.pathname === '/index.html') window.__desk = ${JSON.stringify(boot)}` }),
        Eye.open(this.#browser),
      ])
      await this.#page.send('Page.bringToFront')
      this.#page.on('Page.screencastFrame', (p) => this.#onFrame(p))
      if (this.#page.errors.length) throw new NativeError('NATIVE_STARTUP', `假桌面起来时出错：${this.#page.errors[0]}`)
    } catch (err) {
      // 自己开的浏览器自己关：不然起不来的时候进程一直退不掉
      if (this.#ownBrowser) await this.#browser.close().catch(() => {})
      throw err
    }
    return this
  }

  /** 发一个请求。这些方法互不排队，只有键鼠之间按先后来。 */
  async request(method, params = {}, { signal, timeoutMs = 30_000 } = {}) {
    await this.ensureConnected()
    if (signal?.aborted) throw new NativeError('NATIVE_CANCELLED', 'Operation was cancelled before dispatch')
    const given = checked(method, params), run = this.#methods[method]
    const id = String(++this.#reqId)
    const cancel = Promise.withResolvers()
    const flight = { id, method, stopped: null, cancel: (err) => { flight.stopped ??= err; cancel.reject(err) } }
    cancel.promise.catch(() => {})
    this.#inflight.set(id, flight)
    const onAbort = () => flight.cancel(new NativeError('NATIVE_CANCELLED', 'Operation cancelled; inspect fresh state before retrying input'))
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => flight.cancel(new NativeError('NATIVE_TIMEOUT', `Operation ${method} exceeded ${timeoutMs}ms`)), timeoutMs)
    const started = performance.now()
    let ok = false
    try {
      const got = await Promise.race([run.call(this, given, flight), cancel.promise])
      ok = true
      return got
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort); this.#inflight.delete(id)
      this.timings.push({ method, do: params?.do, ok, ms: performance.now() - started, at: Date.now() })
    }
  }

  #methods = {
    permissionStatus: async () => ({ platform: 'darwin', accessibility: !this.#denied.has('accessibility'), screenRecording: !this.#denied.has('screen') }),
    lookScreen: this.#lookScreen,
    stopScreen: async () => { const running = Boolean(this.#streaming); await this.#stopStream(); return { stopped: running } },
    frontElements: async (p) => {
      await this.#unlocked(); this.#need('accessibility')
      const [out] = await Promise.all([this.#page.evaluate((o) => ({ ...AX.elements(o), owner: AX.front()?.bundleId }), { maxElements: p.maxElements ?? 250, maxTexts: p.maxTexts ?? 120 }), sleep(this.#options.pad.elements ?? 0)])
      const { owner, ...rest } = out
      return [...this.#kept, ...p.excludeBundleIds ?? []].includes(owner) ? { ...rest, title: '', hidden: true, truncated: false, elements: [], texts: [] } : rest
    },
    elementAt: async (p) => {
      await this.#unlocked(); this.#need('accessibility')
      const out = await this.#page.evaluate((x, y) => AX.at(x, y), p.x, p.y)
      return this.#kept.includes(out.bundleId) ? { ...out, element: null, hidden: true } : out
    },
    /** 几个字占的地方。画布应用里的只能靠认字，和真机一样慢一点。 */
    locateText: async (p) => {
      await this.#unlocked()
      const t0 = performance.now()
      const { owner, ...out } = await this.#page.evaluate((text, x, y, radius) => ({ ...AX.locate(text, x, y, radius), owner: (x === null ? AX.front() : AX.at(x, y))?.bundleId }), p.text, p.x ?? null, p.y ?? null, p.radius ?? 180)
      if (this.#kept.includes(owner)) Object.assign(out, { rects: [], via: null })
      else if (this.#denied.has('accessibility') && out.via) out.via = 'ocr' // 读不了控件，还能认字
      if (out.via !== 'ax') await sleep(OCR_MS - (performance.now() - t0))
      return { ...out, tookMs: Math.round(performance.now() - t0) }
    },
    /** 整块屏上的字。 */
    screenText: async () => {
      await this.#unlocked(); this.#need('screen')
      const t0 = performance.now(), seq = this.#seq, at = Date.now()
      const lines = await this.#page.evaluate((kept) => AX.read(kept), this.#kept)
      await sleep((this.#options.pad.look ? READ_MS : 0) - (performance.now() - t0))
      return { seq, at, complete: true, tookMs: Math.round(performance.now() - t0), lines: lines.map((l) => ({ ...l, confidence: 1 })) }
    },
    /** 一点附近的图形。 */
    shapesAt: async (p) => {
      await this.#unlocked(); this.#need('screen')
      const t0 = performance.now()
      return { seq: this.#seq, shapes: await this.#page.evaluate((x, y, radius) => AX.glyphs(x, y, radius), p.x, p.y, p.radius ?? 40), tookMs: Math.round(performance.now() - t0) }
    },
    screenInput: (p, flight) => {
      const generation = this.#generation
      const next = this.#inputs.then(() => { if (generation !== this.#generation) throw new NativeError('NATIVE_STOPPED', 'Stopped out of band before dispatch'); if (flight.stopped) throw flight.stopped; return this.#screenInput(p, flight) })
      this.#inputs = next.catch(() => {})
      return next
    },
    openForward: this.#openForward,
    raiseWindow: async (p) => {
      await this.#unlocked()
      const ok = await this.#page.evaluate((id) => { const w = Desk.stack.find((x) => x.id === String(id)); if (!w) return false; Desk.onDesktop = false; w.minimized ? w.restore() : Desk.raise(w); return true }, p.windowId)
      if (!ok) throw new NativeError('WINDOW_NOT_FOUND', `No window ${p.windowId}`)
      return { ok: true, front: true }
    },
    /** 系统音量：没有真的声音，只是桌面上的一个数。三样都不给是只读。 */
    systemVolume: async (p) => {
      return this.#page.evaluate(({ set, step, muted }) => {
        if (set !== undefined || step !== undefined) Desk.setSys({ volume: Math.round(Desk.clamp(set ?? Desk.sys.volume / 100 + step, 0, 1) * 100) })
        if (muted !== undefined) Desk.setSys({ muted })
        return { volume: Desk.sys.volume / 100, muted: Desk.sys.muted }
      }, p)
    },
    watchInput: async (p) => { this.#watching = p.on; return { on: p.on } },
  }

  #need(what) { if (this.#denied.has(what)) throw refusal('PERMISSION_DENIED', what === 'screen' ? 'Screen Recording permission is required' : 'Accessibility permission is required', { permission: what === 'screen' ? 'screenRecording' : what }) }
  /** 锁着屏的时候，看、读、动都不行。 */
  async #unlocked() { if (await this.#page.evaluate(() => Desk.sys.locked)) throw new NativeError('SESSION_LOCKED', 'The screen is locked') }

  // ───────────────────────── 画面

  async #startStream() {
    clearTimeout(this.#idleTimer)
    this.#idleTimer = setTimeout(() => { this.#stopStream().catch(() => {}) }, 60_000)
    this.#idleTimer.unref?.()
    this.#streaming ??= (async () => {
      const first = this.#nextFrame(this.#seq, 3000)
      await this.#page.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 })
      if (!await first) throw new NativeError('NATIVE_TIMEOUT', '假桌面 3 秒没出画面')
    })().catch((err) => { this.#streaming = null; throw err })
    await this.#streaming
  }

  async #stopStream() {
    clearTimeout(this.#idleTimer); clearTimeout(this.#pendingTimer); this.#pending = null
    if (!this.#streaming) return
    await this.#streaming.catch(() => {})
    this.#streaming = null
    await this.#page.send('Page.stopScreencast').catch(() => {})
  }

  #onFrame({ data, metadata, sessionId }) {
    this.#page.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    if (this.#muted) return
    const frame = { data, at: metadata.timestamp * 1000, pointer: { ...this.cursor } }
    const last = this.#frames.at(-1)
    // 动画每秒 60 帧，收 15 帧就够；最后一帧一定要收下，所以先放着，到点再算数
    const wait = last ? last.got + FRAME_GAP - Date.now() : 0
    this.#pending = frame
    clearTimeout(this.#pendingTimer)
    if (wait <= 0) this.#take()
    else this.#pendingTimer = setTimeout(() => this.#take(), wait)
  }

  /** 把手上放着的那一帧算进来：编号、比一比动没动。 */
  #take() {
    const f = this.#pending
    if (!f) return
    this.#pending = null; clearTimeout(this.#pendingTimer)
    const size = jpegSize(f.data)
    if (!size || Math.abs(size.width - SIZE.width * this.#browser.scale) > 3) return // 裁图时混进来的怪帧
    f.seq = ++this.#seq; f.got = Date.now(); f.width = size.width; f.height = size.height
    f.cols = GRID; f.rows = Math.round(GRID * size.height / size.width)
    this.#frames.push(f)
    f.looked = this.#eyeChain.then(async () => {
      f.grid = (await this.#eye.add(f.seq, f.data, f.cols, f.rows)).grid
      const before = this.#frames[this.#frames.indexOf(f) - 1]
      f.touched = before?.grid ? this.#compare(before, f, 3).cells > 0 : true
      // 慢慢变的也要算动：和上一次“动”的那一张比，不和前一张比
      if (!this.#still || this.#compare(this.#still, f).share >= MOVING) { this.#still = f; this.#movedAt = f.at; f.moved = true }
    }).catch(() => {})
    this.#eyeChain = f.looked
    f.looked.then(() => { this.#prune(); for (const fn of [...this.#waiters]) fn(f) })
  }

  /** 留最近 24 张；交出去过的多留几张，会话回头拿它当 since、expect 的时候还认得。 */
  #prune() {
    const drop = this.#frames.slice(0, Math.max(0, this.#frames.length - KEEP)).filter((f) => !this.#given.includes(f) && !this.#shown.includes(f) && f !== this.#still)
    if (!drop.length) return
    this.#frames = this.#frames.filter((f) => !drop.includes(f))
    this.#eye.drop(drop.map((f) => f.seq)).catch(() => {})
  }

  #nextFrame(after, ms) {
    return new Promise((ok) => {
      const done = (f) => { clearTimeout(t); this.#waiters.delete(on); ok(f) }
      const on = (f) => { if (f.seq > after) done(f) }
      const t = setTimeout(() => done(null), ms)
      this.#waiters.add(on)
    })
  }

  /** 指针压着的格子（两帧各自的），比的时候不看：指针动了不算画面动了。 */
  #underPointer(frames) {
    const skip = new Set()
    for (const f of frames) {
      const cx = SIZE.width / f.cols, cy = SIZE.height / f.rows
      for (let y = Math.floor((f.pointer.y + POINTER.y) / cy); y <= Math.floor((f.pointer.y + POINTER.y + POINTER.h) / cy); y++) for (let x = Math.floor((f.pointer.x + POINTER.x) / cx); x <= Math.floor((f.pointer.x + POINTER.x + POINTER.w) / cx); x++) if (x >= 0 && y >= 0 && x < f.cols && y < f.rows) skip.add(y * f.cols + x)
    }
    return skip
  }

  #compare(a, b, threshold = 5) { return diffGrids(a.grid, b.grid, { cols: b.cols, rows: b.rows, skip: this.#underPointer([a, b]), threshold }) }

  async #lookScreen(p, flight) {
    const started = Date.now(), t0 = performance.now()
    await this.#unlocked(); this.#need('screen')
    this.#kept = p.excludeBundleIds ?? []
    if (typeof p.display === 'number' && p.display !== 1) throw new NativeError('DISPLAY_UNAVAILABLE', 'The requested display is not available')
    const [x, y, w, h] = p.image?.region ?? [0, 0, 1, 1]
    if (x + w <= 0 || y + h <= 0 || x >= SIZE.width || y >= SIZE.height) throw refusal('INVALID_PARAMS', 'The region is outside the display', { display: { id: 1, x: 0, y: 0, ...SIZE, scale: 2 } })
    await this.#startStream()
    const deadline = started + (p.timeoutMs ?? 0)
    const after = p.after ?? null, quietMs = p.quietMs ?? 0
    const live = () => !flight.stopped && Date.now() < deadline
    const settle = async () => { this.#take(); await this.#frames.at(-1)?.looked }
    await settle()
    // 之后有没有新画面。只有指针动了的不算；刚过去的那一小会儿里“没有新帧”还不作数
    const changedAfter = () => this.#frames.some((f) => f.at > after && (f.touched ?? true))
    let fresh = after === null || changedAfter()
    while (!fresh && live()) { await this.#nextFrame(this.#seq, Math.max(1, Math.min(30, deadline - Date.now()))); await settle(); fresh = changedAfter() }
    if (!fresh) fresh = Date.now() - after >= LAG
    const stillFor = () => Date.now() - Math.max(this.#movedAt, after ?? 0)
    let quiet = quietMs > 0 && stillFor() >= quietMs
    while (quietMs > 0 && !quiet && live()) { await this.#nextFrame(this.#seq, Math.max(1, Math.min(30, quietMs - stillFor(), deadline - Date.now()))); await settle(); quiet = stillFor() >= quietMs }
    if (flight.stopped) throw flight.stopped
    if (quietMs === 0) quiet = Date.now() - this.#movedAt >= 120
    const f = this.#frames.at(-1)
    const [info, image, trail, changed] = await Promise.all([
      this.#page.evaluate(() => ({ front: AX.front(), windows: AX.windows() })),
      this.#imageOf(f, p),
      this.#trail(f, p),
      this.#changedSince(f, p.since),
    ])
    this.#given = [...this.#given.filter((g) => g !== f), f].slice(-8)
    if (image) this.#shown = [...this.#shown.filter((g) => g !== f), f].slice(-4) // 模型手里拿着的，另外记住
    // 外壳自己的窗口当它不存在；不进画面的应用，位置照说（点下去是它），标题不漏
    const shell = (p.excludeWindowIds ?? []).map(String), mask = (w) => (w && this.#kept.includes(w.bundleId) ? { ...w, title: '', hidden: true } : w)
    const windows = info.windows.filter((w) => !shell.includes(w.windowId)).map(mask), front = shell.includes(info.front?.windowId) ? windows.map(({ displayId, ...w }) => w)[0] ?? null : mask(info.front)
    const display = { id: 1, x: 0, y: 0, ...SIZE }
    if (this.#options.pad.look) await sleep(this.#options.pad.look - (performance.now() - t0))
    return {
      seq: f.seq, at: Math.round(f.at), fresh, quiet, display: { ...display, scale: 2 }, displays: [{ ...display, main: true, builtin: true }],
      image, changed, trail, cursor: { ...this.cursor }, front, windows,
    }
  }

  async #imageOf(f, p) {
    if (p.image === false || p.image === null) return null
    const { maxLongSide = 1600, quality = 0.6, region = null } = p.image === true ? {} : p.image ?? {}
    if (region) return this.#region(region, { maxLongSide, quality })
    const hide = p.excludeBundleIds?.length || p.excludeWindowIds?.length ? await this.#hidden(p, f) : []
    if (hide.length) { const r = await this.#eye.hide(f.data, hide, quality); return maxLongSide < Math.max(r.width, r.height) ? { ...await this.#eye.resize(r.data, maxLongSide, quality), mime: 'image/jpeg' } : { ...r, mime: 'image/jpeg' } }
    if (maxLongSide >= Math.max(f.width, f.height)) return { data: f.data, width: f.width, height: f.height, mime: 'image/jpeg' }
    return { ...await this.#eye.resize(f.data, maxLongSide, quality), mime: 'image/jpeg' }
  }

  /** 不进画面的窗口：在图上涂掉它露出来的那一块。 */
  async #hidden(p, f) {
    const all = await this.#page.evaluate(() => AX.windows())
    const k = f.width / SIZE.width
    return all.filter((w) => (p.excludeWindowIds ?? []).map(String).includes(w.windowId) || (p.excludeBundleIds ?? []).includes(w.bundleId)).map((w) => [w.x * k, w.y * k, w.width * k, w.height * k])
  }

  /**
   * 只要屏幕上的一块，按 2 倍像素重画，小字也清楚。不放大：最多每点 2 个像素。
   * 裁的时候画面流里会混进放大的怪帧，所以先停掉流，裁完重开。
   */
  async #region(region, { maxLongSide, quality }) {
    const x = clamp(region[0], 0, SIZE.width - 1), y = clamp(region[1], 0, SIZE.height - 1)
    const w = clamp(region[0] + region[2], x + 1, SIZE.width) - x, h = clamp(region[1] + region[3], y + 1, SIZE.height) - y
    const per = Math.min(2, maxLongSide / Math.max(w, h))
    this.#regions = this.#regions.then(async () => {
      this.#take(); this.#muted++
      try {
        await this.#page.send('Page.stopScreencast')
        return (await this.#page.send('Page.captureScreenshot', { format: 'jpeg', quality: Math.round(quality * 100), clip: { x, y, width: w, height: h, scale: per / this.#browser.scale } })).data
      } finally {
        await sleep(20)
        this.#muted--
        const first = this.#nextFrame(this.#seq, 1500)
        await this.#page.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 })
        await first
      }
    })
    const data = await this.#regions
    this.#regions = this.#regions.catch(() => {})
    return { data, ...jpegSize(data), mime: 'image/jpeg', region: [x, y, w, h] }
  }
  #regions = Promise.resolve()

  async #changedSince(f, since) {
    if (since === undefined || since === null) return null
    const old = this.#frames.find((x) => x.seq === since)
    if (!old) return null
    await Promise.all([old.looked, f.looked])
    if (!old.grid || !f.grid) return null
    const d = this.#compare(old, f, 4)
    const cx = SIZE.width / f.cols, cy = SIZE.height / f.rows, points = ([x, y, w, h]) => [Math.round(x * cx), Math.round(y * cy), Math.round(w * cx), Math.round(h * cy)]
    return { share: Number(d.share.toFixed(4)), box: d.box ? points(d.box) : null, parts: d.parts.map(points) }
  }

  async #trail(f, p) {
    if (!p.trail || p.since === undefined || p.since === null) return []
    const { max = 3, maxLongSide = 640, quality = 0.5 } = p.trail
    const between = this.#frames.filter((x) => x.seq > p.since && x.seq < f.seq)
    await Promise.all(between.map((x) => x.looked))
    let ref = this.#frames.find((x) => x.seq === p.since)
    const moved = []
    for (const x of between) if (x.grid && (!ref?.grid || this.#compare(ref, x).share >= MOVING)) { moved.push(x); ref = x }
    // 最后停下来的样子就是交出去的那一张，别再放一遍
    while (moved.length && this.#compare(moved.at(-1), f).share < MOVING) moved.pop()
    const n = Math.min(clamp(max, 1, 5), moved.length)
    const picked = Array.from({ length: n }, (_, i) => moved[Math.round((i + 0.5) * moved.length / n - 0.5)])
    const out = []
    for (const x of picked) { const s = await this.#eye.small(x.seq, maxLongSide, quality); if (s) out.push({ seq: x.seq, at: Math.round(x.at), ...s, mime: 'image/jpeg' }) }
    return out
  }

  // ───────────────────────── 键鼠

  async #screenInput(p, flight) {
    const what = p.do, media = isMedia(p), typing = what === 'key' || what === 'type'
    const path = what === 'drag' ? p.path : null
    const spot = path ? { x: path[0][0], y: path[0][1] } : { x: p.x ?? this.cursor.x, y: p.y ?? this.cursor.y }
    const points = typing ? [] : path ?? [[spot.x, spot.y]]
    const before = await this.#page.evaluate((pts) => AX.before(pts), points)
    if (before.locked) throw new NativeError('SESSION_LOCKED', 'The screen is locked')
    this.#need('accessibility')
    if (what === 'up' && this.#held?.button !== (p.button ?? 'left')) throw new NativeError('INVALID_ARGUMENT', `The ${p.button ?? 'left'} mouse button is not held by this connection`)
    if (points.some(([x, y]) => x < -0.5 || y < -0.5 || x > SIZE.width || y > SIZE.height)) throw new NativeError('INVALID_ARGUMENT', 'The point is outside every display')
    if (!typing && this.#userHolds) throw new NativeError('INPUT_BUSY', 'The user is holding a mouse button')
    if (typing && !media && before.secure) throw new NativeError('SECURE_INPUT', 'A password is being entered; nothing was typed')
    // 媒体键整台电脑收，应用名单管不着它
    const stranger = p.onlyBundleIds && !media ? (typing ? [before.front] : before.owners).find((id) => !p.onlyBundleIds.includes(id)) : undefined
    if (stranger !== undefined) throw refusal('APP_NOT_ALLOWED', 'The application there is not in the list of allowed applications', { bundleId: stranger })
    if (p.expect && what !== 'up' && !media && (!typing || p.expect.x !== undefined)) await this.#sameLook(p.expect, spot)
    if (flight.stopped) throw flight.stopped
    const mods = modifierBits(p.modifiers)
    const at = { from: null, last: null }
    const mark = () => { const t = Date.now(); at.from ??= t; at.last = t }
    const acks = []
    try {
      if (what === 'move') await this.#glide(spot, p.durationMs ?? 0, mods, flight, acks, mark)
      else if (what === 'click') await this.#click(spot, p, mods, flight, acks, mark)
      else if (what === 'down') { this.#move(spot, mods, acks); await sleep(12); mark(); this.#press(spot, p.button ?? 'left', mods, 1, acks) }
      else if (what === 'up') { if (this.#held) this.#move(spot, mods, acks); mark(); this.#release(spot, mods, acks) }
      else if (what === 'drag') await this.#dragAlong(path, p, mods, flight, acks, mark)
      else if (what === 'scroll') { this.#move(spot, mods, acks); await sleep(10); mark(); acks.push(this.#page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: spot.x, y: spot.y, deltaX: p.dx ?? 0, deltaY: p.dy ?? 0, modifiers: mods, pointerType: 'mouse' })) }
      else if (media) { mark(); acks.push(this.#page.evaluate((k) => Desk.mediaKey(k), String(p.key).toLowerCase())) }
      else if (what === 'key') { mark(); await this.#key(p.key, p.modifiers, p.holdMs ?? 20, flight, acks) }
      else await this.#type(p.text, flight, acks, mark)
      await Promise.race([Promise.all(acks), sleep(1500)])
    } catch (err) { await this.#letGo(); throw err }
    return { ok: true, at: at.last ?? Date.now(), from: at.from ?? at.last, cursor: { ...this.cursor } }
  }

  /** 落点周围和那一张里还一样吗。指针自己不算。 */
  async #sameLook(expect, spot) {
    const refuse = (difference) => { throw refusal('LOOK_CHANGED', 'The screen around the target changed', { difference }) }
    await this.#startStream()
    const old = this.#frames.find((f) => f.seq === expect.seq)
    if (!old) refuse(1)
    this.#take()
    const now = this.#frames.at(-1)
    await Promise.all([old.looked, now.looked])
    if (old === now) return
    const k = now.width / SIZE.width
    const mask = (f) => [(f.pointer.x + POINTER.x) * k, (f.pointer.y + POINTER.y) * k, POINTER.w * k, POINTER.h * k]
    const difference = await this.#eye.differ(old.seq, now.seq, (expect.x ?? spot.x) * k, (expect.y ?? spot.y) * k, (expect.radius ?? 28) * k, [mask(old), mask(now)])
    if (difference === null || difference > (expect.tolerance ?? 0.25)) refuse(difference === null ? 1 : Number(difference.toFixed(3)))
  }

  #mouse(type, { x, y }, extra, acks) {
    const send = this.#page.send('Input.dispatchMouseEvent', { type, x, y, pointerType: 'mouse', ...extra })
    if (acks) acks.push(send); else return send
    send.catch(() => {})
  }

  #buttons() { return this.#held ? { left: 1, right: 2, middle: 4 }[this.#held.button] : 0 }

  #move(to, mods, acks) {
    this.cursor = { x: to.x, y: to.y }
    this.#mouse('mouseMoved', to, { button: this.#held?.button ?? 'none', buttons: this.#buttons(), modifiers: mods }, acks)
  }

  #press(at, button, mods, count, acks) {
    this.#held = { button, at: { ...at }, mods }
    this.#mouse('mousePressed', at, { button, buttons: this.#buttons(), clickCount: count, modifiers: mods }, acks)
    this.#held.count = count
  }

  #release(at, mods, acks) {
    const held = this.#held ?? { button: 'left', count: 1 }
    this.#held = null
    this.#mouse('mouseReleased', at, { button: held.button, buttons: 0, clickCount: held.count, modifiers: mods }, acks)
  }

  /** 走过去：起步和收尾都缓，约 120 赫兹。 */
  async #glide(to, ms, mods, flight, acks, mark) {
    const from = { ...this.cursor }, t0 = performance.now()
    for (let t = 0; ms > 0 && (t = performance.now() - t0) < ms;) {
      if (flight.stopped) throw flight.stopped
      const u = t / ms, e = u * u * (3 - 2 * u)
      this.#move({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }, mods, acks)
      await sleep(8)
    }
    mark(); this.#move(to, mods, acks)
  }

  async #click(spot, p, mods, flight, acks, mark) {
    const button = p.button ?? 'left', count = clamp(p.count ?? 1, 1, 3)
    this.#move(spot, mods, acks); await sleep(12)
    for (let i = 1; i <= count; i++) {
      if (flight.stopped) throw flight.stopped
      mark(); this.#press(spot, button, mods, i, acks); await sleep(p.holdMs ?? 22)
      mark(); this.#release(spot, mods, acks)
      if (i < count) await sleep(45)
    }
  }

  async #dragAlong(path, p, mods, flight, acks, mark) {
    const pts = path.map(([x, y]) => ({ x, y }))
    const legs = pts.slice(1).map((q, i) => Math.hypot(q.x - pts[i].x, q.y - pts[i].y))
    const total = legs.reduce((a, b) => a + b, 0) || 1
    const ms = p.durationMs ?? 160, corner = p.cornerMs ?? 0
    /** 在这个折点上拐了弯（25° 以上），和真驱动一样。 */
    const turns = (i) => { const [a, b, c] = pts.slice(i - 1, i + 2); return ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) < Math.cos((25 * Math.PI) / 180) * legs[i - 1] * legs[i] }
    this.#move(pts[0], mods, acks); await sleep(12)
    mark(); this.#press(pts[0], p.button ?? 'left', mods, 1, acks); await sleep(p.holdMs ?? 25)
    let t0 = performance.now()
    let done = 0 // 已经走过的整段
    for (;;) {
      if (flight.stopped) throw flight.stopped
      const go = Math.min(1, (performance.now() - t0) / ms) * total
      let gone = 0, leg = 0
      while (leg < legs.length - 1 && gone + legs[leg] <= go) gone += legs[leg++]
      if (done < leg) { // 折点一个不漏；写了要停的，拐弯处停一下，停的工夫不算在走的里面
        const at = performance.now()
        this.#move(pts[++done], mods, acks)
        if (corner && turns(done)) { await sleep(corner); t0 += performance.now() - at }
        continue
      }
      const u = legs[leg] ? Math.min(1, (go - gone) / legs[leg]) : 1
      mark(); this.#move({ x: pts[leg].x + (pts[leg + 1].x - pts[leg].x) * u, y: pts[leg].y + (pts[leg + 1].y - pts[leg].y) * u }, mods, acks)
      if (go >= total) break
      await sleep(8)
    }
    await sleep(Math.max(15, corner))
    mark(); this.#release(pts.at(-1), mods, acks)
  }

  async #key(key, modifiers, holdMs, flight, acks) {
    const down = keyEvent(key, modifiers)
    this.#keysHeld.push(down.up)
    acks.push(this.#page.send('Input.dispatchKeyEvent', down.down))
    await sleep(holdMs)
    this.#keysHeld = this.#keysHeld.filter((k) => k !== down.up)
    acks.push(this.#page.send('Input.dispatchKeyEvent', down.up))
    if (flight.stopped) throw flight.stopped
  }

  /** 每段最多 16 个 UTF-16 单位，不切断代理对和组合字符；换行、制表发按键。焦点不在输入框里的，一个字一下按键。 */
  async #type(text, flight, acks, mark) {
    for (const part of String(text).replace(/\r\n?/g, '\n').split(/(\n|\t)/)) {
      if (!part) continue
      const field = await this.#page.evaluate(() => AX.typing())
      if (!field && part !== '\n' && part !== '\t') {
        for (const { segment } of new Intl.Segmenter('zh').segment(part)) {
          if (flight.stopped) throw flight.stopped
          mark(); acks.push(this.#page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: segment, text: segment, unmodifiedText: segment }), this.#page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: segment })); await sleep(8)
        }
        continue
      }
      if (part === '\n' || part === '\t') { if (flight.stopped) throw flight.stopped; mark(); await this.#key(part === '\n' ? 'return' : 'tab', [], 8, flight, acks); await sleep(8); continue }
      let chunk = ''
      const flush = async () => { if (!chunk) return; if (flight.stopped) throw flight.stopped; mark(); acks.push(this.#page.send('Input.insertText', { text: chunk })); chunk = ''; await sleep(8) }
      for (const { segment } of new Intl.Segmenter('zh').segment(part)) { if (chunk.length + segment.length > 16) await flush(); chunk += segment }
      await flush()
    }
  }

  /** 松开所有按着的：鼠标键先回到按下点再松。返回松开了什么。 */
  async #letGo() {
    const released = []
    if (this.#held) { const { at, button, mods } = this.#held; this.#move(at, mods); this.#release(at, mods); released.push({ kind: 'mouse', button }) }
    for (const up of this.#keysHeld.splice(0).reverse()) { await this.#page.send('Input.dispatchKeyEvent', up).catch(() => {}); released.push({ kind: 'key', key: up.key }) }
    return released
  }

  async #openForward({ app = null, url = null, onlyBundleIds = null }, flight) {
    const out = await this.#page.evaluate(async (name, url, only) => {
      if (Desk.sys.locked) return { locked: true }
      const hit = name ? Desk.findApp(name) : { app: Desk.appBy('browser') }
      if (!hit.app) return { near: hit.near ?? [] }
      if (only && !only.includes(hit.app.id)) return { refused: hit.app.id, name: hit.app.name }
      Desk.closeMenus(); Desk.onDesktop = false
      const launched = !hit.app.running
      const opening = url ? Desk.openURL(url, hit.app) : Desk.launch(hit.app)
      await Promise.race([opening, new Promise((r) => setTimeout(r, 2500))])
      return { pid: hit.app.pid, bundleId: hit.app.id, name: hit.app.name, launched, front: Desk.frontApp === hit.app && Boolean(Desk.front()) }
    }, app, url, Array.isArray(onlyBundleIds) ? onlyBundleIds : null)
    if (flight.stopped) throw flight.stopped
    if (out.refused) throw refusal('APP_NOT_ALLOWED', `${out.name} is not in onlyBundleIds; nothing was opened`, { bundleId: out.refused })
    if (out.locked) throw new NativeError('SESSION_LOCKED', 'The screen is locked')
    if (out.near) throw refusal('APP_NOT_FOUND', `No application is called “${app}”`, { candidates: out.near })
    return out
  }

  // ───────────────────────── 停、关、假装用户

  async stop({ scope = 'connection' } = {}) {
    const started = performance.now()
    if (!this.#page) return { connected: false, scope, cancelled: [], released: [], inputQuiet: true, failures: [], timing: {}, roundTripMs: 0 }
    this.#generation++
    const cancelled = [...this.#inflight.values()].map((f) => { f.cancel(new NativeError('NATIVE_STOPPED', 'Stopped out of band')); return f.id })
    const released = await this.#letGo()
    return { connected: true, id: `stop-${this.#generation}`, scope, cancelled, released, inputQuiet: true, failures: [], timing: {}, connections: 1, roundTripMs: performance.now() - started }
  }

  async close() {
    if (this.#closed) return
    this.#closed = true
    clearTimeout(this.#idleTimer); clearTimeout(this.#pendingTimer)
    for (const f of this.#inflight.values()) f.cancel(new NativeError('NATIVE_CLOSED', 'Native client is disposed'))
    await this.#opening?.catch(() => {})
    if (this.#ownBrowser) await this.#browser?.close()
    else { await this.#page?.close(); await this.#eye?.close() }
  }

  /** 给 Desk 用的后门。 */
  _user = {
    /** 用户自己动了键鼠：移动 300 毫秒内累计 24 点以上才算，每 200 毫秒最多报一条。 */
    event: (kind, travel = 0) => {
      const now = Date.now()
      if (kind === 'move') { this.#userTravel = [...this.#userTravel.filter((t) => now - t.at < 300), { at: now, travel }]; if (this.#userTravel.reduce((a, t) => a + t.travel, 0) <= 24) return }
      if (!this.#watching || now - this.#lastUserEvent < 200) return
      this.#lastUserEvent = now
      this.#emit({ type: 'event', event: 'user.input', kind, at: now })
    },
    holds: (on) => { this.#userHolds = on },
    deny: (what, on) => { if (on) this.#denied.add(what); else this.#denied.delete(what) },
    esc: () => this.stop().then(() => this.#emit({ type: 'event', event: 'stop', source: 'esc', at: Date.now() })),
    mouse: (type, at, extra) => { this.cursor = { x: at.x, y: at.y }; return this.#mouse(type, at, extra) },
  }
}

/** 测试用的口子：直接动桌面、假装用户、查状态。会话拿不到它。 */
class Desk {
  #native
  constructor(native) { this.#native = native }
  /** 在桌面页里跑一个函数，拿回结果。页面里的全局是 Desk、AX。 */
  evaluate(fn, ...args) { return this.#native.page.evaluate(fn, ...args) }
  /** 每个应用的状态、窗口、做过什么（log）。判对错看它，不看模型怎么说。 */
  state() { return this.evaluate(() => Desk.state()) }
  /** 不走启动动画，直接打开一个应用的窗口。 */
  open(key, args = {}) { return this.evaluate((k, a) => { const app = Desk.appBy(k); Desk.onDesktop = false; const w = Desk.openWindow(app, a); w.el.classList.remove('opening'); return w.id }, key, args) }
  /** 用户自己晃了晃鼠标。 */
  async userMoves({ dx = 60, dy = 20 } = {}) {
    const n = this.#native
    for (let i = 0; i < 4; i++) { const at = { x: clamp(n.cursor.x + dx / 4, 0, SIZE.width - 1), y: clamp(n.cursor.y + dy / 4, 0, SIZE.height - 1) }; await n._user.mouse('mouseMoved', at, { button: 'none', buttons: 0 }); n._user.event('move', Math.hypot(dx, dy) / 4) }
  }
  /** 用户自己点了一下。 */
  async userClicks(x, y) { const n = this.#native, at = { x, y }; await n._user.mouse('mouseMoved', at, { button: 'none', buttons: 0 }); await n._user.mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount: 1 }); await n._user.mouse('mouseReleased', at, { button: 'left', buttons: 0, clickCount: 1 }); n._user.event('click') }
  userTypes() { this.#native._user.event('key') }
  userScrolls() { this.#native._user.event('scroll') }
  /** 用户按着鼠标键不放。 */
  userHolds(on = true) { this.#native._user.holds(on) }
  /** 连按两次 Esc。 */
  doubleEsc() { return this.#native._user.esc() }
  lock() { return this.evaluate(() => Desk.lock(true)) }
  unlock() { return this.evaluate(() => Desk.lock(false)) }
  /** 收回一项系统权限：'screen' | 'accessibility'。 */
  deny(what, on = true) { this.#native._user.deny(what, on) }
}
