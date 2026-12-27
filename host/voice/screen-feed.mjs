import { DEFAULT_NATIVE_CONFIG } from '../settings/native.mjs'
import { NativeHelperClient } from '../native/native-helper.mjs'
import { nullTracer } from '../lib/trace.mjs'

/**
 * 屏幕画面源（contract：“屏幕画面源”一节）。画面由驱动进程（helper）采集和编码，它持有屏幕录制权限；
 * ScreenFeed 自己连一条 helper 的连接去要，不占用会话的驱动连接。语音前台只用这个接口，测试时换成假的。
 *
 *   const feed = new ScreenFeed({ client?, helperPath?, tracer?, onLog? })
 *   await feed.start({ fps, maxLongSide, bitrateKbps, keyframeIntervalMs, excludeWindowIds?, pauseForApps?, display? })
 *       → { ok: true, width, height } | { ok: false, code: 'NO_PERMISSION'|'UNSUPPORTED'|'ERROR', message }
 *   feed.requestKeyframe()     下一帧出关键帧（新连接、重连之后用）
 *   await feed.stop()
 *   feed.on('frame', ({ data: Buffer, keyframe, captureMs, width, height }) => …)   → off()
 *   feed.on('state', ({ state: 'live'|'paused'|'ended', reason? }) => …)          → off()
 *
 * 帧：H.264，Annex B，每帧以 AUD 开头，关键帧带 SPS/PPS，Constrained Baseline，没有 B 帧（helper 那边的格式说明见
 * driver/LIVE.zh.md 的“屏幕流”一节）。captureMs 从 start 返回那一刻算起（之前采到的记 0）。
 * 画面没有变化时 helper 每秒至少补一帧。帧不进轨迹，也不进日志。
 *
 * 状态：start 成功后先报一次当时的状态（live，或者 paused：开始时就在输密码）；之后按 helper 的推送报。
 *   paused 的 reason：'secure_input'（系统处于安全输入状态）|'app'（pauseForApps 里的应用在最前面）。
 *   ended 只报一次，reason：'stopped'（调用了 stop）|'disconnected'（helper 的连接断了）|helper 给的原因
 *   （'capture_failed'、'permission_revoked'、'encoder_failed' 等）。ended 之后可以重新 start。
 *
 * 显示器：contract 说采集胶囊所在的那块显示器。胶囊召唤时跟着鼠标所在的屏幕，所以缺省传 display: 'cursor'
 * （开始那一刻鼠标所在的显示器）；调用方知道得更准时可以自己给 display（'main'|'cursor'|显示器编号）。
 *
 * 主机来不及转发时不无限堆帧：frame 监听器可以返回一个 Promise（例如等语音连接的发送缓冲降下来），
 * 它没有落定之前到达的帧只留最新的一帧；被丢掉的是非关键帧就接着发，丢掉的是关键帧就向 helper 要一个新的，
 * 新的关键帧到来之前的非关键帧（解不出来）也不发。监听器不返回 Promise 时每一帧都立刻同步交出去。
 *
 * 调试用：start 的 source: 'test-pattern' 让 helper 出合成的测试图案（只有调试构建的 helper 有），不采集屏幕。
 */

const SCREEN_FEATURE = 'screen-stream'

const WINDOW_ID = /^[1-9][0-9]*$/
const EARLY_LIMIT = 32

/** helper 的错误码换成 contract 的三种。 */
function mapCode(code) {
  if (code === 'PERMISSION_DENIED') return 'NO_PERMISSION'
  if (code === 'UNSUPPORTED') return 'UNSUPPORTED'
  return 'ERROR'
}

function integer(value, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  const rounded = Math.round(number)
  return rounded >= min && rounded <= max ? rounded : null
}

function epochNow() {
  return performance.timeOrigin + performance.now()
}

export class ScreenFeed {
  #client
  #ownsClient
  #helper
  #tracer
  #onLog
  #maxInflightMs
  #listeners = new Map([['frame', new Set()], ['state', new Set()]])
  /** 当前这一路流：{ id, width, height, startedAt, offEvent, offClose }。 */
  #stream = null
  #starting = false
  /** 正在进行的 start：stop 时取消它的请求并等它收场。 */
  #startAbort = null
  #startPromise = null
  /** start/stop 的代次：旧代次的事件和回调一律忽略。 */
  #generation = 0
  #early = []
  #pending = null
  #inflight = false
  #awaitingKeyframe = false
  #keyframeAsked = false
  #counts = null

