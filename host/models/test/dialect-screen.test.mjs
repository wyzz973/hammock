import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseKeyCombo } from '../dialects/common.mjs'
import { repeatingTail } from '../dialects/stream-parse.mjs'
import { parseCommand, decodeScreen, encodeScreen, encodeRoute, decodeRoute, screenRules, keptText, nowText, pictureMap, modelSpace, encodeSpot, decodeSpot } from '../dialects/screen.mjs'

/** 只比有意义的字段，line 另外测。 */
const read = (line) => { const { line: _, ...rest } = parseCommand(line) ?? {}; return rest }

test('提示词里的例子自己都读得懂', () => {
  const rules = screenRules()
  const examples = rules.slice(rules.indexOf('例子（')).split('\n').slice(1).filter((l) => !l.startsWith('他说'))
  assert.ok(examples.length >= 9)
  for (const line of examples) assert.ok(parseCommand(line)?.verb, line)
})

test('点一下：编号、位置、只写名字', () => {
  assert.deepEqual(read('click "发送"#12'), { verb: 'click', target: { name: '发送', id: '12' }, button: 'left', count: 1 })
  assert.deepEqual(read('click "发送" #12 !'), { verb: 'click', target: { name: '发送', id: '12' }, button: 'left', count: 1, risky: true })
  assert.deepEqual(read('click "红色的圆" 812,440'), { verb: 'click', target: { name: '红色的圆', point: [812, 440] }, button: 'left', count: 1 })
  assert.deepEqual(read('click "导出为 PDF"'), { verb: 'click', target: { name: '导出为 PDF' }, button: 'left', count: 1 })
  assert.deepEqual(read('double_click “报告”#3'), { verb: 'click', target: { name: '报告', id: '3' }, button: 'left', count: 2 })
  assert.deepEqual(read('right_click 10 20'), { verb: 'click', target: { point: [10, 20] }, button: 'right', count: 1 })
})

test('点一下：模型爱写的别的样子', () => {
  for (const line of ['click(id=80)', 'click #80', 'click(#80)', '- click #80', '`click #80`', '1. click #80']) assert.deepEqual(read(line).target, { id: '80' }, line)
  for (const line of ['click(812, 440)', 'click 812 440', 'click (812,440)', 'click(x=812, y=440)', 'click at 812,440', 'click @812,440', 'CLICK [812, 440]']) assert.deepEqual(read(line).target, { point: [812, 440] }, line)
  assert.deepEqual(read('click #12 "发送"').target, { name: '发送', id: '12' })
  assert.deepEqual(read('click "发送" at 812,440').target, { name: '发送', point: [812, 440] })
  assert.equal(read('click 812,440 right').button, 'right')
  assert.equal(read('click "图标" 812,440 double').count, 2)
})

test('打字：引号里什么都可以有', () => {
  assert.equal(read('type "他说"好"，走了"').text, '他说"好"，走了')
  assert.equal(read('type "第一行\\n第二行"').text, '第一行\n第二行')
  assert.equal(read('type "a\\\\b\\t"').text, 'a\\b\t')
  assert.equal(read('type “你好”').text, '你好')
  assert.equal(read('type 你好').text, '你好')
  assert.equal(read('type "50% off #1, 3+4=7!"').text, '50% off #1, 3+4=7!')
  assert.equal(read('type "收到"').risky, undefined)
  assert.equal(read('type "收到\\n" !').risky, true)
  assert.match(parseCommand('type ""').error, /没有写内容/)
})

test('填：名字、编号、要填的字各归各', () => {
  assert.deepEqual(read('fill "标题"#8 "周报"'), { verb: 'fill', target: { name: '标题', id: '8' }, text: '周报' })
  assert.deepEqual(read('fill #8 "周报"'), { verb: 'fill', target: { id: '8' }, text: '周报' })
  assert.deepEqual(read('fill 100,200 "他说"好""'), { verb: 'fill', target: { point: [100, 200] }, text: '他说"好"' })
  assert.deepEqual(read('fill "搜索" "red shoes"'), { verb: 'fill', target: { name: '搜索' }, text: 'red shoes' })
  assert.deepEqual(read('fill "搜索"#3 ""'), { verb: 'fill', target: { name: '搜索', id: '3' }, text: '' })
  assert.match(parseCommand('fill "周报"').error, /填到哪儿/)
})

test('按键：组合键、连按几下', () => {
  assert.deepEqual(read('press cmd+shift+t'), { verb: 'press', key: 't', modifiers: ['command', 'shift'], times: 1 })
  assert.deepEqual(read('press return'), { verb: 'press', key: 'return', modifiers: [], times: 1 })
  assert.deepEqual(read('press down 3'), { verb: 'press', key: 'down', modifiers: [], times: 3 })
  assert.deepEqual(read('press down x3'), { verb: 'press', key: 'down', modifiers: [], times: 3 })
  assert.deepEqual(read('press 5'), { verb: 'press', key: '5', modifiers: [], times: 1 })
  assert.deepEqual(read('press "cmd+a"'), { verb: 'press', key: 'a', modifiers: ['command'], times: 1 })
  assert.deepEqual(read('hotkey cmd shift 4'), read('press cmd+shift+4'))
  assert.deepEqual(read('press cmd+='), { verb: 'press', key: '=', modifiers: ['command'], times: 1 })
  assert.equal(read('press return !').risky, true)
})

