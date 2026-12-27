import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PRODUCT_NAME } from '../core/product.mjs'
import { NativeError } from '../native/native-helper.mjs'
import { ModelError, httpError } from '../models/connectors/base.mjs'
import { nowText } from '../models/dialects/screen.mjs'
import { createScreenPlanner } from '../models/screen.mjs'
import { PERMISSIONS, permissionSteps } from '../native/permissions.mjs'
import { scripted, say, setup, sleep, StubNative, until } from './testing/stub.mjs'

test('说一句，看一眼，边收边做，做完核对一遍', async (t) => {
  const s = setup(scripted('click "保存"#1\ndone "存好了"', 'done "存好了"'))
  t.after(() => s.session.dispose())
  const end = await s.tell('把这个存一下')
  assert.equal(end.outcome, 'done')
  assert.deepEqual(s.native.did, ['click 130,110'])
  assert.equal(s.planner.asked.length, 2) // 点了按钮，成没成要看一眼
  assert.deepEqual(s.planner.asked[1].did, [{ line: 'click "保存"#1', ok: true }])
  assert.deepEqual(s.states(), ['planning', 'acting', 'idle'])
  assert.equal(s.of('done')[0].summary, '存好了')
  const [pointer] = s.of('pointer')
  assert.deepEqual([pointer.x, pointer.y], [130, 110])
})

test('一轮最多做 16 步，再看一眼；在画布上画画的放宽，一棵树一口气画完', async (t) => {
  const many = (n) => Array.from({ length: n }, (_, i) => `click ${520 + (i % 5) * 10},${320 + i}`)
  const s = setup(scripted(many(30).join('\n'), 'done "好了"'))
  t.after(() => s.session.dispose())
  await s.tell('把这些都点一遍')
  assert.equal(s.native.did.filter((x) => x.startsWith('click')).length, 16)
  const native = new StubNative()
  native.after = () => native.change(0.004)
  const d = setup(scripted(['drag 500,300 to 600,400', ...many(30), 'done "画好了"'].join('\n'), 'done "画好了"'), { native })
  t.after(() => d.session.dispose())
  await d.tell('画一棵树')
  assert.equal(native.did.filter((x) => x.startsWith('click')).length, 30)
})

