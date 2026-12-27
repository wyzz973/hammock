import test from 'node:test'
import assert from 'node:assert/strict'

import { callingOf, nameInRow, rowOfElement, rowsOf } from './rows.mjs'
import { board } from './testing/board.mjs'

/**
 * 一片一片的卡片：每组一个小标题（三角加一段字），下面三列。卡片：头一行开关和名字，第二行状态，第三行几个按钮和“更多”。
 * 组：[组名, [{ name, on, says, has: ['−', '+'], badge }]]；只写组名的是收着的。
 */
function garden(groups, { cols = 3, pitch = 280, x0 = 200, tree = 'AXDisclosureTriangle', more = '更多' } = {}) {
  const elements = [], texts = []
  let id = 1, y = 60
  const add = (role, label, x, top, w, more = {}) => { elements.push({ id: String(id), role, ...(label ? { label } : {}), bounds: [x, top, w, 22], actions: ['AXPress'], ...more }); return String(id++) }
  const word = (text, x, top, w = 90) => texts.push({ text, bounds: [x, top, w, 16] })
  const at = {}
  for (const [title, plants] of groups) {
    if (title) {
      if (tree) add(tree, null, x0, y, 20, { value: plants ? '1' : '0' })
      word(title, x0 + 26, y + 3, 60)
      y += 30
    }
    ;(plants ?? []).forEach((p, i) => {
      const [x, top] = [x0 + (i % cols) * pitch, y + Math.floor(i / cols) * 88]
      const own = {}
      if (p.on !== undefined) own.box = add('AXCheckBox', null, x + 8, top + 6, 34, { checked: p.on })
      if (p.badge) word(p.badge, x + 52, top - 8, 30)
      word(p.name, x + 52, top + 8)
      word(p.says ?? '还好', x + 52, top + 28, 150)
      ;(p.has ?? []).forEach((b, k) => { own[b] = add('AXButton', b, x + 52 + k * 50, top + 50, 40) })
      if (more) own.more = add('AXButton', more, x + 220, top + 50, 44)
      at[`${title}/${p.name}`] = own
    })
    y += Math.ceil((plants?.length ?? 0) / cols) * 88 + 4
  }
  return { view: { elements, texts, windowSize: { width: 1080, height: 900 } }, at }
}

const GROUPS = [
  ['温室', [
    { name: '番茄', on: true, says: '浇着 · 24° · 湿润', has: ['−', '+'] },
    { name: '黄瓜', on: false, says: '停着 · 22° · 干', has: ['−', '+'] },
    { name: '遮阳布', says: '拉开着', has: ['拉开', '拉上'] },
    { name: '喷头', on: true, says: '开着 · 小' },
  ]],
  ['露台', [
    { name: '薄荷', on: false, says: '停着 · 湿润' },
    { name: '番茄', on: true, says: '浇着 · 19° · 湿润', has: ['−', '+'] },
    { name: '遮阳布', says: '拉上了', has: ['拉开', '拉上'] },
  ]],
  ['地窖', null],
]
/** 每一张卡片叫什么，照“更多”那个按钮旁边的字认。 */
const namesIn = ({ view, at }) => Object.values(at).map((own) => nameInRow(view, own.more))

test('一排并着三张卡片：一张算一行，从上到下、从左到右；组标题认得出，收着的那组没有卡片', () => {
  const { view, at } = garden(GROUPS)
  const cards = rowsOf(view).filter((r) => r.card)
  assert.deepEqual(cards.map((r) => `${r.group}/${r.cells.find((c) => c.text).text}`), ['温室/番茄', '温室/黄瓜', '温室/遮阳布', '温室/喷头', '露台/薄荷', '露台/番茄', '露台/遮阳布'])
  // 每张卡片上的东西都在一起，没有串到隔壁
  for (const own of Object.values(at)) assert.equal(new Set(Object.values(own).map((id) => rowOfElement(view, id))).size, 1)
  assert.equal(new Set(cards).size, 7)
})

test('卡片叫什么：头一段字；两个地方都有的带上组名，开关、加减号旁边的都跟着这么叫', () => {
  const { view, at } = garden(GROUPS)
  assert.deepEqual(namesIn({ view, at }), ['温室的番茄', '黄瓜', '温室的遮阳布', '喷头', '薄荷', '露台的番茄', '露台的遮阳布'])
  assert.equal(nameInRow(view, at['露台/番茄']['+']), '露台的番茄')
  assert.equal(callingOf(view, view.elements.find((e) => e.id === at['温室/喷头'].box)), '喷头')
})

test('一组里好几张都写着的是角标，不是名字；三张同名、各在各的组里的不算角标', () => {
  const tagged = garden([['温室', ['番茄', '黄瓜', '茄子', '豆角'].map((name, i) => ({ name, on: i > 1, badge: i ? '熟了' : undefined }))]])
  assert.deepEqual(namesIn(tagged), ['番茄', '黄瓜', '茄子', '豆角'])
  const same = garden(['温室', '露台', '地窖'].map((g) => [g, [{ name: '番茄', on: true }, { name: `${g}的灯`, on: false }]]))
  assert.deepEqual(namesIn(same).filter((n) => n.includes('番茄')), ['温室的番茄', '露台的番茄', '地窖的番茄'])
})

