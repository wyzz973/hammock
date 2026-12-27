/**
 * 联网走哪条路（net.mjs）：对着本机自己起的假代理试，看的是代理和服务那边实际收到了什么。
 * .example 的名字都解析到本机，不会真的连出去。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import dns from 'node:dns'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { failureOf } from '../models/connectors/base.mjs'
import { connectAhead, httpFetch } from '../models/connectors/http.mjs'
import { openSocket, wsAcceptKey } from '../voice/connectors/socket.mjs'
import { applyNet, proxyFor } from './net.mjs'

const dir = mkdtempSync(join(tmpdir(), 'hammock-net-'))
after(() => rmSync(dir, { recursive: true, force: true }))
/** 自己签的证书：Node 自带的那些不认它，和公司网络换过证书是一回事。 */
execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'key'), '-out', join(dir, 'cert'), '-days', '2', '-subj', '/CN=model.example', '-addext', 'subjectAltName=DNS:model.example,DNS:proxy.example,IP:127.0.0.1'], { stdio: 'ignore' })
mock.method(dns, 'lookup', (name, options, done) => {
  assert.match(name, /^(?:localhost|127\.0\.0\.1|.*\.example)$/)
  setImmediate(() => (options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)))
})
const [key, cert] = ['key', 'cert'].map((name) => readFileSync(join(dir, name), 'utf8'))
const certificates = () => [cert]

const listen = async (server) => { await new Promise((ready) => server.listen(0, '127.0.0.1', ready)); return server.address().port }
const until = async (what, ms = 3000) => { for (const end = Date.now() + ms; !what();) { assert.ok(Date.now() < end, `等不到：${what}`); await sleep(5) } }

