/**
 * 一排并着几张卡片的界面：哪几样东西在同一张卡片上。零依赖，纯函数。
 *
 * 只按“高度差不多的算一行”来认（rows.mjs），并排的三张卡片会串成一行：吊灯、落地灯、空调的开关都在一条横线上，“把吊灯关了”
 * 说不清是哪个开关，加减号旁边的数也会认成隔壁那张的（deepseek-flash，2026-12-23，一个没见过的应用上四十题错了十七题，一多半是这个）。
 *
 *   cardsIn(cells) → [{ cells, x, k, grid }]，cells 从上到下、从左到右；x 是这张卡片的左边，k 是第几竖条，grid 是这一片的 { left, right, pitch }；没有卡片是 []
 *   headsOf(cards, cells) → [{ grid, k, title, cells }]，看板每一竖条上面写着的那一行（“刚到的 4 箱”）；不是看板是 []
 *   Cell = { element } 或者 { text }，带 bounds、kind、region（rows.mjs 的）
 *
 * 怎么认：
 *   1. 同一种控件（一样的标题，或者都没有标题）左右等距地重复：每张卡片上都有一个“更多”、一个开关。表格里它们只上下重复。
 *   2. 控件左右各有一份的东西，铺满一张卡片的宽；谁都没占的那一竖条是卡片之间的空，从那里竖着切开。
 *   3. 每一竖条里从上往下，两个同样的控件之间，隔得最开的地方是上一张和下一张的分界。
 *   4. 多数卡片得有两行以上：只有一行的是表格、是几栏勾选框，不是卡片。
 * 看板那种一列一列、各列高低不齐的也一样认：先竖着切，再各切各的。两栏的表单（一段字下面一个输入框）不是卡片。
 *
 * 看板上一张卡片到哪一步了，只看它在哪一竖条底下，卡片上不写。那几个标题在同一条横线上，不拆开的话连成一行，谁也不知道哪张卡片是哪一步的
 * （deepseek-flash，2026-12-23，“他那两样都到哪一步了”两遍都答成了谁在修）。
 */

/** 一张卡片至少这么宽。再窄的是一排小按钮。 */
const NARROWEST = 90
/** 等距差这么多以内算等距。 */
const SLACK = 4
/** 自己就是小标题的，不是哪张卡片上的。 */
const HEADINGS = new Set(['AXDisclosureTriangle', 'AXHeading'])
const FIELDS = new Set(['AXTextField', 'AXTextArea', 'AXSearchField', 'AXSecureTextField', 'AXComboBox', 'AXPopUpButton'])
const CONTROLS = new Set(['AXButton', 'AXCheckBox', 'AXSwitch', 'AXToggle', 'AXRadioButton', 'AXSlider', 'AXPopUpButton', 'AXMenuButton', 'AXTextField', 'AXStepper', 'AXIncrementor', 'AXLink'])

const plain = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const left = (c) => c.bounds[0]
const right = (c) => c.bounds[0] + c.bounds[2]
const top = (c) => c.bounds[1]
const bottom = (c) => c.bounds[1] + c.bounds[3]
const midY = (c) => c.bounds[1] + c.bounds[3] / 2
const median = (list) => [...list].sort((a, b) => a - b)[(list.length - 1) >> 1] ?? 0

export function cardsIn(cells) {
  const out = []
  const regions = new Map()
  for (const c of cells) regions.set(c.region, [...(regions.get(c.region) ?? []), c])
  for (const list of regions.values()) {
    let rest = list
    for (const same of alike(list)) {
      const found = gridBy(same.filter((c) => rest.includes(c)), rest)
      if (!found.length) continue
      out.push(...found)
      const taken = new Set(found.flatMap((c) => c.cells))
      rest = rest.filter((c) => !taken.has(c))
    }
  }
  return out
}

