/**
 * 调滑块、旋钮、能拖着改的数，不碰键鼠的那一半：要调到多少、该拖到哪一点。动手的在 hands.mjs 的 #slide、#dial。
 *
 * 读得到控件的滑块，知道从多少到多少，按比例就能算出落点。画出来的读不到，只看得见旁边有个数，人是这么调的：按住，挪一点，看哪个数
 * 跟着变，照它变的快慢挪过去，到了就松手。算这个的是三样：一行字里有哪些数、哪个数跟着变了、下一步该挪到哪儿。
 */
import { gap } from './match.mjs'

/** 值就是一个数（可以带单位）：30、30%、1.5x、2:30。“1 月 9 日”“第 3 项”不是。 */
export const isAmount = (value) => /^\s*[^\d\s-]?-?\d[\d,.:]*\s*[%％°]?[\p{L}]{0,2}\s*$/u.test(String(value ?? ''))

// ───────────── 读得到控件的滑块 ─────────────

/** 滑块从多少到多少。驱动没给的猜：现在是零点几的就是 0 到 1，不然当成 0 到 100。 */
export function rangeOf({ min, max, value }, want) {
  if (Number.isFinite(min) && Number.isFinite(max) && max > min) return [min, max]
  const now = Number.parseFloat(value)
  return (now > 0 && now < 1) || (want <= 1 && now <= 1) ? [0, 1] : [0, 100]
}
/** 要调到多少。“1:30”是一分半，进度条都按秒算。 */
export function numberIn(text) {
  const s = String(text ?? '').normalize('NFKC').trim()
  const [, a, b, c] = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s) ?? []
  if (a === undefined) return Number.parseFloat(s)
  return c === undefined ? a * 60 + Number(b) : a * 3600 + b * 60 + Number(c)
}
/** 差这么一点就算到了：大半个点的宽度。 */
export const slack = ({ bounds: [, , w, h] }, min, max) => ((max - min) / Math.max(20, Math.max(w, h) - 16)) * 0.6
/** 滑块上占几成的那一点：圆钮有半径，两头各空出来一点；竖着的上面大。 */
export function onTrack([x, y, w, h], part) {
  const flat = w >= h
  const edge = Math.min(10, (flat ? h : w) / 2)
  return flat ? [x + edge + part * (w - 2 * edge), y + h / 2] : [x + w / 2, y + h - edge - part * (h - 2 * edge)]
}
/** 要拖到头的：再往外多拖一点，圆钮多大都到头。 */
export const pastEnd = ([, , w, h], [x, y], top) => (w >= h ? [x + (top ? 18 : -18), y] : [x, y + (top ? -18 : 18)])

// ───────────── 画出来的，看着旁边的数调 ─────────────

const NUMBER = /[-−–]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[-−–]?\d+(?::\d{2}){1,2}(?!\d)|[-−–]?\d+(?:\.\d+)?/g
/** 同一行字，两眼之间最多差这么远（点）。 */
const SAME_PLACE = 14

/**
 * 一段字里的数，从左到右。“1:30” 是 90；step 是它最小的一格：“62” 是 1，“0.5” 是 0.1。
 * @returns {{value:number, step:number}[]}
 */
export function amountsIn(text) {
  return [...String(text ?? '').matchAll(NUMBER)].map(([raw], i, all) => {
    // “3-5”“2026-12-25” 里的横线不是负号
    const minus = /^[-−–]/.test(raw) && !/\d$/.test(String(text).slice(0, all[i].index))
    const digits = raw.replace(/^[-−–]/, '').replaceAll(',', '')
    const size = digits.includes(':') ? digits.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : Number(digits)
    return { value: minus ? -size : size, step: 10 ** -(digits.split('.')[1]?.length ?? 0) }
  })
}

const edges = ([x, y, w, h]) => ({ left: x, mid: x + w / 2, right: x + w, y: y + h / 2 })
/** 两行字的位置差多远：左对齐、居中、右对齐的都算，数变长变短了，总有一边没动。 */
function shifted(a, b, [dx, dy] = [0, 0]) {
  const p = edges(a), q = edges(b)
  return Math.min(Math.abs(p.left + dx - q.left), Math.abs(p.mid + dx - q.mid), Math.abs(p.right + dx - q.right)) + Math.abs(p.y + dy - q.y)
}

