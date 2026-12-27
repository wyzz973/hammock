// 点击精度测试那一页（host/http/aim/aim.html）：每种动作做对了算中、做错了算没中，量得准不准。在无窗口浏览器里跑，不碰真屏幕。
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { ACTS } from '../../../host/core/acts.mjs'
import { Browser } from '../browser.mjs'

const UI = fileURLToPath(new URL('../../../host/http/aim', import.meta.url))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let browser
before(async () => { browser = await Browser.launch({ width: 1440, height: 810 }) })
after(() => browser?.close())

/** 开一轮，走到第一题。 */
async function round(mode, { count = 3, seed = 7 } = {}) {
  const page = await browser.newPage({ root: UI, path: '/aim.html' })
  await page.evaluate((o) => window.aim.start(o), { mode, count, seed, who: 'hammock' })
  const trial = () => page.evaluate(() => { const t = window.aim.trial; return t && !t.done ? { n: t.n, kind: t.kind, box: t.box, want: t.want, way: t.way, plane: t.plane, line: t.line, say: t.say } : null })
  for (let i = 0; i < 100 && !(await trial()); i++) await wait(20)
  const mouse = (type, [x, y], more = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, ...more })
  const h = {
    page, trial, mouse, results: () => page.evaluate(() => window.aim.results.map(({ kind, ok, first, off, tries, ms }) => ({ kind, ok, first, off, tries: tries.length, why: tries.map((t) => t.why).filter(Boolean), ms }))),
    async click(at, { button = 'left', count = 1, modifiers = 0, hold = 0 } = {}) { await mouse('mouseMoved', at); for (let i = 1; i <= count; i++) { await mouse('mousePressed', at, { button, clickCount: i, modifiers }); if (hold) await wait(hold); await mouse('mouseReleased', at, { button, clickCount: i, modifiers }) } },
    async drag(path) { await mouse('mouseMoved', path[0]); await mouse('mousePressed', path[0], { button: 'left', clickCount: 1 }); for (const p of path.slice(1)) await mouse('mouseMoved', p, { button: 'left', buttons: 1 }); await mouse('mouseReleased', path.at(-1), { button: 'left', clickCount: 1 }) },
    key: async (key, extra = {}) => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, ...extra }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key }) },
  }
  return h
}
const mid = ([x, y, w, h]) => [x + w / 2, y + h / 2]

test('点击：点中算中、差几像素写得准；点偏了算没中，灯不灭，接着点', async () => {
  const p = await round('click')
  const { box } = await p.trial(), [x, y] = mid(box)
  await p.click([x + 3, y - 4])
  const next = await p.trial()
  assert.equal(next.n, 1)
  await p.click([next.box[0] + next.box[2] + 20, mid(next.box)[1]])
  assert.equal((await p.trial()).n, 1, '没中就还是这一扇')
  await p.click(mid(next.box))
  await p.click(mid((await p.trial()).box))
  const [a, b] = await p.results()
  assert.deepEqual([a.ok, a.first, a.off], [true, true, 5])
  assert.deepEqual([b.ok, b.first, b.tries], [true, false, 2])
  assert.equal(await p.page.evaluate(() => document.getElementById('sheet').hidden), false, '做完了给结果')
  assert.deepEqual(p.page.errors, [])
})

test('双击、右键、按住、悬停、组合键：照说的做算中，换一种做法算没中', async () => {
  const wrong = { double: '请双击', right: '请使用右键', hover: '无需点击', mod: '未按住 Shift', hold: '松开过早' }
  const right = {
    double: (p, at) => p.click(at, { count: 2 }), right: (p, at) => p.click(at, { button: 'right' }), mod: (p, at) => p.click(at, { modifiers: 8 }),
    hold: (p, at) => p.click(at, { hold: 760 }), hover: async (p, at) => { await p.mouse('mouseMoved', at); await wait(360) },
  }
  await Promise.all(Object.keys(right).map(async (kind) => {
    const p = await round(kind, { count: 1 }), at = mid((await p.trial()).box)
    await p.click(at); if (kind === 'double') await wait(760)
    assert.ok(await p.trial(), `${kind} 单点一下不该算做成`)
    if (kind === 'hover') await p.mouse('mouseMoved', [5, 400])
    await right[kind](p, at)
    let r
    for (let i = 0; i < 100 && !r; i++) { await wait(30); [r] = await p.results() }
    assert.deepEqual([r?.ok, r?.first, r?.why], [true, false, [wrong[kind]]], kind)
  }))
})

