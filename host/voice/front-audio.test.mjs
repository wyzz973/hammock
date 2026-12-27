import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupFront } from './front/testing.mjs'
import { FakeAudioPort } from './testing/fake-audio-port.mjs'
import { fakeProfile } from './testing/fake-session.mjs'

/**
 * 语音前台的声音一侧：播放、一句发完、打断（回合制和真全双工两种）、没有回声消除时的暂时不听、音量、音频进程出事。
 */

const DUPLEX = fakeProfile({ capabilities: { fullDuplex: true } })
const SPEAKER_NO_AEC = { mic: 'ok', aec: false, route: 'speaker' }

test('它的声音：agent_audio 按句子（itemId）交给音频进程播放；一句说完调用 audio.end；放完之前算它在说话', async () => {
  const t = setupFront()
  const s = await t.live()
  s.agentSays('a1', '好的', { chunks: 3, bytes: 4800 })
  assert.deepEqual(t.audio.of('play').map((c) => [c.stream, c.bytes]), [['a1', 4800], ['a1', 4800], ['a1', 4800]])
  assert.deepEqual(t.audio.of('end'), [{ method: 'end', stream: 'a1' }])
  // 放完之前用户开口（回合制）：算打断
  s.emit('user_speech', { phase: 'start' })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 1)
  // 下一句：先报放完，再开口就不清
  s.emit('user_speech', { phase: 'stop' })
  s.agentSays('a2', '再来一句', { chunks: 1 })
  t.audio.finish('a2')
  s.emit('user_speech', { phase: 'start' })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 1, '它没在说话时什么都不清')
})

test('一句说完：上一句没报“说完”就开始了新的一句，上一句也 end；“说完”先到、声音后到也 end', async () => {
  const t = setupFront()
  const s = await t.live()
  s.agentSays('a1', '', { chunks: 1, stop: false })
  s.agentSays('a2', '', { chunks: 1, stop: false })
  assert.deepEqual(t.audio.of('end').map((c) => c.stream), ['a1'])
  s.emit('agent_speech', { phase: 'start', itemId: 'a3' })
  s.emit('agent_speech', { phase: 'stop', itemId: 'a3' })
  s.emit('agent_audio', { pcm: Buffer.alloc(960), itemId: 'a3' })
  assert.deepEqual(t.audio.of('end').map((c) => c.stream), ['a1', 'a2', 'a3'])
})

test('打断（回合制）：它说话时用户开口 → 先 audio.clear() 拿到实际放出的毫秒数，再 session.interrupt({ playedMs, itemId })；这一句后到的声音和字扔掉', async () => {
  const t = setupFront()
  const s = await t.live()
  s.agentSays('a1', '这是一段很长的回答', { chunks: 2, stop: false })
  t.audio.nextClear = { stream: 'a1', ms: 120 }
  s.emit('user_speech', { phase: 'start' })
  await t.clock.flush()
  const clearAt = t.order.indexOf('audio:clear')
  const interruptAt = t.order.indexOf('session:interrupt')
  assert.ok(clearAt >= 0 && clearAt < interruptAt, '先清声音，拿到毫秒数，再告诉服务器')
  assert.deepEqual(s.of('interrupt'), [{ method: 'interrupt', playedMs: 120, itemId: 'a1' }])
  // 外壳上的字幕定稿成最后一版
  assert.deepEqual(t.port.last('caption'), { type: 'caption', text: '这是一段很长的回答', final: true, spoken: true })
  const plays = t.audio.of('play').length
  s.emit('agent_audio', { pcm: Buffer.alloc(960), itemId: 'a1' })
  s.emit('agent_text', { text: '这是一段很长的回答，还有后半句', final: true, itemId: 'a1' })
  assert.equal(t.audio.of('play').length, plays, '被打断那一句后到的声音不放')
  assert.equal(t.port.last('caption').text, '这是一段很长的回答', '后到的字不显示')
  // 服务器随后也报 interrupted：同一句不处理第二遍
  s.emit('interrupted', { itemId: 'a1' })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 1)
  assert.equal(s.of('interrupt').length, 1)
  assert.equal(t.tracer.of('voice.interrupt')[0].why, 'user')
  // 下一句照常放
  s.agentSays('a2', '好', { chunks: 1 })
  assert.equal(t.audio.of('play').at(-1).stream, 'a2')
})

