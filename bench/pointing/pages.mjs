#!/usr/bin/env node
/**
 * 同样是“看着图能不能点准”，考的是真实网站：随机界面是自己写的，难免和自己的做法合拍。
 *
 *   node bench/pointing/pages.mjs --dir <仓库外的目录> --eye <驱动的认字小工具>
 *
 * 每个网址用自己的无头浏览器打开一次（临时的用户目录，不登录、不点任何东西），拍一张，从网页里读出可点的东西各在哪儿当标准答案。
 * 一次只问一样，和真用时一样；左边只照模型写的位置点，右边走完本机那条路（host/screen/match.mjs 的 pin）。
 * 图和答案都存在 --dir 里：答过的不再问，改了本机的算法可以白量。网页天天在变，换个目录就是新的一套题。
 * 认字和找图形是驱动的同一份代码：driver/tools/eye/build.sh 编出来。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { pictureMap } from '../../host/models/dialects/screen.mjs'
import { createScreenPlanner } from '../../host/models/screen.mjs'
import { pin } from '../../host/screen/match.mjs'
import { findBrowser } from '../screen/browser.mjs'
import { answer, outside, read, report, shrink } from './run.mjs'

const PAGES = [
  'https://zh.wikipedia.org/wiki/上海市', 'https://github.com/python/cpython', 'https://news.ycombinator.com/', 'https://developer.mozilla.org/zh-CN/docs/Web/CSS/grid', 'https://www.python.org/',
  'https://www.bilibili.com/', 'https://movie.douban.com/', 'https://www.openstreetmap.org/', 'https://excalidraw.com/', 'https://docs.python.org/zh-cn/3/library/asyncio.html',
  'https://www.w3schools.com/html/html_forms.asp', 'https://stackoverflow.com/questions', 'https://www.bing.com/search?q=python', 'https://www.12306.cn/index/',
]
const [W, H] = [1512, 982]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** 在网页里跑：看得见、没被盖住、说得清是哪一个的可点的东西。名字是人会怎么叫它。 */
function collect() {
  const bare = (s) => String(s ?? '').replace(/\s+/g, ' ').trim(), found = []
  const onTop = (e, r) => { const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return t && (e === t || e.contains(t) || (t.contains(e) && t.childElementCount <= 3)) }
  for (const e of document.querySelectorAll('a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=menuitem]')) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e)
    if (r.width < 8 || r.height < 8 || r.width > 420 || r.height > 120 || r.x < 2 || r.y < 2 || r.right > innerWidth - 2 || r.bottom > innerHeight - 2 || s.visibility === 'hidden' || s.opacity < 0.3 || !onTop(e, r)) continue
    const words = bare(e.innerText), called = bare(e.getAttribute('aria-label') || e.title || e.querySelector('img[alt]')?.alt || e.querySelector('svg title')?.textContent)
    const type = e.tagName === 'INPUT' ? e.type || 'text' : '', role = e.getAttribute('role'), area = [r.x, r.y, r.width, r.height]
    const add = (kind, name, box = area) => found.push({ kind, name, box, area })
    if (['checkbox', 'radio'].includes(type) || ['checkbox', 'radio', 'switch'].includes(role)) { const label = bare(e.labels?.[0]?.innerText || called); if (label && label.length <= 24 && r.width <= 40) add('check', `“${label}”那一项的勾选框`) }
    else if (['text', 'search', 'email', 'url', 'tel', 'number'].includes(type) || e.tagName === 'TEXTAREA') { const hint = bare(e.placeholder); if (hint && hint.length <= 24) add('field', `写着“${hint}”的输入框`) }
    else if (words.length > 1 && words.length <= 22 && !/\n/.test(e.innerText.trim())) {
      const range = document.createRange(); range.selectNodeContents(e)
      const t = range.getBoundingClientRect()
      add('text', `“${words}”`, [Math.max(r.x, t.x), Math.max(r.y, t.y), Math.min(r.width, t.width), Math.min(r.height, t.height)])
    } else if (!words && called && called.length <= 30 && r.width <= 72 && r.height <= 72 && e.querySelector('svg,img,i,span,canvas')) add('icon', `${called} 图标`)
  }
  const page = bare(document.body.innerText)
  return found.filter((t) => found.filter((o) => o.name === t.name).length === 1 && (t.kind !== 'text' || page.split(t.name.slice(1, -1)).length === 2))
}

/** 挑十二样：没有字的最多六样，字小的四样，别的凑满。同一页每次挑的都一样。 */
function sample(all, seed) {
  let state = seed * 7919 + 13
  const next = () => ((state = (state * 48271) % 2147483647) / 2147483647)
  const pick = (list, n) => { const left = [...list], out = []; while (left.length && out.length < n) out.push(left.splice(Math.floor(next() * left.length), 1)[0]); return out }
  const plain = pick(all.filter((t) => t.kind !== 'text'), 6), words = all.filter((t) => t.kind === 'text')
  const small = pick(words.filter((t) => Math.min(t.box[2], t.box[3]) < 18), 4)
  return [...plain, ...small, ...pick(words.filter((t) => !small.includes(t)), 12 - plain.length - small.length)]
}

