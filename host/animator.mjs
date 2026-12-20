import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Exact standalone port of @deepseek-ai/dsh-cua-animations Animator.
 * Manages dsh-cua-animator (Swift 6 + Metal WindowBorder.metal + FeedbackPointer).
 */
export class DshAnimator {
  constructor(executable, { timeoutMs = 10_000, onDiagnostic } = {}) {
    this.executable = executable
    this.timeoutMs = timeoutMs
    this.onDiagnostic = onDiagnostic ?? ((msg) => console.warn('[animator]', msg))
    this.current = null
    this.sequence = 0
    this.reducedMotion = false
    this.disposed = false
  }

  get available() {
    return existsSync(this.executable)
  }

  get running() {
    return this.current !== null
  }

  async setReducedMotion(next) {
    const flag = Boolean(next)
    if (flag === this.reducedMotion) return
    this.reducedMotion = flag
    if (this.current) {
      await this.request({ method: 'configure', reducedMotion: flag }).catch((e) => this.onDiagnostic(e.message))
    }
  }

  async point(owner, windowId, pointer) {
    if (!this.available || this.disposed) return
    return this.send({
      method: 'point',
      owner: String(owner),
      window: String(windowId),
      pointer,
      timeoutMs: this.timeoutMs,
    })
  }

  async settle(owner, windowId) {
    if (!this.available || this.disposed) return
    return this.send({
      method: 'settle',
      owner: String(owner),
      window: String(windowId),
    })
  }

  async clear(owner) {
    if (!this.current || this.disposed) return
    return this.request({ method: 'clear', owner: String(owner) }).catch((e) => this.onDiagnostic(e.message))
  }

  async send(message) {
    if (!this.current && this.reducedMotion) {
      this.request({ method: 'configure', reducedMotion: true }).catch((e) => this.onDiagnostic(e.message))
    }
    return this.request(message)
  }

  async request(message) {
    if (this.disposed) throw new Error('Animator disposed')
    if (!this.available) return
    if (!this.current) {
      this.current = this.#start()
    }
    const running = this.current
    const id = ++this.sequence
    const deferred = Promise.withResolvers()
    running.pending.set(id, deferred)
    try {
      running.child.stdin.write(JSON.stringify({ id, ...message }) + '\n')
    } catch (err) {
      running.pending.delete(id)
      throw err
    }
    if (message.method !== 'point') return deferred.promise
    const overdue = setTimeout(() => {
      void this.#stop(running)
    }, 2 * (message.timeoutMs ?? this.timeoutMs))
    return deferred.promise.finally(() => clearTimeout(overdue))
  }

  #start() {
    const child = spawn(this.executable, [], {
      cwd: dirname(this.executable),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const pending = new Map()
    const running = { child, pending, stopping: false }

    const failAll = (err) => {
      if (this.current === running) this.current = null
      for (const p of pending.values()) p.reject(err)
      pending.clear()
    }

    child.stdin.on('error', () => {})

    let partial = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      const text = partial + chunk
      const lastNewline = text.lastIndexOf('\n')
      if (lastNewline < 0) {
        partial = text
        return
      }
      partial = text.slice(lastNewline + 1)
      const lines = text.slice(0, lastNewline).split('\n')
      for (const line of lines) {
        if (!line.trim()) continue
        let reply
        try {
          reply = JSON.parse(line)
        } catch {
          void this.#stop(running)
          return
        }
        if (reply.event === 'cursor') continue
        const waiting = pending.get(reply.id)
        if (!waiting) continue
        pending.delete(reply.id)
        if (reply.error === undefined) waiting.resolve()
        else waiting.reject(new Error(`CUA_ANIMATOR_FAILED: ${reply.error}`))
      }
    })

    let stderrBuf = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk
      if (stderrBuf.length > 8192) stderrBuf = stderrBuf.slice(-8192)
      for (const line of chunk.split('\n')) {
        if (line.trim()) this.onDiagnostic(line.trim())
      }
    })

    child.on('exit', (code, signal) => {
      const detail = stderrBuf.trim() ? `: ${stderrBuf.trim().slice(-300)}` : ''
      failAll(new Error(`CUA_ANIMATOR_EXITED (${code}, ${signal})${detail}`))
    })
    child.on('error', (err) => {
      failAll(err)
    })

    return running
  }

  async #stop(running) {
    if (running.stopping) return
    running.stopping = true
    if (this.current === running) this.current = null
    for (const p of running.pending.values()) p.reject(new Error('CUA_ANIMATOR_EXITED'))
    running.pending.clear()
    try { running.child.stdin.destroy() } catch {}
    try { running.child.kill('SIGTERM') } catch {}
  }

  async dispose() {
    this.disposed = true
    if (this.current) await this.#stop(this.current)
  }
}
