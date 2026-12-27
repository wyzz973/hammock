/**
 * 浏览器：多个标签页、地址栏、书签栏、前进后退、页内查找、缩放。
 * 网站在 site-*.js 里，用 Desk.site({ key, host, name, data, index, render(page) }) 登记，数据在 state().sites 里查。
 * 网页要 0.3 到 1.5 秒才出来：先走进度条，半路换成一片空白，再出内容。同一个网址每次一样久。
 */
(() => {
  const { h, $, ui, sleep, hash, clamp } = Desk
  const boot = window.__desk ?? {}
  const START = 'about:start'

  Desk.sites = new Map()
  Desk.site = (spec) => { const site = { index: [], ...spec, data: { ...structuredClone(spec.data ?? {}), ...(boot.data?.[spec.key] ?? {}) } }; Desk.sites.set(spec.host, site); return site }
  Desk.siteBy = (key) => [...Desk.sites.values()].find((s) => s.key === key)

  const parse = (url) => { try { return new URL(url) } catch { return new URL(START) } }
  /** 地址栏里打的是网址还是要搜的词。 */
  const target = (text) => { const s = text.trim(); if (/^(https?|about):/i.test(s)) return s; if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s)) return `https://${s}`; return `https://find.example/?q=${encodeURIComponent(s)}` }
  /** 这块桌面断着网，常见的搜索引擎都由“寻一寻”顶上；没带要搜的词就去它的首页。 */
  const ENGINES = { 'bing.com': 'q', 'google.com': 'q', 'baidu.com': 'wd', 'sogou.com': 'query', 'so.com': 'q', 'duckduckgo.com': 'q' }
  const stand = (url) => { const u = parse(url), key = ENGINES[u.host.replace(/^(?:www|cn|m)\./, '')]; if (!key) return url; const q = u.searchParams.get(key) ?? u.searchParams.get('q'); return q ? `https://find.example/?q=${encodeURIComponent(q)}` : 'https://find.example/' }
  const pretty = (url) => (url === START ? '' : decodeURI(url).replace(/^https?:\/\//, '').replace(/\/$/, ''))

  const app = Desk.app({
    key: 'browser', id: 'com.apple.Safari', name: '浏览器', en: 'Safari', aliases: ['网页', '网页浏览器', '上网', 'Browser', 'Chrome', 'Google Chrome', '谷歌浏览器', '谷歌', '火狐', 'Edge'], icon: DeskIcons.app.browser, order: 2, size: [1180, 800], at: [132, 44], min: [640, 420],
    data: { bookmarks: [['寻一寻', 'https://find.example/'], ['慢读', 'https://read.example/'], ['物集市', 'https://shop.example/'], ['看看', 'https://video.example/'], ['脚下地图', 'https://map.example/'], ['信箱', 'https://mail.example/'], ['看天', 'https://weather.example/']], history: [] },
    state: () => ({ bookmarks: app.data.bookmarks, history: app.data.history, tabs: app.wins.flatMap((w) => w.tabs.map((t) => ({ url: t.url, title: t.title, active: t === w.tab, zoom: t.zoom, loading: t.loading, scroll: Math.round(t.root.scrollTop) }))), url: app.wins.at(-1)?.tab?.url ?? null }),
    open(win, args) { build(win); win.add(args.url ?? START) },
    /** 别处叫它打开一个网址：现在这一页是空的就用它，不然开一个新标签页；窗口都关了就新开一个。 */
    go(win, url) { if (!win) Desk.openWindow(app, { url }); else if (win.tab.url === START && !win.tab.loading) win.load(win.tab, url); else win.add(url) },
    menus: (win) => {
      const t = win?.tab
      return [{ title: '文件', items: [{ title: '新建窗口', key: '⌘N', run: () => Desk.openWindow(app, {}) }, { title: '新建标签页', key: '⌘T', disabled: !win, run: () => { win.add(START); win.address.focus() } }, '-', { title: '关闭标签页', key: '⌘W', disabled: !win, run: () => win.drop(t) }] },
        { title: '显示', items: [{ title: '重新载入页面', key: '⌘R', disabled: !t, run: () => win.load(t, t.url, { same: true }) }, '-', { title: '放大', key: '⌘=', disabled: !t, run: () => win.zoomBy(1) }, { title: '缩小', key: '⌘-', disabled: !t, run: () => win.zoomBy(-1) }, { title: '实际大小', key: '⌘0', disabled: !t, run: () => win.zoomBy(0) }, '-', { title: '在页面中查找…', key: '⌘F', disabled: !t, run: () => win.find() }] },
        { title: '历史记录', items: [{ title: '后退', key: '⌘[', disabled: !t || t.pos === 0, run: () => win.step(-1) }, { title: '前进', key: '⌘]', disabled: !t || t.pos >= t.trail.length - 1, run: () => win.step(1) }, '-', ...[...new Map(app.data.history.map((x) => [x.url, x])).values()].slice(-8).reverse().map((x) => ({ title: x.title, run: () => app.go(win, x.url) }))] },
        { title: '书签', items: [{ title: '添加书签', key: '⌘D', disabled: !t || t.url === START, run: () => win.star() }, '-', ...app.data.bookmarks.map(([n, u]) => ({ title: n, run: () => (win ? win.load(win.tab, u) : app.go(null, u)) }))] }]
    },
    keys(key, win) {
      if (!win?.tab) return false
      const el = document.activeElement
      const typing = el?.matches?.('input,textarea,[contenteditable]')
      if (/^⌘[1-9]$/.test(key)) { const t = win.tabs[Number(key[1]) - 1]; if (t) win.show(t); return true }
      if (key === '⌃Tab' || key === '⌃⇧Tab') { const i = win.tabs.indexOf(win.tab); win.show(win.tabs[(i + (key === '⌃Tab' ? 1 : win.tabs.length - 1)) % win.tabs.length]); return true }
      if (key === '⌘L') { win.address.focus(); return true }
      if (typing || win.tab.page?.key?.(key)) return !typing
      const root = win.tab.root, far = root.clientHeight * 0.9
      const by = { '↓': 60, '↑': -60, Space: far, '⇧Space': -far, PageDown: far, PageUp: -far, Home: -1e6, End: 1e6, '⌘↑': -1e6, '⌘↓': 1e6 }[key]
      if (by === undefined) return false
      root.scrollBy({ top: by, behavior: Math.abs(by) > 1000 ? 'instant' : 'smooth' })
      return true
    },
  })

  function build(win) {
    win.tabs = []; win.tab = null
    const strip = h('div', { class: 'bw-tabs', role: 'tablist', 'aria-label': '标签页' }), view = h('div', { class: 'bw-view' })
    const back = ui.button('‹', () => win.step(-1), { 'aria-label': '后退', class: 'bw-nav' }), next = ui.button('›', () => win.step(1), { 'aria-label': '前进', class: 'bw-nav' })
    const again = ui.button('↻', () => { const t = win.tab; if (t.loading) { t.token = null; t.loading = false; win.draw() } else win.load(t, t.url, { same: true }) }, { 'aria-label': '重新载入', class: 'bw-nav small' })
    const address = win.address = ui.field({ label: '地址和搜索栏', placeholder: '搜索或输入网站名称', cls: 'bw-address', enter: (v) => { if (v.trim()) { win.load(win.tab, target(v)); address.blur() } }, onfocus: () => { address.value = pretty(win.tab.url); setTimeout(() => document.activeElement === address && address.select()) }, onblur: () => win.draw() })
    const line = h('i', { class: 'bw-line' }), star = ui.button('☆', () => win.star(), { 'aria-label': '添加书签', class: 'bw-star' })
    const marks = h('div', { class: 'bw-marks' })
    win.body.append(h('div', { class: 'bw' }, h('div', { class: 'bw-top', 'data-drag': '' }, strip, ui.button('+', () => { win.add(START); address.focus() }, { 'aria-label': '新建标签页', class: 'bw-plus' })), h('div', { class: 'bw-bar' }, back, next, again, h('div', { class: 'bw-field' }, address, star, line)), marks, view))

    win.add = (url, { quiet = false } = {}) => {
      const tab = { url: START, title: '起始页', trail: [], pos: -1, zoom: 100, loading: false, root: h('div', { class: 'bw-page scroll', 'data-page': '1' }) }
      const i = win.tabs.indexOf(win.tab)
      win.tabs.splice(i < 0 ? win.tabs.length : i + 1, 0, tab); view.append(tab.root)
      if (!quiet || !win.tab) win.show(tab); else tab.root.hidden = true
      win.load(tab, url); return tab
    }
    win.show = (tab) => { win.closeFind?.(); win.tab = tab; for (const t of win.tabs) t.root.hidden = t !== tab; win.draw(); Desk.renderBar() }
    win.drop = (tab) => { if (win.tabs.length === 1) return win.close(); const i = win.tabs.indexOf(tab); tab.token = null; leave(tab); win.tabs.splice(i, 1); tab.root.remove(); if (tab === win.tab) win.show(win.tabs[Math.min(i, win.tabs.length - 1)]); else win.draw() }
    win.step = (d) => { const t = win.tab, to = t.trail[t.pos + d]; if (to) { t.pos += d; win.load(t, to.url, { stepping: true, scroll: to.scroll }) } }
    win.star = () => { const t = win.tab, i = app.data.bookmarks.findIndex(([, u]) => u === t.url); if (i < 0) app.data.bookmarks.push([t.title.split(' - ')[0].slice(0, 16), t.url]); else app.data.bookmarks.splice(i, 1); Desk.note('bookmark', { url: t.url, on: i < 0 }); win.draw() }
    win.zoomBy = (d) => { const t = win.tab, steps = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250]; t.zoom = d ? steps[clamp(steps.indexOf(t.zoom) + d, 0, steps.length - 1)] : 100; t.root.style.zoom = t.zoom / 100; Desk.note('zoom', { zoom: t.zoom }) }

    win.load = async (tab, asked, { stepping = false, same = false, scroll = 0 } = {}) => {
      const token = tab.token = {}, url = stand(asked)
      const u = parse(url), site = Desk.sites.get(u.host)
      if (tab.trail[tab.pos] && !stepping) tab.trail[tab.pos].scroll = tab.root.scrollTop
      const ms = url === START ? 0 : site?.ms ?? 300 + (hash(url) % 900)
      tab.loading = ms > 0; tab.ms = ms; tab.going = url; win.draw()
      if (ms) { await sleep(ms * 0.45); if (tab.token !== token) return }
      leave(tab)
      tab.url = url; tab.title = site?.name ?? (url === START ? '起始页' : u.host)
      if (!stepping && !same) { tab.trail = [...tab.trail.slice(0, tab.pos + 1), { url, scroll: 0 }]; tab.pos = tab.trail.length - 1 }
      tab.root.className = 'bw-page scroll'; tab.root.replaceChildren(); win.draw()
      if (ms) { await sleep(ms * 0.55); if (tab.token !== token) return }
      tab.loading = false
      paint(win, tab, u, site)
      tab.root.scrollTop = scroll
      if (url !== START) { app.data.history.push({ url, title: tab.title }); Desk.note('page', { url, title: tab.title }) }
      win.draw()
      if (Desk.front() === win) Desk.renderBar()
    }

    win.find = () => {
      win.closeFind?.()
      const count = h('span', {}, '')
      let hits = [], i = 0
      const light = () => { CSS.highlights.set('find', new Highlight(...hits)); CSS.highlights.set('find-now', new Highlight(...hits.slice(i, i + 1))); const el = hits[i]?.startContainer.parentElement; el?.scrollIntoView({ block: 'center' }); count.textContent = field.value ? (hits.length ? `${i + 1}/${hits.length}` : '没有找到') : '' }
      const look = (q) => { hits = []; i = 0; if (q) { const walk = document.createTreeWalker(win.tab.root, NodeFilter.SHOW_TEXT); while (walk.nextNode()) { const t = walk.currentNode.data.toLowerCase(); for (let at = t.indexOf(q.toLowerCase()); at >= 0; at = t.indexOf(q.toLowerCase(), at + q.length)) { const r = document.createRange(); r.setStart(walk.currentNode, at); r.setEnd(walk.currentNode, at + q.length); hits.push(r) } } } light() }
      const move = (d) => { if (hits.length) { i = (i + d + hits.length) % hits.length; light() } }
      const field = ui.field({ label: '在页面中查找', placeholder: '查找', input: look, enter: () => move(1) })
      const bar = h('div', { class: 'bw-find' }, field, count, ui.button('‹', () => move(-1), { 'aria-label': '上一个' }), ui.button('›', () => move(1), { 'aria-label': '下一个' }), ui.button('完成', () => win.closeFind()))
      bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') win.closeFind() })
      win.closeFind = () => { bar.remove(); CSS.highlights.clear(); win.closeFind = null }
      view.append(bar); field.focus()
    }

    win.draw = () => {
      const t = win.tab; if (!t) return
      strip.replaceChildren(...win.tabs.map((x) => { const el = h('div', { class: `bw-tab${x === t ? ' on' : ''}`, role: 'tab', 'aria-label': x.title, 'aria-selected': String(x === t) }, h('span', { class: 'bw-fav' }, Desk.sites.get(parse(x.url).host)?.fav ?? '○'), h('span', { class: 'bw-name' }, x.title), ui.button('×', (e) => { e.stopPropagation(); win.drop(x) }, { 'aria-label': `关闭标签页 ${x.title}`, class: 'bw-x' })); el.addEventListener('mousedown', (e) => { if (!e.target.closest('.bw-x') && !e.button) win.show(x) }); el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: '新建标签页', run: () => win.add(START) }, { title: '复制标签页', run: () => win.add(x.url) }, '-', { title: '关闭标签页', run: () => win.drop(x) }, { title: '关闭其他标签页', disabled: win.tabs.length < 2, run: () => { for (const o of [...win.tabs]) if (o !== x) win.drop(o) } }])); return el }))
      back.disabled = t.pos <= 0; next.disabled = t.pos >= t.trail.length - 1
      again.textContent = t.loading ? '×' : '↻'; again.setAttribute('aria-label', t.loading ? '停止载入' : '重新载入')
      if (document.activeElement !== address) address.value = t.loading ? pretty(t.going) : pretty(t.url).split('/')[0]
      const on = app.data.bookmarks.some(([, x]) => x === t.url); star.textContent = on ? '★' : '☆'; star.setAttribute('aria-label', on ? '移除书签' : '添加书签'); star.hidden = t.url === START
      line.style.transition = 'none'; line.style.width = t.loading ? '8%' : '0'
      if (t.loading) { line.getBoundingClientRect(); line.style.transition = `width ${t.ms}ms cubic-bezier(.2,.7,.4,1)`; line.style.width = '96%' }
      marks.replaceChildren(...app.data.bookmarks.map(([n, u]) => { const el = h('a', { 'data-href': u, class: 'bw-mark' }, h('span', {}, Desk.sites.get(parse(u).host)?.fav ?? '○'), n); el.addEventListener('click', (e) => { if (e.metaKey) win.add(u, { quiet: true }); else win.load(win.tab, u) }); return el }))
      win.title = t.title
    }
    win.onclose = () => { for (const t of win.tabs) { t.token = null; leave(t) } }
  }

  const leave = (tab) => { for (const fn of tab.page?.leaving ?? []) fn(); tab.page = null }

  /** 把一页画出来。page 交给网站自己的 render。 */
  function paint(win, tab, u, site) {
    const root = tab.root
    const page = tab.page = {
      win, tab, root, url: u, path: decodeURIComponent(u.pathname), q: u.searchParams, data: site?.data, leaving: [],
      title: (t) => { tab.title = t; win.draw() },
      go: (to, { blank = false, quiet = false } = {}) => { const url = new URL(to, u).href; if (blank) win.add(url, { quiet }); else win.load(tab, url) },
      a: (to, content, props = {}) => { const { blank, ...rest } = props; const el = h('a', { 'data-href': new URL(to, u).href, ...rest }, content); el.addEventListener('click', (e) => { e.stopPropagation(); page.go(to, { blank: blank || e.metaKey, quiet: e.metaKey }) }); el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: '在新标签页中打开链接', run: () => page.go(to, { blank: true }) }, { title: '拷贝链接', run: () => { Desk.clipboard = new URL(to, u).href; Desk.note('copy', { text: Desk.clipboard }) } }])); return el },
      /** 数据变了，原地重画，不动滚动位置和光标。 */
      redraw: () => {
        const top = root.scrollTop, at = root.contains(document.activeElement) ? document.activeElement : null
        const label = at?.getAttribute('aria-label'), range = at && 'selectionStart' in at ? [at.selectionStart, at.selectionEnd] : null
        const inner = [...root.querySelectorAll('.scroll')].map((el) => [el.className, el.scrollTop]) // 里面自己会滚的列表也留在原处
        for (const fn of page.leaving.splice(0)) fn()
        root.replaceChildren(); site.render(page); root.scrollTop = top
        const now = [...root.querySelectorAll('.scroll')]
        for (const [cls, y] of inner) { const i = now.findIndex((el) => el.className === cls); if (i >= 0) now.splice(i, 1)[0].scrollTop = y }
        // 正在打字的那一格还在，就把光标放回去：真网站重画时也不会丢焦点
        const again = range && label ? [...root.querySelectorAll('input,textarea')].find((el) => el.getAttribute('aria-label') === label) : null
        if (again) { again.focus({ preventScroll: true }); again.setSelectionRange(...range) }
      },
      leave: (fn) => page.leaving.push(fn),
      toast: (text) => { const el = h('div', { class: 'bw-toast', role: 'status' }, text); win.el.querySelector('.bw-view').append(el); setTimeout(() => el.remove(), 2200) },
    }
    root.className = `bw-page scroll site-${site?.key ?? 'none'}`
    root.oncontextmenu = (e) => { const picked = String(getSelection()); Desk.context(e, [...(picked ? [{ title: '拷贝', key: '⌘C', run: () => { Desk.clipboard = picked; Desk.note('copy', { text: picked.slice(0, 200) }) } }, { title: `用寻一寻搜索“${picked.slice(0, 12)}”`, run: () => win.add(target(picked)) }, '-'] : []), { title: '后退', disabled: tab.pos <= 0, run: () => win.step(-1) }, { title: '重新载入页面', run: () => win.load(tab, tab.url, { same: true }) }]) }
    if (u.href === START) {
      root.classList.add('bw-start')
      root.append(h('h2', {}, '个人收藏'), h('div', { class: 'bw-tiles' }, app.data.bookmarks.map(([n, url]) => page.a(url, [h('b', {}, Desk.sites.get(parse(url).host)?.fav ?? '○'), h('span', {}, n)]))))
      tab.title = '起始页'
    } else if (site) site.render(page)
    else { tab.title = '打不开网页'; root.append(h('div', { class: 'bw-lost' }, h('h2', {}, '找不到这个网站'), h('p', {}, `浏览器打不开“${u.host || u.href}”，因为找不到服务器。`))) }
  }
})()
