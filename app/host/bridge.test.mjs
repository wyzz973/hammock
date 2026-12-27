import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { connectLauncher, hiddenFrom } from '../../host/app/launcher.mjs'
import { NativeShellPort } from '../../host/shell/native-shell.mjs'
import { PREFIX, createBridge } from './bridge.mjs'

/** 启动器和主机之间的线：怎么送（bridge.mjs）和说什么（host/app/launcher.mjs）接在一起测，外壳端口的代码是真的。 */

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const until = async (ok, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await ok(); if (v) return v; await new Promise((r) => setTimeout(r, 15)) } return ok() }

/**
 * 假外壳：把收到的每一行原样写进文件；capsule 照真的那样回一条。目录由起它的人收，只登记一步收尾：先停进程，等它退了再删目录。
 * 分成两步、先登记删目录的话，它还在写就删不掉；收尾有一步抛错，Node 不再跑后面的，外壳就没人停，测试进程也退不了。
 */
async function fakeShell() {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-app-bridge-'))
  const script = join(dir, 'shell.mjs')
  await writeFile(script, `import { appendFileSync } from 'node:fs'
process.stdin.on('data', (d) => { appendFileSync(${JSON.stringify(join(dir, 'got'))}, d); for (const l of String(d).split('\\n')) if (l.includes('"capsule"')) console.log(l) })
process.stdin.on('end', () => process.exit(0))
console.log(JSON.stringify({ type: 'hello', pid: process.pid, windowIds: [] }))
for (const line of JSON.parse(process.argv[2] ?? '[]')) console.log(JSON.stringify(line))\n`)
  const got = async () => (await readFile(join(dir, 'got'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l))
  return { dir, script, got }
}

/** 桥，和它报出去的。 */
function bridge() {
  const input = new PassThrough(), reports = [], quits = []
  const write = (line) => { assert.ok(line.startsWith(PREFIX) && line.endsWith('\n')); reports.push(JSON.parse(line.slice(PREFIX.length))) }
  const launcher = createBridge({ input, write, quit: (why) => quits.push(why) })
  return { launcher, input, reports, quits, say: (msg) => input.write(JSON.stringify(msg) + '\n') }
}

/** says：外壳起来以后说的话。 */
async function setup(t, { says = [], ...options } = {}) {
  const shell = await fakeShell()
  const b = bridge()
  const port = connectLauncher(new NativeShellPort({ shellPath: process.execPath, args: [shell.script, JSON.stringify(says)], onLog: () => {} }), b.launcher, { voiceDeadlineMs: 200, ...options })
  t.after(async () => {
    try { await port.stop({ timeoutMs: 200 }); await until(() => !port.alive) } finally { await rm(shell.dir, { recursive: true, force: true }) }
  })
  return { ...shell, ...b, port, fromShell: [] }
}

test('对话的状态变了就报给启动器，一样的不重复报，也不多带别的东西', async (t) => {
  const s = await setup(t)
  s.port.start()
  s.port.send({ type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'on' })
  s.port.send({ type: 'voice', available: true, state: 'live', muted: false, gated: true, screen: 'on' })
  s.port.send({ type: 'voice_text', role: 'user', text: '用户说的话' })
  s.port.send({ type: 'voice', available: true, state: 'ended', reason: 'mic_denied' })
  assert.deepEqual(s.reports, [
    { type: 'voice', available: true, state: 'live', muted: false },
    { type: 'voice', available: true, state: 'ended', muted: false, reason: 'mic_denied' },
  ])
  await until(async () => (await s.got()).length === 4)
  assert.equal((await s.got()).length, 4, '该给外壳的一条不少')
})

test('对话为什么断的：带上前台给的代号，原来的 reason 照旧；给人看的那句话不带', async (t) => {
  const s = await setup(t)
  s.port.start()
  for (const code of ['mic_denied', 'ear_missing', 'ear_unsupported']) {
    s.port.send({ type: 'voice', available: true, state: 'ended', reason: 'error', error: { code, message: '说给他听的' }, screen: 'unavailable', local: true })
  }
  assert.deepEqual(s.reports, ['mic_denied', 'ear_missing', 'ear_unsupported'].map((code) => ({ type: 'voice', available: true, state: 'ended', muted: false, reason: 'error', code })))
})

test('他自己选了不听：外壳一起就说，不当成没接上', async (t) => {
  const s = await setup(t, { deaf: true })
  s.port.start()
  assert.deepEqual(s.reports, [{ type: 'voice', available: false, state: 'off', muted: false, reason: 'disabled' }])
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(s.reports.length, 1, '过了该有对话的时候也不再报')
})

test('做完了一件事告诉启动器，外壳照样收到', async (t) => {
  const s = await setup(t, { deaf: true })
  s.port.start()
  s.port.send({ type: 'done', summary: '用户的事' })
  assert.deepEqual(s.reports.slice(1), [{ type: 'done' }], '做的是什么不说')
  await until(async () => (await s.got()).length === 1)
  assert.deepEqual((await s.got()).map((m) => m.summary), ['用户的事'])
})

test('卡片上的“打开设置”开启动器的窗口，不交给会话；“打开系统设置”还归会话', async (t) => {
  const s = await setup(t, { says: [{ type: 'open', page: 'model' }, { type: 'open', page: '/etc' }, { type: 'open' }, { type: 'open_settings' }] })
  s.port.onMessage = (msg) => s.fromShell.push(msg)
  s.port.start()
  await until(() => s.fromShell.some((m) => m.type === 'open_settings'))
  assert.deepEqual(s.fromShell.map((m) => m.type), ['hello', 'open_settings'])
  assert.deepEqual(s.reports.filter((r) => r.type === 'open'), [{ type: 'open', page: 'model' }, { type: 'open' }], '菜单里的“设置…”不指定哪一页')
})

test('对话接不上，去设置里改得好的带上哪一页，外壳那张卡就给“打开设置”；改不好的不带', async (t) => {
  const s = await setup(t)
  s.port.start()
  const pages = {
    no_key: 'voice', bad_key: 'voice', no_access: 'voice', no_model: 'voice', no_money: 'voice', region: 'voice', ear_missing: 'voice', ear_unsupported: 'voice', offline: 'model', certificate: 'model',
    connect: undefined, dropped: undefined, limit: undefined, busy: undefined, down: undefined, audio: undefined, mic_denied: undefined, mic_unavailable: undefined,
  }
  for (const code of Object.keys(pages)) s.port.send({ type: 'voice', available: true, state: 'ended', reason: 'error', error: { code, message: '…' } })
  await until(async () => (await s.got()).length === Object.keys(pages).length)
  assert.deepEqual((await s.got()).map((m) => m.error), Object.entries(pages).map(([code, open]) => ({ code, message: '…', ...(open ? { open } : {}) })))
})

test('菜单里点静音，和点胶囊上的麦克风走同一条路', async (t) => {
  const s = await setup(t)
  s.port.onMessage = (msg) => s.fromShell.push(msg)
  s.port.start()
  await until(() => s.fromShell.length === 1)
  s.say({ type: 'voice', action: 'mute' })
  s.say({ type: 'voice', action: 'unmute' })
  s.say({ type: 'voice', action: 'start' })
  s.say({ type: 'voice', action: 'format_disk' })
  s.input.write('不是 JSON\n')
  await until(() => s.fromShell.length === 4)
  assert.deepEqual(s.fromShell.slice(1), [{ type: 'voice', action: 'mute' }, { type: 'voice', action: 'unmute' }, { type: 'voice', action: 'start' }])
})

test('替他说一句：和他在胶囊里打的字是同一条消息；胶囊没起来、手上有事、写得不对的都不接；日志里没有说了什么', async (t) => {
  const s = await setup(t)
  const logged = ['log', 'warn'].map((name) => t.mock.method(console, name, () => {}).mock)
  const lines = () => logged.flatMap((m) => m.calls.map((c) => c.arguments.join(' ')))
  const intents = () => s.fromShell.filter((m) => m.type === 'intent').map((m) => m.text)
  /** 说一句，等它处理完，看接了没有。会话报的状态先发过去。 */
  const taken = async (state, text) => {
    if (state) s.port.send({ type: 'state', state })
    const [had, n] = [intents().length, lines().length]
    s.say({ type: 'say', text })
    await until(() => lines().length > n)
    return intents().length > had
  }
  s.port.onMessage = (msg) => s.fromShell.push(msg)
  assert.equal(await taken(null, '太早的一句'), false, '胶囊还没起来')
  s.port.start()
  await until(() => s.fromShell.length === 1)

  assert.equal(await taken('idle', ' 打开计算器\n，再新建一个 '), true)
  assert.deepEqual(s.fromShell.at(-1), { type: 'intent', text: '打开计算器 ，再新建一个', final: true, source: 'text', mode: 'act' })
  assert.equal(await taken(null, '连点两下的第二句'), false, '会话还没来得及报')
  for (const state of ['planning', 'acting', 'listening']) assert.equal(await taken(state, `${state} 时说的`), false, state)
  assert.equal(await taken('acting', '确定'), false, '确认卡不认嘴上说的，也不认替他说的')
  for (const state of ['stopped', 'yielded', 'idle']) assert.equal(await taken(state, `${state} 时说的`), true, state)

  assert.equal(await taken('idle', '长'.repeat(201)), false)
  for (const bad of ['', ' \n ', undefined, null, 3, ['打开计算器'], { text: '打开计算器' }]) assert.equal(await taken('idle', bad), false, JSON.stringify(bad))
  assert.equal(await taken('idle', '长'.repeat(200)), true)

  s.input.write('{"type":"say","text":"断在半路的一句\n')
  await until(() => lines().at(-1).includes('读不懂'))
  assert.deepEqual([...new Set(lines())].sort(), [
    '[app] 启动器替他说了一句', '[app] 启动器来了一行读不懂的，丢掉了', ...['太长了', '手上有事', '没有话', '胶囊还没起来'].map((why) => `[app] 启动器要替他说一句，没有接：${why}`),
  ].sort())
})

/** 菜单里点了显示、隐藏，等外壳回话。返回报给启动器的那一条。 */
async function capsule(s, hidden) {
  const n = s.reports.length
  s.say({ type: 'capsule', hidden })
  return until(() => s.reports.slice(n).find((r) => r.type === 'capsule'))
}

test('显示、隐藏胶囊：原样交给外壳，藏没藏以它回的为准，语音前台也知道；报给启动器时带上藏之前在不在听', async (t) => {
  const s = await setup(t)
  s.port.onMessage = (msg) => s.fromShell.push(msg)
  s.port.start()
  await until(() => s.fromShell.length === 1)
  const voice = (state, muted) => s.port.send({ type: 'voice', available: true, state, muted })
  const befores = [['live', false, 'live'], ['live', true, 'muted'], ['connecting', false, 'live'], ['connecting', true, 'muted'], ['ended', false, 'off'], ['off', false, 'off']]
  for (const [state, muted, listening] of befores) {
    voice(state, muted)
    assert.deepEqual(await capsule(s, true), { type: 'capsule', hidden: true, listening })
    voice('ended', false) // 语音前台关好了麦克风
    assert.deepEqual(await capsule(s, true), { type: 'capsule', hidden: true, listening }, '藏着又藏一次，还是头一次的')
    assert.deepEqual(await capsule(s, false), { type: 'capsule', hidden: false })
  }
  for (const hidden of [undefined, null, 1, 'yes']) s.say({ type: 'capsule', hidden })
  s.say({ type: 'voice', action: 'mute' })
  await until(() => s.fromShell.at(-1).type === 'voice')
  assert.deepEqual(s.fromShell.filter((m) => m.type === 'capsule').length, befores.length * 3, '写得不对的没有往下传')
  assert.equal((await s.got()).filter((m) => m.type === 'capsule').length, befores.length * 3)
})

test('藏着的时候点开始聆听、替他说一句：先叫胶囊出来；没藏着就不多说一句', async (t) => {
  for (const [i, act] of [{ type: 'voice', action: 'start' }, { type: 'say', text: '打开计算器' }].entries()) {
    const s = await setup(t)
    const order = []
    s.port.onMessage = (msg) => { s.fromShell.push(msg); order.push(msg.type) }
    s.port.start()
    await until(() => s.fromShell.length === 1)
    await capsule(s, true)
    order.length = 0
    s.say(act)
    await until(() => order.length === 2)
    assert.deepEqual(order.toSorted(), ['capsule', i ? 'intent' : 'voice'].toSorted())
    assert.deepEqual(s.reports.at(-1), { type: 'capsule', hidden: false })
    s.say({ type: 'voice', action: 'start' })
    await until(() => order.length === 3)
    assert.equal((await s.got()).filter((m) => m.type === 'capsule').length, 2)
  }
})

test('主机重起时胶囊藏着的：接着记得藏之前在不在听', async (t) => {
  const s = await setup(t, { hidden: hiddenFrom('muted') })
  s.port.onMessage = () => {}
  s.port.start()
  s.port.send({ type: 'voice', available: true, state: 'off', muted: false })
  assert.deepEqual(await capsule(s, true), { type: 'capsule', hidden: true, listening: 'muted' })
  assert.deepEqual([undefined, '', '1', 'true', 'live'].map(hiddenFrom), [null, null, null, null, 'live'])
})

test('设置窗口改了快捷键、动画：原样转给外壳；没提到的不带，写得不对的丢掉，别的照转', async (t) => {
  const s = await setup(t)
  s.port.start()
  s.port.send({ type: 'voice', available: false, state: 'off' })
  const good = [
    { hotkey: 'cmd+shift+k', reduceMotion: true }, { hotkey: null, reduceMotion: null }, { reduceMotion: null },
    ...['ctrl+shift+space', 'option+f12', 'ctrl+option+shift+cmd+1', 'cmd+left'].map((hotkey) => ({ hotkey })),
  ]
  for (const prefs of good) s.say({ type: 'prefs', ...prefs })
  await until(async () => (await s.got()).length === good.length + 1)
  assert.deepEqual((await s.got()).slice(1), good.map((prefs) => ({ type: 'prefs', ...prefs })))

  const warned = t.mock.method(console, 'warn', () => {})
  const bad = ['k', 'shift+k', 'cmd', 'cmd+shift', 'cmd+j+k', 'cmd+cmd+k', 'cmd + k', 'Cmd+K', 'ctrl+f13', 'ctrl+空格', '', 3, true, ['cmd', 'k']]
  for (const hotkey of bad) s.say({ type: 'prefs', hotkey })
  for (const reduceMotion of [false, 'yes', 1]) s.say({ type: 'prefs', reduceMotion })
  s.say({ type: 'prefs' })
  s.say({ type: 'prefs', hotkey: 'k', reduceMotion: true, anchor: 'top' })
  await until(async () => (await s.got()).length === good.length + 2)
  assert.deepEqual((await s.got()).at(-1), { type: 'prefs', reduceMotion: true })
  assert.equal(warned.mock.callCount(), bad.length + 3 + 1)
  assert.equal(warned.mock.calls.at(-1).arguments[0], '[app] 启动器给的 hotkey 不对，没有换')
})

test('外壳起来了却一直没有对话的消息：告诉启动器对话没接上', async (t) => {
  const s = await setup(t)
  s.port.start()
  await until(() => s.reports.length === 1)
  assert.deepEqual(s.reports, [{ type: 'voice', available: false, state: 'off', muted: false }])
})

test('外壳端口还没有时收到什么都不出错', async () => {
  const b = bridge()
  b.say({ type: 'capsule', hidden: false })
  b.say({ type: 'voice', action: 'mute' })
  await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(b.quits, [])
})

test('启动器没了（标准输入断了），主机自己退出', async () => {
  const s = bridge()
  s.input.end()
  await until(() => s.quits.length === 1)
  assert.equal(s.quits.length, 1)
})

// ───────── 入口脚本整个跑一遍：主机是假的（只听一个端口、起假外壳），外壳端口的代码是真的 ─────────

/** 临时目录里放一个假的 host/app/main.mjs，导出 start()，由真的入口去起它。 */
async function fakeHost(t, main, { config = {}, env = {} } = {}) {
  const shell = await fakeShell()
  const root = join(shell.dir, 'root')
  await mkdir(join(root, 'host/app'), { recursive: true })
  await writeFile(join(root, 'host/app/main.mjs'), main(shell))
  await writeFile(join(shell.dir, 'config.json'), JSON.stringify(config))
  const child = spawn(process.execPath, ['--no-warnings', join(REPO, 'app/host/entry.mjs'), root], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: shell.dir, HAMMOCK_CONFIG_DIR: shell.dir, ...env } })
  const exit = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })))
  t.after(async () => { child.kill('SIGKILL'); await exit; await rm(shell.dir, { recursive: true, force: true }) })
  let out = ''
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { out += d })
  return { ...shell, child, exit, out: () => out }
}

