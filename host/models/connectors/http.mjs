/**
 * 向模型接口发请求。用法和 fetch 一样（url、{ method, headers, body, signal }），返回的是真正的 Response；只走 HTTP/1.1，连接留着反复用。
 *
 * 为什么不用 Node 自带的 fetch：它会协商成 HTTP/2，到一家服务的请求全挤在一条连接上。我们经常掐掉请求（用户又说了一句、换用另一份），
 * 掐的时机不巧，Node 的发送循环就停不下来（Http2Session::SendPendingData）：主线程占满一个核，内存一直涨，定时器全停，整个主机卡死。
 * 2026-12-23 实测（Node 26.13，nghttp2 1.70）：六个进程各发几十次、掐掉一多半，五个卡死；本机自建的服务上，掐掉一个大请求之后，
 * 同一条连接上的下一个请求直接失败。HTTP/1.1 没有这两件事。
 *
 * HTTP/1.1 的代价是掐掉一个请求就得关掉那条连接，再握一次手：DeepSeek 约 50 毫秒，有的反代将近一秒。所以：
 *   - 已经听够了、不再往下读（取消响应体）：后面通常只剩几十个字节，在后台读完，连接留着；DRAIN_MS 之内没读完才关。
 *   - 真的要掐（signal）：马上关，服务那边不再往下写。
 *   - 手边常备一条握好手的空连接：发出一个请求时，要是没有别的空着的，就在后台再连一条。下一个请求（掐了重来、同时再发一份）直接用它。
 *     connectAhead(url) 让调用方在用户刚开口时就先连好。
 *   - 闲着的连接可能刚好被服务那边关掉：在旧连接上还没等到回应就断了的，换一条重发。
 *
 * 走不走系统设置里的代理、认哪些证书，归 host/core/net.mjs 管。
 */
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { perRoute, proxyFor, routed } from '../../core/net.mjs'

/** 不再往下读之后，最多再花这么久在后台读完剩下的，好把连接留下来。 */
const DRAIN_MS = 300
/** 旧连接断了最多换几次。 */
const MAX_RESENDS = 3
const STALE = new Set(['ECONNRESET', 'EPIPE', 'ERR_STREAM_WRITE_AFTER_END'])
// 和 Node 自带的 fetch 一样，只在用户打开这个开关时才走环境变量里的代理
const PROXY = process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy') ? { proxyEnv: process.env } : {}

