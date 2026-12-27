import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VOICE_INSTRUCTIONS, VOICE_INSTRUCTIONS_WITH_SCREEN } from './front/instructions.mjs'
import { VIDEO_DEFAULTS } from './front/screen.mjs'
import { FakeScreenFeed, setupFront } from './front/testing.mjs'
import { fakeProfile } from './testing/fake-session.mjs'
import { PERMISSIONS } from '../native/permissions.mjs'

/**
 * 给语音模型看屏幕（contract “VoiceFront 的行为”的屏幕画面一段）：档案 capabilities.vision 为 'screen' 且设置打开时，
 * createVoiceSession 带 video 选项，接通后按 session.video 启动屏幕画面源，帧转给 session.appendVideo。
 * 假画面源（不截屏）、假语音会话、可控的时钟。
 */

const SEEING = fakeProfile({ id: 'moss-live', connector: 'moss-live', capabilities: { fullDuplex: true, vision: 'screen', verbatim: true }, dispatch: 'transcript' })
const SCREEN_ON = { enabled: true, pauseForApps: ['com.apple.keychainaccess', 'com.1password.1password'] }

async function seeing({ profile = SEEING, screen = SCREEN_ON, screenFeed, start = true } = {}) {
  const t = setupFront({ profile, profileId: profile.id, screen, ...(screenFeed !== undefined ? { screenFeed } : {}) })
  if (start) {
    t.front.start()
    await t.clock.flush()
  }
  return t
}

test('看不了屏幕的情形：档案不能看、设置没打开、没有画面源——screen 都是 unavailable，建会话不带 video，不起画面源', async () => {
  for (const [label, opts] of [
    ['档案不能看', { profile: fakeProfile({ id: 'plain' }) }],
    ['设置没打开', { screen: { enabled: false } }],
    ['没有画面源', { screenFeed: null }],
  ]) {
    const t = await seeing(opts)
    t.port.emit({ type: 'hello', pid: 100, windowIds: ['7'] })
    assert.equal(t.port.last('voice').screen, 'unavailable', label)
    const s = await t.live({ hello: false })
    assert.equal(t.create.calls[0].options.video, undefined, label)
    assert.equal(t.create.calls[0].options.instructions, VOICE_INSTRUCTIONS, label)
    assert.equal(t.feeds.length, 0, label)
    assert.equal(t.port.last('voice').screen, 'unavailable', label)
    assert.equal(s.of('setVideo').length, 0, label)
    t.port.emit({ type: 'voice', action: 'screen_on' })
    await t.clock.flush()
    assert.equal(t.feeds.length, 0, `${label}：点了也不开`)
  }
})

test('能看屏幕：hello 之后 screen 为 off；接通时带 video 选项（缺省值，档案的 session.video 覆盖）和能看屏幕的说明', async () => {
  const profile = fakeProfile({ ...SEEING, session: { video: { fps: 3 } } })
  const t = await seeing({ profile })
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7', '8'] })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'off', screen: 'off' })
  await t.live({ hello: false })
  assert.deepEqual(t.create.calls[0].options.video, { ...VIDEO_DEFAULTS, fps: 3 })
  assert.equal(t.create.calls[0].options.instructions, VOICE_INSTRUCTIONS_WITH_SCREEN)
})

test('档案还没读进来时外壳先 hello：先报 unavailable，读进来之后再报一次 off', async () => {
  const t = await seeing({ start: false })
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7'] })
  assert.equal(t.port.last('voice').screen, 'unavailable')
  await t.clock.flush()
  assert.equal(t.port.last('voice').screen, 'off')
})

