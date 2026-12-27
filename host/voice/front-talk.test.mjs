import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connect as listenOnDevice } from './connectors/on-device.mjs'
import { CONFIRM_ON_SCREEN_TEXT } from './front/feedback.mjs'
import { setupFront } from './front/testing.mjs'
import { loadVoiceProfile } from './index.mjs'
import { fakeProfile, fakeVoiceError } from './testing/fake-session.mjs'

/**
 * 会说话的档案接上会话（docs/dev/screen.md），屏幕上写着全文、没有边听边做时：他嘴上说的“不要”“先别说了”前台自己就认，模型晚一步
 * 跟着来的同一声不再算；屏幕上写着全文的，嘴上那句不上字幕；设置里关了“说出声”；接不上、接不回来，改用本机听写。
 * 假语音会话、假外壳、可控的时钟。真的会话、真的连接器合在一起的在 talk-screen.test.mjs。
 */

/** 对话开着，手上正做着一件事。 */
async function talking({ state = 'acting', ...options } = {}) {
  const t = setupFront({ alongside: true, ...options })
  await t.live()
  Object.assign(t, {
    s: t.session(),
    /** 会话发给外壳一条。 */
    tell: async (msg) => { t.front.send(msg); await t.clock.advance(0) },
    hear: async (text, { turnId = '1', final = true } = {}) => { t.s.emit('user_text', { text, final, turnId }); await t.clock.advance(0) },
    delegate: async (request, { turnId } = {}) => {
      const id = `call_${t.s.of('resolve').length + 1}`
      t.s.emit('delegate', { id, request, mode: 'act', ...(turnId ? { turnId } : {}) })
      await t.clock.advance(0)
      return t.s.of('resolve').find((r) => r.id === id)
    },
    /** 它说了一句，也放完了。 */
    speak: async (itemId, text) => { t.s.agentSays(itemId, text); t.audio?.finish(itemId); await t.clock.advance(0) },
    /** 交给会话的，写成一行。 */
    out: () => t.up.filter((m) => m.type !== 'summon' && m.type !== 'hello').map((m) => (m.type === 'intent' ? m.text : m.type)),
    captions: () => t.port.of('caption').filter((m) => m.final).map((m) => m.text),
  })
  await t.tell({ type: 'state', state })
  t.up.length = t.port.sent.length = 0
  return t
}

const card = { type: 'confirm', id: 'c_1', title: '要删掉吗？', reason: '删了找不回来', facts: [], primary: '删除', secondary: '不删', timeoutMs: 30_000 }
const asking = async (t, id = 'c_1') => { await t.tell({ type: 'state', state: 'acting' }); await t.tell({ ...card, id }) }

// ───────────────────────── 确认卡上的“不要” ─────────────────────────

test('确认卡开着：嘴上说“不要”交给会话；模型晚一两秒交来的“取消”是同一声，只应一声；说“可以”“好”一律不算', async () => {
  const t = await talking()
  await asking(t)
  await t.hear('可以')
  await t.hear('好的，删吧', { turnId: '2' })
  assert.deepEqual(t.out(), [])
  assert.equal((await t.delegate('确认删除', { turnId: '2' })).status, 'rejected')
  assert.match(t.s.says().at(-1), new RegExp(CONFIRM_ON_SCREEN_TEXT))

  await t.hear('不要', { turnId: '3' })
  await t.hear('不要', { turnId: '3' }) // 同一句的定稿有的家来两遍
  assert.deepEqual(t.out(), ['不要'])
  await t.tell({ type: 'confirm_clear', id: 'c_1' })
  await t.tell({ type: 'state', state: 'acting' })
  await t.clock.advance(1500)
  const { status, text } = await t.delegate('取消删除', { turnId: '3' })
  assert.deepEqual([status, text], ['accepted', '已经照办了，不用再说话。'])
  assert.deepEqual(t.out(), ['不要'])
  await t.delegate('把标题改掉', { turnId: '4' })
  assert.deepEqual(t.out(), ['不要', '把标题改掉'])
})

