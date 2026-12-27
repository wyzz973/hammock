/**
 * 试一试一个连接（probe.mjs）。对面是假的服务：收到图真的去找色块，所以图画得对不对也一起试了。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { inflateSync } from 'node:zlib'
import { listVendors } from '../catalog.mjs'
import { encodeScreen, modelSpace } from '../dialects/screen.mjs'
import { checkConnection, drawTargets } from '../probe.mjs'
import { profileFromUserModel } from '../profiles.mjs'
import { isolate, reply } from './helpers.mjs'

await isolate()

const KEY = 'fake-key-for-probe-tests-0001'
const MINE = { vendor: 'compatible', baseUrl: 'http://127.0.0.1:9/v1', key: KEY, model: 'some-vl' }

/** 图里的色块：颜色、圆还是方、正中间在哪儿。只认这里自己写的那种 PNG：每行原样，每色 8 位。 */
function blobsIn(base64) {
  const png = Buffer.from(base64, 'base64')
  const data = []
  let width = 0, height = 0
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8), body = png.subarray(at + 8, at + 8 + size)
    if (type === 'IHDR') [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)]
    if (type === 'IDAT') data.push(body)
    at += size + 12
  }
  const pixels = inflateSync(Buffer.concat(data))
  const colorAt = (x, y) => pixels.readUIntBE(y * (width * 3 + 1) + 1 + x * 3, 3)
  const names = new Map([[0xdc2828, '红'], [0x285adc, '蓝'], [0x1e9646, '绿'], [0xebbe14, '黄'], [0x8c3cbe, '紫'], [0x1e1e1e, '黑']])
  const seen = new Set(), out = []
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const color = colorAt(x, y)
    if (color === 0xf0f0f0 || seen.has(y * width + x)) continue
    const todo = [[x, y]], box = [x, y, x, y]
    let area = 0
    for (let at = todo.pop(); at; at = todo.pop()) {
      const [px, py] = at
      if (seen.has(py * width + px) || colorAt(px, py) !== color) continue
      seen.add(py * width + px)
      area++
      box.splice(0, 4, Math.min(box[0], px), Math.min(box[1], py), Math.max(box[2], px), Math.max(box[3], py))
      todo.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1])
    }
    const [w, h] = [box[2] - box[0] + 1, box[3] - box[1] + 1]
    out.push({ color: names.get(color), shape: area === w * h ? '方块' : '圆', x: box[0] + w / 2, y: box[1] + h / 2, w, h })
  }
  return { width, height, blobs: out }
}

/** 请求里的图、他说的话：四种协议都从整个请求体里找。 */
const pictureIn = (body) => /(iVBORw0KGgo[A-Za-z0-9+/=]+)/.exec(JSON.stringify(body))[1]
const askedIn = (body) => [...JSON.stringify(body).matchAll(/(.)色的(圆|方块)/g)].map(([, color, shape]) => ({ color, shape }))

/** 看得见的模型：照问的次序，一样写一行。space 是它写位置的习惯，off 是每一样偏多少。 */
function seeing({ space = 'view-px', off = () => 0 } = {}) {
  return (body) => {
    const { width, height, blobs } = blobsIn(pictureIn(body))
    return reply(askedIn(body).map(({ color, shape }, i) => {
      const { x, y } = blobs.find((b) => b.color === color && b.shape === shape)
      return `click [${color}色的${shape}] ${modelSpace(space, { width, height }).out(x + off(i), y).join(',')}\n`
    }).join('') + 'done "点完了"')
  }
}

/** 一家假的服务。list：模型列表回什么；answer：收到问题回什么，字符串是 SSE，[状态, 正文] 是报错，抛错是连不上。 */
function service({ list = [200, { data: [{ id: 'some-vl' }], models: [] }], answer = seeing() } = {}) {
  const calls = []
  const fetch = async (url, { method = 'GET', headers, body, signal }) => {
    signal?.throwIfAborted()
    calls.push({ url, method, headers, ...(body ? { body: JSON.parse(body) } : {}) })
    const got = method === 'GET' ? (typeof list === 'function' ? await list(signal) : list) : await answer(JSON.parse(body), signal)
    const [status, text] = typeof got === 'string' ? [200, got] : got
    return new Response(typeof text === 'string' ? text : JSON.stringify(text), { status })
  }
  return { calls, fetch, asked: () => calls.filter((c) => c.method === 'POST') }
}

async function check(server, more = {}) {
  const steps = []
  const run = checkConnection({ ...MINE, ...more, fetch: server.fetch, onStep: ({ step, ok }) => steps.push(`${step} ${ok ? '好' : '不行'}`) })
  return { result: await run, steps }
}
const says = (status, message) => [status, { error: { message } }]

