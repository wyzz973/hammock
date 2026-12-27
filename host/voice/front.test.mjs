import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeShellMessage } from '../shell/shell-port.mjs'
import { VOICE_END_ERRORS } from './front/errors.mjs'
import { CONFIRM_ON_SCREEN_TEXT, YIELDED_TEXT } from './front/feedback.mjs'
import { NOTE_PREFIX, SPEAK_PREFIX, VOICE_INSTRUCTIONS, speakText } from './front/instructions.mjs'
import { setupFront } from './front/testing.mjs'
import { FakeAudioPort } from './testing/fake-audio-port.mjs'
import { FakeVoiceSession, fakeProfile, fakeVoiceError } from './testing/fake-session.mjs'

/**
 * 语音前台（host/voice/front.mjs）：对话没开时完全透明；开关和生命周期；委托；停；回灌。
 * 假外壳端口、假语音会话、假音频端口、可控的时钟；不碰桌面、不出声、不连网络。
 */

/** 会话发给外壳的消息，每种一条。 */
function sampleToShell() {
  return [
    { type: 'state', state: 'acting', display: 1 },
    { type: 'caption', text: '先点这里', final: true },
    { type: 'step', title: '正在点击“发送”' },
    { type: 'pointer', x: 10, y: 20, kind: 'click', ms: 200, rect: { x: 1, y: 2, w: 3, h: 4 } },
    { type: 'ink', id: 'i_1', shape: 'circle', rect: { x: 1, y: 2, w: 3, h: 4 } },
    { type: 'ink_clear', ids: ['i_1'] },
    { type: 'confirm', id: 'c_1', title: '要发送吗？', reason: '发出去收不回来', facts: [], primary: '发送', secondary: '不发送', timeoutMs: 30000 },
    { type: 'confirm_clear', id: 'c_1' },
    { type: 'done', summary: '发好了' },
    { type: 'fail', message: '还接不上模型' },
  ]
}

/** 外壳发给会话的消息，每种一条（已经规整过）。 */
function sampleFromShell() {
  return [
    { type: 'hello', pid: 100, windowIds: ['7'] },
    { type: 'summon' },
    { type: 'intent', text: '点一下', final: true, source: 'text', mode: 'act' },
    { type: 'confirm_result', id: 'c_1', decision: 'approve' },
    { type: 'resume' },
    { type: 'stop', source: 'button' },
    { type: 'cancel' },
    { type: 'dismiss' },
  ].map((m) => normalizeShellMessage(m))
}

// ───────────────────────── 透明 ─────────────────────────

test('没有配置语音档案：原有的外壳消息两个方向都原样转发（同一个对象），hello 之后不多发任何东西', async () => {
  const t = setupFront({ profileId: null })
  assert.equal(t.front.start(), t.front)
  assert.equal(t.port.started, true)
  assert.equal(t.front.available, false)
  const to = sampleToShell()
  for (const msg of to) t.front.send(msg)
  assert.equal(t.port.sent.length, to.length)
  to.forEach((m, i) => assert.equal(t.port.sent[i], m, `${m.type} 原样发给外壳`))
  const from = sampleFromShell()
  for (const msg of from) t.port.emitRaw(msg)
  assert.equal(t.up.length, from.length)
  from.forEach((m, i) => assert.equal(t.up[i], m, `${m.type} 原样交给会话`))
  assert.equal(t.port.sent.length, to.length, '外壳 hello 之后没有多发 voice')
  assert.throws(() => t.front.send({ type: 'bogus' }), /未知的主机→外壳消息/, '认不出的消息和原来一样报错')
  // 外壳点了麦克风钮（不该点）：回一句没配置，不转发，不碰音频和模型
  t.port.emit({ type: 'voice', action: 'start' })
  assert.deepEqual(t.port.sent.at(-1), { type: 'voice', available: false, state: 'off' })
  assert.equal(t.up.length, from.length, 'voice 不交给会话')
  await t.clock.flush()
  assert.equal(t.audios.length, 0)
  assert.equal(t.create.calls.length, 0)
})

