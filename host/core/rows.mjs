/**
 * 把界面上的东西按“行”归起来：同一行里从左到右有哪些控件、哪些字。零依赖，纯函数。
 *
 * 真实应用的列表里，勾选框和输入框自己多半没有标题，名字、部门、状态是旁边单独的几段文字，而观察包把“能操作的”和“文字”
 * 分成两份，分开看不知道哪个框是谁的。归到一行之后：
 *   - “勾选赵桂英”找得到她那一行的勾选框（actions/targets.mjs）
 *   - 确认卡写得出要删的是哪一项（actions/gate.mjs）
 *
 *   rowsOf(view)               → Row[]，从上到下。每个有位置的元素和文字都在且只在一行里。看板一列一列地排：标题，再是它底下的卡片
 *   rowOfElement(view, id)     → 它在哪一行；没有位置的是 null
 *   nameInRow(view, id)        → 那一行里最认得出它的字（“赵桂英”，不是哪一行都有的“待审批”）；没有是 ''
 *   callingOf(view, element)   → 自己没有标题的控件，人会怎么叫它：“赵桂英”（她那一行的勾选框）、“赵桂英 的金额”（表头是“金额”的那一格）、
 *                                “状态”（左边写着“状态：”的下拉菜单）。有标题的就是标题；叫不出来是 ''
 *   headingOf(view, row, cell) → 这一格上面的表头写着什么；没有表头是 null
 *   textsInRow(row)            → 这一行里单独的几段文字
 *   tickPairs(row)             → 一行里好几个勾选框、各带各的字（两栏选项）：切成一段一段的 cells；不是是 null
 *   Row  = { cells: Cell[], wrappers: ViewElement[], top, bottom, left, right, group, card }，cells 从左到右。Cell = { element } 或者 { text }，
 *          都带 bounds；wrappers 是只起框起来作用、不用写出来的单元格。group 是它上面的组标题（“书房”），没分组的是 ''；
 *          card 有的是一张卡片（cards.mjs）：格子从上到下、从左到右；
 *          board 有的是看板上的一张卡片，或者某一竖条上面的标题：{ k: 第几竖条, grid: 哪一片 }，卡片的 group 就是那个标题；
 *          menu 是真的，是弹出来的菜单里的一项。
 *          有东西滚出去了才有的（layers.mjs）：layer 第几层，两层之间的高低左右不说明什么；pane 在哪个滚动区域里（它的框）；
 *          away 是真的，整行都滚出去了
 *
 * 怎么算一行：
 *   1. 有现成的行（AXRow，网页里能点的一条）就用它：里面的都是这一行的，占几行字都行。
 *   2. 没有的看位置：差不多高、中心对得上的是一行；一个在另一个的高度范围里的也是（按钮居中、左边两行小字）。
 *   3. 旁边的侧栏也有一列字，行距和这张表不一样，有几行会碰巧对上。所以一列对一列地看：错开多少要处处一样，才算同一张表。
 *   4. 不同滚动区里的不算一行。
 *   5. 一排并着几张卡片的，一张卡片算一行（cards.mjs）。
 *   6. 弹出来的菜单盖在别的东西上面，和底下的不是一层：一项算一行，不和底下的字、按钮连在一起。
 *   7. 滚动区域里滚出去的，和区域外面的不是一层（layers.mjs）：长表格没露出来的那几行，不和表格下面的“上一页”连在一起。
 */
import { cardsIn, headsOf } from './cards.mjs'
import { layersOf, strangers } from './layers.mjs'

/** 装着别的东西的架子，自己不是一格。 */
const FRAMES = new Set(['AXWindow', 'AXSheet', 'AXDrawer', 'AXScrollArea', 'AXTable', 'AXOutline', 'AXList', 'AXBrowser', 'AXSplitGroup', 'AXSplitter', 'AXScrollBar', 'AXToolbar', 'AXTabGroup', 'AXWebArea', 'AXLayoutArea', 'AXMenu', 'AXMenuBar'])
const REGIONS = new Set(['AXScrollArea', 'AXWebArea', 'AXTable', 'AXOutline', 'AXList']) // 菜单不算：它盖着的那几样东西不在它里面
const SHELLS = new Set(['AXRow', 'AXOutlineRow'])
/** 一列至少这么多个，才拿来比行距。 */
const COLUMN = 3
/** 找框的时候按高度分段，一段这么高。 */
const BAND = 64
/** 高度差出这么多倍的，不因为“一个在另一个的高度里”算一行：旁边一大块文本框会把半页都串起来。 */
const MAX_RATIO = 4