test('接通后按 session.video 启动画面源（排除外壳的窗口、带暂停名单），setVideo 打开，外壳 screen 为 on；帧转给 appendVideo，captureMs 换算到语音会话的起点', async () => {
  const feed = new FakeScreenFeed()
  const hold = feed.holdStart()
  const t = await seeing({ screenFeed: feed })
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7', '8'] })
  const s = await t.live({ hello: false })
  assert.deepEqual(feed.of('start')[0], {
    method: 'start', fps: 5, maxLongSide: 960, bitrateKbps: 1200, keyframeIntervalMs: 2000,
    excludeWindowIds: ['7', '8'], pauseForApps: ['com.apple.keychainaccess', 'com.1password.1password'],
  })
  assert.equal(t.port.last('voice').screen, 'off', '画面源还没起来')
  await t.clock.advance(500)
  hold.release()
  await t.clock.flush()
  assert.deepEqual(s.of('setVideo'), [{ method: 'setVideo', source: 'screen', enabled: true }])
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'on' })
  assert.deepEqual(t.tracer.of('voice.screen')[0], { name: 'voice.screen', state: 'on', width: 1440, height: 900 })
  assert.ok(s.notes().some((n) => n.includes('屏幕画面开了')))
  feed.frame({ keyframe: true, captureMs: 0 })
  feed.frame({ captureMs: 200 })
  assert.deepEqual(s.videoFrames, [
    { source: 'screen', keyframe: true, captureMs: 500, bytes: 1200 },
    { source: 'screen', keyframe: false, captureMs: 700, bytes: 1200 },
  ], '画面源 500 毫秒之后才起来：它的 0 是会话的 500')
  assert.ok(!JSON.stringify(t.tracer.records).includes('"data"'), '画面不进轨迹')
})

test('隐私：画面源暂停（正在输密码、名单里的应用在最前面）时外壳 screen 为 paused，这期间一帧也不发；恢复后接着发', async () => {
  const t = await seeing()
  const s = await t.live()
  await t.clock.flush()
  const feed = t.feed
  feed.frame({ captureMs: 0 })
  feed.state('paused', 'secure_input')
  assert.equal(t.port.last('voice').screen, 'paused')
  assert.deepEqual(t.tracer.of('voice.screen').at(-1), { name: 'voice.screen', state: 'paused', reason: 'secure_input' })
  feed.frame({ captureMs: 100 })
  assert.equal(s.videoFrames.length, 1, '暂停时不发')
  assert.ok(s.notes().some((n) => n.includes('暂停')))
  feed.state('live')
  assert.equal(t.port.last('voice').screen, 'on')
  feed.frame({ captureMs: 200 })
  assert.equal(s.videoFrames.length, 2)
})

test('胶囊上关掉（screen_off）：setVideo 关闭、停掉画面源，外壳 screen 为 off，之后的帧不发；screen_on 再打开', async () => {
  const t = await seeing()
  const s = await t.live()
  await t.clock.flush()
  const feed = t.feed
  feed.frame({ captureMs: 0, bytes: 1000 })
  feed.frame({ captureMs: 200, bytes: 500 })
  t.port.emit({ type: 'voice', action: 'screen_off' })
  assert.deepEqual(s.of('setVideo').at(-1), { method: 'setVideo', source: 'screen', enabled: false })
  assert.equal(t.port.last('voice').screen, 'off')
  await t.clock.flush()
  assert.equal(feed.of('stop').length, 1)
  assert.deepEqual(t.tracer.of('voice.screen').at(-1), { name: 'voice.screen', state: 'off', reason: 'user', frames: 2, bytes: 1500 })
  feed.frame({ captureMs: 300 })
  assert.equal(s.videoFrames.length, 2)
  t.port.emit({ type: 'voice', action: 'screen_on' })
  await t.clock.flush()
  assert.equal(feed.of('start').length, 2)
  assert.equal(t.port.last('voice').screen, 'on')
  assert.deepEqual(s.of('setVideo').at(-1), { method: 'setVideo', source: 'screen', enabled: true })
  // 对话没开着时点：只回当前状态
  t.port.emit({ type: 'voice', action: 'stop' })
  t.port.emit({ type: 'voice', action: 'screen_on' })
  await t.clock.flush()
  assert.equal(feed.of('start').length, 2)
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'off', screen: 'off' })
})

