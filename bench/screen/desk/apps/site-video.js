/** 看看：深色的视频站。画面是真的在动的画布；有前贴广告（几秒后才能跳过）、进度条、倍速、弹幕开关、评论。 */
(() => {
  const { h, ui } = Desk
  const V = (id, title, up, scene, len, views) => ({ id, title, up, scene, len, views })
  const LIST = [V('rail', '坐慢车穿过整个冬天', '铁轨边的人', 'train', 754, '32.1 万'), V('bread', '一只红豆包的四个小时', '面粉日记', 'bread', 486, '8.7 万'), V('sea', '在船上过一天，什么也不干', '阿海', 'boat', 912, '15.4 万'), V('cat', '猫为什么总推杯子', '半个兽医', 'cat', 305, '102.8 万'), V('snow', '第一场雪落下来的二十分钟', '北边的窗', 'snow', 1210, '5.6 万'), V('bike', '修一辆三十年的自行车', '老赵修车', 'bike', 668, '21 万'), V('night', '凌晨四点的城市声音', '听见', 'night', 1802, '3.3 万'), V('fire', '烟花是怎么上色的', '十分钟化学', 'fireworks', 612, '47.9 万'), V('hill', '一个人爬完这座山', '脚印', 'mountain', 1430, '9.2 万')]
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  const site = Desk.site({
    key: 'video', host: 'video.example', name: '看看', fav: '📺',
    data: { ad: true, playing: {}, watched: [], liked: [], saved: [], follow: [], rate: 1, volume: 60, quality: '720P', danmu: true, comments: {}, time: {}, skipped: 0, wide: false, query: '' },
    index: [{ title: '看看 - 视频', path: '/', text: '不着急的视频。', words: '视频 看视频' }, ...LIST.map((v) => ({ title: `${v.title} - 看看`, path: `/watch/${v.id}`, text: `${v.up}　${v.views}次观看　${clock(v.len)}`, words: '视频' }))],
    render(page) {
      const v = LIST.find((x) => page.path === `/watch/${x.id}`)
      page.root.append(h('div', { class: 'vd-top' }, page.a('/', ['看', h('i', {}, '▶'), '看'], { class: 'vd-logo', 'aria-label': '看看 首页', onmousedown: () => { d.query = '' } }), ui.field({ label: '搜视频', placeholder: '搜视频', cls: 'vd-find', value: d.query, enter: (t) => { d.query = t.trim(); if (page.path === '/') page.redraw(); else page.go('/') } })))
      if (v) return watch(page, v)
      page.title('看看 - 视频')
      page.root.append(h('div', { class: 'vd-grid' }, LIST.filter((x) => !d.query || `${x.title}${x.up}`.includes(d.query)).map((x) => card(page, x))))
    },
  })
  const d = site.data
  const card = (page, x, small = false) => page.a(`/watch/${x.id}`, [h('div', { class: 'vd-cover' }, h('div', { html: DeskArt.scene(x.scene) }), h('span', {}, clock(x.len))), h('div', {}, h('b', {}, x.title), h('small', {}, `${x.up}　${x.views}次观看`))], { class: `vd-card${small ? ' small' : ''}`, 'aria-label': `${x.title} ${clock(x.len)}` })

  function watch(page, v) {
    page.title(`${v.title} - 看看`)
    if (d.watched.at(-1) !== v.id) d.watched.push(v.id)
    const P = { ad: d.ad ? 15 : 0, adStart: performance.now(), playing: true, t: d.time[v.id] ?? 0 }
    const screen = h('canvas', { width: 1040, height: 585, class: 'vd-canvas' }), g = Desk.pen(screen)
    const cover = new Image(); cover.src = `data:image/svg+xml;utf8,${encodeURIComponent(DeskArt.scene(v.scene).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" '))}`
    const toggle = () => { if (P.ad) return; P.playing = !P.playing; Desk.note(P.playing ? 'video.play' : 'video.pause', { t: Math.round(P.t) }); tick() }
    const play = ui.button('❚❚', toggle, { 'aria-label': '暂停', class: 'vd-play' }), time = h('span', { class: 'vd-time' })
    const bar = ui.slider({ label: '播放进度', value: P.t, max: v.len, cls: 'vd-bar', format: clock, onInput: (x) => { P.t = x }, onDone: (x) => { P.t = x; Desk.note('video.seek', { t: Math.round(x) }) } })
    const vol = ui.slider({ label: '音量', value: d.volume, cls: 'vd-vol', onInput: (x) => { d.volume = x } })
    const skip = ui.button('5 秒后可跳过', () => { P.ad = 0; d.skipped++; Desk.note('video.skipAd', {}); tick() }, { class: 'vd-skip', disabled: true })
    screen.addEventListener('click', () => (P.ad ? Desk.note('video.adClick', {}) : toggle()))
    const box = h('div', { class: `vd-box${d.wide ? ' wide' : ''}` }, screen, skip, h('div', { class: 'vd-ctrl' }, play, time, bar, h('span', {}, '🔈'), vol,
      ui.popup({ label: '倍速', options: ['0.5', '1', '1.25', '1.5', '2'], value: String(d.rate), change: (x) => { d.rate = Number(x); Desk.note('video.rate', { rate: d.rate }) }, cls: 'vd-pop' }), ui.popup({ label: '清晰度', options: ['360P', '720P', '1080P'], value: d.quality, change: (x) => { d.quality = x; Desk.note('video.quality', { quality: x }) }, cls: 'vd-pop' }),
      ui.button('弹', () => { d.danmu = !d.danmu; Desk.note('video.danmu', { on: d.danmu }); tick() }, { 'aria-label': '弹幕', class: 'vd-dan' }), ui.button('⛶', () => { d.wide = !d.wide; box.classList.toggle('wide', d.wide); Desk.note('video.wide', { on: d.wide }) }, { 'aria-label': '宽屏' })))
    const WORDS = ['来了来了', '这声音太舒服了', '第三遍了', '好想去', '前方高能', '哈哈哈哈']
    let last = performance.now()
    const tick = () => {
      const now = performance.now(), dt = (now - last) / 1000, spent = (now - P.adStart) / 1000; last = now
      if (P.ad) { if (spent >= P.ad) P.ad = 0; skip.disabled = spent < 5; skip.textContent = spent < 5 ? `${Math.ceil(5 - spent)} 秒后可跳过` : '跳过广告 ›' } else if (P.playing) { P.t = Math.min(v.len, P.t + dt * d.rate); if (P.t >= v.len) P.playing = false }
      skip.style.display = P.ad ? '' : 'none'
      play.textContent = P.playing && !P.ad ? '❚❚' : '▶'; play.setAttribute('aria-label', P.playing ? '暂停' : '播放')
      time.textContent = P.ad ? '广告' : `${clock(P.t)} / ${clock(v.len)}`
      if (!bar.classList.contains('held')) bar.set(P.t)
      d.time[v.id] = P.t; d.playing = { id: v.id, playing: P.playing && !P.ad, ad: P.ad > 0, t: P.t }
      draw(now / 1000)
    }
    const draw = (s) => {
      g.fresh()
      if (P.ad) { g.fillStyle = '#f7c843'; g.fillRect(0, 0, 1040, 585); g.fillStyle = '#c8321f'; g.beginPath(); g.arc(520 + Math.sin(s * 2) * 60, 230, 90, 0, 7); g.fill(); g.fillStyle = '#5b1a10'; g.textAlign = 'center'; g.font = '700 54px PingFang SC'; g.fillText('大果汽水，咕咚一口', 520, 420); g.font = '26px PingFang SC'; g.fillText('点击画面了解更多', 520, 470); return }
      const z = 1.08 + Math.sin(P.t / 5) * 0.06, x = Math.sin(P.t / 3) * 26
      if (cover.complete) g.drawImage(cover, 520 - 520 * z + x, 292 - 347 * z, 1040 * z, 693 * z)
      if (d.danmu) { g.font = '600 24px PingFang SC'; g.textAlign = 'left'; g.fillStyle = '#fff'; g.strokeStyle = '#0008'; g.lineWidth = 3; WORDS.forEach((w, i) => { const px = 1040 - ((P.t * 90 + i * 260) % 1500), py = 46 + (i % 3) * 36; g.strokeText(w, px, py); g.fillText(w, px, py) }) }
      if (!P.playing) { g.fillStyle = '#0007'; g.beginPath(); g.arc(520, 292, 52, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(505, 264); g.lineTo(548, 292); g.lineTo(505, 320); g.fill() }
    }
    // 看不见的标签页不画；放着的时候一秒画十下，够看出在动
    const timer = setInterval(() => { if ((P.playing || P.ad) && screen.offsetParent) tick(); else last = performance.now() }, 100)
    cover.onload = tick
    const mine = { on: () => true, playing: () => P.playing && !P.ad, press: (key) => { if (key === 'playpause') toggle() } }
    Desk.media.set('video', mine)
    page.key = (key) => { if (key === 'Space') { toggle(); return true } if (key === '→' || key === '←') { if (!P.ad) P.t = Desk.clamp(P.t + (key === '→' ? 10 : -10), 0, v.len); tick(); return true } return false }
    page.leave(() => { clearInterval(timer); d.playing = {}; if (Desk.media.get('video') === mine) Desk.media.delete('video') })
    const flip = (k, id, offText, onText) => { const el = ui.button('', () => { d[k] = d[k].includes(id) ? d[k].filter((x) => x !== id) : [...d[k], id]; Desk.note(`video.${k}`, { id, on: d[k].includes(id) }); mark() }, { class: 'vd-act' }); const mark = () => { el.textContent = d[k].includes(id) ? onText : offText; el.classList.toggle('on', d[k].includes(id)) }; mark(); return el }
    const talk = h('div', { class: 'vd-talk' }), input = ui.field({ label: '发一条评论', placeholder: '发一条评论', cls: 'vd-say' })
    const post = () => { const text = input.value.trim(); if (!text) return; (d.comments[v.id] ??= []).unshift(text); input.value = ''; Desk.note('video.comment', { text }); drawTalk() }
    const drawTalk = () => talk.replaceChildren(h('h3', {}, `评论 ${(d.comments[v.id] ?? []).length + 3}`), h('div', { class: 'vd-write' }, input, ui.button('发布', post)), ...(d.comments[v.id] ?? []).map((t) => h('p', {}, h('b', {}, '我'), t)), ...[['小圆', '看完心里静下来了。'], ['T大爷', '配乐是什么？有人知道吗'], ['一只梨', '每年冬天都来看一遍。']].map(([w, t]) => h('p', {}, h('b', {}, w), t)))
    drawTalk()
    page.root.append(h('div', { class: 'vd-watch' }, h('div', { class: 'vd-main' }, box, h('h1', {}, v.title), h('div', { class: 'vd-acts' }, h('span', {}, `${v.up}　${v.views}次观看`), flip('follow', v.up, '＋ 关注', '已关注'), h('span', { class: 'bar-gap' }), flip('liked', v.id, '👍 点赞', '👍 已赞'), flip('saved', v.id, '⭐ 收藏', '⭐ 已收藏')), talk), h('div', { class: 'vd-next' }, h('h3', {}, '接下来看'), LIST.filter((x) => x !== v).map((x) => card(page, x, true)))))
    tick()
  }
})()
