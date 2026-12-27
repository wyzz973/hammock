/**
 * 不碰桌面的假应用：修理铺的活儿板。考没见过的界面用的（unseen7.mjs），这一个不许拿来调。
 * 和另外几个应用不同的地方正是要测的：
 *   - 按列分：一列是一个进度，一张单子到哪一步了只看它在哪一列底下，卡片上不写；同一条线上并排的几张卡片互不相干；
 *   - 两级菜单：卡片右上角的“⋯”点开是一列菜单，“移到 ›”“交给 ›”点了还有第二级；
 *   - 点卡片的名字，右边拉出这张单子的详情：进度、谁修、报价、哪天取、要做的几样、备注；
 *   - “收一件”是分三步的小窗，开着的时候后面的板子点不着；
 *   - “取走了”那一列平时折着，展开要等一会儿才出来；
 *   - 同样的东西有两件，同一个人的也有两件，要对着主人和东西一起看；
 *   - 没修好的通知不了；“日报”“打印小票”点了没反应；“全部通知”会把通知过的也再吵一遍。
 *
 *   HAMMOCK_DRIVER=fake HAMMOCK_FAKE_DRIVER_MODULE=bench/e2e/apps/nine.mjs node host/server.mjs
 *
 *   createDriver({ statePath, actionDelayMs, loadMs })
 *   driver.peek()   现在的状态：{ open, unfolded, filter, sheet, tickets, voided, mistakes, actions }
 *
 * 环境变量 HAMMOCK_FAKE_APP_STATE、HAMMOCK_FAKE_APP_DELAY、HAMMOCK_FAKE_APP_LOAD 和 music.mjs 一样。
 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchDescribe } from '../../../host/actions/targets.mjs'
import { FakeDriver, delay, writeSolidPng } from '../../../host/actions/testing/fakes.mjs'
import { SAME } from './expense.mjs'

export const STAGES = ['刚收的', '等零件', '在修', '修好了', '取走了']
export const HANDS = ['还没定', '我', '阿诚', '梁师傅']
/** 今天是周四。 */
export const DAYS = ['今天', '明天', '周六', '周日', '下周一', '下周二', '下周三', '没说定']
const ticket = (stage, owner, item, fault, price, due, hand, more = {}) => ({ key: `${owner}的${item}`, stage, owner, item, fault, price, due, hand, urgent: false, told: 0, todo: {}, note: '', ...more })
/** 一开始板子上有什么。key 是“谁的什么”，挪了、改了都不变；told 是通知过几次；todo 是要做的几样，做没做完。考题用它算“别的都没动”。 */
export const TICKETS = [
  ticket('刚收的', '小贺', '雨伞', '断了一根伞骨', 15, '周六', '还没定', { todo: { 接伞骨: false } }),
  ticket('刚收的', '许老师', '台灯', '一碰就闪', 40, '下周一', '还没定', { todo: { 换开关: false }, note: '灯罩是玻璃的，当心' }),
  ticket('刚收的', '邱叔', '皮箱', '掉了个轮子', 62, '下周二', '还没定', { todo: { 配轮子: false, 上油: false } }),
  ticket('刚收的', '唐奶奶', '手表', '一天慢十分钟', null, '没说定', '还没定', { todo: { 洗油: false } }),
  ticket('等零件', '唐奶奶', '收音机', '没声音', 55, '周日', '阿诚', { todo: { 换喇叭: false } }),
  ticket('等零件', '何姐', '相机', '快门卡住了', 265, '下周三', '梁师傅', { todo: { 换快门: false, 清灰: true } }),
  ticket('等零件', '邱叔', '电风扇', '不摇头', 70, '下周一', '阿诚', { todo: { 换齿轮: false } }),
  ticket('在修', '小贺', '吉他', '琴颈弯了', 180, '明天', '我', { todo: { 调琴颈: true, 换弦: true }, note: '琴套在柜顶上' }),
  ticket('在修', '何姐', '缝纫机', '老跳针', 90, '周六', '梁师傅', { todo: { 换针板: true } }),
  ticket('在修', '许老师', '手表', '表蒙碎了', 120, '今天', '梁师傅', { todo: { 换表蒙: true, 换电池: false } }),
  ticket('在修', '小武', '自行车', '刹车不灵', 35, '明天', '阿诚', { todo: { 换刹车线: false, 链条上油: false } }),
  ticket('修好了', '方姨', '皮鞋', '开胶了', 25, '今天', '我', { told: 1 }),
  ticket('修好了', '小武', '电饭锅', '煮不熟', 45, '周六', '阿诚'),
  ticket('修好了', '老蔡', '口琴', '两个音不响', 30, '周日', '梁师傅'),
  ticket('取走了', '老蔡', '收音机', '调不了台', 48, '上周六', '梁师傅', { told: 1 }),
  ticket('取走了', '方姨', '闹钟', '不响铃', 20, '上周日', '我', { told: 1 }),
  ticket('取走了', '小武', '滑板', '轮子松了', 18, '本周一', '阿诚', { told: 2 }),
]
/** 状态文件里一张单子记哪些。 */
export const facts = ({ key, ...rest }) => structuredClone(rest)
/** 报价那一栏里的字是多少钱：空着是没报价（null），不是钱数的是 undefined。 */
const money = (text) => (text === '' ? null : /^¥?\d+(?:\.\d+)?[元块]?$/.test(text) ? Number(text.replace(/[¥元块]/g, '')) : undefined)

