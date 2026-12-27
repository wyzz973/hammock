import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { REPO_ROOT } from '../settings/paths.mjs'
import { NativeHelperClient } from '../native/native-helper.mjs'
import { ScreenFeed } from './screen-feed.mjs'
import { startFakeScreenHelper } from './testing/fake-screen-helper.mjs'

const run = promisify(execFile)
const OPTIONS = { fps: 5, maxLongSide: 960, bitrateKbps: 1200, keyframeIntervalMs: 2000 }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 记录轨迹的假 tracer。 */
function recordingTracer() {
  const records = []
  return {
    records,
    of: (name) => records.filter((r) => r.name === name),
    event(name, attrs = {}) { records.push({ name, ...attrs }) },
    span(name, attrs = {}) { return (more = {}) => { records.push({ name, ...attrs, ...more }); return 0 } },
    async flush() {},
  }
}

async function until(condition, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (condition()) return true
    await sleep(5)
  }
  return condition()
}

async function setup({ features, onRequest } = {}) {
  const helper = await startFakeScreenHelper({ features, onRequest })
  const tracer = recordingTracer()
  const logs = []
  const feed = new ScreenFeed({ helperPath: helper.helperPath, runtimeDirectory: helper.runtimeDirectory, tracer, onLog: (line) => logs.push(line) })
  const frames = []
  const states = []
  feed.on('frame', (frame) => { frames.push(frame) })
  feed.on('state', (state) => { states.push(state) })
  return {
    helper, feed, tracer, logs, frames, states,
    async close() { await feed.stop().catch(() => {}); await helper.close() },
  }
}

test('start sends the stream parameters and reports the size and the initial state', async () => {
  const t = await setup()
  try {
    const result = await t.feed.start({ ...OPTIONS, excludeWindowIds: [12, '7', 'bogus', '007', 12], pauseForApps: ['com.example.bank', ''] })
    assert.deepEqual(result, { ok: true, width: 960, height: 600 })
    assert.equal(t.feed.running, true)
    const start = t.helper.requests.find((r) => r.method === 'startScreenStream')
    assert.deepEqual(start.params, { ...OPTIONS, excludeWindowIds: ['12', '7'], pauseForBundleIds: ['com.example.bank'], display: 'cursor' })
    assert.deepEqual(t.states, [{ state: 'live' }])
    assert.equal(t.tracer.of('screen.start')[0].ok, true)
  } finally {
    await t.close()
  }
})

test('frames arrive as Buffers with captureMs counted from the moment start returned', async () => {
  const t = await setup()
  try {
    await t.feed.start(OPTIONS)
    const startedAt = Date.now()
    t.helper.frame({ keyframe: true, captureMs: startedAt + 40 })
    t.helper.frame({ keyframe: false, captureMs: startedAt + 240 })
    t.helper.frame({ keyframe: false, captureMs: startedAt - 1000 })   // 比 start 返回还早：记 0
    assert.ok(await until(() => t.frames.length === 3))
    assert.ok(Buffer.isBuffer(t.frames[0].data))
    assert.deepEqual([...t.frames[0].data.subarray(0, 6)], [0, 0, 0, 1, 0x09, 0x10])
    assert.deepEqual(t.frames.map((f) => f.keyframe), [true, false, false])
    assert.deepEqual(t.frames.map((f) => [f.width, f.height]), [[960, 600], [960, 600], [960, 600]])
    assert.ok(Math.abs(t.frames[0].captureMs - 40) < 25, `captureMs ${t.frames[0].captureMs}`)
    assert.ok(Math.abs(t.frames[1].captureMs - 240) < 25)
    assert.equal(t.frames[2].captureMs, 0)
    // 别的流的帧不认。
    t.helper.frame({ keyframe: true, streamId: 's9' })
    await sleep(50)
    assert.equal(t.frames.length, 3)
  } finally {
    await t.close()
  }
})

test('frames and states pushed before the start reply are delivered after start resolves', async () => {
  let pushEarly
  const t = await setup({
    onRequest(request, reply) {
      if (request.method !== 'startScreenStream') return false
      pushEarly = () => {
        t.helper.frame({ keyframe: true })
        t.helper.state('paused', 'secure_input')
        reply({ result: { streamId: 's1', width: 960, height: 624, fps: 5, codec: 'h264', state: 'live' } })
      }
      setTimeout(() => pushEarly(), 10)
    },
  })
  try {
    const result = await t.feed.start(OPTIONS)
    assert.equal(result.ok, true)
    assert.equal(result.height, 624)
    assert.ok(await until(() => t.frames.length === 1))
    assert.equal(t.frames[0].keyframe, true)
    assert.equal(t.frames[0].height, 624)
    assert.deepEqual(t.states, [{ state: 'live' }, { state: 'paused', reason: 'secure_input' }])
  } finally {
    await t.close()
  }
})

