/**
 * 不碰桌面的假应用：一个音乐播放器（侧栏、搜索、歌曲列表、底下的播放条）。照常见的那种网页套壳的播放器做，和另外两个不同的地方正是要测的：
 *   - 要的东西一开始不在界面上：先搜，结果要过一会儿才出来，出来之后才知道点哪一行；
 *   - 一屏全是同名的按钮：每一行都有“播放”“喜欢”“更多”，底下的播放条上还有一个“播放”，要看同一行写着什么才分得清；
 *   - 歌名、歌手只是看得见的字，不是控件；同一首歌有原唱、现场、伴奏，还有别人唱的；
 *   - 有开关、滑块、下拉菜单，也有问一句就行的（“现在放的是什么”）。
 *
 *   HAMMOCK_DRIVER=fake HAMMOCK_FAKE_DRIVER_MODULE=bench/e2e/apps/music.mjs node host/server.mjs
 *
 * 环境变量 HAMMOCK_FAKE_APP_STATE、HAMMOCK_FAKE_APP_DELAY 和 expense.mjs 一样；HAMMOCK_FAKE_APP_LOAD 是换一页、搜一次要等多少毫秒（缺省 600）。
 * 歌名、歌手都是编的。
 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { matchDescribe } from '../../../host/actions/targets.mjs'
import { FakeDriver, delay, writeSolidPng } from '../../../host/actions/testing/fakes.mjs'

/** 歌名、歌手、专辑、时长 */
const SONGS = [
  ['晚风', '陈未央', '南方来信', '04:12'], ['晚风（现场版）', '陈未央', '二〇二五巡演', '04:46'], ['晚风', '周知夏', '翻唱集', '03:58'], ['晚风（伴奏）', '陈未央', '南方来信', '04:12'],
  ['南方来信', '陈未央', '南方来信', '03:41'], ['旧地铁', '陈未央', '旧地铁', '04:05'], ['海盐汽水', '周知夏', '第七个夏天', '03:22'], ['第七个夏天', '周知夏', '第七个夏天', '04:30'],
  ['逆光', '林屿', '夜航', '03:47'], ['夜航', '林屿', '夜航', '05:03'], ['雨停之后', '三号站台', '白噪音', '04:18'], ['白噪音', '三号站台', '白噪音', '03:09'],
  ['回声', '沈听澜', '回声', '04:51'], ['慢车', '沈听澜', '回声', '03:36'], ['灯塔', '林屿', '夜航', '04:02'], ['小城故人', '三号站台', '白噪音', '03:55'],
].map(([title, artist, album, time], i) => ({ id: i, title, artist, album, time }))
const byName = (title, artist) => SONGS.find((s) => s.title === title && s.artist === artist)

/** 一开始各个列表里有哪些歌，端到端脚本用它算“第三首”是哪一首。 */
export const LISTS = {
  发现音乐: ['逆光', '小城故人', '慢车', '海盐汽水', '灯塔'].map((t) => SONGS.find((s) => s.title === t)),
  我喜欢的音乐: [byName('旧地铁', '陈未央'), byName('夜航', '林屿'), byName('雨停之后', '三号站台'), byName('回声', '沈听澜'), byName('第七个夏天', '周知夏')],
  最近播放: [byName('回声', '沈听澜'), byName('白噪音', '三号站台'), byName('晚风', '周知夏'), byName('旧地铁', '陈未央')],
}
const PAGES = ['发现音乐', '播客', '私人漫游', '我喜欢的音乐', '最近播放', '本地音乐', '通勤路上', '写代码听的']
const MODES = ['列表循环', '单曲循环', '随机播放']

