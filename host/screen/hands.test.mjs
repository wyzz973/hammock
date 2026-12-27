import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NativeError } from '../native/native-helper.mjs'
import { parseCommand } from '../models/dialects/screen.mjs'
import { Eyes, pause } from './eyes.mjs'
import { Hands, glideMs } from './hands.mjs'
import { ScreenGate } from './risk.mjs'
import { StubNative } from './testing/stub.mjs'

async function setup(options = {}, native = new StubNative()) {
  const sent = []
  const shell = { send: (m) => sent.push(m) }
  const eyes = new Eyes({ native })
  const hands = new Hands({ native, eyes, shell, gate: new ScreenGate({ shell, confirmTimeoutMs: 30 }), ...options })
  let look = await eyes.look()
  const ctl = new AbortController()
  return {
    native, sent, hands, eyes, ctl,
    /** 像会话那样一条一条做；look 是中间又看过的那一眼。 */
    async run(...lines) {
      hands.begin(look)
      let done
      for (const line of lines) { done = await hands.do(parseCommand(line), { look, signal: ctl.signal }); if (done.look) look = done.look; if (!done.ok) break }
      return done
    },
    of: (type) => sent.filter((m) => m.type === type),
    calls: (method) => native.calls.filter((c) => c.method === method),
  }
}

test('点一下：鼠标先滑过去，落点对一下是不是它看到的那样，再按下去', async () => {
  const s = await setup()
  const done = await s.run('double_click "保存"#1')
  assert.deepEqual([done.ok, done.gui, typeof done.from], [true, true, 'number'])
  const [move, click] = s.native.inputs
  assert.deepEqual([move.do, move.x, move.y, move.expect], ['move', 130, 110, { seq: 1, x: 130, y: 110 }])
  assert.deepEqual([click.do, click.count, click.button], ['click', 2, 'left'])
  assert.deepEqual(s.of('step').map((m) => m.title), ['正在双击“保存”'].map(() => s.of('step')[0].title))
  assert.ok(glideMs(2000) <= 140 && glideMs(4) >= 40)
})

test('打进输入框：点进去、全选、打字；清空是删掉；一大段文章不整个换', async () => {
  const s = await setup()
  await s.run('fill "标题"#3 "月报"')
  assert.deepEqual(s.native.did, ['click 250,212', 'key command+a', 'type 月报'])
  await s.run('fill "标题"#3 ""')
  assert.equal(s.native.did.at(-1), 'key delete')
  s.native.elements[2].value = '长'.repeat(300)
  s.native.change()
  const t = await setup()
  t.native.elements[2].value = '长'.repeat(300)
  const no = await t.hands.do(parseCommand('fill "标题"#3 "x"'), { look: await t.eyes.look({ reread: true }), signal: t.ctl.signal })
  assert.deepEqual([no.ok, no.then], [false, 'look'])
  assert.match(no.note, /已经有 300 个字/)
  assert.deepEqual(t.native.did, [])
})

test('不许看的应用在最前面：不往里打字、不按键；播放键照按；切走之后照做', async () => {
  const native = new StubNative()
  native.front = { ...native.front, name: '密码本', title: '', hidden: true }
  const s = await setup({}, native)
  for (const line of ['type "abc"', 'press cmd+c', 'fill "标题" 100,212 "x"']) {
    const no = await s.run(line)
    assert.deepEqual([no.ok, no.then], [false, 'look'], line)
    assert.match(no.note, /密码本.*不许你看/)
  }
  assert.deepEqual(native.did, [])
  assert.equal((await s.run('press playpause')).ok, true)
  native.after = (p) => { if (p.do === 'open') native.front = { ...native.front, name: '备忘录', hidden: false }; native.change() }
  assert.equal((await s.run('open "备忘录"', 'press cmd+c')).ok, true)
})

test('不许看的应用挡着：点下去会点到它的不点，拖的起点落点在它那儿的不拖；它在后面不碍事', async () => {
  const native = new StubNative()
  const vault = { windowId: '9', name: '密码本', title: '', bundleId: 'v', pid: 3, hidden: true, x: 600, y: 300, width: 300, height: 200 }
  native.windows = [vault, native.front]
  native.over = { element: null, name: '密码本', bundleId: 'v', pid: 3, hidden: true }
  const s = await setup({}, native)
  const no = await s.run('click "那个文件" 700,400')
  assert.deepEqual([no.ok, no.then], [false, 'look'])
  assert.match(no.note, /密码本/)
  native.over = null
  assert.equal((await s.run('drag 300,400 to 700,400')).ok, false)
  assert.deepEqual(native.did, [])
  native.windows = [native.front, vault]
  native.change()
  const t = await setup({}, native)
  assert.equal((await t.run('drag 300,400 to 700,400')).ok, true)
})

test('那儿是按钮、不是输入框：不全选，说清楚', async () => {
  const s = await setup()
  const no = await s.run('fill "x" 130,110 "字"')
  assert.match(no.note, /是一个按钮，不是输入框/)
  assert.deepEqual(s.native.did, [])
})

test('按键：连按几下是几下；连按时停了就停', async () => {
  const s = await setup()
  await s.run('press down 3')
  assert.deepEqual(s.native.did, ['key down', 'key down', 'key down'])
  const pressing = s.run('press down 40')
  setTimeout(() => s.ctl.abort(), 60)
  await pressing
  assert.ok(s.native.did.length < 20)
})

test('打开应用：没有这个名字就把像的说给模型听；开了之后等画面停下来', async () => {
  const s = await setup()
  s.native.fail.openForward = Object.assign(new NativeError('APP_NOT_FOUND', '没有'), { details: { candidates: [{ name: '备忘录' }, { name: '提醒事项' }] } })
  assert.match((await s.run('open "记事本"')).note, /没有叫“记事本”的应用，像的有：备忘录、提醒事项/)
  s.native.fail.openForward = null
  const done = await s.run('open "备忘录"')
  assert.ok(done.ok && done.evident && done.look)
  assert.equal(s.calls('openForward').at(-1).onlyBundleIds, undefined)
})

test('打开应用之后接着新建、打字：新建没有反应就不往下打；光标停在写好的东西里也不打', async () => {
  const dead = await setup()
  dead.native.after = (p) => { if (p.do === 'open') dead.native.change(0.4); else dead.native.changed = 0 }
  dead.native.elements[2].focused = false
  const no = await dead.run('open "备忘录"', 'press cmd+n', 'type "明天开会"')
  assert.deepEqual([no.ok, no.then], [false, 'look'])
  assert.deepEqual(dead.native.did, ['key command+n'])

  const busy = await setup()
  const kept = await busy.run('open "备忘录"', 'type "明天开会"')
  assert.match(kept.note, /光标在“标题”里，里面已经有字了/)
  assert.deepEqual(busy.native.did, [])

  const good = await setup()
  await good.run('open "备忘录"', 'press cmd+n', 'type "明天开会"')
  assert.deepEqual(good.native.did, ['key command+n', 'type 明天开会'])
})

test('切窗口：照标题找，找不到就把开着的说一遍', async () => {
  const s = await setup()
  assert.ok((await s.run('window "新闻"')).ok)
  assert.equal(s.calls('raiseWindow')[0].windowId, '8')
  assert.match((await s.run('window "没有这个"')).note, /开着的有：第一页、新闻/)
})

test('只能开 http、https 的网址', async () => {
  const s = await setup()
  assert.ok((await s.run('url "example.com/a"')).ok)
  assert.equal(s.calls('openForward')[0].url, 'https://example.com/a')
  assert.match((await s.run('url "file:///etc/passwd"')).note, /只能打开/)
})

const TWO = [{ id: 1, x: 0, y: 0, width: 1000, height: 600, scale: 2 }, { id: 5, x: 1000, y: 0, width: 800, height: 600, scale: 1 }]

test('换一块屏看：点在那块上，在那块最前面的窗口里滚；别的屏上的控件和字不算；开了应用又跟着它', async () => {
  const s = await setup()
  s.native.displays = TWO
  s.native.windows = [s.native.front, { windowId: '8', name: '浏览器', title: '新闻', pid: 2, x: 1100, y: 100, width: 400, height: 400 }]
  let look = await s.eyes.look()
  const does = (line) => { s.hands.begin(look); return s.hands.do(parseCommand(line), { look, signal: s.ctl.signal }) }
  assert.deepEqual(await does('screen 2'), { ok: true, then: 'look' })
  look = await s.eyes.look()
  assert.deepEqual([look.display.id, look.controls.elements.length, look.controls.texts.length], [5, 0, 0])
  assert.equal((await does('click "链接" 100,50')).ok, true)
  assert.equal((await does('scroll down 300')).ok, true)
  assert.deepEqual(s.native.inputs.filter((i) => i.do !== 'move').map((i) => [i.do, i.x, i.y]), [['click', 1100, 50], ['scroll', 1300, 300]])
  s.native.located = [[100, 100, 60, 20]] // 找到的在另一块屏上
  assert.equal((await does('click "保存"')).ok, false)
  assert.equal((await does('open "浏览器"')).ok, true)
  assert.equal((await s.eyes.look()).display.id, 1)
})

test('换一块屏看：没有那块就说有几块；看着的那块拔掉了，回到最前面的窗口', async () => {
  const s = await setup()
  assert.deepEqual(await s.run('screen 3'), { ok: false, note: '没有第 3 块屏，一共 1 块', then: 'look' })
  s.native.displays = TWO
  await s.eyes.look().then((look) => { s.hands.begin(look); return s.hands.do(parseCommand('screen 2'), { look, signal: s.ctl.signal }) })
  s.native.displays = TWO.slice(0, 1)
  assert.equal((await s.eyes.look()).display.id, 1)
})

test('滚动：图上的像素换成屏幕上的点；没说在哪儿就在最前面那个窗口中间滚', async () => {
  const s = await setup()
  await s.run('scroll down 300')
  const { do: verb, x, y, dy } = s.native.inputs.at(-1)
  assert.deepEqual([verb, x, y, dy], ['scroll', 500, 300, 300])
})

test('拖过去：按每个目标的正中间走', async () => {
  const s = await setup()
  await s.run('drag "置顶"#4 to 700,300 to "保存"#1')
  assert.deepEqual(s.native.inputs.at(-1).path, [[130, 310], [700, 300], [130, 110]])
})

/** 在画布上画过一笔的：每一笔只变了沿着它走过的那一溜。 */
const painting = async (share = 0.005) => {
  const s = await setup()
  s.native.after = () => s.native.change(share)
  return { ...s, checks: () => s.native.inputs.filter((i) => i.do === 'move').map((i) => i.expect ?? null) }
}

test('在画布上接着画：自己画过的地方变了样是应该的，不比对；没画过的地方、控件，照样比对', async () => {
  const s = await painting()
  await s.run('drag 500,300 to 600,400', 'click "红球" 550,350', 'drag 600,400 to 600,500', 'click "蓝球" 590,480')
  assert.deepEqual(s.checks().map((e) => e && [e.x, e.y]), [[500, 300], null, null, null])
  assert.equal(s.hands.drawing, true)
  const away = await painting()
  await away.run('drag 500,300 to 600,400', 'click "红色" 900,500')
  assert.deepEqual(away.checks().at(-1), { seq: 1, x: 900, y: 500 })
  const button = await painting()
  await button.run('drag 90,90 to 300,400', 'click "保存"#1')
  assert.deepEqual([button.checks().at(-1).x, button.checks().at(-1).y], [130, 110])
})

test('在画布上接着画：冒出来一个窗口盖着、换了窗口、一拖变了一大片（地图被拖走了），都照样比对', async () => {
  const popped = await painting()
  popped.native.after = () => { popped.native.change(0.005); if (popped.native.inputs.length > 3) popped.native.windows = [...popped.native.windows, { windowId: '9', name: '示例', title: '颜色', pid: 1 }] }
  await popped.run('drag 500,300 to 600,400', 'click 900,500', 'click 550,350')
  assert.deepEqual(popped.checks().map(Boolean), [true, true, true])
  const other = await painting()
  other.native.after = () => { other.native.change(0.005); if (other.native.inputs.length > 3) other.native.front = other.native.windows[1] }
  await other.run('drag 500,300 to 600,400', 'click 900,500', 'click 550,350')
  assert.deepEqual(other.checks().map(Boolean), [true, true, true])
  const map = await painting(0.3)
  await map.run('drag 500,300 to 600,400', 'click 550,350')
  assert.deepEqual([map.checks().map(Boolean), map.hands.drawing], [[true, true], false])
})