const isBox = (b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[2] > 0 && b[3] > 0
const midX = (b) => b[0] + b[2] / 2
const midY = (b) => b[1] + b[3] / 2
const inside = (b, x, y) => x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3]
const area = (b) => b[2] * b[3]
const plain = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

const cache = new WeakMap()
function layout(view) {
  if (!view || typeof view !== 'object') return { rows: [], at: new Map() }
  let found = cache.get(view)
  if (!found || found.elements !== view.elements || found.texts !== view.texts) {
    const rows = arrange(view)
    const at = new Map()
    for (const row of rows) {
      for (const cell of row.cells) if (cell.element) at.set(String(cell.element.id), row)
      for (const e of row.wrappers) at.set(String(e.id), row)
    }
    cache.set(view, found = { rows, at, elements: view.elements, texts: view.texts, names: null, titles: null, groups: null })
  }
  return found
}

export const rowsOf = (view) => layout(view).rows
export const rowOfElement = (view, id) => layout(view).at.get(String(id)) ?? null

/** 这一行里的字：文字、下拉菜单和输入框里的内容不算（那是会变的值）。 */
export const textsInRow = (row) => (row?.cells ?? []).map((c) => plain(c.text ?? '')).filter(Boolean)

export function nameInRow(view, id) {
  const all = layout(view)
  const row = all.at.get(String(id))
  if (!row) return ''
  if (row.card) return titleOf(all, row).full
  all.names ??= new Map()
  // 只和差不多长的行比：“正在看 碧水湾”那一条里也写着它的名字，不算重名
  const size = row.cells.length
  let count = all.names.get(size)
  if (!count) {
    all.names.set(size, count = new Map())
    for (const r of all.rows) if (r.cells.length * 4 > size * 3) for (const t of new Set(namesIn(r))) count.set(t, (count.get(t) ?? 0) + 1)
  }
  const words = namesIn(row).filter((t) => /\p{L}/u.test(t))
  const own = words.filter((t) => count.get(t) === 1)
  return own.find((t) => !CODE.test(t) && !AMOUNT.test(t)) ?? own.find((t) => !CODE.test(t)) ?? own[0] ?? words[0] ?? textsInRow(row)[0] ?? ''
}
/**
 * 卡片叫什么：从上往下头一段像名字的字。同一组里好几张都写着的（“自营”“新品”）是角标，往下找。
 * 名字常常做成能点的，点了看详情：左上角头一样就是按钮，而且一张一个样的，是名字；张张都一样的（“⋯”“收藏”）不是。
 * 好几张同名的（三间屋子都有“空调”），full 带上组名：“书房的空调”。看板上那是它到哪一步了，人不这么叫；没分组的也没有。
 * 这两种带上它自己接着写的那一段字：“老孙的山药”。
 */
function titleOf(all, row) {
  if (!all.titles) {
    const cards = all.rows.filter((r) => r.card)
    const lead = (r) => { const { element: e } = r.cells[0]; return ['AXButton', 'AXLink'].includes(e?.role) && /\p{L}/u.test(plain(e.label)) ? plain(e.label) : '' }
    const leads = new Map([...new Set(cards.map((r) => r.card))].map((grid) => { const list = cards.filter((r) => r.card === grid).map(lead); return [grid, list.every(Boolean) && new Set(list).size * 2 > list.length] }))
    const words = new Map(cards.map((r) => [r, [...new Set([...(leads.get(r.card) ? [lead(r)] : []), ...namesIn(r)])].filter((t) => /\p{L}/u.test(t) && !/^[\d¥$€£]/.test(t) && !CODE.test(t))]))
    const mates = (r) => cards.filter((o) => o.group === r.group)
    const badge = (r, t) => { const n = mates(r).filter((o) => words.get(o).includes(t)).length; return n > 2 && n * 10 >= mates(r).length * 3 }
    const own = new Map(cards.map((r) => [r, words.get(r).find((t) => !badge(r, t)) ?? words.get(r)[0] ?? namesIn(r)[0] ?? plain(r.cells.find((c) => plain(c.element?.label))?.element.label)]))
    all.titles = new Map(cards.map((r) => {
      const name = own.get(r)
      const twins = cards.filter((o) => o !== r && own.get(o) === name)
      const next = (o) => words.get(o).find((t) => t !== name) ?? ''
      const by = !twins.length ? '' : r.group && !r.board ? r.group : twins.every((o) => next(o) !== next(r)) ? next(r) : r.group
      return [r, { name, full: by ? `${by}${by.endsWith('的') ? '' : '的'}${name}` : name }]
    }))
  }
  return all.titles.get(row)
}
/** 名字常常做成链接，点进去看。 */
const namesIn = (row) => row.cells.map((c) => plain(c.text ?? (c.element?.role === 'AXLink' ? c.element.label : ''))).filter(Boolean)
/** 份量、用时、日子：“500 克”“25 分钟”“12/24 周四”“100 克×8”。写在头一列也不是名字。 */
const AMOUNT = /^[¥$€£]?\d[\d.,:/×x*+~-]*\s*(?:\p{L}{1,3})?(?:\s*[×x*/]\s*\d+)?(?:\s*(?:周|星期)[一二三四五六日天])?$/iu
/** 编号：“A102”“INV-2031”。人不这么叫。 */
const CODE = /^#?[a-z]{0,4}[-_]?\d[\da-z_-]*$/iu

