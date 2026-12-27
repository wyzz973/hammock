/** 音乐：歌单、播放、进度、音量、喜欢、循环。放着的时候进度真的在走。 */
(() => {
  const { h, ui } = Desk
  const S = (id, name, by, len, album) => ({ id, name, by, len, album })
  const app = Desk.app({
    key: 'music', id: 'com.apple.Music', name: '音乐', en: 'Music', aliases: ['听歌', '播放器', '音乐播放器', 'Apple Music'], icon: DeskIcons.app.music, order: 12, size: [960, 640], at: [250, 96], min: [640, 420],
    data: {
      now: 'm2', playing: false, t: 0, volume: 60, repeat: '不循环', shuffle: false, liked: ['m4'], view: '所有歌曲', query: '',
      lists: { 干活时听: ['m1', 'm3', 'm8'], 睡前: ['m5', 'm6'] },
      songs: [S('m1', '晚风吹过天桥', '阿洛', 214, '天桥'), S('m2', '第七个站台', '北岸乐队', 187, '慢车'), S('m3', '雨停之前', '许一禾', 243, '雨季'), S('m4', '小城', '北岸乐队', 201, '慢车'), S('m5', '海边的灯', '沈鹿', 268, '灯塔'), S('m6', '慢慢地', '沈鹿', 232, '灯塔'), S('m7', '冬天的第一杯茶', '阿洛', 176, '天桥'), S('m8', '逆着光跑', '橘子工厂', 195, '橘子味'), S('m9', '橘子汽水', '橘子工厂', 168, '橘子味'), S('m10', '没有名字的街', '许一禾', 257, '雨季')],
    },
    open(win) { build(win) },
    state: () => { const { songs, ...rest } = app.data; const s = songs.find((x) => x.id === rest.now); return { ...rest, t: Math.round(rest.t), song: s?.name, by: s?.by } },
    menus: () => [{ title: '控制', items: [{ title: app.data.playing ? '暂停' : '播放', key: 'Space', run: toggle }, { title: '下一首', key: '⌘→', run: () => step(1) }, { title: '上一首', key: '⌘←', run: () => step(-1) }, '-', { title: '提高音量', key: '⌘↑', run: () => loud(10) }, { title: '降低音量', key: '⌘↓', run: () => loud(-10) }] }],
    keys(key) { if (document.activeElement?.matches('input')) return false; const run = { Space: toggle, '⌘→': () => step(1), '⌘←': () => step(-1), '⌘↑': () => loud(10), '⌘↓': () => loud(-10) }[key]; if (!run) return false; run(); return true },
  })
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  const song = (id = app.data.now) => app.data.songs.find((s) => s.id === id)
  const redraw = () => { for (const w of app.wins) w.draw() }
  const play = (id) => { Object.assign(app.data, { now: id, t: 0, playing: true }); Desk.note('music.play', { song: song(id).name }); redraw() }
  const toggle = () => { app.data.playing = !app.data.playing; Desk.note(app.data.playing ? 'music.resume' : 'music.pause', { song: song().name }); redraw() }
  const step = (by) => { const l = shown().length ? shown() : app.data.songs, i = l.findIndex((s) => s.id === app.data.now); play(app.data.shuffle ? l[(i + 1 + Desk.hash(app.data.now) % (l.length - 1)) % l.length].id : l[(i + by + l.length) % l.length].id) }
  const loud = (by) => { app.data.volume = Desk.clamp(app.data.volume + by, 0, 100); Desk.note('music.volume', { v: app.data.volume }); redraw() }
  const like = (id) => { const on = !app.data.liked.includes(id); app.data.liked = on ? [...app.data.liked, id] : app.data.liked.filter((x) => x !== id); Desk.note('music.like', { song: song(id).name, on }); redraw() }
  const shown = () => { const d = app.data, l = d.view === '所有歌曲' ? d.songs : d.view === '喜欢' ? d.songs.filter((s) => d.liked.includes(s.id)) : d.view === '专辑' ? [...d.songs].sort((a, b) => a.album.localeCompare(b.album)) : d.lists[d.view].map((id) => song(id)); return l.filter((s) => !d.query || `${s.name}${s.by}${s.album}`.includes(d.query)) }

  Desk.media.set('music', { on: () => app.running, playing: () => app.data.playing, press: (key) => ({ playpause: toggle, next: () => step(1), previous: () => step(-1) })[key]?.() })

  function build(win) {
    const side = h('div', { class: 'mu-side' }), rows = h('div', { class: 'mu-rows scroll' }), head = h('div', { class: 'mu-head', 'data-drag': '' })
    const find = ui.field({ label: '搜索', placeholder: '搜索', cls: 'mu-find', input: (v) => { app.data.query = v.trim(); win.draw() } }), title = h('h1', {})
    const name = h('div', { class: 'mu-now' }), start = ui.button('▶', toggle, { class: 'mu-play', 'aria-label': '播放' })
    // 一格一秒，量程跟着歌的长短变
    const bar = ui.slider({ label: '播放进度', value: 0, max: song().len, format: clock, cls: 'mu-bar', onInput: (v) => { app.data.t = v; tell() }, onDone: () => { Desk.note('music.seek', { t: Math.round(app.data.t) }); win.draw() } })
    const vol = ui.slider({ label: '音量', value: app.data.volume, cls: 'mu-vol', onInput: (v) => { app.data.volume = v }, onDone: (v) => Desk.note('music.volume', { v }) })
    const time = h('span', { class: 'mu-time' }), left = h('span', { class: 'mu-time' }), loop = ui.button('↻', () => { const L = ['不循环', '列表循环', '单曲循环']; app.data.repeat = L[(L.indexOf(app.data.repeat) + 1) % 3]; Desk.note('music.repeat', { v: app.data.repeat }); redraw() }), mix = ui.button('⤨', () => { app.data.shuffle = !app.data.shuffle; Desk.note('music.shuffle', { on: app.data.shuffle }); redraw() }, { 'aria-label': '随机播放' })
    head.append(title, find)
    win.body.append(h('div', { class: 'mu' }, h('div', { class: 'mu-up' }, side, h('div', { class: 'mu-main' }, head, rows)), h('div', { class: 'mu-foot' }, h('div', { class: 'mu-btns' }, mix, ui.button('⏮︎', () => step(-1), { 'aria-label': '上一首' }), start, ui.button('⏭︎', () => step(1), { 'aria-label': '下一首' }), loop), name, h('div', { class: 'mu-line' }, time, bar, left), h('div', { class: 'mu-loud' }, '🔈', vol))))
    const tell = () => { const d = app.data, s = song(); time.textContent = clock(d.t); left.textContent = clock(s.len); if (!bar.classList.contains('held')) bar.set(d.t) }
    win.draw = () => {
      const d = app.data
      title.textContent = d.view
      const row = (v) => { const el = h('div', { class: 'mu-list', role: 'row', 'aria-label': v, 'aria-selected': String(v === d.view) }, v); el.addEventListener('click', () => { d.view = v; redraw() }); return el }
      side.replaceChildren(h('h5', {}, '资料库'), ...['所有歌曲', '专辑', '喜欢'].map(row), h('h5', {}, '歌单'), ...Object.keys(d.lists).map(row))
      rows.replaceChildren(...shown().map((s, i) => { const el = h('div', { class: `mu-row${s.id === d.now ? ' on' : ''}`, role: 'row', 'aria-label': `${s.name} ${s.by} ${clock(s.len)}`, 'data-mark': `歌：${s.name}` }, h('i', {}, s.id === d.now && d.playing ? '♪' : i + 1), h('b', {}, s.name), h('span', {}, s.by), h('span', {}, s.album), ui.button(d.liked.includes(s.id) ? '♥' : '♡', (e) => { e.stopPropagation(); like(s.id) }, { 'aria-label': `${d.liked.includes(s.id) ? '取消喜欢' : '喜欢'} ${s.name}` }), h('em', {}, clock(s.len))); el.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) play(s.id) }); el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: '播放', run: () => play(s.id) }, { title: d.liked.includes(s.id) ? '取消喜欢' : '喜欢', run: () => like(s.id) }, { title: '加到歌单', items: Object.keys(d.lists).map((n) => ({ title: n, run: () => { if (!d.lists[n].includes(s.id)) d.lists[n].push(s.id); Desk.note('music.add', { song: s.name, list: n }); redraw() } })) }])); return el }))
      const s = song(); name.replaceChildren(h('b', {}, s.name), h('small', {}, s.by))
      start.textContent = d.playing ? '❚❚' : '▶'; start.setAttribute('aria-label', d.playing ? '暂停' : '播放')
      loop.classList.toggle('on', d.repeat !== '不循环'); loop.textContent = d.repeat === '单曲循环' ? '↻¹' : '↻'; loop.setAttribute('aria-label', `循环：${d.repeat}`); mix.classList.toggle('on', d.shuffle); vol.set(d.volume); bar.range(0, s.len); tell()
    }
    let last = performance.now()
    const beat = setInterval(() => { const now = performance.now(), dt = (now - last) / 1000; last = now; const d = app.data; if (!d.playing || bar.classList.contains('held')) return; d.t += dt; if (d.t >= song().len) { if (d.repeat === '单曲循环') d.t = 0; else step(1) } tell() }, 1000)
    win.onclose = () => clearInterval(beat)
    win.draw()
  }
})()