test('按键：各家的写法换成驱动认识的键名；加号键本身也写得出来', () => {
  assert.deepEqual(parseKeyCombo('cmd+shift+A'), { key: 'a', modifiers: ['command', 'shift'] })
  assert.deepEqual(parseKeyCombo('Control+C'), { key: 'c', modifiers: ['control'] })
  assert.deepEqual(parseKeyCombo('CTRL+ENTER'), { key: 'return', modifiers: ['control'] })
  assert.deepEqual(parseKeyCombo('BackSpace'), { key: 'delete', modifiers: [] })
  assert.deepEqual(parseKeyCombo('Page_Up'), { key: 'pageup', modifiers: [] })
  assert.deepEqual(parseKeyCombo('+'), { key: '+', modifiers: [] }, '加号键本身')
  assert.deepEqual(parseKeyCombo('cmd++'), { key: '+', modifiers: ['command'] })
  assert.deepEqual(parseKeyCombo('cmd + +'), { key: '+', modifiers: ['command'] })
  assert.throws(() => parseKeyCombo('++'), /无法解析按键/)
})

test('滚：往哪边、多少、在哪儿', () => {
  assert.deepEqual(read('scroll down 600'), { verb: 'scroll', dx: 0, dy: 600 })
  assert.deepEqual(read('scroll down'), { verb: 'scroll', dx: 0, dy: 500 })
  assert.deepEqual(read('scroll up 300 "列表"#4'), { verb: 'scroll', dx: 0, dy: -300, target: { name: '列表', id: '4' } })
  assert.deepEqual(read('scroll down 600 at 812,440'), { verb: 'scroll', dx: 0, dy: 600, target: { point: [812, 440] } })
  assert.deepEqual(read('scroll 812,440 down 600'), { verb: 'scroll', dx: 0, dy: 600, target: { point: [812, 440] } })
  assert.deepEqual(read('scroll right 400px'), { verb: 'scroll', dx: 400, dy: 0 })
  assert.deepEqual(read('scroll 812 440 0 600'), { verb: 'scroll', dx: 0, dy: 600, target: { point: [812, 440] } })
})

test('拖：两点、拐弯、名字和编号混着写', () => {
  assert.deepEqual(read('drag 1,2 to 3,4').path, [{ point: [1, 2] }, { point: [3, 4] }])
  assert.deepEqual(read('drag 1 2 3 4').path, [{ point: [1, 2] }, { point: [3, 4] }])
  assert.deepEqual(read('drag 1,2 to 3,4 to 5,6').path.length, 3)
  assert.deepEqual(read('drag "报告.pdf" 300,420 to "归档"#15').path, [{ name: '报告.pdf', point: [300, 420] }, { name: '归档', id: '15' }])
  assert.deepEqual(read('drag "报告.pdf" to "归档"').path, [{ name: '报告.pdf' }, { name: '归档' }])
  assert.match(parseCommand('drag 1,2').error, /从哪儿到哪儿/)
})

test('画：圈、线、箭头、标签、手绘', () => {
  assert.deepEqual(read('circle "¥128"#31'), { verb: 'ink', shape: 'circle', target: { name: '¥128', id: '31' } })
  assert.deepEqual(read('circle "¥128"#31 "现价"'), { verb: 'ink', shape: 'circle', target: { name: '¥128', id: '31' }, text: '现价' })
  assert.deepEqual(read('circle #31 "现价"'), { verb: 'ink', shape: 'circle', target: { id: '31' }, text: '现价' })
  assert.deepEqual(read('mark 100,200,300,40'), { verb: 'ink', shape: 'mark', target: { rect: [100, 200, 300, 40] } })
  assert.deepEqual(read('circle 100 200 30'), { verb: 'ink', shape: 'circle', target: { rect: [70, 170, 60, 60] } })
  assert.deepEqual(read('underline "合计" 640,412'), { verb: 'ink', shape: 'underline', target: { name: '合计', point: [640, 412] } })
  assert.deepEqual(read('arrow 1,2 to 3,4 "看这里"'), { verb: 'ink', shape: 'arrow', path: [{ point: [1, 2] }, { point: [3, 4] }], text: '看这里' })
  assert.deepEqual(read('arrow 1,2 to "保存"#4'), { verb: 'ink', shape: 'arrow', path: [{ point: [1, 2] }, { name: '保存', id: '4' }] })
  assert.deepEqual(read('label 100,200 "先点这个"'), { verb: 'label', target: { point: [100, 200] }, text: '先点这个' })
  assert.deepEqual(read('pen 1,2 3,4 5,6 color=sky width=5'), { verb: 'ink', shape: 'path', points: [[1, 2], [3, 4], [5, 6]] })
  assert.deepEqual(read('clear'), { verb: 'clear' })
})