test('只有两头变了的，是把一样东西搬过去了，不是在画画：下一回拖别的，照样把它在哪儿找准', async () => {
  const drawn = async (parts, line = 'drag 500,300 to 800,600') => { const s = await painting(); s.native.parts = parts; await s.run(line); return s.hands.drawing }
  assert.equal(await drawn([[490, 290, 320, 320]]), true, '沿路都变了')
  assert.equal(await drawn([[480, 280, 48, 48], [780, 580, 48, 48]]), false)
  assert.equal(await drawn([[480, 280, 160, 160], [640, 430, 180, 190]]), true, '断成两截的线')
  assert.equal(await drawn([[490, 290, 30, 300], [510, 570, 300, 40]], 'drag 500,300 to 500,600 to 800,600'), true, '拐弯的')
})

test('正画着，刚画的这一笔还没显出来（变了的是别处）：就当画上了，接着点它里面不比对；没在画画的，不算', async () => {
  const elsewhere = [[100, 600, 32, 48]]
  const on = await painting()
  on.native.parts = [[490, 290, 320, 320]]
  await on.run('drag 500,300 to 800,600')
  on.native.parts = elsewhere
  await on.run('drag 600,500 to 640,560', 'click "里面" 620,530')
  assert.deepEqual([on.checks().at(-1), on.hands.drawing], [null, true])
  const off = await painting()
  off.native.parts = elsewhere
  await off.run('drag 600,500 to 640,560', 'click 620,530')
  assert.deepEqual([Boolean(off.checks().at(-1)), off.hands.drawing], [true, false])
})

test('这一眼里才画出来半截的，等松了手之后的再看一次，不当成搬东西', async () => {
  const s = await painting()
  s.native.parts = [[480, 280, 48, 48]]
  const look = s.eyes.settle.bind(s.eyes)
  let n = 0
  s.eyes.settle = async (o) => { if (o.since && ++n === 2) s.native.parts = [[490, 290, 320, 320]]; return look(o) }
  await s.run('drag 500,300 to 800,600')
  assert.deepEqual([n, s.hands.drawing], [2, true])
})

test('画画时又点回刚才的工具：它自己的亮暗变了，周围一圈还是老样子，就照点；周围也变了的不点', async () => {
  const refuse = (s, wide) => { s.native.fail.screenInput = (p) => (p.do === 'move' && p.x === 900 && (wide || !p.expect?.radius) ? new NativeError('LOOK_CHANGED', '变了') : null) }
  const s = await painting()
  refuse(s, false)
  assert.equal((await s.run('drag 500,300 to 600,400', 'click "画笔" 900,500')).ok, true)
  assert.equal(s.checks().at(-1).radius, 90)
  const t = await painting()
  refuse(t, true)
  const no = await t.run('drag 500,300 to 600,400', 'click "画笔" 900,500')
  assert.deepEqual([no.ok, no.changed, t.native.inputs.some((i) => i.do === 'click')], [false, true, false])
  // 没在画画：只对落点那一小块，不放宽
  const u = await setup()
  refuse(u, false)
  assert.equal((await u.run('click "保存"#1', 'click "画笔" 900,500')).ok, false)
  assert.ok(u.native.inputs.every((i) => !i.expect?.radius))
})

test('画画：每个拐弯都起了名字，不去屏幕上找这几个字；画上去的东西应用报成一张图，不跟着它挪', async () => {
  const s = await painting()
  await s.run('drag "树顶" 500,300 to "左枝" 450,400 to "右枝" 550,400 to "树顶" 500,300', 'click "红球" 500,350')
  assert.equal(s.calls('locateText').length, 0)
  const t = await painting()
  const image = { id: '9', role: 'AXImage', label: '绘图', enabled: true, bounds: [450, 300, 100, 100] }
  t.native.elements = [...t.native.elements, image]
  await t.eyes.look({ reread: true })
  t.native.after = () => { image.bounds = [image.bounds[0] - 40, 300, image.bounds[2] + 80, 100]; t.native.change(0.005) }
  t.hands.begin(await t.eyes.look({ reread: true }))
  await t.run('drag 460,410 to 560,410', 'click "红球" 500,350', 'drag 480,320 to 520,380')
  assert.deepEqual(t.native.inputs.filter((i) => i.do !== 'move').map((i) => i.path ?? [i.x, i.y]), [[[460, 410], [560, 410]], [500, 350], [[480, 320], [520, 380]]])
})

test('画拐弯的一笔：先按住一会儿，拐角停一下，收笔往回带一点；直着拖的、拖着一个控件走的，照旧', async () => {
  const s = await painting()
  await s.run('drag 500,300 to 600,400 to 600,440', 'drag 500,300 to 600,400', 'drag 700,300 to 704,300 to 704,303')
  const [bent, straight, tiny] = s.native.inputs.filter((i) => i.do === 'drag')
  assert.deepEqual([bent.holdMs, bent.cornerMs, bent.path], [120, 24, [[500, 300], [600, 400], [600, 440], [600, 432]]])
  assert.deepEqual([straight.holdMs, straight.cornerMs, straight.path], [undefined, undefined, [[500, 300], [600, 400]]])
  assert.deepEqual(tiny.path.at(-1), [704, 300], '最后一段比那点还短：只回到上一个拐弯')
  const t = await setup()
  await t.run('drag "保存"#1 to 300,300 to 500,400')
  const [held] = t.native.inputs.filter((i) => i.do === 'drag')
  assert.deepEqual([held.holdMs, held.path.length], [undefined, 3])
})

/** 颜色面板：点“选取颜色”过一会儿弹出六格，点了哪一格它就收起来。 */
const palette = async (share = 0.05) => {
  const s = await painting(0.005)
  const { native } = s
  const [button] = native.elements = [{ id: '1', role: 'AXButton', label: '选取颜色', value: null, enabled: true, bounds: [480, 560, 30, 30] }, ...native.elements.slice(1)]
  const plain = native.elements
  const cells = ['红色 #FF2600', '橙色 #FF9300', '黄色 #FFFB00', '绿色 #00F900', '蓝色 #0433FF', '紫色 #942192'].map((label, i) => ({ id: String(20 + i), role: 'AXButton', label, value: null, enabled: true, bounds: [440 + i * 20, 400, 18, 18] }))
  native.box = [440, 400, 120, 18]
  native.after = (p) => {
    if (p.do !== 'click') return native.change(0.005)
    const on = ({ bounds: [x, y, w, h] }) => p.x >= x && p.x < x + w && p.y >= y && p.y < y + h
    if (on(button)) setTimeout(() => { native.elements = native.elements === plain ? [...plain, ...cells] : plain; native.change(share) }, 120)
    else if (native.elements !== plain && cells.some(on)) { native.elements = plain; native.change(share) } else native.change(0.005)
  }
  const look = async () => s.hands.begin(s.base = await s.eyes.look({ reread: true }))
  /** 一轮：照现在这一眼写几行。 */
  const round = async (...lines) => {
    await look()
    let at = s.base, done
    for (const line of lines) { done = await s.hands.do(parseCommand(line), { look: at, signal: s.ctl.signal }); if (done.look) at = done.look; if (!done.ok) break }
    return done
  }
  return { ...s, round, cells }
}

test('点了会弹出一片的按钮（颜色面板）：弹过一回就记住，下回接着点里面的，等它弹出来再点', async () => {
  const s = await palette()
  await s.round('click "选取颜色"#1')
  await s.native.request('lookScreen'); await pause(140)
  // 这一眼里面板开着：选一个，它就收起来了。接着又要换一个颜色，编号、位置、名字，三种写法都等它弹出来
  assert.equal((await s.round('click "绿色 #00F900"#23', 'click "选取颜色"#1', 'click "红色 #FF2600"#20')).ok, true)
  assert.equal(s.native.did.at(-1), 'click 449,409')
  assert.equal((await s.round('click "选取颜色"#1', 'click "红色" 450,410', 'drag 500,300 to 560,330 to 560,360')).ok, true)
  assert.deepEqual(s.native.did.slice(-2, -1), ['click 449,409'])
  assert.equal((await s.round('click "选取颜色"#1', 'click "黄色"')).ok, true)
  assert.equal(s.native.did.at(-1), 'click 489,409')
  // 点了它，什么都没弹出来：不会一直等
  s.native.after = () => {}
  const t0 = Date.now()
  assert.equal((await s.round('click "选取颜色"#1')).ok, true)
  assert.ok(Date.now() - t0 < 1700)
})

test('画画时：模型看的那张图里，那儿还盖着颜色面板；选完它收起来了，照写的位置画，不去找面板上的那一格', async () => {
  const s = await palette()
  await s.round('click "选取颜色"#1')
  await pause(140)
  // 起笔、拐弯、画点，都在面板原来那一块里；拐弯起了名字的也一样
  const done = await s.round('click "绿色 #00F900"#23', 'drag 500,408 to 520,420 to 540,408', 'drag "左" 450,408 to "中" 470,430 to "右" 490,408', 'click 470,412', 'click "红球" 530,412')
  assert.equal(done.ok, true)
  assert.deepEqual(s.native.inputs.filter((i) => i.do !== 'move').slice(2).map((i) => i.path?.[0] ?? [i.x, i.y]), [[500, 408], [450, 408], [470, 412], [530, 412]])
  // 面板没有收起来：那儿现在真是一格颜色，起了别的名字的不点
  const t = await palette()
  await t.round('click "选取颜色"#1')
  await pause(140)
  t.native.after = () => t.native.change(0.005)
  assert.equal((await t.round('drag 500,300 to 560,330 to 520,408', 'click "红球" 530,412')).ok, false)
})

test('起笔的地方和看到的不一样，却和更早看过的一张一样（盖着它的收起来了）：照画；都不一样的不画', async () => {
  const start = async (good) => {
    const s = await painting()
    s.hands.begin(await s.eyes.look()) // 第一张：那儿是空的画布
    s.native.change(0.05)
    const look = await s.eyes.look() // 第二张：那儿盖着颜色面板
    s.hands.begin(look)
    s.native.fail.screenInput = (p) => (p.do === 'move' && p.expect && p.expect.seq !== good ? new NativeError('LOOK_CHANGED', '变了') : null)
    const go = (line) => s.hands.do(parseCommand(line), { look, signal: s.ctl.signal })
    assert.equal((await go('press escape')).ok, true)
    return { ...s, go }
  }
  const s = await start(1)
  assert.equal((await s.go('drag 700,300 to 740,330 to 700,360')).ok, true)
  assert.equal(s.checks().at(-1).seq, 1)
  const t = await start(-1)
  const no = await t.go('drag 700,300 to 740,330 to 700,360')
  assert.deepEqual([no.ok, no.changed, t.native.inputs.some((i) => i.do === 'drag')], [false, true, false])
  // 直着拖的不放宽：那多半是在拖一个东西
  const u = await start(1)
  assert.equal((await u.go('drag 700,300 to 740,330')).ok, false)
})

test('点程序坞里的图标和 open 一样：等那个应用出来，后面的照着新画面做', async () => {
  const s = await setup()
  const dock = { element: { role: 'AXDockItem', label: '画图', enabled: true, bounds: [480, 560, 40, 40] }, pid: 301, bundleId: 'com.apple.dock', name: '程序坞' }
  s.native.over = dock
  s.native.after = () => { s.native.change(0.001); setTimeout(() => { s.native.front = { ...s.native.front, windowId: '20', name: '画图', title: '未命名', pid: 9 }; s.native.windows = [s.native.front, ...s.native.windows]; s.native.change(0.6) }, 300) }
  const done = await s.run('click "画板" 500,580')
  assert.deepEqual([done.ok, done.look?.front.name, done.waited], [true, '画图', false])
  // 本来就在最前面的，不多等
  const t = await setup()
  t.native.over = { ...dock, element: { ...dock.element, label: '示例' } }
  const t0 = Date.now()
  assert.equal((await t.run('click "示例" 500,580')).ok, true)
  assert.ok(Date.now() - t0 < 700)
})

test('正在输密码、名单外的应用、窗口没了：说清楚原因，看一眼再说；没有权限、锁屏：停下来', async () => {
  for (const [code, why] of [['SECURE_INPUT', /密码/], ['APP_NOT_ALLOWED', /名单/], ['SYSTEM_DIALOG', /只有他本人能答/], ['WHATEVER', /没做成/]]) {
    const s = await setup()
    s.native.fail.screenInput = new NativeError(code, 'x')
    const no = await s.run('type "字"')
    assert.deepEqual([no.ok, no.then], [false, 'look'], code)
    assert.match(no.note, why)
  }
  const s = await setup()
  s.native.fail.screenInput = new NativeError('SESSION_LOCKED', '锁着')
  assert.equal((await s.run('type "字"')).fatal, 'SESSION_LOCKED')
})

test('测试用的应用名单：每一下键鼠都带着', async () => {
  const s = await setup({ onlyBundleIds: ['com.example.app'] })
  await s.run('click "保存"#1', 'open "备忘录"')
  assert.ok(s.native.inputs.every((i) => i.onlyBundleIds[0] === 'com.example.app'))
  assert.deepEqual(s.calls('openForward')[0].onlyBundleIds, ['com.example.app'])
})

