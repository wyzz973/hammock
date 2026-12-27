/**
 * 预览：看 PDF 和图片。文字版的 PDF 控件树里读得到字；扫描件和图片整张是画布，什么都读不到，字还很小。
 * 每份文档是一份数据：{ kind: 'text', pages: [[块…]…] }、{ kind: 'scan', draw, … }、{ kind: 'image', scene }。题目要加文档写在 data.more 里。
 */
(() => {
  const { h, ui, clamp } = Desk
  const app = Desk.app({
    key: 'preview', id: 'com.apple.Preview', name: '预览', en: 'Preview', aliases: ['PDF', '看图', '看图片', 'PDF 阅读器'], icon: DeskIcons.app.preview, order: 9, size: [860, 800], at: [300, 52], min: [480, 360],
    data: {
      open: null, page: 1, zoom: 100, more: {},
      docs: {
        '说明书.pdf': { kind: 'text', pages: [
          [['h1', '小雾加湿器 使用说明'], ['p', '感谢你选了小雾。用之前请先读完这几页，读完把它收好。'], ['h2', '盒子里有什么'], ['ul', ['加湿器主机 一台', '水箱 一个（3.2 升）', '电源线 一根', '清洁刷 一把', '滤芯 两个，其中一个备用']], ['h2', '放在哪儿'], ['p', '放在平稳的地方，离墙至少 20 厘米，离床头至少一米。不要放在音箱、电视和木地板的正上方，水雾落下来会留下白印。']],
          [['h1', '加水和开机'], ['ul', ['提起水箱，拧开底盖，加凉水到最高水位线。不要加热水，也不要加香精。', '拧紧底盖，把水箱放回主机，听到“咔”的一声就好。', '插上电源，按一下开关。再按切换：低档、中档、高档。', '长按开关三秒，打开睡眠模式，灯会熄灭。']], ['h2', '一箱水用多久'], ['table', [['档位', '每小时用水', '一箱能用'], ['低档', '120 毫升', '26 小时'], ['中档', '220 毫升', '14 小时'], ['高档', '320 毫升', '10 小时'], ['睡眠', '80 毫升', '40 小时']]]],
          [['h1', '清洗'], ['p', '水箱每三天洗一次，水槽每周洗一次。不洗会长水垢，雾里会有异味。'], ['ul', ['拔掉电源，等五分钟。', '水箱里倒一杯温水，加半勺小苏打，晃一晃，静置十分钟。', '用清洁刷刷水槽，不要刷雾化片。', '冲干净，晾干再装回去。']], ['h2', '滤芯'], ['p', '滤芯两个月换一次。水很硬的地方，一个月换一次。']],
          [['h1', '出了毛病先看这里'], ['table', [['现象', '可能的原因', '怎么办'], ['不出雾', '水箱没放到位', '拿起来重新放，听到“咔”的一声'], ['雾很小', '雾化片上有水垢', '滴两滴白醋，泡十分钟再擦'], ['有异味', '水放久了', '倒掉，洗水箱，换新水'], ['红灯闪', '没水了', '加水'], ['漏水', '底盖没拧紧', '拧紧，看看密封圈歪没歪']]], ['p', '还是不行就打客服电话 400-820-0117，周一到周六，九点到十八点。保修两年，凭购买记录。']],
        ] },
        '租房合同.pdf': { kind: 'text', pages: [
          [['h1', '房屋租赁合同'], ['p', '出租方（甲方）：青禾公寓管理处　　承租方（乙方）：＿＿＿＿'], ['h2', '第一条　房屋'], ['p', '甲方将柳树巷 18 号 3 幢 602 室租给乙方居住，建筑面积 46 平方米。'], ['h2', '第二条　租期'], ['p', '自 2026 年 3 月 1 日起，至 2027 年 2 月 28 日止，共十二个月。'], ['h2', '第三条　租金和押金'], ['p', '每月租金 3260 元，押二付一，押金 6520 元。每月月底前交下个月的租金。'], ['h2', '第四条　逾期'], ['p', '乙方逾期交租的，每天按当月租金的千分之五加收滞纳金；超过十五天，甲方有权收回房屋。']],
          [['h2', '第五条　维修'], ['p', '水管、电路、门锁由甲方修；灯泡、下水道头发堵塞由乙方自己处理。'], ['h2', '第六条　养宠物'], ['p', '可以养猫和小型犬，不得饲养蛇、蜥蜴等。造成的损坏由乙方赔。'], ['h2', '第七条　提前退租'], ['p', '乙方提前退租的，应提前三十天告知甲方，并支付一个月租金作为违约金，押金在交房后七天内退还。'], ['h2', '第八条　转租'], ['p', '未经甲方书面同意，乙方不得转租。']],
        ] },
        '报价单.pdf': { kind: 'scan', draw: 'quote', title: '办公室装修报价单', to: '城南办公室', items: [['拆旧、清运', '1 项', 3800], ['轻钢隔墙', '42 平方米', 7560], ['水电改造', '1 项', 12600], ['乳胶漆', '210 平方米', 6300], ['地毯', '96 平方米', 9120], ['玻璃门', '2 扇', 4400]], foot: '报价十五天内有效。不含消防报审费用，报审另收 2600 元。工期 28 天，每拖一天扣 300 元。' },
        '发票_11月.pdf': { kind: 'scan', draw: 'invoice', no: '26110483', date: '2026-11-26', from: '云梯科技有限公司', items: [['云服务器租用', 1860.0], ['对象存储', 214.5]], tax: 6 },
        '发票_12月.pdf': { kind: 'scan', draw: 'invoice', no: '26129071', date: '2026-12-18', from: '云梯科技有限公司', items: [['云服务器租用', 1860.0], ['短信服务', 432.8], ['对象存储', 226.0]], tax: 6 },
        '海报终稿.png': { kind: 'scan', draw: 'poster', title: '冬日手作集市', date: '1 月 9 日 – 10 日', where: '柳荫公园 东门草坪', foot: '主办：柳荫街道　摊位咨询：0571-8800 2316　下雨改到 1 月 16 日，门票照旧有效；带宠物请牵绳。' },
        '毕业照.jpg': { kind: 'image', scene: 'flower' }, '头像.png': { kind: 'image', scene: 'cat' }, '截屏 1.png': { kind: 'image', scene: 'bridge' }, '截屏 2.png': { kind: 'image', scene: 'sunset' },
      },
    },
    open(win, args) { build(win); win.show(args.file ?? '说明书.pdf') },
    reopen(win, args) { if (args.file) win.show(args.file) },
    state: () => ({ open: app.data.open, page: app.data.page, zoom: app.data.zoom, pages: app.wins.at(-1)?.pages?.length ?? 0 }),
    menus: (win) => [{ title: '显示', items: [{ title: '放大', key: '⌘=', run: () => win?.zoomTo(1.25) }, { title: '缩小', key: '⌘-', run: () => win?.zoomTo(0.8) }, { title: '实际大小', key: '⌘0', run: () => win?.zoomTo(0) }] }, { title: '前往', items: [{ title: '上一页', key: '⌥↑', run: () => win?.turn(-1) }, { title: '下一页', key: '⌥↓', run: () => win?.turn(1) }] }],
    keys(key, win) { if (!win || document.activeElement?.matches('input')) return false; const by = { '↓': 60, '↑': -60 }[key]; if (by) { win.view.scrollBy({ top: by, behavior: 'smooth' }); return true } if (['→', 'PageDown', 'Space'].includes(key)) { win.turn(1); return true } if (['←', 'PageUp'].includes(key)) { win.turn(-1); return true } return false },
  })
  Object.assign(app.data.docs, app.data.more)

  const BLOCKS = {
    h1: (t) => h('h1', {}, t), h2: (t) => h('h2', {}, t), p: (t) => h('p', { 'data-mark': t.slice(0, 12) }, t),
    ul: (list) => h('ol', {}, list.map((t) => h('li', { 'data-mark': t.slice(0, 12) }, t))),
    table: (rows) => h('table', {}, rows.map((r, i) => h('tr', { 'data-mark': `行：${r[0]}` }, r.map((c) => h(i ? 'td' : 'th', {}, c))))),
  }
  const money = (n) => n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const words = (g, dy = 0) => (s, x, y, size, { color = '#2a2a2a', align = 'left', weight = 400, font = 'Songti SC' } = {}) => { g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y + dy) }

  /** 扫描件：640 宽的格子，画布按三倍精度画，凑近看得清。字故意小。 */
  const DRAW = {
    quote: { size: [640, 700], paint(g, d) {
      const t = words(g); g.fillStyle = '#fbfaf5'; g.fillRect(0, 0, 640, 700); g.fillStyle = '#0000000a'; g.fillRect(0, 0, 640, 6)
      t(d.title, 320, 62, 22, { align: 'center', weight: 700 }); t(`致：${d.to}`, 60, 96, 8); t('2026 年 12 月 18 日', 580, 96, 8, { align: 'right' })
      const head = ['项目', '数量', '金额（元）'], xs = [72, 330, 568]; let y = 126
      g.fillStyle = '#e8e2d2'; g.fillRect(60, y - 14, 520, 22); head.forEach((s, i) => t(s, xs[i], y, 8, { align: i === 2 ? 'right' : 'left', weight: 700 }))
      let sum = 0
      for (const [name, n, m] of d.items) { y += 25; sum += m; t(name, xs[0], y, 7); t(n, xs[1], y, 7); t(money(m), xs[2], y, 7, { align: 'right' }); g.mark(`行：${name}`, 60, y - 14, 520, 23); g.strokeStyle = '#0002'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(60, y + 9); g.lineTo(580, y + 9); g.stroke() }
      y += 36; t('合计', xs[1], y, 9, { weight: 700 }); t(money(sum), xs[2], y, 9, { align: 'right', weight: 700 }); g.mark('合计', 320, y - 14, 260, 22)
      t(d.foot, 60, 600, 6.4, { color: '#555' }); g.mark('附注', 60, 590, 470, 14)
      g.strokeStyle = '#c0392bcc'; g.lineWidth = 2.6; g.beginPath(); g.arc(500, 520, 44, 0, 7); g.stroke(); t('同意报价', 500, 524, 13, { color: '#c0392bcc', align: 'center', weight: 700 })
    } },
    invoice: { size: [640, 420], paint(g, d) {
      const t = words(g); g.fillStyle = '#fdfbf6'; g.fillRect(0, 0, 640, 420); g.strokeStyle = '#8a4a3a'; g.lineWidth = 1; g.strokeRect(36, 92, 568, 252)
      t('电子发票（普通发票）', 320, 52, 19, { align: 'center', color: '#8a4a3a', weight: 700 }); t(`发票号码：${d.no}`, 604, 60, 7, { align: 'right' }); t(`开票日期：${d.date}`, 604, 74, 7, { align: 'right' }); g.mark('发票号码', 500, 52, 106, 12)
      t(`销售方：${d.from}`, 48, 112, 7.500); t('购买方：半日工作室', 330, 112, 7.500); t('项目名称', 48, 140, 7, { color: '#8a4a3a' }); t('金额', 480, 140, 7, { align: 'right', color: '#8a4a3a' }); t('税额', 592, 140, 7, { align: 'right', color: '#8a4a3a' })
      let y = 142, sum = 0, tax = 0
      for (const [name, m] of d.items) { y += 20; const k = m * d.tax / 100; sum += m; tax += k; t(name, 48, y, 7); t(money(m), 480, y, 7, { align: 'right' }); t(money(k), 592, y, 7, { align: 'right' }); g.mark(`行：${name}`, 40, y - 10, 560, 16) }
      t('价税合计', 48, 326, 8, { weight: 700 }); t(`¥ ${money(sum + tax)}`, 592, 326, 9, { align: 'right', weight: 700 }); g.mark('价税合计', 40, 312, 560, 22)
      t(`开票人：方圆　　税率 ${d.tax}%`, 48, 368, 6.500, { color: '#666' })
    } },
    poster: { size: [560, 760], paint(g, d) {
      const t = words(g); g.fillStyle = '#1f4d5c'; g.fillRect(0, 0, 560, 760); g.fillStyle = '#f3e6c8'; g.beginPath(); g.arc(280, 250, 150, 0, 7); g.fill()
      for (const [x, y, k] of [[180, 300, 1.2], [280, 250, 1.7], [385, 310, 1.1]]) { g.fillStyle = '#2f7a5e'; g.beginPath(); g.moveTo(x, y - 90 * k); g.lineTo(x - 42 * k, y + 20 * k); g.lineTo(x + 42 * k, y + 20 * k); g.fill(); g.fillStyle = '#6b4a30'; g.fillRect(x - 6, y + 20 * k, 12, 24) }
      t(d.title, 280, 500, 54, { align: 'center', color: '#fff', weight: 700 }); t(d.date, 280, 560, 26, { align: 'center', color: '#ffcf6b' }); t(d.where, 280, 598, 18, { align: 'center', color: '#fff' }); t(d.foot, 280, 730, 6.600, { align: 'center', color: '#cfe0df' }); g.mark('日期', 170, 536, 220, 34); g.mark('地点', 180, 580, 200, 26); g.mark('附注', 40, 722, 480, 12)
    } },
  }

  function build(win) {
    const title = h('span', { class: 'win-title' }), count = h('span', { class: 'pv-count' }), zoom = h('span', { class: 'pv-zoom' })
    const view = win.view = h('div', { class: 'pv-view scroll' })
    const find = ui.field({ label: '搜索', placeholder: '搜索', cls: 'pv-find', enter: (q) => { const all = [...view.querySelectorAll('p,li,td,h1,h2')].filter((el) => q && el.textContent.includes(q)); for (const el of view.querySelectorAll('.hit')) el.classList.remove('hit'); for (const el of all) el.classList.add('hit'); all[0]?.scrollIntoView({ block: 'center' }); Desk.note('preview.find', { q, hits: all.length }) } })
    win.body.append(h('div', { class: 'pv' }, h('div', { class: 'pv-top', 'data-drag': '' }, title, count, h('span', { class: 'bar-gap' }), ui.button('−', () => win.zoomTo(0.8), { 'aria-label': '缩小' }), zoom, ui.button('+', () => win.zoomTo(1.25), { 'aria-label': '放大' }), ui.button('‹', () => win.turn(-1), { 'aria-label': '上一页' }), ui.button('›', () => win.turn(1), { 'aria-label': '下一页' }), find), view))
    const where = () => { const mid = view.scrollTop + view.clientHeight / 2; let i = 0; win.pages.forEach((p, k) => { if (p.offsetTop <= mid) i = k }); if (view.scrollTop + view.clientHeight >= view.scrollHeight - 2 && view.scrollTop > 0) i = win.pages.length - 1; return i }
    const tell = () => { app.data.page = where() + 1; count.textContent = `第 ${app.data.page} 页，共 ${win.pages.length} 页`; zoom.textContent = `${app.data.zoom}%` }
    view.addEventListener('scroll', tell, { passive: true })
    const fit = () => { for (const p of win.pages) p.style.zoom = app.data.zoom / 100; tell() }
    win.turn = (by) => { const to = clamp(where() + by, 0, win.pages.length - 1); view.scrollTo({ top: win.pages[to].offsetTop * (app.data.zoom / 100) - 16, behavior: 'smooth' }) }
    win.zoomTo = (k) => { app.data.zoom = k ? clamp(Math.round(app.data.zoom * k), 40, 400) : 100; Desk.note('preview.zoom', { zoom: app.data.zoom }); fit() }
    win.show = (name) => {
      app.data.open = name; app.data.zoom = 100; win.setTitle(name); title.textContent = name
      const doc = app.data.docs[name] ?? { kind: 'text', pages: [[['h1', name.replace(/\.\w+$/, '')], ['p', '这份文稿没有内容。']]] }
      if (doc.kind === 'text') win.pages = doc.pages.map((blocks) => h('div', { class: 'pv-page', 'data-page': '1' }, blocks.map(([k, v]) => BLOCKS[k](v))))
      else if (doc.kind === 'image') win.pages = [h('div', { class: 'pv-image', role: 'img', 'aria-label': name, html: DeskArt.scene(doc.scene) })]
      else { const D = DRAW[doc.draw], [w, hgt] = D.size, c = h('canvas', { width: w * 3, height: hgt * 3, class: 'pv-scan', style: { width: `${w}px` } }), g = Desk.pen(c); g.scale(3, 3); D.paint(g, doc); win.pages = [h('div', { 'data-blind': '1' }, c)] }
      view.replaceChildren(...win.pages); view.scrollTop = 0; fit()
      Desk.note('preview.open', { name })
    }
  }
})()
