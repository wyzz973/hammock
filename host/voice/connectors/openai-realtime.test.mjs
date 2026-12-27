/**
 * openai-realtime 协议族的测试：全部对着本机的假服务器（testing/fake-openai-realtime.mjs），不连网。
 * 断言两样东西：VoiceSession 发出的事件和顺序；连接器发给服务器的内容。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createVoiceSession } from '../index.mjs'
import { FRONT_TOOL_SPECS } from './base.mjs'
import { buildSession, vendorQuirks, classifyServerError, SAY_PREFIX, NOTE_PREFIX } from './openai-realtime.mjs'
import { startFakeRealtime, pcmOfMs } from './testing/fake-openai-realtime.mjs'

const KEY = 'sk-test-0123456789abcdef'
const fakes = []
after(() => Promise.all(fakes.map((f) => f.close())))

async function fake(options = {}) {
  const f = await startFakeRealtime({ apiKey: KEY, ...options })
  fakes.push(f)
  return f
}

const BASE_CAPS = { fullDuplex: false, delegation: 'tool', truncate: true, serverAec: false }
function profile(overrides = {}) {
  const { quirks, session, capabilities, ...rest } = overrides
  return {
    id: 'test-openai', label: '测试', vendor: 'openai', provider: 'openai', connector: 'openai-realtime', model: 'gpt-realtime-2.1',
    audio: { inputRate: 24000, outputRate: 24000 },
    capabilities: { ...BASE_CAPS, ...(capabilities || {}) },
    session: { voice: 'marin', maxMinutes: 60, ...(session || {}), quirks: { autoResponseMs: 60, createdWaitMs: 300, configTimeoutMs: 1500, ...(quirks || {}) } },
    tier: 'untested',
    ...rest,
  }
}

/** 记下会话发出的全部事件（按顺序）。 */
function record(session) {
  const log = []
  for (const type of ['user_speech', 'user_text', 'user_turn', 'agent_speech', 'agent_audio', 'agent_text', 'interrupted', 'delegate', 'stop', 'end', 'usage', 'error', 'close']) {
    session.on(type, (payload) => log.push({ type, ...payload }))
  }
  return log
}