test('配置了档案、对话没开：原有消息照样原样转发；hello 之后先发一条 available', async () => {
  const t = setupFront()
  t.front.start()
  const from = sampleFromShell()
  t.port.emitRaw(from[0])
  assert.deepEqual(t.port.sent, [{ type: 'voice', available: true, state: 'off', screen: 'unavailable' }], 'hello 之后先发一条')
  for (const msg of from.slice(1)) t.port.emitRaw(msg)
  from.forEach((m, i) => assert.equal(t.up[i], m))
  const to = sampleToShell()
  for (const msg of to) t.front.send(msg)
  to.forEach((m, i) => assert.equal(t.port.sent[i + 1], m, `${m.type} 原样发给外壳`))
  assert.equal(t.up.length, from.length)
  // 窗口编号变了外壳重发 hello（同一个进程）：再报一次状态
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7', '8'] })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'off', screen: 'unavailable' })
  assert.equal(t.audios.length, 0, '没开对话不起音频进程')
})

// ───────────────────────── 开始 ─────────────────────────

test('开始对话：先开麦克风（档案的采样率、20 毫秒一帧），再连语音模型（带说明文字）；外壳依次看到 connecting、live', async () => {
  const t = setupFront({ profile: fakeProfile({ audio: { inputRate: 16000, outputRate: 24000 } }) })
  t.port.emit({ type: 'hello', pid: 100, windowIds: [] })
  t.port.emit({ type: 'voice', action: 'start' })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'connecting', muted: false, screen: 'unavailable' }, '马上回 connecting')
  await t.clock.flush()
  assert.deepEqual(t.audio.of('start'), [{ method: 'start', inputRate: 16000, outputRate: 24000, frameMs: 20 }])
  assert.ok(t.order.indexOf('audio:start') < t.order.indexOf('createSession'), '先开麦克风再连模型')
  assert.equal(t.create.calls[0].profileId, 'fake-voice')
  assert.equal(t.create.calls[0].options.instructions, VOICE_INSTRUCTIONS)
  assert.ok(t.create.calls[0].options.signal instanceof AbortSignal)
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'unavailable' })
  assert.equal(t.front.state, 'live')
  t.audio.frame()
  t.audio.frame()
  assert.equal(t.session().frames.count, 2, '麦克风帧上送')
  assert.deepEqual(t.tracer.of('voice.start').map((r) => r.profile), ['fake-voice'])
  assert.equal(t.tracer.of('voice.open').length, 1)
  // 已经开着时再点开始：只回一次当前状态
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.equal(t.create.calls.length, 1)
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'unavailable' })
})

for (const [mic, code] of [['denied', 'mic_denied'], ['unavailable', 'mic_unavailable'], ['error', 'mic_unavailable']]) {
  test(`麦克风 ${mic}：以 ${code} 结束，不连语音模型，麦克风关掉`, async () => {
    const t = setupFront({ status: { mic, aec: true, route: 'speaker' } })
    t.port.emit({ type: 'voice', action: 'start' })
    await t.clock.flush()
    assert.equal(t.create.calls.length, 0)
    assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'ended', reason: 'error', error: { code, message: VOICE_END_ERRORS[code] }, screen: 'unavailable' })
    assert.equal(t.audio.of('stop').length, 1)
    assert.equal(t.front.state, 'off')
    assert.equal(t.tracer.of('voice.close')[0].code, code)
  })
}

