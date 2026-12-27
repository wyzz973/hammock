/**
 * 模型写的目标 → 屏幕上的一点（或一块）。坐标都是全局屏幕点。
 *
 * 模型给的三样东西各有各的错法：编号会看串行，位置会写到隔壁去，名字会写成同音字或者少几个字。
 * 这里只用手边现成的控件清单，当场就有答案，并且说清楚凭据够不够（sure）。不够的，由 match.mjs 的 pin 接着找：
 * 认出来的字、旁边的图形、请看得准的那个再看一眼。
 */
import { holds, matchDescribe } from '../actions/targets.mjs'
import { modelSpace, pictureMap } from '../models/dialects/screen.mjs'
import { soundsLike } from '../core/pinyin.mjs'
import { arabic, joined, middle, pickThing, plain } from './match.mjs'

/** 写位置的模型看得多准，没量过的先当它这样。near：字的误差圈；snap：图形的误差圈；precise：它写的位置就算数。 */
export const EYE = Object.freeze({ near: 48, snap: 14, precise: false })
/** 比这小的控件一律点正中间：模型的位置差几个点就出去了。 */
const SMALL = [90, 48]

const inside = ([x, y, w, h], [px, py], by = 0) => px >= x - by && px < x + w + by && py >= y - by && py < y + h + by
const meet = ([x, y, w, h], [a, b, c, d]) => a < x + w && a + c > x && b < y + h && b + d > y
const holdsAll = ([x, y, w, h], [a, b, c, d]) => a >= x && b >= y && a + c <= x + w && b + d <= y + h

/** 压在最前面那个窗口上面的：系统弹窗、别的应用浮着的小窗。 */
function coversOf({ front, windows = [], systemDialogs = [] }) {
  const at = windows.findIndex((w) => String(w.windowId) === String(front?.windowId))
  return [...systemDialogs, ...windows.slice(0, Math.max(at, 0)).filter((w) => w.pid !== front.pid)].filter((w) => w.width).map((w) => [w.x, w.y, w.width, w.height])
}

/**
 * 点它的哪儿：正中间。正中间让别的窗口盖住了，就点露出来的最大那一块的正中间。
 * 整个都在一个窗口底下的不算盖住：它多半就是那个窗口里的（控制中心、通知）。
 */
export function openPoint(bounds, look) {
  const covers = coversOf(look).filter((c) => meet(c, bounds) && !holdsAll(c, bounds))
  if (!covers.some((c) => inside(c, middle(bounds)))) return middle(bounds)
  let open = [bounds]
  for (const c of covers) {
    open = open.flatMap((part) => {
      if (!meet(c, part)) return [part]
      const [x, y, w, h] = part, right = c[0] + c[2], below = c[1] + c[3]
      return [[x, y, c[0] - x, h], [right, y, x + w - right, h], [x, y, w, c[1] - y], [x, below, w, y + h - below]].filter(([, , a, b]) => a >= 8 && b >= 8)
    })
  }
  const [best] = open.sort((a, b) => b[2] * b[3] - a[2] * a[3])
  return middle(best ?? bounds)
}

/**
 * 这个控件（或这段字）叫不叫这个名字：写全了、写了一截、多写了几个字都算。
 * 长短差得太多的不算：一整篇文章里有“鸡蛋”两个字，它也不叫“鸡蛋”。tight：要在它上面画的，几乎一样长才算。
 */
export function named(item, name, tight = false) {
  const want = joined(name)
  if (!want) return false
  return [item.label, item.value, item.text].some((t) => {
    const has = joined(t)
    if (!has) return false
    if (has === want || plain(t) === plain(name)) return true
    const [short, long] = has.length < want.length ? [has, want] : [want, has]
    return short.length > 1 && long.length <= (tight ? short.length * 1.3 + 2 : short.length * 4 + 4) && holds(long, short)
  })
}

/** 能打字的地方：里面写着的字不是它的名字。 */
const BOXES = new Set(['AXTextArea', 'AXTextField', 'AXComboBox', 'AXSearchField'])
/** 控件自己叫什么；一片正文、只有图标的按钮、名字写在旁边的框，什么都没有。 */
const ownNames = (e) => [e.label, ...(BOXES.has(e.role) ? [] : [e.value, e.text])].map(plain).filter(Boolean)

