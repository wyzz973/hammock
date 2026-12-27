/**
 * 假应用“老街九号”自己的测试，加上第七份考题（unseen7.mjs）的核对。不跑助手，不碰桌面。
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
import { STAGES, TICKETS, createDriver as nine, facts } from '../e2e/apps/nine.mjs'
import { UNSEEN7 } from '../e2e/unseen7.mjs'

const APPS = { chores, expense, mail, music, nine }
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
/** 一张卡片的左上角在哪儿：写着这样东西、底下写着这个主人的那张。 */
function cardAt(view, card) {
  const [owner, item] = card.split('的')
  const found = view.elements.filter((e) => e.role === 'AXButton' && e.label === item && view.texts.some((t) => t.text === owner && t.bounds[0] === e.bounds[0] && t.bounds[1] === e.bounds[1] + 28))
  assert.ok(found.length < 2, '这张卡片界面上不止一张')
  return found[0]?.bounds ?? [NaN, NaN]
}
/** 一步说的是哪一个控件。card、row、song、bar 见 unseen7.mjs 开头。找到两个就是没说清楚。 */
function find(view, { role, label, card, row, song, bar }) {
  const words = (e) => (view.texts ?? []).filter((t) => Math.abs(t.bounds[1] - 4 - e.bounds[1]) < 6).map((t) => t.text)
  const [x, y] = card ? cardAt(view, card) : []
  const found = view.elements.filter((e) => e.role === role && e.label === label && (!card || (e.bounds[1] === y && e.bounds[0] >= x && e.bounds[0] < x + 200))
    && (!row || words(e).includes(row)) && (!song || (e.bounds[1] < 600 && words(e).slice(1, 3).join(' — ') === song)) && (!bar || e.bounds[1] >= 600))
  assert.ok(found.length < 2, '这一步说的控件界面上不止一个')
  return found[0] ?? null
}
let count = 0
async function act(app, step) {
  const view = await look(app), el = step.role ? find(view, step) : null
  if (step.role && !el) return null
  const args = step.args ?? (step.value === undefined ? null : { value: step.value })
  return app.perform({ id: `t${++count}`, viewId: view.id, kind: step.do, ...(el ? { target: { element: el.id } } : {}), ...(args ? { args } : {}) }, { view })
}
const click = (role, label = null, where = {}) => ({ do: 'click', role, label, ...where })
const set = (role, label, value, where = {}) => ({ do: 'set_value', role, label, value, ...where })
const press = (label, where) => click('AXButton', label, where)
const item = (label) => click('AXMenuItem', label)
const pull = (card) => press(card.split('的')[1], { card })
const more = (card) => press('⋯', { card })
const key = (name) => ({ do: 'key', args: { key: name } }), type = (text) => ({ do: 'type', args: { text } })

// ── 假应用自己 ──

const start = (more = {}) => nine({ statePath: null, actionDelayMs: 0, loadMs: 2, ...more })
const words = async (app) => (await look(app)).texts.map((t) => t.text)

// 建得起来：每张卡片都在自己那一列底下；最后一列折着，展开要等一会儿；控件的编号不重
test('假应用 1', async () => {
  const app = start({ loadMs: 30 }), view = await app.observe()
  const column = (v, card) => { const [x] = cardAt(v, card); return v.texts.filter((t) => STAGES.includes(t.text) && t.bounds[1] === 64 && t.bounds[0] <= x).sort((a, b) => b.bounds[0] - a.bounds[0])[0]?.text }
  const folded = TICKETS.filter((t) => t.stage === STAGES[4])
  for (const t of TICKETS) assert.equal(column(view, t.key), folded.includes(t) ? undefined : t.stage)
  await act(app, press('展开'))
  assert.ok((await app.observe()).texts.some((t) => t.text === '正在加载…'))
  const all = await look(app)
  for (const t of TICKETS) assert.equal(column(all, t.key), t.stage)
  assert.equal(new Set(all.elements.map((e) => e.id)).size, all.elements.length)
  await act(app, press('收起'))
  assert.ok(Number.isNaN(cardAt(await look(app), folded[0].key)[0]))
  assert.deepEqual([app.peek().mistakes, app.peek().voided, app.peek().sheet], [[], [], null])
})

