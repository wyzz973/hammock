import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ShellHub } from '../shell/shell-hub.mjs'
import { ScreenSession } from '../screen/session.mjs'
import { StubNative, scripted, until } from '../screen/testing/stub.mjs'
import { VoiceFront } from './front.mjs'
import { SPEAK_PREFIX } from './front/instructions.mjs'
import { fakeShellPort, fakeTracer } from './front/testing.mjs'
import { FakeAudioPort } from './testing/fake-audio-port.mjs'
import { FAKE_VOICE_PROFILE, fakeProfile, fakeSessionFactory } from './testing/fake-session.mjs'

/**
 * 进程内端到端：语音前台 + ShellHub + 真的会话（假屏幕、照剧本回话的模型）+ 假语音会话 + 假音频端口。
 * 语音模型那头要演得更细的在这里（转写一个字一个字地来、几件事撞在一起）；五种真的协议各走一遍的在 talk-screen.test.mjs。
 * 时间是真的，但都很短。
 */

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** voice：语音前台另外的构造参数（边听边做用：early、judge、localCommand、ear）。 */
function build(tc, { answers = ['none'], profile = FAKE_VOICE_PROFILE, voice = {} } = {}) {
  const port = fakeShellPort()
  const create = fakeSessionFactory({ profile })
  const audio = new FakeAudioPort({ autoFinishMs: 5 })
  const tracer = fakeTracer()
  const native = new StubNative()
  const planner = scripted(...answers)
  const front = new VoiceFront({
    port, profileId: profile.id, createSession: create, createAudio: () => audio,
    listProfiles: async () => [profile], tracer, alongside: false,
    options: { replyGapMs: 0, sayReplyMs: 0, progressSilenceMs: 0 },
    ...voice,
  })
  const sessions = []
  const got = []
  const hub = new ShellHub({
    port: front,
    openSession: async () => {
      await wait(5) // 建会话要一点时间：召唤和意图紧挨着到，不能建出两个
      const session = new ScreenSession({ native, planner, shell: hub, options: { confirmTimeoutMs: 5000 } })
      sessions.push(session)
      const handle = session.handle.bind(session)
      session.handle = (msg) => { got.push(msg); return handle(msg) }
      return session
    },
  })
  tc.after(async () => { for (const s of sessions) s.dispose(); await front.stop() })
  hub.start()
  /** 会话收到的消息里这几种。 */
  const seen = (...types) => got.filter((m) => types.includes(m.type))
  return {
    port, create, audio, front, hub, sessions, planner, native, tracer, seen,
    states: () => port.of('state').map((m) => m.state),
    intents: () => seen('intent').map((e) => [e.text, e.final]),
  }
}

async function talk(t) {
  t.port.emit({ type: 'hello', pid: 4242, windowIds: ['901'] })
  t.port.emit({ type: 'voice', action: 'start' })
  await until(() => t.front.state === 'live')
  return t.create.created[0]
}

/** 等很久才回答，叫停就不等了。 */
const slow = (ms = 5000) => async function* ({ signal }) {
  await new Promise((resolve) => { const h = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(h); resolve() }) })
}

test('端到端：开始对话 → 用户说一句 → 委托 → 会话做完一件事 → 结果被 say 出去', async (tc) => {
  const t = build(tc, { answers: ['say "我来归档"\nclick "置顶"#4\ndone "归好了，一共 3 封"', 'done "归好了，一共 3 封"'] })
  const voice = await talk(t)
  assert.equal(t.port.last('voice').state, 'live')
  voice.userSays('帮我把这几封归个档')
  voice.agentSays('a1', '好', { chunks: 1 })
  const callId = voice.delegate('把这几封邮件归档')
  assert.equal(voice.of('resolve')[0].status, 'accepted')
  await until(() => voice.says().some((x) => x.includes('归好了')), 5000)
  // 只建了一个会话，它收到的是外壳名义的意图
  assert.equal(t.sessions.length, 1)
  const intent = t.seen('intent').at(-1)
  assert.deepEqual({ text: intent.text, source: intent.source, final: intent.final, mode: intent.mode }, { text: '把这几封邮件归档', source: 'voice', final: true, mode: 'act' })
  assert.equal(t.native.did.length, 1, '真的点了')
  // 回灌：会话的话变成 say、不再显示；步骤只让它知道；结果说出去（带数字的一字不差）
  assert.ok(voice.says().includes(`${SPEAK_PREFIX}我来归档`))
  assert.ok(!t.port.of('caption').some((c) => c.text === '我来归档' && !c.spoken), '会话的字幕不再发给外壳')
  assert.ok(voice.notes().some((n) => n.includes('正在')))
  // 外壳照常收到状态、步骤、完成卡，以及回显的这句话
  const types = new Set(t.port.sent.map((m) => m.type))
  for (const type of ['voice', 'voice_text', 'voice_intent', 'state', 'step', 'done', 'caption']) assert.ok(types.has(type), type)
  assert.deepEqual(t.port.last('voice_intent'), { type: 'voice_intent', text: '把这几封邮件归档', mode: 'act' })
  assert.equal(t.port.last('done').summary, '归好了，一共 3 封')
  assert.ok(t.tracer.of('voice.delegate').some((r) => r.id === callId && r.accepted))
  // 聊完了
  voice.emit('end', {})
  await until(() => t.front.state === 'off')
  assert.equal(t.port.last('voice').reason, 'agent')
})