const TICKS = new Set(['AXCheckBox', 'AXRadioButton', 'AXSwitch', 'AXToggle'])
/** 表头那一行里，除了字还可能是能点的（点一下排序）。 */
const HEADINGS = new Set(['AXButton', 'AXStaticText', 'AXCell', 'AXGroup', 'AXColumn', 'AXMenuButton'])
const headingText = (c) => plain(c.text ?? c.element?.label ?? '')
const sameColumn = (a, b) => a.element?.role === b.element?.role && Math.abs(a.bounds[0] - b.bounds[0]) <= 2 // 卡片没有表头，不用这个

/** 一行里有好几个勾选框，而且每个右边紧跟着字：切成一段一段的，每段是一个勾选框和它后面的字。不是这样的是 null。 */
export function tickPairs(row) {
  const at = row.cells.flatMap((c, i) => (TICKS.has(c.element?.role) ? [i] : []))
  if (at.length < 2 || at.some((i) => plain(row.cells[i].element.label) || !plain(row.cells[i + 1]?.text ?? ''))) return null
  return at.map((i, n) => row.cells.slice(i, at[n + 1]))
}

/** 填值的。 */
const FIELDS = new Set(['AXTextField', 'AXTextArea', 'AXSearchField', 'AXSecureTextField', 'AXComboBox', 'AXPopUpButton', 'AXSlider', 'AXStepper', 'AXIncrementor'])

export function callingOf(view, element) {
  if (plain(element?.label)) return plain(element.label)
  // 没有标题的按钮多半只画着一个图标，不知道按下去是什么（可能是删除），不拿那一行的名字叫它
  if (!element || !(TICKS.has(element.role) || FIELDS.has(element.role) || SHELLS.has(element.role) || ((element.role === 'AXGroup' || element.role === 'AXCell') && canPress(element)))) return ''
  const row = rowOfElement(view, element?.id)
  const cell = row?.cells.find((c) => c.element === element || String(c.element?.id) === String(element.id))
  if (!cell) return ''
  const words = row.cells.filter((c) => plain(c.text ?? ''))
  // 表单：左边紧挨着“状态：”
  const before = row.cells.slice(0, row.cells.indexOf(cell)).findLast((c) => plain(c.text ?? ''))
  if (before && /[:：]$/.test(plain(before.text))) return plain(before.text).replace(/\s*[:：]$/, '')
  const name = nameInRow(view, element.id)
  const ticks = row.cells.filter((c) => TICKS.has(c.element?.role))
  if (TICKS.has(element.role)) {
    if (ticks.length === 1) return name
    // 一行里好几个勾选框，每个右边写着它自己的字：按那个字叫；最左边先写着名字的，带上名字（“张伟 的管理员”）
    const pairs = tickPairs(row)
    if (pairs) {
      const lead = plain(row.cells[0].text ?? '')
      const own = plain(pairs.find((p) => p[0] === cell)[1].text)
      return lead ? `${lead} 的${own}` : own
    }
  }
  const head = FIELDS.has(element.role) || TICKS.has(element.role) ? headingOf(view, row, cell) : null
  if (head) return name && name !== head ? `${name} 的${head}` : head
  // 没有表头：一行里就这一个能填的，拿名字叫它；有好几个，说不清是哪个
  if (!FIELDS.has(element.role)) return name
  const fields = row.cells.filter((c) => c.element && !plain(c.element.label) && FIELDS.has(c.element.role))
  if (fields.length <= 1) return name
  return words.length === fields.length && before ? plain(before.text) : ''
}

