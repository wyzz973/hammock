import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aim, findByName, insideText, lineOf, named, oneWord, openPoint, roomFor, textBox } from './aim.mjs'

const el = (id, role, label, bounds, more = {}) => ({ id, role, label, value: null, enabled: true, bounds, ...more })
/** 屏幕 1512×982 点，图 1600×1039：图上的 1 像素约等于 0.945 点。 */
const look = (elements, texts = [], display = { id: 1, x: 0, y: 0, width: 1512, height: 982 }) => ({
  seq: 1, display, picture: { width: 1600, height: 1039 }, front: { windowId: 7, name: '示例', bundleId: 'x' }, controls: { elements, texts },
})
const px = (x, y) => [Math.round(x * 1600 / 1512), Math.round(y * 1600 / 1512)]

test('名字：写全了、写了一截、多写几个字都算；一大段字里碰巧有这几个字的不算', () => {
  const b = { label: '导出为 PDF…' }
  for (const s of ['导出为 PDF…', '导出为PDF', '导出', '“导出为 PDF”按钮']) assert.ok(named(b, s), s)
  assert.ok(!named(b, '导入'))
  assert.ok(!named({ value: '购物清单：牛奶、鸡蛋、西红柿、洗洁精、纸巾、面包、酱油' }, '鸡蛋'))
  assert.ok(named({ label: '鸡蛋（一打）' }, '鸡蛋'))
  assert.ok(!named({ label: '鸡蛋（一打，散养的）' }, '鸡蛋', true), '要在上面画的，得几乎一样长')
})

test('这个名字是一长段字里的几个：说出有几处；按钮、整段的名字不算', () => {
  assert.equal(insideText({ role: 'AXTextArea', value: '你好，这一行里有 hello 和 123' }, 'hello'), 1)
  assert.equal(insideText({ text: '第三季度预算表，预算单位是万元' }, '预算'), 2)
  assert.equal(insideText({ role: 'AXTextField', label: '标题', value: '周报' }, '周报'), 0)
  assert.equal(insideText({ role: 'AXTextArea', label: '备注', value: '备注写在这里，写长一点也没关系' }, '备注'), 0)
  assert.equal(insideText({ role: 'AXButton', label: '导出为 PDF 文件并且发给我' }, '导出'), 0)
  assert.equal(insideText({ role: 'AXTextField', label: null, value: '下午三点' }, '下午三点', true), 1) // 整个框里就这几个字
})

test('这段字在哪个输入框里：它自己、包着它的、最小的那个；不在框里的是 null', () => {
  const page = { id: '1', role: 'AXTextArea', value: '周三下午三点评审\n周四彩排', bounds: [0, 0, 600, 400] }
  const cell = { id: '2', role: 'AXTextField', value: '下午三点', bounds: [100, 100, 200, 24] }
  const piece = { role: 'AXStaticText', value: '周三下午三点评审', bounds: [100, 100, 200, 24] }
  const look = { controls: { elements: [page, cell] } }
  assert.equal(textBox({ item: cell, point: [110, 110] }, '三点', look), cell)
  assert.equal(textBox({ item: piece, point: [110, 110] }, '三点', look), cell)
  assert.equal(textBox({ item: piece, point: [110, 300] }, '三点', look), page)
  assert.equal(textBox({ item: piece, point: [700, 300] }, '三点', look), null)
  assert.equal(textBox({ item: piece, point: [110, 300] }, '五点', look), null)
})

test('这几个字在哪一行：最后一行、说不准是哪一行的不管', () => {
  const text = '周三下午三点评审\n周四下午三点彩排。\n地点都在二楼'
  assert.equal(lineOf('彩排', text), '周四下午三点彩排。')
  assert.equal(lineOf('周四下午三点彩排', text), '周四下午三点彩排。')
  assert.equal(lineOf('下午三点', text), null)
  assert.equal(lineOf('二楼', text), null)
  assert.equal(lineOf('五楼', text), null)
})

test('双击正好选中的只有单独一个英文单词', () => {
  assert.ok(oneWord('hello', '在试打字：hello 123'))
  assert.ok(oneWord('Hello', 'say hello.'))
  for (const [name, text] of [['cat', 'category'], ['hello', '用hello说'], ['下午三点', '周四下午三点彩排'], ['99', '一共 99.5 元'], ['red apple', 'a red apple'], ['well-known', 'a well-known man']]) assert.ok(!oneWord(name, text), name)
})

