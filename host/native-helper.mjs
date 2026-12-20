import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { Socket } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DEFAULT_NATIVE_CONFIG } from './config.mjs'

export class NativeError extends Error {
  constructor(code, message, options) {
    super(`${code}: ${message}`, options)
    this.name = 'NativeError'
    this.code = code
    this.rawMessage = message
  }
}

const PERMISSION_COPY_ZH = {
  instruction: '将 {application} 拖入系统设置中的列表以允许{permission}',
  backLabel: '返回',
  finderLabel: '在 Finder 中显示',
  unavailableMessage: '找不到此应用。请重新启用“自动电脑操作”插件后重试',
  settingsMessage: '请手动打开系统设置 > 隐私与安全性 > {permission}',
  accessibility: '辅助功能',
  screenRecording: '屏幕录制',
}

export function permissionGuideParams(method, permission) {
  const permName = PERMISSION_COPY_ZH[permission] ?? permission
  const settingsMessage = PERMISSION_COPY_ZH.settingsMessage.replace('{permission}', permName)
  if (method === 'openPermissionSettings') {
    return { permission, settingsMessage }
  }
  return {
    permission,
    settingsMessage,
    pollIntervalMs: DEFAULT_NATIVE_CONFIG.permissionPollIntervalMs,
    instruction: PERMISSION_COPY_ZH.instruction.replace('{permission}', permName),
    backLabel: PERMISSION_COPY_ZH.backLabel,
    finderLabel: PERMISSION_COPY_ZH.finderLabel,
    unavailableMessage: PERMISSION_COPY_ZH.unavailableMessage,
  }
}

/**
 * Exact Node.js port of DSH SharedNativeChannel + NativeClient.
 * Each connection talks over the per-user Unix domain socket managed by
 * Skydive.app/Contents/MacOS/dsh-cua-native (--ensure-shared / --serve).
 */
export class NativeHelperClient {
  constructor(config = DEFAULT_NATIVE_CONFIG) {
    this.config = { ...DEFAULT_NATIVE_CONFIG, ...config }
    this.socket = null
    this.connecting = null
    this.readyInfo = null
    this.queue = Promise.resolve()
    this.active = null
    this.chunks = []
    this.bufferedBytes = 0
    this.disposed = false
  }

  async #prepareRuntime() {
    const helperPath = await realpath(this.config.helperPath)
    const binary = await readFile(helperPath)
    const runtimeKey = createHash('sha256').update(binary).digest('hex')
    const uid = userInfo().uid
    const directory = `/tmp/dsh-cua-${uid}`
    try {
      await mkdir(directory, { mode: 0o700 })
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
    }
    const info = await lstat(directory)
    if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o777) !== 0o700) {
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

  async #connectOnce(sockPath, runtimeKey) {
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
            textEventIntervalMs: c.textEventIntervalMs,
            maxClickHoldMs: c.maxClickHoldMs,
            screenshotTimeoutMs: c.screenshotTimeoutMs,
            timeoutMs: c.timeoutMs,
            graceMs: c.graceMs,
            recentActivityWindowMs: c.recentActivityWindowMs,
            inputGap: c.inputGap,
          },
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
        await this.#ensureShared(location)
        const sock = await this.#connectOnce(sockPath, location.runtimeKey)
        if (sock) return sock
        await delay(50)
      }
      throw new NativeError('NATIVE_CONNECT', 'Failed to connect to shared dsh-cua-native socket after retries')
    })().finally(() => {
      this.connecting = null
    })
    return this.connecting
  }

  /**
   * Queued JSONL request matching DSH NativeClient semantics, including prepare/dispatch sync and cancel.
   */
  request(method, params = {}, { signal, observePrepare, timeoutMs } = {}) {
    const run = async () => {
      if (signal?.aborted) throw new NativeError('NATIVE_CANCELLED', 'Operation was cancelled before dispatch')
      const socket = await this.ensureConnected()
      return this.#sendOnSocket(socket, method, params, { signal, observePrepare, timeoutMs })
    }
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => {})
    return next
  }

  async #sendOnSocket(socket, method, params, { signal, observePrepare, timeoutMs }) {
    const id = randomUUID()
    const payload = { id, method, params }
    if (observePrepare) payload.prepare = true
    const frame = JSON.stringify(payload) + '\n'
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
      observePrepare,
    }

    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    const effectiveTimeout = timeoutMs ?? (method === 'screenshot' ? this.config.screenshotTimeoutMs : this.config.timeoutMs)
    const timer = setTimeout(() => {
      interrupt(new NativeError('NATIVE_TIMEOUT', `Operation ${method} exceeded ${effectiveTimeout}ms`))
    }, effectiveTimeout)

    try {
      socket.write(frame)
      const result = await deferred.promise
      if (interruption) throw interruption
      return result
    } finally {
      clearTimeout(timer)
      clearTimeout(cancelTimer)
      if (signal) signal.removeEventListener('abort', onAbort)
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

    if (msg?.type === 'diagnostic') return

    if (msg?.type === 'prepare') {
      const active = this.active
      if (!active || msg.requestId !== active.id || !active.observePrepare) return
      const observed = Promise.resolve()
        .then(() => active.observePrepare(msg.pointer ? { pointer: msg.pointer } : {}))
        .catch(() => {})
      if (msg.wait) {
        void observed.then(() => {
          if (this.active === active && !active.socket.destroyed) {
            try {
              active.socket.write(JSON.stringify({ type: 'dispatch', id: active.id }) + '\n')
            } catch {}
          }
        })
      }
      return
    }

    const active = this.active
    if (!active || msg?.id !== active.id) return
    this.active = null
    if (msg.error) {
      active.reject(new NativeError(msg.error.code || 'NATIVE_ERROR', msg.error.message || 'Unknown native error'))
    } else {
      active.resolve(msg.result)
    }
  }

  async releaseHeldInputs() {
    if (!this.socket || this.socket.destroyed) return
    try {
      await this.request('releaseHeldInputs', {}, { timeoutMs: 3_000 })
    } catch {}
  }

  close() {
    this.disposed = true
    if (this.socket) {
      try { this.socket.end(); this.socket.destroy() } catch {}
      this.socket = null
    }
  }
}