test('点了程序坞的图标，应用出来了：不跟它说“画面没有变化”', async (t) => {
  const native = new StubNative()
  native.elements = []; native.texts = [] // 前后都读不到控件：只有画面看得出变没变
  native.over = { element: { role: 'AXDockItem', label: '画图', enabled: true, bounds: [480, 560, 40, 40] }, pid: 301, bundleId: 'com.apple.dock', name: '程序坞' }
  native.after = () => { native.over = null; setTimeout(() => { native.front = { ...native.front, windowId: '20', name: '画图', title: '未命名', pid: 9 }; native.windows = [native.front, ...native.windows]; native.change(0.6) }, 80) }
  const s = setup(scripted('click "画板" 500,580', 'done "打开了"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('去画板那儿看一下')).outcome, 'done')
  assert.doesNotMatch(String(s.planner.asked[1].notes), /没有变化/)
  assert.deepEqual(s.planner.asked[1].did.map((d) => d.ok), [true])
})

test('点开颜色面板：控件已经读到一片，图里还没画出来的那一眼不拿去问；画面怎么也不变的，不会一直等', async (t) => {
  const cells = ['红色', '橙色', '黄色', '绿色', '蓝色', '紫色'].map((label, i) => ({ id: String(20 + i), role: 'AXButton', label, value: null, enabled: true, bounds: [440 + i * 30, 400, 28, 28] }))
  const open = async (paint) => {
    const native = new StubNative()
    native.after = () => { native.elements = [...native.elements, ...cells]; native.change(0.0005); if (paint) setTimeout(() => native.change(0.05), 200) }
    const s = setup(scripted('click "保存"#1', 'done "好了"'), { native })
    t.after(() => s.session.dispose())
    const t0 = Date.now()
    await s.tell('换个颜色')
    return { seen: s.planner.asked[1].now.look, ms: Date.now() - t0 }
  }
  const drawn = await open(true)
  assert.deepEqual([drawn.seen.seq, drawn.seen.controls.elements.length], [3, 10], '拿去问的是画好了的那一张')
  const never = await open(false)
  assert.equal(never.seen.seq, 2)
  assert.ok(never.ms < 2000, `等了 ${never.ms}`)
})

test('一行写完就做一行，不等整段写完', async (t) => {
  const gate = Promise.withResolvers()
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await gate.promise; yield* say('done') }, 'done'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存', final: true })
  await until(() => s.native.did.length === 1)
  gate.resolve()
  await until(() => s.ends.length)
})

test('刚弹出来的表单，字填进去了、“完成”还没点：要再看一眼，不能就算做完', async (t) => {
  const native = new StubNative()
  native.after = (p) => {
    if (p.do === 'key' && p.key === 'n') native.elements = [...native.elements, { id: '9', role: 'AXTextField', label: '日程标题', value: '', enabled: true, focused: true, bounds: [300, 300, 200, 24] }, { id: '10', role: 'AXButton', label: '完成', value: null, enabled: true, bounds: [440, 340, 60, 24] }]
    if (p.do === 'type') native.elements.at(-2).value = p.text
    native.change()
  }
  const s = setup(scripted('press cmd+n\ntype "评审会"\ndone "建好了"', 'click "完成"#10\ndone "建好了"', 'done "建好了"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('建个日程，叫评审会')).outcome, 'done')
  assert.equal(native.did.filter((x) => x.startsWith('click')).length, 1)
})

test('说做完了，自己又说“接下来……”：接着做；引号里的是名字，不算', async (t) => {
  const s = setup(scripted('press cmd+n\ndone "开好了，接下来把标题写上“周报”"', 'type "周报"\ndone "建好了“准备去旅行”"', 'done "建好了“准备去旅行”"'))
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('新建一篇，标题写周报')).outcome, 'done')
  assert.deepEqual(s.native.did.length, 2)
  assert.match(String(s.planner.asked[1].notes), /接着做/)
  assert.equal(s.of('done')[0].summary, '建好了“准备去旅行”')
})

test('说做完了要核对的那一眼：告诉它这是做完之后的样子；它没有要再做的，就是完了', async (t) => {
  const s = setup(scripted('click "保存"#1\ndone "存好了"', 'none'))
  t.after(() => s.session.dispose())
  const end = await s.tell('把这个存一下')
  assert.deepEqual([end.outcome, end.summary], ['done', '存好了'])
  assert.equal(s.planner.asked.length, 2)
  assert.match(String(s.planner.asked[1].notes), /你刚才说做完了，这是做完之后的画面/)
})

test('教他自己做的“接下来你点……”，说完就是完了', async (t) => {
  const s = setup(scripted('circle "保存"#1\ndone "圈出来了，接下来你点一下它就行"'))
  t.after(() => s.session.dispose())
  await s.tell('存盘是哪个键，指给我看')
  assert.equal(s.planner.asked.length, 1)
})

test('勾上一个框，整块屏上只差一小格：控件重读过，不说没有变化', async (t) => {
  const native = new StubNative()
  native.after = (p) => { if (p.do === 'click') { native.elements = native.elements.map((e) => (e.id === '4' ? { ...e, checked: !e.checked } : e)); native.change(0.0003) } }
  const s = setup(scripted('click "置顶"#4', 'done "勾上了"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('这一篇要一直排在最上头')
  assert.deepEqual(native.did, ['click 130,310'])
  assert.ok(!s.planner.asked.at(-1).notes.some((n) => /没有变化|一点点/.test(n)), String(s.planner.asked.at(-1).notes))
})

test('他还没说完时先勾的，话说全了要它回头对一遍；只说一次', async (t) => {
  const native = new StubNative()
  native.after = (p) => { if (p.do === 'click') native.elements = native.elements.map((e) => (e.id === '4' ? { ...e, checked: !e.checked } : e)); native.change() }
  const s = setup(scripted('click "置顶"#4', 'click "置顶"#4', 'done "好了"'), { native })
  t.after(() => s.session.dispose())
  const hear = (text, final) => s.session.handle({ type: 'intent', text, final, turnId: 'v1', source: 'voice' })
  hear('把那个勾上', false)
  await until(() => native.did.length === 1)
  hear('把那个勾上，不是置顶，是星标', true)
  await until(() => s.ends.length)
  const [, second, third] = s.planner.asked
  assert.match(second.notes.join(), /照前半句先做了：click "置顶"#4。这些不用再做一遍.*先改回来/)
  assert.ok(!third.notes.some((n) => /前半句/.test(n)))
})

test('打的字在界面上读得到，就不再多问一次', async (t) => {
  const native = new StubNative()
  native.after = (p) => { if (p.do === 'type') native.elements[2].value = p.text; native.change() }
  const s = setup(scripted('fill "标题"#3 "月报"\ndone "改好了"'), { native })
  t.after(() => s.session.dispose())
  const end = await s.tell('标题改成月报')
  assert.deepEqual(native.did, ['click 250,212', 'key command+a', 'type 月报'])
  assert.equal(end.outcome, 'done')
  assert.equal(s.planner.asked.length, 1)
})

test('没做成的告诉模型，后面的不接着做', async (t) => {
  const s = setup(scripted('click "没有这个"#99\nclick "保存"#1', 'done "好了"'), { options: {} })
  t.after(() => s.session.dispose())
  await s.tell('点一下那个')
  assert.deepEqual(s.native.did, [])
  assert.equal(s.planner.asked[1].did[0].ok, false)
  assert.match(s.planner.asked[1].did[0].note, /没有 #99/)
})

test('只写了名字的，等它出现再点', async (t) => {
  const native = new StubNative()
  native.after = (p) => {
    if (p.do !== 'click') return
    setTimeout(() => { native.elements.push({ id: '9', role: 'AXMenuItem', label: '导出为 PDF', value: null, enabled: true, bounds: [100, 400, 90, 20] }); native.change() }, 40)
  }
  const s = setup(scripted('click "保存"#1\nclick "导出为 PDF"\ndone', 'done'), { native })
  t.after(() => s.session.dispose())
  await s.tell('导出成 PDF')
  assert.deepEqual(native.did, ['click 130,110', 'click 145,410'])
})

test('读不到控件的，照着字找位置再点；画圈正好圈在字上', async (t) => {
  const native = new StubNative()
  native.elements = []
  native.texts = []
  native.located = [[610, 402, 40, 16]]
  const s = setup(scripted('click "导出" 620,430\ndone', 'circle "合计" 600,410 "一共"\ndone "看这里"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('点导出')
  assert.deepEqual(native.did, ['click 630,410'])
  const ink = s.of('ink')[0]
  assert.deepEqual(ink.rect, { x: 610, y: 402, w: 40, h: 16 })
  assert.equal(ink.text, '一共')
})

test('落点和它看到的不一样了：不点，重新看、重新问一次；再不一样就照点', async (t) => {
  const native = new StubNative()
  native.fail.screenInput = (p) => (p.expect ? new NativeError('LOOK_CHANGED', '变了') : null)
  const s = setup(scripted('click "保存"#1', 'click "保存"#1\ndone', 'done'), { native })
  t.after(() => s.session.dispose())
  await s.tell('保存')
  assert.match(s.planner.asked[1].did[0].note, /不一样了/)
  assert.deepEqual(native.did, ['click 130,110'])
})

// ───────────── 边听边做 ─────────────

test('他还没说完：撤得回来的先做，收不回来的压着；说完了、话没变，接着做，不重新问', async (t) => {
  const s = setup(scripted('click "标题"#3\ntype "月报"\nclick "保存"#1\ndone "好了"', 'done "好了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '标题写月报，然后保存', final: false, turnId: 'a', source: 'voice' })
  await until(() => s.native.did.length === 2)
  await sleep(40)
  assert.deepEqual(s.native.did, ['click 250,212', 'type 月报'])
  assert.equal(s.ends.length, 0)
  s.session.handle({ type: 'intent', text: '标题写月报，然后保存。', final: true, turnId: 'a', source: 'voice' })
  await until(() => s.ends.length)
  assert.deepEqual(s.native.did, ['click 250,212', 'type 月报', 'click 130,110'])
  assert.equal(s.planner.asked.length, 2)
})

test('他接着说：没做的不做了，整句重新给，说明前半句给过', async (t) => {
  const s = setup(scripted('open "备忘录"', 'press cmd+n\ndone', 'done'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '把备忘录开起来，', final: false, turnId: 'a' })
  await until(() => s.states().at(-1) === 'listening')
  s.session.handle({ type: 'intent', text: '把备忘录开起来，新建一条', final: false, turnId: 'a' })
  await until(() => s.planner.asked.length === 2)
  assert.deepEqual(s.planner.asked[1].said, [{ text: '把备忘录开起来，新建一条', final: false, again: true }])
  s.session.handle({ type: 'intent', text: '把备忘录开起来，新建一条', final: true, turnId: 'a' })
  await until(() => s.ends.length)
  assert.equal(s.ends[0].outcome, 'done')
  assert.deepEqual(s.native.did, ['key command+n'])
})

test('还没写出一个字，他又说了别的：那次不算，话一起重新给', async (t) => {
  const hang = async function* () { await new Promise(() => {}) }
  const s = setup(scripted(hang, 'done "好了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '打开', final: false, turnId: 'a' })
  await until(() => s.planner.asked.length === 1)
  s.session.handle({ type: 'intent', text: '打开备忘录', final: true, turnId: 'a' })
  await until(() => s.ends.length)
  assert.deepEqual(s.planner.asked[1].said, [{ text: '打开备忘录', final: true }])
  assert.equal(s.planner.asked[1].turns.length, 0)
})

test('前半句就做完了，他说完时不用再做什么', async (t) => {
  const s = setup(scripted('open "备忘录"\ndone "开了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '把备忘录开起来', final: false, turnId: 'a' })
  await until(() => s.native.calls.some((c) => c.method === 'openForward'))
  await sleep(30)
  assert.equal(s.ends.length, 0)
  s.session.handle({ type: 'intent', text: '把备忘录开起来', final: true, turnId: 'a' })
  await until(() => s.ends.length)
  assert.equal(s.ends[0].outcome, 'done')
  assert.equal(s.planner.asked.length, 1)
})

test('不是叫它做事：什么也不做，不留在历史里', async (t) => {
  const s = setup(scripted('none', 'none', 'click "保存"#1\ndone', 'done'))
  t.after(() => s.session.dispose())
  const end = await s.tell('今天天气不错')
  assert.equal(end.outcome, 'none')
  assert.equal(s.of('done').length, 0)
  await s.tell('保存')
  assert.equal(s.planner.asked[2].turns.length, 0)
})

test('头一句它不理：带着这句话再问一次；第二次还是不理，就是闲话，算了', async (t) => {
  const s = setup(scripted('none', 'say "没看到总计"'))
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('把总计圈出来')).outcome, 'answered')
  assert.deepEqual(s.planner.asked.map((a) => a.said.map((x) => x.text)), [['把总计圈出来'], ['把总计圈出来']])
  assert.match(s.planner.asked[1].notes.at(-1), /再看一眼他这句/)
  const idle = setup(scripted('none'))
  t.after(() => idle.session.dispose())
  assert.equal((await idle.tell('妈，我晚点回去')).outcome, 'none')
  assert.equal(idle.planner.asked.length, 2)
  assert.equal((await idle.tell('帮我拿一下快递')).outcome, 'none')
  assert.equal(idle.planner.asked.length, 4)
})

test('头一句答到一半就被整句打断，下一轮不理：不说“接着做原来的”，原来的就是这一句；再问一次', async (t) => {
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await new Promise(() => {}) }, 'none', 'circle "保存"#1\nsay "点这儿"\ndone'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '行距在哪儿调', final: false, turnId: 'a' })
  await until(() => s.planner.asked.length === 1)
  s.session.handle({ type: 'intent', text: '行距在哪儿调，圈给我看看', final: true, turnId: 'a' })
  await until(() => s.ends.length)
  assert.equal(s.ends[0].outcome, 'answered')
  assert.match(s.planner.asked[2].notes.join(), /再看一眼他这句/)
  assert.doesNotMatch(s.planner.asked.flatMap((a) => a.notes).join(), /接着做原来/)
  assert.deepEqual(s.native.did, [])
})

test('头一句是闲话，也是答到一半被打断的：到此为止，不劝它接着做', async (t) => {
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await new Promise(() => {}) }, 'none'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '这天儿真冷', final: false, turnId: 'a' })
  await until(() => s.planner.asked.length === 1)
  s.session.handle({ type: 'intent', text: '这天儿真冷，你多穿点', final: true, turnId: 'a' })
  await until(() => s.ends.length)
  assert.equal(s.ends[0].outcome, 'none')
  assert.equal(s.planner.asked.length, 3)
  assert.doesNotMatch(s.planner.asked.flatMap((a) => a.notes).join(), /接着做原来/)
})

test('前半句先做了的，每次问都列，说全了的那次也列；列了就不说“接着往下做”', async (t) => {
  const s = setup(scripted('click "置顶"#4\ncircle "保存"#1', 'none', 'click "置顶"#4\ndone', 'done "好了"'))
  t.after(() => s.session.dispose())
  const hear = (text, final) => s.session.handle({ type: 'intent', text, final, turnId: 'a' })
  hear('我想把这条置顶', false)
  await until(() => s.native.did.length === 1)
  hear('我想把这条置顶，该点哪个', false)
  await until(() => s.planner.asked.length === 2)
  await sleep(20)
  hear('我想把这条置顶，该点哪个，圈给我就行', true)
  await until(() => s.ends.length)
  for (const i of [1, 2]) {
    assert.match(s.planner.asked[i].notes.join(), /照前半句先做了：click "置顶"#4。这些不用再做一遍/, `第 ${i + 1} 问`)
    assert.equal(s.planner.asked[i].said[0].again, 'check')
  }
})

test('问到一半被新的话打断：每次现写的提醒只写一遍，别的带到下一次', async (t) => {
  const slow = async function* () { await sleep(400); yield* say('none') }
  const s = setup(scripted('click "置顶"#4', slow, slow, 'done "好了"'))
  t.after(() => s.session.dispose())
  const hear = (text, final) => s.session.handle({ type: 'intent', text, final, turnId: 'a' })
  hear('把这条置顶', false)
  await until(() => s.native.did.length === 1)
  for (const [i, text] of ['把这条置顶，再', '把这条置顶，再看看'].entries()) { hear(text, false); await until(() => s.planner.asked.length === i + 2) }
  hear('把这条置顶，再看看对不对', true)
  await until(() => s.ends.length)
  assert.equal(s.planner.asked.at(-1).notes.filter((n) => /照前半句先做了/.test(n)).length, 1)
})

test('一步没做成，再问的时候接连被新的话打断：还是只算试过一次', async (t) => {
  const slow = async function* () { await sleep(400); yield* say('none') }
  const s = setup(scripted('click "保管" 5000,5000', slow, slow, 'done "没有"'))
  t.after(() => s.session.dispose())
  const hear = (text, final, turnId) => s.session.handle({ type: 'intent', text, final, turnId })
  hear('点一下保管', true, 'a')
  await until(() => s.planner.asked.length === 2)
  hear('就是右上', false, 'b')
  await until(() => s.planner.asked.length === 3)
  hear('就是右上角那个', true, 'b')
  await until(() => s.ends.length)
  assert.ok(s.planner.asked.slice(1).every((a) => a.did.length === 1), JSON.stringify(s.planner.asked.map((a) => a.did)))
  assert.ok(!s.planner.asked.some((a) => a.notes.some((n) => /已经试过/.test(n))))
})

test('⌘N 之后只是菜单栏闪了一下：等新窗口出来再问；别的快捷键不多等', async (t) => {
  const s = setup(scripted('press cmd+n', 'done "开好了"'))
  t.after(() => s.session.dispose())
  s.native.after = (p, n) => {
    n.change(0.002)
    setTimeout(() => { n.front = { ...n.front, windowId: '99', title: '未命名' }; n.change(0.08) }, 250)
  }
  await s.tell('新开一篇')
  assert.equal(s.planner.asked.length, 2)
  assert.equal(s.planner.asked[1].now.look.front.windowId, '99')

  // 复制不会开窗口；“新建文件夹”已经在窗口里冒出来了，虽然只有一小块：都不等
  for (const [key, box] of [['cmd+c', [0, 0, 10, 10]], ['cmd+shift+n', [360, 270, 40, 30]]]) {
    const other = setup(scripted(`press ${key}`, 'done "好了"'))
    t.after(() => other.session.dispose())
    other.native.box = box
    other.native.after = (p, n) => n.change(0.002)
    const began = Date.now()
    await other.tell('弄一下')
    assert.ok(Date.now() - began < 400, `${key} 等了 ${Date.now() - began}`)
  }
})

test('等新窗口的时候不拿会话的钟和驱动的钟比：两个钟差一天也不会一直等', async (t) => {
  const s = setup(scripted('press cmd+n', 'done "开好了"'), { options: { now: () => Date.now() - 86_400_000 } })
  t.after(() => s.session.dispose())
  s.native.after = (p, n) => n.change(0.002)
  const began = Date.now()
  await s.tell('新开一篇')
  const took = Date.now() - began
  assert.ok(took > 700 && took < 1600, `${took}`)
})

test('系统弹窗：告诉他要自己点，只说一次；告诉模型不要碰；按键之前先把底下那个窗口拿回来', async (t) => {
  const s = setup(scripted('press cmd+b', 'done "好了"'))
  t.after(() => s.session.dispose())
  s.native.front = { ...s.native.front, active: false }
  s.native.systemDialogs = [{ windowId: '500', bundleId: 'com.apple.UserNotificationCenter', name: '', title: '', x: 400, y: 200, width: 200, height: 160 }]
  await s.tell('加粗')
  assert.equal(s.of('caption').filter((m) => m.text === '出现系统弹窗，请手动处理').length, 1)
  assert.equal(s.planner.asked[0].now.look.systemDialogs.length, 1)
  const order = s.native.calls.filter((c) => c.method === 'raiseWindow' || c.method === 'screenInput').map((c) => c.method === 'raiseWindow' ? `raise ${c.windowId}` : c.do)
  assert.deepEqual(order, ['raise 7', 'key'])
})

test('停下来想过以后换的路：下一轮说清楚，免得马上又换回去', async (t) => {
  const native = nothingFound()
  const s = setup(scripted('fill "标题"#3 "椅子"', 'fill "标题"#3 "椅"', 'fill "标题"#3 "椅子"', 'click "置顶"#4', 'say "没有"\ndone "没有"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('找一把两百以内的椅子')
  const thought = s.planner.asked.findIndex((a) => a.think)
  assert.ok(thought > 0)
  assert.match(s.planner.asked[thought + 1].notes.join(), /想过以后换的路/)
  assert.equal(s.planner.asked.filter((a) => /想过以后换的路/.test(a.notes.join())).length, 1)
})

test('做到一半他插了一句闲话：接着做原来的', async (t) => {
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await sleep(200); yield* say('click "置顶"#4') }, 'none', 'click "置顶"#4\ndone', 'done "都好了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存，然后置顶', final: true, turnId: 'a' })
  await until(() => s.native.did.length === 1)
  s.session.handle({ type: 'intent', text: '哎你吃了吗', final: true, turnId: 'b' })
  await until(() => s.ends.length)
  assert.equal(s.ends[0].outcome, 'done')
  assert.deepEqual(s.native.did, ['click 130,110', 'click 130,310'])
  assert.match(s.planner.asked[2].notes.join(), /不是叫你做事/)
  assert.equal(s.planner.asked[2].now.goal, '保存，然后置顶')
})

// ───────────── 停、让开、确认 ─────────────

test('说“停”：马上停手，松开按着的；60 秒内说“继续”接着做', async (t) => {
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await new Promise(() => {}) }, 'click "置顶"#4\ndone', 'done'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存再置顶', final: true })
  await until(() => s.native.did.length === 1)
  s.session.handle({ type: 'intent', text: '停', final: true, source: 'voice' })
  assert.equal(s.session.state, 'stopped')
  assert.ok(s.native.calls.some((c) => c.method === 'stop'))
  await sleep(20)
  assert.equal(s.planner.asked.length, 1)
  s.session.handle({ type: 'intent', text: '继续', final: true, source: 'voice' })
  await until(() => s.ends.some((e) => e.outcome === 'done'))
  assert.match(s.planner.asked[1].notes.join(), /他说继续/)
  assert.deepEqual(s.native.did, ['click 130,110', 'click 130,310'])
})

test('叫停的各种说法：整句是叫停就停；没说完、已经能断定的当场停，说完时不再停一遍；接着说了新的事就做新的', async (t) => {
  for (const text of ['等一下，先别弄了', '行了行了，先停一下', '别翻了', '先别发', '停手']) {
    const s = setup(scripted('wait 5000'))
    t.after(() => s.session.dispose())
    s.session.handle({ type: 'intent', text: '往下看', final: true })
    await until(() => s.planner.asked.length)
    assert.equal(s.session.localCommand(text), true, text)
    s.session.handle({ type: 'intent', text, final: true, source: 'voice' })
    await until(() => s.states().at(-1) === 'stopped')
    assert.equal(s.planner.asked.length, 1, text)
  }
  const s = setup(scripted('wait 5000', 'none'))
  t.after(() => s.session.dispose())
  const hear = (text, final, turnId = 'v2') => s.session.handle({ type: 'intent', text, final, turnId, source: 'voice' })
  hear('往下看', true, 'v1')
  await until(() => s.planner.asked.length)
  hear('先停一下', false)
  await until(() => s.states().at(-1) === 'stopped')
  const n = s.states().length
  hear('先停一下', true)
  assert.equal(s.states().length, n)
  hear('先停一下', false, 'v3')
  hear('先停一下，把第一个删掉', true, 'v3')
  await until(() => s.planner.asked.length === 2)
  assert.deepEqual(s.planner.asked[1].now.said.map((x) => x.text), ['先停一下，把第一个删掉'])
})

test('不是叫停的不停：后面还有话的、手上没有事时说的“暂停”', async (t) => {
  const s = setup(scripted('press playpause\ndone', 'done', 'wait 5000', 'none'))
  t.after(() => s.session.dispose())
  assert.equal(s.session.localCommand('等一下'), false)
  await s.tell('暂停')
  assert.deepEqual(s.native.did, ['key playpause'])
  s.session.handle({ type: 'intent', text: '往下看', final: true })
  await until(() => s.planner.asked.length === 3)
  s.session.handle({ type: 'intent', text: '停用那个账号', final: false, turnId: 'v9' })
  await until(() => s.planner.asked.length === 4)
  assert.equal(s.states().includes('stopped'), false)
})

test('停了之后说新的事：告诉模型上一件叫停了', async (t) => {
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await new Promise(() => {}) }, 'done "好"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存再置顶', final: true })
  await until(() => s.native.did.length === 1)
  s.session.handle({ type: 'stop', source: 'button' })
  await s.tell('看看今天的日程')
  assert.match(s.planner.asked[1].notes.join(), /叫停了/)
  assert.equal(s.planner.asked[1].now.goal, null)
})

test('他自己动了键鼠：让开；碰一下鼠标只是等一等', async (t) => {
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await sleep(30); yield* say('click "置顶"#4'); await new Promise(() => {}) }, 'done'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存再置顶', final: true })
  await until(() => s.native.did.length === 1)
  const t0 = Date.now()
  s.native.emit({ event: 'user.input', kind: 'move', at: Date.now() })
  await until(() => s.native.did.length === 2)
  assert.ok(Date.now() - t0 >= 55)
  s.native.emit({ event: 'user.input', kind: 'click', at: Date.now() })
  assert.equal(s.session.state, 'yielded')
  assert.equal(s.of('state').at(-1).pause, undefined)
  s.session.handle({ type: 'resume' })
  await until(() => s.planner.asked.length === 2)
  assert.match(JSON.stringify(s.planner.asked[1].did), /他自己动了键鼠/)
})