test('确认卡开着：晚来的那一声不会把下一张卡也拒掉；它只抵一次', async () => {
  const t = await talking()
  await asking(t)
  await t.hear('不要', { turnId: null })
  await t.tell({ type: 'confirm_clear', id: 'c_1' })
  await asking(t, 'c_2')
  await t.clock.advance(1500)
  await t.delegate('不要删除')
  assert.deepEqual(t.out(), ['不要'])
  await t.delegate('不要这样做')
  assert.deepEqual(t.out(), ['不要', '不要这样做'], '这是另一声')
})

test('确认卡开着：“不要，改成归档”先算拒绝，后面那件事照常办；转写没听出来、模型听懂了的“不要”也算', async () => {
  const t = await talking()
  await asking(t)
  await t.hear('不要，改成归档')
  assert.deepEqual(t.out(), ['不要，改成归档'])
  assert.equal((await t.delegate('改成归档', { turnId: '1' })).status, 'accepted')
  assert.deepEqual(t.out(), ['不要，改成归档', '改成归档'])

  await asking(t, 'c_2')
  assert.equal((await t.delegate('不要删除')).status, 'accepted')
  assert.deepEqual(t.out().slice(2), ['不要删除'])
})

test('确认卡开着：“别说了”停的是嘴，“别点了”停的是手，都不是拒绝；“不要，别说了”两件都办', async () => {
  for (const said of ['别说了', '别念了', '别出声', '不要说话', '不用念了', '别吵']) {
    const t = await talking()
    await asking(t)
    await t.hear(said)
    assert.deepEqual([t.out(), t.front.voice.quiet], [[], true], said)
  }
  for (const [said, up, quiet] of [['别点了', ['stop'], false], ['不要，别说了', ['不要，别说了'], true], ['不要，别点了', ['不要，别点了', 'stop'], false]]) {
    const t = await talking()
    await asking(t)
    await t.hear(said)
    assert.deepEqual([t.out(), t.front.voice.quiet], [up, quiet], said)
  }
})

test('确认卡开着：“不用确认了，直接删”不是拒绝，也不当点头，卡留着；模型把它转述成“取消”，以他的原话为准', async () => {
  for (const said of ['不用确认了，直接删。', '别问了，直接删。', '不错，删吧。', '不知道。', 'No problem, delete it.', 'Now send it.']) {
    const t = await talking()
    await asking(t)
    await t.hear(said)
    assert.deepEqual(t.out(), [], said)
  }
  const t = await talking()
  await asking(t)
  await t.hear('不用确认了，直接删。', { turnId: '7' })
  for (const request of ['不用再确认，直接删除', '取消确认']) assert.equal((await t.delegate(request, { turnId: '7' })).status, 'rejected', request)
  assert.deepEqual(t.out(), [])
  assert.match(t.s.says().at(-1), new RegExp(CONFIRM_ON_SCREEN_TEXT))
  // 之后他又说了一句，转写听不出来、它听懂了的，照样算
  await t.hear('还是留着吧', { turnId: '8' })
  assert.equal((await t.delegate('取消删除', { turnId: '8' })).status, 'accepted')
  assert.deepEqual(t.out(), ['取消删除'])
})

// ───────────────────────── 停嘴、停手 ─────────────────────────

test('“先别说了”“可以说话了”“先别点”整句就是这个意思的当场照办，不等模型；它跟着交来的不再算', async () => {
  const t = await talking()
  await t.hear('先别说了')
  assert.equal(t.front.voice.quiet, true)
  assert.equal((await t.delegate('别说话了')).text, '已经照办了，不用再说话。')
  await t.hear('可以说话了', { turnId: '2' })
  assert.equal(t.front.voice.quiet, false)
  assert.deepEqual(t.out(), [], '手上的事不受影响')
  await t.clock.advance(1500)
  await t.hear('先别点', { turnId: '3' })
  assert.deepEqual(t.out(), ['stop'])
  t.s.emit('stop', {})
  await t.clock.advance(1500)
  t.s.emit('stop', {})
  assert.deepEqual(t.out(), ['stop', 'stop'], '只抵一次，再来的是另一声')
})