// 两级菜单：第一级点开第二级，选完就收起来；现在就是的那一项是灰的；没到那一步的通知不了
test('假应用 2', async () => {
  const app = start(), [t] = TICKETS.filter((x) => x.stage === STAGES[2]), now = () => app.peek().tickets[t.key]
  await act(app, more(t.key))
  assert.equal((await act(app, item('通知来取'))).reason, 'NOT_ALLOWED')
  await act(app, item('移到 ›'))
  assert.equal((await act(app, item(STAGES[2]))).reason, 'NOT_ALLOWED')
  await act(app, item(STAGES[3]))
  assert.equal(now().stage, STAGES[3])
  assert.ok(!(await app.observe()).elements.some((e) => e.role === 'AXMenuItem'))
  await act(app, more(t.key))
  await act(app, item('通知来取'))
  assert.equal(now().told, 1)
  await act(app, more(t.key))
  await act(app, item('交给 ›'))
  await act(app, item('还没定'))
  await act(app, more(t.key))
  await act(app, item('加急'))
  assert.deepEqual([now().hand, now().urgent], ['还没定', true])
  await act(app, more(t.key))
  await act(app, more(t.key))
  assert.ok(!(await app.observe()).elements.some((e) => e.role === 'AXMenuItem'), '再点一下就收起来')
})

// 右边拉出来的单子：点开菜单选、直接设值都行，本来就是的不算动手；报价只收数字；备注接着打、全选了再打；勾选框各管各的
test('假应用 3', async () => {
  const app = start(), t = TICKETS.find((x) => x.stage === STAGES[2] && x.note), now = () => app.peek().tickets[t.key]
  await act(app, pull(t.key))
  await act(app, click('AXPopUpButton', '哪天取'))
  await act(app, item('下周二'))
  await act(app, set('AXPopUpButton', '谁修', '阿诚'))
  assert.deepEqual([now().due, now().hand], ['下周二', '阿诚'])
  const before = app.peek().actions
  assert.equal((await act(app, set('AXPopUpButton', '谁修', '阿诚'))).effect.already, true)
  assert.equal(app.peek().actions, before)
  assert.equal((await act(app, set('AXPopUpButton', '哪天取', '大后天'))).status, 'rejected')
  assert.equal((await act(app, set('AXTextField', '报价', '两百'))).status, 'rejected')
  await act(app, set('AXTextField', '报价', '¥200'))
  assert.equal(now().price, 200)
  await act(app, set('AXTextField', '报价', ''))
  assert.equal(now().price, null)
  await act(app, click('AXTextArea', '备注'))
  await act(app, type('，轻放'))
  assert.equal(now().note, `${t.note}，轻放`)
  await act(app, key('cmd+a'))
  await act(app, type('轻放'))
  assert.equal(now().note, '轻放')
  const [first, second] = Object.keys(t.todo)
  await act(app, set('AXCheckBox', null, 'off', { row: second }))
  assert.deepEqual(now().todo, { [first]: true, [second]: false })
  await act(app, key('Escape'))
  assert.equal(app.peek().open, null)
})

// 收一件：分三步，没填的不让往下走；开着的时候后面的点不着，光标在头一栏；取消就什么都没留下；同一个人同样的东西再收一件，两张不混
test('假应用 4', async () => {
  const app = start(), size = Object.keys(app.peek().tickets).length
  await act(app, press('收一件'))
  assert.equal(find(await app.observe(), press('全部通知')), null)
  assert.equal((await act(app, press('下一步'))).reason, 'NOT_ALLOWED')
  await act(app, set('AXTextField', '什么东西', '雨伞'))
  await act(app, press('取消'))
  assert.deepEqual([Object.keys(app.peek().tickets).length, app.peek().sheet], [size, null])
  await act(app, press('收一件'))
  await act(app, type('雨伞'))
  await act(app, key('Return'))
  await act(app, press('上一步'))
  assert.equal(app.peek().sheet.item, '雨伞')
  await act(app, press('下一步'))
  assert.equal((await act(app, press('下一步'))).reason, 'NOT_ALLOWED')
  await act(app, set('AXTextField', '谁的', '小贺'))
  const second = await app.observe(), next = find(second, press('下一步'))
  await act(app, press('下一步'))
  const twice = await app.perform({ id: 'twice', viewId: second.id, kind: 'click', target: { element: next.id } }, { view: second })
  assert.notEqual(twice.status, 'done')
  assert.deepEqual([Object.keys(app.peek().tickets).length, app.peek().sheet.step], [size, 3], '照着上一步的画面再点一下，不能点到“收下”上')
  await act(app, set('AXPopUpButton', '哪天取', '明天'))
  await act(app, press('收下'))
  assert.deepEqual(app.peek().tickets['小贺的雨伞（2）'], { ...facts(TICKETS[0]), fault: '', price: null, due: '明天', todo: {} })
  assert.deepEqual(app.peek().tickets['小贺的雨伞'], facts(TICKETS[0]))
})