async function until(pred, { timeoutMs = 1500, what = '条件' } = {}) {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒没等到${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function open(f, p = profile(), extra = {}) {
  const session = await createVoiceSession(p.id, {
    profile: p,
    credentials: { apiKey: KEY, baseUrl: 'https://unused.example/v1' },
    url: f.url,
    instructions: '你是语音前台。',
    language: 'zh',
    ...extra,
  })
  const s = await f.nextSession()
  return { session, s, log: record(session) }
}

const sentTypes = (s) => s.received.map((m) => m.type).filter((t) => t !== 'input_audio_buffer.append')

// ───────────────────────── 连接和会话配置 ─────────────────────────

test('OpenAI：会话配置的内容，配置被接受之后 connect 才返回', async () => {
  const f = await fake({ configDelayMs: 80 })
  const t0 = Date.now()
  const { session, s } = await open(f, profile({ quirks: { reasoningEffort: 'low' } }))
  assert.ok(Date.now() - t0 >= 75, 'session.updated 之前不应返回')
  assert.equal(s.request.headers.authorization, `Bearer ${KEY}`)
  assert.equal(s.request.query.model, 'gpt-realtime-2.1')
  const c = s.config
  assert.equal(c.type, 'realtime')
  assert.equal(c.instructions, '你是语音前台。', '说明文字原样放进去')
  assert.deepEqual(c.output_modalities, ['audio'])
  assert.deepEqual(c.audio.input.format, { type: 'audio/pcm', rate: 24000 })
  assert.deepEqual(c.audio.output.format, { type: 'audio/pcm', rate: 24000 })
  assert.equal(c.audio.output.voice, 'marin')
  assert.deepEqual(c.audio.input.transcription, { model: 'gpt-transcribe', languages: ['zh', 'en'] })
  assert.equal(c.audio.input.turn_detection.type, 'semantic_vad')
  assert.equal(c.audio.input.turn_detection.interrupt_response, true)
  assert.equal(c.tool_choice, 'auto')
  assert.deepEqual(c.reasoning, { effort: 'low' })
  assert.deepEqual(c.tools.map((t) => t.name), FRONT_TOOL_SPECS.map((t) => t.name))
  assert.equal(c.tools[0].type, 'function')
  assert.deepEqual(c.tools[0].parameters.required, ['request'])
  assert.deepEqual(session.audio, { inputRate: 24000, outputRate: 24000 })
  assert.equal(session.video, null, '档案没有 vision：按约定 video 为 null')
  session.setVideo({ source: 'screen', enabled: true })
  session.appendVideo({ source: 'screen', data: Buffer.alloc(4), keyframe: true, captureMs: 0 })
  await session.close()
})

test('握手 401：VOICE_AUTH，信息里没有密钥；404：VOICE_CONNECT', async () => {
  const f = await fake()
  await assert.rejects(
    createVoiceSession('x', { profile: profile(), credentials: { apiKey: 'sk-wrong-key-abcdefghijkl', baseUrl: 'https://x' }, url: f.url, instructions: '' }),
    (err) => err.code === 'VOICE_AUTH' && err.status === 401 && !err.message.includes('sk-wrong-key-abcdefghijkl') && /401/.test(err.message),
  )
  const g = await fake({ rejectHandshake: 404 })
  await assert.rejects(
    createVoiceSession('x', { profile: profile(), credentials: { apiKey: KEY, baseUrl: 'https://x' }, url: g.url, instructions: '' }),
    (err) => err.code === 'VOICE_CONNECT' && err.status === 404 && /404/.test(err.message),
  )
})

test('配置被拒：error 事件映射成错误码；连接在配置被接受之前断开', async () => {
  const f = await fake({ rejectConfig: { type: 'invalid_request_error', code: 'invalid_value', message: 'Invalid value: audio.input.format' } })
  await assert.rejects(open(f), (err) => err.code === 'VOICE_PROTOCOL' && /会话配置被拒绝/.test(err.message))
  const g = await fake({ rejectConfig: { type: 'invalid_request_error', code: 'model_not_found', message: 'The model gpt-realtime-9 does not exist' } })
  await assert.rejects(open(g), (err) => err.code === 'VOICE_CONFIG' && /模型名/.test(err.message))
  const h = await fake({ closeOnConfig: { code: 1011, reason: 'boom' } })
  await assert.rejects(open(h), (err) => err.code === 'VOICE_CONNECT' && /1011/.test(err.message))
})

test('配置之后服务器回的是第二条 session.created（阶跃文档的样例）：也算配置被接受', async () => {
  const f = await fake({ dialect: 'stepfun', configDelayMs: 2000 })
  const p = profile({ vendor: 'stepfun', provider: 'stepfun', model: 'stepaudio-3-realtime', capabilities: { truncate: false } })
  const opening = createVoiceSession(p.id, { profile: p, credentials: { apiKey: KEY, baseUrl: 'https://x' }, url: f.url, instructions: '' })
  const s = await f.nextSession()
  await s.waitConfig()
  s.send({ type: 'session.created', session: { id: 'sess_fake', object: 'realtime.session' } })
  const session = await opening
  await session.close()
})

test('等不到 session.created 也会发配置', async () => {
  const f = await fake({ sendCreated: false })
  const { session, s } = await open(f, profile({ quirks: { createdWaitMs: 50 } }))
  assert.equal(s.config.type, 'realtime')
  await session.close()
})

// ───────────────────────── 上行、下行 ─────────────────────────

test('上行：appendAudio 送 base64 的 PCM；静音时不送', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  const pcm = pcmOfMs(20)
  session.appendAudio(pcm)
  await until(() => s.audioBytesIn === pcm.length, { what: '音频到达' })
  const append = s.received.find((m) => m.type === 'input_audio_buffer.append')
  assert.equal(append.audio, pcm.toString('base64'))
  session.setMuted(true)
  session.appendAudio(pcm)
  session.setMuted(false)
  session.appendAudio(pcm)
  await until(() => s.audioBytesIn === pcm.length * 2, { what: '第二帧' })
  await sleep(20)
  assert.equal(s.audioBytesIn, pcm.length * 2, '静音那一帧不该送出去')
  await session.close()
})

test('下行：用户的话、它的声音和文字、轮次、用量，顺序正确', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.userTurn({ itemId: 'item_u1', pieces: ['帮我', '打开', ' Safari'] })
  const r = s.beginResponse({ responseId: 'resp_1', itemId: 'item_a1' })
  r.audio(40).text('好的').audio(40).text('，马上。')
  r.done()
  await until(() => log.some((e) => e.type === 'usage'), { what: 'usage' })
  const kinds = log.filter((e) => e.type !== 'agent_audio').map((e) => `${e.type}${e.phase ? `:${e.phase}` : ''}${e.final ? ':final' : ''}`)
  assert.deepEqual(kinds, [
    'user_speech:start', 'user_speech:stop',
    'user_text', 'user_text', 'user_text', 'user_text:final',
    'user_turn',
    'agent_speech:start', 'agent_text', 'agent_text', 'agent_speech:stop', 'agent_text:final',
    'usage',
  ])
  const texts = log.filter((e) => e.type === 'user_text').map((e) => e.text)
  assert.deepEqual(texts, ['帮我', '帮我打开', '帮我打开 Safari', '帮我打开 Safari'], '增量拼成累计文本')
  assert.deepEqual(log.find((e) => e.type === 'user_turn'), { type: 'user_turn', turnId: 'item_u1', text: '帮我打开 Safari', addressed: true })
  const audio = log.filter((e) => e.type === 'agent_audio')
  assert.equal(audio.length, 2)
  assert.equal(audio[0].itemId, 'item_a1')
  assert.equal(audio[0].pcm.length, pcmOfMs(40).length)
  assert.equal(log.find((e) => e.type === 'agent_text' && e.final).text, '好的，马上。')
  const usage = log.find((e) => e.type === 'usage')
  assert.equal(usage.responseId, 'resp_1')
  assert.equal(usage.output_tokens, 10)
  await session.close()
})

