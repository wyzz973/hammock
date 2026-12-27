import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessRisk, canActEarly, confirmCard, createGate } from './gate.mjs'
import { FakeShell } from './testing/fakes.mjs'

// 发送、删除、支付之外，按下去也收不回来的那些按钮。

let seq = 0
const el = (label, role = 'AXButton', extra = {}) => ({ id: String(++seq), role, label, value: null, bounds: [10, 10, 80, 24], actions: ['AXPress'], enabled: true, ...extra })
const scene = (element, { near = [], texts = [], title = '窗口' } = {}) => ({ elements: [element, ...near], texts: texts.map((text) => ({ text })), target: { appName: 'X', title } })
const press = (label, { role, ...rest } = {}) => {
  const element = el(label, role)
  const view = scene(element, rest)
  const action = { id: 'a_1', viewId: 'v', kind: 'click', target: { element: element.id } }
  const assessment = assessRisk(action, { element, view })
  return { action, element, view, assessment, risk: assessment?.risk ?? null, card: assessment && confirmCard({ ...assessment, byRule: true }, { action, element, view }) }
}

test('按下去收不回来的都要问：盖掉文件、丢掉没保存的、重置、退出登录、给权限、装东西、答应条款、打电话、动钱', () => {
  for (const [label, risk] of [
    ['替换', 'other'], ['覆盖', 'other'], ['全部替换', 'other'], ['仍要替换', 'other'], ['Replace', 'other'], ['Overwrite', 'other'], ['Replace All', 'other'],
    ['不保存', 'delete'], ['不存储更改', 'delete'], ['丢弃', 'delete'], ['放弃更改', 'delete'], ['Don’t Save', 'delete'], ["Don't Save", 'delete'], ['Discard Changes', 'delete'],
    ['重置', 'other'], ['重置列表', 'other'], ['恢复默认设置', 'other'], ['还原', 'other'], ['Reset', 'other'], ['Reset settings', 'other'],
    ['退出登录', 'other'], ['注销', 'other'], ['Log Out', 'other'], ['Sign out', 'other'],
    ['允许', 'other'], ['始终允许', 'other'], ['仅本次允许', 'other'], ['Allow', 'other'],
    ['安装', 'other'], ['立即安装', 'other'], ['卸载', 'other'], ['更新并重启', 'other'], ['立即重启', 'other'], ['Restart', 'other'], ['关机', 'other'],
    ['拨打', 'send'], ['语音通话', 'send'], ['FaceTime 视频通话', 'send'], ['签署', 'other'],
    ['买入', 'pay'], ['卖出', 'pay'], ['立即开通', 'pay'], ['续费', 'pay'], ['确认收货', 'pay'], ['提现', 'pay'],
  ]) {
    const p = press(label)
    assert.equal(p.risk, risk, label)
    assert.match(p.card.title, /吗？$/, label)
    assert.match(p.card.reason, /^[^。]{2,19}。$/, `${label}：后果一句，写全`)
    assert.ok(p.card.primary && p.card.secondary === '取消' && p.card.primary !== p.card.secondary, label)
    assert.equal(canActEarly(p.action, { element: p.element, view: p.view }), false, `${label}：话没说完不能做`)
  }
})

test('普通按钮不问，去看一份东西也不问', () => {
  for (const label of [
    '取消', '保存', '存储', '关闭', '重新登录', '更新', '刷新', '重试', '重命名', '导出', '通过', '批量通过', '驳回', '拒绝', '签到', '签收', '知道了', '好',
    '允许列表', '安装说明', '安装位置', '替换为', '覆盖率', '还原度', '注销原因', '通话记录', '提现记录', '收货地址', '续费明细',
    'Call Log', 'Signature', 'Installed', 'Allowance', 'Resettle', 'Trade history', '如何重置密码',
  ]) assert.equal(press(label).risk, null, label)
})