test('拖动：要抓住纸飞机，拖进窗里才算；描线：从绿灯描到橙灯，歪多少写得出来', async () => {
  await Promise.all([(async () => {
    const p = await round('drag', { count: 1 }), t = await p.trial(), to = mid(t.box)
    await p.drag([[t.plane[0] + 60, t.plane[1]], to])
    await p.drag([t.plane, [(t.plane[0] + to[0]) / 2, (t.plane[1] + to[1]) / 2], [to[0] + 90, to[1]]])
    await p.drag([[to[0] + 90, to[1]], [to[0] + 2, to[1]]])
    const [r] = await p.results()
    assert.deepEqual([r.ok, r.tries, r.why[0]], [true, 3, '未抓住纸飞机'])
    assert.ok(r.off > 80, '第一次落点差多少，记的是第一次')
  })(), (async () => {
    const p = await round('trace', { count: 2 }), t = await p.trial()
    await p.drag(t.line.map(([x, y]) => [x, y + 5]))
    const two = await p.trial()
    assert.equal(two.n, 1)
    await p.drag(two.line.slice(0, 8))
    const [r] = await p.results()
    assert.ok(r.ok && r.off > 3 && r.off < 5.5, `歪了 ${r.off}`)
    assert.equal((await p.trial()).n, 1, '没描到头不算')
  })()])
})

/** 这一题照说的做，用真的鼠标键盘事件。 */
async function solve(p) {
  const t = await p.trial(), at = t.box && mid(t.box)
  if (t.kind === 'double') await p.click(at, { count: 2 })
  else if (t.kind === 'right') await p.click(at, { button: 'right' })
  else if (t.kind === 'hold') await p.click(at, { hold: 760 })
  else if (t.kind === 'mod') await p.click(at, { modifiers: 8 })
  else if (t.kind === 'hover') { await p.mouse('mouseMoved', at); await wait(360) }
  else if (t.kind === 'drag') await p.drag([t.plane, at])
  else if (t.kind === 'trace') await p.drag(t.line)
  else if (t.kind === 'slide') {
    const knob = await p.page.evaluate(() => { const r = document.getElementById('lamp').getBoundingClientRect(), v = Number(document.getElementById('lamp').value); return [r.left + 12 + ((r.width - 24) * v) / 100, r.top + r.height / 2] })
    await p.drag([knob, [(knob[0] + at[0]) / 2, knob[1]], at])
  } else if (t.kind === 'type') { await p.click(at); await p.page.send('Input.insertText', { text: t.want }) }
  else if (t.kind === 'key') await p.key(t.want)
  else if (t.kind === 'scroll') {
    const upright = t.way === 'up' || t.way === 'down'
    for (let k = 0; k < 40; k++) {
      const { box } = await p.trial(), [x, y] = mid(box), zone = await p.page.evaluate((v) => { const r = (v ? document.querySelector('.near .facade') : document.getElementById('train')).getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }, upright)
      if (x > Math.max(zone[0], 0) + 10 && x < Math.min(zone[0] + zone[2], 1440) - 10 && y > zone[1] + 10 && y < zone[1] + zone[3] - 10) return p.click([x, y])
      await p.page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: zone[0] + zone[2] / 2, y: zone[1] + zone[3] / 2, deltaX: t.way === 'left' ? -200 : t.way === 'right' ? 200 : 0, deltaY: t.way === 'up' ? -120 : t.way === 'down' ? 120 : 0 }); await wait(50)
    }
  } else await p.click(at)
}