test('转写比回应晚到时，user_turn 等转写定稿再发', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.userTurn({ itemId: 'item_u1', pieces: ['今天'], completed: false })
  s.respond({ text: '嗯', responseId: 'resp_1' })
  await until(() => log.some((e) => e.type === 'agent_text' && e.final), { what: '回应' })
  assert.equal(log.filter((e) => e.type === 'user_turn').length, 0)
  s.send({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_u1', content_index: 0, transcript: '今天星期几' })
  await until(() => log.some((e) => e.type === 'user_turn'), { what: 'user_turn' })
  assert.deepEqual(log.find((e) => e.type === 'user_turn'), { type: 'user_turn', turnId: 'item_u1', text: '今天星期几', addressed: true })
  await session.close()
})

// ───────────────────────── 函数调用 ─────────────────────────

test('分片到达的 delegate：参数完整后才发一次 delegate；它已经应过一声时，受理不再请求回应', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.userTurn({ itemId: 'item_u1', pieces: ['打开', '设置'] })
  const r = s.beginResponse({ responseId: 'resp_1', itemId: 'item_a1' })
  r.audio(40).text('好的，我来打开。')
  r.call({ name: 'delegate', args: { request: '打开系统设置', mode: 'act' }, fragments: 4, callId: 'call_1' })
  await until(() => log.some((e) => e.type === 'delegate'), { what: 'delegate' })
  const del = log.filter((e) => e.type === 'delegate')
  assert.equal(del.length, 1)
  assert.deepEqual(del[0], { type: 'delegate', id: 'call_1', request: '打开系统设置', mode: 'act', turnId: 'item_u1' })
  session.resolve('call_1', { status: 'accepted' })
  await sleep(20)
  assert.ok(!s.received.some((m) => m.type === 'conversation.item.create'), '回应结束之前不写函数结果')
  r.done()
  const out = await s.waitFor((m) => m.type === 'conversation.item.create' && m.item?.type === 'function_call_output')
  assert.equal(out.item.call_id, 'call_1')
  assert.equal(JSON.parse(out.item.output).status, 'accepted')
  await sleep(120) // 超过 autoResponseMs，确认真的没有请求回应
  assert.ok(!s.received.some((m) => m.type === 'response.create'), '它已经应过一声，不能再为同一件事请求回应')
  // 重复 resolve 被忽略
  session.resolve('call_1', { status: 'rejected' })
  await sleep(20)
  assert.equal(s.received.filter((m) => m.item?.type === 'function_call_output').length, 1)
  await session.close()
})

test('它一个字没说就调用了 delegate：受理后请求一次回应（只一次）', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.userTurn({ itemId: 'item_u1', pieces: ['截个图'] })
  const r = s.beginResponse({ responseId: 'resp_1' })
  r.call({ name: 'delegate', args: { request: '截一张屏幕截图' }, callId: 'call_1' })
  await until(() => log.some((e) => e.type === 'delegate'))
  assert.equal(log.find((e) => e.type === 'delegate').mode, 'act', 'mode 缺省是 act')
  session.resolve('call_1', { status: 'accepted' })
  r.done()
  await s.waitFor('response.create')
  const types = sentTypes(s)
  assert.deepEqual(types.slice(types.indexOf('conversation.item.create')), ['conversation.item.create', 'response.create'])
  await sleep(100)
  assert.equal(s.received.filter((m) => m.type === 'response.create').length, 1)
  await session.close()
})

test('拒绝：写结果并请求回应，让它告诉用户', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  const r = s.beginResponse({ responseId: 'resp_1' })
  r.audio(40).text('好。')
  r.call({ name: 'delegate', args: { request: '删除这个文件', mode: 'act' }, callId: 'call_9' })
  await until(() => log.some((e) => e.type === 'delegate'))
  session.resolve('call_9', { status: 'rejected', text: '需要你在屏幕上点按钮确认' })
  r.done()
  const out = await s.waitFor((m) => m.item?.type === 'function_call_output')
  assert.deepEqual(JSON.parse(out.item.output), { status: 'rejected', reason: '需要你在屏幕上点按钮确认' })
  await s.waitFor('response.create')
  await session.close()
})

test('stop 和 end_conversation：发 stop / end 事件，连接器自己回结果', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.respond({ text: '好，停下。', call: { name: 'stop', args: {}, callId: 'call_s' }, responseId: 'resp_1' })
  await until(() => log.some((e) => e.type === 'stop'))
  assert.deepEqual(log.find((e) => e.type === 'stop'), { type: 'stop', id: 'call_s' })
  const out = await s.waitFor((m) => m.item?.call_id === 'call_s')
  assert.equal(JSON.parse(out.item.output).status, 'accepted')
  s.respond({ text: '再见。', call: { name: 'end_conversation', args: {}, callId: 'call_e' }, responseId: 'resp_2' })
  await until(() => log.some((e) => e.type === 'end'))
  assert.deepEqual(log.find((e) => e.type === 'end'), { type: 'end', id: 'call_e' })
  await s.waitFor((m) => m.item?.call_id === 'call_e')
  await sleep(100)
  assert.ok(!s.received.some((m) => m.type === 'response.create'))
  await session.close()
})

