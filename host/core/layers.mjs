/**
 * 滚动区域里滚出去的东西，和界面上别的东西不在一层。零依赖，纯函数。
 *
 * 驱动把滚出去的也给了（scrolledOutOf：那个区域的框），位置照实报：长表格下面没露出来的那几行，和表格外面的“上一页”“下一页”
 * 一样高，按位置看就成了一行。所以分开几层，归行的时候一层归一层的（rows.mjs）。
 *
 *   layersOf(cells)  → 一层一层的 Cell[]，每个 cell 写上 pane：它在哪个有东西滚出去的区域里（那个区域的框），不在的是 null。
 *                      没有东西滚出去的就是原来那一层。cell 要带 bounds，滚出去的带 away（那个区域的框）
 *   strangers(a, b)  → 两样东西只是碰巧叠着、对着：一样滚出去了，另一样不在那个区域里。元素、文字都行
 */
const sameBox = (a, b) => a === b || (Boolean(a && b) && a.every((v, i) => Math.abs(v - b[i]) <= 1))
const within = (box, b) => { const x = b[0] + b[2] / 2, y = b[1] + b[3] / 2; return x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3] }
const overlap = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

export function strangers(a, b) {
  const [p, q] = [a?.scrolledOutOf ?? null, b?.scrolledOutOf ?? null]
  if (!p && !q) return false
  if (p && q) return !sameBox(p, q)
  const other = p ? b : a
  return !Array.isArray(other?.bounds) || !within(p ?? q, other.bounds)
}

/** 滚出去的那些占着哪几块地方。上下左右分开算：合成一整块就把看得见的那一段也盖住了。 */
function spansOf(pane) {
  const [x, y, w, h] = pane.box
  const sides = new Map()
  for (const { away, bounds: b } of pane.cells) {
    if (!away) continue
    const side = b[1] + b[3] / 2 < y ? '上' : b[1] + b[3] / 2 > y + h ? '下' : b[0] + b[2] / 2 < x ? '左' : '右'
    const s = sides.get(side)
    if (!s) sides.set(side, [b[0], b[1], b[0] + b[2], b[1] + b[3]])
    else { s[0] = Math.min(s[0], b[0]); s[1] = Math.min(s[1], b[1]); s[2] = Math.max(s[2], b[0] + b[2]); s[3] = Math.max(s[3], b[1] + b[3]) }
  }
  return [...sides.values()].map(([l, t, r, b]) => [l, t, r - l, b - t])
}

export function layersOf(cells) {
  const panes = []
  for (const c of cells) {
    c.pane = null
    if (c.away && !panes.some((p) => sameBox(p.box, c.away))) panes.push({ box: c.away, cells: [] })
  }
  if (!panes.length) return [cells]
  panes.sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])
  const base = []
  for (const c of cells) {
    const k = c.away ? panes.findIndex((p) => sameBox(p.box, c.away)) : panes.findIndex((p) => within(p.box, c.bounds))
    c.pane = panes[k]?.box ?? null
    ;(panes[k]?.cells ?? base).push(c)
  }
  for (const p of panes) p.spans = spansOf(p)
  const covers = (p, list) => p.spans.some((s) => list.some((c) => overlap(s, c.bounds)))
  // 和滚出去的叠着的那几样（表格下面的翻页、上面的表头），单独一层
  const layer = new Map()
  for (const c of base) layer.set(c, panes.some((p) => covers(p, [c])) ? 1 : 0)
  // 几个区域互不相干的在一层：看板的几竖条常常各滚各的，合起来才是一片
  const shared = []
  for (const p of panes) {
    const n = shared.findIndex((others) => !others.some((q) => covers(p, q.cells) || covers(q, p.cells)))
    if (n >= 0) shared[n].push(p)
    else shared.push([p])
  }
  shared.forEach((list, n) => { for (const p of list) for (const c of p.cells) layer.set(c, n ? n + 1 : 0) })
  return Array.from({ length: shared.length + 1 }, (_, n) => cells.filter((c) => layer.get(c) === n)).filter((list) => list.length)
}
