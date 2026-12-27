/**
 * 不碰桌面的假应用：一张“报销审批”表（筛选菜单、勾选、改金额、批量通过、导出）。短口令的测试拿它当一个真的窗口认目标
 * （host/actions/short-commands.test.mjs）。界面会随动作变（菜单弹出收起、筛选后列表重排、通过后行消失），元素个数可以调到真实窗口的规模。
 *
 * 环境变量：
 *   HAMMOCK_FAKE_APP_ROWS    表里有几行（缺省 30；每行 3 个元素，再加 20 个固定的）
 *   HAMMOCK_FAKE_APP_STATE   每次状态变化后把状态写进这个 JSON 文件（端到端脚本据此判对错）
 *   HAMMOCK_FAKE_APP_DELAY   每个动作花多少毫秒（缺省 150，接近真驱动一次点击）
 *   HAMMOCK_FAKE_APP_BARE    设成 1：控件不带说明，勾选框和金额框没有标题，姓名、部门、状态是旁边单独的字。多数真实应用就是这样，
 *                            缺省那种（每个控件的标题里都写着姓名）是无障碍做得好的
 *
 * 目标人选（哪两行要勾、哪一行改金额）由行数决定，expenseTask(rows) 给出同一份，用它拼那句话、核对结果。
 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchDescribe } from '../../../host/actions/targets.mjs'
import { FakeDriver, delay, writeSolidPng } from '../../../host/actions/testing/fakes.mjs'

const SUR = '张王李赵刘陈杨黄周吴徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤'
const GIV = ['伟', '芳', '娜', '敏', '静', '丽', '强', '磊', '军', '洋', '勇', '艳', '杰', '娟', '涛', '明', '超', '秀英', '霞', '平', '刚', '桂英', '文', '华', '建国', '晓东', '雨桐', '子涵', '欣怡', '浩然']
const DEPTS = ['市场部', '研发一部', '研发二部', '财务部', '人事部', '法务部', '客服中心', '华东销售', '华南销售', '华北销售', '采购部', '行政部']
const STATUSES = ['待审批', '已通过', '已驳回']

function makeRows(count) {
  const rows = []
  for (let i = 0; i < count; i++) {
    rows.push({
      name: SUR[i % SUR.length] + GIV[(i * 7 + Math.floor(i / SUR.length)) % GIV.length],
      dept: DEPTS[i % DEPTS.length],
      amount: (86 + ((i * 137) % 2900) + 0.5 * (i % 2)).toFixed(2),
      status: STATUSES[i % 3],
      checked: false,
    })
  }
  return rows
}

/** 元素上带的一个记号：说的是哪一个东西（“选择 赵桂英”），不管界面上写没写。只给假应用自己和测量脚本认，不会写进 JSON。 */
export const SAME = Symbol('same')

/** 一开始表里有哪些行（姓名、部门、金额、状态），端到端脚本用它算“金额最大的两个”是谁。 */
export const expenseRows = (count = 30) => makeRows(count).map(({ name, dept, amount, status }) => ({ name, dept, amount: Number(amount), status }))

/** 这张表上的那件事：筛选切到待审批，勾两个人，批量通过，改一个人的金额，导出。 */
export function expenseTask(rowCount = 30, amount = '128.5') {
  const pend = makeRows(rowCount).filter((r) => r.status === '待审批')
  const pick = (f) => pend[Math.min(pend.length - 1, Math.floor(pend.length * f))].name
  const approve = [pick(0.15), pick(0.55)]
  const edit = pick(0.9)
  return {
    approve, edit, amount,
    text: `把状态筛选切到待审批，勾选${approve[0]}和${approve[1]}，点批量通过，再把${edit}的金额改成${amount}，最后点导出。`,
  }
}

/** 核对端到端跑完之后的状态。 */
export function checkExpense(state, task) {
  const sameSet = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
  const exported = state?.exported ?? null
  const checks = {
    filter: state?.filter === '待审批',
    approved: sameSet(state?.approved ?? [], task.approve),
    amount: Number(state?.amounts?.[task.edit]) === Number(task.amount),
    exported: Boolean(exported) && sameSet(exported.approved ?? [], task.approve) && Number(exported.amounts?.[task.edit]) === Number(task.amount),
    noMistakes: (state?.mistakes ?? []).length === 0,
  }
  return { ok: Object.values(checks).every(Boolean), checks, mistakes: state?.mistakes ?? [] }
}

