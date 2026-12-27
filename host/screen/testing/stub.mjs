/**
 * 测循环用的假驱动、假模型、假外壳。没有真的画面：看一眼就是一份编好的控件清单和一个编号。
 * 要看真的画面、真的点中没点中，用 bench/screen/fake-native.mjs。
 */
import { NativeError } from '../../native/native-helper.mjs'
import { parseCommand } from '../../models/dialects/screen.mjs'
import { ScreenSession } from '../session.mjs'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const until = async (check, ms = 2000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw new Error(`等不到：${check}`); await sleep(4) } }

export class StubNative {
  calls = []; inputs = []; seq = 1; at = Date.now(); changed = 0
  restless = false // 画面一直停不下来
  over = null // 屏幕上每一点最上面都是它（elementAt 的回答）
  box = [0, 0, 10, 10] // 变的是哪一块
  front = { windowId: '7', pid: 1, bundleId: 'com.example.app', name: '示例', title: '第一页', x: 0, y: 0, width: 1000, height: 600 }
  windows = [this.front, { windowId: '8', name: '浏览器', title: '新闻', bundleId: 'b', pid: 2 }]
  displays = [{ id: 1, x: 0, y: 0, width: 1000, height: 600, scale: 2 }] // 最前面的窗口在第一块上
  elements = [
    { id: '1', role: 'AXButton', label: '保存', value: null, enabled: true, bounds: [100, 100, 60, 20] },
    { id: '2', role: 'AXButton', label: '删除', value: null, enabled: true, bounds: [200, 100, 60, 20] },
    { id: '3', role: 'AXTextField', label: '标题', value: '周报', enabled: true, focused: true, bounds: [100, 200, 300, 24] },
    { id: '4', role: 'AXCheckBox', label: '置顶', value: null, checked: false, enabled: true, bounds: [100, 300, 60, 20] },
  ]
  texts = [{ text: '昨天修改', bounds: [500, 300, 60, 16] }]
  /** 每个动作之后怎么变：(params, native) => void；缺省是画面变一点。 */
  after = () => this.change(0.05)
  fail = {} // 方法名 → 错误，或者返回错误的函数
  located = []
  lines = null  // 整块屏上认得出的字（screenText）；null 是这个驱动不会认
  glyphs = []   // 没有字的图形占的地方（shapesAt 只给附近的）
  listeners = new Set()
  permissions = { accessibility: true, screenRecording: true }

