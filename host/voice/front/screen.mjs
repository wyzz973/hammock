/**
 * 给语音模型看屏幕（contract “VoiceFront 的行为”的屏幕画面一段）：档案 capabilities.vision 为 'screen'、
 * 并且设置打开了“对话时给它看屏幕”（voiceScreen）时，createVoiceSession 带 video 选项，接通后按 session.video
 * 启动屏幕画面源（ScreenFeed）。这里是 video 选项的缺省值和合并规则，和画面源什么时候开、关、暂停（TalkScreen）。
 *
 * 隐私规则（硬性，VoiceFront 和 ScreenFeed 一起守）：只在对话开着并且胶囊上显示“在看屏幕”时发；外壳自己的窗口不进画面
 * （excludeWindowIds 用外壳 hello 报告的窗口）；系统处于安全输入状态（正在输密码）时不发新帧；设置里列出的应用在最前面时
 * 不发新帧（pauseForApps，设置项 voiceScreenPauseApps）；画面不落盘、不进轨迹和日志。
 */
import { PERMISSIONS } from '../../native/permissions.mjs'
import { describeError } from './errors.mjs'

/** 缺系统权限，看不了屏幕。 */
const NO_SCREEN_TEXT = `无法读取屏幕，需要“${PERMISSIONS.screenRecording}”权限`

/** video 选项的缺省值（档案的 session.video 可以逐项覆盖）。 */
export const VIDEO_DEFAULTS = Object.freeze({
  fps: 5,
  maxLongSide: 960,
  bitrateKbps: 1200,
  keyframeIntervalMs: 2000,
  sampleLongSide: 960,
  sampleIntervalMs: 1000,
})

/** 这份档案能不能看屏幕。 */
export function profileSeesScreen(profile) {
  return profile?.capabilities?.vision === 'screen'
}

/** createVoiceSession 的 video 选项：缺省值，档案的 session.video 里是正数的项覆盖。 */
export function videoOptions(profile) {
  const out = { ...VIDEO_DEFAULTS }
  const o = profile?.session?.video
  if (o && typeof o === 'object') {
    for (const k of Object.keys(VIDEO_DEFAULTS)) if (Number.isFinite(o[k]) && o[k] > 0) out[k] = o[k]
  }
  return out
}

/** 两组窗口编号是不是同一组（不看顺序）。 */
export function sameIds(a = [], b = []) {
  if (a.length !== b.length) return false
  const set = new Set(a.map(String))
  return b.every((x) => set.has(String(x)))
}

/** 每次对话自己的那份（conv.screen）：want 是用户在胶囊上的开关（缺省开）；state off/starting/on/paused；feedState 是画面源最近报的状态。 */
export const newScreenState = () => ({ want: true, state: 'off', feedState: null, feedStartedAt: 0, frames: 0, bytes: 0, unavailable: false, startSeq: 0 })

/**
 * 一路画面：什么时候开、关、暂停，一帧一帧转给语音会话。conv 是 VoiceFront 的一次对话，这里只动它的 screen；别的都由 VoiceFront 通过 io 给。
 *
 * @typedef {Object} ScreenIO
 * @property {() => Object|null} talk                       正在进行的那次对话
 * @property {(conv:Object|null) => Object|null} profileOf  它用的档案；没有对话时是设置里选的那一份
 * @property {() => string[]} windowIds                     外壳自己的窗口
 * @property {() => void} changed                           在不在看变了，给外壳重报一次
 * @property {(conv:Object, text:string) => void} note      只让语音模型知道
 * @property {(conv:Object, text:string) => void} hint      给用户一条字幕，同一条一次对话只说一次
 * @property {() => number} now
 * @property {(attrs:Object) => void} trace                 轨迹 voice.screen
 * @property {(line:string) => void} log
 */
export class TalkScreen {
  #io
  #createFeed
  #enabled
  #pauseForApps
  #feed = null

