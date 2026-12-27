// 整块屏那一组方法，从套接字一路跑通：真的二进制 + 宿主真正的客户端 + 合成的桌面（ScreenSynthetic.swift）。
// 不碰屏幕、键鼠和音量，不需要任何权限：画面是画出来的，键鼠事件只写进一个临时文件。
//
//   swift build -c release --package-path driver --scratch-path <目录> -Xswiftc -DHAMMOCK_SCREEN_TEST_PATTERN
//   node driver/tests/screen_e2e.mjs <目录>/release/hammock-driver
//
// 套接字和锁在自己的临时目录里，正在用的驱动碰不着。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { NativeHelperClient } from '../../host/native/native-helper.mjs'
import { check as checkScreen, ITEMS } from '../tools/screen-check.mjs'

const refuse = (why) => { console.error(why); process.exit(2) }
if (!process.argv[2]) refuse('用法：node driver/tests/screen_e2e.mjs <编进了合成桌面的二进制>')
const helperPath = await realpath(process.argv[2])
const binary = await readFile(helperPath)
if (!binary.includes('HAMMOCK_SCREEN_SYNTHETIC')) refuse('这一份没编进合成桌面，跑起来碰的是真的屏幕和键鼠。编的时候加 -Xswiftc -DHAMMOCK_SCREEN_TEST_PATTERN')
const key = createHash('sha256').update(binary).digest('hex')
const directory = await mkdtemp('/tmp/hammock-test-')
const scratch = await mkdtemp(join(tmpdir(), 'hammock-screen-e2e-'))
const log = join(scratch, 'events.jsonl')
const daemon = spawn(helperPath, ['--serve', '--runtime-key', key, '--runtime-directory', directory, '--startup-timeout-ms', '15000'],
  { env: { ...process.env, HAMMOCK_SCREEN_SYNTHETIC: log }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise((ok, no) => { daemon.stdout.once('data', ok); daemon.once('exit', (c) => no(new Error(`守护进程退出 ${c}`))) })

const client = new NativeHelperClient({ helperPath, runtimeDirectory: directory })
const written = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const events = async () => (await written()).filter((e) => e.type !== undefined)
/** 点中了哪几盏灯（合成桌面聊天窗口底下那一片，见 ScreenSynthetic.swift）。 */
const lampsHit = async () => (await written()).filter((e) => e.lamp !== undefined)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ms = (n) => `${n.toFixed(1)} ms`
const timed = async (method, params, options) => { const t = performance.now(); const r = await client.request(method, params, options); return [r, performance.now() - t] }
const fails = async (promise, code) => { try { await promise } catch (e) { assert.equal(e.code, code); return e } assert.fail(`该报 ${code}`) }
const spread = (xs) => { const s = [...xs].sort((a, b) => a - b); return `中位 ${ms(s[s.length >> 1])}，最慢 ${ms(s.at(-1))}（${s.length} 次）` }
const checks = []
const check = (name, detail = '') => { checks.push(name); console.log(`✔ ${name}${detail ? `：${detail}` : ''}`) }

try {
  // 还没看过第一眼就来读控件：名单自己带上。
  const early = await client.request('frontElements', { excludeBundleIds: ['com.example.notes'] })
  assert.deepEqual([early.hidden, early.title, early.windowId, early.elements, early.texts], [true, '', '101', [], []])
  check('第一眼之前读控件，自己带的名单管用')

  const [first, opened] = await timed('lookScreen', {})
  assert.ok(client.supports('screen'))
  assert.equal(first.display.width, 1728); assert.equal(first.front.bundleId, 'com.example.notes')
  assert.equal(first.image.width, 1600); assert.ok(Buffer.from(first.image.data, 'base64').subarray(0, 2).equals(Buffer.from([0xff, 0xd8])))
  check('第一眼（开流 + 第一帧）', ms(opened))

  await sleep(300)
  const looks = []; for (let i = 0; i < 40; i++) looks.push((await timed('lookScreen', {}))[1])
  check('不等画面，1600 长边 q0.6，整个调用', spread(looks))
  const bare = []; for (let i = 0; i < 40; i++) bare.push((await timed('lookScreen', { image: false }))[1])
  check('不带图', spread(bare))
  const near = []; for (let i = 0; i < 20; i++) near.push((await timed('lookScreen', { image: { region: [190, 630, 500, 330], maxLongSide: 1600, quality: 0.75 } }))[1])
  check('凑近看一块 500×330 点', spread(near))

  const before = await client.request('lookScreen', { image: false })
  const t = performance.now()
  const click = await client.request('screenInput', { do: 'click', x: 260, y: 720, expect: { seq: before.seq } })
  const tClick = performance.now() - t
  assert.ok(click.ok && click.from <= click.at)
  const after = await client.request('lookScreen', { after: click.from, quietMs: 150, timeoutMs: 2000, since: before.seq, trail: { max: 3 } })
  assert.ok(after.fresh && after.quiet && after.seq > before.seq && after.changed.share > 0 && after.trail.length > 0)
  const [x, y, w, h] = after.changed.box
  assert.ok(x <= 201 && y <= 701 && x + w >= 319 && y + h >= 738, `变了的那一块不对：${after.changed.box}`)
  check('点按钮 → 等画面停 → 看到变了哪儿', `点击 ${ms(tClick)}，box ${after.changed.box}，中间 ${after.trail.length} 张小图`)
  const log1 = await events()
  assert.deepEqual(log1.map((e) => e.type), [5, 1, 2])
  check('发出的事件', `移动、按下、松开；间隔 ${ms(log1[1].at - log1[0].at)}、${ms(log1[2].at - log1[1].at)}`)

  const changed = await fails(client.request('screenInput', { do: 'click', x: 260, y: 720, expect: { seq: before.seq } }), 'LOOK_CHANGED')
  await fails(client.request('screenInput', { do: 'click', x: 260, y: 720, expect: { seq: 99999 } }), 'LOOK_CHANGED')
  assert.equal((await events()).length, 3)
  check('落点变了、编号认不得：不发事件', changed.message)
  await fails(client.request('screenInput', { do: 'click', x: 1200, y: 300, onlyBundleIds: ['com.example.notes'] }), 'APP_NOT_ALLOWED')
  await fails(client.request('lookScreen', { image: { region: [5000, 5000, 10, 10] } }), 'INVALID_PARAMS')

  // 最前面窗口的控件和文字。
  const reads = []; let front; for (let i = 0; i < 20; i++) { const [r, t] = await timed('frontElements', {}); front = r; reads.push(t) }
  assert.equal(front.windowId, '101'); assert.equal(front.title, '采购清单'); assert.equal(front.truncated, false); assert.equal(front.loading, undefined)
  assert.deepEqual(front.elements.map((e) => [e.id, e.role, e.label]), [['1', 'AXTextField', '写点什么'], ['2', 'AXButton', '已保存']])
  assert.deepEqual(front.elements[1].bounds, [200, 700, 120, 40]); assert.equal(front.texts.length, 13)
  check('最前面窗口的控件和文字', `${front.elements.length} 个控件、${front.texts.length} 段字，${spread(reads)}`)
  const [spot, tSpot] = await timed('elementAt', { x: 210, y: 710 })
  assert.equal(spot.element.label, '已保存'); assert.equal(spot.bundleId, 'com.example.notes'); assert.equal(spot.windowId, '101')
  assert.equal((await client.request('elementAt', { x: 1200, y: 300 })).name, '聊天')
  check('一点上的控件', ms(tSpot))

  // 几个字在哪儿：备忘录问得到控件；聊天那个窗口什么控件都不给，只能认字。
  const asked = []; let place; for (let i = 0; i < 20; i++) { const [r, t] = await timed('locateText', { text: '设计组', x: 360, y: 300 }); place = r; asked.push(t) }
  assert.equal(place.via, 'ax'); assert.equal(place.rects.length, 1); assert.ok(Math.abs(place.rects[0][1] - 262) <= 1, JSON.stringify(place.rects))
  check('几个字的位置，问控件', `${place.rects[0]}，${spread(asked)}`)
  const cold = performance.now(); let seen; let tries = 0
  do { seen = await client.request('locateText', { text: '预算表', x: 1250, y: 300, timeoutMs: 5000 }); tries++ } while (seen.via === null && performance.now() - cold < 60_000)
  console.log(`  头一回认字等了 ${ms(performance.now() - cold)}（${tries} 次）`)
  assert.equal(seen.via, 'ocr'); assert.equal(seen.rects.length, 1)
  const [rx, ry, rw, rh] = seen.rects[0]
  assert.ok(Math.abs(rx - 1188) < 8 && Math.abs(rw - 42) < 10 && ry > 268 && ry + rh < 300, JSON.stringify(seen.rects))
  const read = []; for (let i = 0; i < 15; i++) read.push((await timed('locateText', { text: '预算表', x: 1250, y: 300, timeoutMs: 1000 }))[1])
  check('几个字的位置，在画面里认（360×360 点）', `${seen.rects[0]}，${spread(read)}`)
  const both = performance.now()
  const slow = client.request('locateText', { text: 'Chengdu', x: 1250, y: 330, timeoutMs: 1000 })
  const during = []; for (let i = 0; i < 10; i++) during.push((await timed('lookScreen', {}))[1])
  check('正认着字，再看一眼', `${spread(during)}；那一次认字 ${ms((await slow, performance.now() - both))}`)
  assert.deepEqual((await client.request('locateText', { text: '根本没有这几个字', x: 1250, y: 300, timeoutMs: 1000 })).rects, [])
  const hurried = await client.request('locateText', { text: '预算表', x: 1250, y: 300, timeoutMs: 20 })
  assert.deepEqual([hurried.rects, hurried.via], [[], null])
  check('找不到、来不及：回空的', `20 毫秒的限，${hurried.tookMs} 毫秒回`)

  // 打开应用、提窗口。
  const [chat, tOpen] = await timed('openForward', { app: 'chat' })
  assert.deepEqual([chat.bundleId, chat.name, chat.launched, chat.front], ['com.example.chat', '聊天', false, true])
  assert.equal((await client.request('lookScreen', { image: false })).front.windowId, '102')
  assert.deepEqual(await client.request('raiseWindow', { windowId: '101' }), { ok: true, front: true })
  await fails(client.request('openForward', { app: '聊天', onlyBundleIds: ['com.example.notes'] }), 'APP_NOT_ALLOWED')
  const missing = await fails(client.request('openForward', { app: '聊天室' }), 'APP_NOT_FOUND')
  assert.deepEqual(missing.details.candidates, [{ name: '聊天', bundleId: 'com.example.chat' }])
  await fails(client.request('raiseWindow', { windowId: '999' }), 'WINDOW_NOT_FOUND')
  await fails(client.request('openForward', { url: 'file:///etc/hosts' }), 'INVALID_ARGUMENT')
  check('打开应用、提窗口、认不出时给像的', ms(tOpen))

  // 不进画面的应用：画面里没有，标题、控件都不给，字也找不着。
  const veiled = await client.request('lookScreen', { image: false, excludeBundleIds: ['com.example.notes', 'com.example.chat'] })
  assert.deepEqual([veiled.front.windowId, veiled.front.title, veiled.front.hidden], ['101', '', true])
  assert.ok(veiled.windows.every((w) => w.title === '' && w.hidden))
  const nothing = await client.request('frontElements', {})
  assert.deepEqual([nothing.hidden, nothing.title, nothing.elements, nothing.texts], [true, '', [], []])
  const under = await client.request('elementAt', { x: 210, y: 710 })
  assert.deepEqual([under.element, under.hidden, under.bundleId], [null, true, 'com.example.notes'])
  assert.deepEqual((await client.request('locateText', { text: '设计组', x: 360, y: 300, timeoutMs: 1000 })).rects, [])
  assert.deepEqual((await client.request('locateText', { text: '预算表', x: 1250, y: 300, timeoutMs: 1000 })).rects, [])
  assert.deepEqual(await client.request('stopScreen', {}), { stopped: true })
  assert.equal((await client.request('lookScreen', { image: false })).front.title, '采购清单')
  check('不许看的应用：标题、控件、字都不漏')

  // 音量和媒体键。
  assert.deepEqual(await client.request('systemVolume', {}), { volume: 0.5, muted: true })
  assert.deepEqual(await client.request('systemVolume', { step: 0.1 }), { volume: 0.625, muted: false })
  assert.deepEqual(await client.request('systemVolume', { muted: true }), { volume: 0.625, muted: true })
  const [, tVolume] = await timed('systemVolume', { set: 0.5 })
  await fails(client.request('systemVolume', { set: 30 }), 'INVALID_ARGUMENT')
  await client.request('screenInput', { do: 'key', key: 'playpause', onlyBundleIds: [] })
  assert.deepEqual((await events()).slice(-2).map((e) => e.media), [0x100a00, 0x100b00])
  check('音量、媒体键（都是假的）', ms(tVolume))

  // 整屏的字：头一次认全，没变就拿现成的，变了只补一点。
  assert.ok(['screen-text', 'screen-shapes', 'screen-like', 'screen-reflex'].every((name) => client.supports(name)))
  const [page, tRead] = await timed('screenText', { timeoutMs: 5000 })
  assert.ok(page.complete && page.lines.length >= 24, `只认出 ${page.lines.length} 行`)
  const said = page.lines.find((line) => line.text.includes('Pick up the package'))
  assert.ok(said && Math.abs(said.bounds[0] - 200) < 40 && said.confidence > 0.3)
  const still = []; for (let i = 0; i < 20; i++) { const [again, took] = await timed('screenText', {}); assert.ok(again.complete && again.lines.length === page.lines.length); still.push(took) }
  await client.request('screenInput', { do: 'click', x: 260, y: 720 })
  await sleep(700)
  const [part, tPart] = await timed('screenText', { timeoutMs: 5000 })
  assert.ok(part.complete && part.lines.length >= page.lines.length - 1)
  check('整屏认字', `头一次 ${ms(tRead)} ${page.lines.length} 行；没变再要 ${spread(still)}；点了按钮之后 ${ms(tPart)}`)

  // 按钮有底色，是一个框；灯是小图形。
  const shape = []; for (let i = 0; i < 20; i++) shape.push((await timed('shapesAt', { x: 262, y: 722, radius: 30 }))[1])
  const save = (await client.request('shapesAt', { x: 262, y: 722, radius: 30 })).shapes.find((s) => s.kind === 'box')
  assert.ok(save && [200, 700, 120, 40].every((v, i) => Math.abs(save.bounds[i] - v) <= 1), `按钮的框不对：${JSON.stringify(save)}`)
  check('一点附近的图形', spread(shape))

  // 照样子找：亮着的那盏认准过一次，换了一盏、大小也变了，不用再问就找得到。
  await client.request('screenInput', { do: 'click', x: 1116, y: 713 })
  await sleep(250)
  const lamps = await client.request('lookScreen', {})
  const [lit, tLearn] = await timed('findLike', { sample: { seq: lamps.seq, rect: [1478, 693, 48, 48] } })
  const middle = ({ bounds: [x, y, w, h] }) => [x + w / 2, y + h / 2]
  assert.equal(lit.found.length, 1); assert.deepEqual(middle(lit.found[0]).map(Math.round), [1502, 717])
  const finds = [], offs = []
  for (let i = 0; i < 12; i++) {
    const [now, took] = await timed('findLike', { sample: { id: lit.sample }, region: [1080, 680, 520, 120] })
    assert.equal(now.found.length, 1, `第 ${i + 1} 回找到 ${now.found.length} 个`)
    finds.push(took)
    const [x, y] = middle(now.found[0])
    await client.request('screenInput', { do: 'click', x, y })
    await sleep(330)
  }
  const struck = await lampsHit()
  assert.equal(struck.length, 12); assert.equal(new Set(struck.map((s) => s.lamp)).size, 12)
  const whole = []; for (let i = 0; i < 10; i++) whole.push((await timed('findLike', { sample: { id: lit.sample } }))[1])
  assert.equal((await fails(client.request('findLike', { sample: { id: 's999' } }), 'LOOK_CHANGED')).details?.what ?? 'id', 'id')
  await fails(client.request('findLike', { sample: { seq: lamps.seq, rect: [20, 900, 30, 30] } }), 'INVALID_ARGUMENT')
  check('照样子找', `学 ${ms(tLearn)}；窗口里找 ${spread(finds)}；整块屏 ${spread(whole)}；十二盏灯都点中`)

  // 本机自己盯着：亮一盏点一盏，不用再问。
  const pressLamps = async (params, options) => {
    await client.request('screenInput', { do: 'click', x: 1116, y: 713 })
    await sleep(250)
    const { seq } = await client.request('lookScreen', {}), before = (await lampsHit()).length, told = []
    const off = client.onEvent((e) => { if (e.event === 'reflex.did') told.push(e) })
    try {
      const reply = await client.request('reflex', { sample: { seq, rect: [1478, 693, 48, 48] }, windowId: '102', ...params }, options)
      return { ...reply, told, hits: (await lampsHit()).slice(before) }
    } finally { off() }
  }
  const run = await pressLamps({ same: 99, max: 120 }, { timeoutMs: 60_000 })
  assert.deepEqual([run.ended, run.done.length, run.hits.length, run.told.length], ['max', 120, 120, 120])
  assert.ok(run.hits.every((hit) => hit.off <= 1), `点偏了：${Math.max(...run.hits.map((hit) => hit.off))}`)
  assert.deepEqual(run.told.map(({ x, y, at }) => [x, y, at]), run.done.map(({ x, y, at }) => [x, y, at]))
  const pace = 119 * 60_000 / (run.done.at(-1).at - run.done[0].at)
  check('盯着点', `一分钟 ${Math.round(pace)} 盏，离正中间最远 ${Math.max(...run.hits.map((hit) => hit.off)).toFixed(1)} 点；看见到按下 ${spread(run.done.slice(1).map((d) => d.at - d.seenAt))}；亮起来到按下 ${spread(run.hits.slice(1).map((hit) => hit.waited))}`)
  const once = await pressLamps({})
  assert.deepEqual([once.ended, once.done.length], ['again', 15]) // 十五盏各点一次，轮回来的那一盏不再点
  assert.equal(once.left.length, 1)
  assert.equal((await pressLamps({ windowId: '101' })).ended, 'window')
  // 正盯着，再看一眼不耽误；叫停马上停。
  const chasing = pressLamps({ same: 99 }).catch((e) => e.code)
  await sleep(1000)
  const beside = []; for (let i = 0; i < 20; i++) beside.push((await timed('lookScreen', {}))[1])
  const halt = await client.stop()
  assert.equal(await chasing, 'NATIVE_STOPPED'); assert.ok(halt.inputQuiet)
  const quiet = (await lampsHit()).length; await sleep(200); assert.equal((await lampsHit()).length, quiet)
  check('点够次数、换了窗口、叫停，都停得下来', `盯着的时候再看一眼 ${spread(beside)}；叫停来回 ${ms(halt.roundTripMs)}`)

  await client.request('screenInput', { do: 'click', x: 950, y: 780 }) // 把备忘录点回最前面
  const { seq: mine } = await client.request('lookScreen', {})
  assert.equal((await client.request('reflex', { sample: { seq: mine, rect: [200, 700, 120, 40] }, windowId: '101' })).ended, 'user')
  check('盯着的时候用户动了键鼠，马上让开')

  // 真机上用的那个核对脚本，能在这里跑的几项先跑一遍。
  assert.equal(await checkScreen(client, ITEMS.filter((item) => ['look', 'front', 'mouse', 'stop', 'volume', 'sound'].includes(item.id)), { say: (line) => console.log(`    ${line}`) }), 0)
  check('核对脚本自己跑得通')

  // 用户自己动了一下。
  const heard = [], off = client.onEvent((e) => { if (e.event === 'user.input') heard.push(e) })
  assert.deepEqual(await client.request('watchInput', { on: true }), { on: true })
  await sleep(400)
  assert.deepEqual(await client.request('watchInput', { on: false }), { on: false })
  off()
  assert.equal(heard.length, 1); assert.equal(heard[0].kind, 'click'); assert.ok(Math.abs(heard[0].at - Date.now()) < 2000)
  assert.deepEqual(Object.keys(heard[0]).filter((k) => k !== 'receivedAt').sort(), ['at', 'event', 'kind', 'type'])
  check('用户动了键鼠，推一条事件')

  // 一次长长的等，不耽误别的。
  const waiting = client.request('lookScreen', { image: false, after: Date.now() + 60_000, timeoutMs: 20_000 }).catch((e) => e.code)
  const busy = []; for (let i = 0; i < 20; i++) busy.push((await timed('lookScreen', {}))[1])
  check('另一次看正等着时，再看一眼', spread(busy))

  // 走到一半叫停：拖回按下点再松开。
  const dragging = client.request('screenInput', { do: 'drag', path: [[300, 300], [900, 500]], durationMs: 3000 }).catch((e) => e.code)
  await sleep(300)
  const stop = await client.stop()
  assert.equal(await dragging, 'NATIVE_STOPPED'); assert.equal(await waiting, 'NATIVE_STOPPED')
  assert.equal(stop.cancelled.length, 2); assert.ok(stop.inputQuiet)
  const tail = (await events()).slice(-2)
  assert.deepEqual(tail.map((e) => [e.type, e.x, e.y]), [[6, 300, 300], [2, 300, 300]])
  check('带外停止打断拖动和等待', `来回 ${ms(stop.roundTripMs)}，拖回按下点再松开`)

  // 取消：键鼠等它说停住了。
  const abort = new AbortController()
  const moving = client.request('screenInput', { do: 'move', x: 100, y: 100, durationMs: 5000 }, { signal: abort.signal }).catch((e) => e.code)
  await sleep(100); const c = performance.now(); abort.abort()
  assert.equal(await moving, 'NATIVE_CANCELLED')
  check('取消一次移动', `${ms(performance.now() - c)} 之后回话`)

  const text = '你好，Hammock 👋\n第二行'
  await client.request('screenInput', { do: 'type', text })
  const typed = (await events()).filter((e) => e.type === 10).map((e) => e.code === 36 ? '\n' : e.text).join('')
  assert.equal(typed, text)
  check('打字原样发出')

  // 按住不放，然后断线：要松开。
  await client.request('screenInput', { do: 'down', x: 400, y: 400 })
  await client.request('screenInput', { do: 'move', x: 500, y: 450 })
  client.socket.destroy(); await sleep(400)
  assert.deepEqual((await events()).slice(-1).map((e) => [e.type, e.x, e.y]), [[2, 400, 400]])
  check('断线时松开按着的鼠标键')
  console.log(`\n${checks.length} 项全过`)
} finally {
  client.disposed = true; client.socket?.destroy()
  if (daemon.exitCode === null) { daemon.kill('SIGTERM'); await new Promise((r) => { daemon.once('exit', r); setTimeout(r, 3000).unref() }) }
  for (const mine of [directory, scratch]) await rm(mine, { recursive: true, force: true })
}
