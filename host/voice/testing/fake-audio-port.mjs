import { appendFileSync } from 'node:fs'

/**
 * 假的 AudioPort（contract：语音前台只用这个接口，测试时换成假的）。不起进程，不碰麦克风和扬声器。
 *
 *   const audio = new FakeAudioPort({ status?: { mic, aec, route }, startError? })
 *   audio.calls       语音前台对它做的每件事：{ method, … }；play 只记 stream 和字节数
 *   audio.streams     正在放的句子：stream → { bytes, ended }
 *   audio.nextClear   指定下一次 clear() 的返回（{ stream, ms } 或 null）；不指定时按那一句已经排队的字节数算
 *   audio.holdStart() 下一次 start() 先挂着（模拟等用户答麦克风授权），返回 { release(status?) }
 *   audio.holdDispose()   dispose() 先挂着（进程还没退干净），返回 { release() }
 *   便捷：frame()、level(input, output)、finish(stream)（这一句放完了）、exit(code)、setStatus(status)、
 *         ear(state, detail?)、heard(text, { final?, silenceMs?, n? })（本机听写听到了一段；定稿一次 n 加一，给了 n 就从那儿接着数）、
 *         speaking(on)（start 的 ear 带了 speaking：开口、停下）、
 *         clipped()（恢复听的时候用户的话已经说了一半）、silent()（麦克风开着，收到的一直全是 0）
 *
 * 和真的音频进程一样：clear() 之后也发一个 played（done 为 false）；autoFinishMs 不为 null 时，end(stream) 之后过这么久
 * 自动报这一句放完（played，done 为 true）；start() 带了 ear 就接着报一条 'ear'（状态用构造参数 ear，缺省 { state: 'ok' }；
 * null 是先不报，由测试自己报）。
 *
 * 当作模块整体替换 host/voice/audio-port.mjs（主机的测试钩子 HAMMOCK_AUDIO_MODULE）：导出 AudioPort，
 *   FAKE_AUDIO_STATUS  JSON：start() 返回的状态（缺省 { mic: 'ok', aec: true, route: 'headphones' }）
 *   FAKE_AUDIO_LOG     文件路径：每个调用追加一行 JSON
 */

const DEFAULT_STATUS = Object.freeze({ mic: 'ok', aec: true, route: 'headphones' })

export class FakeAudioPort {
  #listeners = new Map()
  #holds = []
  #leaving = null
  #onCall

  constructor({ status = DEFAULT_STATUS, startError = null, outputRate = 24000, emitPlayedOnClear = true, autoFinishMs = null, ear = { state: 'ok' }, onCall = null } = {}) {
    this.status = { ...status }
    this.startError = startError
    this.outputRate = outputRate
    this.emitPlayedOnClear = emitPlayedOnClear
    this.autoFinishMs = autoFinishMs
    this.calls = []
    this.streams = new Map()
    this.started = false
    this.muted = false
    this.gated = false
    this.disposed = false
    this.startOptions = null
    this.earState = ear
    this.segment = 0
    this.earOpened = false
    this.nextClear = undefined
    this.#onCall = onCall
  }

  #record(method, args = {}) {
    const entry = { method, ...args }
    this.calls.push(entry)
    try { this.#onCall?.(entry) } catch {}
    return entry
  }

  of(method) { return this.calls.filter((c) => c.method === method) }
  /** 只看方法名的调用顺序。 */
  methods() { return this.calls.map((c) => c.method) }

  // ── contract 的 AudioPort ──

  async start(options = {}) {
    this.#record('start', { ...options })
    const hold = this.#holds.shift()
    let status = this.status
    if (hold) status = (await hold.promise) ?? status
    if (this.startError) throw this.startError
    this.started = true
    this.startOptions = { ...options }
    if (options.ear && this.earState) queueMicrotask(() => this.ear(this.earState.state, this.earState.detail))
    return { ...status }
  }

  play(stream, pcm) {
    this.#record('play', { stream, bytes: pcm?.length ?? 0 })
    const s = this.streams.get(stream) ?? { bytes: 0, ended: false }
    s.bytes += pcm?.length ?? 0
    this.streams.set(stream, s)
  }

  end(stream) {
    this.#record('end', { stream })
    const s = this.streams.get(stream)
    if (s) s.ended = true
    if (this.autoFinishMs != null) setTimeout(() => this.finish(stream), this.autoFinishMs).unref?.()
  }

