/**
 * 屏幕上的字幕和画：说一句、圈出来、划线、画箭头、贴标签、沿着路画过去，再擦掉。
 * 东西在哪儿由 hands.mjs 找；这里管画成什么样、什么时候画，记着屏幕上现在画着哪些。
 */
import { modelSpace, pictureMap } from '../models/dialects/screen.mjs'
import { around, boxOf } from './aim.mjs'
import { pause } from './eyes.mjs'

export class Ink {
  #shell; #eyes; #space; #now; #findRoute; #aim; #room; #waits
  #inks = new Map(); #seq = 0 // 画着的：编号 → 画的是什么
  #captionUntil = 0 // 上一句字幕留到什么时候
  #drawing = null // 还在找的路线
  #doubted = null // 起点像是鼠标的位置，退回去过一次的那一行

  /**
   * @param {Object} deps
   * @param {{send:(msg:Object)=>void}} deps.shell
   * @param {import('./eyes.mjs').Eyes} deps.eyes
   * @param {string} deps.space            模型写位置用的约定
   * @param {()=>number} deps.now
   * @param {Function|null} deps.route     在地图上找路（models/screen.mjs 的 route）
   * @param {Function} deps.aim            (target, look) → 它在哪儿（aim.mjs 的 aim）
   * @param {Function} deps.room           (target, look) → {aimed, rects}：要画的地方，跨了行的一行一块
   * @param {()=>AbortSignal|null} deps.waits   等字幕读完、等找路的时候，停不停听谁的
   */
  constructor({ shell, eyes, space, now, route, aim, room, waits }) {
    this.#shell = shell
    this.#eyes = eyes
    this.#space = space
    this.#now = now
    this.#findRoute = route
    this.#aim = aim
    this.#room = room
    this.#waits = waits
  }