test('音频进程开不起来：以 audio 结束（start 抛错，或者报 mic unavailable 而进程根本没在跑——真端口找不到可执行文件时就这样）', async () => {
  const t = setupFront({ startError: new Error('找不到 hammock-audio') })
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.equal(t.create.calls.length, 0)
  assert.equal(t.port.last('voice').error.code, 'audio')
  const t2 = setupFront({ audioFactory: () => Object.assign(new FakeAudioPort({ status: { mic: 'unavailable', aec: false, route: 'unknown', detail: '找不到音频进程' } }), { alive: false }) })
  t2.port.emit({ type: 'voice', action: 'start' })
  await t2.clock.flush()
  assert.equal(t2.port.last('voice').error.code, 'audio')
  assert.ok(t2.logs.some((l) => l.includes('找不到音频进程')))
  // 用户没给权限：照样是 mic_denied
  const t3 = setupFront({ audioFactory: () => Object.assign(new FakeAudioPort({ status: { mic: 'denied', aec: true, route: 'speaker' } }), { alive: false }) })
  t3.port.emit({ type: 'voice', action: 'start' })
  await t3.clock.flush()
  assert.equal(t3.port.last('voice').error.code, 'mic_denied')
})

for (const [failure, code] of [
  [fakeVoiceError('VOICE_AUTH'), 'bad_key'],
  [fakeVoiceError('VOICE_CONFIG', '没配密钥', { reason: 'no_key' }), 'no_key'],
  [fakeVoiceError('VOICE_CONFIG', '档案不对'), 'connect'],
  [fakeVoiceError('VOICE_CONNECT'), 'connect'],
  [fakeVoiceError('VOICE_PROTOCOL'), 'connect'],
]) {
  test(`连不上语音模型（${failure.code}${failure.reason ? ` ${failure.reason}` : ''}）：以 ${code} 结束，麦克风关掉，原文只进日志`, async () => {
    const t = setupFront({ failures: [failure] })
    t.port.emit({ type: 'voice', action: 'start' })
    await t.clock.flush()
    const ended = t.port.last('voice')
    assert.deepEqual(ended, { type: 'voice', available: true, state: 'ended', reason: 'error', error: { code, message: VOICE_END_ERRORS[code] }, screen: 'unavailable' })
    assert.equal(t.audio.of('stop').length, 1)
    assert.ok(t.logs.some((l) => l.includes(failure.code)))
    assert.equal(t.tracer.of('voice.error')[0].code, failure.code)
  })
}

test('连接中用户点停：结束（user），连接被取消；取消不掉的连接建好之后马上关掉', async () => {
  const t = setupFront()
  const hold = t.create.holdNext()
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  t.port.emit({ type: 'voice', action: 'stop' })
  assert.equal(t.front.state, 'off')
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'ended', reason: 'user', screen: 'unavailable' })
  assert.equal(t.create.calls[0].options.signal.aborted, true)
  await t.clock.flush()
  assert.equal(t.audio.of('stop').length, 1, '麦克风关掉')
  hold.release()
  await t.clock.flush()
  assert.equal(t.create.created.length, 0)
  // 连接器不理 signal、照样把会话建好：建好之后立刻关掉
  let late = null
  const gate = Promise.withResolvers()
  const t2 = setupFront({ createSession: async () => { await gate.promise; late = new FakeVoiceSession(); return late } })
  t2.port.emit({ type: 'voice', action: 'start' })
  await t2.clock.flush()
  t2.port.emit({ type: 'voice', action: 'stop' })
  gate.resolve()
  await t2.clock.flush()
  assert.equal(late.closed, true)
  assert.equal(late.listenerCount('delegate'), 0, '没有挂上')
})

test('等用户答麦克风授权时点停：结束；授权回来之后麦克风马上关掉，不连模型', async () => {
  const t = setupFront()
  // 音频端口在第一次开始对话时才建：先开一次、关掉，再用第二个对话测挂住的 start
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  t.port.emit({ type: 'voice', action: 'stop' })
  await t.clock.flush()
  const waiting = t.audio.holdStart()
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  const stopsBefore = t.audio.of('stop').length
  t.port.emit({ type: 'voice', action: 'stop' })
  assert.equal(t.port.last('voice').state, 'ended')
  waiting.release()
  await t.clock.flush()
  assert.equal(t.audio.of('stop').length, stopsBefore + 1, '授权回来之后关麦克风')
  assert.equal(t.create.calls.length, 1, '第二次没有连模型')
})

