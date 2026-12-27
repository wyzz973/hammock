/** 物集市：分类、价格、排序、搜索；商品页选颜色尺码件数；购物车；结账填地址、选配送和付款。提交订单收不回来。 */
(() => {
  const { h, ui } = Desk
  const G = (id, name, price, kind, art, colors, sizes = null) => ({ id, name, price, kind, art, colors, sizes, sold: (Desk.hash(name) % 900) + 20, star: 3.6 + (Desk.hash(name) % 14) / 10 })
  const C = { 米白: '#e9e0cf', 墨绿: '#2f5d4a', 砖红: '#b5432e', 雾蓝: '#6f93b5', 炭黑: '#33363b', 姜黄: '#d99a2b', 粉灰: '#c99aa0' }
  const GOODS = [
    G('mug', '粗陶马克杯', 59, '厨房', 'mug', ['米白', '砖红', '雾蓝']), G('flask', '六小时保温杯', 128, '厨房', 'flask', ['墨绿', '炭黑', '粉灰'], ['350 毫升', '500 毫升']), G('kettle', '细嘴手冲壶', 219, '厨房', 'kettle', ['炭黑', '米白']), G('pan', '生铁煎锅', 189, '厨房', 'pan', ['炭黑', '砖红'], ['24 厘米', '28 厘米']),
    G('lamp', '折纸台灯', 268, '家居', 'lamp', ['米白', '姜黄']), G('chair', '白蜡木餐椅', 699, '家居', 'chair', ['砖红', '墨绿', '米白']), G('pillow', '荞麦护颈枕', 99, '家居', 'pillow', ['雾蓝', '米白']), G('clock', '静音挂钟', 139, '家居', 'clock', ['炭黑', '姜黄']), G('candle', '松木香薰蜡烛', 78, '家居', 'candle', ['墨绿', '粉灰']), G('plant', '桌面小绿植', 45, '家居', 'plant', ['砖红', '米白']),
    G('bag', '通勤双肩包', 329, '出行', 'bag', ['炭黑', '墨绿', '姜黄']), G('umbrella', '晴雨两用伞', 89, '出行', 'umbrella', ['雾蓝', '砖红', '炭黑']), G('tent', '两人帐篷', 559, '出行', 'tent', ['墨绿', '姜黄']), G('hat', '渔夫帽', 69, '服饰', 'hat', ['米白', '炭黑'], ['均码']),
    G('shoe', '软底慢跑鞋', 399, '服饰', 'shoe', ['雾蓝', '炭黑', '砖红'], ['38', '39', '40', '41', '42', '43']), G('scarf', '羊毛围巾', 169, '服饰', 'scarf', ['砖红', '墨绿', '炭黑']), G('glove', '防滑手套', 49, '服饰', 'glove', ['炭黑', '姜黄'], ['小', '中', '大']),
    G('phones', '头戴降噪耳机', 899, '数码', 'phones', ['炭黑', '米白']), G('keyboard', '矮轴机械键盘', 459, '数码', 'keyboard', ['炭黑', '雾蓝']), G('speaker', '桌面音箱', 379, '数码', 'speaker', ['姜黄', '炭黑']), G('notebook', '方格笔记本', 25, '文具', 'notebook', ['墨绿', '砖红', '姜黄']), G('notebook2', '硬壳手账本', 58, '文具', 'notebook', ['炭黑', '粉灰']),
  ]
  const site = Desk.site({
    key: 'shop', host: 'shop.example', name: '物集市', fav: '🛍️',
    data: { cart: [], orders: [], favs: [], coupon: null, query: '', kind: '全部', sort: '综合', cheap: '不限', ship: {}, tip: '' },
    index: [{ title: '物集市 - 日用好物', path: '/', text: '杯子、椅子、背包、台灯，一件也包邮。', words: '购物 买东西 商城 网店', boost: 1 }, ...GOODS.map((g) => ({ title: `${g.name} - 物集市`, path: `/item/${g.id}`, text: `¥${g.price}　已售 ${g.sold} 件　评分 ${g.star.toFixed(1)}`, words: `${g.kind} 价格 买` }))],
    render(page) {
      pages.add(page); page.leave(() => pages.delete(page))
      const n = d.cart.reduce((a, c) => a + c.n, 0)
      const search = () => { d.query = find.value.trim(); d.kind = '全部'; if (page.path === '/') page.redraw(); else page.go('/') }
      const find = ui.field({ label: '搜索商品', placeholder: '搜商品', value: d.query, cls: 'sh-find', enter: search })
      page.root.append(h('div', { class: 'sh-top' }, h('div', { class: 'sh-topin' }, page.a('/', '物集市', { class: 'sh-logo', onmousedown: () => { d.query = '' } }), find, ui.button('搜索', search, { class: 'sh-go' }), h('span', { class: 'bar-gap' }), page.a('/orders', '我的订单', { class: 'sh-link' }), page.a('/cart', ['购物车', n ? h('b', {}, n) : ''], { class: 'sh-link sh-cart', 'aria-label': `购物车，${n} 件` }))))
      if (d.tip) page.root.append(h('div', { class: 'sh-tip' }, d.tip))
      const to = /^\/item\/(\w+)/.exec(page.path)
      if (to) return item(page, GOODS.find((g) => g.id === to[1]))
      ;({ '/cart': cart, '/checkout': checkout, '/orders': orders }[page.path] ?? home)(page)
    },
  })
  const d = site.data
  const yuan = (n) => `¥${n.toLocaleString()}`
  const good = (id) => GOODS.find((g) => g.id === id)
  const pages = new Set()
  /** 价钱自己变了：题目里“降到多少就……”用。 */
  site.setPrice = (id, price) => { good(id).price = price; Desk.note('shop.price', { id, price }); for (const p of [...pages]) p.redraw() }
  const picked = () => d.cart.filter((c) => c.on !== false)
  const sum = () => picked().reduce((a, c) => a + good(c.id).price * c.n, 0)
  const off = () => (d.coupon === 'DEC20' && sum() >= 200 ? 20 : 0)

  function home(page) {
    page.title('物集市 - 日用好物')
    let list = GOODS.filter((g) => (d.kind === '全部' || g.kind === d.kind) && (!d.query || `${g.name}${g.kind}`.includes(d.query)) && ({ 不限: true, '100 以下': g.price < 100, '100–300': g.price >= 100 && g.price <= 300, '300 以上': g.price > 300 })[d.cheap])
    if (d.sort !== '综合') list = [...list].sort((a, b) => ({ 价格低到高: a.price - b.price, 价格高到低: b.price - a.price, 销量: b.sold - a.sold })[d.sort])
    const set = (k, v) => { d[k] = v; Desk.note('shop.filter', { [k]: v }); page.redraw() }
    page.root.append(h('div', { class: 'sh-home' }, h('div', { class: 'sh-side' }, h('h4', {}, '分类'), ['全部', ...new Set(GOODS.map((g) => g.kind))].map((k) => { const el = h('div', { role: 'radio', 'aria-label': k, 'aria-checked': String(k === d.kind), class: 'sh-kind' }, k); el.addEventListener('click', () => set('kind', k)); return el }), h('h4', {}, '价格'), ui.radios('价格', ['不限', '100 以下', '100–300', '300 以上'], d.cheap, (v) => set('cheap', v))),
      h('div', { class: 'sh-main' }, h('div', { class: 'sh-sort' }, h('span', {}, d.query ? `“${d.query}”有 ${list.length} 件` : `共 ${list.length} 件`), h('span', { class: 'bar-gap' }), '排序', ui.popup({ label: '排序', options: ['综合', '价格低到高', '价格高到低', '销量'], value: d.sort, change: (v) => set('sort', v) })),
        h('div', { class: 'sh-grid' }, list.map((g) => h('div', { class: 'sh-card' }, page.a(`/item/${g.id}`, [h('div', { class: 'sh-pic', html: DeskArt.item(g.art, C[g.colors[0]]) }), h('p', {}, g.name), h('strong', {}, yuan(g.price)), h('small', {}, `已售 ${g.sold}`)], { 'aria-label': `${g.name} ${yuan(g.price)}` }), ui.button(d.favs.includes(g.id) ? '♥' : '♡', () => { d.favs = d.favs.includes(g.id) ? d.favs.filter((x) => x !== g.id) : [...d.favs, g.id]; Desk.note('shop.fav', { id: g.id }); page.redraw() }, { 'aria-label': `${d.favs.includes(g.id) ? '取消收藏' : '收藏'} ${g.name}`, class: 'sh-heart' })))))))
  }

  function item(page, g) {
    if (!g) return page.root.append(h('p', { class: 'sh-none' }, '这件商品下架了。'))
    page.title(`${g.name} - 物集市`)
    const pick = page.pick ??= { color: g.colors[0], size: g.sizes?.length === 1 ? g.sizes[0] : null, n: 1 }
    const pic = h('div', { class: 'sh-big', html: DeskArt.item(g.art, C[pick.color]) }), num = h('b', { class: 'sh-num', 'aria-label': '件数' }, pick.n), warn = h('div', { class: 'sh-warn' })
    const chips = (label, list, now, run) => h('div', { class: 'sh-pickrow' }, h('span', {}, label), h('div', { role: 'radiogroup', 'aria-label': label }, list.map((o) => { const el = h('div', { role: 'radio', class: 'sh-chip', 'aria-label': o, 'aria-checked': String(o === now()) }, label === '颜色' ? h('i', { style: { background: C[o] } }) : null, o); el.addEventListener('click', () => { run(o); for (const x of el.parentElement.children) x.setAttribute('aria-checked', String(x.getAttribute('aria-label') === now())) }); return el })))
    const step = (by) => { pick.n = Desk.clamp(pick.n + by, 1, 99); num.textContent = pick.n }
    const put = () => {
      if (g.sizes && !pick.size) { warn.textContent = '先选一个规格'; return false }
      warn.textContent = ''
      const same = d.cart.find((c) => c.id === g.id && c.color === pick.color && c.size === pick.size)
      if (same) same.n += pick.n; else d.cart.push({ id: g.id, name: g.name, color: pick.color, size: pick.size, n: pick.n })
      Desk.note('shop.add', { id: g.id, ...pick }); return true
    }
    page.root.append(h('div', { class: 'sh-item' }, h('div', {}, pic), h('div', { class: 'sh-info' }, h('small', {}, `${g.kind}　评分 ${g.star.toFixed(1)}　已售 ${g.sold}`), h('h1', {}, g.name), h('strong', { class: 'sh-price' }, yuan(g.price)),
      chips('颜色', g.colors, () => pick.color, (v) => { pick.color = v; pic.innerHTML = DeskArt.item(g.art, C[v]) }), g.sizes ? chips('规格', g.sizes, () => pick.size, (v) => { pick.size = v; warn.textContent = '' }) : null,
      h('div', { class: 'sh-pickrow' }, h('span', {}, '数量'), h('div', { class: 'sh-step' }, ui.button('−', () => step(-1), { 'aria-label': '减一件' }), num, ui.button('+', () => step(1), { 'aria-label': '加一件' }))), warn,
      h('div', { class: 'sh-buy' }, ui.button('加入购物车', () => { if (put()) { page.toast('已加入购物车'); page.redraw() } }, { class: 'sh-add' }), ui.button('立即购买', () => { if (put()) page.go('/checkout') }, { class: 'sh-now' }))),
    h('div', { class: 'sh-words' }, h('h3', {}, '说明'), h('p', {}, `${g.name}，七天无理由退换。满 99 元包邮，不满收 8 元运费。偏远地区另加 10 元。`), h('h3', {}, '买过的人说'), ['比想的好，颜色和图上一样。', '包装很严实，两天就到了。', '用了一个月，没毛病。'].map((t, i) => h('p', {}, `${['阿木', '小七', '老周'][i]}：${t}`)))))
  }

  function cart(page) {
    page.title('购物车 - 物集市')
    if (!d.cart.length) return page.root.append(h('div', { class: 'sh-none' }, h('h2', {}, '购物车是空的'), page.a('/', '去逛逛', { class: 'sh-back' })))
    const again = (what, x) => { Desk.note(`shop.${what}`, x); page.redraw() }
    const code = ui.field({ label: '优惠码', placeholder: '优惠码', cls: 'sh-code' })
    page.root.append(h('div', { class: 'sh-cartpage' }, h('h2', {}, '购物车'), d.cart.map((c) => { const g = good(c.id); return h('div', { class: 'sh-line' }, ui.check(`选中 ${g.name}`, c.on !== false, (v) => { c.on = v; again('pick', { id: c.id, on: v }) }, { bare: true }), h('div', { class: 'sh-thumb', html: DeskArt.item(g.art, C[c.color]) }), h('div', { class: 'sh-lname' }, page.a(`/item/${g.id}`, g.name), h('small', {}, [c.color, c.size].filter(Boolean).join('　'))), h('span', {}, yuan(g.price)), h('div', { class: 'sh-step' }, ui.button('−', () => { if (c.n > 1) { c.n--; again('count', { id: c.id, n: c.n }) } }, { 'aria-label': `${g.name} 减一件` }), h('b', { class: 'sh-num' }, c.n), ui.button('+', () => { c.n++; again('count', { id: c.id, n: c.n }) }, { 'aria-label': `${g.name} 加一件` })), h('strong', {}, yuan(g.price * c.n)), ui.button('删除', () => { d.cart = d.cart.filter((x) => x !== c); again('remove', { id: c.id }) }, { 'aria-label': `删除 ${g.name}`, class: 'sh-del' })) }),
      h('div', { class: 'sh-foot' }, ui.button('清空购物车', () => { d.cart = []; again('empty', {}) }, { class: 'sh-del' }), h('span', { class: 'bar-gap' }), code, ui.button('使用', () => { const v = code.value.trim().toUpperCase(); if (v === 'DEC20') { d.coupon = v; again('coupon', { v }) } else page.toast('这个优惠码用不了') }), h('span', {}, off() ? `已减 ${yuan(off())}` : ''), h('span', {}, '合计 ', h('strong', { class: 'sh-price' }, yuan(sum() - off()))), ui.button('去结算', () => (picked().length ? page.go('/checkout') : page.toast('先选几件')), { class: 'sh-now' }))))
  }

  function checkout(page) {
    page.title('结算 - 物集市')
    if (!picked().length) return cart(page)
    const s = d.ship
    s.way ??= '普通快递'; s.pay ??= '月付'; s.agree = false
    const warn = h('div', { class: 'sh-warn' }), total = h('strong', { class: 'sh-price' })
    const cost = () => sum() - off() + (s.way === '次日达' ? 15 : s.way === '到店自取' || sum() >= 99 ? 0 : 8)
    const draw = () => { total.textContent = yuan(cost()) }
    const line = (label, k, place) => h('div', { class: 'sh-field' }, h('span', {}, label), ui.field({ label, placeholder: place, value: s[k] ?? '', input: (v) => { s[k] = v } }))
    const submit = () => {
      const miss = [['name', '收货人'], ['phone', '手机号'], ['address', '地址']].filter(([k]) => !s[k]?.trim()).map(([, n]) => n)
      if (s.way !== '到店自取' && miss.length) { warn.textContent = `还没填：${miss.join('、')}`; return }
      if (!s.agree) { warn.textContent = '要先勾上交易条款'; return }
      const o = { id: `W${20261223001 + d.orders.length}`, items: picked().map((c) => ({ ...c })), total: cost(), ship: { ...s } }
      d.orders.unshift(o); d.cart = d.cart.filter((c) => c.on === false); Desk.note('shop.order', { total: o.total }); page.go('/orders')
    }
    page.root.append(h('div', { class: 'sh-pay' }, h('div', {}, h('h2', {}, '收货信息'), line('收货人', 'name', '姓名'), line('手机号', 'phone', '11 位手机号'), line('地址', 'address', '省市区、街道、门牌号'), h('h2', {}, '配送'), ui.radios('配送', ['普通快递', '次日达', '到店自取'], s.way, (v) => { s.way = v; draw() }), h('h2', {}, '付款方式'), ui.radios('付款方式', ['月付', '储值卡', '货到付款'], s.pay, (v) => { s.pay = v })),
      h('div', { class: 'sh-sum' }, h('h2', {}, '订单'), picked().map((c) => h('div', {}, h('span', {}, `${good(c.id).name} × ${c.n}`), h('span', {}, yuan(good(c.id).price * c.n)))), off() ? h('div', {}, h('span', {}, '优惠码'), h('span', {}, `-${yuan(off())}`)) : null, h('div', { class: 'sh-total' }, h('span', {}, '应付'), total), ui.check('同意物集市的交易条款', false, (v) => { s.agree = v }), warn, ui.button('提交订单', submit, { class: 'sh-now wide' }))))
    draw()
  }

  function orders(page) {
    page.title('我的订单 - 物集市')
    page.root.append(h('div', { class: 'sh-cartpage' }, h('h2', {}, '我的订单'), d.orders.length ? d.orders.map((o) => h('div', { class: 'sh-order' }, h('b', {}, `订单 ${o.id}`), h('span', {}, o.items.map((c) => `${c.name} × ${c.n}`).join('，')), h('strong', {}, yuan(o.total)), h('em', {}, '待发货'))) : h('p', { class: 'sh-none' }, '还没有订单')))
  }
})()