test('只看按钮和菜单项：列表里叫“替换”的一行、“允许通知”的开关，点它不问', () => {
  for (const role of ['AXRow', 'AXCell', 'AXStaticText']) assert.equal(press('替换', { role }).risk, null, role)
  assert.equal(press('允许通知', { role: 'AXCheckBox' }).risk, null)
  const menu = (label) => press(label, { role: 'AXMenuItem' }).risk
  assert.equal(menu('上次打开的版本'), null)
  assert.equal(menu('复原到上次存储的版本'), null)
  assert.equal(menu('重新启动…'), 'other')
  assert.equal(menu('全部删除'), 'delete')
  assert.equal(menu('删除记录'), 'delete', '“删除记录”是删，不当成去看一份记录')
})

test('同一个字看旁边是什么：查找替换里的“替换”、搜索条件旁的“重置”、审批里的“同意”都不问', () => {
  assert.equal(press('全部替换', { near: [el('查找', 'AXTextField'), el('替换为', 'AXTextField')] }).risk, null)
  assert.equal(press('重置', { near: [el('查询')] }).risk, null)
  assert.equal(press('重置', { near: [el('查询', 'AXButton', { bounds: [10, 400, 80, 24] })] }).risk, 'other', '不在同一行')
  assert.equal(press('同意', { texts: ['报销单 #1024，金额 300 元'] }).risk, null)
  assert.equal(press('同意并继续', { texts: ['请阅读《用户协议》和《隐私政策》'] }).risk, 'other')
  assert.equal(press('Accept all', { texts: ['This site uses cookies'] }).risk, 'other')
})

test('确认卡上写的是这个动作，读得到文件名就写出来', () => {
  const replace = press('替换', { near: [el('文件名', 'AXTextField', { value: '十二月.xlsx' })], texts: ['“十二月.xlsx”已经存在，要替换它吗？'] })
  assert.deepEqual([replace.card.title, replace.card.primary, replace.card.secondary], ['要替换“十二月.xlsx”吗？', '替换', '取消'])
  assert.equal(replace.card.reason, '原有内容将被覆盖，无法恢复。')
  const discard = press('Don’t Save')
  assert.deepEqual([discard.card.title, discard.card.primary, discard.card.secondary], ['要放弃未保存的更改吗？', '不保存', '取消'])
  const buy = press('立即买入')
  assert.deepEqual([buy.card.title, buy.card.primary, buy.card.secondary], ['要买入吗？', '买入', '取消'])
})

test('要做的事本身就是取消：次按钮写“不取消……”，两个钮分得清', () => {
  const { card } = press('取消订单')
  assert.deepEqual([card.title, card.reason, card.primary, card.secondary], ['要取消订单吗？', '此操作无法撤销。', '取消订单', '不取消订单'])
  assert.deepEqual([press('撤单').card.primary, press('撤单').card.secondary], ['撤单', '取消'])
})

test('焦点停在“替换”上按回车、按空格，和点它一样', () => {
  const element = el('替换')
  const view = { ...scene(element), focusedElementId: element.id }
  for (const key of ['return', 'space']) assert.equal(assessRisk({ id: 'a', kind: 'key', args: { key } }, { view }).risk, 'other', key)
  assert.equal(assessRisk({ id: 'a', kind: 'key', args: { key: 'tab' } }, { view }), null)
})

