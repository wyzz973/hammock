/**
 * 胶囊藏起来（外壳的 capsule 消息）：麦克风开着，屏幕上就一定看得到麦克风钮，所以藏着的时候一定没在听；叫回来以后和藏之前一样。
 * 假音频端口、假外壳、可控的时钟；不起进程，不开麦克风。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flowFront, listenFront, setupFront } from './front/testing.mjs'
import { FakeAudioPort } from './testing/fake-audio-port.mjs'

const hide = async (t) => { t.port.emit({ type: 'capsule', hidden: true }); await t.clock.flush() }
const show = async (t) => { t.port.emit({ type: 'capsule', hidden: false }); await t.clock.flush() }
/** 发给外壳的 voice，写成“状态[/静音]”。 */
const told = (t) => t.port.of('voice').map((m) => `${m.state}${m.muted ? '/静音' : ''}`)
/** 没有一个音频进程还开着麦克风。 */
const silent = (t) => t.audios.every((a) => a.disposed && !a.started)

test('在听的时候藏：先关麦克风，音频进程退干净了才说结束了；叫回来接着听', async () => {
  const t = await listenFront()
  const first = t.audio
  const leaving = first.holdDispose()
  await hide(t)
  assert.equal(t.front.state, 'off')
  assert.deepEqual(first.methods().slice(-2), ['stop', 'dispose'])
  assert.deepEqual(told(t), [], '进程还没退：不能说已经没在听')
  await t.voice('mute')
  assert.deepEqual(told(t), [], '这时点麦克风也一样')
  leaving.release()
  await t.clock.flush()
  assert.deepEqual(t.port.of('voice'), [{ type: 'voice', available: true, state: 'ended', reason: 'user', screen: 'unavailable', local: true }])
  assert.ok(silent(t))

  await t.at(3600_000)
  assert.equal(t.audios.length, 1, '藏多久都不开')
  await show(t)
  assert.equal(t.front.state, 'live')
  assert.equal(t.audios.length, 2)
  assert.deepEqual(told(t), ['ended', 'connecting', 'live'])
  await t.piece('点下一页')
  assert.deepEqual(t.out(), ['召唤', '未完[1~2] 点下一页，'], '回来以后照样听得到')
})

test('静音的时候藏：叫回来还是静音，从头到尾没有一刻是开着的；这时听到的不交', async () => {
  const t = await listenFront()
  await t.voice('mute')
  t.clear()
  await hide(t)
  await show(t)
  assert.deepEqual(told(t), ['ended', 'connecting/静音', 'live/静音'])
  assert.equal(t.audio.muted, true)
  assert.deepEqual(t.audio.methods().slice(0, 2), ['start', 'setMuted'])
  await t.sound(true)
  await t.piece('点下一页')
  assert.deepEqual(t.out(), [])
  await t.voice('unmute')
  assert.equal(told(t).at(-1), 'live')
})

test('本来就没在听的时候藏：叫回来也不听', async () => {
  const never = await listenFront({ open: false })
  await never.hello()
  const closed = await listenFront()
  await closed.voice('stop')
  for (const t of [never, closed]) {
    const audios = t.audios.length
    await hide(t)
    await show(t)
    await t.at(60_000)
    assert.equal(t.front.state, 'off')
    assert.equal(t.audios.length, audios)
  }
})

test('会说话的对话：藏起来就断开，不接着花钱；叫回来重新连上', async () => {
  const t = setupFront()
  const session = await t.live()
  await hide(t)
  assert.equal(session.of('close').length, 1)
  assert.ok(silent(t))
  assert.equal(told(t).at(-1), 'ended')
  await t.clock.advance(3600_000)
  assert.equal(t.create.created.length, 1)
  await show(t)
  assert.equal(t.front.state, 'live')
  assert.equal(t.create.created.length, 2)
})

