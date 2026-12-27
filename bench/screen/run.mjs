#!/usr/bin/env node
/**
 * 在假桌面上跑题：真的会话、真的模型，被操作的是无窗口浏览器里的一块仿 macOS 桌面。不碰用户的屏幕和键鼠，不出声。
 *
 *   node bench/screen/run.mjs                              # 练习题各跑一次
 *   node bench/screen/run.mjs --only note-new,shop-*       # 只跑这几道
 *   node bench/screen/run.mjs --tag 拖,改口                 # 只跑这几类（--list 看有哪些）
 *   node bench/screen/run.mjs --profile <档案> --repeat 3   # 换模型、多跑几次
 *   node bench/screen/run.mjs --careful <档案|off>          # 看得更准的那个：想一想、在地图上找路。不写：环境里有 HAMMOCK_PROXY_KEY_B 就用缺省的
 *   node bench/screen/run.mjs --only x --save <目录>        # 把模型每次看到的画面、圈画和点的地方存成图，写的指令存成文字
 *   node bench/screen/run.mjs --exam                       # 考试题：只印编号、对错、时间；可以加 --save，存下来的只给改题的人看
 *   node bench/screen/run.mjs --answers                    # 不问模型，照标准答案做一遍：题目有没有写坏、最快能多快
 *
 * 时间从整句话交给会话那一刻算起，负数是话还没说完就做了；用户看确认卡的时间不算。真机上还要加上听写判定“说完了”的时间。
 *   第一下    说完到第一个动作
 *   最后一下  说完到最后一个动作：他看见做完的时刻
 *   收尾      说完到会话说“做完了”：多出来的是核对
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { DEFAULT_SCREEN_PROFILE, screenCarefulFrom } from '../../host/settings/choices.mjs'
import { createScreenPlanner } from '../../host/models/screen.mjs'
import { Browser } from './browser.mjs'
import { actLayers, inkLayers } from './overlay.mjs'
import { PACE, play } from './play.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const OPTIONS = {
  exam: { type: 'boolean', default: false },        // 考试题
  file: { type: 'string' },                         // 别的题目文件：导出 CASES
  only: { type: 'string' },                         // 编号，逗号隔开，* 随便配
  tag: { type: 'string' },                          // 类别，逗号隔开
  profile: { type: 'string', default: DEFAULT_SCREEN_PROFILE },  // 动手的模型
  careful: { type: 'string' },                      // 看得更准、更慢的那个；off 是不用
  repeat: { type: 'string', default: '1' },
  jobs: { type: 'string', default: '3' },           // 同时开几块桌面
  pace: { type: 'string', default: String(PACE) },  // 一秒说几个字；0 是整句一次给全
  answers: { type: 'boolean', default: false },     // 照标准答案做，不问模型
  save: { type: 'string' },                         // 存图的目录
  json: { type: 'string' },                         // 逐题结果
  list: { type: 'boolean', default: false },
  verbose: { type: 'boolean', default: false },     // 每题都印出说的话、写的指令
  full: { type: 'boolean', default: false },        // 考试题也印内容：只给改题的人用
  help: { type: 'boolean', short: 'h', default: false },
}

const seconds = (ms) => (ms === null || ms === undefined ? '—' : (ms / 1000).toFixed(2))
/** 屏幕上占几格：汉字两格。 */
const wide = (s) => [...String(s)].reduce((n, c) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(c) ? 2 : 1), 0)
const pad = (s, n, left = false) => { const gap = ' '.repeat(Math.max(0, n - wide(s))); return left ? gap + s : s + gap }
/** 排在 p 成处的那个数（p 在 0 到 1 之间）。空的是 null。 */
export function at(list, p) {
  const s = list.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1 < 0 ? 0 : Math.ceil(p * s.length) - 1)] : null
}

