/**
 * 会话连接器层的地基测试：base.mjs（事件、错误）、socket.mjs（WebSocket 客户端和帧）、testing/ws-server.mjs、index.mjs（档案、
 * 协议族加载、凭据）。全部在本机，用系统分配的临时端口，不连网，不读用户的真实配置。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  VoiceEmitter, voiceError, FRONT_TOOL_SPECS, frontTools, pcmToBase64, base64ToPcm, pcmMs, pcmBytes, summarizeForDebug,
} from './connectors/base.mjs'
import { openSocket, encodeWsFrame, WsFrameReader, wsAcceptKey, resolveWsUrl, safeUrl } from './connectors/socket.mjs'
import { startWsServer } from './connectors/testing/ws-server.mjs'
import {
  listVoiceProfiles, loadVoiceProfile, loadVoiceProfileRaw, listInvalidVoiceProfiles, loadVoiceConnector, createVoiceSession,
  validateVoiceProfile, resolveVoiceCredentials, VOICE_CONNECTORS,
} from './index.mjs'
import { resolveProvider, knownSecrets } from '../models/providers.mjs'

const cleanups = []
after(async () => {
  for (const fn of cleanups.reverse()) await fn()
})
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-voice-test-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}
async function server(options) {
  const s = await startWsServer(options)
  cleanups.push(() => s.close())
  return s
}
async function until(pred, { timeoutMs = 1500, what = '条件' } = {}) {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒没等到${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ───────────────────────── VoiceEmitter / voiceError ─────────────────────────

test('VoiceEmitter：off 只取消自己那一次；一个监听器抛错不影响别的', () => {
  const errors = []
  const e = new VoiceEmitter({ onListenerError: (err, type) => errors.push([type, err.message]) })
  const got = []
  const fn = (p) => got.push(['a', p.n])
  const off1 = e.on('x', fn)
  e.on('x', fn)
  e.on('x', () => { throw new Error('坏监听器') })
  e.on('x', (p) => got.push(['b', p.n]))
  assert.equal(e.emit('x', { n: 1 }), true)
  assert.deepEqual(got, [['a', 1], ['a', 1], ['b', 1]])
  assert.deepEqual(errors, [['x', '坏监听器']])
  off1()
  e.emit('x', { n: 2 })
  assert.deepEqual(got.slice(3), [['a', 2], ['b', 2]])
  assert.equal(e.emit('nobody', {}), false)
  assert.equal(e.listenerCount('x'), 3)
  assert.throws(() => e.on('x', 'nope'), TypeError)
})

test('voiceError：带 code、额外字段和 cause；aborted 时 name 是 AbortError', () => {
  const cause = new Error('底层')
  const err = voiceError('VOICE_AUTH', '密钥被拒绝', { status: 401, cause })
  assert.equal(err.code, 'VOICE_AUTH')
  assert.equal(err.status, 401)
  assert.equal(err.cause, cause)
  assert.equal(err.name, 'VoiceError')
  assert.equal(voiceError('VOICE_CONNECT', 'x', { aborted: true }).name, 'AbortError')
})

// ───────────────────────── 三个函数 ─────────────────────────

test('FRONT_TOOL_SPECS：交事情、停、聊完了三个，说明中英文各一句', () => {
  assert.deepEqual(FRONT_TOOL_SPECS.map((t) => t.name), ['delegate', 'stop', 'end_conversation'])
  for (const t of FRONT_TOOL_SPECS) {
    assert.match(t.description, /[A-Za-z]{3}/, `${t.name} 要有英文说明`)
    assert.match(t.description, /[\u4e00-\u9fa5]/, `${t.name} 要有中文说明`)
    assert.equal(t.parameters.type, 'object')
  }
  const d = FRONT_TOOL_SPECS[0]
  assert.match(d.description, /屏幕/)
  assert.match(d.description, /完整的一句话/)
  assert.deepEqual(d.parameters.required, ['request'])
  assert.deepEqual(d.parameters.properties.mode.enum, ['act', 'guide'])
  assert.equal(d.parameters.properties.request.type, 'string')
})

test('frontTools：按厂商改名，来回对得上；改名后重名报错', () => {
  const t = frontTools({ delegate: 'hand_over' })
  assert.deepEqual(t.specs.map((x) => x.name), ['hand_over', 'stop', 'end_conversation'])
  assert.equal(t.fromWire('hand_over'), 'delegate')
  assert.equal(t.fromWire('delegate'), null)
  assert.equal(t.toWire('delegate'), 'hand_over')
  assert.equal(t.fromWire('stop'), 'stop')
  t.specs[0].parameters.properties.request.type = 'number'
  assert.equal(FRONT_TOOL_SPECS[0].parameters.properties.request.type, 'string', 'specs 是复制品，改了不影响原件')
  assert.throws(() => frontTools({ delegate: 'stop' }), (e) => e.code === 'VOICE_CONFIG')
})

test('PCM 和 base64 互转；字节数和毫秒互算', () => {
  const pcm = Buffer.from([1, 2, 3, 4, 250, 251])
  assert.deepEqual(base64ToPcm(pcmToBase64(pcm)), pcm)
  assert.equal(pcmToBase64(new Uint8Array([1, 2])), 'AQI=')
  assert.equal(pcmMs(960, 24000), 20)
  assert.equal(pcmMs(640, 16000), 20)
  assert.equal(pcmBytes(20, 24000), 960)
})

// ───────────────────────── RFC 6455 帧 ─────────────────────────

test('帧编码对上 RFC 6455 第 5.7 节的样例', () => {
  const hello = Buffer.from('Hello')
  assert.deepEqual(encodeWsFrame(1, hello), Buffer.from([0x81, 0x05, 0x48, 0x65, 0x6c, 0x6c, 0x6f]))
  assert.deepEqual(
    encodeWsFrame(1, hello, { mask: true, maskKey: Buffer.from([0x37, 0xfa, 0x21, 0x3d]) }),
    Buffer.from([0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58]),
  )
  assert.deepEqual(encodeWsFrame(1, Buffer.from('Hel'), { fin: false }), Buffer.from([0x01, 0x03, 0x48, 0x65, 0x6c]))
  assert.deepEqual(encodeWsFrame(0, Buffer.from('lo')), Buffer.from([0x80, 0x02, 0x6c, 0x6f]))
  assert.deepEqual(encodeWsFrame(9, hello).subarray(0, 2), Buffer.from([0x89, 0x05]))
  assert.deepEqual(encodeWsFrame(2, Buffer.alloc(256)).subarray(0, 4), Buffer.from([0x82, 0x7e, 0x01, 0x00]))
  assert.deepEqual(encodeWsFrame(2, Buffer.alloc(65536)).subarray(0, 10), Buffer.from([0x82, 0x7f, 0, 0, 0, 0, 0, 1, 0, 0]))
  assert.equal(wsAcceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=', 'RFC 第 1.3 节的样例')
})

test('帧解析：逐字节喂也能拼出完整的帧；掩码、长度、控制帧的检查', () => {
  const server = new WsFrameReader({ expectMasked: true })
  const masked = Buffer.from([0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58])
  const frames = []
  for (const b of masked) frames.push(...server.push(Buffer.from([b])))
  assert.equal(frames.length, 1)
  assert.equal(frames[0].payload.toString(), 'Hello')
  const client = new WsFrameReader({ expectMasked: false })
  const big = encodeWsFrame(2, Buffer.alloc(70000, 7))
  const got = [...client.push(big.subarray(0, 5)), ...client.push(big.subarray(5, 9)), ...client.push(big.subarray(9))]
  assert.equal(got[0].payload.length, 70000)
  assert.throws(() => new WsFrameReader({ expectMasked: false }).push(masked), (e) => e.closeCode === 1002, '服务器发来的帧不能带掩码')
  assert.throws(() => new WsFrameReader({ expectMasked: true }).push(Buffer.from([0x81, 0x05, 0x48, 0x65, 0x6c, 0x6c, 0x6f])), (e) => e.closeCode === 1002)
  assert.throws(() => new WsFrameReader().push(Buffer.from([0x09, 0x00])), (e) => e.closeCode === 1002, '控制帧不能分片')
  assert.throws(() => new WsFrameReader().push(Buffer.from([0xc1, 0x00])), (e) => e.closeCode === 1002, '保留位')
  assert.throws(() => new WsFrameReader({ maxPayload: 10 }).push(Buffer.from([0x82, 0x0b])), (e) => e.closeCode === 1009)
})

// ───────────────────────── 客户端 ⇄ 测试服务器 ─────────────────────────

test('openSocket ⇄ ws-server：请求头、路径和查询串，JSON、二进制、分片、ping/pong、关闭', async () => {
  const srv = await server({
    onConnection(conn) {
      conn.sendJson({ type: 'hello' }) // 连上就发：客户端稍后才注册 onJson，也不能丢
      conn.onJson((m) => {
        if (m.type === 'echo') conn.sendJson({ type: 'echoed', text: m.text })
        if (m.type === 'frag') conn.sendJson({ type: 'fragmented', text: '分片'.repeat(500) }, { fragments: 7 })
        if (m.type === 'bye') conn.close(4000, '再见')
      })
      conn.onBinary((b) => conn.sendBinary(Buffer.concat([b, b]), { fragments: 3 }))
    },
  })
  const sock = await openSocket({ url: `${srv.url}/v1/realtime?model=m-1&x=2`, headers: { Authorization: 'Bearer test-abcdefgh', 'X-Extra': 'yes' }, protocols: ['realtime'] })
  const { conn, request } = await srv.nextConnection()
  assert.equal(request.path, '/v1/realtime')
  assert.deepEqual(request.query, { model: 'm-1', x: '2' })
  assert.equal(request.headers.authorization, 'Bearer test-abcdefgh')
  assert.equal(request.headers['x-extra'], 'yes')
  assert.deepEqual(request.protocols, ['realtime'])
  assert.equal(sock.protocol, 'realtime')
  await sleep(30)
  const got = []
  const bins = []
  sock.onJson((m) => got.push(m))
  sock.onBinary((b) => bins.push(b))
  await until(() => got.length === 1, { what: '连上就发的那条' })
  assert.equal(got[0].type, 'hello')
  sock.sendJson({ type: 'echo', text: '你好 world' })
  sock.sendJson({ type: 'frag' })
  sock.sendBinary(Buffer.alloc(70000, 3))
  await until(() => got.length === 3 && bins.length === 1, { what: '回显、分片和二进制' })
  assert.equal(got[1].text, '你好 world')
  assert.equal(got[2].text, '分片'.repeat(500))
  assert.equal(bins[0].length, 140000)
  assert.equal((await conn.waitJson('echo')).text, '你好 world')
  assert.equal(conn.receivedBinary[0].length, 70000)
  const pong = await conn.ping(Buffer.from('ka'))
  assert.equal(pong.toString(), 'ka')
  const closes = []
  sock.onClose((c) => closes.push(c))
  sock.sendJson({ type: 'bye' })
  await until(() => closes.length === 1, { what: '服务器关闭' })
  assert.deepEqual(closes[0], { code: 4000, reason: '再见', wasClean: true })
  assert.equal(sock.open, false)
  // 关闭以后才注册的 onClose 也会收到一次
  const late = []
  sock.onClose((c) => late.push(c))
  await until(() => late.length === 1)
})

test('客户端主动关闭和对方直接断线', async () => {
  const srv = await server({})
  const a = await openSocket({ url: srv.url })
  const { conn } = await srv.nextConnection()
  const info = await a.close(1000, 'done')
  assert.equal(info.code, 1000)
  const seen = await conn.waitClose()
  assert.equal(seen.code, 1000)
  assert.equal(seen.reason, 'done')
  const b = await openSocket({ url: srv.url })
  const second = await srv.nextConnection()
  const closes = []
  b.onClose((c) => closes.push(c))
  second.conn.terminate()
  await until(() => closes.length === 1)
  assert.equal(closes[0].code, 1006)
  assert.equal(closes[0].wasClean, false)
})

test('服务器发来的文本不是 JSON：onError 收到 VOICE_PROTOCOL，连接不断', async () => {
  const srv = await server({ onConnection(conn) { conn.sendText('not json at all'); conn.sendJson({ ok: true }) } })
  const sock = await openSocket({ url: srv.url })
  const errors = []
  const got = []
  sock.onError((e) => errors.push(e))
  sock.onJson((m) => got.push(m))
  await until(() => got.length === 1 && errors.length === 1)
  assert.equal(errors[0].code, 'VOICE_PROTOCOL')
  assert.equal(sock.open, true)
  await sock.close()
})

test('Node 自带的 WebSocket（另一份独立实现）连测试服务器：请求头、分片、关闭都对', async () => {
  const srv = await server({
    onConnection(conn) {
      conn.onJson((m) => conn.sendJson({ type: 'back', n: m.n, pad: 'x'.repeat(3000) }, { fragments: 4 }))
    },
  })
  const sock = await openSocket({ url: `${srv.url}/p?q=1`, WebSocketImpl: WebSocket, headers: { Authorization: 'Bearer native-123456' } })
  const { request } = await srv.nextConnection()
  assert.equal(request.headers.authorization, 'Bearer native-123456', '实测：Node 自带的 WebSocket 能用 { headers } 带请求头')
  const got = []
  sock.onJson((m) => got.push(m))
  sock.sendJson({ n: 7 })
  await until(() => got.length === 1)
  assert.equal(got[0].n, 7)
  assert.equal(got[0].pad.length, 3000)
  const info = await sock.close(1000, 'bye')
  assert.equal(info.code, 1000)
})

// ───────────────────────── 握手失败 ─────────────────────────

test('握手被拒：401/403 是 VOICE_AUTH，404/429/500 是 VOICE_CONNECT；信息里的密钥被清洗', async () => {
  const srv = await server({
    handshake(req) {
      const status = Number(req.query.status)
      return { reject: status, body: { error: { message: `Incorrect API key provided: ${(req.headers.authorization || '').slice(7)}` } } }
    },
  })
  const key = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX'
  const tryStatus = (status) => openSocket({ url: `${srv.url}/x?status=${status}&api_key=${key}`, headers: { Authorization: `Bearer ${key}` } })
  for (const [status, code] of [[401, 'VOICE_AUTH'], [403, 'VOICE_AUTH'], [404, 'VOICE_CONNECT'], [429, 'VOICE_CONNECT'], [500, 'VOICE_CONNECT']]) {
    await assert.rejects(tryStatus(status), (err) => {
      assert.equal(err.code, code, `HTTP ${status}`)
      assert.equal(err.status, status)
      assert.ok(!err.message.includes(key), `HTTP ${status} 的报错里不能有密钥：${err.message}`)
      assert.match(err.message, new RegExp(String(status)))
      return true
    })
  }
  await assert.rejects(tryStatus(429), (err) => err.retryable === true)
  await assert.rejects(tryStatus(404), (err) => /地址不对|模型/.test(err.message))
})

test('网络错误、超时、取消、地址不对', async () => {
  // 拿一个空闲端口再关掉：连上去会被拒绝
  const probe = net.createServer()
  await new Promise((r) => probe.listen(0, '127.0.0.1', r))
  const port = probe.address().port
  await new Promise((r) => probe.close(r))
  await assert.rejects(openSocket({ url: `ws://127.0.0.1:${port}/` }), (err) => err.code === 'VOICE_CONNECT' && err.netCode === 'ECONNREFUSED' && /连接被拒绝/.test(err.message))
  // 只接受 TCP、从不回握手：超时
  const silent = net.createServer(() => {})
  const sockets = new Set()
  silent.on('connection', (s) => { sockets.add(s); s.on('error', () => {}) })
  await new Promise((r) => silent.listen(0, '127.0.0.1', r))
  cleanups.push(() => { for (const s of sockets) s.destroy(); return new Promise((r) => silent.close(r)) })
  const silentUrl = `ws://127.0.0.1:${silent.address().port}/`
  await assert.rejects(openSocket({ url: silentUrl, timeoutMs: 80 }), (err) => err.code === 'VOICE_CONNECT' && /超时/.test(err.message))
  const ac = new AbortController()
  const p = openSocket({ url: silentUrl, signal: ac.signal, timeoutMs: 2000 })
  setTimeout(() => ac.abort(), 20)
  await assert.rejects(p, (err) => err.aborted === true && err.name === 'AbortError')
  await assert.rejects(openSocket({ url: 'not a url' }), (err) => err.code === 'VOICE_CONFIG')
  await assert.rejects(openSocket({ url: 'ftp://example.com/' }), (err) => err.code === 'VOICE_CONFIG')
})

test('safeUrl 和 resolveWsUrl', () => {
  assert.equal(safeUrl('wss://h.example/ws?key=AIzaSECRET123&model=m'), 'wss://h.example/ws?key=«redacted»&model=m')
  assert.equal(resolveWsUrl({ baseUrl: 'https://api.openai.com/v1', query: { model: 'gpt-realtime-2.1' } }), 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1')
  assert.equal(
    resolveWsUrl({ baseUrl: 'https://llm-abc.cn-beijing.maas.aliyuncs.com', endpoint: '/api-ws/v1/realtime', query: { model: 'q' } }),
    'wss://llm-abc.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=q',
  )
  assert.equal(resolveWsUrl({ endpoint: 'wss://openspeech.bytedance.com/api/v3/realtime', baseUrl: 'https://ignored' }), 'wss://openspeech.bytedance.com/api/v3/realtime')
  assert.equal(resolveWsUrl({ override: 'ws://127.0.0.1:9/x?model=keep', endpoint: 'wss://e', query: { model: 'other' } }), 'ws://127.0.0.1:9/x?model=keep')
  assert.equal(resolveWsUrl({ baseUrl: 'http://127.0.0.1:8080/v1' }), 'ws://127.0.0.1:8080/v1/realtime')
  assert.throws(() => resolveWsUrl({}), (e) => e.code === 'VOICE_CONFIG')
  const s = summarizeForDebug({ type: 'x', audio: 'A'.repeat(400), text: '短' })
  assert.equal(s.audio, '<base64 300 bytes>')
  assert.equal(s.text, '短')
})

// ───────────────────────── 档案 ─────────────────────────

const GOOD = {
  id: 'v-good', label: '好档案', vendor: 'openai', provider: 'openai', connector: 'openai-realtime', model: 'm',
  audio: { inputRate: 24000, outputRate: 24000 },
  capabilities: { fullDuplex: false, delegation: 'tool', truncate: true, serverAec: false, verbatim: false, vision: 'none', _why: '依据' },
  dispatch: 'transcript',
  session: { voice: 'marin', language: 'zh', quirks: { _note: '剥掉', autoResponseMs: 100 } },
  tier: 'untested',
  _evidence: { docs: 'https://example.com' },
  extraField: '不在约定里',
}

test('档案：剥掉下划线字段（含嵌套）和约定外的字段，保留 dispatch、verbatim、vision；按 id 排序', async () => {
  const dir = await tempDir()
  await writeFile(join(dir, 'b.json'), JSON.stringify(GOOD))
  await writeFile(join(dir, 'a.json'), JSON.stringify({ ...GOOD, id: 'v-alpha', dispatch: undefined }))
  const list = await listVoiceProfiles({ dir })
  assert.deepEqual(list.map((p) => p.id), ['v-alpha', 'v-good'])
  const p = await loadVoiceProfile('v-good', { dir })
  assert.equal(p._evidence, undefined)
  assert.equal(p.extraField, undefined)
  assert.equal(p.capabilities._why, undefined)
  assert.equal(p.session.quirks._note, undefined)
  assert.equal(p.session.quirks.autoResponseMs, 100)
  assert.equal(p.dispatch, 'transcript')
  assert.equal(p.capabilities.verbatim, false)
  assert.equal(p.capabilities.vision, 'none')
  const raw = await loadVoiceProfileRaw('v-good', { dir })
  assert.equal(raw._evidence.docs, 'https://example.com')
})

test('档案目录宽容：坏档案只跳过并警告；请求到坏档案时才报 VOICE_CONFIG', async () => {
  const dir = await tempDir()
  await writeFile(join(dir, 'good.json'), JSON.stringify(GOOD))
  await writeFile(join(dir, 'half.json'), '{"id": "v-half", ')
  await writeFile(join(dir, 'bad-rate.json'), JSON.stringify({ ...GOOD, id: 'v-rate', audio: { inputRate: 44100, outputRate: 24000 } }))
  await writeFile(join(dir, 'zz-dup.json'), JSON.stringify(GOOD))
  const warnings = []
  const list = await listVoiceProfiles({ dir, onWarning: (m) => warnings.push(m) })
  assert.deepEqual(list.map((p) => p.id), ['v-good'])
  assert.equal(warnings.length, 3)
  assert.ok(warnings.some((w) => /half\.json/.test(w) && /JSON/.test(w)))
  assert.ok(warnings.some((w) => /inputRate/.test(w)))
  assert.ok(warnings.some((w) => /重复/.test(w)))
  await assert.rejects(loadVoiceProfile('v-rate', { dir, onWarning: () => {} }), (e) => e.code === 'VOICE_CONFIG' && /不能用/.test(e.message) && /inputRate/.test(e.message))
  await assert.rejects(loadVoiceProfile('half', { dir, onWarning: () => {} }), (e) => e.code === 'VOICE_CONFIG' && /不能用/.test(e.message))
  await assert.rejects(loadVoiceProfile('nope', { dir, onWarning: () => {} }), (e) => e.code === 'VOICE_CONFIG' && /已有：v-good/.test(e.message))
  const invalid = await listInvalidVoiceProfiles({ dir })
  assert.deepEqual(invalid.map((x) => x.file).sort(), ['bad-rate.json', 'half.json', 'zz-dup.json'])
  assert.deepEqual(await listVoiceProfiles({ dir: join(dir, 'missing') }), [], '目录不存在时是空的')
})

test('档案校验：各个字段', () => {
  const ok = structuredClone(GOOD)
  validateVoiceProfile(ok, 'x')
  const bad = (patch, re) => assert.throws(() => validateVoiceProfile({ ...structuredClone(GOOD), ...patch }, 'x'), (e) => e.code === 'VOICE_CONFIG' && re.test(e.message))
  bad({ connector: 'nope' }, /connector/)
  bad({ tier: 'runs-ish' }, /tier/)
  bad({ dispatch: 'early' }, /dispatch/)
  bad({ capabilities: { ...GOOD.capabilities, delegation: 'x' } }, /delegation/)
  bad({ capabilities: { ...GOOD.capabilities, truncate: 'yes' } }, /truncate/)
  bad({ capabilities: { ...GOOD.capabilities, verbatim: 'yes' } }, /verbatim/)
  bad({ capabilities: { ...GOOD.capabilities, vision: 'video' } }, /vision/)
  bad({ capabilities: { ...GOOD.capabilities, textOnly: 'yes' } }, /textOnly/)
  bad({ capabilities: { ...GOOD.capabilities, rephrases: 'no' } }, /rephrases/)
  bad({ session: [] }, /session/)
  bad({ model: '' }, /model/)
  validateVoiceProfile({ ...GOOD, capabilities: { ...GOOD.capabilities, silentNote: true }, session: { ...GOOD.session, handover: 'delegation' } }) // 自己写的档案里多出来的键不看
  assert.ok(VOICE_CONNECTORS.includes('moss-live'))
})

test('仓库里属于 openai-realtime 和 doubao-realtime 的档案都合格、都是 untested、都有依据说明', async () => {
  const list = await listVoiceProfiles({ onWarning: () => {} })
  const mine = list.filter((p) => p.connector === 'openai-realtime' || p.connector === 'doubao-realtime')
  assert.ok(mine.length >= 1)
  const invalid = await listInvalidVoiceProfiles()
  for (const p of mine) {
    assert.equal(p.tier, 'untested', p.id)
    assert.ok(!['proxy-openai', 'proxy-xai'].includes(p.provider), `${p.id} 不能指向反代（反代不支持实时接口）`)
    const raw = await loadVoiceProfileRaw(p.id)
    assert.ok(raw._evidence && typeof raw._evidence === 'object', `${p.id} 要有 _evidence`)
    assert.ok(Object.values(raw._evidence).some((v) => /https?:\/\//.test(JSON.stringify(v))), `${p.id} 的依据要有文档地址`)
    assert.ok(!invalid.some((x) => x.id === p.id))
  }
  assert.deepEqual(invalid.filter((x) => /openai-realtime|doubao/.test(x.message)), [])
})

// ───────────────────────── 协议族加载 ─────────────────────────

test('协议族：文件缺失时报 VOICE_CONFIG 说清缺哪个文件，别的协议族不受影响', async () => {
  const dir = await tempDir()
  await writeFile(join(dir, 'gemini-live.mjs'), 'export const nothing = 1\n')
  await assert.rejects(loadVoiceConnector('doubao-realtime', { dir }), (e) => e.code === 'VOICE_CONFIG' && /doubao-realtime\.mjs/.test(e.message))
  await assert.rejects(loadVoiceConnector('gemini-live', { dir }), (e) => e.code === 'VOICE_CONFIG' && /connect/.test(e.message))
  await assert.rejects(loadVoiceConnector('../evil'), (e) => e.code === 'VOICE_CONFIG')
  const real = await loadVoiceConnector('openai-realtime')
  assert.equal(typeof real.connect, 'function')
})

test('createVoiceSession：把档案、凭据、说明、语言、音色、WebSocket、地址和旁路交给连接器', async () => {
  const dir = await tempDir()
  await writeFile(join(dir, 'openai-realtime.mjs'), 'export async function connect(args) { globalThis.__voiceStubArgs = args; return { stub: true } }\n')
  const FakeWS = class {}
  const debug = () => {}
  const video = { fps: 2, maxLongSide: 1280, bitrateKbps: 800, keyframeIntervalMs: 2000 }
  const session = await createVoiceSession('v-good', {
    profile: GOOD, connectorsDir: dir, credentials: { apiKey: 'sk-cred-123456789', baseUrl: 'https://b.example/v1' },
    instructions: '说明', WebSocket: FakeWS, url: 'ws://127.0.0.1:1/x', debug, video, textOnly: true,
  })
  assert.deepEqual(session, { stub: true })
  const args = globalThis.__voiceStubArgs
  delete globalThis.__voiceStubArgs
  assert.equal(args.profile.id, 'v-good')
  assert.equal(args.profile._evidence, undefined)
  assert.equal(args.instructions, '说明')
  assert.equal(args.language, 'zh', '没给 language 时用档案的')
  assert.equal(args.voice, 'marin')
  assert.equal(args.WebSocketImpl, FakeWS)
  assert.equal(args.url, 'ws://127.0.0.1:1/x')
  assert.equal(args.debug, debug)
  assert.equal(args.video, video)
  assert.equal(args.textOnly, true)
  assert.equal(args.credentials.apiKey, 'sk-cred-123456789')
  assert.ok(args.credentials.secrets.includes('sk-cred-123456789'))
})

// ───────────────────────── 凭据 ─────────────────────────

async function emptyEnv() {
  const dir = await tempDir()
  const file = join(dir, 'secrets.env')
  await writeFile(file, '# 空\n')
  await mkdir(join(dir, 'cfg'))
  return { HAMMOCK_SECRETS_FILE: file, HAMMOCK_CONFIG_DIR: join(dir, 'cfg') }
}

test('没配密钥：VOICE_CONFIG，reason 为 no_key，说清要设哪个变量', async () => {
  const env = await emptyEnv()
  await assert.rejects(resolveVoiceCredentials({ id: 'x', provider: 'openai' }, { env }), (e) => e.code === 'VOICE_CONFIG' && e.reason === 'no_key' && /OPENAI_API_KEY/.test(e.message))
  await assert.rejects(resolveVoiceCredentials({ id: 'x', provider: 'volcengine' }, { env }), (e) => e.reason === 'no_key' && /ARK_API_KEY/.test(e.message))
  await assert.rejects(
    resolveVoiceCredentials({ id: 'x', provider: 'dashscope' }, { env: { ...env, DASHSCOPE_API_KEY: 'sk-dash-123456789' } }),
    (e) => e.reason === 'no_key' && /DASHSCOPE_WORKSPACE_ID/.test(e.message) && !e.message.includes('sk-dash'),
  )
  const c = await resolveVoiceCredentials({ id: 'x', provider: 'stepfun' }, { env: { ...env, STEPFUN_API_KEY: 'step-key-123456789' } })
  assert.equal(c.baseUrl, 'https://api.stepfun.com/v1')
  assert.ok(c.secrets.includes('step-key-123456789'))
})

test('新的凭据来源：百炼按业务空间拼地址，MOSS 的地址不带 /v1，密钥都进清洗名单', async () => {
  const env = await emptyEnv()
  const d = await resolveProvider('dashscope', { env: { ...env, DASHSCOPE_API_KEY: 'sk-dash-123456789', DASHSCOPE_WORKSPACE_ID: 'llm-abc123' } })
  assert.equal(d.baseUrl, 'https://llm-abc123.cn-beijing.maas.aliyuncs.com')
  const o = await resolveProvider('dashscope', { env: { ...env, DASHSCOPE_API_KEY: 'sk-dash-123456789', DASHSCOPE_WORKSPACE_ID: 'llm-abc', DASHSCOPE_BASE_URL: 'https://override.example/' } })
  assert.equal(o.baseUrl, 'https://override.example', 'DASHSCOPE_BASE_URL 优先')
  await assert.rejects(resolveProvider('dashscope', { env: { ...env, DASHSCOPE_API_KEY: 'k', DASHSCOPE_WORKSPACE_ID: 'a.b/c' } }), /格式不对/)
  const m = await resolveProvider('moss', { env: { ...env, MOSS_API_KEY: 'moss-key-123456789' } })
  assert.equal(m.baseUrl, 'https://api.mosi.cn')
  const v = await resolveProvider('volcengine', { env: { ...env, ARK_API_KEY: 'ark-key-123456789' } })
  assert.equal(v.keySource, 'env:ARK_API_KEY')
  const secrets = await knownSecrets({ env: { ...env, MOSS_API_KEY: 'moss-key-123456789', STEPFUN_API_KEY: 'step-key-123456789', DASHSCOPE_API_KEY: 'sk-dash-123456789', ARK_API_KEY: 'ark-key-123456789' } })
  for (const k of ['moss-key-123456789', 'step-key-123456789', 'sk-dash-123456789', 'ark-key-123456789']) assert.ok(secrets.includes(k), k)
})