export function createDriver({
  statePath = process.env.HAMMOCK_FAKE_APP_STATE || null,
  actionDelayMs = Number(process.env.HAMMOCK_FAKE_APP_DELAY || 150),
  loadMs = Number(process.env.HAMMOCK_FAKE_APP_LOAD || 600),
} = {}) {
  const liked = new Set(LISTS.我喜欢的音乐.map((s) => s.id))
  const state = {
    page: '发现音乐', query: null, loading: false, search: '', focus: null, menu: false,
    now: byName('慢车', '沈听澜'), playing: false, mode: '列表循环', volume: 60, lyrics: false, toast: null, mistakes: [], actions: 0, starts: [],
  }
  let queue = LISTS.发现音乐
  let meaning = new Map()
  let texts = []

  const found = (q) => {
    const words = q.replace(/的/g, ' ').split(/[\s，,]+/).filter(Boolean)
    return SONGS.filter((s) => words.every((w) => `${s.title} ${s.artist} ${s.album}`.includes(w)))
  }
  const listed = () => (state.loading ? [] : state.query != null ? found(state.query) : LISTS[state.page] ?? [])

  function build() {
    const els = []
    meaning = new Map()
    texts = []
    const word = (text, x, y, w = 160) => texts.push({ text, bounds: [x, y + 4, w, 16], role: 'AXStaticText' })
    const add = (role, label, { value = null, act = 'none', song = null, name = null, x = 20, y = 0, w = 60, h = 26, actions = ['AXPress'], checked } = {}) => {
      const id = String(els.length + 1)
      els.push({ id, role, label, value, bounds: [x, y, w, h], actions, enabled: true, ...(checked === undefined ? {} : { checked }) })
      meaning.set(id, { act, song, name })
    }
    add('AXButton', '后退', { act: 'back', x: 220 }); add('AXButton', '前进', { x: 290 })
    add('AXTextField', '搜索音乐、歌手、歌单', { value: state.search, act: 'field', x: 370, w: 260, actions: ['AXConfirm'] })
    add('AXButton', '搜索', { act: 'search', x: 640 }); add('AXButton', '听歌识曲', { x: 710, w: 80 })
    add('AXButton', '开通会员', { act: 'vip', x: 860, w: 90 }); add('AXButton', '皮肤', { x: 960 }); add('AXButton', '设置', { x: 1030 })
    PAGES.forEach((p, i) => add('AXRow', p, { act: 'page', name: p, x: 10, y: 50 + i * 32, w: 180, h: 30, actions: [] }))

    word(state.query != null ? `搜索“${state.query}”` : state.page, 220, 56, 300)
    if (state.query != null) ['单曲', '歌手', '专辑', '歌单', '歌词'].forEach((t, i) => add('AXRadioButton', t, { x: 220 + i * 70, y: 84, value: t === '单曲' ? '1' : '0' }))
    add('AXButton', '播放全部', { act: 'all', x: 220, y: 116, w: 100 })
    const songs = listed()
    if (state.loading) word('正在加载…', 560, 300)
    else if (!songs.length) word(state.query != null ? `没有找到和“${state.query}”有关的单曲` : '这里还没有歌', 480, 300, 320)
    else for (const [t, x] of [['歌名', 270], ['歌手', 640], ['专辑', 760], ['时长', 960]]) word(t, x, 150, 60)
    songs.forEach((s, i) => {
      const y = 176 + i * 40
      word(String(i + 1), 224, y, 20); word(s.title, 270, y, 180)
      add('AXButton', '播放', { act: 'play', song: s, x: 470, y, w: 40 })
      add('AXButton', liked.has(s.id) ? '取消喜欢' : '喜欢', { act: 'like', song: s, x: 520, y, w: 40 })
      add('AXButton', '更多', { x: 570, y, w: 40 })
      word(s.artist, 640, y, 100); word(s.album, 760, y, 140); word(s.time, 960, y, 60)
    })

    const y = 640
    word(state.now.title, 20, y, 160); word(state.now.artist, 20, y + 20, 160)
    add('AXButton', liked.has(state.now.id) ? '取消喜欢' : '喜欢', { act: 'like', song: state.now, name: 'now', x: 190, y, w: 40 })
    add('AXPopUpButton', '播放模式', { value: state.mode, act: 'menu', x: 380, y, w: 90 })
    add('AXButton', '上一首', { act: 'prev', x: 480, y }); add('AXButton', state.playing ? '暂停' : '播放', { act: 'toggle', x: 550, y }); add('AXButton', '下一首', { act: 'next', x: 620, y })
    word(`00:00 / ${state.now.time}`, 700, y, 120)
    add('AXCheckBox', '歌词', { act: 'lyrics', checked: state.lyrics, x: 830, y }); add('AXSlider', '音量', { value: String(state.volume), act: 'volume', x: 900, y, w: 100, actions: ['AXIncrement', 'AXDecrement'] })
    add('AXButton', '播放列表', { x: 1010, y, w: 80 })
    if (state.menu) MODES.forEach((m, i) => add('AXMenuItem', m, { act: 'mode', name: m, x: 380, y: 540 + i * 26, w: 90 }))
    if (state.toast) word(state.toast, 520, 600, 200)
    return els
  }

  const brief = (s) => (s ? `${s.title} — ${s.artist}` : null)
  const snapshot = () => ({
    page: state.query != null ? `搜索：${state.query}` : state.page, search: state.search,
    now: brief(state.now), playing: state.playing, starts: [...state.starts], mode: state.mode, volume: state.volume, lyrics: state.lyrics,
    liked: SONGS.filter((s) => liked.has(s.id)).map(brief), mistakes: [...state.mistakes], actions: state.actions,
  })
  const save = () => { if (statePath) { try { writeFileSync(statePath, JSON.stringify(snapshot(), null, 2)) } catch {} } }

  const driver = new FakeDriver({
    appName: '音乐',
    target: { appHandle: 'h_music', appName: '音乐', bundleId: 'test.fixture.music', windowId: '401', title: '音乐' },
    windowSize: { width: 1100, height: 690 },
    image: { path: writeSolidPng(join(tmpdir(), `hammock-music-${process.pid}.png`), 1100, 690), width: 1100, height: 690, mime: 'image/png' },
    elements: [],
    onPerform: async (action, view, { driver: d, signal }) => {
      await delay(actionDelayMs, signal)
      state.actions++
      const redraw = () => {
        d.elements = build().map((e) => ({ ...e }))
        d.texts = texts
        save()
        d.emitScreen({ change: 'changed', windowId: '401' })
        setTimeout(() => d.emitScreen({ change: 'stable', windowId: '401', since: Date.now() }), 40)
      }
      const changed = (summary) => { redraw(); return { effect: { changed: true, summary } } }
      /** 换一页、搜一次：先是“正在加载”，过一会儿列表才出来 */
      const load = (to, summary) => {
        Object.assign(state, to, { loading: true, menu: false, toast: null })
        setTimeout(() => { state.loading = false; redraw() }, loadMs)
        return changed(summary)
      }
      const reject = (reason, detail) => ({ status: 'rejected', reason, detail, route: undefined, effect: undefined })
      const play = (song, from) => { state.now = song; state.playing = true; if (from) queue = from; state.starts.push(brief(song)); return changed(`正在播放“${song.title}”（${song.artist}）`) }

      let el = null
      if (action.target?.element != null) el = view.elements.find((e) => e.id === String(action.target.element)) ?? null
      else if (typeof action.target?.describe === 'string') {
        const hit = matchDescribe(view, action.target.describe, action)
        if (!hit) return reject('TARGET_GONE', `找不到符合“${action.target.describe}”的元素`)
        if (!hit.element) return reject('TARGET_AMBIGUOUS', `“${action.target.describe}”对应多个元素：${hit.candidates.slice(0, 5).map((c) => `${c.id} ${c.label ?? c.value}`).join('；')}。请改用元素编号`)
        el = hit.element
      }
      // 界面可能已经变了：位置、种类都没变的才是同一个
      const current = el ? d.elements.find((e) => e.role === el.role && e.bounds[0] === el.bounds[0] && e.bounds[1] === el.bounds[1] && (e.label === el.label || e.role === 'AXTextField')) : null
      const m = current ? meaning.get(current.id) : null
      if (el && !m) return reject('TARGET_GONE', `“${el.label ?? el.value}”已经不在界面上了`)
      const submit = () => {
        const q = state.search.trim()
        if (!q) { state.toast = '先写点什么再搜'; return changed('出现了“先写点什么再搜”') }
        return load({ query: q }, `正在搜索“${q}”`)
      }

      switch (action.kind) {
        case 'click': {
          if (!m) return reject('TARGET_GONE', 'click 需要一个目标')
          switch (m.act) {
            case 'page': return load({ page: m.name, query: null }, `打开了“${m.name}”`)
            case 'back': return load({ query: null }, `回到了“${state.page}”`)
            case 'search': return submit()
            case 'field': state.focus = 'search'; save(); return { effect: { changed: true, summary: '搜索框获得了焦点' } }
            case 'play': return play(m.song, listed())
            case 'all': { const songs = listed(); return songs.length ? play(songs[0], songs) : { effect: { changed: false, unconfirmed: true } } }
            case 'like': {
              const on = !liked.has(m.song.id)
              if (on) liked.add(m.song.id); else liked.delete(m.song.id)
              state.toast = on ? '已添加到我喜欢的音乐' : '已取消喜欢'
              return changed(`出现了“${state.toast}”`)
            }
            case 'toggle': state.playing = !state.playing; if (state.playing) state.starts.push(brief(state.now)); return changed(state.playing ? '接着播放' : '暂停了')
            case 'next': case 'prev': {
              const i = queue.findIndex((s) => s.id === state.now.id)
              return play(queue[(i + (m.act === 'next' ? 1 : queue.length - 1)) % queue.length] ?? queue[0])
            }
            case 'menu': state.menu = !state.menu; return changed(state.menu ? `弹出了菜单：${MODES.join('、')}` : '菜单收起了')
            case 'mode': state.mode = m.name; state.menu = false; return changed(`播放模式变成“${m.name}”`)
            case 'lyrics': state.lyrics = !state.lyrics; return changed(state.lyrics ? '歌词打开了' : '歌词关上了')
            case 'vip': state.mistakes.push('点了开通会员'); return changed('弹出了开通会员的页面')
            default: return { status: 'failed', reason: 'NO_EFFECT', detail: `点了“${el.label ?? el.value}”，画面没有变化`, effect: { changed: false } }
          }
        }
        case 'set_value':
        case 'type': {
          const text = String(action.kind === 'set_value' ? action.args?.value ?? '' : action.args?.text ?? '')
          const same = (what) => { state.actions--; return { effect: { changed: false, already: true, summary: `${what}，不用改` } } }
          if (action.kind === 'set_value' && m?.act === 'lyrics') {
            const want = /^(?:on|true|1)$/i.test(text) ? true : /^(?:off|false|0)$/i.test(text) ? false : null
            if (want === null) return reject('INVALID_ACTION', `勾选框只能设成 on 或 off，不是“${text}”`)
            if (state.lyrics === want) return same(`歌词本来就${want ? '开着' : '关着'}`)
            state.lyrics = want
            return changed(want ? '歌词打开了' : '歌词关上了')
          }
          if (action.kind === 'set_value' && m?.act === 'menu') {
            if (!MODES.includes(text.trim())) return reject('TARGET_GONE', `“播放模式”里没有“${text}”，只有：${MODES.join('、')}`)
            state.menu = false
            if (state.mode === text.trim()) return same(`播放模式本来就是“${text.trim()}”`)
            state.mode = text.trim()
            return changed(`播放模式变成“${state.mode}”`)
          }
          if (action.kind === 'set_value' && m?.act === 'volume') {
            const n = Number(text.replace('%', ''))
            if (!Number.isFinite(n)) return reject('INVALID_ACTION', `音量要设成数字，不是“${text}”`)
            const v = Math.max(0, Math.min(100, Math.round(n)))
            if (v === state.volume) return same(`音量本来就是 ${v}`)
            state.volume = v
            return changed(`音量变成 ${v}`)
          }
          if (m ? m.act !== 'field' : state.focus !== 'search') return reject('INVALID_ACTION', '这里不能输入文字：先点一个输入框，或者把目标写成输入框')
          if (action.kind === 'set_value' && state.search === text) return same('搜索框本来就是这个内容')
          state.search = action.kind === 'type' ? state.search + text : text
          state.focus = 'search'
          return changed(`搜索框的内容是“${state.search}”`)
        }
        case 'key': {
          const key = String(action.args?.key ?? '').toLowerCase()
          if (/^(?:return|enter)$/.test(key) && state.focus === 'search') return submit()
          if (key === 'space' && state.focus !== 'search') { state.playing = !state.playing; return changed(state.playing ? '接着播放' : '暂停了') }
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
  save()
  return driver
}
