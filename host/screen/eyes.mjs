/**
 * 看一眼：整块屏的画面，加上最前面那个窗口里的控件（docs/dev/screen.md 第 2 节的 lookScreen、frontElements）。
 *
 * 画面 25 毫秒以内就有，控件在网页和 Electron 应用里要一两百毫秒。所以两样同时要；屏幕没怎么变时，控件用上一次读到的。
 * 控件要是画面还在变的时候读的，就等画面停了再读一次：清单和图对不上，模型会点错。
 *
 * 控件读不到的地方（画布、游戏、有的网页）还有画面本身：整块屏上的字，看一眼的同时就开始认（text），模型写完要点什么时多半
 * 已经认好了；没有字的图形，要点到它附近时现找（shapes）。真机上试的那次，167 眼里有 102 眼控件里几乎没有字（2026-12-24）。
 */

/** 变得比这还少（闪动的光标、时钟），当成没变：上次读的控件还能用。 */
export const SAME = 0.002
/** 控件最多等这么久。等满了先用读到的，没读到的模型看图写位置。 */
const CONTROLS_MS = 250
/** 做完一步网页还在加载：最多再等它这么久，隔一会儿看一次。看着一片空白去问模型，要多花一次来回。 */
const LOAD_MS = 1800
const LOAD_POLL_MS = 90
/** 控件的值和状态，写成一串好比较。 */
export const signsOf = (look) => look.controls.elements.map((e) => [e.role, e.label, e.value, e.checked, e.selected, e.focused].join('|')).join('\n')
const EMPTY = Object.freeze({ elements: Object.freeze([]), texts: Object.freeze([]), truncated: true })
/** 整块屏上的字最多认这么久；没认完的先用认出来的。 */
const TEXT_MS = 900
/** 这么大以内的框（点），当成一样东西：点它的正中间。再大的多半是装东西的。 */
const TILE = 72
const NO_TEXT = Object.freeze({ lines: Object.freeze([]), complete: false })

/**
 * @typedef {Object} Look
 * @property {number} seq
 * @property {number} at                     采到的时刻
 * @property {boolean} fresh
 * @property {boolean} quiet
 * @property {{id, x, y, width, height, scale}} display
 * @property {Object[]} displays
 * @property {{data:string, width:number, height:number, mime:string}} picture
 * @property {{share:number, box:number[]}|null} changed
 * @property {Object[]} trail
 * @property {{x:number, y:number}} cursor
 * @property {Object|null} front
 * @property {Object[]} windows
 * @property {{elements:Object[], texts:Object[], truncated:boolean, loading?:boolean}} controls    位置都是全局屏幕点；loading：网页还没出来
 * @property {Object} [zoomed]
 */

export class Eyes {
  #native
  #maxLongSide
  #exclude
  #shellWindows = []
  #controls = null // { seq, windowId, data }
  #texts = new Map() // 哪一眼 → 认出来的字（还在认的是 Promise）
  #display = 'front'
  #now

  /**
   * @param {Object} deps
   * @param {{request: Function}} deps.native
   * @param {number} [deps.maxLongSide]     给模型的整屏图最长边。再大没有用：DeepSeek 的文档说，面积超过 1300×1300 上下就会被缩小；
   *                                        OpenAI 的说 1440×900、1600×900 效果好
   * @param {string[]} [deps.excludeBundleIds]   不进画面的应用（密码管理器）
   */
  constructor({ native, maxLongSide = 1600, excludeBundleIds = [], now = Date.now }) {
    this.#native = native
    this.#maxLongSide = maxLongSide
    this.#exclude = excludeBundleIds
    this.#now = now
  }