test('没同意、没等到：回给模型的话说清楚是哪个按钮，给用户看的说清楚什么没做', async () => {
  const shell = new FakeShell()
  const gate = createGate({ shell, confirmTimeoutMs: 20 })
  const { action, element, view } = press('替换')
  const denied = gate.evaluate(action, { element, view })
  gate.resolveConfirm(shell.last('confirm').id, 'deny')
  assert.deepEqual(await denied, { allowed: false, reason: 'GATE_DENIED', detail: '用户没有同意点“替换”', notice: '已取消，未替换' })
  const late = await gate.evaluate(action, { element, view })
  assert.match(late.detail, /没有确认，没有点“替换”$/)
  assert.equal(late.notice, '超时未确认，未替换')
  // 动作本身带着“不”、说不出是哪一类的，给用户看的那句另写
  const of = async (label, more = {}) => {
    const p = press(label), answer = gate.evaluate(p.action, { element: p.element, view: p.view, ...more })
    gate.resolveConfirm(shell.last('confirm').id, 'deny')
    return [(await answer).notice, (await gate.evaluate(p.action, { element: p.element, view: p.view, ...more })).notice]
  }
  assert.deepEqual(await of('不保存'), ['已取消，更改未丢弃', '超时未确认，更改未丢弃'])
  assert.deepEqual(await of('归档', { modelRisk: 'other' }), ['已取消', '超时未确认，已取消'])
})

// ── 卡上写清楚动的是哪一个 ──

const cell = (text, x, y, w = 80) => ({ text, bounds: [x, y, w, 16], role: 'AXStaticText' })
const PEOPLE = [['赵桂英', '市场部', '1280.00', '待审批'], ['李涛', '人事部', '360.00', '待审批'], ['王磊', '财务部', '96.00', '已通过']]
/** 一张表：每行一个勾选框、四格字（金额是输入框）、一个按钮。 */
function table(button, { ticks = [], role = 'AXButton' } = {}) {
  const elements = [], texts = [cell('共 3 条', 20, 8)]
  PEOPLE.forEach(([name, dept, amount, state], i) => {
    const y = 100 + i * 30
    elements.push(el(`选择 ${name}`, 'AXCheckBox', { bounds: [16, y, 16, 16], checked: ticks.includes(name) }))
    texts.push(cell(name, 50, y), cell(dept, 140, y), cell(state, 330, y))
    elements.push(el(`金额 ${name}`, 'AXTextField', { bounds: [230, y - 2, 80, 20], value: amount }))
    elements.push(el(button, role, { bounds: [420, y - 3, 50, 22] }))
  })
  return { elements, texts, target: { appName: '报销', title: '报销审批' } }
}
const cardFor = (view, element) => {
  const action = { id: 'a_1', viewId: 'v', kind: 'click', target: { element: element.id } }
  return confirmCard({ ...assessRisk(action, { element, view }), byRule: true }, { action, element, view })
}
const factOf = (card, label) => card.facts.find((f) => f.label === label)?.value ?? null

test('每行一个“删除”：卡上写着是哪一行，不拿别的行的金额来写', () => {
  const view = table('删除')
  const second = view.elements.filter((e) => e.label === '删除')[1]
  const card = cardFor(view, second)
  assert.equal(card.title, '要删除此项吗？')
  assert.deepEqual(card.facts[0], { label: '项目', value: '李涛 人事部 360.00 待审批' })
  assert.equal(factOf(card, '金额'), '360.00')
  for (const other of ['赵桂英', '1280.00', '王磊']) assert.ok(!JSON.stringify(card).includes(other), other)
  // 英文按钮、链接也一样
  const web = table('Delete', { role: 'AXLink' })
  assert.equal(cardFor(web, web.elements.filter((e) => e.label === 'Delete')[2]).facts[0].value, '王磊 财务部 96.00 已通过')
  // 搜得只剩一行，照样看得出
  const one = { ...view, elements: view.elements.slice(3, 6), texts: view.texts.slice(4, 7) }
  assert.equal(cardFor(one, one.elements[2]).facts[0].value, '李涛 人事部 360.00 待审批')
})