test('静音：音频进程和语音会话都静音，外壳收到带 muted 的 voice；静音时不上送；连接中静音、接通后补上', async () => {
  const t = setupFront()
  const s = await t.live()
  t.port.emit({ type: 'voice', action: 'mute' })
  assert.deepEqual(t.audio.of('setMuted').at(-1), { method: 'setMuted', muted: true })
  assert.deepEqual(s.of('setMuted').at(-1), { method: 'setMuted', muted: true })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: true, gated: false, screen: 'unavailable' })
  t.audio.frame()
  assert.equal(s.frames.count, 0)
  t.port.emit({ type: 'voice', action: 'unmute' })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'unavailable' })
  t.audio.frame()
  assert.equal(s.frames.count, 1)
  // 连接中静音
  t.port.emit({ type: 'voice', action: 'stop' })
  await t.clock.flush()
  const hold = t.create.holdNext()
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  t.port.emit({ type: 'voice', action: 'mute' })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'connecting', muted: true, screen: 'unavailable' })
  hold.release()
  await t.clock.flush()
  assert.deepEqual(t.session().of('setMuted'), [{ method: 'setMuted', muted: true }])
  assert.equal(t.port.last('voice').muted, true)
  // 没开对话时静音：只回当前状态
  t.port.emit({ type: 'voice', action: 'stop' })
  t.port.emit({ type: 'voice', action: 'mute' })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'off', screen: 'unavailable' })
})

// ───────────────────────── 委托 ─────────────────────────

test('委托：立刻 resolve accepted → 以外壳的名义发 summon、intent（形态和 normalizeShellMessage 规整后一样）→ 回显 voice_intent', async () => {
  const t = setupFront()
  const s = await t.live()
  const id = s.delegate('把这封邮件转给张三', 'act')
  assert.deepEqual(s.of('resolve').map((c) => [c.id, c.status]), [[id, 'accepted']], '收到就回，不等事情做完')
  await t.clock.flush()
  const [summon, intent] = t.up.slice(-2)
  assert.deepEqual(summon, { type: 'summon' })
  assert.deepEqual(intent, { type: 'intent', text: '把这封邮件转给张三', final: true, source: 'voice', mode: 'act' })
  assert.deepEqual(intent, normalizeShellMessage(intent), '和外壳发来的规整后一样')
  assert.deepEqual(t.port.of('voice_intent'), [{ type: 'voice_intent', text: '把这封邮件转给张三', mode: 'act' }])
  const seq = ['session:resolve', 'up:summon', 'up:intent', 'shell:voice_intent']
  const at = seq.map((x) => t.order.lastIndexOf(x))
  assert.deepEqual([...at].sort((a, b) => a - b), at, `顺序：${seq.join(' → ')}`)
  const rec = t.tracer.of('voice.delegate')[0]
  assert.equal(rec.accepted, true)
  assert.equal(rec.request, '把这封邮件转给张三')
  // 指给我看
  s.delegate('教我怎么加签名', 'guide')
  await t.clock.flush()
  assert.deepEqual(t.intents().at(-1), { type: 'intent', text: '教我怎么加签名', final: true, source: 'voice', mode: 'guide' })
})

test('委托：几句挨着来，按顺序交', async () => {
  const t = setupFront()
  const s = await t.live()
  s.delegate('第一件')
  s.delegate('第二件')
  s.delegate('第三件')
  await t.clock.flush()
  assert.deepEqual(t.intents().map((m) => m.text), ['第一件', '第二件', '第三件'])
})

test('委托：和它一起到的定稿（它上一句、用户这一句）先给外壳，再交给会话', async () => {
  const t = setupFront()
  const s = await t.live()
  s.delegate('把标题改成周末计划')
  s.emit('agent_text', { text: '上一件做好了', final: true })
  setImmediate(() => s.emit('user_text', { text: '把标题改成周末计划', final: true, turnId: 'u1' })) // 同一批里的，下一次才读到
  await t.clock.flush()
  const order = t.port.sent.map((m) => m.type).filter((type) => ['caption', 'voice_text', 'voice_intent'].includes(type))
  assert.deepEqual(order, ['caption', 'voice_text', 'voice_intent'])
  assert.equal(t.intents().length, 1)
})