test('画面源开不起来：没有权限、出错时对话照常，screen 为 off（可以再点开）；helper 太旧时 screen 为 unavailable', async () => {
  for (const [result, screen] of [
    [{ ok: false, code: 'NO_PERMISSION', message: '没有屏幕录制权限' }, 'off'],
    [{ ok: false, code: 'ERROR', message: 'x' }, 'off'],
    [{ ok: false, code: 'UNSUPPORTED', message: 'helper 太旧' }, 'unavailable'],
  ]) {
    const t = await seeing({ screenFeed: new FakeScreenFeed({ result }) })
    const s = await t.live()
    await t.clock.flush()
    assert.equal(t.front.state, 'live', result.code)
    assert.equal(t.port.last('voice').screen, screen, result.code)
    assert.equal(s.of('setVideo').length, 0, result.code)
    assert.deepEqual(t.tracer.of('voice.screen').at(-1), { name: 'voice.screen', state: 'off', reason: result.code })
  }
  const t = await seeing({ screenFeed: new FakeScreenFeed({ startError: new Error('连不上 helper') }) })
  await t.live()
  await t.clock.flush()
  assert.equal(t.front.state, 'live')
  assert.equal(t.port.last('voice').screen, 'off')
})

test('没有给看屏幕的权限：上一条字幕说清楚，叫法和系统设置里的一样，不念；一次对话只说一次，下一次对话再说；别的原因开不起来不说', async () => {
  const hint = { type: 'caption', text: `无法读取屏幕，需要“${PERMISSIONS.screenRecording}”权限`, final: true, spoken: false }
  const t = await seeing({ screenFeed: new FakeScreenFeed({ result: { ok: false, code: 'NO_PERMISSION', message: 'Screen Recording permission is not granted' } }) })
  const s = await t.live()
  await t.clock.flush()
  assert.deepEqual(t.port.of('caption'), [hint])
  assert.equal(s.of('say').length, 0)
  assert.equal(t.front.state, 'live')
  t.port.emit({ type: 'voice', action: 'screen_on' })   // 又点了一次屏幕钮
  await t.clock.flush()
  assert.equal(t.feed.of('start').length, 2)
  assert.equal(t.port.of('caption').length, 1)

  t.port.emit({ type: 'voice', action: 'stop' })
  await t.live()
  await t.clock.flush()
  assert.deepEqual(t.port.of('caption'), [hint, hint])

  for (const code of ['ERROR', 'UNSUPPORTED']) {
    const other = await seeing({ screenFeed: new FakeScreenFeed({ result: { ok: false, code, message: 'x' } }) })
    await other.live()
    await other.clock.flush()
    assert.deepEqual(other.port.of('caption'), [], code)
  }
})

test('连接器没接受 video（session.video 为 null）：这次对话不看屏幕，不起画面源', async () => {
  const t = setupFront({ profile: SEEING, profileId: SEEING.id, screen: SCREEN_ON, sessionOptions: { video: null } })
  t.front.start()
  await t.clock.flush()
  const s = await t.live()
  await t.clock.flush()
  assert.equal(t.feeds.length, 0)
  assert.equal(t.port.last('voice').screen, 'unavailable')
  assert.equal(s.of('setVideo').length, 0)
})

test('画面源报 ended：setVideo 关闭，screen 为 off', async () => {
  const t = await seeing()
  const s = await t.live()
  await t.clock.flush()
  t.feed.state('ended', 'display_changed')
  assert.deepEqual(s.of('setVideo').at(-1), { method: 'setVideo', source: 'screen', enabled: false })
  assert.equal(t.port.last('voice').screen, 'off')
  assert.equal(t.tracer.of('voice.screen').at(-1).reason, 'ended:display_changed')
})