test('一项占两行字、一排几张卡片：只写自己那一块的', () => {
  const chats = { elements: [], texts: [], target: { appName: '聊天', title: '会话' } }
  for (const [i, [who, last]] of [['王五', '周五交付可以'], ['李四', '好的'], ['评审组', '改到四点']].entries()) {
    chats.texts.push(cell(who, 20, 100 + i * 60), cell(last, 20, 122 + i * 60))
    chats.elements.push(el('删除', 'AXButton', { bounds: [300, 109 + i * 60, 50, 22] }))
  }
  assert.equal(cardFor(chats, chats.elements[1]).facts[0].value, '李四 好的')
  const cards = { elements: [], texts: [], target: { appName: '相册', title: '相册' } }
  for (const [i, name] of ['旅行', '家人', '小猫', '美食'].entries()) {
    const [x, y] = [20 + (i % 2) * 200, 100 + Math.floor(i / 2) * 160]
    cards.texts.push(cell(name, x, y))
    cards.elements.push(el('删除', 'AXButton', { bounds: [x + 40, y + 60, 50, 22] }))
  }
  assert.equal(cardFor(cards, cards.elements[1]).facts[0].value, '家人')
})

test('只看得见一部分的：不写死是几项；界面上自己写着“已选 4 封”的照它写', () => {
  const row = (id, y, name) => ({ id, role: 'AXCheckBox', label: `勾选 ${name}`, checked: true, enabled: true, bounds: [10, y, 16, 16] })
  const text = (t, y, x = 60) => ({ text: t, bounds: [x, y, 120, 16] })
  const del = { id: 'd', role: 'AXButton', label: '删除', enabled: true, bounds: [300, 10, 60, 24] }
  const view = (...texts) => ({ elements: [del, row('1', 100, '甲'), row('2', 140, '乙')], texts: [text('甲', 100), text('乙', 140), ...texts], partial: true })
  const card = (v) => confirmCard({ risk: 'delete' }, { element: del, view: v })
  assert.equal(card(view()).title, '要删除吗？')
  assert.equal(card(view()).facts.find((f) => f.label === '已选').value, '甲、乙，可能还有未显示的项')
  assert.equal(card(view(text('已选 4 封', 10, 200))).title, '要删除已选的 4 封吗？')
})

test('上面那个“删除”动的是勾着的几行：写出是哪几个', () => {
  const top = (label) => el(label, 'AXButton', { bounds: [500, 40, 80, 24] })
  const view = table('编辑', { ticks: ['赵桂英', '王磊'] })
  for (const label of ['删除', '批量删除', '删除所选']) {
    const card = cardFor({ ...view, elements: [top(label), ...view.elements] }, top(label))
    assert.equal(card.title, '要删除已选的 2 项吗？', label)
    assert.equal(factOf(card, '已选'), '赵桂英、王磊')
    assert.equal(factOf(card, '金额'), null, '每行都有金额，不写')
  }
  // 没勾、说的是别的东西
  assert.equal(cardFor(table('编辑'), top('删除')).title, '要删除吗？')
  assert.equal(cardFor(view, top('删除账户')).title, '要删除“删除账户”吗？')
  // 设置页上的一排勾选框不是列表
  const settings = { elements: ['启用通知', '自动更新'].map((label, i) => el(label, 'AXCheckBox', { bounds: [16, 100 + i * 30, 120, 16], checked: true })), texts: [], target: {} }
  assert.equal(factOf(cardFor(settings, top('删除')), '已选'), null)
})

test('要付多少：好几个价钱时认“合计”，分不出来就不写', () => {
  const pay = el('支付', 'AXButton', { bounds: [400, 300, 80, 24] })
  const at = (texts) => cardFor({ elements: [pay], texts, target: {} }, pay)
  const goods = [cell('耳机 ¥99.00', 20, 100), cell('支架 ¥29.00', 20, 130)]
  assert.equal(at([...goods, cell('合计 ¥128.00', 20, 200)]).title, '要支付 ¥128.00 吗？')
  assert.equal(at([...goods, cell('应付', 20, 200, 40), cell('¥128.00', 80, 200), cell('已减 ¥5.00', 200, 200)]).title, '要支付 ¥128.00 吗？')
  assert.equal(at(goods).title, '要支付吗？')
  assert.equal(at([goods[0]]).title, '要支付 ¥99.00 吗？')
})
