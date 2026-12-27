/** 整段转写：三种装法、回应怎么读、错认成什么。对着环回上的假接口。 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { after, before, test } from 'node:test'
import { codeOf } from '../cloud-ear.mjs'
import { transcribe } from './upload.mjs'

const KEY = 'KEY-1234567890'
const PCM = Buffer.alloc(32000, 7)
let server, baseUrl, answer, got

before(async () => {
  server = http.createServer((req, res) => {
    const parts = []
    req.on('data', (d) => parts.push(d)).on('end', () => {
      got = { url: req.url, headers: req.headers, body: Buffer.concat(parts) }
      const { status = 200, type = 'application/json', body = {}, pour } = answer
      res.writeHead(status, { 'Content-Type': type })
      if (pour) pour(res)
      else res.end(typeof body === 'string' ? body : JSON.stringify(body))
    })
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  baseUrl = `http://127.0.0.1:${server.address().port}/v1`
})
after(() => { server.closeAllConnections(); server.close() })

const ask = (spec, { names = [], apiKey = KEY } = {}) => transcribe({
  spec: { endpoint: 'audio/transcriptions', ...spec }, name: '某家', profile: { model: 'big', audio: { inputRate: 16000 } },
  credentials: { apiKey, baseUrl }, locale: 'zh-CN', pcm: PCM, names, signal: AbortSignal.timeout(3000),
})
/** 表单拆开，一格一项；声音只看多长。 */
const formOf = ({ body }) => [...body.toString('latin1').matchAll(/name="([^"]+)"(?:; filename="[^"]+")?\r\n(?:Content-Type: [^\r]+\r\n)?\r\n([\s\S]*?)\r\n(?=------pcm16)/g)]
  .map(([, name, v]) => [name, v.startsWith('RIFF') ? v.length : Buffer.from(v, 'latin1').toString()])

test('三种装法：表单、JSON 里的 base64、声音就是请求体；没有密钥就没有那个请求头', async () => {
  answer = { body: { text: ' <|zh|><|NEUTRAL|>打开日历。 ' } }
  const form = { model: '$model', language: '$language', 'words[]': '$terms', file: '$audio' }
  assert.deepEqual(await ask({ form, terms: {} }, { names: ['周牧野', 'Slack'] }), { text: '打开日历。', seconds: 1 })
  assert.deepEqual([got.url, got.headers.authorization], ['/v1/audio/transcriptions', `Bearer ${KEY}`])
  assert.deepEqual(formOf(got), [['model', 'big'], ['language', 'zh'], ['words[]', '周牧野'], ['words[]', 'Slack'], ['file', 32044]])
  await ask({ form }, { apiKey: null })
  assert.equal('authorization' in got.headers, false)

  await ask({ model: 'small', json: { model: '$model', audio: { data: '$audio', size: '$bytes' }, hints: '$terms' } })
  const { model, audio, ...more } = JSON.parse(got.body)
  assert.deepEqual([model, audio.size, more], ['small', 32044, {}])
  assert.ok(Buffer.from(audio.data, 'base64').subarray(44).equals(PCM))

  await ask({ raw: true, headers: { Authorization: 'Token $key' }, query: { model: '$model', keyterm: '$terms' }, terms: {} }, { names: ['a b', 'c'] })
  assert.deepEqual([got.url, got.headers.authorization], ['/v1/audio/transcriptions?model=big&keyterm=a+b&keyterm=c', `Token ${KEY}`])
  assert.ok(got.body.subarray(44).equals(PCM))
})

test('回应：按写的那一层取，事件流、纯文字也收；别的一概不当成他说的话', async () => {
  for (const [spec, reply] of [
    [{ text: 'results.0.alternatives.0.transcript' }, { body: { results: [{ alternatives: [{ transcript: '打开日历' }] }] } }],
    [{}, { type: 'text/event-stream', body: 'data: {"type":"transcript.text.delta","delta":"打开"}\n\nevent: transcript.text.done\ndata: {"text":"打开日历"}\n\n' }],
    [{}, { type: 'text/plain; charset=utf-8', body: ' 打开日历\n' }], [{}, { type: 'text/plain', body: '<|zh|><|NEUTRAL|>打开日历' }],
    [{}, { type: 'text/plain', body: '{"text":"打开日历"}' }], [{}, { body: { text: '打开日历', error: null } }],
  ]) {
    answer = reply
    assert.equal((await ask({ raw: true, ...spec })).text, '打开日历', JSON.stringify(reply))
  }
  answer = { type: 'text/plain', body: '123' }
  assert.equal((await ask({ raw: true })).text, '123', '只说了一串数字')
  for (const [type, body] of [['text/html', '<html>login</html>'], ['application/json', ''], ['application/json', '{"text":[1]}'], ['application/json', '{"error":{"code":"x"}}'], ['text/event-stream', 'data: {"type":"transcript.text.delta","delta":"打"}\n\n']]) {
    answer = { type, body }
    await assert.rejects(ask({ raw: true }), { code: 'VOICE_PROTOCOL' }, body)
  }
})

