/** 画图：一张白纸，十几种颜色，画笔、直线、方框、椭圆、倒色、橡皮。整个窗口是画布应用，控件树里什么都没有。 */
(() => {
  const { h, clamp } = Desk
  const W = 900, H = 590
  const COLORS = { 黑: '#1d1d1f', 灰: '#8e8e93', 红: '#e5342a', 橙: '#f58a1f', 黄: '#ffd21f', 绿: '#2fa84f', 青: '#28b3b8', 蓝: '#1f6fe0', 紫: '#8a48c9', 粉: '#f06fa7', 棕: '#8a5a34', 白: '#ffffff' }
  const TOOLS = { 画笔: 'M5 19l3-1 10-10-2-2L6 16zM14.500 4.500l3 3', 直线: 'M5 19L19 5', 方框: 'M5 6h14v12H5z', 椭圆: 'M4 12a8 6 0 1 0 16 0a8 6 0 1 0-16 0', 倒色: 'M6 12l6-6 7 7-6 6zM12 6L10 4M20 15c1.500 2 1.500 4 0 4s-1.500-2 0-4', 橡皮: 'M8 18l-4-4 9-9 6 6-7 7zM8 18h11' }
  const app = Desk.app({
    key: 'paint', id: 'com.apple.Paintbrush', name: '画图', en: 'Paint', aliases: ['画板', '画画', '绘图', '画布', 'Paintbrush'], icon: DeskIcons.app.paint, order: 10, size: [1010, 720], at: [220, 70], min: [700, 480], blind: true,
    data: { tool: '画笔', color: '黑', width: 5, items: [], undone: [] },
    open(win) { build(win) },
    /** by 是谁画的：题目摆好的是 seed，后来画上去的没有 by。 */
    state: () => ({ tool: app.data.tool, color: app.data.color, width: app.data.width, items: app.data.items, size: [W, H] }),
    menus: () => [{ title: '编辑', items: [{ title: '撤销', key: '⌘Z', run: undo }, { title: '重做', key: '⇧⌘Z', run: redo }, '-', { title: '清空画布', run: wipe }] }],
    edit(what) { if (what === 'undo') { undo(); return true } if (what === 'redo') { redo(); return true } return false },
  })
  const redraw = () => { for (const w of app.wins) w.draw() }
  const undo = () => { const it = app.data.items.pop(); if (it) { app.data.undone.push(it); Desk.note('paint.undo'); redraw() } }
  const redo = () => { const it = app.data.undone.pop(); if (it) { app.data.items.push(it); redraw() } }
  const wipe = () => { app.data.undone = []; app.data.items = []; Desk.note('paint.clear'); redraw() }
  const hex = (c) => COLORS[c] ?? c

  /** 从一点往外倒色，碰到不一样的颜色停。 */
  function pour(g, x, y, color) {
    const img = g.getImageData(0, 0, W, H), px = new Uint32Array(img.data.buffer), start = (y | 0) * W + (x | 0), from = px[start]
    const c = document.createElement('canvas').getContext('2d'); c.fillStyle = color; c.fillRect(0, 0, 1, 1); const to = new Uint32Array(c.getImageData(0, 0, 1, 1).data.buffer)[0]
    if (from === to) return 0
    const near = (v) => { if (v === from) return true; if (v === to) return false; let d = 0; for (const s of [0, 8, 16]) d += Math.abs(((v >> s) & 255) - ((from >> s) & 255)); return d < 60 }
    const stack = [start]; let n = 0
    while (stack.length) { const i = stack.pop(); if (px[i] === to || !near(px[i])) continue; px[i] = to; n++; const cx = i % W; if (cx > 0) stack.push(i - 1); if (cx < W - 1) stack.push(i + 1); if (i >= W) stack.push(i - W); if (i < W * (H - 1)) stack.push(i + W) }
    g.putImageData(img, 0, 0); return n
  }
  function put(g, it) {
    g.lineCap = g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = it.tool === '橡皮' ? '#ffffff' : hex(it.color); g.lineWidth = it.width ?? 5
    if (it.tool === '倒色') { it.area = pour(g, it.x, it.y, hex(it.color)); return }
    g.beginPath()
    if (it.tool === '直线') { g.moveTo(it.x0, it.y0); g.lineTo(it.x1, it.y1) } else if (it.tool === '方框') g.rect(Math.min(it.x0, it.x1), Math.min(it.y0, it.y1), Math.abs(it.x1 - it.x0), Math.abs(it.y1 - it.y0)); else if (it.tool === '椭圆') g.ellipse((it.x0 + it.x1) / 2, (it.y0 + it.y1) / 2, Math.abs(it.x1 - it.x0) / 2, Math.abs(it.y1 - it.y0) / 2, 0, 0, 7)
    else if (it.tool === '字') { g.font = `${it.size ?? 30}px PingFang SC`; g.fillText(it.text, it.x, it.y); return } else { const [p, ...rest] = it.pts; g.moveTo(...p); if (!rest.length) g.lineTo(p[0] + 0.1, p[1]); for (const q of rest) g.lineTo(...q) }
    if (it.fill) { g.fillStyle = hex(it.fill); g.fill() }
    if (it.width !== 0) g.stroke()
  }

  function build(win) {
    const sheet = h('canvas', { width: W, height: H, class: 'pt-sheet' }), g = sheet.getContext('2d', { willReadFrequently: true })
    const pen = Desk.pen(sheet)
    const tools = h('div', { class: 'pt-tools' }), pots = h('div', { class: 'pt-pots' }), sizes = h('div', { class: 'pt-sizes' })
    const choose = (k, v) => { app.data[k] = v; Desk.note('paint.pick', { [k]: v }); bars() }
    const cell = (cls, on, inner, run) => { const el = h('div', { class: `${cls}${on ? ' on' : ''}`, html: inner }); el.addEventListener('mousedown', (e) => { e.preventDefault(); run() }); return el }
    const bars = () => {
      tools.replaceChildren(...Object.entries(TOOLS).map(([k, d]) => cell('pt-tool', app.data.tool === k, `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`, () => choose('tool', k))), cell('pt-tool pt-act', false, '↺', undo), cell('pt-tool pt-act', false, '清空', wipe))
      pots.replaceChildren(...Object.entries(COLORS).map(([k, c]) => cell('pt-pot', app.data.color === k, `<i style="background:${c}"></i>`, () => choose('color', k))))
      sizes.replaceChildren(...[2, 5, 10, 20].map((n) => cell('pt-size', app.data.width === n, `<i style="width:${n + 2}px;height:${n + 2}px"></i>`, () => choose('width', n))))
    }
    win.body.append(h('div', { class: 'pt' }, h('div', { class: 'pt-top', 'data-drag': '' }, h('span', { class: 'win-title' }, '未命名的画'), pots, sizes), h('div', { class: 'pt-mid' }, tools, h('div', { class: 'pt-desk' }, sheet))))
    let base = null // 已经画完的，拖着画的时候不用从头重画
    win.draw = () => { pen.fresh(); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); for (const it of app.data.items) { put(g, it); if (it.mark) { const xs = it.pts?.map((p) => p[0]) ?? [it.x0, it.x1], ys = it.pts?.map((p) => p[1]) ?? [it.y0, it.y1]; pen.mark(it.mark, Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) } } }
    const at = (e) => { const r = sheet.getBoundingClientRect(); return [Math.round((e.clientX - r.left) * W / r.width), Math.round((e.clientY - r.top) * H / r.height)] }
    sheet.addEventListener('mousedown', (e) => {
      if (e.button) return
      const d = app.data, [x, y] = at(e), free = d.tool === '画笔' || d.tool === '橡皮'
      d.undone = []
      if (d.tool === '倒色') { const it = { tool: '倒色', color: d.color, x, y }; put(g, it); if (it.area) d.items.push(it); return Desk.note('paint.fill', { color: d.color, x, y }) }
      const it = free ? { tool: d.tool, color: d.color, width: d.tool === '橡皮' ? d.width * 3 : d.width, pts: [[x, y]] } : { tool: d.tool, color: d.color, width: d.width, x0: x, y0: y, x1: x, y1: y }
      base = g.getImageData(0, 0, W, H)
      const show = () => { g.putImageData(base, 0, 0); put(g, it) }
      show()
      Desk.drag(e, { every: free, move: (_x, _y, ev) => { const [mx, my] = at(ev).map((v, i) => clamp(v, -20, [W, H][i] + 20)); if (free) it.pts.push([mx, my]); else { it.x1 = mx; it.y1 = my } show() }, end: () => { d.items.push(it); base = null; Desk.note('paint.stroke', { tool: it.tool, color: it.color }) } })
    })
    /** 判题用：某一点现在是什么颜色。 */
    app.pixel = (x, y) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]
    bars(); win.draw()
  }
})()
