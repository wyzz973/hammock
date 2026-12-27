/**
 * 不碰桌面的假应用：一张家务分工表。考没见过的界面用的（unseen5.mjs），这一个不许拿来调。
 * 和另外几个应用不同的地方正是要测的：
 *   - 一行里有四样能动的：谁来（下拉菜单）、“推一天”、“催一下”、干完了（勾选框）。下拉菜单和勾选框都没有标题，管的是哪样活儿，要看同一行写着什么；
 *   - 列的顺序和别处反着：用时在最前面，勾选框在最后面；
 *   - 日期填不了，只能一天一天往后推，没有往前挪的办法；周日的再推一天就归了下周，从这一页上消失；
 *   - 下周的活儿在另一个标签页里，切过去才看得见；
 *   - 催过的再点一下，就是又催了一遍；还没定人的催不了，得先派给谁；
 *   - 要添一样，先写再点“加一样”，表里才多出那一行，人再另外派。
 *
 *   HAMMOCK_DRIVER=fake HAMMOCK_FAKE_DRIVER_MODULE=bench/e2e/apps/chores.mjs node host/server.mjs
 *
 *   createDriver({ statePath, actionDelayMs })
 *   driver.peek()   现在的状态：{ tab, who, day, done, nudges, added, remind, draft, mistakes, actions }
 *
 * 环境变量 HAMMOCK_FAKE_APP_STATE、HAMMOCK_FAKE_APP_DELAY 和 expense.mjs 一样。活儿和日子都是编的。
 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchDescribe } from '../../../host/actions/targets.mjs'
import { FakeDriver, delay, writeSolidPng } from '../../../host/actions/testing/fakes.mjs'
import { SAME } from './expense.mjs'

/** 要干的、用时（分钟）、谁来、哪天（3 月几号：9 号周一，16 号起算下周）。端到端脚本用它算“最费时间的”是哪一样。 */
export const CHORES = [
  ['倒垃圾', 5, '小宇', 9], ['交电费', 10, '爸爸', 9], ['洗碗', 25, '爸爸', 10], ['洗衣服', 50, '妈妈', 11], ['拖地', 35, '我', 12], ['刷马桶', 15, '我', 12], ['浇花', 10, '小宇', 13],
  ['买菜', 40, '妈妈', 13], ['遛狗', 30, '没定', 14], ['擦窗户', 65, '小宇', 14], ['换床单', 20, '没定', 14], ['洗车', 75, '爸爸', 15], ['理书架', 45, '没定', 15],
  ['晒被子', 20, '没定', 16], ['修水龙头', 40, '没定', 17], ['擦油烟机', 70, '我', 18], ['洗纱窗', 35, '爸爸', 21], ['给猫洗澡', 30, '我', 21], ['大扫除', 120, '爸爸', 22],
].map(([name, minutes, who, day]) => ({ name, minutes, who, day }))
/** 一开始就勾着的、已经催过的。 */
export const DONE = ['交电费'], NUDGED = ['倒垃圾']
const PEOPLE = ['我', '妈妈', '爸爸', '小宇', '没定']
const REMIND = ['不提醒', '早上八点', '中午十二点', '晚上七点']
const TABS = { 这周: '3/9 – 3/15', 下周: '3/16 – 3/22' }
export const dayText = (day) => `${day > 31 ? `4/${day - 31}` : `3/${day}`} 周${'一二三四五六日'[(day - 9) % 7]}`