  /** 看哪块屏：编号；null 是跟着最前面那个窗口。 */
  set display(id) { this.#display = id ?? 'front' }

  /** 外壳自己的窗口，不进画面。 */
  set shellWindows(ids) { this.#shellWindows = (ids ?? []).map(Number).filter(Number.isFinite) }

  /** 他刚开口：先把采集开起来，把控件读好，等他说完就能马上问。 */
  async warm() {
    try { await this.look({ picture: false }) } catch {}
  }

  /**
   * @param {Object} [o]
   * @param {number} [o.after]        要这一刻之后的样子（刚做完一个动作）
   * @param {number} [o.quietMs]      再等画面停这么久
   * @param {number} [o.timeoutMs]
   * @param {number} [o.since]        和哪一张比
   * @param {number} [o.trail]        中间怎么动的，最多带几张小图
   * @param {boolean} [o.reread]      控件一定重读（刚打过字：画面只变了一点，值已经不一样了）
   * @param {number[]} [o.zoom]       再要一张这一块的清楚的图，全局屏幕点 [x, y, w, h]
   * @param {boolean} [o.picture]     false：不要图，只准备着
   * @returns {Promise<Look>}
   */
  async look({ after, quietMs, timeoutMs, since, trail = 0, reread = false, zoom = null, picture = true, signal } = {}) {
    const known = this.#controls
    let look = await this.#once({ after, quietMs, timeoutMs, since, trail, reread, picture, signal }, known)
    for (const until = this.#now() + LOAD_MS; after && look.controls.loading && this.#now() < until && !signal?.aborted;) {
      await pause(LOAD_POLL_MS, signal)
      look = await this.#once({ after, quietMs: 80, timeoutMs: 250, since: since ?? known?.seq, trail, reread: true, picture, signal }, known)
    }
    if (look.picture) void this.text(look)
    const zoomed = zoom ? await this.#zoom(zoom, look, signal) : null
    return zoomed ? { ...look, zoomed } : look
  }

  async #once({ after, quietMs, timeoutMs, since, trail, reread, picture, signal }, known) {
    const began = this.#now()
    // 刚动过手的：画面一变就去读控件，和“等画面停”同时进行；读的时候画面又变了，才要再读一次
    if (after) await this.#screen({ image: false, after, timeoutMs: timeoutMs ?? 0 }, signal)
    let startedAt = this.#now()
    let reading = this.#read({ signal })
    reading.catch(() => {})
    const seen = await this.#screen({
      image: picture ? { maxLongSide: this.#maxLongSide, quality: 0.6 } : false,
      ...(after ? { after } : {}), ...(quietMs ? { quietMs } : {}), ...(timeoutMs ? { timeoutMs: Math.max(0, timeoutMs - (this.#now() - began)) } : {}),
      ...(since ?? known?.seq ? { since: since ?? known.seq } : {}),
      ...(trail ? { trail: { max: trail, maxLongSide: 640, quality: 0.5 } } : {}),
    }, signal)
    // 刚动过手的，变了一点点也要重读：勾上一个框，整块屏上只差那么一小格
    const same = !reread && known && seen.changed && seen.changed.share <= (after ? 0 : SAME) && (since ?? known.seq) === known.seq && String(seen.front?.windowId) === known.windowId
    let controls
    if (same) controls = known.data
    else {
      if (seen.at > startedAt) { startedAt = this.#now(); reading = this.#read({ signal }) }
      controls = await reading
    }
    this.#controls = { seq: seen.seq, windowId: String(seen.front?.windowId), data: controls }
    const { image, ...rest } = seen
    return { ...rest, picture: image ? { mime: 'image/jpeg', ...image } : null, trail: seen.trail ?? [], windows: seen.windows ?? [], controls: seen.displays?.length > 1 ? onDisplay(controls, seen.display) : controls }
  }

  /**
   * 等画面变：变够了（share）就回来，等满了也回来。
   * @returns {Promise<number|null>} 变了的那一刻；没变是 null
   */
  async waitChange({ since, ms, share = 0.01, enough = (changed) => changed.share >= share, signal }) {
    const until = this.#now() + ms
    // 先看手头这一张：模型想的那半秒里可能已经变过了，从现在起画面不再动，光等新的一张就等不到
    let after = null
    for (;;) {
      const left = until - this.#now()
      if (left <= 0 || signal?.aborted) return null
      const seen = await this.#screen({ image: false, since, ...(after === null ? {} : { after, timeoutMs: Math.min(left, 5000) }) }, signal)
      if (!seen.changed || enough(seen.changed, seen.display)) return seen.at
      after = Math.max(seen.at, after ?? this.#now()) + 1
      // 一直有小动静（光标在闪）时，不要一帧一帧地问
      await pause(40, signal)
    }
  }

  /** 只等，不要图也不读控件：等 after 之后画面有反应，再停 quietMs。@returns {Promise<Object|null>} */
  async settle({ after, quietMs, timeoutMs, since, signal }) {
    try { return await this.#screen({ image: false, after, ...(quietMs ? { quietMs } : {}), timeoutMs, ...(since ? { since } : {}) }, signal) } catch (err) { if (signal?.aborted) return null; throw err }
  }

  /**
   * 这一眼里认得出的字，整块屏的。给模型看的那几眼，看的时候就开始认了。从不抛错：不会认、没认成的是空的。
   * @param {Look} look
   * @returns {Promise<{lines:import('./match.mjs').Thing[], complete:boolean}>}   complete：整块屏都认完了，没有的就是没有
   */
  text(look) {
    let got = this.#texts.get(look.seq)
    if (!got) {
      got = this.read(look.display)
      this.#texts.set(look.seq, got)
      for (const seq of this.#texts.keys()) { if (this.#texts.size <= 4) break; this.#texts.delete(seq) }
    }
    return got
  }

  /** 现在这一刻屏幕上认得出的字，不管模型看的是哪一眼：边拖边看旁边的数。从不抛错。 */
  read(display, signal) {
    return this.#native.request('screenText', { display: display.id, timeoutMs: TEXT_MS }, { signal, timeoutMs: TEXT_MS + 2000 })
      .then(({ lines, complete }) => ({ lines: (lines ?? []).map(({ text, bounds, words }) => ({ text, bounds, ocr: true, ...(words?.length > 1 ? { words } : {}) })), complete: Boolean(complete) }))
      .catch(() => NO_TEXT)
  }

  /** 这一点附近没有字的图形（图标、勾选框、色块），最像的在前。不会找的是空的。 */
  async shapes([x, y], radius, signal) {
    try {
      const { shapes } = await this.#native.request('shapesAt', { x, y, radius: Math.max(8, Math.min(200, radius)), timeoutMs: 80 }, { signal, timeoutMs: 1000 }) // 驱动最小收 8；再近的由找的人自己筛
      const near = (shapes ?? []).sort((a, b) => a.distance - b.distance)
      // 图标、勾选框是一个图形；大一点的色块、磁贴只看得出一个框，点落在里面的才算
      return [...near.filter((s) => s.kind === 'glyph'), ...near.filter((s) => s.kind === 'box' && s.distance === 0 && s.bounds[2] <= TILE && s.bounds[3] <= TILE).sort((a, b) => a.bounds[2] * a.bounds[3] - b.bounds[2] * b.bounds[3])]
    } catch { return [] }
  }

  /** 屏幕上这一点是什么。 */
  async at(x, y, signal) {
    try { return await this.#native.request('elementAt', { x, y, timeoutMs: 80 }, { signal, timeoutMs: 500 }) } catch { return null }
  }

  async #screen(params, signal) {
    const display = this.#display
    try {
      return await this.#native.request('lookScreen', {
        display,
        ...(this.#shellWindows.length ? { excludeWindowIds: this.#shellWindows } : {}),
        ...(this.#exclude.length ? { excludeBundleIds: this.#exclude } : {}),
        ...params,
      }, { signal, timeoutMs: (params.timeoutMs ?? 0) + 5000 })
    } catch (err) {
      if (display === 'front' || err?.code !== 'DISPLAY_UNAVAILABLE') throw err
      this.#display = 'front' // 那块屏拔掉了
      return this.#screen(params, signal)
    }
  }

  async #read({ signal }) {
    try {
      const got = await this.#native.request('frontElements', { maxElements: 250, maxTexts: 120, timeoutMs: CONTROLS_MS, ...(this.#exclude.length ? { excludeBundleIds: this.#exclude } : {}) }, { signal, timeoutMs: CONTROLS_MS + 2000 })
      return { elements: (got.elements ?? []).map((e) => ({ ...e, id: String(e.id) })), texts: got.texts ?? [], truncated: Boolean(got.truncated), loading: Boolean(got.loading), windowId: got.windowId ?? null }
    } catch (err) {
      if (signal?.aborted) throw err
      return EMPTY // 读不到控件不耽误做事：看图也行
    }
  }

  #zoom(rect, seen, signal) { return this.crop(rect, signal, { maxLongSide: this.#maxLongSide, quality: 0.75 }) }

  /** 现在屏幕上这一块（全局屏幕点）的图；拿不到是 null。 */
  async crop([x, y, w, h], signal, { maxLongSide = 1280, quality = 0.6 } = {}) {
    try {
      const got = await this.#screen({ image: { region: [x, y, w, h], maxLongSide, quality } }, signal)
      return got.image ? { mime: 'image/jpeg', ...got.image } : null
    } catch { return null }
  }
}

/** 只留这块屏上的：最前面的窗口可能在别的屏上，也可能跨着两块。 */
function onDisplay(controls, { x, y, width, height }) {
  const here = ({ bounds: [a, b, w, h] }) => a + w / 2 >= x && a + w / 2 < x + width && b + h / 2 >= y && b + h / 2 < y + height
  return { ...controls, elements: controls.elements.filter(here), texts: controls.texts.filter(here) }
}

/** 等一会儿；中止了就马上回来，不抛错。 */
export function pause(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted || !(ms > 0)) return resolve()
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}
