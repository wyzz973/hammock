import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layersOf, strangers } from './layers.mjs'
import { headingOf, nameInRow, rowOfElement, rowsOf, textsInRow } from './rows.mjs'
import { shelf, ROWS } from './testing/shelf.mjs'

const area = [0, 100, 400, 200]
const cell = (x, y, away) => ({ bounds: [x, y, 40, 20], ...(away ? { away } : {}) })

test('没有滚出去的：还是一层，次序不变', () => {
  const cells = [cell(0, 10), cell(0, 120), cell(50, 400)]
  const layers = layersOf(cells)
  assert.equal(layers.length, 1)
  assert.deepEqual(layers[0], cells)
  assert.ok(cells.every((c) => c.pane === null))
})

test('滚出去的和区域外面的叠着：叠着的那几样单独一层，区域里的在一起，不相干的留在原来那一层', () => {
  const title = cell(0, 10), seen = cell(0, 120), hidden = cell(0, 320, area), pager = cell(60, 322), far = cell(60, 600)
  const layers = layersOf([title, seen, hidden, pager, far])
  // 滚出去的占的是 [0,320 40x20]，翻页按钮在它旁边，没有叠着；同样高的一整行才叠得上
  assert.equal(layers.length, 1)
  const wide = { bounds: [0, 320, 300, 20], away: area }
  const again = layersOf([title, seen, hidden, wide, pager, far])
  assert.deepEqual(again.map((l) => l.length), [5, 1])
  assert.deepEqual(again[1], [pager])
  assert.deepEqual([title, seen, hidden, wide, pager, far].map((c) => Boolean(c.pane)), [false, true, true, true, false, false])
})

test('上下两张表各滚各的：叠着的分在两层；并排的几竖条互不相干，还在一层', () => {
  const upper = [0, 100, 400, 100], lower = [0, 220, 400, 100]
  const a = [cell(0, 110), cell(0, 230, upper)], b = [cell(0, 230), cell(0, 340, lower)]
  assert.equal(layersOf([...a, ...b]).length, 2)
  const left = [0, 100, 100, 200], right = [200, 100, 100, 200]
  const c = [{ bounds: [10, 120, 40, 20] }, { bounds: [10, 320, 40, 20], away: left }], d = [{ bounds: [210, 120, 40, 20] }, { bounds: [210, 320, 40, 20], away: right }]
  assert.equal(layersOf([...c, ...d]).length, 1)
})

test('strangers：一样滚出去了，另一样不在那个区域里，才算', () => {
  const hidden = { bounds: [0, 320, 40, 20], scrolledOutOf: area }
  assert.equal(strangers(hidden, { bounds: [60, 320, 40, 20] }), true)
  assert.equal(strangers({ bounds: [60, 320, 40, 20] }, hidden), true)
  assert.equal(strangers(hidden, { bounds: [60, 120, 40, 20] }), false)
  assert.equal(strangers(hidden, { bounds: [60, 340, 40, 20], scrolledOutOf: [0, 100, 400, 200] }), false)
  assert.equal(strangers(hidden, { bounds: [60, 340, 40, 20], scrolledOutOf: [0, 400, 400, 200] }), true)
  assert.equal(strangers({ bounds: [0, 0, 1, 1] }, { bounds: [0, 0, 1, 1] }), false)
})

for (const at of [0, 3, 7]) {
  for (const inside of [false, true]) {
    test(`比窗口长的表：滚到第 ${at + 1} 行，表头${inside ? '跟着滚' : '钉着'}，每一行都认得出来，不和翻页连在一起`, () => {
      const { view, id } = shelf({ at, inside })
      const rows = rowsOf(view).filter((r) => r.cells.some((c) => c.element?.role === 'AXCheckBox'))
      assert.deepEqual(rows.map((r) => textsInRow(r)), ROWS)
      for (const [name] of ROWS) {
        assert.equal(nameInRow(view, id(name, '勾')), name)
        assert.equal(rowOfElement(view, id(name, '勾')), rowOfElement(view, id(name, '下架')))
        const row = rowOfElement(view, id(name, '勾'))
        const price = row.cells.filter((c) => c.text)[2]
        assert.equal(headingOf(view, row, price), '单价', `${name} 的表头`)
      }
      const pager = rowOfElement(view, id('下一页'))
      assert.deepEqual(pager.cells.map((c) => c.element.label), ['上一页', '下一页'])
      assert.equal(rows.filter((r) => r.away).length, view.elements.filter((e) => e.role === 'AXCheckBox' && e.scrolledOutOf).length)
    })
  }
}