/**
 * 这个名字只是它上面一长段字里的几个（正文里的一个词）：点它的正中间，点到的是别的字。出现了几处；不是这种情况是 0。
 * any：那段字不比它长多少的也算（框里就写着这几个字，要选中的就是它们）。
 */
export function insideText(item, name, any = false) {
  const want = joined(name)
  if (!item || !want || (item.role && !BOXES.has(item.role) && item.role !== 'AXStaticText') || plain(item.label) === plain(name)) return 0
  const text = [item.value, item.text].map(joined).find((t) => t.includes(want) && (any || t.length > want.length * 1.3 + 2))
  return text ? text.split(want).length - 1 : 0
}

/** 这一处的字在哪个输入框里：它自己就是，或者它是框里的一段（网页上的编辑器把字一段段列出来）。都不是，是 null。 */
export function textBox({ item, point }, name, look) {
  if (BOXES.has(item?.role)) return item
  const boxes = (look.controls?.elements ?? []).filter((e) => BOXES.has(e.role) && e.bounds && inside(e.bounds, point) && insideText(e, name, true))
  return boxes.sort((a, b) => a.bounds[2] * a.bounds[3] - b.bounds[2] * b.bounds[3])[0] ?? null
}

/** 三击会连行尾的换行一起选中。名字所在的这一行的字；它是最后一行（没有换行可丢），或者好几行都有这几个字、说不准是哪一行的，是 null。 */
export function lineOf(name, text) {
  const lines = String(text ?? '').split(/\r\n|[\n\r\u2028\u2029]/)
  const mine = lines.flatMap((line, i) => (joined(line).includes(joined(name)) ? [i] : []))
  return mine.length === 1 && mine[0] < lines.length - 1 ? lines[mine[0]] : null
}

/** 一个英文单词，前后没有别的字母、数字连着：双击正好选中它。中文双击选中的是系统分出来的词，“下午三点”只会选中半个。 */
export function oneWord(name, text) {
  const word = String(name ?? '').trim()
  return /^\p{Script=Latin}+$/u.test(word) && new RegExp(`(?<![\\p{L}\\p{N}_])${word}(?![\\p{L}\\p{N}_])`, 'iu').test(String(text ?? ''))
}

/** 一个给 matchDescribe 和闸门用的观察包：位置是全局屏幕点。 */
export function viewOf(look) {
  const { elements = [], texts = [] } = look.controls ?? {}
  return {
    id: `s_${look.seq}`, seq: look.seq, capturedAt: look.at, elements, texts, windows: [], selection: null, elementsText: '', truncated: Boolean(look.controls?.truncated),
    partial: true, // 只有露在外面的：滚出去的那些不在里面
    target: { appName: look.front?.name ?? null, bundleId: look.front?.bundleId ?? null, windowId: look.front ? String(look.front.windowId) : null, title: look.front?.title ?? null },
    focusedElementId: elements.find((e) => e.focused)?.id ?? null,
  }
}

/** 只凭名字找。返回控件或者一段字；没有、分不清是哪个，都是 null。 */
export function findByName(name, look) {
  const found = byName(name, look)
  if (found) return found
  // 他说的是“一月九号”，界面上写的是“1 月 9 日”；反过来也有
  const want = plain(arabic(name))
  if (!want) return null
  for (const list of [look.controls?.elements ?? [], look.controls?.texts ?? []]) {
    const same = list.filter((x) => x.bounds && plain(arabic(x.label || x.text || x.value)) === want)
    if (same.length) return same.length === 1 ? same[0] : null
  }
  return want === plain(name) ? null : byName(arabic(name), look)
}

function byName(name, look) {
  const found = matchDescribe(viewOf(look), name)
  if (found?.element?.bounds) return found.element
  const want = plain(name)
  if (!want || found?.candidates) return null
  const texts = (look.controls?.texts ?? []).filter((t) => plain(t.text) === want)
  if (texts.length === 1) return texts[0]
  const partly = (look.controls?.texts ?? []).filter((t) => want.length > 1 && holds(joined(t.text), joined(name)))
  return !texts.length && partly.length === 1 ? partly[0] : null
}