test('正中间让别的窗口盖住了：点露出来的最大那一块；自己应用的、整个在它底下的不算', () => {
  const front = { windowId: '7', pid: 1, x: 0, y: 0, width: 1000, height: 600 }
  const paper = [100, 100, 600, 400]
  const over = { windowId: '500', pid: 9, x: 300, y: 200, width: 260, height: 180 }
  assert.deepEqual(openPoint(paper, { front, windows: [front] }), [400, 300])
  // 左边露出 200×400，右边 140×400，上边 600×100，下边 600×120：左边最大
  assert.deepEqual(openPoint(paper, { front, windows: [front], systemDialogs: [over] }), [200, 300])
  assert.deepEqual(openPoint(paper, { front, windows: [over, front] }), [200, 300])
  assert.deepEqual(openPoint(paper, { front, windows: [{ ...over, pid: 1 }, front] }), [400, 300]) // 它自己的面板，本来就在清单里
  assert.deepEqual(openPoint(paper, { front, windows: [front, over] }), [400, 300]) // 在它后面
  assert.deepEqual(openPoint([320, 220, 60, 20], { front, windows: [over, front] }), [350, 230]) // 那就是小窗里的东西
  // 盖住的那一块不在正中间：照旧点正中间
  assert.deepEqual(openPoint(paper, { front, windows: [front], systemDialogs: [{ ...over, x: 500, y: 100, height: 60 }] }), [400, 300])
  // 两个窗口一起盖着
  assert.deepEqual(openPoint(paper, { front, windows: [front], systemDialogs: [over, { ...over, windowId: '501', x: 0, y: 380, width: 1000, height: 200 }] }), [400, 150])
})

test('编号和名字对得上：点它正中间', () => {
  const got = aim({ name: '发送', id: 2 }, look([el('1', 'AXButton', '附件', [10, 10, 40, 20]), el('2', 'AXButton', '发送', [60, 10, 40, 20])]))
  assert.deepEqual([got.ok, got.point, got.element.id], [true, [80, 20], '2'])
})

test('编号指着的控件自己没有名字：名字是模型起的，和别的按钮沾边也不拉走；一字不差的才拉', () => {
  // 真机上的“文本编辑”：正文没有名字，标题栏上有个“文稿操作”。点错了会弹出改文件名的小窗，字就打进了文件名
  const v = look([el('1', 'AXTextArea', null, [10, 100, 580, 380]), el('2', 'AXMenuButton', '文稿操作', [300, 10, 12, 18]), el('3', 'AXButton', '保存', [500, 10, 60, 20])])
  assert.equal(aim({ name: '文稿', id: 1 }, v).element.id, '1')
  assert.equal(aim({ name: '正文', id: 1 }, v).element.id, '1')
  assert.equal(aim({ name: '保存', id: 1 }, v).element.id, '3')
  // 框的名字写在它左边：编号指着框，就是框，不是那几个字；框里有字也一样
  for (const value of ['', '下周三']) {
    const form = look([{ ...el('5', 'AXTextField', null, [100, 200, 300, 24]), value }], [{ text: '备注', bounds: [40, 200, 40, 20] }])
    assert.equal(aim({ name: '备注', id: 5 }, form).element?.id, '5')
  }
})

test('编号看串了行：界面上叫这个名字的只有一个，就是它；没有这个名字就信编号', () => {
  const v = look([el('1', 'AXButton', '附件', [10, 10, 40, 20]), el('2', 'AXButton', '发送', [60, 10, 40, 20])])
  assert.equal(aim({ name: '发送', id: 1 }, v).element.id, '2')
  assert.equal(aim({ name: '表情', id: 1 }, v).element.id, '1')
  assert.equal(aim({ name: '发送', id: 99 }, v).element.id, '2')
  assert.deepEqual(aim({ id: 99 }, v), { ok: false, why: '清单里没有 #99' })
  assert.equal(aim({ name: '表情', id: 99 }, v).absent, true)
})

test('位置偏了十几个像素：拉回到同名的控件上；离得远的照它写的点', () => {
  const v = look([el('1', 'AXButton', '播放', [700, 500, 30, 30])])
  assert.deepEqual(aim({ name: '播放', point: px(725, 545) }, v).point, [715, 515])
  const far = aim({ name: '播放', point: px(300, 300) }, v)
  assert.ok(Math.hypot(far.point[0] - 300, far.point[1] - 300) < 1.5)
  assert.equal(far.rect, null)
})