test('pause and resume states are forwarded and the initial paused state comes from the reply', async () => {
  const t = await setup({
    onRequest(request, reply) {
      if (request.method !== 'startScreenStream') return false
      reply({ result: { streamId: 's1', width: 960, height: 600, fps: 5, codec: 'h264', state: 'paused', reason: 'app' } })
    },
  })
  try {
    await t.feed.start({ ...OPTIONS, pauseForApps: ['com.example.bank'] })
    t.helper.state('live')
    t.helper.state('paused', 'secure_input')
    assert.ok(await until(() => t.states.length === 3))
    assert.deepEqual(t.states, [{ state: 'paused', reason: 'app' }, { state: 'live' }, { state: 'paused', reason: 'secure_input' }])
    assert.deepEqual(t.tracer.of('screen.state').map((r) => r.state), ['paused', 'live', 'paused'])
  } finally {
    await t.close()
  }
})

test('a helper without the screen stream capability yields UNSUPPORTED without asking it', async () => {
  const t = await setup({ features: ['stop'] })
  try {
    const result = await t.feed.start(OPTIONS)
    assert.equal(result.ok, false)
    assert.equal(result.code, 'UNSUPPORTED')
    assert.equal(t.helper.requests.length, 0)
    assert.equal(t.feed.running, false)
    assert.equal(t.tracer.of('screen.start')[0].code, 'UNSUPPORTED')
  } finally {
    await t.close()
  }
})

test('helper errors map to NO_PERMISSION or ERROR, and an unusable helper path is an ERROR', async () => {
  let answer = { error: { code: 'PERMISSION_DENIED', message: 'Screen Recording permission is required for the screen stream' } }
  const t = await setup({ onRequest(request, reply) { if (request.method !== 'startScreenStream') return false; reply(answer) } })
  try {
    const denied = await t.feed.start(OPTIONS)
    assert.equal(denied.code, 'NO_PERMISSION')
    assert.match(denied.message, /Screen Recording/)
    answer = { error: { code: 'DISPLAY_UNAVAILABLE', message: 'Display 9 is not available' } }
    assert.equal((await t.feed.start(OPTIONS)).code, 'ERROR')
    answer = { error: { code: 'UNSUPPORTED', message: 'Unsupported native operation: startScreenStream' } }
    assert.equal((await t.feed.start(OPTIONS)).code, 'UNSUPPORTED')
    assert.equal(t.feed.running, false)
  } finally {
    await t.close()
  }
  const missing = new ScreenFeed({ helperPath: join(tmpdir(), 'no-such-helper-for-screen-feed') })
  const result = await missing.start(OPTIONS)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'ERROR')
  const invalid = await new ScreenFeed({ helperPath: '/nonexistent' }).start({ ...OPTIONS, fps: 'fast' })
  assert.equal(invalid.code, 'ERROR')
})

test('while the consumer is busy only the latest frame is kept and dropped P-frames do not ask for a keyframe', async () => {
  const t = await setup()
  try {
    const gates = []
    const delivered = []
    t.feed.on('frame', (frame) => {
      delivered.push(frame.data.at(-1))
      return new Promise((resolve) => gates.push(resolve))
    })
    await t.feed.start(OPTIONS)
    t.helper.frame({ keyframe: true, seq: 1 })
    assert.ok(await until(() => gates.length === 1))
    // 消费方还没转发完：这期间来的 2、3、4 只留最新的 4。
    t.helper.frame({ seq: 2 })
    t.helper.frame({ seq: 3 })
    t.helper.frame({ seq: 4 })
    await sleep(60)
    assert.deepEqual(delivered, [1])
    gates.shift()()
    assert.ok(await until(() => delivered.length === 2))
    assert.deepEqual(delivered, [1, 4])
    gates.shift()()
    await sleep(30)
    assert.equal(t.helper.requests.filter((r) => r.method === 'requestScreenKeyframe').length, 0)
  } finally {
    await t.close()
  }
})

