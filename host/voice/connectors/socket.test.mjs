/** 连到哪儿、带什么请求头（dialOf、resolveWsUrl），和接不通时说的话。都在本机，不连任何服务。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { applyNet } from '../../core/net.mjs'
import { errorBody } from './base.mjs'
import { dialOf, openSocket, resolveWsUrl } from './socket.mjs'

const KEY = 'fake-key-for-tests'
const credentials = { baseUrl: 'https://voice.example.com/openai/v1', apiKey: KEY }
const dial = (session, more = {}) => dialOf({ profile: { model: 'some live', audio: { inputRate: 24000 }, session }, credentials, ...more }, { endpoint: 'realtime', query: { model: '$model' } })

test('连到哪儿：不带斜杠开头的接在这一家的地址后面，/ 开头的接在主机后面，完整的网址照用；和听写一个意思', () => {
  const at = (endpoint) => resolveWsUrl({ endpoint, baseUrl: credentials.baseUrl })
  assert.equal(at('realtime'), 'wss://voice.example.com/openai/v1/realtime')
  assert.equal(at('/v1/live?beta=1'), 'wss://voice.example.com/v1/live?beta=1')
  assert.equal(at('wss://live.example.com/x'), 'wss://live.example.com/x')
  assert.equal(resolveWsUrl({ endpoint: 'realtime', baseUrl: 'http://127.0.0.1:8000/v1' }), 'ws://127.0.0.1:8000/v1/realtime')
  assert.throws(() => resolveWsUrl({ endpoint: '/v1/live' }), { code: 'VOICE_CONFIG' })
})

test('只写路径的，写成什么样都出不了这一家的主机：密钥跟着连接走', () => {
  for (const endpoint of ['//evil.example.com/v1/live', '\\\\evil.example.com/v1/live', '/\\evil.example.com', '../../..//evil.example.com', '@evil.example.com/v1', '.evil.example.com/v1']) {
    assert.equal(new URL(resolveWsUrl({ endpoint, baseUrl: credentials.baseUrl })).host, 'voice.example.com', endpoint)
  }
})

test('请求头、网址参数：档案没写的用协议族自己的，缺省是 Bearer；写了的整个换掉，空格子填上密钥和型号', () => {
  assert.deepEqual(dial(undefined), { url: 'wss://voice.example.com/openai/v1/realtime?model=some+live', headers: { Authorization: `Bearer ${KEY}` } })
  assert.deepEqual(dial({ endpoint: '/openai/v1/realtime', headers: { 'api-key': '$key' } }), {
    url: 'wss://voice.example.com/openai/v1/realtime?model=some+live', headers: { 'api-key': KEY },
  })
  assert.deepEqual(dial({ headers: {}, query: { key: '$key', 'api-version': '2026-10-01' } }), {
    url: `wss://voice.example.com/openai/v1/realtime?key=${KEY}&api-version=2026-10-01`, headers: {},
  })
})

test('没有密钥的（本机的服务多半不要），那个请求头整个不带', () => {
  assert.deepEqual(dial(undefined, { credentials: { baseUrl: 'http://127.0.0.1:8000/v1', apiKey: null } }), { url: 'ws://127.0.0.1:8000/v1/realtime?model=some+live', headers: {} })
})

test('系统设置里的代理没有接通：说清楚是代理，带着它回的状态码，不带密钥', async (t) => {
  const proxy = http.createServer().on('connect', (req, socket) => socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'))
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  applyNet({ systemProxy: true }, { HAMMOCK_SYSTEM_PROXY: `http://127.0.0.1:${proxy.address().port}` })
  t.after(() => { applyNet({}); proxy.close() })
  await assert.rejects(openSocket({ url: `wss://live.example.test/v1/realtime?key=${KEY}`, headers: { Authorization: `Bearer ${KEY}` } }), (err) => {
    assert.equal(err.code, 'VOICE_CONNECT')
    assert.equal(err.netCode, 'ERR_PROXY_TUNNEL')
    assert.match(err.message, /^系统设置里的代理没有接通（407）：wss:\/\/live\.example\.test/)
    assert.ok(!err.message.includes(KEY))
    return true
  })
})

/** 起一个不肯升级的服务，照 answer 回。 */
async function refusing(t, answer) {
  const server = http.createServer().on('upgrade', (req, socket) => { socket.on('error', () => {}); answer(socket) })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return `ws://127.0.0.1:${server.address().port}/v1/realtime`
}

test('状态码回来了，正文迟迟不结束：不等到握手超时，照状态码说是密钥不对，已经到的那点正文也带上', async (t) => {
  const url = await refusing(t, (socket) => socket.write('HTTP/1.1 401 X\r\nContent-Type: application/json\r\nContent-Length: 999\r\n\r\n{"code":"nope"'))
  const t0 = performance.now()
  await assert.rejects(openSocket({ url, timeoutMs: 5000 }), (err) => err.code === 'VOICE_AUTH' && err.status === 401 && /"code":"nope"/.test(err.message))
  assert.ok(performance.now() - t0 < 2000, `${performance.now() - t0} 毫秒`)
})

test('报错的正文只收一点：没完没了的也收得住', async () => {
  let given = 0
  const endless = new ReadableStream({ pull: (to) => { given++; to.enqueue(Buffer.alloc(4096, 'a')) } })
  assert.equal((await errorBody(endless)).length, 8192)
  assert.ok(given < 5)
  assert.equal(await errorBody(null), '')
})

test('密钥放在自己起名的参数里：连不上、被拒、叫停、地址不对，报错里都没有它', async (t) => {
  const secrets = [KEY]
  const dead = 'ws://127.0.0.1:1/v1/realtime'
  const slow = await refusing(t, () => {})
  for (const [url, more, code] of [
    [dead, {}, 'VOICE_CONNECT'], [await refusing(t, (s) => s.end('HTTP/1.1 500 X\r\nContent-Length: 0\r\n\r\n')), {}, 'VOICE_CONNECT'],
    [slow, { timeoutMs: 50 }, 'VOICE_CONNECT'], [slow, { signal: AbortSignal.timeout(50) }, 'VOICE_CONNECT'], [dead.replace('ws:', 'ftp:'), {}, 'VOICE_CONFIG'],
    [dead, { WebSocketImpl: class extends EventTarget { constructor() { super(); setTimeout(() => this.dispatchEvent(new Event('error'))) } close() {} } }, 'VOICE_CONNECT'],
  ]) {
    await assert.rejects(openSocket({ url: `${url}?k=${KEY}&model=m`, secrets, ...more }), (err) => {
      assert.equal(err.code, code)
      assert.match(err.message, /k=«redacted»&model=m/)
      assert.ok(!err.message.includes(KEY), err.message)
      return true
    })
  }
})