/** 卡片里一个控件左边紧挨着的字：“亮度”。卡片的名字不算。 */
function besideIn(view, row, cell) {
  const near = row.cells.filter((c) => c.text && Math.abs(midY(c.bounds) - midY(cell.bounds)) <= cell.bounds[3] / 2 && c.bounds[0] + c.bounds[2] <= cell.bounds[0] + 2).at(-1)
  const text = plain(near?.text).replace(/\s*[:：]$/, '')
  return text && text !== titleOf(layout(view), row).name && /\p{L}/u.test(text) ? text : null
}

/** 能当表头的一行：都是字（能点的也算，点一下排序），左边可以有一个“全选”。 */
const headLike = (r) => r.cells.filter((c) => c.text || (HEADINGS.has(c.element.role) && headingText(c))).length >= 2 &&
  r.cells.every((c, i) => c.text || (HEADINGS.has(c.element.role) && headingText(c)) || (i === 0 && TICKS.has(c.element.role)))
const over = (a, b) => Math.min(a.bounds[0] + a.bounds[2], b.bounds[0] + b.bounds[2]) - Math.max(a.bounds[0], b.bounds[0]) >= Math.min(a.bounds[2], b.bounds[2]) / 2

/**
 * 这一格上面的表头：往上找最近的、能当表头的一行，和它左右对得上的那一格。中间隔着的是同一张表别的行。
 * 整行都是字的表，每一行都像表头：顺着紧挨着、一列一列对得上的往上走，走到头的那一行才是。
 */
export function headingOf(view, row, cell) {
  if (row.card) return besideIn(view, row, cell)
  const heads = headsFor(layout(view), row)
  const outer = (r) => Boolean(row.pane) && r.pane !== row.pane // 钉在滚动区域上面的
  let found = null
  for (let i = heads.length - 1; i >= 0; i--) {
    const r = heads[i]
    if (!outer(r) && r.top >= row.top) continue
    const at = r.cells.find((c) => c !== cell && over(c, cell) && headingText(c))
    if (!found) {
      if (!at || (cell.element && r.cells.some((c) => sameColumn(c, cell)))) continue
      found = { r, at }
      if (cell.element) break
      continue
    }
    const { r: below } = found
    const pinned = outer(r) && !outer(below)
    if (!pinned && r.bottom > below.top + 2) continue
    if ((pinned ? row.pane[1] : below.top) - r.bottom > (below.bottom - below.top) * 1.5) break
    // 勾选框和按钮上面本来就没有表头：只看字的那几格对不对得上
    const words = below.cells.filter((c) => plain(c.text ?? ''))
    const own = words.length > 1 ? words : below.cells
    if (!at || own.filter((c) => r.cells.some((o) => over(o, c))).length < own.length * 0.6) break
    found = { r, at }
  }
  return found ? headingText(found.at) : null
}

/**
 * 找表头的时候看哪几行，从上到下。有东西滚出去的区域里，位置和外面的比不出上下：先看同一个区域里的，再看钉在区域上面的
 * （滚动时不动的表头）。不在这种区域里的，滚出去的都不算。
 */
function headsFor(all, row) {
  all.heads ??= all.rows.filter(headLike)
  if (!all.rows.some((r) => r.layer !== undefined)) return all.heads
  all.headsBy ??= new Map()
  if (!all.headsBy.has(row.pane)) {
    all.headsBy.set(row.pane, !row.pane ? all.heads.filter((r) => !r.away)
      : [...all.heads.filter((r) => r.pane !== row.pane && !r.away && r.bottom <= row.pane[1] + 4), ...all.heads.filter((r) => r.pane === row.pane)])
  }
  return all.headsBy.get(row.pane)
}

