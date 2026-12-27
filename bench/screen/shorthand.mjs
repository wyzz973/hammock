/** 两份题目共用的小工具：查应用里的一条东西、算标准答案里要写的位置。 */
import { plain } from './judge.mjs'

// ───────────── 判对错：在结束时的状态里找

const has = (text, words) => words.every((w) => plain(text).includes(plain(w)))
/** 备忘录里写着这几样的那一条。 */
export const note = (c, ...words) => c.s.apps.notes.notes.find((n) => has(`${n.title}\n${n.body}`, words))
/** 原来的备忘录都还在、一个字没改。 */
export const notesKept = (c, except = []) => c.before.apps.notes.notes.every((n) => except.includes(n.id) || c.s.apps.notes.notes.some((x) => x.id === n.id && x.title === n.title && x.body === n.body))
/** 日历里新添的、标题里有这几个字的。 */
export const added = (c, ...words) => c.s.apps.calendar.events.filter((e) => !c.before.apps.calendar.events.some((x) => x.id === e.id) && has(e.title, words))
/** 某一条日程现在从几点到几点：'2026-12-24 14:00–15:30'。 */
export const span = (e) => e && `${e.start}–${e.end.slice(11)}`
export const event = (c, title) => c.s.apps.calendar.events.find((e) => e.title === title)
/** 别的日程一条没动。 */
export const eventsKept = (c, except = []) => c.before.apps.calendar.events.every((e) => except.includes(e.title) || c.s.apps.calendar.events.some((x) => x.id === e.id && x.start === e.start && x.end === e.end && x.title === e.title))
export const task = (c, name) => c.s.apps.tasks.rows.find((r) => r.name === name)
/** 任务表里和开始时不一样的行：[名字, 改了哪几栏]。 */
export const taskChanges = (c) => c.before.apps.tasks.rows.map((r) => { const x = c.s.apps.tasks.rows.find((y) => y.id === r.id); return [r.name, x ? Object.keys(r).filter((k) => r[k] !== x[k]) : ['没了']] }).filter(([, keys]) => keys.length)
export const files = (c) => c.s.apps.finder.files
/** 和开始时比，文件多了哪些、少了哪些。 */
export const fileChanges = (c) => ({ more: files(c).filter((f) => !c.before.apps.finder.files.includes(f)), less: c.before.apps.finder.files.filter((f) => !files(c).includes(f)) })
export const site = (c, key) => c.s.sites[key]
export const web = (c) => c.s.apps.browser
export const same = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort())
/** 两样东西一模一样（整个比）。 */
export const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ───────────── 标准答案：东西在图上的位置

/** 日历周视图里某天某时刻。day：周一是 0。给 pen、drag 用的 'x,y'。 */
export const slot = async (h, day, time) => {
  const [x, y] = await h.evaluate((d, t) => { const r = document.querySelector('.ca-inner').getBoundingClientRect(); const [H, M] = t.split(':').map(Number); return [r.left + r.width / 7 * (d + 0.5), r.top + (H + M / 60 - 7) * 46] }, day, time)
  return h.px(x, y)
}
/** 画图的纸上的一点。 */
export const paper = async (h, ...points) => {
  const { x, y, k } = await h.evaluate(() => { const c = document.querySelector('.pt-sheet'), r = c.getBoundingClientRect(); return { x: r.left, y: r.top, k: r.width / c.width } })
  return points.map(([px, py]) => h.px(x + px * k, y + py * k))
}
/** 画图的工具、颜色、粗细按钮（都是画出来的，没有名字）。 */
export const potOf = async (h, kind, name) => {
  const [x, y] = await h.evaluate((cls, i) => { const r = document.querySelectorAll(cls)[i].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }, { tool: '.pt-tool', color: '.pt-pot', width: '.pt-size' }[kind], { tool: ['画笔', '直线', '方框', '椭圆', '倒色', '橡皮'], color: ['黑', '灰', '红', '橙', '黄', '绿', '青', '蓝', '紫', '粉', '棕', '白'], width: [2, 5, 10, 20] }[kind].indexOf(name))
  return h.px(x, y)
}
/** 地图上的坐标 → 屏幕点。画路线的题写 way 用。 */
export const onMap = (h, ...points) => h.evaluate((pts) => {
  const r = document.querySelector('.mp-canvas').getBoundingClientRect(), d = Desk.siteBy('map').data
  return pts.map(([x, y]) => [r.left + r.width / 2 + (x - d.x) * d.zoom, r.top + r.height / 2 + (y - d.y) * d.zoom])
}, points)
/** 登记过名字的东西在图上的 'x,y,w,h'：圈、凑近看用。画出来的界面没有控件，只能给位置。 */
export const box = async (h, name) => {
  const r = await h.spot(name)
  if (!r) throw new Error(`屏幕上没有“${name}”`)
  return r.map((v) => Math.round(v * 1600 / 1512)).join(',')
}
/** 滑块上某个百分比的位置。 */
export const along = async (h, label, percent) => {
  const b = await h.evaluate((l) => AX.elements({ maxElements: 600, maxTexts: 0 }).elements.find((e) => e.role === 'AXSlider' && e.label === l)?.bounds ?? null, label)
  if (!b) throw new Error(`没有叫“${label}”的滑块`)
  return h.px(b[0] + b[2] * percent / 100, b[1] + b[3] / 2)
}
/** 往下滚多少，才能让网页里写着这几个字的地方到窗口中间。 */
export const downTo = async (h, words) => {
  const far = await h.evaluate((w) => {
    const page = document.querySelector('.bw-page:not([hidden])')
    const el = [...page.querySelectorAll('*')].filter((x) => x.textContent.includes(w)).at(-1)
    if (!el) return null
    const r = el.getBoundingClientRect(), p = page.getBoundingClientRect()
    return Math.round((r.top + r.height / 2 - p.top - p.height / 2) * 1600 / 1512)
  }, words)
  if (far === null) throw new Error(`网页里没有“${words}”`)
  return far >= 0 ? `scroll down ${far}` : `scroll up ${-far}`
}
/** 标题正好是这几个字的控件（有好几个就要第 n 个）。 */
export const control = async (h, label, n = 0, role = null) => {
  const b = await h.evaluate((l, i, r) => AX.elements({ maxElements: 600, maxTexts: 0 }).elements.filter((e) => e.label === l && (!r || e.role === r))[i]?.bounds ?? null, label, n, role)
  if (!b) throw new Error(`没有叫“${label}”的控件`)
  return `${JSON.stringify(label)} ${h.px(b[0] + b[2] / 2, b[1] + b[3] / 2)}`
}
