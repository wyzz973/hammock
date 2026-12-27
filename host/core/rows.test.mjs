import assert from 'node:assert/strict'
import { test } from 'node:test'
import { callingOf, nameInRow, rowOfElement, rowsOf, textsInRow } from './rows.mjs'
import { board, COLUMNS, MENU } from './testing/board.mjs'

let seq = 0
const el = (role, bounds, extra = {}) => ({ id: String(++seq), role, label: null, value: null, bounds, actions: ['AXPress'], enabled: true, ...extra })
const word = (text, x, y, w = 60, h = 16) => ({ text, bounds: [x, y, w, h], role: 'AXStaticText' })
const show = (row) => row.cells.map((c) => c.text ?? `${c.element.role.slice(2)}${c.element.label ? ` ${c.element.label}` : ''}`).join(' | ')

const PEOPLE = [['赵桂英', '市场部', '待审批'], ['李涛', '人事部', '待审批'], ['王磊', '财务部', '已通过'], ['冯洋', '市场部', '待审批'], ['郭明', '法务部', '已驳回']]

/** 真实应用里的样子：勾选框、金额没有标题，名字是旁边的字。 */
function table({ pitch = 28, top = 200, left = 200, people = PEOPLE } = {}) {
  const elements = [], texts = []
  people.forEach(([name, dept, state], i) => {
    const y = top + i * pitch
    elements.push(el('AXCheckBox', [left, y + 2, 16, 16], { checked: false }))
    texts.push(word(name, left + 30, y + 2), word(dept, left + 110, y + 2))
    elements.push(el('AXTextField', [left + 200, y, 80, 20], { value: `${i}00.00` }))
    texts.push(word(state, left + 300, y + 2))
    elements.push(el('AXButton', [left + 380, y - 1, 50, 22], { label: '查看' }))
  })
  return { elements, texts }
}

test('没有标题的勾选框和旁边的名字归到一行', () => {
  const view = table()
  const rows = rowsOf(view)
  assert.equal(rows.length, 5)
  assert.equal(show(rows[1]), 'CheckBox | 李涛 | 人事部 | TextField | 待审批 | Button 查看')
  const box = view.elements[3]
  assert.equal(rowOfElement(view, box.id), rows[1])
  assert.equal(nameInRow(view, box.id), '李涛', '“待审批”哪一行都有，不是名字')
  assert.deepEqual(textsInRow(rows[4]), ['郭明', '法务部', '已驳回'])
})

test('旁边的侧栏行距不一样：有几行碰巧对上，也不混进来', () => {
  const view = table()
  for (let i = 0; i < 12; i++) { view.elements.push(el('AXRow', [20, 196 + i * 24, 140, 24])); view.texts.push(word(`部门${i}`, 30, 200 + i * 24)) }
  const rows = rowsOf(view)
  assert.equal(show(rows.find((r) => textsInRow(r).includes('李涛'))), 'CheckBox | 李涛 | 人事部 | TextField | 待审批 | Button 查看')
  assert.equal(show(rows.find((r) => textsInRow(r).includes('部门3'))), 'Row | 部门3')
  // 侧栏只是几段字，没有现成的行
  const bare = table()
  for (let i = 0; i < 12; i++) bare.texts.push(word(`部门${i}`, 30, 200 + i * 24))
  for (const r of rowsOf(bare)) assert.ok(textsInRow(r).every((t) => !t.startsWith('部门')) || r.cells.length === 1, show(r))
})

test('行距一样、各在各的滚动区里：不是一行', () => {
  const view = table()
  for (let i = 0; i < 5; i++) view.texts.push(word(`部门${i}`, 30, 202 + i * 28))
  view.elements.push(el('AXScrollArea', [20, 190, 150, 300]), el('AXScrollArea', [190, 190, 460, 300]))
  assert.equal(show(rowsOf(view).find((r) => textsInRow(r).includes('李涛'))), 'CheckBox | 李涛 | 人事部 | TextField | 待审批 | Button 查看')
})