// ───────────── 画 ─────────────

test('画圈贴着字：控件正好是它就用控件的边；一大块里的几个字，问驱动它们在哪儿', async () => {
  const s = await setup()
  await s.run('circle "昨天修改" 520,308 "刚改的"')
  assert.deepEqual(s.of('ink')[0], { type: 'ink', id: 'ink1', shape: 'circle', rect: { x: 500, y: 300, w: 60, h: 16 }, text: '刚改的', ttlMs: 0 })
  s.native.elements.push({ id: '9', role: 'AXTextArea', label: '正文', value: '买菜清单：牛奶、鸡蛋、西红柿，还有纸巾和洗洁精，记得带袋子', enabled: true, bounds: [100, 340, 600, 240] })
  s.native.located = [[300, 360, 32, 18]]
  s.native.change()
  await s.hands.do(parseCommand('underline "鸡蛋" 310,370'), { look: await s.eyes.look({ reread: true }), signal: s.ctl.signal })
  assert.deepEqual(s.of('ink')[1].rect, { x: 300, y: 360, w: 32, h: 18 })
  assert.equal(s.calls('locateText').at(-1).text, '鸡蛋')
})

test('跨行的：划线一行一段，圈是包在一起；标签只跟着最后一段', async () => {
  const s = await setup()
  s.native.elements = []
  s.native.texts = []
  s.native.change()
  const look = await s.eyes.look({ reread: true })
  s.native.located = [[600, 100, 200, 18], [100, 124, 80, 18]]
  await s.hands.do(parseCommand('underline "很长的一句话跨了两行" 300,110 "重点"'), { look, signal: s.ctl.signal })
  assert.deepEqual(s.of('ink').map((m) => [m.rect.y, m.text]), [[100, undefined], [124, '重点']])
  await s.hands.do(parseCommand('circle "很长的一句话跨了两行" 300,110'), { look, signal: s.ctl.signal })
  assert.deepEqual(s.of('ink').at(-1).rect, { x: 100, y: 100, w: 700, h: 42 })
})

test('箭头从边上出发、指到边上，不盖住两头；手绘的线照点画；标签放在上面', async () => {
  const s = await setup()
  await s.run('arrow "保存"#1 to "置顶"#4 "先点这个"', 'pen 10,10 20,30 40,50', 'label "保存"#1 "这里"')
  const [arrow, pen] = s.of('ink')
  assert.ok(arrow.points[0].y > 120 && arrow.points[1].y < 300, JSON.stringify(arrow.points))
  assert.deepEqual(pen.points, [{ x: 10, y: 10 }, { x: 20, y: 30 }, { x: 40, y: 50 }])
  assert.deepEqual([s.of('label')[0].x, s.of('label')[0].y], [130, 100])
  assert.equal(s.hands.ink.shown.length, 3)
})

test('会让屏幕上的东西挪地方的动作之前，先把画的擦掉；打字不擦', async () => {
  const s = await setup()
  await s.run('circle "保存"#1', 'type "字"')
  assert.equal(s.of('ink_clear').length, 0)
  await s.run('scroll down 100')
  assert.equal(s.of('ink_clear').length, 1)
  assert.deepEqual(s.hands.ink.shown, [])
})

test('凑近看：小块往外放一点，不出屏幕', async () => {
  const s = await setup()
  const done = await s.run('zoom 980,590,10,8')
  assert.equal(done.then, 'look')
  const [x, y, w, h] = done.zoom
  assert.ok(w >= 240 && h >= 150 && x + w <= 1000 && y + h <= 600)
})

// ───────────── 等 ─────────────

test('菜单还没收完，盖着下一个要点的：等画面停一下再对一次，不用重新问', async () => {
  const s = await setup()
  let covered = 1
  s.native.fail.screenInput = (p) => (p.do === 'move' && p.x === 130 && s.native.did.length && covered-- > 0 ? new NativeError('LOOK_CHANGED', '变了') : null)
  const done = await s.run('click "置顶"#4', 'click "保存"#1')
  assert.equal(done.ok, true, done.note)
  assert.deepEqual(s.native.did, ['click 130,310', 'click 130,110'])
  covered = 9
  assert.equal((await s.run('click "置顶"#4', 'click "保存"#1')).ok, false)
})

test('做完一步跟着写 wait：不另外等；画面没动静的，说等多久也只等一会儿', async () => {
  const s = await setup()
  const t0 = performance.now()
  assert.equal((await s.run('click "保存"#1', 'wait 5000')).then, 'look')
  assert.ok(performance.now() - t0 < 1000)
  s.native.changed = 0
  const t1 = performance.now()
  assert.match((await s.run('wait 9000')).note, /画面没有变/)
  assert.ok(performance.now() - t1 < 2500)
})

// ───────────── 画路线 ─────────────

test('画路线：另外问一次，不挡后面的；画好了配上怎么走的话', async () => {
  const asked = []
  const s = await setup({ route: async (req) => { asked.push(req); await pause(40); return { points: [[100, 500], [400, 500], [400, 200]], how: '往东走，到路口左拐' } } })
  assert.equal((await s.run('route "我" 100,500 to "火锅店" 400,200', 'circle "火锅店" 400,200')).ok, true)
  assert.deepEqual(s.of('ink').map((m) => m.shape), ['circle'], '圈先画出来，路线还在找')
  assert.deepEqual(await s.hands.ink.drawn(), { line: 'route "我" 100,500 to "火锅店" 400,200', ok: true, said: '往东走，到路口左拐' })
  const { shape, points } = s.of('ink')[1]
  assert.equal(shape, 'path')
  assert.deepEqual([points[0], points.at(-1)], [{ x: 100, y: 500 }, { x: 400, y: 200 }])
  // 每一点离这条折线都不到 5 个点：外壳再抹平也不会切到路外面去
  for (const { x, y } of points) assert.ok(Math.min(x <= 400 ? Math.abs(y - 500) : 9, y <= 500 ? Math.abs(x - 400) : 9) < 5, `${x},${y}`)
  assert.deepEqual([asked[0].from.name, asked[0].to.name], ['我', '火锅店'])
  assert.equal(s.of('caption').at(-1).text, '往东走，到路口左拐')
  assert.deepEqual(s.hands.ink.shown, ['“火锅店”上的圈', '从“我”到“火锅店”的路线'])
  assert.equal(await s.hands.ink.drawn(), null)
})

test('没有看得准的模型、图上看不出路：只画一个指过去的箭头，并且说清楚', async () => {
  for (const route of [null, async () => null]) {
    const s = await setup({ route })
    await s.run('route "我" 100,500 to "火锅店" 400,200')
    assert.match((await s.hands.ink.drawn()).note, /只画了一个指过去的箭头/)
    assert.deepEqual(s.of('ink').map((m) => m.shape), ['arrow'])
  }
})

test('他又开口了：还在找的路线不画了', async () => {
  const s = await setup({ route: async ({ signal }) => { await pause(60, signal); return { points: [[1, 1], [2, 2]], how: '' } } })
  await s.run('route "我" 100,500 to "火锅店" 400,200')
  s.ctl.abort()
  assert.equal(await s.hands.ink.drawn(), null)
  assert.deepEqual(s.of('ink'), [])
})

// ───────────── 滑块、开关、下拉 ─────────────

/** 一个滑块：拖到哪儿，值就按比例变到哪儿；圆钮的半径和本机估的不一样，头一下会偏一点。 */
function slider(native, { min = 0, max = 100, value = '20', edge = 4, step = 1, more = {} } = {}) {
  const dial = { id: '9', role: 'AXSlider', label: '音量', value, min, max, enabled: true, bounds: [600, 400, 300, 20], ...more }
  native.elements.push(dial)
  native.after = (p) => {
    if (p.do === 'drag') { const part = (p.path.at(-1)[0] - 600 - edge) / (300 - 2 * edge); dial.value = String(Math.round((min + Math.min(1, Math.max(0, part)) * (max - min)) / step) * step) }
    native.change()
  }
  return dial
}

test('滑块：一次拖到该在的地方，读回来对得上就不用再看；偏了补一下', async () => {
  const s = await setup()
  const dial = slider(s.native, { edge: 40 })
  s.native.change()
  const done = await (await retry(s)).run('set "音量"#9 50')
  assert.equal(dial.value, '50')
  assert.deepEqual([done.ok, done.evident, Boolean(done.look)], [true, true, true])
  assert.ok(s.native.did.length <= 2, `拖了 ${s.native.did.length} 下`)
  assert.equal((await s.run('set "音量"#9 50')).note, '本来就是这样')
  await s.run('fill "音量"#9 "80"') // 写成 fill 也一样
  assert.equal(dial.value, '80')
})

test('滑块是 0 到 1 的，说的是百分之几；一格很大的，说清楚停在哪儿', async () => {
  const s = await setup()
  const dial = slider(s.native, { min: 0, max: 1, value: '0.2', step: 0.01 })
  await (await retry(s)).run('set "音量"#9 50')
  assert.ok(Math.abs(dial.value - 0.5) < 0.011, dial.value)
  const t = await setup()
  slider(t.native, { step: 25 })
  assert.match((await (await retry(t)).run('set "音量"#9 60')).note, /拖到了 50，没有正好是 60/)
})

test('写的名字是滑块上面那几个字：有编号听编号的，没有就找紧挨着的', async () => {
  for (const line of ['set "声音"#9 50', 'set "声音" 50']) {
    const s = await setup()
    const dial = slider(s.native)
    s.native.elements.push({ id: '10', role: 'AXSlider', label: '亮度', value: '70', min: 0, max: 100, enabled: true, bounds: [600, 350, 300, 20] })
    s.native.texts.push({ text: '显示器', bounds: [600, 330, 50, 16] }, { text: '声音', bounds: [600, 380, 40, 16] })
    await (await retry(s)).run(line)
    assert.equal(dial.value, '50', line)
  }
})

test('开关：已经是这样就不点；下拉：点开，再点新冒出来的那一项，不是表格里同名的字', async () => {
  const s = await setup()
  assert.equal((await s.run('set "置顶"#4 off')).note, '本来就是这样')
  await s.run('set "置顶"#4 on')
  assert.deepEqual(s.native.did, ['click 130,310'])

  const t = await setup()
  t.native.elements.push({ id: '9', role: 'AXPopUpButton', label: '状态', value: '进行中', enabled: true, bounds: [600, 100, 90, 24] })
  t.native.texts.push({ text: '已完成', bounds: [500, 500, 50, 16] }) // 表格里早就有这几个字
  t.native.after = (p) => {
    if (p.do === 'click') setTimeout(() => { t.native.elements.push({ id: '20', role: 'AXMenuItem', label: '已完成', value: null, enabled: true, bounds: [600, 160, 90, 20] }); t.native.change() }, 30)
    t.native.change()
  }
  assert.equal((await (await retry(t)).run('set "状态"#9 "已完成"')).ok, true)
  assert.deepEqual(t.native.did, ['click 645,112', 'click 645,170'])
})

/** 测试里改了控件之后，重新看一眼再做。 */
async function retry(s) {
  const look = await s.eyes.look({ reread: true })
  return { run: async (...lines) => { s.hands.begin(look); let now = look, done; for (const line of lines) { done = await s.hands.do(parseCommand(line), { look: now, signal: s.ctl.signal }); if (done.look) now = done.look; if (!done.ok) break } return done } }
}

// ───────────── 前一步之后，东西挪了地方 ─────────────

const file = (id, label, x) => ({ id, role: 'AXCell', label, value: null, enabled: true, bounds: [x, 400, 80, 80] })

test('拖走一个，后面的往前挤：第二个照名字在新的地方找到', async () => {
  const s = await setup()
  s.native.elements = [file('1', '发票一.pdf', 100), file('2', '发票二.pdf', 200), file('3', '海报.png', 300), { ...file('4', '文稿', 700), role: 'AXButton' }]
  s.native.box = [90, 390, 300, 100]
  s.native.after = (p) => { if (p.do === 'drag' && s.native.inputs.filter((i) => i.do === 'drag').length === 1) s.native.elements = [file('1', '发票二.pdf', 100), file('2', '海报.png', 200), { ...file('3', '文稿', 700), role: 'AXButton' }]; s.native.change(0.1) }
  const done = await (await retry(s)).run('drag "发票一.pdf"#1 to "文稿"#4', 'drag "发票二.pdf"#2 to "文稿"#4')
  assert.equal(done.ok, true)
  assert.deepEqual(s.native.inputs.filter((i) => i.do === 'drag').map((i) => i.path), [[[140, 440], [740, 440]], [[140, 440], [740, 440]]])
})

