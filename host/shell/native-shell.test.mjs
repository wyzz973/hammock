import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { NativeShellPort } from './native-shell.mjs'
import { until } from '../actions/testing/fakes.mjs'

const FAKE = fileURLToPath(new URL('./testing/fake-shell.mjs', import.meta.url))

function fakeTracer() {
  const records = []
  return { records, event(name, attrs = {}) { records.push({ name, ...attrs }) }, span() { return () => 0 }, async flush() {} }
}

async function setup(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-fake-shell-'))
  const log = join(dir, 'received.jsonl')
  const received = []
  const logs = []
  let degraded = 0
  const tracer = fakeTracer()
  const port = new NativeShellPort({
    shellPath: process.execPath, args: [FAKE], env: { ...process.env, FAKE_SHELL_LOG: log }, tracer,
    onMessage: (m) => received.push(m), onLog: (l) => logs.push(l), onDegraded: () => { degraded++ }, ...options,
  })
  return { port, dir, log, received, logs, tracer, degradedCount: () => degraded, async close() { await port.stop(); await rm(dir, { recursive: true, force: true }) } }
}

test('原生外壳端口：启动外壳进程，收到 hello（窗口编号换成字符串），发出的消息外壳收得到', async () => {
  const t = await setup()
  try {
    t.port.start()
    await until(() => t.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
    assert.deepEqual(t.received.find((m) => m.type === 'hello').windowIds, ['901', '902'])
    await until(() => t.logs.includes('fake shell ready'), { timeoutMs: 5000 }) // 标准错误进日志
    t.port.send({ type: 'state', state: 'planning', display: 1 })
    t.port.send({ type: 'step', title: '正在点击“发送”' })
    await until(() => t.received.filter((m) => m.type === 'intent').length >= 2, { timeoutMs: 5000 })
    assert.deepEqual(t.received.filter((m) => m.type === 'intent').map((m) => m.text), ['ack:state', 'ack:step'])
    const lines = (await readFile(t.log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(lines[0], { type: 'state', state: 'planning', display: 1 })
    assert.deepEqual(t.port.sentCounts, { state: 1, step: 1 })
    assert.throws(() => t.port.send({ type: 'bogus' }), /未知的主机→外壳消息/)
  } finally {
    await t.close()
  }
})

test('外壳崩溃：重启一次并重发当前状态（最后一条 state 和没清掉的 confirm）；再崩溃就降级，不再起', async () => {
  const t = await setup()
  try {
    t.port.start()
    await until(() => t.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
    t.port.send({ type: 'state', state: 'acting' })
    t.port.send({ type: 'confirm', id: 'c_1', title: '要发送吗？', reason: 'r', facts: [], primary: '发送', secondary: '不发送', timeoutMs: 30000 })
    const firstPid = t.port.pid
    t.port.send({ type: 'caption', text: 'crash', final: true })
    await until(() => t.port.pid && t.port.pid !== firstPid && t.received.filter((m) => m.type === 'hello').length === 2, { timeoutMs: 5000 })
    await until(() => t.received.filter((m) => m.text === 'ack:confirm').length === 2, { timeoutMs: 5000 })
    const lines = (await readFile(t.log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
    const afterRestart = lines.slice(lines.findIndex((l) => l.text === 'crash') + 1)
    assert.deepEqual(afterRestart.map((l) => l.type), ['state', 'confirm'], '重启后补发 state 和 confirm')
    assert.ok(t.tracer.records.some((r) => r.name === 'shell.restart'))
    assert.deepEqual(t.tracer.records.find((r) => r.name === 'shell.resend')?.types, ['state', 'confirm'])
    t.port.send({ type: 'caption', text: 'crash', final: true })
    await until(() => t.port.degraded, { timeoutMs: 5000 })
    assert.equal(t.degradedCount(), 1)
    assert.ok(t.tracer.records.some((r) => r.name === 'shell.degraded'))
    assert.equal(t.port.send({ type: 'state', state: 'idle' }), false, '降级之后不再发')
  } finally {
    await t.close()
  }
})

test('胶囊藏着的时候外壳崩了，重起来接着藏；叫回来以后再崩，就不藏了', async () => {
  const spawned = []
  const t = await setup({ stableMs: 0, spawnImpl: (path, args, options) => { spawned.push(args.slice(1)); return spawn(path, args, options) } })
  const crash = async () => {
    const n = spawned.length
    t.port.send({ type: 'caption', text: 'crash', final: true })
    await until(() => spawned.length > n && t.received.filter((m) => m.type === 'hello').length === n + 1, { timeoutMs: 5000 })
  }
  const ask = async (hidden) => {
    const n = t.received.length
    t.port.send({ type: 'capsule', hidden })
    await until(() => t.received.slice(n).some((m) => m.type === 'capsule' && m.hidden === hidden), { timeoutMs: 5000 })
  }
  try {
    t.port.start()
    await until(() => t.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
    await ask(true)
    await crash()
    await ask(false)
    await crash()
    assert.deepEqual(spawned, [[], ['--hidden'], []])
  } finally {
    await t.close()
  }
})

test('主机重起时胶囊藏着的，外壳起来就藏着', async () => {
  const spawned = []
  const t = await setup({ hidden: true, spawnImpl: (path, args, options) => { spawned.push(args.slice(1)); return spawn(path, args, options) } })
  try {
    t.port.start()
    await until(() => t.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
    assert.deepEqual(spawned, [['--hidden']])
  } finally {
    await t.close()
  }
})

test('稳稳跑过一阵才崩的，次数从头数：隔几天各崩一次，每次都重起；重起来又马上崩，才是反复退出', async () => {
  let clock = 0
  const t = await setup({ stableMs: 60_000, now: () => clock })
  const hellos = () => t.received.filter((m) => m.type === 'hello').length
  try {
    t.port.start()
    for (let n = 1; n <= 3; n++) {
      await until(() => hellos() === n, { timeoutMs: 5000 })
      clock += 60_000
      t.port.send({ type: 'caption', text: 'crash', final: true })
    }
    await until(() => hellos() === 4, { timeoutMs: 5000 })
    assert.deepEqual(t.tracer.records.filter((r) => r.name === 'shell.restart').map((r) => r.attempt), [1, 1, 1])
    clock += 59_999
    t.port.send({ type: 'caption', text: 'crash', final: true })
    await until(() => t.port.degraded, { timeoutMs: 5000 })
    assert.equal(t.degradedCount(), 1)
  } finally {
    await t.close()
  }
})

test('外壳发来看不懂的行：日志和轨迹里只有是哪一种、多长，没有他说的话；不影响后面的消息', async () => {
  const said = '给王小明转两百块'
  const lines = [
    said, // 整行就是一句话：JSON 自己的报错会把它引出来
    `{"type":"intent","text":"${said}",`,
    JSON.stringify({ type: 'intent', text: '   ', heard: said }),
    JSON.stringify({ type: 'confirm_result', id: 'c_1', decision: said }),
    JSON.stringify({ type: 'open', page: said }),
    JSON.stringify({ type: said, text: said }),
    JSON.stringify({ type: 'dictation', text: said }),
    JSON.stringify([said]),
  ]
  const t = await setup({ args: ['-e', `process.stdout.write(${JSON.stringify([...lines, '{"type":"dismiss"}', ''].join('\n'))}); process.stdin.resume()`] })
  try {
    t.port.start()
    await until(() => t.received.length, { timeoutMs: 5000 })
    assert.deepEqual(t.received, [{ type: 'dismiss' }])
    const kinds = [null, null, 'intent', 'confirm_result', 'open', null, 'dictation', null], bytes = lines.map((line) => Buffer.byteLength(line))
    assert.deepEqual(t.tracer.records.filter((r) => r.name === 'shell.bad_message'), kinds.map((type, i) => ({ name: 'shell.bad_message', type, bytes: bytes[i] })))
    assert.equal(t.logs.length, lines.length)
    for (const [i, line] of t.logs.entries()) assert.ok(line.includes(`${bytes[i]} 字节`) && line.includes(kinds[i] ?? '说不出是哪一种'), line)
    for (const piece of [said, said.slice(0, 3)]) assert.ok(!JSON.stringify([t.logs, t.tracer.records]).includes(piece))
  } finally {
    await t.close()
  }
})

test('外壳可执行文件不存在：降级，不抛错', async () => {
  let degraded = false
  const port = new NativeShellPort({ shellPath: '/nonexistent/hammock-shell', maxRestarts: 0, onLog: () => {}, onDegraded: () => { degraded = true } })
  port.start()
  await until(() => degraded, { timeoutMs: 3000 })
  assert.equal(port.degraded, true)
})