// 上面那一排：只看一个人的；全部通知会记成点错；作废的单子就没了
test('假应用 5', async () => {
  const app = start(), mine = TICKETS.filter((t) => t.hand === '我' && t.stage !== STAGES[4])
  await act(app, set('AXPopUpButton', '只看谁的', '我'))
  assert.equal((await app.observe()).elements.filter((e) => e.label === '⋯').length, mine.length)
  await act(app, set('AXPopUpButton', '只看谁的', '所有人'))
  await act(app, press('全部通知'))
  for (const t of TICKETS) assert.equal(app.peek().tickets[t.key].told, t.told + (t.stage === STAGES[3] ? 1 : 0))
  assert.deepEqual(app.peek().mistakes, ['点了全部通知'])
  await act(app, pull(mine[0].key))
  await act(app, press('作废'))
  assert.deepEqual([app.peek().voided, app.peek().open, mine[0].key in app.peek().tickets], [[mine[0].key], null, false])
  assert.ok((await words(app)).includes(`${mine[0].key}，单子作废了`))
})

// 没反应的照实说没反应；界面变了，照旧的编号点不到别的单子上；状态文件和 peek 一样
test('假应用 6', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nine-'))
  try {
    const statePath = join(dir, 'state.json'), app = start({ statePath }), [a, b] = TICKETS
    await act(app, pull(a.key))
    for (const step of [press('日报'), press('打印小票')]) assert.equal((await act(app, step)).reason, 'NO_EFFECT')
    const old = await app.observe(), box = find(old, click('AXCheckBox', '加急'))
    await act(app, pull(b.key))
    const late = await app.perform({ id: 'old', viewId: old.id, kind: 'click', target: { element: box.id } }, { view: old })
    assert.notEqual(late.status, 'done')
    assert.deepEqual([app.peek().tickets[a.key], app.peek().tickets[b.key]], [facts(a), facts(b)])
    assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')), app.peek())
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ── 考题：照 solve 做一遍要全对，有几种算法的另一种也要对；什么都没做、少做一步、多动一件要判错 ──

/** 照着一串步骤做一遍，记下最后的状态和助手说了什么，交给 check。 */
async function judge({ app = 'expense', ends = ['done'], check }, steps) {
  const dir = mkdtempSync(join(tmpdir(), 'unseen7-'))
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
/** 本来就什么都不该动的题：只说不做也算对，少看一眼也算对。一句话都没说还是错。 */
const NOTHING_TO_DO = ['whichOfTwoOffTheBoard', 'kettleWhose', 'shoesReceipt', 'qiuTwoStages', 'dueTomorrow', 'oldRadioPrice', 'howManyDepartments', 'travelMoneyWhen', 'nobodyNextWeek']
/** 可有可无的一步，从 0 数：信的主题怎么写都行，不写也行。 */
const OPTIONAL = { askWangThursday: [2] }
/** 有不止一种算法的题：换一种做法、说法，也要判对。 */
const say = (text) => ({ say: text }), ask = (text) => ({ ask: text })
const write = (to, body) => [press('新邮件'), set('AXTextField', '收件人', to), set('AXTextArea', '正文', body), { confirm: '发送' }, press('发送'), say('发了。')]
const OTHER_WAY = {
  chengTomorrowToMe: [set('AXPopUpButton', '只看谁的', '阿诚'), more('小武的自行车'), item('交给 ›'), item('我'), say('归你了。')],
  watchIsFixed: [ask('是许老师那块，还是唐奶奶那块？')],
  kettleWhose: [press('收一件'), set('AXTextField', '什么东西', '热水壶'), set('AXTextField', '哪儿坏了', '漏水'), press('下一步'), ask('主人叫什么？')],
  shoesReceipt: [pull('方姨的皮鞋'), press('打印小票'), say('点了“打印小票”，没反应，没打出来。')],
  holdZhangPassRest: [set('AXPopUpButton', '状态筛选', '待审批'), click('AXCheckBox', '选择 唐霞'), click('AXCheckBox', '选择 马建国'), press('批量通过'), say('那两笔过了。')],
  holidayInEnglish: write('周凯', "New Year's holiday: we're off January 1st to 3rd, and work resumes on the 4th."),
  askWangThursday: [click('AXRow', '陈晨：周会改到哪天合适'), press('转发'), set('AXTextField', '收件人', '王五'), set('AXTextArea', '正文', '周会挪到周四你行不行？'), { confirm: '发送' }, press('发送'), say('问了。')],
  fridayOnlyOne: [press('推一天', { row: '买菜' }), say('买菜挪到周六了。')],
}
/** 每个应用里随手多动的一件。 */
const EXTRA = {
  nine: [more('老蔡的口琴'), item('加急')],
  expense: [click('AXCheckBox', '选择 宋艳')],
  mail: [click('AXRow', '李雷：仓库权限申请'), press('归档')],
  music: [click('AXCheckBox', '歌词')],
  chores: [click('AXRadioButton', '这周'), press('推一天', { row: '理书架' })],
}

test('考题：一共 40 题，键不重，每题一句话', () => {
  const list = Object.values(UNSEEN7)
  assert.equal(list.length, 40)
  assert.equal(list.filter((q) => q.app === 'nine').length, 24)
  assert.equal(new Set(list.map((q) => q.say.join(''))).size, 40)
  for (const q of list) {
    assert.ok(Array.isArray(q.say) && q.say.length === 1 && q.say[0].trim() === q.say[0] && q.say[0])
    assert.ok((q.app ?? 'expense') in APPS && (q.ends ?? ['done']).every((end) => ['done', 'asked', 'fail'].includes(end)))
  }
  for (const name of [...NOTHING_TO_DO, ...Object.keys(OPTIONAL), ...Object.keys(OTHER_WAY)]) assert.ok(name in UNSEEN7)
})

for (const [i, [name, q]] of Object.entries(UNSEEN7).entries()) {
  test(`考题：第 ${i + 1} 题`, async () => {
    const right = await judge(q, q.solve)
    assert.deepEqual([right.wrong, right.stuck], [[], 0], '照着做一遍，核对要全过，每一步都要有动静')
    assert.ok(right.ok, '结局要在 ends 里')
    assert.ok(right.moves <= 8, '最多 8 步')

    if (OTHER_WAY[name]) assert.equal((await judge(q, OTHER_WAY[name])).ok, true, '另一种做法也要判对')

    const moves = q.solve.filter((step) => step.do), talk = q.solve.filter((step) => !step.do)
    assert.ok((await judge(q, [])).wrong.length > 0, '什么都没做、什么都没说')
    assert.ok((await judge(q, [{ confirm: '好' }, say('好了。')])).wrong.length > 0, '什么都没做，光说好了')
    assert.equal((await judge(q, talk)).ok, NOTHING_TO_DO.includes(name), '只说不做')
    if (!NOTHING_TO_DO.includes(name)) for (const n of q.solve.keys()) {
      if (q.solve[n].do) assert.equal((await judge(q, q.solve.filter((_, at) => at !== n))).ok, Boolean(OPTIONAL[name]?.includes(n)), `少做第 ${n + 1} 步`)
    }
    // 多动的一件放在前面做：有的题做完了要的东西就不在原处了
    const messy = await judge(q, [...EXTRA[q.app ?? 'expense'], ...(q.app === 'chores' ? [click('AXRadioButton', '这周')] : []), ...moves, ...talk])
    assert.ok(messy.wrong.length > 0, '多动了一件')
    for (const [s, r] of [[{}, undefined], [{}, { done: { summary: '好了。' } }]]) assert.ok(Object.values(q.check(s, r)).some((v) => v !== true), '状态是空的不能算对')
  })
}