const real = (file) => JSON.stringify(pathToFileURL(join(REPO, file)).href)
const MAIN = (shell) => `import http from 'node:http'
import { connectLauncher } from ${real('host/app/launcher.mjs')}
import { NativeShellPort } from ${real('host/shell/native-shell.mjs')}
export async function start({ launcher, ...rest }) {
  console.log('start ' + JSON.stringify(rest))
  const port = connectLauncher(new NativeShellPort({ shellPath: process.execPath, args: [${JSON.stringify(shell.script)}] }), launcher)
  port.onMessage = (m) => { if (m.type === 'voice') port.send({ type: 'voice', available: true, state: 'live', muted: m.action === 'mute' }) }
  const server = http.createServer(); await new Promise((r) => server.listen(0, '127.0.0.1', r))
  console.log('[hammock-host] listening on http://127.0.0.1:' + server.address().port + ' (fake)'); port.start(); port.send({ type: 'voice', available: true, state: 'live', muted: false })
  process.on('SIGTERM', async () => { console.log('closing'); await port.stop(); process.exit(0) })
}
`

test('入口：先接好线再起主机，静音一来一回，退出时按主机自己的步骤收', async (t) => {
  const h = await fakeHost(t, MAIN)
  assert.ok(await until(() => h.out().includes('@hammock {"type":"voice","available":true,"state":"live","muted":false}')), h.out())
  assert.match(h.out(), /^start \{"hooks":false\}$/m, '换模块的钩子不认')
  h.child.stdin.write('{"type":"voice","action":"mute"}\n')
  assert.ok(await until(() => h.out().includes('"muted":true')), h.out())
  h.child.stdin.write('{"type":"capsule","hidden":false}\n')
  assert.ok(await until(() => h.out().includes('@hammock {"type":"capsule","hidden":false}')), h.out())
  h.child.stdin.end()
  assert.deepEqual(await h.exit, { code: 0, signal: null })
  assert.match(h.out(), /closing/)
})