test('连按两次 Esc 也是停', async (t) => {
  const s = setup(scripted(async function* () { yield* say('click "保存"#1'); await new Promise(() => {}) }))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存再置顶', final: true })
  await until(() => s.native.did.length === 1)
  s.native.emit({ event: 'stop', source: 'esc' })
  assert.equal(s.session.state, 'stopped')
})

test('收不回来的先弹卡：点头才做', async (t) => {
  const s = setup(scripted('click "删除"#2\ndone', 'done "删了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '删掉它', final: true })
  await until(() => s.of('confirm').length)
  assert.equal(s.of('confirm')[0].primary, '删除')
  assert.deepEqual(s.native.did, [])
  s.session.handle({ type: 'intent', text: '确认', final: true, source: 'voice' }) // 嘴上说的不算
  await sleep(20)
  assert.deepEqual(s.native.did, [])
  assert.equal(s.of('caption').at(-1).text, '请在卡片上点按确认')
  s.session.handle({ type: 'confirm_result', id: s.of('confirm')[0].id, decision: 'approve' })
  await until(() => s.ends.length)
  assert.deepEqual(s.native.did, ['click 230,110'])
})

test('不同意：不做，也不换别的办法', async (t) => {
  const s = setup(scripted('click "删除"#2\nclick "保存"#1'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '删掉它', final: true })
  await until(() => s.of('confirm').length)
  s.session.handle({ type: 'confirm_result', id: s.of('confirm')[0].id, decision: 'deny' })
  await until(() => s.ends.length)
  assert.equal(s.ends[0].outcome, 'denied')
  assert.deepEqual(s.native.did, [])
  assert.equal(s.of('caption').at(-1).text, '已取消，未删除')
  assert.equal(s.planner.asked.length, 1)
})

// ───────────── 说、画 ─────────────

test('他只是问：圈一处说一句，前一句给他留时间读', async (t) => {
  const s = setup(scripted('circle "昨天修改" 520,308\nsay "这是昨天改的"\ncircle "标题"#3\nsay "这是标题"\ndone "讲完了"'))
  t.after(() => s.session.dispose())
  const t0 = Date.now()
  const end = await s.tell('讲讲这一页')
  assert.equal(end.outcome, 'answered')
  assert.ok(Date.now() - t0 >= 900, '第二处要等第一句读完')
  assert.deepEqual(s.of('caption').map((m) => m.text), ['这是昨天改的', '这是标题'])
  assert.deepEqual(s.of('ink')[0].rect, { x: 500, y: 300, w: 60, h: 16 })
  assert.equal(s.of('done').length, 0)
  assert.equal(s.planner.asked.length, 1)
})

test('画过的，下一次动手就擦掉', async (t) => {
  const s = setup(scripted('circle "标题"#3\ndone "在这儿"', 'click "保存"#1\ndone', 'done'))
  t.after(() => s.session.dispose())
  await s.tell('标题在哪儿')
  await s.tell('保存')
  assert.equal(s.of('ink_clear').length, 1)
  assert.match(s.planner.asked[1].now.look.ink.join(), /标题/)
})

test('写了句大白话：当成说给他听的', async (t) => {
  const s = setup(scripted('这一页讲的是周报'))
  t.after(() => s.session.dispose())
  await s.tell('这一页讲什么')
  assert.equal(s.of('caption')[0].text, '这一页讲的是周报')
})

// ───────────── 出错 ─────────────

test('他说的在另一块屏上：换过去看；下一件事又从最前面的窗口看起', async (t) => {
  const s = setup(scripted('screen 2', 'say "是一篇新闻"\ndone', 'say "是备忘录"\ndone'))
  t.after(() => s.session.dispose())
  s.native.displays = [...s.native.displays, { id: 5, x: 1000, y: 0, width: 800, height: 600, scale: 1 }]
  await s.tell('右边那块屏上写的什么')
  await s.tell('那这个呢')
  assert.deepEqual(s.planner.asked.map((a) => a.now.look.display.id), [1, 5, 1])
  assert.deepEqual(s.of('state').filter((m) => m.display).at(-1).display, 1)
  assert.equal(s.native.inputs.length, 0)
})

test('没有录屏权限：停在卡上，给了就接着做', async (t) => {
  const native = new StubNative()
  native.permissions.screenRecording = false
  native.fail.lookScreen = () => (native.permissions.screenRecording ? null : new NativeError('PERMISSION_DENIED', 'Screen Recording permission'))
  const s = setup(scripted('click "保存"#1\ndone', 'done'), { native })
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存', final: true })
  await until(() => s.session.state === 'yielded')
  assert.equal(s.of('state').at(-1).pause.reason, 'permission')
  native.permissions.screenRecording = true
  await until(() => s.ends.some((e) => e.outcome === 'done'))
  assert.deepEqual(native.did, ['click 130,110'])
})

test('一打开就先准备好：缺权限的一项一项要，都给了就等着；不看屏幕，不动手', async (t) => {
  const native = new StubNative()
  native.permissions = { accessibility: false, screenRecording: false }
  const s = setup(scripted('done'), { native })
  t.after(() => s.session.dispose())
  await s.session.prepare()
  const card = () => s.of('state').at(-1)
  assert.deepEqual([card().state, card().pause.permission], ['yielded', 'accessibility'])
  assert.match(card().pause.message, new RegExp(`^需要“${PERMISSIONS.accessibility}”权限`))
  native.permissions = { accessibility: true, screenRecording: false }
  await until(() => card().pause?.permission === 'screenRecording')
  s.session.handle({ type: 'resume' }) // 没给就点继续：再看一遍，还是这张卡
  await until(() => card().state === 'yielded')
  native.permissions = { accessibility: true, screenRecording: true }
  await until(() => card().state === 'idle')
  assert.deepEqual(native.calls.filter((c) => c.method === 'lookScreen' || c.method === 'screenInput'), [])
  assert.ok(native.calls.filter((c) => c.method === 'permissionStatus').every((c) => Object.keys(c).length === 1), '驱动不是从包里起的，就问一句，不带 fresh')
})

/** 直接从包里起的驱动。录屏那一项干活的这个只认起来那一刻的答案，另起进程问的（fresh）才是现在的；换一个新的就认了。 */
class PackagedNative extends StubNative {
  config = { inPlace: true }
  restarts = 0
  constructor() { super(); this.known = false; this.fail.lookScreen = () => (this.known ? null : new NativeError('PERMISSION_DENIED', 'Screen Recording permission')) }
  /** 重新打开整个应用才认的那种：换驱动也没用。 */
  stubborn = false
  async restart() { this.restarts++; this.known = this.permissions.screenRecording && !this.stubborn }
  async request(method, params = {}, o) {
    if (method !== 'permissionStatus' || params.fresh) return super.request(method, params, o)
    this.calls.push({ method })
    return { ...this.permissions, screenRecording: this.known }
  }
}
const packaged = (planner, native, options = {}) => setup(planner, { native, options: { freshPollMs: 10, permissionPollMs: 60_000, ...options } })

test('直接起的驱动：给了录屏它自己看不见，另问一遍；问到了就换一个新的，接着往下走', async (t) => {
  const native = new PackagedNative()
  native.permissions = { accessibility: false, screenRecording: false, control: 'none' }
  const s = packaged(scripted('done'), native)
  t.after(() => s.session.dispose())
  await s.session.prepare()
  const card = () => s.of('state').at(-1)
  assert.equal(card().pause.permission, 'accessibility')
  native.permissions = { accessibility: true, screenRecording: false, control: 'all' }
  await until(() => card().pause?.permission === 'screenRecording')
  assert.equal(native.restarts, 0, '控制电脑那一项它自己看得见，不用换')
  native.permissions.screenRecording = true
  await until(() => card().state === 'idle')
  await sleep(40)
  assert.deepEqual([native.restarts, card().state], [1, 'idle'])
})

test('直接起的驱动：做到一半发现没有录屏，给了就换一个新的，接着做完', async (t) => {
  const native = new PackagedNative()
  native.permissions = { accessibility: true, screenRecording: false, control: 'all' }
  const s = packaged(scripted('click "保存"#1\ndone', 'done'), native)
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '保存', final: true })
  await until(() => s.session.state === 'yielded')
  assert.deepEqual(s.of('state').at(-1).pause, { reason: 'permission', permission: 'screenRecording', message: `需要“${PERMISSIONS.screenRecording}”权限` })
  native.permissions.screenRecording = true
  await until(() => s.ends.some((e) => e.outcome === 'done'))
  assert.deepEqual([native.restarts, native.did], [1, ['click 130,110']])
})