  async clear(stream) {
    this.#record('clear', stream === undefined ? {} : { stream })
    let result
    if (this.nextClear !== undefined) {
      result = this.nextClear
      this.nextClear = undefined
    } else {
      const key = stream ?? [...this.streams.keys()][0]
      const s = key !== undefined ? this.streams.get(key) : null
      result = s ? { stream: key, ms: Math.round((s.bytes / 2 / this.outputRate) * 1000) } : null
    }
    const cleared = stream === undefined ? [...this.streams.keys()] : [stream]
    for (const key of cleared) {
      const s = this.streams.get(key)
      this.streams.delete(key)
      if (s && this.emitPlayedOnClear) this.emit('played', { stream: key, ms: result?.stream === key ? result.ms : 0, done: false })
    }
    return result
  }

  setMuted(muted) {
    this.muted = Boolean(muted)
    this.#record('setMuted', { muted: this.muted })
  }

  setGated(gated) {
    this.gated = Boolean(gated)
    this.#record('setGated', { gated: this.gated })
  }

  async stop() {
    this.#record('stop')
    this.started = false
    this.streams.clear()
  }

  async dispose() {
    this.#record('dispose')
    await this.#leaving?.promise
    this.disposed = true
    this.started = false
  }

  on(type, listener) {
    let set = this.#listeners.get(type)
    if (!set) this.#listeners.set(type, (set = new Set()))
    const entry = { listener }
    set.add(entry)
    return () => { set.delete(entry) }
  }

  // ── 模拟音频进程 ──

  emit(type, payload = {}) {
    for (const { listener } of [...(this.#listeners.get(type) ?? [])]) listener(payload)
  }

  /** 下一次 start() 挂着，直到 release(status?)。 */
  holdStart() {
    const d = Promise.withResolvers()
    this.#holds.push(d)
    return { release: (status) => d.resolve(status) }
  }

  /** dispose() 挂着，直到 release()。 */
  holdDispose() {
    this.#leaving = Promise.withResolvers()
    return { release: () => this.#leaving.resolve() }
  }

  /** 一帧麦克风声音（缺省 20 毫秒的 24 kHz 静音）。 */
  frame(pcm = Buffer.alloc(960), seq = 0) { this.emit('frame', { pcm, seq }) }
  level(input = 0.5, output = 0) { this.emit('level', { input, output }) }

  /** 本机听写开好了没有。又报一次开好了，是音频进程重启过：段号接着往下数，跳一个（中间少听了一段）。 */
  ear(state = 'ok', detail = undefined) {
    if (state === 'ok') {
      if (this.earOpened) this.segment += 1
      this.earOpened = true
    }
    this.emit('ear', { state, ...(detail ? { detail } : {}) })
  }
  /** 本机听写听到的一段到现在为止的全文。真的在停顿 0.2 秒后定稿，发出来时约停了 0.25 秒。 */
  heard(text, { final = true, silenceMs = final ? 250 : 0, n = this.segment } = {}) {
    if (final) this.segment = n + 1
    this.emit('heard', { n, text, final, silenceMs })
  }

  speaking(on) { this.emit('speaking', { speaking: on }) }
  clipped() { this.emit('clipped') }
  silent() { this.emit('silent') }

  /** 这一句放完了。 */
  finish(stream) {
    const s = this.streams.get(stream)
    if (!s) return
    this.streams.delete(stream)
    this.emit('played', { stream, ms: Math.round((s.bytes / 2 / this.outputRate) * 1000), done: true })
  }

  setStatus(status) {
    this.status = { ...status }
    this.emit('status', { ...status })
  }

  exit(code = 1, signal = null) { this.emit('exit', { code, signal }) }
}

/** 当作模块用：主机按 contract 的形态 new AudioPort(options)。 */
export class AudioPort extends FakeAudioPort {
  constructor(_options = {}) {
    let status = DEFAULT_STATUS
    try { if (process.env.FAKE_AUDIO_STATUS) status = { ...DEFAULT_STATUS, ...JSON.parse(process.env.FAKE_AUDIO_STATUS) } } catch {}
    const file = process.env.FAKE_AUDIO_LOG
    super({ status, autoFinishMs: 20, onCall: file ? (c) => { try { appendFileSync(file, JSON.stringify(c) + '\n') } catch {} } : null })
  }
}