test('打开、网址、窗口、等、放大、说、做完', () => {
  assert.deepEqual(read('open "备忘录"'), { verb: 'open', app: '备忘录' })
  assert.deepEqual(read('open 备忘录'), { verb: 'open', app: '备忘录' })
  assert.deepEqual(read('open "https://example.com/a?b=1#c"'), { verb: 'url', url: 'https://example.com/a?b=1#c' })
  assert.deepEqual(read('url "example.com"'), { verb: 'url', url: 'https://example.com' })
  assert.deepEqual(read('window "周报"'), { verb: 'window', title: '周报' })
  assert.deepEqual(read('wait 800'), { verb: 'wait', ms: 800 })
  assert.deepEqual(read('wait 2s'), { verb: 'wait', ms: 2000 })
  assert.deepEqual(read('wait'), { verb: 'wait', ms: 1500 })
  assert.deepEqual(read('zoom 100,200,300,120'), { verb: 'zoom', target: { rect: [100, 200, 300, 120] } })
  assert.deepEqual(read('zoom "表格"#7'), { verb: 'zoom', target: { name: '表格', id: '7' } })
  assert.deepEqual(read('say "128 元"'), { verb: 'say', text: '128 元' })
  assert.deepEqual(read('say("你好")'), { verb: 'say', text: '你好' })
  assert.deepEqual(read('done "改好了"'), { verb: 'done', summary: '改好了' })
  assert.deepEqual(read('done'), { verb: 'done', summary: '' })
  assert.deepEqual(read('Done.'), { verb: 'done', summary: '' })
  assert.deepEqual(read('none'), { verb: 'none' })
  assert.deepEqual(read('none（他在跟别人说话）'), { verb: 'none' })
})

test('不是指令的话', () => {
  for (const line of ['我来帮你打开备忘录', 'Click the button to continue', 'Type your password here', 'Open the file menu and choose export']) assert.ok(parseCommand(line).prose, line)
  for (const line of ['', '   ', '```', '```text', '# 想一下', '// 说明']) assert.equal(parseCommand(line), null, line)
})

test('写进历史的那一行是它原来写的，去掉多余的包装', () => {
  assert.equal(parseCommand('- `click "发送"#12`').line, 'click "发送"#12')
})

async function decode(text, size = 3) {
  const events = (async function* () { for (let i = 0; i < text.length; i += size) yield { type: 'text', delta: text.slice(i, i + size) } })()
  const out = []
  for await (const item of decodeScreen(events)) out.push(item)
  return out
}

test('流着读：一行写完就出来，最后一行没换行也算', async () => {
  const seen = []
  const events = (async function* () {
    yield { type: 'text', delta: 'open "备忘录"\ncli' }
    seen.push('第二块')
    yield { type: 'text', delta: 'ck "新建"' }
  })()
  for await (const item of decodeScreen(events)) seen.push(item.command.verb)
  assert.deepEqual(seen, ['open', '第二块', 'click'])
})

test('流着读：先写按住一个修饰键、下一行再点的，合成一下；后面不是鼠标的、自己写了按着什么的，照原样', async () => {
  const lines = async (text) => (await decode(text)).map(({ command: c }) => [c.line, (c.act ?? c).modifiers ?? []])
  assert.deepEqual(await lines('hold shift 3000\nclick [亮着的灯] 10,20\ndone "好"'), [['shift+click [亮着的灯] 10,20', ['shift']], ['done "好"', []]])
  assert.deepEqual(await lines('hold cmd 500\ndrag "甲" 1,2 to "乙" 30,40'), [['command+drag "甲" 1,2 to "乙" 30,40', ['command']]])
  assert.deepEqual(await lines('hold shift 800\nscroll down 300'), [['shift+scroll down 300', ['shift']]])
  assert.deepEqual((await lines('hold cmd 500\nchase click [灯] 1,2')).map((l) => l[1]), [['command']])
  assert.deepEqual((await lines('hold shift 800\ntype "a"')).map((l) => l[0]), ['hold shift 800', 'type "a"'])
  assert.deepEqual((await lines('hold shift 800\ncmd+click "甲" 3,4')).map((l) => l[0]), ['hold shift 800', 'cmd+click "甲" 3,4'])
  assert.deepEqual((await lines('hold space 800\nclick "甲" 3,4')).map((l) => l[0]), ['hold space 800', 'click "甲" 3,4'], '空格不是修饰键')
  assert.deepEqual((await lines('hold shift 800')).map((l) => l[0]), ['hold shift 800'])
})

test('流着读：引号里直接换行的合成一条；忘了关引号的不吞掉后面的指令', async () => {
  const [one, two] = await decode('type "第一行\n第二行\n\n第四行"\npress return\n')
  assert.equal(one.command.text, '第一行\n第二行\n\n第四行')
  assert.equal(two.command.verb, 'press')
  const lost = await decode('say "这是一句\ncircle #3\ndone "好了"\n')
  assert.deepEqual(lost.map((i) => i.command?.verb), ['say', 'ink', 'done'])
})