test('参数坏了或 request 为空：不发 delegate，回拒绝并请它重说', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.respond({ text: '', audioMs: 0, call: { name: 'delegate', rawArgs: '{"request": ', callId: 'call_bad' }, responseId: 'resp_1' })
  const out = await s.waitFor((m) => m.item?.call_id === 'call_bad')
  assert.equal(JSON.parse(out.item.output).status, 'rejected')
  await s.waitFor('response.create')
  assert.ok(log.some((e) => e.type === 'error' && e.code === 'VOICE_PROTOCOL' && !e.fatal))
  assert.ok(!log.some((e) => e.type === 'delegate'))
  // 让刚才请求的回应结束，再测空 request
  s.respond({ text: '你说什么？', responseId: 'resp_2' })
  s.respond({ text: '', audioMs: 0, call: { name: 'delegate', args: { request: '  ' }, callId: 'call_empty' }, responseId: 'resp_3' })
  const out2 = await s.waitFor((m) => m.item?.call_id === 'call_empty')
  assert.equal(JSON.parse(out2.item.output).status, 'rejected')
  assert.ok(!log.some((e) => e.type === 'delegate'))
  await session.close()
})

test('函数改名（档案 quirks.toolNames）：线上叫别的名字，事件照旧是 delegate', async () => {
  const f = await fake()
  const { session, s, log } = await open(f, profile({ quirks: { toolNames: { delegate: 'hand_over' } } }))
  assert.deepEqual(s.config.tools.map((t) => t.name), ['hand_over', 'stop', 'end_conversation'])
  s.respond({ text: '好', call: { name: 'hand_over', args: { request: '打开日历', mode: 'guide' }, callId: 'call_r' }, responseId: 'resp_1' })
  await until(() => log.some((e) => e.type === 'delegate'))
  assert.equal(log.find((e) => e.type === 'delegate').mode, 'guide')
  await session.close()
})

// ───────────────────────── say / note ─────────────────────────

test('say：空闲时写“说给用户”的消息并请求回应；note 只写消息', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  session.note({ text: '第 2 步：点了“新建”' })
  const note = await s.waitFor('conversation.item.create')
  assert.deepEqual(note.item, { type: 'message', role: 'system', content: [{ type: 'input_text', text: `${NOTE_PREFIX}第 2 步：点了“新建”` }] })
  await sleep(30)
  assert.ok(!s.received.some((m) => m.type === 'response.create'), 'note 不请求回应')
  session.say({ text: '已经打开了系统设置' })
  await s.waitFor('response.create')
  const types = sentTypes(s)
  assert.deepEqual(types.slice(-2), ['conversation.item.create', 'response.create'])
  const sayItem = s.received.filter((m) => m.type === 'conversation.item.create').pop()
  assert.equal(sayItem.item.content[0].text, `${SAY_PREFIX}已经打开了系统设置`)
  assert.equal(sayItem.item.role, 'system')
  await session.close()
})

test('语音前台已经加了前缀（speakText / noteText）：不再加第二层', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  session.note({ text: `${NOTE_PREFIX}第 3 步` })
  session.say({ text: `${SAY_PREFIX}做完了\n顺便关掉了窗口` })
  await s.waitFor('response.create')
  const texts = s.received.filter((m) => m.type === 'conversation.item.create').map((m) => m.item.content[0].text)
  assert.deepEqual(texts, [`${NOTE_PREFIX}第 3 步`, `${SAY_PREFIX}做完了\n顺便关掉了窗口`])
  await session.close()
})

test('say：它正在说话时等回应结束、上一句放完再说；连着几次合并成一次回应', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  let audioAt = 0
  session.on('agent_audio', () => { audioAt ||= Date.now() })
  const r = s.beginResponse({ responseId: 'resp_1', itemId: 'item_a1' })
  r.audio(60).text('我看一下')
  await until(() => log.some((e) => e.type === 'agent_text'), { what: '回应开始' })
  session.say({ text: '第一件做完了' })
  session.say({ text: '第二件也做完了' })
  await sleep(10)
  assert.ok(!s.received.some((m) => m.type === 'response.create'), '回应还在生成，不能插进去')
  r.done()
  await s.waitFor('response.create')
  // 估计的放完时刻从收到音频算起：60 毫秒的音频，至少要过 55 毫秒才请求回应
  assert.ok(Date.now() - audioAt >= 55, `等上一句（60 毫秒音频）放完：实际只隔了 ${Date.now() - audioAt} 毫秒`)
  const creates = s.received.filter((m) => m.type === 'conversation.item.create')
  assert.deepEqual(creates.map((m) => m.item.content[0].text), [`${SAY_PREFIX}第一件做完了`, `${SAY_PREFIX}第二件也做完了`])
  await sleep(60)
  assert.equal(s.received.filter((m) => m.type === 'response.create').length, 1, '两次 say 合并成一次回应')
  await session.close()
})

test('say：用户正在说话时不插嘴，等他说完、自动回应结束再说', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  s.speechStarted('item_u1')
  await s.heard()
  session.say({ text: '做完了' })
  await sleep(40)
  assert.ok(!s.received.some((m) => m.type === 'response.create'))
  s.speechStopped('item_u1')
  s.send({ type: 'input_audio_buffer.committed', item_id: 'item_u1' })
  s.respond({ text: '你说。', responseId: 'resp_1', audioMs: 20 })
  await s.waitFor('response.create')
  await session.close()
})

test('撞上服务器自己创建的回应（active response 报错）：等那个回应结束再请求', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  session.say({ text: '结果来了' })
  const first = await s.waitFor('response.create')
  // 假装服务器在同一刻自己开始了一个回应：先报“已有回应”，再演那个回应
  s.error({ code: 'conversation_already_has_active_response', message: 'Conversation already has an active response in progress', event_id: first.event_id })
  const r = s.beginResponse({ responseId: 'resp_auto' })
  r.audio(20)
  await sleep(30)
  assert.equal(s.received.filter((m) => m.type === 'response.create').length, 1)
  r.done()
  await until(() => s.received.filter((m) => m.type === 'response.create').length === 2, { what: '重新请求回应' })
  await session.close()
})