test('直接起的驱动：换了新的也不认，请他重新打开应用，不再一遍遍换', async (t) => {
  const native = new PackagedNative()
  native.stubborn = true
  native.permissions = { accessibility: true, screenRecording: false, control: 'all' }
  const s = packaged(scripted('click "保存"#1\ndone', 'done'), native)
  t.after(() => s.session.dispose())
  const card = () => s.of('state').at(-1)
  const name = PERMISSIONS.screenRecording
  await s.session.prepare()
  native.permissions.screenRecording = true
  await until(() => card().pause?.reason === 'error')
  const stale = { reason: 'error', message: `“${name}”权限尚未生效。请重新打开 ${PRODUCT_NAME}` }
  assert.deepEqual(card().pause, stale)
  // 他不管这张卡，照样开口：做不了，说的是同一件事
  const before = s.of('state').length
  s.session.handle({ type: 'intent', text: '保存', final: true })
  await until(() => s.of('state').length > before && card().pause?.reason === 'error')
  assert.deepEqual(card().pause, stale)
  const { restarts } = native
  await sleep(60)
  assert.equal(native.restarts, restarts)
  assert.deepEqual(native.did, [])
})

test('直接起的驱动：只给了几个应用不算给，说清楚怎么改；去掉重加的那一会儿不改口，全给了才往下走', async (t) => {
  const native = new PackagedNative()
  native.known = true
  native.permissions = { accessibility: false, screenRecording: true, control: 'none' }
  const s = packaged(scripted('done'), native)
  t.after(() => s.session.dispose())
  const cards = () => s.of('state').map((m) => m.pause?.message ?? m.state)
  const name = PERMISSIONS.accessibility
  const [none, some] = [[`需要“${name}”权限`, permissionSteps('accessibility')].filter(Boolean).join('。'), `“${name}”仅授权了部分应用。请移除后重新添加，选择“绕过系统保护”`]
  await s.session.prepare()
  native.permissions = { accessibility: true, screenRecording: true, control: 'some' }
  await until(() => cards().at(-1) === some)
  assert.deepEqual([s.session.paused.reason, s.session.paused.permission], ['permission', 'accessibility'])
  native.permissions = { accessibility: false, screenRecording: true, control: 'none' }
  await sleep(40)
  native.permissions = { accessibility: true, screenRecording: true, control: 'all' }
  await until(() => s.session.state === 'idle')
  assert.deepEqual(cards(), [none, some, 'idle'])

  // 一打开就是这样的，也停下来说
  native.permissions.control = 'some'
  const again = packaged(scripted('done'), native)
  t.after(() => again.session.dispose())
  await again.session.prepare()
  assert.equal(again.session.paused.message, some)
})

test('提前准备时他已经开口了：不拿权限卡打断', async (t) => {
  const native = new StubNative()
  const s = setup(scripted('click "保存"#1\ndone', 'done'), { native })
  t.after(() => s.session.dispose())
  const before = s.session.prepare()
  native.permissions = { accessibility: false, screenRecording: true }
  s.session.handle({ type: 'intent', text: '保存', final: true })
  await before
  await until(() => s.ends.some((e) => e.outcome === 'done'))
  assert.ok(!s.of('state').some((m) => m.pause))
})

test('还没准备好他就开了口：模型那头只建一次', async (t) => {
  const { promise, resolve } = Promise.withResolvers()
  let built = 0
  const s = setup(() => { built++; return promise })
  t.after(() => s.session.dispose())
  const before = s.session.prepare(), said = s.tell('看看')
  resolve(scripted('done "好了"'))
  await before
  assert.equal((await said).outcome, 'answered')
  assert.equal(built, 1)
})

test('还没准备好他就开了口，准备的那次没建成：他这句话自己再建一次，不拿那次的错去打扰他', async (t) => {
  const { promise, reject } = Promise.withResolvers(), unready = []
  let built = 0
  const s = setup(() => (built++ ? scripted('done "好了"') : promise))
  t.after(() => s.session.dispose())
  s.session.on('unready', ({ error }) => unready.push(error.message))
  const before = s.session.prepare(), said = s.tell('看看')
  reject(new Error('没有这个能力档案：no-such'))
  await before
  assert.equal((await said).outcome, 'answered')
  assert.deepEqual([built, unready], [2, ['没有这个能力档案：no-such']])
  assert.ok(!s.of('state').some((m) => m.pause))
})

