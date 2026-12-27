import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quick } from './quick.mjs'

/** 本机自己认得出来的几句话。认错比认不出糟得多，所以一半的例子是“不该认”。 */

const el = (id, role, label, more = {}) => ({ id, role, label, value: null, enabled: true, bounds: [0, 0, 80, 24], ...more })
const look = (elements = [], front = {}) => ({
  seq: 1, display: { id: 1, x: 0, y: 0, width: 1000, height: 600 }, picture: { width: 1000, height: 600 },
  front: { windowId: '7', name: '示例', bundleId: 'com.example.app', height: 500, ...front }, controls: { elements, texts: [] },
})
const page = look([el('1', 'AXButton', '保存'), el('2', 'AXButton', '发送'), el('3', 'AXCheckBox', '置顶', { checked: false }), el('4', 'AXButton', '下一页'), el('5', 'AXTab', '音乐')])
const lines = (text, at = page, o) => { const got = quick(text, at, o); return got && [...got.commands.map((c) => c.line), ...(got.whole ? [] : ['…'])] }

test('打开应用：只说了名字的；名字对不对由驱动去对', () => {
  for (const said of ['打开备忘录', '帮我打开备忘录。', '请打开一下备忘录'.replace('一下', ''), '打开备忘录吧', '切到备忘录']) assert.deepEqual(lines(said), ['open "备忘录"'], said)
  assert.deepEqual(lines('open Safari'), ['open "Safari"'])
  for (const said of ['打开音乐', '打开第一个文件', '打开桌面上的报价单', '打开这个链接', '打开设置里的蓝牙', '要不要打开备忘录', '打开']) assert.equal(lines(said), null, said)
})

test('点看得见的、勾选、滚、撤销', () => {
  assert.deepEqual(lines('点保存'), ['click "保存"#1'])
  assert.deepEqual(lines('点一下保存按钮'), ['click "保存"#1'])
  assert.deepEqual(lines('下一页'), ['click "下一页"#4'])
  assert.deepEqual(lines('勾选置顶'), ['click "置顶"#3'])
  assert.deepEqual(lines('往下滚'), ['scroll down 300'])
  assert.deepEqual(lines('往上滚一点'), ['scroll up 160'])
  assert.deepEqual(lines('撤销'), ['press cmd+z'])
  for (const said of ['点取消', '取消勾选置顶', '滚到底', '点哪个保存', '保存了吗', '不要点保存', '点保存旁边那个']) assert.equal(lines(said), null, said)
  assert.equal(lines('点保存', look([el('1', 'AXButton', '保存'), el('9', 'AXButton', '保存')])), null, '两个都叫保存')
  assert.equal(lines('点保存', look([el('1', 'AXButton', '保存', { enabled: false })])), null, '按不了')
})

test('浏览器里的返回、刷新；别的应用里不猜', () => {
  const web = look([], { bundleId: 'com.google.Chrome' })
  assert.deepEqual(lines('返回', web), ['press cmd+['])
  assert.deepEqual(lines('刷新一下', web), ['press cmd+r'])
  assert.deepEqual(lines('新开一个标签页', web), ['press cmd+t'])
  assert.equal(lines('返回'), null)
  assert.equal(lines('刷新一下'), null)
})

test('擦掉画的：屏幕上有画着的才算', () => {
  assert.deepEqual(lines('擦掉', page, { inks: 2 }), ['clear'])
  assert.deepEqual(lines('把标注都清掉', page, { inks: 1 }), ['clear'])
  assert.equal(lines('擦掉'), null)
})

test('一句话好几段：认得出的先做，会换画面的后面留给模型', () => {
  assert.deepEqual(lines('打开备忘录，新建一条，写上周五交房租'), ['open "备忘录"', '…'])
  assert.deepEqual(lines('撤销，再往下滚'), ['press cmd+z', 'scroll down 300'])
  assert.deepEqual(lines('点保存，再点发送'), ['click "保存"#1', '…'])
  assert.equal(lines('把标题改成周报，再点保存'), null, '开头就认不出的，整句给模型')
})

test('说到一半改了口的：一段都不抢着做', () => {
  for (const said of ['点保存，不对，点置顶', '打开备忘录，算了，打开计算器', '把音量调到三十，不对，五十']) assert.equal(lines(said), null, said)
})

test('音量、切歌：一句话就是一下；说的是别的声音的不认', () => {
  assert.deepEqual(lines('把音量调到三十'), ['volume 30'])
  assert.equal(quick('把音量调到三十', page).commands[0].to, 30)
  assert.deepEqual(lines('声音调到百分之五十'), ['volume 50'])
  assert.deepEqual(lines('音量20%'), ['volume 20'])
  assert.deepEqual(lines('声音大一点'), ['volume up'])
  assert.deepEqual(lines('小声点'), ['volume down'])
  assert.deepEqual(lines('静音'), ['volume mute'])
  assert.deepEqual(lines('取消静音'), ['volume unmute'])
  assert.deepEqual(lines('暂停播放'), ['press playpause'])
  assert.deepEqual(lines('下一首'), ['press next'])
  assert.deepEqual(lines('点下一首', look([el('1', 'AXButton', '下一首')])), ['click "下一首"#1'])
  for (const said of ['把视频的声音调到三十', '音量多大', '音量调到三百', '暂停', '麦克风静音', '声音']) assert.equal(lines(said), null, said)
})