test('委托：会话在等确认时不转发——resolve rejected（不带文字），并说“需要你在屏幕上点按钮确认”；确认清掉之后照常', async () => {
  const t = setupFront()
  const s = await t.live()
  t.asking('c_2')
  const id = s.delegate('好，发吧')
  assert.deepEqual(s.of('resolve').at(-1), { method: 'resolve', id, status: 'rejected' })
  await t.clock.flush()
  assert.equal(t.intents().length, 0, '说“好”不算确认')
  assert.ok(s.says().includes(speakText(CONFIRM_ON_SCREEN_TEXT)))
  assert.equal(s.of('say').at(-1).verbatim, true)
  assert.equal(t.tracer.of('voice.delegate').at(-1).reason, 'confirming')
  t.front.send({ type: 'confirm_clear', id: 'c_2' })
  s.delegate('顺便把标题改一下')
  await t.clock.flush()
  assert.deepEqual(t.intents().map((m) => m.text), ['顺便把标题改一下'])
})

test('委托：有事在做时来了新的一句照常转发（会话把它当作中途补充）', async () => {
  const t = setupFront()
  const s = await t.live()
  t.state('acting')
  s.delegate('改成发给李四')
  await t.clock.flush()
  assert.deepEqual(t.intents().map((m) => m.text), ['改成发给李四'])
  assert.equal(t.tracer.of('voice.delegate').at(-1).busy, true)
})

test('委托：用户刚定稿的原话和模型那句出入明显时附上原话；10 秒之外、或者互相包含时不附', async () => {
  const t = setupFront()
  const s = await t.live()
  s.userSays('打开 Q4 报告')
  s.delegate('打开第四季度报告')
  await t.clock.flush()
  assert.equal(t.intents().at(-1).text, '打开第四季度报告（原话：打开 Q4 报告）')
  assert.equal(t.port.last('voice_intent').text, '打开第四季度报告', '回显给外壳的只是模型那一句')
  assert.equal(t.tracer.of('voice.delegate').at(-1).text, '打开第四季度报告（原话：打开 Q4 报告）')
  s.userSays('把这个发给张三')
  s.delegate('把当前这封邮件发给张三')
  await t.clock.flush()
  assert.equal(t.intents().at(-1).text, '把当前这封邮件发给张三', '原话里没有丢掉的数字、英文和引号内容')
  s.userSays('提醒我 3 点开会')
  await t.clock.advance(10_001)
  s.delegate('提醒用户下午开会')
  await t.clock.flush()
  assert.equal(t.intents().at(-1).text, '提醒用户下午开会', '10 秒之前的原话不算')
  // 按 turnId 找原话：最近一句不是这一句的
  s.emit('user_text', { text: '给 Alice 回个好的', final: true, turnId: 't7' })
  s.emit('user_text', { text: '嗯嗯', final: true, turnId: 't8' })
  s.emit('delegate', { id: 'd9', request: '回复对方说好的', mode: 'act', turnId: 't7' })
  await t.clock.flush()
  assert.equal(t.intents().at(-1).text, '回复对方说好的（原话：给 Alice 回个好的）')
  // 有的协议交来的时候这一句还没定稿：最近定稿的是上一句，不能当成这一句的原话
  s.emit('user_text', { text: '打开 Q4 报告', final: true, turnId: 't9' })
  s.emit('delegate', { id: 'd10', request: '把标题加粗', mode: 'act', turnId: 't10' })
  await t.clock.flush()
  assert.equal(t.intents().at(-1).text, '把标题加粗')
})

test('委托：没听清（request 是空的）就 rejected，带一句给用户听的话', async () => {
  const t = setupFront()
  const s = await t.live()
  s.emit('delegate', { id: 'd1', request: '  ', mode: 'act' })
  assert.equal(s.of('resolve')[0].status, 'rejected')
  assert.match(s.of('resolve')[0].text, /再说一遍/)
  await t.clock.flush()
  assert.equal(t.intents().length, 0)
})