  /**
   * @param {Object} [options]
   * @param {Object} [options.client]       NativeHelperClient 或同样形态的对象（request、onEvent、ensureConnected、supports）。不给时自己建一个
   * @param {string} [options.helperPath]   helper 的可执行文件；缺省和会话的驱动一样（host/settings/paths.mjs）
   * @param {string} [options.runtimeDirectory]   套接字放哪儿，只有测试给（host/native/native-helper.mjs）
   * @param {Object} [options.tracer]
   * @param {(line: string) => void} [options.onLog]
   * @param {number} [options.maxInflightMs]  监听器返回的 Promise 最多等多久就当它落定（防止一个永远不落定的 Promise 让画面停住）
   */
  constructor({ client = null, helperPath = null, runtimeDirectory = null, tracer = nullTracer, onLog = () => {}, maxInflightMs = 2000 } = {}) {
    this.#client = client
    this.#ownsClient = !client
    this.#helper = {
      helperPath: helperPath ?? process.env.HAMMOCK_HELPER_PATH ?? DEFAULT_NATIVE_CONFIG.helperPath,
      ...(runtimeDirectory ? { runtimeDirectory } : {}),
    }
    this.#tracer = tracer ?? nullTracer
    this.#onLog = typeof onLog === 'function' ? onLog : () => {}
    this.#maxInflightMs = maxInflightMs
  }

  /** 流开着（start 成功、还没有 ended）。 */
  get running() {
    return this.#stream !== null
  }

  /**
   * @param {'frame'|'state'} type
   * @param {Function} listener
   * @returns {() => void}
   */
  on(type, listener) {
    const set = this.#listeners.get(type)
    if (!set || typeof listener !== 'function') return () => {}
    set.add(listener)
    return () => { set.delete(listener) }
  }

  /**
   * @param {{ fps: number, maxLongSide: number, bitrateKbps: number, keyframeIntervalMs: number,
   *   excludeWindowIds?: Array<string|number>, pauseForApps?: string[], display?: 'main'|'cursor'|number, source?: 'screen'|'test-pattern' }} options
   */
  async start(options = {}) {
    if (this.#stream || this.#starting) return { ok: false, code: 'ERROR', message: 'The screen feed is already running' }
    const fps = integer(options.fps, 1, 30)
    const maxLongSide = integer(options.maxLongSide, 64, 4096)
    const bitrateKbps = integer(options.bitrateKbps, 50, 20_000)
    const keyframeIntervalMs = integer(options.keyframeIntervalMs, 200, 60_000)
    if ([fps, maxLongSide, bitrateKbps, keyframeIntervalMs].includes(null)) {
      return { ok: false, code: 'ERROR', message: 'fps, maxLongSide, bitrateKbps and keyframeIntervalMs must be numbers in range' }
    }
    const params = { fps, maxLongSide, bitrateKbps, keyframeIntervalMs }
    const windows = [...new Set((options.excludeWindowIds ?? []).map(String).filter((id) => WINDOW_ID.test(id)))].slice(0, 256)
    if (windows.length) params.excludeWindowIds = windows
    const apps = [...new Set((options.pauseForApps ?? []).filter((id) => typeof id === 'string' && id.length > 0))].slice(0, 256)
    if (apps.length) params.pauseForBundleIds = apps
    params.display = options.display ?? 'cursor'
    if (options.source) params.source = options.source

    const generation = ++this.#generation
    this.#starting = true
    const abort = new AbortController()
    this.#startAbort = abort
    const starting = this.#start(params, generation, abort.signal, { fps, maxLongSide, bitrateKbps, keyframeIntervalMs, windows, apps })
    this.#startPromise = starting
    try {
      return await starting
    } finally {
      this.#starting = false
      this.#startAbort = null
      this.#startPromise = null
    }
  }

  async #start(params, generation, signal, { fps, maxLongSide, bitrateKbps, keyframeIntervalMs, windows, apps }) {
    const end = this.#tracer.span('screen.start', { fps, maxLongSide, bitrateKbps, keyframeIntervalMs, excluded: windows.length, pauseApps: apps.length })
    const fail = (code, message) => {
      end({ ok: false, code })
      this.#log(`没能开始屏幕画面（${code}）：${message}`)
      return { ok: false, code, message }
    }
    if (!this.#client) this.#client = new NativeHelperClient({ ...DEFAULT_NATIVE_CONFIG, ...this.#helper })
    const client = this.#client
    let socket
    try {
      socket = await client.ensureConnected()
    } catch (err) {
      return fail('ERROR', `helper unavailable: ${err?.message ?? err}`)
    }
    if (generation !== this.#generation) return fail('ERROR', 'Stopped before the stream started')
    if (!this.#supports(client)) return fail('UNSUPPORTED', 'This helper does not offer the screen stream; rebuild it')
    // 回复之前到的帧（第一帧往往比回复先到）先存着，回复到了再按顺序处理。
    this.#early = []
    const offEvent = client.onEvent((frame) => this.#onEvent(frame, generation))
    let reply
    try {
      reply = await client.request('startScreenStream', params, { timeoutMs: 15_000, signal })
    } catch (err) {
      offEvent()
      if (generation !== this.#generation) return fail('ERROR', 'Stopped before the stream started')
      return fail(mapCode(err?.code), err?.rawMessage ?? err?.message ?? String(err))
    }
    if (generation !== this.#generation || !reply?.streamId) {
      // 回复到的时候已经被 stop 了（或者回复不像样）：这路流不能留下。自己建的连接随后就关，连接一断 helper 那边的流也就停了；
      // 别人给的连接要明确停掉。
      offEvent()
      if (reply?.streamId && !this.#ownsClient) {
        await client.request('stopScreenStream', { streamId: reply.streamId }, { timeoutMs: 3_000 }).catch(() => {})
      }
      return fail('ERROR', reply?.streamId ? 'Stopped before the stream started' : 'The helper did not return a stream id')
    }
    const startedAt = epochNow()
    const offClose = this.#watchClose(socket, generation)
    this.#stream = { id: reply.streamId, width: reply.width, height: reply.height, startedAt, offEvent, offClose }
    this.#pending = null
    this.#inflight = false
    this.#awaitingKeyframe = false
    this.#keyframeAsked = false
    this.#counts = { received: 0, delivered: 0, dropped: 0, keyframeRequests: 0 }
    end({ ok: true, width: reply.width, height: reply.height })
    this.#log(`屏幕画面开始：${reply.width}×${reply.height}，每秒 ${fps} 帧`)
    this.#setState(reply.state === 'paused' ? 'paused' : 'live', reply.reason)
    const early = this.#early
    this.#early = []
    for (const frame of early) this.#route(frame)
    return { ok: true, width: reply.width, height: reply.height }
  }

  /** 下一帧出关键帧。同一时刻只有一个请求在路上。 */
  requestKeyframe() {
    const stream = this.#stream
    if (!stream || this.#keyframeAsked) return
    this.#keyframeAsked = true
    if (this.#counts) this.#counts.keyframeRequests += 1
    const generation = this.#generation
    Promise.resolve()
      .then(() => this.#client.request('requestScreenKeyframe', { streamId: stream.id }, { timeoutMs: 3_000 }))
      .catch((err) => { if (generation === this.#generation) this.#log(`要关键帧失败：${err?.code ?? err?.message ?? err}`) })
      .finally(() => { if (generation === this.#generation) this.#keyframeAsked = false })
  }

  async stop() {
    this.#generation += 1
    if (this.#startPromise) {
      // 正在开始：取消那个请求并等它收场，再关连接（先关连接的话，在路上的请求要等到超时才失败）。
      this.#startAbort?.abort()
      await this.#startPromise.catch(() => {})
    }
    const stream = this.#stream
    if (!stream) {
      this.#closeClient()
      return
    }
    this.#detach(stream)
    let summary = null
    try {
      const result = await this.#client.request('stopScreenStream', { streamId: stream.id }, { timeoutMs: 3_000 })
      summary = result?.stats ?? null
    } catch {}
    // 关掉自己建的连接：helper 那边的流属于这条连接，连接一断也就停了。
    this.#closeClient()
    this.#finish('stopped', summary)
  }

  // ── 内部 ──

  #supports(client) {
    if (typeof client.supports === 'function') return client.supports(SCREEN_FEATURE) === true
    return Array.isArray(client.features) && client.features.includes(SCREEN_FEATURE)
  }

  #watchClose(socket, generation) {
    if (!socket || typeof socket.once !== 'function') return () => {}
    const onClose = () => {
      if (generation !== this.#generation || !this.#stream) return
      const stream = this.#stream
      this.#detach(stream)
      this.#generation += 1
      this.#closeClient()
      this.#finish('disconnected', null)
    }
    socket.once('close', onClose)
    return () => { socket.removeListener?.('close', onClose) }
  }

  #onEvent(frame, generation) {
    if (generation !== this.#generation) return
    if (frame?.event !== 'screen.frame' && frame?.event !== 'screen.state') return
    if (!this.#stream) {
      if (this.#early.length >= EARLY_LIMIT) this.#early.shift()
      this.#early.push(frame)
      return
    }
    this.#route(frame)
  }

  #route(frame) {
    const stream = this.#stream
    if (!stream || frame.streamId !== stream.id) return
    if (frame.event === 'screen.state') {
      if (frame.state === 'ended') {
        const generation = ++this.#generation
        this.#detach(stream)
        // helper 自己结束了这路流（画面源出错、权限被收回……）：连接还在，但这一路没有了。
        this.#closeClient()
        if (generation === this.#generation) this.#finish(frame.reason ?? 'ended', null)
        return
      }
      if (frame.state === 'live' || frame.state === 'paused') this.#setState(frame.state, frame.reason)
      return
    }
    this.#onFrame(frame, stream)
  }

  #onFrame(frame, stream) {
    if (typeof frame.data !== 'string') return
    const item = {
      data: Buffer.from(frame.data, 'base64'),
      keyframe: frame.keyframe === true,
      captureMs: Number.isFinite(frame.captureMs) ? Math.max(0, frame.captureMs - stream.startedAt) : 0,
      width: stream.width,
      height: stream.height,
    }
    this.#counts.received += 1
    if (this.#inflight) {
      if (this.#pending) {
        const dropped = this.#pending
        this.#pending = null
        this.#counts.dropped += 1
        if (dropped.keyframe) {
          // 丢了关键帧：它后面的非关键帧都解不出来，要一个新的关键帧，在那之前不发非关键帧。
          this.#awaitingKeyframe = true
          this.requestKeyframe()
        }
      }
      if (!this.#admit(item)) return
      this.#pending = item
      return
    }
    if (!this.#admit(item)) return
    this.#deliver(item)
  }

  /** 等新关键帧期间丢掉非关键帧；关键帧到了就恢复。 */
  #admit(item) {
    if (!this.#awaitingKeyframe) return true
    if (!item.keyframe) {
      this.#counts.dropped += 1
      return false
    }
    this.#awaitingKeyframe = false
    return true
  }

  #deliver(item) {
    this.#counts.delivered += 1
    const waits = []
    for (const listener of [...this.#listeners.get('frame')]) {
      try {
        const result = listener({ data: item.data, keyframe: item.keyframe, captureMs: item.captureMs, width: item.width, height: item.height })
        if (result && typeof result.then === 'function') waits.push(result)
      } catch (err) {
        this.#log(`frame 监听器出错：${err?.message ?? err}`)
      }
    }
    if (!waits.length) return
    this.#inflight = true
    const generation = this.#generation
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (generation !== this.#generation || !this.#stream) return
      this.#inflight = false
      const next = this.#pending
      this.#pending = null
      if (next) this.#deliver(next)
    }
    const timer = setTimeout(finish, this.#maxInflightMs)
    timer.unref?.()
    Promise.allSettled(waits).then(finish)
  }

  #setState(state, reason) {
    const event = reason ? { state, reason } : { state }
    this.#tracer.event('screen.state', event)
    this.#emit('state', event)
  }

  #detach(stream) {
    try { stream.offEvent?.() } catch {}
    try { stream.offClose?.() } catch {}
    if (this.#stream === stream) this.#stream = null
    this.#pending = null
    this.#inflight = false
    this.#awaitingKeyframe = false
    this.#keyframeAsked = false
  }

  #closeClient() {
    if (!this.#ownsClient || !this.#client) return
    try { this.#client.close() } catch {}
    this.#client = null
  }

  #finish(reason, summary) {
    const counts = this.#counts ?? {}
    const helper = summary ? { frames: summary.frames, keyframes: summary.keyframes, repeats: summary.repeats, bytes: summary.bytes,
                               replaced: summary.replaced, encodeMs: summary.encodeMs?.avg, encodeP95: summary.encodeMs?.p95,
                               encodeMax: summary.encodeMs?.max } : {}
    this.#tracer.event('screen.stop', { reason, ...counts, ...helper })
    this.#log(`屏幕画面结束（${reason}）：收到 ${counts.received ?? 0} 帧，交出 ${counts.delivered ?? 0} 帧，丢掉 ${counts.dropped ?? 0} 帧`)
    this.#setState('ended', reason)
  }

  #emit(type, payload) {
    for (const listener of [...this.#listeners.get(type)]) {
      try { listener(payload) } catch (err) { this.#log(`${type} 监听器出错：${err?.message ?? err}`) }
    }
  }

  #log(line) {
    try { this.#onLog(`[screen-feed] ${line}`) } catch {}
  }
}