test('图：十二个色块，颜色和形状两两不同，画在说的地方；每次都是同一张', () => {
  const { width, height, blobs } = blobsIn(drawTargets())
  assert.deepEqual([width, height, blobs.length, new Set(blobs.map((b) => b.color + b.shape)).size], [1600, 1000, 12, 12])
  assert.ok(blobs.every((b) => b.w === 28 && b.h === 28))
  assert.equal(drawTargets(), drawTargets())
})

test('看得懂图的：说得出它写位置的办法、准不准，过程三步都好；存下来就能补成一份完整的档案', async () => {
  for (const space of ['view-px', 'norm-1000', 'norm-1']) {
    const { result, steps } = await check(service({ answer: seeing({ space }) }))
    assert.deepEqual({ ...result, ms: null, probed: null }, {
      ok: true, code: null, ms: null, vision: true, coordSpace: space, precise: true, probed: null,
      capabilities: { vision: true, thinking: 'switchable', coordSpace: space }, tuning: { thinking: 'off', precise: true },
    })
    assert.ok(result.ms >= 0)
    assert.match(JSON.stringify(result.probed), /^\{"at":"\d{4}-\d\d-\d\dT[\d:.]+Z","ms":\d+,"hits":"12\/12"\}$/)
    assert.deepEqual(steps, ['connect 好', 'key 好', 'vision 好'])
    const profile = profileFromUserModel({ id: 'm_1', connection: 'c_1', model: 'some-vl', capabilities: result.capabilities, tuning: result.tuning }, { vendor: 'compatible', baseUrl: MINE.baseUrl })
    assert.deepEqual([profile.capabilities.coordSpace, profile.tuning.precise, profile.provider], [space, true, 'c_1'])
  }
})

test('问的就是平常做事的那条请求：同一段说明、同样的参数，只有图是自己画的', async () => {
  const server = service()
  await check(server)
  const [{ body, url }] = server.asked()
  const profile = profileFromUserModel({ id: 'm_1', connection: 'compatible', model: 'some-vl' })
  const real = encodeScreen({ profile, now: { look: { at: 0, picture: { width: 1600, height: 1000 }, display: { id: 1, x: 0, y: 0, width: 1600, height: 1000 } } } })
  assert.equal(url, 'http://127.0.0.1:9/v1/chat/completions')
  assert.deepEqual([body.messages[0].content, body.max_tokens, body.model], [real.system, real.maxOutputTokens, 'some-vl'])
})

test('看得懂、写不准的也能用，只是不算准；有一样差出十来个像素就不算准', async () => {
  const off = async (off) => { const { result } = await check(service({ answer: seeing({ off }) })); return [result.ok, result.precise, result.probed.hits] }
  assert.deepEqual(await off(() => 5), [true, true, '12/12'])
  assert.deepEqual(await off((i) => (i === 7 ? 12 : 0)), [true, false, '11/12'])
  assert.deepEqual(await off(() => 120), [true, false, '0/12'])
})

test('瞎写位置的、只会说话的，都是看不了图', async () => {
  for (const answer of [
    (body) => reply(askedIn(body).map(({ color, shape }, i) => `click [${color}色的${shape}] ${40 + i * 90},${950 - i * 60}\n`).join('')),
    () => reply('好的，我来帮你点击这些图形。'),
  ]) {
    const { result, steps } = await check(service({ answer }))
    assert.deepEqual(result, { ok: false, code: 'no_vision', ms: null, vision: false, coordSpace: null, precise: null })
    assert.deepEqual(steps, ['connect 好', 'key 好', 'vision 不行'])
  }
})

test('没写名字的，照问的次序对', async () => {
  const answer = (body) => reply(seeing()(body).match(/click \[[^\]]+\] [\d,]+/g).slice(0, 12).map((line) => line.replace(/\[[^\]]+\]/, '[色块]')).join('\n'))
  assert.deepEqual((await check(service({ answer }))).result.precise, true)
})

test('列表里写明看不了图：不花钱去问', async () => {
  const server = service({ list: [200, { data: [{ id: 'some-vl', input_modalities: ['text'] }] }] })
  assert.equal((await check(server)).result.code, 'no_vision')
  assert.equal(server.asked().length, 0)
})

test('密钥不对：列表就看得出的不再去问；列表不要密钥的，问的时候才知道', async () => {
  const early = service({ list: says(401, 'Invalid API key') })
  assert.deepEqual(await check(early), { result: { ok: false, code: 'bad_key', ms: null, vision: null, coordSpace: null, precise: null }, steps: ['connect 好', 'key 不行'] })
  assert.equal(early.asked().length, 0)
  const { result, steps } = await check(service({ answer: () => says(401, 'No auth credentials found') }))
  assert.deepEqual([result.code, steps], ['bad_key', ['connect 好', 'key 不行']])
})

