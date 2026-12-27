/**
 * 模型说的“点什么” → 屏幕上到底是哪一样、正中间在哪儿。所有要指着东西做的动作都走这里，不分应用，也不分是控件、文字，
 * 还是从画面里认出来的字、图形。
 *
 * 分工：是什么由模型说（上面写着什么字、长什么样、挨着谁），在哪儿由本机定。模型认得准，位置却常写偏：
 * deepseek-flash 看着 1600 像素的整屏图，要点的字几乎都抄得对，位置却有一成偏出去 12 点以上、半成偏出去 86 点以上，
 * 多半是写到了隔壁一行（2026-12-25，bench/pointing/，288 样东西）。
 *
 * 信不信只有一条规矩：**误差圈里正好有一个对得上的，就是它；一个没有，或者好几个分不清，就请看得准的那个再看一眼。**
 * 圈有多大是模型的事，量出来写在它的档案里；这里不认识任何应用，也不猜话里的意思。
 */
import { soundsLike } from '../core/pinyin.mjs'
import { readNumber } from '../core/numbers.mjs'

/**
 * @typedef {Object} Thing            屏幕上的一样东西
 * @property {[number,number,number,number]} bounds
 * @property {string} [role]          控件的角色；没有的是文字、图形
 * @property {string} [label]
 * @property {string} [value]
 * @property {string} [text]
 * @property {boolean} [ocr]          从画面里认出来的字：可能错一两个
 * @property {{text:string, bounds:number[]}[]} [words]   这一行里隔开的几段
 */

/** 图标、勾选框、小色块这么大（点）。再大的，点在里面哪儿可能有讲究（色盘、地图、滑轨），不挪它写的位置。 */
const SMALL = 64
const isSmall = ([, , w, h], times = 1) => w <= SMALL * times && h <= SMALL * times
/** 紧挨着的意思：差这么几点。 */
const BESIDE = 6
/**
 * 看得准的那个写的点，九成离正中间不到 1.2 点，真实网页上不到 2.2 点（2026-12-25，bench/pointing/）。旁边有个图形，中心也在这儿的，
 * 用图形的；中心不在这儿的，是那样东西的一个角、隔壁的另一样，跟着它走反而偏出去。
 */
const CENTRED = 4
/** 变了的那一块按格子算（一格十几点），中心最多差这么多。图形的中心离得更远的、比那一块小得多的，只是刚冒出来的那样东西的一小截。 */
const WITHIN_CHANGE = 10
const fills = ({ bounds: [x, y, w, h] }, [bx, by, bw, bh]) => Math.abs(x + w / 2 - bx - bw / 2) <= WITHIN_CHANGE && Math.abs(y + h / 2 - by - bh / 2) <= WITHIN_CHANGE && Math.max(w, h) >= Math.max(bw, bh) / 4

/** 就是叫这个名字：一字不差、数换了写法、读音一样。 */
export const SURE_NAME = 0.9
/** 听着差不多。光凭这个不够：可能是两个人。写的位置也正好在那儿，才算是它。 */
export const HEARD_NAME = 0.8

export const plain = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** 比“包含”用的：两个数中间隔着的符号留一个点，“2026-12-25 14:00”里才找得到“14:00”，又不会找到“4:00”。 */
export const joined = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/(?<=\p{N})[^\p{L}\p{N}]+(?=\p{N})/gu, '\u0001').replace(/[^\p{L}\p{N}\u0001]+/gu, '')
/** 数和后面的单位都换成一种写法：“一月九号上午”和界面上的“1 月 9 日 上午”是一回事。 */
const COUNTED = /[〇零一二两三四五六七八九十百千万]+(?=\s*(?:年|月|日|号|点|时|分|秒|楼|层|栋|幢|室|单元|元|块|折|页|章|节|集|季|期|份|张|个|件|位|人|岁|次|天|周|班|级|排|座|寸|倍|公里|米|克|斤|升))/g
export const arabic = (text) => String(text ?? '').normalize('NFKC').replace(COUNTED, (n) => readNumber(n) ?? n).replace(/(月\s*\d+\s*)号/g, '$1日')