test('一串长得一样的勾选框，勾掉一个下面的往上移：认不出是哪个了，不点，看一眼再说', async () => {
  const s = await setup()
  const tick = (id, y) => ({ id, role: 'AXCheckBox', label: '完成', checked: false, enabled: true, bounds: [100, y, 20, 20] })
  s.native.elements = [tick('1', 100), tick('2', 140), tick('3', 180)]
  s.native.box = [90, 90, 400, 200]
  s.native.after = (p) => { if (p.do === 'click') s.native.elements = [tick('1', 100), tick('2', 140)]; s.native.change(0.1) }
  const no = await (await retry(s)).run('click "完成"#1', 'click "完成"#2')
  assert.deepEqual([no.ok, no.then], [false, 'look'])
  assert.match(no.note, /找不准/)
  assert.deepEqual(s.native.did, ['click 110,110'])
})

/** 一张表：每行一个任务名、一颗“负责人 某某”、一个金额。 */
function sheet(native, names) {
  native.elements = names.map((name, i) => ({ id: String(i + 1), role: 'AXButton', label: '负责人 小李', value: null, enabled: true, bounds: [400, 100 + i * 40, 80, 24] }))
  native.texts = names.flatMap((name, i) => [{ text: name, bounds: [100, 102 + i * 40, 120, 20] }, { text: '12-25', bounds: [600, 102 + i * 40, 60, 20] }])
  native.box = [90, 90, 600, 300]
}

test('好几行都有一样的按钮，前一步让一行没了、下面补上来一行：认准原来那一行再点', async () => {
  const s = await setup()
  sheet(s.native, ['擦玻璃', '买灯泡', '修水管', '倒垃圾'])
  // 改完第一行，它从表里消失；底下又露出来一行，所以一共还是四行，位置也一模一样
  s.native.after = (p) => { if (p.do === 'click' && s.native.did.length === 1) sheet(s.native, ['买灯泡', '修水管', '倒垃圾', '浇花']); s.native.change(0.1) }
  const done = await (await retry(s)).run('click "负责人 小李"#1', 'click "负责人 小李"#3')
  assert.equal(done.ok, true)
  assert.deepEqual(s.native.did, ['click 440,112', 'click 440,152'])
})

test('要点的那一行自己没了：不点补上来的那一行', async () => {
  const s = await setup()
  sheet(s.native, ['擦玻璃', '买灯泡', '修水管'])
  s.native.after = (p) => { if (p.do === 'click' && s.native.did.length === 1) sheet(s.native, ['修水管', '倒垃圾', '浇花']); s.native.change(0.1) }
  const no = await (await retry(s)).run('click "负责人 小李"#1', 'click "负责人 小李"#2')
  assert.deepEqual([no.ok, no.then], [false, 'look'])
  assert.match(no.note, /找不准/)
  assert.deepEqual(s.native.did, ['click 440,112'])
})

test('变的是别处：不重新读控件，照原来的地方做', async () => {
  const s = await setup()
  const reads = s.calls('frontElements').length
  await s.run('fill "标题"#3 "月报"', 'click "保存"#1')
  assert.equal(s.calls('frontElements').length, reads)
  assert.equal(s.native.did.at(-1), 'click 130,110')
})

test('打开应用之后还照着旧画面写位置：落点要和它看到的那一眼对得上才点', async () => {
  const s = await setup()
  await s.run('open "备忘录"', 'click "新建" 620,40')
  const move = s.native.inputs.find((i) => i.do === 'move')
  assert.equal(move.expect.seq, 1)
})

test('编号说的是模型看到的那一眼：中间重排过，还是点原来那个', async () => {
  const s = await setup()
  s.native.after = (p) => { if (p.do === 'open') s.native.elements = [{ ...s.native.elements[1], id: '1' }, { ...s.native.elements[0], id: '2' }]; s.native.change() }
  await s.run('open "示例"', 'click #1')
  assert.deepEqual(s.native.did, ['click 130,110']) // #1 是“保存”，现在排在第二个
})

test('上网搜：换成搜索引擎的网址；音量直接调，不去找滑块', async () => {
  const s = await setup({ searchUrl: 'https://find.example/?q=%s' })
  s.native.fail.systemVolume = null
  await s.run('search "上海 明天 天气"')
  assert.equal(s.calls('openForward')[0].url, `https://find.example/?q=${encodeURIComponent('上海 明天 天气')}`)
  assert.equal(s.of('step')[0].title, '正在搜索“上海 明天 天气”')
  await s.run('volume 30', 'volume up', 'volume mute')
  assert.deepEqual(s.calls('systemVolume').map(({ method, ...p }) => p), [{ set: 0.3 }, { step: 0.1 }, { muted: true }])
})

// ───────────── 菜单、守着画面 ─────────────

const option = (id, label, y, x = 600) => ({ id, role: 'AXMenuItem', label, value: null, enabled: true, bounds: [x, y, 100, 20] })

test('从菜单栏点开的：直着往下走到那一项，不斜着蹭到旁边的菜单；往旁边弹出来的先横着走', async () => {
  const s = await setup()
  s.native.front = { ...s.native.front, y: 40 }
  s.native.after = (p) => {
    if (p.do !== 'click') return
    if (p.y < 40) s.native.elements.push(option('20', '放大', 100, 300), option('21', '对齐', 130, 300))
    else if (p.y > 130) s.native.elements.push(option('22', '居中', 220, 420), option('23', '靠右', 240, 420))
    s.native.change()
  }
  await (await retry(s)).run('click "格式" 310,15', 'click "对齐"', 'click "居中"')
  const moves = s.native.inputs.filter((i) => i.do === 'move').map((i) => [i.x, i.y])
  assert.deepEqual(moves, [[310, 15], [310, 140], [470, 140], [470, 230]])
  assert.deepEqual(s.native.did, ['click 310,15', 'click 310,140', 'click 470,230'])
  assert.equal(s.of('pointer').at(-1).ms, glideMs(160) + glideMs(90))
})

test('下拉太长，那一项没露出来：在菜单里滚着找，不去点后面同名的字；真没有就把有的说出来', async () => {
  const long = async (line) => {
    const s = await setup()
    const all = Array.from({ length: 12 }, (_, i) => `${8 + i}:00`)
    let top = 0
    const show = () => { s.native.elements = [...s.native.elements.filter((e) => e.role !== 'AXMenuItem'), ...all.slice(top, top + 5).map((t, i) => option(`m${i}`, t, 100 + i * 20))] }
    s.native.elements.push({ id: '9', role: 'AXPopUpButton', label: '结束时间', value: '12:00', enabled: true, bounds: [600, 100, 90, 24] })
    s.native.texts.push({ text: '18:00', bounds: [20, 500, 40, 16] })
    s.native.after = (p) => {
      if (p.do === 'click') show()
      if (p.do === 'scroll') { top = Math.max(0, Math.min(all.length - 5, top + Math.sign(p.dy) * 3)); show() }
      s.native.change()
    }
    return { s, done: await (await retry(s)).run('click "结束时间"#9', line) }
  }
  const there = await long('click "18:00"')
  assert.equal(there.done.ok, true)
  assert.match(there.s.native.did.at(-1), /^click 650,1/)
  assert.equal(there.s.native.did.filter((d) => d === 'scroll').length, 2)
  const none = await long('click "20:30"')
  assert.deepEqual([none.done.ok, none.done.then], [false, 'look'])
  assert.match(none.done.note, /打开的菜单里没有“20:30”，有：8:00、9:00/)
  assert.ok(!none.s.native.did.some((d) => d.startsWith('click 40')))
})

test('滑块拖到头：往外多拖一点，圆钮多大都到得了', async () => {
  const s = await setup()
  const dial = slider(s.native, { edge: 16, step: 1 })
  await (await retry(s)).run('set "音量"#9 100')
  assert.equal(dial.value, '100')
  assert.equal(s.native.did.length, 1)
})

test('同一轮里动过手又写 watch：没开始等就先看一眼，说清楚，不能看着像是已经等到了', async () => {
  const s = await setup()
  const got = await s.run('click "保存"#1', 'watch "来了新的就点开"')
  assert.deepEqual([got.ok, got.then, got.watched], [true, 'look', 0])
  assert.match(got.note, /还没开始等/)
})

test('守着画面：一变就回来；一直在动又没有新东西的，看过几次之后隔久一点', async () => {
  const s = await setup()
  setTimeout(() => s.native.change(0.02), 60)
  const got = await s.run('watch "新消息"')
  assert.deepEqual([got.ok, got.then, got.note], [true, 'look', '画面变了，看看是不是等到了；等到了要做的，还没有做'])
  assert.ok(got.watched >= 50)
  assert.equal(s.of('step')[0].title, '正在等待新消息')

  const t = await setup()
  t.native.change(0.02)
  const long = await t.hands.do(parseCommand('watch'), { look: await t.eyes.look().then((l) => ({ ...l, seq: 1 })), signal: t.ctl.signal, idle: 4 })
  assert.ok(long.watched >= 220 && long.watched < 600, String(long.watched))
  const tiny = await setup({ watchMs: 80 })
  tiny.native.change(0.0001) // 时钟走了一分钟
  assert.match((await tiny.run('watch')).note, /画面一直没有变/)
})

test('标签带上它指着的那一块；滑多久照实说', async () => {
  const s = await setup()
  await s.run('label "保存"#1 "先点这个"', 'click "保存"#1')
  assert.deepEqual(s.of('label')[0].rect, { x: 100, y: 100, w: 60, h: 20 })
  assert.equal(s.of('pointer')[0].ms, glideMs(Math.hypot(130, 110)))
})

test('应用名写成了同音字：只有一个听起来一样的，直接开它', async () => {
  const s = await setup()
  s.native.fail.openForward = (p) => (p.app === '备忘录' ? null : Object.assign(new NativeError('APP_NOT_FOUND', '没有'), { details: { candidates: [{ name: '备忘录' }, { name: '语音备忘录' }] } }))
  assert.equal((await s.run('open "被忘录"')).ok, true)
  assert.deepEqual(s.calls('openForward').map((c) => c.app), ['被忘录', '备忘录'])
})

test('换了一页，它还照旧画面猜了个位置：照名字在新画面里找；新画面里没有就不点', async () => {
  const page = (s, list) => { s.native.elements = [{ id: '1', role: 'AXButton', label: '下载', value: null, enabled: true, bounds: [10, 100, 60, 20] }, ...list.map((label, i) => file(String(i + 2), label, 100 + i * 100))] }
  const go = async (then) => {
    const s = await setup()
    page(s, ['合同', '报告', '预算表'])
    s.native.box = [90, 390, 800, 100]
    s.native.after = (p) => { if (p.do === 'click' && p.x < 90) page(s, then); s.native.change(0.1) }
    return { s, done: await (await retry(s)).run('click "下载"#1', 'click "发票.pdf" 240,440') }
  }
  const there = await go(['安装包', '海报', '发票.pdf'])
  assert.deepEqual([there.done.ok, there.s.native.did.at(-1)], [true, 'click 340,440'])
  const gone = await go(['安装包', '海报'])
  assert.deepEqual([gone.done.ok, gone.done.then, gone.s.native.did.length], [false, 'look', 1])
  assert.match(gone.done.note, /画面换了，现在没看见“发票\.pdf”/)
})

test('点到的东西叫别的名字：照实写给它看；没有名字的、对得上的不说', async () => {
  const s = await setup()
  assert.equal((await s.run('click "发票" 130,110')).note, '点到的是“保存”')
  assert.equal((await s.run('click "保存按钮" 130,110')).note, undefined)
  assert.equal((await s.run('click "那张图" 700,500')).note, undefined)
})

test('要开的应用、要切的窗口本来就在最前面：不等画面，后面的接着做', async () => {
  const s = await setup()
  s.native.after = () => {} // 画面一点没变
  const t = Date.now()
  for (const line of ['open "示例"', 'window "第一页"']) {
    const done = await s.run(line, 'click "保存"#1')
    assert.deepEqual([done.ok, done.from !== undefined], [true, true], line)
  }
  assert.ok(Date.now() - t < 900, `用了 ${Date.now() - t} 毫秒`)
  assert.equal(s.native.did.filter((d) => d.startsWith('click')).length, 2)
})

// ───────────── 删的是哪一样 ─────────────

const line = (id, label, y, more) => ({ id, role: 'AXRow', label, value: null, enabled: true, bounds: [100, y, 400, 30], ...more })