function arrange(view) {
  const elements = view.elements ?? []
  const regions = elements.filter((e) => REGIONS.has(e.role) && isBox(e.bounds)).map((e) => ({ bounds: e.bounds, scrolledOutOf: e.scrolledOutOf }))
  const cells = []
  const add = (own, from, kind) => {
    const away = isBox(from.scrolledOutOf) ? from.scrolledOutOf : null
    cells.push({ ...own, bounds: from.bounds, kind, away })
    if (away && !regions.some((r) => r.bounds.every((v, i) => v === away[i]))) regions.push({ bounds: away })
  }
  for (const e of elements) if (isBox(e.bounds) && !FRAMES.has(e.role)) add({ element: e }, e, e.role)
  for (const t of view.texts ?? []) if (isBox(t?.bounds) && plain(t.text)) add({ text: plain(t.text) }, t, 'text')
  regions.sort((a, b) => area(a.bounds) - area(b.bounds))
  const regionAt = (c) => regions.findIndex((r) => (c.away && r.bounds.every((v, i) => v === c.away[i])) ||
    (r.bounds !== c.bounds && inside(r.bounds, midX(c.bounds), midY(c.bounds)) && !strangers(r, { bounds: c.bounds, scrolledOutOf: c.away })))
  for (const c of cells) c.region = regionAt(c)
  const layers = layersOf(cells)
  if (layers.length === 1 && !cells.some((c) => c.away)) return columnByColumn(arranged(cells))
  const rows = layers.flatMap((list, layer) => arranged(list).map((row) => Object.assign(row, { layer })))
  return columnByColumn(rows.sort((a, b) => a.top - b.top || a.left - b.left))
}

/** 一层里的东西归成行。 */
function arranged(cells) {
  cells.forEach((c, i) => { c.i = i; c.column = null })

  // 现成的行：里面的都归它
  const menu = cells.filter((c) => c.kind === 'AXMenuItem')
  const shells = shellsOf(cells)
  const parent = cells.map((_, i) => i)
  const root = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }
  const join = (a, b) => { parent[root(b.i)] = root(a.i) }
  const housed = new Set()
  for (const item of menu) {
    housed.add(item.i)
    // 菜单项里面的那几个字也单独列了一遍的，是它的
    for (const c of cells) if (c.text && !housed.has(c.i) && holds(item, c) && plain(item.element.label).includes(c.text)) { join(item, c); housed.add(c.i) }
  }
  const bands = new Map() // 每一段高度上有哪些框，不用每样东西都把所有的框看一遍
  for (const s of shells) for (let b = Math.floor(s.bounds[1] / BAND); b <= Math.floor((s.bounds[1] + s.bounds[3]) / BAND); b++) bands.set(b, [...(bands.get(b) ?? []), s])
  for (const c of cells) {
    const shell = SHELLS.has(c.kind) || housed.has(c.i) ? null : bands.get(Math.floor(midY(c.bounds) / BAND))?.find((s) => s !== c && holds(s, c))
    if (shell) { join(shell, c); housed.add(c.i) }
  }
  for (const s of shells) housed.add(s.i)

  // 一排并着几张卡片的：一张一行
  const cards = cardsIn(cells.filter((c) => !housed.has(c.i)))
  for (const card of cards) for (const c of card.cells) { join(card.cells[0], c); housed.add(c.i) }
  const cardAt = new Map(cards.map((card) => [root(card.cells[0].i), card]))
  // 看板每一竖条上面的标题，一条一行
  const heads = headsOf(cards, cells.filter((c) => !housed.has(c.i)))
  for (const head of heads) for (const c of head.cells) { join(head.cells[0], c); housed.add(c.i) }
  const headAt = new Map(heads.map((head) => [root(head.cells[0].i), head]))
  const titleOver = (card) => heads.find((h) => h.grid === card.grid && h.k === card.k)?.title

  // 其余的看位置
  const free = cells.filter((c) => !housed.has(c.i))
  const steps = new Map()
  for (const column of columnsOf(free)) for (const c of column.cells) if (!c.column || c.column.cells.length < column.cells.length) c.column = column
  free.sort((a, b) => a.bounds[1] - b.bounds[1])
  for (let i = 0; i < free.length; i++) {
    const a = free[i]
    for (let k = i + 1; k < free.length && free[k].bounds[1] < a.bounds[1] + a.bounds[3]; k++) {
      const b = free[k]
      if (a.region !== b.region || a.column === b.column && a.column || !level(a.bounds, b.bounds) || stacked(a.bounds, b.bounds)) continue
      if (a.column && b.column && !inStep(a.column, b.column, steps)) continue
      join(a, b)
    }
  }

  const rows = new Map()
  for (const c of cells) {
    const r = root(c.i)
    if (!rows.has(r)) rows.set(r, [])
    rows.get(r).push(c)
  }
  return grouped([...rows].map(([r, list]) => {
    const card = cardAt.get(r)
    const where = { ...(list[0].pane ? { pane: list[0].pane } : {}), ...(list.every((c) => c.away) ? { away: true } : {}) }
    if (card) {
      const over = titleOver(card)
      return { cells: card.cells.map(({ element, text, bounds }) => (element ? { element, bounds } : { text, bounds })), wrappers: [], ...boxOf(card.cells), card: card.grid, ...where, ...(over ? { board: { k: card.k, grid: card.grid }, over } : {}) }
    }
    const head = headAt.get(r)
    // 只是把别的框起来、自己什么都没写也按不动的那一层（单元格、分组），有了里面的就不用它
    const kept = list.length > 1 ? list.filter((c) => !isWrapper(c, list)) : list
    kept.sort((a, b) => Number(shells.includes(b)) - Number(shells.includes(a)) || a.bounds[0] - b.bounds[0] || a.bounds[1] - b.bounds[1])
    return {
      cells: kept.map(({ element, text, bounds }) => (element ? { element, bounds } : { text, bounds })),
      wrappers: list.filter((c) => !kept.includes(c)).map((c) => c.element),
      ...boxOf(kept),
      ...where,
      ...(list.some((c) => SHELLS.has(c.kind)) ? { shell: true } : {}),
      ...(list.some((c) => c.kind === 'AXMenuItem') ? { menu: true } : {}),
      ...(head ? { board: { k: head.k, grid: head.grid }, over: head.title } : {}),
    }
  }))
}