const pooled = (Base) => class extends Base {
  /** 名字 → 握好手（或者正在握手）、还没有人用的那条连接 */
  #spares = new Map()
  #handedOut = new WeakSet()

  constructor(proxy) { super({ keepAlive: true, maxFreeSockets: 4, ...proxy }) }

  /** Node 的连接池没有空着的连接、要新建一条时来问：有备用的就给它。 */
  createConnection(options, callback) {
    const name = this.getName(options)
    const socket = this.#spares.get(name)?.take()
    if (!socket) return super.createConnection(options, callback)
    this.#handedOut.add(socket)
    return socket
  }

  /** 这条连接是不是先前就连好、放了一阵的。 */
  wasSpare(socket) { return this.#handedOut.has(socket) }

  /** 手边没有空着的连接，就在后台连一条。连不上不吭声：真发请求时自然会报。 */
  prepare({ host, port }) {
    const options = { ...this.options, host, port, keepAlive: true, ...(this.protocol === 'https:' ? { servername: isIP(host) ? '' : host } : {}) }
    const name = this.getName(options)
    if (this.freeSockets[name]?.length || this.#spares.has(name)) return
    let socket = null
    const drop = () => { if (this.#spares.get(name) === spare) this.#spares.delete(name) }
    const spare = {
      take: () => {
        if (!socket) return null // 还在请代理接通：留着，接通了给下一个
        drop()
        if (socket.destroyed) return null
        socket.off('error', drop).off('close', drop)
        socket.ref()
        return socket
      },
    }
    this.#spares.set(name, spare)
    const keep = (err, made) => {
      if (socket) return // 连上的时候会再叫一次，不带参数
      if (err || !made) return drop()
      socket = made
      socket.unref() // 备用的连接不该拖着进程不退出
      socket.on('error', drop).on('close', drop)
    }
    try {
      const made = super.createConnection(options, keep)
      // 照环境变量走代理时，当场给的是还没请它接通的那一条，不能用；接通了会叫 keep，那回给的才是
      if (made && (made.encrypted || this.protocol === 'http:')) keep(null, made)
    } catch { drop() }
  }
}

const Secure = pooled(routed(https.Agent)), Plain = pooled(http.Agent)
const agents = perRoute((proxy) => ({
  'https:': new Secure(proxy ? {} : PROXY),
  'http:': new Plain(proxy ? {} : PROXY),
  // 明文的请求不用请代理接通，把完整的地址写给它就行，这件事 Node 会办；有的代理也只肯这样
  viaProxy: proxy && new Plain({ proxyEnv: { http_proxy: proxy.href } }),
}))

const place = (url) => {
  const { protocol, hostname, port } = new URL(url)
  const to = { host: hostname.replace(/^\[|\]$/g, ''), port: Number(port) || (protocol === 'https:' ? 443 : 80) }
  return { agent: protocol === 'http:' && proxyFor(to.host, to.port) ? agents().viaProxy : agents()[protocol], ...to }
}

/** 先把到这个地址的连接连好：马上就要发请求、但还没有内容可发的时候用（用户刚开口）。手边已经有空着的就什么都不做。 */
export function connectAhead(url) {
  try {
    const { agent, ...to } = place(url)
    agent?.prepare(to)
  } catch {}
}

/** 发一个请求。和 fetch 一样：连不上就抛错，任何 HTTP 状态都算有回应；中止时抛 signal.reason。 */
export function httpFetch(url, { method = 'GET', headers = {}, body, signal } = {}) {
  const { agent, ...to } = place(url)
  if (!agent) return Promise.reject(new TypeError(`不认得的协议：${new URL(url).protocol}`))
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    let req = null
    let out = null // 已经有回应时：响应体的写入端
    let over = false
    const finish = () => { over = true; signal?.removeEventListener('abort', onAbort) }
    const fail = (err) => {
      if (over) return
      finish()
      if (out) out.error(err)
      else reject(err)
    }
    const onAbort = () => { fail(signal.reason); req?.destroy() }
    signal?.addEventListener('abort', onAbort, { once: true })

    const answer = (res) => {
      if (over) return res.destroy()
      const stream = new ReadableStream({
        start(controller) {
          out = controller
          res.on('data', (chunk) => { if (!over) controller.enqueue(chunk) })
          res.on('end', () => { if (!over) { finish(); controller.close() } })
          res.on('error', fail)
          res.on('close', () => fail(Object.assign(new Error('连接断了，回应没有收完'), { code: 'ECONNRESET' })))
        },
        cancel() {
          finish()
          const timer = setTimeout(() => res.destroy(), DRAIN_MS)
          timer.unref()
          res.once('close', () => clearTimeout(timer))
        },
      })
      const plain = Object.entries(res.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]))
      resolve(new Response([204, 205, 304].includes(res.statusCode) ? null : stream, { status: res.statusCode, statusText: res.statusMessage, headers: plain }))
    }
    const send = (resends) => {
      let old = false
      req = (agent.protocol === 'https:' ? https : http).request(url, { method, agent, headers: { 'User-Agent': 'node', ...headers } })
      req.on('socket', (socket) => {
        old = req.reusedSocket || agent.wasSpare(socket)
        agent.prepare(to)
      })
      req.on('response', answer)
      req.on('error', (err) => {
        if (!over && !out && old && STALE.has(err.code) && resends < MAX_RESENDS) return send(resends + 1)
        fail(err)
      })
      req.end(body)
    }
    send(0)
  })
}