test('提前准备没做成：不打扰他，记进轨迹、报出去；他开了口再试一次，成了就照常做', async (t) => {
  const traced = [], unready = []
  let tries = 0
  const planner = async () => { if (++tries < 3) throw new Error('没有这个能力档案：no-such'); return scripted('done "好了"') }
  const s = setup(planner, { tracer: { event: (name, attrs) => traced.push([name, attrs]) } })
  t.after(() => s.session.dispose())
  s.session.on('unready', ({ error }) => unready.push(error.message))
  await s.session.prepare()
  s.session.handle({ type: 'summon' })
  await until(() => unready.length === 2)
  assert.deepEqual(unready, ['没有这个能力档案：no-such', '没有这个能力档案：no-such'])
  assert.deepEqual(traced, Array(2).fill(['screen.unready', { code: null, error: '没有这个能力档案：no-such' }]))
  assert.deepEqual(s.sent, [], '外壳上什么都不出')
  assert.equal((await s.tell('看看')).outcome, 'answered')
})

test('提前准备时屏幕锁着、会话已经关了：正常的事，不报', async (t) => {
  const native = new StubNative()
  native.fail.permissionStatus = new NativeError('SESSION_LOCKED', '锁着')
  const locked = setup(scripted('done'), { native }), closed = setup(async () => { closed.session.dispose(); throw new Error('连接断了') })
  t.after(() => locked.session.dispose())
  for (const s of [locked, closed]) {
    s.session.on('unready', ({ error }) => assert.fail(String(error)))
    await s.session.prepare()
  }
})

test('模型断了：什么都没做的自己再试一次，还不行就停下来问他', async (t) => {
  const broken = () => new ModelError('断了', { code: 'NETWORK', retryable: true })
  const s = setup(scripted(broken(), 'done "好了"'))
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('看看')).outcome, 'answered')
  const b = setup(scripted(broken()))
  t.after(() => b.session.dispose())
  assert.equal((await b.tell('看看')).outcome, 'yielded')
  assert.equal(b.of('state').at(-1).pause.message, '模型未响应')
})

test('平常用的模型不行了，另一个顶上：跟他说一声，同一个原因只说一次', async (t) => {
  const swap = (line) => function* () { yield { type: 'model', phase: 'stand_in', from: '甲（直连）', to: '乙（反代）', why: '额度已用尽' }; yield* say(line) }
  const s = setup(scripted(swap('click "保存"#1'), swap('done "好了"')))
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('存一下')).outcome, 'done')
  assert.deepEqual(s.of('caption').map((m) => m.text).filter((x) => /额度/.test(x)), ['甲 额度已用尽，已切换到 乙'])
})

test('换上的那个写位置没有原来的准：多说一句点击精度可能下降', async (t) => {
  const s = setup(scripted(function* () { yield { type: 'model', phase: 'stand_in', from: '甲（反代）', to: '乙（直连）', why: '服务异常', blur: true }; yield* say('done "好了"') }))
  t.after(() => s.session.dispose())
  await s.tell('存一下')
  assert.deepEqual(s.of('caption').map((m) => m.text).filter((x) => /服务异常/.test(x)), ['甲 服务异常，已切换到 乙，点击精度可能下降'])
})

test('看得准的那个请不动了：说一声为什么、会怎么样，同一个原因只说一次', async (t) => {
  const planner = scripted('click "保存"#1', 'done "好了"')
  planner.dim = { who: '乙（反代）', why: '繁忙' }
  const s = setup(planner)
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('存一下')).outcome, 'done')
  assert.deepEqual(s.of('caption').map((m) => m.text).filter((x) => /繁忙/.test(x)), ['乙 繁忙，点击精度可能下降'])
})

test('同一个 403，换备用模型时字幕说的原因和停下来的卡片是同一句；真是密钥不对才说密钥无效', async (t) => {
  const one = (id, fetch, more) => createScreenPlanner(id, {
    profile: { id, label: `${id}（直连）`, vendor: 'x', connector: 'openai-chat', model: id, capabilities: { vision: true, coordSpace: 'view-px' }, tuning: {} },
    provider: { baseUrl: 'https://example.invalid/v1', apiKey: 'fake' }, fetch, ...more,
  })
  const works = async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'done "好了"' } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  for (const [message, why] of [
    ['Country, region, or territory not supported', '不支持当前地区'],
    ['Your organization must be verified to use this model.', '密钥无权使用此模型'],
    ['Your team has used all available credits.', '额度已用尽'],
    ['model_not_found', '模型不存在'],
    ['Incorrect API key provided', '密钥无效'],
  ]) {
    const refuses = async () => new Response(JSON.stringify({ error: { message } }), { status: 403 })
    const covered = setup(await one('甲', refuses, { standby: await one('乙', works) })), alone = setup(await one('甲', refuses))
    t.after(() => { covered.session.dispose(); alone.session.dispose() })
    await covered.tell('看看')
    await alone.tell('看看')
    assert.deepEqual(covered.of('caption').map((m) => m.text).filter((x) => /切换/.test(x)), [`甲 ${why}，已切换到 乙`])
    assert.equal(alone.of('state').at(-1).pause.message.split('。')[0], `甲 ${why}`)
  }
})

test('缺少密钥、密钥无效：有设置窗口可开的，按钮就是下一步，不再多写；没有的和别的毛病写清下一步', async (t) => {
  const stoppedOn = async (props, options) => {
    const s = setup(scripted(Object.assign(new ModelError('x', props), { who: '甲（直连）', ...(props.name ? { name: props.name } : {}) })), { options })
    t.after(() => s.session.dispose())
    await s.tell('看看')
    return s.of('state').at(-1).pause
  }
  const missing = { name: 'ProviderError' }, refused = { status: 401 }, broke = { status: 402 }
  const window = { settingsWindow: true }
  assert.deepEqual(await stoppedOn(missing, window), { reason: 'error', message: '甲 缺少密钥', open: 'model' })
  assert.deepEqual(await stoppedOn(refused, window), { reason: 'error', message: '甲 密钥无效', open: 'model' })
  assert.deepEqual(await stoppedOn(broke, window), { reason: 'error', message: '甲 额度已用尽。请充值后继续' }, '要在网站上充值，回来点继续')
  assert.deepEqual(await stoppedOn(missing, {}), { reason: 'error', message: '甲 缺少密钥。请添加密钥' })
  assert.deepEqual(await stoppedOn(refused, {}), { reason: 'error', message: '甲 密钥无效。请更换密钥' })
})

test('两个都不行：说清楚是谁、怎么了、他能做什么，不把接口的英文甩给他；要换型号的点明去哪一页', async (t) => {
  const answered = (status, message) => httpError(new Response(JSON.stringify({ error: { message } }), { status }))
  const cut = (code) => new ModelError('连接模型接口失败：self signed certificate', { code: 'NETWORK', cause: Object.assign(new Error('self signed certificate'), { code }) })
  for (const [err, message, open] of [
    [await answered(402, 'Insufficient Balance'), '甲 额度已用尽。请充值后继续'],
    [await answered(400, 'Your credit balance is too low to access the API.'), '甲 额度已用尽。请充值后继续'],
    [await answered(400, 'API key not valid. Please pass a valid API key.'), '甲 密钥无效', 'model'],
    [await answered(403, 'Your organization must be verified.'), '甲 密钥无权使用此模型。请更换模型或密钥', 'model'],
    [await answered(403, 'Country, region, or territory not supported'), '甲 不支持当前地区。请更换服务商', 'model'],
    [await answered(404, 'The model `x` does not exist'), '甲 模型不存在。请更换模型', 'model'],
    [await answered(400, 'This model does not support image inputs'), '甲 不支持图像。请更换模型', 'model'],
    [await answered(400, 'maximum context length is 8192 tokens'), '甲 内容超出上限。请更换模型', 'model'],
    [await answered(400, 'Unknown parameter: foo'), '甲 无法处理此请求。请更换模型', 'model'],
    [new ModelError('模型异常结束：SAFETY', { code: 'SAFETY' }), '甲 拒绝了此请求。请换个说法'],
    [await answered(429, 'slow down'), '甲 繁忙'],
    [await answered(504, 'gateway timeout'), '甲 服务异常'],
    [new ModelError('模型接口在流中报错：overloaded_error', { code: 'overloaded_error' }), '甲 繁忙'],
    [new ModelError('模型一直没有回应', { code: 'TIMEOUT' }), '甲 响应超时'],
    [cut('ECONNRESET'), '甲 无法连接。请检查网络，或打开“使用系统代理”', 'model'],
    [cut('SELF_SIGNED_CERT_IN_CHAIN'), '甲 证书不受信任。请打开“信任系统证书”', 'model'],
    [new ModelError('模型接口在流中报错：something odd', { code: 'STREAM_ERROR' }), '模型未响应'],
  ]) {
    const s = setup(scripted(Object.assign(err, { who: '甲（直连）' })), { options: { settingsWindow: true } })
    t.after(() => s.session.dispose())
    assert.equal((await s.tell('看看')).outcome, 'yielded')
    assert.deepEqual(s.of('state').at(-1).pause, { reason: 'error', message, ...(open ? { open } : {}) })
  }
  const settings = readFileSync(new URL('../../app/Sources/AppUI/Model/Wording.swift', import.meta.url), 'utf8')
  for (const name of ['使用系统代理', '信任系统证书']) assert.ok(settings.includes(`"${name}"`), `设置窗口里的开关得叫“${name}”，卡上才说得对`)

  // 从仓库起的没有设置窗口，卡上还是“继续”
  for (const [code, message] of [['ECONNRESET', '甲 无法连接。请检查网络'], ['SELF_SIGNED_CERT_IN_CHAIN', '甲 证书不受信任。请更换网络']]) {
    const s = setup(scripted(Object.assign(cut(code), { who: '甲（直连）' })))
    t.after(() => s.session.dispose())
    await s.tell('看看')
    assert.deepEqual(s.of('state').at(-1).pause, { reason: 'error', message })
  }
})

test('驱动出了错：卡上只说没有回应，英文原话和代号报出去给日志；别的错，自己写的中文还说，系统的英文不说', async (t) => {
  const cut = '控制组件未响应', odd = '出现错误'
  for (const [err, message, code = err.code] of [
    [new NativeError('NATIVE_TIMEOUT', 'Operation lookScreen exceeded 5000ms'), cut],
    [new NativeError('DISPLAY_UNAVAILABLE', 'Display 3 is not available for capture'), cut],
    [Object.assign(new Error('ENOENT: no such file or directory, open \'/x\''), { code: 'ENOENT' }), odd],
    [new TypeError("Cannot read properties of undefined (reading 'x')"), odd, undefined],
    [new Error('没有这个能力档案：no-such'), '出现错误：没有这个能力档案：no-such', undefined],
  ]) {
    const native = new StubNative(), told = []
    native.fail.lookScreen = err
    const s = setup(scripted('done'), { native })
    t.after(() => s.session.dispose())
    s.session.on('trouble', ({ error }) => told.push(error))
    assert.equal((await s.tell('看看')).outcome, 'yielded')
    assert.deepEqual(s.of('state').at(-1).pause, { reason: 'error', message })
    assert.deepEqual([told.length, told[0].code, told[0].message], [1, code, err.message])
  }
})