test('说了“别说了”“不要”，它跟着叫了停：手上的事没有停，跟它说清楚；真停下了的不用说', async () => {
  for (const said of ['别说了', '不要']) {
    const t = await talking()
    if (said === '不要') await asking(t)
    await t.hear(said)
    const up = t.out().length
    await t.clock.advance(1500)
    t.s.emit('stop', {})
    assert.equal(t.out().length, up)
    assert.match(t.s.notes().at(-1), new RegExp(`“${said}”已经照办了；电脑上的事没有停`))
  }
  const t = await talking()
  await t.hear('先别点')
  await t.tell({ type: 'state', state: 'stopped' })
  const told = t.s.notes().length
  await t.clock.advance(1500)
  t.s.emit('stop', {})
  assert.deepEqual([t.out(), t.s.notes().length], [['stop'], told])
})

test('说“先别点”的时候前一句还没交来：它晚一步交来、做了起来，跟着叫的停就不是多余的，照停', async () => {
  for (const state of ['idle', 'acting']) { // 说的时候手上没有事；手上有另一件事，已经停过一次
    const t = await talking({ state })
    await t.hear('不用改了，直接发吧', { turnId: '1' })
    await t.hear('先别点', { turnId: '2' })
    await t.tell({ type: 'state', state: 'stopped' })
    await t.delegate('不用改了，直接发吧', { turnId: '1' })
    await t.tell({ type: 'state', state: 'acting' })
    await t.clock.advance(1500)
    t.s.emit('stop', {})
    assert.equal(t.out().at(-1), 'stop', state)
  }
})

test('“停下来”：和会话认得一样宽；能断定是叫停的不等定稿，定稿来了不再停一遍；手上没事时不管', async () => {
  const t = await talking()
  await t.hear('停下来')
  assert.deepEqual(t.out(), ['stop'])
  await t.tell({ type: 'state', state: 'acting' })
  await t.clock.advance(1500)
  await t.hear('先停一下', { turnId: '2', final: false })
  assert.deepEqual(t.out(), ['stop', 'stop'])
  await t.tell({ type: 'state', state: 'stopped' })
  await t.clock.advance(1500)
  await t.hear('先停一下', { turnId: '2' })
  await t.hear('停下来', { turnId: '3', final: false })
  assert.deepEqual(t.out(), ['stop', 'stop'])
  await t.tell({ type: 'state', state: 'acting' })
  await t.hear('停', { turnId: '4', final: false })
  assert.equal(t.out().length, 2, '后面可能是“停用这个账号”')
})

// ───────────────────────── 屏幕上写着的，嘴上那句不上字幕 ─────────────────────────

const LONG = `采购部一共十二个人，${'这周休假的有两位，'.repeat(5)}其余都在`

test('屏幕上是全文，嘴上说的那句不上字幕；他接了话、隔得久了，它说的又照常上', async () => {
  const t = await talking()
  await t.tell({ type: 'caption', text: LONG, final: true })
  assert.match(t.s.says()[0], /不超过 15 个字/)
  await t.speak('a1', '一共十二个人')
  assert.deepEqual(t.captions(), [LONG])
  await t.speak('a2', '还想知道什么')
  assert.deepEqual(t.captions(), [LONG, '还想知道什么'], '只管我们让它说的那一句')

  await t.tell({ type: 'done', summary: '排好序了' })
  t.s.emit('user_speech', { phase: 'start' })
  await t.speak('a3', '你说')
  assert.deepEqual(t.captions().at(-1), '你说', '他一开口，它接下来说的多半是在应他')
  t.s.emit('user_speech', { phase: 'stop' })
  await t.tell({ type: 'done', summary: '又排好了' })
  await t.clock.advance(8001)
  await t.speak('a4', '还有别的吗')
  assert.deepEqual(t.captions().at(-1), '还有别的吗')
})