/** 一样的控件各有哪些：[Cell[]]，多的在前。 */
function alike(cells) {
  const groups = new Map()
  for (const c of cells) {
    if (!CONTROLS.has(c.kind)) continue
    const key = `${c.kind}|${plain(c.element?.label)}|${Math.round(c.bounds[2] / 6)}`
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  return [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length)
}

/** 这一种控件是不是一张卡片一个；是的话，把卡片切出来。 */
function gridBy(marks, cells) {
  const spots = []
  for (const x of marks.map(left).sort((a, b) => a - b)) if (!spots.length || x - spots.at(-1) > SLACK) spots.push(x)
  if (spots.length < 2) return []
  const pitch = Math.min(...spots.slice(1).map((x, i) => x - spots[i]))
  if (pitch < NARROWEST || spots.some((x) => { const n = (x - spots[0]) / pitch; return Math.abs(n - Math.round(n)) * pitch > SLACK * 2 })) return []
  const columnOf = (x) => Math.round((x - spots[0]) / pitch)
  // 左右并着的：至少有两列，高度上有重叠
  const spans = new Map()
  for (const m of marks) { const k = columnOf(left(m)); const s = spans.get(k) ?? [Infinity, -Infinity]; spans.set(k, [Math.min(s[0], top(m)), Math.max(s[1], bottom(m))]) }
  if (![...spans].some(([k, a]) => { const b = spans.get(k + 1); return b && a[0] < b[1] && b[0] < a[1] })) return []

  // 工具栏上的一个按钮正好压在缝上，就看不出缝了：只看从头一个控件到末一个控件这一段
  const [from, to] = [Math.min(...marks.map(top)), Math.max(...marks.map(bottom))]
  const edge = gutter(cells, spots[0], pitch) ?? gutter(cells.filter((c) => midY(c) >= from && midY(c) <= to), spots[0], pitch)
  if (edge === null) return []
  const count = columnOf(spots.at(-1)) + 1
  const columns = Array.from({ length: count }, () => [])
  const across = [] // 横跨好几列的：大标题、工具栏，卡片到它为止
  for (const c of cells) {
    const k = Math.floor((left(c) - edge + SLACK) / pitch)
    const from = edge + k * pitch
    if (k >= 0 && k < count && right(c) <= from + pitch + SLACK) columns[k].push(c)
    else if (left(c) < edge + count * pitch && right(c) > edge) across.push(c)
  }
  const mine = new Set(marks)
  const stacks = columns.map((list) => linesOf(list, across))
  const cards = trimmed(stacks.flatMap((lines, k) => splitBy(lines, mine).map((c) => ({ ...c, k }))))
  const tall = cards.filter((c) => c.lines.length > 1)
  if (cards.length < 2 || new Set(cards.map((c) => c.k)).size < 2 || tall.length < cards.length * 0.6) return []
  if (!cards.every((c) => c.lines.some((l) => l.cells.some((x) => /\p{L}/u.test(plain(x.text ?? x.element?.label)))))) return []
  const out = cards.map((c) => ({ cells: c.lines.flatMap((l) => l.cells), x: edge + c.k * pitch, k: c.k }))
  if (out.filter((c) => c.cells.length === 2 && c.cells.some((x) => FIELDS.has(x.kind))).length * 2 > out.length) return []
  const grid = { left: edge, right: edge + count * pitch, pitch }
  return out.map((c) => ({ ...c, grid }))
}

/** 标题和它底下的卡片左边差这么多以内：卡片里面还要空一点。 */
const INDENT = 28
/** 标题离它底下头一张卡片最多这么远。 */
const ABOVE = 120
const isWord = (c) => /\p{L}/u.test(plain(c.text ?? c.element?.label))

/**
 * 看板每一竖条上面的那一行。cells 是不在卡片里的那些。
 * 同一条横线上，有卡片的每一竖条左边都写着字、写的还不一样，才是看板；只有头一条上面有字的，那是整片的标题。
 * 没有卡片的竖条（空着的、折起来的）也算，不过得和别的标题一个样子：一样高，隔得也是一格一格的，别的后面都跟着个数的它也得有。
 * 中间空着一条的，有卡片的两条之间隔的是两格：k 会是 0.5 这样的数，只用来排先后。
 */
export function headsOf(cards, cells) {
  const out = []
  const said = (c) => plain(c.text ?? c.element?.label)
  const isCount = (c) => /^\D{0,2}\d+/.test(said(c))
  for (const grid of new Set(cards.map((c) => c.grid))) {
    const tops = new Map()
    for (const c of cards) if (c.grid === grid) tops.set(c.k, Math.min(tops.get(c.k) ?? Infinity, ...c.cells.map(top)))
    const highest = Math.min(...tops.values())
    const near = cells.filter((c) => bottom(c) <= highest + 2 && highest - bottom(c) <= ABOVE && c.bounds[2] < grid.pitch)
    const lines = []
    for (const c of [...near].sort((a, b) => midY(b) - midY(a))) {
      const line = lines.find((l) => Math.abs(l.mid - midY(c)) <= 6)
      if (line) line.cells.push(c)
      else lines.push({ mid: midY(c), cells: [c] })
    }
    for (const line of lines) {
      line.cells.sort((a, b) => left(a) - left(b))
      const used = new Map([...tops.keys()].map((k) => [k, line.cells.find((c) => isWord(c) && Math.abs(left(c) - grid.left - k * grid.pitch) <= INDENT)]))
      const leads = [...used.values()]
      if (leads.some((c) => !c) || new Set(leads.map(said)).size < leads.length) continue
      const until = (c) => Math.min(...line.cells.filter((o) => left(o) > left(c) && (leads.includes(o) || others.has(o))).map(left), left(c) + grid.pitch)
      const others = new Map()
      const base = left(leads[0]) - [...used.keys()][0] * grid.pitch
      for (const c of line.cells) {
        if (leads.includes(c) || !isWord(c) || isCount(c) || c.kind !== leads[0].kind || Math.abs(c.bounds[3] - leads[0].bounds[3]) > 2) continue
        const k = (left(c) - base) / grid.pitch
        if ([1, 2, 3, 4].some((n) => grid.pitch / n >= NARROWEST && Math.abs(k * n - Math.round(k * n)) * grid.pitch / n <= SLACK)) others.set(c, k)
      }
      const mine = (c) => line.cells.filter((o) => o === c || (left(o) > left(c) && left(o) < until(c) && right(o) <= left(c) + grid.pitch))
      const counted = leads.every((c) => mine(c).some((o) => o !== c && isCount(o)))
      for (const [c] of [...others]) if (counted && !mine(c).some(isCount)) others.delete(c)
      for (const [c, k] of [...[...used].map(([k, c]) => [c, k]), ...others].sort((a, b) => a[1] - b[1])) out.push({ grid, k, title: said(c), cells: mine(c) })
      break
    }
  }
  return out
}

/**
 * 卡片从哪儿开始：左右各有一份的东西（隔一个间距还有同一种、对得齐的），把它们叠到一张卡片的宽里，最宽的那一段空就是缝。
 * 返回头一列卡片的左边；没有缝是 null。
 */
function gutter(cells, x0, pitch) {
  const at = new Set(cells.map((c) => `${c.kind}|${Math.round(left(c))}`))
  const near = Array.from({ length: SLACK * 2 + 1 }, (_, i) => i - SLACK)
  const twin = (c) => near.some((d) => [pitch, -pitch].some((p) => at.has(`${c.kind}|${Math.round(left(c) + p) + d}`)))
  const parts = cells.filter((c) => c.bounds[2] < pitch - SLACK && !HEADINGS.has(c.kind) && twin(c)).map((c) => {
    const from = (((left(c) - x0) % pitch) + pitch) % pitch
    return [from, from + c.bounds[2]]
  }).sort((a, b) => a[0] - b[0])
  if (!parts.length) return null
  let best = null
  let end = Math.max(...parts.map((p) => p[1])) - pitch // 上一圈伸过来的
  for (const [from, to] of parts) {
    if (from - end > 2 && (!best || from - end > best.wide)) best = { wide: from - end, from }
    end = Math.max(end, to)
  }
  return best ? x0 + best.from - (best.from > 0 ? pitch : 0) : null
}

/** 一竖条里的东西归成一行一行的，从上到下。shut：和下一行之间有横跨过去的东西，或者自己、下一行是小标题。 */
function linesOf(cells, across) {
  const lines = []
  for (const c of [...cells].sort((a, b) => midY(a) - midY(b))) {
    const line = lines.at(-1)
    if (line && Math.abs(midY(c) - line.mid) <= Math.max(4, Math.min(c.bounds[3], line.low) * 0.45)) {
      line.cells.push(c)
      line.low = Math.min(line.low, c.bounds[3])
    } else lines.push({ cells: [c], mid: midY(c), low: c.bounds[3] })
  }
  for (const l of lines) {
    l.cells.sort((a, b) => left(a) - left(b))
    l.top = Math.min(...l.cells.map(top))
    l.bottom = Math.max(...l.cells.map(bottom))
    l.heading = l.cells.some((c) => HEADINGS.has(c.kind))
  }
  lines.forEach((l, i) => {
    const next = lines[i + 1]
    l.shut = !next || l.heading || next.heading || across.some((c) => midY(c) > l.mid && midY(c) < next.mid)
    l.gap = l.shut ? Infinity : next.top - l.bottom
  })
  return lines
}

/** 一竖条切成一张一张的：每张上有一个 marks 里的控件，两个之间隔得最开的地方切开。 */
function splitBy(lines, marks) {
  const at = lines.flatMap((l, i) => (l.cells.some((c) => marks.has(c)) ? [i] : []))
  if (!at.length) return []
  // 隔得一样开的：控件是卡片的最后一行，就在它后面切；是头一行，就在它前面切
  const last = lines[at.at(-1)]
  const isFoot = last.gap === Infinity || (at.length > 1 && last.gap > lines[at.at(-1) - 1]?.gap)
  const cuts = [-1]
  for (let n = 1; n < at.length; n++) {
    const between = Array.from({ length: at[n] - at[n - 1] }, (_, k) => at[n - 1] + k)
    const widest = Math.max(...between.map((i) => lines[i].gap))
    cuts.push(isFoot ? between.find((i) => lines[i].gap === widest) : between.findLast((i) => lines[i].gap === widest))
  }
  cuts.push(lines.length - 1)
  return at.map((mark, n) => ({ lines: lines.slice(cuts[n] + 1, cuts[n + 1] + 1), mark: lines[mark], n }))
}

/**
 * 看板筛得每一竖条只剩一张：上面的标题、工具栏和卡片连成了一串，没有第二张可以比。标题比卡片里面的字靠左（卡片里面要空一点），
 * 隔得也一下子开了许多。是这样的，返回卡片里面那几处空；看不出来的是 null。
 */
function underHead(card) {
  const m = card.lines.indexOf(card.mark)
  const edge = (lines) => Math.min(...lines.flatMap((l) => l.cells.map(left)))
  const below = card.lines.slice(m, -1).map((l) => l.gap)
  let run = Math.min(card.lines[m - 1]?.gap ?? Infinity, below[0] ?? Infinity)
  const jumps = (g) => g > Math.max(run * 1.6, run + 6)
  let end = m
  for (const g of below) { if (jumps(g)) break; run = Math.max(run, g); end++ }
  for (let i = m - 1; i >= 0; i--) {
    const { gap } = card.lines[i]
    if (jumps(gap) && edge([card.lines[i]]) < edge(card.lines.slice(i + 1, end + 1)) - 3) return [run]
    run = Math.max(run, gap)
  }
  return null
}

/** 头一张上面、末一张下面多带进来的（组标题、页脚）去掉：隔得比卡片里面开；和它并排的几张都没有这一行。 */
function trimmed(cards) {
  const inner = (c) => c.lines.slice(0, -1).map((l) => l.gap).filter(Number.isFinite)
  // 头一张可能带着上面的标题，看后面几张里最开的那一处；都只有一张的，看多数
  const later = cards.filter((c) => c.n > 0)
  // 都只有一张的（一排卡片，上面是页头）：头一处空可能是页头和卡片之间的，看后面几处
  const usual = median((later.length ? later.map(inner) : cards.map((c) => underHead(c) ?? (c.lines.length > 2 ? inner(c).slice(1) : inner(c)))).map((gaps) => Math.max(0, ...gaps)))
  const wide = Math.max(usual * 1.6, usual + 6)
  const cut = cards.map((c) => {
    const m = c.lines.indexOf(c.mark)
    let from = m
    while (from > 0 && c.lines[from - 1].gap <= wide) from--
    let to = m
    while (to < c.lines.length - 1 && c.lines[to].gap <= wide) to++
    return { ...c, lines: c.lines.slice(from, to + 1) }
  })
  return cut.map((c) => {
    const beside = cut.filter((o) => o !== c && Math.abs(o.mark.mid - c.mark.mid) <= SLACK)
    const starts = beside.map((o) => o.lines[0].top)
    // 并排的几张从同一个高度开始：比它们都高出一整行的，是上面的标题
    const start = starts.length ? Math.min(...starts) : -Infinity
    const lines = c.lines.filter((l) => l.bottom > start + 2 || l === c.mark)
    return { ...c, lines }
  })
}
