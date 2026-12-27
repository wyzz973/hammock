/**
 * 语音前台测试的搭法（只给测试用，产品代码不引用）：假外壳端口、假屏幕画面源、记录轨迹的 tracer、一行搭好的 VoiceFront。
 * 不碰桌面、不连网络、不出声、不截屏；时间用可控的时钟（../testing/fake-session.mjs 的 createFakeClock）。
 * 也导出 ScreenFeed（= FakeScreenFeed），主机的测试钩子 HAMMOCK_SCREEN_FEED_MODULE 可以指到这个文件。
 */
import { TO_SHELL_TYPES, normalizeShellMessage } from '../../shell/shell-port.mjs'
import { VoiceFront } from '../front.mjs'
import { connect as listenOnDevice } from '../connectors/on-device.mjs'
import { loadVoiceProfile } from '../index.mjs'
import { FakeAudioPort } from '../testing/fake-audio-port.mjs'
import { createFakeClock, fakeProfile, fakeSessionFactory } from '../testing/fake-session.mjs'

/**
 * 假的原生外壳端口：记下发出去的消息（原样的对象），可以模拟外壳发来消息。
 * @param {Object} [options]
 * @param {string[]} [options.order]                共用的先后记录（'shell:<type>'）
 */
export function fakeShellPort({ order = null } = {}) {
  return {
    sent: [],
    onMessage: null,
    onExit: null,
    started: false,
    stopped: false,
    alive: true,
    degraded: false,
    start() { this.started = true },
    async stop() { this.stopped = true },
    send(msg) {
      if (!msg || !TO_SHELL_TYPES.includes(msg.type)) throw new TypeError(`未知的主机→外壳消息：${msg?.type}`)
      this.sent.push(msg)
      order?.push(`shell:${msg.type}`)
      return true
    },
    /** 外壳发来一条消息（先按外壳端口的规则规整，和 NativeShellPort 一样）。 */
    emit(raw) { this.onMessage?.(normalizeShellMessage(raw)) },
    /** 原样交出（已经规整过的对象，测“同一个对象”用）。 */
    emitRaw(msg) { this.onMessage?.(msg) },
    of(type) { return this.sent.filter((m) => m.type === type) },
    last(type) { return this.of(type).at(-1) ?? null },
  }
}

/**
 * 假的屏幕画面源（contract “屏幕画面源”一段的 ScreenFeed 形态）。不截屏、不连 helper。
 *   feed.calls           start、requestKeyframe、stop 的调用
 *   feed.result          start() 的返回（缺省 { ok: true, width: 1440, height: 900 }）；startError 给了就抛
 *   feed.holdStart()     下一次 start() 先挂着，返回 { release(result?) }
 *   feed.frame({ keyframe, captureMs, bytes })   发一帧        feed.state(state, reason?)   报状态
 */
export class FakeScreenFeed {
  #listeners = new Map()
  #holds = []

  constructor({ result = { ok: true, width: 1440, height: 900 }, startError = null } = {}) {
    this.result = result
    this.startError = startError
    this.calls = []
    this.started = false
  }

  of(method) { return this.calls.filter((c) => c.method === method) }

  async start(options = {}) {
    this.calls.push({ method: 'start', ...options })
    const hold = this.#holds.shift()
    let result = this.result
    if (hold) result = (await hold.promise) ?? result
    if (this.startError) throw this.startError
    this.started = Boolean(result?.ok)
    return result
  }

  requestKeyframe() { this.calls.push({ method: 'requestKeyframe' }) }

  async stop() {
    this.calls.push({ method: 'stop' })
    this.started = false
  }

  on(type, listener) {
    let set = this.#listeners.get(type)
    if (!set) this.#listeners.set(type, (set = new Set()))
    const entry = { listener }
    set.add(entry)
    return () => { set.delete(entry) }
  }

