import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchDescribe, stepTitle } from './targets.mjs'

const view = {
  elements: [
    { id: '1', role: 'AXGroup', label: null, value: null, bounds: [0, 0, 400, 300], actions: [], enabled: true },
    { id: '2', role: 'AXButton', label: 'Increment primary', value: null, bounds: [30, 100, 200, 32], actions: ['AXPress'], enabled: true },
    { id: '3', role: 'AXButton', label: 'Increment secondary', value: null, bounds: [30, 150, 200, 32], actions: ['AXPress'], enabled: true },
    { id: '4', role: 'AXStaticText', label: null, value: 'Count: 0', bounds: [260, 106, 130, 24], actions: [], enabled: true },
  ],
}

test('描述目标：唯一匹配给元素，多个并列时都给出来，没有的是 null', () => {
  assert.equal(matchDescribe(view, 'increment primary').element.id, '2')
  assert.deepEqual(matchDescribe(view, 'Increment').candidates.map((e) => e.id), ['2', '3'])
  assert.equal(matchDescribe(view, 'Count: 0').element.id, '4')
  assert.equal(matchDescribe(view, '不存在'), null)
})

// ───────────────────────── 同音 ─────────────────────────

/** labels：标题，或者 [角色, 标题, 值]。 */
const screen = (labels, texts = []) => ({
  texts: texts.map((text) => ({ text })),
  elements: labels.map((l, i) => {
    const [role, label, value = null] = Array.isArray(l) ? l : ['AXButton', l]
    return { id: String(i + 1), role, label, value, bounds: [10, 10 + i * 30, 100, 24], actions: ['AXPress'], enabled: true }
  }),
})

test('描述目标：字面都对不上时按同音再找，结果带 homophone；字面对得上的不带，也不受同音的影响', () => {
  const v = screen([['AXTextField', '冯洋 的金额', '96.00'], ['AXTextField', '钱建国 的金额', '20.00'], '导出', ['AXPopUpButton', '状态筛选', '待审批']])
  assert.deepEqual(matchDescribe(v, '冯阳的金额'), { element: v.elements[0], homophone: true })
  assert.deepEqual(matchDescribe(v, '冯洋 的金额'), { element: v.elements[0] })
  assert.deepEqual(matchDescribe(v, '到处'), { element: v.elements[2], homophone: true })
  assert.deepEqual(matchDescribe(v, '代审批'), { element: v.elements[3], homophone: true }, '值也按同音比')
  assert.equal('homophone' in matchDescribe(v, '导出'), false)
})

test('描述目标：同音的不止一个，当作没找到，不算并列；同一个音有两种写法的也是', () => {
  const twice = screen(['选择 冯洋', '编辑 冯洋', '导出'])
  assert.equal(matchDescribe(twice, '冯阳'), null)
  assert.equal(matchDescribe(screen(['冯洋 的金额', '冯扬 的金额']), '冯阳的金额'), null)
  assert.equal(matchDescribe(screen(['冯洋 的金额'], ['冯扬 的金额']), '冯阳的金额'), null, '另一种写法只是一行字，也说明有两个人')
  // 字面上就有的，还是照旧
  assert.equal(matchDescribe(twice, '冯洋').candidates.length, 2)
})

test('描述目标：同音要整截对上，一个字的、没有汉字的不猜', () => {
  assert.equal(matchDescribe(screen(['指定联系人', '取消']), '置顶'), null, '“置顶”在还没弹出来的菜单里，不能点成“指定联系人”')
  assert.deepEqual(matchDescribe(screen(['查看 冯洋（市场部，待审批）', '取消']), '冯阳').element.id, '1')
  assert.equal(matchDescribe(screen(['市长信箱', '市长']), '这个是涨了很多的市场部'), null, '两个字的标题在一长串描述里碰巧同音')
  assert.equal(matchDescribe(screen(['删']), '山'), null)
  assert.equal(matchDescribe(screen(['Save']), 'Safe'), null)
  assert.equal(matchDescribe(screen(['冯样 的金额']), '冯阳的税额'), null)
})

test('步骤文字用“正在”开头，不超过 12 个字宽', () => {
  const width = (s) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) < 0x2e80 ? 0.5 : 1), 0)
  const titles = [
    stepTitle({ kind: 'click' }, view.elements[1]),
    stepTitle({ kind: 'click' }, { role: 'AXButton', label: '发送' }),
    stepTitle({ kind: 'type', args: { text: '这是一段非常非常长的要输入的中文文字' } }),
    stepTitle({ kind: 'key', args: { key: 'Return', modifiers: ['command'] } }),
    stepTitle({ kind: 'open_app', args: { app: 'Calculator' } }),
  ]
  for (const t of titles) {
    assert.match(t, /^正在/)
    assert.ok(width(t) <= 12.5, `${t} 太长`)
  }
  assert.equal(titles[1], '正在点击“发送”')
  assert.equal(titles[3], '正在按⌘↩')
})

