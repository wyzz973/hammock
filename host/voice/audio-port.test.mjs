import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AudioPort, DEFAULT_AUDIO_PATH } from './audio-port.mjs'
import { wavOf } from './connectors/wav.mjs'

const FAKE = fileURLToPath(new URL('./testing/fake-audio-helper.mjs', import.meta.url))
const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const START = { inputRate: 16000, outputRate: 24000, frameMs: 20 }

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(predicate, { timeoutMs = 3000, stepMs = 5 } = {}) {
  const t0 = Date.now()
  while (!(await predicate())) {
    if (Date.now() - t0 > timeoutMs) throw new Error('until: 等待超时')
    await delay(stepMs)
  }
}

function fakeTracer() {
  const records = []
  return { records, event(name, attrs = {}) { records.push({ name, ...attrs }) }, span() { return () => 0 }, async flush() {} }
}

/**
 * 让音频进程整个停住，再让它接着走。要它不读，得这样：暂停它的标准输入不算，Node 的流暂停了照样往前读几十 KB，
 * 写得过去几条就看谁跑得快了。
 */
const freeze = (port) => process.kill(port.pid, 'SIGSTOP')
const thaw = (port) => process.kill(port.pid, 'SIGCONT')

/** 一段 PCM16：每个采样都是 value。 */
function pcmOf(samples, value = 1000) {
  const b = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) b.writeInt16LE(value, i * 2)
  return b
}

