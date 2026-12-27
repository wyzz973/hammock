#!/usr/bin/env node
/**
 * 量“看着图能不能点准”：随机界面，不给控件清单，模型只能看图写位置。走的是产品那条路：同一份规则、同一种请求、同一个解析。
 * 不碰用户的屏幕和键鼠。
 *
 *   node bench/pointing/run.mjs --seeds 1-24                          # 24 块随机桌面，每块点 12 样
 *   node bench/pointing/run.mjs --seeds 1-24 --profile gpt-6.1-terra --edge 2304
 *   node bench/pointing/run.mjs --seeds 1-24 --dir <目录>              # 图、答案存哪儿；答过的不再问，改了本机的算法可以白量
 *
 * 一次问十二样，省钱；--each 1 就和真用时一样一次一样。
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { createScreenPlanner } from '../../host/models/screen.mjs'
import { loadProfile } from '../../host/models/profiles.mjs'
import { modelSpace, parseCommand, pictureMap } from '../../host/models/dialects/screen.mjs'
import { Browser } from '../screen/browser.mjs'
import { collect, randomScreen, sample } from './screens.mjs'

const run = promisify(execFile)

/** 拍下随机桌面：两倍像素的原图、每样东西在哪儿。拍过的不重拍。 */
export async function shoot(seeds, dir, each = 12) {
  await mkdir(dir, { recursive: true })
  const bySize = new Map()
  for (const seed of seeds) {
    if (existsSync(join(dir, `r${seed}.json`))) continue
    const r = randomScreen(seed), key = `${r.width}x${r.height}`
    bySize.set(key, [...(bySize.get(key) ?? []), { seed, ...r }])
  }
  await Promise.all([...bySize.values()].map(async (list) => {
    const { width, height } = list[0], browser = await Browser.launch({ width, height, scale: 2 })
    try {
      for (const { seed, html, lang } of list) {
        const page = await browser.newPage({ path: '/index.html', virtual: { '/index.html': { type: 'text/html; charset=utf-8', body: html } } })
        const all = await page.evaluate(collect)
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
        await writeFile(join(dir, `r${seed}.png`), Buffer.from(data, 'base64'))
        await writeFile(join(dir, `r${seed}.json`), JSON.stringify({ id: `r${seed}`, width, height, lang, targets: sample(all, each, seed), all }))
        await page.close()
      }
    } finally { await browser.close() }
  }))
  return Promise.all(seeds.map(async (s) => JSON.parse(await readFile(join(dir, `r${s}.json`), 'utf8'))))
}