test('还在等他答应用麦克风就藏了：之后答应了也不开，叫回来重新来过', async () => {
  const audios = []
  const t = setupFront({ audioFactory: () => { const a = new FakeAudioPort(); if (!audios.length) a.asking = a.holdStart(); audios.push(a); return a } })
  t.port.emit({ type: 'hello', pid: 1, windowIds: [] })
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  await hide(t)
  audios[0].asking.release()
  await t.clock.flush()
  assert.equal(t.front.state, 'off')
  assert.equal(t.create.created.length, 0)
  await show(t)
  assert.equal(t.front.state, 'live')
})

test('麦克风没了、正隔一会儿试一次的时候藏：不再试；叫回来接着试', async () => {
  const t = await listenFront()
  t.audio.setStatus({ mic: 'unavailable', aec: false, route: 'unknown' })
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  await hide(t)
  const starts = () => t.audios.flatMap((a) => a.of('start')).length
  const before = starts()
  await t.at(600_000)
  assert.equal(starts(), before)
  await show(t)
  assert.equal(starts(), before + 1)
})

test('刚藏又叫回来：不说结束了，等前一个音频进程退干净再开新的，不会两个一起开着麦克风', async () => {
  const t = await listenFront()
  const first = t.audio
  const leaving = first.holdDispose()
  await hide(t)
  await show(t)
  assert.equal(t.audios.length, 1)
  assert.deepEqual(told(t), ['connecting'])
  leaving.release()
  await t.clock.flush()
  assert.deepEqual(told(t), ['connecting', 'live'])
  assert.equal(t.audios.length, 2)
  assert.ok(first.disposed)
})

test('藏、叫回来、又藏：停在藏着；这中间谁都没开着', async () => {
  const t = await listenFront()
  const leaving = t.audio.holdDispose()
  await hide(t)
  await show(t)
  await hide(t)
  leaving.release()
  await t.clock.flush()
  assert.equal(t.front.state, 'off')
  assert.ok(silent(t))
  assert.deepEqual(told(t), ['connecting', 'ended'])
  await show(t)
  assert.equal(t.front.state, 'live', '一直记得藏之前在听')
})

test('藏着又藏一次：记着的还是头一次藏之前的样子', async () => {
  const t = await listenFront()
  await hide(t)
  await hide(t)
  await show(t)
  assert.equal(t.front.state, 'live')
})

test('藏着的时候从菜单里点了开始聆听：照这一下的，胶囊跟着出来也不会再开一遍', async () => {
  const t = await listenFront()
  await t.voice('mute')
  await hide(t)
  await t.voice('start')
  await show(t)
  assert.equal(t.front.state, 'live')
  assert.equal(t.front.voice.muted, false)
  assert.equal(t.audios.length, 2)
  assert.equal(t.audio.of('start').length, 1)
})

test('藏着的时候外壳重起了：接着不听', async () => {
  const t = await listenFront()
  await hide(t)
  t.port.onExit()
  await t.hello(101)
  await t.at(60_000)
  assert.equal(t.front.state, 'off')
  assert.ok(silent(t))
})

test('藏着的时候手上的事照做，要说的照样给外壳，不为它开麦克风', async () => {
  const t = await flowFront({ session: false })
  t.state('acting')
  await hide(t)
  t.port.sent.length = 0
  t.front.send({ type: 'confirm', id: 'c_1', title: '要删除吗？' })
  await t.clock.advance(60_000)
  assert.deepEqual(t.port.sent.map((m) => m.type), ['confirm'])
  assert.ok(silent(t))
  t.port.emit({ type: 'confirm_result', id: 'c_1', decision: 'approve' })
  assert.deepEqual(t.up.at(-1), { type: 'confirm_result', id: 'c_1', decision: 'approve' })
})

test('主机意外没了、重起的这一份：打开就听的也先不听，叫回来照藏之前的来', async () => {
  for (const [hidden, state, muted] of [['live', 'live', false], ['muted', 'live', true], ['off', 'off', false]]) {
    const t = await listenFront({ open: false, hidden })
    await t.hello()
    assert.equal(await t.front.startListening(), true)
    await t.at(60_000)
    assert.equal(t.audios.length, 0, hidden)
    await show(t)
    assert.deepEqual([t.front.state, t.front.voice.muted], [state, muted], hidden)
  }
})