test('流着读：工具调用的标记不当话，也不执行', async () => {
  const out = await decode('<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="click">[[60,262]]</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>\nclick #3\n')
  assert.equal(out[0].type, 'error')
  assert.deepEqual(out.slice(1).map((i) => i.command?.verb), ['click'])
})

/** 2026-12-21 真机（grok-4.20-non-reasoning，计算器）：摘要里“408 408 408 …”停不下来，这一轮卡了 165 秒。 */
test('结尾在原地打转时给出那一小段', () => {
  assert.ok([' 408', '408 ', '08 4', '8 40'].includes(repeatingTail(`done "结果显示为${' 408'.repeat(60)}`)), '周期是 4 个字符')
  assert.equal(repeatingTail('a'.repeat(300)), 'a')
  assert.equal(repeatingTail('ab'.repeat(40)), null, '不够长不算')
  assert.equal(repeatingTail('The quick brown fox jumps over the lazy dog. '.repeat(10)), null, '周期超过 40 个字符的不算（正常文字里的长句重复）')
  assert.equal(repeatingTail('点一下“Increment primary”按钮，然后确认右边的计数从 0 变成了 1，再把文本框里的内容全选后替换成新的文字。'.repeat(3)), null)
})

test('流着读：陷进重复就停', async () => {
  const out = await decode(`say "${'四零八 '.repeat(200)}`, 50)
  assert.match(out.at(-1).message, /重复/)
})

// ───────────── 请求 ─────────────

const profile = { model: 'm', capabilities: { coordSpace: 'view-px' }, tuning: { thinking: 'off', flowThinking: 'low', flowBody: { temperature: 0 } } }
const display = { id: 1, x: -1296, y: 100, width: 1296, height: 2304, scale: 2 }
const picture = { data: 'AAAA', width: 900, height: 1600, mime: 'image/jpeg' }
const look = {
  seq: 7, at: Date.UTC(2026, 11, 23, 12, 0), display, displays: [{ id: 2, x: 0, y: 0, width: 2304, height: 1296 }, display], picture, cursor: { x: -648, y: 1252 }, quiet: true,
  front: { windowId: '5', name: '备忘录', title: '所有 iCloud' }, windows: [{ windowId: '5', name: '备忘录' }, { windowId: '6', name: 'Safari', title: '新闻' }],
  controls: {
    elements: [
      { id: '1', role: 'AXTextField', label: '标题', value: '周报', focused: true, enabled: true, bounds: [-1296, 100, 144, 144] },
      { id: '2', role: 'AXButton', label: '删除', value: null, enabled: false, bounds: [-1152, 110, 144, 144] },
      { id: '3', role: 'AXCheckBox', label: '置顶', value: null, checked: false, enabled: true, bounds: [-1296, 676, 144, 144] },
    ],
    texts: [{ text: '昨天修改', bounds: [-1000, 740, 100, 20] }, { text: '标题', bounds: [-1290, 100, 20, 20] }],
  },
}