// ───────────── 不许看的窗口开在最前面 ─────────────

/** 最前面是一个不许看的窗口，后面是别的应用；打开、切过去就换到前面来。 */
function shutInFront() {
  const native = new StubNative()
  const [page, other] = native.windows
  const shut = { ...page, windowId: '40', pid: 40, bundleId: 'com.example.shut', name: '自己的设置', title: '连接' }
  const calculator = { ...page, windowId: '41', pid: 9, bundleId: 'com.example.calculator', name: '计算器', title: '' }
  native.elements.push({ id: '5', role: 'AXTextField', label: '服务地址', value: 'http://address.invalid', enabled: true, bounds: [100, 400, 300, 24] })
  const show = (window) => { native.front = window; native.windows = [window, ...[shut, page, other].filter((w) => w !== window)]; native.change() }
  native.after = (p) => { if (p.do === 'open') show(p.app === '示例' ? page : calculator); else native.change() }
  show(shut)
  return native
}
const shutting = { excludeBundleIds: ['com.example.shut'] }

test('不许看的窗口开在最前面：打开应用、调音量、切歌照样当场做完，不问模型，也不停下来', async (t) => {
  const s = setup(scripted('say "不该问到这儿"'), { options: shutting, native: shutInFront() })
  t.after(() => s.session.dispose())
  for (const [text, method, params] of [
    ['把音量调低', 'systemVolume', { step: -0.1 }], ['声音调到百分之三十', 'systemVolume', { set: 0.3 }], ['下一首', 'screenInput', { do: 'key', key: 'next' }], ['打开计算器', 'openForward', { app: '计算器' }],
  ]) {
    assert.equal((await s.tell(text)).outcome, 'done', text)
    const call = s.native.calls.findLast((c) => c.method === method)
    assert.partialDeepStrictEqual(call, params, text)
  }
  assert.equal(s.planner.asked.length, 0)
  assert.ok(!s.of('state').some((m) => m.pause))
})

test('不许看的窗口开在最前面：里面写着什么不给模型看，字也不往里打；切到别的应用，要做的照样做完', async (t) => {
  const s = setup(scripted('type "周报"', 'open "示例"\nclick "保存"#1', 'done "存好了"'), { options: shutting, native: shutInFront() })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('把示例里的周报存一下')).outcome, 'done')
  const [first, second, last] = s.planner.asked.map((a) => nowText(a.now))
  for (const text of [first, second]) {
    assert.match(text, /最前面其实是“自己的设置”，它不许你看也不许你动，图里没有它/)
    assert.doesNotMatch(text, /服务地址|address\.invalid|连接/)
  }
  assert.match(s.planner.asked[1].did[0].note, /自己的设置.*不许你看，也不许你动/)
  assert.deepEqual(s.native.did, ['click 130,110'])
  assert.match(last, /“保存”|"保存"/)
})

test('同一步做了几次画面都没变：告诉它，让它想一想，再不行就停下来说', async (t) => {
  const native = new StubNative()
  native.after = () => {}
  const s = setup(scripted('click "保存"#1'), { native })
  t.after(() => s.session.dispose())
  const end = await s.tell('保存')
  assert.equal(end.outcome, 'failed')
  assert.match(s.planner.asked[1].notes.join(), /画面没有变化/)
  assert.ok(s.planner.asked.some((a) => a.think))
  assert.ok(s.planner.asked.length <= 5)
  assert.equal(s.of('fail').length, 1)
})

test('一件事最多问这么多轮', async (t) => {
  const s = setup(scripted('click "保存"#1'), { options: { maxRounds: 3 } })
  t.after(() => s.session.dispose())
  const end = await s.tell('一直点')
  assert.equal(end.outcome, 'failed')
  assert.equal(s.planner.asked.length, 3)
})

test('历史只留文字，图只留最近一轮；太长了一次剪掉一半', async (t) => {
  const s = setup(scripted('done "好"'), { options: { maxTurns: 6, keepTurns: 3 } })
  t.after(() => s.session.dispose())
  for (let i = 0; i < 7; i++) await s.tell(`第 ${i} 件`)
  assert.deepEqual(s.planner.asked.map((a) => a.turns.length), [0, 1, 2, 3, 4, 5, 6])
  assert.equal(s.session.history.length, 3)
  assert.deepEqual(s.planner.asked[6].turns.map((x) => x.picture), [false, false, false, false, false, true])
})

// ───────────── 收尾、断句、停不下来的画面 ─────────────

test('一次都没用过就关掉：不去叫醒驱动；用过的，关的时候停采集、停监听', async () => {
  const idle = setup(scripted())
  idle.session.dispose()
  assert.deepEqual(idle.native.calls, [])
  const used = setup(scripted('done "好了"'))
  await used.tell('看一下')
  used.session.dispose()
  assert.ok(used.native.calls.some((c) => c.method === 'stopScreen'))
  assert.ok(used.native.calls.some((c) => c.method === 'watchInput' && c.on === false))
})

test('本机认得出的几个字：停随时算，继续只在停着的时候算', async () => {
  const s = setup(scripted('press down 40'))
  assert.equal(s.session.localCommand('停一下。'), true)
  assert.equal(s.session.localCommand('继续'), false)
  assert.equal(s.session.localCommand('停车场在哪儿'), false)
  const doing = s.tell('一直往下')
  await until(() => s.session.state === 'acting')
  s.session.stop()
  await doing
  assert.equal(s.session.localCommand('继续'), true)
})

test('画面一直停不下来（放着视频）：第一次等满，后面就不再干等', async () => {
  const native = new StubNative()
  native.restless = true
  const s = setup(scripted('click "保存"#1', 'click "保存"#1', 'click "保存"#1', 'done "好了"'), { native })
  await s.tell('点三下保存')
  const waits = native.calls.filter((c) => c.method === 'lookScreen' && c.quietMs && c.after && c.image).map((c) => c.timeoutMs)
  assert.equal(waits.length, 3)
  assert.ok(waits[0] > 500, String(waits))
  assert.ok(waits.slice(1).every((ms) => ms <= 300), String(waits))
})

// ───────────── 绕圈子 ─────────────

/** 一个搜索框，搜什么都没有：每次换一个词，来回两个画面。 */
function nothingFound() {
  const native = new StubNative()
  const box = native.elements[2]
  native.after = (p) => { if (p.do === 'type') box.value = p.text; native.change() }
  return native
}

test('要的东西没有，换着词来回搜：又要填回搜过的那个词就不做了，告诉它，让它想一想', async (t) => {
  const native = nothingFound()
  const s = setup(scripted('fill "标题"#3 "椅子"', 'fill "标题"#3 "椅"', 'fill "标题"#3 "椅子"', 'fill "标题"#3 "椅"', 'say "没有两百以内的，最便宜的是 699"\ndone "没有"'), { native })
  t.after(() => s.session.dispose())
  const end = await s.tell('找一把两百以内的椅子')
  assert.equal(end.outcome, 'done')
  assert.deepEqual(native.did.filter((x) => x.startsWith('type')), ['type 椅子', 'type 椅'])
  const last = s.planner.asked.at(-1)
  assert.equal(last.think, true)
  assert.match(last.did[0].note, /换了别的又要填回来/)
})

