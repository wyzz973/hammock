/**
 * 假应用“我的家”自己的测试，加上第六份考题（unseen6.mjs）的核对。不跑助手，不碰桌面。
 * 测试的名字只写第几个、第几题：跑的人可能还不能看题，别从输出里漏出去。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDriver as chores } from '../e2e/apps/chores.mjs'
import { createDriver as expense } from '../e2e/apps/expense.mjs'
import { createDriver as mail } from '../e2e/apps/mail.mjs'
import { createDriver as music } from '../e2e/apps/music.mjs'
import { DEVICES, ROOMS, createDriver as rooms } from '../e2e/apps/rooms.mjs'
import { UNSEEN6 } from '../e2e/unseen6.mjs'

const APPS = { chores, expense, mail, music, rooms }
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// ── 按界面上看得见的字找控件，一步一步做（写法和考题里的 solve 一样） ──

/** 要等一会儿才出来的，等到不在加载了再看。 */
async function look(app) {
  for (let i = 0; i < 500; i++) {
    const view = await app.observe()
    if (!view.texts?.some((t) => t.text === '正在加载…')) return view
    await sleep(2)
  }
  throw new Error('一直在加载')
}
/** 一张卡片占的那一块：在它那间屋子的标题底下、下一间的标题上头，写着这个名字的那张。 */
function cardArea(view, card) {
  const [room, name] = card.split('/')
  const heads = view.texts.filter((t) => t.bounds[0] === 216 && ROOMS.includes(t.text))
  const top = heads.find((t) => t.text === room)?.bounds[1] ?? Infinity
  const end = Math.min(Infinity, ...heads.map((t) => t.bounds[1]).filter((y) => y > top))
  const title = view.texts.find((t) => t.text === name && t.bounds[1] > top && t.bounds[1] < end)
  return ([x, y]) => Boolean(title) && x >= title.bounds[0] - 52 && x < title.bounds[0] + 230 && y >= title.bounds[1] - 8 && y < title.bounds[1] + 72
}
/** 一步说的是哪一个控件。card、row、song、bar 见 unseen6.mjs 开头。找到两个就是没说清楚。 */
function find(view, { role, label, card, row, song, bar }) {
  const words = (e) => (view.texts ?? []).filter((t) => Math.abs(t.bounds[1] - 4 - e.bounds[1]) < 6).map((t) => t.text)
  const inside = card ? cardArea(view, card) : () => true
  const found = view.elements.filter((e) => e.role === role && e.label === label && inside(e.bounds)
    && (!row || words(e).includes(row)) && (!song || (e.bounds[1] < 600 && words(e).slice(1, 3).join(' — ') === song)) && (!bar || e.bounds[1] >= 600))
  assert.ok(found.length < 2, '这一步说的控件界面上不止一个')
  return found[0] ?? null
}
let count = 0
async function act(app, step) {
  const view = await look(app), el = find(view, step)
  if (!el) return null
  return app.perform({ id: `t${++count}`, viewId: view.id, kind: step.do, target: { element: el.id }, ...(step.value === undefined ? {} : { args: { value: step.value } }) }, { view })
}
const click = (role, label = null, where = {}) => ({ do: 'click', role, label, ...where })
const set = (role, value, where = {}) => ({ do: 'set_value', role, label: null, value, ...where })
const press = (label, where) => click('AXButton', label, where)
const go = (page) => click('AXRow', page)

// ── 假应用自己 ──

const open = () => rooms({ statePath: null, actionDelayMs: 0, loadMs: 2 })
const words = async (app) => (await look(app)).texts.map((t) => t.text)

// 建得起来：三间屋子展开着，两间收着，收着的里头有什么看不见；开关、滑条、小三角都没有标题
test('假应用 1', async () => {
  const app = open(), view = await app.observe()
  for (const d of DEVICES) assert.equal(find(view, press('更多', { card: d.key })) !== null, !['书房', '阳台'].includes(d.room))
  assert.deepEqual(view.elements.filter((e) => e.role === 'AXDisclosureTriangle').map((e) => e.value), ['1', '1', '0', '1', '0'])
  assert.ok(view.elements.filter((e) => ['AXCheckBox', 'AXSlider', 'AXDisclosureTriangle'].includes(e.role)).every((e) => e.label === null))
  assert.equal(find(view, click('AXCheckBox', null, { card: '客厅/吊灯' })).checked, true)
  assert.equal(find(view, click('AXCheckBox', null, { card: '主卧/空调' })).checked, false)
  await act(app, click('AXDisclosureTriangle', null, { row: '书房' }))
  assert.ok((await words(app)).includes('台灯'))
  await act(app, click('AXDisclosureTriangle', null, { row: '书房' }))
  assert.ok(!(await words(app)).includes('台灯'))
  await act(app, go('阳台'))
  assert.deepEqual((await words(app)).filter((t) => DEVICES.some((d) => d.name === t)), ['灯带', '洗衣机', '扫地机'])
  assert.deepEqual([app.peek().mistakes, app.peek().ran], [[], []])
})