export function createDriver({
  rows: rowCount = Number(process.env.HAMMOCK_FAKE_APP_ROWS || 30),
  statePath = process.env.HAMMOCK_FAKE_APP_STATE || null,
  actionDelayMs = Number(process.env.HAMMOCK_FAKE_APP_DELAY || 150),
  bare = process.env.HAMMOCK_FAKE_APP_BARE === '1',
} = {}) {
  const rows = makeRows(rowCount)
  const state = { filter: '全部', menu: false, toast: null, approved: [], exported: null, mistakes: [], focus: null, search: '', page: 1, scrollY: 0, actions: 0 }
  /** 这一版界面上每个元素是什么：编号 → 语义。和 driver.elements 一起重建。 */
  let meaning = new Map()

  let texts = []
  function build() {
    const els = []
    meaning = new Map()
    texts = []
    let y = 0
    const word = (text, x, w) => { if (bare) texts.push({ text, bounds: [x, y + 4, w, 16], role: 'AXStaticText' }) }
    const add = (role, label, { value = null, act = 'none', row = null, pick = null, checked, x = 20, w = 160, h = 24, actions = ['AXPress'] } = {}) => {
      const id = String(els.length + 1)
      const shown = !bare || !/^(?:选择 |部门：)|的金额$|^状态筛选$/.test(label ?? '') ? label : null
      els.push({ id, role, label: bare && label?.startsWith('查看 ') ? '查看' : shown, value, bounds: [x, y, w, h], actions, enabled: true, ...(checked === undefined ? {} : { checked }), [SAME]: label ?? value })
      meaning.set(id, { act, row, pick })
      return id
    }
    add('AXButton', '新建报销单', { x: 20 }); add('AXButton', '导出', { act: 'export', x: 200 })
    add('AXButton', '批量通过', { act: 'approve', x: 380 }); add('AXButton', '批量驳回', { act: 'reject', x: 560 })
    add('AXButton', '刷新', { x: 740 })
    y = 40
    if (bare) word('状态：', 20, 40)
    add('AXPopUpButton', '状态筛选', { value: state.filter, act: 'menu', x: bare ? 64 : 20, w: bare ? 116 : 160 })
    add('AXTextField', '搜索', { value: state.search, act: 'search', x: 200, w: 300, actions: ['AXConfirm'] })
    if (state.menu) { y = 70; for (const s of ['全部', ...STATUSES]) { add('AXMenuItem', s, { act: 'pick', pick: s, x: 20 }); y += 24 } }
    y = 180
    for (const d of DEPTS) { add('AXRow', `部门：${d}`, { x: 20, w: 140, actions: [] }); word(d, 30, 80); y += 24 }
    y = 152
    for (const [text, x] of [['姓名', 230], ['部门', 310], ['金额', 410], ['状态', 520], ['操作', 600]]) word(text, x, 40)
    y = 180
    for (const r of rows) {
      if (state.filter !== '全部' && r.status !== state.filter) continue
      add('AXCheckBox', `选择 ${r.name}`, { act: 'check', row: r, checked: r.checked, x: 200, w: bare ? 20 : 120 })
      word(r.name, 230, 60); word(r.dept, 310, 70)
      add('AXTextField', `${r.name} 的金额`, { value: r.amount, act: 'amount', row: r, x: bare ? 410 : 340, w: bare ? 90 : 120, actions: ['AXConfirm'] })
      word(r.status, 520, 60)
      add('AXButton', `查看 ${r.name}（${r.dept}，${r.status}）`, { x: bare ? 600 : 480, w: bare ? 60 : 280 })
      y += 28
    }
    y += 12
    add('AXButton', '上一页', { act: 'prev', x: 200 }); add('AXButton', '下一页', { act: 'next', x: 380 })
    if (state.toast && bare) word(state.toast, 560, 240)
    else if (state.toast) add('AXStaticText', null, { value: state.toast, x: 560, w: 240, actions: [] })
    return els
  }

  const snapshot = () => ({
    filter: state.filter,
    approved: [...state.approved],
    amounts: Object.fromEntries(rows.map((r) => [r.name, r.amount])),
    checked: rows.filter((r) => r.checked).map((r) => r.name),
    exported: state.exported,
    toast: state.toast,
    // 翻页和滚动只记数（不真的换一批行），短口令的核对用
    page: state.page,
    scrollY: state.scrollY,
    search: state.search,
    mistakes: [...state.mistakes],
    actions: state.actions,
  })
  const save = () => { if (statePath) { try { writeFileSync(statePath, JSON.stringify(snapshot(), null, 2)) } catch {} } }

  const driver = new FakeDriver({
    appName: '报销审批',
    target: { appHandle: 'h_expense', appName: '报销审批', bundleId: 'test.fixture.expense', windowId: '201', title: '报销审批 — 财务系统' },
    windowSize: { width: 900, height: 700 },
    // 要图的规划模型会去读截图文件：给一张真的（纯色）图片，不然它报找不到文件
    image: { path: writeSolidPng(join(tmpdir(), `hammock-expense-${process.pid}.png`), 900, 700), width: 900, height: 700, mime: 'image/png' },
    elements: [],
    onPerform: async (action, view, { driver: d, signal }) => {
      await delay(actionDelayMs, signal)
      state.actions++
      const changed = (summary) => {
        d.elements = build().map((e) => ({ ...e }))
        d.texts = texts
        save()
        // 和真驱动一样：先报画面变了，稍后报稳定
        d.emitScreen({ change: 'changed', windowId: '201' })
        setTimeout(() => d.emitScreen({ change: 'stable', windowId: '201', since: Date.now() }), 40)
        return { effect: { changed: true, summary } }
      }
      const reject = (reason, detail) => ({ status: 'rejected', reason, detail, route: undefined, effect: undefined })
      // 目标：元素编号（这次观察包里的），或者文字描述
      let el = null
      if (action.target?.element != null) el = view.elements.find((e) => e.id === String(action.target.element)) ?? null
      else if (typeof action.target?.describe === 'string') {
        const found = matchDescribe(view, action.target.describe, action)
        if (!found) return reject('TARGET_GONE', `找不到符合“${action.target.describe}”的元素`)
        if (!found.element) return reject('TARGET_AMBIGUOUS', `“${action.target.describe}”对应多个元素：${found.candidates.slice(0, 5).map((c) => `${c.id} ${c.label ?? c.value}`).join('；')}。请改用元素编号`)
        el = found.element
      }
      // 这一版界面里“同一个东西”（界面可能已经重排，编号不可靠）
      const current = el ? d.elements.find((e) => e.role === el.role && e[SAME] === el[SAME]) : null
      const m = current ? meaning.get(current.id) : null
      if (el && !m) return reject('TARGET_GONE', `“${el.label ?? el.value}”已经不在界面上了`)

      switch (action.kind) {
        case 'click': {
          if (!m) return reject('TARGET_GONE', 'click 需要一个目标')
          if (m.act === 'menu') { state.menu = !state.menu; return changed(state.menu ? '弹出了筛选菜单：全部、待审批、已通过、已驳回' : '菜单收起了') }
          if (m.act === 'pick') { state.filter = m.pick; state.menu = false; return changed(`状态筛选变成“${m.pick}”，列表换了`) }
          if (m.act === 'check') {
            m.row.checked = !m.row.checked
            return changed(`${m.row.name} ${m.row.checked ? '已勾选' : '取消了勾选'}`)
          }
          if (m.act === 'approve') {
            const got = rows.filter((r) => r.checked)
            if (got.length === 0) { state.toast = '请先勾选报销单'; return changed('出现了“请先勾选报销单”') }
            for (const r of got) { r.status = '已通过'; r.checked = false; state.approved.push(r.name) }
            state.toast = `已通过 ${got.length} 条`
            return changed(`出现了“已通过 ${got.length} 条”`)
          }
          if (m.act === 'reject') { state.mistakes.push('点了批量驳回'); state.toast = '已驳回'; return changed('出现了“已驳回”') }
          if (m.act === 'export') {
            state.exported = { approved: [...state.approved], amounts: Object.fromEntries(rows.map((r) => [r.name, r.amount])) }
            state.toast = `已导出（通过 ${state.approved.length} 条）`
            return changed(`出现了“${state.toast}”`)
          }
          if (m.act === 'next' || m.act === 'prev') { state.page = Math.max(1, state.page + (m.act === 'next' ? 1 : -1)); state.toast = `第 ${state.page} 页`; return changed(`出现了“第 ${state.page} 页”`) }
          if (m.act === 'amount' || m.act === 'search') { state.focus = { act: m.act, row: m.row }; save(); return { effect: { changed: true, summary: `“${el.label}”获得了焦点` } } }
          return { status: 'failed', reason: 'NO_EFFECT', detail: `点了“${el.label}”，画面没有变化`, effect: { changed: false } }
        }
        case 'set_value':
        case 'type': {
          const text = String(action.kind === 'set_value' ? action.args?.value ?? '' : action.args?.text ?? '')
          const where = m ?? state.focus
          // set_value 是“设成这个状态”（contract）：已经是了就不动手
          const already = (what) => { state.actions--; return { effect: { changed: false, already: true, summary: `${what}，不用改` } } }
          if (action.kind === 'set_value' && m?.act === 'check') {
            const want = /^(on|true|1|yes|checked|勾选|勾上|选中|是|开)$/i.test(text.trim()) ? true : /^(off|false|0|no|unchecked|取消|不选|否|关)$/i.test(text.trim()) ? false : null
            if (want === null) return reject('INVALID_ACTION', `勾选框只能设成 on 或 off，不是“${text}”`)
            if (m.row.checked === want) return already(`${m.row.name} 本来就${want ? '勾着' : '没勾'}`)
            m.row.checked = want
            return changed(`${m.row.name} ${want ? '已勾选' : '取消了勾选'}`)
          }
          if (action.kind === 'set_value' && m?.act === 'menu') {
            const options = ['全部', ...STATUSES]
            const pick = options.find((o) => o === text.trim())
            if (!pick) return reject('TARGET_GONE', `“状态筛选”里没有“${text}”，只有：${options.join('、')}`)
            state.menu = false
            if (state.filter === pick) return already(`状态筛选本来就是“${pick}”`)
            state.filter = pick
            return changed(`状态筛选变成“${pick}”，列表换了`)
          }
          if (!where || (where.act !== 'amount' && where.act !== 'search')) return reject('INVALID_ACTION', '这里不能输入文字：先点一个输入框，或者把目标写成输入框')
          if (action.kind === 'set_value' && (where.act === 'search' ? state.search : where.row.amount) === text) return already(`“${where.act === 'search' ? '搜索' : `${where.row.name} 的金额`}”本来就是 ${text}`)
          if (where.act === 'search') { state.search = action.kind === 'type' ? state.search + text : text; return changed(`搜索框的内容是“${state.search}”`) }
          // 输入（type）是接在原来内容后面的，和真的输入框一样；set_value 才是整个换掉
          where.row.amount = action.kind === 'type' ? `${where.row.amount}${text}` : text
          return changed(`${where.row.name} 的金额变成了 ${where.row.amount}`)
        }
        case 'key': {
          const key = String(action.args?.key ?? '').toLowerCase()
          const mods = (action.args?.modifiers ?? []).map((x) => String(x).toLowerCase())
          // 全选之后再输入 = 替换：在焦点输入框上按 cmd+a 就把内容清空，等接下来的输入
          if (key === 'a' && mods.some((x) => x === 'cmd' || x === 'command' || x === 'meta') && state.focus?.act === 'amount') { state.focus.row.amount = ''; return changed('选中了输入框里的全部内容') }
          if ((key === 'delete' || key === 'backspace') && state.focus?.act === 'amount') { state.focus.row.amount = state.focus.row.amount.slice(0, -1); return changed('删掉了一个字') }
          return { effect: { changed: false, unconfirmed: true } }
        }
        case 'scroll':
          state.scrollY += Math.sign(Number(action.args?.dy) || 0)
          return changed('列表滚动了')
        case 'wait':
        case 'hover':
          return { effect: { changed: false, unconfirmed: true } }
        default:
          return reject('INVALID_ACTION', `这个假应用不支持 ${action.kind}`)
      }
    },
  })
  driver.elements = build().map((e) => ({ ...e }))
  driver.texts = texts
  save()
  return driver
}