test('端到端：会话在做事时用户说“停”——以外壳的名义发 stop，会话停下（时间线上是 voice），问模型的那次被掐断', async (tc) => {
  let aborted = false
  const t = build(tc, { answers: [async function* (req) { req.signal.addEventListener('abort', () => { aborted = true }); yield* slow()(req) }] })
  const voice = await talk(t)
  voice.delegate('把标题改掉')
  await until(() => t.planner.asked.length === 1, 3000)
  voice.agentSays('a2', '好的我在看', { chunks: 2, stop: false })
  voice.userSays('停！')
  await until(() => t.states().includes('stopped'), 3000)
  assert.deepEqual(t.seen('stop').map((e) => e.source), ['voice'])
  assert.equal(t.native.calls.filter((c) => c.method === 'stop').length, 1, '驱动也停了')
  await until(() => aborted)
  assert.deepEqual(t.native.did, [], '没有动手')
  assert.equal(t.audio.of('clear').length, 1, '它正在说的话也清掉了')
  assert.equal(voice.of('interrupt').length, 1)
  assert.equal(t.front.state, 'live', '停的是手上的事，对话还开着')
})

test('端到端：模型的 stop 函数调用同样能停；会话等确认时说“好”不算确认', async (tc) => {
  const t = build(tc, { answers: ['click "删除"#2\ndone "删了"'] })
  const voice = await talk(t)
  voice.delegate('把它删掉')
  await until(() => t.port.of('confirm').length === 1, 3000)
  const before = t.intents().length
  const id = voice.delegate('好，删吧')
  assert.equal(voice.of('resolve').find((c) => c.id === id).status, 'rejected')
  await wait(200)
  assert.equal(t.intents().length, before, '没有交给会话')
  assert.ok(voice.says().some((x) => x.includes('需要你在屏幕上点按钮确认')))
  assert.ok(voice.says().some((x) => x.includes('需要你确认')))
  voice.emit('stop', {})
  await until(() => t.states().includes('stopped'), 3000)
  assert.deepEqual(t.native.did, [], '“删除”没有被点')
})

// ───────────────────────── 边听边做 ─────────────────────────

/** 转写逐步更新、每句有 turnId、会一字不差地念的那种（MOSS-Live 的样子）。 */
const TRANSCRIPT_PROFILE = fakeProfile({ dispatch: 'transcript', capabilities: { fullDuplex: true, verbatim: true } })

