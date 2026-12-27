import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startFakeMossLive } from '../testing/fake-moss-live.mjs'
import { openLive } from './live.mjs'

const KEY = 'sk-test-1234567890abcdef'
const PROFILE = { model: 'moss-live-1.1', audio: { inputRate: 16000, outputRate: 24000 }, session: {} }
const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), '等了两秒还没有') }

async function rig(t, options = {}, open = {}) {
  const fake = await startFakeMossLive({ apiKey: KEY, ...options })
  t.after(() => fake.close())
  const next = fake.nextSession()
  next.catch(() => {})
  const live = await openLive({ profile: PROFILE, credentials: { baseUrl: fake.url.replace('ws:', 'http:'), apiKey: KEY, secrets: [KEY] }, ...open })
  const words = []
  const events = []
  live.on('words', (w) => words.push(w))
  live.on('idle', () => events.push('idle'))
  live.on('gone', (err) => events.push(`gone ${err.code}`))
  return { fake, live, words, events, s: await next }
}

test('连好：不要委托、不要工具，叫它别答；名字放在 persona.aliases，之后可以换', async (t) => {
  const { live, s } = await rig(t, {}, { names: ['沈砚秋'] })
  assert.deepEqual(s.received[0].delegation, { type: 'none' })
  assert.deepEqual(s.config.tools, [])
  assert.match(s.config.instructions, /不要回应/)
  assert.equal(s.config.idle_timeout_s, 5)
  assert.deepEqual(s.config.persona, { name: '听写机', aliases: ['沈砚秋'] })
  live.setNames(['无边记', 'Figma'])
  await until(() => s.config.persona.aliases.length === 2)
  assert.match(s.config.instructions, /不要回应/)
  await until(() => s.mic.at(-1) === true)
})

test('声音原样送到；reach 等到它都收到了', async (t) => {
  const { live, s } = await rig(t)
  const frames = Array.from({ length: 50 }, (_, i) => Buffer.alloc(640, i))
  for (const f of frames) live.send(f)
  await live.reach()
  assert.ok(Buffer.concat(s.audioFrames).equals(Buffer.concat(frames)))
})

test('没定稿的给到现在为止的全文；定稿紧跟着修正，只报修正过的一次', async (t) => {
  const { live, s, words } = await rig(t)
  s.send('input.speech.started')
  s.send('input.transcript.updated', { stable_text: '把沈', text: '把沈', turn: '1' })
  await until(() => words.length === 1)
  assert.equal(live.listening, true)
  s.send('input.transcript.done', { text: '把沈艳秋删掉。', turn: '1' })
  s.send('input.transcript.revised', { previous: '把沈艳秋删掉。', text: '把沈砚秋删掉。', turn: '1' })
  await until(() => words.length === 2)
  assert.deepEqual(words, [{ turn: '1', text: '把沈', final: false }, { turn: '1', text: '把沈砚秋删掉。', final: true }])
  assert.equal(live.listening, false)
})

test('连着两段：第二段的“在说”比第一段的定稿早到，第一段定稿之后它还在听', async (t) => {
  const { live, s, words } = await rig(t)
  for (const action of ['started', 'stopped', 'started', 'stopped']) s.send(`input.speech.${action}`)
  s.send('input.transcript.done', { text: '打开日历。', turn: '1' })
  await until(() => words.length === 1)
  assert.equal(live.listening, true)
  s.send('input.transcript.done', { text: '退出。', turn: '2' })
  await until(() => words.length === 2)
  assert.equal(live.listening, false)
})

test('两轮挨着定稿：一轮都不丢，次序不变', async (t) => {
  const { s, words } = await rig(t)
  s.send('input.transcript.done', { text: '打开日历。', turn: '1' })
  s.send('input.transcript.done', { text: '退出。', turn: '2' })
  await until(() => words.length === 2)
  assert.deepEqual(words.map((w) => w.text), ['打开日历。', '退出。'])
})

test('一声响没有听出字：idle', async (t) => {
  const { live, s, events } = await rig(t)
  s.send('input.speech.started')
  s.send('input.completed', { outcome: 'no_response' })
  await until(() => events.length === 1)
  assert.deepEqual([events, live.listening], [['idle'], false])
})

test('它要开口回答：马上取消，取消晚了报的错不算断', async (t) => {
  const { s, events, words } = await rig(t, { autoSpeak: false })
  s.userTurn({ text: '打开日历。', outcome: 'response', runId: 'run-1' })
  await until(() => s.cancels.length === 1 && words.at(-1)?.final)
  assert.equal(s.cancels[0].runId, 'run-1')
  s.error('unknown_response', 'unknown response')
  s.audio({ runId: 'run-1', turnId: '1' })
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(events, [])
})

test('关掉：报计了多久的费，有人说话的和待机的分开；之后不再报断了', async (t) => {
  const { live, events } = await rig(t)
  assert.deepEqual(await live.close(), { seconds: 9, standby: 3 })
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(events, [])
  assert.equal(await live.close(), null)
  live.send(Buffer.alloc(640)) // 关了之后还来的声音不出错
})

test('断了、它自己结束了：报一次 gone', async (t) => {
  for (const act of [(s) => s.terminate(), (s) => s.serverClose({ reason: 'max duration reached' })]) {
    const { s, events } = await rig(t)
    act(s)
    await until(() => events.length > 0)
    await new Promise((r) => setTimeout(r, 30))
    assert.deepEqual(events, ['gone VOICE_CONNECT'])
  }
})

test('连不上：带上状态码，信息里没有密钥；配置不被接受也算；握手时可以取消', async (t) => {
  for (const [options, code, status] of [
    [{ rejectHandshake: 401 }, 'VOICE_AUTH', 401], [{ rejectHandshake: 402 }, 'VOICE_CONNECT', 402], [{ rejectHandshake: 429 }, 'VOICE_CONNECT', 429],
    [{ sessionUpdateError: `bad ${KEY}` }, 'VOICE_PROTOCOL', undefined], [{ mediaError: 'unsupported' }, 'VOICE_PROTOCOL', undefined],
  ]) {
    const err = await rig(t, options).catch((e) => e)
    assert.deepEqual([err.code, err.status], [code, status], JSON.stringify(options))
    assert.ok(!err.message.includes(KEY))
  }
  const ctl = new AbortController()
  const opening = rig(t, {}, { signal: ctl.signal })
  ctl.abort()
  await assert.rejects(opening, { aborted: true })
})
