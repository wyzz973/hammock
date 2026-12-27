/** 提交式的实时听写（commit.mjs）：两种说法都对着假服务器说一遍，再把次序、出错、断开各种情形过一遍。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadVoiceProfile } from '../../index.mjs'
import { committed, completed, failed, frameOf, startFakeCommitEar } from '../testing/fake-commit-ear.mjs'
import { open } from './commit.mjs'

const KEY = 'fake-key-for-commit-ear-tests'
const PROFILES = { openai: await loadVoiceProfile('openai-ear'), doubao: await loadVoiceProfile('doubao-ear') }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))
/** 等到为止；等不到就算错。 */
async function until(what, check) {
  for (let i = 0; i < 200; i++) { if (check()) return; await sleep(5) }
  assert.fail(`没等到：${what}`)
}

async function rig(t, dialect, { signal, spec, ...o } = {}) {
  const { model, audio, session } = PROFILES[dialect]
  const server = await startFakeCommitEar(dialect, { rate: audio.inputRate, ...o })
  t.after(() => server.close())
  const live = await open({ spec: { ...session.live, ...spec }, name: '某家', profile: { model, audio }, credentials: { apiKey: KEY, baseUrl: server.url.replace('ws', 'http') }, locale: 'zh-CN', signal })
  const [words, gone] = [[], []]
  live.on('words', (w) => words.push(w))
  live.on('gone', (err) => gone.push(err))
  return {
    server, live, words, gone,
    /** 说第 from 到第 to 个字，每个字 0.12 秒。 */
    say: (from, to = from) => { for (let k = from; k <= to; k++) for (let i = 0; i < 6; i++) live.send(frameOf(i === 0 ? k : 0, audio.inputRate)) },
    finals: () => words.filter((w) => w.final).map((w) => w.text),
    setups: () => server.log.filter((m) => /^session\.(update|create)$/.test(m.type)).map((m) => m.session),
  }
}

for (const dialect of Object.keys(PROFILES)) {
  test(`${dialect}：两段各定各的稿；先有没定稿的字；配置好了才送声音`, async (t) => {
    const { server, live, words, finals, say } = await rig(t, dialect)
    say(1, 3)
    await until('没定稿的字', () => words.some((w) => !w.final))
    await live.flush()
    assert.deepEqual(finals(), ['一二三'])
    say(4, 6)
    await live.flush()
    assert.deepEqual(finals(), ['一二三', '四五六'])
    assert.ok(server.log.findIndex((m) => m.type === 'input_audio_buffer.append') > 0)
    assert.ok(server.log.every((m) => /^e\d+$/.test(m.event_id)), '每条都带编号')
    assert.deepEqual(await live.close(), { seconds: 0.72, tokens: 20 })
  })
}

test('密钥和配置：照档案里的样子；OpenAI 是 Bearer，豆包是它自己的请求头', async (t) => {
  const openai = await rig(t, 'openai')
  assert.equal(openai.server.request.headers.authorization, `Bearer ${KEY}`)
  assert.equal(openai.server.request.url, '/realtime?intent=transcription')
  assert.deepEqual(openai.setups(), [{ type: 'transcription', audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, turn_detection: null, transcription: { model: 'gpt-live-transcribe', languages: ['zh'] } } } }])
  const doubao = await rig(t, 'doubao')
  assert.equal(doubao.server.request.headers['x-api-key'], KEY)
  assert.equal(doubao.server.request.headers.authorization, undefined)
})

test('名字：说到一半能换的随时换，换没了发一个空的；只能开场给的，留到第一次送声音之前', async (t) => {
  const openai = await rig(t, 'openai')
  for (const names of [[], ['周牧野', 'a<b'], []]) openai.live.setNames(names)
  await until('四份配置', () => openai.setups().length === 4)
  assert.deepEqual(openai.setups().map((x) => x.audio.input.transcription.keywords), [undefined, undefined, ['周牧野'], []], '带尖括号的那个丢掉：它会整份不收')
  const doubao = await rig(t, 'doubao')
  doubao.live.setNames(['甲'])
  doubao.live.setNames(['周牧野', '无边记'])
  await sleep(30)
  assert.equal(doubao.setups().length, 0)
  doubao.say(1)
  doubao.live.setNames(['乙'])
  await doubao.live.flush()
  assert.deepEqual(doubao.setups().map((x) => x.audio.input.transcription.keywords), [['周牧野', '无边记']])
})