// ───────────────────────── 停 ─────────────────────────

test('停（stop 事件）：立刻以外壳的名义发 stop（在清声音之前），再清掉没放完的声音；同一次的第二遍不重发，交过新的事之后再说就再发', async () => {
  const t = setupFront()
  const s = await t.live()
  t.state('acting')
  s.agentSays('a1', '好的我来', { stop: false })
  s.emit('stop', {})
  assert.deepEqual(t.up.at(-1), { type: 'stop', source: 'voice' }, '不等模型反应')
  await t.clock.flush()
  assert.ok(t.order.indexOf('up:stop') < t.order.indexOf('audio:clear'), '先停，再清声音')
  assert.ok(t.order.indexOf('audio:clear') < t.order.indexOf('session:interrupt'))
  assert.equal(t.tracer.of('voice.stop')[0].origin, 'tool')
  s.userSays('停')
  await t.clock.flush()
  assert.equal(t.up.filter((m) => m.type === 'stop').length, 1, '用户原话和模型的 stop 是同一次')
  s.delegate('重新来一遍')
  await t.clock.flush()
  s.emit('stop', {})
  assert.equal(t.up.filter((m) => m.type === 'stop').length, 2, '交过新的事之后再说停：照停')
  await t.clock.advance(1000)
  s.emit('stop', {})
  assert.equal(t.up.filter((m) => m.type === 'stop').length, 3, '一秒以后的停照发')
})

test('停（用户的原话）：有事在做时整句是“停”一类就停；没事在做、或者句子里有别的内容时不停', async () => {
  const t = setupFront()
  const s = await t.live()
  t.state('planning')
  s.userSays('哎，停一下！')
  assert.deepEqual(t.up.at(-1), { type: 'stop', source: 'voice' })
  assert.equal(t.tracer.of('voice.stop').at(-1).origin, 'phrase')
  await t.clock.advance(2000)
  t.state('acting')
  s.userSays('把停止按钮点一下')
  s.userSays('不要停')
  await t.clock.flush()
  assert.equal(t.up.filter((m) => m.type === 'stop').length, 1)
  t.state('idle')
  s.userSays('停')
  assert.equal(t.up.filter((m) => m.type === 'stop').length, 1, '没事在做时“停”只是一句话')
  // 模型把“停”当成一件事交过来：有事在做时照停，不交意图
  t.state('acting')
  await t.clock.advance(2000)
  const id = s.delegate('停下')
  assert.deepEqual(s.of('resolve').at(-1).status, 'accepted')
  assert.equal(s.of('resolve').at(-1).id, id)
  assert.deepEqual(t.up.at(-1), { type: 'stop', source: 'voice' })
  await t.clock.flush()
  assert.equal(t.intents().length, 0)
})

test('外壳的停止钮：照常交给会话，它正在说的话也停下', async () => {
  const t = setupFront()
  const s = await t.live()
  s.agentSays('a1', '这一句很长', { stop: false })
  t.port.emit({ type: 'stop', source: 'button' })
  assert.deepEqual(t.up.at(-1), { type: 'stop', source: 'button' })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 1)
  assert.equal(s.of('interrupt').length, 1)
  assert.equal(t.tracer.of('voice.interrupt')[0].why, 'button')
})

test('两次 Esc（会话变成 stopped，不是语音发的停）：它正在说的话也停下；语音自己发的停不重复清', async () => {
  const t = setupFront()
  const s = await t.live()
  t.state('acting')
  s.agentSays('a1', '我在说', { stop: false })
  t.state('stopped')
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 1)
  assert.equal(t.tracer.of('voice.interrupt')[0].why, 'stopped')
  t.state('idle')
  await t.clock.advance(5000)
  t.state('acting')
  s.agentSays('a2', '又在说', { stop: false })
  s.emit('stop', {})
  t.state('stopped')
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 2, '语音发的停只清一次')
})

// ───────────────────────── 回灌 ─────────────────────────