test('入口：主机卡在退出上时，过几秒也会走', async (t) => {
  const h = await fakeHost(t, () => `export async function start() { process.on('SIGTERM', () => console.log('ignored')); setInterval(() => {}, 1000); console.log('up') }\n`)
  await until(() => h.out().includes('up'))
  const t0 = Date.now()
  h.child.stdin.end()
  await h.exit
  assert.ok(Date.now() - t0 < 6500)
  assert.match(h.out(), /ignored/)
})

test('入口：主机还没起完就被叫停，马上走，不等人来强行结束', async (t) => {
  const h = await fakeHost(t, () => `export async function start() { console.log('loading'); await new Promise((r) => setTimeout(r, 20000)) }\n`)
  await until(() => h.out().includes('loading'))
  const t0 = Date.now()
  h.child.kill('SIGTERM')
  assert.equal((await h.exit).code, 0)
  assert.ok(Date.now() - t0 < 1000)
})

test('入口：主机自己起不来时，把原因说出来并以非零退出，好让启动器重起', async (t) => {
  const h = await fakeHost(t, () => `export async function start() { throw new Error('端口被占了') }\n`)
  const { code } = await h.exit
  assert.notEqual(code, 0)
  assert.match(h.out(), /端口被占了/)
})

test('入口：主机起来之前就定好联网走哪条路。启动器总是带着系统的代理，设置里打开了才走', async (t) => {
  const main = () => `import { proxyFor } from ${real('host/core/net.mjs')}
export async function start() { console.log('走 ' + (proxyFor('model.example', 443)?.href ?? '直接连')) }\n`
  for (const [config, road] of [[{}, '直接连'], [{ systemProxy: true }, 'http://proxy.example:8080/']]) {
    await t.test(road, async (t) => {
      const h = await fakeHost(t, main, { config, env: { HAMMOCK_SYSTEM_PROXY: 'http://proxy.example:8080' } })
      assert.ok(await until(() => h.out().split('\n').includes(`走 ${road}`)), h.out())
    })
  }
})