test('先提交的先报：下文不按次序回来也一样；前一段没有下文，后一段没定稿的字先压着', async (t) => {
  const held = []
  const { live, words, finals, say } = await rig(t, 'openai', { onCommit: (send, one) => { committed(send, one); held.push(() => completed(send, one)) } })
  say(1, 2)
  const first = live.flush()
  await until('提交了', () => held.length === 1)
  const n = words.length
  say(3, 4)
  const second = live.flush()
  await until('又提交了', () => held.length === 2)
  held[1]()
  await sleep(30)
  assert.equal(words.length, n)
  held[0]()
  await Promise.all([first, second])
  assert.deepEqual(finals(), ['一二', '三四'])
})

test('没有新的声音不空着提交：等前面那次有下文；从没送过的马上就回', async (t) => {
  const held = []
  const { server, live, say } = await rig(t, 'openai', { onCommit: (send, one) => { committed(send, one); held.push(() => completed(send, one)) } })
  await live.flush()
  say(1)
  void live.flush()
  let done = false
  void live.flush().then(() => { done = true })
  await until('提交了', () => held.length === 1)
  await sleep(20)
  assert.deepEqual([server.spans.length, done], [1, false])
  held[0]()
  await until('回了', () => done)
})

test('只能照说话的速度收的，档案里写 pace：攒着的慢慢送，一声不少，都送完了才提交', async (t) => {
  const { server, live, finals, say } = await rig(t, 'doubao', { spec: { pace: 2 } })
  const t0 = performance.now()
  say(1, 5) // 0.6 秒的声音，一口气给它
  await live.flush()
  const took = performance.now() - t0
  assert.ok(took >= 240, `最多比说话快一倍，用了 ${Math.round(took)} 毫秒`)
  assert.deepEqual([finals(), server.spans.map((s) => s.ms)], [['一二三四五'], [600]])
})

test('不满它最短的长度，补上安静再提交', async (t) => {
  const { server, live } = await rig(t, 'doubao')
  live.send(frameOf(1, 16000))
  await live.flush()
  assert.deepEqual(server.spans.map(({ text, ms }) => [text, ms]), [['一', 300]])
})

test('只坏了一段的：当它没话可说，接着用', async (t) => {
  const bad = { type: 'invalid_request_error', code: 'nope', message: 'could not transcribe' }
  const ways = [
    (send, one) => { committed(send, one); failed(send, one, bad) },
    (send, one) => send('error', { error: { ...bad, event_id: one.event } }), // OpenAI 把编号放在 error 里
    (send, one) => send('error', { event_id: one.event, error: bad }), // 豆包放在外面
  ]
  for (const way of ways) {
    let n = 0
    const { live, gone, finals, say } = await rig(t, 'openai', { onCommit: (send, one) => { if (n++ === 0) way(send, one); else { committed(send, one); completed(send, one) } } })
    say(1, 2)
    await live.flush()
    say(3)
    await live.flush()
    assert.deepEqual([finals(), gone], [['三'], []])
  }
})

test('没钱、断线：报一次 gone，之后送什么都不理，也没有用量；没说是哪一条的小错不理', async (t) => {
  const poor = await rig(t, 'openai')
  poor.server.conn.sendJson({ type: 'error', error: { type: 'invalid_request_error', message: 'unknown param' } })
  poor.server.conn.sendJson({ type: 'error', error: { type: 'insufficient_quota', code: 'insufficient_quota', message: `quota of ${KEY}` } })
  await until('断了', () => poor.gone.length)
  assert.deepEqual(poor.gone.map((e) => e.codes), [['insufficient_quota', 'insufficient_quota']])
  assert.ok(!poor.gone[0].message.includes(KEY))
  const cut = await rig(t, 'openai')
  cut.say(1)
  void cut.live.flush()
  await until('定稿了', () => cut.finals().length)
  cut.server.conn.terminate()
  await until('断了', () => cut.gone.length)
  cut.say(2)
  assert.equal(await cut.live.close(), null)
  assert.equal(cut.gone.length, 1)
})

