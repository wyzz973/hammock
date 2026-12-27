/**
 * moss-live 连接器（MOSS-Live-1.1）：文字和帧头的小工具、档案与工具表，以及对着假服务器的全过程。
 * 假服务器按 2026-12-22 真实连接录下来的事件顺序演（testing/fake-moss-live.mjs 的 RECORDED），全部离线：
 * 只监听 127.0.0.1 的临时端口，计时用很小的值，结果是确定的。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  connect, fitChars, splitSpeech, replyLanguage, fitContext, videoFrameHeader, videoConfigure, negotiatedVideo,
  runIdOfTask, readSettings, wireTools, DEFAULT_TIMING, LIMITS,
} from './moss-live.mjs'
import { startFakeMossLive, RECORDED } from './testing/fake-moss-live.mjs'
import { FRONT_TOOL_SPECS } from './base.mjs'
import { loadVoiceProfile, createVoiceSession } from '../index.mjs'

const KEY = 'sk-fake-moss-0123456789'
const FAST = {
  retryDelaysMs: [20, 40, 80], retryBudgetMs: 1000, turnTextWaitMs: 60, replyAckWaitMs: 300, stopReportWaitMs: 80,
  responseStartWaitMs: 400, queueMaxWaitMs: 3000, closeTimeoutMs: 1000,
}
const EVENT_TYPES = ['user_speech', 'user_text', 'user_turn', 'agent_reply', 'agent_speech', 'agent_audio', 'agent_text', 'interrupted', 'delegate', 'tool_call', 'stop', 'end', 'usage', 'error', 'close']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 记下 VoiceSession 发出的全部事件。 */
function record(session) {
  const events = []
  for (const type of EVENT_TYPES) session.on(type, (payload) => events.push({ type, ...payload }))
  return {
    events,
    of: (type) => events.filter((e) => e.type === type),
    seq: (types = EVENT_TYPES.filter((t) => !['agent_audio', 'usage'].includes(t))) => events
      .filter((e) => types.includes(e.type)).map((e) => (e.phase ? `${e.type}:${e.phase}` : e.type)),
  }
}