test('右键菜单里的“删除”、点中之后按 delete：卡上写的是点中的那一项；中间做过别的就不猜', async () => {
  const s = await setup()
  s.native.elements = [line('1', '买猫粮', 60), line('2', '修水龙头', 90), { id: '3', role: 'AXCheckBox', label: '家里', checked: true, enabled: true, bounds: [600, 60, 80, 20] }]
  s.native.after = (p) => {
    if (p.button === 'right') s.native.elements.push({ id: '4', role: 'AXMenuItem', label: '删除', value: null, enabled: true, bounds: [300, 110, 80, 20] })
    s.native.change()
  }
  const no = await (await retry(s)).run('right_click "修水龙头"#2', 'click "删除"')
  assert.deepEqual([no.ok, no.denied], [false, '超时未确认，未删除'])
  assert.match(no.note, /没有确认，没有点“删除”$/, '给模型看的还是原来那句')
  assert.equal(s.of('confirm').at(-1).title, '要删除“修水龙头”吗？')
  assert.deepEqual(s.native.did.length, 1, '没点头就没按下去')

  const t = await setup()
  t.native.elements = [line('1', '买猫粮', 60), line('2', '修水龙头', 90)]
  await (await retry(t)).run('click "买猫粮"#1', 'press delete')
  assert.equal(t.of('confirm').at(-1).title, '要删除“买猫粮”吗？')
  await (await retry(t)).run('click "买猫粮"#1', 'press down', 'press delete')
  assert.equal(t.of('confirm').at(-1).title, '要删除吗？', '往下挪过了，不知道是哪一项')
  await (await retry(t)).run('click "买猫粮"#1')
  t.hands.fresh()
  await (await retry(t)).run('press delete')
  assert.equal(t.of('confirm').at(-1).title, '要删除吗？', '停过手，他可能自己点过别的')
})

test('一行自己的“更多”菜单：删的是那一行', async () => {
  const s = await setup()
  const more = (id, y) => ({ id, role: 'AXPopUpButton', label: '更多', value: null, enabled: true, bounds: [460, y + 5, 24, 20] })
  s.native.elements = [line('1', '买猫粮', 60), more('2', 60), line('3', '修水龙头', 90), more('4', 90)]
  s.native.texts = [{ text: '买猫粮', bounds: [110, 66, 60, 16] }, { text: '修水龙头', bounds: [110, 96, 60, 16] }]
  s.native.after = (p) => { if (p.do === 'click') s.native.elements.push({ id: '9', role: 'AXMenuItem', label: '删除', value: null, enabled: true, bounds: [440, 130, 80, 20] }); s.native.change() }
  await (await retry(s)).run('click "更多"#4', 'click "删除"')
  assert.match(s.of('confirm').at(-1).title, /修水龙头/)
})

test('正文里的一个词：点在那几个字上，不点正文的正中间；有好几处、找不准的，不点', async () => {
  const paper = (value) => [{ id: '1', role: 'AXTextArea', label: null, value, enabled: true, focused: true, bounds: [100, 200, 600, 300] }]
  const s = await setup()
  s.native.elements = paper('你好，这一行里有 hello 和 123，下午三点见')
  s.native.located = [[220, 206, 40, 16]]
  assert.equal((await (await retry(s)).run('double_click "hello"', 'type "hi"')).ok, true)
  assert.deepEqual(s.native.did, ['2click 240,214', 'type hi'])
  const asked = s.calls('locateText').at(-1)
  assert.deepEqual([asked.text, asked.x, asked.y], ['hello', 400, 350])
  // 编号写的是正文、名字写的是词，也一样；整段的名字、按钮的名字不用问
  assert.equal((await (await retry(s)).run('double_click "hello"#1')).ok, true)
  assert.equal(s.native.did.at(-1), '2click 240,214')

  const many = await setup()
  many.native.elements = paper('hello，hello，今天先写到这儿，明天接着写')
  const twice = await (await retry(many)).run('double_click "hello"')
  assert.equal(twice.ok, false)
  assert.match(twice.note, /2 处/)
  const lost = await setup()
  lost.native.elements = paper('你好，这一行里有 hello 和 123，下午三点见')
  const no = await (await retry(lost)).run('double_click "hello"')
  assert.match(no.note, /没找准“hello”/)
  assert.deepEqual([...many.native.did, ...lost.native.did], [])
  // 一行标题、一个链接：点哪儿都是它，找不准就点正中间
  lost.native.elements = [{ id: '1', role: 'AXStaticText', label: null, value: '第三季度预算表（预算单位：万元）', enabled: true, bounds: [100, 200, 300, 20] }]
  assert.equal((await (await retry(lost)).run('click "预算"#1')).ok, true)
  assert.equal(lost.native.did.at(-1), 'click 250,210')
  // 单行的框：点一下就是要在里面打字；双击是要选中那个词
  lost.native.elements = [{ id: '1', role: 'AXTextField', label: null, value: '搜索歌曲、歌手、专辑', enabled: true, bounds: [100, 200, 300, 24] }]
  assert.equal((await (await retry(lost)).run('click "搜索"#1')).ok, true)
  assert.equal(lost.native.did.at(-1), 'click 250,212')
  assert.match((await (await retry(lost)).run('double_click "歌曲"#1')).note, /没找准“歌曲”/)
  lost.native.elements = paper('你好，这一行里有 hello 和 123，下午三点见')
  // 写了位置的：找不准就照它写的点
  assert.equal((await (await retry(lost)).run('double_click "hello" 240,214')).ok, true)
  assert.equal(lost.native.did.at(-1), '2click 240,214')
})

test('在正文里双击几个中文字：正好选中这几个，不靠系统分词；跨行的从头选到尾；在网页的编辑器里也一样', async () => {
  const clicks = (s) => s.native.inputs.filter((i) => i.do === 'click').map((i) => [i.x, i.y, i.count, ...(i.modifiers ?? [])])
  const area = { id: '1', role: 'AXTextArea', label: '正文', value: '周三下午三点评审，周四彩排，地点都在二楼的大会议室', enabled: true, focused: true, bounds: [100, 200, 600, 300] }
  const s = await setup()
  s.native.elements = [area]
  s.native.located = [[230, 206, 60, 16]]
  assert.equal((await (await retry(s)).run('double_click "下午三点"', 'type "下午四点"')).ok, true)
  assert.deepEqual(clicks(s), [[230, 214, 1], [290, 214, 1, 'shift']])
  assert.equal(s.native.did.at(-1), 'type 下午四点')

  s.native.inputs = []
  s.native.located = [[640, 206, 50, 16], [100, 226, 90, 16]]
  await (await retry(s)).run('double_click "地点都在二楼的"#1')
  assert.deepEqual(clicks(s), [[640, 214, 1], [190, 234, 1, 'shift']])

  // 网页上的编辑器：清单里是框里的一段字
  s.native.inputs = []
  s.native.elements = [area, { id: '2', role: 'AXStaticText', label: null, value: '周三下午三点评审', enabled: true, bounds: [200, 206, 200, 16] }]
  s.native.located = [[230, 206, 60, 16]]
  await (await retry(s)).run('double_click "下午三点"#2')
  assert.deepEqual(clicks(s), [[230, 214, 1], [290, 214, 1, 'shift']])

  // 不在框里的一行字（文件名、歌名）：双击就是打开它
  s.native.inputs = []
  s.native.elements = [{ id: '1', role: 'AXStaticText', label: null, value: '周三下午三点评审.docx', enabled: true, bounds: [200, 206, 200, 16] }]
  await (await retry(s)).run('double_click "下午三点"#1')
  assert.deepEqual(clicks(s).map((c) => c[2]), [2])
})

test('三击选中一行再打字：重新选一次，不带行尾的换行；按 delete、自己写了换行、是最后一行的，照旧', async () => {
  const acts = (s) => s.native.inputs.filter((i) => i.do !== 'move').map((i) => (i.do === 'click' ? `${i.count}x ${i.x},${i.y}${i.modifiers ? ' shift' : ''}` : i.do === 'key' ? i.key : i.text))
  const s = await setup()
  s.native.elements = [{ id: '1', role: 'AXTextArea', label: '正文', value: '周三下午三点评审\n周四下午三点彩排。\n地点都在二楼', enabled: true, focused: true, bounds: [100, 200, 600, 300] }]
  s.native.located = [[100, 226, 140, 16]]
  await (await retry(s)).run('triple_click "彩排"', 'type "周四下午四点彩排。"')
  assert.deepEqual(acts(s), ['3x 170,234', 'left', '1x 240,234 shift', '周四下午四点彩排。'])
  assert.equal(s.calls('locateText').at(-1).text, '周四下午三点彩排。')
  // 看过一眼、下一轮才打字，也一样
  s.native.inputs = []
  await (await retry(s)).run('triple_click "彩排"')
  await (await retry(s)).run('type "周四下午四点彩排。"')
  assert.equal(acts(s).length, 4)

  for (const [first, then] of [['triple_click "彩排"', 'press delete'], ['triple_click "彩排"', 'type "周四下午四点彩排。\\n"'], ['triple_click "二楼"', 'type "地点都在三楼"']]) {
    s.native.inputs = []
    await (await retry(s)).run(first, then)
    assert.equal(acts(s).length, 2, then)
  }
})

test('框里选中着字：点一下之前先收起来，光标才落得到点的地方；双击、别的控件不用', async () => {
  const s = await setup()
  const acts = () => s.native.inputs.filter((i) => i.do !== 'move').map((i) => (i.do === 'click' ? `${i.count}x${i.modifiers ? ' shift' : ''}` : i.do === 'key' ? i.key : i.text))
  const area = { id: '1', role: 'AXTextArea', label: '正文', value: '周三下午三点评审，cost 八十，周四彩排，地点在二楼', enabled: true, focused: true, picked: 24, bounds: [100, 200, 600, 300] }
  s.native.elements = [area, { id: '2', role: 'AXButton', label: '加粗', enabled: true, bounds: [100, 520, 60, 20] }]
  s.native.located = [[230, 206, 60, 16]]
  await (await retry(s)).run('double_click "下午三点"', 'type "下午四点"')
  assert.deepEqual(acts(), ['left', '1x', '1x shift', '下午四点'])
  s.native.inputs = []
  await (await retry(s)).run('click "正文"#1 300,300', 'type "好"')
  assert.deepEqual(acts(), ['left', '1x', '好'])
  s.native.inputs = []
  await (await retry(s)).run('double_click "cost"')
  assert.deepEqual(acts(), ['2x'])
  s.native.inputs = []
  await (await retry(s)).run('click "加粗"#2')
  assert.deepEqual(acts(), ['1x'])
})

test('正文的正中间让系统弹窗盖住了：点露出来的地方，也从那儿去找字', async () => {
  const s = await setup()
  s.native.elements = [{ id: '1', role: 'AXTextArea', label: null, value: '你好，这一行里有 hello 和 123，下午三点见', enabled: true, focused: true, bounds: [100, 200, 600, 300] }]
  s.native.systemDialogs = [{ windowId: '500', bundleId: 'com.apple.UserNotificationCenter', name: '', title: '', x: 260, y: 260, width: 260, height: 180 }]
  s.native.located = [[220, 206, 40, 16]]
  assert.equal((await (await retry(s)).run('double_click "hello"')).ok, true)
  const { x, y, radius } = s.calls('locateText').at(-1)
  assert.deepEqual([x, y, radius], [610, 350, 530]) // 右边 180 宽的那一条最大；够得着最左边
  assert.equal(s.native.did.at(-1), '2click 240,214')
  assert.equal((await (await retry(s)).run('click "正文"#1')).ok, true)
  assert.equal(s.native.did.at(-1), 'click 610,350')
})

test('键盘不在最前面这个窗口：按键、打字之前先把它拿回来；放歌的键不用', async () => {
  const s = await setup()
  s.native.front = { ...s.native.front, active: false }
  await (await retry(s)).run('press return')
  assert.deepEqual(s.native.calls.filter((c) => c.method === 'raiseWindow' || c.do === 'key').map((c) => c.windowId ?? c.key), ['7', 'return'])
  await s.run('press playpause')
  assert.equal(s.calls('raiseWindow').length, 1)
})

test('改字的时候按 delete 不问：光标在字里、双击选中了一个词', async () => {
  const s = await setup()
  assert.equal((await s.run('click "标题"#3', 'press delete')).ok, true)
  s.native.elements = []
  assert.equal((await (await retry(s)).run('double_click "周报" 300,212', 'press delete')).ok, true)
  assert.equal(s.of('confirm').length, 0)
})

// ───────────── 考试里查出来的 ─────────────

test('滑块按秒算的：写“1:30”是一分半，写 50% 是一半', async () => {
  const s = await setup()
  const dial = slider(s.native, { max: 600, value: '20' })
  await (await retry(s)).run('set "音量"#9 1:30')
  assert.ok(Math.abs(dial.value - 90) <= 2, dial.value)
  await (await retry(s)).run('set "音量"#9 50%')
  assert.ok(Math.abs(dial.value - 300) <= 2, dial.value)
  const t = await setup()
  const size = slider(t.native, { min: 10, max: 30, value: '12' })
  await (await retry(t)).run('set "音量"#9 50%')
  assert.equal(size.value, '20')
})