const boxOf = (cells) => ({
  top: Math.min(...cells.map((c) => c.bounds[1])), bottom: Math.max(...cells.map((c) => c.bounds[1] + c.bounds[3])),
  left: Math.min(...cells.map((c) => c.bounds[0])), right: Math.max(...cells.map((c) => c.bounds[0] + c.bounds[2])),
})

const titleIn = (row) => row.cells.map((c) => plain(c.text ?? c.element?.label)).find((t) => /\p{L}/u.test(t)) ?? ''
/** 从上到下排好（并排的卡片从左到右），记下每一行上面的组标题。 */
function grouped(rows) {
  // 并排的几张，头一行有的是开关、有的只有字、有的顶上还有角标，高低差一点：按同一排里最高的算
  const cards = rows.filter((r) => r.card).sort((a, b) => a.top - b.top)
  cards.forEach((r, i) => { const before = cards[i - 1]; if (before && (Math.min(r.bottom, before.bottom) - r.top) * 5 > Math.max(r.bottom - r.top, before.bottom - before.top) * 3) r.top = before.top })
  rows.sort((a, b) => a.top - b.top || a.left - b.left)
  const kindOf = (r) => (r.card || r.shell || r.board ? null : r.cells.map((c) => c.element?.role).find((k) => k === 'AXDisclosureTriangle' || k === 'AXHeading') ?? null)
  const heads = rows.filter(kindOf)
  for (const r of rows) {
    r.group = ''
    if (heads.includes(r)) { r.head = titleIn(r); continue }
    if (r.menu) continue
    if (r.board) { // 看板：卡片是哪一条的，看它上面的标题
      if (r.card) r.group = r.over
      else r.head = r.over
      delete r.over
      continue
    }
    // 卡片上面单独一行字，也是组标题；有正经小标题的，那一行字只是说明（“共 14 个设备”）
    const above = r.card ? rows.filter((h) => !h.card && !h.shell && h.bottom <= r.top + 2 && h.left >= r.card.left - 60 && h.left <= r.card.left + 80) : []
    const over = r.card ? above.filter(kindOf).at(-1) ?? above.filter((h) => h.cells.every((c) => c.text)).at(-1)
      : heads.filter((h) => h.top < r.top && h.left >= r.left - 80 && h.left <= r.left + 40 && heads.some((o) => o !== h && kindOf(o) === kindOf(h) && Math.abs(o.left - h.left) <= 2)).at(-1)
    if (over) r.group = titleIn(over)
  }
  return rows
}
/** 看板一列一列地排：标题，再是它底下的卡片，从上到下；整片放在它最上面那一行的位置。 */
function columnByColumn(rows) {
  if (!rows.some((r) => r.board)) return rows
  const placed = new Set()
  return rows.flatMap((r) => {
    if (!r.board) return [r]
    if (placed.has(r.board.grid)) return []
    placed.add(r.board.grid)
    return rows.filter((o) => o.board?.grid === r.board.grid).sort((a, b) => a.board.k - b.board.k || a.top - b.top)
  })
}

