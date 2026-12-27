import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { Socket } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DEFAULT_NATIVE_CONFIG } from '../settings/native.mjs'
import { NativeError } from './errors.mjs'
import { driverInPlace, retireInPlace } from './in-place.mjs'

export { NativeError }
export { permissionGuideParams } from './permissions.mjs'

/**
 * 整屏模式的方法（docs/dev/screen.md 第 2 节）：helper 各跑各的，慢的控件读取不会堵住看画面和键鼠。
 * 所以也不进这边的队列，写出去就算发了，按编号对回复；screenInput 之间的先后由 helper 保证。
 */
const LIVE_METHODS = new Set(['lookScreen', 'frontElements', 'elementAt', 'locateText', 'screenText', 'shapesAt', 'findLike', 'reflex', 'screenInput', 'openForward', 'raiseWindow', 'watchInput', 'stopScreen', 'systemVolume'])
/** 只看不动的：不要了就当场撒手，不等 helper 回话。 */
const READS = new Set(['lookScreen', 'frontElements', 'elementAt', 'locateText', 'screenText', 'shapesAt', 'findLike'])

/** 套接字和锁放在这儿。驱动那边（SharedHelperProxy.swift 走标准输入输出的那条路）也认这一处，两边一起改。 */
const RUNTIME_DIRECTORY = `/tmp/hammock-driver-${userInfo().uid}`

/**
 * 和驱动的一条连接：每个用户一个套接字，一行一个 JSON。照 DeepSeek Harness 的 SharedNativeChannel、NativeClient 移植，
 * 加了整屏模式、推送帧和带外停止。驱动没起的，用 --ensure-shared 起一个大家共用的。
 */
export class NativeHelperClient {
  constructor(config = DEFAULT_NATIVE_CONFIG) {
    // inPlace：驱动直接从应用包里起，权限记在外层应用名下（host/native/in-place.mjs）
    // runtimeDirectory：测试换成自己的一个，别和正开着的驱动挤在一起。要短：套接字的全路径不能超过 103 个字节
    this.config = { inPlace: process.env.HAMMOCK_DRIVER_IN_PLACE === '1', runtimeDirectory: RUNTIME_DIRECTORY, ...DEFAULT_NATIVE_CONFIG, ...config }
    this.socket = null
    this.connecting = null
    this.readyInfo = null
    this.queue = Promise.resolve()
    this.active = null
    this.live = new Map() // 不排队的请求：编号 → { resolve, reject }
    this.chunks = []
    this.bufferedBytes = 0
    this.disposed = false
    this.eventListeners = new Set()
    this.pendingStops = new Map()
    this.stopGeneration = 0
  }

  /**
   * helper 在握手里宣告的新增能力，例如 'stop'、'esc-stop'、'screen'、'screen-stream'。旧 helper 没有这个字段，返回空数组。
   * 只有连接建立之后才有值。
   * @returns {string[]}
   */
  get features() {
    return Array.isArray(this.readyInfo?.features) ? this.readyInfo.features : []
  }

  /** @param {string} feature @returns {boolean} */
  supports(feature) {
    return this.features.includes(feature)
  }

  /**
   * 注册一个监听器，接收不属于任何在途请求的帧：
   * - 开着的东西推来的事件帧 `{ type: 'event', event: 'user.input'|'screen.frame'|'screen.state', ... }`（用户动了键鼠、屏幕流）
   * - 连接级的停止事件 `{ type: 'event', event: 'stop', source: 'esc'|'client', ... }`（两次 Esc 或别的客户端发起的全局停止）
   *
   * 监听器在收到帧时同步调用，抛出的异常被吞掉，不影响连接。返回取消注册的函数。
   * @param {(frame: object) => void} listener
   * @returns {() => void}
   */
  onEvent(listener) {
    this.eventListeners.add(listener)
    return () => { this.eventListeners.delete(listener) }
  }