test('现成的行：几行字、按钮都归它，只起框起来作用的单元格不写', () => {
  const view = { elements: [], texts: [] }
  for (const [i, [who, about, when]] of [['王五', '关于付款流程的几点疑问', '昨天'], ['李四', '好的', '周一']].entries()) {
    const y = 100 + i * 60
    view.elements.push(el('AXRow', [0, y, 400, 60], { selected: i === 0, actions: [] }), el('AXCell', [0, y, 400, 60], { actions: [] }), el('AXButton', [350, y + 20, 40, 20], { label: '删除' }))
    view.texts.push(word(who, 20, y + 6), word(about, 20, y + 26, 200), word(when, 300, y + 6))
  }
  assert.deepEqual(rowsOf(view).map(show), ['Row | 王五 | 关于付款流程的几点疑问 | 昨天 | Button 删除', 'Row | 李四 | 好的 | 周一 | Button 删除'])
})

test('没有现成的行，两行小字配一个居中的按钮：还是一行；上一行的下半句不串到下一行', () => {
  const view = { elements: [], texts: [] }
  for (const [i, [who, last]] of [['王五', '周五交付可以'], ['李四', '好的'], ['评审组', '改到四点']].entries()) {
    const y = 100 + i * 50
    view.texts.push(word(who, 20, y), word(last, 20, y + 18, 120))
    view.elements.push(el('AXButton', [300, y + 4, 50, 26], { label: '删除' }))
  }
  assert.deepEqual(rowsOf(view).map(show), ['王五 | 周五交付可以 | Button 删除', '李四 | 好的 | Button 删除', '评审组 | 改到四点 | Button 删除'])
})

test('表单：标签和右边的输入框是一行，上下两行不串；一大块正文不把旁边的都串起来', () => {
  const view = {
    elements: [el('AXTextField', [100, 98, 200, 22]), el('AXPopUpButton', [100, 128, 200, 24], { value: '全部' }), el('AXTextArea', [100, 160, 400, 240])],
    texts: [word('主题：', 20, 101), word('类型：', 20, 132), word('正文：', 20, 162), word('字数 0', 20, 300), word('草稿', 20, 340)],
  }
  assert.deepEqual(rowsOf(view).map(show), ['主题： | TextField', '类型： | PopUpButton', '正文：', '字数 0', '草稿'].toSpliced(2, 0, 'TextArea'))
})

test('筛得只剩一行、没有位置的、空的观察包', () => {
  const one = table({ people: [PEOPLE[3]] })
  assert.deepEqual(rowsOf(one).map(show), ['CheckBox | 冯洋 | 市场部 | TextField | 待审批 | Button 查看'])
  const lost = { elements: [el('AXButton', null, { label: '好' })], texts: [{ text: '没有位置' }] }
  assert.deepEqual(rowsOf(lost), [])
  assert.equal(rowOfElement(lost, lost.elements[0].id), null)
  assert.equal(nameInRow(lost, lost.elements[0].id), '')
  assert.deepEqual(rowsOf(null), [])
  assert.deepEqual(rowsOf({}), [])
})

test('三千个元素的表，几十毫秒之内排完', () => {
  const people = Array.from({ length: 1000 }, (_, i) => [`某人${i}`, `部门${i % 9}`, ['待审批', '已通过'][i % 2]])
  let best = Infinity
  for (let i = 0; i < 3; i++) {
    const view = table({ people })
    const t0 = performance.now()
    assert.equal(rowsOf(view).length, 1000)
    best = Math.min(best, performance.now() - t0)
  }
  assert.ok(best < 200, `最快 ${best.toFixed(0)} 毫秒`)
})