/** 等到条件成立（每 5 毫秒看一次）。 */
async function until(fn, { timeoutMs = 2000, what = '条件' } = {}) {
  const start = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - start > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒，${what}还不成立`)
    await sleep(5)
  }
}

async function profileWith(patch = {}) {
  const p = await loadVoiceProfile('moss-live')
  return {
    ...p, ...patch,
    capabilities: { ...p.capabilities, ...(patch.capabilities || {}) },
    session: { ...p.session, ...(patch.session || {}), quirks: { ...p.session.quirks, ...(patch.session?.quirks || {}) } },
  }
}

async function setup({ fakeOpts = {}, profilePatch = {}, connectOpts = {}, instructions = '你是电脑的语音助手。' } = {}) {
  const fake = await startFakeMossLive({ apiKey: KEY, ...fakeOpts })
  const profile = await profileWith(profilePatch)
  const session = await connect({
    profile, credentials: { apiKey: KEY, baseUrl: 'https://api.mosi.cn', secrets: [KEY] }, instructions,
    url: fake.liveUrl, timing: FAST, ...connectOpts,
  })
  const rec = record(session)
  const s = await fake.nextSession()
  await sleep(5) // 让建连期间存着的事件发出来
  return { fake, session, rec, s, profile }
}

async function teardown({ session, fake }) {
  try { await session.close() } catch {}
  await fake.close()
}

const sent = (s, action) => s.received.filter((m) => m.action === action)
const responses = (s) => sent(s, 'response.create').map((m) => m.response)
/** 等连接器把先前发给它的都处理完：ping 排在后面，按次序回。 */
const heard = (s) => s.conn.ping()

// ───────────────────────── 小工具 ─────────────────────────

test('fitChars / splitSpeech：不超原样；超了截在句末，是原文的前缀；拆开的几段接起来就是原文', () => {
  assert.deepEqual(fitChars('  好的。 ', 10), { text: '好的。', truncated: false })
  const long = '已经打开了日历。' + '明天上午九点开会。'.repeat(300)
  const r = fitChars(long, 2000)
  assert.equal(r.truncated, true)
  assert.ok([...r.text].length <= 2000 && long.startsWith(r.text) && r.text.endsWith('。'))
  const comma = '第一句。' + '然后点开设置，'.repeat(400)
  assert.ok(fitChars(comma, 2000).text.endsWith('，'), '一个很长的句子退到逗号')
  const pieces = splitSpeech(long, LIMITS.speech)
  assert.ok(pieces.length >= 2 && pieces.every((p) => [...p].length <= 2000))
  assert.equal(pieces.join(''), long)
})

test('replyLanguage / fitContext / runIdOfTask', () => {
  assert.equal(replyLanguage('zh'), 'zh')
  assert.equal(replyLanguage('zh-CN'), 'zh')
  assert.equal(replyLanguage('en_US'), 'en')
  assert.equal(replyLanguage('cmn'), 'zh')
  assert.equal(replyLanguage('xx'), undefined)
  assert.equal(replyLanguage(undefined), undefined)
  assert.equal(replyLanguage('auto'), undefined)
  const big = 'x'.repeat(9000)
  const f = fitContext(big, 8000)
  assert.equal(f.truncated, true)
  assert.equal([...f.text].length, 8000)
  assert.match(f.text, /截断/)
  assert.deepEqual(fitContext('短', 8000), { text: '短', truncated: false })
  assert.equal(runIdOfTask('run-0a1b2c3d-1111-4222-8333-444455556666.call_0123456789abcdef01234567'), 'run-0a1b2c3d-1111-4222-8333-444455556666')
  assert.equal(runIdOfTask('task-1'), null)
  assert.equal(runIdOfTask(undefined), null)
})

test('画面帧头：0x06 + 采集时刻（16 kHz 采样数，uint64 小端）+ 标志；video 选项和协商结果的换算', () => {
  const h = videoFrameHeader({ source: 'screen', captureMs: 1500, keyframe: true })
  assert.equal(h.length, 10)
  assert.equal(h[0], 0x06)
  assert.equal(h.readBigUInt64LE(1), 24000n)
  assert.equal(h[9], 1)
  const c = videoFrameHeader({ source: 'camera', captureMs: 0.5, more: true, continuation: true })
  assert.deepEqual([c[0], c.readBigUInt64LE(1), c[9]], [0x05, 8n, 6])
  assert.throws(() => videoFrameHeader({ source: 'window' }), (e) => e.code === 'VOICE_CONFIG')
  assert.deepEqual(videoConfigure({ fps: 5, maxLongSide: 1920, bitrateKbps: 2500, keyframeIntervalMs: 2000, sampleLongSide: 960, sampleIntervalMs: 1000 }), {
    stream: { codecs: ['h264'], fps: 5, bitrate_kbps: 2500, keyframe_interval_ms: 2000, max_long_side: 1920 },
    max_long_side: 960,
    interval_ms: 1000,
  })
  // 2026-12-22 实测的回执：上传的长边和码率被压到 960、1200
  assert.deepEqual(negotiatedVideo({ video: { interval_ms: 1000, jpeg_quality: 0.85, max_long_side: 960, stream: { codec: 'h264', fps: 5, bitrate_kbps: 1200, keyframe_interval_ms: 2000, max_long_side: 960 } } }), {
    codec: 'h264', fps: 5, maxLongSide: 960, bitrateKbps: 1200, keyframeIntervalMs: 2000, sampleLongSide: 960, sampleIntervalMs: 1000, jpegQuality: 0.85,
  })
  assert.equal(negotiatedVideo({ video: { interval_ms: 1000 } }), null, '没协商出编码')
})

// ───────────────────────── 档案与工具表 ─────────────────────────

test('档案：缺省是函数调用、server 回执、normal、待机 20 秒；不合格的写法报 VOICE_CONFIG', async () => {
  const p = await loadVoiceProfile('moss-live')
  assert.equal(p.connector, 'moss-live')
  assert.equal(p.dispatch, 'transcript')
  assert.deepEqual(p.audio, { inputRate: 16000, outputRate: 24000 })
  assert.equal(p.capabilities.fullDuplex, true)
  assert.equal(p.capabilities.delegation, 'tool')
  assert.equal(p.capabilities.verbatim, true)
  assert.equal(p.capabilities.vision, 'screen')
  const s = readSettings(p)
  assert.equal(s.playback, 'server')
  assert.equal(s.scenario, 'normal')
  assert.equal(s.idleSeconds, 20)
  assert.deepEqual(s.names, { delegate: 'computer_task', stop: 'stop_task', end_conversation: 'end_conversation' })
  const bad = (patch) => assert.throws(() => readSettings({ ...p, ...patch, session: { ...p.session, ...(patch.session || {}) } }), (e) => e.code === 'VOICE_CONFIG')
  bad({ audio: { inputRate: 24000, outputRate: 24000 } })
  bad({ session: { quirks: { playback: 'speaker' } } })
  bad({ session: { quirks: { toolNames: { delegate: 'delegate' } } } })
  bad({ session: { standby: { idleSeconds: 3 } } })
  assert.equal(readSettings({ ...p, session: { ...p.session, standby: { idleSeconds: 0 } } }).idleSeconds, 0)
  assert.deepEqual(readSettings({ ...p, session: { ...p.session, handover: 'delegation' } }), s, '自己写的档案里多出来的键不看')
})

test('工具表：前台三个函数照 FRONT_TOOL_SPECS 声明、只改名字', () => {
  const { wire } = wireTools()
  assert.deepEqual(wire.map((t) => t.name), ['computer_task', 'stop_task', 'end_conversation'])
  for (const [i, spec] of FRONT_TOOL_SPECS.entries()) {
    assert.equal(wire[i].description, spec.description)
    assert.deepEqual(wire[i].parameters, spec.parameters)
    assert.equal(wire[i].execution_mode, 'async_effect')
    assert.equal(wire[i].read_only, false)
  }
})

// ───────────────────────── 建连 ─────────────────────────

test('建连：握手带密钥和 model；attach_session → session.update（说明原样）→ media.mode → media.configure → mic_state，回执到齐才返回', async () => {
  const instructions = '你是电脑的语音助手。\n用户要在电脑上做事时交出去，不要自己编结果。'
  const ctx = await setup({ instructions })
  const { fake, session, s } = ctx
  try {
    const hs = fake.handshakes[0]
    assert.equal(hs.path, '/v1/realtime')
    assert.equal(hs.query.model, 'moss-live-1.1')
    assert.equal(hs.headers.authorization, `Bearer ${KEY}`)
    await until(() => s.mic.length) // 最后这条没有回执，返回的时候可能还在路上
    assert.deepEqual(s.received.map((m) => m.action), ['attach_session', 'session.update', 'media.mode', 'media.configure', 'mic_state'])
    assert.deepEqual(s.received[0], { action: 'attach_session', session_id: null, delegation: { type: 'none' } })
    const upd = s.received[1].session
    assert.equal(upd.instructions, instructions)
    assert.deepEqual(upd.tools.map((t) => t.name), ['computer_task', 'stop_task', 'end_conversation'])
    assert.deepEqual(upd.scenario, { preset: 'normal' })
    assert.equal(upd.idle_timeout_s, 20)
    assert.equal('reply_language' in upd, false, '没给语言时跟随用户')
    assert.equal('wake_policy' in upd, false, '不设唤醒方式：会话一开始是活跃的')
    assert.deepEqual(s.received[2], { action: 'media.mode', binary_protocol: 'tagged-v1' })
    assert.deepEqual(s.received[3], {
      action: 'media.configure', input_audio: { format: 'pcm16', sample_rate: 16000 }, output_audio: { format: 'pcm16', sample_rate: 24000 }, playback: 'server',
    })
    assert.deepEqual(s.mic, [true])
    assert.deepEqual(session.audio, { inputRate: 16000, outputRate: 24000 })
    assert.equal(session.profile.id, 'moss-live')
    assert.equal(session.video, null)
    assert.equal(session.sessionId, s.id)
  } finally {
    await teardown(ctx)
  }
})

test('建连：语言 zh-CN → reply_language zh；provider 地址带不带 /v1 都接到 /v1/realtime', async () => {
  const fake = await startFakeMossLive({ apiKey: KEY })
  try {
    const profile = await profileWith()
    const base = fake.url.replace(/^ws/, 'http')
    const session = await connect({ profile, credentials: { apiKey: KEY, baseUrl: `${base}/v1` }, instructions: 'x', language: 'zh-CN', timing: FAST })
    const s = await fake.nextSession()
    assert.equal(fake.handshakes[0].path, '/v1/realtime')
    assert.equal(s.received[1].session.reply_language, 'zh')
    await session.close()
  } finally {
    await fake.close()
  }
})

test('握手 429（连接数已满）：退避重试，第三次成功；一直 429 时重试 3 次后报 VOICE_CONNECT，报错里没有密钥', async () => {
  const fake = await startFakeMossLive({ apiKey: KEY, handshakeStatuses: [429, 429] })
  try {
    const profile = await profileWith()
    const session = await connect({ profile, credentials: { apiKey: KEY, secrets: [KEY] }, instructions: 'x', url: fake.liveUrl, timing: FAST })
    assert.equal(fake.handshakes.length, 3)
    await fake.nextSession()
    await session.close()
  } finally {
    await fake.close()
  }
  const busy = await startFakeMossLive({ apiKey: KEY, rejectHandshake: 429 })
  try {
    const profile = await profileWith()
    const t0 = Date.now()
    await assert.rejects(connect({ profile, credentials: { apiKey: KEY, secrets: [KEY] }, instructions: 'x', url: busy.liveUrl, timing: FAST }),
      (e) => e.code === 'VOICE_CONNECT' && e.status === 429 && e.attempts === 4 && /连接数已满/.test(e.message) && !e.message.includes(KEY))
    assert.equal(busy.handshakes.length, 4)
    assert.ok(Date.now() - t0 < 1000, '总时长受 retryBudgetMs 限制')
  } finally {
    await busy.close()
  }
  // 缺省的退避（1、2、4 秒）加起来不超过 8 秒
  assert.ok(DEFAULT_TIMING.retryDelaysMs.reduce((a, b) => a + b, 0) <= DEFAULT_TIMING.retryBudgetMs)
})

test('密钥错 → VOICE_AUTH；余额不足（402）→ VOICE_CONNECT reason billing；报错里都没有密钥', async () => {
  const fake = await startFakeMossLive({ apiKey: 'sk-the-right-key-000000' })
  try {
    await assert.rejects(connect({ profile: await profileWith(), credentials: { apiKey: KEY, secrets: [KEY] }, url: fake.liveUrl, timing: FAST }),
      (e) => e.code === 'VOICE_AUTH' && !e.message.includes(KEY))
  } finally {
    await fake.close()
  }
  const poor = await startFakeMossLive({ apiKey: KEY, rejectHandshake: 402 })
  try {
    await assert.rejects(connect({ profile: await profileWith(), credentials: { apiKey: KEY, secrets: [KEY] }, url: poor.liveUrl, timing: FAST }),
      (e) => e.code === 'VOICE_CONNECT' && e.reason === 'billing' && /余额不足/.test(e.message) && !e.message.includes(KEY))
    assert.equal(poor.handshakes.length, 1, '402 不重试')
  } finally {
    await poor.close()
  }
})

test('配置被拒：session.updated 的 data.error 非空 → VOICE_PROTOCOL 带上那句；media.configured 报错同样；说明太长在连之前就报 VOICE_CONFIG', async () => {
  const fake = await startFakeMossLive({ apiKey: KEY, sessionUpdateError: 'invalid session configuration' })
  try {
    await assert.rejects(connect({ profile: await profileWith(), credentials: { apiKey: KEY }, url: fake.liveUrl, timing: FAST }),
      (e) => e.code === 'VOICE_PROTOCOL' && /invalid session configuration/.test(e.message))
  } finally {
    await fake.close()
  }
  const fake2 = await startFakeMossLive({ apiKey: KEY, mediaError: 'invalid output_audio.sample_rate' })
  try {
    await assert.rejects(connect({ profile: await profileWith(), credentials: { apiKey: KEY }, url: fake2.liveUrl, timing: FAST }),
      (e) => e.code === 'VOICE_PROTOCOL' && /sample_rate/.test(e.message))
  } finally {
    await fake2.close()
  }
  const fake3 = await startFakeMossLive({ apiKey: KEY })
  try {
    await assert.rejects(connect({ profile: await profileWith(), credentials: { apiKey: KEY }, url: fake3.liveUrl, instructions: '长'.repeat(16001) }),
      (e) => e.code === 'VOICE_CONFIG' && /太长/.test(e.message))
    assert.equal(fake3.handshakes.length, 0)
  } finally {
    await fake3.close()
  }
})

// ───────────────────────── 录下来的事件流 ─────────────────────────

test('录下来的一句（函数调用模式）：user_text → user_turn → 它开口 → delegate（turnId 对到那一句）→ 定稿', async () => {
  const ctx = await setup()
  const { s, rec } = ctx
  try {
    await s.replay(RECORDED.toolTurn, { scale: 0.01 })
    await until(() => rec.of('agent_text').some((e) => e.final), { what: '它那句定稿' })
    assert.deepEqual(rec.seq(), [
      'user_speech:start', 'user_text', 'user_text', 'user_text', 'user_text', 'user_text', 'user_speech:stop', 'user_text', 'agent_reply', 'user_turn',
      'agent_speech:start', 'agent_text', 'agent_text', 'delegate', 'agent_text', 'agent_speech:stop', 'agent_text', 'agent_text',
    ])
    const finals = rec.of('user_text').filter((e) => e.final)
    assert.deepEqual(finals.map((e) => [e.text, e.turnId]), [['帮我打开计算器，算一下十二乘以三十四等于多少。', '1']])
    assert.deepEqual(rec.of('user_turn'), [{ type: 'user_turn', turnId: '1', text: '帮我打开计算器，算一下十二乘以三十四等于多少。', addressed: true }])
    assert.deepEqual(rec.of('delegate'), [{ type: 'delegate', id: 'call-rec-task', request: '打开计算器，计算 12 乘以 34，并把结果显示出来。', mode: 'act', turnId: '1' }])
    const audio = rec.of('agent_audio')
    assert.equal(audio.length, 39, '3.9 秒，每块 100 毫秒')
    assert.ok(audio.every((a) => a.itemId === 'run-rec-ack' && a.pcm.length === 4800))
    assert.equal(rec.of('agent_text').at(-1).text, '好，这就去开计算器。\n\n正在开，算出来我告诉你。')
    assert.equal(rec.of('interrupted').length, 0)
  } finally {
    await teardown(ctx)
  }
})

test('resolve accepted：马上回 function_call_output、不跟 response.create（实测不会引出第二遍应答）；之后 say 走 instructions 和 speech', async () => {
  const ctx = await setup()
  const { s, session, rec } = ctx
  try {
    await s.replay(RECORDED.toolTurn, { scale: 0.01 })
    const del = await until(() => rec.of('delegate')[0])
    session.resolve(del.id, { status: 'accepted', text: '收到，已经交出去了。' })
    session.resolve(del.id, { status: 'accepted' }) // 第二次不算
    await until(() => s.outputs.length === 1)
    await sleep(30)
    assert.deepEqual(s.outputs, [{ callId: 'call-rec-task', output: '收到，已经交出去了。' }])
    assert.equal(sent(s, 'response.create').length, 0)
    await heard(s) // 它那句应声说完了，才不用排队
    assert.deepEqual(session.say({ text: '【后台·说给用户】计算器显示 408。' }), { via: 'instructions', queued: false })
    await until(() => sent(s, 'response.create').length === 1)
    await until(() => rec.of('agent_text').some((e) => e.final && /408/.test(e.text)))
    const r = session.say({ text: '计算器显示 408。', verbatim: true })
    assert.equal(r.via, 'speech')
    await until(() => sent(s, 'response.create').length === 2)
    assert.deepEqual(responses(s), [
      { instructions: '【后台·说给用户】计算器显示 408。', interrupt: false },
      { speech: '计算器显示 408。', interrupt: false },
    ])
    assert.ok(sent(s, 'response.create').every((m) => typeof m.event_id === 'string' && m.event_id.length <= 256))
  } finally {
    await teardown(ctx)
  }
})

test('resolve rejected：带文字 → 结果 + 确认写入之后 response.create { call_ids }；不带文字 → 只了结不出声', async () => {
  const ctx = await setup()
  const { s, session, rec } = ctx
  try {
    const a = s.functionCall({ name: 'computer_task', args: { request: '删掉这个文件' } })
    const b = s.functionCall({ name: 'computer_task', args: { request: '发给张三' } })
    await until(() => rec.of('delegate').length === 2)
    session.resolve(a, { status: 'rejected', text: '没有交出去：需要用户在屏幕上点按钮确认。' })
    await until(() => sent(s, 'response.create').length === 1)
    const order = s.log.filter((l) => l.dir === 'in').map((l) => l.action)
    assert.ok(order.indexOf('conversation.item.create') < order.indexOf('response.create'))
    const created = s.log.findIndex((l) => l.dir === 'out' && l.action === 'conversation.item.created')
    const create = s.log.findIndex((l) => l.dir === 'in' && l.action === 'response.create')
    assert.ok(created < create, '确认写入之后才请求回应')
    assert.deepEqual(responses(s)[0], { call_ids: [a] })
    session.resolve(b, { status: 'rejected' })
    await until(() => s.outputs.length === 2)
    await sleep(30)
    assert.deepEqual(s.outputs[1], { callId: b, output: '没有交出去。' })
    assert.equal(sent(s, 'response.create').length, 1, '不带文字的拒绝不出声')
  } finally {
    await teardown(ctx)
  }
})

test('say 时函数调用还没回：结果写进那次调用并请求回应；之后的 resolve 什么都不发', async () => {
  const ctx = await setup()
  const { s, session, rec } = ctx
  try {
    const id = s.functionCall({ name: 'computer_task', args: { request: '打开计算器', mode: 'guide' } })
    await until(() => rec.of('delegate').length === 1)
    assert.equal(rec.of('delegate')[0].mode, 'guide')
    assert.deepEqual(session.say({ text: '计算器在程序坞里。' }), { via: 'call', id })
    await until(() => sent(s, 'response.create').length === 1)
    assert.deepEqual(s.outputs, [{ callId: id, output: '计算器在程序坞里。' }])
    assert.deepEqual(responses(s)[0], { call_ids: [id] })
    session.resolve(id, { status: 'accepted', text: '收到。' })
    await sleep(30)
    assert.equal(s.outputs.length, 1)
  } finally {
    await teardown(ctx)
  }
})

test('一字不差的长播报：超过 2000 字按句子拆成几条，一条说完再发下一条，接起来就是原文', async () => {
  const ctx = await setup()
  const { s, session } = ctx
  try {
    const text = '第一段结果。'.repeat(500)
    const r = session.say({ text, verbatim: true })
    assert.ok(r.pieces >= 2)
    // 没有回应在进行时第一条马上发；后面的排队，等前一条 response.ended 再发（不叠上去）
    assert.equal(sent(s, 'response.create').length, 0)
    await until(() => sent(s, 'response.create').length === 1)
    assert.equal(r.queued, true)
    await until(() => sent(s, 'response.create').length === r.pieces, { what: '几条都发出去' })
    assert.equal(s.dropped.length, 0)
    const speech = responses(s).map((x) => x.speech)
    assert.ok(speech.every((p) => [...p].length <= 2000))
    assert.equal(speech.join(''), text)
  } finally {
    await teardown(ctx)
  }
})

test('answered：历史里记一句它说过的话（role assistant），不请求回应、不出声', async () => {
  const ctx = await setup()
  const { s, session } = ctx
  try {
    session.answered({ text: '好。' })
    session.answered({ text: ' ' })
    await until(() => sent(s, 'conversation.item.create').length === 1)
    await sleep(30)
    const [m] = sent(s, 'conversation.item.create')
    assert.deepEqual([m.item.type, m.item.role, m.item.content], ['message', 'assistant', '好。'])
    assert.equal(sent(s, 'conversation.item.create').length, 1)
    assert.equal(sent(s, 'response.create').length, 0)
    assert.equal(s.log.some((l) => l.dir === 'out' && l.action === 'error'), false)
  } finally {
    await teardown(ctx)
  }
})

test('note：session.thinking.append，不请求回应；超过 2000 字截断', async () => {
  const ctx = await setup()
  const { s, session } = ctx
  try {
    assert.deepEqual(session.note({ text: '【后台·仅供了解】正在打开计算器。' }), { via: 'thinking' })
    session.note({ text: '步骤。'.repeat(1000) })
    await until(() => s.appends.length === 2)
    await sleep(30)
    assert.deepEqual(s.appends[0], { kind: 'thinking', content: '【后台·仅供了解】正在打开计算器。', eventId: s.appends[0].eventId })
    assert.ok([...s.appends[1].content].length <= 2000)
    assert.equal(sent(s, 'response.create').length, 0)
    assert.equal(s.log.filter((l) => l.dir === 'out' && l.action === 'response.created').length, 0)
  } finally {
    await teardown(ctx)
  }
})

test('录下来的“停”：它应一声、调 stop_task → stop 事件，调用马上了结、不请求回应；end_conversation → end；同一调用在 response.done 里再出现不重复', async () => {
  const ctx = await setup()
  const { s, rec } = ctx
  try {
    await s.replay(RECORDED.stopTurn, { scale: 0.01 })
    await until(() => rec.of('stop').length === 1)
    assert.deepEqual(rec.of('stop'), [{ type: 'stop', id: 'call-rec-stop' }])
    assert.deepEqual(rec.of('user_turn').map((e) => [e.turnId, e.text, e.addressed]), [['2', '停。', true]])
    await until(() => s.outputs.length === 1)
    assert.deepEqual(s.outputs, [{ callId: 'call-rec-stop', output: '已经停下了。' }])
    const end = s.functionCall({ name: 'end_conversation', args: {} })
    s.responseDone([end, 'call-rec-stop'])
    await until(() => rec.of('end').length === 1)
    await sleep(30)
    assert.deepEqual(rec.of('end'), [{ type: 'end', id: end }])
    assert.equal(rec.of('stop').length, 1)
    assert.equal(sent(s, 'response.create').length, 0)
  } finally {
    await teardown(ctx)
  }
})

test('user_turn：no_response → addressed false；没有 turn 的 input.completed 不发；input.completed 先到时等定稿文字；先不回应后回应再发一次', async () => {
  const ctx = await setup()
  const { s, rec } = ctx
  try {
    s.userTurn({ turn: '1', text: '嗯，对。', outcome: 'no_response' })
    s.send('input.completed', { outcome: 'no_response' })
    await until(() => rec.of('user_turn').length === 1)
    assert.deepEqual(rec.of('user_turn')[0], { type: 'user_turn', turnId: '1', text: '嗯，对。', addressed: false })
    // input.completed 比定稿先到
    s.send('input.transcript.updated', { stable_text: '帮我', text: '帮我', turn: '2' })
    s.send('input.completed', { outcome: 'response', run_id: 'run-x', turn: '2' })
    await sleep(20)
    assert.equal(rec.of('user_turn').length, 1)
    s.send('input.transcript.done', { text: '帮我查一下天气。', turn: '2' })
    await until(() => rec.of('user_turn').length === 2)
    assert.deepEqual(rec.of('user_turn')[1], { type: 'user_turn', turnId: '2', text: '帮我查一下天气。', addressed: true })
    // 定稿迟迟不来：等 turnTextWaitMs 后用最后一版文字
    s.send('input.transcript.updated', { stable_text: '打开', text: '打开日历', turn: '3' })
    s.send('input.completed', { outcome: 'response', run_id: 'run-y', turn: '3' })
    await until(() => rec.of('user_turn').length === 3, { timeoutMs: 1000 })
    assert.equal(rec.of('user_turn')[2].text, '打开日历')
    // 修订：发 user_turn 之前到的修订会用上
    s.send('input.transcript.done', { text: '这是食内的。', turn: '4' })
    s.send('input.transcript.revised', { text: '这是市内的。', previous: '这是食内的。', turn: '4' })
    s.send('input.completed', { outcome: 'no_response', turn: '4' })
    await until(() => rec.of('user_turn').length === 4)
    assert.equal(rec.of('user_turn')[3].text, '这是市内的。')
    // 同一句先说不回应、后来又回应
    s.send('input.completed', { outcome: 'response', run_id: 'run-z', turn: '4' })
    await until(() => rec.of('user_turn').length === 5)
    assert.equal(rec.of('user_turn')[4].addressed, true)
    // 定稿之后的迟到更新不再发
    const n = rec.of('user_text').length
    s.send('input.transcript.updated', { stable_text: '迟到', text: '迟到的', turn: '2' })
    await sleep(20)
    assert.equal(rec.of('user_text').length, n)
  } finally {
    await teardown(ctx)
  }
})

test('录下来的插话：服务器叫停 → interrupted 只发一次，定稿是用户听到的部分，之后到的声音丢掉；插话本身 addressed false；之后上层 interrupt 不再发 response.cancel', async () => {
  const ctx = await setup()
  const { s, session, rec } = ctx
  try {
    await s.replay(RECORDED.bargeIn, { scale: 0.01 })
    await until(() => rec.of('user_turn').length === 1)
    assert.deepEqual(rec.of('interrupted'), [{ type: 'interrupted', itemId: 'run-rec-long', reason: 'barge-in' }])
    const finals = rec.of('agent_text').filter((e) => e.final)
    assert.deepEqual(finals.map((e) => e.text), ['下面说一下今天的天气：上午晴，气'])
    const i = rec.events.findIndex((e) => e.type === 'interrupted')
    assert.equal(rec.events.slice(i).filter((e) => e.type === 'agent_audio').length, 0, '叫停之后到的声音作废')
    assert.equal(rec.events.slice(0, i).filter((e) => e.type === 'agent_audio').length, 45)
    assert.deepEqual(rec.of('user_turn')[0], { type: 'user_turn', turnId: '2', text: '等一下，先别说了。', addressed: false })
    session.interrupt({ playedMs: 3500, itemId: 'run-rec-long' })
    await sleep(20)
    assert.equal(sent(s, 'response.cancel').length, 0)
  } finally {
    await teardown(ctx)
  }
})

test('本机打断：它正在说时 interrupt() → response.cancel；服务器回的叫停不再发 interrupted；之后的声音丢掉', async () => {
  const ctx = await setup()
  const { s, session, rec } = ctx
  try {
    s.send('response.created', { kind: 'speech', run_id: 'run-a', turn_id: '1' })
    s.send('response.audio.started', { kind: 'speech', run_id: 'run-a', turn_id: '1' })
    s.audio({ runId: 'run-a', ms: 300 })
    await until(() => rec.of('agent_audio').length === 3)
    session.interrupt({ playedMs: 120 })
    await until(() => sent(s, 'response.cancel').length === 1)
    assert.deepEqual(sent(s, 'response.cancel')[0], { action: 'response.cancel', run_id: 'run-a' })
    s.audio({ runId: 'run-a', ms: 200 })
    await sleep(30)
    assert.equal(rec.of('interrupted').length, 0, '上层自己打断的那句不再发 interrupted')
    assert.equal(rec.of('agent_audio').length, 3)
    assert.deepEqual(rec.seq(['agent_speech']), ['agent_speech:start', 'agent_speech:stop'])
    assert.equal(sent(s, 'playback.stopped').length, 0, 'server 回执不用报放到哪儿')
  } finally {
    await teardown(ctx)
  }
})

test('它自己要回应一句话：出声之前先报 agent_reply；这时叫停，之后的声音和字幕都丢掉，要说的话等它收完马上说', async () => {
  const ctx = await setup({ fakeOpts: { onCancel: 'hold' } })
  const { s, session, rec } = ctx
  try {
    s.send('response.created', { kind: 'speech', run_id: 'run-a', turn_id: '1' })
    s.send('response.created', { kind: 'speech', run_id: 'run-a', turn_id: '1' }) // 重发的
    await until(() => rec.of('agent_reply').length === 1)
    assert.deepEqual(rec.of('agent_reply'), [{ type: 'agent_reply', turnId: '1', itemId: 'run-a' }])
    session.interrupt({ itemId: 'run-a' })
    session.say({ text: '现在是全部状态', verbatim: true })
    await until(() => sent(s, 'response.cancel').length === 1)
    assert.deepEqual(sent(s, 'response.cancel')[0], { action: 'response.cancel', run_id: 'run-a' })
    // 已经在路上的
    s.send('response.audio.started', { kind: 'speech', run_id: 'run-a', turn_id: '1' })
    s.audio({ runId: 'run-a', ms: 200 })
    s.send('output.transcript.updated', { run_id: 'run-a', text: '好，' })
    await sleep(30)
    assert.deepEqual(responses(s), [], '它还没收完：紧跟着取消发的会被吞掉')
    s.send('response.interrupted', { reason: 'client', run_id: 'run-a', text: '好，' })
    await until(() => responses(s).length === 1)
    assert.deepEqual(responses(s), [{ speech: '现在是全部状态', interrupt: false }])
    await until(() => rec.of('agent_speech').length > 0)
    assert.equal(rec.events.filter((e) => e.itemId === 'run-a' && e.type !== 'agent_reply').length, 0)
    assert.equal(rec.of('agent_reply').length, 1, '我们让它说的那句不算')
  } finally {
    await teardown(ctx)
  }
})

test('服务器自己把还没出声的回应撤了：agent_reply 带 withdrawn；我们叫停的、出过声的不算', async () => {
  const ctx = await setup({ fakeOpts: { onCancel: 'hold' } })
  const { s, session, rec } = ctx
  const ended = (run_id, status = 'aborted') => s.send('response.ended', { run_id, status, turn_id: '1' })
  try {
    s.send('response.created', { kind: 'speech', run_id: 'run-a', turn_id: '1' })
    ended('run-a')
    s.send('response.created', { kind: 'speech', run_id: 'run-b', turn_id: '2' })
    await until(() => rec.of('agent_reply').length === 3)
    session.interrupt({ itemId: 'run-b' })
    ended('run-b')
    s.send('response.created', { kind: 'speech', run_id: 'run-c', turn_id: '3' })
    s.send('response.audio.started', { kind: 'speech', run_id: 'run-c', turn_id: '3' })
    s.audio({ runId: 'run-c', ms: 40 })
    ended('run-c')
    await until(() => rec.of('agent_speech').length > 0)
    await sleep(30)
    assert.deepEqual(rec.of('agent_reply').map((e) => [e.itemId, e.withdrawn === true]), [['run-a', false], ['run-a', true], ['run-b', false], ['run-c', false]])
  } finally {
    await teardown(ctx)
  }
})

test('client 回执：按时长模拟播放逐段回执、一句完了回 playback.completed；被打断时先补齐放完的块，再报队首块放了多少', async () => {
  const ctx = await setup({ profilePatch: { session: { quirks: { playback: 'client' } } } })
  const { s, session, rec } = ctx
  try {
    assert.equal(s.media.playback, 'client')
    s.send('response.created', { kind: 'speech', run_id: 'run-c', turn_id: '1' })
    s.send('response.audio.started', { kind: 'speech', run_id: 'run-c', turn_id: '1' })
    s.audio({ runId: 'run-c', ms: 60, chunkMs: 20 })
    s.send('response.audio.done', { run_id: 'run-c', turn_id: '1' })
    await until(() => s.playback.some((p) => p.action === 'playback.completed'), { what: 'playback.completed' })
    assert.deepEqual(s.playback.map((p) => p.action), ['playback.chunk.completed', 'playback.chunk.completed', 'playback.chunk.completed', 'playback.completed'])
    assert.ok(s.playback.every((p) => p.run_id === 'run-c' && p.turn_id === '1'))
    // 第二句放到 30 毫秒时被本机打断：第一块（0–20）补回执，第二块报 10 毫秒
    s.send('response.created', { kind: 'speech', run_id: 'run-d', turn_id: '2' })
    s.send('response.audio.started', { kind: 'speech', run_id: 'run-d', turn_id: '2' })
    s.audio({ runId: 'run-d', ms: 1000, chunkMs: 200 })
    await until(() => rec.of('agent_audio').filter((a) => a.itemId === 'run-d').length === 5)
    const before = s.playback.length
    session.interrupt({ playedMs: 250, itemId: 'run-d' })
    await until(() => s.playback.some((p) => p.action === 'playback.stopped'))
    const after = s.playback.slice(before)
    assert.deepEqual(after.map((p) => p.action), ['playback.chunk.completed', 'playback.stopped'])
    assert.equal(after[1].played_audio_ms, 50)
    assert.equal(after[1].reason, 'interrupted')
    assert.deepEqual(sent(s, 'response.cancel').map((m) => m.run_id), ['run-d'])
  } finally {
    await teardown(ctx)
  }
})

test('client 回执：服务器叫停而上层一直不报时，按模拟的进度报 playback.stopped', async () => {
  const ctx = await setup({ profilePatch: { session: { quirks: { playback: 'client' } } } })
  const { s, rec } = ctx
  try {
    s.send('response.created', { kind: 'speech', run_id: 'run-e', turn_id: '1' })
    s.send('response.audio.started', { kind: 'speech', run_id: 'run-e', turn_id: '1' })
    s.audio({ runId: 'run-e', ms: 2000, chunkMs: 500 })
    await until(() => rec.of('agent_audio').length === 4)
    s.audioStop('run-e', { reason: 'barge-in' })
    await until(() => rec.of('interrupted').length === 1)
    await until(() => s.playback.some((p) => p.action === 'playback.stopped'), { timeoutMs: 1000 })
    const stopped = s.playback.find((p) => p.action === 'playback.stopped')
    assert.ok(stopped.played_audio_ms >= 0 && stopped.played_audio_ms < 500)
  } finally {
    await teardown(ctx)
  }
})

// ───────────────────────── 说的话排队 ─────────────────────────

test('说的话要等那次回应结束：“交出去”的调用回了结果之后紧跟着的一句，等 response.ended 才发，不会被吞', async () => {
  // responseStartWaitMs 调得很大：要是还在等“续答的 response.created”，这条测试会超时
  const ctx = await setup({ connectOpts: { timing: { ...FAST, responseStartWaitMs: 5000 } }, fakeOpts: { replyDelayMs: 80 } })
  const { s, session, rec } = ctx
  try {
    const id = s.functionCall({ name: 'computer_task', args: { request: '把备注改成明天下午' }, mode: 'sync' })
    await until(() => rec.of('delegate').length === 1)
    assert.equal(session.say({ text: '备注改好了。' }).via, 'call')
    assert.deepEqual(session.say({ text: '还要保存吗？', verbatim: true }), { via: 'speech', pieces: 1, queued: true })
    await until(() => sent(s, 'response.create').length === 2, { timeoutMs: 1000, what: '下一句发出去' })
    assert.equal(s.dropped.length, 0, '没有被吞')
    assert.deepEqual(responses(s), [{ call_ids: [id] }, { speech: '还要保存吗？', interrupt: false }])
    // 续答不另开回应：结束的是发出调用的那次回应，下一句排在它结束之后
    const callRun = s.calls.get(id).data.response_id
    assert.equal(s.log.filter((l) => l.dir === 'out' && l.action === 'response.created' && l.data.client_event_id === sent(s, 'response.create')[0].event_id).length, 0)
    const endedAt = s.log.findIndex((l) => l.dir === 'out' && l.action === 'response.ended' && l.data.run_id === callRun)
    const nextAt = s.log.findIndex((l) => l.dir === 'in' && l.action === 'response.create' && l.data.response?.speech)
    assert.ok(endedAt >= 0 && endedAt < nextAt, '等发出调用的那次回应结束才发')
  } finally {
    await teardown(ctx)
  }
})

test('排队的一句最多等 queueMaxWaitMs：回应一直不结束时照发', async () => {
  const ctx = await setup({ connectOpts: { timing: { ...FAST, queueMaxWaitMs: 120 } }, fakeOpts: { dropStacked: false } })
  const { s, session } = ctx
  try {
    s.userTurn({ turn: '1', text: '你好。' }) // 这次回应一直不结束
    await heard(s)
    const from = Date.now()
    assert.equal(session.say({ text: '做完了。', verbatim: true }).queued, true)
    await until(() => sent(s, 'response.create').length === 1, { timeoutMs: 1000 })
    assert.ok(Date.now() - from >= 110, '等够了才发')
  } finally {
    await teardown(ctx)
  }
})

// ───────────────────────── 待机、画面、静音、关闭 ─────────────────────────

test('录下来的待机中开口：首字不丢，照常应答；档案关掉待机时不发 idle_timeout_s', async () => {
  const ctx = await setup()
  const { s, rec } = ctx
  try {
    await s.replay(RECORDED.standbyWake, { scale: 0.01 })
    await until(() => rec.of('agent_text').some((e) => e.final))
    assert.equal(rec.of('user_turn')[0].text, '你好，你能听到我说话吗？')
    assert.deepEqual(rec.seq(['user_turn', 'agent_speech']), ['user_turn', 'agent_speech:start', 'agent_speech:stop'])
  } finally {
    await teardown(ctx)
  }
  const off = await setup({ profilePatch: { session: { standby: { idleSeconds: 0 } } } })
  try {
    assert.equal('idle_timeout_s' in off.s.received[1].session, false)
  } finally {
    await teardown(off)
  }
})

test('屏幕画面：给了 video 才协商（结果在 session.video）；setVideo 发 video.state；帧头按 16 kHz 采样数打包；打开后第一帧必须是关键帧', async () => {
  const video = { fps: 5, maxLongSide: 1920, bitrateKbps: 2500, keyframeIntervalMs: 2000, sampleLongSide: 960, sampleIntervalMs: 1000 }
  const ctx = await setup({ connectOpts: { video } })
  const { s, session } = ctx
  try {
    assert.deepEqual(s.media.video, { stream: { codecs: ['h264'], fps: 5, bitrate_kbps: 2500, keyframe_interval_ms: 2000, max_long_side: 1920 }, max_long_side: 960, interval_ms: 1000 })
    assert.deepEqual({ ...session.video }, { codec: 'h264', fps: 5, maxLongSide: 960, bitrateKbps: 1200, keyframeIntervalMs: 2000, sampleLongSide: 960, sampleIntervalMs: 1000, jpegQuality: 0.75 })
    const frame = Buffer.from([0, 0, 0, 1, 0x09, 0xf0, 0, 0, 0, 1, 0x67, 1, 2, 3])
    assert.equal(session.appendVideo({ source: 'screen', data: frame, keyframe: true, captureMs: 0 }), false, '没打开时不发')
    assert.equal(session.setVideo({ source: 'screen', enabled: true }), true)
    assert.equal(session.appendVideo({ source: 'screen', data: frame, keyframe: false, captureMs: 1000 }), false, '第一帧不是关键帧，丢掉')
    assert.equal(session.appendVideo({ source: 'screen', data: frame, keyframe: true, captureMs: 1500 }), true)
    assert.equal(session.appendVideo({ source: 'screen', data: Buffer.from([0, 0, 0, 1, 0x41]), keyframe: false, captureMs: 1566.5 }), true)
    session.setVideo({ source: 'screen', enabled: false })
    assert.equal(session.appendVideo({ source: 'screen', data: frame, keyframe: true, captureMs: 2000 }), false)
    await until(() => s.videoState.length === 2 && s.videoFrames.length === 2)
    assert.deepEqual(s.videoState, [{ source: 'screen', enabled: true }, { source: 'screen', enabled: false }])
    assert.deepEqual(s.videoFrames.map((f) => [f.tag, f.samples, f.flags, f.data.length]), [[0x06, 24000n, 1, frame.length], [0x06, 25064n, 0, 5]])
    assert.ok(s.videoFrames[0].data.equals(frame))
  } finally {
    await teardown(ctx)
  }
  // 档案说看不了屏幕时，给了 video 也不协商
  const none = await setup({ profilePatch: { capabilities: { vision: 'none' } }, connectOpts: { video } })
  try {
    assert.equal('video' in none.s.media, false)
    assert.equal(none.session.video, null)
    assert.equal(none.session.setVideo({ source: 'screen', enabled: true }), false)
  } finally {
    await teardown(none)
  }
})

test('上行音频：每帧前面加 0x00；奇数字节截掉；静音时发 mic_state false 并且不上送', async () => {
  const ctx = await setup()
  const { s, session } = ctx
  try {
    const pcm = Buffer.alloc(640, 1)
    session.appendAudio(pcm)
    session.appendAudio(Buffer.alloc(641, 2))
    await until(() => s.binaryFrames.length === 2)
    assert.equal(s.binaryFrames[0][0], 0x00)
    assert.equal(s.binaryFrames[0].length, 641)
    assert.ok(s.audioFrames[0].equals(pcm))
    assert.equal(s.audioFrames[1].length, 640)
    session.setMuted(true)
    session.appendAudio(pcm)
    session.setMuted(false)
    session.appendAudio(pcm)
    await until(() => s.mic.length === 3 && s.binaryFrames.length === 3)
    assert.deepEqual(s.mic, [true, false, true])
  } finally {
    await teardown(ctx)
  }
})

test('关闭：session.close → session.closed 的用量 → close；服务器到时长上限主动结束 → error（limit）+ close；断网 → error（dropped）+ close', async () => {
  const ctx = await setup()
  const { s, session, rec } = ctx
  try {
    const p = session.close('done')
    assert.equal(session.close(), p, '重复关闭是同一个 Promise')
    await p
    assert.ok(sent(s, 'session.close').length === 1)
    assert.deepEqual(rec.seq(['usage', 'close']), ['usage', 'close'])
    const u = rec.of('usage')[0]
    assert.equal(u.vendor, 'moss')
    assert.equal(u.final, true)
    assert.equal(u.seconds, 12)
    assert.equal(u.standby_audio_duration_ms, 3000)
    assert.deepEqual(rec.of('close')[0], { type: 'close', code: 1000, reason: 'done' })
  } finally {
    await ctx.fake.close()
  }
  const lim = await setup()
  try {
    lim.s.serverClose({ reason: 'max duration reached' })
    await until(() => lim.rec.of('close').length === 1)
    assert.deepEqual(lim.rec.seq(['usage', 'error', 'close']), ['usage', 'error', 'close'])
    const e = lim.rec.of('error')[0]
    assert.equal(e.fatal, true)
    assert.equal(e.reason, 'limit')
    assert.equal(lim.rec.of('close')[0].reason, 'limit')
  } finally {
    await lim.fake.close()
  }
  const drop = await setup()
  try {
    drop.s.terminate()
    await until(() => drop.rec.of('close').length === 1)
    assert.equal(drop.rec.of('error')[0].reason, 'dropped')
    assert.equal(drop.rec.of('error')[0].fatal, true)
    assert.equal(drop.rec.of('close')[0].reason, 'dropped')
  } finally {
    await drop.fake.close()
  }
})

test('服务器的 error 事件 → 非致命的 error（不含密钥）；没声明的函数被调用 → error 并了结那次调用', async () => {
  const ctx = await setup()
  const { s, rec } = ctx
  try {
    s.error('presentation_capacity', `too many results ${KEY}`)
    s.functionCall({ name: 'format_disk', args: {} })
    await until(() => rec.of('error').length === 2)
    assert.deepEqual([rec.of('error')[0].code, rec.of('error')[0].fatal, rec.of('error')[0].vendorCode], ['VOICE_CONNECT', false, 'presentation_capacity'])
    assert.ok(!rec.of('error')[0].message.includes(KEY))
    assert.match(rec.of('error')[1].message, /没有声明的函数/)
    await until(() => s.outputs.length === 1)
  } finally {
    await teardown(ctx)
  }
})

test('经 createVoiceSession(\'moss-live\')：读 profiles/ 里的档案，连到假服务器', async () => {
  const fake = await startFakeMossLive({ apiKey: KEY })
  try {
    const session = await createVoiceSession('moss-live', { instructions: '你好', credentials: { apiKey: KEY, baseUrl: 'https://api.mosi.cn' }, url: fake.liveUrl })
    const s = await fake.nextSession()
    assert.equal(session.profile.id, 'moss-live')
    assert.equal(session.profile.dispatch, 'transcript')
    assert.equal(s.received[1].session.instructions, '你好')
    await session.close()
  } finally {
    await fake.close()
  }
})
