/** 日历：周视图能拖出一段新日程、拖着挪、拖下沿改长短；点一下选中，按 ⌫ 删掉；双击改细节；另有月视图。周一打头。 */
(() => {
  const { h, ui } = Desk
  const HOUR = 46, FIRST = 7, LAST = 23, DAY = 86400000
  const CALS = { 工作: '#d64545', 家里: '#2f7fd6', 健康: '#2c9a5c', 生日: '#c07a12' }
  const pad = (n) => String(n).padStart(2, '0')
  const at = (offset, time) => { const [H, M] = time.split(':').map(Number); const d = Desk.today(); d.setDate(d.getDate() + offset); d.setHours(H, M); return iso(d) }
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  const parse = (s) => { const [a, b] = s.split(' '); const [y, m, d] = a.split('-').map(Number), [H, M] = b.split(':').map(Number); return new Date(y, m - 1, d, H, M) }
  /** 日期框里打的字 → '2026-12-25'。2026/12/25、12-25、12月25日 都认；不是日子的给 null。 */
  const dayOf = (text, year) => {
    const m = /^(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(text.trim())
    if (!m) return null
    const d = new Date(Number(m[1] ?? year), m[2] - 1, m[3])
    return d.getMonth() === m[2] - 1 && d.getDate() === Number(m[3]) ? iso(d).slice(0, 10) : null
  }
  const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x }
  const app = Desk.app({
    key: 'calendar', id: 'com.apple.iCal', name: '日历', en: 'Calendar', aliases: ['日程', '日程表'], icon: DeskIcons.app.calendar(new Date(Desk.now())), order: 5, size: [1040, 700], at: [220, 60], min: [720, 420],
    data: { mode: '周', offset: 0, hidden: [], events: [
      { id: 1, title: '周会', start: at(-2, '10:00'), end: at(-2, '11:00'), cal: '工作' }, { id: 2, title: '牙医', start: at(-1, '15:30'), end: at(-1, '16:30'), cal: '健康' },
      { id: 3, title: '和设计对稿', start: at(0, '14:00'), end: at(0, '15:00'), cal: '工作' }, { id: 4, title: '跑步', start: at(0, '19:00'), end: at(0, '19:45'), cal: '健康' },
      { id: 5, title: '客户电话会', start: at(1, '10:30'), end: at(1, '11:30'), cal: '工作' }, { id: 6, title: '看展', start: at(3, '14:00'), end: at(3, '17:00'), cal: '家里' }, { id: 7, title: '大扫除', start: at(4, '09:30'), end: at(4, '11:30'), cal: '家里' },
    ] },
    open(win) {
      const d = app.data
      const head = h('div', { class: 'ca-head' }), grid = h('div', { class: 'ca-grid scroll' }), title = h('b', { class: 'win-title ca-title' }), side = h('div', { class: 'ca-side' })
      const base = () => { const x = monday(Desk.now()); x.setDate(x.getDate() + d.offset * 7); return x }
      const snap = (m) => Math.round(m / 15) * 15
      const spot = (e) => { const r = inner.getBoundingClientRect(); const w = r.width / 7; return { day: Desk.clamp(Math.floor((e.clientX - r.left) / w), 0, 6), min: Desk.clamp((e.clientY - r.top) / HOUR * 60 + FIRST * 60, FIRST * 60, LAST * 60) } }
      const when = (day, min) => { const x = base(); x.setDate(x.getDate() + day); x.setHours(0, Math.round(min)); return iso(x) }
      const save = (what, ev) => Desk.note(`event.${what}`, { ...ev })
      let inner = null, card = null, chosen = null // chosen：点中的那条，按 ⌫ 就删它
      const paint = (el, ev) => { const on = ev === chosen; el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)); Object.assign(el.style, { background: on ? CALS[ev.cal] : `${CALS[ev.cal]}26`, color: on ? '#fff' : CALS[ev.cal] }) }
      const choose = (ev) => { chosen = ev; for (const el of inner?.querySelectorAll('.ca-ev') ?? []) paint(el, el.entry) }
      const gone = [] // 删掉的，⌘Z 一条一条找回来
      const drop = (ev) => { const i = d.events.indexOf(ev); chosen = null; d.events.splice(i, 1); gone.push([i, ev]); save('delete', ev); draw() }
      win.erase = () => { if (!chosen || card) return false; drop(chosen); return true }
      win.restore = () => { const [i, ev] = gone.pop() ?? []; if (!ev) return false; d.events.splice(i, 0, ev); save('restore', ev); draw(); return true }
      const shut = () => { if (card?.contains(document.activeElement)) document.activeElement.blur(); card?.remove(); card = null } // 先让正在改的框生效，再收起来
      /** 细节卡：标题、起止、哪本日历、备注、删除。 */
      const detail = (ev, near, fresh = false) => {
        shut()
        const r = near.getBoundingClientRect(), wr = win.el.getBoundingClientRect()
        const times = Array.from({ length: (LAST - FIRST) * 4 }, (_, i) => `${pad(FIRST + (i >> 2))}:${pad((i % 4) * 15)}`)
        const name = ui.field({ label: '标题', value: ev.title, placeholder: '新建日程', cls: 'ca-name', input: (v) => { ev.title = v; draw(false) }, enter: () => { save('edit', ev); shut(); draw() } })
        const setTime = (k, v) => { const len = parse(ev.end) - parse(ev.start); ev[k] = `${ev[k].slice(0, 10)} ${v}`; if (k === 'start') ev.end = iso(new Date(parse(ev.start).getTime() + len)); else if (parse(ev.end) <= parse(ev.start)) ev.end = iso(new Date(parse(ev.start).getTime() + 15 * 60000)); save('edit', ev); draw(false); endBox.set(ev.end.slice(11)) }
        const timeBox = (k) => ui.popup({ label: k === 'start' ? '开始时间' : '结束时间', options: times, value: ev[k].slice(11), change: (v) => setTime(k, v), cls: 'ca-time' })
        const endBox = timeBox('end')
        const p = parse(ev.start)
        const dateBox = ui.field({ label: '日期', value: ev.start.slice(0, 10), cls: 'ca-date', commit: (v, el) => { const to = dayOf(v, ev.start.slice(0, 4)); if (to && to !== ev.start.slice(0, 10)) { ev.start = `${to} ${ev.start.slice(11)}`; ev.end = `${to} ${ev.end.slice(11)}`; save('edit', ev); draw(false) } el.value = ev.start.slice(0, 10) } })
        card = h('div', { class: 'ca-card', role: 'dialog', 'aria-label': '日程' }, name, h('div', { class: 'ca-line' }, dateBox, h('span', {}, `周${'日一二三四五六'[p.getDay()]}`)), h('div', { class: 'ca-line' }, timeBox('start'), '到', endBox), h('div', { class: 'ca-line' }, '日历', ui.popup({ label: '日历', options: Object.keys(CALS), value: ev.cal, change: (v) => { ev.cal = v; save('edit', ev); draw(false) } })),
          h('textarea', { class: 'ca-notes', placeholder: '备注', 'aria-label': '备注', value: ev.notes ?? '', oninput: (e) => { ev.notes = e.target.value } }), h('div', { class: 'ca-line ca-foot' }, ui.button('删除', () => { shut(); drop(ev) }, { class: 'warn' }), ui.button('完成', () => { save('edit', ev); shut(); draw() }, { class: 'ok' })))
        card.addEventListener('mousedown', (e) => e.stopPropagation())
        win.el.append(card)
        const left = r.right - wr.left + 8 + 290 > win.w ? r.left - wr.left - 298 : r.right - wr.left + 8
        Object.assign(card.style, { left: `${Math.max(8, left)}px`, top: `${Desk.clamp(r.top - wr.top - 10, 56, win.h - 300)}px` })
        if (fresh) { name.focus(); name.select() }
      }
      const block = (ev, day) => {
        const s = parse(ev.start), e = parse(ev.end), top = (s.getHours() + s.getMinutes() / 60 - FIRST) * HOUR, len = (e - s) / 3600000 * HOUR
        const el = h('div', { class: 'ca-ev', role: 'button', 'aria-label': `${ev.title || '新建日程'}，${ev.start.slice(5, 10)} ${ev.start.slice(11)} 到 ${ev.end.slice(11)}`, style: { left: `calc(${day * 100 / 7}% + 2px)`, width: `calc(${100 / 7}% - 6px)`, top: `${top}px`, height: `${Math.max(16, len - 2)}px`, background: `${CALS[ev.cal]}26`, borderColor: CALS[ev.cal], color: CALS[ev.cal] } }, h('b', {}, ev.title || '新建日程'), len > 30 ? h('span', {}, `${ev.start.slice(11)}–${ev.end.slice(11)}`) : null, h('i', { class: 'ca-foot-grip' }))
        el.entry = ev; paint(el, ev)
        el.addEventListener('mousedown', (e) => {
          if (e.button) return
          e.stopPropagation(); shut(); choose(ev)
          const from = { start: ev.start, end: ev.end }, len = parse(ev.end) - parse(ev.start), size = e.target.classList.contains('ca-foot-grip'), a = spot(e), off = a.min - (parse(ev.start).getHours() * 60 + parse(ev.start).getMinutes())
          let moved = false
          Desk.drag(e, { move: (dx, dy, m) => { if (!moved && Math.hypot(dx, dy) < 4) return; moved = true; const q = spot(m); if (size) { ev.end = when(day, Math.max(snap(q.min), parse(from.start).getHours() * 60 + parse(from.start).getMinutes() + 15)) } else { ev.start = when(q.day, snap(q.min - off)); ev.end = iso(new Date(parse(ev.start).getTime() + len)) } draw(false) }, end: () => { if (moved) { save(size ? 'resize' : 'move', ev); draw() } } })
        })
        el.addEventListener('dblclick', (e) => { e.stopPropagation(); detail(ev, el) })
        el.addEventListener('contextmenu', (e) => { choose(ev); Desk.context(e, [{ title: '显示简介', run: () => detail(ev, el) }, { title: '日历', items: Object.keys(CALS).map((c) => ({ title: c, checked: c === ev.cal, swatch: CALS[c], run: () => { ev.cal = c; save('edit', ev); draw() } })) }, '-', { title: '删除', run: () => drop(ev) }]) })
        return el
      }
      const draw = (whole = true) => {
        const b = base(), days = Array.from({ length: 7 }, (_, i) => { const x = new Date(b); x.setDate(b.getDate() + i); return x })
        const mid = d.mode === '月' ? new Date(new Date(Desk.now()).getFullYear(), new Date(Desk.now()).getMonth() + d.offset, 1) : days[3]
        title.textContent = `${mid.getFullYear()}年${mid.getMonth() + 1}月`
        const show = d.events.filter((e) => !d.hidden.includes(e.cal))
        const today = Desk.today().getTime()
        if (d.mode === '月') {
          chosen = null
          const first = monday(mid)
          head.replaceChildren(...'一二三四五六日'.split('').map((c) => h('div', { class: 'ca-mday' }, `周${c}`)))
          grid.className = 'ca-grid ca-month'
          grid.replaceChildren(...Array.from({ length: 42 }, (_, i) => { const x = new Date(first); x.setDate(first.getDate() + i); const key = iso(x).slice(0, 10); return h('div', { class: `ca-cell${x.getMonth() !== mid.getMonth() ? ' out' : ''}${x.getTime() === today ? ' now' : ''}` }, h('em', {}, x.getDate()), show.filter((e) => e.start.startsWith(key)).map((e) => h('p', { style: { color: CALS[e.cal] } }, `● ${e.start.slice(11)} ${e.title}`))) }))
          return
        }
        head.replaceChildren(h('div', { class: 'ca-gutter' }), ...days.map((x) => h('div', { class: `ca-day${x.getTime() === today ? ' now' : ''}` }, `周${'日一二三四五六'[x.getDay()]} `, h('em', {}, x.getDate()))))
        const top = whole && !win.drawn ? HOUR * 1.6 : grid.scrollTop
        win.drawn = true
        grid.className = 'ca-grid scroll'
        inner = h('div', { class: 'ca-inner', 'data-week': '1', style: { height: `${(LAST - FIRST) * HOUR}px` } }, days.map((x, i) => h('div', { class: `ca-col${x.getTime() === today ? ' now' : ''}`, style: { left: `${i * 100 / 7}%` } })), show.flatMap((e) => { const i = days.findIndex((x) => iso(x).slice(0, 10) === e.start.slice(0, 10)); return i < 0 ? [] : [block(e, i)] }))
        inner.addEventListener('mousedown', (e) => {
          if (e.button) return
          choose(null)
          if (card) { shut(); return }
          const a = spot(e), from = Math.floor((a.min + 5) / 15) * 15 // 差几个点压在线上面的，也算这条线
          let ev = null
          Desk.drag(e, { move: (dx, dy, m) => { if (!ev && Math.abs(dy) < 6) return; const to = snap(spot(m).min); if (!ev) { ev = { id: Math.max(0, ...d.events.map((x) => x.id)) + 1, title: '', cal: '工作' }; d.events.push(ev) } ev.start = when(a.day, Math.min(from, to)); ev.end = when(a.day, Math.max(from + 15, to)); draw(false) }, end: () => { if (ev) { save('create', ev); draw(false); const el = [...inner.querySelectorAll('.ca-ev')].find((x) => x.textContent.startsWith('新建日程')); if (el) detail(ev, el, true) } } })
        })
        inner.addEventListener('dblclick', (e) => { const a = spot(e), from = Math.floor(a.min / 60) * 60; const ev = { id: Math.max(0, ...d.events.map((x) => x.id)) + 1, title: '', cal: '工作', start: when(a.day, from), end: when(a.day, from + 60) }; d.events.push(ev); save('create', ev); draw(false); const el = [...inner.querySelectorAll('.ca-ev')].find((x) => x.textContent.startsWith('新建日程')); if (el) detail(ev, el, true) })
        const nowMin = (() => { const n = new Date(Desk.now()); return d.offset === 0 ? (n.getHours() + n.getMinutes() / 60 - FIRST) * HOUR : -1 })()
        if (nowMin > 0) inner.append(h('div', { class: 'ca-now', style: { top: `${nowMin}px` } }))
        grid.replaceChildren(h('div', { class: 'ca-hours', style: { height: `${(LAST - FIRST) * HOUR}px` } }, Array.from({ length: LAST - FIRST }, (_, i) => h('span', { style: { top: `${i * HOUR - 8}px` } }, i ? `${FIRST + i}:00` : ''))), inner)
        grid.scrollTop = top
      }
      win.draw = draw
      const jump = (n) => { chosen = null; d.offset = n === 0 ? 0 : d.offset + n; shut(); draw() }
      side.append(h('div', { class: 'ca-top', 'data-drag': '' }), h('em', {}, '我的日历'), ...Object.entries(CALS).map(([c, color]) => { const el = ui.check(c, true, (v) => { d.hidden = v ? d.hidden.filter((x) => x !== c) : [...d.hidden, c]; draw() }); el.style.setProperty('--c', color); el.classList.add('ca-cal'); return el }))
      win.body.append(side, h('div', { class: 'ca-main' }, h('div', { class: 'ca-bar', 'data-drag': '' }, title, ui.button('‹', () => jump(-1), { 'aria-label': '上一页', class: 'ca-nav' }), ui.button('今天', () => jump(0), { class: 'ca-nav wide' }), ui.button('›', () => jump(1), { 'aria-label': '下一页', class: 'ca-nav' }), h('span', { class: 'bar-gap' }), ui.segment('视图', ['周', '月'], d.mode, (v) => { d.mode = v; d.offset = 0; shut(); draw() })), head, grid))
      win.make = () => { const ev = { id: Math.max(0, ...d.events.map((x) => x.id)) + 1, title: '', cal: '工作', start: at(0, '12:00'), end: at(0, '13:00') }; d.mode = '周'; d.offset = 0; d.events.push(ev); save('create', ev); draw(false); const el = [...inner.querySelectorAll('.ca-ev')].find((x) => x.textContent.startsWith('新建日程')); if (el) detail(ev, el, true) }
      draw()
    },
    keys: (key, win) => (key === '⌫' || key === 'Delete') && !document.activeElement?.matches('input, textarea') && Boolean(win?.erase()),
    edit: (what, win) => what === 'undo' && Boolean(win?.restore()),
    menus: (win) => [{ title: '文件', items: [{ title: '新建日程', key: '⌘N', disabled: !win, run: () => win.make() }, '-', { title: '关闭窗口', key: '⌘W', disabled: !win, run: () => win.close() }] },
      { title: '显示', items: [{ title: '按周', key: '⌘2', run: () => { app.data.mode = '周'; win?.draw() } }, { title: '按月', key: '⌘3', run: () => { app.data.mode = '月'; win?.draw() } }, '-', { title: '前往今天', key: '⌘T', run: () => { app.data.offset = 0; win?.draw() } }] }],
  })
})()