test('没有标题的控件叫什么：名字、名字加表头、左边的标签', () => {
  const view = table()
  view.texts.push(word('姓名', 230, 172), word('部门', 310, 172), word('金额', 400, 172), word('状态', 500, 172), word('共 5 条', 230, 120))
  const [box, amount, button] = view.elements.slice(3, 6)
  assert.equal(callingOf(view, box), '李涛')
  assert.equal(callingOf(view, amount), '李涛 的金额')
  assert.equal(callingOf(view, button), '查看', '有标题的就是标题')
  assert.equal(callingOf(view, view.elements.at(-2)), '郭明 的金额', '隔着四行也找得到表头')
  // 表头是能点的按钮
  const native = table()
  native.elements.push(el('AXButton', [230, 172, 80, 24], { label: '姓名' }), el('AXButton', [400, 172, 80, 24], { label: '金额' }))
  assert.equal(callingOf(native, native.elements[4]), '李涛 的金额')
  // 没有表头，一行里只有这一个能填的
  assert.equal(callingOf(table(), table().elements[1]), '')
  const plainTable = table()
  assert.equal(callingOf(plainTable, plainTable.elements[1]), '赵桂英')

  const form = {
    elements: [el('AXPopUpButton', [100, 98, 120, 24], { value: '全部' }), el('AXTextField', [320, 98, 120, 22]), el('AXTextField', [100, 138, 120, 22])],
    texts: [word('状态：', 20, 101), word('姓名：', 250, 101), word('备注', 20, 141)],
  }
  assert.deepEqual(form.elements.map((e) => callingOf(form, e)), ['状态', '姓名', '备注'])
  assert.equal(callingOf(form, el('AXTextField', null)), '')
  // 只画着图标的按钮（可能是删除）：不拿那一行的名字叫它
  const icon = el('AXButton', [660, 230, 20, 20])
  view.elements.push(icon)
  const again = { elements: view.elements, texts: [...view.texts] }
  assert.equal(rowOfElement(again, icon.id), rowOfElement(again, box.id))
  assert.equal(callingOf(again, icon), '')
})

test('网页里能点的一条：没有标题的分组当一行用；整块能点的版面不算', () => {
  const view = { elements: [el('AXGroup', [0, 90, 400, 150])], texts: [] }
  for (const [i, [who, about, when]] of [['王五', '关于付款流程的几点疑问', '昨天'], ['李四', '好的', '周一']].entries()) {
    const y = 90 + i * 76
    view.elements.push(el('AXGroup', [0, y, 400, 74]))
    view.texts.push(word(who, 60, y + 8), word(about, 60, y + 28, 200), word('点开查看全文', 60, y + 50, 200), word(when, 340, y + 8))
  }
  assert.deepEqual(rowsOf(view).slice(-2).map(show), ['Group | 王五 | 关于付款流程的几点疑问 | 点开查看全文 | 昨天', 'Group | 李四 | 好的 | 点开查看全文 | 周一'])
  assert.equal(callingOf(view, view.elements[2]), '李四')
})

test('一行里有勾选框、有两个按钮的表：每一行都认得自己的表头，不只头一行', () => {
  const view = { elements: [], texts: [word('品名', 60, 60), word('种类', 160, 60), word('单价', 260, 60)] }
  for (const [i, [name, kind]] of [['苹果', '水果'], ['白菜', '蔬菜'], ['萝卜', '蔬菜'], ['梨', '水果']].entries()) {
    const y = 90 + i * 30
    view.elements.push(el('AXCheckBox', [20, y, 16, 16], { checked: false }), el('AXTextField', [260, y, 60, 20], { value: `${i + 1}.50` }), el('AXButton', [460, y, 50, 22], { label: '上架' }), el('AXButton', [520, y, 70, 22], { label: '收藏' }))
    view.texts.push(word(name, 60, y), word(kind, 160, y))
  }
  assert.deepEqual(view.elements.filter((e) => e.role === 'AXTextField').map((e) => callingOf(view, e)), ['苹果 的单价', '白菜 的单价', '萝卜 的单价', '梨 的单价'])
})

test('一行叫什么：名字做成了链接也认得，前面的编号不是名字；别处那一条里也写着它，不算重名', () => {
  const view = { elements: [], texts: [word('编号', 40, 60), word('小区', 110, 60), word('户型', 230, 60)] }
  for (const [i, [no, name, kind]] of [['A102', '春晓园', '两居'], ['A205', '竹影轩', '一居'], ['B118', '听松里', '两居']].entries()) {
    const y = 90 + i * 34
    view.texts.push(word(no, 40, y), word(kind, 230, y))
    view.elements.push(el('AXLink', [110, y, 70, 20], { label: name }), el('AXButton', [400, y, 60, 22], { label: '收藏' }), el('AXButton', [470, y, 60, 22], { label: '预约' }))
  }
  view.texts.push(word('正在看', 40, 400), word('春晓园', 110, 400))
  view.elements.push(el('AXButton', [400, 400, 60, 22], { label: '收藏' }))
  assert.deepEqual(view.elements.filter((e) => e.label === '预约').map((e) => nameInRow(view, e.id)), ['春晓园', '竹影轩', '听松里'])
  // 只有编号的，就叫编号
  const codes = { elements: ['INV-2031', 'INV-2032', 'INV-2033'].map((_, i) => el('AXCheckBox', [20, 90 + i * 30, 16, 16])), texts: ['INV-2031', 'INV-2032', 'INV-2033'].flatMap((t, i) => [word(t, 60, 90 + i * 30), word('待付款', 200, 90 + i * 30)]) }
  assert.deepEqual(codes.elements.map((e) => nameInRow(codes, e.id)), ['INV-2031', 'INV-2032', 'INV-2033'])
})