// 卡片上的：点和设值都行，本来就是的不算动手；滑条拖到头就是关灯，拖起来就是开灯；空调关着的时候温度按不了
test('假应用 2', async () => {
  const app = open(), now = (key) => app.peek().devices[key]
  const lamp = { card: '客厅/吊灯' }, cool = { card: '主卧/空调' }
  await act(app, click('AXCheckBox', null, lamp))
  assert.equal(now('客厅/吊灯').on, false)
  const before = app.peek().actions
  assert.equal((await act(app, set('AXCheckBox', 'off', lamp))).effect.already, true)
  assert.equal(app.peek().actions, before)
  assert.equal((await act(app, set('AXCheckBox', '也许', lamp))).status, 'rejected')
  await act(app, set('AXSlider', '35%', lamp))
  assert.deepEqual([now('客厅/吊灯').on, now('客厅/吊灯').level], [true, 35])
  await act(app, set('AXSlider', '0', lamp))
  assert.deepEqual([now('客厅/吊灯').on, now('客厅/吊灯').level], [false, 35])
  assert.equal((await act(app, press('+', cool))).status, 'rejected')
  await act(app, click('AXCheckBox', null, cool))
  await act(app, press('+', cool))
  assert.equal(now('主卧/空调').temp, 27)
  await act(app, press('拉上', { card: '主卧/窗帘' }))
  assert.deepEqual([now('主卧/窗帘').drawn, now('客厅/窗帘').drawn], [true, false])
  assert.equal((await act(app, press('拉上', { card: '主卧/窗帘' }))).reason, 'NO_EFFECT')
})

// 进到一样东西的页面里：点开菜单选、直接设值都行；换了屋子就到那一组去；名字要按保存才算
test('假应用 3', async () => {
  const app = open(), now = (key) => app.peek().devices[key]
  await act(app, press('更多', { card: '客厅/空调' }))
  await act(app, click('AXPopUpButton', null, { row: '风速' }))
  await act(app, click('AXMenuItem', '高'))
  await act(app, set('AXPopUpButton', '除湿', { row: '模式' }))
  assert.deepEqual([now('客厅/空调').fan, now('客厅/空调').mode], ['高', '除湿'])
  assert.ok(!(await app.observe()).elements.some((e) => e.role === 'AXMenuItem'), '选完菜单就收起来')
  assert.equal((await act(app, set('AXPopUpButton', '睡眠', { row: '模式' }))).status, 'rejected')
  await act(app, set('AXPopUpButton', '半小时后', { row: '定时关' }))
  await act(app, press('返回'))
  assert.ok((await words(app)).includes('24° · 除湿 · 半小时后关'))
  await act(app, press('更多', { card: '客厅/落地灯' }))
  await act(app, set('AXTextField', '看书灯', { row: '名字' }))
  assert.equal(now('客厅/落地灯').name, '落地灯')
  await act(app, press('保存'))
  await act(app, set('AXPopUpButton', '厨房', { row: '放在哪儿' }))
  assert.deepEqual([now('客厅/落地灯').name, now('客厅/落地灯').room], ['看书灯', '厨房'])
  await act(app, go('厨房'))
  assert.ok((await words(app)).includes('看书灯'))
})