  #emitEvent(frame) {
    for (const listener of [...this.eventListeners]) {
      try { listener(frame) } catch {}
    }
  }

  /**
   * 带外停止。停止帧立即写进套接字，不进请求队列，helper 在读线程上处理，不排队：
   * - 作废这个连接（scope 为 'all' 时是所有连接）在途和排队的请求，在途请求以 NATIVE_STOPPED 失败返回；
   * - 本客户端队列里还没发出的请求也以 NATIVE_STOPPED 失败，不再发出；
   * - 还按着的鼠标键先拖回按下点再松开。键盘的键由按它的那次动作自己松。
   *
   * 停止之后发出的新请求照常执行。
   * @param {{ scope?: 'connection'|'all', timeoutMs?: number }} [options]
   * @returns {Promise<{ connected: boolean, id?: string, scope: string, cancelled: string[], released: object[],
   *   inputQuiet: boolean, failures: string[], timing: { fenceMs?: number, inputQuietMs?: number, releasedMs?: number, ackMs?: number },
   *   roundTripMs: number }>}
   */
  async stop({ scope = 'connection', timeoutMs = this.config.graceMs } = {}) {
    const started = performance.now()
    this.stopGeneration += 1
    const socket = this.socket
    if (!socket || socket.destroyed) {
      return { connected: false, scope, cancelled: [], released: [], inputQuiet: true, failures: [], timing: {}, roundTripMs: 0 }
    }
    if (!this.supports('stop')) {
      throw new NativeError('NATIVE_UNSUPPORTED', 'This helper does not support out-of-band stop; rebuild it from driver/')
    }
    const id = randomUUID()
    const acknowledged = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingStops.delete(id)
        reject(new NativeError('NATIVE_TIMEOUT', `Stop was not acknowledged within ${timeoutMs}ms`))
      }, timeoutMs)
      this.pendingStops.set(id, {
        resolve: (frame) => { clearTimeout(timer); resolve(frame) },
        reject: (err) => { clearTimeout(timer); reject(err) },
      })
    })
    socket.write(JSON.stringify({ type: 'stop', id, scope }) + '\n')
    const frame = await acknowledged
    return {
      connected: true,
      id,
      scope: frame.scope ?? scope,
      cancelled: frame.cancelled ?? [],
      released: frame.released ?? [],
      inputQuiet: frame.inputQuiet !== false,
      failures: frame.failures ?? [],
      timing: frame.timing ?? {},
      connections: frame.connections ?? 1,
      roundTripMs: performance.now() - started,
    }
  }

  async #prepareRuntime() {
    const [helperPath, binary] = await realpath(this.config.helperPath).then(async (path) => [path, await readFile(path)])
      .catch((err) => { throw new NativeError('NATIVE_STARTUP', `Could not read helper: ${err.message}`, { cause: err }) })
    const runtimeKey = createHash('sha256').update(binary).digest('hex')
    const directory = this.config.runtimeDirectory
    try {
      await mkdir(directory, { mode: 0o700 })
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
    }
    const info = await lstat(directory)
    if (!info.isDirectory() || info.uid !== userInfo().uid || (info.mode & 0o777) !== 0o700) {
      throw new NativeError('NATIVE_RUNTIME_DIRECTORY', 'Native runtime directory must be a real, owner-only directory')
    }
    return { helperPath, runtimeKey, directory }
  }

  async #ensureShared({ helperPath, runtimeKey, directory }) {
    return new Promise((resolve, reject) => {
      const child = spawn(helperPath, [
        '--ensure-shared',
        '--runtime-key', runtimeKey,
        '--runtime-directory', directory,
        '--startup-timeout-ms', String(this.config.connectTimeoutMs),
      ], {
        cwd: this.config.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (c) => { stdout += c })
      child.stderr.on('data', (c) => { stderr += c })

      const timer = setTimeout(() => {
        try { child.kill('SIGTERM') } catch {}
        reject(new NativeError('NATIVE_CONNECT_TIMEOUT', `Native helper launcher exceeded ${this.config.connectTimeoutMs}ms`))
      }, this.config.connectTimeoutMs + 2_000)

      child.on('error', (err) => {
        clearTimeout(timer)
        reject(new NativeError('NATIVE_STARTUP', `Could not spawn helper: ${err.message}`, { cause: err }))
      })
      child.on('exit', (code, signal) => {
        clearTimeout(timer)
        if (code === 0 && signal === null) {
          resolve()
          return
        }
        try {
          const parsed = JSON.parse(stdout.trim())
          if (parsed?.type === 'error' && parsed.code && parsed.message) {
            reject(new NativeError(parsed.code, parsed.message))
            return
          }
        } catch {}
        reject(new NativeError('NATIVE_STARTUP', `Native launcher failed (exit ${code}, signal ${signal})${stderr.trim() ? `: ${stderr.trim()}` : ''}`))
      })
    })
  }

  /** token：直接起的驱动要的口令；经系统单独起的没有。 */
  async #connectOnce(sockPath, runtimeKey, token) {
    return new Promise((resolve, reject) => {
      const socket = new Socket()
      let settled = false
      let admission = 'pending'
      let handshakeBytes = Buffer.alloc(0)

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        socket.destroy()
        reject(new NativeError('NATIVE_CONNECT_TIMEOUT', 'Native helper socket handshake timed out'))
      }, this.config.connectTimeoutMs)

      const finish = (fn, val) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn(val)
      }

      const onData = (chunk) => {
        const nl = chunk.indexOf(10)
        const len = nl < 0 ? chunk.length : nl + 1
        handshakeBytes = Buffer.concat([handshakeBytes, chunk.subarray(0, len)])
        if (handshakeBytes.length > 8192) {
          admission = 'refused'
          socket.destroy()
          finish(reject, new NativeError('NATIVE_PROTOCOL', 'Handshake exceeded 8192 bytes'))
          return
        }
        if (nl < 0) return
        try {
          const line = handshakeBytes.subarray(0, -1).toString('utf8')
          const msg = JSON.parse(line)
          if (msg?.type === 'error') {
            admission = 'refused'
            socket.destroy()
            finish(reject, new NativeError(msg.code || 'NATIVE_STARTUP', msg.message || 'Handshake refused'))
            return
          }
          if (msg?.type !== 'ready' || msg.runtimeKey !== runtimeKey) {
            admission = 'refused'
            socket.destroy()
            finish(reject, new NativeError('NATIVE_PROTOCOL', 'Invalid native handshake reply'))
            return
          }
          admission = 'accepted'
          socket.removeListener('data', onData)
          this.readyInfo = msg
          this.#attachSocket(socket)
          if (chunk.length > len) this.#onChunk(chunk.subarray(len))
          finish(resolve, socket)
        } catch (err) {
          admission = 'refused'
          socket.destroy()
          finish(reject, new NativeError('NATIVE_PROTOCOL', `Invalid handshake JSON: ${err.message}`, { cause: err }))
        }
      }

      socket.on('error', (err) => {
        if (admission === 'pending' && ['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(err.code)) {
          finish(resolve, null)
        } else {
          finish(reject, new NativeError('NATIVE_IO', `Native socket error: ${err.message}`, { cause: err }))
        }
      })

      socket.on('close', () => {
        if (!settled) {
          if (admission === 'pending') finish(resolve, null)
          else finish(reject, new NativeError('NATIVE_EOF', 'Native socket closed before handshake'))
        }
      })

      socket.once('connect', () => {
        const c = this.config
        const hello = {
          type: 'hello',
          protocol: 1,
          runtimeKey,
          config: {
            maxRequestBytes: c.maxRequestBytes,
            maxResponseBytes: c.maxResponseBytes,
            axTimeoutMs: c.axTimeoutMs,
            timeoutMs: c.timeoutMs,
            graceMs: c.graceMs,
          },
          ...(token && { token }),
        }
        socket.write(JSON.stringify(hello) + '\n')
      })

      socket.on('data', onData)
      socket.connect(sockPath)
    })
  }

  #attachSocket(socket) {
    this.socket = socket
    this.chunks = []
    this.bufferedBytes = 0

    socket.on('data', (chunk) => this.#onChunk(chunk))
    const onDisconnect = (code, msg) => {
      if (this.socket !== socket) return
      this.socket = null
      this.chunks = []
      this.bufferedBytes = 0
      if (this.active) {
        const active = this.active
        this.active = null
        active.reject(new NativeError(code, msg))
      }
      for (const request of this.live.values()) request.reject(new NativeError(code, msg))
      this.live.clear()
      for (const [id, pending] of this.pendingStops) {
        this.pendingStops.delete(id)
        pending.reject(new NativeError(code, msg))
      }
    }
    socket.on('error', (err) => onDisconnect('NATIVE_IO', `Native connection failed: ${err.message}`))
    socket.on('end', () => onDisconnect('NATIVE_EOF', 'Native connection ended; acquire fresh handles'))
    socket.on('close', () => onDisconnect('NATIVE_EOF', 'Native connection closed; acquire fresh handles'))
  }

  async ensureConnected() {
    if (this.disposed) throw new NativeError('NATIVE_CLOSED', 'Native client is disposed')
    if (this.socket && !this.socket.destroyed) return this.socket
    if (this.connecting) return this.connecting

    this.connecting = (async () => {
      const location = await this.#prepareRuntime()
      const sockPath = join(location.directory, `${location.runtimeKey}.sock`)
      for (let attempt = 0; attempt < 5; attempt++) {
        const driver = this.config.inPlace ? await driverInPlace(location, this.config) : await this.#ensureShared(location)
        const sock = await this.#connectOnce(sockPath, location.runtimeKey, driver?.token)
        if (sock) return sock
        // 直接起的那个连不上，多半是它正在退：等它退干净，下一次就起新的
        await (driver ? Promise.race([driver.exited, delay(1000)]) : delay(50))
      }
      throw new NativeError('NATIVE_CONNECT', 'Failed to connect to shared hammock-driver socket after retries')
    })().finally(() => {
      this.connecting = null
    })
    return this.connecting
  }

  /**
   * 换一个新的驱动进程：请现在这个退出，等它走干净，下一个请求会起新的。只有直接起的归我们管，别的路什么都不做。
   * 一个主机里的连接共用一个驱动，别的连接也跟着断，它们下次要用时自己接上新的。
   */
  async restart() {
    if (this.config.inPlace && this.readyInfo) await retireInPlace(this.readyInfo.runtimeKey)
  }

  /** 发一个请求，等它的回话；可以叫它取消。整屏模式的方法（LIVE_METHODS）不排队，见上。 */
  request(method, params = {}, { signal, timeoutMs } = {}) {
    if (LIVE_METHODS.has(method)) return this.#sendLive(method, params, { signal, timeoutMs })
    // 排队期间发生过带外停止的请求不再发出（只有调用过 stop() 才会出现）。
    const generation = this.stopGeneration
    const run = async () => {
      if (generation !== this.stopGeneration) throw new NativeError('NATIVE_STOPPED', 'Stopped out of band before dispatch')
      if (signal?.aborted) throw new NativeError('NATIVE_CANCELLED', 'Operation was cancelled before dispatch')
      const socket = await this.ensureConnected()
      return this.#sendOnSocket(socket, method, params, { signal, timeoutMs })
    }
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => {})
    return next
  }

  async #sendOnSocket(socket, method, params, { signal, timeoutMs }) {
    const id = randomUUID()
    const frame = JSON.stringify({ id, method, params }) + '\n'
    if (Buffer.byteLength(frame) > this.config.maxRequestBytes) {
      throw new NativeError('NATIVE_REQUEST_LIMIT', 'Request exceeded maxRequestBytes')
    }

    const deferred = Promise.withResolvers()
    let interruption = null
    let cancelTimer = null

    const interrupt = (err) => {
      if (interruption || this.active?.id !== id) return
      interruption = err
      cancelTimer = setTimeout(() => {
        if (this.active?.id === id) {
          this.active = null
          try { socket.destroy() } catch {}
          deferred.reject(new NativeError('NATIVE_CLEANUP', 'Native operation did not acknowledge cancellation'))
        }
      }, this.config.graceMs)
      try {
        socket.write(JSON.stringify({ type: 'cancel', id }) + '\n')
      } catch {}
    }

    const onAbort = () => interrupt(new NativeError('NATIVE_CANCELLED', 'Operation cancelled; inspect fresh state before retrying input'))

    this.active = {
      id,
      socket,
      resolve: deferred.resolve,
      reject: deferred.reject,
    }

    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    const effectiveTimeout = timeoutMs ?? this.config.timeoutMs
    const timer = setTimeout(() => {
      interrupt(new NativeError('NATIVE_TIMEOUT', `Operation ${method} exceeded ${effectiveTimeout}ms`))
    }, effectiveTimeout)

    try {
      socket.write(frame)
      const result = await deferred.promise
      if (interruption) throw interruption
      return result
    } catch (err) {
      // 超时的时候是我们自己叫它取消，它回“已取消”。报出去的要是超时，不然看起来像用户按了停
      throw interruption && err?.code === 'NATIVE_CANCELLED' ? interruption : err
    } finally {
      clearTimeout(timer)
      clearTimeout(cancelTimer)
      if (signal) signal.removeEventListener('abort', onAbort)
    }
  }

  async #sendLive(method, params, { signal, timeoutMs = this.config.timeoutMs }) {
    const generation = this.stopGeneration
    const cancelled = () => new NativeError('NATIVE_CANCELLED', 'Operation cancelled; inspect fresh state before retrying input')
    if (signal?.aborted) throw cancelled()
    const socket = this.socket && !this.socket.destroyed ? this.socket : await this.ensureConnected()
    if (generation !== this.stopGeneration) throw new NativeError('NATIVE_STOPPED', 'Stopped out of band before dispatch')
    if (signal?.aborted) throw cancelled()
    if (!this.supports('screen')) throw new NativeError('NATIVE_UNSUPPORTED', 'This helper cannot see or drive the whole screen; rebuild it')
    const id = randomUUID()
    const frame = JSON.stringify({ id, method, params }) + '\n'
    if (Buffer.byteLength(frame) > this.config.maxRequestBytes) throw new NativeError('NATIVE_REQUEST_LIMIT', 'Request exceeded maxRequestBytes')

    const { promise, resolve, reject } = Promise.withResolvers()
    let grace = null
    const interrupt = (err) => {
      if (grace !== null) return
      try { socket.write(JSON.stringify({ type: 'cancel', id }) + '\n') } catch {}
      // 键鼠要等它说停住了；它一直不说，也不能一直等
      grace = setTimeout(() => reject(err), READS.has(method) ? 0 : this.config.graceMs)
    }
    const onAbort = () => interrupt(cancelled())
    const timer = setTimeout(() => interrupt(new NativeError('NATIVE_TIMEOUT', `Operation ${method} exceeded ${timeoutMs}ms`)), timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    this.live.set(id, { resolve, reject })
    try {
      socket.write(frame)
      return await promise
    } finally {
      this.live.delete(id)
      clearTimeout(timer)
      clearTimeout(grace)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  #onChunk(chunk) {
    let offset = 0
    while (offset < chunk.length) {
      const nl = chunk.indexOf(10, offset)
      const end = nl < 0 ? chunk.length : nl + 1
      const piece = chunk.subarray(offset, end)
      if (this.bufferedBytes + piece.length > this.config.maxResponseBytes) {
        const sock = this.socket
        if (sock) sock.destroy(new Error('NATIVE_RESPONSE_LIMIT'))
        return
      }
      this.chunks.push(piece)
      this.bufferedBytes += piece.length
      if (nl >= 0) this.#handleFrame()
      offset = end
    }
  }

  #handleFrame() {
    const raw = Buffer.concat(this.chunks, this.bufferedBytes)
    this.chunks = []
    this.bufferedBytes = 0
    let msg
    try {
      const line = raw.subarray(0, raw.length - 1).toString('utf8')
      msg = JSON.parse(line)
    } catch (err) {
      if (this.socket) this.socket.destroy(err)
      return
    }

    // 推送帧：订阅事件和连接级停止事件；停止回执。它们不属于任何在途请求。
    if (msg?.type === 'event') {
      this.#emitEvent(msg)
      return
    }
    if (msg?.type === 'stopped') {
      const pending = typeof msg.id === 'string' ? this.pendingStops.get(msg.id) : undefined
      if (pending) {
        this.pendingStops.delete(msg.id)
        pending.resolve(msg)
      }
      return
    }

    const live = this.live.get(msg?.id)
    const active = live ?? this.active
    if (!live && (!active || msg?.id !== active.id)) return
    if (!live) this.active = null
    if (msg.error) {
      const err = new NativeError(msg.error.code || 'NATIVE_ERROR', msg.error.message || 'Unknown native error')
      // 新 helper 可能在错误里带额外字段（例如 openForward 的 APP_NOT_FOUND 带 candidates），放在 err.details 上。
      const { code: _code, message: _message, ...details } = msg.error
      if (Object.keys(details).length) err.details = details
      active.reject(err)
    } else {
      active.resolve(msg.result)
    }
  }

  close() {
    this.disposed = true
    if (this.socket) {
      try { this.socket.end(); this.socket.destroy() } catch {}
      this.socket = null
    }
  }
}