const holds = (outer, c) => inside(outer.bounds, midX(c.bounds), midY(c.bounds)) && area(outer.bounds) >= area(c.bounds)
const isBlank = (e) => !plain(e.label) && !plain(e.value)
const canPress = (e) => (e.actions ?? []).some((a) => /Press|Pick|Confirm/.test(a))
/** 网页里的一条列表常常是一个能点的分组，自己没有标题。再高就是整块的版面了。 */
const TALLEST = 160

/** 当一行用的框，从小到大：AXRow，和装着别的东西、能点、自己什么都没写的分组。里面还装着好几个框的，是版面，不算。 */
function shellsOf(cells) {
  const out = []
  const some = cells.filter((c) => SHELLS.has(c.kind) || (['AXGroup', 'AXCell'].includes(c.kind) && isBlank(c.element) && canPress(c.element) && c.bounds[3] <= TALLEST))
  for (const c of some.sort((a, b) => area(a.bounds) - area(b.bounds))) {
    if (!SHELLS.has(c.kind) && (out.filter((s) => holds(c, s)).length > 1 || !cells.some((o) => o !== c && holds(c, o)))) continue
    out.push(c)
  }
  return out
}

function isWrapper(c, list) {
  if (!c.element || !['AXCell', 'AXGroup'].includes(c.kind) || !isBlank(c.element) || canPress(c.element)) return false
  return list.some((o) => o !== c && holds(c, o))
}

/** 高矮差不多的，中心要对上；一高一矮的，矮的中心在高的范围里。 */
function level(a, b) {
  const [low, tall] = a[3] <= b[3] ? [a, b] : [b, a]
  if (tall[3] > low[3] * MAX_RATIO) return false
  const off = Math.abs(midY(a) - midY(b))
  return tall[3] >= low[3] * 1.5 ? off <= tall[3] / 2 : off <= low[3] * 0.4
}
/** 左右叠在一起的是一上一下两行字，不是一行；一个套着另一个的不算叠。 */
function stacked(a, b) {
  const over = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])
  return over > Math.min(a[2], b[2]) / 2 && Math.abs(midY(a) - midY(b)) > 4 && Math.max(a[3], b[3]) < Math.min(a[3], b[3]) * 2
}

/** 同一种东西、左边（或者右边、中间）对齐、上下不重叠的一列。 */
function columnsOf(cells) {
  const out = []
  const kinds = new Map()
  for (const c of cells) {
    const key = `${c.kind}|${c.region}`
    if (!kinds.has(key)) kinds.set(key, [])
    kinds.get(key).push(c)
  }
  for (const list of kinds.values()) {
    if (list.length < COLUMN) continue
    for (const edge of [(b) => b[0], (b) => b[0] + b[2], midX]) {
      const sorted = [...list].sort((a, b) => edge(a.bounds) - edge(b.bounds))
      for (let i = 0; i < sorted.length;) {
        let k = i + 1
        while (k < sorted.length && edge(sorted[k].bounds) - edge(sorted[i].bounds) <= 2) k++
        const group = sorted.slice(i, k).sort((a, b) => midY(a.bounds) - midY(b.bounds))
        const apart = group.every((c, n) => n === 0 || midY(c.bounds) - midY(group[n - 1].bounds) > c.bounds[3] / 2)
        if (group.length >= COLUMN && apart) out.push({ cells: group, mids: group.map((c) => midY(c.bounds)), id: out.length })
        i = k
      }
    }
  }
  return out
}

/** 两列是不是同一张表的：短的那一列，每一格离长的那一列最近的一格差多少，八成以上要差得一样多。 */
function inStep(a, b, memo) {
  const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
  let same = memo.get(key)
  if (same === undefined) {
    const [short, long] = a.mids.length <= b.mids.length ? [a.mids, b.mids] : [b.mids, a.mids]
    let k = 0
    const off = short.map((y) => { // 两列都是从上到下排好的，跟着往下走就行
      while (k + 1 < long.length && Math.abs(long[k + 1] - y) <= Math.abs(long[k] - y)) k++
      return long[k] - y
    }).sort((x, y) => x - y)
    const middle = off[off.length >> 1]
    same = off.filter((d) => Math.abs(d - middle) <= 2.5).length >= off.length * 0.8
    memo.set(key, same)
  }
  return same
}