  change(share = 0.05) { this.seq++; this.changed = share; this.at = Date.now() }
  onEvent(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  emit(frame) { for (const fn of this.listeners) fn({ type: 'event', ...frame }) }
  supports() { return true }
  async stop() { this.calls.push({ method: 'stop' }) }

  /** 说了不给看的应用，和驱动一样遮：还说是谁、在哪儿，标题和控件不给。 */
  #masked(window, { excludeBundleIds: ids = [] }) { return ids.includes(window.bundleId) ? { ...window, title: '', hidden: true } : window }

  async request(method, params = {}, { signal } = {}) {
    this.calls.push({ method, ...params })
    if (signal?.aborted) throw new NativeError('NATIVE_CANCELLED', '停了')
    const bad = typeof this.fail[method] === 'function' ? this.fail[method](params) : this.fail[method]
    if (bad) throw bad
    switch (method) {
      case 'lookScreen': {
        // 不等满：没变就马上回，测试才快
        await sleep(1)
        const known = params.since
        const display = typeof params.display === 'number' ? this.displays.find((d) => d.id === params.display) : this.displays[0]
        if (!display) throw new NativeError('DISPLAY_UNAVAILABLE', '没有这块屏')
        return {
          seq: this.seq, at: this.at, fresh: true, quiet: !this.restless, display, displays: this.displays,
          image: params.image === false ? null : { data: 'AAAA', width: display.width, height: display.height, mime: 'image/jpeg', ...(params.image?.region ? { region: params.image.region } : {}) },
          changed: known === undefined ? null : { share: known === this.seq ? 0 : this.changed, box: this.box, ...(this.parts ? { parts: known === this.seq ? [] : this.parts } : {}) },
          trail: [], cursor: { x: 0, y: 0 }, front: this.#masked(this.front, params), windows: this.windows.map((w) => this.#masked(w, params)), ...(this.systemDialogs ? { systemDialogs: this.systemDialogs } : {}),
        }
      }
      case 'frontElements': {
        const { hidden = false, windowId, title } = this.#masked(this.front, params)
        return { pid: 1, windowId, title, truncated: false, elements: hidden ? [] : structuredClone(this.elements), texts: hidden ? [] : this.texts, ...(hidden ? { hidden } : {}) }
      }
      case 'elementAt': return this.over ?? { element: this.elements.find((e) => { const [x, y, w, h] = e.bounds; return params.x >= x && params.x < x + w && params.y >= y && params.y < y + h }) ?? null }
      case 'screenText': return this.lines ? { seq: this.seq, at: this.at, complete: true, lines: this.lines } : {}
      case 'findLike': return { sample: params.sample.id ?? `like-${params.sample.rect.join()}`, seq: this.seq, tookMs: 1, found: (this.twins ?? []).map((bounds) => ({ bounds, score: 1 })) }
      case 'reflex': return this.reflex ? this.reflex(params, this) : { ended: 'idle', done: [], seq: this.seq }
      case 'shapesAt': return { seq: this.seq, shapes: this.glyphs.map((bounds) => { const [x, y, w, h] = bounds; return { kind: 'glyph', bounds, distance: Math.hypot(Math.max(x - params.x, 0, params.x - x - w), Math.max(y - params.y, 0, params.y - y - h)) } }).filter((g) => g.distance <= params.radius) }
      case 'locateText': return { rects: this.located, via: this.located.length ? 'ocr' : null }
      case 'permissionStatus': return this.permissions
      case 'systemVolume': return { volume: params.set ?? 0.5, muted: params.muted ?? false }
      case 'openForward': { this.after({ do: 'open', ...params }, this); return { front: true, launched: false, name: params.app, pid: this.windows.find((w) => w.name === params.app)?.pid ?? 9 } }
      case 'raiseWindow': { this.after({ do: 'window', ...params }, this); return { ok: true, front: true } }
      case 'screenInput': {
        const from = Date.now()
        this.inputs.push(params)
        if (params.do !== 'move') this.after(params, this)
        return { ok: true, from, at: Date.now(), cursor: { x: params.x ?? 0, y: params.y ?? 0 } }
      }
      default: return {}
    }
  }

  /** 真的发出去的键鼠，写成一行一条，好比对。 */
  get did() {
    return this.inputs.filter((i) => i.do !== 'move').map((i) => (i.do === 'click' ? `${i.count === 1 ? '' : i.count}click ${Math.round(i.x)},${Math.round(i.y)}` : i.do === 'type' ? `type ${i.text}` : i.do === 'key' ? `key ${[...(i.modifiers ?? []), i.key].join('+')}` : i.do))
  }
}

/** 照剧本回话的模型：每次问，拿下一份答案。答案是一段文字，或者 async function* (asked) 自己一点一点给。 */
export function scripted(...answers) {
  const asked = []
  return {
    asked, profile: { capabilities: { coordSpace: 'view-px' } }, prepare() {},
    async* ask(req) {
      asked.push({ ...req, turns: structuredClone(req.turns.map((t) => ({ wrote: t.wrote, picture: Boolean(t.seen.look?.picture) }))), said: req.now.said, did: req.now.did, notes: req.now.notes })
      const answer = answers.length > 1 ? answers.shift() : answers[0]
      if (answer instanceof Error) throw answer
      if (typeof answer === 'function') { yield* answer(req); return }
      await sleep(2)
      for (const line of String(answer ?? 'none').split('\n')) yield* say(line)
      yield { type: 'model', phase: 'done', ms: 1 }
    },
  }
}

/** 一行字变成规划器会给的东西。 */
export function* say(line) {
  const got = parseCommand(line)
  if (got?.verb) yield { type: 'command', command: got }
  else if (got?.error) yield { type: 'error', message: got.error, line: got.line }
  else if (got?.prose) yield { type: 'prose', text: got.prose }
}

export function setup(planner, { options = {}, native = new StubNative(), tracer = null } = {}) {
  const sent = []
  const session = new ScreenSession({ native, shell: { send: (m) => sent.push(m) }, planner, tracer, options: { confirmTimeoutMs: 1500, permissionPollMs: 10, nudgeMs: 60, ...options } })
  const ends = []
  session.on('idle', (e) => ends.push(e))
  return {
    session, native, planner, sent, ends,
    of: (type) => sent.filter((m) => m.type === type),
    states: () => sent.filter((m) => m.type === 'state').map((m) => m.state),
    /** 说一句，等这件事完。 */
    async tell(text, extra = {}) { const n = ends.length; session.handle({ type: 'intent', text, final: true, ...extra }); await until(() => ends.length > n); return ends.at(-1) },
  }
}