/**
 * @param {import('../models/dialects/screen.mjs').Target} target
 * @param {import('./eyes.mjs').Look} look       模型看到的那一眼
 * @param {{coordSpace?:string, tight?:boolean, near?:number}} [options]   tight：要在上面画，rect 得正好是这几个字；对不上时 rect 是 null。near：字的误差圈
 * @returns {{ok:true, sure:boolean, point:[number,number], rect:number[]|null, element:Object|null, item?:Object|null, name:string}
 *          | {ok:false, why:string, absent?:boolean, alike?:boolean}}    sure：清单里认准了；不是的话，point 只是照它写的位置
 *                                                        absent：只写了名字，现在还没看见，可以等它出现；alike：有听着差不多的，写在 why 里
 */
export function aim(target, look, { coordSpace = 'view-px', tight = false, near = EYE.near } = {}) {
  const elements = look.controls?.elements ?? []
  const texts = look.controls?.texts ?? []
  const { display } = look
  const map = pictureMap(display, look.picture)
  const space = modelSpace(coordSpace, look.picture)
  const name = target.name ?? ''
  const on = (item) => ({ ok: true, sure: true, point: openPoint(item.bounds, look), rect: tight && name && !named(item, name, true) ? null : item.bounds, element: item.role ? item : null, item, name: name || item.label || item.value || item.text || '' })

  if (target.rect) {
    const [x, y] = map.toScreen(...space.in(target.rect[0], target.rect[1]))
    const [x2, y2] = map.toScreen(...space.in(target.rect[0] + target.rect[2], target.rect[1] + target.rect[3]))
    const rect = clipTo([x, y, x2 - x, y2 - y], display)
    return rect ? { ok: true, sure: true, point: middle(rect), rect, element: null, name } : { ok: false, why: '这一块在屏幕外面' }
  }

  if (target.id !== undefined) {
    const it = elements.find((e) => e.id === String(target.id))
    // 名字和编号对不上：界面上叫这个名字的只有一个，就是它；不然信编号
    if (it && (!name || named(it, name))) return on(it)
    const other = name ? findByName(name, look) : null
    // 它自己没有名字：名字是模型照着画面起的（“正文”“文稿”），和别的按钮沾点边不算数，信编号。
    // 除非另有一个控件一字不差就叫这个；旁边写着这个名字的那几个字不算，那多半就是它的名字
    if (it && !ownNames(it).length && !(other?.role && other.role !== 'AXStaticText' && ownNames(other).includes(plain(name)))) return on(it)
    if (other ?? it) return on(other ?? it)
    if (!target.point) return name ? { ok: false, why: `清单里没有 #${target.id}，也没有看见“${name}”`, absent: true } : { ok: false, why: `清单里没有 #${target.id}` }
  }

  if (target.point) {
    const point = map.toScreen(...space.in(...target.point))
    if (!inside([display.x, display.y, display.width, display.height], point, 1)) return { ok: false, why: `${target.point.join(',')} 在屏幕外面` }
    const under = elements.filter((e) => e.bounds && inside(e.bounds, point)).sort((a, b) => a.bounds[2] * a.bounds[3] - b.bounds[2] * b.bounds[3])
    const { thing: same, sure } = pickThing(target, [...elements, ...texts], point, { near })
    if (sure && (!tight || named(same, name, true))) {
      const small = same.bounds[2] <= SMALL[0] || same.bounds[3] <= SMALL[1]
      return { ...on(same), point: inside(same.bounds, point, -3) && !small ? point : [inside(same.bounds, point) && same.bounds[2] > SMALL[0] ? point[0] : middle(same.bounds)[0], middle(same.bounds)[1]] }
    }
    return { ok: true, sure: false, point, rect: null, element: under[0] ?? null, item: under[0] ?? null, name: name || under[0]?.label || '' }
  }

  const found = name ? findByName(name, look) : null
  if (found) return on(found)
  const like = [...new Set([...elements, ...texts].map((e) => String(e.label || e.text || e.value || '')).filter((t) => soundsLike(plain(t), plain(name), { loose: true }) && plain(t) !== plain(name)))]
  return { ok: false, why: `没看见“${name}”${like.length ? `，听着差不多的有${like.slice(0, 3).map((t) => `“${t}”`).join('、')}` : '，或者不止一个'}`, absent: true, ...(like.length ? { alike: true } : {}) }
}

const close = (a, b, by = 3) => Boolean(a && b) && a.every((v, i) => Math.abs(v - b[i]) <= by)
const sameKind = (a, b) => (a.role ?? '') === (b.role ?? '') && plain(a.label || a.text || a.value) === plain(b.label || b.text || b.value)