test('两页来回翻：同一个画面上第二次做同一步，不做', async (t) => {
  const native = new StubNative()
  let page = 1
  const show = () => { native.texts = [{ text: `第 ${page} 页`, bounds: [500, 300, 60, 16] }]; native.change(0.3) }
  native.elements.push({ id: '5', role: 'AXButton', label: '上一页', value: null, enabled: true, bounds: [500, 500, 60, 20] }, { id: '6', role: 'AXButton', label: '下一页', value: null, enabled: true, bounds: [600, 500, 60, 20] })
  native.after = (p) => { page += p.x > 590 ? 1 : -1; show() }
  show()
  const s = setup(scripted('click "下一页"#6', 'click "上一页"#5', 'click "下一页"#6', 'say "没有"\ndone "没有"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('找一下发票')).outcome, 'done')
  assert.equal(native.did.length, 2)
  assert.match(s.planner.asked.at(-1).did[0].note, /绕了一圈又回来了/)
})

test('一样一样搬东西，走的是同一条路，不是绕圈子', async (t) => {
  const native = new StubNative()
  const page = (app) => { native.elements = [{ id: '1', role: 'AXButton', label: `${app}夹`, value: null, enabled: true, bounds: [100, 100, 60, 20] }] }
  page('图片')
  native.after = (p) => { if (p.do === 'open') page(p.app); native.change(0.3) }
  const lines = ['press cmd+c', 'open "文稿"', 'press cmd+v', 'open "图片"', 'press cmd+c', 'open "文稿"', 'press cmd+v', 'done "都拷好了"']
  const s = setup(scripted(...lines, 'done "都拷好了"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('两张都拷过去')).outcome, 'done')
  assert.deepEqual(s.native.did, ['key command+c', 'key command+v', 'key command+c', 'key command+v'])
  assert.equal(s.planner.asked.some((a) => a.did.some((d) => /绕/.test(d.note ?? ''))), false)
})

test('怎么说都还在绕：停下来告诉他', async (t) => {
  const native = nothingFound()
  let n = 0
  const s = setup(scripted(function* () { yield* say(`fill "标题"#3 "${n++ % 2 ? '椅' : '椅子'}"`) }), { native })
  t.after(() => s.session.dispose())
  const end = await s.tell('找一把两百以内的椅子')
  assert.equal(end.outcome, 'failed')
  assert.equal(end.summary, '未找到目标，已停止。请换个说法重试')
  assert.ok(end.rounds < 10, String(end.rounds))
})

test('一页一页往下翻不是绕圈子：每一页都不一样', async (t) => {
  const native = new StubNative()
  let page = 1
  native.elements.push({ id: '5', role: 'AXButton', label: '下一页', value: null, enabled: true, bounds: [600, 500, 60, 20] })
  native.after = () => { native.texts = [{ text: `第 ${++page} 页`, bounds: [500, 300, 60, 16] }]; native.change(0.3) }
  const s = setup(scripted('click "下一页"#5', 'click "下一页"#5', 'click "下一页"#5', 'click "下一页"#5', 'done "到了"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('翻到第五页')).outcome, 'done')
  assert.equal(page, 5)
})

test('读不到控件的画面（地图）：同一个框里填了甲、换成乙，又要填回甲，不做了；位置差几个像素也认得出', async (t) => {
  const native = new StubNative()
  native.elements = []
  native.texts = []
  const s = setup(scripted('fill "搜地点" 300,208 "图书馆"\nwait 800', 'fill "图书馆" 304,205 "市图书馆"\nwait 800', 'fill "市图书馆" 299,210 "图书馆"\nwait 800', 'say "没有图书馆，最近的是旧时书店"\ndone "没有"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('图书馆怎么走')).outcome, 'done')
  assert.deepEqual(native.did.filter((x) => x.startsWith('type')), ['type 图书馆', 'type 市图书馆'])
  assert.match(s.planner.asked.at(-1).did[0].note, /换了别的又要填回来/)
})

test('说做完了，看了一眼又照原样再来：多半没看准，不做，让看得准的看一眼；用编号点的照做', async (t) => {
  const s = setup(scripted('click "填充" 700,300\nclick "方块" 500,400\ndone "好了"', 'click "填充" 700,300\ndone "好了"', 'click "填充" 700,340\ndone "好了"', 'done "好了"'))
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('涂成红的')).outcome, 'done')
  assert.deepEqual(s.native.did, ['click 700,300', 'click 500,400', 'click 700,340'])
  assert.deepEqual(s.planner.asked.map((a) => Boolean(a.think)), [false, false, true, false])
  assert.match(s.planner.asked[2].did.at(-1).note, /没看准/)
  const again = setup(scripted('click "保存"#1\ndone "好了"', 'click "保存"#1\ndone "好了"', 'done "好了"'))
  t.after(() => again.session.dispose())
  await again.tell('存一下')
  assert.deepEqual(again.native.did, ['click 130,110', 'click 130,110'])
})

test('他自己要改回去的，不是绕圈子', async (t) => {
  const slowly = async function* () { yield* say('fill "标题"#3 "乙"'); await sleep(200) } // 写完这一条还没停，他就又开口了
  const s = setup(scripted('fill "标题"#3 "甲"', slowly, 'fill "标题"#3 "甲"', 'done "改回来了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '标题改成甲', final: true, turnId: 'a' })
  await until(() => s.native.did.includes('type 乙'))
  s.session.handle({ type: 'intent', text: '还是改回甲', final: true, turnId: 'b' })
  await until(() => s.ends.length === 1)
  assert.deepEqual(s.native.did.filter((x) => x.startsWith('type')), ['type 甲', 'type 乙', 'type 甲'])
})

// ───────────── 还没说完时猜的 ─────────────

test('他还没说完，模型自己猜的字不打进去；说完了还是那句才打', async (t) => {
  const s = setup(scripted('fill "标题"#3 "伞"', 'fill "标题"#3 "椅子"', 'done "找到了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '帮我找一把', final: false, turnId: 'a' })
  await sleep(60)
  assert.deepEqual(s.native.did, [], '听到一半不能搜“伞”')
  s.session.handle({ type: 'intent', text: '帮我找一把椅子', final: false, turnId: 'a' })
  await until(() => s.native.did.length === 3)
  assert.equal(s.native.did.at(-1), 'type 椅子', '说过的字，不等他说完')
})

test('换着词搜第二遍起，把搜过的列给它；第三遍叫它别再换了。不是搜索的框不管', async (t) => {
  const native = nothingFound()
  Object.assign(native.elements[2], { role: 'AXSearchField', label: '搜索商品', value: '' })
  const s = setup(scripted('fill "搜索商品"#3 "椅子"', 'fill "搜索商品"#3 "椅"', 'fill "搜索商品"#3 "凳"', 'say "没有"\ndone "没有"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('找一把两百以内的椅子')
  const notes = s.planner.asked.map((a) => a.notes.find((n) => n.startsWith('这个框里搜过')))
  assert.deepEqual(notes.slice(0, 3), [undefined, undefined, '这个框里搜过：“椅子”、“椅”。'])
  assert.match(notes[3], /“椅子”、“椅”、“凳”。不要再换词了/)
})

test('换着词搜，前面搜到过什么也记着：换了词画面上就没有了，它才说得出“最接近的”', async (t) => {
  const native = nothingFound()
  Object.assign(native.elements[2], { role: 'AXSearchField', label: '搜索商品', value: '' })
  const item = (id, label, y) => ({ id, role: 'AXLink', label, value: null, enabled: true, bounds: [100, y, 300, 20] })
  const cart = (id, y) => ({ ...item(id, '加入购物车', y), role: 'AXButton' })
  const fixed = native.elements
  const shelf = { 椅子: [item('5', '橡木餐椅 ¥699', 400), cart('6', 400), item('7', '折叠椅 ¥320', 440), cart('8', 440)], 椅: [], 凳: [] }
  native.after = (p) => { if (p.do === 'type') { fixed[2].value = p.text; native.elements = [...fixed, ...shelf[p.text]] } native.change() }
  const s = setup(scripted('fill "搜索商品"#3 "椅子"', 'fill "搜索商品"#3 "椅"', 'fill "搜索商品"#3 "凳"', 'fill "搜索商品"#3 "椅子"', 'say "没有"\ndone "没有"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('找一把两百以内的椅子')
  const notes = s.planner.asked.map((a) => a.notes.find((n) => n.startsWith('这个框里搜过')))
  assert.equal(notes[2], '这个框里搜过：“椅子”（搜到过：橡木餐椅 ¥699、折叠椅 ¥320）、“椅”。')
  assert.match(notes[3], /^这个框里搜过：“椅子”（搜到过：橡木餐椅 ¥699、折叠椅 ¥320）、“椅”、“凳”。不要再换词了/)
  assert.match(s.planner.asked.at(-1).did[0].note, /前面搜到过：橡木餐椅 ¥699、折叠椅 ¥320$/)
})

test('看了很多次还没完：让它想一想，没有就直说', async (t) => {
  const native = new StubNative()
  let page = 0
  native.box = [200, 100, 900, 700]
  native.after = () => { native.texts = [{ text: `第 ${++page} 屏`, bounds: [500, 300, 60, 16] }]; native.change(0.3) }
  const s = setup(scripted(async function* (req) { yield* say(req.think ? 'done "没有"' : 'scroll down 300') }), { native })
  t.after(() => s.session.dispose())
  const end = await s.tell('找一下发票')
  assert.deepEqual([end.outcome, end.rounds], ['done', 11])
})

test('他边说边问的那些次，不算“看了很多次还没做完”', async (t) => {
  const s = setup(scripted(async function* (req) { yield* say(req.now.said.some((h) => !h.final) ? 'click "置顶"#4' : 'done "好了"') }))
  t.after(() => s.session.dispose())
  const words = '把这个置顶然后再把标题改一下再存一下好不好'
  for (let i = 4; i <= words.length; i++) { s.session.handle({ type: 'intent', text: words.slice(0, i), final: false }); await sleep(12) }
  await s.tell(words)
  assert.ok(s.planner.asked.length > 10, `问了 ${s.planner.asked.length} 次`)
  assert.ok(!s.planner.asked.some((a) => a.notes.some((n) => /还没做完/.test(n))))
})

test('有一行没读懂、后面跟着 done：那一样还没做，不能算完', async (t) => {
  const s = setup(scripted('drag "保存"#1\ndone "拖好了"', 'click "保存"#1', 'done "好了"'))
  t.after(() => s.session.dispose())
  const end = await s.tell('保存一下')
  assert.deepEqual([end.outcome, end.summary], ['done', '好了'])
  assert.match(s.planner.asked[1].notes[0], /读不懂，没有做/)
})

// ───────────── 本机自己认得出来的 ─────────────

test('“打开备忘录”：不问模型，说到停顿就开，说完就算完', async (t) => {
  const s = setup(scripted('say "不该问到我"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '打开备忘录', final: false, turnId: 'a' })
  await until(() => s.native.calls.some((c) => c.method === 'openForward'))
  await sleep(40)
  assert.deepEqual(s.ends, [], '他可能还要接着说')
  s.session.handle({ type: 'intent', text: '打开备忘录。', final: true, turnId: 'a' })
  await until(() => s.ends.length === 1)
  assert.equal(s.ends[0].outcome, 'done')
  assert.equal(s.planner.asked.length, 0)
  assert.deepEqual(s.of('done'), [{ type: 'done', summary: '已完成', quiet: true }])
})

test('“打开备忘录，新建一条”：开应用不等模型，剩下的给模型，并且说清楚哪些做过了', async (t) => {
  const s = setup(scripted('press cmd+n\ndone "建好了"', 'done "建好了"'))
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '打开备忘录，', final: false, turnId: 'a' })
  await until(() => s.native.calls.some((c) => c.method === 'openForward'))
  await sleep(40)
  assert.equal(s.planner.asked.length, 0)
  s.session.handle({ type: 'intent', text: '打开备忘录，新建一条', final: true, turnId: 'a' })
  await until(() => s.ends.length === 1)
  assert.deepEqual(s.planner.asked[0].said, [{ text: '打开备忘录，新建一条', final: true, again: true }])
  assert.deepEqual(s.planner.asked[0].turns[0].wrote, 'open "备忘录"')
  assert.equal(s.native.calls.filter((c) => c.method === 'openForward').length, 1)
})

test('点完先变一点点、隔一会儿又变：等后面那一下也出来了再给模型看', async (t) => {
  const native = new StubNative()
  let pressed = 0
  native.after = (params) => {
    if (params.do !== 'click' || pressed++) return
    native.parts = [[90, 90, 60, 40]]; native.change(0.0005)           // 按的那儿先暗下去
    setTimeout(() => { native.parts = [[90, 90, 60, 40], [700, 400, 20, 20]]; native.change(0.0009) }, 50) // 另一处才亮起来
  }
  const s = setup(scripted('click "保存"#1', 'done "好了"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('把那个存了，再看看哪儿亮')
  assert.deepEqual(s.planner.asked[1].now.look.changed.parts, [[90, 90, 60, 40], [700, 400, 20, 20]])
})

test('滚了没动：说清楚是这一块滚不了，不说“按的是哪儿”', async (t) => {
  const native = new StubNative()
  native.after = () => {}
  const s = setup(scripted('scroll down 600', 'done "到头了"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('往下翻一页看看')
  const notes = s.planner.asked[1].notes.join()
  assert.match(notes, /滚了，鼠标底下那一块没有动：那儿滚不了，或者已经到头了/)
  assert.doesNotMatch(notes, /按的是/)
})

test('滚了，鼠标底下那一块没动、别处有个数在跳：算没滚动；真滚动了的，哪怕只有一小块也算', async (t) => {
  const run = async (...parts) => {
    const native = new StubNative()
    native.after = () => { native.change(0.0015); native.box = [0, 0, 1000, 700]; native.parts = parts }
    const s = setup(scripted('scroll down 600 500,400', 'done "到头了"'), { native })
    t.after(() => s.session.dispose())
    await s.tell('往下翻一页看看')
    return s.planner.asked[1].notes.join()
  }
  const far = await run([20, 20, 60, 16], [900, 660, 20, 20])
  assert.match(far, /鼠标底下那一块没有动/)
  assert.doesNotMatch(far, /只变了一点点/)
  assert.doesNotMatch(await run([400, 300, 120, 80]), /没有动|只变了一点点/)
})

test('做了没有反应的，告诉它的时候是 ✗ 不是 ✓；连着两轮都没有反应，换了写法也算，先想一想', async (t) => {
  const native = new StubNative()
  native.after = () => {}
  const s = setup(scripted('click "保存"#1', 'scroll down 300 500,400', 'scroll left 300 200,200', 'done "没找到"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('存一下')
  const did = (n) => s.planner.asked[n].did.map(({ line, ok, note }) => [line, ok, note])
  assert.deepEqual(did(1), [['click "保存"#1', false, '按下去没有反应']])
  assert.deepEqual(did(2), [['scroll down 300 500,400', false, '鼠标底下那一块没有动']])
  assert.deepEqual(s.planner.asked.map((a) => Boolean(a.think)), [false, false, true, true])
  assert.match(s.planner.asked[3].notes.join(), /连着 3 轮都没有反应/)
})

test('每次只变了一点点的（字大了一号）：不说没有反应、没有用，让它先看看是不是已经成了', async (t) => {
  const native = new StubNative()
  native.after = () => { native.change(0.0008); native.box = [300, 300, 60, 16]; native.parts = [native.box] }
  const s = setup(scripted('click "保存"#1', 'click "保存"#1', 'done "好了"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('点两下保存')).outcome, 'done')
  assert.deepEqual(s.planner.asked[2].did.map((d) => [d.ok, d.note ?? null]), [[true, null]])
  const notes = s.planner.asked[2].notes.join()
  assert.match(notes, /已经做过 2 次，每次画面都只变了一点点。先看清楚是不是已经成了/)
  assert.doesNotMatch(notes, /没有用|没有反应/)
})

test('“点保存”点了没反应：交给模型', async (t) => {
  const native = new StubNative()
  native.after = () => {}
  const s = setup(scripted('press cmd+s\ndone "存好了"', 'done "存好了"'), { native })
  t.after(() => s.session.dispose())
  const end = await s.tell('点保存')
  assert.equal(end.outcome, 'done')
  assert.deepEqual(native.did, ['click 130,110', 'key command+s'])
  assert.ok(s.planner.asked[0].notes.includes('做完之后画面没有变化。按的是 130,110，那儿没有反应。'), s.planner.asked[0].notes.join())
})

test('开了应用画面一点没变：等过一遍就不再等第二遍', async (t) => {
  const native = new StubNative()
  native.after = () => {}
  const s = setup(scripted('open "浏览器"', 'done "开着呢"'), { native })
  t.after(() => s.session.dispose())
  await s.tell('把浏览器弄出来')
  const waits = native.calls.filter((c) => c.method === 'lookScreen' && c.timeoutMs > 0)
  assert.equal(waits.filter((c) => c.quietMs).length, 1, JSON.stringify(waits))
})

test('没有这个应用：交给模型，带上像的有哪些', async (t) => {
  const native = new StubNative()
  native.fail.openForward = (p) => (p.app === '备忘录' ? null : Object.assign(new NativeError('APP_NOT_FOUND', '没有'), { details: { candidates: [{ name: '备忘录' }] } }))
  const s = setup(scripted('open "备忘录"\ndone "开了"', 'done "开了"'), { native })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('打开记事本')).outcome, 'done')
  assert.match(s.planner.asked[0].did[0].note, /像的有：备忘录/)
  assert.equal(s.planner.asked[0].said[0].text, '打开记事本')
  const asked = s.planner.asked.length
  assert.equal((await s.tell('打开被忘录')).outcome, 'done') // 只是写成了同音字：直接开，不问模型
  assert.equal(s.planner.asked.length, asked)
})

test('“点发送”本机认出来的一样要先问', async (t) => {
  const native = new StubNative()
  native.elements[0].label = '发送'
  const s = setup(scripted('done "好"'), { native })
  t.after(() => s.session.dispose())
  s.session.handle({ type: 'intent', text: '点发送', final: true, turnId: 'a' })
  await until(() => s.of('confirm').length === 1)
  assert.deepEqual(native.did, [])
  s.session.handle({ type: 'confirm_result', id: s.of('confirm')[0].id, decision: 'approve' })
  await until(() => s.ends.length === 1)
  assert.deepEqual(native.did, ['click 130,110'])
})

// ───────────── 等着、盯着 ─────────────

test('叫它等着：守着画面，变了就再看，到了才做；守着的时候他用电脑不算抢；历史里只留最近一次', async (t) => {
  const s = setup(scripted('watch "回信"', 'watch "回信"', 'watch "回信"', 'say "他说好"\ndone "他说好"'))
  t.after(() => s.session.dispose())
  const end = s.tell('等他回我，回了告诉我')
  await until(() => s.planner.asked.length === 1)
  for (let i = 1; i < 4; i++) {
    await sleep(30)
    s.native.emit({ event: 'user.input', kind: 'key' })
    s.native.change(0.02)
    await until(() => s.planner.asked.length === i + 1)
  }
  assert.equal((await end).outcome, 'answered')
  assert.equal(s.planner.asked[3].turns.length, 2) // 第一次问的，和最近一次守着的
  assert.ok(!s.states().includes('yielded'))
  assert.ok(!s.planner.asked[3].notes.some((n) => /画面没有变化|还没做完/.test(n)))
})

test('做到一半没有新的话却写 none：提醒一次，在等就写 watch', async (t) => {
  const s = setup(scripted('click "保存"#1', 'none', 'watch "存完"', 'done "存好了"'))
  t.after(() => s.session.dispose())
  const end = s.tell('把这个存一下，存完告诉我')
  await until(() => s.planner.asked.length === 3)
  assert.ok(s.planner.asked[2].notes.some((n) => /在等什么就写 watch/.test(n)))
  await sleep(20)
  s.native.change(0.02)
  assert.equal((await end).summary, '存好了')
})

test('只是等着、画面又没变，不算“试过几次都没有用”；画面变过，前面的也不算了', async (t) => {
  const still = new StubNative()
  still.after = () => {}
  const s = setup(scripted('click "保存"#1\nwait 10', 'click "置顶"#4\nwait 10', 'click "标题"#3\nwait 10', 'hover "保存"#1\nwait 10', 'press down\nwait 10', 'done "好了"'), { native: still })
  t.after(() => s.session.dispose())
  assert.equal((await s.tell('挨个试一下')).outcome, 'done')
  assert.ok(!s.planner.asked.some((a) => a.notes.some((n) => /已经试过/.test(n))))
})

test('一步压根没做成，画面没变又原样再写：第二次就叫它换个办法，第四次停下来；换了办法的让它做完', async (t) => {
  const s = setup(scripted('click "保管" 5000,5000'))
  t.after(() => s.session.dispose())
  const end = await s.tell('点一下保管')
  assert.equal(end.outcome, 'failed')
  assert.equal(end.summary, '多次操作无响应，已停止。请换个说法重试')
  assert.deepEqual(s.planner.asked.map((a) => Boolean(a.think)), [false, false, true, true, true])
  assert.ok(s.planner.asked[2].notes.some((n) => /已经试过 2 次都没有用，换个办法/.test(n)))

  const other = setup(scripted('click "保管" 5000,5000', 'click "保管" 5000,5000', 'click "保管" 5000,5000', 'click "保管" 5000,5000', 'click "保存"#1', 'done "好了"'))
  t.after(() => other.session.dispose())
  assert.equal((await other.tell('点一下保管')).outcome, 'done')

  // 没做成，可是画面自己在变（页面还在加载）：不算
  const loading = new StubNative()
  const page = setup(scripted(async function* (req) { loading.texts = [{ text: `加载了 ${req.turns.length}`, bounds: [10, 10, 80, 16] }]; loading.change(0.01); yield* say(req.turns.length < 6 ? 'click "保管" 5000,5000' : 'done "没有"') }), { native: loading })
  t.after(() => page.session.dispose())
  await page.tell('点一下保管')
  assert.ok(!page.planner.asked.some((a) => a.notes.some((n) => /已经试过/.test(n))))
})

test('填完再看一眼：框里不是要填的，写给模型看；后面按了回车的不算', async (t) => {
  const picky = new StubNative()
  picky.after = (p) => { if (p.do === 'type') picky.elements[2].value = p.text.slice(0, 2); picky.change() }
  const s = setup(scripted('fill "标题"#3 "十二月月报"', 'done "好了"'), { native: picky })
  t.after(() => s.session.dispose())
  await s.tell('标题改成十二月月报')
  assert.equal(s.planner.asked[1].did[0].note, '里面现在是“十二”')

  const chat = new StubNative()
  chat.after = (p) => { if (p.do === 'type') chat.elements[2].value = p.text; if (p.key === 'return') chat.elements[2].value = ''; chat.change() }
  const c = setup(scripted('fill "标题"#3 "你好"\npress tab', 'done "好了"'), { native: chat })
  t.after(() => c.session.dispose())
  await c.tell('填上你好')
  assert.equal(c.planner.asked.at(-1).did?.[0]?.note, undefined)
})