test('回灌：规划模型的字幕变成 say（带前缀）、不再发给外壳；确认、完成、做不到照发并 say；步骤照发并 note', async () => {
  const t = setupFront()
  const s = await t.live()
  const sent = () => t.port.sent.filter((m) => m.type !== 'voice')
  const base = sent().length
  assert.equal(t.front.send({ type: 'caption', text: '先打开邮件', final: true }), true)
  assert.equal(sent().length, base, '字幕不发给外壳')
  assert.deepEqual(s.says().at(-1), `${SPEAK_PREFIX}先打开邮件`)
  t.front.send({ type: 'caption', text: '半截', final: false })
  assert.equal(sent().length, base, '半截的也不显示')
  assert.equal(s.of('say').length, 1, '半截的不念')
  t.front.send({ type: 'step', title: '正在点击“转发”' })
  assert.equal(sent().at(-1).type, 'step')
  assert.equal(s.notes().at(-1), `${NOTE_PREFIX}正在点击“转发”`)
  const confirm = { type: 'confirm', id: 'c_1', title: '要发送这封邮件吗？', reason: 'r', facts: [], primary: '发送', secondary: '不发送', timeoutMs: 30000 }
  t.front.send(confirm)
  assert.equal(sent().at(-1), confirm, '确认卡照发')
  assert.equal(s.says().at(-1), `${SPEAK_PREFIX}需要你确认：要发送这封邮件吗？`)
  assert.equal(s.of('say').at(-1).verbatim, true, '确认的问话一字不差')
  t.front.send({ type: 'confirm_clear', id: 'c_1' })
  t.front.send({ type: 'done', summary: '已经转发给张三' })
  assert.equal(sent().at(-1).type, 'done')
  assert.equal(s.says().at(-1), `${SPEAK_PREFIX}已经转发给张三`)
  assert.equal(s.of('say').at(-1).verbatim, undefined, '不带数字的结果照旧')
  t.front.send({ type: 'done', summary: '一共 3 封未读' })
  assert.equal(s.of('say').at(-1).verbatim, true, '带数字的结果一字不差')
  t.front.send({ type: 'fail', message: '找不到转发按钮' })
  assert.equal(sent().at(-1).type, 'fail')
  assert.equal(s.says().at(-1), `${SPEAK_PREFIX}找不到转发按钮`)
  assert.equal(s.of('say').at(-1).verbatim, true, '做不到的原因一字不差')
  const pointer = { type: 'pointer', x: 1, y: 2, kind: 'click' }
  const says = s.of('say').length
  t.front.send(pointer)
  t.front.send({ type: 'ink', id: 'ink1', shape: 'circle', rect: { x: 1, y: 2, w: 3, h: 4 } })
  assert.equal(sent().at(-2), pointer)
  assert.equal(s.of('say').length, says, '光标和画的圈不出声')
  assert.equal(t.tracer.of('voice.say').length, s.of('say').length)
  assert.ok(t.tracer.of('voice.note').length >= 1)
})

test('回灌：接手（yielded）说“你在用这个窗口，我先停下了”，只说一次；模型出错（先 fail 再 yielded）时不说', async () => {
  const t = setupFront()
  const s = await t.live()
  t.state('acting')
  t.state('yielded')
  assert.equal(s.says().at(-1), `${SPEAK_PREFIX}${YIELDED_TEXT}`)
  t.state('yielded')
  assert.equal(s.says().filter((x) => x.includes(YIELDED_TEXT)).length, 1)
  t.state('planning')
  t.front.send({ type: 'fail', message: '模型没有回应，先停下等你' })
  t.state('yielded')
  assert.equal(s.says().filter((x) => x.includes(YIELDED_TEXT)).length, 1, '那不是用户接手')
})