test('连不上：握手被拒、配置不收，说清是哪种，话里没有密钥；叫停就停', async (t) => {
  for (const status of [401, 402, 403, 404, 429]) {
    const err = await rig(t, 'openai', { handshake: () => ({ reject: status, body: { error: { message: `no ${KEY}` } } }) }).then(() => null, (e) => e)
    assert.deepEqual([err.status, err.message.includes(KEY)], [status, false])
  }
  const refuse = (send, msg) => send('error', { error: { type: 'invalid_request_error', code: 'invalid_value', message: 'Invalid model', event_id: msg.event_id } })
  await assert.rejects(rig(t, 'openai', { onSetup: refuse }), { code: 'VOICE_PROTOCOL', message: /Invalid model/ })
  const late = await rig(t, 'doubao', { onSetup: refuse }) // 它的配置留到送声音才发
  late.say(1)
  await until('断了', () => late.gone.length)
  assert.match(late.gone[0].message, /Invalid model/)
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 20)
  await assert.rejects(rig(t, 'openai', { onSetup: () => {}, signal: stop.signal }), { code: 'VOICE_CONNECT' })
})

test('说了五六十秒，它自己先提交了一段：那段的稿子在我们又提交之后才到，也不能抵我们那段；两段都到了才算定稿，次序不乱', async (t) => {
  const AUTO = { id: 'auto', text: '一二' }
  for (const [name, receipt, race, order] of [
    ['先有回执', true, false, ['auto', 'ours']], ['先有回执，我们那段的稿子先到', true, false, ['ours', 'auto']],
    ['没有回执', false, false, ['auto', 'ours']], ['和我们的提交撞在一起，回执对错了号', true, true, ['auto', 'ours']],
  ]) {
    let ours = null
    const { server, live, finals, say } = await rig(t, 'doubao', { onCommit: (_, one) => { ours = { ...one, text: '三四' } } })
    const send = (type, more) => server.conn.sendJson({ type, ...more })
    say(1, 4)
    await until('收到了声音', () => server.log.length > 1)
    if (receipt && !race) committed(send, AUTO)
    send('error', { error: { code: 'invalid_value', message: '没说是哪一条的小错', event_id: null } })
    await server.conn.ping() // 先前发的它都收完了：ping 排在后面，按次序回
    let done = false
    void live.flush().then(() => { done = true })
    await until('提交了', () => ours)
    if (race) committed(send, AUTO)
    if (order[0] === 'ours' || race) committed(send, ours)
    completed(send, order[0] === 'auto' ? AUTO : ours)
    await server.conn.ping()
    assert.deepEqual([done, finals()], [false, order[0] === 'auto' ? ['一二'] : []], name)
    if (order[0] === 'auto' && !race) committed(send, ours)
    completed(send, order[1] === 'auto' ? AUTO : ours)
    await until('都有下文了', () => done)
    assert.deepEqual(finals(), ['一二', '三四'], name)
    await live.close()
  }
})

test('它自己攒够了就定稿的，照样报；关之前要说再见的说一声', async (t) => {
  const { server, live, finals, say } = await rig(t, 'doubao')
  say(1, 2)
  await until('收到了声音', () => server.log.length > 1)
  const send = (type, more) => server.conn.sendJson({ type, ...more })
  completed(send, { id: 'auto', text: '一二' })
  await until('定稿了', () => finals().length)
  assert.deepEqual(finals(), ['一二'])
  await live.close()
  assert.equal(server.log.at(-1).type, 'session.close')
})