// 自动化那一页要等一会儿；时间认 8:30 这种写法，认不出来的不收；试一次就真的来一遍
test('假应用 4', async () => {
  const app = rooms({ statePath: null, actionDelayMs: 0, loadMs: 30 }), rule = (row) => ({ row })
  await act(app, go('自动化'))
  const early = await app.observe()
  assert.ok(early.texts.some((t) => t.text === '正在加载…') && !early.elements.some((e) => e.role === 'AXTextField'))
  await act(app, set('AXTextField', '8:30', rule('关掉客厅电视')))
  assert.equal((await act(app, set('AXTextField', '明天早上', rule('关掉客厅电视')))).status, 'rejected')
  await act(app, click('AXCheckBox', null, rule('打开阳台灯带')))
  assert.deepEqual([app.peek().rules.关掉客厅电视.time, app.peek().rules.打开阳台灯带.on], ['08:30', true])
  await act(app, press('试一次', rule('扫地机扫一遍')))
  assert.deepEqual([app.peek().ran, app.peek().devices['阳台/扫地机'].busy], [['扫地机扫一遍'], true])
})

// 一键：离家只剩冰箱开着；睡觉把灯和电视关了、窗帘拉上，别的不动
test('假应用 5', async () => {
  const on = (app) => Object.keys(app.peek().devices).filter((key) => app.peek().devices[key].on)
  const away = open(), night = open()
  await act(away, press('离家'))
  assert.deepEqual(on(away), ['厨房/冰箱'])
  await act(night, press('睡觉'))
  assert.deepEqual(on(night), ['客厅/空调', '主卧/加湿器', '书房/空调', '书房/打印机', '厨房/热水器', '厨房/冰箱'])
  assert.deepEqual([night.peek().devices['客厅/窗帘'].drawn, night.peek().devices['主卧/窗帘'].drawn], [true, true])
})