test('打断（回合制）：服务器报 interrupted → 同样先清再 interrupt；已经全放完的（clear 回 null）按排队的时长报', async () => {
  const t = setupFront()
  const s = await t.live()
  s.agentSays('a1', '好的', { chunks: 2, bytes: 4800, stop: false })
  t.audio.nextClear = null
  s.emit('interrupted', { itemId: 'a1' })
  await t.clock.flush()
  assert.deepEqual(s.of('interrupt'), [{ method: 'interrupt', playedMs: 200, itemId: 'a1' }])
  assert.equal(t.tracer.of('voice.interrupt')[0].why, 'server')
})

test('打断（真全双工）：用户开口不清（“嗯”一声它不该停）；收到 interrupted、或者本机判定要停（“停”、按钮）才清，并且只清本机的声音，不调 interrupt', async () => {
  const t = setupFront({ profile: DUPLEX })
  const s = await t.live()
  s.agentSays('a1', '我在说', { stop: false })
  s.emit('user_speech', { phase: 'start' })
  s.emit('user_text', { text: '嗯', final: true })
  s.emit('user_speech', { phase: 'stop' })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 0)
  assert.equal(s.of('interrupt').length, 0)
  s.emit('interrupted', { itemId: 'a1' })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 1)
  assert.equal(s.of('interrupt').length, 0, '真全双工的模型自己管收不收声')
  assert.equal(t.tracer.of('voice.interrupt')[0].duplex, true)
  // 本机判定要停：有事在做时说“停”
  t.state('acting')
  s.agentSays('a2', '还在说', { stop: false })
  s.userSays('停')
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 2)
  // 按钮
  s.agentSays('a3', '又在说', { stop: false })
  await t.clock.advance(2000)
  t.port.emit({ type: 'stop', source: 'button' })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 3)
  assert.equal(s.of('interrupt').length, 0)
})

test('没有回声消除、走扬声器：它一出声就暂时不听（setGated、外壳 gated）；放完过 300 毫秒恢复；期间麦克风不上送', async () => {
  const t = setupFront({ status: SPEAKER_NO_AEC })
  const s = await t.live()
  assert.equal(t.port.last('voice').gated, false)
  s.agentSays('a1', '好', { chunks: 2 })
  assert.deepEqual(t.audio.of('setGated'), [{ method: 'setGated', gated: true }])
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: false, gated: true, screen: 'unavailable' })
  t.audio.frame()
  assert.equal(s.frames.count, 0, '暂时不听时不上送')
  t.audio.finish('a1')
  await t.clock.advance(299)
  assert.equal(t.front.voice.gated, true)
  await t.clock.advance(1)
  assert.deepEqual(t.audio.of('setGated').at(-1), { method: 'setGated', gated: false })
  assert.equal(t.port.last('voice').gated, false)
  t.audio.frame()
  assert.equal(s.frames.count, 1)
  // 300 毫秒之内又开始说：不恢复
  s.agentSays('a2', '再说', { chunks: 1 })
  t.audio.finish('a2')
  await t.clock.advance(200)
  s.agentSays('a3', '还有', { chunks: 1 })
  await t.clock.advance(500)
  assert.equal(t.front.voice.gated, true)
  assert.equal(t.audio.of('setGated').filter((c) => !c.gated).length, 1)
})

test('暂时不听时点麦克风钮（外壳发 unmute）：当作“我要说话”——打断它、马上恢复上送，外壳收到 gated:false', async () => {
  const t = setupFront({ status: SPEAKER_NO_AEC })
  const s = await t.live()
  s.agentSays('a1', '一段很长的话', { stop: false })
  assert.equal(t.front.voice.gated, true)
  t.port.emit({ type: 'voice', action: 'unmute' })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'unavailable' })
  assert.deepEqual(t.audio.of('setGated').at(-1), { method: 'setGated', gated: false })
  await t.clock.flush()
  assert.equal(t.audio.of('clear').length, 1)
  assert.equal(s.of('interrupt').length, 1)
  t.audio.frame()
  assert.equal(s.frames.count, 1)
  // 这不是“停”：紧接着说的“停”照停
  t.state('acting')
  s.userSays('停')
  assert.deepEqual(t.up.at(-1), { type: 'stop', source: 'voice' })
})

