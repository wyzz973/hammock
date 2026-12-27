/**
 * WebSocket 客户端：各协议族的会话连接器和云端听写都用它连厂商。
 *
 *   openSocket   握手成功之后才返回；握手被拒时分得清 401/403（鉴权）和 404 等（连接）
 *   dialOf       连到哪儿、带什么请求头：档案里写着空格子（./fill.mjs），这里填上密钥和型号
 *
 * 为什么缺省不用 Node 自带的 WebSocket：实测（Node v26.13，2026-12-21）new WebSocket(url, { headers }) 能带上自定义请求头，
 * 但握手被拒时只给一个空的 error 事件和 1006，分不出是密钥错（401）、地址或模型名错（404）还是网络断了，
 * 而用户拿到密钥后第一件事就是要知道错在哪。所以缺省用 node:http / node:https 自己做客户端握手和帧（RFC 6455，
 * 不协商压缩扩展）；帧的编解码和测试用的服务器（testing/ws-server.mjs）共用这一份。
 * 传了 WebSocketImpl（contract 的 WebSocket 选项，测试或特殊环境用）时改用它：new WebSocketImpl(url, { headers, protocols })，
 * 这时握手失败只能报成 VOICE_CONNECT。
 */
import http from 'node:http'
import https from 'node:https'
import { createHash, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { redactSecrets } from '../../models/providers.mjs'
import { codesIn, errorBody, voiceError } from './base.mjs'
import { BEARER, fill, urlOf, valuesOf } from './fill.mjs'

// ───────────────────────── 清洗 ─────────────────────────

const SENSITIVE_PARAM = /key|token|auth|secret|sig|password|credential/i
const SENSITIVE_HEADER = /authorization|api[-_]?key|token|secret|cookie|signature|access[-_]?key/i

/** 给人看的地址：查询串里像密钥的参数值，和 secrets 里列的（用户自己接的，参数叫什么都行），换成 «redacted»。 */
export function safeUrl(url, secrets) {
  try {
    const u = new URL(url)
    for (const [k] of [...u.searchParams]) if (SENSITIVE_PARAM.test(k)) u.searchParams.set(k, '«redacted»')
    u.username = ''
    u.password = ''
    return redactSecrets(decodeURIComponent(u.toString()), secrets)
  } catch {
    return '（地址无法解析）'
  }
}

/** 从请求头、地址和调用方给的列表里收集要清洗的值。 */
function collectSecrets({ url, headers, protocols, secrets }) {
  const out = new Set((secrets || []).filter((s) => typeof s === 'string' && s.length >= 6))
  for (const [k, v] of Object.entries(headers || {})) {
    if (!SENSITIVE_HEADER.test(k) || v == null) continue
    const s = String(v)
    out.add(s)
    const bare = s.replace(/^(Bearer|Basic|Token)\s+/i, '')
    if (bare.length >= 6) out.add(bare)
  }
  try {
    for (const [k, v] of new URL(url).searchParams) if (SENSITIVE_PARAM.test(k) && v.length >= 6) out.add(v)
  } catch {}
  // OpenAI 浏览器式鉴权把密钥放进子协议（openai-insecure-api-key.<key>）
  for (const p of protocols || []) {
    const m = /api-key\.(.+)$/i.exec(p)
    if (m && m[1].length >= 6) out.add(m[1])
  }
  return [...out].sort((a, b) => b.length - a.length)
}

// ───────────────────────── RFC 6455 帧 ─────────────────────────

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

/** Sec-WebSocket-Accept 的算法。 */
export function wsAcceptKey(key) {
  return createHash('sha1').update(String(key) + WS_GUID).digest('base64')
}

const WS_OPCODE = Object.freeze({ continuation: 0, text: 1, binary: 2, close: 8, ping: 9, pong: 10 })

/**
 * 编码一帧。客户端发出的帧必须加掩码（mask: true），服务器发出的不加。
 * @param {number} opcode
 * @param {Buffer} payload
 * @param {{ mask?: boolean, fin?: boolean, maskKey?: Buffer }} [options]   maskKey 只给测试用（固定掩码，对 RFC 的样例）
 */
export function encodeWsFrame(opcode, payload = Buffer.alloc(0), { mask = false, fin = true, maskKey } = {}) {
  const len = payload.length
  const extra = len < 126 ? 0 : len < 65536 ? 2 : 8
  const head = 2 + extra + (mask ? 4 : 0)
  const out = Buffer.allocUnsafe(head + len)
  out[0] = (fin ? 0x80 : 0) | (opcode & 0x0f)
  out[1] = (mask ? 0x80 : 0) | (len < 126 ? len : len < 65536 ? 126 : 127)
  if (extra === 2) out.writeUInt16BE(len, 2)
  else if (extra === 8) out.writeBigUInt64BE(BigInt(len), 2)
  if (mask) {
    const key = maskKey || randomBytes(4)
    key.copy(out, 2 + extra, 0, 4)
    for (let i = 0; i < len; i++) out[head + i] = payload[i] ^ key[i & 3]
  } else {
    payload.copy(out, head)
  }
  return out
}

/** 帧格式错误：closeCode 是应该回给对方的关闭码。 */
class WsFrameError extends Error {
  constructor(message, closeCode) {
    super(message)
    this.closeCode = closeCode
  }
}

/**
 * 增量解析帧。push(chunk) 返回这一块里解析出的完整帧 [{ fin, opcode, payload }]（payload 已去掉掩码）。
 * expectMasked：服务器那边为 true（客户端的帧必须带掩码），客户端那边为 false。格式错误时抛 WsFrameError。
 */
export class WsFrameReader {
  #chunks = []
  #length = 0

  constructor({ expectMasked = false, maxPayload = 32 * 1024 * 1024 } = {}) {
    this.expectMasked = expectMasked
    this.maxPayload = maxPayload
  }

  push(chunk) {
    if (chunk?.length) {
      this.#chunks.push(chunk)
      this.#length += chunk.length
    }
    const frames = []
    while (true) {
      const frame = this.#next()
      if (!frame) break
      frames.push(frame)
    }
    return frames
  }

  #peek(n) {
    if (this.#chunks.length > 1 && this.#chunks[0].length < n) {
      this.#chunks = [Buffer.concat(this.#chunks, this.#length)]
    }
    return this.#chunks[0]
  }

  #take(n) {
    const buf = this.#peek(n)
    const out = buf.subarray(0, n)
    if (buf.length === n) this.#chunks.shift()
    else this.#chunks[0] = buf.subarray(n)
    this.#length -= n
    return out
  }

  #next() {
    if (this.#length < 2) return null
    const b = this.#peek(Math.min(this.#length, 14))
    const fin = (b[0] & 0x80) !== 0
    const rsv = b[0] & 0x70
    const opcode = b[0] & 0x0f
    const masked = (b[1] & 0x80) !== 0
    let len = b[1] & 0x7f
    let offset = 2
    if (rsv) throw new WsFrameError('帧的保留位不为 0（没有协商任何扩展）', 1002)
    if (![0, 1, 2, 8, 9, 10].includes(opcode)) throw new WsFrameError(`未知的帧类型 ${opcode}`, 1002)
    if (masked !== this.expectMasked) {
      throw new WsFrameError(this.expectMasked ? '客户端发来的帧没有掩码' : '服务器发来的帧带了掩码', 1002)
    }
    if (len === 126) {
      if (this.#length < 4) return null
      len = b.readUInt16BE(2)
      offset = 4
    } else if (len === 127) {
      if (this.#length < 10) return null
      const big = b.readBigUInt64BE(2)
      if (big > BigInt(this.maxPayload)) throw new WsFrameError('消息太大', 1009)
      len = Number(big)
      offset = 10
    }
    if (opcode >= 8 && (len > 125 || !fin)) throw new WsFrameError('控制帧不能分片，也不能超过 125 字节', 1002)
    if (len > this.maxPayload) throw new WsFrameError('消息太大', 1009)
    const total = offset + (masked ? 4 : 0) + len
    if (this.#length < total) return null
    const raw = this.#take(total)
    let payload
    if (masked) {
      const key = raw.subarray(offset, offset + 4)
      payload = Buffer.allocUnsafe(len)
      const src = raw.subarray(offset + 4)
      for (let i = 0; i < len; i++) payload[i] = src[i] ^ key[i & 3]
    } else {
      payload = Buffer.from(raw.subarray(offset))
    }
    return { fin, opcode, payload }
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * 一条已经握手的 WebSocket 连接（客户端或服务器那一端都用它）。负责分片重组、ping/pong、关闭握手。
 * 先把回调挂好再调用 start()（握手响应里捎带的数据 head 在 start 时处理）。
 *
 * 回调：onMessage(kind: 'text'|'binary', data: string|Buffer)   onPing(buf)   onPong(buf)
 *       onClose({ code, reason, wasClean })   onError(err)   都可以不挂
 */
export class WsConnection {
  #socket
  #role
  #head
  #reader
  #fragments = null
  #closeSent = false
  #finished = false
  #closeInfo = null
  #closeWaiters = []
  #closeTimer = null

  onMessage = null
  onPing = null
  onPong = null
  onClose = null
  onError = null

  constructor(socket, { role = 'client', head = null, protocol = '', maxMessageBytes = 32 * 1024 * 1024 } = {}) {
    this.#socket = socket
    this.#role = role
    this.#head = head && head.length ? Buffer.from(head) : null
    this.protocol = protocol
    this.maxMessageBytes = maxMessageBytes
    this.#reader = new WsFrameReader({ expectMasked: role === 'server', maxPayload: maxMessageBytes })
  }

  get open() { return !this.#finished && !this.#closeSent }
  get closed() { return this.#finished }

  start() {
    const socket = this.#socket
    socket.setNoDelay?.(true)
    socket.on('data', (chunk) => this.#onData(chunk))
    socket.on('error', (err) => {
      if (!this.#finished) this.onError?.(err)
    })
    socket.on('end', () => {
      // 对方关了写的一端：我们也关
      if (!socket.destroyed) socket.end()
    })
    socket.on('close', () => {
      clearTimeout(this.#closeTimer)
      this.#finish(this.#closeInfo?.code ?? 1006, this.#closeInfo?.reason ?? '', Boolean(this.#closeInfo?.wasClean))
    })
    if (this.#head) {
      const head = this.#head
      this.#head = null
      this.#onData(head)
    }
  }

  #write(opcode, payload, fin = true) {
    if (this.#finished || this.#socket.destroyed || !this.#socket.writable) return false
    this.#socket.write(encodeWsFrame(opcode, payload, { mask: this.#role === 'client', fin }))
    return true
  }

  #sendData(opcode, payload, fragments = 1) {
    if (this.#closeSent || this.#finished) return false
    const n = Math.max(1, Math.min(fragments | 0, payload.length || 1))
    if (n === 1) return this.#write(opcode, payload)
    const size = Math.ceil(payload.length / n)
    for (let i = 0; i < n; i++) {
      const part = payload.subarray(i * size, Math.min(payload.length, (i + 1) * size))
      this.#write(i === 0 ? opcode : WS_OPCODE.continuation, part, i === n - 1)
    }
    return true
  }

  /** 发一条文本消息。fragments 大于 1 时拆成几帧发（测试分片用）。 */
  sendText(text, { fragments = 1 } = {}) {
    return this.#sendData(WS_OPCODE.text, Buffer.from(String(text), 'utf8'), fragments)
  }

  sendBinary(buf, { fragments = 1 } = {}) {
    return this.#sendData(WS_OPCODE.binary, Buffer.isBuffer(buf) ? buf : Buffer.from(buf), fragments)
  }

  ping(data = Buffer.alloc(0)) {
    return this.#write(WS_OPCODE.ping, Buffer.from(data).subarray(0, 125))
  }

  /**
   * 发起关闭握手，等对方回关闭帧（最多 timeoutMs，之后直接断开）。返回 Promise<{ code, reason, wasClean }>。
   */
  close(code = 1000, reason = '', { timeoutMs = 2000 } = {}) {
    if (this.#finished) return Promise.resolve(this.#closeInfo)
    const done = new Promise((resolve) => this.#closeWaiters.push(resolve))
    if (!this.#closeSent) {
      this.#closeSent = true
      const why = Buffer.from(String(reason || ''), 'utf8').subarray(0, 123)
      const payload = Buffer.allocUnsafe(2 + why.length)
      payload.writeUInt16BE(validCloseCode(code) ? code : 1000, 0)
      why.copy(payload, 2)
      this.#write(WS_OPCODE.close, payload)
      this.#closeTimer = setTimeout(() => {
        this.#closeInfo ||= { code: 1006, reason: '对方没有回关闭帧', wasClean: false }
        this.#socket.destroy()
      }, timeoutMs)
      this.#closeTimer.unref?.()
    }
    return done
  }

  /** 不做关闭握手，直接断开（测试“连接意外断开”用）。 */
  terminate() {
    this.#closeInfo ||= { code: 1006, reason: '', wasClean: false }
    this.#socket.destroy()
  }

  #fail(code, message) {
    this.onError?.(new Error(message))
    if (!this.#closeSent) {
      this.#closeSent = true
      const why = Buffer.from(message, 'utf8').subarray(0, 123)
      const payload = Buffer.allocUnsafe(2 + why.length)
      payload.writeUInt16BE(code, 0)
      why.copy(payload, 2)
      this.#write(WS_OPCODE.close, payload)
    }
    this.#closeInfo ||= { code, reason: message, wasClean: false }
    this.#socket.end()
    setTimeout(() => this.#socket.destroy(), 200).unref?.()
  }

  #onData(chunk) {
    if (this.#finished) return
    let frames
    try {
      frames = this.#reader.push(chunk)
    } catch (err) {
      this.#fail(err.closeCode || 1002, err.message)
      return
    }
    for (const f of frames) {
      if (this.#finished) return
      this.#onFrame(f)
    }
  }

  #onFrame({ fin, opcode, payload }) {
    if (opcode === WS_OPCODE.ping) {
      this.#write(WS_OPCODE.pong, payload)
      this.onPing?.(payload)
      return
    }
    if (opcode === WS_OPCODE.pong) {
      this.onPong?.(payload)
      return
    }
    if (opcode === WS_OPCODE.close) {
      let code = 1005
      let reason = ''
      if (payload.length === 1) return this.#fail(1002, '关闭帧格式不对')
      if (payload.length >= 2) {
        code = payload.readUInt16BE(0)
        try {
          reason = utf8.decode(payload.subarray(2))
        } catch {
          return this.#fail(1007, '关闭原因不是合法的 UTF-8')
        }
      }
      this.#closeInfo = { code, reason, wasClean: true }
      if (!this.#closeSent) {
        this.#closeSent = true
        const echo = Buffer.allocUnsafe(2)
        echo.writeUInt16BE(validCloseCode(code) ? code : 1000, 0)
        this.#write(WS_OPCODE.close, code === 1005 ? Buffer.alloc(0) : echo)
      }
      // 回过关闭帧就关写的一端；服务器那边按 RFC 先断 TCP，客户端等对方断，等不到也在一小会儿后自己断
      this.#socket.end()
      if (this.#role === 'client') setTimeout(() => this.#socket.destroy(), 1000).unref?.()
      return
    }
    if (opcode === WS_OPCODE.continuation) {
      if (!this.#fragments) return this.#fail(1002, '收到了没有开头的续帧')
      this.#fragments.parts.push(payload)
      this.#fragments.size += payload.length
      if (this.#fragments.size > this.maxMessageBytes) return this.#fail(1009, '消息太大')
      if (!fin) return
      const { opcode: first, parts } = this.#fragments
      this.#fragments = null
      return this.#deliver(first, Buffer.concat(parts))
    }
    // text / binary
    if (this.#fragments) return this.#fail(1002, '上一条分片消息还没结束')
    if (!fin) {
      this.#fragments = { opcode, parts: [payload], size: payload.length }
      return
    }
    this.#deliver(opcode, payload)
  }

  #deliver(opcode, payload) {
    if (opcode === WS_OPCODE.text) {
      let text
      try {
        text = utf8.decode(payload)
      } catch {
        return this.#fail(1007, '文本消息不是合法的 UTF-8')
      }
      this.onMessage?.('text', text)
    } else {
      this.onMessage?.('binary', payload)
    }
  }

  #finish(code, reason, wasClean) {
    if (this.#finished) return
    this.#finished = true
    clearTimeout(this.#closeTimer)
    this.#closeInfo = { code, reason, wasClean }
    for (const w of this.#closeWaiters.splice(0)) w(this.#closeInfo)
    this.onClose?.(this.#closeInfo)
  }
}

function validCloseCode(code) {
  return Number.isInteger(code) && ((code >= 1000 && code <= 1003) || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999))
}

// ───────────────────────── 消息通道（openSocket 和测试服务器共用） ─────────────────────────

/**
 * 把一条底层连接包成 { sendJson, sendBinary, sendText, close, onJson, onBinary, onText, onClose, onError }。
 *
 * 不漏消息：握手之后、第一个监听器注册之前到的消息和关闭先按顺序存着；第一个监听器注册后，在下一轮事件循环
 * （setImmediate）按顺序补发。所以要在同一段同步代码里把需要的监听器都挂上（例如 await openSocket() 之后紧接着挂），
 * 补发时没人听的那一类消息就丢掉了。关闭和错误事件对晚注册的监听器也会补发一次。
 *
 * @param {{ sendText, sendBinary, close, terminate, onMessage, onClose, onError }} raw   WsConnection 或 WHATWG 适配
 * @param {{ secrets?: string[], label?: string }} [options]
 */
function createMessageChannel(raw, { secrets = [], label = 'WebSocket' } = {}) {
  const listeners = { json: new Set(), text: new Set(), binary: new Set(), close: new Set(), error: new Set() }
  const inbox = []
  let started = false
  let flushScheduled = false
  let closeInfo = null
  const pendingErrors = []

  const call = (set, value) => {
    for (const fn of [...set]) {
      try { fn(value) } catch (err) { console.error(`[voice] ${label} 的监听器出错：`, err) }
    }
  }
  const dispatch = ({ kind, value }) => {
    if (kind === 'text') {
      call(listeners.text, value)
      if (listeners.json.size) {
        let obj
        try {
          obj = JSON.parse(value)
        } catch {
          return dispatch({ kind: 'error', value: voiceError('VOICE_PROTOCOL', `${label} 发来的文本不是 JSON：${redactSecrets(String(value).slice(0, 120), secrets)}`) })
        }
        call(listeners.json, obj)
      }
    } else if (kind === 'binary') {
      call(listeners.binary, value)
    } else if (kind === 'close') {
      closeInfo = value
      call(listeners.close, value)
    } else if (kind === 'error') {
      if (listeners.error.size) call(listeners.error, value)
      else pendingErrors.push(value)
    }
  }
  const flush = () => {
    flushScheduled = false
    while (inbox.length) dispatch(inbox.shift())
  }
  const push = (ev) => {
    if (!started || inbox.length) {
      inbox.push(ev)
      if (started && !flushScheduled) { flushScheduled = true; setImmediate(flush) }
      return
    }
    dispatch(ev)
  }
  const start = () => {
    if (started) return
    started = true
    if (inbox.length && !flushScheduled) { flushScheduled = true; setImmediate(flush) }
  }

  raw.onMessage = (kind, data) => push({ kind, value: data })
  raw.onClose = (info) => push({ kind: 'close', value: { code: info?.code ?? 1006, reason: redactSecrets(info?.reason ?? '', secrets), wasClean: Boolean(info?.wasClean) } })
  raw.onError = (err) => push({ kind: 'error', value: voiceError('VOICE_CONNECT', `${label} 出错：${redactSecrets(err?.message || String(err), secrets)}`) })

  const subscribe = (kind, fn) => {
    if (typeof fn !== 'function') throw new TypeError(`on${kind} 需要一个函数`)
    listeners[kind].add(fn)
    start()
    if (kind === 'close' && closeInfo) {
      const info = closeInfo
      queueMicrotask(() => { if (listeners.close.has(fn)) fn(info) })
    }
    if (kind === 'error' && pendingErrors.length) {
      const errs = pendingErrors.splice(0)
      queueMicrotask(() => { for (const e of errs) fn(e) })
    }
    return () => { listeners[kind].delete(fn) }
  }

  return {
    get protocol() { return raw.protocol || '' },
    get open() { return !closeInfo && raw.open !== false },
    sendJson(obj) { return raw.sendText(JSON.stringify(obj)) },
    sendText(text) { return raw.sendText(String(text)) },
    sendBinary(buf) { return raw.sendBinary(buf) },
    close(code = 1000, reason = '') { return Promise.resolve(raw.close(code, reason)).then(() => closeInfo || { code, reason, wasClean: true }) },
    terminate() { raw.terminate?.() },
    onJson(fn) { return subscribe('json', fn) },
    onText(fn) { return subscribe('text', fn) },
    onBinary(fn) { return subscribe('binary', fn) },
    onClose(fn) { return subscribe('close', fn) },
    onError(fn) { return subscribe('error', fn) },
  }
}

// ───────────────────────── 客户端握手 ─────────────────────────

/** 握手被拒时的说明：只用状态码和清洗过的响应体，不带请求头。where 是给人看的地址。 */
function handshakeError(status, body, { where, secrets }) {
  const text = redactSecrets(String(body || '').replace(/\s+/g, ' ').trim(), secrets).slice(0, 300)
  const detail = text ? `：${text}` : ''
  const said = { status, codes: codesIn(body) }
  if (status === 401 || status === 403) {
    return voiceError('VOICE_AUTH', `密钥被拒绝（握手返回 HTTP ${status}，${where}）${detail}`, said)
  }
  if (status === 404) {
    return voiceError('VOICE_CONNECT', `地址不对，或者这个模型没有实时接口（握手返回 HTTP 404，${where}）${detail}`, said)
  }
  if (status === 429) {
    return voiceError('VOICE_CONNECT', `被限流或额度用完（握手返回 HTTP 429，${where}）${detail}`, { ...said, retryable: true })
  }
  if (status === 400 || status === 422) {
    return voiceError('VOICE_CONNECT', `请求被拒（握手返回 HTTP ${status}，多半是模型名或参数不对，${where}）${detail}`, said)
  }
  return voiceError('VOICE_CONNECT', `握手失败（HTTP ${status}，${where}）${detail}`, { ...said, retryable: status >= 500 })
}

/** 网络层错误 → 一句看得懂的话。 */
function networkError(err, { where, secrets }) {
  const code = err?.code || ''
  const msg = redactSecrets(err?.message || String(err), secrets)
  let what = '连接失败'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') what = '找不到主机（网络断了或地址写错）'
  else if (code === 'ECONNREFUSED') what = '连接被拒绝（地址或端口不对，或服务没开）'
  else if (code === 'ECONNRESET' || code === 'EPIPE') what = '连接被重置（网络、proxy 或防火墙）'
  else if (code === 'ETIMEDOUT' || code === 'ENETUNREACH' || code === 'EHOSTUNREACH') what = '网络不通'
  else if (code === 'ERR_PROXY_TUNNEL') what = msg // host/core/net.mjs 已经说清楚了：系统设置里的代理没有接通，带着状态码
  else if (/CERT|TLS|SSL/i.test(code) || /certificate|tls|ssl/i.test(msg)) what = 'TLS 握手失败（证书或 proxy 的问题）'
  return voiceError('VOICE_CONNECT', `${what}：${where}（${code || msg}）`, { cause: err, retryable: true, netCode: code || undefined })
}

function abortError(where) {
  return voiceError('VOICE_CONNECT', `连接被取消：${where}`, { aborted: true })
}

/** 用 node:http / node:https 做客户端握手。 */
function openNode({ url, where, headers, protocols, signal, timeoutMs, secrets, maxMessageBytes }) {
  return new Promise((resolve, reject) => {
    let u
    try {
      u = new URL(url)
    } catch {
      reject(voiceError('VOICE_CONFIG', `WebSocket 地址无法解析：${where}`))
      return
    }
    const tls = u.protocol === 'wss:' || u.protocol === 'https:'
    if (!tls && u.protocol !== 'ws:' && u.protocol !== 'http:') {
      reject(voiceError('VOICE_CONFIG', `WebSocket 地址的协议不对（要 ws:// 或 wss://）：${where}`))
      return
    }
    if (signal?.aborted) {
      reject(abortError(where))
      return
    }
    const key = randomBytes(16).toString('base64')
    const reqHeaders = {
      ...(headers || {}),
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': key,
    }
    if (protocols?.length) reqHeaders['Sec-WebSocket-Protocol'] = protocols.join(', ')
    const host = u.hostname.startsWith('[') ? u.hostname.slice(1, -1) : u.hostname
    const req = (tls ? https : http).request({
      method: 'GET',
      host,
      port: u.port || (tls ? 443 : 80),
      path: `${u.pathname || '/'}${u.search}`,
      headers: reqHeaders,
      servername: tls && !/^[\d.]+$|:/.test(host) ? host : undefined,
    })

    let settled = false
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      req.destroy()
      reject(err)
    }
    const onAbort = () => fail(abortError(where))
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => fail(voiceError('VOICE_CONNECT', `连接超时（${Math.round(timeoutMs / 1000)} 秒没有完成握手）：${where}`, { retryable: true })), timeoutMs)
    timer.unref?.()

    // 不是 101：正文里多半写着为什么
    req.on('response', async (res) => fail(handshakeError(res.statusCode, await errorBody(Readable.toWeb(res)), { where, secrets })))
    req.on('upgrade', (res, socket, head) => {
      if (settled) { socket.destroy(); return }
      if (res.statusCode !== 101) {
        socket.destroy()
        fail(handshakeError(res.statusCode, '', { where, secrets }))
        return
      }
      if (res.headers['sec-websocket-accept'] !== wsAcceptKey(key)) {
        socket.destroy()
        fail(voiceError('VOICE_PROTOCOL', `服务器的握手应答不对（Sec-WebSocket-Accept 不匹配）：${where}`))
        return
      }
      if (res.headers['sec-websocket-extensions']) {
        socket.destroy()
        fail(voiceError('VOICE_PROTOCOL', `服务器启用了没有请求的扩展（${res.headers['sec-websocket-extensions']}）：${where}`))
        return
      }
      const protocol = res.headers['sec-websocket-protocol'] || ''
      if (protocol && !(protocols || []).includes(protocol)) {
        socket.destroy()
        fail(voiceError('VOICE_PROTOCOL', `服务器选了没有提供的子协议：${redactSecrets(protocol, secrets)}`))
        return
      }
      settled = true
      cleanup()
      const conn = new WsConnection(socket, { role: 'client', head, protocol, maxMessageBytes })
      const channel = createMessageChannel(conn, { secrets, label: `WebSocket（${where}）` })
      conn.start()
      resolve(channel)
    })
    req.on('error', (err) => fail(networkError(err, { where, secrets })))
    req.end()
  })
}

/** WHATWG 形态的 WebSocket（Node 自带的、浏览器的、测试里的假类）→ WsConnection 那样的回调接口。 */
function openWhatwg(WebSocketImpl, { url, where, headers, protocols, signal, timeoutMs, secrets }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(where))
      return
    }
    let ws
    try {
      ws = new WebSocketImpl(url, { headers: headers || {}, protocols: protocols || [] })
    } catch (err) {
      reject(voiceError('VOICE_CONFIG', `无法创建 WebSocket：${redactSecrets(err?.message || String(err), secrets)}`))
      return
    }
    try { ws.binaryType = 'arraybuffer' } catch {}
    const raw = {
      protocol: '',
      open: true,
      onMessage: null,
      onClose: null,
      onError: null,
      sendText: (t) => { ws.send(t); return true },
      sendBinary: (b) => { ws.send(b); return true },
      close: (code, reason) => new Promise((r) => {
        if (closed) return r()
        waiters.push(r)
        try { ws.close(code, reason) } catch { r() }
      }),
      terminate: () => { try { ws.close() } catch {} },
    }
    const waiters = []
    let opened = false
    let closed = false
    let settled = false
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      try { ws.close() } catch {}
      reject(err)
    }
    const onAbort = () => fail(abortError(where))
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => fail(voiceError('VOICE_CONNECT', `连接超时（${Math.round(timeoutMs / 1000)} 秒没有完成握手）：${where}`, { retryable: true })), timeoutMs)
    timer.unref?.()

    ws.addEventListener('open', () => {
      if (settled) return
      opened = true
      settled = true
      cleanup()
      raw.protocol = ws.protocol || ''
      resolve(createMessageChannel(raw, { secrets, label: `WebSocket（${where}）` }))
    })
    ws.addEventListener('message', (ev) => {
      const d = ev.data
      if (typeof d === 'string') raw.onMessage?.('text', d)
      else if (d instanceof ArrayBuffer) raw.onMessage?.('binary', Buffer.from(d))
      else if (ArrayBuffer.isView(d)) raw.onMessage?.('binary', Buffer.from(d.buffer, d.byteOffset, d.byteLength))
      else if (d && typeof d.arrayBuffer === 'function') d.arrayBuffer().then((ab) => raw.onMessage?.('binary', Buffer.from(ab)))
    })
    ws.addEventListener('error', (ev) => {
      if (!opened) {
        fail(voiceError('VOICE_CONNECT', `握手失败（这个 WebSocket 实现不给出 HTTP 状态码，分不清是密钥、地址还是网络）：${where}`, { retryable: true }))
        return
      }
      raw.onError?.(ev?.error || new Error(ev?.message || 'WebSocket 出错'))
    })
    ws.addEventListener('close', (ev) => {
      closed = true
      raw.open = false
      if (!opened) {
        fail(voiceError('VOICE_CONNECT', `握手失败（关闭码 ${ev?.code ?? '?'}）：${where}`, { retryable: true }))
        return
      }
      for (const w of waiters.splice(0)) w()
      raw.onClose?.({ code: ev?.code ?? 1006, reason: ev?.reason ?? '', wasClean: Boolean(ev?.wasClean) })
    })
  })
}

/**
 * 打开一条 WebSocket。握手成功之后才返回；失败抛 voiceError：
 *   401/403 → VOICE_AUTH；404、429、5xx、网络错误、超时 → VOICE_CONNECT（带 status 或 netCode）；地址不对 → VOICE_CONFIG；
 *   应答不合规 → VOICE_PROTOCOL。错误信息里不含密钥（请求头里像密钥的值、查询串里的 key、secrets 里列的都会被清洗）。
 *
 * @param {Object} options
 * @param {string} options.url                      ws:// 或 wss://
 * @param {Record<string,string>} [options.headers] 例如 { Authorization: 'Bearer …' }
 * @param {string[]} [options.protocols]            Sec-WebSocket-Protocol
 * @param {Function} [options.WebSocketImpl]        WHATWG 形态的 WebSocket 类；不给时用内置的 node:http 实现
 * @param {AbortSignal} [options.signal]            只管握手阶段
 * @param {number} [options.timeoutMs]              握手超时，缺省 15 秒
 * @param {string[]} [options.secrets]              额外要清洗的值
 * @returns {Promise<{ protocol: string, open: boolean, sendJson(obj): boolean, sendBinary(buf): boolean, sendText(s): boolean,
 *   close(code?, reason?): Promise<{code, reason, wasClean}>, terminate(): void,
 *   onJson(fn): Function, onText(fn): Function, onBinary(fn): Function, onClose(fn): Function, onError(fn): Function }>}
 *   onClose 的参数 { code, reason, wasClean }；onError 的参数是带 code 的 Error（文本不是 JSON 时为 VOICE_PROTOCOL）。
 */
export async function openSocket({ url, headers, protocols, WebSocketImpl, signal, timeoutMs = 15_000, secrets = [], maxMessageBytes } = {}) {
  if (!url) throw voiceError('VOICE_CONFIG', '没有 WebSocket 地址')
  const all = collectSecrets({ url, headers, protocols, secrets })
  const o = { url, where: safeUrl(url, all), headers, protocols, signal, timeoutMs, secrets: all }
  return WebSocketImpl ? openWhatwg(WebSocketImpl, o) : openNode({ ...o, maxMessageBytes })
}

// ───────────────────────── 地址 ─────────────────────────

/**
 * 推出 WebSocket 地址。
 *   override     直接给的完整地址（connect 的 url 参数）
 *   endpoint     档案的 session.endpoint，写法见 ./fill.mjs 的 urlOf，和云端听写的一样
 *   baseUrl      provider 的 HTTP 地址（例如 https://api.openai.com/v1），没有 endpoint 时接上 defaultPath
 *   query        追加的查询参数（值为 undefined 的跳过；地址里已有的同名参数不覆盖）
 */
export function resolveWsUrl({ override, endpoint, baseUrl, defaultPath = '/realtime', query = {} } = {}) {
  let url
  if (override) url = new URL(override)
  else if (endpoint && (baseUrl || /^(?:ws|http)s?:/.test(endpoint))) url = new URL(urlOf({ endpoint }, baseUrl))
  else {
    if (!baseUrl) throw voiceError('VOICE_CONFIG', '没有地址：档案里没有 session.endpoint，provider 也没有给地址')
    url = new URL(`${new URL(baseUrl).toString().replace(/\/+$/, '')}${defaultPath}`)
  }
  if (url.protocol === 'https:') url.protocol = 'wss:'
  else if (url.protocol === 'http:') url.protocol = 'ws:'
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && !url.searchParams.has(k)) url.searchParams.set(k, String(v))
  return url.toString()
}

/**
 * 连到哪儿、带什么请求头。各家的差别大多只是地址后面接什么、密钥叫什么放在哪儿：写在档案的 session.endpoint、headers、query 里，带着
 * 空格子（$key、$model……，见 ./fill.mjs）。没写的用协议族自己的；写了的整个换掉，不和协议族的合在一起。
 * @param {{ profile:Object, credentials:Object, url?:string }} call   connect 收到的那几样
 * @param {{ endpoint:string, headers?:Object, query?:Object }} own    协议族自己的
 * @returns {{ url:string, headers:Object }}
 */
export function dialOf({ profile, credentials = {}, url }, own) {
  const { endpoint, headers, query } = { headers: BEARER, query: {}, ...own, ...profile.session }
  const values = valuesOf({ spec: {}, profile, credentials })
  return { url: resolveWsUrl({ override: url, endpoint, baseUrl: credentials.baseUrl, query: fill(query, values) }), headers: fill(headers, values) ?? {} }
}