// ───────────────────────── 打断 ─────────────────────────

test('interrupt：回应还在生成时取消它，并按已放出的毫秒数截断；之后的声音作废', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  const r = s.beginResponse({ responseId: 'resp_1', itemId: 'item_a1' })
  r.audio(100).text('这是一段很长的话')
  await s.heard()
  session.interrupt({ playedMs: 60 })
  const cancel = await s.waitFor('response.cancel')
  assert.equal(cancel.response_id, 'resp_1')
  const trunc = await s.waitFor('conversation.item.truncate')
  assert.deepEqual({ item_id: trunc.item_id, content_index: trunc.content_index, audio_end_ms: trunc.audio_end_ms }, { item_id: 'item_a1', content_index: 0, audio_end_ms: 60 })
  await s.waitFor((m) => false, { timeoutMs: 30 }).catch(() => {})
  assert.ok(!log.some((e) => e.type === 'interrupted'), '客户端自己取消的，不再发 interrupted')
  assert.ok(!log.some((e) => e.type === 'error'), '截断没有超过已收到的音频，服务器不该报错')
  // 取消之后服务器可能还会漏几块音频：作废
  s.send({ type: 'response.output_audio.delta', response_id: 'resp_1', item_id: 'item_a1', delta: pcmOfMs(20).toString('base64') })
  await sleep(20)
  assert.equal(log.filter((e) => e.type === 'agent_audio').length, 1)
  // 这一句的字幕定稿成被打断时的样子
  assert.equal(log.find((e) => e.type === 'agent_text' && e.final).text, '这是一段很长的话')
  await session.close()
})

test('interrupt：放出的毫秒数超过收到的音频时不截断；回应已结束时不发取消', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.respond({ text: '好', audioMs: 40, responseId: 'resp_1', itemId: 'item_a1' })
  await s.heard()
  session.interrupt({ playedMs: 500 })
  await sleep(30)
  assert.ok(!s.received.some((m) => m.type === 'conversation.item.truncate'))
  assert.ok(!s.received.some((m) => m.type === 'response.cancel'))
  s.respond({ text: '第二句', audioMs: 80, responseId: 'resp_2', itemId: 'item_a2' })
  await until(() => log.filter((e) => e.type === 'agent_text' && e.final).length === 2)
  session.interrupt({ playedMs: 30.7 })
  const trunc = await s.waitFor('conversation.item.truncate')
  assert.equal(trunc.item_id, 'item_a2')
  assert.equal(trunc.audio_end_ms, 30)
  await session.close()
})

test('服务器判定的打断（用户开口，回应被取消）：发 interrupted', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  const r = s.beginResponse({ responseId: 'resp_1', itemId: 'item_a1' })
  r.audio(40).text('我先说一')
  s.speechStarted('item_u2')
  r.done({ status: 'cancelled', reason: 'turn_detected' })
  await until(() => log.some((e) => e.type === 'interrupted'))
  const seq = log.filter((e) => ['user_speech', 'interrupted', 'agent_speech'].includes(e.type)).map((e) => `${e.type}${e.phase ? `:${e.phase}` : ''}`)
  assert.deepEqual(seq, ['agent_speech:start', 'user_speech:start', 'agent_speech:stop', 'interrupted'])
  assert.equal(log.find((e) => e.type === 'interrupted').itemId, 'item_a1')
  await session.close()
})

// ───────────────────────── 错误、关闭、上限 ─────────────────────────

test('运行中的 error 事件：不致命的照常报；会话时长上限：致命错误后 close 带 limit', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.error({ code: 'invalid_value', message: 'something minor' })
  await until(() => log.some((e) => e.type === 'error'))
  assert.deepEqual(log.find((e) => e.type === 'error'), { type: 'error', code: 'VOICE_PROTOCOL', codes: ['invalid_request_error', 'invalid_value'], message: '服务器报错（invalid_value）：something minor', fatal: false, reason: 'protocol' })
  s.error({ code: 'session_expired', message: 'Your session hit the maximum duration of 60 minutes.' })
  s.close(1000, 'session expired')
  await until(() => log.some((e) => e.type === 'close'))
  const errs = log.filter((e) => e.type === 'error')
  assert.equal(errs[1].fatal, true)
  assert.equal(errs[1].reason, 'limit')
  assert.equal(log.at(-1).type, 'close')
  assert.equal(log.at(-1).reason, 'limit')
  await session.close()
})

test('服务器主动断开：先报致命错误再 close；连接断掉（1006）同样处理', async () => {
  const f = await fake()
  const a = await open(f)
  a.s.close(1011, 'internal error')
  await until(() => a.log.some((e) => e.type === 'close'))
  const kinds = a.log.map((e) => e.type)
  assert.deepEqual(kinds.slice(-2), ['error', 'close'])
  assert.equal(a.log.at(-2).fatal, true)
  assert.equal(a.log.at(-1).code, 1011)
  assert.equal(a.log.at(-1).reason, 'server')
  const b = await open(f)
  b.s.drop()
  await until(() => b.log.some((e) => e.type === 'close'))
  assert.equal(b.log.at(-1).code, 1006)
  assert.equal(b.log.at(-1).reason, 'network')
})