test('恢复听的时候用户的话已经说了一半（clipped）：上一条字幕请他再说一遍，不念；它不出声的时候也一样', async () => {
  const t = setupFront({ status: SPEAKER_NO_AEC })
  const s = await t.live()
  s.agentSays('a1', '好', { chunks: 2 })
  t.audio.finish('a1')
  await t.clock.advance(300)
  assert.equal(t.front.voice.gated, false)
  const hint = { type: 'caption', text: '语音不完整，请重说', final: true, spoken: false }
  t.port.sent.length = 0
  t.audio.clipped()
  await t.clock.flush()
  assert.deepEqual(t.port.sent, [hint])
  assert.equal(s.of('say').length, 0)
  assert.equal(t.tracer.of('voice.clipped').length, 1)
  // “先别说了”之后：要说的本来就只上字幕
  await t.clock.advance(1000)
  t.port.emit({ type: 'voice', action: 'quiet_on' })
  t.port.sent.length = 0
  t.audio.clipped()
  await t.clock.flush()
  assert.deepEqual(t.port.sent, [hint])
  assert.equal(s.of('say').length, 0)
})

test('没有回声消除：用户正说着，它要出声就只上字幕，不关麦；他说完之后的下一句照常出声', async () => {
  const t = setupFront({ status: SPEAKER_NO_AEC, profile: fakeProfile({ capabilities: { fullDuplex: true } }) })
  const s = await t.live()
  s.emit('user_speech', { phase: 'start' })
  t.port.sent.length = 0
  s.agentSays('a1', '嗯嗯', { chunks: 2 })
  assert.equal(t.front.voice.gated, false)
  assert.equal(t.audio.of('play').length, 0)
  assert.ok(t.port.of('caption').length > 0 && t.port.of('caption').every((m) => /^嗯+$/.test(m.text) && m.spoken === undefined), JSON.stringify(t.port.of('caption')))
  t.audio.frame()
  assert.equal(s.frames.count, 1, '接着听他说')
  s.emit('user_speech', { phase: 'stop' })
  s.agentSays('a2', '好的', { chunks: 2 })
  assert.equal(t.front.voice.gated, true)
  assert.ok(t.audio.of('play').length > 0)
})

test('clipped：静音着、正在结束、对话没开着，都不提示（他没在对它说话，或者说了也没用）', async () => {
  const t = setupFront({ status: SPEAKER_NO_AEC })
  const s = await t.live()
  const hints = () => t.port.of('caption').filter((m) => m.text === '语音不完整，请重说').length
  t.port.emit({ type: 'voice', action: 'mute' })
  t.audio.clipped()
  assert.equal(hints(), 0)
  t.port.emit({ type: 'voice', action: 'unmute' })
  t.audio.clipped()
  assert.equal(hints(), 1, '取消静音就提示')
  await t.clock.advance(1000)
  s.agentSays('a1', '好的，再见')
  s.emit('end', {})
  assert.equal(t.front.state, 'live', '等它把再见说完')
  t.audio.clipped()
  assert.equal(hints(), 1)
  t.audio.finish('a1')
  await t.clock.advance(3000)
  assert.equal(t.front.state, 'off')
  t.audio.clipped()
  assert.equal(hints(), 1)
  assert.equal(t.tracer.of('voice.clipped').length, 1)
})

const NO_SOUND = { type: 'caption', text: '未检测到声音，请检查麦克风', final: true, spoken: false }

test('麦克风收到的一直全是 0（silent）：上一条字幕，不念、不断开、不出卡片；一次对话只说一次，下一次对话重新算', async () => {
  const t = setupFront()
  const s = await t.live()
  t.port.sent.length = 0
  t.audio.silent()
  await t.clock.flush()
  assert.deepEqual(t.port.sent, [NO_SOUND])
  assert.equal(s.of('say').length, 0)
  assert.equal(s.of('note').length, 0, '不告诉语音模型：它会念出来')
  assert.equal(t.front.state, 'live')
  t.audio.silent()   // 换了设备、音频进程重启之后又报
  assert.equal(t.port.of('caption').length, 1)
  assert.equal(t.tracer.of('voice.silent').length, 1)
  // 有声音了照常听
  t.audio.frame()
  assert.equal(s.frames.count, 1)

  t.port.emit({ type: 'voice', action: 'stop' })
  t.audio.silent()
  assert.equal(t.port.of('caption').length, 1, '对话没开着，不说')
  await t.live()
  t.audio.silent()
  assert.deepEqual(t.port.of('caption'), [NO_SOUND, NO_SOUND])
})

