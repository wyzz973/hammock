/**
 * 访达：图标视图、列表视图、边栏、拖动、重命名、右键菜单、废纸篓；桌面上的图标也归它管。
 * 文件是一棵树：{ name, kind, kids?, size, date, text? }；state() 里给成一列路径，判对错方便。
 */
(() => {
  const { h, $, ui } = Desk
  const KINDS = { folder: '文件夹', pdf: 'PDF 文稿', txt: '纯文本文稿', png: 'PNG 图像', jpg: 'JPEG 图像', key: '演示文稿', xlsx: '电子表格', zip: 'ZIP 归档', mp4: '影片', docx: '文稿', dmg: '磁盘映像' }
  const TINT = { pdf: '#e5483d', txt: '#8a8f98', png: '#2aa7a0', jpg: '#2aa7a0', key: '#3b82f6', xlsx: '#1f9d55', zip: '#b0882f', mp4: '#8b5cf6', docx: '#2b6cd4', dmg: '#64748b' }
  const FOLDER = '<svg viewBox="0 0 64 54"><path d="M4 10a6 6 0 0 1 6-6h13l6 6h25a6 6 0 0 1 6 6v28a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="#4aa8ee"/><path d="M4 19h56v25a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="#76c2fb"/></svg>'
  const sheet = (kind) => `<svg viewBox="0 0 64 54"><path d="M16 2h22l10 10v36a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4z" fill="#fff" stroke="#0003"/><path d="M38 2v10h10" fill="#eee" stroke="#0002"/><rect x="12" y="32" width="36" height="13" fill="${TINT[kind] ?? '#777'}"/><text x="30" y="42" font-size="9" font-weight="700" fill="#fff" text-anchor="middle" font-family="-apple-system">${kind.toUpperCase()}</text></svg>`
  const iconOf = (n) => (n.kind === 'folder' ? FOLDER : sheet(n.kind))

  let ids = 0
  const stamp = (n, parent = null) => { n.id ??= ++ids; Object.defineProperty(n, 'parent', { value: parent, writable: true, enumerable: false, configurable: true }); for (const k of n.kids ?? []) stamp(k, n); return n }
  const pathOf = (n) => (n.parent ? [...(n.parent.parent ? [pathOf(n.parent)] : []), n.name].join('/') : '')
  const all = (n) => [n, ...(n.kids ?? []).flatMap(all)]
  const F = (name, kids) => ({ name, kind: 'folder', kids })
  const D = (name, size, date, text) => ({ name, kind: name.split('.').pop(), size, date, ...(text ? { text } : {}) })

  const app = Desk.app({
    key: 'finder', id: 'com.apple.finder', name: '访达', en: 'Finder', aliases: ['文件', '文件管理', '文件管理器', '文件夹', '我的电脑'], resident: true, order: 1, icon: DeskIcons.app.finder, size: [840, 520], at: [150, 110], min: [520, 320],
    data: { view: '图标', trash: [], root: F('根', [
      F('桌面', [D('会议纪要.txt', 2, '2026-12-21', '周一例会\n1. 新版首页下周三上线\n2. 客服排班改成两班倒'), D('报价单.pdf', 184, '2026-12-18'), F('截图', [D('截屏 1.png', 640, '2026-12-02'), D('截屏 2.png', 588, '2026-12-03')])]),
      F('文稿', [F('合同', [D('租房合同.pdf', 320, '2026-03-01')]), F('报告', []), D('季度汇报.key', 5200, '2026-12-20'), D('预算表.xlsx', 48, '2026-12-11'), D('简历.docx', 36, '2026-06-08'), D('读后感.txt', 3, '2026-10-19', '这本书写得很慢，读得也慢。')]),
      F('下载', [D('安装包.dmg', 88000, '2026-11-30'), D('发票_11月.pdf', 96, '2026-11-28'), D('发票_12月.pdf', 97, '2026-12-19'), D('海报终稿.png', 4100, '2026-12-16'), D('旧照片.zip', 230000, '2026-07-04'), D('说明书.pdf', 870, '2026-09-13')]),
      F('图片', [D('毕业照.jpg', 3400, '2025-06-20'), D('头像.png', 210, '2026-01-15')]),
    ]) },
    init() { stamp(app.data.root); app.data.trash.forEach((n) => stamp(n)); drawDesktop() },
    open(win, args) { build(win, args.path ? node(args.path) : app.data.root.kids[1]) },
    state: () => ({ files: all(app.data.root).filter((n) => n.parent).map((n) => pathOf(n) + (n.kind === 'folder' ? '/' : '')), trash: app.data.trash.map((n) => n.name), at: app.wins.map((w) => pathOf(w.dir)), view: app.data.view }),
    menus: (win) => [{ title: '文件', items: [
      { title: '新建访达窗口', key: '⌘N', run: () => Desk.openWindow(app, {}) }, { title: '新建文件夹', key: '⇧⌘N', run: () => newFolder(place(win)) }, '-',
      { title: '重新命名', disabled: picked(win).length !== 1, run: () => rename(win, picked(win)[0]) }, { title: '移到废纸篓', key: '⌘⌫', disabled: !picked(win).length, run: () => trash(picked(win)) }, '-', { title: '关闭窗口', key: '⌘W', disabled: !win, run: () => win.close() }] },
    { title: '显示', items: ['图标', '列表'].map((v, i) => ({ title: `为${v}`, key: `⌘${i + 1}`, checked: app.data.view === v, run: () => { app.data.view = v; redraw() } })) },
    { title: '前往', items: [...app.data.root.kids.map((n) => ({ title: n.name, run: () => go(n) })), { title: '废纸篓', run: () => go(TRASH) }] }],
    keys(key, win) {
      const sel = picked(win)
      if (key === '↩' && sel.length === 1 && !document.activeElement?.matches('input')) { rename(win, sel[0]); return true }
      if (key === '⌘↓' && sel.length === 1) { openNode(sel[0], win); return true }
      if (key === '⌘↑' && win?.dir.parent?.parent) { win.show(win.dir.parent); return true }
      // 拷贝以后加按 ⌥ 粘贴是移过去，不是再来一份
      if (key === '⌥⌘V' && Desk.clipboard?.files) { move(Desk.clipboard.files.map(byId).filter(Boolean), place(win)); Desk.clipboard = ''; return true }
      if (key === '⌘O' && sel.length === 1) { openNode(sel[0], win); return true }
      if (key === '⌘D' && sel.length) { for (const n of sel) twin(n); return true }
      if (key === '⌘[' || key === '⌘]') { win?.step(key === '⌘[' ? -1 : 1); return true }
      const to = { '⇧⌘D': 0, '⇧⌘O': 1, '⌥⌘L': 2 }[key]
      if (to !== undefined) { go(app.data.root.kids[to]); return true }
      if (key === '⇧⌘⌫') { empty(); return true }
      return false
    },
    edit(what, win) {
      if (what === 'copy' && picked(win).length) { Desk.clipboard = { files: picked(win).map((n) => n.id) }; Desk.note('file.copy', { names: picked(win).map((n) => n.name) }); return true }
      if (what === 'paste' && Desk.clipboard?.files) { const to = place(win); for (const id of Desk.clipboard.files) { const src = byId(id); if (src) { const copy = structuredClone(src); (function fresh(n) { n.id = ++ids; n.kids?.forEach(fresh) })(copy); copy.name = freeName(to, copy.name); to.kids.push(stamp(copy, to)) } } Desk.note('file.paste', { to: pathOf(to) }); redraw(); return true }
      if (what === 'selectAll') { const v = win ?? desktop; v.picked = new Set(v.dir.kids.map((n) => n.id)); redraw(); return true }
      return false
    },
    search: (q) => all(app.data.root).filter((n) => n.parent?.parent !== undefined && n.parent && n.name.toLowerCase().includes(q)).map((n) => ({ title: n.name, kind: KINDS[n.kind] ?? '文稿', icon: iconOf(n), run: () => openNode(n) })),
    reopen(win, args) { if (args.path) win.show(node(args.path)) },
  })
  const TRASH = { name: '废纸篓', kind: 'folder', id: 0, get kids() { return app.data.trash }, trash: true }
  const node = (path) => path.split('/').filter(Boolean).reduce((n, name) => n?.kids.find((k) => k.name === name), app.data.root)
  const byId = (id) => all(app.data.root).find((n) => n.id === Number(id)) ?? app.data.trash.find((n) => n.id === Number(id))
  const desktop = { get dir() { return app.data.root.kids[0] }, picked: new Set(), box: null }
  const place = (win) => (win && !win.dir.trash ? win.dir : desktop.dir)
  const picked = (win) => { const v = win ?? desktop; return v.dir.kids.filter((n) => v.picked.has(n.id)) }
  const redraw = () => { for (const w of app.wins) w.draw(); drawDesktop() }
  const freeName = (dir, name) => { if (!dir.kids.some((k) => k.name === name)) return name; const m = /^(.*?)(\.[^.]+)?$/.exec(name); for (let i = 2; ; i++) { const t = `${m[1]} ${i}${m[2] ?? ''}`; if (!dir.kids.some((k) => k.name === t)) return t } }
  const go = (n) => { const w = app.wins.at(-1); if (w) { w.show(n); Desk.raise(w) } else build(Desk.openWindow(app, {}), n) }
  const inside = (n, dir) => { for (let d = dir; d; d = d.parent) if (d === n) return true; return false }

  function move(nodes, to) {
    const moving = nodes.filter((n) => n !== to && n.parent !== to && !inside(n, to))
    if (!moving.length) return
    if (to.trash) return trash(moving)
    for (const n of moving) { detach(n); n.name = freeName(to, n.name); to.kids.push(stamp(n, to)) }
    Desk.note('file.move', { names: moving.map((n) => n.name), to: pathOf(to) }); redraw()
  }
  const twin = (n) => { n.parent.kids.push(stamp({ ...structuredClone(n), id: undefined, name: freeName(n.parent, n.name) }, n.parent)); Desk.note('file.duplicate', { name: n.name }); redraw() }
  const detach = (n) => { if (n.parent) n.parent.kids = n.parent.kids.filter((k) => k !== n); else app.data.trash = app.data.trash.filter((k) => k !== n) }
  function trash(nodes) { for (const n of nodes) { detach(n); n.parent = null; app.data.trash.push(n) } Desk.note('file.trash', { names: nodes.map((n) => n.name) }); redraw() }
  function newFolder(dir) { const n = stamp({ name: freeName(dir, '未命名文件夹'), kind: 'folder', kids: [], date: '2026-12-23' }, dir); dir.kids.push(n); Desk.note('file.newFolder', { in: pathOf(dir) }); const v = app.wins.find((w) => w.dir === dir) ?? desktop; v.picked = new Set([n.id]); redraw(); rename(v === desktop ? null : v, n) }
  async function empty() { if (!app.data.trash.length) return; const { button } = await Desk.alert({ title: '确定要永久抹掉废纸篓中的项目吗？', text: '此操作不能撤销。', buttons: ['取消', '清倒废纸篓'], danger: '清倒废纸篓', icon: DeskIcons.app.finder }); if (button === '清倒废纸篓') { Desk.note('trash.empty', { names: app.data.trash.map((n) => n.name) }); app.data.trash = []; redraw() } }

  function rename(win, n) {
    const root = win?.el ?? $('#desktop')
    const label = $(`[data-file="${n.id}"] .file-name`, root); if (!label) return
    const input = h('input', { class: 'file-edit', type: 'text', value: n.name, 'aria-label': '文件名' })
    let over = false
    const done = (keep) => { if (over) return; over = true; const name = input.value.trim(); if (keep && name && name !== n.name) { const from = n.name; n.name = freeName({ kids: n.parent.kids.filter((k) => k !== n) }, name); if (n.kind !== 'folder' && !/\.[^.]+$/.test(n.name)) n.name += `.${n.kind}`; Desk.note('file.rename', { from, to: n.name }) } redraw() }
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false) })
    input.addEventListener('blur', () => done(true))
    for (const t of ['mousedown', 'click', 'dblclick']) input.addEventListener(t, (e) => e.stopPropagation())
    label.replaceWith(input); input.focus(); input.setSelectionRange(0, n.kind === 'folder' ? n.name.length : n.name.replace(/\.[^.]+$/, '').length)
  }

  function openNode(n, win = null) {
    if (n.kind === 'folder') return win ? win.show(n) : app.wins.length ? go(n) : Desk.openWindow(app, { path: pathOf(n) })
    Desk.note('file.open', { name: n.name })
    const key = { pdf: 'preview', png: 'preview', jpg: 'preview', key: 'slides', txt: 'textedit', docx: 'textedit' }[n.kind]
    if (Desk.appBy(key)) Desk.launch(Desk.appBy(key), { file: n.name, text: n.text ?? '', node: n, fresh: key === 'textedit' })
    else Desk.alert({ title: `没有能打开“${n.name}”的应用`, buttons: ['好'] })
  }

  /** 一个视图（窗口里的或者桌面上的）里的一样东西：点选、双击、拖、右键。 */
  function item(n, view, win) {
    const el = h('div', { class: `file${view.picked.has(n.id) ? ' on' : ''}`, 'data-file': n.id, ...(n.kind === 'folder' ? { 'data-folder': n.id } : {}), role: 'img', 'aria-label': n.name, 'aria-selected': String(view.picked.has(n.id)) }, h('div', { class: 'file-icon', html: iconOf(n) }), h('div', { class: 'file-name' }, n.name))
    if (win && app.data.view === '列表') el.append(h('span', { class: 'file-date' }, n.date ?? '--'), h('span', { class: 'file-size' }, n.kind === 'folder' ? '--' : n.size > 1000 ? `${(n.size / 1000).toFixed(1)} MB` : `${n.size} KB`), h('span', { class: 'file-kind' }, KINDS[n.kind] ?? '文稿'))
    const pick = (e) => { if (e.metaKey) view.picked.has(n.id) ? view.picked.delete(n.id) : view.picked.add(n.id); else if (e.shiftKey && view.picked.size) { const kids = view.shown ?? view.dir.kids; const a = kids.findIndex((k) => view.picked.has(k.id)), b = kids.indexOf(n); view.picked = new Set(kids.slice(Math.min(a, b), Math.max(a, b) + 1).map((k) => k.id)) } else if (!view.picked.has(n.id)) view.picked = new Set([n.id]); mark(view) }
    el.addEventListener('mousedown', (e) => {
      if (e.button) return
      e.stopPropagation(); const had = view.picked.has(n.id); pick(e)
      let ghost = null, over = null
      Desk.drag(e, { move: (dx, dy, ev) => {
        if (!ghost && Math.hypot(dx, dy) < 5) return
        const many = view.dir.kids.filter((k) => view.picked.has(k.id))
        ghost ??= (() => { const g = h('div', { class: 'file-ghost' }, h('div', { class: 'file-icon', html: iconOf(n) }), h('span', {}, many.length > 1 ? `${many.length} 个项目` : n.name)); $('#popups').append(g); return g })()
        ghost.style.left = `${ev.clientX - 30}px`; ghost.style.top = `${ev.clientY - 26}px`
        const under = document.elementsFromPoint(ev.clientX, ev.clientY).find((x) => !x.closest('.file-ghost') && !x.closest('#pointer'))?.closest('[data-folder]')
        if (under !== over) { over?.classList.remove('drop'); over = under && !view.picked.has(Number(under.dataset.folder)) ? under : null; over?.classList.add('drop') }
      }, end: (ev) => {
        if (!ghost) { if (had && !ev.metaKey && !ev.shiftKey && view.picked.size > 1) { view.picked = new Set([n.id]); mark(view) } return }
        ghost.remove(); over?.classList.remove('drop')
        if (over) move(view.dir.kids.filter((k) => view.picked.has(k.id)), over.dataset.folder === '0' ? TRASH : byId(over.dataset.folder) ?? desktop.dir)
      } })
    })
    el.addEventListener('dblclick', (e) => { e.stopPropagation(); openNode(n, win) })
    el.addEventListener('contextmenu', (e) => {
      if (!view.picked.has(n.id)) { view.picked = new Set([n.id]); mark(view) }
      const sel = view.dir.kids.filter((k) => view.picked.has(k.id))
      Desk.context(e, n.parent ? [{ title: '打开', run: () => openNode(n, win) }, '-', { title: '移到废纸篓', run: () => trash(sel) }, '-', { title: '显示简介', run: () => Desk.alert({ title: n.name, text: `种类：${KINDS[n.kind] ?? '文稿'}\n大小：${n.size ? `${n.size} KB` : '--'}\n修改时间：${n.date ?? '--'}`, buttons: ['好'] }) }, { title: '重新命名', disabled: sel.length !== 1, run: () => rename(win, n) }, { title: '复制', run: () => twin(n) }, { title: `拷贝“${n.name}”`, key: '⌘C', run: () => app.edit('copy', win) }]
        : [{ title: '放回原处', run: () => { detach(n); app.data.root.kids[2].kids.push(stamp(n, app.data.root.kids[2])); redraw() } }, '-', { title: '清倒废纸篓', run: empty }])
    })
    return el
  }
  const mark = (view) => { for (const el of view.box?.querySelectorAll('[data-file]') ?? []) { const on = view.picked.has(Number(el.dataset.file)); el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)) } }

  /** 在空白处按下：取消选中，拖出一个框就框选。 */
  function band(box, view) {
    box.addEventListener('mousedown', (e) => {
      if (e.button || e.target.closest('[data-file],input,button')) return
      view.picked = new Set(); mark(view)
      const r0 = box.getBoundingClientRect(); let frame = null
      Desk.drag(e, { move: (dx, dy) => {
        frame ??= box.appendChild(h('div', { class: 'band' }))
        const x = Math.min(e.clientX, e.clientX + dx), y = Math.min(e.clientY, e.clientY + dy), w = Math.abs(dx), hh = Math.abs(dy)
        Object.assign(frame.style, { left: `${x - r0.left + box.scrollLeft}px`, top: `${y - r0.top + box.scrollTop}px`, width: `${w}px`, height: `${hh}px` })
        view.picked = new Set([...box.querySelectorAll('[data-file]')].filter((el) => { const r = el.getBoundingClientRect(); return r.left < x + w && r.right > x && r.top < y + hh && r.bottom > y }).map((el) => Number(el.dataset.file))); mark(view)
      }, end: () => frame?.remove() })
    })
    box.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-file]')) return; Desk.context(e, view.dir.trash ? [{ title: '清倒废纸篓', run: empty }] : [{ title: '新建文件夹', key: '⇧⌘N', run: () => newFolder(view.dir) }, '-', { title: '粘贴项目', disabled: !Desk.clipboard?.files, run: () => app.edit('paste', view === desktop ? null : view) }, '-', { title: '显示方式', items: ['图标', '列表'].map((v) => ({ title: v, checked: app.data.view === v, run: () => { app.data.view = v; redraw() } })) }]) })
  }

  function build(win, dir) {
    if (win.box) return win.show(dir)
    win.picked = new Set(); win.dir = dir; win.trail = [dir]; win.pos = 0; win.sort = ['name', 1]; win.query = ''
    const title = h('span', { class: 'win-title' })
    const step = win.step = (d) => { const to = win.trail[win.pos + d]; if (to) { win.pos += d; win.dir = to; win.picked.clear(); win.draw() } }
    const back = ui.button('‹', () => step(-1), { 'aria-label': '后退', class: 'fi-nav' })
    const next = ui.button('›', () => step(1), { 'aria-label': '前进', class: 'fi-nav' })
    const views = ui.segment('显示方式', ['图标', '列表'], app.data.view, (v) => { app.data.view = v; redraw() })
    const side = h('div', { class: 'fi-side' }), box = win.box = h('div', { class: 'fi-files scroll' }), heads = h('div', { class: 'fi-heads' }), foot = h('div', { class: 'fi-foot' })
    win.body.append(h('div', { class: 'fi-left' }, h('div', { class: 'fi-top', 'data-drag': '' }), side), h('div', { class: 'fi-main' }, h('div', { class: 'fi-bar', 'data-drag': '' }, back, next, title, views, ui.field({ label: '搜索', placeholder: '搜索', cls: 'fi-search', input: (v) => { win.query = v.trim(); win.draw() } })), heads, box, foot))
    band(box, win)
    win.show = (d) => { win.dir = d; win.trail = [...win.trail.slice(0, win.pos + 1), d]; win.pos = win.trail.length - 1; win.picked = new Set(); win.draw() }
    win.draw = () => {
      win.title = win.dir.name; title.textContent = win.dir.name
      back.disabled = win.pos === 0; next.disabled = win.pos >= win.trail.length - 1
      for (const t of views.children) t.setAttribute('aria-selected', String(t.textContent === app.data.view))
      const spot = (n, icon) => h('div', { class: `fi-spot${win.dir === n ? ' on' : ''}`, role: 'row', 'aria-label': n.name, 'aria-selected': String(win.dir === n), 'data-folder': n.id, onclick: () => win.show(n) }, h('span', {}, icon), n.name)
      side.replaceChildren(h('em', {}, '个人收藏'), ...app.data.root.kids.map((n) => spot(n, { 桌面: '🖥', 文稿: '📄', 下载: '⬇️', 图片: '🏞' }[n.name] ?? '📁')), h('em', {}, '位置'), spot(TRASH, '🗑'))
      const list = app.data.view === '列表'
      const [key, dir2] = win.sort
      win.shown = [...(win.query ? all(app.data.root).filter((n) => n.parent?.parent !== undefined && n.parent && n.name.includes(win.query)) : win.dir.kids)]
      if (list) win.shown.sort((a, b) => dir2 * (key === 'size' ? (a.size ?? 0) - (b.size ?? 0) : String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'zh')))
      heads.replaceChildren(...(list ? [['name', '名称'], ['date', '修改日期'], ['size', '大小'], ['kind', '种类']].map(([k, t]) => h('div', { role: 'columnheader', class: `h-${k}`, 'aria-label': t, onclick: () => { win.sort = [k, win.sort[0] === k ? -win.sort[1] : 1]; win.draw() } }, t, win.sort[0] === k ? (win.sort[1] > 0 ? ' ⌃' : ' ⌄') : '')) : []))
      box.className = `fi-files scroll ${list ? 'as-list' : 'as-icons'}`
      box.dataset.folder = win.dir.trash ? '0' : win.dir.id
      box.replaceChildren(...win.shown.map((n) => item(n, win, win)))
      if (win.dir.trash) box.prepend(h('div', { class: 'fi-trash' }, h('span', {}, '废纸篓'), ui.button('清倒', empty, { disabled: !app.data.trash.length })))
      foot.textContent = `${win.shown.length} 项`
      if (Desk.front() === win) Desk.renderBar()
    }
    win.draw()
  }

  function drawDesktop() {
    const root = $('#desktop')
    if (!desktop.box) { desktop.box = root; band(root, desktop) }
    root.dataset.folder = String(desktop.dir.id)
    root.querySelector('.desk-col')?.remove()
    root.append(h('div', { class: 'desk-col' }, desktop.dir.kids.map((n) => item(n, desktop, null))))
  }
})()