  /** 屏幕上画着的，告诉模型用（外壳自己的窗口不进画面）。 */
  get shown() { return [...this.#inks.values()] }

  /** 换了一件事、停过手。 */
  fresh() { this.#doubted = null }

  async _say(command) {
    await this.#read()
    this.#shell.send({ type: 'caption', text: command.text, final: true })
    this.#captionUntil = this.#now() + Math.min(6000, Math.max(1000, 600 + [...command.text].length * 60))
    return { ok: true, said: command.text }
  }

  async _ink(command, look) {
    const { shape, text } = command
    const map = pictureMap(look.display, look.picture)
    const space = modelSpace(this.#space, look.picture)
    let where
    let about
    if (shape === 'path') {
      where = { points: command.points.map((p) => { const [x, y] = map.toScreen(...space.in(...p)); return { x, y } }) }
      about = '一条线'
    } else if (shape === 'arrow') {
      const ends = command.path.map((t) => this.#aim(t, look))
      const lost = ends.find((e) => !e.ok)
      if (lost) return { ok: false, note: lost.why, then: 'look' }
      where = { points: arrowEnds(ends).map(([x, y]) => ({ x, y })) }
      about = `指着“${ends[1].name || text || ''}”的箭头`
    } else {
      const { aimed, rects } = await this.#room(command.target, look)
      if (!aimed.ok) return { ok: false, note: aimed.why, then: 'look' }
      // 跨行的：线和荧光一行一段，圈和框包在一起
      where = (shape === 'underline' || shape === 'mark' ? rects : [around(rects)]).map(([x, y, w, h]) => ({ rect: { x, y, w, h } }))
      about = `“${aimed.name || text || ''}”上的${{ circle: '圈', underline: '线', mark: '荧光', box: '框' }[shape]}`
    }
    await this.#read()
    const parts = Array.isArray(where) ? where : [where]
    parts.forEach((part, i) => {
      const id = `ink${++this.#seq}`
      this.#shell.send({ type: 'ink', id, shape, ...part, ...(text && i === parts.length - 1 ? { text } : {}), ttlMs: 0 })
      this.#inks.set(id, about)
    })
    return { ok: true, drew: true }
  }

  /** 路线要另外问一次，要好几秒：先接着做后面的（圈出来、写字幕），找到了再补上。 */
  async _route(command, look) {
    const ends = command.path.map((t) => this.#aim(t, look))
    const lost = ends.find((e) => !e.ok)
    if (lost) return { ok: false, note: lost.why, then: 'look' }
    // 他没说从哪儿出发，它就把我们告诉它的鼠标位置当成起点了
    const { cursor } = look
    if (cursor && !ends[0].item && Math.hypot(cursor.x - ends[0].point[0], cursor.y - ends[0].point[1]) < 3 && this.#doubted !== command.line) {
      this.#doubted = command.line
      return { ok: false, note: '起点写的是鼠标停着的地方，没有画。他没说从哪儿出发的，起点是地图上表示他在哪儿的那个点，在图上找到它再写', then: 'look' }
    }
    this.#shell.send({ type: 'step', title: ends[1].name ? `正在查找去“${ends[1].name}”的路线` : '正在查找路线' })
    this.#drawing = this.#trace(command, ends, look, this.#waits()).catch(() => ({ line: command.line, ok: false, note: '没画出来' }))
    return { ok: true, drew: true }
  }

  async #trace(command, ends, look, signal) {
    const box = mapRoom(look, ends.map((e) => e.point))
    const picture = this.#findRoute ? await this.#eyes.crop(box, signal) : null
    const inside = ([x, y]) => [((x - box[0]) * picture.width) / box[2], ((y - box[1]) * picture.height) / box[3]]
    const found = picture ? await this.#findRoute({ picture, from: { name: ends[0].name, at: inside(ends[0].point) }, to: { name: ends[1].name, at: inside(ends[1].point) }, signal }) : null
    if (signal?.aborted) return null
    const id = `ink${++this.#seq}`
    const [a, b] = [ends[0].name || '起点', ends[1].name || '终点']
    if (!found) {
      this.#shell.send({ type: 'ink', id, shape: 'arrow', points: arrowEnds(ends).map(([x, y]) => ({ x, y })), ttlMs: 0 })
      this.#inks.set(id, `从“${a}”指向“${b}”的箭头`)
      const said = '无法识别路线，仅标出方向'
      await this._say({ text: said })
      return { line: command.line, ok: true, note: '没看清沿着路怎么走，只画了一个指过去的箭头', said }
    }
    const points = found.points.map(([x, y]) => [box[0] + (x * box[2]) / picture.width, box[1] + (y * box[3]) / picture.height])
    this.#shell.send({ type: 'ink', id, shape: 'path', points: alongRoads(points).map(([x, y]) => ({ x, y })), ttlMs: 0 })
    this.#inks.set(id, `从“${a}”到“${b}”的路线`)
    if (found.how) await this._say({ text: found.how })
    return { line: command.line, ok: true, said: found.how }
  }

  /** 等还在画的画完。@returns {Promise<{line:string, ok:boolean, note?:string, said?:string}|null>} */
  async drawn() {
    const drawing = this.#drawing
    this.#drawing = null
    return drawing
  }

  async _label(command, look) {
    const aimed = this.#aim(command.target, look)
    if (!aimed.ok) return { ok: false, note: aimed.why, then: 'look' }
    await this.#read()
    const id = `ink${++this.#seq}`
    const small = aimed.rect && aimed.rect[3] < 120 ? aimed.rect : null
    this.#shell.send({ type: 'label', id, x: aimed.point[0], y: small ? small[1] : aimed.point[1], ...(small ? { rect: boxOf(small) } : {}), text: command.text, ttlMs: 0 })
    this.#inks.set(id, `“${command.text}”`)
    return { ok: true, drew: true }
  }

  async _clear() {
    this.clear()
    return { ok: true }
  }

  /** 擦掉画的。 */
  clear() {
    if (!this.#inks.size) return
    this.#inks.clear()
    this.#shell.send({ type: 'ink_clear' })
  }

  /** 新的一句话来了：不再等上一句字幕读完。 */
  skipReading() { this.#captionUntil = 0 }

  /** 上一句字幕给他留够读的时间，再换下一句、再画下一处。 */
  #read() { return pause(this.#captionUntil - this.#now(), this.#waits()) }
}

/** 找路时给看的那一块：最前面的窗口；两头有一头不在里面，就给整块屏。 */
function mapRoom(look, points) {
  const { front, display } = look
  const whole = [display.x, display.y, display.width, display.height]
  if (!front?.width) return whole
  const left = Math.max(front.x, display.x), top = Math.max(front.y, display.y)
  const box = [left, top, Math.min(front.x + front.width, display.x + display.width) - left, Math.min(front.y + front.height, display.y + display.height) - top]
  return points.every(([x, y]) => x >= box[0] && y >= box[1] && x <= box[0] + box[2] && y <= box[1] + box[3]) ? box : whole
}

/**
 * 一条路线：直的地方走直的，拐弯的地方磨圆一点。点给得密，外壳再怎么抹平也不会切到路外面去。
 * @param {[number, number][]} corners   起点、每个拐弯、终点
 */
function alongRoads(corners, { radius = 9, step = 7 } = {}) {
  const out = [corners[0]]
  const lineTo = (to) => {
    const from = out.at(-1)
    const n = Math.max(1, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / step))
    for (let i = 1; i <= n; i++) out.push([from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n])
  }
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, b, c] = [corners[i - 1], corners[i], corners[i + 1]]
    const toward = (p) => {
      const far = Math.hypot(p[0] - b[0], p[1] - b[1])
      const r = Math.min(radius, far / 2)
      return far ? [b[0] + ((p[0] - b[0]) * r) / far, b[1] + ((p[1] - b[1]) * r) / far] : b
    }
    const [into, away] = [toward(a), toward(c)]
    lineTo(into)
    for (const k of [0.25, 0.5, 0.75, 1]) out.push([0, 1].map((d) => (1 - k) ** 2 * into[d] + 2 * k * (1 - k) * b[d] + k ** 2 * away[d]))
  }
  if (corners.length > 1) lineTo(corners.at(-1))
  return out
}

/** 箭头不要盖住两头的东西：从边上出发，指到边上。 */
function arrowEnds([a, b]) {
  const edge = (from, to) => {
    if (!from.rect) return from.point
    const [x, y, w, h] = from.rect
    const [cx, cy] = [x + w / 2, y + h / 2]
    const [dx, dy] = [to.point[0] - cx, to.point[1] - cy]
    const k = Math.min(1, 1 / Math.max(Math.abs(dx) / (w / 2 + 6), Math.abs(dy) / (h / 2 + 6), 1e-6))
    return [cx + dx * k, cy + dy * k]
  }
  return [edge(a, b), edge(b, a)]
}