test('各列高低不齐的看板：一列一列各切各的', () => {
  const elements = [], texts = []
  let id = 1
  ;[['要种', ['香菜', '小葱', '生菜']], ['在长', ['丝瓜']], ['能收了', ['辣椒', '秋葵']]].forEach(([title, list], k) => {
    const x = 40 + k * 240
    texts.push({ text: title, bounds: [x, 20, 60, 16] })
    let y = 60
    list.forEach((name, i) => {
      texts.push({ text: name, bounds: [x + 8, y, 80, 16] }, { text: `第 ${i + 1} 垄`, bounds: [x + 8, y + 20, 80, 16] })
      if (i % 2) texts.push({ text: '要搭架子', bounds: [x + 8, y + 40, 120, 16] })
      elements.push({ id: String(id++), role: 'AXButton', label: '挪走', bounds: [x + 150, y + (i % 2 ? 60 : 40), 50, 20] })
      y += i % 2 ? 104 : 84
    })
  })
  const view = { elements, texts }
  assert.deepEqual(rowsOf(view).filter((r) => r.card).map((r) => r.cells.map((c) => c.text ?? c.element.label).join('|')).sort(),
    ['香菜|第 1 垄|挪走', '小葱|第 2 垄|要搭架子|挪走', '生菜|第 3 垄|挪走', '丝瓜|第 1 垄|挪走', '辣椒|第 1 垄|挪走', '秋葵|第 2 垄|要搭架子|挪走'].sort())
})

test('不是卡片的，照原来的样子：两列输入框的表格、两栏勾选框、两栏表单、一排加减号、两行字的列表', () => {
  const none = (elements, texts) => assert.equal(rowsOf({ elements: elements.map((e, i) => ({ id: String(i + 1), ...e })), texts }).filter((r) => r.card).length, 0)
  const lines = [0, 1, 2, 3, 4]
  none(lines.flatMap((i) => [200, 330].map((x) => ({ role: 'AXTextField', value: String(i), bounds: [x, 60 + i * 30, 80, 22] }))), lines.map((i) => ({ text: `第${i}垄`, bounds: [40, 62 + i * 30, 80, 16] })))
  none(lines.flatMap((i) => [40, 240].map((x) => ({ role: 'AXCheckBox', checked: false, bounds: [x, 60 + i * 26, 16, 16] }))), lines.flatMap((i) => [40, 240].map((x) => ({ text: `苗${i}${x}`, bounds: [x + 24, 60 + i * 26, 80, 16] }))))
  none([0, 1, 2].flatMap((i) => [40, 340].map((x) => ({ role: 'AXTextField', value: '', bounds: [x, 84 + i * 70, 260, 24] }))), [0, 1, 2].flatMap((i) => [40, 340].map((x) => ({ text: `格子${i}${x}`, bounds: [x, 62 + i * 70, 80, 16] }))))
  none([0, 1, 2].flatMap((k) => ['−', '+'].map((label, i) => ({ role: 'AXButton', label, bounds: [40 + k * 200 + i * 60, 20, 24, 22] }))), [0, 1, 2].map((k) => ({ text: `水泵${k}`, bounds: [70 + k * 200, 22, 24, 16] })))
  none(lines.map((i) => ({ role: 'AXButton', label: '浇水', bounds: [400, 70 + i * 50, 60, 24] })), lines.flatMap((i) => [{ text: `苗${i}`, bounds: [40, 62 + i * 50, 80, 16] }, { text: '昨天浇过', bounds: [40, 82 + i * 50, 120, 14] }]))
})

test('只有一排卡片、上面是页头：页头不算哪一张卡片上的', () => {
  // 页头：大标题、“共 3 样”、“全部浇一遍”，正好在三列的上面
  const { view, at } = garden([[null, ['番茄', '黄瓜', '薄荷'].map((name, i) => ({ name, on: i < 2, says: '湿润 · 每天 2 次', has: ['−', '+'] }))]])
  for (const e of view.elements) e.bounds = [e.bounds[0], e.bounds[1] + 60, ...e.bounds.slice(2)]
  for (const t of view.texts) t.bounds = [t.bounds[0], t.bounds[1] + 60, ...t.bounds.slice(2)]
  view.texts.push({ text: '露台', bounds: [208, 62, 60, 22] }, { text: '3 样', bounds: [290, 66, 40, 16] }, { text: '两样在自动浇', bounds: [490, 66, 90, 16] })
  view.elements.push({ id: '90', role: 'AXButton', label: '全部浇一遍', bounds: [770, 62, 90, 24], actions: ['AXPress'] })
  const cards = rowsOf(view).filter((r) => r.card)
  assert.deepEqual(cards.map((r) => r.cells.map((c) => c.text).filter(Boolean)), [['番茄', '湿润 · 每天 2 次'], ['黄瓜', '湿润 · 每天 2 次'], ['薄荷', '湿润 · 每天 2 次']])
  assert.equal(rowOfElement(view, '90').card, undefined)
  assert.equal(nameInRow(view, at['null/薄荷']['+']), '薄荷')
})

test('工具栏上的一个按钮正好压在两列中间：底下的卡片照样一张一张认得出来', () => {
  const names = ({ view, at }) => Object.entries(at).filter(([, own]) => own.name).map(([key, own]) => `${key} ${nameInRow(view, own.more)} ${rowOfElement(view, own.more).group}`)
  const want = names(board())
  assert.equal(want[0], '老孙/苹果 老孙的苹果 待装箱')
  for (let x = 110; x <= 1000; x += 30) for (const width of [60, 120, 200]) assert.deepEqual(names(board({ extra: [['AXButton', '全部通知', [x, 10, width, 26]]] })), want, `${x}/${width}`)
})