test('a dropped keyframe asks the helper for a new one and P-frames wait for it', async () => {
  const t = await setup()
  try {
    const gates = []
    const delivered = []
    t.feed.on('frame', (frame) => {
      delivered.push([frame.data.at(-1), frame.keyframe])
      return new Promise((resolve) => gates.push(resolve))
    })
    await t.feed.start(OPTIONS)
    t.helper.frame({ keyframe: true, seq: 1 })
    assert.ok(await until(() => gates.length === 1))
    t.helper.frame({ keyframe: true, seq: 2 })   // 排着
    t.helper.frame({ seq: 3 })                   // 把关键帧 2 挤掉：3 也解不出来
    assert.ok(await until(() => t.helper.requests.some((r) => r.method === 'requestScreenKeyframe')))
    t.helper.frame({ seq: 4 })
    gates.shift()()
    await sleep(60)
    assert.deepEqual(delivered, [[1, true]])
    t.helper.frame({ keyframe: true, seq: 5 })
    t.helper.frame({ seq: 6 })
    assert.ok(await until(() => delivered.length === 2))
    gates.shift()()
    assert.ok(await until(() => delivered.length === 3))
    assert.deepEqual(delivered, [[1, true], [5, true], [6, false]])
    const asked = t.helper.requests.filter((r) => r.method === 'requestScreenKeyframe')
    assert.equal(asked.length, 1)
    assert.deepEqual(asked[0].params, { streamId: 's1' })
    gates.shift()()
  } finally {
    await t.close()
  }
})

test('a listener promise that never settles does not freeze the feed', async () => {
  const helper = await startFakeScreenHelper()
  const feed = new ScreenFeed({ helperPath: helper.helperPath, runtimeDirectory: helper.runtimeDirectory, maxInflightMs: 80 })
  try {
    const seen = []
    feed.on('frame', (frame) => { seen.push(frame.data.at(-1)); return new Promise(() => {}) })
    await feed.start(OPTIONS)
    helper.frame({ keyframe: true, seq: 1 })
    assert.ok(await until(() => seen.length === 1))
    helper.frame({ seq: 2 })
    assert.ok(await until(() => seen.length === 2, 1000))
    assert.deepEqual(seen, [1, 2])
  } finally {
    await feed.stop()
    await helper.close()
  }
})

test('requestKeyframe asks the helper once at a time', async () => {
  let hold
  const t = await setup({
    onRequest(request, reply) {
      if (request.method !== 'requestScreenKeyframe') return false
      hold = () => reply({ result: { requested: true } })
    },
  })
  try {
    t.feed.requestKeyframe()   // 没开着：什么都不做
    await t.feed.start(OPTIONS)
    t.feed.requestKeyframe()
    t.feed.requestKeyframe()
    assert.ok(await until(() => typeof hold === 'function'))
    await sleep(30)
    assert.equal(t.helper.requests.filter((r) => r.method === 'requestScreenKeyframe').length, 1)
    hold()
    hold = null
    await sleep(30)
    t.feed.requestKeyframe()
    assert.ok(await until(() => t.helper.requests.filter((r) => r.method === 'requestScreenKeyframe').length === 2))
    hold?.()
  } finally {
    await t.close()
  }
})

test('stop asks the helper to stop, reports ended once, and later frames are ignored', async () => {
  const t = await setup()
  try {
    await t.feed.start(OPTIONS)
    t.helper.frame({ keyframe: true })
    assert.ok(await until(() => t.frames.length === 1))
    await t.feed.stop()
    assert.equal(t.feed.running, false)
    assert.ok(t.helper.requests.some((r) => r.method === 'stopScreenStream' && r.params.streamId === 's1'))
    assert.deepEqual(t.states.at(-1), { state: 'ended', reason: 'stopped' })
    // 自己建的连接也关了。
    assert.ok(await until(() => t.helper.connections === 0))
    t.helper.frame({ keyframe: true })
    await sleep(40)
    assert.equal(t.frames.length, 1)
    await t.feed.stop()
    assert.equal(t.states.filter((s) => s.state === 'ended').length, 1)
    assert.equal(t.tracer.of('screen.stop')[0].reason, 'stopped')
  } finally {
    await t.close()
  }
})

test('losing the helper connection ends the feed and a new start connects again', async () => {
  const t = await setup()
  try {
    await t.feed.start(OPTIONS)
    t.helper.disconnect()
    assert.ok(await until(() => t.states.some((s) => s.state === 'ended')))
    assert.deepEqual(t.states.at(-1), { state: 'ended', reason: 'disconnected' })
    assert.equal(t.feed.running, false)
    const again = await t.feed.start(OPTIONS)
    assert.equal(again.ok, true)
    assert.equal(t.helper.requests.filter((r) => r.method === 'startScreenStream').length, 2)
  } finally {
    await t.close()
  }
})