test('步骤文字：set_value 按控件说——勾选、取消勾选、选择、填写', () => {
  const title = (role, label, value) => stepTitle({ kind: 'set_value', args: { value } }, { role: `AX${role}`, label, value: '旧的' })
  const width = (s) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) < 0x2e80 ? 0.5 : 1), 0)
  const cases = [
    [['CheckBox', '赵桂英', 'on'], '正在勾选“赵桂英”'],
    [['CheckBox', '选择 赵桂英', 'on'], '正在勾选“赵桂英”'], // 位置要留给名字
    [['CheckBox', '选择 赵桂英', 'off'], '正在取消勾选“赵桂英”'],
    [['CheckBox', '选择', 'on'], '正在勾选“选择”'],
    [['CheckBox', null, 'on'], '正在勾选'],
    [['Switch', '自动保存', 'on'], '正在勾选“自动保存”'],
    [['Switch', '自动保存', '关闭'], '正在取消勾选“自动保存”'],
    [['RadioButton', '按月', 'on'], '正在勾选“按月”'],
    [['PopUpButton', '状态筛选', '待审批'], '正在选择“待审批”'],
    [['PopUpButton', '状态筛选', ''], '正在填写“状态筛选”'],
    [['TextField', '冯洋 的金额', '128.5'], '正在填写“冯洋 的金额”'],
    [['ComboBox', '城市', '北京'], '正在填写“城市”'],
    [['Slider', '音量', '50'], '正在填写“音量”'],
  ]
  for (const [args, want] of cases) assert.equal(title(...args), want)
  assert.equal(stepTitle({ kind: 'set_value', args: { value: 'on' } }), '正在填写')
  for (const role of ['CheckBox', 'PopUpButton', 'TextField']) {
    const long = title(role, '一个特别特别长的标题放不下', role === 'PopUpButton' ? '一个特别特别长的选项放不下' : 'off')
    assert.ok(width(long) <= 12.5 && long.includes('…'), long)
  }
})

// ── 真实应用的列表：控件自己没有标题，名字是旁边的字 ──

const bareTable = () => {
  const view = { id: 'v', elements: [], texts: [{ text: '姓名', bounds: [230, 172, 40, 16] }, { text: '金额', bounds: [410, 172, 40, 16] }] }
  for (const [i, [name, dept, amount]] of [['赵桂英', '市场部', '1280'], ['冯洋', '财务部', '96'], ['陈静', '市场部', '300']].entries()) {
    const y = 200 + i * 28
    view.elements.push(
      { id: `row${i}`, role: 'AXRow', label: null, value: null, bounds: [200, y - 2, 500, 28], actions: [] },
      { id: `box${i}`, role: 'AXCheckBox', label: null, value: null, bounds: [206, y + 2, 16, 16], actions: ['AXPress'], checked: false },
      { id: `sum${i}`, role: 'AXTextField', label: null, value: amount, bounds: [410, y, 90, 22], actions: ['AXConfirm'] },
      { id: `del${i}`, role: 'AXButton', label: null, value: null, bounds: [640, y, 22, 22], actions: ['AXPress'] })
    view.texts.push({ text: name, bounds: [230, y + 3, 60, 16] }, { text: dept, bounds: [310, y + 3, 60, 16] })
  }
  return view
}

test('控件没有标题：按那一行的名字和表头找，同一行里看要做什么', () => {
  const view = bareTable()
  const find = (describe, action) => { const r = matchDescribe(view, describe, action); return r?.candidates ? '不止一个' : r?.element.id ?? null }
  const set = (value) => ({ kind: 'set_value', args: { value } })
  assert.equal(find('赵桂英', set('on')), 'box0')
  assert.equal(find('冯洋 的金额', set('128.5')), 'sum1')
  assert.equal(find('冯洋的金额'), 'sum1')
  assert.equal(find('赵桂英', { kind: 'click' }), 'row0', '点的是那一整条，不是勾选框，更不是没有标题的那个按钮')
  assert.equal(find('赵桂英'), '不止一个', '不知道要做什么，分不出是勾选框还是整行')
  // 同音：转写把名字写成了别的字
  const heard = matchDescribe(view, '冯阳', set('on'))
  assert.deepEqual([heard.element.id, heard.homophone], ['box1', true])
  // 哪一行都有的字、没有的人
  assert.equal(find('市场部', set('on')), null)
  assert.equal(find('王磊', set('on')), null)
})
