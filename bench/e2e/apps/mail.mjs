/**
 * 不碰桌面的假应用：一个邮件应用（列表、阅读、写信）。和报销那张表（expense.mjs）的不同之处正是要测的：
 *   - 要用的输入框开头不在界面上：点了回复、转发、新邮件，写信的那几栏才出现；
 *   - 工具栏上的按钮作用在“打开着的那封”上，先打开哪封有讲究；
 *   - 最后一步是发送，撤不回来：要等整句说完，还要弹确认卡。
 *
 * 环境变量 HAMMOCK_FAKE_APP_STATE、HAMMOCK_FAKE_APP_DELAY 和 expense.mjs 一样。人名和邮件都是编的。
 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchDescribe } from '../../../host/actions/targets.mjs'
import { FakeDriver, delay, writeSolidPng } from '../../../host/actions/testing/fakes.mjs'

const MAILS = [
  ['王五', 'Q4 评审材料', '各位好，Q4 评审的终稿见附件。预算部分在第三页。'],
  ['陈晨', '周会改到哪天合适', '这周三有客户来访，周会想改期，你哪天方便？'],
  ['设计组', '新版图标评审意见', '汇总了三轮意见，主要集中在圆角和配色两处。'],
  ['赵敏', '差旅报销单已通过', '11 月的差旅报销已审核通过，预计三个工作日到账。'],
  ['人事部', '年终述职安排', '述职时间为 1 月 6 日至 8 日，请提前准备材料。'],
  ['李雷', '仓库权限申请', '麻烦把测试仓库的写权限开给我，谢谢。'],
  ['韩梅', '合同扫描件', '盖章后的合同扫描件见附件，请查收。'],
  ['行政部', '元旦放假通知', '1 月 1 日至 3 日放假，4 日正常上班。'],
  ['孙倩', '客户回访记录', '本周回访了六家，记录在表格里。'],
  ['周凯', '发布窗口调整', '发布窗口改到周二晚上十点。'],
]
const BOXES = ['收件箱', '已标记', '草稿', '已发送', '归档']

export function createDriver({
  statePath = process.env.HAMMOCK_FAKE_APP_STATE || null,
  actionDelayMs = Number(process.env.HAMMOCK_FAKE_APP_DELAY || 150),
} = {}) {
  const mails = MAILS.map(([from, subject, body]) => ({ from, subject, body, archived: false, unread: false }))
  const state = { open: null, compose: null, sent: [], drafts: [], mistakes: [], focus: null, search: '', toast: null, actions: 0 }
  let meaning = new Map()

  function build() {
    const els = []
    meaning = new Map()
    const add = (role, label, { value = null, act = 'none', mail = null, field = null, x = 20, y = 0, w = 120, h = 26, actions = ['AXPress'], enabled = true } = {}) => {
      const id = String(els.length + 1)
      els.push({ id, role, label, value, bounds: [x, y, w, h], actions, enabled })
      meaning.set(id, { act, mail, field })
    }
    const tools = [['新邮件', 'new'], ['回复', 'reply'], ['转发', 'forward'], ['归档', 'archive'], ['标为未读', 'unread'], ['删除', 'delete']]
    tools.forEach(([label, act], i) => add('AXButton', label, { act, x: 200 + i * 90, w: 80, enabled: act === 'new' || state.open != null }))
    add('AXTextField', '搜索', { value: state.search, act: 'field', field: 'search', x: 760, w: 160, actions: ['AXConfirm'] })
    BOXES.forEach((b, i) => add('AXRow', b, { act: 'box', x: 10, y: 60 + i * 30, w: 160, actions: [] }))
    let y = 60
    for (const m of mails) {
      if (m.archived) continue
      add('AXRow', `${m.from}：${m.subject}${m.unread ? '（未读）' : ''}`, { act: 'mail', mail: m, x: 190, y, w: 280, h: 52, actions: [] })
      y += 56
    }
    if (state.compose) {
      const c = state.compose
      const title = { new: '新邮件', reply: '回复', forward: '转发' }[c.kind]
      add('AXStaticText', null, { value: `${title}：${c.subject}`, x: 490, y: 60, w: 400, actions: [] })
      add('AXTextField', '收件人', { value: c.to, act: 'field', field: 'to', x: 490, y: 96, w: 400, actions: ['AXConfirm'] })
      add('AXTextField', '抄送', { value: c.cc, act: 'field', field: 'cc', x: 490, y: 126, w: 400, actions: ['AXConfirm'] })
      add('AXTextField', '主题', { value: c.subject, act: 'field', field: 'subject', x: 490, y: 156, w: 400, actions: ['AXConfirm'] })
      add('AXTextArea', '正文', { value: c.body, act: 'field', field: 'body', x: 490, y: 190, w: 400, h: 240, actions: [] })
      add('AXButton', '发送', { act: 'send', x: 810, y: 440, w: 80 }); add('AXButton', '存为草稿', { act: 'draft', x: 700, y: 440, w: 100 }); add('AXButton', '关闭', { act: 'close', x: 490, y: 440, w: 80 })
    } else if (state.open) {
      add('AXStaticText', null, { value: state.open.subject, x: 490, y: 60, w: 400, actions: [] })
      add('AXStaticText', null, { value: `发件人：${state.open.from}`, x: 490, y: 90, w: 400, actions: [] })
      add('AXStaticText', null, { value: state.open.body, x: 490, y: 120, w: 400, h: 120, actions: [] })
    }
    if (state.toast) add('AXStaticText', null, { value: state.toast, x: 490, y: 640, w: 300, actions: [] })
    return els
  }

  const snapshot = () => ({
    open: state.open?.subject ?? null,
    compose: state.compose ? { ...state.compose } : null,
    sent: state.sent.map((s) => ({ ...s })),
    drafts: state.drafts.map((s) => ({ ...s })),
    archived: mails.filter((m) => m.archived).map((m) => m.subject),
    unread: mails.filter((m) => m.unread).map((m) => m.subject),
    search: state.search,
    mistakes: [...state.mistakes],
    actions: state.actions,
  })
  const save = () => { if (statePath) { try { writeFileSync(statePath, JSON.stringify(snapshot(), null, 2)) } catch {} } }

  const driver = new FakeDriver({
    appName: '邮件',
    target: { appHandle: 'h_mail', appName: '邮件', bundleId: 'test.fixture.mail', windowId: '301', title: '收件箱 — 邮件' },
    windowSize: { width: 940, height: 680 },
    image: { path: writeSolidPng(join(tmpdir(), `hammock-mail-${process.pid}.png`), 940, 680), width: 940, height: 680, mime: 'image/png' },
    elements: [],
    onPerform: async (action, view, { driver: d, signal }) => {
      await delay(actionDelayMs, signal)
      state.actions++
      const changed = (summary) => {
        d.elements = build().map((e) => ({ ...e }))
        save()
        d.emitScreen({ change: 'changed', windowId: '301' })
        setTimeout(() => d.emitScreen({ change: 'stable', windowId: '301', since: Date.now() }), 40)
        return { effect: { changed: true, summary } }
      }
      const reject = (reason, detail) => ({ status: 'rejected', reason, detail, route: undefined, effect: undefined })
      let el = null
      if (action.target?.element != null) el = view.elements.find((e) => e.id === String(action.target.element)) ?? null
      else if (typeof action.target?.describe === 'string') {
        const found = matchDescribe(view, action.target.describe, action)
        if (!found) return reject('TARGET_GONE', `找不到符合“${action.target.describe}”的元素`)
        if (!found.element) return reject('TARGET_AMBIGUOUS', `“${action.target.describe}”对应多个元素：${found.candidates.slice(0, 5).map((c) => `${c.id} ${c.label ?? c.value}`).join('；')}。请改用元素编号`)
        el = found.element
      }
      const current = el ? d.elements.find((e) => e.role === el.role && (e.label === el.label) && (e.label != null || e.value === el.value)) : null
      const m = current ? meaning.get(current.id) : null
      if (el && !m) return reject('TARGET_GONE', `“${el.label ?? el.value}”已经不在界面上了`)
      if (current && current.enabled === false) return reject('NOT_ALLOWED', `“${el.label}”现在是灰的，按不了：先打开一封邮件`)
      const NAMES = { to: '收件人', cc: '抄送', subject: '主题', body: '正文', search: '搜索' }
      const get = (f) => (f === 'search' ? state.search : state.compose?.[f] ?? '')
      const put = (f, v) => { if (f === 'search') state.search = v; else if (state.compose) state.compose[f] = v }

      switch (action.kind) {
        case 'click': {
          if (!m) return reject('TARGET_GONE', 'click 需要一个目标')
          switch (m.act) {
            case 'mail': state.open = m.mail; state.compose = null; state.focus = null; m.mail.unread = false; return changed(`打开了 ${m.mail.from} 的“${m.mail.subject}”`)
            case 'new': state.compose = { kind: 'new', to: '', cc: '', subject: '', body: '', source: null }; state.focus = 'to'; return changed('打开了写信的窗口')
            case 'reply': state.compose = { kind: 'reply', to: state.open.from, cc: '', subject: `回复：${state.open.subject}`, body: '', source: state.open.subject }; state.focus = 'body'; return changed(`正在回复 ${state.open.from}`) // 光标和真的邮件软件一样，就在正文里
            case 'forward': state.compose = { kind: 'forward', to: '', cc: '', subject: `转发：${state.open.subject}`, body: '', source: state.open.subject }; state.focus = 'to'; return changed('打开了转发的窗口')
            case 'archive': { const x = state.open; x.archived = true; state.open = null; state.compose = null; state.toast = `已归档“${x.subject}”`; return changed(`出现了“${state.toast}”`) }
            case 'unread': { const x = state.open; x.unread = true; state.toast = `已标为未读“${x.subject}”`; return changed(`出现了“${state.toast}”`) }
            case 'delete': state.mistakes.push(`删除了“${state.open.subject}”`); state.open.archived = true; state.open = null; return changed('邮件进了废纸篓')
            case 'send': {
              const c = state.compose
              if (!c.to.trim()) { state.toast = '还没有收件人'; return changed('出现了“还没有收件人”') }
              state.sent.push({ ...c }); state.compose = null; state.toast = '邮件已发送'
              return changed('出现了“邮件已发送”')
            }
            case 'draft': state.drafts.push({ ...state.compose }); state.compose = null; state.toast = '已存为草稿'; return changed('出现了“已存为草稿”')
            case 'close': state.compose = null; return changed('写信的窗口关上了')
            case 'field': state.focus = m.field; save(); return { effect: { changed: true, summary: `“${NAMES[m.field]}”获得了焦点` } }
            default: return { status: 'failed', reason: 'NO_EFFECT', detail: `点了“${el.label ?? el.value}”，画面没有变化`, effect: { changed: false } }
          }
        }
        case 'set_value':
        case 'type': {
          const text = String(action.kind === 'set_value' ? action.args?.value ?? '' : action.args?.text ?? '')
          const field = m ? (m.act === 'field' ? m.field : null) : state.focus
          if (!field || (field !== 'search' && !state.compose)) return reject('NOT_ALLOWED', '这里不能输入文字：先点一个输入框，或者把目标写成输入框')
          if (action.kind === 'set_value' && get(field) === text) { state.actions--; return { effect: { changed: false, already: true, summary: `“${NAMES[field]}”本来就是这个内容，不用改` } } }
          put(field, action.kind === 'type' ? get(field) + text : text)
          state.focus = field
          return changed(`${NAMES[field]}的内容是“${get(field)}”`)
        }
        case 'key': {
          const key = String(action.args?.key ?? '').toLowerCase()
          const order = ['to', 'cc', 'subject', 'body']
          if (key === 'tab' && order.includes(state.focus)) { state.focus = order[(order.indexOf(state.focus) + 1) % order.length]; save(); return { effect: { changed: true, summary: `焦点到了“${NAMES[state.focus]}”` } } }
          return { effect: { changed: false, unconfirmed: true } }
        }
        case 'scroll': return changed('列表滚动了')
        case 'wait': case 'hover': return { effect: { changed: false, unconfirmed: true } }
        default: return reject('NOT_ALLOWED', `这个假应用不支持 ${action.kind}`)
      }
    },
  })
  driver.elements = build().map((e) => ({ ...e }))
  driver.peek = snapshot
  save()
  return driver
}