export const middle = ([x, y, w, h]) => [x + w / 2, y + h / 2]
/** 这几个图形里，正中间就在这一点上的那个。 */
export const centredOn = (shapes, [x, y]) => shapes.find(({ bounds }) => { const [cx, cy] = middle(bounds); return Math.hypot(cx - x, cy - y) <= CENTRED }) ?? null
/** 点到这一块的边有多远；在里面是 0。 */
export const gap = ([x, y, w, h], [px, py]) => Math.hypot(Math.max(x - px, 0, px - x - w), Math.max(y - py, 0, py - y - h))
const area = ([, , w, h]) => w * h

/** 两串字差几个字。 */
function edits(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/** 拆成词：拼音文字一个词算一个，汉字一个字算一个，数一整个算一个。 */
const tokens = (s) => String(s ?? '').normalize('NFKC').toLowerCase().match(/\p{Script=Han}|\p{N}+(?:[.:/-]\p{N}+)*|[^\P{L}\p{Script=Han}]+/gu) ?? []
/** 一个字有多宽，按一个汉字算 1。各种字体差不多都是这样。 */
const wide = (c) => (/[\u2e80-\u9fff\uf900-\uffef]/.test(c) ? 1 : /[\s.,:;'|!ilj·]/.test(c) ? 0.3 : /[mwMW@%\u2026—]/.test(c) ? 0.85 : /[A-Z0-9]/.test(c) ? 0.62 : 0.53)
const width = (s) => [...s].reduce((n, c) => n + wide(c), 0)

/**
 * 名字只是这一行字里的一截：那一截占哪儿，有几处就给几块。按字宽估，差不过半个字，点得中、双击也选得中。
 * 控件不拆：不知道它里面的字排在哪儿，点它的正中间就对。
 * @returns {[number,number,number,number][]}
 */
export function spans(thing, name) {
  if (isControl(thing) || !thing.text) return []
  const words = [...String(thing.text).normalize('NFKC').matchAll(/\p{Script=Han}|\p{N}+(?:[.:/-]\p{N}+)*|[^\P{L}\p{Script=Han}]+/gu)], want = tokens(name), text = String(thing.text).normalize('NFKC')
  const [x, y, w, h] = thing.bounds, all = width(text)
  // 一整段排成好几行的，光看外框说不出那一截在第几行：不拆
  return !want.length || !all || h > (w / all) * 3 ? [] : words.flatMap((first, i) => {
    if (!want.every((t, k) => words[i + k]?.[0].toLowerCase() === t)) return []
    const last = words[i + want.length - 1], from = width(text.slice(0, first.index)), to = width(text.slice(0, last.index + last[0].length))
    return [[x + (w * from) / all, y, (w * (to - from)) / all, h]]
  })
}

/** 长的里面有没有短的，按词对：“Profile”里没有“File”，“14:00”里没有“4:00”。 */
function holdsWords(long, short) {
  const [a, b] = [tokens(long), tokens(short)]
  return b.length > 0 && a.some((_, i) => b.every((t, k) => a[i + k] === t))
}

/**
 * 这几个字和这个名字有多像，0 到 1。
 * 1 一字不差；0.95 数换了一种写法；0.9 读音一样（听写会写错字）；0.8 前后鼻音、平翘舌不分的话也一样（“许明”和“许敏”）；
 * 0.5 到 0.85 一个是另一个的一截，占得越多越像；认出来的字（ocr）错一两个也算像，错得越多越不像。
 */
export function likeness(words, name, { ocr = false } = {}) {
  const [a, b] = [plain(words), plain(name)]
  if (!a || !b) return 0
  if (a === b) return joined(words) === joined(name) || !/\d/.test(a) ? 1 : 0.95
  if (plain(arabic(words)) === plain(arabic(name))) return 0.95
  if (soundsLike(a, b)) return SURE_NAME
  const [short, long, few, many] = a.length < b.length ? [a, b, words, name] : [b, a, name, words]
  const share = short.length / long.length
  const part = short.length > 1 && share >= 0.2 && holdsWords(arabic(many), arabic(few)) ? 0.5 + 0.35 * share : 0
  const close = ocr && short.length > 1 ? 1 - edits(a, b) / long.length : 0
  return Math.max(part, close >= 0.6 ? 0.85 * close : 0, soundsLike(a, b, { loose: true }) ? HEARD_NAME : 0)
}

/** 能打字的地方：里面写着的字不是它的名字。 */
const BOXES = new Set(['AXTextArea', 'AXTextField', 'AXComboBox', 'AXSearchField'])
/** 是控件，不只是几个字。 */
const isControl = (t) => Boolean(t.role) && t.role !== 'AXStaticText'
const wordsOf = (t) => [t.label, t.text, ...(BOXES.has(t.role) ? [] : [t.value])].filter((s) => s !== undefined && s !== null && s !== '')
/** 这一样东西叫不叫这个名字。 */
export const nameScore = (thing, name) => Math.max(0, ...wordsOf(thing).map((w) => likeness(w, name, { ocr: thing.ocr })))

/** 只对上一行里的一截的：换成那一截，一处算一个。 */
const cut = (c, name) => { const list = c.score < SURE_NAME ? spans(c.thing, name) : []; return list.length ? list.map((bounds) => ({ ...c, thing: { ...c.thing, bounds } })) : [c] }

/** 认出来的一行里隔开的几段，各算一样：两个菜单项常常认成一行。 */
const parts = (thing) => (thing.words?.length > 1 ? [thing, ...thing.words.map((w) => ({ ...w, ocr: true }))] : [thing])

/**
 * 同一处的几份凭据合成一份：一个按钮、按钮上的字、从画面里认出来的这几个字，叠在一起，说的是一样东西。
 * 名字最像的留下；一样像的，留控件，再是框小的。
 */
function onePerPlace(list) {
  const out = []
  for (const c of [...list].sort((a, b) => b.score - a.score || Number(isControl(b.thing)) - Number(isControl(a.thing)) || area(a.thing.bounds) - area(b.thing.bounds))) {
    const at = middle(c.thing.bounds)
    if (!out.some((o) => gap(o.thing.bounds, at) === 0 || gap(c.thing.bounds, middle(o.thing.bounds)) === 0)) out.push(c)
  }
  return out
}

/** 离旁边那几个字有多远。排在一行的，隔得再远也是它那一行的；不在一行的，看是不是就在它下面（一张卡片里的标题和按钮）。 */
function away(bounds, anchor) {
  const side = Math.max(anchor[0] - bounds[0] - bounds[2], bounds[0] - anchor[0] - anchor[2], 0)
  const drop = Math.abs(middle(bounds)[1] - middle(anchor)[1])
  return drop <= Math.max(bounds[3], anchor[3]) / 2 ? side / 10 : side + 4 * drop
}

/**
 * 照名字找。
 *
 * @param {{name?:string, look?:boolean, beside?:string}} target   look：name 说的是样子，只和控件的名字比，屏幕上没有这几个字
 * @param {Thing[]} things
 * @param {[number, number]|null} point   模型写的位置（屏幕点）；没写是 null
 * @param {{near:number, all?:boolean, front?:number[]|null}} options   near：误差圈（点）；all：整块屏上的字都在 things 里了；front：最前面那个窗口占的地方
 * @returns {{thing:Thing|null, sure:boolean, score:number, same:Thing[]}}
 *   sure：凭据够了，直接用。thing 有、sure 没有：最像的是它，可是说不准。same：对得上名字的都有哪些
 */
export function pickThing(target, things, point, { near, all = false, front = null }) {
  if (!target.name) return { thing: null, sure: false, score: 0, same: [] }
  const pool = things.filter((t) => t.bounds && (!target.look || isControl(t))).flatMap(parts)
  const scored = pool.map((thing) => ({ thing, score: nameScore(thing, target.name) })).filter((c) => c.score > 0).flatMap((c) => cut(c, target.name)).map((c) => ({ ...c, far: point ? gap(c.thing.bounds, point) : 0 }))
  const exact = scored.filter((c) => c.score >= SURE_NAME)
  // 有一字不差的，就不看那些只沾点边的：找“保存”时，“保存副本”不算
  const list = onePerPlace(exact.length ? exact : scored)
  const same = list.map((c) => c.thing)
  const chose = (c, sure) => ({ thing: c?.thing ?? null, sure, score: c?.score ?? 0, same })
  if (!list.length) return chose(null, false)
  if (exact.length && list.length === 1 && (all || !point || list[0].far <= near)) return chose(list[0], true)
  const anchors = target.beside ? things.filter((t) => t.bounds).flatMap(parts).filter((t) => nameScore(t, target.beside) >= SURE_NAME) : []
  if (anchors.length) {
    const [best, next] = list.map((c) => ({ ...c, off: Math.min(...anchors.map((a) => away(c.thing.bounds, a.bounds))) })).sort((a, b) => a.off - b.off)
    return chose(best, !next || next.off >= best.off * 1.5 + 20)
  }
  // 没写位置的，谁在最上面算谁：开着的菜单盖着别的，前面的窗口盖着后面的
  const within = point ? list.filter((c) => c.far <= near) : [(c) => c.thing.role === 'AXMenuItem', (c) => front && gap(front, middle(c.thing.bounds)) === 0].map((on) => (exact.length ? list.filter(on) : [])).find((l) => l.length) ?? []
  if (within.length === 1) return chose(within[0], true)
  return chose([...list].sort((a, b) => (exact.length ? 0 : b.score - a.score) || a.far - b.far)[0], false)
}

/**
 * 找凭据，定下来点哪儿。便宜的先来，够了就不再找：
 *   一、名字：屏幕上写着这几个字的就是它，位置写偏多远都不要紧。
 *   二、位置：写位置的模型本来就看得准的（precise），照它写的，贴到旁边那个图形的正中间。平常那个写的位置，正好落在
 *       刚冒出来、刚变了样的一小处（fresh）上的，也算数：整块屏只变了这么一两处，它说的和看见的对上了，不会是碰巧。
 *   三、样子：同一样东西认准过一次的，照它的样子在现在的画面里找（like）。整块屏只有一个，或者它写的位置旁边只有一个，就是它。
 *   四、再看一眼：没有字可以对的，请看得准的那个在整张图里找一次。多等一秒半，换来点得中。
 * 没有看得准的可以问、没问成，才退回去信那一点：周围正好只有一个图形的，98% 是它；可是它有时连图标都认错，所以能问就问。
 *
 * 按过一次、画面一点反应都没有的地方（not）不再按第二次：多半是没点中，或者那只是几个字。真的控件例外，让它再按一次——
 * 应用正忙的时候，头一下会丢。
 *
 * @param {import('../models/dialects/screen.mjs').Target} target
 * @param {[number, number]|null} point        模型写的位置，屏幕点
 * @param {Object} o
 * @param {Thing[]} o.things
 * @param {boolean} [o.all]                    整块屏上的字都在 things 里了
 * @param {number[]|null} [o.front]            最前面那个窗口占的地方
 * @param {{near:number, snap:number, precise?:boolean}} o.eye    写位置的这个模型看得多准：字的误差圈、图形的误差圈（点）；precise：它写的位置就算数
 * @param {(point:[number,number], radius:number)=>Promise<{bounds:number[], distance:number}[]>} [o.shapes]   这一点附近没有字的图形，从近到远
 * @param {(target:Object)=>Promise<{point:[number,number]|null}|null>} [o.spot]     请看得准的找；null 是没问成
 * @param {{point:[number,number], times:number}[]} [o.not]     这样按过、画面没有反应的地方，按过几次
 * @param {number[][]} [o.fresh]               和上一眼比，新变了样的几小处；自己刚按出来的不算
 * @param {(()=>Promise<number[][]>)|null} [o.like]   这样东西以前认准过：现在画面里和它长得一样的都在哪儿
 * @returns {Promise<{point:[number,number], rect:number[]|null, thing:Thing|null, by:'name'|'place'|'fresh'|'like'|'shape'|'spot'|'guess'}|{missing:true}|{dead:true}|null>}
 *   missing：看得准的看过了，图里没有。dead：找来找去还是按过没反应的那一处。null：没写位置，也没找着、分不清是哪一个
 */
export async function pin(target, point, { things, all = false, front = null, eye, shapes = async () => [], spot = null, not = [], fresh = [], like = null }) {
  const tried = (box, control = false) => not.some((m) => m.times > (control ? 1 : 0) && gap(box, m.point) <= 3)
  const onto = (box, by, thing = null) => ({ point: middle(box), rect: box, thing, by })
  const at = (p, by) => (tried([...p, 0, 0]) ? { dead: true } : { point: p, rect: null, thing: null, by })
  const shapesBy = async (p, radius) => (await shapes(p, radius)).filter((s) => s.distance <= radius && !tried(s.bounds))
  if (!target.name) { // 只写了位置：点在一个小图形上，或者紧挨着它的，点它的正中间
    const [s] = point ? await shapesBy(point, BESIDE) : []
    return s && isSmall(s.bounds) ? onto(s.bounds, 'place') : point ? at(point, 'place') : null
  }
  const left = not.length ? things.filter((t) => !t.bounds || !tried(t.bounds, isControl(t))) : things
  const hit = pickThing(target, left, point, { near: eye.near, all, front })
  if (hit.sure) return onto(hit.thing.bounds, 'name', hit.thing)
  const around = point ? await shapesBy(point, eye.snap) : []
  if (point && eye.precise) return around.length ? onto(around[0].bounds, 'place') : at(point, 'place')
  if (point && target.look && !target.beside && fresh.some((box) => isSmall(box, 2.5) && gap(box, point) <= BESIDE)) {
    const inside = around.filter((s) => fresh.some((box) => fills(s, box)))
    if (inside.length) return onto(inside[0].bounds, 'fresh')
  }
  if (like && target.look && !target.beside) {
    const twins = (await like()).filter((box) => !tried(box)), near = point ? twins.filter((box) => gap(box, point) <= eye.near) : []
    const only = near.length === 1 ? near[0] : !near.length && twins.length === 1 ? twins[0] : null
    if (only) return onto(only, 'like')
  }
  const told = spot ? await spot(target) : null
  if (told?.point) {
    if (tried([...told.point, 0, 0])) return { dead: true }
    // 看得准的说在这儿：落在哪几个字上就用那几个字的框，落在哪个图形上就用那个图形的
    const word = hit.same.filter((t) => gap(t.bounds, told.point) <= 4).sort((a, b) => area(a.bounds) - area(b.bounds))[0]
    if (word) return onto(word.bounds, 'spot', word)
    const shape = centredOn(await shapesBy(told.point, 8), told.point)
    return shape ? onto(shape.bounds, 'spot') : { point: told.point, rect: null, thing: null, by: 'spot' }
  }
  if (told && hit.score < SURE_NAME) return left.length < things.length ? { dead: true } : { missing: true }
  if (!point) return null
  if (hit.score >= SURE_NAME) return onto(hit.thing.bounds, 'guess', hit.thing)
  if (around.length) return onto(around[0].bounds, around.length === 1 ? 'shape' : 'guess')
  return at(point, 'guess')
}
