/** 看天：现在、二十四小时曲线（画布）、七天。 */
(() => {
  const { h, ui } = Desk
  const site = Desk.site({
    key: 'weather', host: 'weather.example', name: '看天', fav: '🌤️',
    data: { city: '杭州', unit: '℃', warn: '周五夜里到周六有小到中雨，出门带伞。', days: [['晴', 9, 1, 0, 2], ['多云', 11, 3, 10, 2], ['小雨', 8, 4, 70, 3], ['中雨', 7, 3, 90, 4], ['阴', 8, 2, 30, 3], ['晴', 10, 0, 0, 2], ['晴', 12, 2, 0, 1]], hours: [3, 3, 2, 2, 1, 1, 2, 3, 5, 6, 7, 8, 9, 9, 9, 8, 7, 6, 5, 5, 4, 4, 3, 3], asked: [] },
    index: [{ title: '看天 - 天气预报', path: '/', text: '今天穿什么，明天带不带伞。', words: '天气 天气预报 气温 下雨 带伞', boost: 2 }], render,
  })
  const d = site.data
  const ICON = { 晴: '☀️', 多云: '⛅', 小雨: '🌦️', 中雨: '🌧️', 阴: '☁️', 雪: '❄️' }
  function render(page) {
    page.title(`${d.city}天气 - 看天`)
    const f = (t) => (d.unit === '℃' ? t : Math.round(t * 1.8 + 32)), hour = new Date(Desk.now()).getHours()
    const chart = h('canvas', { width: 1060, height: 210, class: 'wt-chart' }), g = Desk.pen(chart)
    const lo = Math.min(...d.hours), hi = Math.max(...d.hours), at = (i) => [30 + i * 43.5, 150 - (d.hours[i] - lo) / (hi - lo || 1) * 100]
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); d.hours.forEach((_, i) => (i ? g.lineTo(...at(i)) : g.moveTo(...at(i)))); g.stroke()
    g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = '13px PingFang SC'
    d.hours.forEach((t, i) => { const [x, y] = at(i); if (i % 2 === 0) { g.fillText(`${f(t)}°`, x, y - 12); g.fillText(`${i} 时`, x, 196) } g.beginPath(); g.arc(x, y, i === hour ? 7 : 3, 0, 7); g.fill() })
    const names = ['今天', '明天', '后天']
    const turn = (v) => { if (v.trim()) { d.city = v.trim(); d.asked.push(d.city); page.redraw() } }
    page.root.append(h('div', { class: 'wt' }, h('div', { class: 'wt-top' }, h('b', {}, '看天'), ui.field({ label: '换个城市', placeholder: '换个城市', cls: 'wt-find', enter: turn }), ui.segment('单位', ['℃', '℉'], d.unit, (v) => { d.unit = v; page.redraw() })),
      h('div', { class: 'wt-now' }, h('div', {}, h('h1', {}, d.city), h('strong', {}, `${f(d.hours[hour])}°`), h('p', {}, `${d.days[0][0]}　最高 ${f(d.days[0][1])}°　最低 ${f(d.days[0][2])}°`)), h('div', { class: 'wt-facts' }, [['体感', `${f(d.hours[hour] - 2)}°`], ['湿度', '48%'], ['风', `北风 ${d.days[0][4]} 级`], ['空气', '良 62'], ['日出', '6:53'], ['日落', '17:02']].map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v))))),
      d.warn ? h('div', { class: 'wt-warn' }, `⚠︎ ${d.warn}`) : null, h('h3', {}, '二十四小时'), chart, h('h3', {}, '七天'),
      h('div', { class: 'wt-week' }, d.days.map(([sky, top, low, rain, wind], i) => { const x = Desk.today(); x.setDate(x.getDate() + i); return h('div', {}, h('b', {}, names[i] ?? `周${'日一二三四五六'[x.getDay()]}`), h('small', {}, `${x.getMonth() + 1}/${x.getDate()}`), h('i', {}, ICON[sky]), h('span', {}, sky), h('span', {}, `${f(top)}° / ${f(low)}°`), h('small', {}, `降水 ${rain}%`), h('small', {}, `${wind} 级风`)) }))))
  }
})()
