import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessRisk, classifyRisk, confirmCard, createGate } from './gate.mjs'
import { shelf, ROWS } from '../core/testing/shelf.mjs'
import { FakeShell } from './testing/fakes.mjs'

const button = (label) => ({ id: '9', role: 'AXButton', label, value: null, bounds: [10, 10, 80, 30], actions: ['AXPress'], enabled: true })
const view = { id: 'v_1', target: { appName: 'Mail', windowId: '7', title: '新邮件' }, elements: [], focusedElementId: null }
const click = { id: 'a_1', viewId: 'v_1', kind: 'click', target: { element: '9' } }

test('风险词：中英文的发送、删除、支付', () => {
  for (const [text, risk] of [
    ['发送', 'send'], ['Send', 'send'], ['Submit order form', 'send'], ['立即发布', 'send'],
    ['删除', 'delete'], ['Move to Trash', 'delete'], ['Delete', 'delete'], ['清空废纸篓', 'delete'],
    ['支付', 'pay'], ['Buy now', 'pay'], ['Place order', 'pay'], ['确认付款', 'pay'], ['Checkout', 'pay'],
  ]) {
    assert.equal(classifyRisk(text), risk, text)
  }
  for (const text of ['Increment primary', 'Postpone', 'Open fixture file', 'Close secondary', 'Payment details', '', null]) {
    assert.equal(classifyRisk(text), null, String(text))
  }
})

test('撤单、作废这些也收不回来：菜单里点了也先问；“作废原因”“取消”不问', () => {
  const of = (label, role = 'AXMenuItem') => assessRisk(click, { element: { id: '7', role, label, value: null, bounds: [0, 0, 80, 20], actions: ['AXPress'], enabled: true }, view })?.risk ?? null
  for (const label of ['撤单', '作废', '退订', '取消订单', '确认作废', 'Void', 'Cancel order']) assert.equal(of(label), 'delete', label)
  for (const label of ['作废原因', '取消', '撤单记录', 'Cancel']) assert.equal(of(label), null, label)
})

test('只有被按下的控件按标题判断；点进文本框不算', () => {
  assert.equal(assessRisk(click, { element: button('发送'), view }).risk, 'send')
  const field = { id: '3', role: 'AXTextField', label: '删除原因', value: '', bounds: [0, 0, 10, 10], actions: [], enabled: true }
  assert.equal(assessRisk(click, { element: field, view }), null)
  assert.equal(assessRisk(click, { element: button('Increment'), view }), null)
  const r = assessRisk(click, { element: button('Delete'), view })
  assert.equal(r.risk, 'delete')
  assert.equal(r.title, '要删除吗')
  assert.ok(r.facts.some((f) => f.includes('Mail')))
})

test('按键规则：⌘⌫ 是删除，⌘↩ 是发送，回车看焦点元素', () => {
  const key = (k, modifiers = []) => ({ id: 'a', viewId: 'v_1', kind: 'key', args: { key: k, modifiers } })
  assert.equal(assessRisk(key('Delete', ['command']), { view }).risk, 'delete')
  assert.equal(assessRisk(key('Return', ['command']), { view }).risk, 'send')
  assert.equal(assessRisk(key('Return'), { view }), null)
  const focusedView = { ...view, focusedElementId: '9', elements: [button('Send')] }
  assert.equal(assessRisk(key('Return'), { view: focusedView }).risk, 'send')
  assert.equal(assessRisk(key('a', ['command']), { view }), null)
})

test('模型只能加严：它说有风险就问，它说没风险不影响规则', () => {
  const gate = createGate()
  assert.equal(gate.check(click, { element: button('OK'), view, modelRisk: 'other' }).decision, 'confirm')
  assert.equal(gate.check(click, { element: button('发送'), view, modelRisk: 'none' }).decision, 'confirm')
  assert.equal(gate.check(click, { element: button('OK'), view, modelRisk: 'none' }).decision, 'allow')
})

test('确认：批准后放行，外壳先收到卡、再收到撤卡', async () => {
  const shell = new FakeShell()
  const gate = createGate({ shell, confirmTimeoutMs: 1000 })
  const p = gate.evaluate(click, { element: button('发送'), view })
  const ask = shell.last('confirm')
  // contract 的确认卡：问话以“吗？”结尾、按下去的后果、从界面读到的事实、动作本身和“取消”
  assert.equal(ask.title, '要发送吗？')
  assert.equal(ask.reason, '发送后无法撤回。')
  assert.deepEqual(ask.facts.find((f) => f.label === '应用'), { label: '应用', value: 'Mail' })
  assert.deepEqual([ask.primary, ask.secondary], ['发送', '取消'])
  assert.equal(gate.pending.length, 1)
  assert.equal(gate.resolveConfirm('nope', 'approve'), false)
  assert.equal(gate.resolveConfirm(ask.id, 'approve'), true)
  const r = await p
  assert.equal(r.allowed, true)
  assert.equal(shell.last('confirm_clear').id, ask.id)
})