test('看板：一张卡片一行，是哪一列的看它上面的标题；标题一列一行，折着的那一列也有', () => {
  const { view, at } = board()
  const rows = rowsOf(view)
  const cards = rows.filter((r) => r.card)
  assert.equal(cards.length, 8)
  assert.deepEqual(cards.map((r) => `${r.group}/${r.cells[0].element.label}`).sort(), ['待装箱/苹果', '待装箱/梨', '待装箱/香蕉', '等纸箱/白菜', '等纸箱/土豆', '装好了/苹果', '装好了/西瓜', '装好了/冬瓜'].sort())
  assert.deepEqual(rows.filter((r) => r.board && !r.card).map((r) => r.head).sort(), ['待装箱', '等纸箱', '装好了', '送走了'].sort())
  assert.equal(rowOfElement(view, at['展开 送走了']).head, '送走了')
  // 工具栏那一行还是一行
  assert.deepEqual(rows[0].cells.map((c) => c.text ?? c.element.label), ['新开一单', '今天 周四'])
})

test('有一列空着：标题照样认得；上面那一行字不是每一列都有的，不是看板', () => {
  const empty = board({ columns: [COLUMNS[0], ['等纸箱', []], COLUMNS[2]] })
  assert.deepEqual(rowsOf(empty.view).filter((r) => r.head).map((r) => r.head).sort(), ['待装箱', '等纸箱', '装好了'].sort())
  const one = board()
  one.view.texts = one.view.texts.filter((t) => !['等纸箱', '装好了', '送走了', '2 单', '4 单'].includes(t.text))
  assert.ok(rowsOf(one.view).every((r) => !r.board))
})

test('详情从右边拉出来，标题和看板的标题在一条线上：不算哪一列的', () => {
  const { view, at } = board({ detail: { title: '老孙的苹果', fields: [['哪天送', 'AXPopUpButton', '周六'], ['备注', 'AXTextArea', '']] } })
  const own = rowOfElement(view, at.关上)
  assert.ok(!own.board)
  assert.deepEqual(own.cells.map((c) => c.text ?? c.element.label), ['老孙的苹果', '关上'])
  assert.equal(rowsOf(view).filter((r) => r.board && !r.card).length, 4)
})

test('弹出来的菜单盖在别的卡片上面：一项一行，底下的卡片还是原来的样子', () => {
  const { view, at } = board({ menu: { on: '小吴/梨', items: MENU, sub: ['待装箱', '等纸箱', '装好了', '送走了'] } })
  const items = view.elements.filter((e) => e.role === 'AXMenuItem')
  assert.equal(items.length, MENU.length + 4)
  for (const e of items) assert.deepEqual(rowOfElement(view, e.id).cells.map((c) => c.element.label), [e.label])
  assert.deepEqual(rowsOf(view).filter((r) => r.card).map((r) => r.cells.length), rowsOf(board().view).filter((r) => r.card).map((r) => r.cells.length))
  assert.equal(nameInRow(view, at['小吴/香蕉'].name), '香蕉')
})

test('卡片的名字做成了按钮的，就叫那个名字；两张同名的，带上它写着的是谁的', () => {
  const { view, at } = board()
  assert.equal(nameInRow(view, at['小吴/梨'].more), '梨')
  assert.equal(nameInRow(view, at['老孙/苹果'].more), '老孙的苹果')
  assert.equal(nameInRow(view, at['何婶/苹果'].more), '何婶的苹果')
  // 张张都一样的不是名字
  const same = board({ columns: COLUMNS.map(([t, cards]) => [t, cards && cards.map((c) => ({ ...c, name: '收藏' }))]) })
  assert.match(nameInRow(same.view, '2'), /老孙$/)
})