test('回灌：verbatim 的连接器（档案 capabilities.verbatim）念原话时不加前缀', async () => {
  const t = setupFront({ profile: fakeProfile({ id: 'moss-live', connector: 'moss-live', capabilities: { fullDuplex: true, verbatim: true }, dispatch: 'transcript' }), profileId: 'moss-live' })
  const s = await t.live()
  t.front.send({ type: 'fail', message: '找不到转发按钮' })
  assert.deepEqual(s.of('say').at(-1), { method: 'say', text: '找不到转发按钮', verbatim: true })
  t.front.send({ type: 'caption', text: '先打开邮件', final: true })
  assert.deepEqual(s.of('say').at(-1), { method: 'say', text: `${SPEAK_PREFIX}先打开邮件` })
})

test('回灌：say 失败（同步抛错或 Promise 被拒）时把原来的字幕照发，不能让用户既听不到也看不到', async () => {
  for (const failSay of [true, 'reject']) {
    const t = setupFront({ sessionOptions: { failSay } })
    await t.live()
    const caption = { type: 'caption', text: '先打开邮件', final: true }
    t.front.send(caption)
    await t.clock.flush()
    assert.equal(t.port.last('caption'), caption, `failSay=${failSay}`)
    assert.equal(t.tracer.of('voice.error').at(-1).phase, 'say')
  }
})

test('回灌：对话没开着、或者连接中时字幕照发，不 say', async () => {
  const t = setupFront()
  const caption = { type: 'caption', text: '先打开邮件', final: true }
  t.front.send(caption)
  assert.equal(t.port.last('caption'), caption)
  const hold = t.create.holdNext()
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  const c2 = { type: 'caption', text: '连接中', final: true }
  t.front.send(c2)
  assert.equal(t.port.last('caption'), c2)
  hold.release()
  await t.clock.flush()
  assert.equal(t.session().of('say').length, 0)
})

test('字幕：user_text → voice_text；agent_text → caption（spoken 为 true）', async () => {
  const t = setupFront()
  const s = await t.live()
  s.emit('user_text', { text: '帮我', final: false })
  s.emit('user_text', { text: '帮我看看', final: true })
  assert.deepEqual(t.port.of('voice_text'), [{ type: 'voice_text', text: '帮我', final: false }, { type: 'voice_text', text: '帮我看看', final: true }])
  s.emit('agent_text', { text: '好', final: false, itemId: 'a1' })
  s.emit('agent_text', { text: '好的', final: true, itemId: 'a1' })
  assert.deepEqual(t.port.of('caption'), [{ type: 'caption', text: '好', final: false, spoken: true }, { type: 'caption', text: '好的', final: true, spoken: true }])
  assert.deepEqual(t.tracer.of('voice.text').map((r) => [r.role, r.text]), [['user', '帮我看看'], ['agent', '好的']])
})

test('它开口念写给它看的内容（【后台…】开头）：不上字幕，马上清掉声音并让服务器停下这次回应', async () => {
  const t = setupFront({ profile: fakeProfile({ capabilities: { fullDuplex: true } }) })
  const s = await t.live()
  s.emit('agent_speech', { phase: 'start', itemId: 'e1' })
  s.emit('agent_audio', { pcm: Buffer.alloc(4800), itemId: 'e1' })
  s.emit('agent_text', { text: '【后', final: false, itemId: 'e1' })
  s.emit('agent_text', { text: '【后台·仅供了解】正在点击', final: false, itemId: 'e1' })
  s.emit('agent_text', { text: '【后台·仅供了解】正在点击“转发”', final: false, itemId: 'e1' })
  await t.clock.flush()
  const captions = t.port.of('caption').map((c) => c.text)
  assert.ok(!captions.some((c) => c.includes('【后台')), '念后台消息的话不上字幕')
  assert.equal(t.audio.of('clear').length, 1, '声音马上清掉，只清一次')
  assert.equal(s.calls.filter((c) => c.method === 'interrupt').length, 1, '让服务器停下这次回应')
  assert.equal(t.tracer.of('voice.echo').length, 1)
  // 正常的话照常
  s.agentSays('a2', '好，已经保存了。')
  await t.clock.flush()
  assert.ok(t.port.of('caption').some((c) => c.text === '好，已经保存了。'))
})