async function shoot(dir) {
  const todo = PAGES.map((url, i) => ({ id: `p${i + 1}`, seed: i + 1, url })).filter(({ id }) => !existsSync(join(dir, `${id}.json`)))
  if (!todo.length) return
  const home = await mkdtemp(join(tmpdir(), 'hammock-pages-'))
  const child = spawn(findBrowser(), ['--remote-debugging-port=0', `--user-data-dir=${home}`, '--hide-scrollbars', '--mute-audio', '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  try {
    const address = await new Promise((ok) => { let out = ''; child.stderr.on('data', (d) => { out += d; const m = /ws:\/\/\S+/.exec(out); if (m) ok(m[0]) }) })
    const ws = new WebSocket(address), waits = new Map()
    let id = 0
    await new Promise((ok) => { ws.onopen = ok })
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); waits.get(m.id)?.(m); waits.delete(m.id) }
    const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waits.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : ok(m.result))); ws.send(JSON.stringify({ id, method, params, sessionId })) })
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (let one; (one = todo.shift());) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
        await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: false }, sessionId)
        await send('Page.navigate', { url: one.url }, sessionId)
        await wait(9000)
        const { result } = await send('Runtime.evaluate', { expression: `(${collect})()`, returnByValue: true }, sessionId), targets = sample(result.value ?? [], one.seed)
        const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
        if (targets.length < 5) { console.log(`${one.url} 没打开，或者可点的太少，跳过`); continue }
        await writeFile(join(dir, `${one.id}.png`), Buffer.from(data, 'base64'))
        await writeFile(join(dir, `${one.id}.json`), JSON.stringify({ id: one.id, url: one.url, width: W, height: H, lang: 'zh', targets }))
      }
    }))
    ws.close()
  } finally { child.kill(); await wait(300); await rm(home, { recursive: true, force: true }) }
}

const { values: o } = parseArgs({ options: { dir: { type: 'string' }, eye: { type: 'string', default: process.env.HAMMOCK_EYE }, profile: { type: 'string', default: 'deepseek-flash' }, careful: { type: 'string', default: 'gpt-6.1-terra' }, show: { type: 'string', default: '20' } } })
if (!o.dir || !o.eye) { console.error('要写 --dir（图和答案存哪儿，放在仓库外面）和 --eye（驱动的认字小工具）'); process.exit(2) }
const dir = resolve(o.dir)
await mkdir(dir, { recursive: true })
await shoot(dir)
const screens = await Promise.all((await readdir(dir)).filter((f) => /^p\d+\.json$/.test(f)).map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))))

const tool = spawn(o.eye, ['--batch'], { stdio: ['pipe', 'pipe', 'ignore'] }), waits = []
createInterface({ input: tool.stdout }).on('line', (l) => waits.shift()(JSON.parse(l)))
const see = (req) => new Promise((ok) => { waits.push(ok); tool.stdin.write(`${JSON.stringify(req)}\n`) })
const words = new Map()
for (const { id } of screens) words.set(id, (await see({ png: join(dir, `${id}.png`), text: true })).text.lines.map((l) => ({ ...l, ocr: true })))

const planner = await createScreenPlanner(o.profile, { careful: o.careful })
await planner.prepare()
/** 问过的存着。没问成的（null）不存，下回再问。 */
const once = async (key, ask) => {
  const file = join(dir, `${createHash('sha1').update(JSON.stringify(key)).digest('hex').slice(0, 16)}.json`)
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'))
  const got = await ask()
  if (got) await writeFile(file, JSON.stringify(got))
  return got
}
const eye = planner.profile?.tuning?.eye ?? { near: 48, snap: 14 }
const jobs = screens.flatMap((screen) => screen.targets.map((t) => ({ screen, t }))), alone = [], whole = [], wrong = [], asked = []
let busy = 0
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let job; (job = jobs.shift());) {
    const { screen, t } = job, png = join(dir, `${screen.id}.png`)
    const got = await once([o.profile, screen.id, t.name], () => answer({ planner, screen, dir, edge: 1600, quality: 60, targets: [t] }).catch(() => null))
    if (!got) continue
    const [wrote] = read(got, { screen, targets: [t] }), target = wrote.target ?? { name: t.name, look: t.kind !== 'text' }
    const shapes = async (p, radius) => { const { shapes: s } = (await see({ png, points: [p], radius: Math.max(8, radius), text: false })).points[0]; return [...s.filter((g) => g.kind === 'glyph'), ...s.filter((g) => g.kind === 'box' && g.distance === 0 && g.bounds[2] <= 72 && g.bounds[3] <= 72)] }
    const spot = (x) => once([o.careful, screen.id, t.name, x.name, Boolean(x.look), x.beside ?? ''], async () => {
      while (busy >= 3) await wait(30)
      busy++
      try {
        const picture = await shrink(dir, screen.id, { edge: 1600, quality: 60 }), started = performance.now()
        const found = await planner.spot({ picture, name: x.name, look: x.look, beside: x.beside, said: `点一下${t.name}` })
        asked.push(performance.now() - started)
        return found && { point: found.point && pictureMap({ x: 0, y: 0, width: screen.width, height: screen.height }, picture).toScreen(...found.point) }
      } finally { busy-- }
    })
    const at = await pin(target, wrote.point, { things: words.get(screen.id), all: true, eye, shapes, spot: planner.spot && spot })
    alone.push({ id: screen.id, ...t, ...wrote }); whole.push({ id: screen.id, ...t, ...wrote, point: at?.point ?? null })
    if (!at?.point || outside(t.area, at.point) > 0) wrong.push(`${screen.url}  ${t.name}，在 ${t.box.map(Math.round)}，点了 ${at?.point?.map(Math.round) ?? '没点'}（${at?.by ?? '说没有'}）  模型写的：${wrote.line}`)
  }
}))
tool.kill()
asked.sort((a, b) => a - b)
console.log(`只照模型写的位置点\n${report(alone)}\n\n走完整条路\n${report(whole)}${asked.length ? `\n再看一眼问了 ${asked.length} 次，中位 ${Math.round(asked[asked.length >> 1])} 毫秒` : ''}\n\n没点中的：\n${wrong.slice(0, Number(o.show)).join('\n')}`)
process.exit(0)
