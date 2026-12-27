import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { NativeShellPort } from '../shell/native-shell.mjs'
import { ShellHub } from '../shell/shell-hub.mjs'
import { until } from '../actions/testing/fakes.mjs'

/**
 * 为对话改的外壳一侧：原生外壳端口（新消息能发、voice_level 不进轨迹、意外退出先告诉语音前台）、
 * 假外壳进程（模拟点麦克风钮）、ShellHub（召唤和意图紧挨着到时只建一个会话）。
 */

const FAKE = fileURLToPath(new URL('../shell/testing/fake-shell.mjs', import.meta.url))

function fakeTracer() {
  const records = []
  return { records, event(name, attrs = {}) { records.push({ name, ...attrs }) }, span() { return () => 0 }, async flush() {} }
}

async function setup(env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-voice-shell-'))
  const log = join(dir, 'received.jsonl')
  const received = []
  const exits = []
  const tracer = fakeTracer()
  const port = new NativeShellPort({
    shellPath: process.execPath, args: [FAKE], env: { ...process.env, FAKE_SHELL_LOG: log, FAKE_SHELL_ECHO: '0', ...env }, tracer,
    onMessage: (m) => received.push(m), onLog: () => {}, onExit: (info) => exits.push(info),
  })
  return { port, dir, log, received, exits, tracer, async close() { await port.stop(); await rm(dir, { recursive: true, force: true }) } }
}

test('原生外壳端口：对话的消息能发给外壳；voice_level 照发、照计数，但不进轨迹', async () => {
  const t = await setup({ FAKE_SHELL_ECHO: '1' })
  try {
    t.port.start()
    await until(() => t.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
    t.port.send({ type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'unavailable' })
    for (let i = 0; i < 3; i++) t.port.send({ type: 'voice_level', input: 0.1 * i, output: 0 })
    t.port.send({ type: 'voice_text', text: '帮我', final: false })
    t.port.send({ type: 'voice_intent', text: '帮我点一下', mode: 'act' })
    t.port.send({ type: 'caption', text: '好', final: true, spoken: true })
    await until(() => t.received.some((m) => m.text === 'ack:caption'), { timeoutMs: 5000 })
    assert.deepEqual(t.port.sentCounts, { voice: 1, voice_level: 3, voice_text: 1, voice_intent: 1, caption: 1 })
    const sentTraced = t.tracer.records.filter((r) => r.name === 'shell.send').map((r) => r.type)
    assert.deepEqual(sentTraced, ['voice', 'voice_text', 'voice_intent', 'caption'], 'voice_level 不进轨迹')
    const lines = (await readFile(t.log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(lines.at(-1), { type: 'caption', text: '好', final: true, spoken: true })
  } finally {
    await t.close()
  }
})

test('假外壳：FAKE_SHELL_VOICE_START 时收到 available 的 voice 就点麦克风钮', async () => {
  const t = await setup({ FAKE_SHELL_VOICE_START: 'screen_off' })
  try {
    t.port.start()
    await until(() => t.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
    t.port.send({ type: 'voice', available: true, state: 'off', screen: 'off' })
    await until(() => t.received.filter((m) => m.type === 'voice').length === 2, { timeoutMs: 5000 })
    assert.deepEqual(t.received.filter((m) => m.type === 'voice'), [{ type: 'voice', action: 'start' }, { type: 'voice', action: 'screen_off' }])
    t.port.send({ type: 'voice', available: true, state: 'off', screen: 'off' })
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(t.received.filter((m) => m.type === 'voice').length, 2, '只点一次')
  } finally {
    await t.close()
  }
})

test('原生外壳端口：外壳意外退出时先调 onExit（带会不会重启），自己关掉时不调', async () => {
  const t = await setup()
  try {
    t.port.start()
    await until(() => t.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
    t.port.send({ type: 'caption', text: 'crash', final: true })
    await until(() => t.exits.length === 1, { timeoutMs: 5000 })
    assert.deepEqual(t.exits[0], { code: 3, signal: null, restarting: true })
    await until(() => t.received.filter((m) => m.type === 'hello').length === 2, { timeoutMs: 5000 })
    t.port.send({ type: 'caption', text: 'crash', final: true })
    await until(() => t.exits.length === 2, { timeoutMs: 5000 })
    assert.equal(t.exits[1].restarting, false, '第二次退出就降级')
    await until(() => t.port.degraded, { timeoutMs: 5000 })
  } finally {
    await t.close()
  }
  const t2 = await setup()
  t2.port.start()
  await until(() => t2.received.some((m) => m.type === 'hello'), { timeoutMs: 5000 })
  await t2.close()
  assert.equal(t2.exits.length, 0)
})

test('ShellHub：会话还没建时召唤和意图紧挨着到（语音前台就是这样发的）——只建一个，先召唤后意图；紧跟着的停也交给它', async () => {
  const port = { onMessage: null, send() { return true } }
  const handled = []
  let opened = 0
  new ShellHub({
    port,
    openSession: async () => {
      opened++
      await new Promise((r) => setTimeout(r, 20))
      return { handle: (m) => handled.push(m) }
    },
  })
  port.onMessage({ type: 'summon' })
  port.onMessage({ type: 'intent', text: '点一下', final: true, mode: 'act', source: 'voice' })
  port.onMessage({ type: 'stop', source: 'voice' })
  await until(() => handled.length === 3, { timeoutMs: 2000 })
  assert.equal(opened, 1)
  assert.deepEqual(handled.map((m) => m.type), ['summon', 'intent', 'stop'])
  assert.equal(handled.at(-1).source, 'voice', '会话看得出是嘴上叫的停')
})
