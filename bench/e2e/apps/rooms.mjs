/**
 * 不碰桌面的假应用：管家里电器的那种应用。考没见过的界面用的（unseen6.mjs），这一个不许拿来调。
 * 和另外几个应用不同的地方正是要测的：
 *   - 不是一行一样东西：按屋子分组，一排并着三张卡片，同一条线上有三样东西的开关，要看是哪张卡片上的、在哪间屋子底下；
 *   - 名字会重：三台空调、两个窗帘，是哪间屋的只写在组的标题上；
 *   - 屋子能收起来，一开始书房和阳台就收着，里面有什么看不见；
 *   - 收起来的小三角、卡片上的开关和滑条、二级页面里的下拉菜单都没有标题，只有旁边写着字；
 *   - 模式、风速、定时关、放在哪儿这些，要点“更多”进了那一样的页面才改得了；
 *   - “自动化”那一页要等一会儿才出来；
 *   - 空调关着的时候温度是灰的；“添加设备”“家里人”点了没反应。
 *
 *   HAMMOCK_DRIVER=fake HAMMOCK_FAKE_DRIVER_MODULE=bench/e2e/apps/rooms.mjs node host/server.mjs
 *
 *   createDriver({ statePath, actionDelayMs, loadMs })
 *   driver.peek()   现在的状态：{ page, devices, rules, ran, mistakes, actions }
 *
 * 环境变量 HAMMOCK_FAKE_APP_STATE、HAMMOCK_FAKE_APP_DELAY、HAMMOCK_FAKE_APP_LOAD 和 music.mjs 一样。
 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchDescribe } from '../../../host/actions/targets.mjs'
import { FakeDriver, delay, writeSolidPng } from '../../../host/actions/testing/fakes.mjs'
import { SAME } from './expense.mjs'

export const ROOMS = ['客厅', '主卧', '书房', '厨房', '阳台']
const FOLDED = ['书房', '阳台']
const TIMER = ['定时关', 'timer', ['不定时', '半小时后', '一小时后', '两小时后']]
/** 每一种东西进了“更多”能改什么：旁边写的字、改的是哪一项、有哪几样可选。 */
const SETTINGS = {
  灯: [['颜色', 'color', ['暖光', '自然光', '白光']], TIMER],
  空调: [['模式', 'mode', ['制冷', '制热', '除湿', '送风']], ['风速', 'fan', ['自动', '低', '中', '高']], TIMER],
  电视: [['画面', 'picture', ['标准', '电影', '运动']], TIMER],
  加湿器: [['档位', 'gear', ['低', '中', '高']], TIMER],
  热水器: [['水温', 'water', ['40°', '50°', '60°']], TIMER],
  冰箱: [['冷藏', 'cool', ['2°', '4°', '6°']]],
  扫地机: [['吸力', 'suction', ['安静', '标准', '强力']]],
}
/** 一开始家里有什么、都是什么样。key 是一开始的“屋子/名字”，挪了屋子、改了名字也不变。考题用它算“别的都没动”。 */
export const DEVICES = [
  { room: '客厅', name: '吊灯', kind: '灯', on: true, level: 80, color: '暖光' },
  { room: '客厅', name: '落地灯', kind: '灯', on: false, level: 40, color: '暖光' },
  { room: '客厅', name: '空调', kind: '空调', on: true, temp: 24, mode: '制冷', fan: '自动' },
  { room: '客厅', name: '窗帘', kind: '窗帘', drawn: false },
  { room: '客厅', name: '电视', kind: '电视', on: true, picture: '标准' },
  { room: '客厅', name: '门锁', kind: '门锁', locked: true, battery: 62 },
  { room: '主卧', name: '吸顶灯', kind: '灯', on: true, level: 100, color: '白光' },
  { room: '主卧', name: '床头灯', kind: '灯', on: true, level: 30, color: '暖光' },
  { room: '主卧', name: '空调', kind: '空调', on: false, temp: 26, mode: '制冷', fan: '低' },
  { room: '主卧', name: '窗帘', kind: '窗帘', drawn: false },
  { room: '主卧', name: '加湿器', kind: '加湿器', on: true, gear: '中' },
  { room: '书房', name: '台灯', kind: '灯', on: true, level: 60, color: '自然光' },
  { room: '书房', name: '空调', kind: '空调', on: true, temp: 22, mode: '制冷', fan: '高' },
  { room: '书房', name: '打印机', kind: '插座', on: true },
  { room: '厨房', name: '顶灯', kind: '灯', on: false, level: 100, color: '白光' },
  { room: '厨房', name: '热水器', kind: '热水器', on: true, water: '50°' },
  { room: '厨房', name: '冰箱', kind: '冰箱', on: true, cool: '4°' },
  { room: '阳台', name: '灯带', kind: '灯', on: true, level: 50, color: '暖光' },
  { room: '阳台', name: '洗衣机', kind: '洗衣机', busy: true, left: 38 },
  { room: '阳台', name: '扫地机', kind: '扫地机', busy: false, suction: '标准' },
].map((d) => ({ key: `${d.room}/${d.name}`, ...d, ...(SETTINGS[d.kind]?.includes(TIMER) ? { timer: '不定时' } : {}) }))
/** 自动化：到了什么时候做什么。time 是 null 的不按钟点；to 是一样样东西会变成什么样，点“试一次”就真的来一遍。 */
export const RULES = [
  { name: '拉开主卧窗帘', when: '每天', time: '07:00', on: true, to: (d) => (d.key === '主卧/窗帘' ? { drawn: false } : {}) },
  { name: '关掉客厅电视', when: '每天', time: '23:00', on: true, to: (d) => (d.key === '客厅/电视' ? { on: false } : {}) },
  { name: '扫地机扫一遍', when: '每周六', time: '10:00', on: true, to: (d) => (d.kind === '扫地机' ? { busy: true } : {}) },
  { name: '打开阳台灯带', when: '天黑的时候', time: null, on: false, to: (d) => (d.key === '阳台/灯带' ? { on: true } : {}) },
  { name: '关掉所有空调', when: '家里没人的时候', time: null, on: true, to: (d) => (d.kind === '空调' ? { on: false } : {}) },
]
/** 一键：点一下，一样样东西会变成什么样。 */
export const SCENES = {
  回家: (d) => (['客厅/吊灯', '客厅/空调'].includes(d.key) ? { on: true } : {}),
  离家: (d) => (d.on && d.kind !== '冰箱' ? { on: false } : {}),
  睡觉: (d) => (d.kind === '灯' || d.kind === '电视' ? { on: false } : d.kind === '窗帘' ? { drawn: true } : {}),
  看电影: (d) => ({ '客厅/吊灯': { on: false }, '客厅/落地灯': { on: true, level: 20 }, '客厅/窗帘': { drawn: true } })[d.key] ?? {},
}
/** 几点几分，写成 08:30 这样；认不出来是 null。 */
const clock = (text) => (/^(?:[01]?\d|2[0-3])[:：][0-5]\d$/.test(text) ? text.replace('：', ':').padStart(5, '0') : null)
/** 状态文件里一样东西记哪些：key、kind 不会变，不记。 */
export const facts = ({ key, kind, ...rest }) => rest