test('确认：拒绝、超时、取消', async () => {
  const shell = new FakeShell()
  const gate = createGate({ shell, confirmTimeoutMs: 30 })

  const denied = gate.evaluate(click, { element: button('删除'), view })
  gate.resolveConfirm(shell.last('confirm').id, 'deny')
  assert.deepEqual(await denied, { allowed: false, reason: 'GATE_DENIED', detail: '用户选择不删除', notice: '已取消，未删除' })

  const timedOut = await gate.evaluate(click, { element: button('Pay'), view })
  assert.equal(timedOut.allowed, false)
  assert.equal(timedOut.reason, 'GATE_TIMEOUT')
  assert.equal(timedOut.notice, '超时未确认，未支付')

  const ctl = new AbortController()
  const cancelled = gate.evaluate(click, { element: button('Send'), view, signal: ctl.signal })
  ctl.abort()
  assert.equal((await cancelled).cancelled, true)

  const viaCancelAll = gate.evaluate(click, { element: button('Send'), view })
  gate.cancelAll()
  assert.equal((await viaCancelAll).reason, 'GATE_DENIED')
  assert.equal(gate.pending.length, 0)
})

test('确认卡的文案：按风险类别和界面上的事实生成，不调用模型', async () => {
  const { confirmCard } = await import('./gate.mjs')
  const mailView = {
    target: { appName: 'Mail', title: '新邮件' },
    elements: [
      { id: '1', role: 'AXTextField', label: '收件人：', value: 'a@b.com', bounds: null, actions: [], enabled: true },
      { id: '2', role: 'AXTextField', label: '主题：', value: '周报', bounds: null, actions: [], enabled: true },
    ],
    texts: [],
  }
  const send = confirmCard({ risk: 'send', title: '要发送吗', facts: [] }, { element: { role: 'AXButton', label: '发送' }, view: mailView })
  assert.equal(send.title, '要发送“周报”吗？')
  assert.deepEqual(send.facts.slice(0, 2), [{ label: '收件人', value: 'a@b.com' }, { label: '主题', value: '周报' }])
  assert.deepEqual([send.primary, send.secondary], ['发送', '取消'])
  const pay = confirmCard({ risk: 'pay', title: '要支付吗', facts: [] }, { element: { role: 'AXButton', label: 'Pay now' }, view: { target: {}, elements: [], texts: [{ text: '合计 ¥128.00' }] } })
  assert.equal(pay.title, '要支付 ¥128.00 吗？')
  const del = confirmCard({ risk: 'delete', title: '要删除吗', facts: [] }, { action: { kind: 'key', args: { key: 'delete', modifiers: ['command'] } }, view: { target: {}, elements: [], texts: [] } })
  assert.equal(del.title, '要删除吗？')
  assert.equal(del.facts[0].label, '按键')
  for (const c of [send, pay, del]) assert.match(c.title, /吗？$/)
  assert.deepEqual([send, pay, del].map((c) => c.reason), ['发送后无法撤回。', '将产生费用。', '删除后可能无法恢复。'])
  // 按的是键盘、规则没认出来而模型自己说有风险的，后果照实写
  const chord = { action: { kind: 'key', args: { key: 'return', modifiers: ['command'] } }, view: { target: {}, elements: [], texts: [] } }
  assert.equal(confirmCard({ risk: 'send', byRule: true }, chord).reason, '此按键可能直接发送，发送后无法撤回。')
  const doubt = confirmCard({ risk: 'other' }, { element: { role: 'AXButton', label: '归档' }, view: { target: {}, elements: [], texts: [] }, modelRisk: 'other' })
  assert.deepEqual([doubt.title, doubt.reason, doubt.primary, doubt.secondary], ['要继续“归档”吗？', '模型判断此操作有风险。', '继续', '取消'])
})

test('确认卡说的是哪一项：表格下面的“删除”，不把滚出去看不见的那几行当成它要删的', () => {
  const { view: table, id } = shelf({ bar: ['删除', '下一页'] })
  const card = (on, element) => {
    const action = { id: 'a_1', viewId: 'v_1', kind: 'click', target: { element: element.id } }
    const found = assessRisk(action, { element, view: on })
    assert.equal(found?.risk, 'delete')
    return JSON.stringify(confirmCard({ ...found, byRule: true }, { action, element, view: on }))
  }
  const bar = card(table, table.elements.find((e) => e.id === id('删除')))
  for (const [name] of ROWS) assert.ok(!bar.includes(name), `${name} 不是它要删的`)
  // 看不见的那一行自己的“删除”，照样说得出是哪一行
  const rows = shelf({ bar: ['下一页'] })
  for (const e of rows.view.elements) if (e.label === '下架') e.label = '删除'
  assert.match(card(rows.view, rows.view.elements.find((e) => e.id === rows.id('山竹', '下架'))), /山竹/)
})