export function createDriver({
  statePath = process.env.HAMMOCK_FAKE_APP_STATE || null,
  actionDelayMs = Number(process.env.HAMMOCK_FAKE_APP_DELAY || 150),
  loadMs = Number(process.env.HAMMOCK_FAKE_APP_LOAD || 600),
} = {}) {
  let tickets = TICKETS.map((t) => structuredClone(t))
  /**
   * open：右边拉出来的是哪张单子；menu：哪张卡片的“⋯”点开着 { on, sub }，sub 是第二级；pop：哪个下拉菜单弹着 { on, field }；
   * sheet：正在收的那一件，分三步填；focus：光标在哪一栏 { on, field }
   */
  const state = { key: '', filter: '所有人', open: null, unfolded: false, loading: false, menu: null, pop: null, sheet: null, focus: null, selected: false, toast: null, voided: [], mistakes: [], actions: 0 }
  let meaning = new Map()
  let texts = []

  function build() {
    const els = []
    let drop = null
    meaning = new Map()
    texts = []
    const word = (text, x, y, w = 80) => texts.push({ text, bounds: [x, y + 4, w, 16], role: 'AXStaticText' })
    const add = (role, label, { act = 'none', on = null, field = null, pick = null, value = null, checked, options, enabled = true, x, y, w = 70, h = 24, actions = ['AXPress'] }) => {
      const id = String(els.length + 1)
      els.push({ id, role, label, value, bounds: [x, y, w, h], actions, enabled, ...(checked === undefined ? {} : { checked }), ...(options ? { options } : {}), [SAME]: [act, on?.key, field, pick, label].join(' ') })
      meaning.set(id, { act, on, field, pick })
    }
    const popup = (label, on, field, options, x, y) => {
      add('AXPopUpButton', label, { act: 'pop', on, field, value: on[field], options, x, y, w: 120 })
      if (state.pop?.on === on && state.pop.field === field) drop = { on, field, options, x, y: y + 24 }
    }
    const typed = (label, on, field, x, y, { role = 'AXTextField', w = 120, h = 24 } = {}) => add(role, label, { act: 'text', on, field, value: String(on[field] ?? ''), x, y, w, h, actions: ['AXConfirm'] })
    const menuItems = (on, field, options, x, y, busy) => options.forEach((o, i) => add('AXMenuItem', o, { act: 'pick', on, field, pick: o, enabled: !busy || on[field] !== o, x, y: y + i * 24, w: 118 }))

    if (state.sheet) { // 小窗开着，后面的板子点不着
      const s = state.sheet
      word('收一件', 480, 200); word(`第 ${s.step} 步，共 3 步`, 580, 200, 110)
      const line = (label, y, put) => { word(label, 480, y); put(580, y) }
      if (s.step === 1) { line('什么东西', 250, (x, y) => typed('什么东西', s, 'item', x, y, { w: 240 })); line('哪儿坏了', 290, (x, y) => typed('哪儿坏了', s, 'fault', x, y, { w: 240 })) }
      if (s.step === 2) line('谁的', 250, (x, y) => typed('谁的', s, 'owner', x, y, { w: 240 }))
      if (s.step === 3) { line('报价', 250, (x, y) => typed('报价', s, 'price', x, y)); line('哪天取', 290, (x, y) => popup('哪天取', s, 'due', DAYS, x, y)); line('谁修', 330, (x, y) => popup('谁修', s, 'hand', HANDS, x, y)) }
      add('AXButton', '取消', { act: 'cancel', x: 480, y: 560 })
      if (s.step > 1) add('AXButton', '上一步', { act: 'step', pick: -1, x: 660, y: 560 })
      add('AXButton', s.step < 3 ? '下一步' : '收下', { act: 'step', pick: 1, enabled: Boolean([s.item, s.owner, '好'][s.step - 1].trim()), x: 750, y: 560 })
      if (drop) menuItems(drop.on, drop.field, drop.options, drop.x, drop.y)
      return els
    }

    word('今天 周四', 20, 14); add('AXButton', '收一件', { act: 'new', x: 130, y: 14 })
    word('只看', 250, 14, 36); popup('只看谁的', state, 'filter', ['所有人', ...HANDS], 290, 14)
    add('AXButton', '全部通知', { act: 'tellAll', x: 890, y: 14, w: 80 }); add('AXButton', '日报', { x: 990, y: 14 })

    let at = null
    STAGES.forEach((stage, i) => {
      const x = 20 + i * 214, here = tickets.filter((t) => t.stage === stage && ['所有人', t.hand].includes(state.filter)), folds = stage === '取走了'
      word(stage, x, 60, 50); word(`${here.length} 件`, x + 64, 60, 40)
      if (folds) add('AXButton', state.unfolded ? '收起' : '展开', { act: 'fold', pick: 'fold', x: x + 140, y: 60, w: 54 })
      if (folds && !state.unfolded) return
      if (folds && state.loading) return word('正在加载…', x, 100)
      here.forEach((t, j) => {
        const y = 96 + j * 104
        add('AXButton', t.item, { act: 'open', on: t, x: x + 8, y: y + 4, w: 110 })
        if (t.urgent) word('加急', x + 124, y + 4, 36)
        add('AXButton', '⋯', { act: 'menu', on: t, x: x + 166, y: y + 4, w: 28 })
        word(t.owner, x + 8, y + 28); word(t.price === null ? '没报价' : `¥${t.price}`, x + 104, y + 28)
        word(t.due === '没说定' ? '没说哪天取' : `${t.due}取${/^[上本]周/.test(t.due) ? '的' : ''}`, x + 8, y + 48); word(t.hand === '还没定' ? '还没人修' : t.hand, x + 104, y + 48)
        if (t.told && !folds) word('通知过了', x + 8, y + 68)
        if (state.menu?.on === t) at = [x + 166, y + 28]
      })
    })

    if (state.open) {
      const t = state.open, x = 1110
      word(t.key, x, 60, 180); add('AXButton', '关上', { act: 'close', x: 1370, y: 60, w: 50 }); word(t.fault, x, 86, 200)
      word('进度', x, 124); popup('进度', t, 'stage', STAGES, x + 90, 124)
      word('谁修', x, 160); popup('谁修', t, 'hand', HANDS, x + 90, 160)
      word('报价', x, 196); typed('报价', t, 'price', x + 90, 196)
      word('哪天取', x, 232); popup('哪天取', t, 'due', DAYS, x + 90, 232)
      word('加急', x, 268); add('AXCheckBox', '加急', { act: 'tick', on: t, field: 'urgent', checked: t.urgent, x: x + 90, y: 268, w: 20 })
      word('要做的', x, 310)
      Object.keys(t.todo).forEach((name, i) => { add('AXCheckBox', null, { act: 'tick', on: t, field: 'todo', pick: name, checked: t.todo[name], x, y: 336 + i * 28, w: 20 }); word(name, x + 30, 336 + i * 28, 120) })
      word('备注', x, 410); typed('备注', t, 'note', x, 436, { role: 'AXTextArea', w: 310, h: 70 })
      add('AXButton', '通知来取', { act: 'tell', on: t, enabled: t.stage === '修好了', x, y: 530, w: 80 }); word(t.told ? `通知过 ${t.told} 次` : '还没通知', x + 100, 530, 90)
      add('AXButton', '打印小票', { on: t, x, y: 570, w: 80 }); add('AXButton', '作废', { act: 'void', on: t, x: x + 100, y: 570, w: 60 })
    }
    if (at) {
      const { on, sub } = state.menu, [x, y] = at
      const items = [['移到 ›', { act: 'sub', field: 'stage' }], ['交给 ›', { act: 'sub', field: 'hand' }], [on.urgent ? '不加急了' : '加急', { act: 'tick', field: 'urgent' }], ['通知来取', { act: 'tell', enabled: on.stage === '修好了' }], ['打印小票', {}], ['作废', { act: 'void' }]]
      items.forEach(([label, what], i) => add('AXMenuItem', label, { on, ...what, x, y: y + i * 24, w: 118 }))
      if (sub) menuItems(on, sub, sub === 'stage' ? STAGES : HANDS, x + 118, y + (sub === 'stage' ? 0 : 24), true)
    }
    if (drop) menuItems(drop.on, drop.field, drop.options, drop.x, drop.y)
    if (state.toast) word(state.toast, 480, 800, 300)
    return els
  }

  const peek = () => ({
    open: state.open?.key ?? null, unfolded: state.unfolded, filter: state.filter, sheet: state.sheet && facts(state.sheet),
    tickets: Object.fromEntries(tickets.map((t) => [t.key, facts(t)])),
    voided: [...state.voided], mistakes: [...state.mistakes], actions: state.actions,
  })
  const save = () => { if (statePath) { try { writeFileSync(statePath, JSON.stringify(peek(), null, 2)) } catch {} } }

  const driver = new FakeDriver({
    appName: '老街九号',
    target: { appHandle: 'h_nine', appName: '老街九号', bundleId: 'test.fixture.nine', windowId: '1101', title: '老街九号' },
    windowSize: { width: 1440, height: 840 },
    image: { path: writeSolidPng(join(tmpdir(), `hammock-nine-${process.pid}.png`), 1440, 840), width: 1440, height: 840, mime: 'image/png' },
    elements: [],
    onPerform: async (action, view, { driver: d, signal }) => {
      await delay(actionDelayMs, signal)
      state.actions++
      const redraw = () => {
        d.elements = build().map((e) => ({ ...e }))
        d.texts = texts
        save()
        d.emitScreen({ change: 'changed', windowId: '1101' })
        setTimeout(() => d.emitScreen({ change: 'stable', windowId: '1101', since: Date.now() }), 40)
      }
      const changed = (summary) => { redraw(); return { effect: { changed: true, summary } } }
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
      // 界面可能已经变了，编号不可靠：说的是同一张单子的同一个控件，才算还在
      const current = el ? d.elements.find((e) => e.role === el.role && e[SAME] === el[SAME]) : null
      const m = current ? meaning.get(current.id) : null
      const name = el?.label ?? el?.value ?? el?.role
      if (el && !m) return reject('TARGET_GONE', `“${name}”已经不在界面上了`)
      if (current?.enabled === false) return reject('NOT_ALLOWED', m.act === 'tell' ? `“${name}”是灰的：${m.on.key}还没修好` : m.act === 'step' ? `“${name}”是灰的：先把这一步填上` : `“${name}”是灰的：本来就是它`)

      /** 改一样东西：两级菜单、下拉菜单、输入框、勾选框最后都到这儿。 */
      const put = (on, field, value, said = value) => {
        on[field] = value
        state.menu = state.pop = state.toast = null
        return changed(`${on.key ? `${on.key}，` : ''}${field === 'filter' ? '只看' : ''}${said}`)
      }
      const tick = (on, field, pick, value) => (field === 'todo' ? put(on, 'todo', { ...on.todo, [pick]: value }, `“${pick}”${value ? '勾上了' : '的勾去掉了'}`) : put(on, field, value, value ? '标了加急' : '不加急了'))
      const step = (by) => {
        const s = state.sheet
        if (by < 0 || s.step < 3) { // 每走一步，光标就在那一步的头一栏里
          s.step += by
          Object.assign(state, { focus: { on: s, field: ['item', 'owner', 'price'][s.step - 1] }, selected: false, pop: null })
          return changed(`“收一件”，第 ${s.step} 步`)
        }
        const [item, owner] = [s.item.trim(), s.owner.trim()], same = tickets.filter((t) => t.owner === owner && t.item === item).length
        tickets.push({ ...ticket('刚收的', owner, item, s.fault.trim(), s.price, s.due, s.hand), key: `${owner}的${item}${same ? `（${same + 1}）` : ''}` })
        state.sheet = state.focus = state.pop = null
        return toast(`收下了：${owner}的${item}`)
      }

      switch (action.kind) {
        case 'click': {
          if (!m) return reject('TARGET_GONE', 'click 需要一个目标')
          const { act, on, field, pick } = m
          if (!['sub', 'none'].includes(act)) { if (act !== 'pop') state.pop = null; if (act !== 'menu') state.menu = act === 'pick' ? state.menu : null; state.toast = null }
          switch (act) {
            case 'open': state.open = on; state.focus = null; return changed(`右边拉出了${on.key}的单子`)
            case 'close': state.open = state.focus = null; return changed('单子收回去了')
            case 'menu': state.menu = state.menu?.on === on ? null : { on, sub: null }; return changed(state.menu ? `弹出了${on.key}的菜单` : '菜单收起了')
            case 'sub': state.menu.sub = field; return changed(`旁边又弹出一列：${(field === 'stage' ? STAGES : HANDS).join('、')}`)
            case 'pop': state.pop = state.pop?.on === on && state.pop.field === field ? null : { on, field }; return changed(state.pop ? `弹出了菜单：${current.options.join('、')}` : '菜单收起了')
            case 'pick': return put(on, field, pick)
            case 'tick': return tick(on, field, pick, field === 'todo' ? !on.todo[pick] : !on.urgent)
            case 'tell': on.told++; return toast(`给${on.owner}发了短信：${on.item}修好了，来取吧`)
            case 'tellAll': { const done = tickets.filter((t) => t.stage === '修好了'); for (const t of done) t.told++; state.mistakes.push('点了全部通知'); return toast(`给 ${done.length} 个人都发了短信`) }
            case 'void': tickets = tickets.filter((t) => t !== on); state.voided.push(on.key); if (state.open === on) state.open = state.focus = null; return toast(`${on.key}，单子作废了`)
            case 'fold':
              Object.assign(state, { unfolded: !state.unfolded, loading: !state.unfolded })
              if (state.loading) setTimeout(() => { state.loading = false; redraw() }, loadMs)
              return changed(state.unfolded ? '“取走了”展开了' : '“取走了”折起来了')
            case 'new': Object.assign(state, { sheet: { key: '新收的', step: 0, item: '', fault: '', owner: '', price: null, due: '没说定', hand: '还没定' }, open: null }); return step(1)
            case 'cancel': state.sheet = state.focus = state.pop = null; return changed('没收，小窗关了')
            case 'step': return step(pick)
            case 'text': Object.assign(state, { focus: { on, field }, selected: false }); return changed('输入框获得了焦点')
            default: return { status: 'failed', reason: 'NO_EFFECT', detail: `点了“${name}”，画面没有变化`, effect: { changed: false } }
          }
        }
        case 'set_value':
        case 'type': {
          const setting = action.kind === 'set_value', text = String((setting ? action.args?.value : action.args?.text) ?? '').trim()
          if (setting && m?.act === 'tick') {
            const want = /^(?:on|true|1|yes|勾上|勾选|选中|打开)$/i.test(text) ? true : /^(?:off|false|0|no|取消|去掉|关掉)$/i.test(text) ? false : null
            if (want === null) return reject('INVALID_ACTION', `勾选框只能设成 on 或 off，不是“${text}”`)
            return (m.field === 'todo' ? m.on.todo[m.pick] : m.on.urgent) === want ? already(want ? '本来就勾着' : '本来就没勾') : tick(m.on, m.field, m.pick, want)
          }
          if (setting && m?.act === 'pop') {
            if (!current.options.includes(text)) return reject('TARGET_GONE', `这个菜单里没有“${text}”，只有：${current.options.join('、')}`)
            return m.on[m.field] === text ? already(`本来就是“${text}”`) : put(m.on, m.field, text)
          }
          const into = m ? (m.act === 'text' ? m : null) : state.focus
          if (!into) return reject('INVALID_ACTION', '这里不能输入文字：先点一个输入框，或者把目标写成输入框')
          const old = String(into.on[into.field] ?? ''), next = setting || state.selected ? text : old + text, value = into.field === 'price' ? money(next) : next
          if (value === undefined) return reject('INVALID_ACTION', `报价要写成数字，不是“${next}”`)
          if (setting && old === String(value ?? '')) return already('本来就是这几个字')
          Object.assign(state, { focus: { on: into.on, field: into.field }, selected: false })
          return put(into.on, into.field, value, `写着“${next}”`)
        }
        case 'key': {
          const key = String(action.args?.key ?? '').toLowerCase().replace(/\s/g, '')
          if (/^(?:cmd|command|meta|ctrl|control)\+a$/.test(key) && state.focus) { state.selected = true; return { effect: { changed: true, summary: '全选了' } } }
          if (/^(?:return|enter)$/.test(key) && state.sheet && [state.sheet.item, state.sheet.owner, '好'][state.sheet.step - 1].trim()) return step(1)
          if (/^esc(?:ape)?$/.test(key) && (state.menu || state.pop || state.sheet || state.open)) {
            if (state.menu || state.pop) state.menu = state.pop = null
            else if (state.sheet) state.sheet = null
            else state.open = null
            state.focus = null
            return changed('收起来了')
          }
          return { effect: { changed: false, unconfirmed: true } }
        }
        case 'scroll': return changed('板子滚动了')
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
