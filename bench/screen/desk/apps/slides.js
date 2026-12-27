/**
 * 演示文稿：画布应用，控件树里什么都没有。左边缩略图，中间这一页，能放映。
 * 每一页是一份数据（kind + 内容），在 1600×900 的格子里画；画的每样东西都登记名字，题目拿它判圈得对不对。
 */
(() => {
  const { h, ui, clamp } = Desk
  const THEMES = {
    ink: { back: '#ffffff', ink: '#1c2b45', dim: '#7a869b', main: '#2f6fd0', hot: '#e8663d', soft: '#dbe6f7', font: 'PingFang SC' },
    warm: { back: '#fbf4e8', ink: '#4a2c1f', dim: '#a08874', main: '#b8472f', hot: '#2f7f6a', soft: '#f0dfc6', font: 'Songti SC' },
    night: { back: '#12172a', ink: '#eef1fb', dim: '#8e98bb', main: '#6ea8ff', hot: '#ffcc5c', soft: '#26304f', font: 'PingFang SC' },
  }
  const COLORS = ['#2f6fd0', '#e8663d', '#3aa38c', '#c9a227', '#8a63c9', '#9aa3b2']

  const app = Desk.app({
    key: 'slides', id: 'com.apple.iWork.Keynote', name: '演示文稿', en: 'Keynote', aliases: ['幻灯片', 'PPT', 'PowerPoint', '讲稿', '片子'], icon: DeskIcons.app.slides, order: 8, size: [1160, 760], at: [170, 66], min: [700, 460], blind: true,
    data: {
      open: '季度汇报.key', page: 0, showing: false,
      decks: {
        '季度汇报.key': { theme: 'ink', pages: [
          { kind: 'cover', title: '第四季度产品汇报', sub: '用户增长组　2026 年 12 月' },
          { kind: 'bars', title: '月活在十一月到顶', unit: '万人', items: [['7月', 82], ['8月', 91], ['9月', 88], ['10月', 104], ['11月', 131], ['12月', 127]], note: '十一月做了拉新活动，十二月回落一点', foot: '数据口径：当月至少打开过一次的去重用户，不含内部账号；十二月只算到 20 日。' },
          { kind: 'lines', title: '新版留住的人更多', unit: '%', xs: ['第1天', '第3天', '第7天', '第14天', '第30天'], series: [['新版', [71, 58, 49, 43, 38]], ['旧版', [68, 47, 33, 24, 17]]], note: '差距从第三天开始拉开' },
          { kind: 'pie', title: '新用户从哪儿来', items: [['朋友推荐', 42], ['应用商店', 27], ['搜索', 18], ['其他', 13]], note: '四成多是朋友带来的' },
          { kind: 'flow', title: '一个需求要走多久', steps: [['提需求', '0.5 天'], ['评审', '6.5 天'], ['开发', '4 天'], ['测试', '2 天'], ['上线', '0.5 天']], hot: 1, note: '一半的时间卡在评审' },
          { kind: 'table', title: '这一季度的开销', head: ['项目', '10月', '11月', '12月'], rows: [['服务器', '18.2', '21.6', '20.9'], ['带宽', '7.4', '12.8', '11.0'], ['短信', '2.1', '5.9', '3.3'], ['外包', '9.0', '9.0', '4.5']], unit: '万元', foot: '十一月短信费里有 2.6 万元是活动通知，已经和供应商谈好退回一半，下个月到账。' },
          { kind: 'list', title: '明年先做三件事', items: [['评审改成一周两次', '小需求当天给答复'], ['把新版推给所有人', '一月底之前'], ['请老用户带新用户', '送一个月会员']] },
        ] },
      },
    },
    open(win, args) { pick(args); build(win) },
    reopen(win, args) { pick(args); win.draw() },
    state: () => ({ open: app.data.open, page: app.data.page + 1, showing: app.data.showing, title: deck().pages[app.data.page]?.title ?? null }),
    menus: () => [{ title: '播放', items: [{ title: '播放幻灯片', key: '⌥⌘P', run: () => show(true) }] }, { title: '显示', items: [{ title: '下一页', run: () => turn(1) }, { title: '上一页', run: () => turn(-1) }] }],
    keys(key) {
      if (['→', '↓', 'Space', 'PageDown', '↩'].includes(key)) { turn(1); return true }
      if (['←', '↑', 'PageUp'].includes(key)) { turn(-1); return true }
      if (key === 'Home') { turn(-99); return true }
      if (key === 'End') { turn(99); return true }
      if (key === 'Esc' && app.data.showing) { show(false); return true }
      return false
    },
  })
  /** 双击文件打开的：从那一份的第一页开始。 */
  const pick = (args) => { if (args?.file && args.file !== app.data.open) Object.assign(app.data, { open: args.file, page: 0 }) }
  const deck = () => app.data.decks[app.data.open] ?? { theme: 'ink', pages: [{ kind: 'cover', title: String(app.data.open).replace(/\.key$/, ''), sub: '' }] }
  const redraw = () => { for (const w of app.wins) w.draw() }
  const turn = (by) => { const was = app.data.page; app.data.page = clamp(was + by, 0, deck().pages.length - 1); if (was !== app.data.page) Desk.note('slides.page', { page: app.data.page + 1 }); redraw() }
  const show = (on) => { app.data.showing = on; Desk.note('slides.show', { on }); redraw() }

  /** 画一页。g 已经缩放到 1600×900 的格子。 */
  function paint(g, page, T, small = false) {
    const text = (s, x, y, size, { color = T.ink, align = 'left', weight = 400 } = {}) => { g.font = `${weight} ${size}px ${T.font}`; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y) }
    const mark = (name, x, y, w, hgt) => { if (!small) g.mark(name, x, y, w, hgt) }
    g.fillStyle = T.back; g.fillRect(0, 0, 1600, 900)
    if (page.kind !== 'cover') {
      text(page.title, 110, 138, 58, { weight: 700 }); mark('标题', 110, 80, g.measureText(page.title).width, 76)
      if (page.note) { text(page.note, 110, 200, 30, { color: T.dim }); mark('说明', 110, 170, g.measureText(page.note).width, 42) }
      if (page.foot) { text(page.foot, 110, 866, 11.5, { color: T.dim }); mark('脚注', 110, 854, g.measureText(page.foot).width, 16) }
    }
    KINDS[page.kind]?.(g, page, T, text, mark)
  }
  const KINDS = {
    cover(g, p, T, text, mark) { g.fillStyle = T.main; g.fillRect(110, 330, 14, 200); text(p.title, 170, 430, 92, { weight: 700 }); text(p.sub, 170, 510, 36, { color: T.dim }); mark('标题', 170, 340, g.measureText(p.title).width, 110) },
    bars(g, p, T, text, mark) {
      const max = Math.max(...p.items.map(([, v]) => v)) * 1.12, step = 1340 / p.items.length, top = 270, low = 770
      g.strokeStyle = T.soft; g.lineWidth = 2; for (let i = 0; i <= 4; i++) { const y = low - (low - top) * i / 4; g.beginPath(); g.moveTo(130, y); g.lineTo(1490, y); g.stroke() }
      text(`单位：${p.unit}`, 1490, 200, 24, { color: T.dim, align: 'right' })
      const best = Math.max(...p.items.map(([, v]) => v))
      p.items.forEach(([name, v], i) => { const x = 150 + step * i + step * 0.2, w = step * 0.6, y = low - (low - top) * v / max; g.fillStyle = v === best ? T.hot : T.main; g.fillRect(x, y, w, low - y); text(String(v), x + w / 2, y - 16, 34, { align: 'center', weight: 600 }); text(name, x + w / 2, 816, 28, { align: 'center', color: T.dim }); mark(`柱：${name}`, x, y - 50, w, low - y + 100) })
    },
    lines(g, p, T, text, mark) {
      const all = p.series.flatMap(([, ys]) => ys), max = Math.max(...all) * 1.12, top = 270, low = 770, at = (i, v) => [190 + i * (1080 / (p.xs.length - 1)), low - (low - top) * v / max]
      g.strokeStyle = T.soft; g.lineWidth = 2; for (let i = 0; i <= 4; i++) { const y = low - (low - top) * i / 4; g.beginPath(); g.moveTo(130, y); g.lineTo(1330, y); g.stroke(); text(`${Math.round(max * i / 4)}`, 118, y + 9, 22, { align: 'right', color: T.dim }) }
      p.xs.forEach((x, i) => text(x, at(i, 0)[0], 816, 26, { align: 'center', color: T.dim }))
      p.series.forEach(([name, ys], k) => { const c = [T.hot, T.main, T.dim][k]; g.strokeStyle = c; g.lineWidth = 7; g.lineJoin = 'round'; g.beginPath(); ys.forEach((v, i) => (i ? g.lineTo(...at(i, v)) : g.moveTo(...at(i, v)))); g.stroke(); ys.forEach((v, i) => { const [x, y] = at(i, v); g.fillStyle = c; g.beginPath(); g.arc(x, y, 10, 0, 7); g.fill(); text(`${v}${p.unit}`, x, y - 24, 25, { align: 'center', color: c, weight: 600 }) }); const [x, y] = at(ys.length - 1, ys.at(-1)); text(name, x + 40, y + 12, 34, { color: c, weight: 700 }); const hs = ys.map((v, i) => at(i, v)[1]); mark(`线：${name}`, at(0, 0)[0] - 10, Math.min(...hs) - 10, 1150, Math.max(...hs) - Math.min(...hs) + 20) })
    },
    pie(g, p, T, text, mark) {
      const sum = p.items.reduce((a, [, v]) => a + v, 0); let from = -Math.PI / 2
      p.items.forEach(([name, v], i) => {
        const to = from + v / sum * Math.PI * 2, mid = (from + to) / 2, c = COLORS[i % COLORS.length]
        g.fillStyle = c; g.beginPath(); g.moveTo(480, 540); g.arc(480, 540, 260, from, to); g.closePath(); g.fill(); g.strokeStyle = T.back; g.lineWidth = 6; g.stroke()
        text(`${v}%`, 480 + Math.cos(mid) * 195, 540 + Math.sin(mid) * 195 + 12, 34, { color: '#fff', align: 'center', weight: 700 })
        // 一块扇形的外框：两条边、弧上几点，凑出四边
        const pts = [[0, 0], ...Array.from({ length: 9 }, (_, k) => { const a = from + (to - from) * k / 8; return [Math.cos(a) * 260, Math.sin(a) * 260] })], xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1])
        mark(`心：${name}`, 420 + Math.cos(mid) * 150, 480 + Math.sin(mid) * 150, 120, 120) // 外框会盖到隔壁那块，圈对没有要看正中间
        mark(`块：${name}`, 480 + Math.min(...xs), 540 + Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
        g.fillStyle = c; g.fillRect(900, 370 + i * 92, 40, 40); text(name, 966, 402 + i * 92, 36); text(`${v}%`, 1370, 402 + i * 92, 36, { align: 'right', weight: 700 }); mark(`图例：${name}`, 900, 362 + i * 92, 470, 56)
        from = to
      })
      g.fillStyle = T.back; g.beginPath(); g.arc(480, 540, 120, 0, 7); g.fill()
    },
    flow(g, p, T, text, mark) {
      const n = p.steps.length, w = 1380 / n
      p.steps.forEach(([name, more], i) => { const x = 110 + i * w, hot = i === p.hot, bw = w - 66; g.fillStyle = hot ? T.hot : T.soft; g.beginPath(); g.roundRect(x, 430, bw, 170, 18); g.fill(); text(name, x + bw / 2, 505, 40, { align: 'center', weight: 700, color: hot ? '#fff' : T.ink }); text(more, x + bw / 2, 560, 30, { align: 'center', color: hot ? '#fff' : T.dim }); mark(`步：${name}`, x, 430, bw, 170); if (i < n - 1) { g.strokeStyle = T.dim; g.lineWidth = 6; g.beginPath(); g.moveTo(x + bw + 10, 515); g.lineTo(x + bw + 50, 515); g.moveTo(x + bw + 36, 500); g.lineTo(x + bw + 52, 515); g.lineTo(x + bw + 36, 530); g.stroke() } })
    },
    table(g, p, T, text, mark) {
      const cols = p.head.length, cw = 1380 / cols, y0 = 260, rh = Math.min(96, 520 / (p.rows.length + 1))
      g.fillStyle = T.soft; g.fillRect(110, y0, 1380, rh)
      if (p.unit) text(`单位：${p.unit}`, 1490, 200, 24, { color: T.dim, align: 'right' })
      ;[p.head, ...p.rows].forEach((row, r) => { const y = y0 + r * rh; row.forEach((s, c) => { text(s, c ? 110 + cw * (c + 1) - 40 : 150, y + rh / 2 + 12, 34, { align: c ? 'right' : 'left', weight: r ? 400 : 700, color: r ? T.ink : T.dim }); if (r && c) mark(`格：${row[0]}/${p.head[c]}`, 110 + cw * c, y, cw, rh) }); if (r) { g.strokeStyle = T.soft; g.lineWidth = 2; g.beginPath(); g.moveTo(110, y + rh); g.lineTo(1490, y + rh); g.stroke(); mark(`行：${row[0]}`, 110, y, 1380, rh) } })
    },
    list(g, p, T, text, mark) { p.items.forEach(([a, b], i) => { const y = 340 + i * 160; g.fillStyle = T.main; g.beginPath(); g.arc(160, y - 14, 40, 0, 7); g.fill(); text(String(i + 1), 160, y + 2, 40, { color: '#fff', align: 'center', weight: 700 }); text(a, 240, y, 46, { weight: 600 }); const w = g.measureText(a).width; text(b, 240, y + 50, 30, { color: T.dim }); mark(`条：${a}`, 110, y - 60, Math.max(w, 400) + 140, 125) }) },
  }

  function build(win) {
    const thumbs = h('div', { class: 'sl-thumbs scroll' }), main = h('canvas', { class: 'sl-page', width: 1760, height: 990 }), stage = h('div', { class: 'sl-stage' }, main), count = h('span', { class: 'sl-count' }), title = h('span', { class: 'win-title' })
    win.body.append(h('div', { class: 'sl' }, h('div', { class: 'sl-top', 'data-drag': '' }, title, h('span', { class: 'bar-gap' }), ui.button('‹', () => turn(-1)), count, ui.button('›', () => turn(1)), h('span', { class: 'bar-gap' }), ui.button('▶ 播放', () => show(true), { class: 'sl-play' })), h('div', { class: 'sl-mid' }, thumbs, stage)))
    const g = Desk.pen(main); let full = null
    const page = (canvas, pen, p, small) => { pen.fresh?.(); pen.setTransform(canvas.width / 1600, 0, 0, canvas.width / 1600, 0, 0); paint(pen, p, THEMES[deck().theme] ?? THEMES.ink, small) }
    win.draw = () => {
      const D = deck(), i = app.data.page
      win.setTitle(app.data.open); title.textContent = app.data.open; count.textContent = `${i + 1} / ${D.pages.length}`
      page(main, g, D.pages[i])
      if (thumbs.deck !== D) { thumbs.deck = D; thumbs.replaceChildren(...D.pages.map((p, k) => { const c = h('canvas', { width: 300, height: 169 }), el = h('div', { class: 'sl-thumb' }, h('i', {}, k + 1), c); page(c, c.getContext('2d'), p, true); el.addEventListener('click', () => { app.data.page = k; Desk.note('slides.page', { page: k + 1 }); redraw() }); return el })) }
      ;[...thumbs.children].forEach((el, k) => el.classList.toggle('on', k === i))
      thumbs.children[i]?.scrollIntoView({ block: 'nearest' })
      if (app.data.showing && !full) { const c = h('canvas', { width: 1764, height: 992 }); full = { el: h('div', { class: 'sl-show', 'data-win': win.id }, c), c, g: Desk.pen(c) }; full.el.addEventListener('click', () => turn(1)); win.el.append(full.el) } else if (!app.data.showing && full) { full.el.remove(); full = null }
      if (full) page(full.c, full.g, D.pages[i])
      // 放映时窗口挪到左上角，画面才铺得满整块屏
      if (full && !win.kept) { win.kept = { x: win.x, y: win.y, w: win.w, h: win.h }; Object.assign(win, { x: 0, y: 0, w: Desk.W, h: Desk.H }); win.place(); document.body.classList.add('showing') } else if (!full && win.kept) { Object.assign(win, win.kept); win.kept = null; win.place(); document.body.classList.remove('showing') }
    }
    win.onclose = () => { app.data.showing = false; document.body.classList.remove('showing') }
    win.draw()
  }
})()
