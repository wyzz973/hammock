import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../settings/paths.mjs'
import { nullTracer } from '../lib/trace.mjs'

/**
 * 音频进程的端口（contract.mjs 的“音频进程”一段）：主机这边唯一和 hammock-audio 说话的地方。
 *   标准输入  ← 主机的命令（一行一个 JSON；声音是 base64 的 PCM16）
 *   标准输出  → 音频进程的消息（hello、status、audio、played、level、ear、heard、clipped、silent、error）
 *   标准错误  → 日志
 *
 * 第一次 start 时才启动进程。对话中意外退出：重启一次并补发 start（以及静音、暂时不听的状态）；
 * 再退出就放弃：start 返回 mic 'error'，发 'exit'。之后再调用 start 会重新试（等于用户又点了一次麦克风）。
 * 稳稳跑过一阵（stableMs）才退出的，次数从头数：一次对话可以开好几天，隔几天各崩一次不算反复退出。
 *
 * 声音和本机听写听到的字不进轨迹、不进日志：轨迹里只有条数、时长和状态。
 * 进程来不及读时不让内存无限涨：写不进去的播放声音在端口里排队，超过上限就丢最旧的并记一条日志；
 * 控制消息（start、stop、end、clear、mute、gate）从不丢。
 *
 * 对约定的补充（音频进程和端口之间，语音前台看不到）：
 *   音频进程在等用户答系统的麦克风询问时发 { type: 'permission', mic: 'asking' }：端口把 start 的超时放宽到 permissionTimeoutMs，
 *   并发一个 'permission' 事件。clear 的回答一定有且只有一条 played（done 为 false），没有在放的句子时 stream 是空字符串，
 *   端口据此返回 null。另外还会发 'error' 事件（音频进程报的错）。
 *
 * 'clipped'：暂时不听放开时用户的话已经说了一半，音频进程没把剩下的送来，停一下之后才接着送（开没开听写都一样）。
 *   报到这边时又不听了、静音了、停了，就不往外发：这时请用户再说一遍，说了也没人听。
 * 'silent'：麦克风开着，收到的一直全是 0。说的是设备，和我们这会儿听不听无关：静音着、暂时不听也往外发，只有停了之后不发。
 *
 * 本机听写（start 带了 ear）：'ear' 说开好了没有，'heard' 是听到的字，原样往外发，只管两件事——
 *   静音、暂时不听、停了之后，路上还没到的一律不发；
 *   编号 n 一直往上走：音频进程重启后它自己从 0 数起，端口接着上次的数，并且跳一个。n 跳号的意思都一样：中间少听了一段。
 *
 * 只收不放（docs/dev/screen.md 第 4 节，start 带 output: false）：只开麦克风，不碰扬声器，也不开系统的语音处理（没有回声消除，
 *   它会压低别的应用的声音）。播放那几条照收，不出声。听写再带上 speaking，多两样：
 *   'speaking'：开口、停下（停顿满了 endMs）时各报一条，比字早。静音、暂时不听时“开口”不发，“停下”照发，免得以为一直有人在说。
 *   'heard' 的定稿可以是空的：先给过没定稿的字、最后什么也不是（把关门声听成了“嗯”），收回。这样 n 跳号就只剩一种意思：真的漏听了一段。
 *
 * 可执行文件的路径：环境变量 HAMMOCK_AUDIO_PATH，缺省 audio/.build/release/hammock-audio。
 */
export const DEFAULT_AUDIO_PATH = resolve(REPO_ROOT, 'audio/.build/release/hammock-audio')

const AUDIO_EVENTS = Object.freeze(['frame', 'level', 'played', 'status', 'permission', 'ear', 'heard', 'speaking', 'clipped', 'silent', 'error', 'exit'])
const MIC_STATES = ['ok', 'denied', 'unavailable', 'error']
const ROUTES = ['speaker', 'headphones', 'bluetooth', 'unknown']
/** 停顿多久算一段结束，音频进程收的范围（audio/ 的 Protocol.swift）。 */
const EAR_END_MS = [100, 3000]

export class AudioPort {
  #path
  #args
  #env
  #tracer
  #onLog
  #spawn
  #startTimeoutMs
  #permissionTimeoutMs
  #clearTimeoutMs
  #maxQueuedPlayBytes
  #maxRestarts
  #stableMs
  #now
  #stopTimeoutMs