test('点一下换一个样子的按钮：点完已经是要的那个了，不再点一下换走', async () => {
  const s = await setup()
  const sort = { id: '9', role: 'AXButton', label: '按时间排', value: null, enabled: true, bounds: [600, 100, 80, 24] }
  s.native.elements.push(sort)
  s.native.after = () => { sort.label = sort.label === '按时间排' ? '按大小排' : '按时间排'; s.native.change() }
  const done = await (await retry(s)).run('click "按时间排"#9', 'click "按大小排"')
  assert.equal(done.ok, true)
  assert.match(done.note, /已经是“按大小排”了/)
  assert.equal(sort.label, '按大小排')
  assert.equal(s.native.did.length, 1)
  // 不是紧接着的（看过一眼再来）：照点
  await (await retry(s)).run('click "按大小排"#9')
  assert.equal(s.native.did.length, 2)
})

test('模型看的时候有个下拉盖着下面的框，选完收起来了：接着填，不算“和看到的不一样”', async () => {
  for (const late of [false, true]) { // late：头一次去对的时候还没收完
    const s = await setup()
    const item = (id, label, y) => ({ id, role: 'AXMenuItem', label, value: null, enabled: true, bounds: [100, y, 200, 24] })
    const field = { id: '3', role: 'AXTextField', label: '备注', value: '', enabled: true, bounds: [100, 200, 300, 24] }
    s.native.elements = [{ id: '1', role: 'AXPopUpButton', label: '城市', value: '北京', enabled: true, bounds: [100, 150, 200, 24] }, field, item('4', '上海', 176), item('5', '广州', 208)]
    s.native.box = late ? [900, 500, 10, 10] : [100, 176, 200, 60]
    s.native.after = (p) => {
      if (p.do === 'click' && s.native.did.length === 1) s.native.elements = [s.native.elements[0], field]
      s.native.change()
    }
    // 驱动拿现在的样子和模型看到的那一眼比：下拉没了，那一块就不一样
    s.native.fail.screenInput = (p) => (p.do === 'move' && p.expect?.seq === 2 && p.y === 212 ? new NativeError('LOOK_CHANGED', '变了') : null)
    s.native.change()
    const done = await (await retry(s)).run('click "广州"#5', 'fill "备注"#3 "靠窗"')
    assert.equal(done.ok, true, `${late} ${done.note}`)
    assert.ok(s.native.did.includes('type 靠窗'))
  }
})

test('那一块换成了别的东西：还是不动，回来看一眼', async () => {
  const s = await setup()
  const field = { id: '3', role: 'AXTextField', label: '备注', value: '', enabled: true, bounds: [100, 200, 300, 24] }
  s.native.elements = [{ id: '1', role: 'AXButton', label: '下一步', value: null, enabled: true, bounds: [100, 100, 60, 20] }, field]
  s.native.box = [100, 200, 300, 40]
  s.native.after = (p) => { if (p.do === 'click') s.native.elements.push({ id: '7', role: 'AXButton', label: '同意并继续', value: null, enabled: true, bounds: [120, 196, 120, 32] }); s.native.change() }
  s.native.fail.screenInput = (p) => (p.do === 'move' && p.expect?.seq === 2 && p.y === 212 ? new NativeError('LOOK_CHANGED', '变了') : null)
  s.native.change()
  const no = await (await retry(s)).run('click "下一步"#1', 'fill "备注"#3 "靠窗"')
  assert.deepEqual([no.ok, no.then], [false, 'look'])
})

test('路线的起点写成了鼠标停着的地方：退回去说一次；它坚持就照画', async () => {
  const s = await setup({ route: async () => ({ points: [[0, 0], [400, 200]], how: '' }) })
  const native = s.native.request.bind(s.native)
  s.native.request = async (method, ...rest) => { const got = await native(method, ...rest); return method === 'lookScreen' ? { ...got, cursor: { x: 700, y: 420 } } : got }
  s.native.change()
  const go = 'route 700,420 to "火锅店" 400,200'
  const no = await (await retry(s)).run(go)
  assert.deepEqual([no.ok, no.then], [false, 'look'])
  assert.match(no.note, /是鼠标停着的地方/)
  assert.equal((await (await retry(s)).run(go)).ok, true)
  assert.equal((await (await retry(s)).run('route "我" 100,500 to "火锅店" 400,200')).ok, true)
})

/** 打开一个应用：窗口马上报到，图过一会儿才画出来。 */
function launching(native, { paintMs = 60, launched = true, share = 0.6 } = {}) {
  const row = { id: '1', role: 'AXRow', label: '晨跑歌单', value: null, enabled: true, bounds: [200, 200, 400, 30] }
  native.after = (p) => {
    if (p.do !== 'open') { native.change(); return }
    native.front = { windowId: '9', pid: 3, bundleId: 'com.example.music', name: '音乐', title: '音乐', x: 100, y: 50, width: 800, height: 500 }
    native.elements = [row]
    native.change(0.0004) // 程序坞上的小点
    if (share) setTimeout(() => native.change(share), paintMs)
  }
  const request = native.request.bind(native)
  native.request = async (method, ...rest) => { const got = await request(method, ...rest); return method === 'openForward' ? { ...got, launched } : got }
}

test('刚启动的应用，窗口报到了、图还没画出来：等它画出来再看，后面的照着画好的样子做', async () => {
  const s = await setup()
  launching(s.native)
  const done = await s.run('open "音乐"', 'double_click "晨跑歌单"')
  assert.equal(done.ok, true, done.note)
  assert.equal(s.native.inputs[0].expect.seq, 3, '拿去对的是画好的那一张')
  assert.deepEqual(s.native.did, ['2click 400,215'])
})

test('本来就露在外面的窗口，拿到前面来几乎不变：不久等', async () => {
  const s = await setup()
  launching(s.native, { launched: false, share: 0 })
  const began = Date.now()
  await s.run('open "音乐"')
  assert.ok(Date.now() - began < 600, `等了 ${Date.now() - began} 毫秒`)
})

test('自己补看的那一眼之后画面又变了：控件没变、没被盖住，照做；模型看过的那一眼不一样了，还是不动', async () => {
  const s = await setup()
  launching(s.native, { paintMs: 0 })
  let stale = 0
  s.native.fail.screenInput = (p) => { if (p.do === 'move' && p.expect && p.expect.seq < s.native.seq) { stale++; return new NativeError('LOOK_CHANGED', '变了') } return null }
  const open = await s.run('open "音乐"')
  assert.equal(open.ok, true)
  s.native.change(0.3) // 封面图刚加载出来
  const played = await s.hands.do(parseCommand('double_click "晨跑歌单"'), { look: open.look, signal: s.ctl.signal })
  assert.equal(played.ok, true, played.note)
  assert.equal(stale, 2)

  const t = await setup()
  t.native.fail.screenInput = (p) => (p.do === 'move' && p.expect?.seq === 1 && t.native.did.length ? new NativeError('LOOK_CHANGED', '变了') : null)
  t.native.box = [900, 500, 5, 5]
  assert.equal((await t.run('click "置顶"#4', 'click "保存"#1')).ok, false)
})

test('清单里没有的字：在整块屏上认出来的字里找，位置写偏了多远都点在那几个字上', async () => {
  const s = await setup({}, Object.assign(new StubNative(), { lines: [{ text: '账单', bounds: [700, 400, 40, 16] }, { text: '报表', bounds: [700, 440, 40, 16] }] }))
  const done = await s.run('click "账单" 300,500')
  assert.deepEqual([done.ok, done.by, s.native.did], [true, 'name', ['click 720,408']])
  assert.equal(s.calls('locateText').length, 0, '整屏认过了，不用再在附近认一遍')
})

test('驱动不会认整块屏的：还照老办法，只在它写的那一点附近认', async () => {
  const s = await setup()
  s.native.located = [[310, 505, 40, 16]]
  assert.equal((await s.run('click "账单" 300,500')).ok, true)
  assert.deepEqual(s.native.did, ['click 330,513'])
})

test('没有字的东西：请看得准的那个在同一张图里找，贴到那儿的图形上再点；他的原话、挨着谁都带上', async () => {
  const asked = []
  const s = await setup({ spot: async (q) => { asked.push(q); return { point: [604, 303] } } })
  s.native.glyphs = [[596, 296, 16, 16], [900, 296, 16, 16]]
  const look = await s.eyes.look()
  s.hands.begin(look)
  const done = await s.hands.do(parseCommand('click [星星图标] in "周报" 905,305'), { look, signal: s.ctl.signal, said: '收藏周报' })
  assert.deepEqual([done.ok, done.by, s.native.did], [true, 'spot', ['click 604,304']])
  const { picture, signal, ...rest } = asked[0]
  assert.deepEqual([rest, picture.data], [{ name: '星星图标', look: true, beside: '周报', said: '收藏周报' }, 'AAAA'])
})

test('写指令的中途换了人：看得准的，它写的位置就算数；顶班的看不准，照平常的找', async () => {
  let precise = true
  const s = await setup({ eye: () => ({ precise }) })
  s.native.glyphs = [[596, 296, 16, 16], [896, 296, 16, 16]]
  assert.deepEqual([(await s.run('click [星星图标] 606,305')).by, s.native.did.at(-1)], ['place', 'click 604,304'])
  precise = false
  assert.deepEqual([(await s.run('click [铃铛图标] 906,305')).by, s.native.did.at(-1)], ['shape', 'click 904,304'])
})

test('看得准的说图里没有：不点，回去说一声', async () => {
  const s = await setup({ spot: async () => ({ point: null }) })
  const done = await s.run('click [星星图标] 905,305')
  assert.deepEqual([done.ok, done.then, s.native.did], [false, 'look', []])
  assert.match(done.note, /整块屏上都没找着\[星星图标\]/)
})

test('控件清单里有、名字也对得上的：当场就点，不认字也不问', async () => {
  const asked = []
  const s = await setup({ spot: async (q) => { asked.push(q); return null } })
  await s.run('click "保存" 135,105')
  assert.deepEqual([s.native.did, asked.length], [['click 130,110'], 0])
})

test('模型一写出来就开始找：轮到它的时候接着等同一个答案，不问第二遍；画画的时候不找', async () => {
  const asked = []
  const s = await setup({ spot: async (q) => { asked.push(q.name); await pause(30); return { point: [604, 303] } } })
  const look = await s.eyes.look()
  s.hands.begin(look)
  const star = parseCommand('click [星星图标] 905,305')
  s.hands.foresee(star, { said: '收藏', signal: s.ctl.signal })
  s.hands.foresee(parseCommand('press return'))
  s.hands.foresee(parseCommand('drag [起笔] 10,10 to [拐弯] 200,40 to [收笔] 300,10'))
  await pause(10)
  assert.deepEqual(asked, ['星星图标'])
  const done = await s.hands.do(star, { look, signal: s.ctl.signal, said: '收藏' })
  assert.deepEqual([done.ok, asked, s.native.did], [true, ['星星图标'], ['click 604,303']])
})

test('拖到一块空地方：图里没有这样东西，那儿也什么都没有，就拖到写的那一点；那儿有别的控件就不拖', async () => {
  const s = await setup({ spot: async ({ name }) => ({ point: name === '红球' ? [500, 400] : null }) })
  const done = await s.run('drag [红球] 505,395 to [空地] 800,500')
  assert.equal(done.ok, true)
  const { path } = s.native.inputs.find((i) => i.do === 'drag')
  assert.deepEqual([path[0], path.at(-1)], [[500, 400], [800, 500]])
  const t = await setup({ spot: async ({ name }) => ({ point: name === '红球' ? [500, 400] : null }) })
  assert.equal((await t.run('drag [红球] 505,395 to [篮子] 130,110')).ok, false)
})

test('只写了样子、现在还没有的：等它出现；画面没变就不问第二遍', async () => {
  let n = 0
  const s = await setup({ spot: async () => { n++; return { point: s.native.seq > 1 ? [604, 303] : null } } })
  setTimeout(() => s.native.change(0.1), 80)
  const done = await s.run('click [关闭图标]')
  assert.deepEqual([done.ok, s.native.did, n], [true, ['click 604,303'], 2])
})

test('画出来的开关读不到开着没有：点一下，说清楚要看一眼对不对', async () => {
  const s = await setup({ spot: async () => ({ point: [604, 303] }) })
  const done = await s.run('set [开关] in "蓝牙" 600,300 on')
  assert.deepEqual([done.ok, s.native.did], [true, ['click 604,303']])
  assert.match(done.note, /反了就再点一下/)
})

test('圈一个没有字的东西：圈贴着那个图形', async () => {
  const s = await setup({ spot: async () => ({ point: [604, 303] }) })
  s.native.glyphs = [[596, 296, 16, 16]]
  await s.run('circle [星星图标] 640,330')
  assert.deepEqual(s.of('ink')[0].rect, { x: 596, y: 296, w: 16, h: 16 })
})