test('全套二十二题照说的做一遍：每一题都是一次就中；上一题松手时浏览器补的那个 click，不算到下一题头上', async () => {
  await Promise.all([7, 21].map(async (seed) => {
    const p = await round('all', { seed })
    for (let i = 0; i < 22; i++) {
      const t = await p.trial()
      assert.equal(t?.n, i, `第 ${i + 1} 题没做成`)
      await solve(p); await wait(20)
    }
    assert.deepEqual((await p.results()).filter((r) => !r.first).map((r) => [r.kind, r.why]), [])
    assert.deepEqual(p.page.errors, [])
  }))
})

test('滚动：亮灯的窗先在外面，滚到它再点，四个方向都有；按错键算没中', async () => {
  await Promise.all([(async () => {
    const p = await round('scroll', { count: 4 }), ways = []
    for (let i = 0; i < 4; i++) {
      const t = await p.trial(); ways.push(t.way)
      assert.ok(t.say.includes({ up: '上', down: '下', left: '左', right: '右' }[t.way]))
      await solve(p)
    }
    assert.deepEqual((await p.results()).map((x) => x.first), [true, true, true, true])
    assert.deepEqual(ways.sort(), ['down', 'left', 'right', 'up'])
  })(), (async () => {
    const p = await round('key', { count: 2 }), t = await p.trial()
    await p.key(t.want === 'a' ? 'b' : 'a'); await p.key(t.want)
    const [r] = await p.results()
    assert.deepEqual([r.ok, r.first, r.why], [true, false, ['按键错误']])
  })()])
})

test('同一个题号出同一套题；大中小一样多；窗子只是画：没有字、没有角色，不会被读控件的读走', async () => {
  const boxes = async (seed) => { const p = await round('click', { count: 9, seed }), out = []; for (let i = 0; i < 9; i++) { const { box } = await p.trial(); out.push(box); await p.click(mid(box)) } return { out, sizes: await p.page.evaluate(() => window.aim.results.map((r) => r.size)) } }
  const [a, b, c] = await Promise.all([boxes(3), boxes(3), boxes(4)])
  assert.deepEqual(a.out, b.out)
  assert.notDeepEqual(a.out, c.out)
  assert.deepEqual(Object.values(Object.groupBy(a.sizes, (s) => s)).map((l) => l.length), [3, 3, 3])
  const p = await round('click')
  assert.deepEqual(await p.page.evaluate(() => { const s = document.getElementById('street'); return [s.getAttribute('aria-hidden'), s.innerText.trim(), s.querySelectorAll('[role], [aria-label], [title], button, a, input').length] }), ['true', '', 0])
})

test('动作标准里鼠标、键盘的每一种，面板都能测；用不着单测的写明了为什么', async () => {
  const kinds = await (await round('click')).page.evaluate(() => Object.values(window.aim.KINDS).map((k) => k.act))
  const skip = { triple_click: '和双击一样，只是多一下', middle_click: '触控板上没有中键，人测不了', mouse_down: '拖动里就有', chase: '点击那一种就是亮一扇点一扇：一个一个点、一口气接着点，都算', mouse_up: '拖动里就有', fill: '点进去再打字，打字里就有' }
  for (const act of ACTS.slice(0, 2).flatMap((g) => g.acts)) { const word = act.write.split(' ')[0]; assert.ok(kinds.includes(word) || skip[word], `面板测不了 ${word}`) }
})

test('全套二十二题，一样不少；窗口小到 900×640 也摆得下，不用横着滚', async () => {
  const small = await Browser.launch({ width: 900, height: 640 })
  try {
    const page = await small.newPage({ root: UI, path: '/aim.html' })
    await page.evaluate(() => window.aim.start({ mode: 'all', seed: 5 })); await wait(900)
    const got = await page.evaluate(() => { const over = (el) => { const r = el.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1 }; return { over: [...document.querySelectorAll('.bar, .task')].filter(over).length, scroll: document.documentElement.scrollWidth <= innerWidth, nth: document.getElementById('nth').textContent } })
    assert.deepEqual(got, { over: 0, scroll: true, nth: '1/22' })
    assert.deepEqual(page.errors, [])
  } finally { await small.close() }
})
