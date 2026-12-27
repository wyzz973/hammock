/**
 * 让 Hammock 自己去做准头测试（host/http/aim/aim.html）：真的会话、真的模型，在假桌面的一个窗口里，看着画面点。
 *
 *   node bench/aim/run.mjs [--mode click] [--count 30] [--seed 7] [--say "…"] [--answers] [--save 目录]
 *
 * 不走捷径：窗子没有名字、没有角色，读控件读不到；屏幕上的字、图形，用驱动的同一份代码从截图里认（driver/tools/eye，
 * 先照它的 README 编好，用 --eye 或者 HAMMOCK_EYE 指过去）。没有编的，退回去读网页，准头的数就不能算。
 * --answers 不问模型，照标准答案做：量的是手和本机这一段有多快、有多准。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { DEFAULT_SCREEN_PROFILE } from '../../host/settings/choices.mjs'
import { createScreenPlanner } from '../../host/models/screen.mjs'
import { Browser } from '../screen/browser.mjs'
import { FakeNative } from '../screen/fake-native.mjs'
import { checked } from '../screen/params.mjs'
import { play } from '../screen/play.mjs'

const UI = fileURLToPath(new URL('../../host/http/aim/', import.meta.url))
/** 不同的测法，人会怎么跟它说。 */
export const ASK = {
  click: '哪扇窗亮了灯就点哪扇，一直点到结束',
  double: '哪扇窗亮了灯就双击哪扇，一直做到结束',
  right: '哪扇窗亮了灯就在哪扇上点右键，一直做到结束',
  hold: '哪扇窗亮了灯就按住哪扇，按一秒再松开，一直做到结束',
  hover: '哪扇窗亮了灯就把鼠标停到哪扇上，不要点，一直做到结束',
  mod: '哪扇窗亮了灯就按着 shift 点哪扇，一直做到结束',
  drag: '把纸飞机拖进亮灯的窗里，拖进去还会再来一次，一直做到结束',
  trace: '按住鼠标，沿着灯串从绿灯描到橙灯，描完还有下一条，一直做到结束',
  scroll: '下面白条里写着亮灯的窗在哪边，滚过去找到它，点它，一直做到结束',
  slide: '下面白条里写着月光要调到多少，把滑块拖到那儿，一直做到结束',
  type: '下面白条里写什么，就往门牌里打什么，一直做到结束',
  key: '下面白条里写哪个键就按哪个键，一直做到结束',
  all: '屏幕下面的白条里写着这一题要做什么，你照着做，做完会换下一题，一直做到结束',
}

