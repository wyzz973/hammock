import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../settings/paths.mjs'
import { nullTracer } from '../lib/trace.mjs'
import { TO_SHELL_TYPES, normalizeShellMessage } from './shell-port.mjs'

/**
 * 原生外壳端口：由 host 启动外壳进程（shell/ 的 hammock-shell），
 *   标准输入  ← 主机的消息（contract “外壳”一段，一行一个 JSON）
 *   标准输出  → 外壳发来的消息（校验后交给 onMessage）
 *   标准错误  → 日志
 *
 * 外壳意外退出时重启一次，并重发当前状态（最后一条 state，以及还没清掉的 confirm）；胶囊藏着的，重起来接着藏（--hidden）。再退出就降级：
 * 不再启动，send 什么也不做，onDegraded 被调用（接下来怎么办由 host 定），轨迹里记 shell.degraded。
 * 稳稳跑过一阵（stableMs）才退出的，次数从头数：隔几天各崩一次不算反复退出。
 * 每次意外退出都先调 onExit（语音前台据此立刻结束对话：胶囊不在了，麦克风不能还开着）。
 *
 * 高频消息（voice_level，每秒最多 30 条）照常发、照常计数，但不进轨迹。
 *
 * 可执行文件的路径：环境变量 HAMMOCK_SHELL_PATH，缺省 shell/.build/release/hammock-shell。
 */
export const DEFAULT_SHELL_PATH = resolve(REPO_ROOT, 'shell/.build/release/hammock-shell')

/** 发得太频繁、不进轨迹的消息。 */
const UNTRACED_TYPES = new Set(['voice_level'])
/** 像个种类的名字才往日志里写。 */
const NAMED = /^[a-z_]{1,32}$/

export class NativeShellPort {
  #path
  #args
  #env
  #tracer
  #onMessage
  #onLog
  #onDegraded
  #onExit
  #maxRestarts
  #stableMs
  #now
  #spawn
  #child = null
  #launchedAt = 0
  #restarts = 0
  #stopping = false
  #degraded = false
  #lastState = null
  #pendingConfirm = null
  /** 胶囊藏着没有，以外壳发来的 capsule 为准。 */
  #hidden
  #buffer = ''
  #sent = new Map()
  #exitWaiters = new Set()

  /**
   * @param {Object} [deps]
   * @param {string} [deps.shellPath]
   * @param {string[]} [deps.args]
   * @param {boolean} [deps.hidden]                     起来时胶囊藏着（主机意外没了，重起的这一份）
   * @param {Object} [deps.env]
   * @param {Object} [deps.tracer]
   * @param {(msg:Object)=>void} [deps.onMessage]       外壳 → 主机（已校验）
   * @param {(line:string)=>void} [deps.onLog]          标准错误和协议问题
   * @param {()=>void} [deps.onDegraded]
   * @param {(info:{code:number|null, signal:string|null, restarting:boolean})=>void} [deps.onExit]   外壳意外退出（重启或降级之前）
   * @param {number} [deps.maxRestarts]                 缺省 1
   * @param {number} [deps.stableMs]                    撑过这么久才算稳定（和启动器看主机的那条规矩一样长）
   * @param {()=>number} [deps.now]                     测试用
   * @param {typeof spawn} [deps.spawnImpl]             测试用
   */
  constructor({ shellPath = process.env.HAMMOCK_SHELL_PATH || DEFAULT_SHELL_PATH, args = [], hidden = false, env = process.env, tracer = nullTracer,
    onMessage = null, onLog = (line) => console.warn('[hammock-shell]', line), onDegraded = null, onExit = null, maxRestarts = 1, stableMs = 60_000, now = Date.now, spawnImpl = spawn } = {}) {
    this.#path = shellPath
    this.#args = args
    this.#hidden = hidden
    this.#env = env
    this.#tracer = tracer
    this.#onMessage = onMessage
    this.#onLog = onLog
    this.#onDegraded = onDegraded
    this.#onExit = onExit
    this.#maxRestarts = maxRestarts
    this.#stableMs = stableMs
    this.#now = now
    this.#spawn = spawnImpl
  }