test('a stream the helper ends on its own reports its reason', async () => {
  const t = await setup()
  try {
    await t.feed.start(OPTIONS)
    t.helper.state('ended', 'capture_failed')
    assert.ok(await until(() => t.states.some((s) => s.state === 'ended')))
    assert.deepEqual(t.states.at(-1), { state: 'ended', reason: 'capture_failed' })
    assert.equal(t.feed.running, false)
    assert.equal((await t.feed.start(OPTIONS)).ok, true)
  } finally {
    await t.close()
  }
})

test('starting twice is refused and stop during start leaves no stream behind', async () => {
  let release
  const t = await setup({
    onRequest(request, reply) {
      if (request.method !== 'startScreenStream') return false
      release = () => reply({ result: { streamId: 's1', width: 960, height: 600, fps: 5, codec: 'h264', state: 'live' } })
    },
  })
  try {
    const first = t.feed.start(OPTIONS)
    assert.ok(await until(() => typeof release === 'function'))
    assert.equal((await t.feed.start(OPTIONS)).code, 'ERROR')
    const stopping = t.feed.stop()
    release()
    const result = await first
    await stopping
    assert.equal(result.ok, false)
    assert.equal(t.feed.running, false)
  } finally {
    await t.close()
  }
})

test('frames never reach the trace or the log', async () => {
  const t = await setup()
  try {
    await t.feed.start(OPTIONS)
    const marker = Buffer.from('SECRET-PIXELS-0123456789')
    t.helper.frame({ keyframe: true, data: marker })
    t.helper.frame({ data: marker })
    assert.ok(await until(() => t.frames.length === 2))
    t.helper.state('paused', 'app')
    await sleep(20)
    await t.feed.stop()
    const text = JSON.stringify(t.tracer.records) + t.logs.join('\n')
    assert.ok(!text.includes(marker.toString('base64')))
    assert.ok(!text.includes('SECRET-PIXELS'))
    assert.ok(t.tracer.records.every((r) => !('data' in r)))
    assert.equal(t.tracer.of('screen.stop')[0].received, 2)
  } finally {
    await t.close()
  }
})

// ── 端到端：真实的 helper（driver/bin/test-pattern/ 里的）加合成的测试图案，不采集屏幕 ──

const E2E_HELPER = process.env.HAMMOCK_SCREEN_E2E_HELPER
  ?? resolve(REPO_ROOT, 'driver/bin/test-pattern/Hammock Driver.app/Contents/MacOS/hammock-driver')
const FFPROBE = process.env.HAMMOCK_FFPROBE ?? '/opt/homebrew/bin/ffprobe'
const e2eSkip = process.env.HAMMOCK_SCREEN_E2E !== '1'
  ? '设 HAMMOCK_SCREEN_E2E=1 才跑（会启动 driver/bin/test-pattern/ 里的 helper）'
  : !existsSync(E2E_HELPER) ? `helper 还没编出来：先跑 scripts/build-screen-driver.sh（${E2E_HELPER}）`
  : !existsSync(FFPROBE) ? `没有 ffprobe：${FFPROBE}` : false

/** ps 的 CPU 时间（[[dd-]hh:]mm:ss.ss）换成秒。 */
function cpuSeconds(text) {
  const [days, rest] = text.includes('-') ? text.split('-') : ['0', text]
  return rest.split(':').map(Number).reduce((total, part) => total * 60 + part, 0) + Number(days) * 86400
}

async function processCpu(pid) {
  const { stdout } = await run('/bin/ps', ['-o', 'time=', '-p', String(pid)])
  return cpuSeconds(stdout.trim())
}

async function encoderServiceCpu() {
  const { stdout } = await run('/bin/ps', ['-A', '-o', 'time=,comm='])
  return stdout.split('\n').filter((line) => line.includes('VTEncoderXPCService')).reduce((sum, line) => sum + cpuSeconds(line.trim().split(/\s+/)[0]), 0)
}