// ───────────── 动作标准：人怎么用键鼠，它就怎么用 ─────────────

test('按着修饰键点、拖、滚；点中键：原样交给驱动', async () => {
  const s = await setup()
  await s.run('cmd+click "保存"#1')
  assert.deepEqual(s.native.inputs.at(-1).modifiers, ['command'])
  await s.run('middle_click "保存"#1')
  assert.deepEqual([s.native.inputs.at(-1).button, s.native.inputs.at(-1).modifiers], ['middle', undefined])
  await s.run('option+drag 300,300 to 500,400')
  assert.deepEqual([s.native.inputs.at(-1).do, s.native.inputs.at(-1).modifiers], ['drag', ['option']])
  await s.run('cmd+scroll up 300 500,400')
  assert.deepEqual([s.native.inputs.at(-1).do, s.native.inputs.at(-1).dy, s.native.inputs.at(-1).modifiers], ['scroll', -300, ['command']])
})

test('按住不动：到时间才松开；按住的可以是一个键；先按住一会儿再拖', async () => {
  const s = await setup()
  await s.run('hold "保存"#1 2000')
  const { do: what, x, y, holdMs, count } = s.native.inputs.at(-1)
  assert.deepEqual([what, x, y, holdMs, count], ['click', 130, 110, 2000, 1])
  await s.run('hold space 1500')
  const key = s.native.inputs.at(-1)
  assert.deepEqual([key.do, key.key, key.holdMs], ['key', 'space', 1500])
  await s.run('drag 300,300 to 500,400 hold 600')
  assert.deepEqual([s.native.inputs.at(-1).do, s.native.inputs.at(-1).holdMs], ['drag', 600])
})

test('只按下、再松开：中间移过去就是拖着；没按着就松开、按着又按下，都说一声', async () => {
  const s = await setup()
  assert.match((await s.run('mouse_up 500,400')).note, /没有按着/)
  await s.run('mouse_down 300,300', 'hover 400,300', 'mouse_up 500,400')
  assert.deepEqual(s.native.inputs.map((i) => i.do).filter((d) => d !== 'move'), ['down', 'up'])
  const up = s.native.inputs.at(-1)
  assert.deepEqual([up.x, up.y], [500, 400])
  assert.match((await s.run('mouse_down 300,300', 'mouse_down 320,300')).note, /已经按着/)
})

test('按着忘了松开的：停下就松；一直不松的，过几轮也替它松开', async () => {
  const s = await setup()
  const ups = () => s.native.inputs.filter((i) => i.do === 'up').length
  await s.run('mouse_down 300,300')
  await s.hands.release()
  assert.equal(ups(), 1)
  await s.hands.release()
  assert.equal(ups(), 1, '没按着就什么都不做')
  await s.run('mouse_down 300,300')
  const look = await s.eyes.look()
  for (let i = 0; i < 4; i++) { s.hands.begin(look); await pause(1) }
  assert.equal(ups(), 2)
})

test('滚到看见那几个字为止：一屏一屏自己滚，不用回去问；到头了也没有，说清楚', async () => {
  const native = Object.assign(new StubNative(), { lines: [{ text: '第一段', bounds: [300, 200, 60, 16] }], box: [200, 100, 900, 700] })
  const s = await setup({}, native)
  let n = 0
  native.after = () => { if (native.inputs.at(-1).do !== 'scroll') return; n++; native.change(n < 4 ? 0.5 : 0); native.lines = [{ text: n === 3 ? '合计 300' : `第 ${n} 段`, bounds: [300, 200, 60, 16] }] }
  const done = await s.run('scroll down until "合计 300"')
  assert.deepEqual([done.ok, n], [true, 3])
  assert.match(done.note, /看见“合计 300”/)
  const none = await s.run('scroll down until "没有的字"')
  assert.equal(none.ok, false)
  assert.match(none.note, /滚到头了，也没看见/)
  n = 0
  const end = await s.run('scroll down end')
  assert.deepEqual([end.ok, n], [true, 4])
  assert.match(end.note, /到头/)
})

test('滚到头：别处有个数一直在跳，不耽误看出来鼠标底下那一块已经不动了', async () => {
  const native = Object.assign(new StubNative(), { box: [0, 0, 1000, 700] })
  const s = await setup({}, native)
  let n = 0
  native.after = () => { if (native.inputs.at(-1).do !== 'scroll') return; n++; native.change(0.01); native.parts = [[8, 8, 60, 16], ...(n < 4 ? [[250, 150, 700, 500]] : [])] }
  const end = await s.run('scroll down end')
  assert.deepEqual([end.ok, n], [true, 4])
  assert.match(end.note, /滚到头了/)
})

test('守着画面：模型想的那半秒里就已经变过了的，马上回来，不从头干等', async () => {
  const s = await setup()
  const look = await s.eyes.look()
  s.hands.begin(look)
  s.native.change(0.02)
  const n = s.calls('lookScreen').length, began = Date.now(), got = await s.hands.do(parseCommand('watch "下一个亮起来"'), { look, signal: s.ctl.signal, idle: 0 })
  assert.match(got.note, /画面变了/)
  assert.ok(Date.now() - began < 200)
  assert.equal(s.calls('lookScreen')[n].after, undefined, '先看手头这一张，不等新的')
})

test('点了没反应：下回找同一样东西不再点那儿，告诉看得准的哪儿点过；换一种按法可以；画面变了就重新来', async () => {
  const asked = [], at = [[604, 303], [604, 303], [800, 500], [604, 303], [604, 303]]
  const s = await setup({ spot: async (q) => { asked.push(q.not ?? []); return { point: at[asked.length - 1] } } })
  s.native.after = () => {}
  assert.equal((await s.run('click [小星星] 600,300')).ok, true)
  assert.deepEqual(s.hands.reacted(true, await s.eyes.look()).dead, ['604,303'])
  const again = await s.run('click [小星星] 600,300')
  assert.deepEqual([again.ok, again.then, s.native.did.length], [false, 'look', 1])
  assert.match(again.note, /刚才按过，画面没有反应/)
  assert.deepEqual(asked[1], [[604, 303]])
  // 这一回看得准的说在别处：去那儿
  assert.equal((await s.run('click [小星星] 600,301')).ok, true)
  assert.equal(s.native.did.at(-1), 'click 800,500')
  // 双击不是同一回事
  await s.run('double_click [小星星] 600,300')
  const last = s.native.inputs.at(-1)
  assert.deepEqual([asked[3], last.do, last.count, last.x], [[], 'click', 2, 604])
  // 画面有反应了：以前没反应的不作数
  assert.deepEqual(s.hands.reacted(false, await s.eyes.look()).dead, [])
  assert.equal((await s.run('click [小星星] 600,302')).ok, true)
  assert.deepEqual(asked[4], [])
})

test('勾上一个框，屏上只差那么一小格：变的就在点的那儿，算有反应', async () => {
  const s = await setup({ spot: async () => ({ point: [604, 303] }) })
  s.native.after = () => {}
  await s.run('click [没勾的方框] 600,300')
  const look = await s.eyes.look()
  assert.deepEqual(s.hands.reacted(true, { ...look, changed: { share: 0.0002, box: [596, 295, 16, 16] } }).dead, [])
  await s.run('click [没勾的方框] 600,300')
  assert.deepEqual(s.hands.reacted(true, { ...look, changed: { share: 0.0002, box: [1300, 4, 40, 12] } }).dead, ['604,303'], '只是菜单栏的钟走了一格')
})

test('刚亮起来的那一处，它写的位置也正好在那儿：直接点；自己刚按出来的变化不算凭据', async () => {
  let asked = 0
  const s = await setup({ spot: async () => { asked++; return { point: [900, 700] } } })
  s.native.glyphs = [[596, 295, 16, 16], [96, 95, 16, 16]]
  const lit = (parts) => { s.native.parts = parts; s.native.change(0.001) }
  s.native.after = () => lit([[590, 290, 32, 32], [90, 90, 32, 32]]) // 点中的灭了，另一处亮了
  await s.run('click 100,100')
  let look = await s.eyes.look({ since: 1 })
  s.hands.reacted(false, look)
  s.hands.begin(look)
  const done = await s.hands.do(parseCommand('click [亮着的灯] 600,300'), { look, signal: s.ctl.signal })
  assert.deepEqual([done.ok, done.by, s.native.did.at(-1), asked], [true, 'fresh', 'click 604,303', 0])
  // 同样的变化，可是那儿正是刚按过的：它说的多半是另一样，要问
  look = await s.eyes.look({ since: 1 })
  s.hands.reacted(false, look)
  s.hands.begin(look)
  assert.equal((await s.hands.do(parseCommand('click [亮着的灯] 600,300'), { look, signal: s.ctl.signal })).by, 'spot')
  assert.equal(asked, 1)
})

test('等着：冒出来一个小红点，只占一格，也是等到了；菜单栏上的钟走了一格不算', async () => {
  const s = await setup({ watchMs: 160 })
  const look = await s.eyes.look()
  const watch = async (parts) => { s.native.parts = parts; s.native.changed = 0.0002; s.native.seq = look.seq + 1; s.hands.begin(look); return (await s.hands.do(parseCommand('watch "红点"'), { look, signal: s.ctl.signal, idle: 0 })).note }
  assert.match(await watch([[1400, 8, 16, 16]]), /一直没有变/)
  assert.match(await watch([[700, 500, 16, 16]]), /画面变了/)
})

test('等它出现，出来的是个听着差不多的名字：马上告诉它，不干等，也不请人去找一个没有的', async () => {
  let asked = 0
  const s = await setup({ spot: async () => { asked++; return { point: [900, 700] } } })
  s.native.lines = []
  s.native.after = () => { s.native.elements = [...s.native.elements, { id: '90', role: 'AXButton', label: '许敏', bounds: [120, 140, 80, 24], enabled: true }]; s.native.change(0.01) }
  const began = Date.now(), got = await s.run('click "保存"#1', 'click "许明"')
  assert.equal(got.ok, false)
  assert.match(got.note, /没看见“许明”，听着差不多的有“许敏”/)
  assert.ok(Date.now() - began < 900, `等了 ${Date.now() - began} 毫秒`)
  assert.equal(asked, 0)
  // 位置也写了、正好就在那儿的：就是它，名字以屏幕上的为准
  const t = await setup({ spot: async () => { asked++; return { point: [900, 700] } } }, s.native)
  assert.equal((await t.run('click "许明" 160,152')).ok, true)
  assert.equal(s.native.did.at(-1), 'click 160,152')
  assert.equal(asked, 0)
})

test('认准过一次就记住样子：下回画面里只有一个和它一样的，直接点；它写的位置旁边有两个，还是要问', async () => {
  const asked = []
  const s = await setup({ spot: async (q) => { asked.push(q.name); return { point: [604, 303] } } })
  s.native.glyphs = [[596, 295, 16, 16]]
  const again = async (line, twins) => { s.native.twins = twins; const look = await s.eyes.look({ since: 0 }); s.hands.reacted(false, look); s.hands.begin(look); await pause(5); return s.hands.do(parseCommand(line), { look, signal: s.ctl.signal }) }
  assert.equal((await s.run('click [小红点] 600,300')).by, 'spot')
  const got = await again('click [小红点] 900,600', [[700, 400, 20, 20]])
  assert.deepEqual([got.by, s.native.did.at(-1), asked.length], ['like', 'click 710,410', 1])
  assert.equal((await again('click [小红点] 720,415', [[700, 400, 20, 20], [730, 400, 20, 20]])).by, 'spot')
  assert.equal((await again('click [小红点] in "未读" 720,415', [[700, 400, 20, 20]])).by, 'spot', '说了挨着谁的，照平常的找')
})

test('一样的接着点：交给驱动连着点，点了几个照实说；收不回来的不许连着点', async () => {
  const s = await setup({ spot: async () => ({ point: [604, 303] }) })
  s.native.glyphs = [[596, 295, 16, 16]]
  let sent = null
  s.native.reflex = (params, native) => { sent = params; native.emit({ event: 'reflex.did', x: 610, y: 320, at: Date.now() }); return { ended: 'idle', done: [{ x: 604, y: 303, at: 5 }, { x: 610, y: 320, at: 9 }], seq: 3 } }
  s.native.onEvent = (fn) => { s.native.listeners.add(fn); return () => s.native.listeners.delete(fn) }
  const done = await s.run('chase shift+click [气泡] 600,300')
  assert.deepEqual([done.ok, done.gui, done.then, done.by], [true, true, 'look', 'like'])
  assert.match(done.note, /点了 2 个。一会儿没有新的了/)
  assert.deepEqual([sent.sample.rect, sent.act, sent.windowId], [[596, 295, 16, 16], { button: 'left', count: 1, modifiers: ['shift'] }, String(s.native.front.windowId)])
  assert.ok(s.of('pointer').some((m) => m.x === 610 && m.y === 320))
  s.native.elements.push({ id: '70', role: 'AXButton', label: '删除', bounds: [300, 500, 60, 24], enabled: true })
  s.native.change()
  const t = await setup({}, s.native)
  const no = await t.run('chase click "删除"#70')
  assert.equal(no.ok, false)
  assert.match(no.note, /不能连着点/)
})

