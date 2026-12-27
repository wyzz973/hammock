/** 试一下一家听写：行不行、哪一步不行，都要说得清。对着环回上的假接口。 */
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { after, before, test } from 'node:test'
import { committed, completed, frameOf, startFakeCommitEar } from './connectors/testing/fake-commit-ear.mjs'
import { checkEar } from './index.mjs'

const KEY = 'KEY-1234567890'
let server, at, mode, seen, said, clock
const dialed = []

before(async () => {
  server = http.createServer((req, res) => {
    const parts = []
    req.on('data', (d) => parts.push(d)).on('end', () => {
      const body = Buffer.concat(parts).toString('latin1')
      const fields = [...body.matchAll(/form-data; name="([^"]+)"/g)].map((m) => m[1]).join(' ')
      clock += mode.slow?.[seen.length] ?? 5
      seen.push({ url: req.url, auth: req.headers.authorization, fields, language: /name="language"\r\n\r\n(\w+)/.exec(body)?.[1] })
      const send = (status, body, type = 'application/json') => res.writeHead(status, { 'Content-Type': type }).end(typeof body === 'string' ? body : JSON.stringify(body))
      if (mode.hang) return mode.hang()
      if (mode.onlyV1 && !req.url.startsWith('/v1/')) return send(404, { detail: 'Not Found' })
      if (mode.status) return send(mode.status, mode.body ?? {})
      if (mode.strict && fields !== 'model file') return send(422, { detail: 'extra fields not permitted' })
      if (mode.html) return send(200, '<html>login</html>', 'text/html')
      if (mode.events) return send(200, 'event: transcript.text.done\ndata: {"text":"打开日历。"}\n\n', 'text/event-stream')
      send(200, { text: mode.empty ? '' : '打开日历。' })
    })
  })
  // 实时的转给假的实时服务：真的厂商两条路在同一个地址上
  server.on('upgrade', (req, socket) => {
    dialed.push(req.url)
    if (!mode.live) return socket.destroy()
    const to = net.connect(Number(new URL(mode.live.url).port), '127.0.0.1', () => {
      to.write(`GET ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`)
      socket.pipe(to).pipe(socket)
    })
    for (const end of [to, socket]) end.on('error', () => {})
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  at = `http://127.0.0.1:${server.address().port}`
})
after(() => { server.closeAllConnections(); server.close() })

/** 快慢是假的：表由假接口拨。声音也是假的。抛出来的也当结果给。 */
async function check(t, m, o = {}) {
  [mode, seen, said, clock] = [m, [], [], 0]
  const say = async ({ zh }, { locale, rate }) => { said.push(`${zh} ${locale} ${rate}`); return { locale, pcm: Buffer.alloc(rate) } }
  t.mock.method(performance, 'now', () => clock)
  const steps = []
  const result = await checkEar({ vendor: 'compatible', baseUrl: `${at}/v1`, model: 'w', say, onStep: ({ step, ok }) => steps.push(ok ? step : `${step}×`), ...o }).catch((e) => e)
  t.mock.restoreAll()
  return { result, steps: steps.join(' ') }
}

test('听得了：三步都过，回它听成了什么；有密钥才带', async (t) => {
  const { result, steps } = await check(t, {})
  assert.deepEqual(result, { ok: true, code: null, ms: 5, text: '打开日历。', tried: ['w'], tuning: {}, limits: {} })
  assert.equal(steps, 'connect key words')
  assert.deepEqual(seen, [{ url: '/v1/audio/transcriptions', auth: undefined, fields: 'model language response_format file', language: 'zh' }])
  await check(t, {}, { key: KEY })
  assert.equal(seen[0].auth, `Bearer ${KEY}`)
})

test('试的那句话照他说的哪种话、这一家要的采样率现合成，真说了哪种就告诉它哪种；合成不了，说清楚，什么都不送', async (t) => {
  for (const [o, want] of [[{}, '打开日历 zh-CN 16000'], [{ locale: 'ja-JP' }, '打开日历 ja-JP 16000'], [{ vendor: 'openai', model: 'gpt-live-transcribe', key: KEY }, '打开日历 zh-CN 24000']]) {
    await check(t, {}, o)
    assert.deepEqual(said, [want])
  }
  await check(t, {}, { say: async (_, { rate }) => ({ locale: 'en-US', pcm: Buffer.alloc(rate) }) })
  assert.equal(seen[0].language, 'en')
  const { result, steps } = await check(t, {}, { say: async () => { throw new Error('没有会说 zh-CN 的系统声音') } })
  assert.equal(result.code, 'bad_request')
  assert.deepEqual([result.message, result.cause.message], ['无法合成测试语音。请重试', '没有会说 zh-CN 的系统声音'])
  assert.deepEqual([steps, seen], ['', []])
})

test('头一次慢的再问一次，照第二次的算；一直慢的，会话里多等一会儿，有个头', async (t) => {
  for (const [slow, ms, limits] of [[[40_000, 50], 50, {}], [[4000, 3200], 3200, { giveUpMs: 9600 }], [[9000, 9000], 9000, { giveUpMs: 15_000 }]]) {
    const { result } = await check(t, { slow })
    assert.deepEqual([result.ok, result.ms, result.limits, seen.length], [true, ms, limits, 2])
  }
})

test('多一格都不收的，少带几格再试一次，记下来', async (t) => {
  const { result } = await check(t, { strict: true })
  assert.deepEqual([result.ok, result.tuning, seen.map((s) => s.fields)], [true, { plain: true }, ['model language response_format file', 'model file']])
})

test('不行的：哪一步不行、为什么', async (t) => {
  for (const [m, code, steps, o] of [
    [{ empty: true }, 'no_words', 'connect key words×'], [{ status: 404 }, 'no_model', 'connect key words×'],
    [{ status: 401 }, 'bad_key', 'connect key×'], [{ status: 402 }, 'no_money', 'connect key×'], [{ status: 403 }, 'no_access', 'connect key×'],
    [{ status: 429 }, 'busy', 'connect'], [{ status: 500 }, 'down', 'connect'],
    // 有的服务出了什么事都回 200，报错装在里面
    [{ status: 200, body: { text: 'rate limit exceeded', error: { code: 'rate_limit_exceeded' } } }, 'busy', 'connect'],
    [{}, 'offline', 'connect×', { baseUrl: 'http://127.0.0.1:1/v1' }],
    // 会话里 MOSS 没列的都算连不上，试的时候说实话
    [{ status: 429 }, 'busy', 'connect', { vendor: 'moss', baseUrl: at, model: 'moss-live-1.1', key: KEY }],
  ]) assert.deepEqual(await check(t, m, o), { result: { ok: false, code, ms: null, text: null }, steps }, code)
})

test('说不清的抛出来：回的是网页；地址少了 /v1 的，说该写成什么', async (t) => {
  const page = await check(t, { html: true })
  assert.deepEqual([page.result.code, page.steps], ['bad_request', 'connect key words×'])
  assert.match(page.result.message, /login/)
  const short = await check(t, { onlyV1: true }, { baseUrl: at })
  assert.deepEqual([short.result.code, short.result.message, short.result.baseUrl, short.steps], ['bad_request', `地址缺少 /v1，应为 ${at}/v1`, `${at}/v1`, 'connect'])
})

test('叫停：抛的就是那个原因', async (t) => {
  const ctl = new AbortController()
  const { result } = await check(t, { hang: () => ctl.abort(new Error('不试了')) }, { signal: ctl.signal })
  assert.equal(result.message, '不试了')
})

test('只有实时的：连上去说这一句，提交了等它定稿；哪一步不行一样说得清', async (t) => {
  const say = async () => ({ locale: 'zh-CN', pcm: Buffer.concat([1, 2, 3].map((k) => frameOf(k, 16000))) })
  for (const [fake, want, steps] of [
    [{}, { ok: true, code: null, text: '一二三' }, 'connect key words'],
    [{ onCommit: (send, one) => { committed(send, one); completed(send, { ...one, text: '' }) } }, { ok: false, code: 'no_words', text: null }, 'connect key words×'],
    [{ handshake: () => ({ reject: 401, body: { error: { message: `no ${KEY}` } } }) }, { ok: false, code: 'bad_key', text: null }, 'connect key×'],
  ]) {
    const ear = await startFakeCommitEar('doubao', { rate: 16000, ...fake })
    t.after(() => ear.close())
    const got = await check(t, {}, { vendor: 'doubao', baseUrl: ear.url.replace('ws', 'http'), model: 'seed-asr-realtime-2.0', key: KEY, say })
    const { ok, code, text } = got.result
    assert.deepEqual([{ ok, code, text }, got.steps], [want, steps])
  }
})

test('两条路都有的，两条都要听得出字；连一次就要先冻结一笔钱的那条不试', async (t) => {
  const both = { vendor: 'openai', model: 'gpt-live-transcribe', key: KEY, say: async () => ({ locale: 'zh-CN', pcm: Buffer.concat([1, 2, 3].map((k) => frameOf(k, 24000))) }) }
  const live = async (o) => { const fake = await startFakeCommitEar('openai', { rate: 24000, ...o }); t.after(() => fake.close()); return fake }
  const { result } = await check(t, { live: await live() }, both)
  assert.deepEqual([result.ok, result.text, result.tried], [true, '一二三', ['gpt-live-transcribe', 'gpt-transcribe']])
  for (const [m, code, steps] of [
    [{ live: await live({ handshake: () => ({ reject: 403, body: { error: { message: 'no access' } } }) }) }, 'no_access', 'connect key×'],
    [{ live: await live(), empty: true }, 'no_words', 'connect key words×'], [{ live: await live(), status: 402 }, 'no_money', 'connect key×'],
  ]) assert.deepEqual(await check(t, m, both), { result: { ok: false, code, ms: null, text: null }, steps }, code)

  const moss = await check(t, { events: true }, { vendor: 'moss', baseUrl: at, model: 'moss-live-1.1', key: KEY })
  assert.deepEqual([moss.result.ok, moss.result.tried, dialed.filter((url) => /moss/.test(url))], [true, ['moss-transcribe-diarize-pro'], []])
})

test('内置厂商用它自己的样子；听不了写的，说清楚', async (t) => {
  await check(t, {}, { vendor: 'siliconflow', model: 'FunAudioLLM/SenseVoiceSmall', key: KEY })
  assert.equal(seen[0].fields, 'model file')
  for (const o of [{ vendor: 'deepseek', model: 'x' }, { vendor: 'doubao', model: '别的型号' }]) {
    const { result } = await check(t, {}, { ...o, key: KEY })
    assert.deepEqual([result.code, seen.length], ['bad_request', 0])
  }
})
