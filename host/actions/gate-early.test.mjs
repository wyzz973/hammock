import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canActEarly } from './gate.mjs'

/** 用户的话还没说完时先做哪些：撤得回来的才行，拿不准就等他说完。 */

const el = (role, label = null, extra = {}) => ({ id: '9', role, label, value: null, bounds: [10, 10, 80, 24], actions: ['AXPress'], enabled: true, ...extra })
const act = (kind, args = {}, extra = {}) => ({ id: 'a_1', viewId: 'v_1', kind, target: { element: '9' }, args, ...extra })
const view = { id: 'v_1', target: { appName: '报销', windowId: '7', title: '审批' }, elements: [], texts: [], focusedElementId: null }
const early = (action, element = null) => canActEarly(action, { element, view: { ...view, elements: element ? [element] : [] } })

test('设一个控件的值：勾选框、开关、单选、下拉菜单、文本框、滑块都可以', () => {
  for (const [role, value] of [
    ['AXCheckBox', 'on'], ['AXCheckBox', 'off'], ['AXSwitch', 'on'], ['AXToggle', 'off'], ['AXRadioButton', 'on'], ['AXPopUpButton', '待审批'], ['AXComboBox', '市场部'],
    ['AXTextField', '128.5'], ['AXTextArea', '麻烦看一下第三页'], ['AXSearchField', '王五'], ['AXSlider', '30'], ['AXStepper', '2'], ['AXIncrementor', '2'],
  ]) assert.equal(early(act('set_value', { value }), el(role, '状态')), true, `${role} = ${value}`)
  assert.equal(early(act('set_value', { value: '1' }), el('AXButton', '状态')), false, '按钮没有值')
  assert.equal(early(act('set_value', { value: 'on' })), false, '不知道是什么控件')
})

test('设下去就生效、标题或选项又像要发要删的：等说完；往文本框里写这些字不要紧', () => {
  assert.equal(early(act('set_value', { value: 'on' }), el('AXSwitch', '发布到官网')), false)
  assert.equal(early(act('set_value', { value: '删除' }), el('AXPopUpButton', '批量操作')), false)
  assert.equal(early(act('set_value', { value: '请删除这一行' }), el('AXTextField', '备注')), true)
})

test('点一下只是选中、展开、把光标放进去的可以；点出来的结果收不回来的不行', () => {
  for (const role of ['AXCheckBox', 'AXSwitch', 'AXRadioButton', 'AXPopUpButton', 'AXTab', 'AXRow', 'AXCell', 'AXDisclosureTriangle', 'AXTextField', 'AXTextArea', 'AXSearchField']) {
    assert.equal(early(act('click'), el(role, '市场部')), true, role)
  }
  for (const role of ['AXSlider', 'AXMenuItem', 'AXImage', 'AXGroup']) assert.equal(early(act('click'), el(role, '市场部')), false, role)
  assert.equal(early(act('click'), el('AXCheckBox', '同时删除源文件')), false)
  const box = el('AXCheckBox', '选择 郭明')
  for (const args of [{ button: 'right' }, { count: 2 }, { modifiers: ['command'] }]) assert.equal(early(act('click', args), box), false, JSON.stringify(args))
  assert.equal(early(act('click', { button: 'left', count: 1, modifiers: [] }), box), true)
  assert.equal(early(act('click')), false, '不知道点的是什么')
})

test('按钮：整个标题是换看法的才可以，别的都等说完', () => {
  for (const title of ['上一页', '下一页', '返回', '展开', '收起', '更多', '更多…', '加载更多', '搜索', '筛选', '排序', '刷新', 'Next Page', 'Back', 'Refresh']) {
    assert.equal(early(act('click'), el('AXButton', title)), true, title)
    assert.equal(early(act('click'), el('AXMenuItem', title)), false, `菜单项 ${title}`)
  }
  for (const title of ['批量通过', '导出', '确定', '保存', '编辑', '关闭', '下一步', 'Next', 'OK', '删除更多', '搜索并替换', '提交并返回', '发送', '替换', '允许', '', null]) {
    assert.equal(early(act('click'), el('AXButton', title)), false, String(title))
  }
  assert.equal(early(act('click'), el('AXLink', '下一页')), true, '网页上的翻页是链接')
})

test('打字不带回车可以；按键、拖动、没见过的都不行', () => {
  assert.equal(early(act('type', { text: '周四下午可以' })), true)
  assert.equal(early(act('type', { text: '周四下午可以\n' })), false)
  for (const action of [
    act('key', { key: 'a', modifiers: ['command'] }), act('key', { key: 'down' }), act('drag', { to: { element: '3' } }), act('没见过的'),
  ]) assert.equal(early(action, el('AXCheckBox', '选择 郭明')), false, action.kind)
  assert.equal(canActEarly(null), false)
})