test('silent：语音模型还没接上、用户点了静音，都照说（说的是麦克风本身，过一会儿他就要用）；正在道别不说', async () => {
  const connected = Promise.withResolvers()
  const t = setupFront({ createSession: () => connected.promise })
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7'] })
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  t.audio.silent()
  assert.deepEqual(t.port.of('caption'), [NO_SOUND])

  const muted = setupFront()
  await muted.live()
  muted.port.emit({ type: 'voice', action: 'mute' })
  muted.audio.silent()
  assert.deepEqual(muted.port.of('caption'), [NO_SOUND])

  const leaving = setupFront()
  const s = await leaving.live()
  s.agentSays('a1', '好的，再见')
  s.emit('end', {})
  leaving.port.sent.length = 0
  leaving.audio.silent()
  assert.equal(leaving.port.of('caption').length, 0)
})

for (const [label, status, profile] of [
  ['有回声消除', { mic: 'ok', aec: true, route: 'speaker' }, undefined],
  ['戴耳机', { mic: 'ok', aec: false, route: 'headphones' }, undefined],
  ['服务器自己消回声', SPEAKER_NO_AEC, fakeProfile({ capabilities: { serverAec: true } })],
]) {
  test(`${label}：不暂时不听`, async () => {
    const t = setupFront({ status, ...(profile ? { profile } : {}) })
    const s = await t.live()
    s.agentSays('a1', '好', { chunks: 1 })
    assert.equal(t.audio.of('setGated').length, 0)
    assert.equal(t.front.voice.gated, false)
  })
}

test('输出设备换了（status 重报）：从扬声器换成耳机，正在暂时不听的马上恢复；麦克风没了就结束对话', async () => {
  const t = setupFront({ status: SPEAKER_NO_AEC })
  const s = await t.live()
  s.agentSays('a1', '好', { stop: false })
  assert.equal(t.front.voice.gated, true)
  t.audio.setStatus({ mic: 'ok', aec: false, route: 'headphones' })
  assert.equal(t.front.voice.gated, false)
  t.audio.setStatus({ mic: 'unavailable', aec: false, route: 'headphones' })
  assert.equal(t.front.state, 'off')
  assert.equal(t.port.last('voice').error.code, 'mic_unavailable')
})

test('音量：只在对话开着时转给外壳，限到每秒最多 30 条，夹在 0 到 1', async () => {
  const t = setupFront()
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  t.front.send({ type: 'state', state: 'idle' })
  const s = t.session()
  assert.ok(s)
  t.port.emit({ type: 'voice', action: 'stop' })
  await t.clock.flush()
  t.audio.level(0.5, 0.5)
  assert.equal(t.port.of('voice_level').length, 0, '对话没开着不发')
  await t.live({ hello: false })
  for (let i = 0; i < 100; i++) { t.audio.level(0.5, 0.2); await t.clock.advance(5) }
  assert.equal(t.port.of('voice_level').length, 30, '任意一秒里最多 30 条')
  await t.clock.advance(1000)
  t.audio.level(2, -1)
  assert.deepEqual(t.port.last('voice_level'), { type: 'voice_level', input: 1, output: 0 })
})

test('音频进程退出：对话以 audio 结束；下一次开始重新建一个音频端口', async () => {
  const made = []
  const t = setupFront({ audioFactory: () => { const a = new FakeAudioPort(); made.push(a); return a } })
  await t.live()
  made[0].exit(9)
  assert.equal(t.front.state, 'off')
  assert.equal(t.port.last('voice').error.code, 'audio')
  await t.clock.flush()
  assert.equal(made[0].disposed, true)
  await t.live({ hello: false })
  assert.equal(made.length, 2)
})

test('音频进程报告的帧和音量都不进轨迹；轨迹里没有任何音频内容', async () => {
  const t = setupFront()
  const s = await t.live()
  for (let i = 0; i < 5; i++) t.audio.frame(Buffer.alloc(960, 7))
  t.audio.level(0.3, 0.1)
  s.agentSays('a1', '好的', { chunks: 2 })
  s.emit('usage', { input_tokens: 12, output_audio_tokens: 30 })
  const json = JSON.stringify(t.tracer.records)
  assert.ok(!/"pcm"|"type":"Buffer"|"data":\[/.test(json), '没有音频内容')
  assert.deepEqual(t.tracer.of('voice.usage')[0].usage, { input_tokens: 12, output_audio_tokens: 30 })
})

test('它报了“说完”而音频进程迟迟不报放完：按时长再等一会儿就当放完（不至于一直算它在说话）', async () => {
  const t = setupFront({ status: SPEAKER_NO_AEC })
  const s = await t.live()
  s.agentSays('a1', '好', { chunks: 2, bytes: 4800 })
  assert.equal(t.front.voice.gated, true)
  await t.clock.advance(200 + 5000 + 300)
  assert.equal(t.front.voice.gated, false)
})