test('对话结束：先 setVideo 关闭、停掉画面源，再关会话；ended 消息里 screen 为 off', async () => {
  const t = await seeing()
  const s = await t.live()
  await t.clock.flush()
  t.port.emit({ type: 'voice', action: 'stop' })
  const setVideoAt = s.calls.findIndex((c) => c.method === 'setVideo' && c.enabled === false)
  const closeAt = s.calls.findIndex((c) => c.method === 'close')
  assert.ok(setVideoAt >= 0 && setVideoAt < closeAt, '先关画面再关会话')
  await t.clock.flush()
  assert.equal(t.feed.of('stop').length, 1)
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'ended', reason: 'user', screen: 'off' })
})

test('重连之后：新会话也 setVideo 打开，并要一个关键帧；帧按新会话的起点算时间，新会话之前采的不发', async () => {
  const t = await seeing()
  const s1 = await t.live()
  await t.clock.flush()
  const feed = t.feed
  s1.drop()
  feed.frame({ captureMs: 100 })
  assert.equal(s1.videoFrames.length, 0, '断线期间不发')
  await t.clock.advance(250)
  const s2 = t.session()
  assert.notEqual(s2, s1)
  assert.deepEqual(s2.of('setVideo'), [{ method: 'setVideo', source: 'screen', enabled: true }])
  assert.equal(feed.of('requestKeyframe').length, 1)
  assert.equal(t.create.calls.at(-1).options.video !== undefined, true, '重连也带 video 选项')
  assert.ok(t.create.calls.at(-1).options.instructions.startsWith(VOICE_INSTRUCTIONS_WITH_SCREEN))
  feed.frame({ captureMs: 100 })
  assert.equal(s2.videoFrames.length, 0, '画面源的 100 毫秒在新会话开始之前')
  feed.frame({ keyframe: true, captureMs: 400 })
  assert.deepEqual(s2.videoFrames, [{ source: 'screen', keyframe: true, captureMs: 150, bytes: 1200 }])
  assert.equal(t.port.last('voice').screen, 'on')
})

test('外壳的窗口变了（hello 重发）：画面源按新的窗口编号重开，外壳自己的窗口不进画面', async () => {
  const t = await seeing()
  await t.live()
  await t.clock.flush()
  const feed = t.feed
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7', '9'] })
  await t.clock.flush()
  assert.equal(feed.of('stop').length, 1)
  assert.deepEqual(feed.of('start').at(-1).excludeWindowIds, ['7', '9'])
  assert.equal(t.port.last('voice').screen, 'on')
  // 同样的窗口再报一次：不重开
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['9', '7'] })
  await t.clock.flush()
  assert.equal(feed.of('start').length, 2)
})

test('画面源还在启动时用户关掉、或者对话结束：起来之后马上停掉，不 setVideo', async () => {
  const feed = new FakeScreenFeed()
  const hold = feed.holdStart()
  const t = await seeing({ screenFeed: feed })
  const s = await t.live()
  t.port.emit({ type: 'voice', action: 'screen_off' })
  assert.equal(t.port.last('voice').screen, 'off')
  hold.release()
  await t.clock.flush()
  assert.equal(feed.of('stop').length, 1)
  assert.equal(s.of('setVideo').length, 0)
  const hold2 = feed.holdStart()
  t.port.emit({ type: 'voice', action: 'screen_on' })
  await t.clock.flush()
  t.port.emit({ type: 'voice', action: 'stop' })
  hold2.release()
  await t.clock.flush()
  assert.equal(feed.of('stop').length, 2)
  assert.equal(s.of('setVideo').length, 0)
})

test('画面源起来时就在暂停（钥匙串访问在最前面）：外壳直接显示 paused', async () => {
  const feed = new FakeScreenFeed()
  const hold = feed.holdStart()
  const t = await seeing({ screenFeed: feed })
  await t.live()
  feed.state('paused', 'app')
  hold.release()
  await t.clock.flush()
  assert.equal(t.port.last('voice').screen, 'paused')
  feed.frame({ captureMs: 10 })
  assert.equal(t.session().videoFrames.length, 0)
})