export function createDriver({
  statePath = process.env.HAMMOCK_FAKE_APP_STATE || null,
  actionDelayMs = Number(process.env.HAMMOCK_FAKE_APP_DELAY || 150),
} = {}) {
  const rows = CHORES.map((c) => ({ ...c, done: DONE.includes(c.name) }))
  /** menu：弹开着哪个下拉菜单，'remind' 或者那一行；nudges：每催一遍记一条 */
  const state = { tab: '这周', menu: null, remind: '早上八点', draft: '', focus: null, toast: null, nudges: [...NUDGED], added: [], mistakes: [], actions: 0 }
  let meaning = new Map()
  let texts = []
  const listed = () => rows.filter((r) => (r.day < 16 ? '这周' : '下周') === state.tab)

  function build() {
    const els = []
    meaning = new Map()
    texts = []
    const word = (text, x, y, w = 70) => texts.push({ text, bounds: [x, y + 4, w, 16], role: 'AXStaticText' })
    const add = (role, label, { act = 'none', row = null, pick = null, value = null, checked, options, x = 30, y = 0, w = 70, h = 24, actions = ['AXPress'] } = {}) => {
      const id = String(els.length + 1)
      els.push({ id, role, label, value, bounds: [x, y, w, h], actions, enabled: true, ...(checked === undefined ? {} : { checked }), ...(options ? { options } : {}), [SAME]: `${act} ${row?.name ?? ''} ${pick ?? label ?? ''}` })
      meaning.set(id, { act, row, pick })
    }
    Object.keys(TABS).forEach((t, i) => add('AXRadioButton', t, { act: 'tab', pick: t, value: t === state.tab ? '1' : '0', x: 30 + i * 70, y: 14, w: 60 }))
    word(TABS[state.tab], 190, 14, 120)
    add('AXButton', '打印', { x: 640, y: 14 }); add('AXButton', '重新抽签', { act: 'shuffle', x: 730, y: 14, w: 90 })
    word('各要花多久', 30, 58, 80)
    PEOPLE.forEach((p, i) => { word(p, 130 + i * 140, 58, 34); word(`${listed().filter((r) => r.who === p).reduce((sum, r) => sum + r.minutes, 0)} 分钟`, 168 + i * 140, 58, 70) })

    for (const [text, x] of [['用时', 30], ['要干的', 110], ['谁来', 240], ['哪天', 350], ['干完了', 634]]) word(text, x, 100)
    listed().forEach((row, i) => {
      const y = 130 + i * 36
      word(`${row.minutes} 分钟`, 30, y); word(row.name, 110, y, 110)
      add('AXPopUpButton', null, { act: 'who', row, value: row.who, options: PEOPLE, x: 240, y, w: 90 })
      word(dayText(row.day), 350, y, 80)
      add('AXButton', '推一天', { act: 'later', row, x: 450, y }); add('AXButton', state.nudges.includes(row.name) ? '催过了' : '催一下', { act: 'nudge', row, pick: 'nudge', x: 535, y })
      add('AXCheckBox', null, { act: 'done', row, checked: row.done, x: 645, y, w: 20 })
    })

    add('AXTextField', '还有什么要干的', { act: 'draft', value: state.draft, x: 30, y: 664, w: 260, actions: ['AXConfirm'] }); add('AXButton', '加一样', { act: 'add', x: 300, y: 664 })
    add('AXPopUpButton', '每天几点提醒', { act: 'remind', value: state.remind, options: REMIND, x: 640, y: 664, w: 130 })
    if (state.menu) {
      const remind = state.menu === 'remind', row = remind ? null : state.menu, top = remind ? 560 : 154 + listed().indexOf(row) * 36
      ;(remind ? REMIND : PEOPLE).forEach((p, i) => add('AXMenuItem', p, { act: 'pick', row, pick: p, x: remind ? 640 : 240, y: top + i * 22, w: 100, h: 22 }))
    }
    if (state.toast) word(state.toast, 400, 696, 240)
    return els
  }

  const peek = () => ({
    tab: state.tab,
    who: Object.fromEntries(rows.map((r) => [r.name, r.who])),
    day: Object.fromEntries(rows.map((r) => [r.name, dayText(r.day)])),
    done: rows.filter((r) => r.done).map((r) => r.name),
    nudges: [...state.nudges], added: [...state.added], remind: state.remind, draft: state.draft,
    mistakes: [...state.mistakes], actions: state.actions,
  })
  const save = () => { if (statePath) { try { writeFileSync(statePath, JSON.stringify(peek(), null, 2)) } catch {} } }

  const driver = new FakeDriver({
    appName: '家务分工',
    target: { appHandle: 'h_chores', appName: '家务分工', bundleId: 'test.fixture.chores', windowId: '701', title: '家务分工' },
    windowSize: { width: 860, height: 730 },
    image: { path: writeSolidPng(join(tmpdir(), `hammock-chores-${process.pid}.png`), 860, 730), width: 860, height: 730, mime: 'image/png' },
    elements: [],
    onPerform: async (action, view, { driver: d, signal }) => {
      await delay(actionDelayMs, signal)
      state.actions++
      const changed = (summary) => {
        d.elements = build().map((e) => ({ ...e }))
        d.texts = texts
        save()
        d.emitScreen({ change: 'changed', windowId: '701' })
        setTimeout(() => d.emitScreen({ change: 'stable', windowId: '701', since: Date.now() }), 40)
        return { effect: { changed: true, summary } }
      }
      const toast = (text) => { state.toast = text; return changed(`出现了“${text}”`) }
      const already = (what) => { state.actions--; return { effect: { changed: false, already: true, summary: `${what}，不用改` } } }
      const reject = (reason, detail) => ({ status: 'rejected', reason, detail, route: undefined, effect: undefined })

      let el = null
      if (action.target?.element != null) el = view.elements.find((e) => e.id === String(action.target.element)) ?? null
      else if (typeof action.target?.describe === 'string') {
        const found = matchDescribe(view, action.target.describe, action)
        if (!found) return reject('TARGET_GONE', `找不到符合“${action.target.describe}”的元素`)
        if (!found.element) return reject('TARGET_AMBIGUOUS', `“${action.target.describe}”对应多个元素：${found.candidates.slice(0, 5).map((c) => `${c.id} ${c.label ?? c.value}`).join('；')}。请改用元素编号`)
        el = found.element
      }
      // 界面可能已经变了，编号不可靠：说的是同一样活儿的同一个控件，才算还在
      const current = el ? d.elements.find((e) => e.role === el.role && e[SAME] === el[SAME]) : null
      const m = current ? meaning.get(current.id) : null
      if (el && !m) return reject('TARGET_GONE', `“${el.label ?? el.value ?? el.role}”已经不在界面上了`)

      const assign = (row, who) => { row.who = who; state.menu = null; return changed(`“${row.name}”派给了${who === '没定' ? '……还没定' : who}`) }
      const remindAt = (when) => { state.remind = when; state.menu = null; return changed(`每天的提醒改成“${when}”`) }
      const tick = (row, on) => { row.done = on; return changed(`“${row.name}”${on ? '勾上了' : '的勾去掉了'}`) }
      const append = () => {
        const name = state.draft.trim()
        if (!name) return toast('先写要干什么')
        if (rows.some((r) => r.name === name)) return toast(`“${name}”已经有了`)
        rows.push({ name, minutes: 15, who: '没定', day: state.tab === '这周' ? 15 : 22, done: false })
        state.added.push(name); state.draft = ''
        return changed(`表里多了一样“${name}”，还没定谁来`)
      }
      if (action.kind === 'click' && !['who', 'remind', 'pick'].includes(m?.act)) state.menu = null

      switch (action.kind) {
        case 'click': {
          if (!m) return reject('TARGET_GONE', 'click 需要一个目标')
          const { act, row, pick } = m
          switch (act) {
            case 'tab': state.tab = pick; return changed(`切到了“${pick}”`)
            case 'who': case 'remind': {
              const menu = act === 'who' ? row : 'remind'
              state.menu = state.menu === menu ? null : menu
              return changed(state.menu ? `弹出了菜单：${(act === 'who' ? PEOPLE : REMIND).join('、')}` : '菜单收起了')
            }
            case 'pick': return row ? assign(row, pick) : remindAt(pick)
            case 'later': row.day += 1; return changed(`“${row.name}”改到了${row.day === 16 ? '下周，' : ' '}${dayText(row.day)}`)
            case 'nudge':
              if (row.who === '没定') return toast(`“${row.name}”还没定人，没法催`)
              state.nudges.push(row.name)
              return toast(`催了一下${row.who}：${row.name}`)
            case 'done': return tick(row, !row.done)
            case 'draft': state.focus = 'draft'; save(); return { effect: { changed: true, summary: '输入框获得了焦点' } }
            case 'add': return append()
            case 'shuffle': state.mistakes.push('点了重新抽签'); return toast('今晚八点重新抽签')
            default: return { status: 'failed', reason: 'NO_EFFECT', detail: `点了“${el.label}”，画面没有变化`, effect: { changed: false } }
          }
        }
        case 'set_value':
        case 'type': {
          const text = String(action.kind === 'set_value' ? action.args?.value ?? '' : action.args?.text ?? '')
          if (action.kind === 'set_value' && m?.act === 'done') {
            const want = /^(?:on|true|1|yes|勾上|勾选|选中)$/i.test(text.trim()) ? true : /^(?:off|false|0|no|取消|去掉)$/i.test(text.trim()) ? false : null
            if (want === null) return reject('INVALID_ACTION', `勾选框只能设成 on 或 off，不是“${text}”`)
            return m.row.done === want ? already(`“${m.row.name}”本来就${want ? '勾着' : '没勾'}`) : tick(m.row, want)
          }
          if (action.kind === 'set_value' && (m?.act === 'who' || m?.act === 'remind')) {
            const options = m.act === 'who' ? PEOPLE : REMIND, now = m.act === 'who' ? m.row.who : state.remind
            if (!options.includes(text.trim())) return reject('TARGET_GONE', `这个菜单里没有“${text}”，只有：${options.join('、')}`)
            state.menu = null
            if (now === text.trim()) return already(`本来就是“${now}”`)
            return m.act === 'who' ? assign(m.row, text.trim()) : remindAt(text.trim())
          }
          if (m ? m.act !== 'draft' : state.focus !== 'draft') return reject('INVALID_ACTION', '这里不能输入文字：先点输入框，或者把目标写成输入框')
          if (action.kind === 'set_value' && state.draft === text) return already('输入框里本来就是这几个字')
          state.draft = action.kind === 'type' ? state.draft + text : text
          state.focus = 'draft'
          return changed(`输入框里是“${state.draft}”`)
        }
        case 'key':
          if (/^(?:return|enter)$/i.test(action.args?.key ?? '') && state.focus === 'draft') return append()
          return { effect: { changed: false, unconfirmed: true } }
        case 'scroll': return changed('列表滚动了')
        case 'wait': case 'hover': return { effect: { changed: false, unconfirmed: true } }
        default: return reject('INVALID_ACTION', `这个假应用不支持 ${action.kind}`)
      }
    },
  })
  driver.elements = build().map((e) => ({ ...e }))
  driver.texts = texts
  driver.peek = peek
  save()
  return driver
}
