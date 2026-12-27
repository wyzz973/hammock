/** 假驱动照着 docs/dev/screen.md 第 2 节来：每个方法都有测试，参数、报错的代码和真驱动一样。真驱动改了约定，先改这里。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FakeNative } from '../fake-native.mjs'
import { FIELDS } from '../params.mjs'
import { called, click, controls, desks, middle, pause, press, type, until } from '../testing.mjs'

const desk = desks()
const refused = (code) => (err) => { assert.equal(err.code, code, `${err.code}：${err.message}`); return true }
const notes = async (native) => (await native.desk.state()).apps.notes.notes
const strokes = async (native) => (await native.desk.state()).apps.paint.items

// ───────────── 参数

test('每个方法收的参数和真驱动的清单一样', () => {
  const swift = readFileSync(new URL('../../../driver/Sources/HammockDriver/Service/NativeProtocol.generated.swift', import.meta.url), 'utf8')
  for (const [method, fields] of Object.entries(FIELDS)) {
    const [, list] = new RegExp(`^ *"${method}": \\[(.*)\\],?$`, 'm').exec(swift) ?? []
    assert.notEqual(list, undefined, `真驱动没有 ${method}`)
    assert.deepEqual(Object.keys(fields).sort(), [...list.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort(), method)
  }
})

test('参数给错了当场报错，什么都不做', async (t) => {
  const native = await desk(t, ['notes'])
  for (const [method, params, code = 'INVALID_ARGUMENT'] of [
    ['lookScreen', { maxLongSide: 1600 }], ['lookScreen', { display: 'second' }], ['lookScreen', { display: 7 }, 'DISPLAY_UNAVAILABLE'], ['lookScreen', { timeoutMs: -1 }], ['lookScreen', { trail: { max: 9 } }],
    ['lookScreen', { image: { maxLongSide: 4 } }], ['lookScreen', { image: { width: 800 } }], ['lookScreen', { image: { region: [0, 0, 0, 10] } }], ['lookScreen', { image: { region: [2000, 0, 50, 50] } }, 'INVALID_PARAMS'],
    ['frontElements', { maxElements: 0 }], ['elementAt', { x: 3 }], ['elementAt', { x: '3', y: 4 }], ['locateText', {}], ['locateText', { text: '  ' }], ['locateText', { text: '蛋', x: 3 }],
    ['screenInput', {}], ['screenInput', { do: 'tap' }], ['screenInput', { do: 'click', x: 3 }], ['screenInput', { do: 'click', x: NaN, y: 3 }], ['screenInput', { do: 'click', x: 99999, y: 3 }], ['screenInput', { do: 'click', count: 4 }],
    ['screenInput', { do: 'click', button: 'back' }], ['screenInput', { do: 'click', modifiers: ['hyper'] }], ['screenInput', { do: 'click', modifiers: ['win'] }], ['screenInput', { do: 'click', expect: { x: 1, y: 1 } }], ['screenInput', { do: 'drag', path: [[1, 1]] }], ['screenInput', { do: 'drag', path: [[1, 1], [1, 5000]] }],
    ['screenInput', { do: 'scroll', x: 5, y: 5 }], ['screenInput', { do: 'up' }], ['screenInput', { do: 'key' }], ['screenInput', { do: 'key', key: '没有这个键' }], ['screenInput', { do: 'key', key: 'mute', modifiers: ['command'] }], ['screenInput', { do: 'type', text: '' }],
    ['openForward', {}], ['openForward', { url: 'file:///etc/hosts' }], ['raiseWindow', { windowId: 'abc' }], ['raiseWindow', { windowId: '999999' }, 'WINDOW_NOT_FOUND'], ['watchInput', {}],
    ['systemVolume', { set: 30 }], ['systemVolume', { set: 0.1, step: 0.1 }], ['systemVolume', { step: 5 }], ['systemVolume', { muted: 'yes' }], ['tapScreen', {}, 'UNSUPPORTED'],
  ]) await assert.rejects(native.request(method, params), refused(code), `${method} ${JSON.stringify(params)}`)
  assert.equal((await notes(native)).length, 2)
  // 没给值的键在线上就不见了，不算多给
  assert.ok((await native.request('screenInput', { do: 'move', x: 400, y: 300, expect: undefined, button: undefined })).ok)
  // fn 是认得的修饰键，只是网页里没有它
  assert.ok((await native.request('screenInput', { do: 'move', x: 400, y: 300, modifiers: ['fn'] })).ok)
})

// ───────────── 权限、锁屏

test('permissionStatus：缺哪样权限，要用它的都报 PERMISSION_DENIED', async (t) => {
  const native = await desk(t, ['notes'])
  assert.deepEqual(await native.request('permissionStatus'), { platform: 'darwin', accessibility: true, screenRecording: true })
  native.desk.deny('screen')
  assert.equal((await native.request('permissionStatus')).screenRecording, false)
  await assert.rejects(native.request('lookScreen'), refused('PERMISSION_DENIED'))
  assert.ok((await controls(native)).length > 3, '读控件不要录屏权限')
  native.desk.deny('screen', false); native.desk.deny('accessibility')
  assert.ok((await native.request('lookScreen')).seq)
  for (const [method, params] of [['frontElements'], ['elementAt', { x: 5, y: 5 }], ['screenInput', { do: 'move', x: 5, y: 5 }]]) await assert.rejects(native.request(method, params), (err) => refused('PERMISSION_DENIED')(err) && err.details.permission === 'accessibility')
})

test('锁屏：看、读、动都不行，音量还能调', async (t) => {
  const native = await desk(t, ['notes'])
  const { windowId } = (await native.request('lookScreen', { image: false })).front
  await native.desk.lock(); await pause(80)
  for (const [method, params] of [['lookScreen'], ['frontElements'], ['elementAt', { x: 5, y: 5 }], ['locateText', { text: '鸡蛋' }], ['screenInput', { do: 'click', x: 5, y: 5 }], ['screenInput', { do: 'type', text: '字' }], ['openForward', { app: '备忘录' }], ['raiseWindow', { windowId }]]) {
    await assert.rejects(native.request(method, params), refused('SESSION_LOCKED'), method)
  }
  assert.equal((await native.request('systemVolume', { set: 0.2 })).volume, 0.2)
  await native.desk.unlock(); await pause(80)
  assert.equal((await native.request('lookScreen', { image: false })).front.windowId, windowId)
})

// ───────────── lookScreen、stopScreen

test('lookScreen：图、屏、窗口、最前面是谁；画面没变就还是那一张', async (t) => {
  const native = await desk(t, ['music', 'notes'])
  const a = await native.request('lookScreen')
  assert.deepEqual(Object.keys(a).sort(), ['at', 'changed', 'cursor', 'display', 'displays', 'fresh', 'front', 'image', 'quiet', 'seq', 'trail', 'windows'])
  assert.equal(a.image.width, 1600)
  assert.ok(Math.abs(a.image.height - 1039) <= 1)
  assert.deepEqual([...Buffer.from(a.image.data, 'base64').subarray(0, 2)], [0xff, 0xd8])
  assert.deepEqual(a.display, { id: 1, x: 0, y: 0, width: 1512, height: 982, scale: 2 })
  assert.deepEqual(a.displays, [{ id: 1, x: 0, y: 0, width: 1512, height: 982, main: true, builtin: true }])
  assert.deepEqual([a.front.bundleId, a.front.name, a.front.title], ['com.apple.Notes', '备忘录', '备忘录'])
  assert.deepEqual(a.windows.map((w) => w.name), ['备忘录', '音乐'], '从前到后')
  assert.deepEqual(a.windows[0], { ...a.front, displayId: 1 })
  assert.deepEqual([a.changed, a.trail, a.cursor], [null, [], native.cursor])
  await pause(150)
  const b = await native.request('lookScreen', { image: false })
  assert.deepEqual([b.seq, b.image], [a.seq, null])
  await native.desk.evaluate(() => { for (const w of [...Desk.stack]) w.close() }); await pause(300)
  await native.desk.evaluate(() => { Desk.onDesktop = true })
  const { front } = await native.request('lookScreen', { image: false })
  assert.deepEqual([front.bundleId, front.windowId, front.title, front.width], ['com.apple.finder', null, '', 0], '只剩桌面：说清楚是访达，没有窗口')
})

test('lookScreen：等动手之后的样子，等画面停下来，说哪儿变了', async (t) => {
  const native = await desk(t, ['notes'])
  const a = await native.request('lookScreen')
  const { from } = await press(native, 'n', ['command'])
  const b = await native.request('lookScreen', { after: from, quietMs: 120, timeoutMs: 1500, since: a.seq })
  assert.ok(b.fresh && b.quiet && b.seq > a.seq && b.at >= from - 1)
  assert.ok(b.changed.share > 0.001 && b.changed.share < 0.6, `${b.changed.share}`)
  const [x, y, w, h] = b.changed.box
  assert.ok(x >= b.front.x - 20 && y >= b.front.y - 20 && x + w <= b.front.x + b.front.width + 40 && y + h <= b.front.y + b.front.height + 40, '变的都在那个窗口里')

  const t0 = Date.now()
  const c = await native.request('lookScreen', { after: t0, timeoutMs: 250, since: b.seq, image: false })
  assert.ok(Date.now() - t0 >= 200, '没有新的，等满')
  assert.ok(c.fresh, '等满了、没动过：现在就是这样')
  assert.equal((await native.request('lookScreen', { since: 99_999, image: false })).changed, null, '认不得那一张')

  await native.request('screenInput', { do: 'move', x: native.cursor.x + 220, y: native.cursor.y - 90, durationMs: 60 }); await pause(120)
  assert.equal((await native.request('lookScreen', { since: c.seq, image: false })).changed.share, 0, '只有鼠标动了，不算画面变了')
})

test('lookScreen：中间动过的样子（trail）', async (t) => {
  const native = await desk(t, ['notes'])
  const { seq } = await native.request('lookScreen')
  const t0 = Date.now()
  for (const key of ['calc', 'music', 'photos']) { await native.desk.open(key); await pause(200) }
  const b = await native.request('lookScreen', { after: t0, since: seq, quietMs: 120, timeoutMs: 1500, trail: { max: 2, maxLongSide: 640 } })
  assert.equal(b.trail.length, 2)
  for (const s of b.trail) { assert.equal(s.width, 640); assert.ok(s.seq > seq && s.seq < b.seq && s.at < b.at && s.data.length > 2000) }
  assert.ok(b.trail[0].seq < b.trail[1].seq)
})

test('lookScreen：缩小、只要一块、不进画面的应用', async (t) => {
  const native = await desk(t, ['music', 'notes'])
  const all = await native.request('lookScreen')
  const small = await native.request('lookScreen', { image: { maxLongSide: 800, quality: 0.5 } })
  assert.equal(small.image.width, 800)
  assert.ok(small.image.data.length < all.image.data.length)
  const { image } = await native.request('lookScreen', { image: { region: [100, 100, 200, 120] } })
  assert.deepEqual([image.width, image.height, image.region], [400, 240, [100, 100, 200, 120]], '按屏幕的原始像素，一点两个')
  assert.deepEqual((await native.request('lookScreen', { image: { region: [1400, 900, 300, 300] } })).image.region, [1400, 900, 112, 82], '露出屏幕的裁掉')

  const hid = await native.request('lookScreen', { excludeBundleIds: ['com.apple.Notes'] })
  assert.notEqual(hid.image.data, all.image.data)
  assert.deepEqual([hid.front.title, hid.front.hidden, hid.front.windowId], ['', true, all.front.windowId], '位置照说，标题不漏')
  assert.deepEqual(hid.windows.map((w) => [w.name, w.title, Boolean(w.hidden)]), [['备忘录', '', true], ['音乐', '音乐', false]])
  const front = await native.request('frontElements')
  assert.deepEqual([front.title, front.hidden, front.elements, front.texts], ['', true, [], []], '看不见画面的，控件也不给')
  const at = await native.request('elementAt', { x: all.front.x + 300, y: all.front.y + 200 })
  assert.deepEqual([at.element, at.hidden, at.bundleId], [null, true, 'com.apple.Notes'])
  assert.deepEqual((await native.request('locateText', { text: '鸡蛋' })).rects, [])
  await native.request('lookScreen')
  assert.ok((await controls(native)).length > 3, '下一次看没说不要它，就又有了')
})

test('stopScreen：停了再看，重新开始', async (t) => {
  const native = await desk(t, ['notes'])
  const { seq } = await native.request('lookScreen', { image: false })
  assert.deepEqual(await native.request('stopScreen'), { stopped: true })
  assert.deepEqual(await native.request('stopScreen'), { stopped: false }, '本来就没在看')
  await native.desk.open('calc'); await pause(120)
  const b = await native.request('lookScreen', { since: seq })
  assert.ok(b.seq > seq && b.front.name === '计算器' && b.image.data.length > 2000)
})

// ───────────── frontElements、elementAt、locateText

test('frontElements：控件、文字、菜单；读不完的说一声', async (t) => {
  const native = await desk(t, ['notes'])
  const a = await native.request('frontElements')
  assert.deepEqual([a.title, a.truncated, typeof a.tookMs, 'loading' in a, 'hidden' in a], ['备忘录', false, 'number', false, false])
  assert.equal(new Set(a.elements.map((e) => e.id)).size, a.elements.length)
  const add = a.elements.find((e) => e.label === '新建备忘录'), text = a.elements.find((e) => e.label === '备忘录正文')
  assert.deepEqual([add.role, add.enabled, add.bounds.length], ['AXButton', true, 4])
  assert.equal(text.role, 'AXTextArea')
  assert.match(text.value, /鸡蛋/)
  assert.ok(a.texts.length && a.texts.every((x) => x.text && x.bounds.length === 4))
  const few = await native.request('frontElements', { maxElements: 5, maxTexts: 1 })
  assert.deepEqual([few.elements.length, few.texts.length, few.truncated], [5, 1, true])
  await click(native, '新建备忘录', { button: 'right' }).catch(() => {})
  await native.request('screenInput', { do: 'click', ...middle(a.elements.find((e) => e.role === 'AXRow').bounds), button: 'right' }); await pause(80)
  assert.ok((await controls(native)).some((e) => e.role === 'AXMenuItem' && e.label === '删除'), '开着的菜单也算')
})

test('frontElements：画出来的界面里什么都没有；网页还没出来的带 loading', async (t) => {
  const native = await desk(t, ['paint'])
  const blind = await native.request('frontElements')
  assert.deepEqual([blind.title !== null, blind.elements, blind.texts], [true, [], []])
  await native.request('openForward', { url: 'https://read.example/swift' })
  assert.equal((await native.request('frontElements')).loading, true)
  await until(native, (s) => s.apps.browser.tabs.every((x) => !x.loading))
  const ready = await native.request('frontElements')
  assert.ok(!('loading' in ready))
  assert.ok(ready.texts.length > 3)
})

test('elementAt：窗口里的、程序坞、菜单栏、桌面', async (t) => {
  const native = await desk(t, ['notes'])
  const add = await called(native, '新建备忘录')
  const at = (x, y) => native.request('elementAt', { x, y })
  const here = await at(...Object.values(middle(add.bounds)))
  assert.deepEqual([here.element.role, here.element.label, here.bundleId, here.name], ['AXButton', '新建备忘录', 'com.apple.Notes', '备忘录'])
  assert.equal(here.windowId, (await native.request('lookScreen', { image: false })).front.windowId)
  const [x, y] = await native.desk.evaluate(() => { const r = document.querySelector('#dock [data-dock]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] })
  const dock = await at(x, y)
  assert.deepEqual([dock.element.role, dock.bundleId, dock.windowId], ['AXDockItem', 'com.apple.dock', null])
  assert.equal((await at(90, 12)).element.role, 'AXMenuBarItem')
  await native.desk.evaluate(() => { for (const w of [...Desk.stack]) w.close() }); await pause(300)
  const bare = await at(700, 500)
  assert.deepEqual([bare.element, bare.bundleId], [null, 'com.apple.finder'])
  await native.desk.open('paint'); await pause(120)
  assert.deepEqual([(await at(700, 500)).element, (await at(700, 500)).bundleId], [null, 'com.apple.Paintbrush'], '画出来的界面：知道是谁的，不知道是什么')
})

test('locateText：先问控件，画出来的靠认字；好几处取近的；没有就是空的', async (t) => {
  const native = await desk(t, ['notes'])
  const { front } = await native.request('lookScreen', { image: false })
  const a = await native.request('locateText', { text: '鸡蛋' })
  assert.equal(a.via, 'ax')
  const [x, y, w, h] = a.rects[0]
  assert.ok(x >= front.x && y >= front.y && x + w <= front.x + front.width && w > 20 && w < 60 && h < 40, `${a.rects[0]}`)
  assert.deepEqual({ ...await native.request('locateText', { text: '没有这几个字' }), tookMs: 0 }, { rects: [], via: null, tookMs: 0 })
  assert.deepEqual((await native.request('locateText', { text: '鸡蛋', x: front.x + front.width - 5, y: front.y + front.height - 5, radius: 20 })).rects, [], '离得远的不算')
  await native.desk.evaluate(() => { Desk.appBy('slides').data.page = 4 })
  await native.desk.open('slides'); await pause(150)
  const b = await native.request('locateText', { text: '评审' })
  assert.deepEqual([b.via, b.rects.length > 0, b.tookMs >= 40], ['ocr', true, true])
})

// ───────────── screenInput

test('screenInput：走过去、点、双击、右键', async (t) => {
  const native = await desk(t, [['finder', { path: '文稿' }]])
  const t0 = Date.now()
  const moved = await native.request('screenInput', { do: 'move', x: 300, y: 320, durationMs: 150 })
  assert.ok(Date.now() - t0 >= 130)
  assert.deepEqual([moved.ok, moved.cursor, native.cursor], [true, { x: 300, y: 320 }, { x: 300, y: 320 }])
  const folder = middle((await called(native, '报告')).bounds)
  const hit = await native.request('screenInput', { do: 'click', ...folder })
  assert.ok(hit.from >= t0 && hit.at >= hit.from && hit.at <= Date.now() + 1)
  assert.equal((await called(native, '报告')).selected, true)
  await native.request('screenInput', { do: 'click', button: 'right' }); await pause(60)
  assert.ok((await controls(native)).some((e) => e.label === '移到废纸篓'), '不给位置就在鼠标现在的地方')
  await press(native, 'escape'); await pause(60)
  await native.request('screenInput', { do: 'click', ...folder, count: 2 }); await pause(120)
  assert.deepEqual((await native.desk.state()).apps.finder.at, ['文稿/报告'])
})

test('screenInput：按住、挪、松开；一口气拖；滚动', async (t) => {
  const native = await desk(t, ['paint'])
  const [x, y] = await native.desk.evaluate(() => { const r = document.querySelector('.pt-sheet').getBoundingClientRect(); return [r.left + 80, r.top + 80] })
  await native.request('screenInput', { do: 'down', x, y })
  await native.request('screenInput', { do: 'move', x: x + 120, y: y + 40, durationMs: 60 })
  assert.equal((await strokes(native)).length, 0, '还没松开')
  await native.request('screenInput', { do: 'up' }); await pause(60)
  assert.equal((await strokes(native)).length, 1)
  await native.request('screenInput', { do: 'drag', path: [[x, y + 150], [x + 100, y + 150], [x + 100, y + 250]], durationMs: 120 }); await pause(60)
  const [, l] = await strokes(native)
  const k = await native.desk.evaluate(() => { const c = document.querySelector('.pt-sheet'); return c.width / c.getBoundingClientRect().width })
  assert.ok(l.pts.some(([px, py]) => Math.hypot(px - (80 + 100) * k, py - (80 + 150) * k) < 3), '折角一个不漏')
  assert.ok(Math.hypot(l.pts.at(-1)[0] - (80 + 100) * k, l.pts.at(-1)[1] - (80 + 250) * k) < 3)
  assert.deepEqual(native.cursor, { x: x + 100, y: y + 250 })

  await native.desk.open('browser', { url: 'https://read.example/swift' })
  await until(native, (s) => s.apps.browser.tabs.every((p) => !p.loading))
  await native.request('screenInput', { do: 'scroll', x: 700, y: 600, dy: 320 })
  const s = await until(native, (x2) => x2.apps.browser.tabs[0].scroll >= 318)
  assert.ok(Math.abs(s.apps.browser.tabs[0].scroll - 320) <= 2, `${s.apps.browser.tabs[0].scroll}`)
})

test('screenInput：按键、打字；一下一下排着来', async (t) => {
  const native = await desk(t, ['notes'])
  await press(native, 'n', ['command']); await pause(60)
  await Promise.all([type(native, '第一行\n第'), type(native, '二行😀，两盒牛奶')])
  const [note] = await notes(native)
  assert.equal(`${note.title}\n${note.body}`.replace(/\n+$/, ''), '第一行\n第二行😀，两盒牛奶')
  await press(native, 'a', ['command']); await press(native, 'delete'); await pause(40)
  assert.equal((await called(native, '备忘录正文')).value.trim(), '')
  await native.desk.open('calc'); await pause(120)
  await type(native, '1260/7='); await pause(40)
  assert.deepEqual((await native.desk.state()).apps.calc.done, ['1260÷7=180'], '没有输入框的，一个字一下按键')
})

test('screenInput 的 expect：和看到的不一样了就不点', async (t) => {
  const native = await desk(t, ['notes'])
  const add = middle((await called(native, '新建备忘录')).bounds)
  const { seq } = await native.request('lookScreen', { image: false })
  await native.request('screenInput', { do: 'click', ...add, expect: { seq } })
  assert.equal((await notes(native)).length, 3)
  const { seq: old } = await native.request('lookScreen', { image: false, after: Date.now(), timeoutMs: 100 })
  await native.desk.evaluate((x, y) => { const w = Desk.openWindow(Desk.appBy('calc'), {}); w.move?.(x - 60, y - 60) ?? Object.assign(w.el.style, { left: `${x - 60}px`, top: `${y - 60}px` }) }, add.x, add.y); await pause(250)
  await assert.rejects(native.request('screenInput', { do: 'click', ...add, expect: { seq: old } }), (err) => refused('LOOK_CHANGED')(err) && err.details.difference > 0.25)
  await assert.rejects(native.request('screenInput', { do: 'click', ...add, expect: { seq: 99_999 } }), (err) => refused('LOOK_CHANGED')(err) && err.details.difference === 1, '认不得那一张')
  assert.equal((await notes(native)).length, 3, '一下都没点')
  assert.ok((await native.request('screenInput', { do: 'key', key: 'shift', expect: { seq: old } })).ok, '按键没有落点，不给位置就不比')
})

test('screenInput 的应用名单：指针看落点是谁的窗口，键盘看最前面是谁', async (t) => {
  const native = await desk(t, ['music', 'notes'])
  const add = middle((await called(native, '新建备忘录')).bounds)
  const only = (...ids) => ({ onlyBundleIds: ids })
  await assert.rejects(native.request('screenInput', { do: 'click', ...add, ...only('com.apple.Music') }), (err) => refused('APP_NOT_ALLOWED')(err) && err.details.bundleId === 'com.apple.Notes')
  await assert.rejects(native.request('screenInput', { do: 'type', text: '字', ...only('com.apple.Music') }), refused('APP_NOT_ALLOWED'))
  await assert.rejects(native.request('screenInput', { do: 'drag', path: [[add.x, add.y], [700, 975]], ...only('com.apple.Notes') }), refused('APP_NOT_ALLOWED'), '拖到别人那儿也不行')
  assert.equal((await notes(native)).length, 2)
  await native.request('screenInput', { do: 'click', ...add, ...only('com.apple.Notes') })
  assert.equal((await notes(native)).length, 3)
  assert.ok((await native.request('screenInput', { do: 'key', key: 'volumeup', ...only() })).ok, '媒体键不归最前面的应用管')
})

test('screenInput：用户按着鼠标键、正在输密码时让开', async (t) => {
  const native = await desk(t, ['notes'])
  native.desk.userHolds()
  await assert.rejects(native.request('screenInput', { do: 'click', x: 500, y: 500 }), refused('INPUT_BUSY'))
  native.desk.userHolds(false)
  await native.desk.evaluate(() => { const i = document.body.appendChild(Object.assign(document.createElement('input'), { type: 'password' })); i.focus() })
  await assert.rejects(type(native, '字'), refused('SECURE_INPUT'))
  await assert.rejects(press(native, 'a'), refused('SECURE_INPUT'))
  assert.ok((await press(native, 'mute')).ok)
  assert.ok((await native.request('screenInput', { do: 'click', x: 500, y: 500 })).ok)
})

// ───────────── 打开、提到前面、音量

test('openForward：中文名、英文名、标识都认；找不到给几个像的', async (t) => {
  const native = await desk(t)
  const a = await native.request('openForward', { app: '备忘录' })
  assert.deepEqual([a.bundleId, a.name, a.launched, a.front, typeof a.pid], ['com.apple.Notes', '备忘录', true, true, 'number'])
  assert.equal((await native.request('openForward', { app: 'calculator' })).name, '计算器')
  assert.deepEqual(await native.request('openForward', { app: 'com.apple.Notes' }), { ...a, launched: false })
  await assert.rejects(native.request('openForward', { app: '备忘簿' }), (err) => refused('APP_NOT_FOUND')(err) && err.details.candidates.some((c) => c.name === '备忘录' && c.bundleId === 'com.apple.Notes'))
  await assert.rejects(native.request('openForward', { app: '音乐', onlyBundleIds: ['com.apple.Notes'] }), (err) => refused('APP_NOT_ALLOWED')(err) && err.details.bundleId === 'com.apple.Music')
  assert.ok(!(await native.desk.state()).running.includes('music'), '不许打开的，什么都不做')
  const web = await native.request('openForward', { url: 'https://weather.example/' })
  assert.equal(web.front, true)
  assert.equal((await until(native, (s) => s.apps.browser.url === 'https://weather.example/')).apps.browser.url, 'https://weather.example/')
})

test('raiseWindow：后面的、最小化的都拿到前面', async (t) => {
  const native = await desk(t, ['music', 'notes'])
  const [, music] = (await native.request('lookScreen', { image: false })).windows
  assert.deepEqual(await native.request('raiseWindow', { windowId: music.windowId }), { ok: true, front: true })
  assert.equal((await native.request('lookScreen', { image: false })).front.windowId, music.windowId)
  await press(native, 'm', ['command']); await pause(400)
  const { front } = await native.request('lookScreen', { image: false })
  assert.deepEqual([front.name, front.windowId], ['音乐', null], '收起来了，应用还在最前面，只是没有窗口')
  await native.request('raiseWindow', { windowId: music.windowId }); await pause(300)
  assert.equal((await native.request('lookScreen', { image: false })).front.windowId, music.windowId)
})

test('systemVolume：只读、设到多少、加减、静音', async (t) => {
  const native = await desk(t, [], { sys: { volume: 45 } })
  const ask = (p = {}) => native.request('systemVolume', p)
  assert.deepEqual(await ask(), { volume: 0.45, muted: false })
  assert.deepEqual(await ask({ set: 0.3 }), { volume: 0.3, muted: false })
  assert.deepEqual(await ask({ muted: true }), { volume: 0.3, muted: true })
  assert.deepEqual(await ask(), { volume: 0.3, muted: true }, '只读的不改')
  assert.deepEqual(await ask({ step: 0.1 }), { volume: 0.4, muted: false }, '加减顺带取消静音')
  assert.deepEqual(await ask({ step: 1 }), { volume: 1, muted: false }, '不会超过顶')
  assert.equal((await native.desk.state()).sys.volume, 100)
})

// ───────────── 用户动了、叫停

test('watchInput：用户自己动了才报；我们自己的不算，晃一点点不算', async (t) => {
  const native = await desk(t, ['notes'])
  const heard = []
  t.after(native.onEvent((e) => { if (e.event === 'user.input') heard.push(e) }))
  await native.desk.userClicks(700, 500)
  assert.equal(heard.length, 0, '没说要听')
  assert.deepEqual(await native.request('watchInput', { on: true }), { on: true })
  await native.request('screenInput', { do: 'click', x: 700, y: 500 }); await type(native, '字')
  await native.desk.userMoves({ dx: 12, dy: 4 })
  assert.deepEqual(heard, [])
  for (const act of [() => native.desk.userMoves({ dx: 80, dy: 20 }), () => native.desk.userClicks(700, 500), () => native.desk.userTypes(), () => native.desk.userScrolls()]) { await pause(420); await act() }
  assert.deepEqual(heard.map((e) => e.kind), ['move', 'click', 'key', 'scroll'])
  assert.ok(heard.every((e) => e.type === 'event' && Math.abs(Date.now() - e.at) < 5000 && Object.keys(e).length === 4), '不说按了哪个键')
  native.desk.userTypes(); native.desk.userTypes()
  assert.equal(heard.length, 4, '200 毫秒最多一条')
  await native.request('watchInput', { on: false }); await pause(220)
  native.desk.userTypes()
  assert.equal(heard.length, 4)
})

test('停：走到一半的拖动回到按下的地方松开，排着的不做', async (t) => {
  const native = await desk(t, ['paint'])
  const [x, y] = await native.desk.evaluate(() => { const r = document.querySelector('.pt-sheet').getBoundingClientRect(); return [r.left + 80, r.top + 80] })
  const drag = native.request('screenInput', { do: 'drag', path: [[x, y], [x + 400, y]], durationMs: 3000 }), queued = native.request('screenInput', { do: 'click', x: x + 50, y: y + 200 })
  const both = Promise.allSettled([drag, queued])
  await pause(250)
  const out = await native.stop()
  assert.deepEqual([out.connected, out.released, out.inputQuiet, out.cancelled.length], [true, [{ kind: 'mouse', button: 'left' }], true, 2])
  assert.deepEqual((await both).map((r) => r.reason?.code), ['NATIVE_STOPPED', 'NATIVE_STOPPED'])
  assert.deepEqual(native.cursor, { x, y })
  assert.ok((await native.request('screenInput', { do: 'click', x: x + 50, y: y + 200 })).ok, '停过之后还能接着用')

  const heard = []
  t.after(native.onEvent((e) => heard.push(e)))
  await native.desk.doubleEsc()
  assert.deepEqual(heard.map((e) => [e.event, e.source]), [['stop', 'esc']])
  const abort = new AbortController()
  const slow = native.request('screenInput', { do: 'move', x: 100, y: 100, durationMs: 3000 }, { signal: abort.signal })
  setTimeout(() => abort.abort(), 60)
  await assert.rejects(slow, refused('NATIVE_CANCELLED'))
  await assert.rejects(native.request('lookScreen', { after: Date.now() + 60_000, timeoutMs: 5000 }, { timeoutMs: 120 }), refused('NATIVE_TIMEOUT'))
})

// ───────────── 给主机用的入口

test('native-module：按 HAMMOCK_SCREEN_DESK 摆好一块桌面', { timeout: 60_000 }, async (t) => {
  const { createNative } = await import('../native-module.mjs')
  const old = process.env.HAMMOCK_SCREEN_DESK
  t.after(() => { if (old === undefined) delete process.env.HAMMOCK_SCREEN_DESK; else process.env.HAMMOCK_SCREEN_DESK = old })
  process.env.HAMMOCK_SCREEN_DESK = '{"open":'
  await assert.rejects(createNative(), /HAMMOCK_SCREEN_DESK 不是 JSON/)
  process.env.HAMMOCK_SCREEN_DESK = JSON.stringify({ now: '2026-12-23T10:08', sys: { volume: 12 }, open: ['notes', ['browser', { url: 'https://shop.example/' }]] })
  const native = await createNative()
  t.after(() => native.close())
  assert.ok(native instanceof FakeNative && ['screen', 'stop', 'esc-stop'].every((f) => native.supports(f)))
  const s = await until(native, (x) => x.apps.browser.url === 'https://shop.example/')
  assert.deepEqual([s.sys.volume, s.apps.browser.url, new Date(s.now).getHours()], [12, 'https://shop.example/', 10])
  assert.equal((await native.request('lookScreen')).windows.length, 2)
})