test('close()：只发一次 close，原因是调用方给的；之后的调用都安静地忽略', async () => {
  const f = await fake()
  const { session, log } = await open(f)
  await session.close('user')
  await session.close('again')
  session.say({ text: '不该发出去' })
  session.appendAudio(pcmOfMs(20))
  await sleep(20)
  const closes = log.filter((e) => e.type === 'close')
  assert.equal(closes.length, 1)
  assert.equal(closes[0].reason, 'user')
  assert.ok(!log.some((e) => e.type === 'error'))
})

test('signal 中止：连接中取消抛错，连接后中止就关闭会话', async () => {
  const f = await fake({ configDelayMs: 200 })
  const ac = new AbortController()
  const p = createVoiceSession('x', { profile: profile(), credentials: { apiKey: KEY, baseUrl: 'https://x' }, url: f.url, instructions: '', signal: ac.signal })
  setTimeout(() => ac.abort(), 30)
  await assert.rejects(p, (err) => err.code === 'VOICE_CONNECT' && err.aborted === true)
  const g = await fake()
  const ac2 = new AbortController()
  const session = await createVoiceSession('x', { profile: profile(), credentials: { apiKey: KEY, baseUrl: 'https://x' }, url: g.url, instructions: '', signal: ac2.signal })
  const log = record(session)
  ac2.abort()
  await until(() => log.some((e) => e.type === 'close'))
  assert.equal(log.find((e) => e.type === 'close').reason, 'aborted')
})

// ───────────────────────── 同族别家 ─────────────────────────

const XAI = {
  id: 'test-grok', vendor: 'xai', provider: 'xai', model: 'grok-voice-3.0',
  capabilities: { ...BASE_CAPS, verbatim: true },
  session: { voice: 'eve', maxMinutes: 120 },
}

test('xAI：会话配置的形态（voice、turn_detection 平铺，音频格式嵌套，grok-transcribe）', async () => {
  const f = await fake({ dialect: 'xai' })
  const { session, s } = await open(f, profile(XAI))
  const c = s.config
  assert.equal(c.type, undefined, 'Grok 的文档里没有 session.type')
  assert.equal(c.voice, 'eve')
  assert.deepEqual(c.turn_detection, { type: 'server_vad' })
  assert.deepEqual(c.audio.input.format, { type: 'audio/pcm', rate: 24000 })
  assert.deepEqual(c.audio.input.transcription, { model: 'grok-transcribe', language_hint: 'zh' })
  assert.equal(c.tools[0].name, 'delegate')
  assert.equal(c.tools[0].type, 'function')
  await session.close()
})

test('xAI：转写增量是累计文本（...updated，可能改正前面的字）', async () => {
  const f = await fake({ dialect: 'xai' })
  const { session, s, log } = await open(f, profile(XAI))
  s.userTurn({ itemId: 'item_u1', pieces: ['打开', '日历'], transcript: '打开日历' })
  await until(() => log.some((e) => e.type === 'user_text' && e.final))
  assert.deepEqual(log.filter((e) => e.type === 'user_text').map((e) => e.text), ['打开', '打开日历', '打开日历'])
  await session.close()
})

test('xAI：say 要求照念时用 force_message，不再请求回应', async () => {
  const f = await fake({ dialect: 'xai' })
  const { session, s } = await open(f, profile(XAI))
  session.say({ text: '需要你确认：删除 3 个文件', verbatim: true })
  const m = await s.waitFor((x) => x.type === 'conversation.item.create')
  assert.deepEqual(m.item, { type: 'force_message', role: 'assistant', content: [{ type: 'output_text', text: '需要你确认：删除 3 个文件' }] })
  await sleep(40)
  assert.ok(!s.received.some((x) => x.type === 'response.create'))
  // 不要求照念时照常写消息（xAI 用 user 角色）+ 请求回应
  session.say({ text: '做完了' })
  await s.waitFor('response.create')
  const said = s.received.filter((x) => x.type === 'conversation.item.create').pop()
  assert.equal(said.item.role, 'user')
  await session.close()
})

test('OpenAI 档案没有 verbatim 能力：照念的要求被忽略，照常转述', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  session.say({ text: '需要你确认', verbatim: true })
  await s.waitFor('response.create')
  assert.ok(!s.received.some((x) => x.item?.type === 'force_message'))
  await session.close()
})

const QWEN = {
  id: 'test-qwen', vendor: 'dashscope', provider: 'dashscope', model: 'qwen-audio-3.1-realtime-flash',
  audio: { inputRate: 16000, outputRate: 24000 },
  capabilities: { ...BASE_CAPS, truncate: false },
  session: { voice: 'longanqian_v3.1' },
}

