/** 照片：一墙小图，控件树里只有拍摄日期，画的是什么要靠看。能收藏、加进相簿、删除、双击放大。 */
(() => {
  const { h, ui } = Desk
  const P = (id, scene, date, more = {}) => ({ id, scene, date, fav: false, albums: [], gone: false, ...more })
  const app = Desk.app({
    key: 'photos', id: 'com.apple.Photos', name: '照片', en: 'Photos', aliases: ['相册', '图库', '相片'], icon: DeskIcons.app.photos, order: 11, size: [1060, 700], at: [200, 76], min: [620, 420],
    data: {
      view: '图库', picked: [], open: null, albums: ['旅行', '家里的猫'],
      photos: [P('a1', 'sea', '12 月 20 日'), P('a2', 'cat', '12 月 19 日', { albums: ['家里的猫'] }), P('a3', 'cake', '12 月 18 日'), P('a4', 'mountain', '12 月 14 日'), P('a5', 'snow', '12 月 13 日'), P('a6', 'cat', '12 月 11 日'), P('a7', 'night', '12 月 9 日'), P('a8', 'bike', '12 月 6 日'), P('a9', 'dog', '12 月 5 日'), P('b1', 'flower', '11 月 29 日'), P('b2', 'sunset', '11 月 27 日', { albums: ['旅行'] }), P('b3', 'train', '11 月 26 日', { albums: ['旅行'] }), P('b4', 'bread', '11 月 21 日'), P('b5', 'forest', '11 月 15 日'), P('b6', 'balloon', '11 月 8 日'), P('b7', 'bridge', '11 月 2 日'), P('b8', 'boat', '10 月 30 日'), P('b9', 'fireworks', '10 月 1 日')],
    },
    open(win) { build(win) },
    state: () => ({ view: app.data.view, open: app.data.open, picked: app.data.picked, albums: app.data.albums, photos: app.data.photos.map(({ id, scene, date, fav, albums, gone }) => ({ id, scene, date, fav, albums, gone })) }),
    menus: () => [{ title: '图像', items: [{ title: '个人收藏', key: '⌘L', disabled: !chosen().length, run: () => favor() }, { title: '删除照片', key: '⌘⌫', disabled: !chosen().length, run: () => drop() }] }, { title: '文件', items: [{ title: '新建相簿', key: '⌘N', run: () => album() }] }],
    keys(key) {
      if (app.data.open) { const l = list(), i = l.findIndex((p) => p.id === app.data.open); if (key === 'Esc' || key === 'Space') { app.data.open = null; redraw(); return true } if (key === '→' || key === '←') { app.data.open = l[Desk.clamp(i + (key === '→' ? 1 : -1), 0, l.length - 1)].id; redraw(); return true } }
      if (key === '⌫' && chosen().length) { drop(); return true }
      return false
    },
    edit(what) { if (what !== 'selectAll') return false; app.data.picked = list().map((p) => p.id); redraw(); return true },
  })
  const redraw = () => { for (const w of app.wins) w.draw() }
  const list = () => { const v = app.data.view, all = app.data.photos; return v === '最近删除' ? all.filter((p) => p.gone) : all.filter((p) => !p.gone && (v === '图库' || (v === '个人收藏' ? p.fav : p.albums.includes(v)))) }
  const chosen = () => app.data.photos.filter((p) => (app.data.open ? p.id === app.data.open : app.data.picked.includes(p.id)))
  const favor = () => { const c = chosen(), on = c.some((p) => !p.fav); for (const p of c) p.fav = on; Desk.note('photo.fav', { ids: c.map((p) => p.id), on }); redraw() }
  const into = (name) => { const c = chosen(); for (const p of c) if (!p.albums.includes(name)) p.albums.push(name); Desk.note('photo.album', { ids: c.map((p) => p.id), album: name }); redraw() }
  const drop = async () => {
    const c = chosen(); if (!c.length) return
    const { button } = await Desk.alert({ win: app.wins.at(-1), title: `要删除这 ${c.length} 张照片吗？`, text: '会放进“最近删除”，三十天后抹掉。', buttons: ['取消', '删除'], danger: '删除' })
    if (button !== '删除') return
    for (const p of c) p.gone = true
    app.data.picked = []; app.data.open = null; Desk.note('photo.delete', { ids: c.map((p) => p.id) }); redraw()
  }
  const album = async () => { const { button, value } = await Desk.alert({ win: app.wins.at(-1), title: '新建相簿', input: { label: '相簿名称', placeholder: '未命名相簿' }, buttons: ['取消', '创建'] }); if (button !== '创建') return; const name = value.trim() || '未命名相簿'; app.data.albums.push(name); Desk.note('photo.newAlbum', { name }); redraw() }

  function build(win) {
    const side = h('div', { class: 'ph-side' }), top = h('div', { class: 'ph-top', 'data-drag': '' }), wall = h('div', { class: 'ph-wall scroll' })
    win.body.append(h('div', { class: 'ph' }, side, h('div', { class: 'ph-main' }, top, wall)))
    wall.addEventListener('mousedown', (e) => { if (e.target === wall || e.target.classList.contains('ph-grid')) { app.data.picked = []; redraw() } })
    win.draw = () => {
      const d = app.data, l = list(), n = chosen().length
      const row = (name, count) => { const el = h('div', { class: 'ph-row', role: 'row', 'aria-label': name, 'aria-selected': String(name === d.view) }, name, count ? h('i', {}, count) : null); el.addEventListener('click', () => { Object.assign(d, { view: name, picked: [], open: null }); redraw() }); return el }
      const inAlbum = (a) => d.photos.filter((p) => !p.gone && p.albums.includes(a)).length
      side.replaceChildren(h('h5', {}, '照片'), row('图库'), row('个人收藏', d.photos.filter((p) => p.fav && !p.gone).length), row('最近删除', d.photos.filter((p) => p.gone).length), h('h5', {}, '相簿', ui.button('+', album, { 'aria-label': '新建相簿' })), ...d.albums.map((a) => row(a, inAlbum(a))))
      top.replaceChildren(d.open ? ui.button('‹ 返回', () => { d.open = null; redraw() }, { class: 'ph-back' }) : h('b', { class: 'win-title' }, d.view), h('span', { class: 'bar-gap' }), h('span', { class: 'ph-n' }, n && !d.open ? `选中 ${n} 张` : ''), ui.button(chosen().length && chosen().every((p) => p.fav) ? '♥' : '♡', favor, { 'aria-label': '个人收藏', disabled: !n }), ui.popup({ label: '加入相簿', options: d.albums, value: '加入相簿', change: into }), ui.button('🗑', drop, { 'aria-label': '删除', disabled: !n }))
      if (d.open) { const p = d.photos.find((x) => x.id === d.open); wall.replaceChildren(h('div', { class: 'ph-one', role: 'img', 'aria-label': `照片，${p.date}`, 'data-mark': `照片：${p.scene}`, html: DeskArt.scene(p.scene) })); return }
      if (!l.length) return wall.replaceChildren(h('p', { class: 'ph-none' }, '没有照片'))
      const y = wall.scrollTop
      wall.replaceChildren(h('div', { class: 'ph-grid' }, l.map((p) => {
        const el = h('div', { class: `ph-cell${d.picked.includes(p.id) ? ' on' : ''}`, role: 'img', 'aria-label': `照片，${p.date}`, 'aria-selected': String(d.picked.includes(p.id)), 'data-mark': `照片：${p.id}` }, h('div', { html: DeskArt.scene(p.scene) }), p.fav ? h('i', {}, '♥') : null)
        el.addEventListener('mousedown', (e) => { if (e.button === 2) { if (!d.picked.includes(p.id)) { d.picked = [p.id]; redraw() } return } d.picked = e.metaKey || e.shiftKey ? (d.picked.includes(p.id) ? d.picked.filter((x) => x !== p.id) : [...d.picked, p.id]) : [p.id]; if (e.detail === 2) { d.open = p.id; Desk.note('photo.open', { id: p.id }) } redraw() })
        el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: '打开', run: () => { d.open = p.id; redraw() } }, { title: p.fav ? '取消收藏' : '个人收藏', run: favor }, { title: '加入相簿', items: d.albums.map((a) => ({ title: a, run: () => into(a) })) }, '-', { title: '删除', danger: true, run: drop }]))
        return el
      })))
      wall.scrollTop = y
    }
    win.draw()
  }
})()
