/** 脚下地图：整页画在画布上，控件树里什么都没有。拖着走、滚轮缩放、点地方看卡片、搜索、规划路线。 */
(() => {
  const { h, ui, clamp } = Desk
  const S = (name, kind, x, y, more = {}) => ({ name, kind, x, y, ...more })
  const KIND = { 地铁: ['#2f6fd0', 'M'], 餐馆: ['#e07a2e', '食'], 咖啡: ['#8a5a34', '啡'], 公园: ['#3b9a55', '园'], 医院: ['#d1403a', '医'], 书店: ['#7a55b8', '书'], 展馆: ['#b0487a', '展'], 超市: ['#2a9aa0', '超'], 学校: ['#5a6f8c', '校'], 酒店: ['#c08a1e', '宿'] }
  const PLACES = [
    S('城南站', '地铁', 420, 520, { info: '2 号线' }), S('柳树巷站', '地铁', 860, 520, { info: '2 号线、5 号线' }), S('东湖站', '地铁', 1420, 520, { info: '2 号线' }), S('会展中心站', '地铁', 860, 980, { info: '5 号线' }), S('北门站', '地铁', 860, 170, { info: '5 号线' }),
    S('半日咖啡', '咖啡', 980, 610, { star: 4.7, open: '8:00–21:00', info: '人均 32 元' }), S('角落咖啡', '咖啡', 560, 420, { star: 4.2, open: '9:00–18:00', info: '人均 28 元' }), S('渡口咖啡', '咖啡', 1310, 690, { star: 4.5, open: '10:00–23:00', info: '人均 41 元' }),
    S('老灶火锅', '餐馆', 1060, 420, { star: 4.4, open: '11:00–2:00', info: '人均 98 元' }), S('阿婆米线', '餐馆', 700, 640, { star: 4.8, open: '6:30–20:00', info: '人均 19 元' }), S('南风小馆', '餐馆', 380, 760, { star: 4.1, open: '11:00–21:30', info: '人均 76 元' }), S('一碗面', '餐馆', 1240, 330, { star: 3.9, open: '全天', info: '人均 22 元' }),
    S('东湖公园', '公园', 1560, 760, { star: 4.9, open: '6:00–22:00', info: '免费' }), S('柳荫公园', '公园', 560, 250, { star: 4.3, open: '全天', info: '免费' }), S('市第一医院', '医院', 1120, 820, { star: 4.0, open: '急诊全天', info: '三级甲等' }), S('口腔诊所', '医院', 460, 610, { star: 4.6, open: '9:00–17:30', info: '要预约' }),
    S('旧时书店', '书店', 760, 400, { star: 4.8, open: '10:00–22:00', info: '二手书为主' }), S('自然博物馆', '展馆', 1290, 1010, { star: 4.7, open: '9:00–17:00，周一闭馆', info: '40 元' }), S('市美术馆', '展馆', 600, 930, { star: 4.5, open: '10:00–18:00，周一闭馆', info: '60 元' }),
    S('永和超市', '超市', 940, 760, { star: 4.0, open: '7:30–22:30', info: '' }), S('第三中学', '学校', 300, 330, { info: '' }), S('湖景酒店', '酒店', 1660, 540, { star: 4.4, open: '全天', info: '每晚 468 元起' }), S('驿路客栈', '酒店', 720, 820, { star: 4.1, open: '全天', info: '每晚 219 元起' }),
  ]
  const ME = { x: 820, y: 700 }
  const site = Desk.site({
    key: 'map', host: 'map.example', name: '脚下地图', fav: '🗺️', data: { x: 900, y: 620, zoom: 1, picked: null, saved: [], route: null, way: '步行', layer: '标准', asked: '' }, render,
    index: [{ title: '脚下地图 - 查地方、找路线', path: '/', text: '走路、坐车怎么去，点一下就知道。', words: '地图 导航 路线 怎么走 附近' }, ...PLACES.filter((p) => p.star).map((p) => ({ title: `${p.name} - 脚下地图`, path: `/place/${p.name}`, text: `${p.kind}　评分 ${p.star}　${p.open}`, words: '地址 在哪 地图' }))],
  })
  const d = site.data
  const ROADS = [[0, 520, 2000, 520, 26, '人民路'], [860, 0, 860, 1300, 26, '中山街'], [0, 860, 2000, 860, 18, '南环路'], [1180, 0, 1180, 1300, 18, '湖西路'], [500, 0, 500, 1300, 14, '柳荫路'], [0, 300, 1480, 300, 14, '学院路'], [0, 690, 1420, 690, 12, '渡口街'], [680, 300, 680, 1300, 10, '书院巷'], [1020, 300, 1020, 860, 10, '灶头巷'], [0, 1080, 2000, 1080, 14, '会展路'], [260, 0, 260, 1300, 10, '校前街']]
  const far = (p) => Math.round(Math.hypot(p.x - ME.x, p.y - ME.y) * 0.13) * 10
  /** 判题用：此刻屏幕上每条路的两头和宽（屏幕点）。没有开着地图是 null。 */
  site.roads = () => site.showing?.() ?? null

  function render(page) {
    page.title('脚下地图')
    const wrap = h('div', { class: 'mp', 'data-blind': '1' })
    page.root.append(wrap)
    const map = h('canvas', { class: 'mp-canvas' }), g = Desk.pen(map)
    const box = ui.field({ label: '搜地点', placeholder: '搜地点', cls: 'mp-box', enter: (v) => search(v.trim()) })
    const list = h('div', { class: 'mp-list' }), card = h('div', { class: 'mp-card' }), scale = h('div', { class: 'mp-scale' })
    wrap.append(map, h('div', { class: 'mp-search' }, box, ui.button('搜索', () => search(box.value.trim()))), list, card, h('div', { class: 'mp-zoom' }, ui.button('+', () => zoomAt(1.5), { title: '放大' }), ui.button('−', () => zoomAt(1 / 1.5), { title: '缩小' }), ui.button('◎', () => fly(ME.x, ME.y, 1.6), { title: '我的位置' }), ui.button('层', () => { d.layer = d.layer === '标准' ? '夜间' : '标准'; Desk.note('map.layer', { layer: d.layer }); draw() }, { title: '图层' })), scale)
    const size = () => { const r = wrap.getBoundingClientRect(); map.width = Math.max(200, Math.round(r.width * 1.06)); map.height = Math.max(200, Math.round(r.height * 1.06)); map.k = map.width / r.width }
    const at = (e) => { const r = map.getBoundingClientRect(); return { x: d.x + (e.clientX - r.left - r.width / 2) / d.zoom, y: d.y + (e.clientY - r.top - r.height / 2) / d.zoom } }
    const showing = (p) => p.kind === '地铁' || d.zoom > 0.9 || ['公园', '展馆', '医院'].includes(p.kind) || p.name === d.picked
    const draw = () => {
      const W = map.width, H = map.height, z = d.zoom * map.k, night = d.layer === '夜间'
      const water = night ? '#24465c' : '#a9d3ea'
      g.fresh(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = night ? '#1d2430' : '#f1efe8'; g.fillRect(0, 0, W, H)
      g.setTransform(z, 0, 0, z, W / 2 - d.x * z, H / 2 - d.y * z)
      g.fillStyle = night ? '#26313f' : '#e6e2d6'
      for (let x = 20; x < 1980; x += 120) for (let y = 20; y < 1280; y += 94) if ((x * 7 + y * 13) % 5) g.fillRect(x + ((x * y) % 17), y + ((x + y) % 13), 74 + (x % 23), 52 + (y % 19))
      g.fillStyle = water; g.beginPath(); g.moveTo(1460, 620); g.bezierCurveTo(1560, 560, 1820, 600, 1860, 720); g.bezierCurveTo(1900, 860, 1700, 980, 1560, 930); g.bezierCurveTo(1440, 880, 1400, 700, 1460, 620); g.fill()
      g.strokeStyle = water; g.lineWidth = 34; g.beginPath(); g.moveTo(0, 1180); g.bezierCurveTo(500, 1130, 900, 1240, 1500, 930); g.stroke()
      g.fillStyle = night ? '#234232' : '#c5e2b8'; for (const r of [[1380, 700, 90, 150], [505, 205, 130, 90], [1600, 480, 150, 60]]) g.fillRect(...r)
      g.lineCap = 'round'
      for (const [a, b, c, e, w] of ROADS) { g.strokeStyle = night ? '#0f141c' : '#d3cdbd'; g.lineWidth = w + 3; g.beginPath(); g.moveTo(a, b); g.lineTo(c, e); g.stroke() }
      for (const [a, b, c, e, w] of ROADS) { g.strokeStyle = night ? '#3a4658' : w > 20 ? '#ffe9b0' : '#fff'; g.lineWidth = w; g.beginPath(); g.moveTo(a, b); g.lineTo(c, e); g.stroke() }
      if (d.route) { const p = PLACES.find((x) => x.name === d.route), y = p.y < 690 ? 520 : 860; g.strokeStyle = '#2f7de1'; g.lineWidth = 9; g.lineJoin = 'round'; g.beginPath(); g.moveTo(ME.x, ME.y); g.lineTo(ME.x, 690); g.lineTo(860, 690); g.lineTo(860, y); g.lineTo(p.x, y); g.lineTo(p.x, p.y); g.stroke() }
      g.setTransform(1, 0, 0, 1, 0, 0)
      const px = (x, y) => [W / 2 + (x - d.x) * z, H / 2 + (y - d.y) * z]
      g.textAlign = 'center'; g.font = '13px PingFang SC'; g.fillStyle = night ? '#8a97aa' : '#8c8470'
      for (const [a, b, c, , , name] of ROADS) { const flat = a !== c; const [x, y] = flat ? px(clamp(d.x - 190, 60, 1900), b) : px(a, clamp(d.y + 150, 60, 1240)); if (flat) g.fillText(name, x, y + 5); else [...name].forEach((ch, i) => g.fillText(ch, x, y + i * 15)) }
      const [mx, my] = px(ME.x, ME.y); g.mark('我的位置', mx - 14, my - 14, 28, 28); g.fillStyle = '#2f7de133'; g.beginPath(); g.arc(mx, my, 20, 0, 7); g.fill(); g.fillStyle = '#2f7de1'; g.beginPath(); g.arc(mx, my, 8, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke()
      for (const p of PLACES) {
        if (!showing(p)) continue
        const [x, y] = px(p.x, p.y), on = p.name === d.picked, [color, mark] = KIND[p.kind]
        g.mark(`地点：${p.name}`, x - 14, y - 14, 28, 28)
        g.fillStyle = color; g.beginPath(); if (on) { g.moveTo(x, y + 12); g.lineTo(x - 11, y - 8); g.lineTo(x + 11, y - 8); g.fill(); g.beginPath(); g.arc(x, y - 16, 16, 0, 7) } else g.arc(x, y, 11, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke()
        g.fillStyle = '#fff'; g.font = `600 ${on ? 15 : 11}px PingFang SC`; g.fillText(mark, x, y + (on ? -11 : 4))
        g.font = '600 13px PingFang SC'; g.strokeStyle = night ? '#1d2430' : '#ffffffe0'; g.lineWidth = 3.5; g.strokeText(p.name, x, y + 26); g.fillStyle = night ? '#dfe6f0' : '#3b3a34'; g.fillText(p.name, x, y + 26)
        const wide = g.measureText(p.name).width; g.mark(`地点：${p.name}（名字）`, x - wide / 2, y + 14, wide, 16)
      }
      scale.textContent = `${Math.round(100 / d.zoom / 5) * 5} 米`
    }
    const showCard = () => {
      const p = PLACES.find((x) => x.name === d.picked)
      card.style.display = p ? '' : 'none'; if (!p) return
      const min = (k) => Math.max(1, Math.round(far(p) / { 步行: 75, 骑车: 210, 公交: 260 }[k] + (k === '公交' ? 6 : 0)))
      card.replaceChildren(ui.button('×', () => pick(null), { class: 'mp-shut' }), h('h2', {}, p.name), h('p', {}, h('b', { style: { color: KIND[p.kind][0] } }, p.kind), p.star ? `　★ ${p.star}` : '', p.info ? `　${p.info}` : ''), p.open ? h('p', {}, `营业时间　${p.open}`) : '', h('p', {}, `离你 ${far(p)} 米`),
        h('div', { class: 'mp-acts' }, ui.button('路线', () => { d.route = p.name; Desk.note('map.route', { to: p.name, way: d.way }); const zoom = clamp(Math.min(700 / Math.max(120, Math.abs(p.x - ME.x)), 460 / Math.max(120, Math.abs(p.y - ME.y))), 0.5, 1.8); fly((p.x + ME.x) / 2 - 90 / zoom, (p.y + ME.y) / 2, zoom); showCard() }, { class: 'main' }), ui.button(d.saved.includes(p.name) ? '★ 已收藏' : '☆ 收藏', () => { d.saved = d.saved.includes(p.name) ? d.saved.filter((x) => x !== p.name) : [...d.saved, p.name]; Desk.note('map.save', { name: p.name }); showCard() })),
        d.route === p.name ? h('div', { class: 'mp-ways' }, ['步行', '骑车', '公交'].map((k) => ui.button(`${k} ${min(k)} 分钟`, () => { d.way = k; Desk.note('map.way', { way: k }); showCard() }, { class: k === d.way ? 'on' : '' }))) : '')
    }
    const pick = (name) => { d.picked = name; if (name) Desk.note('map.pick', { name }); if (name !== d.route) d.route = null; list.replaceChildren(); showCard(); draw() }
    let moving = 0
    const fly = (x, y, zoom) => { const from = { x: d.x, y: d.y, zoom: d.zoom }, t0 = performance.now(), run = ++moving; const go = () => { if (run !== moving) return; const k = Math.min(1, (performance.now() - t0) / 420), e = 1 - (1 - k) ** 3; d.x = from.x + (x - from.x) * e; d.y = from.y + (y - from.y) * e; d.zoom = from.zoom * (zoom / from.zoom) ** e; draw(); if (k < 1) requestAnimationFrame(go) }; go() }
    const hold = () => { d.x = clamp(d.x, 0, 2000); d.y = clamp(d.y, 0, 1300) }
    const zoomAt = (k, p = null) => { moving++; const zoom = clamp(d.zoom * k, 0.4, 4); if (p) { d.x = p.x + (d.x - p.x) * d.zoom / zoom; d.y = p.y + (d.y - p.y) * d.zoom / zoom } d.zoom = zoom; hold(); draw() }
    const search = (q) => {
      d.asked = q; if (!q) return
      Desk.note('map.search', { q })
      const hits = PLACES.filter((p) => p.name.includes(q) || p.kind.includes(q) || q.includes(p.kind)).sort((a, b) => far(a) - far(b))
      if (hits.length === 1) { fly(hits[0].x, hits[0].y, 1.7); return pick(hits[0].name) }
      pick(null)
      list.replaceChildren(...(hits.length ? hits.slice(0, 6).map((p) => { const el = h('div', { class: 'mp-hit' }, h('b', {}, p.name), h('span', {}, `${p.star ? `★ ${p.star}　` : ''}${far(p)} 米`)); el.addEventListener('click', () => { fly(p.x, p.y, 1.7); pick(p.name) }); return el }) : [h('div', { class: 'mp-hit' }, `没有找到“${q}”`)]))
    }
    map.addEventListener('mousedown', (e) => {
      if (e.button) return
      document.activeElement?.blur(); moving++
      const from = { x: d.x, y: d.y }; let moved = false
      Desk.drag(e, { move: (dx, dy) => { if (!moved && Math.hypot(dx, dy) < 4) return; moved = true; d.x = from.x - dx / d.zoom; d.y = from.y - dy / d.zoom; hold(); draw() }, end: (ev) => {
        if (moved) return Desk.note('map.pan', { x: Math.round(d.x), y: Math.round(d.y) })
        const q = at(ev), near = PLACES.filter(showing).map((p) => ({ p, off: Math.hypot(p.x - q.x, p.y - q.y) * d.zoom })).sort((a, b) => a.off - b.off)[0]
        pick(near && near.off < 24 ? near.p.name : null)
      } })
    })
    map.addEventListener('dblclick', (e) => zoomAt(1.6, at(e)))
    wrap.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); zoomAt(Math.exp(-e.deltaY / 420), at(e)); Desk.note('map.zoom', { zoom: Number(d.zoom.toFixed(2)) }) }, { passive: false })
    page.win.onresize = () => { size(); draw() }
    page.leave(() => { page.win.onresize = null; moving++; site.showing = null })
    site.showing = () => { const r = map.getBoundingClientRect(), to = (x, y) => [r.left + r.width / 2 + (x - d.x) * d.zoom, r.top + r.height / 2 + (y - d.y) * d.zoom]; return ROADS.map(([a, b, c, e, w, name]) => ({ name, from: to(a, b), to: to(c, e), width: w * d.zoom })) }
    size()
    const to = PLACES.find((x) => page.path === `/place/${x.name}`); if (to) Object.assign(d, { x: to.x, y: to.y, zoom: 1.7, picked: to.name })
    showCard(); draw()
  }
})()