/** 这一行在另一眼里是哪一行。shift：手挪了多少，跟着手走的气泡也算同一行。 */
function sameLine(line, lines, shift) {
  const [best] = lines.map((l) => ({ l, far: Math.min(shifted(l.bounds, line.bounds), shift ? shifted(l.bounds, line.bounds, shift) : Infinity) })).filter((c) => c.far <= SAME_PLACE).sort((a, b) => a.far - b.far)
  return best?.l ?? null
}

/**
 * 挪了一下之后，哪个数跟着变了。有好几个的，离手最近的那个。
 * @param {{text:string, bounds:number[]}[]} before
 * @param {{text:string, bounds:number[]}[]} after
 * @param {{near:[number, number], shift?:[number, number]}} o   near：手按在哪儿；shift：手挪了多少
 * @returns {{bounds:number[], k:number, was:number, now:number, step:number}|null}   k：是那一行里的第几个数
 */
export function changedAmount(before, after, { near, shift }) {
  const moved = []
  for (const line of after) {
    const now = amountsIn(line.text), old = amountsIn(now.length ? sameLine(line, before, shift)?.text : '')
    if (!now.length || now.length !== old.length) continue
    const k = now.findIndex((n, i) => n.value !== old[i].value)
    if (k >= 0) moved.push({ bounds: line.bounds, k, was: old[k].value, now: now[k].value, step: now[k].step, far: gap(line.bounds, near) })
  }
  const [one] = moved.sort((a, b) => a.far - b.far)
  if (!one) return null
  const { far: _, ...rest } = one
  return rest
}

/** 盯着的那个数现在是多少。没认出来是 null。 */
export function amountAt(lines, { bounds, k }, shift) {
  const line = sameLine({ bounds: shift ? [bounds[0] + shift[0], bounds[1] + shift[1], bounds[2], bounds[3]] : bounds }, lines) ?? sameLine({ bounds }, lines)
  const got = line ? amountsIn(line.text)[k] : null
  return got ? { ...got, bounds: line.bounds } : null
}

/**
 * 下一步挪到哪儿（离按下去的地方几个点）。两边都到过的，在中间按比例挑；只到过一边的，照变的快慢接着往那边挪。
 * @param {Map<number, number>} seen    挪到过哪儿 → 那儿的数是多少，至少两处
 * @param {number} want
 * @param {[number, number]} limits     最远能挪到哪儿
 * @param {number} [turn]               第几次了：每三次对半分一次，变得忽快忽慢的也收得拢
 * @returns {number|null}   null：再挪也不会更近了（一个点就跨过去了，或者已经到头）
 */
export function nextStop(seen, want, [least, most], turn = 0) {
  const stops = [...seen].map(([p, v]) => ({ p, v })).sort((a, b) => a.p - b.p)
  const [first, last] = [stops[0], stops.at(-1)]
  const up = Math.sign(last.v - first.v)
  if (!up) return null
  const lo = stops.filter((s) => (s.v - want) * up < 0).at(-1), hi = stops.find((s) => (s.v - want) * up > 0)
  if (lo && hi) {
    if (hi.p - lo.p <= 1) return null
    const share = turn % 3 === 2 ? 0.5 : (want - lo.v) / (hi.v - lo.v)
    return Math.min(hi.p - 1, Math.max(lo.p + 1, Math.round(lo.p + share * (hi.p - lo.p))))
  }
  const way = lo ? 1 : -1, edge = lo ?? hi
  // 又挪了一截，数却没有再变：到头了
  const flat = stops.filter((s) => s.v === edge.v)
  if (flat.length > 1 && Math.abs(flat.at(-1).p - flat[0].p) >= 8) return null
  const slope = Math.abs((last.v - first.v) / (last.p - first.p))
  const p = Math.min(most, Math.max(least, Math.round(edge.p + way * Math.max(1, Math.abs(want - edge.v) / slope))))
  return seen.has(p) ? null : p
}

/** 到过的地方里，数最接近的是哪一处。 */
export const closestStop = (seen, want) => [...seen].sort(([, a], [, b]) => Math.abs(a - want) - Math.abs(b - want))[0]