test('大块的同名控件：照它写的那一点，不往正中间拉', () => {
  const v = look([el('1', 'AXGroup', '地图', [100, 100, 800, 600])])
  const got = aim({ name: '地图', point: px(820, 180) }, v)
  assert.ok(Math.hypot(got.point[0] - 820, got.point[1] - 180) < 1.5)
  assert.equal(got.element.id, '1')
})

test('没有控件的地方（画布）：就点那一点；屏幕外面的不点', () => {
  const got = aim({ name: '红色的圆', point: px(400, 300) }, look([]))
  assert.ok(got.ok && got.element === null && got.rect === null)
  assert.equal(aim({ point: [2000, 300] }, look([])).ok, false)
})

test('只写了名字：界面上正好一个才算；还没看见的可以等', () => {
  const v = look([el('1', 'AXButton', '导出', [10, 10, 40, 20]), el('2', 'AXCheckBox', '李四', [10, 40, 40, 20]), el('3', 'AXCheckBox', '李四', [10, 80, 40, 20])], [{ text: '昨天修改', bounds: [300, 10, 60, 16] }])
  assert.equal(findByName('导出', v).id, '1')
  assert.equal(findByName('昨天修改', v).text, '昨天修改')
  assert.equal(findByName('李四', v), null)
  assert.deepEqual(aim({ name: '导出为 PDF' }, look([])), { ok: false, why: '没看见“导出为 PDF”，或者不止一个', absent: true })
})

test('副屏上的位置：从那块屏的左上角算起', () => {
  const v = look([], [], { id: 2, x: -1296, y: -300, width: 1296, height: 2304 })
  v.picture = { width: 900, height: 1600 }
  const got = aim({ point: [450, 800] }, v)
  assert.deepEqual(got.point.map(Math.round), [-648, 852])
  assert.equal(aim({ point: [450, 1700] }, v).ok, false)
})

test('0 到 1000 的约定（有的模型只会这么写）：换算到屏幕点', () => {
  const got = aim({ point: [500, 500] }, look([]), { coordSpace: 'norm-1000' })
  assert.deepEqual(got.point.map(Math.round), [756, 491])
})

test('一块：裁到屏幕里；完全在外面的不算', () => {
  const [x, y] = px(100, 100)
  const got = aim({ rect: [x, y, 5000, 100] }, look([]))
  assert.equal(Math.round(got.rect[0] + got.rect[2]), 1512)
  assert.equal(aim({ rect: [3000, 0, 100, 100] }, look([])).ok, false)
})

test('要圈的那一块：有边用边，没有就按字数估', () => {
  assert.deepEqual(roomFor({ rect: [1, 2, 3, 4], point: [0, 0], name: '' }), [1, 2, 3, 4])
  const [x, y, w, h] = roomFor({ rect: null, point: [500, 300], name: '西红柿 1 斤' })
  assert.ok(w > 60 && w < 120 && h === 28 && Math.abs(x + w / 2 - 500) < 1 && y === 286)
})

test('数字不从中间截开：“18:00”不是“8:00”，“第 1 页”不是“第 12 页”；隔着符号的认得出', () => {
  const is = (label, name) => named({ label }, name)
  assert.ok(!is('8:00', '18:00') && !is('18:00', '8:00') && !is('第 12 页', '第 1') && !is('¥1,280', '128'))
  assert.ok(is('2026-12-25 14:00', '14:00') && is('¥128 起', '128') && is('1,280', '1280') && is('第 12 页，共 20 页', '第 12 页'))
})

test('数写成汉字还是数字都认得：“三月五号下午”就是“3 月 5 日 下午”；差一个数的不认', () => {
  const day = (id, label, y) => el(id, 'AXMenuItem', label, [10, y, 200, 20])
  const v = look([day('1', '3 月 5 日 上午', 10), day('2', '3 月 5 日 下午', 40), day('3', '3 月 15 日 下午', 70)], [{ text: '第二十一页', bounds: [300, 10, 60, 16] }])
  for (const said of ['三月五号下午', '三月五日下午', '3月5号下午']) assert.equal(findByName(said, v)?.id, '2', said)
  assert.equal(findByName('三月十五日下午', v)?.id, '3')
  assert.equal(findByName('三月六日下午', v), null)
  assert.equal(findByName('第 21 页', v)?.text, '第二十一页')
  // 名字里的“一”不是数：不拿去换
  const names = look([el('1', 'AXButton', '统一下载', [10, 10, 80, 20]), el('2', 'AXButton', '一起听', [10, 40, 80, 20])])
  assert.equal(findByName('一起听', names)?.id, '2')
})