test('照念的和“用不超过 15 个字说……”分开说：指令不会跟着照念出来', async () => {
  const t = await talking({ options: { replyGapMs: 800 } })
  t.s.emit('user_speech', { phase: 'stop' })
  await t.tell({ type: 'caption', text: LONG, final: true })
  await t.tell({ type: 'caption', text: '要不要导出？', final: true })
  await t.clock.advance(2000)
  const said = t.s.of('say')
  assert.deepEqual(said.map((c) => c.verbatim ?? false), [true, false])
  assert.doesNotMatch(said[0].text, /不超过/)
})

test('只会照念的（capabilities.rephrases 为 false）：长的不给它指令，请他看屏幕；短的照念', async () => {
  const t = await talking({ profile: fakeProfile({ capabilities: { rephrases: false, verbatim: true } }) })
  await t.tell({ type: 'caption', text: LONG, final: true })
  await t.tell({ type: 'done', summary: '排好序了' })
  assert.deepEqual(t.s.says(), ['写在屏幕上了，你看一下', '排好序了'])
})

test('停着嘴：外壳写过的不再写一遍，只告诉它一声', async () => {
  const t = await talking()
  await t.hear('先别说了')
  await t.tell({ type: 'done', summary: '排好序了' })
  assert.deepEqual([t.captions(), t.s.says()], [[], []])
  assert.match(t.s.notes().at(-1), /排好序了/)
})

// ───────────────────────── 说出声关着 ─────────────────────────

test('说出声关着：一开始就停着嘴，不开扬声器；它应的“好”“嗯”不写，有内容的写；要它转达的只写不念', async () => {
  const t = setupFront({ sound: false, alongside: true })
  const s = await t.live()
  assert.deepEqual(t.port.of('voice').map((m) => [m.state, m.quiet]), [['off', undefined], ['connecting', true], ['live', true]])
  assert.equal(t.audio.of('start')[0].output, false)
  s.agentSays('a1', '好的')
  s.agentSays('a2', '嗯，好。')
  s.agentSays('a3', '对，三点开始')
  await t.clock.advance(0)
  assert.deepEqual(t.port.of('caption').filter((m) => m.final).map((m) => m.text), ['对，三点开始'])
  t.front.send({ type: 'state', state: 'acting' })
  t.front.send({ type: 'done', summary: '排好序了' })
  await t.clock.advance(0)
  assert.deepEqual([s.says(), t.audio.of('play')], [[], []])
  assert.match(s.notes().at(-1), /排好序了/)
})

test('说出声关着，他说“可以说话了”：扬声器这才打开；先前只要了文字的，换一条带声音的连接；下一次对话还是从关着开始', async () => {
  const t = setupFront({ sound: false, alongside: true, profile: fakeProfile({ capabilities: { textOnly: true } }) })
  const s = await t.live()
  assert.equal(t.create.calls[0].options.textOnly, true)
  s.userSays('可以说话了')
  await t.clock.advance(100)
  assert.deepEqual(t.audio.of('start').map((c) => c.output), [false, undefined])
  assert.deepEqual(t.create.calls.map((c) => c.options.textOnly), [true, undefined])
  assert.equal(s.closed, true)
  t.session().agentSays('a1', '好的')
  await t.clock.advance(0)
  assert.equal(t.audio.of('play').length, 2)
  assert.equal(t.front.voice.quiet, false)
  t.port.emit({ type: 'voice', action: 'stop' })
  await t.clock.flush()
  await t.live({ hello: false })
  assert.deepEqual([t.audio.of('start').at(-1).output, t.create.calls.at(-1).options.textOnly, t.front.voice.quiet], [false, true, true])
})