  #child = null
  #launchedAt = 0
  #buffer = ''
  #listeners = new Map()
  #queue = []
  #queuedPlayBytes = 0
  #dropEpisode = null
  #session = null
  #listening = false
  #muted = false
  #gated = false
  #pendingStart = null
  #pendingClears = []
  #restarts = 0
  #disposed = false
  #down = false
  #playSeq = new Map()
  #hello = null
  #counts = { frames: 0, levels: 0, playChunks: 0, playBytes: 0, droppedPlay: 0, ignoredFrames: 0, heard: 0, ignoredHeard: 0 }
  #heardBase = 0   // 现在这个进程的 n 要加上多少
  #heardLast = -1  // 发出去的最大的 n
  #exitWaiters = new Set()
  #unknownTypes = new Set()

  /**
   * @param {Object} [deps]
   * @param {string} [deps.helperPath]
   * @param {string[]} [deps.args]
   * @param {Object} [deps.env]
   * @param {Object} [deps.tracer]
   * @param {(line:string)=>void} [deps.onLog]           标准错误和协议问题（不含声音）
   * @param {typeof spawn} [deps.spawnImpl]              测试用
   * @param {number} [deps.startTimeoutMs]               等第一条 status，缺省 10 秒（新编的可执行文件第一次启动时系统要先检查，本机实测约半秒）
   * @param {number} [deps.permissionTimeoutMs]          在等用户答麦克风询问时，缺省 120 秒
   * @param {number} [deps.clearTimeoutMs]               等 clear 的回答，缺省 1 秒
   * @param {number} [deps.maxQueuedPlayBytes]           端口里排队的播放声音上限（编码后的字节），缺省 2 MB（约 30 秒）。
   *                                                      写给进程的标准输入一旦要等 drain（Node 的缓冲到了 16 KB），后面的就在端口里排队
   * @param {number} [deps.maxRestarts]                  对话中意外退出时重启几次，缺省 1
   * @param {number} [deps.stableMs]                     撑过这么久才算稳定，缺省一分钟（和外壳进程、断线重连的规矩一样长）
   * @param {()=>number} [deps.now]                      测试用
   */
  constructor({
    helperPath = process.env.HAMMOCK_AUDIO_PATH || DEFAULT_AUDIO_PATH, args = [], env = process.env, tracer = nullTracer,
    onLog = (line) => console.warn('[hammock-audio]', line), spawnImpl = spawn,
    startTimeoutMs = 10_000, permissionTimeoutMs = 120_000, clearTimeoutMs = 1_000,
    maxQueuedPlayBytes = 2 * 1024 * 1024, maxRestarts = 1, stableMs = 60_000, now = Date.now, stopTimeoutMs = 2_000,
  } = {}) {
    this.#path = helperPath
    this.#args = args
    this.#env = env
    this.#tracer = tracer
    this.#onLog = onLog
    this.#spawn = spawnImpl
    this.#startTimeoutMs = startTimeoutMs
    this.#permissionTimeoutMs = permissionTimeoutMs
    this.#clearTimeoutMs = clearTimeoutMs
    this.#maxQueuedPlayBytes = maxQueuedPlayBytes
    this.#maxRestarts = maxRestarts
    this.#stableMs = stableMs
    this.#now = now
    this.#stopTimeoutMs = stopTimeoutMs
  }