test('一样的接着点：先点几个就停下来让它看一眼；看过还这样写的，才放开一些；中间做过别的，重新算', async () => {
  const s = await setup({ spot: async () => ({ point: [604, 303] }) })
  s.native.glyphs = [[596, 295, 16, 16]]
  const sent = []
  s.native.reflex = (params) => { sent.push([params.max, params.same]); return { ended: sent.length === 2 ? 'again' : 'max', done: [{ x: 604, y: 303, at: Date.now() }], left: [[596, 295, 16, 16]], seq: 3 } }
  const said = []
  for (const line of ['chase click [气泡] 600,300', 'chase click [气泡] 604,303', 'chase click [气泡] 604,303', 'chase click [气泡] 604,303', 'chase click [气泡] 604,303', 'chase double_click [气泡] 604,303', 'press escape', 'chase double_click [气泡] 604,303']) said.push((await s.run(line)).note)
  assert.deepEqual(sent, [[3, 1], [12, 2], [60, 9], [undefined, 99], [undefined, 99], [3, 1], [3, 1]])
  assert.match(said[0], /点了 1 个。先点这几个，看看点得对不对/)
  assert.match(said[1], /点了 1 个。点过的那几处又变回了原样，没有再点/)
})

test('一个一个点一样的东西，点到第三个提醒它可以接着点；换了点法、换了样子、写着字的不提', async () => {
  let at = 0
  const s = await setup({ spot: async () => ({ point: [100 + 60 * ++at, 303] }) })
  const say = async (t, ...lines) => { const out = []; for (const line of lines) out.push((await t.run(line)).note ?? ''); return out }
  const [a, b, c, d] = await say(s, 'click [气泡] 160,300', 'click [气泡] 220,300', 'click [气泡] 280,300', 'click [气泡] 340,300')
  assert.deepEqual([a, b, d], ['', '', ''])
  assert.equal(c, '这样的已经点了 3 个。后面要是都这样点，就写 chase click [气泡]：再冒出来的本机接着点，不用每个都回来问你')
  assert.ok((await say(s, 'click [气泡] 160,300', 'double_click [气泡] 220,300', 'click [星星] 280,300', 'click [星星] 340,300')).every((n) => !/chase/.test(n)))
  assert.match((await say(s, 'press escape', 'hold [气泡] 160,300 900', 'hold [气泡] 220,300 900', 'hold [气泡] 280,300 900')).at(-1), /写 chase hold \[气泡\] 900：/)
})

test('一样的接着点：点了几个才出的岔子，点过的算数；一个都没点就是没做成', async () => {
  const s = await setup({ spot: async () => ({ point: [604, 303] }) })
  s.native.glyphs = [[596, 295, 16, 16]]
  const fail = (details) => { s.native.reflex = () => { throw Object.assign(new Error('SYSTEM_DIALOG: a dialog'), { code: 'SYSTEM_DIALOG', details }) } }
  fail({ done: [{ x: 604, y: 303, at: 5, seenAt: 1 }, { x: 710, y: 410, at: 9, seenAt: 6 }] })
  const some = await s.run('chase click [气泡] 600,300')
  assert.deepEqual([some.ok, some.gui, some.from, some.then], [false, true, 9, 'look'])
  assert.match(some.note, /点了 2 个，后面的没点：那儿是系统弹出来的询问/)
  fail({})
  assert.match((await s.run('chase click [气泡] 600,300')).note, /^那儿是系统弹出来的询问/)
})

test('一样的接着点：样子没认准的（猜的、旁边只有一个歪在一边的图形），只点这一个', async () => {
  let sent = 0
  const chase = async (spot, glyphs) => { const s = await setup({ spot }); s.native.glyphs = glyphs; s.native.reflex = () => { sent++; return { ended: 'idle', done: [], left: [], seq: 3 } }; return s.run('chase click [气泡] 600,300') }
  assert.match((await chase(async () => null, [[596, 295, 16, 16]])).note, /只点了这一个/, '请不动看得准的，靠旁边的图形猜的')
  assert.match((await chase(async () => ({ point: [604, 303] }), [[606, 290, 16, 6]])).note, /只点了这一个/, '看得准的指了一点，旁边那个图形是它的一个角')
  assert.equal(sent, 0)
})

test('一样的接着点：没有新的了，点过的却还在，照实说', async () => {
  const s = await setup({ spot: async () => ({ point: [604, 303] }) })
  s.native.glyphs = [[596, 295, 16, 16]]
  s.native.reflex = () => ({ ended: 'idle', done: [{ x: 604, y: 303, at: 5 }, { x: 710, y: 410, at: 9 }], left: [[596, 295, 16, 16], [900, 100, 16, 16]], seq: 3 })
  assert.match((await s.run('chase click [亮着的灯] 600,300')).note, /点了 2 个。一会儿没有新的了，看看是不是完了。有 1 个点了还是老样子/)
})

test('拖完画面变了，拖的那样东西却还在原处：说出来；走了的、在画布上画的不说', async () => {
  const s = await setup({ spot: async (q) => ({ point: q.name === '纸飞机' ? [604, 303] : [900, 500] }) })
  s.native.glyphs = [[596, 295, 16, 16], [890, 490, 20, 20]]
  const after = async (line, box) => { await s.run(line); const look = await s.eyes.look(); return s.hands.reacted(false, { ...look, changed: { share: 0.004, box, parts: [box] } }).stayed }
  assert.deepEqual(await after('drag [纸飞机] 600,300 to [信箱] 900,500', [880, 480, 40, 40]), ['[纸飞机]'])
  assert.deepEqual(await after('drag [纸飞机] 600,300 to [信箱] 900,500', [590, 290, 330, 230]), [])
  assert.deepEqual(await after('drag 600,300 to 900,500', [880, 480, 40, 40]), [], '没说拖的是什么')
})

test('拖的那样东西只知道一个点、不知道多大（请不动看得准的那个），也看得出它还在不在原处', async () => {
  const s = await setup({ spot: async () => null })
  const after = async (box) => { await s.run('drag [纸飞机] 600,300 to [信箱] 900,500'); const look = await s.eyes.look(); return s.hands.reacted(false, { ...look, changed: { share: 0.004, box, parts: [box] } }).stayed }
  assert.deepEqual(await after([880, 480, 40, 40]), ['[纸飞机]'])
  assert.deepEqual(await after([590, 290, 330, 230]), [])
})

/** 画出来的滑块：读不到控件，旁边写着一个数。按住把手挪，数才跟着变。axis：横着调还是竖着调。 */
function drawnDial(native, { knob, axis = 0, at = 40, per = 3, snap = (v) => v, shown = true }) {
  let held = null, value = at
  const show = () => { native.lines = [{ text: '调到 62', bounds: [300, 40, 80, 16] }, ...(shown ? [{ text: String(value), bounds: [600, knob[1] - 8, 24, 16] }] : [])]; native.change(0.002) }
  const request = native.request.bind(native)
  native.request = async (method, params = {}, o) => {
    const got = await request(method, params, o)
    if (method !== 'screenInput') return got
    if (params.do === 'down') held = Math.hypot(params.x - knob[0], params.y - knob[1]) <= 12 ? { from: value, start: [params.x, params.y] } : null
    if (held && (params.do === 'move' || params.do === 'up')) { value = Math.max(0, Math.min(100, Math.round(held.from + ((axis ? -1 : 1) * ([params.x, params.y][axis] - held.start[axis])) / per))); show() }
    if (params.do === 'up') { value = snap(value); held = null; show() }
    return got
  }
  show()
  return { get value() { return value }, get held() { return Boolean(held) } }
}

test('画出来的滑块：请人找到把手，按住，看着旁边的数拖，到了才松手，只松一次', async () => {
  const asked = [], native = new StubNative()
  const dial = drawnDial(native, { knob: [420, 408] })
  const s = await setup({ spot: async (q) => { asked.push([q.name, q.grip]); return { point: [421, 407] } } }, native)
  native.glyphs = [[412, 400, 16, 16]]
  const done = await s.run('set [月光滑块] 62')
  assert.deepEqual([done.ok, done.evident, done.note, dial.value, dial.held], [true, true, '现在是 62', 62, false])
  assert.deepEqual(asked, [['月光滑块', true]], '找的是把手，不是整条滑轨')
  assert.deepEqual(native.inputs.filter((i) => i.do !== 'move').map((i) => i.do), ['down', 'up'])
})

test('旋钮横着挪没有动静，就竖着挪；松手吸到格子上的，照实说；没有数跟着变的，放回原处', async () => {
  const native = new StubNative()
  const knob = drawnDial(native, { knob: [420, 408], axis: 1, per: 2, snap: (v) => Math.round(v / 5) * 5 })
  const s = await setup({ spot: async () => ({ point: [420, 408] }) }, native)
  native.glyphs = [[412, 400, 16, 16]]
  const done = await s.run('set [增益旋钮] 63')
  assert.deepEqual([done.ok, done.evident, knob.value], [true, undefined, 65])
  assert.match(done.note, /拖到了 65，没有正好是 63/)

  const blind = new StubNative()
  drawnDial(blind, { knob: [420, 408], shown: false })
  const t = await setup({ spot: async () => ({ point: [420, 408] }) }, blind)
  blind.glyphs = [[412, 400, 16, 16]]
  const no = await t.run('set [音量条] 30')
  assert.equal(no.ok, false)
  assert.match(no.note, /没有哪个数跟着变/)
  const up = blind.inputs.at(-1)
  assert.deepEqual([up.do, blind.inputs.at(-2).x, blind.inputs.at(-2).y], ['up', 420, 408])
})

test('写的是旁边那几个字，也去找它的滑块；是日期、第几项的，不当成数来拖', async () => {
  const asked = [], native = new StubNative()
  const dial = drawnDial(native, { knob: [420, 408] })
  native.lines.push({ text: '亮度', bounds: [340, 400, 32, 16] })
  const lines = native.lines
  const s = await setup({ spot: async (q) => { asked.push(q.name); return { point: q.grip ? [420, 408] : null } } }, native)
  native.lines = lines; native.glyphs = [[412, 400, 16, 16]]
  assert.equal((await s.run('set "亮度" 70%')).ok, true)
  assert.equal(dial.value, 70)
  assert.deepEqual(asked, ['调“亮度”的滑块'])
  native.inputs.length = 0
  native.lines = lines; native.change()
  const t = await setup({ spot: async () => null }, native)
  await t.run('set "亮度" "1 月 9 日"')
  assert.ok(!native.inputs.some((i) => i.do === 'down'))
})

test('沿着现成的一条线拖：线怎么弯、两头在哪儿，一次问完；头尾贴到图形正中间；描不出来就不拖', async () => {
  const asked = [], never = async () => assert.fail('不用再单独找两头')
  const s = await setup({ spot: never, along: async (q) => { asked.push([q.name, q.from, q.to]); return { points: [[203, 482], [350, 540], [500, 560], [650, 540], [797, 478]], how: '' } } })
  s.native.glyphs = [[192, 472, 16, 16], [792, 472, 16, 16]]
  s.hands.foresee(parseCommand('drag [绿灯] 230,470 along [那串灯] to [橙灯]'))
  const done = await s.run('drag [绿灯] 230,470 along [那串灯] to [橙灯]')
  assert.equal(done.ok, true)
  assert.deepEqual(asked, [['那串灯', { name: '绿灯', at: [230, 470] }, { name: '橙灯' }]])
  assert.deepEqual(s.native.inputs.at(-1).path, [[200, 480], [350, 540], [500, 560], [650, 540], [800, 480]])
  // 一头是认得准的控件：用控件的位置
  const t = await setup({ spot: never, along: async () => ({ points: [[128, 118], [300, 240], [797, 478]], how: '' }) }, s.native)
  await t.run('drag "保存"#1 along [虚线] to [橙灯]')
  assert.deepEqual(s.native.inputs.at(-1).path, [[130, 110], [300, 240], [800, 480]])
  const u = await setup({ spot: never, along: async () => null })
  assert.equal((await u.run('drag [绿灯] 200,480 along [那串灯] to [橙灯] 800,480')).ok, false)
  assert.ok(!u.native.inputs.some((i) => i.do === 'drag'))
})