  emit(type, payload = {}) {
    for (const { listener } of [...(this.#listeners.get(type) ?? [])]) listener(payload)
  }

  holdStart() {
    const d = Promise.withResolvers()
    this.#holds.push(d)
    return { release: (result) => d.resolve(result) }
  }

  frame({ keyframe = false, captureMs = 0, bytes = 1200 } = {}) {
    this.emit('frame', { data: Buffer.alloc(bytes, 1), keyframe, captureMs, width: 1440, height: 900 })
  }

  state(state, reason) { this.emit('state', { state, ...(reason ? { reason } : {}) }) }
}

/** 当作模块用（主机的测试钩子）：new ScreenFeed(options)。 */
export class ScreenFeed extends FakeScreenFeed {
  constructor(_options = {}) { super() }
}

export function fakeTracer() {
  const records = []
  return {
    records,
    event(name, attrs = {}) { records.push({ name, ...attrs }) },
    span() { return () => 0 },
    async flush() {},
    of(name) { return records.filter((r) => r.name === name) },
  }
}

/**
 * 搭一个 VoiceFront：假外壳端口、假语音会话、假音频端口、可控的时钟。
 * 缺省把“说话的节奏”和进度播报关掉（replyGapMs、sayReplyMs、progressSilenceMs 为 0），专门的测试再打开；会话的话由它原样说出来（alongside 为 false），
 * 屏幕上写全文、嘴上说短的那一种在 front-talk.test.mjs。
 */
export function setupFront({
  profileId = 'fake-voice', profile = fakeProfile(), status, startError = null, failures = [], sessionOptions = {},
  options = {}, createSession = null, audioFactory = null, listProfiles = undefined, judge = null,
  screen = null, screenFeed = undefined, early = undefined, localCommand = undefined, ear = undefined, earState = undefined,
  sound = undefined, alongside = false, language = undefined, standIn = undefined, hidden = undefined,
} = {}) {
  const clock = createFakeClock()
  const order = []
  const port = fakeShellPort({ order })
  const create = fakeSessionFactory({
    profile, failures,
    sessionOptions: { ...sessionOptions, onCall: (c) => order.push(`session:${c.method}`) },
  })
  const audios = []
  const makeAudio = audioFactory ?? (() => new FakeAudioPort({ status, startError, ear: earState, onCall: (c) => order.push(`audio:${c.method}`) }))
  const tracer = fakeTracer()
  const up = []
  const logs = []
  const feeds = []
  const createScreenFeed = screenFeed === null ? null : () => { const f = screenFeed ?? new FakeScreenFeed(); feeds.push(f); return f }
  const front = new VoiceFront({
    port, profileId,
    createSession: createSession ?? (async (...args) => { order.push('createSession'); return create(...args) }),
    createAudio: () => { const a = makeAudio(); audios.push(a); return a },
    listProfiles: listProfiles === undefined ? async () => [profile] : listProfiles,
    judge, early, localCommand, ear, sound, alongside, language, standIn, hidden, createScreenFeed, screen,
    tracer, log: (line) => logs.push(line),
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    options: { progressSilenceMs: 0, sayReplyMs: 0, replyGapMs: 0, ...options },
  })
  front.onMessage = (m) => { up.push(m); order.push(`up:${m.type}`) }
  return {
    clock, port, create, tracer, up, logs, front, order, audios, feeds,
    get audio() { return audios.at(-1) ?? null },
    get feed() { return feeds.at(-1) ?? null },
    session: () => create.created.at(-1) ?? null,
    /** hello、开始对话，等到对话开着。返回语音会话。 */
    async live({ hello = true } = {}) {
      if (hello) port.emit({ type: 'hello', pid: 100, windowIds: ['7'] })
      port.emit({ type: 'voice', action: 'start' })
      await clock.flush()
      if (front.state !== 'live') throw new Error(`对话没开起来：${front.state}`)
      return create.created.at(-1)
    },
    /** 会话发给外壳一条状态。 */
    state(state) { return front.send({ type: 'state', state }) },
    /** 会话做到一半弹了确认卡，在等他点。 */
    asking(id = 'c_1', title = '要删除吗？') { this.state('acting'); return front.send({ type: 'confirm', id, title }) },
    /** 交给会话的意图。 */
    intents() { return up.filter((m) => m.type === 'intent') },
  }
}

// ───────────── 边听边做 ─────────────

const MOSS_LIKE = { dispatch: 'transcript', capabilities: { fullDuplex: true, verbatim: true } }

/**
 * 搭一个开了边听边做的语音前台，对话已经开着（front-clause.test.mjs、front-ear.test.mjs 共用）。
 * @param {Object} [o]
 * @param {(text:string, info:Object) => 'task'|'chat'} [o.verdict]   判定的结果（抛错也行）
 * @param {number} [o.judgeMs]      判定多久才回答；'never' 是永远不回答
 * @param {(text:string) => boolean} [o.local]   本机认不认得出
 * @param {boolean} [o.session]     像会话那样回应：收到 intent 进 acting，收到 stop 进 stopped（缺省 true）
 */
export async function flowFront({ verdict = () => 'task', judgeMs = 0, local = () => false, session = true, profile = {}, ...rest } = {}) {
  const asked = []
  const locals = []
  const log = []
  const t = setupFront({
    profile: fakeProfile({ ...MOSS_LIKE, ...profile, capabilities: { ...MOSS_LIKE.capabilities, ...(profile.capabilities ?? {}) } }),
    early: true,
    localCommand: (text) => { locals.push(text); return local(text) },
    judge: (text, info) => {
      const entry = { text, at: t.clock.now() - t.t0, partial: info.partial, context: info.context, turnId: info.turnId, aborted: false }
      asked.push(entry)
      info.signal.addEventListener('abort', () => { entry.aborted = true })
      return new Promise((resolve, reject) => {
        if (judgeMs === 'never') return
        t.clock.setTimeout(() => { try { resolve(verdict(text, info)) } catch (err) { reject(err) } }, judgeMs)
      })
    },
    ...rest,
  })
  const s = await t.live()
  t.t0 = t.clock.now()
  t.up.length = 0
  t.port.sent.length = 0
  t.front.onMessage = (m) => {
    t.up.push(m)
    log.push([t.clock.now() - t.t0, describe(m)])
    if (!session) return
    if (m.type === 'intent' || m.type === 'resume') t.state('acting')
    if (m.type === 'stop') t.state('stopped')
  }
  return Object.assign(t, {
    s, asked, locals,
    /** 交给会话的每条消息，写成一行。 */
    out: () => log.map(([, line]) => line),
    /** 同上，带时刻（毫秒，从对话开着算起）。 */
    timed: () => log,
    /** 只看这之后的。 */
    clear: () => { log.length = 0; asked.length = 0; locals.length = 0; t.up.length = 0; t.port.sent.length = 0 },
    /** 走到这个时刻。 */
    at: async (ms) => { await t.clock.advance(Math.max(0, t.t0 + ms - t.clock.now())) },
    speech: async (phase) => { t.s.emit('user_speech', { phase }); await t.clock.advance(0) },
    /** 来了一次转写。 */
    hear: async (text, { final = false, turnId = '1', ...more } = {}) => {
      t.s.emit('user_text', { text, final, ...(turnId ? { turnId } : {}), ...more })
      await t.clock.advance(0)
    },
    /** 本机听写定稿了一段（没定稿的给 final: false）。真的在说完约 0.25 秒后到，silenceMs 就是这个。 */
    ear: async (text, options = {}) => {
      t.audio.heard(text, options)
      await t.clock.advance(0)
    },
    turn: async (text, { turnId = '1', addressed = true } = {}) => {
      t.s.emit('user_turn', { ...(turnId ? { turnId } : {}), text, addressed })
      await t.clock.advance(0)
    },
    delegate: async (request, { turnId = '1', mode = 'act' } = {}) => {
      const id = `call_${t.s.of('resolve').length + 1}`
      t.s.emit('delegate', { id, request, mode, ...(turnId ? { turnId } : {}) })
      await t.clock.advance(0)
      return t.s.of('resolve').find((r) => r.id === id)
    },
  })
}

/**
 * 搭一个只听不说的语音前台（档案 on-device，front-listen.test.mjs 用）：真的档案和连接器，假音频端口，可控的时钟。
 * @param {Object} [o]
 * @param {boolean} [o.open]      缺省 true：外壳已经 hello、startListening() 已经调过，正听着，之前的消息清掉了
 */
export async function listenFront({ open = true, ...rest } = {}) {
  const profile = await loadVoiceProfile('on-device')
  const t = setupFront({ profileId: 'on-device', profile, createSession: (id, options) => listenOnDevice({ profile, ...options }), ...rest })
  let log = []
  let n = 0
  Object.assign(t, {
    t0: t.clock.now(),
    state: (state) => t.front.send({ type: 'state', state, display: 1 }),
    hello: async (pid = 100) => { t.port.emit({ type: 'hello', pid, windowIds: ['7'] }); await t.clock.flush() },
    voice: async (action) => { t.port.emit({ type: 'voice', action }); await t.clock.flush() },
    /** 交给会话的每条消息，写成一行；timed 带时刻（从 t0 算起）。 */
    out: () => log.map(([, line]) => line),
    timed: () => log,
    /** 发给外壳的，voice_level 不算。 */
    shown: (...types) => t.port.sent.filter((m) => types.includes(m.type)),
    clear: () => { log = []; t.up.length = 0; t.port.sent.length = 0 },
    at: async (ms) => { await t.clock.advance(Math.max(0, t.t0 + ms - t.clock.now())) },
    sound: async (on) => { t.audio.speaking(on); await t.clock.advance(0) },
    /** 还没定稿的字。 */
    draft: async (text) => { t.audio.heard(text, { final: false, n }); await t.clock.advance(0) },
    /** 停下，22 毫秒之后定稿（audio/README.md 量过的样子）。 */
    piece: async (text) => {
      t.audio.speaking(false)
      await t.clock.advance(22)
      t.audio.heard(text, { n: n++, silenceMs: 222 })
      await t.clock.advance(0)
    },
  })
  t.front.onMessage = (m) => {
    t.up.push(m)
    log.push([t.clock.now() - t.t0, describe(m)])
  }
  if (open) {
    await t.hello()
    await t.front.startListening()
    await t.clock.flush()
    if (t.front.state !== 'live') throw new Error(`没听起来：${t.front.state}`)
    t.clear()
    t.t0 = t.clock.now()
  }
  return t
}

/** 交给会话的一条消息写成一行，测试里好比。 */
function describe(m) {
  const id = m.turnId ? `[${m.turnId}]` : ''
  switch (m.type) {
    case 'intent': return `${m.final ? '整句' : '未完'}${id} ${m.text}`
    case 'retract': return `收回${id} ${m.reason}`
    case 'hold': return `停手${id}`
    case 'summon': return '召唤'
    case 'stop': return '停'
    default: return m.type
  }
}