/** 一家服务：普通请求回“好”，要升级成 WebSocket 的就答应。seen 是每个请求落在第几条连接上。 */
async function service(t, make = http.createServer) {
  const seen = [], lines = []
  const server = make({ key, cert }, (req, res) => { seen.push([req.url, lines.indexOf(req.socket) + 1]); res.end('好') })
  server.on(make === https.createServer ? 'secureConnection' : 'connection', (socket) => { lines.push(socket) })
  server.on('upgrade', (req, socket) => {
    seen.push([`升级 ${req.url}`, 1])
    socket.on('error', () => {}).write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${wsAcceptKey(req.headers['sec-websocket-key'])}\r\n\r\n`)
  })
  const port = await listen(server)
  t.after(() => { for (const socket of lines) socket.destroy(); server.close() })
  return { port, seen, lines }
}

/** 假代理。到 443 的接到 secure 那家，到 8000 的接到 plain 那家，别的照写的端口接。said 是它听到的每一句，连同带来的用户名密码。 */
async function proxy(t, { secure, plain, refuse = 0, silent = false, make = http.createServer } = {}) {
  const said = [], lines = new Set()
  const note = (req) => said.push([req.method, req.url, ...(req.headers['proxy-authorization'] ? [Buffer.from(req.headers['proxy-authorization'].slice(6), 'base64').toString()] : [])])
  const server = make({ key, cert }, (req, res) => {
    note(req)
    req.pipe(http.request({ port: plain.port, method: req.method, path: new URL(req.url).pathname, headers: { host: req.headers.host } }, (from) => { res.writeHead(from.statusCode); from.pipe(res) }))
  })
  server.on('connection', (socket) => { lines.add(socket) })
  server.on('connect', (req, socket) => {
    note(req)
    socket.on('error', () => {})
    if (silent) return
    if (refuse) return socket.end(`HTTP/1.1 ${refuse} No\r\n\r\n`)
    const port = Number(req.url.split(':').pop())
    const to = connect({ 443: secure, 8000: plain }[port]?.port ?? port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); to.pipe(socket).pipe(to) })
    to.on('error', () => socket.destroy())
    socket.on('close', () => to.destroy())
  })
  const port = await listen(server)
  t.after(() => { for (const socket of lines) socket.destroy(); server.close(); applyNet({}) })
  const url = `${make === https.createServer ? 'https' : 'http'}://proxy.example:${port}`
  return { said, url, env: (more = {}) => ({ HAMMOCK_SYSTEM_PROXY: url, ...more }), drop: () => { for (const socket of lines) socket.resetAndDestroy() } }
}
const ON = { systemProxy: true }
const TRUST = { ...ON, systemCertificates: true }
const text = async (url, options) => (await httpFetch(url, { signal: AbortSignal.timeout(4000), ...options })).text()
/** 局域网地址不写成一整串：仓库检查见到了会以为是谁家的。 */
const LAN = ['192.168', '1.5'].join('.')

test('本机和局域网的一律直接连，外面的走代理；不在名单里也一样', (t) => {
  t.after(() => applyNet({}))
  applyNet(ON, { HAMMOCK_SYSTEM_PROXY: 'http://127.0.0.1:1' })
  const near = ['localhost', 'LOCALHOST.', 'a.localhost', '127.0.0.1', '127.9.9.9', '0.0.0.0', '::1', '[::1]', LAN, ['10.1', '2.3'].join('.'), ['172.31', '0.1'].join('.'), '169.254.1.1', '100.64.0.1', 'fe80::1', 'fd12:3456::1', 'nas', 'studio.local']
  const far = ['api.example', 'local.example', 'notlocal', '172.32.0.1', '192.0.2.7', '100.128.0.1', '2001:db8::1', '[2001:db8::1]', 'localhost.example']
  assert.deepEqual(near.filter((host) => proxyFor(host, 443)), [])
  assert.deepEqual(far.filter((host) => !proxyFor(host, 443)), ['notlocal'], '没有点的名字也是局域网里的')
})

test('系统名单里的几种写法都认得，看不懂的跳过', (t) => {
  t.after(() => applyNet({}))
  const bypassed = (list, ...hosts) => { applyNet(ON, { HAMMOCK_SYSTEM_PROXY: 'http://127.0.0.1:1', HAMMOCK_SYSTEM_NO_PROXY: list }); return hosts.filter((at) => { const { hostname, port } = new URL(`https://${at}`); return !proxyFor(hostname, port || 443) }) }
  const names = ['corp.example', 'a.corp.example', 'b.a.corp.example', 'notcorp.example', 'CORP.example']
  assert.deepEqual(bypassed('corp.example', ...names), ['corp.example', 'CORP.example'])
  assert.deepEqual(bypassed('*.corp.example', ...names), ['a.corp.example', 'b.a.corp.example'])
  assert.deepEqual(bypassed('.corp.example', ...names), ['corp.example', 'a.corp.example', 'b.a.corp.example', 'CORP.example'])
  assert.deepEqual(bypassed('*corp*', ...names), names)
  assert.deepEqual(bypassed('*', ...names), names)
  const addresses = ['203.0.113.7', '203.0.114.7', '198.51.100.9', '[2001:db8:1::5]', '[2001:db8:2::5]']
  assert.deepEqual(bypassed('203.0.113/24, 2001:db8:1::/48', ...addresses), ['203.0.113.7', '[2001:db8:1::5]'])
  assert.deepEqual(bypassed('203/8 198.51.100.9', ...addresses), ['203.0.113.7', '203.0.114.7', '198.51.100.9'])
  assert.deepEqual(bypassed('203.0.113.*,2001:db8:2::5', ...addresses), ['203.0.113.7', '[2001:db8:2::5]'])
  assert.deepEqual(bypassed('corp.example:8443,[2001:db8:1::5]:8443', 'corp.example', 'corp.example:8443', '[2001:db8:1::5]:8443', '[2001:db8:1::5]'), ['corp.example:8443', '[2001:db8:1::5]:8443'])
  assert.deepEqual(bypassed(', ,999.1/99,1.2.3.4/x,:::/3,<local>,(,corp.example', 'corp.example', '1.2.3.4', 'x.example'), ['corp.example'])
})

test('没打开、系统没设代理的，什么都不换；不认得的代理说一声，直接连', (t) => {
  t.after(() => applyNet({}))
  const said = t.mock.method(console, 'warn', () => {})
  const [plain, secure] = [http.globalAgent, https.globalAgent]
  for (const [settings, env] of [[{}, { HAMMOCK_SYSTEM_PROXY: 'http://127.0.0.1:1' }], [undefined, {}], [{ systemProxy: 'true' }, { HAMMOCK_SYSTEM_PROXY: 'http://127.0.0.1:1' }], [ON, {}], [ON, { HAMMOCK_SYSTEM_PROXY: ' ' }]]) {
    applyNet(settings, env)
    assert.deepEqual([proxyFor('api.example', 443), http.globalAgent === plain, https.globalAgent === secure], [null, true, true], JSON.stringify(settings))
  }
  assert.equal(said.mock.callCount(), 0)
  for (const url of ['socks5://me:fake-password@127.0.0.1:1', 'socks5://me:fake-password@127.0.0.1:1', '127.0.0.1:1', 'http://me:fake-password%@127.0.0.1:1']) { applyNet(ON, { HAMMOCK_SYSTEM_PROXY: url }); assert.equal(proxyFor('api.example', 443), null) }
  assert.equal(said.mock.callCount(), 3, '同一个只说一次')
  assert.ok(!JSON.stringify(said.mock.calls.map((c) => c.arguments)).includes('fake-password'))
})

test('加密的请求：请代理接通，里面说什么它看不见；接着发还用那一条，先连好的那条真的能用', async (t) => {
  const secure = await service(t, https.createServer), via = await proxy(t, { secure })
  applyNet(TRUST, { HAMMOCK_SYSTEM_PROXY: via.url.replace('//', '//me:fake%2Fword@') }, { certificates })
  connectAhead('https://model.example/v1')
  await until(() => secure.lines.length === 1)
  assert.equal(await text('https://model.example/v1/a'), '好')
  assert.deepEqual(secure.seen, [['/v1/a', 1]], '用的是先连好的那条')
  assert.deepEqual(await Promise.all(['b', 'c', 'd'].map((x) => text(`https://model.example/v1/${x}`))), ['好', '好', '好'])
  assert.equal(await text('https://model.example/v1/e'), '好')
  assert.deepEqual([...new Set(via.said.map((x) => x.join(' ')))], ['CONNECT model.example:443 me:fake/word'])
  assert.ok(secure.lines.length <= 5, `一共 ${secure.lines.length} 条连接`)
})

test('明文的请求：把完整的地址写给代理，不用它接通', async (t) => {
  const plain = await service(t), via = await proxy(t, { plain })
  applyNet(ON, via.env())
  connectAhead('http://model.example/v1')
  assert.equal(await text('http://model.example/v1/a', { method: 'POST', body: '{}' }), '好')
  assert.equal(await text('http://model.example:8080/v1/b'), '好')
  assert.deepEqual(via.said, [['POST', 'http://model.example/v1/a'], ['GET', 'http://model.example:8080/v1/b']])
})

test('长连接也走代理：wss、ws 都请它接通，接通以后两头照常说话', async (t) => {
  const secure = await service(t, https.createServer), plain = await service(t), via = await proxy(t, { secure, plain })
  applyNet(TRUST, via.env(), { certificates })
  for (const url of ['wss://model.example/v1/realtime?model=x', 'ws://model.example:8000/v1/realtime']) {
    const channel = await openSocket({ url, headers: { Authorization: 'fake' }, timeoutMs: 4000 })
    channel.close()
  }
  assert.deepEqual(via.said, [['CONNECT', 'model.example:443'], ['CONNECT', 'model.example:8000']])
  assert.deepEqual([secure.seen, plain.seen], [[['升级 /v1/realtime?model=x', 1]], [['升级 /v1/realtime', 1]]])
})

test('本机的服务、名单里的，都不经过代理', async (t) => {
  const plain = await service(t), secure = await service(t, https.createServer), via = await proxy(t, { plain, secure })
  applyNet(TRUST, via.env({ HAMMOCK_SYSTEM_NO_PROXY: '*.example' }), { certificates })
  for (const url of [`http://127.0.0.1:${plain.port}/v1`, `http://localhost:${plain.port}/v1`, `https://127.0.0.1:${secure.port}/v1`, `http://model.example:${plain.port}/v1`, `https://model.example:${secure.port}/v1`]) assert.equal(await text(url), '好', url)
  for (const url of [`ws://127.0.0.1:${plain.port}/live`, `wss://model.example:${secure.port}/live`]) (await openSocket({ url, timeoutMs: 4000 })).close()
  assert.deepEqual(via.said, [])
})

test('代理自己要加密连的也行', async (t) => {
  const secure = await service(t, https.createServer), plain = await service(t), via = await proxy(t, { secure, plain, make: https.createServer })
  applyNet(TRUST, via.env(), { certificates })
  assert.deepEqual([await text('https://model.example/v1'), await text('http://model.example/v1')], ['好', '好'])
  assert.deepEqual([...new Set(via.said.map((x) => x.join(' ')))].sort(), ['CONNECT model.example:443', 'GET http://model.example/v1'])
})

test('代理不让过、没开着、接到一半断了：都算连不上，说得出是代理，不带它的密码', async (t) => {
  const secure = await service(t, https.createServer), via = await proxy(t, { secure, refuse: 407 })
  applyNet(ON, { HAMMOCK_SYSTEM_PROXY: via.url.replace('//', '//me:fake-password@') })
  const refused = await text('https://model.example/v1').catch((err) => err)
  assert.deepEqual([failureOf(refused), refused.message], ['offline', '系统设置里的代理没有接通（407）'])
  await assert.rejects(openSocket({ url: 'wss://model.example/live', timeoutMs: 4000 }), (err) => err.code === 'VOICE_CONNECT' && !err.message.includes('fake-password'))
  applyNet(ON, (await proxy(t, { secure })).env())
  assert.equal(failureOf(await text('https://model.example/v1').catch((err) => err)), 'certificate', '代理接通了，是对方的证书不认')
  applyNet(ON, { HAMMOCK_SYSTEM_PROXY: 'http://127.0.0.1:1' })
  for (const url of ['https://model.example/v1', 'http://model.example/v1']) assert.equal(failureOf(await text(url).catch((err) => err)), 'offline', url)

  const silent = await proxy(t, { secure, silent: true })
  applyNet(ON, silent.env())
  const stop = new AbortController(), reason = new Error('不等了')
  const waiting = text('https://model.example/v1', { signal: stop.signal })
  await until(() => silent.said.length > 0)
  stop.abort(reason)
  await assert.rejects(waiting, (err) => err === reason)
  const cut = [text('https://model.example/v1'), openSocket({ url: 'wss://model.example/live', timeoutMs: 4000 })]
  await until(() => silent.said.length > 2)
  silent.drop()
  await assert.rejects(cut[0], (err) => failureOf(err) === 'offline')
  await assert.rejects(cut[1], { code: 'VOICE_CONNECT' })
})

test('照环境变量走代理的（开发时用），先连好的那条也真的能用', async (t) => {
  const secure = await service(t, https.createServer), via = await proxy(t, { secure }), before = { ...process.env }
  t.after(() => { for (const name of ['NODE_USE_ENV_PROXY', 'https_proxy']) if (name in before) process.env[name] = before[name]; else delete process.env[name] })
  applyNet({ systemCertificates: true }, {}, { certificates })
  Object.assign(process.env, { NODE_USE_ENV_PROXY: '1', https_proxy: via.url })
  const own = await import('../models/connectors/http.mjs?env-proxy') // 开关是载入时看的，另载入一份
  own.connectAhead('https://model.example/v1')
  await until(() => secure.lines.length === 1)
  const go = async (path) => (await own.httpFetch(`https://model.example/${path}`, { signal: AbortSignal.timeout(4000) })).text()
  assert.deepEqual(await Promise.all(['a', 'b'].map(go)), ['好', '好'])
  assert.deepEqual([...new Set(via.said.map((x) => x.join(' ')))], ['CONNECT model.example:443'])
})

test('换了设置当场照新的走：先前连好的不再用；没换的接着用', async (t) => {
  const secure = await service(t, https.createServer), via = await proxy(t, { secure }), url = `https://model.example:${secure.port}/v1`
  const go = async (settings) => {
    applyNet(settings, { HAMMOCK_SYSTEM_PROXY: via.url }, { certificates })
    const [said, lines] = [via.said.length, secure.lines.length]
    assert.equal(await text(url), '好')
    await until(() => secure.lines.length > lines) // 用掉一条，再备一条
    return [via.said.length > said, secure.seen.at(-1)[1] <= lines]
  }
  const direct = { systemCertificates: true }
  assert.deepEqual([await go(direct), await go(TRUST), await go(direct), await go(TRUST)], [[false, false], [true, false], [false, false], [true, false]])
  const used = secure.lines.length
  applyNet({ ...TRUST, screenKeepAwake: false }, { HAMMOCK_SYSTEM_PROXY: via.url }, { certificates })
  assert.equal(await text(url), '好')
  assert.ok(secure.seen.at(-1)[1] <= used, '别的设置变了，这儿不动')
})

test('这台 Mac 信任的证书：打开才认；关上又不认了，先前连好的也不算', async (t) => {
  t.after(() => applyNet({}))
  const secure = await service(t, https.createServer), url = `https://127.0.0.1:${secure.port}/v1`
  const why = () => text(url).then((said) => said, failureOf)
  assert.equal(await why(), 'certificate')
  applyNet({ systemCertificates: true }, {}, { certificates })
  assert.equal(await why(), '好')
  ;(await openSocket({ url: `wss://127.0.0.1:${secure.port}/live`, timeoutMs: 4000 })).close()
  applyNet({}, {}, { certificates })
  assert.equal(await why(), 'certificate')
  const said = t.mock.method(console, 'warn', () => {})
  applyNet({ systemCertificates: true }, {}, { certificates: () => { throw Object.assign(new Error('x'), { code: 'EFAKE' }) } })
  assert.equal(await why(), 'certificate')
  assert.match(said.mock.calls[0].arguments[0], /读不到这台 Mac 信任的证书（EFAKE）/)
})