/** 驱动的认字和找图形：开一个进程，一张图一张图地问。 */
export class EyeTool {
  #child; #waits = []; #dir; #n = 0
  static async open(path) {
    const t = new EyeTool()
    t.#dir = await mkdtemp(join(tmpdir(), 'hammock-eye-'))
    t.#child = spawn(path, ['--batch'], { stdio: ['pipe', 'pipe', 'ignore'] })
    createInterface({ input: t.#child.stdout }).on('line', (l) => t.#waits.shift()?.(JSON.parse(l)))
    return t
  }

  async ask(png, req) {
    const file = join(this.#dir, `${this.#n = (this.#n + 1) % 8}.png`)
    await writeFile(file, png)
    return new Promise((ok) => { this.#waits.push(ok); this.#child.stdin.write(`${JSON.stringify({ png: file, ...req })}\n`) })
  }

  /** 样子的那张图存着，按名字只存一遍。 */
  async keep(id, png) { const file = join(this.#dir, `keep-${id}.png`); if (!existsSync(file)) await writeFile(file, png); return file }

  /** 会不会照样子找：编得早的小工具不会。 */
  canLike = false
  async probe(png) { this.canLike = 'like' in await this.ask(png, { text: false, like: { rect: [0, 0, 12, 12] } }) }

  async close() { this.#child.kill(); await rm(this.#dir, { recursive: true, force: true }) }
}

/** 开一块桌面，前面是铺满的一个窗口，里面就是测试面板。认字、找图形换成从截图里真的认。 */
export async function openPanel(options, tool) {
  const read = async (name, type) => [`/${name}`, { type: `${type}; charset=utf-8`, body: await readFile(join(UI, name), 'utf8') }]
  const native = await FakeNative.open({ ...options, virtual: Object.fromEntries(await Promise.all([read('aim.html', 'text/html'), read('aim.css', 'text/css'), read('aim.js', 'text/javascript')])) })
  await native.page.evaluate(() => {
    Desk.app({
      key: 'aim', id: 'com.example.web', name: '网页', en: 'Web', icon: DeskIcons.app.browser, dock: false, blind: true, size: [Desk.W, Desk.H - 28 - 92], at: [0, 28], // 到程序坞上面为止：盖住了下面那句话，谁也没法照着做
      open(win) { const f = Desk.h('iframe', { src: '/aim.html' }); Object.assign(f.style, { width: '100%', height: '100%', border: '0', display: 'block' }); Object.assign(win.body.style, { padding: 0, height: '100%' }); win.body.append(f) },
    })
  })
  await native.desk.open('aim')
  await native.page.evaluate(async () => { for (let i = 0; i < 100 && !document.querySelector('iframe').contentWindow.aim; i++) await new Promise((r) => setTimeout(r, 30)) })
  if (tool) {
    const request = native.request.bind(native), shot = async () => Buffer.from((await native.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')
    // 照样子找、照样子接着点：驱动里是一个进程的事，这儿用同一份找的代码，自己拼出那个圈
    await tool.probe(await shot())
    const looks = new Map(), samples = new Map(), listeners = new Set()
    /** 模型看的那一眼，清楚的一张。拍的时候画面已经又变了的，就没有：样子只能从它看的那一眼里学。 */
    const same = async (seq) => { const png = await shot(); return (await request('lookScreen', { since: seq, image: false })).changed?.share ? null : png }
    const like = async ({ sample, ...rest }) => {
      const known = sample.id ? samples.get(sample.id) : { png: await looks.get(sample.seq), rect: sample.rect }
      if (!known || !(known.png || known.id)) throw Object.assign(new Error('那一眼的画面已经没有了'), { code: 'LOOK_CHANGED' })
      const id = sample.id ?? `s${samples.size + 1}`
      samples.set(id, known)
      const { like: got } = await tool.ask(await shot(), { text: false, like: known.id ? { id: known.id } : { png: await tool.keep(id, known.png), rect: known.rect }, ...(rest.region ? { region: rest.region } : {}) })
      if (got.error) throw Object.assign(new Error(got.error), { code: 'INVALID_ARGUMENT' })
      known.id ??= got.id
      return { sample: id, seq: 0, tookMs: got.tookMs, found: got.found.slice(0, rest.max ?? 40) }
    }
    const reflex = async ({ sample, act, max = Infinity, same = 1, idleMs = 2500, totalMs = 60_000 }, { signal } = {}) => {
      const done = [], began = Date.now(), one = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 4
      let id = null, last = began, spent = [], left = [] // spent：刚点过、还没变样的那几处，不接着点
      for (;;) {
        const now = Date.now(), end = (ended) => ({ ended, done, left, seq: 0 })
        if (signal?.aborted || done.length >= max || now - last > idleMs || now - began > totalMs) return end(signal?.aborted ? 'stopped' : done.length >= max ? 'max' : now - last > idleMs ? 'idle' : 'time')
        const got = await like(id ? { sample: { id } } : { sample })
        id ??= got.sample
        left = got.found.map((f) => f.bounds)
        spent = spent.filter((s) => left.some((b) => one(b, s)))
        const back = left.filter((b) => !spent.some((s) => one(b, s))), next = back.find((b) => done.filter((d) => one(d.box, b)).length < same)
        if (!next && back.length) return end('again')
        if (!next) continue
        const x = next[0] + next[2] / 2, y = next[1] + next[3] / 2
        await request('screenInput', { do: 'move', x, y, durationMs: 30 })
        const { at } = await request('screenInput', { do: 'click', x, y, ...act })
        spent.push(next); done.push({ x, y, at, seenAt: now, box: next }); last = Date.now()
        for (const fn of listeners) fn({ type: 'event', event: 'reflex.did', x, y, at })
      }
    }
    const onEvent = native.onEvent.bind(native), supports = native.supports.bind(native)
    native.onEvent = (fn) => { listeners.add(fn); const off = onEvent(fn); return () => { listeners.delete(fn); off() } }
    native.supports = (feature) => (tool.canLike && ['screen-like', 'screen-reflex'].includes(feature)) || supports(feature)
    native.request = async (method, params = {}, o) => {
      if (method === 'findLike') return like(checked(method, params))
      if (method === 'reflex') return reflex(checked(method, params), o)
      if (method === 'lookScreen' && params.image) { const got = await request(method, params, o); if (tool.canLike && !looks.has(got.seq)) { looks.set(got.seq, same(got.seq).catch(() => null)); for (const seq of looks.keys()) { if (looks.size <= 4) break; looks.delete(seq) } } return got }
      if (method === 'screenText') { const { text } = await tool.ask(await shot(), { text: true }); return { seq: 0, at: Date.now(), ...text } }
      if (method === 'shapesAt') { const { points } = await tool.ask(await shot(), { points: [[params.x, params.y]], radius: params.radius ?? 40, text: false }); return { seq: 0, shapes: points[0].shapes, tookMs: points[0].tookMs } }
      return request(method, params, o)
    }
  }
  return native
}

/** 在面板里跑一段。 */
export const inPanel = (native, fn, ...args) => native.page.evaluate(`(${fn})(document.querySelector('iframe').contentWindow, ...${JSON.stringify(args)})`)

/** 标准答案：直接读出这一题要什么，写成指令。 */
async function answer(native) {
  const t = await inPanel(native, (w) => { const t = w.aim.trial, f = document.querySelector('iframe').getBoundingClientRect(), at = (s) => { const r = w.document.querySelector(s).getBoundingClientRect(); return [r.left + f.left, r.top + f.top, r.width, r.height] }; return t && !t.done ? { kind: t.kind, box: t.box && [t.box[0] + f.left, t.box[1] + f.top, t.box[2], t.box[3]], want: t.want, name: t.name, way: t.way, plane: t.plane?.map((v, i) => v + (i ? f.top : f.left)), line: t.line?.map(([x, y]) => [x + f.left, y + f.top]), ...(t.kind === 'scroll' ? { zone: at((t.way === 'up' || t.way === 'down') ? '.near .facade' : '#train') } : {}), ...(t.kind === 'slide' ? { lamp: at('#lamp'), value: Number(w.document.getElementById('lamp').value) } : {}) } : w.aim.running })
  if (t === true) return 'wait 100'
  if (!t) return 'done "测完了"'
  const px = ([x, y]) => { const k = 1600 / 1512; return `${Math.round(x * k)},${Math.round(y * k)}` }, at = t.box && px([t.box[0] + t.box[2] / 2, t.box[1] + t.box[3] / 2])
  switch (t.kind) {
    case 'double': return `double_click ${at}`
    case 'right': return `right_click ${at}`
    case 'hold': return `hold ${at} 850`
    case 'hover': return `hover ${at}`
    case 'mod': return `shift+click ${at}`
    case 'drag': return `drag ${px(t.plane)} to ${at}`
    case 'trace': return `drag ${t.line.map(px).join(' to ')}`
    case 'slide': { const [x, y, w, h] = t.lamp, to = (v) => px([x + 12 + ((w - 24) * v) / 100, y + h / 2]); return `drag ${to(t.value)} to ${to(t.want)}` }
    case 'scroll': { // 还没露出来的先滚到正中间，再点
      const i = t.way === 'up' || t.way === 'down' ? 1 : 0, c = [t.zone[0] + t.zone[2] / 2, t.zone[1] + t.zone[3] / 2], far = Math.abs(t.box[i] + t.box[i + 2] / 2 - c[i])
      return far > t.zone[i + 2] / 2 - 30 ? `scroll ${t.way} ${Math.round(Math.min(far, t.zone[i + 2] * 0.9) * (1600 / 1512))} ${px(c)}` : `click ${at}`
    }
    case 'type': return `click ${at}\ntype "${t.want}"`
    case 'key': return `press ${{ ' ': 'space', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'return', Escape: 'esc', Tab: 'tab' }[t.want]}`
    default: return `click ${at}`
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values: o } = parseArgs({ options: { mode: { type: 'string', default: 'click' }, count: { type: 'string' }, seed: { type: 'string', default: '7' }, say: { type: 'string' }, answers: { type: 'boolean', default: false }, profile: { type: 'string', default: DEFAULT_SCREEN_PROFILE }, careful: { type: 'string', default: 'gpt-6.1-terra' }, eye: { type: 'string', default: process.env.HAMMOCK_EYE ?? '' }, save: { type: 'string' }, json: { type: 'string' }, limit: { type: 'string', default: '180' } } })
  const count = Number(o.count ?? (o.mode === 'all' ? 22 : 12)), tool = o.eye && existsSync(o.eye) ? await EyeTool.open(o.eye) : null
  if (!tool) console.log('没有用驱动的眼睛（--eye）：字和图形是读网页读来的，准头不算数')
  const browser = await Browser.launch({ width: 1512, height: 982, scale: 2 })
  try {
    const kase = {
      id: `aim-${o.mode}`, say: o.say ?? ASK[o.mode] ?? ASK.all, check: () => ({ 完了: true }),
      setup: async (h) => { await inPanel(h.native ?? h, (w, opts) => { w.focus(); w.aim.start(opts) }, { mode: o.mode, count, seed: Number(o.seed), who: 'hammock' }) },
      solve: Array.from({ length: 400 }, () => async (h) => answer(h.native ?? h)),
    }
    let end = null
    const result = await play(kase, {
      browser, pace: 0, limitMs: Number(o.limit) * 1000, open: (options) => openPanel(options, tool),
      ...(o.answers ? {} : { planner: () => createScreenPlanner(o.profile, { careful: o.careful === 'off' ? null : o.careful }) }),
      onEnd: async (native, { run }) => {
        end = { results: await inPanel(native, (w) => w.aim.results), summary: await inPanel(native, (w) => w.aim.last ? { ...w.aim.last, results: undefined } : w.aim.summary()), running: await inPanel(native, (w) => w.aim.running), did: run.did.map(({ line, ok, by, note, ms }) => ({ line, ok, by, note, ms })), rounds: run.rounds.length }
        if (o.save) { await mkdir(o.save, { recursive: true }); const { data } = await native.page.send('Page.captureScreenshot', { format: 'png' }); await writeFile(join(o.save, `${kase.id}.png`), Buffer.from(data, 'base64')) }
      },
    })
    const s = end.summary, kinds = [...new Set(end.results.map((r) => r.kind))]
    console.log(`${o.answers ? '标准答案' : o.profile}：${end.results.length}/${count} 题${end.running ? '（没做完）' : ''}，一次就中 ${s.first}，平均差 ${s.off ?? '—'} 像素，每分钟 ${s.perMinute ?? '—'} 下，一下多半 ${(s.ms / 1000).toFixed(2)} 秒，看了 ${end.rounds} 眼，收尾：${result.outcome}`)
    for (const k of kinds) { const l = end.results.filter((r) => r.kind === k), off = l.map((r) => r.off).filter((v) => v !== null); console.log(`  ${k.padEnd(7)} ${l.filter((r) => r.first).length}/${l.length}   差 ${off.length ? (off.reduce((a, b) => a + b, 0) / off.length).toFixed(1) : '—'}   ${(l.map((r) => r.ms).sort((a, b) => a - b)[l.length >> 1] / 1000).toFixed(2)} 秒`) }
    if (process.env.VERBOSE) for (const d of end.did) console.log('   ·', d.line, d.ok ? '' : '✗', d.by ?? '', d.note ?? '', `${d.ms} 毫秒`)
    if (o.json) await writeFile(o.json, JSON.stringify(end, null, 1))
  } finally { await browser.close(); await tool?.close() }
}