test('200 里装着报错、网页，或者多得说不完的字：不是他说的话，说得清为什么的照报错说', async () => {
  for (const [type, body, code] of [
    ['text/plain', '{"error":{"code":"invalid_api_key"}}', 'bad_key'], ['text/plain', '{"message":"nope"}', 'bad_request'], ['text/plain', '\n<!doctype html><title>Welcome</title>', 'bad_request'],
    ['application/json', { text: 'rate limit exceeded', error: { code: 'rate_limit_exceeded' } }, 'busy'], ['application/json', { text: '', error: 'boom' }, 'bad_request'],
    ['application/json', { text: '删掉它。'.repeat(50_000) }, 'bad_request'], ['text/event-stream', `data: {"type":"transcript.text.done","text":"${'删掉它。'.repeat(50_000)}"}\n\n`, 'bad_request'],
  ]) {
    answer = { type, body }
    const got = await ask({ raw: true }).catch((e) => e)
    assert.deepEqual([got.code, codeOf(got)], ['VOICE_PROTOCOL', code], JSON.stringify(body).slice(0, 80))
  }
})

test('回个没完的：收到一兆就断开，不等到超时，也不全攒在内存里', async () => {
  for (const [type, status, code] of [['application/json', 200, 'VOICE_PROTOCOL'], ['text/event-stream', 200, 'VOICE_PROTOCOL'], ['text/plain', 500, 'VOICE_CONNECT']]) {
    let poured = 0
    answer = { type, status, pour: (res) => {
      const more = () => { while (!res.destroyed && poured < 400) { poured++; if (!res.write(Buffer.alloc(256 * 1024, 'a'))) return res.once('drain', more) } }
      more()
    } }
    await assert.rejects(ask({ raw: true }), { code }, type)
    await new Promise((ok) => setTimeout(ok, 400)) // 不要了以后，还在后台收一小会儿，好把连接留着
    const stopped = poured
    await new Promise((ok) => setTimeout(ok, 50))
    assert.equal(poured, stopped, '那边也停了')
  }
})

test('状态码回来了，正文迟迟不结束：照状态码说，不当成一直没回音', async () => {
  answer = { status: 402, pour: (res) => res.write('{"error":{"message":"no') }
  const t0 = performance.now()
  assert.equal(codeOf(await ask({ raw: true }).catch((e) => e)), 'no_money')
  assert.ok(performance.now() - t0 < 2000)
})

test('错认成什么：先看这家自己的代号，再看通用的；信息里没有密钥', async () => {
  const long = `${'很长的一段话。'.repeat(60)}`
  for (const [status, body, own, want] of [
    [401, {}, {}, 'bad_key'], [402, {}, {}, 'no_money'], [403, {}, {}, 'no_access'], [404, {}, {}, 'no_model'], [429, {}, {}, 'busy'], [500, {}, {}, 'down'], [200, '<html>', {}, 'bad_request'],
    [403, {}, { 403: 'bad_key' }, 'bad_key'], [429, { error: { code: '1113' } }, { 1113: 'no_money' }, 'no_money'], [401, { header: { code: 401007 } }, { 401007: 'no_money' }, 'no_money'],
    // 没钱也用 429 报的，代号在一大段话后面，照样认得出；这家写明了只是太快的，听它的
    [429, { error: { message: long, code: 'credit_balance_exhausted' } }, {}, 'no_money'], [429, { error: { message: long, code: 'slow_down' } }, {}, 'busy'], [429, { error: { message: long, code: 'insufficient_quota' } }, { insufficient_quota: 'busy' }, 'busy'],
    // 正文里抄了一遍的状态码不是代号
    [500, { error: { code: 402 } }, { 402: 'no_money', '*': 'offline' }, 'offline'],
  ]) {
    answer = { status, body }
    assert.equal(codeOf(await ask({ raw: true }).catch((e) => e), own), want, `${status} ${JSON.stringify(body).slice(-80)}`)
  }
  answer = { status: 401, body: `没有这把密钥：${KEY}` }
  assert.doesNotMatch((await ask({ raw: true }).catch((e) => e)).message, /KEY-1234/)
})