test('端到端：边听边做——用户还在说，说完的一段先到会话；说完之后结果说出去；模型后来交来的同一句不做第二遍', async (tc) => {
  const judged = []
  const t = build(tc, {
    answers: ['none', 'click "置顶"#4\ndone "置顶了，现在有 3 封"', 'done "置顶了，现在有 3 封"'],
    profile: TRANSCRIPT_PROFILE,
    voice: { early: true, judge: async (text, { partial }) => { judged.push([text, partial]); return 'task' } },
  })
  const voice = await talk(t)
  // 一开口会话就建好了，画面可以先看起来
  voice.emit('user_speech', { phase: 'start' })
  await until(() => t.sessions.length === 1)
  voice.emit('user_text', { text: '看一下这封', final: false, turnId: '1' })
  voice.emit('user_text', { text: '看一下这封信，然', final: false, turnId: '1' })
  await until(() => t.intents().length === 1)
  assert.deepEqual(t.intents()[0], ['看一下这封信，', false], '话还没说完')
  assert.deepEqual(t.port.of('voice_intent').map((m) => [m.turnId, m.final]), [['1', false]])
  await until(() => t.planner.asked.length === 1)
  assert.deepEqual(t.planner.asked[0].said.map((s) => [s.text, s.final]), [['看一下这封信，', false]], '没说完的也先问起来')

  const whole = '看一下这封信，然后把它置顶，告诉我一共几封。'
  voice.emit('user_text', { text: whole, final: true, turnId: '1' })
  voice.emit('user_speech', { phase: 'stop' })
  voice.emit('user_turn', { turnId: '1', text: whole, addressed: true })
  voice.emit('delegate', { id: 'c1', request: '把这封信置顶，然后告诉用户现在有几封', mode: 'act', turnId: '1' })
  await until(() => voice.says().includes('置顶了，现在有 3 封'), 5000)
  await wait(150)
  assert.deepEqual(t.intents(), [['看一下这封信，', false], [whole, true]])
  assert.equal(t.native.did.length, 1, '真的点了，只点了一次')
  assert.equal(voice.of('resolve')[0].status, 'accepted')
  assert.deepEqual(judged, [['看一下这封信，', true]])
  assert.equal(t.port.last('done').summary, '置顶了，现在有 3 封')
  assert.deepEqual(t.port.of('voice_intent').map((m) => [m.turnId, m.final]), [['1', false], ['1', true]])
})

test('端到端：边听边做——话没说完、听到“停一下”就停；对旁人说的话收回，什么也不做', async (tc) => {
  const t = build(tc, { answers: [slow()], profile: TRANSCRIPT_PROFILE, voice: { early: true, judge: async () => 'task' } })
  const voice = await talk(t)
  voice.emit('user_text', { text: '把标题改掉。', final: true, turnId: '1' })
  await until(() => t.planner.asked.length === 1, 3000)
  voice.emit('user_text', { text: '停一下', final: false, turnId: '2' }) // 还没定稿
  await until(() => t.states().includes('stopped'), 3000)
  assert.deepEqual(t.seen('stop').map((e) => e.source), ['voice'])

  voice.emit('user_text', { text: '把那个删掉，谢', final: false, turnId: '3' })
  await until(() => t.intents().length === 2)
  voice.emit('user_turn', { turnId: '3', text: '把那个删掉，谢谢啊小王。', addressed: false })
  await until(() => t.seen('retract').length === 1)
  await wait(100)
  assert.deepEqual(t.native.did, [])
})

test('端到端：边听边做加本机听写——语音模型还一个字都没给，说完的一段就先到会话；转写定稿到了只当同一句，只做一遍', async (tc) => {
  const t = build(tc, {
    answers: ['click "置顶"#4\ndone "置顶了"', 'done "置顶了"'],
    profile: TRANSCRIPT_PROFILE,
    voice: { early: true, ear: { locale: 'zh-CN', endMs: 200 }, judge: async () => 'task' },
  })
  const voice = await talk(t)
  assert.deepEqual(t.audio.of('start')[0].ear, { locale: 'zh-CN', endMs: 200 }, '叫音频进程同时开了听写')
  voice.emit('user_speech', { phase: 'start' })
  await until(() => t.sessions.length === 1)
  t.audio.heard('点一下置顶')
  await until(() => t.intents().length === 1)
  assert.deepEqual(t.intents()[0], ['点一下置顶，', false])
  assert.deepEqual(t.port.sent.filter((m) => /^voice_(text|intent)$/.test(m.type)), [], '外壳上还没有字：听写的不给它看')

  voice.emit('user_speech', { phase: 'stop' })
  voice.emit('user_text', { text: '点一下置顶。', final: true, turnId: '1' })
  voice.emit('user_turn', { turnId: '1', text: '点一下置顶。', addressed: true })
  voice.emit('delegate', { id: 'c1', request: '点击“置顶”', mode: 'act', turnId: '1' })
  await until(() => t.port.of('done').length === 1, 5000)
  await wait(150)
  assert.equal(t.port.of('done').length, 1)
  assert.equal(t.native.did.length, 1, '只点了一次')
  assert.deepEqual(t.intents(), [['点一下置顶，', false], ['点一下置顶。', true]])
  assert.deepEqual(t.port.of('voice_intent').map((m) => [m.turnId, m.text, m.final]), [['said_1', '点一下置顶。', true]], '编号和听写那次交的一样')
})