test('清单：位置换成画面像素，排在一行的写在一行，和控件重复的字不写', () => {
  const seen = { said: [{ text: '改一下标题', final: true }], look, goal: '打开备忘录' }
  const [keep, now] = [keptText(seen), nowText(seen)]
  assert.match(keep, /他说：“改一下标题”/)
  assert.match(now, /他前面要的是：“打开备忘录”/)
  assert.match(keep, /最前面：备忘录“所有 iCloud”/)
  assert.match(now, /#1 TextField "标题" ="周报" focused 50,50 \| #2 Button "删除" disabled 150,57/)
  assert.match(now, /#3 CheckBox "置顶" unchecked 50,450 \| "昨天修改"/)
  assert.equal(now.match(/"标题"/g).length, 2) // 说明里一个，清单里一个
  assert.match(now, /900×1600 像素，鼠标在 450,800。/)
  assert.match(now, /一共 2 块屏，图里是第 2 块屏，第 1 块屏在右边。/)
  assert.match(now, /别的窗口：Safari“新闻”/)
  assert.doesNotMatch(keep, /控件/)
})

test('几块屏：各在哪一边，窗口、鼠标在哪块上，怎么换', () => {
  const main = { id: 2, x: 0, y: 0, width: 2304, height: 1296 }, under = { id: 9, x: 400, y: 1296, width: 1512, height: 982 }
  const front = { ...look.front, x: -1296, y: 100, width: 1000, height: 900, displayId: 1 }
  const windows = [front, { windowId: '6', name: 'Safari', title: '新闻', displayId: 2 }, { windowId: '8', name: '邮件', displayId: 9 }, { windowId: '9', name: '照片', displayId: 1 }]
  const now = nowText({ look: { ...look, displays: [main, display, under], front, windows } })
  assert.match(now, /一共 3 块屏，图里是第 2 块屏，第 1 块屏在右边，第 3 块屏在右边。他说的在别的屏上，就写 screen <第几块> 换过去看。/)
  assert.match(now, /别的窗口：Safari“新闻”（第 1 块屏）、邮件（第 3 块屏）、照片/)
  const other = nowText({ look: { ...look, displays: [main, display, under], display: main, picture: { ...picture, width: 1600, height: 900 }, front, windows, controls: { elements: [], texts: [] } } })
  assert.match(other, /图里是第 1 块屏，第 2 块屏在左边，第 3 块屏在下面/)
  assert.match(other, /鼠标在第 2 块屏上/)
  assert.match(other, /这块屏上的控件读不到，看图写位置/)
  const shut = nowText({ look: { ...look, front: { ...front, name: '密码本', title: '', hidden: true }, windows: [...windows, { windowId: '99', name: '钥匙本', title: '', hidden: true }] } })
  assert.match(shut, /最前面其实是“密码本”，它不许你看也不许你动/)
  assert.match(shut, /钥匙本（不许你看，图里没有）/)
  const single = nowText({ look: { ...look, displays: [display] } })
  assert.doesNotMatch(single, /块屏，|screen </)
  for (const line of ['screen 2', 'screen 第2块', 'display 2', 'screen(2)', 'screen "2"']) assert.deepEqual(read(line), { verb: 'screen', n: 2 }, line)
  assert.match(parseCommand('screen left').error, /第几块屏/)
})

test('他还没说完、说完了、上几步的结果', () => {
  const keep = keptText({
    said: [{ text: '打开备忘录', final: false }, { text: '打开备忘录，记一下开会', final: true, again: true }],
    did: [{ line: 'open "备忘录"', ok: true, note: '到最前面了' }, { line: 'click "新建"', ok: false, note: '没看见“新建”' }],
  })
  assert.match(keep, /他说：“打开备忘录”\n/)
  assert.match(keep, /他说：“打开备忘录，记一下开会”（前半句/)
  assert.match(keep, /✓ open "备忘录" —— 到最前面了\n✗ click "新建" —— 没看见“新建”/)
})

test('请求：以前的只留文字，最近一轮还带着图；清单只有这一轮有，放在最后', () => {
  const turns = [{ seen: { said: [{ text: '一', final: true }], look }, wrote: 'click #1' }, { seen: { did: [{ line: 'click #1', ok: true }], look }, wrote: 'click #2' }]
  const req = encodeScreen({ profile, turns, now: { did: [{ line: 'click #2', ok: true }], look: { ...look, trail: [{ ...picture, at: look.at - 400 }], zoomed: picture } } })
  assert.equal(req.messages.length, 5)
  const kinds = req.messages.map((m) => m.content.map((c) => c.type).join('+'))
  assert.deepEqual(kinds, ['text', 'text', 'text+image', 'text', 'text+text+image+image+text+image+text'])
  assert.match(req.messages.at(-1).content.at(-1).text, /#1 TextField/)
  assert.doesNotMatch(JSON.stringify(req.messages.slice(0, 4)), /#1 TextField/)
  assert.equal(req.thinking, 'off')
  assert.deepEqual(req.extraBody, { temperature: 0 })
  const think = encodeScreen({ profile, now: { look }, think: true })
  assert.equal(think.thinking, 'low')
  assert.equal(think.extraBody, undefined)
  // extraBody 是一直带着的（走快档），想的时候、找路的时候也带
  const paid = { ...profile, tuning: { ...profile.tuning, extraBody: { service_tier: 'fast' } } }
  assert.deepEqual(encodeScreen({ profile: paid, now: { look } }).extraBody, { service_tier: 'fast', temperature: 0 })
  assert.deepEqual(encodeScreen({ profile: paid, now: { look }, think: true }).extraBody, { service_tier: 'fast' })
  assert.deepEqual(encodeRoute({ profile: paid, picture, from: { at: [1, 2] }, to: { at: [3, 4] } }).extraBody, { service_tier: 'fast' })
  // 前面的消息一个字不变，前缀缓存才用得上
  const next = encodeScreen({ profile, turns: [...turns, { seen: { did: [], look }, wrote: 'done' }], now: { look } })
  assert.deepEqual(next.messages.slice(0, 2), req.messages.slice(0, 2))
})

test('只会千分比的模型：清单、鼠标都换成千分比', () => {
  const norm = { ...profile, capabilities: { coordSpace: 'norm-1000' } }
  const req = encodeScreen({ profile: norm, now: { look } })
  assert.match(req.system, /0 到 1000/)
  assert.match(req.messages.at(-1).content.at(-1).text, /#1 TextField "标题" ="周报" focused 56,31/)
  assert.deepEqual(modelSpace('norm-1000', picture).in(500, 500), [450, 800])
})

test('屏幕点和画面像素互换，副屏的负坐标也对', () => {
  const map = pictureMap(display, picture)
  assert.deepEqual(map.toPicture(-1296, 100), [0, 0])
  assert.deepEqual(map.toPicture(0, 2404), [900, 1600])
  assert.deepEqual(map.toScreen(450, 800), [-648, 1252])
})

test('流着读：画线收不住，点一直往外写，停下来，不画', async () => {
  async function* runaway() {
    yield { type: 'text', delta: 'say "看路"\npen 678,612' }
    for (let y = 600; ; y -= 20) yield { type: 'text', delta: ` 678,${y}` }
  }
  const got = []
  for await (const item of decodeScreen(runaway())) got.push(item)
  assert.deepEqual(got.map((x) => x.type), ['command', 'error'])
  assert.match(got[1].message, /没完没了/)
})

test('route：两头各是一个目标；中间写了拐弯的点也只认头尾', () => {
  assert.deepEqual(parseCommand('route "我的位置" 680,612 to "老灶火锅" 930,318').path, [{ name: '我的位置', point: [680, 612] }, { name: '老灶火锅', point: [930, 318] }])
  assert.deepEqual(parseCommand('route 10,20 30,40 50,60').path, [{ point: [10, 20] }, { point: [50, 60] }])
  assert.match(parseCommand('route "老灶火锅"').error, /从哪儿到哪儿/)
})

test('找路：只给那一块图和两头，读回一条折线和一句话；点跑到图外面、说没有的不算', () => {
  const picture = { data: 'AAAA', width: 1280, height: 868 }
  const req = encodeRoute({ profile: { model: 'm', tuning: { thinking: 'off' } }, picture, from: { name: '我的位置', at: [553.4, 582] }, to: { at: [813, 278] } })
  assert.equal(req.messages[0].content[1].text, '这张图是 1280×868 像素。从“我的位置”（在 553,582 附近）走到那一点（在 813,278 附近）。')
  assert.deepEqual(decodeRoute('路线 553,582 553,571 770,571 770,278\n说明 沿渡口街向东，到灶头巷左拐。', picture), { points: [[553, 582], [553, 571], [770, 571], [770, 278]], how: '沿渡口街向东，到灶头巷左拐。' })
  assert.equal(decodeRoute('路线 没有\n说明 图上看不出路', picture), null)
  assert.equal(decodeRoute('路线 553,582 553,-40', picture), null)
})

test('目标写清三样：是什么（字还是样子）、挨着谁、在哪儿', () => {
  const t = (line) => parseCommand(line).target
  assert.deepEqual(t('click "发送" 812,440'), { name: '发送', point: [812, 440] })
  assert.deepEqual(t('click [齿轮图标] 812,440'), { name: '齿轮图标', look: true, point: [812, 440] })
  for (const line of ['click [勾选框] in "买牛奶" 96,331', 'click [勾选框] 96,331 in "买牛奶"', 'click 【勾选框】 in "买牛奶" 96,331', 'click <勾选框> in "买牛奶" 96,331']) assert.deepEqual(t(line), { name: '勾选框', look: true, beside: '买牛奶', point: [96, 331] }, line)
  assert.deepEqual(t('click "删除" in "草稿 2"#14'), { name: '删除', beside: '草稿 2', id: '14' })
  assert.deepEqual(t('click "账单"'), { name: '账单' })
  // 引号外面接着写的：引号里的只是拿来说清是哪一个的
  assert.deepEqual(t('click "电池"那一行的下拉箭头 1023,325'), { name: '“电池”那一行的下拉箭头', look: true, beside: '电池', point: [1023, 325] })
})

test('方括号里只有数、只是多写了一层的，不当成样子；光写了个数又写了位置的，那个数是上面的字', () => {
  const t = (line) => parseCommand(line).target
  for (const line of ['click [812, 440]', 'click [x=812, y=440]', 'click [812,440]']) assert.deepEqual(t(line), { point: [812, 440] }, line)
  assert.deepEqual(t('click ["保存"]'), { name: '保存' })
  assert.deepEqual(t('click 19, 540,320'), { name: '19', point: [540, 320] })
  assert.deepEqual(parseCommand('circle 300,200,50').target, { rect: [250, 150, 100, 100] })
})

test('样子、旁边的字和要填的、要调的值不混', () => {
  const fill = parseCommand('fill [搜索框] 640,60 "天气 \\"今天\\""')
  assert.deepEqual([fill.target, fill.text], [{ name: '搜索框', look: true, point: [640, 60] }, '天气 "今天"'])
  const row = parseCommand('fill "数量" in "鸡蛋" 300,200 "12"')
  assert.deepEqual([row.target, row.text], [{ name: '数量', beside: '鸡蛋', point: [300, 200] }, '12'])
  const set = parseCommand('set [开关] in "蓝牙" 96,331 on')
  assert.deepEqual([set.target, set.value], [{ name: '开关', look: true, beside: '蓝牙', point: [96, 331] }, 'on'])
  assert.deepEqual(parseCommand('drag [红球] 100,200 to [篮子] 300,400').path, [{ name: '红球', look: true, point: [100, 200] }, { name: '篮子', look: true, point: [300, 400] }])
})

test('只变了几小处的，告诉它往哪儿看：左上角和宽高，图上的像素；变了一大片的、东一处西一处的不说', () => {
  const now = (changed) => nowText({ said: [], look: { ...look, changed } })
  assert.match(now({ share: 0.002, box: [0, 0, 0, 0], parts: [[-1296, 100, 144, 144], [-1152, 676, 72, 36]] }), /变了的只有这几处（左上角、宽高）：0,0,100,100；100,400,50,25/)
  assert.doesNotMatch(now({ share: 0.5, parts: [[0, 0, 900, 900]] }), /变了的只有/)
  assert.doesNotMatch(now({ share: 0.01, parts: Array(7).fill([0, 0, 9, 9]) }), /变了的只有/)
  assert.doesNotMatch(now({ share: 0, box: null, parts: [] }), /变了的只有/)
  assert.doesNotMatch(now(null), /变了的只有/)
})

test('只问一样东西在哪儿：整张图、他的原话、挨着谁都给；读回一点，说没有的、写到图外面的不算', () => {
  const picture = { data: 'QUJD', width: 1600, height: 900 }
  const req = encodeSpot({ profile: { model: 'm', tuning: {} }, picture, name: '收藏图标', look: true, beside: '周报', said: '收藏周报' })
  const [img, { text }] = req.messages[0].content
  assert.equal(img.data, 'QUJD')
  for (const has of ['1600×900', '收藏周报', '收藏图标', '写着“周报”的那一行']) assert.ok(text.includes(has), has)
  assert.ok(!text.includes('写着“收藏图标”'), '样子不能说成上面写着的字')
  assert.ok(!text.includes('按过'))
  const again = encodeSpot({ profile: { model: 'm', tuning: {} }, picture, name: '收藏图标', look: true, not: [[812.4, 440], [30, 9.6]] }).messages[0].content[1].text
  assert.match(again, /812,440、30,10 按过了，没有反应/)
  assert.deepEqual(decodeSpot('812,440', picture), [812, 440])
  assert.deepEqual(decodeSpot('在 (812.5， 440)', picture), [812.5, 440])
  for (const no of ['没有', '1700,20', '', null]) assert.equal(decodeSpot(no, picture), null)
})

test('名字忘了加引号：跟着位置、编号的，中文的，都认；一句英文的话不认', () => {
  assert.deepEqual(parseCommand('route 蓝点 680,612 to 老灶火锅 930,320').path, [{ name: '蓝点', point: [680, 612] }, { name: '老灶火锅', point: [930, 320] }])
  assert.deepEqual(parseCommand('click 保存 #3').target, { name: '保存', id: '3' })
  assert.deepEqual(parseCommand('click 导出为 PDF').target, { name: '导出为 PDF' })
  assert.deepEqual(parseCommand('click Save As 120,300').target, { name: 'Save As', point: [120, 300] })
  assert.ok(parseCommand('Click the button to continue').prose)
  assert.deepEqual(parseCommand('circle 旧时书店 620,300 "最近的"').text, '最近的')
})

test('滑块、上网搜、音量、守着画面', () => {
  const read = (line) => { const { line: _, ...c } = parseCommand(line); return c }
  assert.deepEqual(read('set "亮度"#7 60'), { verb: 'set', target: { name: '亮度', id: '7' }, value: '60' })
  assert.deepEqual(read('set "排序" 812,440 "按价格"'), { verb: 'set', target: { name: '排序', point: [812, 440] }, value: '按价格' })
  assert.deepEqual(read('search "上海 明天 天气"'), { verb: 'search', text: '上海 明天 天气' })
  assert.deepEqual(read('volume 30'), { verb: 'volume', to: 30 })
  assert.deepEqual(read('volume mute'), { verb: 'volume', to: 'mute' })
  assert.deepEqual(read('watch "回信"'), { verb: 'watch', text: '回信' })
  assert.deepEqual(read('watch'), { verb: 'watch', text: '' })
  assert.ok(parseCommand('Watch the picture on the left').prose)
})

test('set 的值整段读：时间、日期、百分数、带空格的都不从中间截断，也不当成位置', () => {
  const value = (line) => { const { target, value } = parseCommand(line); return [target, value] }
  assert.deepEqual(value('set "闹钟"#4 15:00'), [{ name: '闹钟', id: '4' }, '15:00'])
  assert.deepEqual(value('set "进度"#4 2:30'), [{ name: '进度', id: '4' }, '2:30'])
  assert.deepEqual(value('set "进度"#4 64%'), [{ name: '进度', id: '4' }, '64%'])
  assert.deepEqual(value('set "截止"#4 2026-12-25'), [{ name: '截止', id: '4' }, '2026-12-25'])
  assert.deepEqual(value('set "截止" 2026-12-25'), [{ name: '截止' }, '2026-12-25'])
  assert.deepEqual(value('set "时段"#4 3 月 5 日 下午'), [{ name: '时段', id: '4' }, '3 月 5 日 下午'])
  assert.deepEqual(value('set "时段"#4 to "3 月 5 日 下午"'), [{ name: '时段', id: '4' }, '3 月 5 日 下午'])
  assert.deepEqual(value('set "亮度" = 60 !'), [{ name: '亮度' }, '60'])
  assert.deepEqual(value('set "亮度" 812,440 60'), [{ name: '亮度', point: [812, 440] }, '60'])
  assert.deepEqual(value('set 812,440 60'), [{ point: [812, 440] }, '60'])
  assert.ok(parseCommand('set "亮度"#7').error)
})

test('沿着一条线拖：along 后面是哪条线，写在中间、写在最后都行；没写就是平常的拖', () => {
  const along = { name: '虚线', look: true }
  for (const line of ['drag [绿点] 10,20 along [虚线] to [红点] 30,40', 'drag [绿点] 10,20 to [红点] 30,40 along [虚线]']) assert.deepEqual(read(line), { verb: 'drag', path: [{ name: '绿点', look: true, point: [10, 20] }, { name: '红点', look: true, point: [30, 40] }], along }, line)
  assert.equal(read('drag "甲" 1,2 to "乙" 3,4').along, undefined)
})

test('滑块不是从 0 到 100 的，清单里写出从多少到多少', () => {
  const dial = (more) => ({ id: '4', role: 'AXSlider', label: '进度', value: '40', enabled: true, bounds: [-1296, 676, 144, 144], ...more })
  const line = (more) => nowText({ said: [], look: { ...look, controls: { elements: [dial(more)], texts: [] } } }).split('\n').at(-1)
  assert.match(line({ min: 0, max: 754 }), /="40" （0 到 754）/)
  assert.match(line({ min: 12, max: 72.5 }), /（12 到 72.5）/)
  for (const plain of [{ min: 0, max: 100 }, { min: 0, max: 1, value: '0.4' }, {}, { min: null, max: null }]) assert.doesNotMatch(line(plain), /到/)
})

test('话里写成同音字的，告诉它屏幕上是哪个词；对得上的不说', () => {
  const look = { picture: { width: 1000, height: 600 }, display: { id: 1, x: 0, y: 0, width: 1000, height: 600 }, at: Date.UTC(2026, 11, 23), front: null, windows: [], controls: { elements: [{ id: '1', role: 'AXCell', label: '发票_11月.pdf', bounds: [10, 10, 80, 80] }, { id: '2', role: 'AXButton', label: '文稿', bounds: [10, 100, 60, 20] }], texts: [] } }
  assert.match(nowText({ said: [{ text: '把那两张发飘拖到文稿里' }], look }), /他话里的“发飘”和屏幕上的“发票”读音一样/)
  assert.match(nowText({ goal: '把那两张发飘拖到文稿里', look }), /“发飘”和屏幕上的“发票”/)
  assert.doesNotMatch(nowText({ said: [{ text: '把发票拖到文稿里' }], look }), /读音一样/)
})

test('位置写在值的后面也认：set、fill、hold；加了引号的值里有逗号，不会被当成位置', () => {
  const read = (line) => { const { target, value, text, ms, risky } = parseCommand(line); return [target.name, target.point ?? null, value ?? text ?? ms, risky ?? false] }
  assert.deepEqual(read('set [音量旋钮] 24 790,168'), ['音量旋钮', [790, 168], '24', false])
  assert.deepEqual(read('set [音量旋钮] 790,168 24'), ['音量旋钮', [790, 168], '24', false])
  assert.deepEqual(read('set "亮度" = 30% 790, 168 !'), ['亮度', [790, 168], '30%', true])
  assert.deepEqual(read('set "预算" "1,200"'), ['预算', null, '1,200', false])
  assert.deepEqual(read('set "预算" "1,200" 40,50'), ['预算', [40, 50], '1,200', false])
  assert.deepEqual(read('set "日期" 1 月 9 日 上午'), ['日期', null, '1 月 9 日 上午', false])
  assert.deepEqual(read('fill [输入框] "晚安" 820,168'), ['输入框', [820, 168], '晚安', false])
  assert.deepEqual(read('fill "备注" "到 12,30"'), ['备注', null, '到 12,30', false])
  assert.deepEqual(read('hold [按钮] 850 100,200'), ['按钮', [100, 200], 850, false])
  assert.match(parseCommand('set "预算" 1,200').error, /加上引号/)
})

test('指令外面包了一层标签：看里面；标签单独一行跳过；要打的字里有尖括号不受影响', () => {
  assert.equal(parseCommand('<action>click "保存" 12,30</action>').line, 'click "保存" 12,30')
  assert.deepEqual(parseCommand('<target> drag [卡片] 1,2 to 3,4 </target>').path.map((t) => t.point), [[1, 2], [3, 4]])
  assert.deepEqual([parseCommand('<action>'), parseCommand('</action>'), parseCommand('<action></action>')], [null, null, null])
  assert.deepEqual(parseCommand('<answer>一共 67 元</answer>'), { prose: '一共 67 元' })
  assert.equal(parseCommand('type "<b>粗</b>"').text, '<b>粗</b>')
  assert.equal(parseCommand('type <br>').text, '<br>')
})
