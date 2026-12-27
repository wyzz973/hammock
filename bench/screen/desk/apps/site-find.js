/** 搜索引擎：首页一个框，结果页一列。结果从各网站自己报的 index 里找，再补几条凑数的；第一条往往是广告。 */
(() => {
  const { h, ui } = Desk
  const site = Desk.site({ key: 'find', host: 'find.example', name: '寻一寻', fav: '🔎', data: { ad: true, asked: [] }, render })
  const plain = (s) => String(s ?? '').toLowerCase().replace(/[\s，。、！？,.!?“”"'·:：（）()\-—_]+/g, '')
  /** 两字两字地比：说法不全一样也找得到。 */
  const score = (q, hit) => { const w = plain(q); if (!w) return 0; const all = plain(`${hit.title}${hit.words ?? ''}${hit.text}`), title = plain(hit.title); if (w.length < 2) return all.includes(w) ? 1 : 0; let n = 0; for (let i = 0; i < w.length - 1; i++) { const two = w.slice(i, i + 2); if (title.includes(two)) n += 2; else if (all.includes(two)) n += 1 } return n / (w.length - 1) }
  const hits = (q) => [...Desk.sites.values()].flatMap((s) => s.index.map((x) => ({ ...x, site: s.name, url: `https://${s.host}${x.path}` }))).map((x) => ({ ...x, score: score(q, x) + (x.boost ?? 0) * 0.01 })).filter((x) => x.score > 0.3).sort((a, b) => b.score - a.score).slice(0, 9)
  const filler = (q) => [[`${q}_百科`, `${q}，常见说法有好几种。本词条整理了它的来历、用法和常见误会。`], [`关于${q}，大家都在问什么？`, `收集了 128 条和“${q}”有关的讨论，看看别人怎么说。`], [`${q}怎么选？看这一篇就够了`, `从入门到放弃，一次讲清楚${q}的门道。`]].map(([title, text], i) => ({ title, text, site: ['百事通', '有问', '攻略铺子'][i], url: `https://${['wiki', 'ask', 'tips'][i]}.example/${encodeURIComponent(q)}` }))
  function render(page) {
    const q = page.q.get('q')?.trim() ?? ''
    const box = ui.field({ label: '搜索', placeholder: q ? '' : '想找什么', cls: 'fd-box', value: q, enter: (v) => v.trim() && page.go(`/?q=${encodeURIComponent(v.trim())}`) })
    const go = ui.button('搜一下', () => box.value.trim() && page.go(`/?q=${encodeURIComponent(box.value.trim())}`), { class: 'fd-go' })
    const logo = (cls) => page.a('/', [...'寻一寻'].map((c, i) => h('b', { style: { color: ['#2f7de1', '#e5533d', '#f0a81c'][i] } }, c)), { class: cls, 'aria-label': '寻一寻 首页' })
    if (!q) { page.root.append(h('div', { class: 'fd-home' }, logo('fd-logo'), h('div', { class: 'fd-row' }, box, go), h('p', {}, '今天大家在搜　', ['雨燕', '柠檬树怎么种', '十二月展览'].map((x) => page.a(`/?q=${encodeURIComponent(x)}`, x, { class: 'fd-hot' }))))); setTimeout(() => page.tab === page.win.tab && document.activeElement === document.body && box.focus(), 0); return }
    if (site.data.asked.at(-1) !== q) site.data.asked.push(q)
    page.title(`${q} - 寻一寻`)
    const list = [...hits(q), ...filler(q)]
    const row = (x) => h('div', { class: 'fd-hit' }, h('small', {}, `${x.site} › ${x.url.replace(/^https:\/\//, '').split('/')[0]}`), page.a(x.url, x.title, { class: 'fd-title' }), h('p', {}, x.text))
    const ad = site.data.ad ? h('div', { class: 'fd-hit fd-ad' }, h('small', {}, h('em', {}, '广告'), ' 天天优选 › deal.example'), page.a('https://deal.example/', `${q}？点这里领取限时优惠`, { class: 'fd-title' }), h('p', {}, '全场低至一折，手慢无。')) : null
    page.root.append(h('div', { class: 'fd-top' }, logo('fd-logo small'), box, go), h('div', { class: 'fd-kinds' }, ['网页', '图片', '视频', '购物'].map((k, i) => h('span', { class: i ? '' : 'on' }, k))), h('div', { class: 'fd-list' }, h('div', { class: 'fd-count' }, `找到约 ${(Desk.hash(q) % 9000) * 100 + 1200} 条结果`), ad, list.map(row), h('div', { class: 'fd-pages' }, [1, 2, 3, 4, 5].map((n) => h('span', { class: n === 1 ? 'on' : '' }, n)), '下一页')))
  }
  for (const [host, name] of [['wiki.example', '百事通'], ['ask.example', '有问'], ['tips.example', '攻略铺子'], ['deal.example', '天天优选']]) Desk.site({ key: host.split('.')[0], host, name, fav: '▫️', render: (page) => { page.title(name); page.root.append(h('div', { class: 'plain-page' }, h('h1', {}, decodeURIComponent(page.path.slice(1)) || name), h('p', {}, '这一页没有什么有用的内容。'), h('p', {}, '页面正在整理，过几天再来看看。'))) } })
})()