test('没有列表、不许看列表的，照样问', async () => {
  for (const list of [says(404, 'not found'), says(403, 'missing scopes: api.model.read'), [200, '<html></html>']]) assert.equal((await check(service({ list }), { baseUrl: 'http://127.0.0.1:9/api/v3' })).result.ok, true)
})

test('填的地址其实是个网页：说这个地址回的不是模型接口，不赖模型看不懂图，也不说密钥好不好', async (t) => {
  const PAGE = '<!DOCTYPE html>\n<html><head><title>欢迎</title></head><body>一个网站</body></html>'
  const html = (status) => (request, response) => { request.resume(); response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE) }
  /** 真的网页服务，只在这台电脑上。list 答 GET，answer 答 POST。 */
  const site = async (list, answer) => {
    const server = createServer((request, response) => (request.method === 'GET' ? list : answer)(request, response))
    await new Promise((up) => server.listen(0, '127.0.0.1', up))
    t.after(() => { server.closeAllConnections(); server.close() })
    return `http://127.0.0.1:${server.address().port}`
  }
  const tried = async (baseUrl) => {
    const steps = []
    const result = await checkConnection({ ...MINE, baseUrl, onStep: ({ step, ok }) => steps.push(`${step} ${ok ? '好' : '不行'}`) }).catch((err) => err)
    return [result.code, result instanceof Error ? result.message : null, steps]
  }
  const notOurs = ['bad_request', '此地址不是模型接口', ['connect 好']]
  // 什么都回同一页的、不收 POST 的、没有这一页的、不让进的
  for (const [list, answer] of [[200, 200], [200, 405], [200, 404], [404, 404], [403, 403], [200, 400]]) assert.deepEqual(await tried(await site(html(list), html(answer))), notOurs, `${list} ${answer}`)
  // 没说自己是网页，可是一个字都没答；只说没有这一页；叫他到别处去
  const plain = (status, body = '') => (request, response) => { request.resume(); response.writeHead(status, status < 400 && status >= 300 ? { location: '/login' } : {}).end(body) }
  for (const [status, body] of [[200], [200, '{}'], [200, 'ok'], [204], [302], [302, 'Redirecting to /login'], [403], [404], [404, '404 page not found'], [405]]) {
    assert.deepEqual(await tried(await site(html(200), plain(status, body))), notOurs, `${status} ${body}`)
    assert.deepEqual(await tried(await site(plain(404, 'not found'), plain(status, body))), notOurs, `${status} ${body}`)
  }
  // 前面挡着的那一层说后面坏了、忙不过来，回的也是网页：那是模型接口，只是这会儿不行
  for (const [status, code] of [[502, 'down'], [503, 'down'], [429, 'busy'], [504, 'slow'], [413, 'too_long']]) assert.equal((await tried(await site(html(404), html(status))))[0], code, String(status))
})

test('拿得到名单的、答了话的，就是模型接口：一个字不答、答非所问，照旧是看不了图；没有这个型号照旧说没有', async () => {
  const code = async (server) => (await check(service(server), { baseUrl: 'http://127.0.0.1:9/api/v3' })).result.code
  assert.equal(await code({ answer: () => reply('') }), 'no_vision')
  assert.equal(await code({ list: [200, '<html></html>'], answer: () => reply('好的，我来帮你点击这些图形。') }), 'no_vision')
  assert.equal(await code({ list: says(404, 'not found'), answer: () => says(404, 'The model `some-vl` does not exist') }), 'no_model')
  await assert.rejects(code({ list: says(404, 'not found'), answer: () => [400, 'temperature is required'] }), (err) => err.code === 'bad_request' && /temperature is required/.test(err.message), '说了为什么的，照原话交出去')
})

test('关不掉思考的：换最低一档，还不收就什么都不发；记下来，真用的时候照着发', async () => {
  const picky = (accepts) => service({ answer: (body) => (accepts.includes(body.reasoning_effort) ? seeing()(body) : says(400, `Unsupported value: reasoning_effort=${body.reasoning_effort}`)) })
  const low = picky(['low', 'high'])
  assert.deepEqual((await check(low)).result.tuning, { thinking: 'low', thinkTokens: 2000, precise: true })
  assert.deepEqual(low.asked().map((c) => [c.body.reasoning_effort, c.body.max_tokens]), [['none', 4000], ['low', 6000]])
  const none = (await check(picky([undefined]))).result
  assert.deepEqual([none.tuning.thinking, none.capabilities.thinking], ['default', 'none'])
})

