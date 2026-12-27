/**
 * 测试用的最小 WebSocket 服务器：只用 node:http 的 upgrade 和 RFC 6455 帧（文本、二进制、分片、ping/pong、close、客户端掩码）。
 * 帧的编解码和 ../socket.mjs 的客户端共用一份（那一份另外用 RFC 的样例和 Node 自带的 WebSocket 客户端核对过，见 index.test.mjs）。
 * 只监听 127.0.0.1 的系统分配端口，不碰网络。
 *
 *   const server = await startWsServer({
 *     handshake(request) { return request.headers.authorization === 'Bearer k' ? null : { reject: 401, body: { error: '…' } } },
 *     onConnection(conn, request) { conn.onJson((msg) => conn.sendJson({ type: 'pong' })) },
 *   })
 *   server.url        'ws://127.0.0.1:<port>'
 *   server.port
 *   server.connections   Set<conn>
 *   server.nextConnection({ timeoutMs? })   → Promise<{ conn, request }>   第一个还没被取走的连接
 *   await server.close()                    断开所有连接，关掉服务器
 *
 * request（握手请求）：{ method, path, query, searchParams, headers, protocols, url }
 *   headers 是小写的请求头；query 是查询串的普通对象；protocols 是客户端提供的子协议列表。
 *
 * handshake(request) 可以返回（或 resolve）：
 *   null / undefined                         接受，子协议回客户端提供的第一个
 *   { protocol: 'x' }                        接受，指定子协议
 *   { reject: 401, body?, headers? }         拒绝握手：回这个 HTTP 状态码（body 是对象时按 JSON 发）
 *
 * conn：
 *   sendJson(obj, { fragments? })  sendText(s, { fragments? })  sendBinary(buf, { fragments? })   fragments > 1 时拆成几帧
 *   onJson(fn) onText(fn) onBinary(fn) onClose(fn)   → off      onClose 的参数 { code, reason, wasClean }
 *   received          收到的全部 JSON（按顺序）       receivedBinary   收到的全部二进制
 *   waitJson(pred?, { timeoutMs? })   → Promise<msg>   取第一条还没被取走、满足 pred 的 JSON（早到的也算）
 *   waitClose({ timeoutMs? })         → Promise<{ code, reason, wasClean }>
 *   ping(data?)                       → Promise<Buffer>  等到客户端回 pong
 *   close(code?, reason?)             → Promise         发关闭帧，等客户端回
 *   terminate()                       不握手直接断开（模拟连接意外断开）
 *   request
 */
import http from 'node:http'
import { WsConnection, wsAcceptKey } from '../socket.mjs'

const STATUS_TEXT = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 426: 'Upgrade Required', 429: 'Too Many Requests', 500: 'Internal Server Error', 503: 'Service Unavailable' }

