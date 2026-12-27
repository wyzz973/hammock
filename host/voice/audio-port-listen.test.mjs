/**
 * AudioPort 的“只收不放”和 speaking（docs/dev/screen.md 第 4 节）。假的音频进程，不碰麦克风和扬声器。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AudioPort } from './audio-port.mjs'

const FAKE = fileURLToPath(new URL('./testing/fake-audio-helper.mjs', import.meta.url))
const LISTEN = { inputRate: 16000, outputRate: 24000, frameMs: 20, output: false, ear: { locale: 'zh-CN', endMs: 200, speaking: true } }

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(predicate, { timeoutMs = 3000, stepMs = 5 } = {}) {
  const t0 = Date.now()
  while (!(await predicate())) {
    if (Date.now() - t0 > timeoutMs) throw new Error('until: 等待超时')
    await delay(stepMs)
  }
}

async function setup(fakeEnv = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-audio-listen-'))
  const logFile = join(dir, 'received.jsonl')
  const logs = []
  const seen = []
  const port = new AudioPort({ helperPath: process.execPath, args: [FAKE], env: { ...process.env, FAKE_AUDIO_LOG: logFile, ...fakeEnv }, onLog: (l) => logs.push(l) })
  for (const type of ['speaking', 'heard']) port.on(type, (e) => seen.push(type === 'speaking' ? e.speaking : e.text))
  return {
    port, logs, seen,
    async received() {
      if (!existsSync(logFile)) return []
      return (await readFile(logFile, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    },
    async close() { await port.dispose(); await rm(dir, { recursive: true, force: true }) },
  }
}

const speakingAt = (at, speaking) => ({ at, type: 'speaking', speaking })
const heardAt = (at, n, text, final) => ({ at, n, text, final, silenceMs: final ? 220 : 0 })

test('只收不放：start 带 output: false 和 ear.speaking；别的开法一个字段都不多', async () => {
  const t = await setup()
  try {
    assert.equal((await t.port.start(LISTEN)).mic, 'ok')
    await t.port.stop()
    await t.port.start({ inputRate: 16000, outputRate: 24000, output: true, ear: { locale: 'zh-CN', endMs: 200, speaking: false } })
    const starts = (await t.received()).filter((m) => m.type === 'start')
    assert.deepEqual(starts, [
      { type: 'start', inputRate: 16000, outputRate: 24000, frameMs: 20, output: false, ear: { locale: 'zh-CN', endMs: 200, speaking: true } },
      { type: 'start', inputRate: 16000, outputRate: 24000, frameMs: 20, ear: { locale: 'zh-CN', endMs: 200 } },
    ])
  } finally { await t.close() }
})

test('音频进程重启后补发的 start 还是只收不放', async () => {
  const t = await setup()
  try {
    await t.port.start(LISTEN)
    t.port.play('crash', Buffer.alloc(320)) // 假进程收到它就退出
    await until(async () => (await t.received()).filter((m) => m.type === 'start').length === 2)
    const [first, again] = (await t.received()).filter((m) => m.type === 'start')
    assert.deepEqual(again, first)
  } finally { await t.close() }
})

test('speaking：开口、停下各报一条，和 heard 的先后不乱；要了才有', async () => {
  const script = JSON.stringify([speakingAt(20, true), heardAt(40, 0, '点下一', false), speakingAt(60, false), heardAt(80, 0, '点下一页', true)])
  const t = await setup({ FAKE_AUDIO_HEARD: script })
  const plain = await setup({ FAKE_AUDIO_HEARD: script })
  try {
    await t.port.start(LISTEN)
    await until(() => t.seen.length >= 4)
    assert.deepEqual(t.seen, [true, '点下一', false, '点下一页'])

    await plain.port.start({ ...LISTEN, ear: { locale: 'zh-CN', endMs: 200 } })
    await until(() => plain.seen.length >= 2)
    await delay(60)
    assert.deepEqual(plain.seen, ['点下一', '点下一页'], '没要的不发')
  } finally { await t.close(); await plain.close() }
})

test('speaking：静音、停了之后还在路上的“开口”不往外发，“停下”照发（免得以为一直有人在说）', async () => {
  const t = await setup({ FAKE_AUDIO_HEARD_ANYWAY: '1', FAKE_AUDIO_HEARD: JSON.stringify([speakingAt(20, true), speakingAt(80, true), speakingAt(100, false)]) })
  try {
    await t.port.start(LISTEN)
    await until(() => t.seen.length >= 1)
    t.port.setMuted(true)
    await until(() => t.seen.length >= 2)
    await delay(60)
    assert.deepEqual(t.seen, [true, false])
  } finally { await t.close() }
})

test('先给过没定稿的字、最后什么也不是：定稿是空的，照样往外发；没要 speaking 的还是不发', async () => {
  const script = JSON.stringify([heardAt(20, 0, '嗯', false), heardAt(40, 0, '', true), heardAt(60, 1, '往下', true)])
  const t = await setup({ FAKE_AUDIO_HEARD: script })
  const plain = await setup({ FAKE_AUDIO_HEARD: script })
  try {
    await t.port.start(LISTEN)
    await plain.port.start({ ...LISTEN, ear: { locale: 'zh-CN', endMs: 200 } })
    await until(() => t.seen.length >= 3 && plain.seen.length >= 2)
    assert.deepEqual(t.seen, ['嗯', '', '往下'])
    assert.deepEqual(plain.seen, ['嗯', '往下'])
  } finally { await t.close(); await plain.close() }
})

test('参数不对时抛错', async () => {
  const t = await setup()
  try {
    await assert.rejects(t.port.start({ ...LISTEN, output: 'no' }), TypeError)
    await assert.rejects(t.port.start({ ...LISTEN, ear: { ...LISTEN.ear, speaking: 1 } }), TypeError)
    assert.equal(t.port.alive, false, '没有启动进程')
  } finally { await t.close() }
})
