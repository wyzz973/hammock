/**
 * 假桌面的内核：窗口、菜单栏、程序坞、桌面图标、菜单、对话框、通知、搜索框、假指针。
 * 应用在 apps/ 里，用 Desk.app({...}) 登记；它们只管自己窗口里的东西，状态放在 app.data 里，判对错时直接查。
 *
 * 几条规矩：
 * - 下拉、右键菜单、提示都自己画：无窗口模式里拍不到系统画的那种。
 * - 剪贴板自己存（Desk.clipboard），从不碰系统的。
 * - 不用模糊滤镜：这里全靠处理器画，一块模糊能让一帧多花几十毫秒。
 */
(() => {
  const boot = window.__desk ?? {}
  const born = performance.now()
  const $ = (sel, root = document) => root.querySelector(sel)
  const SVG_TAGS = new Set(['svg', 'path', 'circle', 'rect', 'line', 'g', 'polyline', 'polygon', 'text', 'ellipse'])

  /** 造一个元素：h('div', { class, style, onclick, 'aria-label' }, 子元素…)。空的子元素跳过。 */
  function h(tag, props, ...kids) {
    const el = SVG_TAGS.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag)
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v === undefined || v === null || v === false) continue
      if (k === 'style' && typeof v === 'object') Object.assign(el.style, v)
      else if (k === 'html') el.innerHTML = v
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
      else if (k === 'value' && 'value' in el) el.value = v
      else el.setAttribute(k, v === true ? '' : v)
    }
    const add = (kid) => { if (Array.isArray(kid)) kid.forEach(add); else if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : String(kid)) }
    kids.forEach(add)
    return el
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
  const hash = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7)
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  const Desk = window.Desk = {
    h, $, clamp, sleep, hash,
    W: 1512, H: 982, MENUBAR: 32,
    apps: new Map(), stack: [], frontApp: null, clipboard: '', log: [], nextId: 100,
    /** 系统层面的开关，系统设置、控制中心、菜单栏图标共用。 */
    sys: { wifi: true, bluetooth: true, volume: 45, muted: false, brightness: 70, dark: false, focus: false, locked: false, ...(boot.sys ?? {}) },
    /** 假桌面的钟：从给定的时刻走起，和真的钟无关。 */
    now: () => (boot.now ?? Date.now()) + (performance.now() - born),
    today() { const d = new Date(Desk.now()); d.setHours(0, 0, 0, 0); return d },
    note(what, detail = {}) { Desk.log.push({ t: Date.now(), what, ...detail }) },
    watchers: new Set(),
    /** 系统开关变了，通知用到它的界面重画。 */
    /** 动了音量，静音就取消，除非一起说了要静音。 */
    setSys(patch) { if ('volume' in patch) patch = { muted: false, ...patch }; Object.assign(Desk.sys, patch); Desk.note('sys', patch); for (const fn of Desk.watchers) fn() },
  }

  // ───────────────────────── 应用和窗口

  /**
   * 登记一个应用。
   * spec { id, name, en, aliases, icon(svg), size [w, h], at [x, y], resident（一直在运行）, dock（在程序坞里）, launchMs,
   *        data（初始状态）, open(win, args), menus(win), blind（画布应用：控件树里什么都没有） }
   */
  Desk.app = (spec) => {
    const app = { aliases: [], size: [860, 560], dock: true, pid: 400 + Desk.apps.size * 7, running: Boolean(spec.resident), wins: [], ...spec }
    app.data = { ...structuredClone(spec.data ?? {}), ...(boot.data?.[spec.key] ?? {}) }
    Desk.apps.set(app.id, app)
    return app
  }
  Desk.appBy = (key) => [...Desk.apps.values()].find((a) => a.key === key)

  class Win {
    constructor(app, { title = app.name, size = app.size, at = app.at, args } = {}) {
      this.id = String(++Desk.nextId); this.app = app; this.title = title; this.args = args
      const n = app.wins.length
      const [w, hgt] = size
      const spot = at ?? [120 + (hash(app.id) % 7) * 46, 70 + (hash(app.id) % 5) * 26]
      this.x = clamp(spot[0] + n * 28, 0, Desk.W - 200); this.y = clamp(spot[1] + n * 28, Desk.MENUBAR, Desk.H - 200)
      this.w = Math.min(w, Desk.W); this.h = Math.min(hgt, Desk.H - Desk.MENUBAR - 8)
      this.minimized = false; this.full = null; this.lastFocus = null
      this.body = h('div', { class: 'win-body' })
      // 名字和真驱动报的一样，带着“窗口”两个字：不然和标签页的 × 分不清
      this.lights = h('div', { class: 'lights' },
        h('button', { class: 'light close', 'aria-label': '关闭窗口', onclick: () => this.close() }, h('i', {}, '×')),
        h('button', { class: 'light mini', 'aria-label': '最小化窗口', onclick: () => this.minimize() }, h('i', {}, '–')),
        h('button', { class: 'light zoom', 'aria-label': '缩放窗口', onclick: () => this.zoom() }, h('i', {}, '+')))
      this.el = h('div', { class: `win app-${app.key}`, 'data-win': this.id, role: 'window' }, this.body, this.lights,
        ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => h('div', { class: `grip ${d}`, 'data-grip': d })))
      this.place()
      this.el.addEventListener('mousedown', (e) => this.#press(e))
      this.el.addEventListener('dblclick', (e) => { if (e.target.closest('[data-drag]') && !e.target.closest('button,input,[role]:not(.win),a')) this.zoom() })
      $('#windows').append(this.el)
      app.wins.push(this); Desk.stack.push(this)
    }

    place() {
      Object.assign(this.el.style, { left: `${Math.round(this.x)}px`, top: `${Math.round(this.y)}px`, width: `${Math.round(this.w)}px`, height: `${Math.round(this.h)}px` })
    }

    #press(e) {
      if (e.button !== 0) return
      const grip = e.target.dataset?.grip
      if (grip) return this.#resize(e, grip)
      const area = e.target.closest('[data-drag]')
      if (!area || e.target.closest('button,input,textarea,a,[role=button],[role=tab],[role=textbox],[role=slider],[contenteditable],[data-nodrag]')) return
      const from = { x: this.x, y: this.y }
      Desk.drag(e, { move: (dx, dy) => { this.full = null; this.x = clamp(from.x + dx, 80 - this.w, Desk.W - 80); this.y = clamp(from.y + dy, Desk.MENUBAR, Desk.H - 60); this.place() } })
    }

    #resize(e, dir) {
      const from = { x: this.x, y: this.y, w: this.w, h: this.h }
      const [minW, minH] = this.app.min ?? [360, 240]
      Desk.drag(e, { move: (dx, dy) => {
        if (dir.includes('e')) this.w = Math.max(minW, from.w + dx)
        if (dir.includes('s')) this.h = Math.max(minH, from.h + dy)
        if (dir.includes('w')) { this.w = Math.max(minW, from.w - dx); this.x = from.x + from.w - this.w }
        if (dir.includes('n')) { this.h = Math.max(minH, from.h - dy); this.y = Math.max(Desk.MENUBAR, from.y + from.h - this.h) }
        this.full = null; this.place(); this.onresize?.()
      } })
    }

    setTitle(title) { this.title = title; const el = $('.win-title', this.el); if (el) el.textContent = title }

    raise() { Desk.raise(this); return this }

    close() {
      if (this.onclose?.() === false) return
      this.gone = true
      this.el.classList.add('closing')
      Desk.stack = Desk.stack.filter((w) => w !== this)
      this.app.wins = this.app.wins.filter((w) => w !== this)
      setTimeout(() => this.el.remove(), 130)
      Desk.note('window.close', { app: this.app.key })
      Desk.settle()
    }

    minimize() {
      this.minimized = true
      this.el.classList.add('minimized')
      Desk.note('window.minimize', { app: this.app.key })
      Desk.settle()
    }

    restore() { this.minimized = false; this.el.classList.remove('minimized'); this.raise() }

    zoom() {
      if (this.full) { Object.assign(this, this.full); this.full = null }
      else { this.full = { x: this.x, y: this.y, w: this.w, h: this.h }; Object.assign(this, { x: 0, y: Desk.MENUBAR, w: Desk.W, h: Desk.H - Desk.MENUBAR - 84 }) }
      this.place(); this.onresize?.(); Desk.note('window.zoom', { app: this.app.key, on: Boolean(this.full) })
    }
  }
  Desk.Win = Win

  /** 按下后跟着走，直到松开。move(dx, dy, e)、end(e)。 */
  /** 跟着鼠标走，直到松开。every：浏览器一帧里合并掉的那几下也要，画线少了折角就走样。 */
  Desk.drag = (e, { move, end, every = false }) => {
    e.preventDefault()
    const x0 = e.clientX, y0 = e.clientY, moving = every ? 'pointermove' : 'mousemove'
    const onMove = (ev) => { for (const p of every ? ev.getCoalescedEvents() : [ev]) move?.(p.clientX - x0, p.clientY - y0, p) }
    const onUp = (ev) => { removeEventListener(moving, onMove, true); removeEventListener('mouseup', onUp, true); end?.(ev) }
    addEventListener(moving, onMove, true); addEventListener('mouseup', onUp, true)
  }

  const shown = () => Desk.stack.filter((w) => !w.minimized && !w.app.hidden)
  /** 最前面的窗口：最前面那个应用最上面的窗口。 */
  Desk.front = () => shown().filter((w) => w.app === Desk.frontApp).at(-1) ?? null

  /** 关掉、收起一个窗口之后，把焦点交给下一个。 */
  Desk.settle = () => {
    const next = Desk.front()
    if (next) return Desk.raise(next)
    restack(); renderBar(); renderDock()
  }

  function restack() {
    Desk.stack.forEach((w, i) => { w.el.style.zIndex = 10 + i; w.el.classList.toggle('front', w === Desk.front()) ; w.el.classList.toggle('minimized', w.minimized || Boolean(w.app.hidden)) })
  }

  Desk.raise = (win) => {
    const was = Desk.front()
    if (was && was !== win && was.el.contains(document.activeElement)) { was.lastFocus = document.activeElement; document.activeElement.blur() }
    win.app.hidden = false
    win.minimized = false
    Desk.stack = [...Desk.stack.filter((w) => w !== win), win]
    Desk.frontApp = win.app
    restack(); renderBar(); renderDock()
    if (was !== win && win.lastFocus?.isConnected && !win.el.contains(document.activeElement)) win.lastFocus.focus({ preventScroll: true })
  }

  /** 把应用拿到最前面；不在运行就启动。返回它的窗口（启动要 0.3 到 0.8 秒，图标会跳）。 */
  Desk.launch = async (app, args = {}) => {
    const wasRunning = app.running
    if (!wasRunning) {
      app.launching ??= (async () => {
        renderDock()
        $(`[data-dock="${app.key}"]`)?.classList.add('bounce')
        await sleep(app.launchMs ?? 300 + (hash(app.id) % 500))
        app.running = true
        $(`[data-dock="${app.key}"]`)?.classList.remove('bounce')
      })()
      await app.launching
      app.launching = null
    }
    app.hidden = false
    let win = app.wins.find((w) => !w.minimized) ? app.wins.filter((w) => !w.minimized).at(-1) : app.wins.at(-1)
    if (!win || args.fresh) win = Desk.openWindow(app, args)
    else { if (win.minimized) win.restore(); for (const w of app.wins.filter((x) => !x.minimized && x !== win)) Desk.raise(w); Desk.raise(win); app.reopen?.(win, args) }
    Desk.note('app.front', { app: app.key, launched: !wasRunning })
    return win
  }

  Desk.openWindow = (app, args = {}) => {
    const win = new Win(app, { ...args, args })
    app.running = true
    app.open(win, args)
    win.el.classList.add('opening')
    setTimeout(() => win.el.classList.remove('opening'), 200)
    Desk.raise(win)
    return win
  }

  Desk.quit = (app) => { for (const w of [...app.wins]) w.close(); if (!app.resident) app.running = false; if (Desk.frontApp === app) { Desk.frontApp = Desk.appBy('finder') ?? null; const next = shown().at(-1); if (next) Desk.raise(next); else Desk.settle() } renderDock(); Desk.note('app.quit', { app: app.key }) }

  /** 用户嘴里的名字找应用：全名、英文名、别名、bundle id，大小写和空格不计较。 */
  Desk.findApp = (name) => {
    const plain = (s) => String(s ?? '').toLowerCase().replace(/[\s·.\-_]+/g, '')
    const all = [...Desk.apps.values()]
    const names = (a) => [a.id, a.name, a.en, ...a.aliases].map(plain).filter(Boolean)
    const want = plain(name)
    const hit = all.find((a) => names(a).includes(want))
    if (hit) return { app: hit }
    const near = all.map((a) => ({ a, score: Math.max(...names(a).map((n) => (n.includes(want) || want.includes(n) ? 2 : [...want].filter((c) => n.includes(c)).length / Math.max(want.length, 1)))) })).filter((x) => x.score > 0.4).sort((x, y) => y.score - x.score).slice(0, 5).map((x) => ({ name: x.a.name, bundleId: x.a.id }))
    return { app: null, near }
  }

  // ───────────────────────── 菜单

  let menus = []       // 开着的菜单，从上级到下级
  let menuOwner = null // 菜单栏上哪一个标题开着

  Desk.closeMenus = () => { for (const m of menus) m.remove(); menus = []; menuOwner = null; for (const el of document.querySelectorAll('.bar-item.open,[data-popup-open]')) { el.classList.remove('open'); el.removeAttribute('data-popup-open') } }

  /**
   * 弹出一个菜单。items：{ title, key（快捷键）, checked, disabled, run, items（子菜单）, danger } 或 '-'（分隔线）。
   * at：{ x, y }；level 是第几级。
   */
  /**
   * over：下拉框用。现在这一项（checked 的）压在按钮上，别的往上下排开；露不下的收在屏幕里，用滚轮滚，两头有小箭头。
   */
  Desk.menu = (items, { x, y, minWidth = 180, level = 0, label = '菜单', cls = '', over = null }) => {
    if (level === 0) Desk.closeMenus()
    for (const m of menus.splice(level)) m.remove()
    const list = h('div', { class: 'menu-rows' }, items.filter(Boolean).map((it) => {
      if (it === '-') return h('div', { class: 'menu-line', role: 'separator' })
      const row = h('div', { class: `menu-item${it.disabled ? ' off' : ''}${it.danger ? ' danger' : ''}`, role: it.checked === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-label': it.title, 'aria-disabled': it.disabled ? 'true' : null, 'aria-checked': it.checked === undefined ? null : String(Boolean(it.checked)) },
        h('span', { class: 'menu-tick' }, it.checked ? '✓' : ''), it.swatch ? h('span', { class: 'menu-swatch', style: { background: it.swatch } }) : null, h('span', { class: 'menu-title' }, it.title), h('span', { class: 'menu-key' }, it.items ? '›' : it.key ?? ''))
      row.addEventListener('mouseenter', () => {
        for (const r of list.children) r.classList.remove('hot')
        if (!it.disabled) row.classList.add('hot')
        if (it.items) { const r = row.getBoundingClientRect(); Desk.menu(it.items, { x: r.right - 4, y: r.top - 5, level: level + 1, label: it.title }) } else for (const m of menus.splice(level + 1)) m.remove()
      })
      row.addEventListener('mouseleave', () => { if (!it.items) row.classList.remove('hot') })
      row.addEventListener('click', () => { if (it.disabled || it.items) return; row.classList.add('hot'); setTimeout(() => { Desk.closeMenus(); it.run?.() }, 50) })
      return row
    }))
    const more = ['⌃', '⌄'].map((arrow, i) => { const a = h('div', { class: 'menu-more', 'aria-hidden': 'true' }, arrow); let timer = null; a.addEventListener('mouseenter', () => { timer = setInterval(() => (a.isConnected ? list.scrollBy(0, i ? 25 : -25) : clearInterval(timer)), 60) }); a.addEventListener('mouseleave', () => clearInterval(timer)); return a })
    const el = h('div', { class: `menu ${cls}`, role: 'menu', 'aria-label': label, style: { minWidth: `${minWidth}px` } }, more[0], list, more[1])
    $('#popups').append(el)
    const r = el.getBoundingClientRect()
    el.style.left = `${clamp(x + r.width > Desk.W - 6 && level ? x - r.width - $('.menu', $('#popups')).offsetWidth + 8 : x, 4, Desk.W - r.width - 6)}px`
    const low = Desk.MENUBAR + 2, high = Desk.H - 8, on = Math.max(0, items.findIndex((it) => it?.checked))
    let top = over ? over.top + over.height / 2 - 5 - (list.children[on].offsetTop - list.offsetTop) - list.children[on].offsetHeight / 2 : clamp(y, 4, Math.max(4, Desk.H - r.height - 8))
    if (top < (over ? low : 4) || top + r.height > high) {
      el.classList.add('long') // 两头各让出一条给箭头
      top -= 16
      const from = Math.max(top, over ? low : 4)
      el.style.height = `${Math.min(top + r.height + 32, high) - from}px`
      list.scrollTop = from - top
      top = from
      const tell = () => { more[0].classList.toggle('on', list.scrollTop > 1); more[1].classList.toggle('on', list.scrollTop < list.scrollHeight - list.clientHeight - 1) }
      list.addEventListener('scroll', tell); tell()
    }
    el.style.top = `${top}px`
    menus[level] = el
    return el
  }

  /** 右键菜单：在应用里 el.addEventListener('contextmenu', (e) => Desk.context(e, items))。 */
  Desk.context = (e, items) => { e.preventDefault(); e.stopPropagation(); Desk.menu(items, { x: e.clientX + 1, y: e.clientY + 1, label: '右键菜单' }) }

  // ───────────────────────── 菜单栏

  const editMenu = () => ({ title: '编辑', items: [
    { title: '撤销', key: '⌘Z', run: () => Desk.edit('undo') }, { title: '重做', key: '⇧⌘Z', run: () => Desk.edit('redo') }, '-',
    { title: '剪切', key: '⌘X', run: () => Desk.edit('cut') }, { title: '拷贝', key: '⌘C', run: () => Desk.edit('copy') }, { title: '粘贴', key: '⌘V', run: () => Desk.edit('paste') }, { title: '全选', key: '⌘A', run: () => Desk.edit('selectAll') }] })

  function barMenus() {
    const app = Desk.frontApp
    if (!app) return []
    const win = Desk.front()
    const own = app.menus?.(win) ?? []
    const named = (t) => own.find((m) => m.title === t)
    const rest = own.filter((m) => !['文件', '编辑', '窗口', '帮助'].includes(m.title))
    return [
      { title: app.name, strong: true, items: [{ title: `关于${app.name}`, run: () => Desk.alert({ title: app.name, text: '版本 1.0', buttons: ['好'] }) }, '-', app.settings ? { title: '设置…', key: '⌘,', run: () => app.settings(win) } : { title: '设置…', disabled: true }, '-', { title: `隐藏${app.name}`, key: '⌘H', run: () => Desk.hide(app) }, '-', { title: `退出${app.name}`, key: '⌘Q', disabled: app.key === 'finder', run: () => Desk.quit(app) }] },
      named('文件') ?? { title: '文件', items: [{ title: '新建窗口', key: '⌘N', run: () => Desk.openWindow(app, {}) }, '-', { title: '关闭窗口', key: '⌘W', disabled: !win, run: () => win?.close() }] },
      named('编辑') ?? editMenu(), ...rest,
      named('窗口') ?? { title: '窗口', items: [{ title: '最小化', key: '⌘M', disabled: !win, run: () => win?.minimize() }, { title: '缩放', disabled: !win, run: () => win?.zoom() }, '-', ...app.wins.map((w) => ({ title: w.title, checked: w === win, run: () => Desk.raise(w) }))] },
      { title: '帮助', items: [{ title: `${app.name}使用手册`, disabled: true }] },
    ]
  }

  const appleMenu = () => [
    { title: '关于本机', run: () => Desk.alert({ title: 'MacBook Pro', text: '芯片 M5　内存 24 GB　macOS 27.0', buttons: ['好'] }) }, '-',
    { title: '系统设置…', run: () => Desk.launch(Desk.appBy('settings')) }, '-', { title: '强制退出…', disabled: true }, '-',
    { title: '睡眠', disabled: true }, { title: '重新启动…', disabled: true }, { title: '关机…', disabled: true }, '-', { title: '锁定屏幕', key: '⌃⌘Q', run: () => Desk.lock(true) }]

  function openBar(el, items) {
    const same = menuOwner === el
    Desk.closeMenus()
    if (same) return
    const r = el.getBoundingClientRect()
    Desk.menu(items(), { x: r.left - 2, y: Desk.MENUBAR, minWidth: 210, label: el.getAttribute('aria-label') })
    menuOwner = el; el.classList.add('open')
  }

  function renderBar() {
    const bar = $('#menubar')
    if (!bar) return
    const item = (label, content, items, cls = '') => {
      const el = h('div', { class: `bar-item ${cls}`, role: 'menubaritem', 'aria-label': label }, content)
      el.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); openBar(el, items) })
      el.addEventListener('mouseenter', () => { if (menuOwner && menuOwner !== el && menuOwner.closest('#menubar')) openBar(el, items) })
      return el
    }
    const status = (label, icon, fn, cls = '') => { const el = h('div', { class: `bar-item status ${cls}`, role: 'menubaritem', 'aria-label': label, 'data-status': '1', html: icon }); el.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); Desk.closeMenus(); fn(el) }); return el }
    const d = new Date(Desk.now())
    const clock = `${d.getMonth() + 1}月${d.getDate()}日 周${'日一二三四五六'[d.getDay()]} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const I = window.DeskIcons ?? {}
    bar.replaceChildren(
      item('苹果', h('span', { html: I.apple ?? '●' }), appleMenu, 'apple'),
      // 哪一项能点，打开的时候现算：先选中文件，再开“文件”菜单，“重新命名”就能点了
      ...barMenus().map((m) => item(m.title, m.title, () => barMenus().find((x) => x.title === m.title)?.items ?? m.items, m.strong ? 'strong' : '')),
      h('div', { class: 'bar-gap' }),
      status('电池 87%', I.battery ?? '87%', () => {}),
      status(Desk.sys.wifi ? '无线局域网：已连接' : '无线局域网：关', Desk.sys.wifi ? I.wifi ?? 'Wi-Fi' : I.wifiOff ?? '无网', () => {}),
      status('聚焦搜索', I.search ?? '🔍', () => Desk.spotlight()),
      status('控制中心', I.control ?? '☰', () => Desk.controlCenter()),
      status(clock, clock, () => {}, 'clock'))
  }
  Desk.renderBar = renderBar

  // ───────────────────────── 程序坞、桌面图标

  function renderDock() {
    const dock = $('#dock')
    if (!dock) return
    const list = [...Desk.apps.values()].filter((a) => a.dock || a.running).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
    const keep = new Set(list.map((a) => a.key))
    for (const el of [...dock.children]) if (!keep.has(el.dataset.dock)) el.remove()
    for (const app of list) {
      let el = $(`[data-dock="${app.key}"]`, dock)
      if (!el) {
        el = h('div', { class: 'dock-item', 'data-dock': app.key, role: 'button', 'aria-label': app.name }, h('div', { class: 'dock-tip' }, app.name), h('div', { class: 'dock-icon', html: app.icon ?? '' }), h('i', { class: 'dock-dot' }))
        el.addEventListener('click', () => Desk.launch(app))
        el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: app.wins.length ? '显示所有窗口' : '打开', run: () => Desk.launch(app) }, '-', { title: '退出', disabled: !app.running || app.key === 'finder', run: () => Desk.quit(app) }]))
        dock.append(el)
      }
      if (dock.children[list.indexOf(app)] !== el) dock.insertBefore(el, dock.children[list.indexOf(app)] ?? null)
      el.classList.toggle('on', app.running)
      const n = app.badge?.() ?? 0
      let badge = $('.dock-badge', el)
      if (n && !badge) { badge = h('b', { class: 'dock-badge' }); el.append(badge) }
      if (badge) { if (n) badge.textContent = String(n); else badge.remove() }
    }
  }
  Desk.renderDock = renderDock

  Desk.hide = (app) => { app.hidden = true; const next = shown().at(-1); if (next) Desk.raise(next); else { Desk.frontApp = Desk.appBy('finder'); Desk.settle() } }

  // ───────────────────────── 对话框、通知、搜索框、控制中心、锁屏

  /**
   * 弹出一个对话框，等用户按一个按钮。win 给了就贴在那个窗口上。
   * @returns {Promise<{ button: string, value?: string }>}
   */
  Desk.alert = ({ win = null, title, text = '', buttons = ['取消', '好'], danger = null, input = null, icon = null, body = null }) => new Promise((done) => {
    Desk.closeMenus()
    const field = input ? h('input', { class: 'dialog-input', type: 'text', value: input.value ?? '', placeholder: input.placeholder ?? '', 'aria-label': input.label ?? title }) : null
    const finish = (button) => { back.classList.add('closing'); setTimeout(() => back.remove(), 120); Desk.dialogs = Desk.dialogs.filter((d) => d !== entry); done({ button, value: field?.value }) }
    const box = h('div', { class: 'dialog', role: 'dialog', 'aria-label': title }, icon ? h('div', { class: 'dialog-icon', html: icon }) : null, h('div', { class: 'dialog-title' }, title), text ? h('div', { class: 'dialog-text' }, text) : null, body, field,
      h('div', { class: 'dialog-buttons' }, buttons.map((b, i) => h('button', { class: `${i === buttons.length - 1 ? 'primary' : ''} ${b === danger ? 'danger' : ''}`, onclick: () => finish(b) }, b))))
    const back = h('div', { class: `dialog-back${win ? ' sheet' : ''}` }, box)
    const entry = { cancel: () => finish(buttons[0]), ok: () => finish(buttons.at(-1)), el: back }
    Desk.dialogs.push(entry)
    ;(win?.el ?? $('#popups')).append(back)
    if (field) { field.focus(); field.select() }
  })
  Desk.dialogs = []

  /** 右上角的通知横幅，几秒后自己收起。 */
  Desk.notify = ({ app = null, title, body = '', ms = 6000, run = null, actions = [] }) => {
    const el = h('div', { class: 'banner', role: 'group', 'aria-label': `${title} ${body}` }, h('div', { class: 'banner-icon', html: Desk.appBy(app)?.icon ?? '' }), h('div', { class: 'banner-words' }, h('b', {}, title), h('span', {}, body)),
      actions.map((a) => h('button', { onclick: (e) => { e.stopPropagation(); gone(); a.run?.() } }, a.title)), h('button', { class: 'banner-x', 'aria-label': '关闭通知', onclick: (e) => { e.stopPropagation(); gone() } }, '×'))
    const gone = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 260) }
    el.addEventListener('click', () => { gone(); run?.(); if (app) Desk.launch(Desk.appBy(app)) })
    $('#notices').append(el)
    if (ms) setTimeout(gone, ms)
    Desk.note('notice', { title })
    return gone
  }

  Desk.spotlight = () => {
    if ($('.spotlight')) return Desk.closeSpotlight()
    Desk.closeMenus()
    let hot = 0, hits = []
    const list = h('div', { class: 'spot-list', role: 'listbox', 'aria-label': '搜索结果' })
    const go = (hit) => { Desk.closeSpotlight(); hit?.run() }
    const draw = () => {
      const q = input.value.trim().toLowerCase()
      hits = !q ? [] : [
        ...[...Desk.apps.values()].filter((a) => [a.name, a.en, ...a.aliases].some((n) => n?.toLowerCase().includes(q))).map((a) => ({ title: a.name, kind: '应用程序', icon: a.icon, run: () => Desk.launch(a) })),
        ...[...Desk.apps.values()].flatMap((a) => a.search?.(q) ?? []).slice(0, 6),
        { title: `在网上搜索“${input.value.trim()}”`, kind: '网页', icon: Desk.appBy('browser')?.icon, run: () => Desk.openURL(`https://find.example/?q=${encodeURIComponent(input.value.trim())}`) }]
      hot = clamp(hot, 0, Math.max(0, hits.length - 1))
      list.replaceChildren(...hits.map((hit, i) => h('div', { class: `spot-row${i === hot ? ' hot' : ''}`, role: 'option', 'aria-label': hit.title, 'aria-selected': String(i === hot), onclick: () => go(hit) }, h('span', { class: 'spot-icon', html: hit.icon ?? '' }), h('span', {}, hit.title), h('em', {}, hit.kind))))
    }
    const input = h('input', { class: 'spot-input', type: 'text', placeholder: '聚焦搜索', 'aria-label': '聚焦搜索', oninput: () => { hot = 0; draw() }, onkeydown: (e) => {
      if (e.key === 'ArrowDown') { hot++; draw(); e.preventDefault() } else if (e.key === 'ArrowUp') { hot--; draw(); e.preventDefault() } else if (e.key === 'Enter') go(hits[hot])
    } })
    Desk.spotFocus = document.activeElement
    $('#popups').append(h('div', { class: 'spotlight', role: 'dialog', 'aria-label': '聚焦搜索' }, h('div', { class: 'spot-top' }, h('span', { html: window.DeskIcons?.search ?? '' }), input), list))
    input.focus()
  }
  Desk.closeSpotlight = () => { $('.spotlight')?.remove(); Desk.spotFocus?.focus?.({ preventScroll: true }) }

  Desk.controlCenter = () => {
    const old = $('.control'); if (old) return old.remove()
    const tile = (key, title, on, off) => { const el = h('div', { class: 'cc-tile', role: 'switch', 'aria-label': title }, h('i'), h('span', {}, h('b', {}, title), h('em', {}))); const draw = () => { el.classList.toggle('on', Desk.sys[key]); el.setAttribute('aria-checked', String(Desk.sys[key])); $('em', el).textContent = Desk.sys[key] ? on : off }; el.addEventListener('click', () => { Desk.setSys({ [key]: !Desk.sys[key] }); draw() }); draw(); return el }
    $('#popups').append(h('div', { class: 'control', role: 'dialog', 'aria-label': '控制中心' },
      h('div', { class: 'cc-grid' }, tile('wifi', '无线局域网', '家里的网', '关闭'), tile('bluetooth', '蓝牙', '打开', '关闭'), tile('focus', '勿扰模式', '打开', '关闭'), tile('dark', '深色模式', '打开', '关闭')),
      h('label', {}, '显示器'), Desk.ui.slider({ label: '亮度', value: Desk.sys.brightness, onInput: (v) => Desk.setSys({ brightness: v }) }),
      h('label', {}, '声音'), Desk.ui.slider({ label: '音量', value: Desk.sys.volume, onInput: (v) => Desk.setSys({ volume: v }) })))
  }

  // ───────────────────────── 音量、亮度、正在放的东西

  /** 正在放的东西，播放键管它们：名字 → { on(), playing(), press(key) }。音乐和网页里的视频各登记一个。 */
  Desk.media = new Map()
  let lastMedia = null
  let hudTimer = null
  const hud = (icon, value) => {
    $('.hud')?.remove(); clearTimeout(hudTimer)
    document.body.append(h('div', { class: 'hud', 'aria-hidden': 'true' }, h('span', {}, icon), h('i', {}, h('b', { style: { width: `${value}%` } }))))
    hudTimer = setTimeout(() => $('.hud')?.remove(), 1200)
  }
  /** 键盘最上面那排。音量、亮度一下走十六分之一，弹一条小浮层；播放键交给正在放的那个，没有就什么也不做。 */
  Desk.mediaKey = (key) => {
    const { volume, muted, brightness } = Desk.sys, by = /up$/.test(key) ? 6.25 : -6.25
    if (key === 'mute') Desk.setSys({ muted: !muted })
    else if (/^volume/.test(key)) Desk.setSys({ volume: clamp(Math.round(volume + by), 0, 100) })
    else if (/^brightness/.test(key)) Desk.setSys({ brightness: clamp(Math.round(brightness + by), 0, 100) })
    else {
      const on = [...Desk.media].filter(([, m]) => m.on())
      const [name, one] = on.find(([, m]) => m.playing()) ?? on.find(([n]) => n === lastMedia) ?? on[0] ?? []
      if (one) { lastMedia = name; one.press(key) }
      return
    }
    if (/^brightness/.test(key)) hud('☀', Desk.sys.brightness); else hud(Desk.sys.muted ? '🔇' : '🔊', Desk.sys.muted ? 0 : Desk.sys.volume)
  }

  Desk.lock = (on) => {
    Desk.sys.locked = on
    $('.lock')?.remove()
    if (on) { Desk.closeMenus(); document.activeElement?.blur(); const d = new Date(Desk.now()); document.body.append(h('div', { class: 'lock' }, h('div', { class: 'lock-time' }, `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`), h('div', { class: 'lock-hint' }, '输入密码解锁'))) }
  }

  Desk.openURL = async (url, app = null) => { const browser = app ?? Desk.appBy('browser'); const win = await Desk.launch(browser); browser.go?.(win, url); return win }

  // ───────────────────────── 控件：各应用自己配样式，行为在这里

  const ui = Desk.ui = {
    button: (label, run, props = {}) => h('button', { type: 'button', ...props, onclick: run }, props.html ? null : label),
    check: (label, on, change, props = {}) => {
      const el = h('div', { role: 'checkbox', class: 'check', tabindex: '-1', 'aria-label': label, 'aria-checked': String(on), ...props }, h('i', {}, h('span', {}, '✓')), props.bare ? null : h('span', {}, label))
      el.addEventListener('click', (e) => { e.stopPropagation(); if (el.getAttribute('aria-disabled') === 'true') return; const v = el.getAttribute('aria-checked') !== 'true'; el.setAttribute('aria-checked', String(v)); change?.(v) })
      return el
    },
    toggle: (label, on, change, props = {}) => {
      const el = h('div', { role: 'switch', class: 'toggle', 'aria-label': label, 'aria-checked': String(on), ...props }, h('i'))
      el.addEventListener('click', (e) => { e.stopPropagation(); const v = el.getAttribute('aria-checked') !== 'true'; el.setAttribute('aria-checked', String(v)); change?.(v) })
      return el
    },
    radios: (label, options, value, change) => h('div', { role: 'radiogroup', class: 'radios', 'aria-label': label }, options.map((o) => {
      const el = h('div', { role: 'radio', class: 'radio', 'aria-label': o, 'aria-checked': String(o === value) }, h('i'), h('span', {}, o))
      el.addEventListener('click', () => { for (const r of el.parentElement.children) r.setAttribute('aria-checked', String(r === el)); change?.(o) })
      return el
    })),
    slider: ({ label, value, min = 0, max = 100, step = 1, onInput, onDone, cls = '', format = (v) => String(v) }) => {
      const knob = h('i'), fill = h('b')
      const el = h('div', { class: `slider ${cls}`, role: 'slider', 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max, tabindex: '-1' }, fill, knob)
      const set = (v, tell = true) => { value = clamp(Math.round((v - min) / step) * step + min, min, max); const p = ((value - min) / (max - min)) * 100; knob.style.left = `${p}%`; fill.style.width = `${p}%`; el.setAttribute('aria-valuenow', String(Number(value.toFixed(4)))); el.setAttribute('aria-valuetext', format(value)); if (tell) onInput?.(value) }
      el.addEventListener('mousedown', (e) => {
        if (e.button) return
        e.stopPropagation()
        const at = (ev) => { const r = el.getBoundingClientRect(); return min + clamp((ev.clientX - r.left) / r.width, 0, 1) * (max - min) }
        el.classList.add('held'); set(at(e))
        Desk.drag(e, { move: (_x, _y, ev) => set(at(ev)), end: () => { el.classList.remove('held'); onDone?.(value) } })
        el.focus({ preventScroll: true })
      })
      el.addEventListener('keydown', (e) => { const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key]; if (d) { e.preventDefault(); set(value + d); onDone?.(value) } })
      set(value, false); el.set = (v) => set(v, false)
      /** 换量程：进度条跟着歌的长短变。 */
      el.range = (lo, hi) => { min = lo; max = hi; el.setAttribute('aria-valuemin', lo); el.setAttribute('aria-valuemax', hi); set(value, false) }
      return el
    },
    /** 下拉选择：显示现在的值，点开是一个菜单。 */
    popup: ({ label, options, value, change, cls = '' }) => {
      const text = h('span', {}, value)
      const el = h('button', { class: `popup ${cls}`, type: 'button', 'aria-haspopup': 'menu', 'aria-label': label, 'data-value': value }, text, h('em', {}, '⌄'))
      el.addEventListener('mousedown', (e) => {
        e.preventDefault(); e.stopPropagation()
        if (el.hasAttribute('data-popup-open')) return Desk.closeMenus()
        const r = el.getBoundingClientRect()
        Desk.menu(options.map((o) => ({ title: o, checked: o === el.dataset.value, run: () => { el.dataset.value = o; text.textContent = o; change?.(o) } })), { x: r.left - 14, y: r.bottom + 3, minWidth: r.width + 14, label, over: r })
        el.setAttribute('data-popup-open', '')
      })
      el.set = (v) => { el.dataset.value = v; text.textContent = v }
      return el
    },
    /** input：每打一个字；enter：按了回车；commit：改完了——按回车或者离开这个框，都算。 */
    field: ({ label, value = '', placeholder = '', type = 'text', input, enter, commit, cls = '', ...rest }) => h('input', { class: cls, type, value, placeholder, 'aria-label': label, spellcheck: 'false', autocomplete: 'off', oninput: (e) => input?.(e.target.value, e.target), onchange: (e) => commit?.(e.target.value, e.target), onkeydown: (e) => { if (e.key === 'Enter') { e.stopPropagation(); enter?.(e.target.value, e.target) } }, ...rest }),
    segment: (label, options, value, change) => h('div', { class: 'segment', role: 'tablist', 'aria-label': label }, options.map((o) => {
      const el = h('div', { role: 'tab', 'aria-label': o, 'aria-selected': String(o === value) }, o)
      el.addEventListener('click', () => { for (const s of el.parentElement.children) s.setAttribute('aria-selected', String(s === el)); change?.(o) })
      return el
    })),
  }

  // ───────────────────────── 编辑命令和剪贴板

  const editable = (el) => el && (el.isContentEditable || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(el.type)) || el.tagName === 'TEXTAREA')
  const picked = () => { const el = document.activeElement; return el && 'selectionStart' in el && el.selectionStart !== null && editable(el) ? el.value.slice(el.selectionStart, el.selectionEnd) : String(getSelection()) }

  /** 剪切、拷贝、粘贴、全选、撤销。应用可以先接住（比如访达拷贝的是文件）。 */
  Desk.edit = (what) => {
    const app = Desk.frontApp
    const el = document.activeElement
    if (!editable(el) && app?.edit?.(what, Desk.front())) return true
    if (what === 'selectAll') { if (editable(el)) { if (el.select) el.select(); else document.execCommand('selectAll') } else { const area = $('[data-page]', Desk.front()?.body) ?? Desk.front()?.body; if (area) getSelection().selectAllChildren(area) } return true }
    if (what === 'copy' || what === 'cut') { const text = picked(); if (text) { Desk.clipboard = text; Desk.note('copy', { text: text.slice(0, 200) }); if (what === 'cut' && editable(el)) document.execCommand('delete') } return true }
    if (what === 'paste') { if (editable(el) && typeof Desk.clipboard === 'string') document.execCommand('insertText', false, Desk.clipboard); return true }
    document.execCommand(what)
    return true
  }

  const combo = (e) => `${e.ctrlKey ? '⌃' : ''}${e.altKey ? '⌥' : ''}${e.shiftKey ? '⇧' : ''}${e.metaKey ? '⌘' : ''}${({ ' ': 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Backspace: '⌫', Enter: '↩', Escape: 'Esc' })[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key)}`

  addEventListener('keydown', (e) => {
    if (Desk.sys.locked) { e.preventDefault(); e.stopPropagation(); return }
    const key = combo(e)
    const eat = () => { e.preventDefault(); e.stopPropagation() }
    if (key === '⌘Space') { eat(); return Desk.spotlight() }
    if (key === 'Esc') {
      if (menus.length) { eat(); return Desk.closeMenus() }
      if ($('.spotlight')) { eat(); return Desk.closeSpotlight() }
      if ($('.control')) { eat(); return $('.control').remove() }
      if (Desk.dialogs.length) { eat(); return Desk.dialogs.at(-1).cancel() }
    }
    if (menus.length && ['↓', '↑', '↩'].includes(key)) {
      eat()
      const rows = [...menus.at(-1).querySelectorAll('.menu-item:not(.off)')]
      const i = rows.findIndex((r) => r.classList.contains('hot'))
      if (key === '↩') return rows[i]?.click()
      rows[i]?.classList.remove('hot'); rows[(i + (key === '↓' ? 1 : -1) + rows.length) % rows.length]?.classList.add('hot')
      menus.at(-1).querySelector('.hot')?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (key === '↩' && Desk.dialogs.length) { eat(); return Desk.dialogs.at(-1).ok() }
    const edit = { '⌘C': 'copy', '⌘X': 'cut', '⌘V': 'paste', '⌘A': 'selectAll', '⌘Z': 'undo', '⇧⌘Z': 'redo' }[key]
    // 对话框开着时别的 ⌘ 组合键不管用，除了在它的输入框里全选、拷贝、粘贴
    if (Desk.dialogs.length && e.metaKey && !(edit && editable(document.activeElement))) return eat()
    if (key === '⌘Tab') { eat(); const next = shown().findLast((w) => w.app !== Desk.frontApp); if (next) Desk.raise(next); return }
    if (key === '⌃⌘Q') { eat(); return Desk.lock(true) }
    if (edit) { eat(); return Desk.edit(edit) }
    if (e.metaKey || e.ctrlKey || (e.altKey && !editable(document.activeElement))) {
      const find = (items) => { for (const it of items ?? []) { if (it === '-') continue; if (it.key === key && !it.disabled) return it; const sub = find(it.items); if (sub) return sub } return null }
      const hit = find(barMenus().flatMap((m) => m.items))
      if (hit) { eat(); return hit.run?.() }
      if (key === '⌘W') { eat(); return Desk.front()?.close() }
      if (e.metaKey && !/^⌘[←→↑↓⌫]$|^⇧⌘[←→↑↓]$/.test(key)) { if (!Desk.frontApp?.keys?.(key, Desk.front())) return eat(); return eat() }
    }
    if (Desk.frontApp?.keys?.(key, Desk.front(), e)) eat()
  }, true)

  // ───────────────────────── 鼠标：抬起窗口、收起菜单、假指针

  let swallow = false // 菜单开着时在外面按下：只收起菜单，这一下不算数
  addEventListener('mousedown', (e) => {
    if (Desk.sys.locked) { e.preventDefault(); e.stopPropagation(); return }
    const t = e.target
    swallow = false
    if (menus.length && !t.closest('.menu') && !t.closest('.bar-item') && !t.closest('[data-popup-open]')) { Desk.closeMenus(); swallow = true }
    if ($('.spotlight') && !t.closest('.spotlight') && t.closest('.bar-item')?.getAttribute('aria-label') !== '聚焦搜索') Desk.closeSpotlight()
    if ($('.control') && !t.closest('.control') && !t.closest('.bar-item') && !t.closest('.menu')) $('.control').remove()
    const el = t.closest('.win')
    if (el) { const win = Desk.stack.find((w) => w.id === el.dataset.win); if (win && win !== Desk.front()) Desk.raise(win) }
    else if (t.closest('#desktop')) { Desk.frontApp = Desk.appBy('finder') ?? Desk.frontApp; document.activeElement?.blur(); renderBar(); restack(); for (const w of Desk.stack) w.el.classList.remove('front'); Desk.onDesktop = true }
    if (el || t.closest('#dock')) Desk.onDesktop = false
    if (swallow) { e.preventDefault(); e.stopPropagation() }
  }, true)
  for (const type of ['mouseup', 'click', 'dblclick', 'contextmenu']) addEventListener(type, (e) => { if (Desk.sys.locked || (swallow && type !== 'contextmenu')) { e.preventDefault(); e.stopPropagation() } if (type === 'click') swallow = false }, true)
  addEventListener('contextmenu', (e) => { e.preventDefault() })
  addEventListener('dragstart', (e) => e.preventDefault(), true)

  Desk.pointer = { x: boot.pointer?.x ?? 756, y: boot.pointer?.y ?? 560 }
  const track = (e) => {
    const p = $('#pointer')
    Desk.pointer = { x: e.clientX, y: e.clientY }
    if (!p) return
    p.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
    const cursor = e.target?.nodeType === 1 ? getComputedStyle(e.target).cursor : ''
    p.className = cursor === 'text' || (cursor === 'auto' && editable(e.target)) ? 'beam' : cursor === 'pointer' ? 'hand' : ''
  }
  for (const type of ['mousemove', 'mousedown', 'mouseup']) addEventListener(type, track, { capture: true, passive: true })

  // ───────────────────────── 起来

  Desk.start = () => {
    document.body.style.setProperty('--W', `${Desk.W}px`)
    $('#pointer').style.transform = `translate(${Desk.pointer.x}px, ${Desk.pointer.y}px)`
    Desk.watchers.add(() => { document.body.classList.toggle('dark', Desk.sys.dark); renderBar() })
    document.body.classList.toggle('dark', Desk.sys.dark)
    Desk.frontApp ??= Desk.appBy('finder') ?? [...Desk.apps.values()][0]
    for (const app of Desk.apps.values()) app.init?.(app)
    renderBar(); renderDock()
    const tick = () => { renderClock(); setTimeout(tick, 60_000 - (Desk.now() % 60_000) + 30) }
    setTimeout(tick, 60_000 - (Desk.now() % 60_000) + 30)
    window.__ready = true
  }
  const renderClock = () => { if (!menuOwner) renderBar() }

  /** 判对错用：每个应用的状态、窗口、做过什么。 */
  Desk.state = () => ({
    apps: Object.fromEntries([...Desk.apps.values()].map((a) => [a.key, a.state ? a.state() : a.data])),
    windows: Desk.stack.map((w) => ({ app: w.app.key, title: w.title, x: Math.round(w.x), y: Math.round(w.y), w: Math.round(w.w), h: Math.round(w.h), minimized: w.minimized || Boolean(w.app.hidden) })),
    sites: Object.fromEntries([...(Desk.sites?.values() ?? [])].map((s) => [s.key, s.data])),
    front: Desk.front()?.app.key ?? null, running: [...Desk.apps.values()].filter((a) => a.running).map((a) => a.key), sys: { ...Desk.sys }, clipboard: Desk.clipboard, log: Desk.log, now: Desk.now(),
  })
})()