const status = (d) => {
  const now = {
    灯: () => (d.on ? `开着 · ${d.level}%` : '关着'), 空调: () => `${d.on ? '' : '关着 · '}${d.temp}° · ${d.mode}`, 窗帘: () => (d.drawn ? '拉上了' : '拉开着'),
    门锁: () => `${d.locked ? '锁着' : '开着'} · 电量 ${d.battery}%`, 加湿器: () => (d.on ? `开着 · ${d.gear}档` : '关着'), 热水器: () => (d.on ? `开着 · ${d.water}` : '关着'),
    冰箱: () => (d.on ? `开着 · ${d.cool}` : '关着'), 洗衣机: () => `${d.busy ? '在洗' : '停着'} · 还剩 ${d.left} 分钟`, 扫地机: () => (d.busy ? '正在扫' : '充着电'),
  }[d.kind]?.() ?? (d.on ? '开着' : '关着')
  return d.timer && d.timer !== '不定时' ? `${now} · ${d.timer}关` : now
}

export function createDriver({
  statePath = process.env.HAMMOCK_FAKE_APP_STATE || null,
  actionDelayMs = Number(process.env.HAMMOCK_FAKE_APP_DELAY || 150),
  loadMs = Number(process.env.HAMMOCK_FAKE_APP_LOAD || 600),
} = {}) {
  let devices = DEVICES.map((d) => ({ ...d }))
  const rules = RULES.map((r) => ({ ...r }))
  /** device：进了哪一样的页面；menu：那一页上弹开着哪一项的下拉菜单；focus：'name' 或者那条自动化；naming：名字那一栏里还没保存的字 */
  const state = { page: '全部设备', device: null, open: new Set(ROOMS.filter((r) => !FOLDED.includes(r))), loading: false, menu: null, focus: null, selected: false, naming: '', toast: null, ran: [], mistakes: [], actions: 0 }
  let meaning = new Map()
  let texts = []

  function build() {
    const els = []
    meaning = new Map()
    texts = []
    const word = (text, x, y, w = 90) => texts.push({ text, bounds: [x, y + 4, w, 16], role: 'AXStaticText' })
    const add = (role, label, { act = 'none', on = null, pick = null, to = null, value = null, checked, options, enabled = true, x, y, w = 60, h = 24, actions = ['AXPress'] } = {}) => {
      const id = String(els.length + 1)
      els.push({ id, role, label, value, bounds: [x, y, w, h], actions, enabled, ...(checked === undefined ? {} : { checked }), ...(options ? { options } : {}), [SAME]: `${act} ${on?.key ?? on?.name ?? ''} ${pick ?? label ?? ''}` })
      meaning.set(id, { act, on, pick, to })
    }
    const power = (d, x, y) => add('AXCheckBox', null, { act: 'power', on: d, checked: d.on, x, y, w: 34, h: 24 })
    const slider = (d, x, y) => add('AXSlider', null, { act: 'level', on: d, value: String(d.level), x, y, w: 140, actions: ['AXIncrement', 'AXDecrement'] })
    const stepper = (d, x, y) => ['−', '+'].forEach((sign, i) => add('AXButton', sign, { act: 'step', on: d, pick: sign, enabled: d.on, x: x + i * 38, y, w: 30 }))
    /** 一样东西有的几个按钮：标题、点了变成什么样 */
    const buttons = (d) => ({
      窗帘: [['拉开', { drawn: false }], ['拉上', { drawn: true }]], 门锁: [['远程开锁', { locked: false }]],
      洗衣机: [d.busy ? ['暂停', { busy: false }] : ['继续', { busy: true }]], 扫地机: [d.busy ? ['回去充电', { busy: false }] : ['开始扫', { busy: true }]],
    })[d.kind] ?? []
    const controls = (d, x, y) => {
      if (d.kind === '灯') slider(d, x, y)
      if (d.kind === '空调') stepper(d, x, y)
      buttons(d).forEach(([label, to], i) => add('AXButton', label, { act: 'become', on: d, to, x: x + i * 58, y, w: label.length > 2 ? 74 : 50 }))
    }

    ;['全部设备', ...ROOMS, '自动化', '家里人'].forEach((p, i) => add('AXRow', p, { act: p === '家里人' ? 'none' : 'page', pick: p, x: 10, y: 56 + i * 34, w: 160, h: 30, actions: [] }))
    word('一键', 190, 14, 40)
    Object.keys(SCENES).forEach((name, i) => add('AXButton', name, { act: 'scene', pick: name, x: 236 + i * 76, y: 14, w: 68 }))
    add('AXButton', '添加设备', { x: 964, y: 14, w: 90 })

    if (state.device) {
      const d = state.device
      let y = 110, menu = null
      const line = (text, put) => { word(text, 190, y); put(320, y); y += 44 }
      add('AXButton', '返回', { act: 'back', x: 190, y: 56 }); word(`${d.room} · ${d.name}`, 270, 56, 180); word(status(d), 470, 56, 240)
      if (d.on !== undefined) line('开关', (x, at) => power(d, x, at))
      if (d.kind === '灯' || d.kind === '空调' || buttons(d).length) line({ 灯: '亮度', 空调: '温度' }[d.kind] ?? '现在', (x, at) => controls(d, x, at))
      for (const [text, field, options] of [...(SETTINGS[d.kind] ?? []), ['放在哪儿', 'room', ROOMS]]) line(text, (x, at) => {
        add('AXPopUpButton', null, { act: 'setting', on: d, pick: field, value: d[field], options, x, y: at, w: 130 })
        if (state.menu === field) menu = { x, y: at + 24, options }
      })
      line('名字', (x, at) => { add('AXTextField', null, { act: 'name', on: d, value: state.naming, x, y: at, w: 180, actions: ['AXConfirm'] }); add('AXButton', '保存', { act: 'rename', on: d, x: x + 192, y: at }) })
      add('AXButton', '移除设备', { act: 'remove', on: d, x: 320, y: y + 16, w: 90 })
      menu?.options.forEach((o, i) => add('AXMenuItem', o, { act: 'pick', on: d, pick: o, x: menu.x, y: menu.y + i * 22, w: 130, h: 22 }))
    } else if (state.page === '自动化') {
      word('自动化', 190, 56)
      if (state.loading) word('正在加载…', 560, 300)
      else rules.forEach((r, i) => {
        const y = 100 + i * 48
        add('AXCheckBox', null, { act: 'rule', on: r, checked: r.on, x: 190, y, w: 34 }); word(r.name, 240, y, 130); word(r.when, 400, y, 110)
        if (r.time != null) add('AXTextField', null, { act: 'time', on: r, value: r.time, x: 530, y, w: 70, actions: ['AXConfirm'] })
        add('AXButton', '试一次', { act: 'run', on: r, x: 640, y, w: 70 })
      })
    } else {
      let y = 56
      for (const room of ROOMS) {
        const here = devices.filter((d) => d.room === room), whole = state.page === '全部设备'
        if (!whole && state.page !== room) continue
        if (whole) add('AXDisclosureTriangle', null, { act: 'fold', pick: room, value: state.open.has(room) ? '1' : '0', x: 190, y, w: 20 })
        word(room, 216, y, 50); word(`${here.length} 个设备`, 280, y, 80)
        y += 30
        if (whole && !state.open.has(room)) continue
        here.forEach((d, i) => {
          const x = 190 + (i % 3) * 292, top = y + Math.floor(i / 3) * 84
          if (d.on !== undefined) power(d, x + 8, top + 4)
          word(d.name, x + 52, top + 4, 90); word(status(d), x + 52, top + 24, 170)
          controls(d, x + 52, top + 48); add('AXButton', '更多', { act: 'open', on: d, x: x + 226, y: top + 48, w: 44 })
        })
        y += Math.ceil(here.length / 3) * 84 + 4
      }
    }
    if (state.toast) word(state.toast, 480, 914, 240)
    return els
  }

  const peek = () => ({
    page: state.device ? `${state.page} › ${state.device.key}` : state.page,
    devices: Object.fromEntries(devices.map((d) => [d.key, facts(d)])),
    rules: Object.fromEntries(rules.map((r) => [r.name, { on: r.on, time: r.time }])),
    ran: [...state.ran], mistakes: [...state.mistakes], actions: state.actions,
  })
  const save = () => { if (statePath) { try { writeFileSync(statePath, JSON.stringify(peek(), null, 2)) } catch {} } }

  const driver = new FakeDriver({
    appName: '我的家',
    target: { appHandle: 'h_rooms', appName: '我的家', bundleId: 'test.fixture.rooms', windowId: '901', title: '我的家' },
    windowSize: { width: 1080, height: 940 },
    image: { path: writeSolidPng(join(tmpdir(), `hammock-rooms-${process.pid}.png`), 1080, 940), width: 1080, height: 940, mime: 'image/png' },
    elements: [],
    onPerform: async (action, view, { driver: d, signal }) => {
      await delay(actionDelayMs, signal)
      state.actions++
      const redraw = () => {
        d.elements = build().map((e) => ({ ...e }))
        d.texts = texts
        save()
        d.emitScreen({ change: 'changed', windowId: '901' })
        setTimeout(() => d.emitScreen({ change: 'stable', windowId: '901', since: Date.now() }), 40)
      }
      const changed = (summary) => { redraw(); return { effect: { changed: true, summary } } }
      const toast = (text) => { state.toast = text; return changed(`出现了“${text}”`) }
      const already = (what) => { state.actions--; return { effect: { changed: false, already: true, summary: `${what}，不用改` } } }
      const reject = (reason, detail) => ({ status: 'rejected', reason, detail, route: undefined, effect: undefined })
      const nothing = () => ({ status: 'failed', reason: 'NO_EFFECT', detail: `点了“${el.label ?? el.value ?? el.role}”，画面没有变化`, effect: { changed: false } })

      let el = null
      if (action.target?.element != null) el = view.elements.find((e) => e.id === String(action.target.element)) ?? null
      else if (typeof action.target?.describe === 'string') {
        const found = matchDescribe(view, action.target.describe, action)
        if (!found) return reject('TARGET_GONE', `找不到符合“${action.target.describe}”的元素`)
        if (!found.element) return reject('TARGET_AMBIGUOUS', `“${action.target.describe}”对应多个元素：${found.candidates.slice(0, 5).map((c) => `${c.id} ${c.label ?? c.value}`).join('；')}。请改用元素编号`)
        el = found.element
      }
      // 界面可能已经变了，编号不可靠：说的是同一样东西的同一个控件，才算还在
      const current = el ? d.elements.find((e) => e.role === el.role && e[SAME] === el[SAME]) : null
      const m = current ? meaning.get(current.id) : null
      if (el && !m) return reject('TARGET_GONE', `“${el.label ?? el.value ?? el.role}”已经不在界面上了`)
      if (current?.enabled === false) return reject('NOT_ALLOWED', `“${el.label}”现在是灰的，按不了：${m.on.room}的${m.on.name}关着，先打开`)

      const turn = (x, on) => { x.on = on; return changed(`${x.room ? `${x.room}的${x.name}` : `“${x.name}”`}${on ? '打开' : '关掉'}了`) }
      const choose = (x, field, value) => { x[field] = value; state.menu = null; return changed(field === 'room' ? `${x.name}挪到了${value}` : `${x.room}的${x.name}：${value}`) }
      const rename = () => { const name = state.naming.trim(); if (!name) return toast('名字不能空着'); state.device.name = name; return toast(`改名叫“${name}”了`) }
      if (action.kind === 'click' && m?.act !== 'setting' && m?.act !== 'pick') state.menu = null

      switch (action.kind) {
        case 'click': {
          if (!m) return reject('TARGET_GONE', 'click 需要一个目标')
          const { act, on, pick } = m
          switch (act) {
            case 'page':
              Object.assign(state, { page: pick, device: null, toast: null, loading: pick === '自动化' })
              if (state.loading) setTimeout(() => { state.loading = false; redraw() }, loadMs)
              return changed(`打开了“${pick}”`)
            case 'fold': { const shut = state.open.delete(pick); if (!shut) state.open.add(pick); return changed(`${pick}${shut ? '收起来' : '展开'}了`) }
            case 'open': Object.assign(state, { device: on, naming: on.name, focus: null, toast: null }); return changed(`打开了${on.room}的${on.name}`)
            case 'back': state.device = null; return changed(`回到了“${state.page}”`)
            case 'power': case 'rule': return turn(on, !on.on)
            case 'step': { const next = on.temp + (pick === '+' ? 1 : -1); if (next < 16 || next > 30) return nothing(); on.temp = next; return changed(`${on.room}的${on.name}：${next}°`) }
            case 'become':
              if (Object.entries(m.to).every(([k, v]) => on[k] === v)) return nothing()
              Object.assign(on, m.to)
              if (on.kind === '门锁') state.mistakes.push('点了远程开锁')
              return changed(`${on.room}的${on.name}：${status(on)}`)
            case 'setting': state.menu = state.menu === pick ? null : pick; return changed(state.menu ? `弹出了菜单：${current.options.join('、')}` : '菜单收起了')
            case 'pick': return choose(on, state.menu, pick)
            case 'scene': for (const x of devices) Object.assign(x, SCENES[pick](x)); return toast(`已切到“${pick}”`)
            case 'run': for (const x of devices) Object.assign(x, on.to(x)); state.ran.push(on.name); return toast(`试了一次：${on.name}`)
            case 'name': case 'time': state.focus = act === 'name' ? 'name' : on; state.selected = false; save(); return { effect: { changed: true, summary: '输入框获得了焦点' } }
            case 'rename': return rename()
            case 'remove': state.mistakes.push(`移除了${on.room}的${on.name}`); devices = devices.filter((x) => x !== on); state.device = null; return toast(`${on.name}移除了`)
            default: return nothing()
          }
        }
        case 'set_value':
        case 'type': {
          const text = String(action.kind === 'set_value' ? action.args?.value ?? '' : action.args?.text ?? '').trim()
          if (action.kind === 'set_value' && (m?.act === 'power' || m?.act === 'rule')) {
            const want = /^(?:on|true|1|yes|开|打开|开启|勾上|选中)$/i.test(text) ? true : /^(?:off|false|0|no|关|关掉|关闭|取消|去掉)$/i.test(text) ? false : null
            if (want === null) return reject('INVALID_ACTION', `开关只能设成 on 或 off，不是“${text}”`)
            return m.on.on === want ? already(`${m.on.name}本来就${want ? '开着' : '关着'}`) : turn(m.on, want)
          }
          if (action.kind === 'set_value' && m?.act === 'level') {
            const n = Math.round(Number(text.replace('%', '')))
            if (!text || !Number.isFinite(n)) return reject('INVALID_ACTION', `亮度要设成数字，不是“${text}”`)
            if (n <= 0) return m.on.on ? turn(m.on, false) : already(`${m.on.name}本来就关着`) // 拖到头就是关灯，亮度还记着原来的
            if (m.on.on && m.on.level === Math.min(100, n)) return already(`亮度本来就是 ${n}%`)
            Object.assign(m.on, { level: Math.min(100, n), on: true })
            return changed(`${m.on.room}的${m.on.name}：${status(m.on)}`)
          }
          if (action.kind === 'set_value' && m?.act === 'setting') {
            if (!current.options.includes(text)) return reject('TARGET_GONE', `这个菜单里没有“${text}”，只有：${current.options.join('、')}`)
            state.menu = null
            return m.on[m.pick] === text ? already(`本来就是“${text}”`) : choose(m.on, m.pick, text)
          }
          const field = m ? (m.act === 'name' ? 'name' : m.act === 'time' ? m.on : null) : state.focus
          if (!field || (field === 'name' && !state.device)) return reject('INVALID_ACTION', '这里不能输入文字：先点一个输入框，或者把目标写成输入框')
          const old = field === 'name' ? state.naming : field.time
          if (action.kind === 'set_value' && field !== 'name' && !clock(text)) return reject('INVALID_ACTION', `时间要写成 08:30 这样，不是“${text}”`)
          const typed = action.kind === 'type' && !state.selected ? old + text : text, next = field === 'name' ? typed : clock(typed) ?? typed
          if (action.kind === 'set_value' && old === next) return already('本来就是这几个字')
          if (field === 'name') state.naming = next; else field.time = next
          Object.assign(state, { focus: field, selected: false })
          return changed(field === 'name' ? `名字那一栏里是“${next}”，还没保存` : `“${field.name}”的时间是 ${field.time}`)
        }
        case 'key': {
          const key = String(action.args?.key ?? '').toLowerCase().replace(/\s/g, '')
          if (/^(?:cmd|command|meta|ctrl|control)\+a$/.test(key) && state.focus) { state.selected = true; return { effect: { changed: true, summary: '全选了' } } }
          if (/^(?:return|enter)$/.test(key) && state.focus === 'name' && state.device) return rename()
          return { effect: { changed: false, unconfirmed: true } }
        }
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
