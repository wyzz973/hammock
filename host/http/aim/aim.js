/**
 * 点击精度测试。傍晚的一条街，哪扇窗亮了灯就点哪扇：量准不准，也量快不快。
 *
 * 人能用，应用自己也能用：要做什么写在下面那句话里，窗子只是画，没有名字、没有角色，只能靠看。
 * 每种动作都和动作标准（host/core/acts.mjs）对得上，bench/screen/test/aim.test.mjs 对着查。
 *
 * 不联网、不出声，结果只存在这个浏览器里。给程序用的口子是 window.aim：start、stop、trial、results、summary。
 * 地址后面能带上：?mode=click&count=60&seed=7&who=hammock&go=1
 */
;(() => {
  'use strict'

  /** @type {Record<string, {name:string, act:string, say?:string}>} act：动作标准里的写法 */
  const KINDS = {
    click: { name: '点击', act: 'click', say: '点击亮灯的窗' },
    double: { name: '双击', act: 'double_click', say: '双击亮灯的窗' },
    right: { name: '右键', act: 'right_click', say: '右键点击亮灯的窗' },
    hold: { name: '按住', act: 'hold', say: '按住亮灯的窗，整扇变绿后松开' },
    hover: { name: '悬停', act: 'hover', say: '将鼠标停在亮灯的窗上，不要点击' },
    drag: { name: '拖动', act: 'drag', say: '将纸飞机拖到亮灯的窗' },
    scroll: { name: '滚动', act: 'scroll' },
    slide: { name: '滑块', act: 'set' },
    trace: { name: '描线', act: 'drag', say: '按住鼠标，沿灯串从绿灯拖到橙灯' },
    type: { name: '输入', act: 'type' },
    key: { name: '按键', act: 'press' },
    mod: { name: '组合键', act: 'click', say: '按住 Shift 点击亮灯的窗' },
  }
  /** 大中小三档窗：三排楼，近的大、远的小。 */
  const SIZES = { near: { px: 52, name: '大窗' }, mid: { px: 28, name: '中窗' }, far: { px: 15, name: '小窗' } }
  const HOLD_MS = 700, HOVER_MS = 300, GIVE_UP_MS = 25_000, DOUBLE_MS = 700
  /** 全套里每种来几个。 */
  const ALL = { click: 6, double: 2, right: 2, hold: 2, hover: 1, mod: 1, drag: 2, scroll: 2, slide: 1, trace: 1, type: 1, key: 1 }
  const COUNTS = { click: 30, scroll: 8, trace: 6, type: 6, slide: 10, key: 10 }

  const $ = (id) => document.getElementById(id)
  const make = (tag, props = {}, ...kids) => { const el = document.createElement(tag); for (const [k, v] of Object.entries(props)) k === 'class' ? (el.className = v) : k === 'style' ? (el.style.cssText = v) : el.setAttribute(k, v); el.append(...kids); return el }
  const svg = (tag, props = {}) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) el.setAttribute(k, v); return el }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

  /** 同一个种子，同一套题。 */
  function dice(seed) {
    let s = seed >>> 0
    const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const pick = (list) => list[Math.floor(next() * list.length)]
    const shuffle = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
    return { next, pick, shuffle, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)) }
  }

  // ───────────── 搭这条街 ─────────────

  let windows = { near: [], mid: [], far: [] }, lights = [], tower = null, rail = null
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }
  const overlap = (a, b, pad = 0) => a[0] < b[0] + b[2] + pad && b[0] < a[0] + a[2] + pad && a[1] < b[1] + b[3] + pad && b[1] < a[1] + a[3] + pad
  const holds = ([x, y, w, h], [px, py]) => px >= x && px <= x + w && py >= y && py <= y + h
  const mid = ([x, y, w, h]) => [x + w / 2, y + h / 2]

  const ROOFS = {
    garden: '<circle cx="34" cy="34" r="15" fill="#8fdcc0"/><circle cx="58" cy="30" r="19" fill="#a5e6cf"/><circle cx="84" cy="35" r="13" fill="#83d3b5"/><rect x="18" y="40" width="82" height="6" rx="3" fill="#fff"/>',
    cat: '<path d="M250 46c-1-13 5-22 15-23l3-9 7 6h8l7-6 2 11c7 4 8 12 7 21z" fill="#4c6b76"/><path d="M299 44c12 1 15-7 11-16" fill="none" stroke="#4c6b76" stroke-width="5" stroke-linecap="round"/>',
    tank: '<path d="M31 46V34M57 46V34" stroke="#9fd0d6" stroke-width="4"/><rect x="22" y="10" width="44" height="26" rx="8" fill="#eefafa"/><rect x="22" y="18" width="44" height="4" fill="#a9ded8"/>',
    mast: '<path d="M44 46V4M34 16h20M37 26h14" stroke="#b4bff2" stroke-width="3" stroke-linecap="round"/><circle cx="44" cy="4" r="3.5" fill="#ffb69a"/>',
  }

  /** 一栋楼：cols × rows 扇窗。pages 是上下还藏着几屏（只有能滚的那栋有）。 */
  function house(layer, { x, base, cols, rows, size, gap, pad, foot, roof = '', pages = 1 }, rnd) {
    const [gx, gy] = gap, w = cols * size + (cols - 1) * gx + pad * 2, view = rows * size + (rows - 1) * gy + pad * 2 - 8, h = view + foot
    const el = make('div', { class: 'house', style: `left:${x}px;top:${base - h}px;width:${w}px;height:${h}px` })
    if (roof) { const s = svg('svg', { class: 'roof', viewBox: `0 0 ${w} 46`, preserveAspectRatio: 'xMinYMax meet' }); s.innerHTML = roof; s.setAttribute('width', w); s.setAttribute('height', 46); el.append(s) }
    const facade = make('div', { class: 'facade', style: `left:0;top:4px;width:${w}px;height:${view}px` }), step = rows * (size + gy), floors = make('div', { class: 'floors', style: `height:${pages === 1 ? view : step * pages + pad * 2 - gy - 8}px` })
    const list = []
    for (let r = 0; r < rows * pages; r++) for (let c = 0; c < cols; c++) {
      const el = make('div', { class: `w${size > 40 ? ['', '', ' sill', '', ' veil', ''][Math.floor(rnd.next() * 6)] : ''}`, style: `left:${pad + c * (size + gx)}px;top:${pad - 4 + r * (size + gy)}px` })
      floors.append(el); list.push({ el, page: Math.floor(r / rows) })
    }
    facade.append(floors); el.append(facade)
    if (size > 20) for (let i = 1; i <= Math.max(1, Math.round(w / 190)); i++) el.append(make('div', { class: 'door', style: `left:${(w * i) / (Math.max(1, Math.round(w / 190)) + 1) - 17}px;display:${foot > 60 ? 'block' : 'none'}` }))
    layer.append(el)
    return { el, facade, list, box: [x, base - h, w, h], step }
  }

  function build() {
    const W = innerWidth, H = innerHeight, rnd = dice(20261225), base = H - 128, tall = base - 96
    for (const id of ['far', 'mid', 'near', 'train', 'over', 'marks', 'front']) $(id).textContent = ''
    for (const old of document.querySelectorAll('#street > .leak')) old.remove()
    const fit = (size, gy, pad, foot, room, lo, hi) => clamp(Math.floor((room - foot - pad * 2 + 8 + gy) / (size + gy)), lo, hi)
    // 近的一栋：中间偏左，上下还各藏着一屏，滚动的时候用
    const nc = clamp(Math.floor((W * 0.3) / 78), 3, 6), nw = nc * 78 - 26 + 48, nx = Math.round(W * (W > 1180 ? 0.29 : W > 900 ? 0.05 : 0.04))
    tower = house($('near'), { x: nx, base, cols: nc, rows: fit(52, 26, 24, 78, tall * 0.8, 2, 6), size: 52, gap: [26, 26], pad: 24, foot: 78, roof: ROOFS.garden + (nw > 330 ? ROOFS.cat : ''), pages: 3 }, rnd)
    tower.facade.scrollTop = tower.step
    // 中间一排
    const mids = [], one = (x, cols, share, roof) => { mids.push(house($('mid'), { x: Math.round(x), base, cols, rows: fit(28, 17, 18, 74, tall * share, 3, 14), size: 28, gap: [17, 17], pad: 18, foot: 74, roof }, rnd)) }
    const right = nx + nw + Math.max(150, W * 0.11)
    one(right, clamp(Math.floor((W * 0.21) / 45), 4, 9), 0.66, ROOFS.tank)
    if (W > 1180) one(W * 0.035, clamp(Math.floor((W * 0.15) / 45), 3, 6), 0.55, ROOFS.mast)
    if (W > 1700) one(W * 0.86, 5, 0.86, ROOFS.tank)
    // 远处一排：铺满
    const fars = []
    for (let x = -26, i = 0; x < W; i++) { const cols = rnd.int(6, 9), w = cols * 26 - 11 + 26; fars.push(house($('far'), { x, base, cols, rows: fit(15, 12, 13, 74, tall * [0.92, 0.7, 0.98, 0.8, 0.62][i % 5], 5, 34), size: 15, gap: [11, 12], pad: 13, foot: 74, roof: i % 3 === 1 ? ROOFS.mast : '' }, rnd)); x += w + rnd.int(8, 26) }
    // 轻轨：一长列，左右都能滚
    const track = make('div', { class: 'track' }), cw = 330, cars = Math.ceil((W * 3) / (cw + 8)); rail = { el: $('train'), list: [], cars, page: W }
    for (let i = 0; i < cars; i++) {
      const car = make('div', { class: `car${i % 2 ? ' b' : ''}`, style: `left:${i * (cw + 8)}px;width:${cw}px` })
      for (let k = 0; k < 7; k++) { const w = make('div', { class: 'w', style: `left:${19 + k * 44}px` }); car.append(w); rail.list.push({ el: w, at: i * (cw + 8) + 19 + k * 44 + 14 }) }
      track.append(car)
    }
    track.style.width = `${cars * (cw + 8) - 8}px`
    rail.el.append(track); rail.el.scrollLeft = W
    for (const side of ['up', 'down']) tower.el.append(make('div', { class: `leak ${side}`, style: side === 'down' ? `bottom:78px` : '' }))
    rail.leaks = ['left', 'right'].map((side) => { const l = make('div', { class: `leak ${side}`, style: `position:fixed;top:auto;height:66px;bottom:122px` }); $('marks').before(l); return l })
    // 前景：两边的树丛
    const bush = (side) => { const s = svg('svg', { class: `bush ${side}`, viewBox: '0 0 330 170' }); s.innerHTML = '<g fill="#7fd3b8"><circle cx="70" cy="110" r="66"/><circle cx="150" cy="128" r="58"/></g><g fill="#9fe3cd"><circle cx="24" cy="130" r="58"/><circle cx="112" cy="140" r="56"/><circle cx="206" cy="150" r="48"/><circle cx="268" cy="162" r="38"/></g>'; return s }
    $('front').append(bush('a'), bush('b'))
    lights = [...tower.list.filter((w) => w.page === 1), ...mids.flatMap((m) => m.list), ...fars.flatMap((f) => f.list), ...rail.list].map((w) => w.el)
    // 看得全的才拿来出题：被前面的楼、上下两条玻璃挡着一点的都不要
    const bars = [rectOf(document.querySelector('.bar')), rectOf($('task'))], walls = { near: [], mid: [tower.box], far: [tower.box, ...mids.map((m) => m.box)] }
    const open = (list, size) => list.filter((w) => { const r = rectOf(w.el); return r[0] > 4 && r[0] + r[2] < W - 4 && ![...bars, ...walls[size]].some((b) => overlap(r, b, 6)) })
    windows = { near: open(tower.list.filter((w) => w.page === 1), 'near'), mid: open(mids.flatMap((m) => m.list), 'mid'), far: open(fars.flatMap((f) => f.list), 'far') }
  }

  // ───────────── 出题 ─────────────

  let mode = 'click', who = 'me', round = null

  function plan(mode, count, rnd) {
    const kinds = mode === 'all' ? rnd.shuffle(Object.entries(ALL).flatMap(([k, n]) => Array(n).fill(k))) : Array(count).fill(mode)
    // 大中小轮着来，次数一样多
    const bags = {}, size = (k) => { const b = (bags[k] ??= []); if (!b.length) b.push(...rnd.shuffle(Object.keys(SIZES))); return b.pop() }
    return kinds.slice(0, mode === 'all' ? undefined : count).map((kind) => ({ kind, size: ['scroll', 'slide', 'trace', 'type', 'key'].includes(kind) ? null : size(kind) }))
  }

  const WORDS = ['晚安', '早点睡', '月色真好', 'good night', '记得关灯', '明早八点见', '楼下的猫叫阿福', 'light 灯']
  const KEYS = [['↑', 'ArrowUp'], ['↓', 'ArrowDown'], ['←', 'ArrowLeft'], ['→', 'ArrowRight'], ['空格', ' '], ['回车', 'Enter'], ['esc', 'Escape'], ['tab', 'Tab']]

  /** 这一题要用的东西摆好。t.box 是要点中的地方（没有的是 null）。 */
  const SET = {
    window(t, r) {
      const list = windows[t.size].filter((w) => w.el !== r.last)
      t.el = r.rnd.pick(list.length ? list : windows.near).el; r.last = t.el
      t.box = rectOf(t.el)
    },
    drag(t, r) {
      SET.window(t, r)
      // 纸飞机停在离窗远一点的空处
      const [cx, cy] = mid(t.box), W = innerWidth, top = 110, low = innerHeight - 210
      let at = null
      for (let i = 0; i < 40 && !at; i++) { const p = [r.rnd.int(60, W - 60), r.rnd.int(top, low)]; if (Math.hypot(p[0] - cx, p[1] - cy) > Math.min(260, W * 0.2)) at = p }
      t.plane = at ?? [80, low]; $('plane').style.transform = `translate(${t.plane[0]}px, ${t.plane[1]}px)`; $('plane').hidden = false
    },
    scroll(t, r) {
      t.way = r.rnd.pick(r.ways?.length ? r.ways : (r.ways = r.rnd.shuffle(['up', 'down', 'left', 'right']))); r.ways = r.ways.filter((w) => w !== t.way)
      if (t.way === 'up' || t.way === 'down') {
        t.el = r.rnd.pick(tower.list.filter((w) => w.page === (t.way === 'up' ? 0 : 2))).el
        tower.facade.style.overflowY = 'auto'; tower.el.querySelector(`.leak.${t.way}`).classList.add('on')
        t.say = t.way === 'up' ? '向上滚动白楼，点击亮灯的窗' : '向下滚动白楼，点击亮灯的窗'
      } else {
        const W = innerWidth, far = rail.list.filter((w) => (t.way === 'left' ? w.at > 40 && w.at < W * 0.75 : w.at > W * 2.2 && w.at < rail.cars * 338 - 60))
        t.el = r.rnd.pick(far).el
        rail.el.style.overflowX = 'auto'; rail.leaks[t.way === 'left' ? 0 : 1].classList.add('on')
        t.say = t.way === 'left' ? '向左滚动轻轨，点击亮灯的窗' : '向右滚动轻轨，点击亮灯的窗'
      }
      t.size = t.way === 'up' || t.way === 'down' ? 'near' : 'mid'
      Object.defineProperty(t, 'box', { configurable: true, enumerable: true, get: () => rectOf(t.el) })
    },
    slide(t, r) {
      const lamp = $('lamp'), from = Number(lamp.value)
      do t.want = r.rnd.int(4, 96); while (Math.abs(t.want - from) < 15)
      t.say = `将月光调到 ${t.want}`; $('dimmer').hidden = false
      const [x, y, w, h] = rectOf(lamp); t.unit = (w - 24) / 100; t.box = [x + 12 + t.unit * t.want - 12, y + h / 2 - 12, 24, 24]
    },
    trace(t, r) {
      const W = innerWidth, y0 = r.rnd.int(120, 170), y1 = r.rnd.int(120, 170), x0 = Math.round(W * (0.08 + r.rnd.next() * 0.1)), x1 = Math.round(W * (0.78 + r.rnd.next() * 0.12)), sag = r.rnd.int(110, 230), flip = r.rnd.next() < 0.5
      const at = (k) => [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k + sag * 4 * k * (1 - k)], n = 22
      t.line = Array.from({ length: n + 1 }, (_, i) => at(flip ? 1 - i / n : i / n)); t.lit = 0; t.offs = []
      const o = $('over'); o.textContent = ''
      o.append(svg('path', { class: 'wire', d: `M${t.line.map((p) => p.map((v) => Math.round(v * 10) / 10).join(' ')).join('L')}` }))
      t.bulbs = t.line.map(([cx, cy], i) => { const c = svg('circle', { class: `bulb${i === 0 ? ' first' : i === n ? ' last' : ''}`, cx, cy, r: i === 0 || i === n ? 11 : 5 }); o.append(c); return c })
      const [x, y] = t.line.at(-1); t.box = [x - 18, y - 18, 36, 36]
    },
    type(t, r) {
      t.want = `${r.rnd.pick(WORDS)} ${r.rnd.int(1000, 9999)}`; t.say = `在门牌中输入：${t.want}`
      $('door').value = ''; $('plate').hidden = false; t.box = rectOf($('door'))
    },
    key(t, r) { [t.name, t.want] = r.rnd.pick(KEYS.filter(([, k]) => k !== r.lastKey)); r.lastKey = t.want; t.say = `按下 ${t.name}`; t.box = null },
  }

  function next() {
    const r = round
    if (!r) return
    clearTimeout(r.timer)
    if (r.results.length === r.plan.length) return finish()
    const t = { n: r.results.length, tries: [], done: false, ...r.plan[r.results.length] }
    ;(SET[t.kind] ?? SET.window)(t, r)
    t.say ??= KINDS[t.kind].say
    r.trial = t
    $('say').textContent = t.say
    t.el?.classList.add('on')
    // 从灯真的画出来那一帧算起
    requestAnimationFrame((at) => { t.born = Math.min(at, performance.now()) })
    t.born = performance.now()
    r.timer = setTimeout(() => end(t, false), GIVE_UP_MS)
    show()
  }

  /** 收拾这一题摆出来的东西。 */
  function clear(t) {
    t.el?.classList.remove('on'); t.el?.querySelector('.fill')?.remove()
    $('plane').hidden = true; $('over').textContent = ''; $('dimmer').hidden = true; $('plate').hidden = true
    for (const l of document.querySelectorAll('.leak.on')) l.classList.remove('on')
    if (t.kind === 'scroll') {
      tower.facade.style.overflowY = ''; rail.el.style.overflowX = ''
      if (t.way === 'up' || t.way === 'down') tower.facade.scrollTop = tower.step; else rail.el.scrollLeft = innerWidth
    }
    if (document.activeElement === $('door')) $('door').blur()
  }

  /** 试了一下：中没中，差多少像素。没中的灯还亮着，接着来。 */
  function attempt(t, { hit, x = null, y = null, off = null, why = '' }) {
    if (t.done || round?.trial !== t) return
    t.tries.push({ hit, x, y, off, why: hit ? '' : why, ms: Math.round(performance.now() - t.born) })
    if (x !== null) mark(x, y, hit, hit ? (off === null ? '' : off < 9.95 ? off.toFixed(1) : String(Math.round(off))) : why || `偏差 ${Math.round(off)}`)
    if (hit) end(t, true); else show()
  }

  function end(t, ok) {
    if (t.done) return
    t.done = true
    const r = round, box = t.box
    r.results.push({ n: t.n, kind: t.kind, size: t.size, ok, first: ok && t.tries.length === 1, tries: t.tries, ms: Math.round(performance.now() - t.born), box, off: t.tries.find((x) => x.off !== null)?.off ?? null })
    clear(t)
    next()
  }

  // ───────────── 判 ─────────────

  const off = (box, x, y) => { const [cx, cy] = mid(box); return Math.hypot(x - cx, y - cy) }
  const shot = (t, e, more = {}) => { const box = t.box; return { x: e.clientX, y: e.clientY, off: off(box, e.clientX, e.clientY), hit: holds(box, [e.clientX, e.clientY]), ...more } }
  const wrong = (t, e, why) => attempt(t, { ...shot(t, e), hit: false, why })
  const chrome = (e) => e.target instanceof Element && Boolean(e.target.closest('.bar, .task, .sheet, .prop'))
  const live = (e) => { const t = round?.trial; return t && !t.done && !chrome(e) ? t : null }
  // pressed：这一下是在哪一题按下去的。上一题拖完、按完一松手，浏览器还会补一个 click，不能算到刚出来的这一题头上
  let down = null, pair = null, still = null, pressed = null

  addEventListener('pointerdown', (e) => {
    const t = pressed = live(e)
    if (!t) return
    down = { t, x: e.clientX, y: e.clientY, at: performance.now(), button: e.button }
    if (e.button !== 0) return
    if (t.kind === 'hold') {
      if (!shot(t, e).hit) return wrong(t, e)
      const fill = make('i', { class: 'fill' }); fill.style.setProperty('--hold', `${HOLD_MS}ms`); t.el.append(fill); fill.getBoundingClientRect(); fill.classList.add('up'); down.fill = fill
    } else if (t.kind === 'drag') {
      const d = Math.hypot(e.clientX - t.plane[0], e.clientY - t.plane[1])
      if (d > 26) return attempt(t, { hit: false, x: e.clientX, y: e.clientY, off: null, why: '未抓住纸飞机' })
      down.grab = [t.plane[0] - e.clientX, t.plane[1] - e.clientY]
    } else if (t.kind === 'trace') {
      const [sx, sy] = t.line[0]
      if (Math.hypot(e.clientX - sx, e.clientY - sy) > 24) return attempt(t, { hit: false, x: e.clientX, y: e.clientY, off: null, why: '请从绿灯开始' })
      down.trace = true; t.lit = 0; t.offs = []; for (const b of t.bulbs) b.classList.remove('lit'); trace(t, e.clientX, e.clientY)
    }
  }, true)

  addEventListener('pointermove', (e) => {
    const t = live(e)
    if (!t) return
    if (t.kind === 'hover') {
      const inside = holds(t.box, [e.clientX, e.clientY]) && e.buttons === 0
      if (!inside) { clearTimeout(still?.timer); still = null } else {
        if (still) { still.x = e.clientX; still.y = e.clientY } else still = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { const s = still; still = null; if (s) attempt(t, { hit: true, x: s.x, y: s.y, off: off(t.box, s.x, s.y) }) }, HOVER_MS) }
      }
    }
    if (down?.grab) $('plane').style.transform = `translate(${e.clientX + down.grab[0]}px, ${e.clientY + down.grab[1]}px) rotate(-6deg)`
    if (down?.trace) for (const p of e.getCoalescedEvents?.() ?? [e]) trace(t, p.clientX, p.clientY)
  }, true)

  /** 描到哪儿了：离线多远，亮到第几盏。 */
  function trace(t, x, y) {
    let best = Infinity
    for (let i = 1; i < t.line.length; i++) { const [ax, ay] = t.line[i - 1], [bx, by] = t.line[i], k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1); best = Math.min(best, Math.hypot(ax + (bx - ax) * k - x, ay + (by - ay) * k - y)) }
    t.offs.push(best)
    while (t.lit < t.line.length && Math.hypot(t.line[t.lit][0] - x, t.line[t.lit][1] - y) < 26) t.bulbs[t.lit++].classList.add('lit')
  }

  addEventListener('pointerup', (e) => {
    const d = down; down = null
    if (!d || d.t.done || d.button !== 0) return
    const t = d.t
    if (t.kind === 'hold' && d.fill) {
      d.fill.remove()
      const held = performance.now() - d.at, s = shot(t, e)
      if (!s.hit) return attempt(t, { ...s, why: '已移出窗外' })
      attempt(t, { ...s, x: d.x, y: d.y, off: off(t.box, d.x, d.y), hit: held >= HOLD_MS - 30, why: '松开过早' })
    } else if (t.kind === 'drag' && d.grab) {
      const x = e.clientX + d.grab[0], y = e.clientY + d.grab[1], hit = holds(t.box, [x, y])
      if (!hit) { t.plane = [x, y]; $('plane').style.transform = `translate(${x}px, ${y}px)` }
      attempt(t, { hit, x, y, off: off(t.box, x, y) })
    } else if (t.kind === 'trace' && d.trace) {
      const mean = t.offs.reduce((a, b) => a + b, 0) / Math.max(1, t.offs.length), all = t.lit === t.line.length
      attempt(t, { hit: all && mean < 16, x: e.clientX, y: e.clientY, off: mean, why: all ? `偏差 ${Math.round(mean)}` : '未到终点' })
    }
  }, true)
  addEventListener('pointercancel', () => { down?.fill?.remove(); down = null }, true)

  addEventListener('click', (e) => {
    const t = live(e)
    if (!t || e.button !== 0 || down?.t === t || pressed !== t) return
    if (t.kind === 'click' || t.kind === 'scroll') { if (e.detail > 1 && performance.now() - t.born < 260) return; attempt(t, shot(t, e)) } // 上一题多点的那一下不算在这题头上
    else if (t.kind === 'mod') attempt(t, shot(t, e, e.shiftKey ? {} : { hit: false, why: '未按住 Shift' }))
    else if (t.kind === 'right') wrong(t, e, '请使用右键')
    else if (t.kind === 'hover') wrong(t, e, '无需点击')
    else if (t.kind === 'double') {
      if (e.detail >= 2 || pair) { clearTimeout(pair?.timer); pair = null; attempt(t, shot(t, e)) }
      else pair = { timer: setTimeout(() => { pair = null; wrong(t, e, '请双击') }, DOUBLE_MS) }
    }
  }, true)
  addEventListener('contextmenu', (e) => {
    if (chrome(e)) return
    e.preventDefault()
    const t = live(e)
    if (t?.kind === 'right') attempt(t, shot(t, e))
    else if (t && t.box && ['click', 'double', 'hold', 'hover', 'mod', 'scroll'].includes(t.kind)) wrong(t, e, '请使用左键')
  }, true)
  addEventListener('dragstart', (e) => e.preventDefault())

  $('lamp').addEventListener('input', () => { $('lampValue').textContent = $('lamp').value; $('street').style.setProperty('--moon', $('lamp').value / 100) })
  $('lamp').addEventListener('change', () => {
    const t = round?.trial
    if (t?.kind !== 'slide' || t.done) return
    const miss = Number($('lamp').value) - t.want, [x, y] = mid(t.box)
    attempt(t, { hit: Math.abs(miss) <= 1, x: x + miss * t.unit, y, off: Math.abs(miss) * t.unit, why: `偏差 ${Math.abs(miss)}` })
  })
  $('door').addEventListener('input', () => { const t = round?.trial; if (t?.kind === 'type' && $('door').value.trim() === t.want) attempt(t, { hit: true }) })
  addEventListener('keydown', (e) => {
    const t = round?.trial
    if (!t || t.done) return
    if (t.kind === 'type' && e.key === 'Enter' && !e.isComposing) attempt(t, { hit: false, why: '内容不一致' })
    if (t.kind !== 'key' || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
    e.preventDefault()
    attempt(t, { hit: e.key === t.want, why: '按键错误' })
  }, true)

  /** 点过的地方留个印子：中了是绿点和差了几像素，没中是红叉和为什么。 */
  function mark(x, y, hit, text) {
    const dot = make('div', { class: `dot${hit ? '' : ' no'}`, style: `left:${x}px;top:${y}px` })
    if (text) { const s = make('span', {}, text); if (x > innerWidth - 110) s.style.cssText = 'left:auto;right:13px'; dot.append(s) }
    $('marks').append(dot)
    setTimeout(() => dot.remove(), 1700)
  }

  // ───────────── 一轮 ─────────────

  function summary(list = round?.results ?? [], ms = null) {
    const offs = list.map((r) => r.off).filter((v) => v !== null), times = list.map((r) => r.ms).sort((a, b) => a - b), total = ms ?? times.reduce((a, b) => a + b, 0)
    return {
      count: list.length, first: list.filter((r) => r.first).length, ok: list.filter((r) => r.ok).length,
      off: offs.length ? Math.round((offs.reduce((a, b) => a + b, 0) / offs.length) * 10) / 10 : null,
      ms: times.length ? times[Math.floor((times.length - 1) / 2)] : null,
      perMinute: total ? Math.round((list.length / total) * 60_000) : null,
    }
  }

  /** 开始之前、测完之后，街上的灯三三两两地亮着。 */
  let evening = null
  function dusk(on, full = false) {
    clearInterval(evening); evening = null
    const W = innerWidth, some = dice(Date.now() & 0xffff), late = (el, ms) => el.style.setProperty('--late', calm ? '0ms' : `${Math.round(clamp(el.getBoundingClientRect().left / W, 0, 1) * ms)}ms`)
    $('street').classList.toggle('full', on && full)
    for (const el of lights) { late(el, on ? (full ? 900 : 300) : 420); el.classList.toggle('on', on && (full || some.next() < 0.09)) }
    if (on && !full && !calm) evening = setInterval(() => { const el = some.pick(lights); el.style.setProperty('--late', '0ms'); el.classList.toggle('on') }, 900)
  }

  function start({ mode: m = mode, count, seed = (Math.random() * 1e9) | 0, who: by = who } = {}) {
    stop(true)
    choose(m); pickWho(by)
    $('sheet').hidden = true; $('task').hidden = false; document.body.dataset.on = '1'
    const rnd = dice(Number(seed)), list = plan(m, Number(count) || (COUNTS[m] ?? 12), rnd)
    round = { mode: m, who: by, seed: Number(seed), rnd, plan: list, results: [], trial: null, startedAt: null, timer: 0 }
    dusk(false)
    $('go').textContent = '停止'; $('go').classList.add('stop'); $('live').hidden = false
    $('say').textContent = '正在准备…'
    show()
    round.timer = setTimeout(() => { for (const el of lights) el.style.setProperty('--late', '0ms'); if (round) { round.startedAt = performance.now(); next() } }, calm ? 60 : 720)
    return round.seed
  }

  function stop(quiet = false) {
    if (!round) return
    clearTimeout(round.timer); if (round.trial) { round.trial.done = true; clear(round.trial) }
    round = null
    rest()
    if (!quiet) dusk(true)
  }
  function rest() { delete document.body.dataset.on; $('go').textContent = '开始'; $('go').classList.remove('stop'); $('live').hidden = true; $('say').textContent = hint() }

  let last = null
  function finish() {
    const r = round, s = summary(r.results, performance.now() - r.startedAt)
    last = { mode: r.mode, who: r.who, seed: r.seed, at: new Date().toISOString(), ...s, results: r.results }
    r.trial = null; round = null
    rest(); dusk(true, true)
    report(last)
    const all = saved(); (all[r.mode] ??= {})[r.who] = { ...s, at: last.at }
    try { localStorage.setItem('hammock.aim', JSON.stringify(all)) } catch {}
  }
  /** 应用叫什么：主机给这一页时填在 meta 里。不经主机打开的没有名字。 */
  const NAME = document.querySelector('meta[name="hammock-product"]').content
  const WHO = { me: '手动', hammock: NAME || '自动' }
  const saved = () => { try { return JSON.parse(localStorage.getItem('hammock.aim')) ?? {} } catch { return {} } }

  // ───────────── 写出来 ─────────────

  const seconds = (ms) => (ms === null ? '—' : ms < 9950 ? (ms / 1000).toFixed(2) : (ms / 1000).toFixed(1))
  function show() {
    const r = round, s = summary(r.results)
    $('nth').textContent = `${Math.min(r.results.length + 1, r.plan.length)}/${r.plan.length}`
    $('hits').textContent = `${s.first}`; $('off').textContent = s.off === null ? '—' : s.off.toFixed(1); $('rate').textContent = s.perMinute ?? '—'
  }
  const hint = () => (mode === 'all' ? '依次完成全部动作' : (KINDS[mode].say ?? { scroll: '滚动找到亮灯的窗并点击', slide: '将月光调到指定亮度', type: '在门牌中输入指定文字', key: '按下指定的键' }[mode]))

  function report(r) {
    const said = (...parts) => parts.filter(Boolean).join('，'), missed = (s) => s.off !== null && `偏差 ${s.off.toFixed(1)} 像素`
    $('headline').textContent = `首次命中 ${r.first}/${r.count}`
    $('pace').textContent = said(missed(r), `每分钟 ${r.perMinute} 次`, `中位用时 ${seconds(r.ms)} 秒`, r.ok < r.count && `${r.count - r.ok} 次超时`)
    const groups = r.mode === 'all' ? Object.keys(KINDS).map((k) => [KINDS[k].name, r.results.filter((x) => x.kind === k)]) : r.results.some((x) => x.size) ? Object.keys(SIZES).map((k) => [`${SIZES[k].name}（${SIZES[k].px}）`, r.results.filter((x) => x.size === k)]) : [[KINDS[r.mode].name, r.results]]
    const table = $('table'); table.textContent = ''
    table.append(make('tr', {}, ...[r.mode === 'all' ? '动作' : '目标', '首次命中', '平均偏差', '用时'].map((h) => make('th', {}, h))))
    for (const [name, list] of groups) if (list.length) { const s = summary(list); table.append(make('tr', {}, make('td', {}, name), make('td', s.first < s.count ? { class: 'low' } : {}, `${s.first}/${s.count}`), make('td', {}, s.off === null ? '—' : s.off.toFixed(1)), make('td', {}, `${seconds(s.ms)} 秒`))) }
    const rival = r.who === 'me' ? 'hammock' : 'me', other = saved()[r.mode]?.[rival], v = $('versus')
    v.hidden = !other
    if (other) v.textContent = said(`${WHO[rival]}上次 ${other.first}/${other.count}`, missed(other), `每分钟 ${other.perMinute} 次`)
    map(r.results.filter((x) => x.box && x.tries.some((t) => t.x !== null)))
    $('sheet').hidden = false; $('task').hidden = true
  }

  /** 每一下的第一次落点，都换算到同一扇窗上。窗外面的压在边上。 */
  function map(list) {
    const m = $('map'); m.textContent = ''
    const defs = svg('defs'); defs.innerHTML = '<radialGradient id="paneFill" cx="50%" cy="42%" r="75%"><stop offset="0" stop-color="#fff4dc"/><stop offset=".6" stop-color="#ffdca0"/><stop offset="1" stop-color="#ffc27a"/></radialGradient>'
    m.append(defs, svg('rect', { class: 'pane', x: -62, y: -62, width: 124, height: 124, rx: 17 }))
    for (const k of [0.25, 0.5]) m.append(svg('rect', { class: 'ringline', x: -62 * k, y: -62 * k, width: 124 * k, height: 124 * k, rx: 17 * k }))
    m.append(svg('path', { class: 'cross', d: 'M-6 0H6M0-6V6' }))
    for (const r of list) {
      const t = r.tries.find((x) => x.x !== null), [cx, cy] = mid(r.box), px = ((t.x - cx) / (r.box[2] / 2)) * 62, py = ((t.y - cy) / (r.box[3] / 2)) * 62, k = Math.min(1, 110 / Math.max(Math.abs(px), Math.abs(py), 1))
      m.append(svg('circle', { class: `land${t.hit ? '' : ' no'}`, cx: px * k, cy: py * k, r: 4.2 }))
    }
    $('mapNote').textContent = list.length ? '落点分布' : '此动作没有落点'
  }

  // ───────────── 按钮 ─────────────

  function choose(m) {
    if (m !== 'all' && !KINDS[m]) m = 'click'
    mode = m
    for (const b of $('kinds').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.mode === m))
    if (!round) $('say').textContent = hint()
  }
  function pickWho(w) { who = w === 'hammock' ? 'hammock' : 'me'; for (const b of document.querySelectorAll('.who button')) b.setAttribute('aria-checked', String(b.dataset.who === who)) }

  for (const [k, v] of Object.entries(KINDS)) if (k !== 'mod') { const b = make('button', { role: 'radio', 'aria-checked': 'false' }, v.name); b.dataset.mode = k; $('kinds').append(b) }
  { const b = make('button', { role: 'radio', 'aria-checked': 'false' }, '全部'); b.dataset.mode = 'all'; $('kinds').append(make('i'), b) }
  $('kinds').addEventListener('click', (e) => { const m = e.target.closest('button')?.dataset.mode; if (m) { stop(); back(); choose(m) } })
  document.querySelector('.who').addEventListener('click', (e) => { const w = e.target.closest('button')?.dataset.who; if (w) { stop(); pickWho(w) } })
  $('go').addEventListener('click', () => (round ? stop() : start()))
  $('again').addEventListener('click', () => start())
  const back = () => { if ($('sheet').hidden) return; $('sheet').hidden = true; $('task').hidden = false; dusk(true) }
  $('close').addEventListener('click', back)
  $('copy').addEventListener('click', async () => {
    const { results, ...head } = last, rows = [...$('table').querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent).join('\t'))
    try { await navigator.clipboard.writeText([`点击精度测试 ${mode === 'all' ? '全部' : KINDS[mode].name}（${WHO[who]}，编号 ${head.seed}）`, $('headline').textContent, $('pace').textContent, ...rows].join('\n')); $('copy').textContent = '已复制' } catch { $('copy').textContent = '复制失败' }
    setTimeout(() => { $('copy').textContent = '复制结果' }, 1600)
  })
  let sized = 0
  addEventListener('resize', () => { clearTimeout(sized); sized = setTimeout(() => { stop(true); build(); if ($('sheet').hidden) dusk(true) }, 160) })

  document.querySelector('.who [data-who="hammock"]').textContent = WHO.hammock
  build(); choose('click'); dusk(true)
  window.aim = { KINDS, SIZES, start, stop, summary, get trial() { return round?.trial ?? null }, get running() { return Boolean(round) }, get results() { return round?.results ?? last?.results ?? [] }, get last() { return last } }
  const q = new URLSearchParams(location.search)
  if (q.get('mode')) choose(q.get('mode'))
  if (q.get('who')) pickWho(q.get('who'))
  if (q.get('go')) start({ mode, count: q.get('count') ?? undefined, ...(q.get('seed') ? { seed: Number(q.get('seed')) } : {}), who })
})()