test('百炼 qwen-audio：平铺配置、函数套一层 function、beta 事件名、text+stash 转写', async () => {
  const f = await fake({ dialect: 'dashscope' })
  const { session, s, log } = await open(f, profile(QWEN))
  const c = s.config
  assert.deepEqual(c.modalities, ['text', 'audio'])
  assert.equal(c.input_audio_format, 'pcm')
  assert.equal(c.output_audio_format, 'pcm')
  assert.equal(c.voice, 'longanqian_v3.1')
  assert.deepEqual(c.turn_detection, { type: 'smart_turn_v2' })
  assert.deepEqual(c.input_audio_transcription, { language: 'zh' })
  assert.equal(c.tools[0].type, 'function')
  assert.equal(c.tools[0].function.name, 'delegate')
  assert.ok(c.tools[0].function.parameters.properties.request)
  s.userTurn({ itemId: 'item_u1', pieces: ['查一下', '天气'] })
  s.respond({ text: '好的', audioMs: 40, responseId: 'resp_1', itemId: 'item_a1' })
  await until(() => log.some((e) => e.type === 'usage'))
  assert.deepEqual(log.filter((e) => e.type === 'user_text').map((e) => e.text), ['查一下', '查一下天气', '查一下天气'])
  assert.ok(log.some((e) => e.type === 'agent_audio'), 'response.audio.delta 折算成 GA 名')
  assert.equal(log.find((e) => e.type === 'agent_text' && e.final).text, '好的')
  await session.close()
})

test('百炼 smart_turn：turn_invalid 的那句发 user_turn，addressed 为 false', async () => {
  const f = await fake({ dialect: 'dashscope' })
  const { session, s, log } = await open(f, profile(QWEN))
  s.userTurn({ itemId: 'item_u1', pieces: ['嗯'], invalid: true })
  await until(() => log.some((e) => e.type === 'user_turn'))
  assert.deepEqual(log.find((e) => e.type === 'user_turn'), { type: 'user_turn', turnId: 'item_u1', text: '嗯', addressed: false })
  await session.close()
})

test('百炼：档案说不支持截断时，interrupt 只取消不截断', async () => {
  const f = await fake({ dialect: 'dashscope' })
  const { session, s, log } = await open(f, profile(QWEN))
  const r = s.beginResponse({ responseId: 'resp_1', itemId: 'item_a1' })
  r.audio(80)
  await until(() => log.some((e) => e.type === 'agent_audio'))
  session.interrupt({ playedMs: 40 })
  const cancel = await s.waitFor('response.cancel')
  assert.equal(cancel.response_id, undefined, '百炼的文档里 response.cancel 没有 response_id')
  await sleep(20)
  assert.ok(!s.received.some((m) => m.type === 'conversation.item.truncate'))
  await session.close()
})

const STEP = {
  id: 'test-step', vendor: 'stepfun', provider: 'stepfun', model: 'stepaudio-3-realtime',
  capabilities: { ...BASE_CAPS, truncate: false },
  session: { voice: 'qingchunshaonv', maxMinutes: 30 },
}

test('阶跃：pcm16 平铺配置；只有转写定稿；参数增量字段叫 arguments；没有用量', async () => {
  const f = await fake({ dialect: 'stepfun' })
  const { session, s, log } = await open(f, profile(STEP))
  const c = s.config
  assert.equal(c.input_audio_format, 'pcm16')
  assert.equal(c.turn_detection.type, 'server_vad')
  assert.equal(c.input_audio_transcription, undefined)
  assert.equal(c.tools[0].function.name, 'delegate')
  s.userTurn({ itemId: 'item_u1', pieces: ['帮我', '新建文件夹'] })
  s.respond({ text: '好', audioMs: 20, call: { name: 'delegate', args: { request: '在桌面新建一个文件夹' }, fragments: 3, callId: 'call_s1' }, responseId: 'resp_1' })
  await until(() => log.some((e) => e.type === 'delegate'))
  assert.deepEqual(log.filter((e) => e.type === 'user_text').map((e) => [e.text, e.final]), [['帮我新建文件夹', true]])
  assert.equal(log.find((e) => e.type === 'delegate').request, '在桌面新建一个文件夹')
  assert.equal(log.find((e) => e.type === 'delegate').turnId, 'item_u1')
  await sleep(20)
  assert.ok(!log.some((e) => e.type === 'usage'))
  await session.close()
})

test('OpenAI GA 之前的写法：平铺配置、函数不套 function、beta 事件名，请求头里带一格', async () => {
  const f = await fake({ dialect: 'openai-beta' })
  const { session, s, log } = await open(f, profile({ vendor: 'compatible', session: { dialect: 'openai-beta', voice: 'alloy' } }))
  assert.equal(s.request.headers['openai-beta'], 'realtime=v1')
  const c = s.config
  assert.equal(c.type, undefined)
  assert.deepEqual([c.modalities, c.voice, c.input_audio_format, c.output_audio_format], [['text', 'audio'], 'alloy', 'pcm16', 'pcm16'])
  assert.deepEqual([c.turn_detection, c.input_audio_transcription], [{ type: 'server_vad' }, { model: 'whisper-1', language: 'zh' }])
  assert.deepEqual(c.tools.map((t) => [t.type, t.name]), FRONT_TOOL_SPECS.map((t) => ['function', t.name]))
  s.userTurn({ itemId: 'item_u1', pieces: ['打开', '日历'] })
  s.respond({ text: '好', audioMs: 40, call: { name: 'delegate', args: { request: '打开日历' }, callId: 'call_1' }, responseId: 'resp_1' })
  await until(() => log.some((e) => e.type === 'delegate'))
  assert.deepEqual(log.filter((e) => e.type === 'user_text').at(-1).text, '打开日历')
  assert.ok(log.some((e) => e.type === 'agent_audio'))
  assert.equal(log.find((e) => e.type === 'delegate').request, '打开日历')
  await session.close()
})