  /** @param {{ createFeed:(()=>Object)|null, enabled?:boolean, pauseForApps?:string[], io:ScreenIO }} o   createFeed 不给就不看屏幕 */
  constructor({ createFeed, enabled = false, pauseForApps = [], io }) {
    this.#io = io
    this.#createFeed = typeof createFeed === 'function' ? createFeed : null
    this.#enabled = Boolean(enabled)
    this.#pauseForApps = Array.isArray(pauseForApps) ? pauseForApps.filter((x) => typeof x === 'string' && x.trim()) : []
  }

  /** 这次对话能不能看屏幕：设置打开、有画面源、档案 capabilities.vision 为 'screen'。 */
  allowed(conv = this.#io.talk()) {
    if (!this.#enabled || !this.#createFeed) return false
    return profileSeesScreen(this.#io.profileOf(conv))
  }

  /** 外壳 voice 消息的 screen。 */
  get value() {
    const conv = this.#io.talk()
    if (!this.allowed(conv)) return 'unavailable'
    if (!conv) return 'off'
    if (conv.screen.unavailable) return 'unavailable'
    if (conv.screen.state === 'on') return 'on'
    if (conv.screen.state === 'paused') return 'paused'
    return 'off'
  }

  /** 胶囊上的屏幕钮（screen_on / screen_off）。 */
  set(on) {
    const conv = this.#io.talk()
    if (conv) conv.screen.want = on
    if (!conv?.live) { this.#io.changed(); return }
    if (on && conv.screen.state === 'off') { void this.start(conv); return }
    if (!on && conv.screen.state !== 'off') { this.stop(conv, 'user'); return }
    this.#io.changed()
  }

  #ensureFeed() {
    if (this.#feed) return this.#feed
    const feed = this.#createFeed()
    if (!feed || typeof feed.start !== 'function') throw new Error('屏幕画面源不对')
    this.#feed = feed
    const on = (type, fn) => {
      try {
        feed.on?.(type, (p) => {
          try { fn(p ?? {}) } catch (err) { this.#io.log(`处理画面事件 ${type} 出错：${err?.message ?? err}`) }
        })
      } catch {}
    }
    on('frame', (f) => this.#onFrame(f))
    on('state', (p) => this.#onState(p))
    return feed
  }

  /** 按 session.video 启动画面源；成功了 setVideo 打开。开不起来时对话照常，只是不看屏幕。 */
  async start(conv) {
    const s = conv.screen
    if (conv !== this.#io.talk() || !conv.live || !conv.session || s.state !== 'off' || s.unavailable || !this.allowed(conv)) return
    const video = conv.session.video
    if (!video) {
      // 连接器没接受 video（厂商或协议不支持）：这次对话不看屏幕
      s.unavailable = true
      this.#io.trace({ state: 'off', reason: 'no_video' })
      this.#io.changed()
      return
    }
    let feed
    try {
      feed = this.#ensureFeed()
    } catch (err) {
      s.unavailable = true
      this.#io.log(`屏幕画面源用不了：${describeError(err)}`)
      this.#io.trace({ state: 'off', reason: 'no_feed' })
      this.#io.changed()
      return
    }
    s.state = 'starting'
    s.feedState = null
    const seq = ++s.startSeq
    let r
    try {
      r = await feed.start({
        fps: video.fps, maxLongSide: video.maxLongSide, bitrateKbps: video.bitrateKbps, keyframeIntervalMs: video.keyframeIntervalMs,
        excludeWindowIds: [...this.#io.windowIds()], pauseForApps: [...this.#pauseForApps],
      })
    } catch (err) {
      r = { ok: false, code: 'ERROR', message: describeError(err) }
    }
    if (conv !== this.#io.talk() || s.startSeq !== seq || s.state !== 'starting') {
      // 等画面源的时候对话结束了、或者用户关掉了：画面源不能留着
      if (r?.ok) void (async () => feed.stop())().catch(() => {})
      return
    }
    if (!r?.ok) {
      s.state = 'off'
      if (r?.code === 'UNSUPPORTED') s.unavailable = true
      this.#io.log(`屏幕画面开不起来（${r?.code ?? 'ERROR'}）：${String(r?.message ?? '').slice(0, 200)}`)
      this.#io.trace({ state: 'off', reason: r?.code ?? 'ERROR' })
      if (r?.code === 'NO_PERMISSION') this.#io.hint(conv, NO_SCREEN_TEXT)
      this.#io.changed()
      return
    }
    s.feedStartedAt = this.#io.now()
    s.state = s.feedState === 'paused' ? 'paused' : 'on'
    try { conv.session?.setVideo({ source: 'screen', enabled: true }) } catch (err) { this.#io.log(`setVideo 失败：${err?.message ?? err}`) }
    this.#io.trace({ state: s.state, ...(Number.isFinite(r.width) ? { width: r.width, height: r.height } : {}) })
    this.#io.note(conv, s.state === 'on' ? '屏幕画面开了：现在能看到用户的屏幕。' : '屏幕画面开了，但暂时停着（用户在输密码或者打开了不给看的应用）。')
    this.#io.changed()
  }

  /** 关掉画面：setVideo 关闭、停掉画面源。 */
  stop(conv, reason, { notify = true } = {}) {
    const s = conv.screen
    if (s.state === 'off') return
    const was = s.state
    s.state = 'off'
    s.startSeq++
    const feed = this.#feed
    // 还在 starting 的由 start 收尾（它会发现 startSeq 变了）
    if (feed && was !== 'starting') void (async () => feed.stop())().catch((err) => this.#io.log(`停画面源出错：${err?.message ?? err}`))
    if (conv.session && was !== 'starting') {
      try { conv.session.setVideo({ source: 'screen', enabled: false }) } catch (err) { this.#io.log(`setVideo 失败：${err?.message ?? err}`) }
    }
    this.#io.trace({ state: 'off', reason, frames: s.frames, bytes: s.bytes })
    if (notify && conv === this.#io.talk()) {
      this.#io.note(conv, '屏幕画面关了：现在看不到用户的屏幕。')
      this.#io.changed()
    }
  }

  /** 重连、换连接之后：新会话照样打开画面，并要一个关键帧（新连接的解码器要从关键帧开始）。 */
  resume(conv) {
    const s = conv.screen
    if (s.state !== 'on' && s.state !== 'paused') return
    if (!conv.session?.video) { this.stop(conv, 'no_video'); return }
    try { conv.session.setVideo({ source: 'screen', enabled: true }) } catch (err) { this.#io.log(`setVideo 失败：${err?.message ?? err}`) }
    try { this.#feed?.requestKeyframe?.() } catch {}
  }

  #onFrame({ data, keyframe, captureMs }) {
    const conv = this.#io.talk()
    // 隐私：只在对话开着、胶囊上显示“在看屏幕”（state on）时发；暂停、重连、结束时一帧也不发
    if (!conv?.live || conv.ending || conv.screen.state !== 'on' || !conv.session || conv.reconnecting || !data?.length) return
    // 换算到和麦克风帧同一个起点（这条语音会话接上的那一刻为 0）；会话之前采的帧不发
    const at = Math.round(conv.screen.feedStartedAt - conv.sessionAt + (Number(captureMs) || 0))
    if (at < 0) return
    try {
      conv.session.appendVideo({ source: 'screen', data, keyframe: keyframe === true, captureMs: at })
      conv.screen.frames++
      conv.screen.bytes += data.length
    } catch (err) {
      this.#io.log(`appendVideo 失败：${err?.message ?? err}`)
    }
  }

  #onState({ state, reason }) {
    const conv = this.#io.talk()
    if (!conv) return
    const s = conv.screen
    s.feedState = state
    if (s.state === 'off' || s.state === 'starting') return
    if (state === 'paused' && s.state === 'on') {
      s.state = 'paused'
      this.#io.trace({ state: 'paused', reason: reason ?? null })
      this.#io.note(conv, '屏幕画面暂停了（用户在输密码或者打开了不给看的应用），现在看到的是旧画面，不要再描述它。')
      this.#io.changed()
    } else if (state === 'live' && s.state === 'paused') {
      s.state = 'on'
      this.#io.trace({ state: 'on', reason: 'resumed' })
      this.#io.note(conv, '屏幕画面恢复了。')
      this.#io.changed()
    } else if (state === 'ended') {
      this.stop(conv, reason ? `ended:${reason}` : 'ended')
    }
  }
}