test('说得清哪儿不行的给代号，不再换着法子试', async () => {
  for (const [answer, code, step] of [
    [says(402, 'Insufficient Balance'), 'no_money', 'key 不行'],
    [says(403, 'Country, region, or territory not supported'), 'region', 'key 不行'],
    [says(404, 'The model `some-vl` does not exist'), 'no_model', 'vision 不行'],
    [says(400, 'image_url is only supported by certain models'), 'no_vision', 'vision 不行'],
    [says(400, 'the request exceeds the available context size (4096 tokens)'), 'too_long', 'vision 不行'],
    [says(429, 'Rate limit reached'), 'busy', null], [says(500, 'oops'), 'down', null],
  ]) {
    const server = service({ answer: () => answer })
    const { result, steps } = await check(server)
    assert.deepEqual([result.ok, result.code, steps.find((s) => s.endsWith('不行')) ?? null, server.asked().length], [false, code, step, 1], code)
  }
})

test('装不下整条提示词、悄悄截掉的：收到的正好顶着 4096，说是太长，不说看不了图', async () => {
  const usage = (n) => () => reply('你好').replace('data: [DONE]', `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: n } })}\n\ndata: [DONE]`)
  assert.equal((await check(service({ answer: usage(4096) }))).result.code, 'too_long')
  assert.equal((await check(service({ answer: usage(5120) }))).result.code, 'no_vision')
})

test('连不上、证书不认的，第一步就说', async () => {
  for (const [code, expected] of [['ECONNREFUSED', 'offline'], ['ENOTFOUND', 'offline'], ['DEPTH_ZERO_SELF_SIGNED_CERT', 'certificate'], ['CERT_HAS_EXPIRED', 'certificate']]) {
    const { result, steps } = await check(service({ list: () => { throw Object.assign(new Error('x'), { code }) } }))
    assert.deepEqual([result.code, steps], [expected, ['connect 不行']])
  }
})

test('地址少了 /v1：说出该写成什么；说不清的把那边的原话交出去', async () => {
  const at = { baseUrl: 'http://127.0.0.1:9' }
  const list = service().fetch
  const half = { fetch: async (url, init) => (url === 'http://127.0.0.1:9/v1/models' ? list(url, init) : new Response('404 page not found', { status: 404 })) }
  await assert.rejects(check(half, at), { code: 'bad_request', message: '地址缺少 /v1，应为 http://127.0.0.1:9/v1' })
  await assert.rejects(check(service({ answer: () => says(400, 'temperature is required') })), (err) => err.code === 'bad_request' && /temperature is required/.test(err.message))
})

test('密钥：没有的不带；那边把密钥原样说回来，结果、过程、报错里都没有', async () => {
  const bare = service()
  assert.equal((await check(bare, { key: null })).result.ok, true)
  assert.ok(bare.calls.every((c) => !('Authorization' in c.headers)))
  const echo = says(400, `bad request with key ${KEY}`)
  const caught = await check(service({ answer: () => echo })).catch((err) => err)
  assert.ok(caught instanceof Error && !`${caught.message}${caught.stack}${JSON.stringify(caught)}`.includes(KEY))
  assert.ok(!JSON.stringify(await check(service({ answer: () => says(401, `Incorrect API key: ${KEY}`) }))).includes(KEY))
  assert.ok(!JSON.stringify(await check(service())).includes(KEY))
})

test('叫停：不管停在哪一步，都马上停、抛他给的原因，不给结果', async () => {
  const hang = (signal) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }) })
  for (const server of [service({ list: hang }), service({ answer: (_, signal) => hang(signal) })]) {
    const stop = new AbortController(), reason = new Error('不试了')
    setTimeout(() => stop.abort(reason), 20)
    await assert.rejects(check(server, { signal: stop.signal }), (err) => err === reason)
  }
})

test('能看屏幕的每一家都试得了：走它自己的地址和协议', async () => {
  for (const { id } of listVendors().filter((v) => v.id !== 'compatible' && v.kinds.includes('model'))) {
    const server = service({ list: [200, { data: [{ id: 'x' }], models: [{ id: 'x', name: 'models/x', supportedGenerationMethods: ['generateContent'] }] }], answer: seeing({ space: id === 'gemini' ? 'norm-1000' : 'view-px' }) })
    const { result } = await check(server, { vendor: id, baseUrl: undefined, model: 'some-vl' })
    assert.deepEqual([result.ok, result.precise, server.calls.every((c) => c.url.startsWith('https://') && JSON.stringify(c.headers).includes(KEY))], [true, true, true], id)
  }
})
