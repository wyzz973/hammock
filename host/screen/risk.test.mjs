import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCommand } from '../models/dialects/screen.mjs'
import { aim, viewOf } from './aim.mjs'
import { ScreenGate, returnSends } from './risk.mjs'

const el = (id, role, label, bounds, more = {}) => ({ id, role, label, value: null, enabled: true, bounds, ...more })
const look = (elements, front = {}) => ({
  seq: 1, at: 1, display: { id: 1, x: 0, y: 0, width: 1000, height: 600 }, picture: { width: 1000, height: 600 },
  front: { windowId: 7, name: '示例', bundleId: 'com.example.app', title: '一', ...front }, controls: { elements, texts: [] },
})

function gate() {
  const sent = []
  const g = new ScreenGate({ shell: { send: (m) => sent.push(m) }, confirmTimeoutMs: 40 })
  const ctx = (line, view, more = {}) => {
    const command = parseCommand(line)
    const aimed = command.target ? aim(command.target, view) : null
    return [command, { look: view, aimed: aimed?.ok ? aimed : null, ...more }]
  }
  return {
    sent, g,
    early: (line, view, more) => g.early(...ctx(line, view, more)),
    /** 问不问：弹没弹卡。倒计时很短，走完就是不同意。 */
    async asks(line, view, more) { const n = sent.length; const got = await g.pass(...ctx(line, view, more)); assert.equal(got.allowed, sent.length === n); return sent[n]?.title ?? null },
  }
}

const box = (more) => el('5', 'AXTextArea', '输入', [100, 500, 600, 60], { focused: true, ...more })

test('聊天应用里按回车就是发出去；搜索框、别的应用不是', () => {
  const chat = { name: '微信', bundleId: 'com.tencent.xinWeChat' }
  assert.equal(returnSends(viewOf(look([box()], chat))), true)
  assert.equal(returnSends(viewOf(look([box({ role: 'AXSearchField', label: '' })], chat))), false)
  assert.equal(returnSends(viewOf(look([box({ label: '搜索' })], chat))), false)
  assert.equal(returnSends(viewOf(look([box()], { name: '备忘录' }))), false)
  // 微信这类读不到控件：刚打过字就算
  assert.equal(returnSends(viewOf(look([], chat)), { writing: true }), true)
  assert.equal(returnSends(viewOf(look([], chat)), { writing: false }), false)
})

test('网页上打字的框旁边有“发送”：按回车也是发出去；跟 AI 助手说话不算', () => {
  const beside = [box(), el('6', 'AXButton', '发送', [710, 510, 60, 40])]
  assert.equal(returnSends(viewOf(look(beside, { name: 'Chrome', title: '群聊' }))), true)
  assert.equal(returnSends(viewOf(look(beside, { name: 'Chrome', title: 'DeepSeek' }))), false)
  assert.equal(returnSends(viewOf(look([box(), el('6', 'AXButton', '发送', [900, 20, 60, 40])], { name: 'Chrome' }))), false, '离得远的不算')
})

test('弹卡的：标题是收不回来的、模型写了 !、画布上模型说是“删除”的、点下去的那一点上其实是“删除”', async () => {
  const { asks } = gate()
  const v = look([el('1', 'AXButton', '发送', [10, 10, 60, 20]), el('2', 'AXButton', '保存', [100, 10, 60, 20]), el('3', 'AXButton', '', [200, 10, 20, 20])])
  assert.ok(await asks('click "发送"#1', v))
  assert.equal(await asks('click "保存"#2', v), null)
  assert.ok(await asks('click "保存"#2 !', v))
  assert.ok(await asks('click "删除" 500,300', v))
  assert.ok(await asks('click "删除"#3', v), '只有图标、没有标题的，模型写的名字是唯一的线索')
  assert.ok(await asks('click "保存"#2', v, { under: el('9', 'AXButton', '永久删除', [100, 10, 60, 20]) }))
})

test('弹卡的键：聊天应用里的回车、打字带着换行、清空废纸篓这类快捷键；平常打字、换行不问', async () => {
  const { asks } = gate()
  const chat = look([box()], { name: '微信', bundleId: 'com.tencent.xinWeChat' })
  const notes = look([box()], { name: '备忘录', bundleId: 'com.apple.Notes' })
  assert.equal(await asks('press return', chat, { writing: true }), '要发送吗？')
  assert.ok(await asks('type "晚上几点？\\n"', chat))
  assert.equal(await asks('type "晚上几点？"', chat), null)
  assert.equal(await asks('press return', notes, { writing: true }), null)
  assert.equal(await asks('type "第一行\\n第二行\\n"', notes), null)
})

test('他还没说完时先做哪些：看得见撤得回的先做，别的压着', () => {
  const { early } = gate()
  const v = look([el('1', 'AXButton', '导出', [10, 10, 60, 20]), el('2', 'AXCheckBox', '李四', [100, 10, 60, 20], { checked: false }), box(), el('7', 'AXPopUpButton', '状态', [300, 10, 90, 20], { value: '全部' })])
  for (const line of ['open "备忘录"', 'url https://example.com', 'scroll down 300', 'say "好"', 'circle "李四"#2', 'click "李四"#2', 'click "输入"#5', 'type "明天开会"', 'press cmd+f', 'press down 3']) assert.equal(early(line, v), true, line)
  for (const line of ['click "导出"#1', 'click "李四"#2 !', 'type "一\\n二"', 'press cmd+v', 'press return', 'press cmd+q', 'drag "李四"#2 to "导出"#1']) assert.equal(early(line, v), false, line)
})