async function setup(fakeEnv = {}, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-audio-port-'))
  const logFile = join(dir, 'received.jsonl')
  const logs = []
  const tracer = fakeTracer()
  const events = { frame: [], level: [], played: [], status: [], exit: [], permission: [], ear: [], heard: [], clipped: [], silent: [], error: [] }
  const port = new AudioPort({
    helperPath: process.execPath, args: [FAKE], env: { ...process.env, FAKE_AUDIO_LOG: logFile, ...fakeEnv }, tracer,
    onLog: (l) => logs.push(l), ...options,
  })
  for (const type of Object.keys(events)) port.on(type, (e) => events[type].push(e))
  const received = async () => {
    if (!existsSync(logFile)) return []
    return (await readFile(logFile, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  }
  return {
    port, dir, logs, tracer, events, received,
    async close() { await port.dispose(); await rm(dir, { recursive: true, force: true }) },
  }
}

test('第一次 start 才启动进程；返回第一条 status；麦克风帧和音量照常到', async () => {
  const t = await setup()
  try {
    assert.equal(t.port.alive, false, '构造时不启动')
    const status = await t.port.start(START)
    assert.deepEqual(status, { mic: 'ok', aec: true, route: 'speaker' })
    assert.equal(t.port.alive, true)
    assert.equal(t.port.hello?.version, 'fake')
    await until(() => t.events.frame.length >= 5 && t.events.level.length >= 3)
    const f = t.events.frame[0]
    assert.ok(Buffer.isBuffer(f.pcm))
    assert.equal(f.pcm.length, 640, '16k、20 毫秒、PCM16 是 640 字节')
    assert.deepEqual(t.events.frame.slice(0, 5).map((x) => x.seq), [0, 1, 2, 3, 4])
    assert.equal(t.events.frame[3].pcm.readInt16LE(0), 3, '内容原样（假进程的每个采样等于帧号）')
    assert.ok(t.events.level.every((l) => l.input >= 0 && l.input <= 1 && l.output >= 0 && l.output <= 1))
    assert.deepEqual(t.events.status, [status], 'status 也作为事件发出来')
    assert.ok(t.logs.includes('fake audio helper ready'), '标准错误进日志')
    assert.ok(t.tracer.records.some((r) => r.name === 'audio.spawn'))
    assert.ok(t.tracer.records.some((r) => r.name === 'audio.status' && r.mic === 'ok'))
  } finally {
    await t.close()
  }
})

test('start：麦克风被拒绝、不可用时返回状态，不抛错', async () => {
  for (const mic of ['denied', 'unavailable', 'error']) {
    const t = await setup({ FAKE_AUDIO_STATUS: JSON.stringify({ mic, aec: false, route: 'headphones', detail: '原因' }) })
    try {
      const status = await t.port.start(START)
      assert.deepEqual(status, { mic, aec: false, route: 'headphones', detail: '原因' })
    } finally {
      await t.close()
    }
  }
})

test('start：不认识的状态按 error 处理', async () => {
  const t = await setup({ FAKE_AUDIO_STATUS: JSON.stringify({ mic: 'maybe', aec: 'yes', route: 'moon' }) })
  try {
    const status = await t.port.start(START)
    assert.equal(status.mic, 'error')
    assert.equal(status.aec, false)
    assert.equal(status.route, 'unknown')
    assert.match(status.detail, /不认识/)
  } finally {
    await t.close()
  }
})

test('start：进程不回答就超时，算 mic error', async () => {
  const t = await setup({ FAKE_AUDIO_NO_STATUS: '1' }, { startTimeoutMs: 200 })
  try {
    const t0 = Date.now()
    const status = await t.port.start(START)
    assert.equal(status.mic, 'error')
    assert.match(status.detail, /没有回应/)
    assert.ok(Date.now() - t0 >= 190)
    assert.ok(t.tracer.records.some((r) => r.name === 'audio.start_timeout'))
  } finally {
    await t.close()
  }
})

test('start：在等用户答麦克风询问时放宽超时', async () => {
  const t = await setup({ FAKE_AUDIO_ASK: '500' }, { startTimeoutMs: 200, permissionTimeoutMs: 3000 })
  try {
    const status = await t.port.start(START)
    assert.equal(status.mic, 'ok', '超过了 start 的 200 毫秒，但在等询问，不算超时')
    assert.deepEqual(t.events.permission, [{ mic: 'asking' }])
  } finally {
    await t.close()
  }
})

test('play 和 end：每一句的 seq 从 0 递增；放完报 played done', async () => {
  const t = await setup({ FAKE_AUDIO_SPEED: '10' })
  try {
    await t.port.start(START)
    assert.equal(t.port.play('r1', pcmOf(2400)), true)   // 100 毫秒
    t.port.play('r1', pcmOf(2400))
    t.port.end('r1')
    t.port.play('r2', pcmOf(4800))
    t.port.end('r2')
    await until(() => t.events.played.length >= 2)
    assert.deepEqual(t.events.played, [{ stream: 'r1', ms: 200, done: true }, { stream: 'r2', ms: 200, done: true }])
    const plays = (await t.received()).filter((m) => m.type === 'play')
    assert.deepEqual(plays.map((m) => [m.stream, m.seq, m.pcm]), [['r1', 0, 4800], ['r1', 1, 4800], ['r2', 0, 9600]])
    assert.equal(t.port.play('r3', Buffer.alloc(0)), true, '空的一段什么也不发')
    assert.throws(() => t.port.play('', pcmOf(10)), TypeError)
    assert.throws(() => t.port.play('r', 'not a buffer'), TypeError)
  } finally {
    await t.close()
  }
})

test('clear：等回答再兑现；没在放时是 null；超时也是 null', async () => {
  const t = await setup()
  try {
    await t.port.start(START)
    assert.equal(await t.port.clear(), null, '什么都没在放')
    t.port.play('r1', pcmOf(24000))   // 1 秒
    await delay(150)
    const cut = await t.port.clear()
    assert.equal(cut.stream, 'r1')
    assert.ok(cut.ms >= 100 && cut.ms <= 600, `放了 ${cut.ms} 毫秒`)
    assert.deepEqual(t.events.played.at(-1), { stream: 'r1', ms: cut.ms, done: false })
    assert.ok(t.tracer.records.some((r) => r.name === 'audio.clear' && r.ms === cut.ms))
  } finally {
    await t.close()
  }
  const silent = await setup({ FAKE_AUDIO_SILENT_CLEAR: '1' }, { clearTimeoutMs: 150 })
  try {
    await silent.port.start(START)
    silent.port.play('r1', pcmOf(24000))
    const t0 = Date.now()
    assert.equal(await silent.port.clear('r1'), null)
    assert.ok(Date.now() - t0 >= 140)
    assert.ok(silent.logs.some((l) => /没有回答/.test(l)))
  } finally {
    await silent.close()
  }
})

test('clear：超时之后迟到的回答不会被当成下一次 clear 的', async () => {
  // 第一次 clear 的回答晚 300 毫秒才到（端口 200 毫秒就算它超时了），第二次 clear 紧跟着发出；
  // 两个回答按顺序到。第一个回答必须对上已经超时的第一次（丢掉），第二次拿到的是它自己的回答。
  const t = await setup({ FAKE_AUDIO_CLEAR_DELAYS: '300,0' }, { clearTimeoutMs: 200 })
  try {
    await t.port.start(START)
    t.port.play('r1', pcmOf(48000))
    await delay(100)
    assert.equal(await t.port.clear('r1'), null, '第一次超时')
    t.port.play('r2', pcmOf(48000))
    const second = await t.port.clear('r2')
    assert.equal(second?.stream, 'r2', `第二次拿到自己的回答，不是第一次迟到的那条（${JSON.stringify(second)}）`)
  } finally {
    await t.close()
  }
})

test('clear：端口里还没写过去的这一句的声音直接丢掉', async () => {
  const t = await setup()
  try {
    await t.port.start(START)
    freeze(t.port)
    for (let i = 0; i < 50; i++) t.port.play('r1', pcmOf(2400))
    t.port.play('keep', pcmOf(100))
    assert.ok(t.port.counts.queued > 10, `进程不读，排在端口里（${t.port.counts.queued}）`)
    const pending = t.port.clear('r1')
    assert.equal(t.port.counts.queued, 2, 'r1 排着的那些不发了，剩下 keep 和这次 clear')
    thaw(t.port)
    await pending
    await until(async () => (await t.received()).some((m) => m.type === 'clear'))
    const got = await t.received()
    assert.ok(got.some((m) => m.type === 'play' && m.stream === 'keep'), '别的句子照常写过去')
  } finally {
    await t.close()
  }
})

test('静音、暂时不听：消息到了进程，期间没有麦克风帧', async () => {
  const t = await setup()
  try {
    await t.port.start(START)
    await until(() => t.events.frame.length >= 2)
    t.port.setMuted(true)
    await delay(60)
    const n = t.events.frame.length
    await delay(150)
    assert.equal(t.events.frame.length, n)
    t.port.setMuted(false)
    t.port.setGated(true)
    await delay(60)
    const m = t.events.frame.length
    await delay(150)
    assert.equal(t.events.frame.length, m)
    t.port.setGated(false)
    await until(() => t.events.frame.length > m)
    const got = (await t.received()).filter((x) => x.type === 'mute' || x.type === 'gate')
    assert.deepEqual(got, [{ type: 'mute', muted: true }, { type: 'mute', muted: false }, { type: 'gate', gated: true }, { type: 'gate', gated: false }])
  } finally {
    await t.close()
  }
})

test('暂时不听放开时用户说了一半：发 clipped，停一下之后才有帧，音量不断；没开听写也一样', async () => {
  const t = await setup({ FAKE_AUDIO_CLIPPED: '200' })
  try {
    await t.port.start(START)
    await until(() => t.events.frame.length >= 2)
    t.port.setGated(true)
    await delay(60)
    const frames = t.events.frame.length
    t.port.setGated(false)
    await until(() => t.events.clipped.length === 1)
    const levels = t.events.level.length
    await until(() => t.events.level.length >= levels + 3)
    assert.equal(t.events.frame.length, frames, '等停顿的时候没有帧')
    await until(() => t.events.frame.length > frames)
    assert.deepEqual(t.events.clipped, [{}])
    assert.equal(t.tracer.records.filter((r) => r.name === 'audio.clipped').length, 1)

    t.port.setMuted(true)
    t.port.setMuted(false)
    const again = t.events.frame.length
    await until(() => t.events.frame.length > again)
    assert.equal(t.events.clipped.length, 1, '静音放开不算')
    assert.deepEqual(t.logs.filter((l) => /不认识/.test(l)), [])
  } finally {
    await t.close()
  }
})

test('clipped 还在路上，这边又不听了、静音了、停了：不往外发', async () => {
  const t = await setup({ FAKE_AUDIO_CLIPPED: '50' })
  try {
    for (const undo of [() => t.port.setGated(true), () => t.port.setMuted(true), () => t.port.stop()]) {
      await t.port.start(START)
      t.port.setGated(true)
      t.port.setGated(false)   // 进程那边这就会发 clipped
      undo()
      await delay(120)
      assert.equal(t.events.clipped.length, 0)
      t.port.setMuted(false)
      await t.port.stop()
    }
    const gates = (await t.received()).filter((m) => m.type === 'gate' && m.gated === false)
    assert.equal(gates.length, 3, '三次放开进程都收到了')
  } finally {
    await t.close()
  }
})

test('麦克风收到的一直全是 0：发一次 silent，静音着、暂时不听时也发（说的是设备，和我们听不听无关）；帧照常', async () => {
  const t = await setup({ FAKE_AUDIO_ZEROS: '40' })
  try {
    await t.port.start(START)
    t.port.setMuted(true)
    t.port.setGated(true)
    await until(() => t.events.silent.length === 1)
    assert.deepEqual(t.events.silent, [{}])
    assert.equal(t.tracer.records.filter((r) => r.name === 'audio.silent').length, 1)
    assert.deepEqual([t.events.error, t.events.exit], [[], []])
    t.port.setMuted(false)
    t.port.setGated(false)
    const frames = t.events.frame.length
    await until(() => t.events.frame.length > frames)
    assert.deepEqual(t.logs.filter((l) => /不认识/.test(l)), [])
  } finally {
    await t.close()
  }
})

test('silent 还在路上，对话已经停了：不往外发', async () => {
  const t = await setup({ FAKE_AUDIO_ZEROS: '40' })
  try {
    await t.port.start(START)
    await t.port.stop()
    await delay(120)
    assert.equal(t.events.silent.length, 0)
  } finally {
    await t.close()
  }
})

test('stop 之后：迟到的帧和音量不再往外发；end、clear 不再写过去', async () => {
  const t = await setup()
  try {
    await t.port.start(START)
    await until(() => t.events.frame.length >= 2)
    await t.port.stop()
    const frames = t.events.frame.length
    const levels = t.events.level.length
    await delay(100)
    assert.equal(t.events.frame.length, frames)
    assert.equal(t.events.level.length, levels)
    assert.equal(t.port.play('r1', pcmOf(100)), false)
    assert.equal(await t.port.clear(), null)
    assert.equal(t.port.alive, true, '进程留着')
    const again = await t.port.start(START)
    assert.equal(again.mic, 'ok', '下一次 start 用同一个进程')
    await until(() => t.events.frame.length > frames)
    assert.equal(t.tracer.records.filter((r) => r.name === 'audio.spawn').length, 1)
  } finally {
    await t.close()
  }
})

test('进程崩溃：重启一次并补发 start 和静音状态；再崩溃就放弃并发 exit；之后再 start 会重新试', async () => {
  const t = await setup()
  try {
    await t.port.start(START)
    t.port.setMuted(true)
    const firstPid = t.port.pid
    t.port.play('crash', pcmOf(10))
    await until(() => t.port.pid && t.port.pid !== firstPid && t.events.status.length >= 2)
    assert.equal(t.events.exit.length, 0, '第一次崩溃不算放弃')
    await until(async () => (await t.received()).filter((m) => m.type === 'start').length >= 2)
    const afterRestart = (await t.received()).slice(-3).map((m) => m.type)
    assert.ok(afterRestart.includes('start') && afterRestart.includes('mute'), `补发了 ${afterRestart}`)
    assert.ok(t.tracer.records.some((r) => r.name === 'audio.restart' && r.attempt === 1))
    t.port.play('crash', pcmOf(10))
    await until(() => t.events.exit.length === 1)
    assert.deepEqual(t.events.exit[0], { code: 3, signal: null })
    assert.equal(t.port.alive, false)
    assert.ok(t.tracer.records.some((r) => r.name === 'audio.degraded'))
    assert.equal(t.port.play('r1', pcmOf(10)), false, '放弃之后不再写')
    const status = await t.port.start(START)
    assert.equal(status.mic, 'ok', '用户再点一次麦克风：重新试')
  } finally {
    await t.close()
  }
})

test('跑满一阵才崩的，次数从头数：一次对话里隔很久各崩一次，每次都重启；重启之后又马上崩，才是反复退出', async () => {
  let clock = 0
  const t = await setup({}, { stableMs: 60_000, now: () => clock })
  const spawns = () => t.tracer.records.filter((r) => r.name === 'audio.spawn').length
  const crash = async () => { const n = t.events.status.length; t.port.play('crash', pcmOf(10)); await until(() => t.events.status.length > n || t.events.exit.length) }
  try {
    await t.port.start(START)
    for (let n = 1; n <= 3; n++) {
      clock += 60_000
      await crash()
      assert.equal(spawns(), n + 1)
    }
    assert.deepEqual(t.tracer.records.filter((r) => r.name === 'audio.restart').map((r) => r.attempt), [1, 1, 1])
    assert.equal(t.events.exit.length, 0)
    clock += 59_999
    await crash()
    assert.equal(t.events.exit.length, 1, '这一次没撑够')
  } finally {
    await t.close()
  }
})

test('进程一收到 start 就崩溃：重启一次也崩，start 返回 error', async () => {
  const t = await setup({ FAKE_AUDIO_CRASH_ON_START: '1' })
  try {
    const status = await t.port.start(START)
    assert.equal(status.mic, 'error')
    assert.match(status.detail, /反复退出/)
    assert.equal(t.events.exit.length, 1)
    assert.equal(t.events.exit[0].code, 4)
  } finally {
    await t.close()
  }
})

const EAR = { locale: 'zh-CN', endMs: 200 }
const heardAt = (at, n, text, final, silenceMs) => ({ at, n, text, final, silenceMs })

test('本机听写：start 带 ear 才开；ear、heard 原样往外发', async () => {
  const t = await setup({ FAKE_AUDIO_HEARD: JSON.stringify([heardAt(20, 0, '点下一也', false, 180), heardAt(40, 0, '点下一页', true, 226), heardAt(60, 1, '往下', false, 3)]) })
  try {
    const status = await t.port.start({ ...START, ear: EAR })
    assert.deepEqual(status, { mic: 'ok', aec: true, route: 'speaker' }, 'start 的返回和不开听写时一样')
    await until(() => t.events.heard.length >= 3)
    assert.deepEqual(t.events.ear, [{ state: 'ok' }])
    assert.deepEqual(t.events.heard, [
      { n: 0, text: '点下一也', final: false, silenceMs: 180 },
      { n: 0, text: '点下一页', final: true, silenceMs: 226 },
      { n: 1, text: '往下', final: false, silenceMs: 3 },
    ])
    assert.deepEqual((await t.received())[0], { type: 'start', ...START, ear: EAR })
    assert.ok(!JSON.stringify(t.tracer.records).includes('下一'), '用户说的话不进轨迹')
    assert.ok(!t.logs.join().includes('下一'), '也不进日志')
    assert.ok(t.tracer.records.some((r) => r.name === 'audio.ear' && r.state === 'ok'))
  } finally {
    await t.close()
  }
  const plain = await setup({ FAKE_AUDIO_HEARD: JSON.stringify([heardAt(5, 0, '不该有', true, 200)]), FAKE_AUDIO_HEARD_ANYWAY: '1' })
  try {
    await plain.port.start(START)
    await delay(60)
    assert.deepEqual([plain.events.ear, plain.events.heard], [[], []])
    assert.deepEqual((await plain.received())[0], { type: 'start', ...START }, '不要听写时消息里没有 ear')
  } finally {
    await plain.close()
  }
})

test('本机听写开不了：报 ear unavailable，对话照常', async () => {
  const t = await setup({ FAKE_AUDIO_EAR: JSON.stringify({ state: 'unavailable', detail: '系统里没有装 zh-CN 的听写模型' }) })
  try {
    assert.equal((await t.port.start({ ...START, ear: EAR })).mic, 'ok')
    await until(() => t.events.ear.length === 1 && t.events.frame.length >= 3)
    assert.deepEqual(t.events.ear, [{ state: 'unavailable', detail: '系统里没有装 zh-CN 的听写模型' }])
  } finally {
    await t.close()
  }
})

test('本机听写：静音、暂时不听、停了之后，路上还没到的一律不发', async () => {
  const every = Array.from({ length: 60 }, (_, i) => heardAt(10 * i, i, `第${i}句`, true, 220))
  const t = await setup({ FAKE_AUDIO_HEARD: JSON.stringify(every), FAKE_AUDIO_HEARD_ANYWAY: '1' })
  try {
    await t.port.start({ ...START, ear: EAR })
    await until(() => t.events.heard.length >= 2)
    for (const quiet of [(on) => t.port.setMuted(on), (on) => t.port.setGated(on)]) {
      quiet(true)
      const n = t.events.heard.length
      const ignored = t.port.counts.ignoredHeard
      await until(() => t.port.counts.ignoredHeard > ignored)
      assert.equal(t.events.heard.length, n)
      quiet(false)
      await until(() => t.events.heard.length > n)
    }
    await t.port.stop()
    const n = t.events.heard.length
    await delay(60)
    assert.equal(t.events.heard.length, n)
  } finally {
    await t.close()
  }
})

test('本机听写：音频进程重启后补发 ear，编号接着往下数并且跳一个', async () => {
  const t = await setup({ FAKE_AUDIO_HEARD: JSON.stringify([heardAt(10, 0, '一', true, 200), heardAt(20, 1, '二', true, 200)]) })
  try {
    await t.port.start({ ...START, ear: EAR })
    await until(() => t.events.heard.length >= 2)
    t.port.play('crash', pcmOf(10))
    await until(() => t.events.heard.length >= 4)
    assert.deepEqual(t.events.heard.map((h) => h.n), [0, 1, 3, 4])
    const starts = (await t.received()).filter((m) => m.type === 'start')
    assert.deepEqual(starts.map((m) => m.ear), [EAR, EAR])
    await t.port.stop()
    await t.port.start({ ...START, ear: EAR })   // 同一个进程：编号由它自己往下数，这里原样加上
    assert.equal(t.tracer.records.filter((r) => r.name === 'audio.spawn').length, 2)
  } finally {
    await t.close()
  }
})

test('本机听写：不像样的 heard 不往外发', async () => {
  const bad = [{ at: 5, text: '没有编号', final: true }, { at: 6, n: -1, text: '负的', final: true }, { at: 7, n: 0, text: '', final: true }, { at: 8, n: 0, text: 5, final: true }]
  const t = await setup({ FAKE_AUDIO_HEARD: JSON.stringify([...bad, { at: 20, n: 0, text: '好的', final: 'yes', silenceMs: -3 }]) })
  try {
    await t.port.start({ ...START, ear: EAR })
    await until(() => t.events.heard.length >= 1)
    await delay(30)
    assert.deepEqual(t.events.heard, [{ n: 0, text: '好的', final: false, silenceMs: 0 }])
  } finally {
    await t.close()
  }
})

test('dispose：结束进程，之后的调用都安全', async () => {
  const t = await setup()
  await t.port.start(START)
  const pid = t.port.pid
  const pendingClear = t.port.clear()
  await t.port.dispose()
  assert.equal(t.port.alive, false)
  assert.equal(await pendingClear, null)
  assert.throws(() => process.kill(pid, 0), '进程已经不在了')
  assert.equal(t.events.exit.length, 0, '主动结束不发 exit')
  assert.equal((await t.port.start(START)).mic, 'error')
  assert.equal(t.port.play('r1', pcmOf(10)), false)
  assert.equal(await t.port.clear(), null)
  await t.port.stop()
  await t.port.dispose()
  await rm(t.dir, { recursive: true, force: true })
})

test('可执行文件不存在：start 返回 unavailable，说明要先编', async () => {
  const port = new AudioPort({ helperPath: '/nonexistent/hammock-audio', onLog: () => {} })
  const status = await port.start(START)
  assert.equal(status.mic, 'unavailable')
  assert.match(status.detail, /scripts\/build-audio\.sh/)
  assert.equal(port.alive, false)
  await port.dispose()
  assert.equal(DEFAULT_AUDIO_PATH, join(REPO, 'audio/.build/release/hammock-audio'))
})

test('进程不读：播放声音在端口里排队，超过上限丢最旧的并记日志；控制消息不丢', async () => {
  const t = await setup({}, { maxQueuedPlayBytes: 64 * 1024 })
  try {
    await t.port.start(START)
    freeze(t.port)
    const chunk = pcmOf(4800)   // 200 毫秒，编码后约 12.8 KB
    for (let i = 0; i < 100; i++) t.port.play('long', chunk)
    t.port.end('long')
    t.port.setMuted(true)
    const counts = t.port.counts
    assert.ok(counts.queuedPlayBytes <= 64 * 1024, `排队的不超过上限（${counts.queuedPlayBytes}）`)
    assert.ok(counts.droppedPlay > 50, `丢了 ${counts.droppedPlay} 段`)
    assert.equal(t.logs.filter((l) => /来不及读/.test(l)).length, 1, '一段拥堵只记一条')
    thaw(t.port)
    await until(async () => (await t.received()).some((m) => m.type === 'mute'), { timeoutMs: 5000 })
    const got = await t.received()
    assert.ok(got.some((m) => m.type === 'end' && m.stream === 'long'), 'end 没丢')
    const plays = got.filter((m) => m.type === 'play')
    assert.ok(plays.length < 100 && plays.length > 0)
    assert.ok(plays.at(-1).seq === 99, '留下的是最新的')
    await until(() => t.tracer.records.some((r) => r.name === 'audio.dropped'))
  } finally {
    await t.close()
  }
})

test('声音不进轨迹、不进日志', async () => {
  const t = await setup({ FAKE_AUDIO_SPEED: '20' })
  try {
    await t.port.start(START)
    t.port.play('r1', pcmOf(2400, 12345))
    t.port.end('r1')
    await until(() => t.events.frame.length >= 3 && t.events.played.length >= 1)
    await t.port.clear()
    await t.port.stop()
    const frameB64 = t.events.frame[1].pcm.toString('base64')
    const playB64 = pcmOf(2400, 12345).toString('base64').slice(0, 64)
    const trace = JSON.stringify(t.tracer.records)
    const logs = t.logs.join('\n')
    for (const needle of [frameB64.slice(0, 64), playB64]) {
      assert.ok(!trace.includes(needle), '轨迹里没有声音')
      assert.ok(!logs.includes(needle), '日志里没有声音')
    }
    assert.ok(!t.tracer.records.some((r) => 'pcm' in r))
  } finally {
    await t.close()
  }
})

test('音频进程发来看不懂的行：日志和轨迹里只有多长，没有他说的话；不影响后面的消息', async () => {
  const said = '给王小明转两百块'
  const lines = [said, `{"type":"heard","n":0,"text":"${said}",`, JSON.stringify([said]), JSON.stringify({ text: said }), JSON.stringify(said), 'null']
  const t = await setup({}, { args: ['-e', `process.stdout.write(${JSON.stringify([...lines, '{"type":"status","mic":"ok","aec":true,"route":"speaker"}', ''].join('\n'))}); process.stdin.resume()`] })
  try {
    assert.equal((await t.port.start(START)).mic, 'ok')
    const bytes = lines.map((line) => Buffer.byteLength(line))
    assert.deepEqual(t.tracer.records.filter((r) => r.name === 'audio.bad_message'), bytes.map((n) => ({ name: 'audio.bad_message', bytes: n })))
    assert.deepEqual(t.logs, bytes.map((n) => `看不懂音频进程的一行（${n} 字节）`))
    assert.ok(!JSON.stringify([t.logs, t.tracer.records]).includes(said.slice(0, 3)))
  } finally {
    await t.close()
  }
})

test('参数不对时抛错', async () => {
  const port = new AudioPort({ helperPath: process.execPath, args: [FAKE], onLog: () => {} })
  await assert.rejects(port.start({ inputRate: 16000 }), TypeError)
  for (const ear of [true, {}, { locale: 'zh-CN' }, { locale: '', endMs: 200 }, { locale: 'zh-CN', endMs: '200' }, { locale: 'zh-CN', endMs: 50 }, { locale: 'zh-CN', endMs: 9000 }]) {
    await assert.rejects(port.start({ ...START, ear }), TypeError, JSON.stringify(ear))
  }
  assert.throws(() => port.on('bogus', () => {}), TypeError)
  assert.throws(() => port.end(''), TypeError)
  assert.throws(() => port.clear(''), TypeError)
  await port.dispose()
})

// ───────────────────────── 用真的 hammock-audio（文件设备）─────────────────────────

const REAL = process.env.HAMMOCK_AUDIO_PATH || DEFAULT_AUDIO_PATH

test('端到端：真的 hammock-audio 加文件设备', { skip: existsSync(REAL) ? false : `没有 ${REAL}：先运行 scripts/build-audio.sh` }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-audio-e2e-'))
  // 拷一份到临时目录里跑：仓库可能在桌面这类受保护的文件夹里，在那里音频进程不以自己的名义运行（见 audio/README.md）。
  const binary = join(dir, 'hammock-audio')
  await copyFile(REAL, binary)
  const input = join(dir, 'in.wav')
  const output = join(dir, 'out.wav')
  // 1 秒 16k 的输入：每个采样是它的下标（不会是 0）
  const samples = 16000
  const body = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) body.writeInt16LE((i % 30000) + 1, i * 2)
  await writeFile(input, wavOf(body, 16000))

  const logs = []
  const tracer = fakeTracer()
  const port = new AudioPort({
    helperPath: binary, args: ['--input-file', input, '--output-file', output, '--device-rate', '24000'],
    tracer, onLog: (l) => logs.push(l), startTimeoutMs: 20_000,
  })
  const frames = []
  const played = []
  port.on('frame', (f) => frames.push(f))
  port.on('played', (p) => played.push(p))
  try {
    const status = await port.start(START)
    assert.equal(status.mic, 'ok', JSON.stringify(status))
    assert.equal(status.aec, false, '文件设备没有回声消除')
    assert.equal(port.hello?.identity, 'own', '以自己的名义重新执行了')
    await until(() => frames.length >= 10, { timeoutMs: 5000 })
    assert.deepEqual(frames.slice(0, 10).map((f) => f.seq), [...Array(10).keys()])
    for (let k = 0; k < 10; k++) {
      assert.equal(frames[k].pcm.length, 640)
      assert.equal(frames[k].pcm.readInt16LE(0), k * 320 + 1, '麦克风帧是输入文件里对应位置的声音')
    }

    port.play('r1', pcmOf(7200, 3000))   // 300 毫秒
    port.end('r1')
    await until(() => played.some((p) => p.stream === 'r1' && p.done), { timeoutMs: 5000 })
    assert.deepEqual(played.find((p) => p.stream === 'r1'), { stream: 'r1', ms: 300, done: true })

    port.play('r2', pcmOf(24000, -3000))   // 1 秒
    await delay(300)
    const cut = await port.clear()
    assert.equal(cut?.stream, 'r2')
    assert.ok(cut.ms >= 150 && cut.ms <= 800, `放了 ${cut.ms} 毫秒`)
    assert.equal(await port.clear(), null, '已经清掉了')
    await delay(150)
  } finally {
    await port.dispose()
  }
  const wav = await readFile(output)
  const data = wav.subarray(44)
  let r1 = 0, r2 = 0
  for (let i = 0; i + 1 < data.length; i += 2) {
    const v = data.readInt16LE(i)
    if (v === 3000) r1++
    else if (v < 0) r2++
  }
  assert.equal(r1, 7200, '第一句原样放完')
  assert.ok(Math.abs(r2 - played.find((p) => p.stream === 'r2')?.ms * 24) <= 48, `第二句放出的长度对得上 clear 的回答（${r2} 个采样）`)
  assert.ok(!logs.some((l) => l.includes(body.toString('base64').slice(0, 40))))
  await rm(dir, { recursive: true, force: true })
})

