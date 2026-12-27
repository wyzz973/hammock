/**
 * 发请求的那一层（connectors/http.mjs）：对着本机自己起的服务试。看的都是服务那边实际发生了什么：来了几条连接、哪一条、什么时候断的。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { connectAhead, httpFetch } from '../connectors/http.mjs'

/** 起一个服务。handler(req, res, n) 里 n 是第几个请求；seen 按次序记下每个请求用的是第几条连接、对方有没有中途断开。 */
async function serve(t, handler) {
  const connections = []
  const seen = []
  const server = createServer((req, res) => {
    const one = { connection: connections.indexOf(req.socket) + 1, method: req.method, headers: req.headers, body: '', gone: false }
    seen.push(one)
    res.on('close', () => { one.gone = !res.writableFinished })
    req.on('data', (c) => { one.body += c })
    req.on('end', () => handler(req, res, seen.length))
  })
  server.on('connection', (socket) => { connections.push(socket) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  return { url: `http://127.0.0.1:${server.address().port}/v1/chat`, connections, seen, server }
}
const until = async (what, ms = 2000) => { for (const end = Date.now() + ms; !what();) { assert.ok(Date.now() < end, `等不到：${what}`); await sleep(2) } }

test('和 fetch 一样用：方法、头、正文照发，流一段一段到，状态和头读得到；一个接一个地发只用一条连接', async (t) => {
  const s = await serve(t, async (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-more': ['a', 'b'] })
    res.write('data: 1\n\n'); await sleep(20); res.end('data: 二\n\n')
  })
  for (let i = 0; i < 3; i++) {
    const res = await httpFetch(s.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"话":"你好"}' })
    assert.deepEqual([res.ok, res.status, res.headers.get('content-type'), res.headers.get('x-more')], [true, 200, 'text/event-stream', 'a, b'])
    const chunks = []
    for await (const c of res.body) chunks.push(new TextDecoder().decode(c))
    assert.deepEqual(chunks, ['data: 1\n\n', 'data: 二\n\n'])
  }
  assert.deepEqual(s.seen.map((x) => [x.method, x.body, x.headers['content-type'], x.headers['content-length']]), Array(3).fill(['POST', '{"话":"你好"}', 'application/json', '16']))
  assert.equal(new Set(s.seen.map((x) => x.connection)).size, 1)
})

test('出错的状态照样算有回应，正文读得到；连不上就抛错', async (t) => {
  const s = await serve(t, (req, res) => { res.writeHead(429, { 'retry-after': '1' }); res.end('太快了') })
  const res = await httpFetch(s.url, { method: 'POST', body: '{}' })
  assert.deepEqual([res.ok, res.status, await res.text()], [false, 429, '太快了'])
  await assert.rejects(httpFetch('http://127.0.0.1:1/'), { code: 'ECONNREFUSED' })
})

test('听够了就不读：剩下的在后台读完，下一个请求还用这条连接；迟迟读不完才关', async (t) => {
  const s = await serve(t, async (req, res, n) => {
    res.write('done')
    if (n === 1) { await sleep(40); res.end('剩下的一点') } // 第一次：很快就完；第二次：一直不完
  })
  const enough = async () => { const r = (await httpFetch(s.url, { method: 'POST', body: '{}' })).body.getReader(); await r.read(); await r.cancel() }
  await enough()
  await sleep(250) // 服务那边 40 毫秒就写完了；机器忙的时候要多留一点，不然连接还没放回来
  assert.equal(s.seen[0].gone, false)
  await enough()
  assert.equal(s.seen[1].connection, s.seen[0].connection, '同一条')
  await until(() => s.seen[1].gone)
})

test('掐掉：还没有回应的、正在读的，都立刻停，抛的是 signal 的原因；服务那边马上知道', async (t) => {
  const s = await serve(t, (req, res, n) => { if (n > 1) res.write('写到一半') })
  const waiting = new AbortController()
  const first = httpFetch(s.url, { method: 'POST', body: '{}', signal: waiting.signal })
  await until(() => s.seen.length === 1)
  waiting.abort(new Error('用户又说了一句'))
  await assert.rejects(first, /用户又说了一句/)
  await until(() => s.seen[0].gone)

  const reading = new AbortController()
  const reader = (await httpFetch(s.url, { method: 'POST', body: '{}', signal: reading.signal })).body.getReader()
  await reader.read()
  setTimeout(() => reading.abort(), 10)
  await assert.rejects(reader.read(), { name: 'AbortError' })
  await until(() => s.seen[1].gone)
  await assert.rejects(httpFetch(s.url, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(s.seen.length, 2, '一上来就是中止的，不发')
})

test('手边常备一条连好的：掐了重来、同时再发一份，都不用重新连', async (t) => {
  const s = await serve(t, async (req, res, n) => { if (n === 1) return; res.end('好') })
  const ctl = new AbortController()
  const cut = httpFetch(s.url, { method: 'POST', body: '{}', signal: ctl.signal }).catch(() => {})
  await until(() => s.connections.length === 2) // 一条在用，一条备着
  ctl.abort()
  await cut
  assert.equal(await (await httpFetch(s.url, { method: 'POST', body: '{}' })).text(), '好')
  assert.equal(s.seen[1].connection, 2, '用的是备着的那条')
})

test('connectAhead：先连好一条，第一个请求就用它；叫多少次都只连一条；地址不对也不出声', async (t) => {
  const s = await serve(t, (req, res) => res.end('好'))
  for (let i = 0; i < 5; i++) connectAhead(s.url)
  await until(() => s.connections.length === 1)
  await sleep(20)
  assert.equal(s.connections.length, 1)
  await (await httpFetch(s.url)).text()
  assert.equal(s.seen[0].connection, 1)
  await until(() => s.connections.length === 2) // 用掉了，再备一条
  await sleep(10)
  connectAhead(s.url)
  await sleep(20)
  assert.equal(s.connections.length, 2, '已经有空着的')
  connectAhead('不是地址'); connectAhead('http://127.0.0.1:1/'); connectAhead('ftp://a/')
  await sleep(20)
})

test('闲着的连接被服务那边关了：换一条重发，用户看不出来；新连上的就断了，照实报错', async (t) => {
  let refuse = false
  const s = await serve(t, (req, res) => { if (refuse) return req.socket.destroy(); res.end('好') })
  await (await httpFetch(s.url)).text()
  await until(() => s.connections.length === 2)
  // 请求一到旧连接上就断：和服务那边恰好在关它是一回事
  const old = [...s.connections]
  for (const c of old) { c.removeAllListeners('data'); c.on('data', () => c.destroy()) }
  assert.equal(await (await httpFetch(s.url, { method: 'POST', body: '{}' })).text(), '好')
  assert.ok(s.seen.at(-1).connection > 2)

  refuse = true
  const fresh = await serve(t, (req) => req.socket.destroy())
  await assert.rejects(httpFetch(fresh.url), { code: 'ECONNRESET' })
  assert.equal(fresh.seen.length, 1, '不是旧连接的错，不重发')
})

test('读到一半断线：报错，不当成正常结束', async (t) => {
  const s = await serve(t, async (req, res) => { res.write('写到一半'); await sleep(20); req.socket.destroy() })
  const res = await httpFetch(s.url)
  await assert.rejects(res.text(), (err) => /aborted|断了|terminated|ECONNRESET/.test(`${err.message} ${err.code}`))
})