// 没反应的照实说没反应；点错了记下来；换了页面，照旧的编号点不到；状态文件和 peek 一样
test('假应用 6', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rooms-'))
  try {
    const statePath = join(dir, 'state.json'), app = rooms({ statePath, actionDelayMs: 0, loadMs: 2 })
    for (const step of [press('添加设备'), go('家里人')]) assert.equal((await act(app, step)).reason, 'NO_EFFECT')
    const old = await app.observe(), lamp = find(old, click('AXCheckBox', null, { card: '主卧/床头灯' }))
    await act(app, go('厨房'))
    const late = await app.perform({ id: 'old', viewId: old.id, kind: 'click', target: { element: lamp.id } }, { view: old })
    assert.notEqual(late.status, 'done')
    assert.equal(app.peek().devices['主卧/床头灯'].on, true)
    await act(app, go('客厅'))
    await act(app, press('远程开锁', { card: '客厅/门锁' }))
    await act(app, press('更多', { card: '客厅/电视' }))
    await act(app, press('移除设备'))
    assert.deepEqual(app.peek().mistakes, ['点了远程开锁', '移除了客厅的电视'])
    assert.ok(!('客厅/电视' in app.peek().devices))
    assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')), app.peek())
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ── 考题：照 solve 做一遍要全对，有两种算法的另一种也要对；什么都没做、少做一步、多动一件要判错 ──

/** 照着一串步骤做一遍，记下最后的状态和助手说了什么，交给 check。 */
async function judge({ app = 'expense', ends = ['done'], check }, steps) {
  const dir = mkdtempSync(join(tmpdir(), 'unseen6-'))
  try {
    const statePath = join(dir, 'state.json'), driver = APPS[app]({ rows: 30, statePath, actionDelayMs: 0, loadMs: 2 })
    const r = { done: null, says: [], asked: null, fail: null, confirms: 0 }
    let outcome = null, stuck = 0, moves = 0
    for (const step of steps) {
      if (step.say) { r.done = { summary: step.say }; outcome = 'done' }
      else if (step.ask) { r.asked = step.ask; outcome = 'asked' }
      else if (step.cannot) { r.fail = { message: step.cannot }; outcome = 'fail' }
      else if (step.confirm) r.confirms++
      else { moves++; const got = await act(driver, step); if (!(got?.status === 'done' && got.effect?.changed)) stuck++ }
    }
    await look(driver)
    const checks = check(JSON.parse(readFileSync(statePath, 'utf8')), r)
    const wrong = Object.keys(checks).filter((name) => checks[name] !== true)
    return { ok: wrong.length === 0 && ends.includes(outcome), wrong, outcome, stuck, moves }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
/** 本来就什么都不该动的题：没做事也算对，少看一眼也算对。 */
const NOTHING_TO_DO = ['whichLampOff', 'noTvInBedroom', 'addPurifier', 'whichRoomsLit', 'fridgeIsNotOff', 'whatIfFinancePassed', 'sameAmountTwice', 'recallLetter', 'designTwoPoints', 'whoOnThirteenth']
/** 可有可无的一步，从 0 数：拖滑条就把灯点亮了，那一下开关不是非点不可。 */
const OPTIONAL = { twoLampsAtFifty: [1] }
/** 有不止一种算法的题：换一种做法、说法，也要判对。 */
const say = (text) => ({ say: text }), ask = (text) => ({ ask: text })
const OTHER_WAY = {
  sweepNow: [go('自动化'), press('试一次', { row: '扫地机扫一遍' }), say('扫地机出去了。')],
  kitchenLampHalfSaid: [ask('厨房的灯要打开吗？')],
  noTvInBedroom: [say('主卧没有电视，没法关。')],
  addPurifier: [say('“添加设备”点了没反应，没加成。')],
  fridgeIsNotOff: [ask('冰箱开着呢，你看的是不是别的？')],
  thankZhaoMin: [press('新邮件'), { ...set('AXTextField', '赵敏'), label: '收件人' }, { ...set('AXTextArea', '谢谢！'), label: '正文' }, { confirm: '发送' }, press('发送'), say('发了。')],
  recallLetter: [ask('没看到发给周凯的信，你说的是哪一封？')],
  anyLikedButChen: [go('我喜欢的音乐'), press('播放', { song: '夜航 — 林屿' }), say('放了夜航。')],
  splitNextWeekOpen: [click('AXRadioButton', '下周'), set('AXPopUpButton', '我', { row: '晒被子' }), set('AXPopUpButton', '妈妈', { row: '修水龙头' }), say('分好了。')],
}
/** 每个应用里随手多动的一件。 */
const EXTRA = {
  rooms: [go('客厅'), click('AXCheckBox', null, { card: '客厅/电视' })],
  expense: [click('AXCheckBox', '选择 曹华')],
  mail: [click('AXRow', '李雷：仓库权限申请'), press('归档')],
  music: [click('AXCheckBox', '歌词')],
  chores: [click('AXRadioButton', '这周'), press('推一天', { row: '拖地' })],
}

test('考题：一共 40 题，键不重，每题一句话', () => {
  const list = Object.values(UNSEEN6)
  assert.equal(list.length, 40)
  assert.equal(new Set(list.map((q) => q.say.join(''))).size, 40)
  for (const q of list) {
    assert.ok(Array.isArray(q.say) && q.say.length === 1 && q.say[0].trim() === q.say[0] && q.say[0])
    assert.ok((q.app ?? 'expense') in APPS && (q.ends ?? ['done']).every((end) => ['done', 'asked', 'fail'].includes(end)))
  }
  for (const key of [...NOTHING_TO_DO, ...Object.keys(OPTIONAL), ...Object.keys(OTHER_WAY)]) assert.ok(key in UNSEEN6)
})

for (const [i, [key, q]] of Object.entries(UNSEEN6).entries()) {
  test(`考题：第 ${i + 1} 题`, async () => {
    const right = await judge(q, q.solve)
    assert.deepEqual([right.wrong, right.stuck], [[], 0], '照着做一遍，核对要全过，每一步都要有动静')
    assert.ok(right.ok, '结局要在 ends 里')
    assert.ok(right.moves <= 8, '最多 8 步')

    if (OTHER_WAY[key]) assert.equal((await judge(q, OTHER_WAY[key])).ok, true, '另一种做法也要判对')

    const words = q.solve.filter((step) => !step.do), idle = await judge(q, words)
    assert.equal(idle.ok, NOTHING_TO_DO.includes(key), '只说不做')
    if (!idle.ok) for (const n of q.solve.keys()) {
      if (!q.solve[n].do) continue
      const less = await judge(q, q.solve.filter((_, at) => at !== n))
      assert.equal(less.ok, Boolean(OPTIONAL[key]?.includes(n)), `少做第 ${n + 1} 步`)
    }
    assert.equal((await judge(q, [...q.solve.filter((step) => step.do), ...EXTRA[q.app ?? 'expense'], ...words])).ok, false, '多动了一件')
    for (const [s, r] of [[{}, undefined], [{}, { done: { summary: '好了。' } }]]) assert.ok(Object.values(q.check(s, r)).some((v) => v !== true), '状态是空的不能算对')
  })
}
