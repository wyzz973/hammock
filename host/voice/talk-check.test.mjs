/** 试一下一家实时对话：每种协议对着本机的假服务器走一遍，出错的说得清是哪一种，叫停了关得干净。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { until } from '../screen/testing/stub.mjs'
import { startFakeRealtime } from './connectors/testing/fake-openai-realtime.mjs'
import { player, startFakeFor } from './connectors/testing/live-vendors.mjs'
import { createVoiceSession, listVoiceProfiles } from './index.mjs'
import { checkLive } from './talk-check.mjs'
import { vendorIdOf } from '../models/providers.mjs'

const KEY = 'fake-key-for-tests'
const builtin = await listVoiceProfiles()
const own = (id) => builtin.find((p) => p.id === id)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const SPOKEN_MS = 300

/** 试一次，记下过程和送出去的声音。at 是假服务器的地址：档案里写着完整网址的，不换地址就连到真的上去了。 */
function trying(profile, { at, ...more } = {}) {
  const steps = [], sessions = []
  const done = checkLive({
    builtin, vendor: vendorIdOf(profile.provider), model: profile.model, key: KEY, baseUrl: 'https://voice.example.com', longestMs: 3000,
    onStep: ({ step, ok }) => steps.push(ok ? step : `${step} 没过`),
    say: async (lines, { locale, rate }) => ({ locale, pcm: Buffer.alloc((rate * 2 * SPOKEN_MS) / 1000, 7) }),
    open: async (id, options) => {
      const session = await createVoiceSession(id, { ...options, url: at })
      const it = { options, fed: [], closed: null }
      sessions.push(it)
      return Object.create(session, {
        appendAudio: { value: (pcm) => { it.fed.push(pcm); session.appendAudio(pcm) } },
        close: { value: (why) => { it.closed = session.close(why).then(() => 'done'); return it.closed } },
      })
    },
    ...more,
  })
  done.catch(() => {})
  /** 假服务器那头的会话。等接通了再给：没接通之前谁都没说话。 */
  const answering = async (fake) => {
    const server = await fake.nextSession()
    await until(() => steps.includes('key'))
    return server
  }
  return { done, steps, sessions, answering }
}

for (const { id } of builtin.filter((p) => p.capabilities.speaks !== false)) {
  test(`${id}：接得上、听得见、把事交了出来`, async (t) => {
    const profile = own(id)
    const fake = await startFakeFor(profile, { apiKey: KEY })
    t.after(() => fake.close())
    const { done, steps, sessions, answering } = trying(profile, { at: fake.liveUrl })
    const play = player(profile, await answering(fake))
    await wait(SPOKEN_MS + 200 + 250) // 垫的静音加这句话，再让它想一会儿
    await play({ said: '打开日历', hands: '打开日历' })
    const { ms, taskMs, ...found } = await done
    assert.deepEqual(found, { ok: true, code: null, text: '打开日历', tuning: {} })
    assert.deepEqual(steps, ['connect', 'key', 'words', 'task'])
    assert.ok(ms >= 0 && ms < 1000, `接通 ${ms} 毫秒`)
    assert.ok(taskMs >= 100 && taskMs < 2500, `${taskMs} 毫秒交出来`)

    const [{ options, fed, closed }] = sessions
    assert.equal(await closed, 'done')
    assert.match(options.instructions, /交给后台/, '用的就是真对话的那份说明：试得通才用得通')
    assert.equal('language' in options, false, '说中文的，和真的对话一样不另说')
    const { inputRate } = profile.audio
    assert.ok(fed.every((pcm) => pcm.length === inputRate * 2 * 0.02), '一帧 20 毫秒')
    const spoken = fed.map((pcm) => pcm.some((b) => b === 7))
    assert.deepEqual([spoken.indexOf(true), spoken.lastIndexOf(true)], [10, 10 + SPOKEN_MS / 20 - 1], '前面垫 200 毫秒，后面一直是静音')
    assert.ok(fed.length < (ms + taskMs + 1000) / 20 + 25, '照真人说话的快慢送，不是一口气送完')
  })
}