function describeRequest(req) {
  const u = new URL(req.url, 'ws://127.0.0.1')
  const offered = String(req.headers['sec-websocket-protocol'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return {
    method: req.method,
    path: u.pathname,
    query: Object.fromEntries(u.searchParams),
    searchParams: u.searchParams,
    headers: { ...req.headers },
    protocols: offered,
    url: req.url,
  }
}

function writeReject(socket, { reject, body, headers = {} }) {
  const payload = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
  const type = typeof body === 'object' && body !== null ? 'application/json' : 'text/plain; charset=utf-8'
  const lines = [
    `HTTP/1.1 ${reject} ${STATUS_TEXT[reject] || 'Error'}`,
    `Content-Type: ${type}`,
    `Content-Length: ${Buffer.byteLength(payload)}`,
    'Connection: close',
    ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
    '',
    '',
  ]
  socket.end(lines.join('\r\n') + payload)
}

function waiterTimeout(timeoutMs, what, reject) {
  const t = setTimeout(() => reject(new Error(`等了 ${timeoutMs} 毫秒没等到${what}`)), timeoutMs)
  t.unref?.()
  return t
}

function createServerConn(raw, request) {
  const listeners = { json: new Set(), text: new Set(), binary: new Set(), close: new Set() }
  const received = []
  const receivedBinary = []
  const taken = new Set()
  const jsonWaiters = []
  const closeWaiters = []
  const pongWaiters = []
  let closeInfo = null

  const call = (set, v) => {
    for (const fn of [...set]) {
      try { fn(v) } catch (err) { console.error('[ws-server] 监听器出错：', err) }
    }
  }
  const offerToWaiters = (index) => {
    for (let i = 0; i < jsonWaiters.length; i++) {
      const w = jsonWaiters[i]
      if (w.pred(received[index])) {
        jsonWaiters.splice(i, 1)
        taken.add(index)
        clearTimeout(w.timer)
        w.resolve(received[index])
        return
      }
    }
  }

  raw.onMessage = (kind, data) => {
    if (kind === 'binary') {
      receivedBinary.push(data)
      call(listeners.binary, data)
      return
    }
    call(listeners.text, data)
    let obj
    try {
      obj = JSON.parse(data)
    } catch {
      return
    }
    received.push(obj)
    offerToWaiters(received.length - 1)
    call(listeners.json, obj)
  }
  raw.onPong = (buf) => {
    for (const w of pongWaiters.splice(0)) w(buf)
  }
  raw.onClose = (info) => {
    closeInfo = info
    for (const w of closeWaiters.splice(0)) { clearTimeout(w.timer); w.resolve(info) }
    for (const w of jsonWaiters.splice(0)) { clearTimeout(w.timer); w.reject(new Error(`连接已经关闭（${info.code}），没等到想要的消息`)) }
    call(listeners.close, info)
  }
  raw.onError = () => {}

  const sub = (kind) => (fn) => {
    listeners[kind].add(fn)
    if (kind === 'close' && closeInfo) queueMicrotask(() => fn(closeInfo))
    return () => listeners[kind].delete(fn)
  }

  return {
    request,
    received,
    receivedBinary,
    get closed() { return Boolean(closeInfo) },
    get closeInfo() { return closeInfo },
    sendJson(obj, options) { return raw.sendText(JSON.stringify(obj), options) },
    sendText(text, options) { return raw.sendText(text, options) },
    sendBinary(buf, options) { return raw.sendBinary(buf, options) },
    onJson: sub('json'),
    onText: sub('text'),
    onBinary: sub('binary'),
    onClose: sub('close'),
    waitJson(pred = () => true, { timeoutMs = 2000 } = {}) {
      const p = typeof pred === 'string' ? (m) => m?.type === pred : pred
      for (let i = 0; i < received.length; i++) {
        if (!taken.has(i) && p(received[i])) {
          taken.add(i)
          return Promise.resolve(received[i])
        }
      }
      if (closeInfo) return Promise.reject(new Error(`连接已经关闭（${closeInfo.code}），没等到想要的消息`))
      return new Promise((resolve, reject) => {
        const w = { pred: p, resolve, reject, timer: null }
        w.timer = waiterTimeout(timeoutMs, typeof pred === 'string' ? ` ${pred}` : '想要的消息', (err) => {
          const i = jsonWaiters.indexOf(w)
          if (i >= 0) jsonWaiters.splice(i, 1)
          reject(err)
        })
        jsonWaiters.push(w)
      })
    },
    waitClose({ timeoutMs = 2000 } = {}) {
      if (closeInfo) return Promise.resolve(closeInfo)
      return new Promise((resolve, reject) => {
        const w = { resolve, timer: null }
        w.timer = waiterTimeout(timeoutMs, '连接关闭', reject)
        closeWaiters.push(w)
      })
    },
    ping(data = Buffer.from('ping')) {
      return new Promise((resolve) => {
        pongWaiters.push(resolve)
        raw.ping(data)
      })
    },
    close(code = 1000, reason = '') { return raw.close(code, reason) },
    terminate() { raw.terminate() },
  }
}

/**
 * 启动服务器。
 * @param {{ onConnection?: (conn, request) => void, handshake?: (request) => any, host?: string }} [options]
 */
export async function startWsServer({ onConnection, handshake, host = '127.0.0.1' } = {}) {
  const connections = new Set()
  const sockets = new Set()
  const pending = []
  const acceptWaiters = []
  const server = http.createServer((req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('这里只接受 WebSocket')
  })
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => {})
    const request = describeRequest(req)
    let decision = null
    try {
      decision = handshake ? await handshake(request) : null
    } catch (err) {
      decision = { reject: 500, body: String(err?.message || err) }
    }
    if (socket.destroyed) return
    if (decision?.reject) {
      writeReject(socket, decision)
      return
    }
    const key = req.headers['sec-websocket-key']
    if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') {
      writeReject(socket, { reject: 400, body: '不是合规的 WebSocket 握手' })
      return
    }
    const protocol = decision?.protocol ?? request.protocols[0] ?? ''
    const lines = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${wsAcceptKey(key)}`,
      ...(protocol ? [`Sec-WebSocket-Protocol: ${protocol}`] : []),
      '',
      '',
    ]
    socket.write(lines.join('\r\n'))
    const raw = new WsConnection(socket, { role: 'server', head, protocol })
    const conn = createServerConn(raw, request)
    connections.add(conn)
    conn.onClose(() => connections.delete(conn))
    try {
      onConnection?.(conn, request)
    } catch (err) {
      console.error('[ws-server] onConnection 出错：', err)
    }
    raw.start()
    const waiter = acceptWaiters.shift()
    if (waiter) { clearTimeout(waiter.timer); waiter.resolve({ conn, request }) }
    else pending.push({ conn, request })
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, () => { server.off('error', reject); resolve() })
  })
  const { port } = server.address()

  return {
    url: `ws://${host}:${port}`,
    port,
    connections,
    nextConnection({ timeoutMs = 2000 } = {}) {
      if (pending.length) return Promise.resolve(pending.shift())
      return new Promise((resolve, reject) => {
        const w = { resolve, timer: null }
        w.timer = waiterTimeout(timeoutMs, '新的连接', (err) => {
          const i = acceptWaiters.indexOf(w)
          if (i >= 0) acceptWaiters.splice(i, 1)
          reject(err)
        })
        acceptWaiters.push(w)
      })
    },
    async close() {
      for (const c of connections) c.terminate()
      for (const s of sockets) s.destroy()
      await new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