for (const [dialect, overrides, field] of [['openai', {}, 'output_modalities'], ['dashscope', QWEN, 'modalities']]) {
  test(`只要文字（${dialect}）：配置里只写文字，一点声音都没有，它说的照样有；让它说一句也走得通`, async () => {
    const f = await fake({ dialect, autoRespond: { text: '三点有会', audioMs: 200 } })
    const { session, s, log } = await open(f, profile(overrides), { textOnly: true })
    assert.deepEqual(s.config[field], ['text'])
    s.userTurn({ itemId: 'item_u1', pieces: ['在吗'] })
    s.respond({ text: '在的', audioMs: 200, responseId: 'resp_1' })
    await until(() => log.some((e) => e.type === 'agent_text' && e.final))
    await session.say({ text: '日历打开了' })
    await until(() => log.filter((e) => e.type === 'agent_text' && e.final).length === 2)
    assert.deepEqual(log.filter((e) => e.type === 'agent_text' && e.final).map((e) => e.text), ['在的', '三点有会'])
    assert.ok(!log.some((e) => e.type === 'agent_audio'))
    await session.close()
  })
}

test('不认识的厂商，只加一份 JSON：写上是哪种说法、密钥放哪儿、走哪个路径就接得上；日志和报错里没有密钥', async () => {
  const f = await startFakeRealtime({ path: '/openai/v1/realtime' }) // 它不看 Authorization
  fakes.push(f)
  const azure = profile({ vendor: 'azure', provider: 'azure', model: 'my-deployment', session: { dialect: 'openai', headers: { 'api-key': '$key' }, query: { model: '$model', 'api-version': 'v1' }, endpoint: '/openai/v1/realtime' } })
  const lines = []
  const connecting = ({ url }) => createVoiceSession('x', {
    profile: azure, credentials: { apiKey: KEY, baseUrl: new URL(url).origin.replace(/^ws/, 'http') }, instructions: '', debug: (...a) => lines.push(JSON.stringify(a)),
  })
  const session = await connecting(f)
  const { headers, path, query } = (await f.nextSession()).request
  assert.deepEqual([headers['api-key'], headers.authorization, path, { ...query }], [KEY, undefined, '/openai/v1/realtime', { model: 'my-deployment', 'api-version': 'v1' }])
  await session.close()
  await assert.rejects(connecting(await fake({ rejectHandshake: 401 })), (err) => err.code === 'VOICE_AUTH' && !err.message.includes(KEY))
  assert.ok(lines.length > 0 && !lines.join().includes(KEY))
})

// ───────────────────────── 纯函数 ─────────────────────────

test('vendorQuirks：档案的 quirks 覆盖厂商缺省；不认识的厂商报 VOICE_CONFIG', () => {
  const q = vendorQuirks(profile({ quirks: { turnDetection: { type: 'server_vad' } } }))
  assert.deepEqual(q.turnDetection, { type: 'server_vad' })
  assert.equal(q.sessionShape, 'ga')
  assert.throws(() => vendorQuirks(profile({ vendor: 'nope' })), (e) => e.code === 'VOICE_CONFIG')
  // 写了是哪种说法的，不看厂商
  assert.equal(vendorQuirks(profile({ vendor: 'nope', session: { dialect: 'dashscope' } })).toolShape, 'nested')
  for (const dialect of ['nope', 'constructor']) assert.throws(() => vendorQuirks(profile({ session: { dialect } })), (e) => e.code === 'VOICE_CONFIG' && e.message.includes(dialect))
})

test('buildSession：调用方给的语言并进转写语言列表', () => {
  const q = vendorQuirks(profile())
  const c = buildSession(q, { profile: profile(), instructions: 'x', language: 'ja', voice: 'cedar', tools: FRONT_TOOL_SPECS })
  assert.deepEqual(c.audio.input.transcription.languages, ['ja', 'zh', 'en'])
  assert.equal(c.audio.output.voice, 'cedar')
  // 设置里写的是 en-US 这样的，这几家只认前半截
  for (const [vendor, at] of [['openai', (s) => s.audio.input.transcription.languages[0]], ['xai', (s) => s.audio.input.transcription.language_hint], ['dashscope', (s) => s.input_audio_transcription.language]]) {
    const p = profile({ vendor })
    assert.equal(at(buildSession(vendorQuirks(p), { profile: p, instructions: 'x', language: 'en-US', tools: FRONT_TOOL_SPECS })), 'en', vendor)
  }
})

test('classifyServerError', () => {
  assert.equal(classifyServerError({ code: 'invalid_api_key' }).code, 'VOICE_AUTH')
  assert.equal(classifyServerError({ code: 'session_expired' }).reason, 'limit')
  assert.equal(classifyServerError({ message: 'The model foo does not exist' }).code, 'VOICE_CONFIG')
  assert.equal(classifyServerError({ code: 'rate_limit_exceeded' }).fatal, false)
  assert.equal(classifyServerError({ type: 'server_error' }).fatal, true)
  assert.equal(classifyServerError({ code: 'invalid_value' }).code, 'VOICE_PROTOCOL')
})