const drawn = (c) => [...(c.elements ?? []), ...(c.texts ?? [])].filter((x) => x.bounds)
/** 和它排在一行的都写着什么。 */
function rowWords(item, all) {
  const [, y, , h] = item.bounds
  return new Set(all.filter((x) => x !== item && Math.abs(x.bounds[1] + x.bounds[3] / 2 - y - h / 2) <= Math.min(h, x.bounds[3]) / 2)
    .map((x) => plain(x.label || x.text || x.value)).filter(Boolean))
}
/** 一张表里好几行都有“负责人 陈晨”：靠只有它那一行才有的字（任务名、金额）分清是哪一行。 */
function ownWords(item, twins, all) {
  const others = new Set(twins.filter((x) => x !== item && !close(x.bounds, item.bounds)).flatMap((x) => [...rowWords(x, all)]))
  return [...rowWords(item, all)].filter((w) => !others.has(w))
}
/** 界面上还有没有和它长得一样的。 */
export const hasTwin = (item, controls) => drawn(controls).filter((x) => sameKind(x, item)).length > 1

/**
 * 同一个控件（或同一段字）在后来那一眼里是哪一个：编号每次都重排，位置也可能挪了，靠它自己的角色和名字认。
 * 好几个长得一样的，看它那一行别的字；那一行也没有特别的，只有一个都没动过才认得出是哪个。认不出是 null。
 */
export function sameLater(item, from, to) {
  const all = drawn
  const was = all(from).filter((x) => sameKind(x, item))
  const now = all(to).filter((x) => sameKind(x, item))
  if (was.length === 1 && now.length === 1) return now[0]
  const own = was.length > 1 && now.length ? ownWords(item, was, all(from)) : []
  if (own.length) {
    const scored = now.map((x) => { const row = rowWords(x, all(to)); return { x, n: own.filter((w) => row.has(w)).length } }).sort((a, b) => b.n - a.n)
    return scored[0].n * 2 >= own.length && scored[0].n > (scored[1]?.n ?? 0) ? scored[0].x : null
  }
  if (now.length) return now.length === was.length && was.every((x) => now.some((y) => close(x.bounds, y.bounds))) ? now.find((x) => close(x.bounds, item.bounds)) ?? null : null
  // 老地方换了个名字（“播放”变成“暂停”）；原来就有的那些挪过来的不算
  const here = all(to).find((x) => x.role === item.role && close(x.bounds, item.bounds))
  return here && was.length === 1 && !all(from).some((x) => sameKind(x, here)) ? here : null
}

/** 目标跟着它的控件挪：原来点在控件的哪儿，还点在哪儿。 */
export function follow(aimed, item) {
  const [a, b] = [middle(aimed.item.bounds), middle(item.bounds)]
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  if (close([dx, dy], [0, 0], 1)) return { ...aimed, item, element: item.role ? item : null }
  return { ...aimed, item, element: item.role ? item : null, point: [aimed.point[0] + dx, aimed.point[1] + dy], rect: !aimed.rect ? null : aimed.rect === aimed.item.bounds ? item.bounds : [aimed.rect[0] + dx, aimed.rect[1] + dy, aimed.rect[2], aimed.rect[3]], moved: true }
}

/** 要圈的那一块：没有现成的边，就按字数估一个。 */
export function roomFor(aimed) {
  if (aimed.rect) return aimed.rect
  const width = Math.min(360, Math.max(44, [...aimed.name].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? 15 : 8), 0) + 8))
  return [aimed.point[0] - width / 2, aimed.point[1] - 14, width, 28]
}

/** 几块合成一块。 */
export function around(rects) {
  const left = Math.min(...rects.map((r) => r[0])), top = Math.min(...rects.map((r) => r[1]))
  return [left, top, Math.max(...rects.map((r) => r[0] + r[2])) - left, Math.max(...rects.map((r) => r[1] + r[3])) - top]
}
/** 发给外壳的写法。 */
export const boxOf = ([x, y, w, h]) => ({ x, y, w, h })

function clipTo([x, y, w, h], display) {
  const left = Math.max(x, display.x), top = Math.max(y, display.y)
  const right = Math.min(x + w, display.x + display.width), bottom = Math.min(y + h, display.y + display.height)
  return right - left >= 1 && bottom - top >= 1 ? [left, top, right - left, bottom - top] : null
}