/** 缩成给模型看的那张。 */
export async function shrink(dir, id, { edge, quality }) {
  const out = join(dir, `${id}-${edge}-${quality}.jpg`)
  if (!existsSync(out)) await run('/usr/bin/sips', ['-Z', String(edge), '-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), join(dir, `${id}.png`), '--out', out])
  const { stdout } = await run('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', out])
  const [, width] = /pixelWidth: (\d+)/.exec(stdout), [, height] = /pixelHeight: (\d+)/.exec(stdout)
  return { data: (await readFile(out)).toString('base64'), width: Number(width), height: Number(height), mime: 'image/jpeg' }
}

const ask = (lang, names) => (lang === 'zh' ? `把下面这些挨个点一下，一个也别漏：${names.join('；')}` : `Click each of these once, in this order, and skip none: ${names.join('; ')}`)

/** 名字对得上：去掉引号、空格再比。 */
const plain = (s) => String(s ?? '').replace(/[“”"'‘’\s「」]/g, '').toLowerCase()

/** 写出来的每一行对的是哪一样：顺序不会变，名字可能写得短（“振动反馈”那一行的勾选框 → "振动反馈"），中间可能漏了几样。 */
export function pair(names, lines) {
  const like = (name, line) => {
    const a = plain(name), b = plain(line)
    if (b.includes(a)) return 4
    const word = plain(/[“"]([^”"]+)[”"]/.exec(line)?.[1])
    return word && a.includes(word) ? 2 : 0
  }
  const best = Array.from({ length: names.length + 1 }, () => new Array(lines.length + 1).fill(0))
  for (let i = names.length - 1; i >= 0; i--) for (let j = lines.length - 1; j >= 0; j--) {
    const score = names.length === 1 ? 5 : like(names[i], lines[j]) // 只问了一样的，写的就是它
    best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], score ? score + best[i + 1][j + 1] : 0)
  }
  const out = names.map(() => null)
  for (let i = 0, j = 0; i < names.length && j < lines.length;) {
    const score = names.length === 1 ? 5 : like(names[i], lines[j])
    if (score && best[i][j] === score + best[i + 1][j + 1]) out[i++] = j++
    else if (best[i][j] === best[i + 1][j]) i++
    else j++
  }
  return out
}

/** 问一屏，把写出来的每一下换成屏幕点。 */
export async function answer({ planner, screen, dir, edge, quality, targets, think = false }) {
  const picture = await shrink(dir, screen.id, { edge, quality })
  const display = { id: 1, x: 0, y: 0, width: screen.width, height: screen.height, scale: 2 }
  const look = { at: Date.UTC(2026, 11, 24, 3), display, displays: [display], picture, front: null, windows: [], cursor: null, controls: null, ink: [] }
  const said = [{ text: ask(screen.lang, targets.map((t) => t.name)) }]
  const started = performance.now(), lines = []
  let first = null
  for await (const item of planner.ask({ turns: [], now: { said, did: [], notes: [], goal: null, look }, think })) {
    if (item.type === 'model' && item.phase === 'first_token') first = Math.round(performance.now() - started)
    if (item.type === 'command') lines.push(item.command.line)
  }
  return { lines, picture: [picture.width, picture.height], first, ms: Math.round(performance.now() - started) }
}

/** 存着的答案 → 每一样写的目标和换算出来的屏幕点。每次都重新解析：改了解析，拿老答案就能白量。 */
export function read(got, { screen, targets, coordSpace = 'view-px' }) {
  const clicks = got.lines.map((line) => parseCommand(line)).filter((c) => c?.target)
  const picture = { width: got.picture[0], height: got.picture[1] }, display = { x: 0, y: 0, width: screen.width, height: screen.height }
  const space = modelSpace(coordSpace, picture), map = pictureMap(display, picture)
  return pair(targets.map((t) => t.name), clicks.map((c) => c.line)).map((at) => {
    const target = at === null ? null : clicks[at].target
    return { target, line: at === null ? got.lines.join(' / ') : clicks[at].line, point: target?.point ? map.toScreen(...space.in(...target.point)) : null }
  })
}

/** 点到框外多远（在里面是 0），屏幕点。 */
export const outside = ([x, y, w, h], [px, py]) => Math.hypot(Math.max(x - px, 0, px - x - w), Math.max(y - py, 0, py - y - h))
export const offCentre = ([x, y, w, h], [px, py]) => Math.hypot(px - x - w / 2, py - y - h / 2)

export function report(rows) {
  const line = (label, list) => {
    const n = list.length, hit = list.filter((r) => r.point && outside(r.area ?? r.box, r.point) === 0).length, off = list.filter((r) => r.point).map((r) => offCentre(r.box, r.point)).sort((a, b) => a - b)
    const at = (p) => (off.length ? off[Math.min(off.length - 1, Math.floor(off.length * p))].toFixed(1) : '—')
    return `${label.padEnd(10)} ${String(hit).padStart(4)}/${String(n).padEnd(4)} ${(100 * hit / Math.max(1, n)).toFixed(1).padStart(5)}%   离中心 中位 ${at(0.5)}  九成 ${at(0.9)}  最远 ${at(1)}   没写 ${list.filter((r) => !r.point).length}`
  }
  const small = (r) => Math.min(r.box[2], r.box[3]) < 18
  return [line('全部', rows), line('小于 18 点', rows.filter(small)), ...[...new Set(rows.map((r) => r.kind))].sort().map((k) => line(k, rows.filter((r) => r.kind === k)))].join('\n')
}

if (import.meta.main) {
  const { values: o } = parseArgs({ options: { seeds: { type: 'string', default: '1-12' }, profile: { type: 'string', default: 'deepseek-flash' }, edge: { type: 'string', default: '1600' }, quality: { type: 'string', default: '60' }, each: { type: 'string', default: '12' }, jobs: { type: 'string', default: '6' }, dir: { type: 'string' }, tag: { type: 'string', default: '' }, json: { type: 'string' }, space: { type: 'string' } } })
  const [a, b = a] = o.seeds.split('-').map(Number), seeds = Array.from({ length: b - a + 1 }, (_, i) => a + i)
  if (!o.dir) { console.error('要写 --dir：图和答案存在哪儿（放在仓库外面）'); process.exit(2) }
  const dir = resolve(o.dir), each = Number(o.each), edge = Number(o.edge), quality = Number(o.quality)
  const screens = await shoot(seeds, dir)
  const profile = await loadProfile(o.profile)
  if (o.space) profile.capabilities = { ...profile.capabilities, coordSpace: o.space }
  const planner = await createScreenPlanner(o.profile, { profile })
  await planner.prepare()
  const todo = screens.flatMap((screen) => Array.from({ length: Math.ceil(screen.targets.length / each) }, (_, i) => ({ screen, targets: screen.targets.slice(i * each, (i + 1) * each), part: i })))
  const rows = [], firsts = [], times = []
  await Promise.all(Array.from({ length: Number(o.jobs) }, async () => {
    for (let job; (job = todo.shift());) {
      const { screen, targets, part } = job
      // null 占着一个位置：问过的答案按这个算出来的名字存着，动了它就都要重新花钱问
      const key = createHash('sha1').update(JSON.stringify([screen.id, o.profile, edge, quality, each, ...(each === 1 ? [] : [part]), null, o.tag, ...(o.space ? [o.space] : []), targets.map((t) => t.name)])).digest('hex').slice(0, 16), file = join(dir, `a-${key}.json`)
      let got = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : null
      if (!got) {
        try { got = await answer({ planner, screen, dir, edge, quality, targets }) } catch (err) { console.error(`${screen.id} 没问成：${err.message}`); continue }
        await writeFile(file, JSON.stringify(got))
      }
      firsts.push(got.first); times.push(got.ms)
      got.picture ??= [Math.round(edge), Math.round(edge * screen.height / screen.width)]
      read(got, { screen, targets, coordSpace: profile.capabilities?.coordSpace }).forEach((r, i) => rows.push({ id: screen.id, ...targets[i], ...r }))
    }
  }))
  const mid = (l) => [...l].sort((x, y) => x - y)[l.length >> 1]
  console.log(`${o.profile}  长边 ${edge}  质量 ${quality}  每次 ${each} 样  ${o.tag}\n${report(rows)}\n第一个字 ${mid(firsts)} 毫秒，写完 ${mid(times)} 毫秒`)
  if (o.json) await writeFile(o.json, JSON.stringify(rows))
}