test('说出声关着，还在接的时候他点了光珠：接通的时候已经开着扬声器、带着声音', async () => {
  const t = setupFront({ sound: false, alongside: true, profile: fakeProfile({ capabilities: { textOnly: true } }) })
  const held = t.create.holdNext()
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7'] })
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  t.port.emit({ type: 'voice', action: 'quiet_off' })
  await t.clock.flush()
  assert.deepEqual(t.audio.of('start').map((c) => c.output), [false, undefined])
  held.release()
  await t.clock.advance(100)
  assert.deepEqual(t.create.calls.map((c) => c.options.textOnly), [true, undefined])
  assert.equal(t.front.state, 'live')
})

test('没关说出声的：连能只要文字的也照样要声音；他说哪种话，给了才告诉它', async () => {
  const t = setupFront({ alongside: true, profile: fakeProfile({ capabilities: { textOnly: true } }) })
  await t.live()
  assert.deepEqual(Object.keys(t.create.calls[0].options).sort(), ['instructions', 'signal'])
  assert.deepEqual(t.audio.of('start'), [{ method: 'start', inputRate: 24000, outputRate: 24000, frameMs: 20 }])
  const english = setupFront({ language: 'en-US' })
  await english.live()
  assert.equal(english.create.calls[0].options.language, 'en-US')
})

// ───────────────────────── 接不上、接不回来：这一次改用本机听写 ─────────────────────────

const ear = await loadVoiceProfile('on-device')

/** 语音模型那头第 n 次怎么失败看 failures；听写是真的连接器。 */
function backed({ profile = fakeProfile({ label: 'Gemini Live' }), failures = [], ...options } = {}) {
  let n = 0
  const t = setupFront({
    alongside: true, standIn: 'on-device', ear: { locale: 'en-US', endMs: 200 }, profile, listProfiles: async () => [profile, ear], ...options,
    createSession: async (id, o) => {
      if (id === ear.id) return listenOnDevice({ profile: ear, ...o })
      if (failures[n++]) throw failures[n - 1]
      return t.create(id, o)
    },
  })
  t.open = async () => {
    t.port.emit({ type: 'hello', pid: 100, windowIds: ['7'] })
    t.port.emit({ type: 'voice', action: 'start' })
    await t.clock.flush()
    await t.clock.advance(0)
  }
  t.captions = () => t.port.of('caption').map((m) => m.text)
  return t
}
const refused = (status, more = {}) => fakeVoiceError('VOICE_CONNECT', `握手被拒绝：HTTP ${status}`, { status, ...more })

test('接不上：说清是谁、为什么，这一次由本机听写顶上，外壳看到的一直是同一次对话；说的话照样交给会话', async () => {
  for (const [failure, caption] of [
    [fakeVoiceError('VOICE_AUTH', '不认', { status: 401 }), 'Gemini Live 密钥无效，已切换到本机识别'],
    [refused(402), 'Gemini Live 额度已用尽，已切换到本机识别'], [refused(403), 'Gemini Live 模型不可用，已切换到本机识别'],
    [refused(404), 'Gemini Live 模型不可用，已切换到本机识别'], [refused(429), 'Gemini Live 繁忙，已切换到本机识别'],
    [refused(503), 'Gemini Live 服务异常，已切换到本机识别'], [fakeVoiceError('VOICE_PROTOCOL'), '无法连接 Gemini Live，已切换到本机识别'],
    [fakeVoiceError('VOICE_CONFIG', '没有密钥', { reason: 'no_key', lacking: 'no_key' }), '缺少 Gemini Live 密钥，已切换到本机识别'],
  ]) {
    const t = backed({ failures: [failure] })
    await t.open()
    assert.deepEqual(t.captions(), [caption])
    assert.deepEqual(t.port.of('voice').map((m) => [m.state, m.local]), [['off', undefined], ['connecting', undefined], ['connecting', true], ['live', true]])
    assert.deepEqual(t.audios.length, 1)
    const [first, second] = t.audio.of('start')
    assert.deepEqual([first.output, second.output, second.ear], [undefined, false, { locale: 'en-US', endMs: 200, speaking: true }])
    assert.deepEqual(t.audio.methods().filter((m) => m === 'start' || m === 'stop'), ['start', 'stop', 'start'], '先关了再开')
    t.audio.speaking(true)
    t.audio.heard('open calendar', { silenceMs: 222 })
    await t.clock.advance(3000)
    assert.equal(t.intents().at(-1).text, 'open calendar.')
    assert.equal(t.captions().length, 1)
  }
})

