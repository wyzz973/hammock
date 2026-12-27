import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessRisk, canActEarly } from './gate.mjs'

/** “回复”“转发”两种：工具栏上的只是打开写信的窗口，窗口里的那个就是发出去。看它旁边是什么来分。 */

const at = (id, label, x, y, role = 'AXButton') => ({ id, role, label, value: null, bounds: [x, y, 60, 28], actions: ['AXPress'], enabled: true })
const click = (id) => ({ id: 'a_1', kind: 'click', target: { element: id } })
const judge = (elements, id) => {
  const view = { id: 'v_1', target: { appName: '邮件', title: '收件箱' }, elements, focusedElementId: null }
  const element = elements.find((e) => e.id === id)
  return { risk: assessRisk(click(id), { element, view })?.risk ?? null, early: canActEarly(click(id), { element, view }) }
}

test('工具栏上回复和转发挨着：只是打开窗口，不弹确认卡，话没说完也能点', () => {
  const bar = [at('1', '新邮件', 10, 10), at('2', '回复', 80, 10), at('3', '转发', 150, 12), at('4', '删除', 220, 10)]
  for (const id of ['1', '2', '3']) assert.deepEqual(judge(bar, id), { risk: null, early: true }, bar[id - 1].label)
  assert.deepEqual(judge(bar, '4'), { risk: 'delete', early: false })
  const en = [at('1', 'Reply', 10, 10), at('2', 'Reply All', 80, 10), at('3', 'Forward', 150, 10)]
  for (const id of ['1', '2', '3']) assert.deepEqual(judge(en, id), { risk: null, early: true })
})

test('旁边是“取消”的转发、单独一个转发：就是发出去，要确认，等说完', () => {
  assert.deepEqual(judge([at('1', '取消', 10, 300), at('2', '转发', 80, 300)], '2'), { risk: 'send', early: false })
  assert.deepEqual(judge([at('2', '转发', 80, 300)], '2'), { risk: 'send', early: false })
  // 后面的窗口里有“回复”，但不在同一行
  assert.deepEqual(judge([at('1', '回复', 80, 10), at('2', '转发', 80, 300)], '2'), { risk: 'send', early: false })
  // 单独一个“回复”不问，只是不提前点
  assert.deepEqual(judge([at('1', '取消', 10, 300), at('2', '回复', 80, 300)], '2'), { risk: null, early: false })
})

test('标题带省略号、菜单里的：打开窗口', () => {
  assert.deepEqual(judge([at('2', '转发…', 80, 300)], '2'), { risk: null, early: true })
  assert.equal(judge([at('2', '转发', 80, 300, 'AXMenuItem')], '2').risk, null)
  assert.equal(judge([at('2', '发送', 80, 300, 'AXMenuItem')], '2').risk, 'send')
})

test('“转发给张三”“立即转发”这类标题不是工具栏上的转发', () => {
  assert.deepEqual(judge([at('1', '回复', 10, 10), at('2', '转发给张三', 80, 10)], '2'), { risk: 'send', early: false })
})