test('e2e: the built helper streams the test pattern as decodable H.264 through ScreenFeed', { skip: e2eSkip, timeout: 60_000 }, async (t) => {
  const client = new NativeHelperClient({ helperPath: E2E_HELPER, connectTimeoutMs: 15_000 })
  const tracer = recordingTracer()
  const feed = new ScreenFeed({ client, tracer })
  const dir = await mkdtemp(join(tmpdir(), 'screen-feed-e2e-'))
  try {
    await client.ensureConnected()
    const pid = client.readyInfo?.pid
    assert.ok(client.supports('screen-stream'), 'the helper does not announce screen-stream')
    const frames = []
    const states = []
    let startReturned = 0
    feed.on('frame', (frame) => { frames.push({ ...frame, received: performance.timeOrigin + performance.now() - startReturned }) })
    feed.on('state', (state) => states.push(state))
    const helperCpu0 = await processCpu(pid)
    const serviceCpu0 = await encoderServiceCpu()
    const result = await feed.start({ ...OPTIONS, source: 'test-pattern' })
    startReturned = performance.timeOrigin + performance.now()
    assert.deepEqual(result, { ok: true, width: 960, height: 600 })
    await sleep(5000)
    await feed.stop()
    const helperCpu = await processCpu(pid) - helperCpu0
    const serviceCpu = await encoderServiceCpu() - serviceCpu0
    client.close()

    assert.ok(frames.length >= 22 && frames.length <= 28, `got ${frames.length} frames in 5 s`)
    assert.equal(frames[0].keyframe, true)
    const file = join(dir, 'screen.h264')
    await writeFile(file, Buffer.concat(frames.map((f) => f.data)))
    const { stdout: streamJson, stderr } = await run(FFPROBE, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries',
      'stream=codec_name,profile,width,height,has_b_frames,r_frame_rate,nb_read_frames,pix_fmt,level', '-of', 'json', file])
    assert.equal(stderr.trim(), '', `ffprobe reported decode errors: ${stderr}`)
    const stream = JSON.parse(streamJson).streams[0]
    assert.equal(stream.codec_name, 'h264')
    assert.equal(stream.profile, 'Constrained Baseline')
    assert.equal(stream.width, 960)
    assert.equal(stream.height, 600)
    assert.equal(stream.has_b_frames, 0)
    assert.equal(Number(stream.nb_read_frames), frames.length)
    // 帧率写在 SPS 的 VUI 里：ffprobe 对裸 H.264 按场率报，5 帧每秒报成 10/1（和经过验证的 x264 码流一样）。
    assert.equal(stream.r_frame_rate, '10/1')
    const { stdout: frameCsv } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'frame=pict_type,key_frame', '-of', 'csv=p=0', file])
    const pictures = frameCsv.trim().split('\n').map((line) => line.split(','))
    assert.ok(pictures.every(([key, type]) => type === 'I' || type === 'P'), 'only I and P pictures')
    const keyIndices = pictures.map(([key], index) => (key === '1' ? index : -1)).filter((i) => i >= 0)
    assert.deepEqual(keyIndices, frames.map((f, i) => (f.keyframe ? i : -1)).filter((i) => i >= 0))
    // 帧率：采集时刻的间隔（合成源连续出帧，每 200 毫秒一帧）。
    const gaps = frames.slice(1).map((f, i) => f.captureMs - frames[i].captureMs).sort((a, b) => a - b)
    const medianGap = gaps[Math.floor(gaps.length / 2)]
    assert.ok(medianGap > 180 && medianGap < 220, `median frame gap ${medianGap} ms`)
    // 关键帧间隔 2 秒：每 10 帧一个（帧间隔有抖动时允许差一帧）。
    const keyGaps = keyIndices.slice(1).map((k, i) => k - keyIndices[i])
    assert.ok(keyGaps.every((gap) => gap >= 9 && gap <= 11), `keyframe gaps ${keyGaps}`)
    assert.equal(states[0].state, 'live')
    assert.deepEqual(states.at(-1), { state: 'ended', reason: 'stopped' })

    const latencies = frames.map((f) => f.received - f.captureMs).sort((a, b) => a - b)
    const pick = (p) => latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * p))].toFixed(1)
    const bytes = frames.reduce((sum, f) => sum + f.data.length, 0)
    t.diagnostic(`frames=${frames.length} keyframes=${keyIndices.length} r_frame_rate=${stream.r_frame_rate} level=${stream.level} pix_fmt=${stream.pix_fmt}`)
    t.diagnostic(`capture→host ms p50=${pick(0.5)} p95=${pick(0.95)} max=${pick(1)}  bitrate=${(bytes * 8 / 5 / 1000).toFixed(0)} kbps`)
    t.diagnostic(`helper cpu ${(helperCpu / 5 * 100).toFixed(1)}% of one core (${(helperCpu * 1000 / frames.length).toFixed(2)} ms/frame); VTEncoderXPCService +${(serviceCpu * 1000).toFixed(0)} ms`)
    const stopped = tracer.of('screen.stop')[0] ?? {}
    t.diagnostic(`helper encode ms avg=${stopped.encodeMs} p95=${stopped.encodeP95} max=${stopped.encodeMax}; helper frames=${stopped.frames} keyframes=${stopped.keyframes} repeats=${stopped.repeats} replaced=${stopped.replaced}`)
  } finally {
    await feed.stop().catch(() => {})
    client.close()
    await rm(dir, { recursive: true, force: true })
  }
})
