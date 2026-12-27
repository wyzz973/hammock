/**
 * 从 DOM 算出“辅助功能看得见的东西”：角色名、标题、值、位置。对应驱动的 frontElements、elementAt、windows、front。
 *
 * 和真的一样的地方：
 * - 画布应用（spec.blind，或者元素上写了 data-blind）里面什么都没有；
 * - 位置按滚动区域、窗口、屏幕裁过，看不见的不列；
 * - 最前面窗口之外的东西不列，开着的菜单、对话框列。
 */
(() => {
  const ROLES = {
    button: 'AXButton', link: 'AXLink', checkbox: 'AXCheckBox', switch: 'AXCheckBox', radio: 'AXRadioButton', slider: 'AXSlider', textbox: 'AXTextArea', searchbox: 'AXTextField',
    tab: 'AXRadioButton', menuitem: 'AXMenuItem', menuitemcheckbox: 'AXMenuItem', menubaritem: 'AXMenuBarItem', option: 'AXCell', row: 'AXRow', gridcell: 'AXCell', columnheader: 'AXButton', img: 'AXImage', treeitem: 'AXRow', spinbutton: 'AXIncrementor',
  }
  /** 这些列出来之后不再往里找：标题就是里面的字。别的（行、格子）还要列出里面的控件。 */
  const WHOLE = new Set(['AXButton', 'AXLink', 'AXCheckBox', 'AXRadioButton', 'AXSlider', 'AXTextField', 'AXTextArea', 'AXSecureTextField', 'AXMenuItem', 'AXMenuBarItem', 'AXPopUpButton', 'AXImage', 'AXIncrementor', 'AXDockItem'])
  const INPUTS = { checkbox: 'AXCheckBox', radio: 'AXRadioButton', range: 'AXSlider', button: 'AXButton', submit: 'AXButton', password: 'AXSecureTextField' }

  const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const round = (r) => [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)]
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } }
  const cut = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y } }
  const SCREEN = () => ({ x: 0, y: 0, w: Desk.W, h: Desk.H })

  function roleOf(el) {
    if (el.dataset?.dock) return 'AXDockItem'
    const own = el.getAttribute?.('role')
    if (own && ROLES[own]) return ROLES[own]
    switch (el.tagName) {
      case 'BUTTON': return el.getAttribute('aria-haspopup') ? 'AXPopUpButton' : 'AXButton'
      case 'A': return el.hasAttribute('href') || el.hasAttribute('data-href') ? 'AXLink' : null
      case 'INPUT': return INPUTS[el.type] ?? 'AXTextField'
      case 'TEXTAREA': return 'AXTextArea'
      case 'IMG': return 'AXImage'
      default: return el.isContentEditable && !el.parentElement?.isContentEditable ? 'AXTextArea' : null
    }
  }

  const labelOf = (el, role) => tidy(el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || (['AXTextField', 'AXTextArea', 'AXSecureTextField'].includes(role) ? el.getAttribute('placeholder') : el.innerText || el.textContent)).slice(0, 160)

  function valueOf(el, role) {
    if (role === 'AXSecureTextField') return '•'.repeat((el.value ?? '').length)
    if (role === 'AXTextField' || role === 'AXTextArea') return String('value' in el ? el.value : el.innerText).slice(0, 2000)
    if (role === 'AXPopUpButton') return el.dataset.value ?? tidy(el.innerText)
    if (role === 'AXSlider') return el.getAttribute('aria-valuenow') ?? el.value ?? null // 和真的一样给数，不给“1:23”这种写法
    if (role === 'AXCheckBox' || role === 'AXRadioButton') { const c = checkedOf(el); return c === undefined ? null : c === 'mixed' ? '2' : c ? '1' : '0' }
    return el.dataset?.value ?? null
  }

  function checkedOf(el) {
    const c = el.getAttribute('aria-checked') ?? (el.getAttribute('role') === 'tab' ? el.getAttribute('aria-selected') : null)
    if (c !== null) return c === 'mixed' ? 'mixed' : c === 'true'
    return el.type === 'checkbox' || el.type === 'radio' ? el.checked : undefined
  }

  function describe(el, role, bounds) {
    const out = { role, label: labelOf(el, role) || null, value: valueOf(el, role), enabled: !el.disabled && el.getAttribute('aria-disabled') !== 'true', bounds: round(bounds) }
    const checked = checkedOf(el)
    if (checked !== undefined) out.checked = checked
    // 会话照上下限一次把滑块拖到位；没写就不带
    if (role === 'AXSlider') for (const [key, attr] of [['min', 'aria-valuemin'], ['max', 'aria-valuemax']]) { const v = el.getAttribute(attr) ?? (el.type === 'range' ? el[key] : null); if (v !== null && v !== '' && Number.isFinite(Number(v))) out[key] = Number(v) }
    const selected = el.getAttribute('aria-selected') ?? el.getAttribute('aria-current')
    if (selected !== null && el.getAttribute('role') !== 'tab') out.selected = selected === 'true'
    if (el === document.activeElement) {
      out.focused = true
      if (el.selectionEnd > el.selectionStart) out.picked = el.selectionEnd - el.selectionStart
    }
    return out
  }

  /** 正在弹出来的窗口和对话框头几毫秒是透明的，真机上那时控件已经读得到，不算看不见。 */
  const hidden = (el) => { const s = getComputedStyle(el); return s.display === 'none' || s.visibility === 'hidden' || (Number(s.opacity) < 0.05 && !el.matches('.win:not(.closing), .dialog')) }
  const clips = (el) => { const s = getComputedStyle(el); return s.overflowX !== 'visible' || s.overflowY !== 'visible' }

  /** 往里走，把控件交给 onElement，把文字交给 onText。 */
  function walk(el, clip, onElement, onText) {
    if (el.nodeType !== 1 || el.hasAttribute('data-blind') || el.getAttribute('aria-hidden') === 'true' || el.tagName === 'CANVAS' || el.tagName === 'svg' || hidden(el)) return
    const role = roleOf(el)
    const r = box(el)
    if (role) {
      const seen = cut(r, clip)
      if (seen.w >= 2 && seen.h >= 2) onElement(el, role, seen)
      if (WHOLE.has(role)) return
    }
    const inner = clips(el) ? cut(r, clip) : clip
    if (inner.w < 2 || inner.h < 2) return
    let run = null // 挨着的文字节点和行内元素算一段
    const flush = () => { if (!run) return; const seen = cut(run.box, inner); const text = tidy(run.text); if (text && seen.w >= 2 && seen.h >= 4) onText(text, seen); run = null }
    const join = (text, b) => { if (!run) run = { text, box: b }; else { run.text += text; const x = Math.min(run.box.x, b.x), y = Math.min(run.box.y, b.y); run.box = { x, y, w: Math.max(run.box.x + run.box.w, b.x + b.w) - x, h: Math.max(run.box.y + run.box.h, b.y + b.h) - y } } }
    for (const kid of el.childNodes) {
      if (kid.nodeType === 3) {
        if (!kid.textContent.trim()) { if (run) run.text += ' '; continue }
        const range = document.createRange(); range.selectNodeContents(kid)
        const b = range.getBoundingClientRect()
        if (b.width) join(kid.textContent, { x: b.left, y: b.top, w: b.width, h: b.height })
      } else if (kid.nodeType === 1 && !roleOf(kid) && getComputedStyle(kid).display === 'inline' && !kid.querySelector('*') && kid.textContent.trim()) join(kid.textContent, box(kid))
      else { flush(); walk(kid, inner, onElement, onText) }
    }
    flush()
  }

  const winInfo = (w) => ({ windowId: w.id, pid: w.app.pid, bundleId: w.app.id, name: w.app.name, title: w.title, x: Math.round(w.x), y: Math.round(w.y), width: Math.round(w.w), height: Math.round(w.h) })
  /** 最前面的应用没有窗口（只剩桌面）：说清楚是谁，窗口那几样空着。 */
  const frontInfo = () => {
    if (Desk.sys.locked) return null
    const app = Desk.onDesktop ? Desk.appBy('finder') : Desk.frontApp ?? Desk.appBy('finder'), w = Desk.onDesktop ? null : Desk.front()
    return w ? winInfo(w) : app ? { pid: app.pid, bundleId: app.id, name: app.name, windowId: null, title: '', x: 0, y: 0, width: 0, height: 0 } : null
  }

  const AX = window.AX = {
    front: frontInfo,
    windows: () => Desk.sys.locked ? [] : Desk.stack.filter((w) => !w.minimized && !w.app.hidden).reverse().slice(0, 40).map((w) => ({ ...winInfo(w), displayId: 1 })),

    /** 最前面窗口的控件和文字，连同开着的菜单、对话框、搜索框。 */
    elements({ maxElements = 250, maxTexts = 120 } = {}) {
      const t0 = performance.now()
      const win = Desk.onDesktop ? null : Desk.front()
      const roots = []
      if (win) {
        const wb = cut({ x: win.x, y: win.y, w: win.w, h: win.h }, SCREEN())
        const sheet = win.el.querySelector(':scope > .dialog-back')
        if (sheet) roots.push([sheet, wb])
        else if (!win.app.blind) roots.push([win.el, wb])
      }
      for (const el of document.querySelectorAll('#popups > *')) roots.push([el, SCREEN()])
      const elements = [], texts = []
      let more = false
      for (const [el, clip] of roots) walk(el, clip,
        (node, role, b) => { if (elements.length >= maxElements) { more = true; return } elements.push({ id: String(elements.length + 1), ...describe(node, role, b) }) },
        (text, b) => { if (texts.length >= maxTexts) { more = true; return } texts.push({ text: text.slice(0, 400), bounds: round(b) }) })
      return { pid: (win?.app ?? Desk.frontApp)?.pid ?? null, windowId: win?.id ?? null, title: win?.title ?? null, tookMs: Math.round(performance.now() - t0), truncated: more, ...(win?.tab?.loading ? { loading: true } : {}), elements, texts }
    },

    /** 这一点最上面的控件，哪个应用的都行。 */
    at(x, y) {
      const hit = document.elementsFromPoint(x, y).find((el) => !el.closest('#pointer'))
      const none = { element: null, pid: null, bundleId: null, name: null, windowId: null }
      if (!hit) return none
      const winEl = hit.closest('.win')
      const win = winEl && Desk.stack.find((w) => w.id === winEl.dataset.win)
      const finder = Desk.appBy('finder')
      const owner = win ? { pid: win.app.pid, bundleId: win.app.id, name: win.app.name, windowId: win.id }
        : hit.closest('#dock') ? { pid: 301, bundleId: 'com.apple.dock', name: '程序坞', windowId: null }
        : hit.closest('#menubar') ? (hit.closest('[data-status]') ? { pid: 302, bundleId: 'com.apple.controlcenter', name: '控制中心', windowId: null } : { pid: Desk.frontApp?.pid ?? null, bundleId: Desk.frontApp?.id ?? null, name: Desk.frontApp?.name ?? null, windowId: null })
        : hit.closest('#popups') ? { pid: Desk.frontApp?.pid ?? null, bundleId: Desk.frontApp?.id ?? null, name: Desk.frontApp?.name ?? null, windowId: Desk.front()?.id ?? null }
        : hit.closest('#notices') ? { pid: 303, bundleId: 'com.apple.notificationcenterui', name: '通知中心', windowId: null }
        : { pid: finder?.pid ?? null, bundleId: finder?.id ?? 'com.apple.finder', name: finder?.name ?? '访达', windowId: null }
      if ((win?.app.blind && !hit.closest('.dialog-back')) || hit.closest('[data-blind]')) return { element: null, ...owner }
      for (let el = hit; el && el !== document.body; el = el.parentElement) {
        const role = roleOf(el)
        if (role) return { element: describe(el, role, cut(box(el), SCREEN())), ...owner }
      }
      // 点在字上才有字。点在空白处的，里面有字也不算：桌面、窗口的底子上什么都没有
      const text = [...hit.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) ? tidy(hit.innerText) : ''
      return { element: text && text.length < 400 ? { role: 'AXStaticText', label: text, value: text, enabled: true, bounds: round(cut(box(hit), SCREEN())) } : null, ...owner }
    },

    /** 现在打字，字会进一个输入框吗。不会的（计算器、画布应用），字是一下一下的按键。 */
    typing() { const el = document.activeElement; return Boolean(el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes(el.type)))) },

    /** 派发之前要知道的：这几点各是谁的窗口、最前面是谁、焦点在不在密码框里、锁没锁。 */
    before(points) {
      const el = document.activeElement
      return { locked: Desk.sys.locked, secure: el?.tagName === 'INPUT' && el.type === 'password', front: Desk.frontApp?.id ?? null, owners: [...new Set(points.map(([x, y]) => AX.at(x, y).bundleId))] }
    },
  }
})()
