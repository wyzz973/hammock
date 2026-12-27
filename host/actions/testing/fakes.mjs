import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

/** 测试用的假外壳，和假应用（bench/e2e/apps/）底下的假驱动。不依赖真实模型、helper 和桌面。 */

export function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new Error('aborted')); return }
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = () => { clearTimeout(t); reject(signal.reason ?? new Error('aborted')) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** 等某个条件成立（轮询），测试里等异步状态用。 */
export async function until(predicate, { timeoutMs = 2000, stepMs = 5 } = {}) {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: 等待超时')
    await delay(stepMs)
  }
}

// ───────────────────────── 假外壳 ─────────────────────────

export class FakeShell {
  constructor() { this.messages = [] }
  send(msg) { this.messages.push(msg) }
  of(type) { return this.messages.filter((m) => m.type === type) }
  last(type) { return this.of(type).at(-1) ?? null }
  states() { return this.of('state').map((m) => m.state) }
}

// ───────────────────────── 假驱动 ─────────────────────────

/**
 * 一个按“画面”工作的假驱动。screen 是一个可变的元素列表，perform 的效果由 onPerform 决定。
 *
 * @param {Object} [options]
 * @param {Object[]} [options.elements]      初始元素（contract ViewElement）
 * @param {(action, view, ctx)=>Promise<Object>|Object} [options.onPerform]   返回回执的一部分（status、effect、reason……）
 * @param {string} [options.appName]
 * @param {number} [options.observeMs]       看一眼要多久（缺省 0：下一个微任务就回来）
 * @param {(app:string)=>boolean|Promise<boolean>} [options.opensQuietly]   打开这个应用会不会弹放行卡（缺省都不弹）
 * @param {number} [options.attachMs]        选定应用要多久
 * @param {number} [options.followMs]        订阅画面要多久。给了就和真驱动一样：平时先看、看完才去订阅，订阅好之前看的那一份
 *                                           reuse 拿不回来；observe 带 follow 的先订阅好再看。缺省 0：当作一直订阅着
 * @param {boolean} [options.deaf]           画面自己变了也不知道：没推过画面事件时，reuse 照样拿回旧的（真机上浅色的小按钮冒出来就是这样）
 * @param {boolean} [options.watches]        会不会盯着做（动作 watch），缺省不会。会的时候由测试来演：driver.watching 是正在盯的那一条，
 *                                           appear(标题) 冒出来一个就点一下，end('idle' | 'until' | 'gone') 停下来。回执的写法和真驱动一样
 */
export class FakeDriver {
  #quiet
  /** 从上一个观察包到现在派发过动作：reuse 不能再用那一个。 */
  #dispatched = false
  /** 从上一个观察包到现在报过画面变了。 */
  #told = false
  /** 画面的订阅（followMs）：在途或者建好了的；ready 是建好了；上一个观察包是不是建好之后看的。 */
  #feed = null
  #ready = false
  #covered = false

  constructor({ elements = defaultElements(), onPerform = null, appName = 'Fixture', attached = true, image = null, windowSize = { width: 400, height: 300 }, target = null, observeMs = 0, attachMs = 0, followMs = 0, opensQuietly = () => true, deaf = false, watches = false } = {}) {
    this.deaf = deaf
    this.watches = watches
    this.watching = null
    this.attachMs = attachMs
    this.followMs = followMs
    this.elements = elements.map((e) => ({ ...e }))
    this.onPerform = onPerform
    this.observeMs = observeMs
    this.#quiet = opensQuietly
    this.appName = appName
    this.image = image // { path, width, height, mime }：给了就用这张真实图片，否则用不存在的占位路径
    this.windowSize = windowSize
    this.targetOverride = target
    this.seq = 0
    this.current = null
    // reused：reuse 直接拿回上一个的次数；settle：每次 perform 带的 settle；clash：观察和派发撞在一起的次数（驱动不能被两边同时用）
    this.calls = { observe: 0, perform: [], stop: [], attach: [], observeArgs: [], reused: 0, settle: [], clash: 0 }
    this.observing = 0
    this.performing = 0
    this.listeners = new Set()
    this.watchers = new Set()
    this.lastStable = null
    this.excluded = []
    this._target = attached ? (target ? { ...target } : { appHandle: 'h1', appName, bundleId: 'test.fixture', windowId: '101', title: 'Fixture window' }) : null
    /** 这个应用别的窗口：{ id, title }。它们冒出来、关掉都没有画面事件，和真机一样要重新看一眼才知道。 */
    this.otherWindows = []
  }