  /** 进程是否在跑。 */
  get alive() { return Boolean(this.#child && this.#child.exitCode === null && this.#child.signalCode === null) }
  get pid() { return this.#child?.pid ?? null }
  /** 进程报上来的 hello（pid、version、identity）。 */
  get hello() { return this.#hello }
  /** 诊断和测试用的计数（不含声音内容）。 */
  get counts() { return { ...this.#counts, queuedPlayBytes: this.#queuedPlayBytes, queued: this.#queue.length } }

  on(type, listener) {
    if (!AUDIO_EVENTS.includes(type)) throw new TypeError(`未知的音频事件：${type}`)
    if (typeof listener !== 'function') throw new TypeError('listener 必须是函数')
    if (!this.#listeners.has(type)) this.#listeners.set(type, new Set())
    this.#listeners.get(type).add(listener)
    return () => this.#listeners.get(type)?.delete(listener)
  }

  #emit(type, payload) {
    for (const l of [...(this.#listeners.get(type) ?? [])]) {
      try { l(payload) } catch (err) { this.#log(`处理音频事件 ${type} 出错：${err?.message ?? err}`) }
    }
  }

  #log(line) {
    try { this.#onLog?.(line) } catch {}
  }

  // ───────────────────────── 对外的方法 ─────────────────────────

  /**
   * 开麦克风、开始上送。返回音频进程报上来的第一条 status；mic 不是 'ok' 时不抛错。
   * @param {Object} o
   * @param {number} o.inputRate
   * @param {number} o.outputRate
   * @param {number} [o.frameMs]
   * @param {boolean} [o.output]   false：只收不放
   * @param {{ locale: string, endMs: number, speaking?: boolean } | null} [o.ear]   同时开本机听写；开没开成另外由 'ear' 事件报，
   *                               不影响这里的返回。speaking：还要 'speaking' 事件
   * @returns {Promise<{ mic: string, aec: boolean, route: string, detail?: string }>}
   */
  async start({ inputRate, outputRate, frameMs = 20, output = true, ear = null } = {}) {
    for (const [name, v] of Object.entries({ inputRate, outputRate, frameMs })) {
      if (!Number.isInteger(v) || v <= 0) throw new TypeError(`start 的 ${name} 要是正整数`)
    }
    if (ear !== null && (typeof ear !== 'object' || typeof ear.locale !== 'string' || !ear.locale || !Number.isInteger(ear.endMs) || ear.endMs < EAR_END_MS[0] || ear.endMs > EAR_END_MS[1])) {
      throw new TypeError(`start 的 ear 要是 { locale, endMs }，endMs 是 ${EAR_END_MS[0]} 到 ${EAR_END_MS[1]} 的整数`)
    }
    if (typeof output !== 'boolean') throw new TypeError('start 的 output 要是 true 或 false')
    if (ear && ear.speaking !== undefined && typeof ear.speaking !== 'boolean') throw new TypeError('start 的 ear.speaking 要是 true 或 false')
    if (this.#disposed) return statusOf('error', '音频端口已经关闭')
    if (!existsSync(this.#path)) {
      const detail = `找不到音频进程 ${this.#path}：先运行 scripts/build-audio.sh`
      this.#tracer.event('audio.unavailable', { reason: 'missing_executable' })
      return statusOf('unavailable', detail)
    }
    this.#session = {
      inputRate, outputRate, frameMs, ...(output ? {} : { output: false }),
      ...(ear ? { ear: { locale: ear.locale, endMs: ear.endMs, ...(ear.speaking ? { speaking: true } : {}) } } : {}),
    }
    if (this.#down) { this.#down = false; this.#restarts = 0 }
    this.#listening = true
    if (!this.#child) this.#launch()
    if (!this.#child) {
      this.#session = null
      this.#listening = false
      return statusOf('error', '音频进程启动失败')
    }
    this.#tracer.event('audio.start', { ...this.#session })
    const pending = this.#pendingStart ?? this.#newPendingStart()
    this.#sendStart()
    return pending.promise
  }

  /** 排队播放一段声音。pcm：PCM16 单声道，start 时的 outputRate。没在对话中时丢掉，返回 false。 */
  play(stream, pcm) {
    if (typeof stream !== 'string' || !stream) throw new TypeError('play 的 stream 要是非空字符串')
    if (!(pcm instanceof Uint8Array)) throw new TypeError('play 的 pcm 要是 Buffer')
    if (!this.#child || !this.#session) { this.#counts.droppedPlay++; return false }
    if (pcm.byteLength === 0) return true
    const seq = this.#playSeq.get(stream) ?? 0
    this.#playSeq.set(stream, seq + 1)
    const b64 = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64')
    const line = `{"type":"play","stream":${JSON.stringify(stream)},"seq":${seq},"pcm":"${b64}"}`
    this.#counts.playChunks++
    this.#counts.playBytes += pcm.byteLength
    this.#enqueue({ line, play: true, stream, bytes: line.length })
    return true
  }

  /** 这一句的声音发完了：放完之后会有 played（done 为 true）。 */
  end(stream) {
    if (typeof stream !== 'string' || !stream) throw new TypeError('end 的 stream 要是非空字符串')
    if (!this.#child || !this.#session) return
    this.#enqueue({ line: JSON.stringify({ type: 'end', stream }), play: false, stream })
  }

  /**
   * 立刻停掉还没放完的声音（60 毫秒淡出）。返回被清掉的那一句实际放出的毫秒数；没有在放时是 null。
   * 端口里还没写给进程的这一句（不给 stream 时是所有句子）的声音直接丢掉，不再写过去。
   * @returns {Promise<{ stream: string, ms: number } | null>}
   */
  clear(stream) {
    if (stream !== undefined && stream !== null && (typeof stream !== 'string' || !stream)) throw new TypeError('clear 的 stream 要是非空字符串或不给')
    if (!this.#child || !this.#session) return Promise.resolve(null)
    const target = stream ?? null
    const before = this.#queue.length
    this.#queue = this.#queue.filter((item) => {
      const hit = item.stream !== undefined && (target === null || item.stream === target)
      if (hit && item.play) this.#queuedPlayBytes -= item.bytes
      return !hit
    })
    const dropped = before - this.#queue.length
    return new Promise((resolvePromise) => {
      const entry = { resolve: resolvePromise, timer: null, settled: false, stream: target, dropped }
      entry.timer = setTimeout(() => {
        if (entry.settled) return
        entry.settled = true
        this.#tracer.event('audio.clear', { stream: target, ms: null, timedOut: true })
        this.#log(`clear 在 ${this.#clearTimeoutMs} 毫秒内没有回答`)
        resolvePromise(null)
      }, this.#clearTimeoutMs)
      entry.timer.unref?.()
      this.#pendingClears.push(entry)
      this.#enqueue({ line: JSON.stringify(target === null ? { type: 'clear' } : { type: 'clear', stream: target }), play: false })
    })
  }

  setMuted(muted) {
    this.#muted = Boolean(muted)
    if (this.#child) this.#enqueue({ line: JSON.stringify({ type: 'mute', muted: this.#muted }), play: false })
  }

  setGated(gated) {
    this.#gated = Boolean(gated)
    if (this.#child) this.#enqueue({ line: JSON.stringify({ type: 'gate', gated: this.#gated }), play: false })
  }

  /** 关麦克风、停播放。进程留着，下一次 start 很快。 */
  async stop() {
    const wasActive = Boolean(this.#session) || Boolean(this.#pendingStart)
    this.#session = null
    this.#listening = false
    this.#muted = false
    this.#gated = false
    this.#playSeq.clear()
    this.#dropQueuedPlay()
    this.#settleStart(statusOf('error', '还没接通就停止了'))
    this.#settleClears()
    if (wasActive) {
      this.#tracer.event('audio.stop', { frames: this.#counts.frames, playChunks: this.#counts.playChunks, droppedPlay: this.#counts.droppedPlay })
    }
    if (this.#child) this.#enqueue({ line: '{"type":"stop"}', play: false })
  }

  /** 结束进程：先 stop，再关标准输入（进程读到结尾就收尾退出），超时再结束进程。 */
  async dispose() {
    if (this.#disposed && !this.#child) return
    await this.stop()
    this.#disposed = true
    const child = this.#child
    if (!child) return
    const exited = new Promise((r) => { this.#exitWaiters.add(r) })
    try { child.stdin.end() } catch {}
    const term = setTimeout(() => { try { child.kill('SIGTERM') } catch {} }, this.#stopTimeoutMs)
    const kill = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, this.#stopTimeoutMs + 1000)
    term.unref?.()
    kill.unref?.()
    await Promise.race([exited, new Promise((r) => setTimeout(r, this.#stopTimeoutMs + 2000).unref?.())])
    clearTimeout(term)
    clearTimeout(kill)
  }

  // ───────────────────────── 进程 ─────────────────────────

  #launch() {
    let child
    try {
      child = this.#spawn(this.#path, this.#args, { env: this.#env, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      this.#log(`启动音频进程失败：${err?.message ?? err}`)
      this.#tracer.event('audio.exit', { code: null, signal: null, error: String(err?.message ?? err).slice(0, 200) })
      return
    }
    this.#child = child
    this.#launchedAt = this.#now()
    this.#buffer = ''
    this.#heardBase = this.#heardLast < 0 ? 0 : this.#heardLast + 2
    this.#tracer.event('audio.spawn', { pid: child.pid ?? null, restarts: this.#restarts })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { if (this.#child === child) this.#onStdout(chunk) })
    child.stdout.on('error', () => {})
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      for (const line of String(chunk).split('\n')) if (line.trim()) this.#log(line.slice(0, 2000))
    })
    child.stderr.on('error', () => {})
    child.stdin.on('error', () => {})
    child.stdin.on('drain', () => { if (this.#child === child) this.#pump() })
    child.on('error', (err) => {
      this.#log(`音频进程出错：${err?.message ?? err}`)
      if (this.#child === child) this.#exited(child, { code: null, signal: null, error: err })
    })
    child.on('exit', (code, signal) => this.#exited(child, { code, signal }))
  }

  #exited(child, { code, signal, error }) {
    if (this.#child !== child) return
    this.#child = null
    this.#buffer = ''
    this.#queue = []
    this.#queuedPlayBytes = 0
    this.#playSeq.clear()
    for (const w of [...this.#exitWaiters]) w()
    this.#exitWaiters.clear()
    this.#settleClears()
    if (this.#disposed) return
    this.#tracer.event('audio.exit', { code: code ?? null, signal: signal ?? null, error: error ? String(error.message ?? error).slice(0, 200) : undefined })
    this.#log(`音频进程退出了（退出码 ${code ?? '无'}，信号 ${signal ?? '无'}）`)
    if (this.#now() - this.#launchedAt >= this.#stableMs) this.#restarts = 0
    if (!this.#session) return   // 对话没开着：下次 start 再启动
    if (this.#restarts < this.#maxRestarts) {
      this.#restarts++
      this.#tracer.event('audio.restart', { attempt: this.#restarts })
      setTimeout(() => {
        if (!this.#session || this.#disposed || this.#child) return
        this.#launch()
        if (this.#child) this.#sendStart()
      }, 100).unref?.()
      return
    }
    this.#down = true
    this.#session = null
    this.#listening = false
    this.#tracer.event('audio.degraded', { restarts: this.#restarts })
    this.#log('音频进程反复退出，不再重启')
    this.#settleStart(statusOf('error', `音频进程反复退出（退出码 ${code ?? '无'}，信号 ${signal ?? '无'}）`))
    this.#emit('exit', { code: code ?? null, signal: signal ?? null })
  }

  /** 补发 start（以及静音、暂时不听的状态）。 */
  #sendStart() {
    const s = this.#session
    if (!s) return
    this.#enqueue({ line: JSON.stringify({ type: 'start', ...s }), play: false })
    if (this.#muted) this.#enqueue({ line: '{"type":"mute","muted":true}', play: false })
    if (this.#gated) this.#enqueue({ line: '{"type":"gate","gated":true}', play: false })
  }

  #newPendingStart() {
    const entry = { promise: null, resolve: null, timer: null }
    entry.promise = new Promise((r) => { entry.resolve = r })
    this.#armStartTimer(entry, this.#startTimeoutMs)
    this.#pendingStart = entry
    return entry
  }

  #armStartTimer(entry, ms) {
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      if (this.#pendingStart !== entry) return
      this.#tracer.event('audio.start_timeout', { ms })
      this.#log(`音频进程 ${Math.round(ms / 1000)} 秒内没有报告麦克风状态`)
      this.#settleStart(statusOf('error', `音频进程 ${Math.round(ms / 1000)} 秒内没有回应`))
    }, ms)
    entry.timer.unref?.()
  }

  #settleStart(status) {
    const entry = this.#pendingStart
    if (!entry) return
    this.#pendingStart = null
    clearTimeout(entry.timer)
    entry.resolve(status)
  }

  #settleClears() {
    const pending = this.#pendingClears
    this.#pendingClears = []
    for (const entry of pending) {
      clearTimeout(entry.timer)
      if (!entry.settled) { entry.settled = true; entry.resolve(null) }
    }
  }

  // ───────────────────────── 读 ─────────────────────────

  #onStdout(chunk) {
    this.#buffer += chunk
    let newline
    while ((newline = this.#buffer.indexOf('\n')) >= 0) {
      const line = this.#buffer.slice(0, newline).trim()
      this.#buffer = this.#buffer.slice(newline + 1)
      if (!line) continue
      let msg = null
      try { msg = JSON.parse(line) } catch {}
      if (typeof msg?.type !== 'string') {
        // 不写原文，也不写报错：里面可能是一帧声音、他说的话，JSON 的报错会引着原文
        const bytes = Buffer.byteLength(line)
        this.#log(`看不懂音频进程的一行（${bytes} 字节）`)
        this.#tracer.event('audio.bad_message', { bytes })
        continue
      }
      try { this.#handle(msg) } catch (err) { this.#log(`处理音频进程的 ${msg.type} 出错：${err?.message ?? err}`) }
    }
  }

  #handle(msg) {
    switch (msg.type) {
      case 'hello':
        this.#hello = { pid: msg.pid ?? null, version: msg.version ?? null, identity: msg.identity ?? null }
        this.#tracer.event('audio.hello', this.#hello)
        return
      case 'status': {
        const status = normalizeStatus(msg)
        this.#tracer.event('audio.status', { mic: status.mic, aec: status.aec, route: status.route, detail: status.detail?.slice(0, 200) })
        this.#settleStart(status)
        this.#emit('status', status)
        return
      }
      case 'permission':
        if (this.#pendingStart) this.#armStartTimer(this.#pendingStart, this.#permissionTimeoutMs)
        this.#tracer.event('audio.permission', { mic: msg.mic ?? null })
        this.#emit('permission', { mic: msg.mic ?? 'asking' })
        return
      case 'audio': {
        if (!this.#listening) { this.#counts.ignoredFrames++; return }
        if (typeof msg.pcm !== 'string') return
        this.#counts.frames++
        this.#emit('frame', { pcm: Buffer.from(msg.pcm, 'base64'), seq: Number.isInteger(msg.seq) ? msg.seq : null })
        return
      }
      case 'level':
        if (!this.#listening) return
        this.#counts.levels++
        this.#emit('level', { input: unit(msg.input), output: unit(msg.output) })
        return
      case 'ear': {
        if (!this.#session?.ear) return
        const state = msg.state === 'ok' ? 'ok' : 'unavailable'
        const detail = typeof msg.detail === 'string' && msg.detail ? { detail: msg.detail } : {}
        this.#tracer.event('audio.ear', { state, detail: detail.detail?.slice(0, 200) })
        this.#emit('ear', { state, ...detail })
        return
      }
      case 'heard': {
        // 静音、暂时不听的命令还在路上时，音频进程可能正好发出来一条：这边已经不听了，不能再往外发。
        if (!this.#session?.ear || this.#muted || this.#gated) { this.#counts.ignoredHeard++; return }
        if (!Number.isInteger(msg.n) || msg.n < 0 || typeof msg.text !== 'string') return
        if (!msg.text && !(msg.final === true && this.#session.ear.speaking)) return
        this.#counts.heard++
        const n = this.#heardBase + msg.n
        this.#heardLast = Math.max(this.#heardLast, n)
        this.#emit('heard', { n, text: msg.text, final: msg.final === true, silenceMs: Number.isFinite(msg.silenceMs) ? Math.max(0, Math.round(msg.silenceMs)) : 0 })
        return
      }
      case 'speaking': {
        if (!this.#session?.ear?.speaking || typeof msg.speaking !== 'boolean') return
        if (msg.speaking && (this.#muted || this.#gated)) return
        this.#emit('speaking', { speaking: msg.speaking })
        return
      }
      case 'clipped':
        if (!this.#listening || this.#muted || this.#gated) return
        this.#tracer.event('audio.clipped')
        this.#emit('clipped', {})
        return
      case 'silent':
        if (!this.#listening) return
        this.#tracer.event('audio.silent')
        this.#emit('silent', {})
        return
      case 'played': {
        const stream = typeof msg.stream === 'string' ? msg.stream : ''
        const ms = Number.isFinite(msg.ms) ? Math.max(0, Math.round(msg.ms)) : 0
        const done = msg.done === true
        if (!done) {
          // clear 的回答：按顺序对上最早那个还在等的 clear（超时的那个也占位，免得对错）。
          const entry = this.#pendingClears.shift()
          if (entry) {
            clearTimeout(entry.timer)
            if (!entry.settled) {
              entry.settled = true
              const result = stream ? { stream, ms } : null
              this.#tracer.event('audio.clear', { stream: entry.stream, ms: result?.ms ?? null, timedOut: false, droppedQueued: entry.dropped })
              entry.resolve(result)
            }
          }
        }
        if (stream) this.#emit('played', { stream, ms, done })
        return
      }
      case 'error':
        this.#log(`音频进程报错：${String(msg.code ?? '')} ${String(msg.message ?? '').slice(0, 300)}`)
        this.#tracer.event('audio.error', { code: String(msg.code ?? '').slice(0, 60) })
        this.#emit('error', { code: String(msg.code ?? ''), message: String(msg.message ?? '') })
        return
      default:
        if (!this.#unknownTypes.has(msg.type)) {
          this.#unknownTypes.add(msg.type)
          this.#log(`音频进程发来不认识的消息：${String(msg.type).slice(0, 40)}`)
        }
    }
  }

  // ───────────────────────── 写 ─────────────────────────

  #enqueue(item) {
    this.#queue.push(item)
    if (item.play) {
      this.#queuedPlayBytes += item.bytes
      if (this.#queuedPlayBytes > this.#maxQueuedPlayBytes) this.#trimQueue()
    }
    this.#pump()
  }

  /** 排队的播放声音超过上限：丢最旧的，直到回到上限以内。一段拥堵只记一条日志。 */
  #trimQueue() {
    let items = 0
    let bytes = 0
    while (this.#queuedPlayBytes > this.#maxQueuedPlayBytes) {
      const index = this.#queue.findIndex((i) => i.play)
      if (index < 0) break
      const [item] = this.#queue.splice(index, 1)
      this.#queuedPlayBytes -= item.bytes
      items++
      bytes += item.bytes
    }
    if (!items) return
    this.#counts.droppedPlay += items
    if (!this.#dropEpisode) {
      this.#dropEpisode = { items: 0, bytes: 0 }
      this.#log(`音频进程来不及读，开始丢最旧的播放声音（端口里排队超过 ${Math.round(this.#maxQueuedPlayBytes / 1024)} KB）`)
    }
    this.#dropEpisode.items += items
    this.#dropEpisode.bytes += bytes
  }

  #pump() {
    const child = this.#child
    if (!child) return
    while (this.#queue.length) {
      if (!child.stdin.writable) return
      if (child.stdin.writableNeedDrain) return   // 等 drain：Node 的缓冲满了，后面的留在端口里（这里才丢得掉）
      const item = this.#queue.shift()
      if (item.play) this.#queuedPlayBytes -= item.bytes
      try { child.stdin.write(item.line + '\n') } catch { return }
    }
    if (this.#dropEpisode) {
      this.#tracer.event('audio.dropped', { items: this.#dropEpisode.items, bytes: this.#dropEpisode.bytes })
      this.#log(`拥堵过去了：一共丢了 ${this.#dropEpisode.items} 段播放声音`)
      this.#dropEpisode = null
    }
  }

  #dropQueuedPlay() {
    this.#queue = this.#queue.filter((i) => !i.play)
    this.#queuedPlayBytes = 0
  }
}

function statusOf(mic, detail) {
  return { mic, aec: false, route: 'unknown', detail }
}

function unit(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(1, Math.max(0, n))
}

function normalizeStatus(msg) {
  const status = {
    mic: MIC_STATES.includes(msg.mic) ? msg.mic : 'error',
    aec: msg.aec === true,
    route: ROUTES.includes(msg.route) ? msg.route : 'unknown',
  }
  if (typeof msg.detail === 'string' && msg.detail) status.detail = msg.detail
  else if (!MIC_STATES.includes(msg.mic)) status.detail = `音频进程报了不认识的麦克风状态：${String(msg.mic).slice(0, 40)}`
  return status
}