test('端到端：真的 hammock-audio，用户说到一半才恢复听：这半句不送，停一下之后照常', { skip: existsSync(REAL) ? false : `没有 ${REAL}：先运行 scripts/build-audio.sh` }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-audio-e2e-gate-'))
  const binary = join(dir, 'hammock-audio')
  const input = join(dir, 'in.wav')
  await copyFile(REAL, binary)
  // 一个字：160 毫秒的单音，末尾 10 毫秒收小。字和字隔 40 毫秒，两句之间隔 400 毫秒
  const word = Buffer.alloc(2560 * 2)
  for (let i = 0; i < 2560; i++) word.writeInt16LE(Math.round(4600 * Math.min(1, (2560 - i) / 160) * Math.sin(i * 0.118)), i * 2)
  const quiet = (ms) => Buffer.alloc(ms * 32)
  const talk = (n) => Buffer.concat(Array(n).fill([word, quiet(40)]).flat())
  await writeFile(input, wavOf(Buffer.concat([quiet(800), talk(8), quiet(360), talk(3), quiet(460)]), 16000))
  const port = new AudioPort({ helperPath: binary, args: ['--input-file', input], startTimeoutMs: 20_000 })
  const frames = []
  const clipped = []   // 收到时已经有几帧
  let levels = 0
  port.on('frame', (f) => frames.push(f.pcm))
  port.on('level', () => levels++)
  port.on('clipped', () => clipped.push(frames.length))
  try {
    assert.equal((await port.start(START)).mic, 'ok')
    port.setGated(true)
    const at = (ms) => until(() => levels * 100 / 3 >= ms, { timeoutMs: 20_000 })   // 音量每 1/30 秒一条，据此知道文件走到哪儿了
    await at(1300)
    const before = frames.length
    port.setGated(false)
    await at(3500)
    assert.deepEqual(clipped, [before])
    const loud = frames.filter((pcm) => { for (let i = 0; i < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > 1000) return true; return false })
    assert.equal(loud.length, 24, '只有第二句的 3 个字，每个 8 帧')
  } finally {
    await port.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

test('端到端：真的 hammock-audio，麦克风收到的一直全是 0：换一条通路再听，还是 0 就换回来，报一次 silent，帧不断', { skip: existsSync(REAL) ? false : `没有 ${REAL}：先运行 scripts/build-audio.sh` }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-audio-e2e-silent-'))
  const binary = join(dir, 'hammock-audio')
  await copyFile(REAL, binary)
  // 没有输入文件的文件设备：收到的全是 0
  const port = new AudioPort({ helperPath: binary, args: ['--file-device', '--simulate-aec'], startTimeoutMs: 20_000 })
  const seen = []
  let frames = 0
  port.on('status', (s) => seen.push(s.aec))
  port.on('silent', () => seen.push('silent'))
  port.on('frame', () => frames++)
  try {
    assert.equal((await port.start(START)).mic, 'ok')
    await until(() => seen.includes('silent'), { timeoutMs: 20_000 })
    assert.deepEqual(seen, [true, false, true, 'silent'])
    const before = frames
    await until(() => frames > before + 10, { timeoutMs: 5000 })
  } finally {
    await port.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

/** 用系统的合成声音写一个 16k 的 WAV（say -o 只写文件，不出声）。没有这个声音就返回 false。 */
async function say(text, file) {
  const child = spawn('/usr/bin/say', ['-v', 'Tingting', '-o', file, '--data-format=LEI16@16000', text], { stdio: 'ignore' })
  const code = await new Promise((r) => { child.on('exit', r); child.on('error', () => r(1)) })
  return code === 0 && existsSync(file)
}

test('端到端：真的 hammock-audio 开本机听写', { skip: existsSync(REAL) ? false : `没有 ${REAL}：先运行 scripts/build-audio.sh` }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-audio-e2e-ear-'))
  const binary = join(dir, 'hammock-audio')
  const input = join(dir, 'in.wav')
  await copyFile(REAL, binary)
  const spoken = await say('往下滚一点。', input)
  const logs = []
  const tracer = fakeTracer()
  const port = new AudioPort({ helperPath: binary, args: spoken ? ['--input-file', input] : ['--file-device'], tracer, onLog: (l) => logs.push(l), startTimeoutMs: 20_000 })
  const ears = []
  const heard = []
  port.on('ear', (e) => ears.push(e))
  port.on('heard', (h) => heard.push(h))
  try {
    const status = await port.start({ ...START, ear: EAR })
    assert.equal(status.mic, 'ok', JSON.stringify(status))
    await until(() => ears.length > 0, { timeoutMs: 20_000 })
    if (ears[0].state !== 'ok') return t.skip(`这台机器没有本机听写：${ears[0].detail}`)
    if (!spoken) return t.skip('没有中文的合成声音')
    await until(() => heard.some((h) => h.final), { timeoutMs: 20_000 })
    const last = heard.findLast((h) => h.final)
    assert.match(last.text, /往下/)
    assert.equal(last.n, 0)
    assert.ok(last.silenceMs >= 200, `停满 200 毫秒才定稿（${last.silenceMs}）`)
    assert.ok(!logs.join().includes('往下') && !JSON.stringify(tracer.records).includes('往下'), '听到的字不进日志和轨迹')
  } finally {
    await port.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})