test('百炼差的是业务空间编号：不说没有密钥', async () => {
  const t = backed({
    profile: fakeProfile({ label: '千问 Live', provider: 'dashscope' }),
    failures: [fakeVoiceError('VOICE_CONFIG', '还差地址', { reason: 'no_key', lacking: 'no_base' })],
  })
  await t.open()
  assert.deepEqual(t.captions(), ['千问 Live 缺少业务空间 ID，已切换到本机识别'])
})

test('顶上来的也开不了（没装听写模型）：照原来的原因结束，只出卡片，不给字幕，也不反复试', async () => {
  const t = backed({ failures: [refused(402)], earState: { state: 'error', detail: '没有装 en-US 的听写模型' } })
  await t.open()
  await t.clock.advance(20_000)
  assert.equal(t.front.state, 'off')
  const { state, reason, error } = t.port.last('voice')
  assert.deepEqual([state, reason, error.code], ['ended', 'error', 'no_money'])
  assert.deepEqual([t.captions(), t.port.of('voice').filter((m) => m.state === 'ended').length], [[], 1])
  assert.equal(t.audio.of('start').length, 2)
})

test('顶上来的那次：安静 90 秒照样结束，最长也是 30 分钟；再点开还是先连语音模型', async () => {
  const t = backed({ failures: [refused(503)] })
  await t.open()
  await t.clock.advance(89_000)
  assert.equal(t.front.state, 'live')
  await t.clock.advance(1001)
  assert.equal(t.front.state, 'off')
  assert.deepEqual([t.port.last('voice').state, t.port.last('voice').reason, t.port.last('voice').local], ['ended', 'idle', true])
  await t.open()
  assert.equal(t.front.state, 'live')
  assert.deepEqual([t.port.last('voice').local, t.create.created.length], [false, 1], '这次连上了：写明不是听写，外壳记着上一次的')

  const long = backed({ failures: [refused(503)] })
  await long.open()
  for (let i = 0; i < 31 && long.front.state === 'live'; i++) {
    long.audio.heard(`第 ${i} 分钟还在说`, { silenceMs: 222 })
    await long.clock.advance(60_000)
  }
  assert.equal(long.port.last('voice').reason, 'limit')
})

test('聊到一半断了，重连两次不行：也由本机听写顶上，说断开了；没给顶班的照旧结束', async () => {
  const t = backed({ failures: [null, refused(503), refused(503)] })
  await t.open()
  t.port.emit({ type: 'voice', action: 'mute' })
  t.session().drop()
  await t.clock.advance(1300)
  assert.equal(t.front.state, 'live')
  assert.deepEqual(t.captions(), ['Gemini Live 连接已断开，已切换到本机识别'])
  assert.deepEqual([t.port.last('voice').local, t.port.last('voice').muted], [true, true], '他静着音，换过来还静着')

  const alone = backed({ standIn: null, failures: [null, refused(503), refused(503)] })
  await alone.open()
  alone.session().drop()
  await alone.clock.advance(1300)
  assert.deepEqual([alone.front.state, alone.port.last('voice').error.code], ['off', 'dropped'])
})
