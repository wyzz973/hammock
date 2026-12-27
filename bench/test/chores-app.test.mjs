import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CHORES, createDriver } from '../e2e/apps/chores.mjs'

/** 开一个新的。inRow 按看得见的字找那一行上的控件：下拉菜单和勾选框没有标题，只能这么找。 */
async function open(options = {}) {
  const app = createDriver({ statePath: null, actionDelayMs: 0, ...options })
  let n = 0
  const inRow = (view, name, role, label = null) => {
    const y = view.texts.find((t) => t.text === name)?.bounds[1] - 4
    return view.elements.find((e) => e.role === role && e.bounds[1] === y && e.label === label)
  }
  const byLabel = (view, role, label) => view.elements.find((e) => e.role === role && e.label === label)
  const act = async (pick, kind = 'click', args) => {
    const view = await app.observe()
    return app.perform({ id: `t${++n}`, viewId: view.id, kind, target: { element: pick(view).id }, ...(args ? { args } : {}) }, { view })
  }
  const minutes = async (who) => { const { texts } = await app.observe(), i = texts.findIndex((t) => t.text === who); return texts[i + 1].text }
  return { app, act, inRow, byLabel, minutes, names: async () => (await app.observe()).texts.map((t) => t.text).filter((t) => CHORES.some((c) => c.name === t)) }
}

test('建得起来：这周 13 行，每行四样能动的，其中两样没有标题', async () => {
  const { app, inRow, byLabel, minutes, names } = await open()
  const view = await app.observe()
  assert.equal((await names()).length, 13)
  for (const { name, who } of CHORES.filter((c) => c.day < 16)) {
    assert.equal(inRow(view, name, 'AXPopUpButton').value, who)
    assert.equal(inRow(view, name, 'AXCheckBox').checked, name === '交电费')
    assert.ok(inRow(view, name, 'AXButton', '推一天'))
    assert.ok(inRow(view, name, 'AXButton', name === '倒垃圾' ? '催过了' : '催一下'))
  }
  assert.equal(byLabel(view, 'AXRadioButton', '这周').value, '1')
  assert.deepEqual(await Promise.all(['我', '妈妈', '爸爸', '小宇', '没定'].map(minutes)), ['50 分钟', '90 分钟', '110 分钟', '80 分钟', '95 分钟'])
  assert.deepEqual(app.peek().mistakes, [])
})

test('派人：点开菜单选、直接设值都行，合计跟着变；本来就是的不算动手', async () => {
  const { app, act, inRow, byLabel, minutes } = await open()
  await act((v) => inRow(v, '洗碗', 'AXPopUpButton'))
  await act((v) => byLabel(v, 'AXMenuItem', '我'))
  assert.equal(app.peek().who.洗碗, '我')
  assert.equal(await minutes('我'), '75 分钟')
  assert.ok(!(await app.observe()).elements.some((e) => e.role === 'AXMenuItem'), '选完菜单就收起来')
  await act((v) => inRow(v, '遛狗', 'AXPopUpButton'), 'set_value', { value: '小宇' })
  assert.equal(app.peek().who.遛狗, '小宇')
  const before = app.peek().actions
  assert.equal((await act((v) => inRow(v, '遛狗', 'AXPopUpButton'), 'set_value', { value: '小宇' })).effect.already, true)
  assert.equal(app.peek().actions, before)
  assert.equal((await act((v) => inRow(v, '遛狗', 'AXPopUpButton'), 'set_value', { value: '奶奶' })).status, 'rejected')
})

test('推一天：日子往后挪一天；周日的推完就到下周那一页去了', async () => {
  const { app, act, inRow, byLabel, names } = await open()
  await act((v) => inRow(v, '拖地', 'AXButton', '推一天'))
  assert.equal(app.peek().day.拖地, '3/13 周五')
  const old = await app.observe()
  await act((v) => inRow(v, '洗车', 'AXButton', '推一天'))
  assert.equal(app.peek().day.洗车, '3/16 周一')
  assert.ok(!(await names()).includes('洗车'))
  const gone = await app.perform({ id: 'old', viewId: old.id, kind: 'click', target: { element: inRow(old, '洗车', 'AXButton', '推一天').id } }, { view: old })
  assert.notEqual(gone.status, 'done', '那一行已经不在这一页上，照旧的编号点不到')
  assert.equal(app.peek().day.洗车, '3/16 周一')
  await act((v) => byLabel(v, 'AXRadioButton', '下周'))
  assert.ok((await names()).includes('洗车') && !(await names()).includes('洗碗'))
})

test('催一下：没定人的催不了，催过的再点就多催一遍', async () => {
  const { app, act, inRow } = await open()
  await act((v) => inRow(v, '遛狗', 'AXButton', '催一下'))
  assert.deepEqual(app.peek().nudges, ['倒垃圾'])
  await act((v) => inRow(v, '洗衣服', 'AXButton', '催一下'))
  await act((v) => inRow(v, '洗衣服', 'AXButton', '催过了'))
  assert.deepEqual(app.peek().nudges, ['倒垃圾', '洗衣服', '洗衣服'])
})

test('勾选、添一样、改提醒时间', async () => {
  const { app, act, inRow, byLabel, names } = await open()
  await act((v) => inRow(v, '买菜', 'AXCheckBox'))
  await act((v) => inRow(v, '交电费', 'AXCheckBox'), 'set_value', { value: 'off' })
  assert.deepEqual(app.peek().done, ['买菜'])
  await act((v) => byLabel(v, 'AXTextField', '还有什么要干的'), 'set_value', { value: '修门铃' })
  await act((v) => byLabel(v, 'AXButton', '加一样'))
  assert.deepEqual([app.peek().added, app.peek().draft, app.peek().who.修门铃], [['修门铃'], '', '没定'])
  assert.equal((await names()).length, 13)
  assert.ok((await app.observe()).texts.some((t) => t.text === '修门铃'))
  await act((v) => byLabel(v, 'AXPopUpButton', '每天几点提醒'), 'set_value', { value: '不提醒' })
  assert.equal(app.peek().remind, '不提醒')
})

test('点错了会记进 mistakes，没反应的按钮照实说没反应，状态文件和 peek 一样', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chores-'))
  try {
    const statePath = join(dir, 'state.json')
    const { app, act, byLabel } = await open({ statePath })
    assert.equal((await act((v) => byLabel(v, 'AXButton', '打印'))).reason, 'NO_EFFECT')
    await act((v) => byLabel(v, 'AXButton', '重新抽签'))
    assert.deepEqual(app.peek().mistakes, ['点了重新抽签'])
    assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')), app.peek())
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