  get target() { return this._target ? { ...this._target } : null }
  targetInfo() {
    // 窗口在屏幕上的位置是假的固定值：外壳的 pointer、confirm.rect 用屏幕坐标
    return this._target ? { windowId: this._target.windowId, title: this._target.title ?? '', visible: true, hidden: null, thumbnailPath: null, bounds: { x: 200, y: 120, width: 800, height: 600 } } : null
  }
  setExcludedWindows(ids) { this.excluded = ids }

  async listApps() { return [{ id: 'test.fixture', name: this.appName, bundleId: 'test.fixture', running: true }] }

  async attach(selector, { signal } = {}) {
    this.calls.attach.push(selector)
    if (this.attachMs) await delay(this.attachMs, signal)
    this.#feed = null
    this.#ready = false
    this._target = this.targetOverride ? { ...this.targetOverride } : { appHandle: 'h1', appName: this.appName, bundleId: 'test.fixture', windowId: '101', title: 'Fixture window' }
    return { ...this._target }
  }

  /** 打开这个应用会不会弹放行卡（contract）。 */
  async opensQuietly(app, { signal } = {}) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted')
    return Boolean(await this.#quiet(app))
  }

  canWatch() { return this.watches }

  /** 盯着的时候照常可以观察，所以不算占着驱动（performing）。叫停之后，路上的那一次命中还是会到。 */
  #keepWatch(action, view, { signal, onHit }) {
    const title = action.target?.describe ?? view.elements.find((e) => e.id === String(action.target?.element))?.label
    const { times, all, until } = action.args ?? {}
    return new Promise((resolve) => {
      let hits = 0
      const end = (ended) => {
        if (this.watching !== watching) return
        this.watching = null
        signal?.removeEventListener('abort', stop)
        const did = hits > 0 ? `点了 ${hits} 次“${title}”` : `没有点到“${title}”`
        const out = (status, summary, extra) => resolve({ status, hits, ended, effect: { changed: hits > 0, summary }, ...extra })
        if (ended === 'stopped') out('cancelled', `${did}，停下了`, { reason: 'STOPPED', detail: '已停止' })
        else if (ended === 'gone') out('failed', did, { ended: undefined, reason: 'TARGET_GONE', detail: '盯着的窗口关掉了' })
        else if (ended === 'until') out('done', `${did}，出现了“${until}”，停了`)
        else if (ended === 'times') out('done', did)
        else if (hits > 0) out('done', `${did}，之后 60 秒没有新的，停了`)
        else out('failed', did, { reason: 'NO_EFFECT', detail: `盯了 60 秒，“${title}”一直没有出现` })
      }
      const appear = (label = title, bounds = [10, 20, 40, 40]) => {
        this.#dispatched = true
        onHit?.({ n: ++hits, at: Date.now(), label, bounds, ms: 30 })
        if (!all && hits >= (times ?? 1)) end('times')
      }
      const stop = () => { void delay(1).then(() => end('stopped')) }
      const watching = this.watching = { title, args: { times, all, until }, appear, end }
      signal?.addEventListener('abort', stop, { once: true })
    })
  }

  /** reuse：画面没有变过、也没有派发过动作时，直接返回上一个观察包（contract）。 */
  async observe({ image = true, signal, region = null, reuse = false, follow = false } = {}) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted')
    if (this.performing) this.calls.clash++
    if (reuse && !region && this.current && !this.#dispatched && (!image || this.current.image) && (!this.followMs || this.#covered)
      && this.current.target.windowId === (this._target?.windowId ?? '')
      && (this.deaf ? !this.#told : JSON.stringify([this.current.elements, this.current.texts ?? []]) === JSON.stringify([this.elements, this.texts ?? []]))) {
      this.calls.reused++
      return this.current
    }
    this.calls.observe++
    this.calls.observeArgs.push({ image, region, ...(reuse ? { reuse } : {}) })
    const subscribe = () => { this.#feed ??= delay(this.followMs).then(() => { this.#ready = true }); return this.#feed }
    if (this.followMs && follow) await subscribe()
    this.#covered = this.#ready
    if (this.observeMs) {
      this.observing++
      try { await delay(this.observeMs, signal) } finally { this.observing-- }
    }
    this.#dispatched = this.#told = false
    const seq = ++this.seq
    const view = Object.freeze({
      id: `v_${seq}`,
      seq,
      capturedAt: Date.now(),
      target: this._target ? { ...this._target } : { appHandle: '', appName: '', bundleId: null, windowId: '', title: '' },
      windowSize: { ...this.windowSize },
      image: image ? (this.image ? { ...this.image } : { path: `/tmp/fake-${seq}.jpg`, width: 800, height: 600, mime: 'image/jpeg' }) : null,
      elements: this.elements.map((e) => ({ ...e })),
      ...(this.texts ? { texts: this.texts.map((t) => ({ ...t })) } : {}), // 看得见、不能操作的文字；没给就没有这一项
      elementsText: this.elements.map((e) => `${e.id} ${e.role.replace(/^AX/, '')} ${JSON.stringify(e.label ?? '')}${e.value ? ` =${JSON.stringify(e.value)}` : ''}`).join('\n'),
      truncated: false,
      focusedElementId: null,
      windows: [
        ...(this._target ? [{ id: this._target.windowId, title: this._target.title ?? '', isTarget: true, observable: true }] : []),
        ...this.otherWindows.map(({ id, title }) => ({ id, title, isTarget: false, observable: true })),
      ],
    })
    this.current = view
    if (this.followMs) void subscribe()
    return view
  }

  async perform(action, { view, signal, settle, onHit } = {}) {
    const startedAt = Date.now()
    this.calls.perform.push(action)
    this.calls.settle.push(settle ?? null)
    if (this.observing || this.performing || this.watching) this.calls.clash++
    const base = { actionId: action.id, viewId: action.viewId, startedAt }
    if (!view || view.id !== action.viewId || this.current?.id !== view.id) {
      return { ...base, status: 'rejected', reason: 'STALE_VIEW', detail: '观察包过期', finishedAt: Date.now() }
    }
    if (action.kind === 'watch') {
      const part = this.watches ? await this.#keepWatch(action, view, { signal, onHit }) : { status: 'rejected', reason: 'INVALID_ACTION', detail: '现在的 helper 不会盯着做，要换成新版' }
      return { ...base, route: 'ax', ...part, finishedAt: Date.now() }
    }
    this.performing++
    try {
      const part = this.onPerform ? await this.onPerform(action, view, { signal, driver: this }) : null
      // 在派发之前就被拒掉的、本来就是要的样子没有动手的：画面没有因为我们变过
      if (part?.status !== 'rejected' && !part?.effect?.already) this.#dispatched = true
      return { ...base, status: 'done', route: 'ax', effect: { changed: true }, ...part, finishedAt: Date.now() }
    } catch (err) {
      this.#dispatched = true
      if (signal?.aborted) return { ...base, status: 'cancelled', reason: 'STOPPED', detail: '已停止', finishedAt: Date.now() }
      return { ...base, status: 'failed', reason: 'DRIVER_ERROR', detail: err.message, finishedAt: Date.now() }
    } finally {
      this.performing--
    }
  }

  onScreen(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * contract 的 watch：事件形如 { type: 'screen'|'takeover'|'stop'|'placement', ... }。
   * waitForStable 按 since（没有时按 t）≥ after 对齐。
   */
  watch() {
    const driver = this
    const listeners = new Set()
    const waiters = new Set()
    const handle = {
      closed: false,
      _deliver(event) {
        if (handle.closed) return
        for (const l of [...listeners]) l(event)
        for (const w of [...waiters]) w(event)
      },
      on(listener) { listeners.add(listener); return () => listeners.delete(listener) },
      waitFor(predicate, { timeoutMs = 10_000, signal } = {}) {
        return new Promise((resolve, reject) => {
          const cleanup = () => { waiters.delete(waiter); clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
          const waiter = (event) => { if (event === null) { cleanup(); reject(Object.assign(new Error('closed'), { code: 'WATCH_CLOSED' })); return } if (predicate(event)) { cleanup(); resolve(event) } }
          const onAbort = () => { cleanup(); reject(Object.assign(new Error('aborted'), { code: 'WATCH_ABORTED' })) }
          const timer = setTimeout(() => { cleanup(); reject(Object.assign(new Error('timeout'), { code: 'WATCH_TIMEOUT' })) }, timeoutMs)
          if (signal?.aborted) { onAbort(); return }
          signal?.addEventListener('abort', onAbort, { once: true })
          waiters.add(waiter)
        })
      },
      waitForStable({ after = Date.now(), timeoutMs, signal } = {}) {
        const fresh = (e) => e.type === 'screen' && e.change === 'stable' && (e.since ?? e.t) + 1 >= after
        if (driver.lastStable && fresh(driver.lastStable)) return Promise.resolve(driver.lastStable)
        return handle.waitFor(fresh, { timeoutMs, signal })
      },
      waitForChange({ after = Date.now(), timeoutMs, signal } = {}) {
        return handle.waitFor((e) => e.type === 'screen' && e.change === 'changed' && e.t + 1 >= after, { timeoutMs, signal })
      },
      close() { handle.closed = true; for (const w of [...waiters]) w(null); driver.watchers.delete(handle) },
    }
    this.watchers.add(handle)
    return handle
  }

  /** 推一个画面事件给 onScreen 和 watch 的订阅者。没有时间戳时补上 t。 */
  emitScreen(event) {
    const stamped = { t: Date.now(), ...event }
    if (stamped.change === 'stable') this.lastStable = { type: 'screen', ...stamped }
    if (stamped.change === 'changed') this.#told = true
    for (const l of [...this.listeners]) l(stamped)
    for (const w of [...this.watchers]) w._deliver({ type: 'screen', ...stamped })
  }

  /** 推一个驱动事件（takeover / stop / placement）给 watch 的订阅者。 */
  emitDriverEvent(event) {
    for (const w of [...this.watchers]) w._deliver({ t: Date.now(), ...event })
  }

  stop(reason, { scope = 'connection' } = {}) {
    this.calls.stop.push(reason)
    return Promise.resolve({ cancelled: [], released: [], timing: { roundTripMs: 0 }, scope })
  }

  /** 改一个元素的值（模拟动作生效）。 */
  setValue(id, value) {
    const el = this.elements.find((e) => e.id === id)
    if (el) el.value = value
  }

  setLabel(id, label) {
    const el = this.elements.find((e) => e.id === id)
    if (el) el.label = label
  }
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([len, body, crc])
}

/** 写一张纯色 PNG（不依赖图像库），给假应用当截图用。 */
export function writeSolidPng(path, width, height, [r, g, b] = [236, 236, 236]) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b }
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)),
  ]))
  return path
}

function defaultElements() {
  return [
    { id: '1', role: 'AXButton', label: 'Increment primary', value: null, bounds: [30, 100, 200, 32], actions: ['AXPress'], enabled: true },
    { id: '2', role: 'AXStaticText', label: null, value: 'Count: 0', bounds: [260, 106, 130, 24], actions: [], enabled: true },
    { id: '3', role: 'AXTextField', label: 'Fixture text', value: '', bounds: [30, 40, 350, 28], actions: ['AXConfirm'], enabled: true },
    { id: '4', role: 'AXButton', label: '发送', value: null, bounds: [30, 200, 120, 32], actions: ['AXPress'], enabled: true },
  ]
}