test('端到端：边听边做——“先别说了，接着做”不耽误手上的，结果只写在气泡里', async (tc) => {
  const gate = Promise.withResolvers()
  const t = build(tc, {
    answers: [async function* () { await gate.promise; yield* scripted('click "置顶"#4\ndone "弄好了"').ask({ turns: [], now: {} }) }, 'done "弄好了"'],
    profile: TRANSCRIPT_PROFILE,
    voice: { early: true, judge: async () => 'task' },
  })
  const voice = await talk(t)
  voice.emit('user_text', { text: '把这封信置顶。', final: true, turnId: '1' })
  await until(() => t.planner.asked.length === 1)
  // 手上还没做完，他嫌吵
  voice.emit('user_text', { text: '先别说了，接着做。', final: true, turnId: '2' })
  voice.emit('user_turn', { turnId: '2', text: '先别说了，接着做。', addressed: true })
  voice.emit('stop', {}) // 模型把它当成了停
  await wait(50)
  gate.resolve()
  await until(() => t.port.of('done').length === 1, 3000)
  assert.equal(t.native.did.length, 1)
  assert.deepEqual(t.seen('stop', 'retract', 'resume').map((e) => e.type), [])
  assert.deepEqual(t.intents(), [['把这封信置顶。', true]], '这一句没有交给会话')
  assert.equal(t.port.last('voice').quiet, true)
  await until(() => t.port.of('caption').length > 0)
  assert.deepEqual(voice.of('say'), [])
})

test('端到端：边听边做——“……把它置顶。停一下。”一次全到，会话只听到前半句就停；“继续”把没听到的那几段接着交，每一段只交一次', async (tc) => {
  const t = build(tc, { answers: [slow(), slow(), 'done "弄好了"'], profile: TRANSCRIPT_PROFILE, voice: { early: true, judge: async () => 'task' } })
  const voice = await talk(t)
  voice.emit('user_speech', { phase: 'start' })
  voice.emit('user_text', { text: '把标题改成周报，把', final: false, turnId: '2' })
  await until(() => t.intents().length === 1)
  voice.emit('user_speech', { phase: 'stop' })
  voice.emit('user_text', { text: '把标题改成周报，把它置顶。停一下。', final: true, turnId: '2' })
  await until(() => t.states().includes('stopped'))
  await wait(120)
  assert.deepEqual(t.intents(), [['把标题改成周报，', false]])

  voice.emit('user_text', { text: '继续。', final: true, turnId: '3' })
  voice.emit('delegate', { id: 'c1', request: '把标题改成周报，然后置顶。', mode: 'act', turnId: '3' })
  await until(() => t.intents().length === 2)
  await wait(120)
  assert.deepEqual(t.intents().map(([text]) => text), ['把标题改成周报，', '把它置顶。'])
  assert.equal(t.seen('resume').length, 1)
  assert.equal(voice.of('resolve')[0].status, 'accepted')
})

test('端到端：边听边做——“先别点”手停下，后面的不做了；“继续”到会话那边是 resume，不是一件新的事', async (tc) => {
  const t = build(tc, { answers: [slow(), 'click "置顶"#4\ndone "置顶了"', 'done "置顶了"'], profile: TRANSCRIPT_PROFILE, voice: { early: true, judge: async () => 'task' } })
  const voice = await talk(t)
  voice.emit('user_text', { text: '把这封信置顶。', final: true, turnId: '1' })
  await until(() => t.planner.asked.length === 1)
  voice.emit('user_text', { text: '先别点', final: false, turnId: '2' })
  voice.emit('user_text', { text: '先别点。', final: true, turnId: '2' })
  await until(() => t.states().includes('stopped'))
  await wait(120)
  assert.deepEqual(t.native.did, [])
  assert.deepEqual(t.seen('stop').map((e) => e.source), ['voice'])

  voice.emit('user_text', { text: '继续。', final: true, turnId: '3' })
  await until(() => t.port.of('done').length > 0, 3000)
  assert.equal(t.seen('resume').length, 1)
  assert.deepEqual(t.intents(), [['把这封信置顶。', true]])
  assert.equal(t.native.did.length, 1)
})
