/** 打地鼠：画布小游戏。地鼠从洞里冒出来，几秒后缩回去；兔子不能打。控件树里什么都没有，要看着画面点。 */
(() => {
  const { h } = Desk
  const W = 760, H = 520
  const HOLES = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => [170 + c * 210 + (r % 2 ? 34 : -10), 210 + r * 125]))
  const app = Desk.app({
    key: 'game', id: 'com.example.moles', name: '打地鼠', en: 'Moles', aliases: ['地鼠', '小游戏', '游戏'], icon: DeskIcons.app.game, order: 13, size: [W, H + 46], at: [370, 130], blind: true,
    /** gap 两只之间隔多久，stay 冒出来待多久，total 一共几只，order 冒出来的次序：[洞, 是不是兔子]。 */
    data: { gap: 1400, stay: 3200, total: 6, order: [[4], [0], [7], [2, 1], [5], [3], [8]], auto: false, running: false, over: false, hit: 0, missed: 0, wrong: 0, blanks: 0, shown: 0, up: null },
    open(win) { build(win) },
    state: () => { const { order, ...rest } = app.data; return rest },
  })
  function build(win) {
    const field = h('canvas', { width: W * 2, height: H * 2, class: 'gm-field' }), g = Desk.pen(field), d = app.data
    win.body.append(h('div', { class: 'gm' }, h('div', { class: 'gm-top', 'data-drag': '' }, h('span', { class: 'win-title' }, '打地鼠')), field))
    let token = {}, rise = 0
    const animal = (x, y, k, rabbit) => {
      g.save(); g.beginPath(); g.rect(x - 60, y - 130, 120, 132); g.clip(); const top = y - 78 * k
      if (rabbit) { g.fillStyle = '#f7f1ea'; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(x + s * 15, top - 20, 9, 30, s * 0.16, 0, 7); g.fill() } } g.fillStyle = rabbit ? '#f7f1ea' : '#8a5a3c'; g.beginPath(); g.roundRect(x - 37, top, 74, 120, 36); g.fill()
      g.fillStyle = '#1d1512'; for (const s of [-1, 1]) { g.beginPath(); g.arc(x + s * 13, top + 27, 4.500, 0, 7); g.fill() } g.fillStyle = '#f29a9a'; g.beginPath(); g.ellipse(x, top + 39, 8, 6, 0, 0, 7); g.fill(); g.restore()
    }
    const draw = () => {
      g.fresh(); g.setTransform(2, 0, 0, 2, 0, 0); g.fillStyle = '#8fd05f'; g.fillRect(0, 0, W, H); g.fillStyle = '#a6dd78'; for (let i = 0; i < 5; i++) g.fillRect(0, i * 110, W, 55)
      g.fillStyle = '#21421a'; g.font = '700 22px PingFang SC'; g.textAlign = 'left'; g.fillText(`打中 ${d.hit}`, 24, 40); g.fillText(`跑掉 ${d.missed}`, 130, 40); g.fillText(`打错 ${d.wrong}`, 236, 40)
      HOLES.forEach(([x, y], i) => { g.fillStyle = '#4b2f1c'; g.beginPath(); g.ellipse(x, y, 58, 20, 0, 0, 7); g.fill(); if (d.up?.hole === i) { animal(x, y + 4, rise, d.up.rabbit); g.mark(d.up.rabbit ? '冒出来的兔子' : '冒出来的地鼠', x - 37, y - 74, 74, 74) } })
      if (!d.running) { g.fillStyle = '#0006'; g.fillRect(0, 0, W, H); g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = '700 38px PingFang SC'; g.fillText(d.over ? '结束了' : '地鼠冒出来就点它，兔子别点', W / 2, 210); g.fillStyle = '#ff7a3c'; g.beginPath(); g.roundRect(W / 2 - 80, 260, 160, 58, 29); g.fill(); g.fillStyle = '#fff'; g.font = '700 25px PingFang SC'; g.fillText(d.over ? '再来一局' : '开始', W / 2, 298); g.mark('开始', W / 2 - 80, 260, 160, 58) }
    }
    const lift = async (to, mine) => { const from = rise, t0 = performance.now(); while (mine === token && rise !== to) { const k = Math.min(1, (performance.now() - t0) / 150); rise = from + (to - from) * k; draw(); if (k === 1) break; await new Promise(requestAnimationFrame) } }
    const run = async () => {
      const mine = token = {}; Object.assign(d, { running: true, over: false, hit: 0, missed: 0, wrong: 0, blanks: 0, shown: 0, up: null }); Desk.note('game.start'); draw()
      for (let i = 0; i < d.total && mine === token; i++) {
        await Desk.sleep(d.gap); if (mine !== token || win.gone) return
        const [hole, rabbit = 0] = d.order[i % d.order.length]; rise = 0; d.shown++
        const up = d.up = { hole, rabbit: Boolean(rabbit), at: Date.now() }; Desk.note('game.up', { hole, rabbit: Boolean(rabbit) })
        await lift(1, mine); const until = Date.now() + d.stay
        while (d.up === up && Date.now() < until && mine === token) await Desk.sleep(30)
        if (d.up === up) { if (!up.rabbit) { d.missed++; Desk.note('game.miss') } }
        await lift(0, mine); d.up = null; draw()
      }
      if (mine !== token) return
      d.running = false; d.over = true; Desk.note('game.over', { hit: d.hit }); draw()
    }
    field.addEventListener('mousedown', (e) => {
      const r = field.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height
      if (!d.running) { if (Math.abs(x - W / 2) < 80 && y > 260 && y < 318) run(); return }
      const [hx, hy] = d.up ? HOLES[d.up.hole] : [-999, -999]
      if (d.up && Math.abs(x - hx) < 46 && y > hy - 100 && y < hy + 12) { if (d.up.rabbit) { d.wrong++; Desk.note('game.wrong') } else { d.hit++; Desk.note('game.hit', { after: Date.now() - d.up.at }) } d.up = { ...d.up } } else { d.blanks++; Desk.note('game.blank') }
      draw()
    })
    win.onclose = () => { token = {}; d.running = false }
    draw(); if (d.auto) run()
  }
})()