test('听见了没交、一个字都没听出来：到时间就说', async (t) => {
  const profile = own('gpt-realtime-2.1')
  const fake = await startFakeFor(profile, { apiKey: KEY })
  t.after(() => fake.close())
  const chatty = trying(profile, { at: fake.liveUrl, longestMs: 900 })
  await player(profile, await chatty.answering(fake))({ said: '打开日历', says: '好的，已经打开了' })
  assert.deepEqual(await chatty.done, { ok: false, code: 'no_task', ms: null, text: '打开日历', taskMs: null })
  assert.deepEqual(chatty.steps, ['connect', 'key', 'words', 'task 没过'])

  const deaf = trying(profile, { at: fake.liveUrl, longestMs: 400 })
  assert.deepEqual(await deaf.done, { ok: false, code: 'no_words', ms: null, text: null, taskMs: null })
  assert.deepEqual(deaf.steps, ['connect', 'key', 'words 没过'])
  assert.equal(await deaf.sessions[0].closed, 'done')
})

test('它没给转写，事倒是交了：拿它交的话当听成了什么', async (t) => {
  const profile = own('gpt-realtime-2.1')
  const fake = await startFakeFor(profile, { apiKey: KEY })
  t.after(() => fake.close())
  const one = trying(profile, { at: fake.liveUrl })
  await player(profile, await one.answering(fake))({ hands: '打开日历' })
  const { ok, text, taskMs } = await one.done
  assert.deepEqual([ok, text, taskMs], [true, '打开日历', 0])
  assert.deepEqual(one.steps, ['connect', 'key', 'words', 'task'])
})

/** 起一个什么都拒绝的服务器。 */
async function refusing(t, status, body = '') {
  const server = http.createServer().on('upgrade', (req, socket) => socket.end(`HTTP/1.1 ${status} X\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  return `ws://127.0.0.1:${server.address().port}/v1/realtime`
}

test('连不上的说得清是哪一种，过程停在哪一步也对', async (t) => {
  for (const [id, status, body, code, steps] of [
    ['gpt-realtime-2.1', 401, '', 'bad_key', ['connect', 'key 没过']], ['moss-live', 403, '', 'bad_key', ['connect', 'key 没过']],
    ['moss-live', 402, '', 'no_money', ['connect', 'key 没过']], ['gpt-live', 403, '', 'no_access', ['connect', 'key 没过']],
    ['gpt-live', 403, '{"error":{"code":"unsupported_country_region_territory"}}', 'region', ['connect', 'key 没过']],
    ['qwen-audio-live', 404, '', 'no_model', ['connect', 'key', 'words 没过']], ['doubao-seed-realtime', 429, '', 'busy', ['connect']],
    ['gemini-live', 503, '', 'down', ['connect']],
  ]) {
    const one = trying(own(id), { at: await refusing(t, status, body) })
    assert.deepEqual(await one.done, { ok: false, code, ms: null, text: null, taskMs: null }, `${id} ${status}`)
    assert.deepEqual(one.steps, steps, `${id} ${status}`)
  }
  const nobody = trying(own('gpt-realtime-2.1'), { at: 'ws://127.0.0.1:9/v1/realtime' })
  assert.equal((await nobody.done).code, 'offline')
  assert.deepEqual(nobody.steps, ['connect 没过'])
})

test('连上了一直不应：到时间就算太慢；半路断开，说没钱、说太忙，当场就说', async (t) => {
  const silent = http.createServer().on('upgrade', () => {})
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve))
  t.after(() => { silent.closeAllConnections(); silent.close() })
  const slow = trying(own('gpt-realtime-2.1'), { at: `ws://127.0.0.1:${silent.address().port}/`, longestMs: 200 })
  assert.equal((await slow.done).code, 'slow')
  assert.deepEqual(slow.steps, ['connect 没过'])

  const profile = own('gpt-realtime-2.1')
  const fake = await startFakeFor(profile, { apiKey: KEY })
  t.after(() => fake.close())
  const cut = trying(profile, { at: fake.liveUrl })
  ;(await cut.answering(fake)).drop()
  assert.equal((await cut.done).code, 'down')
  const refused = (error) => ({ type: 'response.done', response: { id: 'resp_1', status: 'failed', status_details: { type: 'failed', error }, output: [] } })
  for (const [code, say] of [
    ['no_money', (server) => server.error({ code: 'insufficient_quota', message: 'You exceeded your current quota' })],
    ['busy', (server) => server.error({ type: 'rate_limit_error', code: 'slow_down', message: 'Please wait.' })], // 只有种类说得清
    ['no_money', (server) => server.send(refused({ type: 'insufficient_quota', message: 'Please check your plan.' }))], // 接得上，它一开口才说
  ]) {
    const one = trying(profile, { at: fake.liveUrl })
    say(await one.answering(fake))
    assert.equal((await one.done).code, code)
    assert.deepEqual(one.steps, ['connect', 'key'], '密钥已经报过通过了')
  }
})