  set onMessage(fn) { this.#onMessage = fn }
  set onExit(fn) { this.#onExit = fn }

  /** 外壳进程是否在跑。 */
  get alive() { return Boolean(this.#child && this.#child.exitCode === null && this.#child.signalCode === null) }
  /** 是否已经降级（外壳反复退出，不再启动）。 */
  get degraded() { return this.#degraded }
  get pid() { return this.#child?.pid ?? null }
  /** 每种消息发了几条（诊断和测试用）。 */
  get sentCounts() { return Object.fromEntries(this.#sent) }

  start() {
    if (this.#child || this.#degraded) return this
    this.#stopping = false
    this.#launch()
    return this
  }

  #launch() {
    let child
    try {
      child = this.#spawn(this.#path, [...this.#args, ...(this.#hidden ? ['--hidden'] : [])], { env: this.#env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      this.#onLog?.(`启动失败：${err?.message ?? err}`)
      this.#exited(null, { code: null, signal: null, error: err })
      return
    }
    this.#child = child
    this.#launchedAt = this.#now()
    this.#buffer = ''
    this.#tracer.event('shell.start', { pid: child.pid ?? null, restarts: this.#restarts })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => this.#onStdout(chunk))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { for (const line of String(chunk).split('\n')) if (line.trim()) this.#onLog?.(line.slice(0, 2000)) })
    child.stdin.on('error', () => {})
    child.on('error', (err) => {
      this.#onLog?.(`进程出错：${err?.message ?? err}`)
      // 启动失败（例如找不到可执行文件）时不一定有 exit 事件；#exited 自己防重入
      if (this.#child === child) this.#exited(child, { code: null, signal: null, error: err })
    })
    child.on('exit', (code, signal) => this.#exited(child, { code, signal }))
    // 重启之后补发当前状态：外壳从头开始，不知道之前发生了什么。
    if (this.#restarts > 0) {
      const resent = []
      if (this.#lastState && this.#write(this.#lastState)) resent.push('state')
      if (this.#pendingConfirm && this.#write(this.#pendingConfirm)) resent.push('confirm')
      this.#tracer.event('shell.resend', { types: resent })
    }
  }

  #exited(child, { code, signal, error }) {
    if (child && this.#child !== child) return
    this.#child = null
    for (const w of [...this.#exitWaiters]) w()
    if (this.#stopping) return
    this.#tracer.event('shell.exit', { code: code ?? null, signal: signal ?? null, error: error ? String(error.message ?? error).slice(0, 200) : undefined })
    if (child && this.#now() - this.#launchedAt >= this.#stableMs) this.#restarts = 0
    try { this.#onExit?.({ code: code ?? null, signal: signal ?? null, restarting: this.#restarts < this.#maxRestarts }) } catch {}
    if (this.#restarts < this.#maxRestarts) {
      this.#restarts++
      this.#tracer.event('shell.restart', { attempt: this.#restarts })
      setTimeout(() => { if (!this.#stopping && !this.#degraded) this.#launch() }, 100).unref?.()
      return
    }
    this.#degraded = true
    this.#tracer.event('shell.degraded', { restarts: this.#restarts })
    this.#onLog?.('外壳反复退出，不再起它')
    try { this.#onDegraded?.() } catch {}
  }

  #onStdout(chunk) {
    this.#buffer += chunk
    let newline
    while ((newline = this.#buffer.indexOf('\n')) >= 0) {
      const line = this.#buffer.slice(0, newline).trim()
      this.#buffer = this.#buffer.slice(newline + 1)
      if (!line) continue
      let msg, type
      try {
        const raw = JSON.parse(line)
        type = raw?.type
        msg = normalizeShellMessage(raw)
      } catch {
        // 不写原文，也不写报错：里面可能是他说的话，JSON 的报错会引着原文
        const bytes = Buffer.byteLength(line)
        if (typeof type !== 'string' || !NAMED.test(type)) type = null
        this.#onLog?.(`看不懂外壳的一行（${type ?? '说不出是哪一种'}，${bytes} 字节）`)
        this.#tracer.event('shell.bad_message', { type, bytes })
        continue
      }
      this.#tracer.event('shell.receive', { type: msg.type })
      if (msg.type === 'capsule') this.#hidden = msg.hidden
      try { this.#onMessage?.(msg) } catch (err) { this.#onLog?.(`处理外壳消息出错：${err?.message ?? err}`) }
    }
  }

  #write(msg) {
    const child = this.#child
    if (!child || !child.stdin.writable) return false
    try {
      child.stdin.write(JSON.stringify(msg) + '\n')
      return true
    } catch {
      return false
    }
  }

  /** 主机 → 外壳。外壳没在跑（重启中或已降级）时只记下 state 和 confirm，重启后补发。 */
  send(msg) {
    if (!msg || !TO_SHELL_TYPES.includes(msg.type)) throw new TypeError(`未知的主机→外壳消息：${msg?.type}`)
    if (msg.type === 'state') this.#lastState = msg
    if (msg.type === 'confirm') this.#pendingConfirm = msg
    if (msg.type === 'confirm_clear' && this.#pendingConfirm?.id === msg.id) this.#pendingConfirm = null
    if (this.#degraded) return false
    const ok = this.#write(msg)
    if (ok) {
      this.#sent.set(msg.type, (this.#sent.get(msg.type) ?? 0) + 1)
      if (!UNTRACED_TYPES.has(msg.type)) this.#tracer.event('shell.send', { type: msg.type })
    }
    return ok
  }

  /** 关掉外壳：关标准输入（外壳读到结尾就退出），超时再结束进程。 */
  async stop({ timeoutMs = 2000 } = {}) {
    this.#stopping = true
    const child = this.#child
    if (!child) return
    const exited = new Promise((r) => { this.#exitWaiters.add(r) })
    try { child.stdin.end() } catch {}
    const timer = setTimeout(() => { try { child.kill('SIGTERM') } catch {} }, timeoutMs)
    timer.unref?.()
    await Promise.race([exited, new Promise((r) => setTimeout(r, timeoutMs + 1000).unref?.())])
    clearTimeout(timer)
  }
}