/** 一批题一起跑，最多同时 jobs 个，合用一个浏览器。出错的那一道记成错，不耽误别的。 */
export async function playAll(cases, { jobs = 3, onResult, ...options }) {
  const browser = await Browser.launch({ width: 1512, height: 982, scale: 1600 / 1512 })
  const results = new Array(cases.length)
  let next = 0
  const work = async () => {
    while (next < cases.length) {
      const i = next++
      const kase = cases[i]
      try { results[i] = await play(kase, { ...options, browser }) } catch (err) { results[i] = { id: kase.id, tags: kase.tags ?? [], ok: false, checks: { [`没跑起来：${err.message}`]: false }, outcome: 'crashed', first: null, last: null, done: null, steps: 0, asks: 0, careful: 0, routes: [], cards: 0, firstTokenMs: [], did: [], confirms: [], text: '', summary: '' } }
      onResult?.(results[i], kase)
    }
  }
  try { await Promise.all(Array.from({ length: Math.min(jobs, cases.length) }, work)) } finally { await browser.close() }
  return results
}

/** 挑题。 */
export function choose(cases, { only, tag } = {}) {
  const names = only?.split(',').map((s) => s.trim()).filter(Boolean)
  const tags = tag?.split(',').map((s) => s.trim()).filter(Boolean)
  const like = (id, name) => new RegExp(`^${name.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(id)
  return cases.filter((c) => (!names || names.some((n) => like(c.id, n))) && (!tags || (c.tags ?? []).some((t) => tags.includes(t))))
}

function line(r, { hide }) {
  const wrong = Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k)
  const cells = [r.ok ? '对' : '错', pad(r.id, 16), pad((r.tags ?? []).join('、'), 18), pad(seconds(r.first), 6, true), pad(seconds(r.last), 6, true), pad(seconds(r.done), 6, true), pad(`${r.steps} 步`, 6, true), pad(`问 ${r.asks} 次`, 8, true)]
  if (r.careful) cells.push(`细看 ${r.careful} 次`)
  if (r.routes?.length) cells.push(`找路 ${r.routes.map((x) => (x.found ? seconds(x.ms) : '没找到')).join('、')}`)
  return `${cells.join('  ')}${r.ok ? '' : `  ${hide ? r.outcome : `没做到：${wrong.join('、')}（${r.outcome}）`}`}`
}

/** 总的：对几道，几个时间的中位数和九成，哪一类错得多。 */
export function summarize(results) {
  const right = results.filter((r) => r.ok)
  const col = (key) => results.map((r) => r[key]).filter((v) => v !== null && v !== undefined)
  const out = [`${results.length} 次，对 ${right.length} 次（${Math.round(right.length / Math.max(1, results.length) * 100)}%）`]
  const row = (name, list, show = seconds) => out.push(`${pad(name, 24)}中位 ${pad(show(at(list, 0.5)), 6, true)}   九成 ${pad(show(at(list, 0.9)), 6, true)}`)
  row('说完到第一下（秒）', col('first')); row('说完到最后一下（秒）', col('last')); row('说完到收尾（秒）', col('done'))
  row('几步', col('steps'), (v) => (v === null ? '—' : String(v))); row('问模型几次', col('asks'), (v) => (v === null ? '—' : String(v)))
  row('模型第一个字（毫秒）', results.flatMap((r) => r.firstTokenMs), (v) => (v === null ? '—' : String(v)))
  const careful = results.reduce((n, r) => n + (r.careful ?? 0), 0), routes = results.flatMap((r) => r.routes ?? [])
  if (careful || routes.length) out.push(`看得准的那个：想一想 ${careful} 次${routes.length ? `，找路 ${routes.length} 次、找到 ${routes.filter((x) => x.found).length} 次，中位 ${seconds(at(routes.map((x) => x.ms), 0.5))} 秒` : ''}`)
  const tags = new Map()
  for (const r of results) for (const t of r.tags) { const [ok, all] = tags.get(t) ?? [0, 0]; tags.set(t, [ok + r.ok, all + 1]) }
  const bad = [...tags].filter(([, [ok, all]]) => ok < all).sort(([, a], [, b]) => a[0] / a[1] - b[0] / b[1])
  if (bad.length) out.push(`有错的类别：${bad.map(([t, [ok, all]]) => `${t} ${ok}/${all}`).join('，')}`)
  return out.join('\n')
}

/** 存一道题：每次问模型一张图（它看到的），后面跟着这一轮圈了哪儿、点了哪儿；再加一份文字。 */
async function save(dir, native, { kase, run, result }) {
  await mkdir(dir, { recursive: true })
  const notes = [`${kase.id}  ${result.ok ? '对' : '错'}  ${result.outcome}  ${result.summary}`, ...Object.entries(result.checks).map(([k, ok]) => `  ${ok ? '✓' : '✗'} ${k}`), '', ...run.spoken.map((s) => `${s.final ? '说完' : '说到'} ${seconds(s.at - run.finals.at(-1))}  ${s.text}`), '']
  const t0 = run.finals.at(-1)
  for (const [i, turn] of run.asks.entries()) {
    const name = String(i + 1).padStart(2, '0'), until = run.asks[i + 1]?.at ?? Infinity
    const shown = run.sent.filter((m) => m.at >= turn.at && m.at < until)
    if (turn.picture) {
      await writeFile(join(dir, `${name}.jpg`), Buffer.from(turn.picture.data, 'base64'))
      if (turn.zoomed) await writeFile(join(dir, `${name}-凑近.jpg`), Buffer.from(turn.zoomed.data, 'base64'))
      const k = turn.picture.width / 1512
      const inks = shown.filter((m) => m.type === 'ink' || m.type === 'label'), inputs = run.inputs.filter((x) => x.round === i + 1 && x.method === 'screenInput')
      const layers = [...inkLayers(inks, k), ...actLayers(inputs, k)]
      if (layers.length) await writeFile(join(dir, `${name}-做了.jpg`), Buffer.from(await native.eye.paint(turn.picture.data, layers), 'base64'))
    }
    notes.push(`── ${name}  说完后 ${seconds(turn.at - t0)} 秒问${turn.careful ? '（看得准的那个）' : ''}，第一个字 ${turn.firstTokenMs ?? '—'} 毫秒，写完 ${turn.ms ?? '（打断了）'}；控件 ${turn.controls} 个，字 ${turn.texts} 段`)
    if (turn.said.length) notes.push(`  他说：${turn.said.map((s) => `${s.text}${s.final ? '' : '……'}${s.again ? '（告诉它前半句给过了，做过的不要重做）' : ''}`).join(' ／ ')}`)
    if (turn.goal) notes.push(`  他要的：${turn.goal}`)
    for (const d of turn.did) notes.push(`  上几步：${d.ok ? '成' : '没成'} ${d.line}${d.note ? `（${d.note}）` : ''}`)
    for (const n of turn.notes) notes.push(`  告诉它：${n}`)
    notes.push(...turn.wrote.map((w) => `  > ${w}`), ...shown.filter((m) => ['caption', 'done', 'fail', 'confirm'].includes(m.type)).map((m) => `  外壳 ${m.type}：${m.text ?? m.summary ?? m.message ?? m.title}${m.facts?.length ? `　${m.facts.map((f) => `${f.label}：${f.value}`).join('；')}　` : ''}${m.decision ? `（用户点了${m.decision === 'approve' ? '同意' : '不同意'}）` : ''}`))
  }
  for (const r of run.routes) notes.push(`── 找路：从“${r.from ?? '？'}”到“${r.to ?? '？'}”，${seconds(r.ms)} 秒，${r.found ? `找到了：${r.how ?? ''}` : '没找到'}`)
  await native.page.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }).then(({ data }) => writeFile(join(dir, '最后.jpg'), Buffer.from(data, 'base64'))).catch(() => {})
  await writeFile(join(dir, '过程.txt'), `${notes.join('\n')}\n`)
}

async function main() {
  const { values: a } = parseArgs({ options: OPTIONS })
  if (a.help) { console.log((await import('node:fs')).readFileSync(new URL(import.meta.url), 'utf8').match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^ \* ?/gm, '')); return 0 }
  const file = a.file ? resolve(a.file) : join(HERE, a.exam ? 'exam.mjs' : 'cases.mjs')
  const { CASES } = await import(pathToFileURL(file))
  const cases = choose(CASES, a)
  const hide = a.exam && !a.full
  if (a.list) { for (const c of cases) console.log(`${pad(c.id, 18)}${pad((c.tags ?? []).join('、'), 24)}${hide ? '' : [c.say, ...(c.then ?? []).map((t) => t.say)].join(' ／ ')}`); console.log(`共 ${cases.length} 道`); return 0 }
  if (!cases.length) { console.error('没有对得上的题。--list 看有哪些'); return 2 }
  if (hide && a.verbose) { console.error('考试题的内容不印出来，只跑分。改题的人加 --full'); return 2 }
  if (hide && a.save) console.log(`考试题的过程存在 ${resolve(a.save)}：成绩差了由改题的人来看，照着题目改提示词就考不准了\n`)
  const repeat = Math.max(1, Number(a.repeat) || 1)
  const list = Array.from({ length: repeat }, () => cases).flat()
  const careful = screenCarefulFrom({ screenCarefulProfile: a.careful }, {}, { hasKey: Boolean(process.env.HAMMOCK_PROXY_KEY_B || process.env.SKYDIVE_PROXY_KEY_B) })
  console.log(`${a.exam ? '考试题' : '练习题'} ${cases.length} 道${repeat > 1 ? ` × ${repeat}` : ''}，${a.answers ? '照标准答案，不问模型' : `动手的模型 ${a.profile}，看得准的 ${careful ?? '不用'}`}，同时 ${a.jobs} 块桌面\n`)
  console.log(`${'  '}  ${pad('', 16)}  ${pad('', 18)}  ${pad('第一下', 6, true)}  ${pad('最后', 6, true)}  ${pad('收尾', 6, true)}`)
  const counts = new Map(), warned = new Set()
  /** 看得准的那个用不了时，会话自己退回去只用一个：要说一声，不然分数对不上。 */
  const warn = (text) => { if (!warned.has(text)) { warned.add(text); console.error(`注意：${text}`) } }
  const results = await playAll(list, {
    jobs: Math.max(1, Number(a.jobs) || 1), pace: Number(a.pace), pictures: Boolean(a.save),
    ...(a.answers ? {} : { planner: () => createScreenPlanner(a.profile, { careful, onWarning: warn }) }),
    onEnd: a.save ? (native, run) => { const n = (counts.get(run.kase.id) ?? 0) + 1; counts.set(run.kase.id, n); return save(join(resolve(a.save), repeat > 1 ? `${run.kase.id}-${n}` : run.kase.id), native, run) } : undefined,
    onResult: (r, kase) => {
      console.log(line(r, { hide }))
      if (a.verbose) { console.log(`      说：${[kase.say, ...(kase.then ?? []).map((t) => t.say)].join(' ／ ')}`); for (const d of r.did) console.log(`      ${d.ok ? '·' : '×'} ${d.line}${d.note ? `  （${d.note}）` : ''}`); if (r.text) console.log(`      眼前：${r.text.replace(/\n/g, ' ／ ')}`) }
    },
  })
  console.log(`\n${summarize(results)}`)
  if (a.json) {
    const keep = hide ? results.map(({ id, tags, ok, outcome, first, last, done, steps, asks, careful: slow, routes, cards, firstTokenMs }) => ({ id, tags, ok, outcome, first, last, done, steps, asks, careful: slow, routes, cards, firstTokenMs })) : results
    await mkdir(dirname(resolve(a.json)), { recursive: true })
    await writeFile(resolve(a.json), `${JSON.stringify({ at: new Date().toISOString(), file: a.exam ? 'exam' : 'cases', profile: a.answers ? 'answers' : a.profile, careful: a.answers ? null : careful, pace: Number(a.pace), results: keep }, null, 1)}\n`)
  }
  return a.answers && results.some((r) => !r.ok) ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()