test('还没说完时，打的字、开的应用、开的网页要对一下他说过没有', () => {
  const v = look([{ id: '5', role: 'AXTextField', label: '输入', bounds: [0, 0, 200, 24] }])
  const early = (line, said) => gate().early(line, v, { said })
  assert.equal(early('type "周远"', '姓名填周远'), true)
  assert.equal(early('type "13800001234"', '手机一三八零零零零一二三四'), true)
  assert.equal(early('type "伞"', '帮我找一把'), false)
  assert.equal(early('open "备忘录"', '打开备忘录'), true)
  assert.equal(early('open "备忘录"', '帮我把'), false, '话只有半截，应用是猜的')
  assert.equal(early('open "备忘录"', '我要记点东西'), true, '话说全了，开哪个由它定')
  assert.equal(early('url https://example.com', '帮我看一下明天的天气'), true)
  assert.equal(early('url https://example.com', '帮我找一把'), false)
  assert.equal(early('search "行距怎么调"', '行距在哪儿调'), false, '问的是眼前这个窗口里的，先别走开')
  assert.equal(early('open "系统设置"', '声音怎么调'), false)
  assert.equal(early('open "系统设置"', '打开系统设置，看看声音怎么调'), true, '他说了要开哪个')
})

// ───────────── 删的是哪一样 ─────────────

const row = (id, label, y, more) => el(id, 'AXRow', label, [100, y, 400, 30], more)
const cardOf = (g) => async (...args) => { await g.asks(...args); return g.sent.findLast((m) => m.type === 'confirm') }

test('光按 delete：光标不在字里，删的是选中的那一项，先问；在改字的不问', async () => {
  const g = gate()
  const list = look([el('9', 'AXOutline', '录音', [100, 60, 400, 300], { focused: true }), row('1', '晨会', 60), row('2', '采访老周', 90, { selected: true })])
  assert.equal(await g.asks('press delete', list), '要删除“采访老周”吗？')
  assert.equal(await g.asks('press delete', list, { writing: true }), '要删除“采访老周”吗？', '光标在单子上，打过字也不是在改字')
  assert.ok(await g.asks('press backspace', look([])), '读不到光标的，多问一句')
  for (const [view, more] of [
    [look([box({ value: '写了一半' })]), {}], // 光标在字里
    [look([]), { writing: true }], // 刚在这儿打过字
    [look([el('9', 'AXWebArea', '文档', [0, 0, 900, 500], { focused: true })]), { picked: { words: true } }], // 双击选中了一个词
  ]) assert.equal(await g.asks('press delete', view, more), null)
  assert.equal(g.early('press delete', list), false, '他还没说完时不先删')
})

test('一条日程、一张卡片在有的应用里也是按钮：刚点过、他也提到过，卡上才写它；点过“排序”再删的，不写成删“排序”', async () => {
  const g = gate()
  const week = look([el('9', 'AXGroup', '日历', [100, 60, 400, 300], { focused: true }), el('1', 'AXButton', '修空调，12-27 09:30 到 11:30', [120, 80, 90, 40])])
  const picked = { names: ['修空调，12-27 09:30 到 11:30'], loose: true }
  assert.equal(await g.asks('press delete', week, { picked, said: '把修空调那条删了' }), '要删除“修空调，12-27 09:30 到 11:30”吗？')
  assert.equal(await g.asks('press delete', week, { picked, said: '这条不要了' }), '要删除吗？')
  assert.equal(await g.asks('press delete', week, { picked: { names: ['排序'], loose: true }, said: '把第一条删了' }), '要删除吗？')
})

test('选中好几样一起删：照实说几样；边栏里选中的文件夹不算进去', async () => {
  const g = gate()
  const view = look([
    el('9', 'AXOutline', '录音', [200, 60, 400, 300], { focused: true }),
    el('8', 'AXRow', '最近', [0, 60, 150, 30], { selected: true }), row('1', '晨会', 60, { selected: true }), row('2', '采访老周', 90, { selected: true }),
  ])
  const card = await cardOf(g)('press delete', view, { picked: { names: ['晨会', '采访老周'] } })
  assert.equal(card.title, '要删除这 2 项吗？')
  assert.equal(card.facts.find((f) => f.label === '项目').value, '晨会、采访老周')
})

test('右键点了哪一项，菜单里的“删除”说的就是它，和别处勾着什么没有关系', async () => {
  const g = gate()
  const view = look([
    el('1', 'AXCheckBox', '工作', [0, 60, 80, 20], { checked: true }), el('2', 'AXCheckBox', '家里', [0, 90, 80, 20], { checked: true }),
    row('3', '买猫粮', 60), row('4', '修水龙头', 90), el('5', 'AXMenuItem', '删除', [300, 120, 80, 20]),
  ])
  const card = await cardOf(g)('click "删除"#5', view, { picked: { names: ['修水龙头'], menu: true } })
  assert.equal(card.title, '要删除“修水龙头”吗？')
  assert.equal(card.facts.find((f) => f.label === '已选'), undefined)
  // 不知道是谁的菜单：不猜，也不说是勾着的那几个
  const blank = await cardOf(g)('click "删除"#5', view)
  assert.equal(blank.title, '要删除吗？')
  assert.equal(blank.facts.find((f) => f.label === '已选'), undefined)
})