test('叫停：抛叫停的原因，抛的时候连接已经关了，之后一帧声音都不再送', async (t) => {
  const profile = own('gpt-realtime-2.1')
  const fake = await startFakeFor(profile, { apiKey: KEY })
  t.after(() => fake.close())
  const why = new Error('他点了取消')
  const mid = new AbortController()
  const { done, sessions } = trying(profile, { at: fake.liveUrl, signal: mid.signal })
  const server = await fake.nextSession()
  await until(() => server.audioBytesIn > 0)
  mid.abort(why)
  await assert.rejects(done, why)
  assert.equal(await sessions[0].closed, 'done')
  const fed = sessions[0].fed.length
  await wait(80)
  assert.equal(sessions[0].fed.length, fed)

  // 还在合成、还在连的时候
  const early = new AbortController()
  const saying = trying(profile, { at: fake.liveUrl, signal: early.signal, say: (_, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))) })
  early.abort(why)
  await assert.rejects(saying.done, why)
  assert.equal(saying.sessions.length, 0)
  const connecting = new AbortController()
  const { done: pending } = trying(profile, { at: await refusingLate(t), signal: connecting.signal })
  setTimeout(() => connecting.abort(why), 60)
  await assert.rejects(pending, why)
})
async function refusingLate(t) {
  const server = http.createServer().on('upgrade', () => {})
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return `ws://127.0.0.1:${server.address().port}/`
}

test('自己填地址的：先按 OpenAI 现在的写法，不认再按老的；试通了的那种记下来', async (t) => {
  const model = 'some-live-1'
  const fake = await startFakeRealtime({
    dialect: 'openai-beta', rejectConfig: (c) => (c.type === 'realtime' ? { code: 'unknown_parameter', message: "Unknown parameter: 'session.type'." } : null),
  })
  t.after(() => fake.close())
  const baseUrl = fake.url.replace(/^ws/, 'http').replace(/\/realtime$/, '')
  const mine = { provider: 'compatible', model }
  const { done, steps, sessions, answering } = trying(mine, { baseUrl, key: null })
  await fake.nextSession() // 头一种没收
  const server = await answering(fake)
  const { headers, query } = server.request
  assert.deepEqual([headers.authorization, headers['openai-beta'], query.model], [undefined, 'realtime=v1', model], '没有密钥就不带')
  const config = await server.waitConfig()
  assert.deepEqual([config.modalities, config.input_audio_format, config.tools.length], [['text', 'audio'], 'pcm16', 3])
  await player({ connector: 'openai-realtime' }, server)({ said: '打开日历', hands: '打开日历' })
  const { ok, tuning } = await done
  assert.deepEqual([ok, tuning], [true, { dialect: 'openai-beta' }])
  assert.deepEqual(steps, ['connect', 'key', 'words', 'task'])
  assert.equal(sessions.length, 1)
})

test('自己填地址的：地址少了 /v1，说出该怎么写；两种写法都不认，把那边的原话说出来', async (t) => {
  const mine = { provider: 'compatible', model: 'some-live-1' }
  const fake = await startFakeRealtime({ path: '/v1/realtime' })
  t.after(() => fake.close())
  const root = new URL(fake.url).origin.replace(/^ws/, 'http')
  const short = trying(mine, { baseUrl: root })
  await assert.rejects(short.done, { code: 'bad_request', message: `地址缺少 /v1，应为 ${root}/v1`, baseUrl: `${root}/v1` })
  assert.deepEqual(short.steps, ['connect'])

  const picky = await startFakeRealtime({ rejectConfig: { code: 'nope', message: `we do not speak that, ${KEY}` } })
  t.after(() => picky.close())
  const odd = trying(mine, { baseUrl: `${new URL(picky.url).origin.replace(/^ws/, 'http')}/v1` })
  await assert.rejects(odd.done, (err) => err.code === 'bad_request' && /we do not speak that/.test(err.message) && !err.message.includes(KEY))
  assert.deepEqual(odd.steps, ['connect', 'key', 'words 没过'])
})

test('试不了的先说：这家没有实时对话；这台电脑合成不出那句话', async () => {
  await assert.rejects(checkLive({ builtin, vendor: 'deepseek', model: 'x', key: KEY }), { code: 'bad_request', message: '此模型不能用于实时语音' })
  const mute = trying(own('gpt-realtime-2.1'), { say: async () => { throw new Error('没有会说 zh-CN 的系统声音') } })
  await assert.rejects(mute.done, { code: 'bad_request', message: '无法合成测试语音。请重试' })
  assert.equal(mute.sessions.length, 0)
})
