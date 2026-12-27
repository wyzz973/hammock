/** 假桌面上的东西像不像真 macOS：滑块、菜单、日期框、媒体键、访达的快捷键。驱动协议本身见 protocol.test.mjs。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pointsAt } from '../judge.mjs'
import { called, click, controls, desks, middle, pause, press, type, until } from '../testing.mjs'

const desk = desks()

// ───────────── frontElements、elementAt

test('滑块带上下限，值是数', async (t) => {
  const native = await desk(t, [['settings', { pane: 'sound' }]], { sys: { volume: 45 } })
  const slider = await called(native, '输出音量', 'AXSlider')
  assert.deepEqual([slider.min, slider.max, slider.value], [0, 100, '45'])
  const [x, y, w, h] = slider.bounds
  const { element } = await native.request('elementAt', { x: x + w / 2, y: y + h / 2 })
  assert.deepEqual([element.role, element.min, element.max], ['AXSlider', 0, 100])
  assert.ok(!('min' in (await called(native, '提示音', 'AXPopUpButton'))), '不是滑块的不带')
})

test('音乐的进度条按秒走，控制中心两条也带上下限', async (t) => {
  const native = await desk(t, ['music'])
  const bar = await called(native, '播放进度', 'AXSlider'), vol = await called(native, '音量', 'AXSlider')
  assert.equal(bar.min, 0)
  assert.equal(bar.max, await native.desk.evaluate(() => { const d = Desk.appBy('music').data; return d.songs.find((s) => s.id === d.now).len }))
  assert.deepEqual([vol.min, vol.max], [0, 100])
  await native.desk.evaluate(() => Desk.controlCenter())
  await pause(80)
  const both = (await controls(native)).filter((e) => e.role === 'AXSlider' && ['亮度', '音量'].includes(e.label) && e.bounds[1] < 500)
  assert.deepEqual(both.map((e) => [e.label, e.min, e.max]), [['亮度', 0, 100], ['音量', 0, 100]])
})

test('画一笔：写了按住多久、拐角停多久的，照着停，拐角一个不漏；没写的不多花时间', async (t) => {
  const native = await desk(t, ['paint'])
  const at = await native.desk.evaluate(() => { const r = document.querySelector('.pt-sheet').getBoundingClientRect(); return [r.left, r.top, r.width / document.querySelector('.pt-sheet').width] })
  const path = [[300, 200], [360, 300], [240, 300], [240, 200]], on = path.map(([x, y]) => [at[0] + x * at[2], at[1] + y * at[2]])
  const stroke = async (more) => { const t0 = performance.now(); await native.request('screenInput', { do: 'drag', path: on, durationMs: 100, ...more }); return performance.now() - t0 }
  const plain = await stroke({}), pen = await stroke({ holdMs: 225, cornerMs: 100 })
  assert.ok(pen - plain > 450 && pen - plain < 900, `多花了 ${Math.round(pen - plain)} 毫秒：按住 200、两个拐角 200、收笔前 85`)
  const strokes = await native.desk.evaluate(() => Desk.appBy('paint').data.items.map((i) => i.pts))
  assert.equal(strokes.length, 2)
  for (const pts of strokes) for (const [x, y] of path) assert.ok(pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 3), `少了 ${x},${y}`)
})

// ───────────── openForward

test('常见搜索引擎的网址都换成“寻一寻”', async (t) => {
  const native = await desk(t)
  for (const [url, want] of [
    [`https://www.bing.com/search?q=${encodeURIComponent('柠檬树 怎么种')}`, '柠檬树 怎么种'], [`https://cn.bing.com/search?q=${encodeURIComponent('雨燕')}`, '雨燕'],
    ['https://www.google.com/search?q=bread', 'bread'], [`https://www.baidu.com/s?wd=${encodeURIComponent('挂钟')}`, '挂钟'], ['https://www.baidu.com/', null],
  ]) {
    await native.request('openForward', { url })
    const s = await until(native, (s) => s.apps.browser.tabs.some((x) => x.active && !x.loading && x.url !== 'about:start' && new URL(x.url).searchParams.get('q') === want))
    const now = s.apps.browser.tabs.find((x) => x.active)
    assert.equal(new URL(now.url).host, 'find.example', url)
    assert.equal(new URL(now.url).searchParams.get('q'), want, url)
  }
})

test('地址栏里打搜索引擎的网址，一样换掉', async (t) => {
  const native = await desk(t, ['browser'])
  await native.request('screenInput', { do: 'key', key: 'l', modifiers: ['command'] })
  await native.request('screenInput', { do: 'type', text: 'www.baidu.com/s?wd=bread\n' })
  const s = await until(native, (s) => s.sites.find.asked.includes('bread'))
  assert.match(s.apps.browser.url, /^https:\/\/find\.example\/\?q=bread$/)
})

// ───────────── 媒体键

test('音量键、亮度键走一格；静音键是开关', async (t) => {
  const native = await desk(t, [], { sys: { volume: 45, brightness: 70 } })
  const press = (key) => native.request('screenInput', { do: 'key', key })
  const sys = async () => { const { volume, muted, brightness } = (await native.desk.state()).sys; return { volume, muted, brightness } }
  await press('mute')
  assert.deepEqual(await sys(), { volume: 45, muted: true, brightness: 70 })
  await press('volumeup')
  assert.deepEqual(await sys(), { volume: 51, muted: false, brightness: 70 })
  await press('volumedown'); await press('volumedown'); await press('brightnessdown')
  assert.deepEqual(await sys(), { volume: 39, muted: false, brightness: 64 })
  await press('brightnessup')
  assert.equal((await sys()).brightness, 70)
})

test('播放键管着正在放的那个；没有在放的，什么也不做', async (t) => {
  const native = await desk(t)
  const press = async (key) => { await native.request('screenInput', { do: 'key', key }); await pause(30); const { playing, song } = (await native.desk.state()).apps.music; return { playing, song } }
  const at = (await native.desk.state()).apps.music
  assert.deepEqual(await press('playpause'), { playing: at.playing, song: at.song }, '音乐没开着')
  await native.desk.open('music')
  assert.equal((await press('playpause')).playing, true)
  assert.notEqual((await press('next')).song, at.song)
  assert.equal((await press('previous')).song, at.song)
  assert.equal((await press('playpause')).playing, false)
  await native.desk.evaluate(() => { Desk.siteBy('video').data.ad = 0 })
  await native.desk.open('browser', { url: 'https://video.example/watch/rail' })
  await until(native, (s) => s.sites.video.playing !== false && s.apps.browser.tabs.some((x) => !x.loading))
  await pause(200)
  const before = await native.desk.evaluate(() => Desk.media.get('video').playing())
  assert.equal((await press('playpause')).playing, false, '管的是网页里的视频，音乐不动')
  assert.equal(await native.desk.evaluate(() => Desk.media.get('video').playing()), !before)
})

// ───────────── 应用里容易和真 macOS 不一样的几处

test('日历的日期框：离开就生效，点“完成”、点别处也生效；看不懂的不改', async (t) => {
  const native = await desk(t, ['calendar'])
  const day = async () => (await native.desk.state()).apps.calendar.events.find((e) => e.title === '牙医').start.slice(0, 10)
  const card = async () => { const e = (await controls(native)).find((x) => x.label.startsWith('牙医')); const [x, y, w, h] = e.bounds; await native.request('screenInput', { do: 'click', x: x + w / 2, y: y + h / 2, count: 2 }); await pause(80) }
  const fill = async (text) => { await click(native, '日期'); await press(native, 'a', ['command']); await type(native, text) }
  assert.equal(await day(), '2026-12-22')
  await card(); await fill('2026-12-24'); await click(native, '完成')
  assert.equal(await day(), '2026-12-24', '点完成')
  await card(); await fill('12月25日'); await click(native, '备注')
  assert.equal(await day(), '2026-12-25', '点到别的框里')
  await fill('2026/12/23'); await press(native, 'enter')
  assert.equal(await day(), '2026-12-23', '按回车')
  await fill('后天'); await click(native, '备注')
  assert.equal(await day(), '2026-12-23')
  assert.equal((await called(native, '日期')).value, '2026-12-23', '看不懂的退回原来的')
  await fill('2026-12-27'); await native.request('screenInput', { do: 'click', x: 700, y: 700 }); await pause(80)
  assert.equal(await day(), '2026-12-27', '点到卡片外面的格子上')
  await card(); await fill('2026-12-22'); await native.request('screenInput', { do: 'click', x: 90, y: 860 }); await pause(80)
  assert.equal(await day(), '2026-12-22', '点到桌面上')
})

test('日历：点一下是选中，按 delete 就删了，⌘Z 找回来；没选中的、正在改字的不删', async (t) => {
  const native = await desk(t, ['calendar'])
  const titles = async () => (await native.desk.state()).apps.calendar.events.map((e) => e.title)
  const label = (await controls(native)).find((e) => e.label?.startsWith('跑步')).label
  await press(native, 'delete')
  assert.equal((await titles()).length, 7, '什么都没选中')
  await click(native, label)
  assert.deepEqual((await controls(native)).filter((e) => e.selected && e.role === 'AXButton').map((e) => e.label), [label])
  await press(native, 'delete')
  assert.ok(!(await until(native, (s) => s.apps.calendar.events.length === 6)).apps.calendar.events.some((e) => e.title === '跑步'))
  assert.equal((await native.desk.state()).log.filter((e) => e.what === 'event.delete').length, 1)
  await press(native, 'z', ['command'])
  assert.ok((await until(native, (s) => s.apps.calendar.events.length === 7)).apps.calendar.events.some((e) => e.title === '跑步'))
  await click(native, label, { count: 2 }); await pause(120)
  await click(native, '标题'); await press(native, 'delete')
  assert.equal((await titles()).length, 7, '在改标题，删的是字')
})

test('系统设置：搜得到藏在每一页里的那一项，点它就到那一页', async (t) => {
  const native = await desk(t, [['settings', { pane: 'wifi' }]])
  await click(native, '搜索'); await type(native, '自然滚动'); await pause(80)
  const rows = (await controls(native)).filter((e) => e.role === 'AXRow').map((e) => e.label)
  assert.deepEqual(rows, ['自然滚动'])
  await click(native, '自然滚动', { role: 'AXRow' })
  assert.equal((await native.desk.state()).apps.settings.pane, 'mouse')
  assert.ok(await called(native, '自然滚动', 'AXCheckBox') ?? await called(native, '自然滚动', 'AXSwitch'), '那一页打开了')
})

test('访达：拷贝以后按 ⌥⌘V 是移过去，⌘V 是再来一份', async (t) => {
  const native = await desk(t, [['finder', { path: '下载' }]])
  const files = async () => (await native.desk.state()).apps.finder.files
  await click(native, '发票_11月.pdf'); await press(native, 'c', ['command'])
  await click(native, '文稿', { role: 'AXRow' }); await press(native, 'v', ['command', 'option'])
  await pause(60)
  assert.ok((await files()).includes('文稿/发票_11月.pdf'))
  assert.ok(!(await files()).includes('下载/发票_11月.pdf'), '原来的没了')
  await click(native, '简历.docx'); await press(native, 'c', ['command'])
  await click(native, '图片', { role: 'AXRow' }); await press(native, 'v', ['command'])
  await pause(60)
  assert.ok((await files()).includes('图片/简历.docx') && (await files()).includes('文稿/简历.docx'), '两份')
})

test('圈一行里的标题、金额、整行，都算指着这一行；圈到隔壁不算', async (t) => {
  const native = await desk(t, [['preview', { file: '发票_12月.pdf' }]])
  const { spots, words } = await native.desk.evaluate(() => ({ spots: AX.spots('价税合计'), words: ['价税合计', '¥ 2,669.93', '1,860.00'].map((w) => AX.locate(w).rects[0]) }))
  const ring = ([x, y, w, h]) => ({ type: 'ink', shape: 'circle', rect: { x: x - 8, y: y - 6, w: w + 16, h: h + 12 } })
  const hit = (rect) => spots.some((s) => pointsAt(ring(rect), s))
  assert.ok(words.every(Boolean), JSON.stringify(words))
  assert.ok(hit(spots[0]), '整行'); assert.ok(hit(words[0]), '标题'); assert.ok(hit(words[1]), '金额')
  assert.ok(!hit(words[2]), '上面的明细')
  const row = await native.desk.evaluate(() => AX.spots('没有这个名字'))
  assert.deepEqual(row, [])
})

test('地图上圈地点底下的名字，也算指着这个地点；圈别的地点的名字不算', async (t) => {
  const native = await desk(t, [['browser', { url: 'https://map.example/' }]])
  await pause(600)
  const [mine, other] = await native.desk.evaluate((names) => names.map((n) => AX.locate(n).rects[0]), ['旧时书店', '角落咖啡'])
  const spots = await native.desk.evaluate((n) => AX.spots(n), '地点：旧时书店')
  const ring = ([x, y, w, h]) => ({ type: 'ink', shape: 'circle', rect: { x: x - 10, y: y - 6, w: w + 20, h: h + 12 } })
  assert.ok(spots.some((s) => pointsAt(ring(spots[0]), s)), '圈图标')
  assert.ok(spots.some((s) => pointsAt(ring(mine), s)), '圈名字')
  assert.ok(!spots.some((s) => pointsAt(ring(other), s)), '圈的是隔壁')
})

test('下拉框：现在这一项对着按钮弹出来；一屏放不下的用滚轮滚', async (t) => {
  const native = await desk(t, ['calendar'])
  const item = (await controls(native)).find((x) => x.label.startsWith('看展')), [x, y, w, h] = item.bounds
  await native.request('screenInput', { do: 'click', x: x + w / 2, y: y + h / 2, count: 2 }); await pause(80)
  const button = (await called(native, '结束时间')).bounds
  await click(native, '结束时间')
  const menu = async () => (await controls(native)).filter((e) => /^AXMenu/.test(e.role) && /^\d\d:\d\d$/.test(e.label))
  const now = (await menu()).find((e) => e.label === '17:00')
  assert.ok(Math.abs(now.bounds[1] + now.bounds[3] / 2 - button[1] - button[3] / 2) <= 3, `现在的 17:00 压在按钮上：${now.bounds} ${button}`)
  const frame = await native.desk.evaluate(() => { const r = document.querySelector('.menu').getBoundingClientRect(); return [r.top, r.bottom] })
  assert.ok(frame[0] >= 0 && frame[1] <= 982, `不出屏幕：${frame}`)
  assert.ok(!(await menu()).some((e) => e.label === '22:45'), '最底下那项露不出来')
  await native.request('screenInput', { do: 'scroll', x: now.bounds[0] + 20, y: now.bounds[1] + 5, dx: 0, dy: 700 }); await pause(200)
  assert.ok((await menu()).some((e) => e.label === '22:45'), '滚下去就有了')
  await click(native, '19:30')
  const end = (s) => s.apps.calendar.events.find((e) => e.title === '看展').end
  assert.equal(end(await until(native, (s) => end(s) !== '2026-12-26 17:00')), '2026-12-26 19:30') // 点了菜单要过一会儿才算数，慢的机器上更久
})

test('对话框里的输入框：⌘A 全选、打字换掉；别的 ⌘ 组合键照旧不管用', async (t) => {
  const native = await desk(t, [['textedit', { text: '一行字' }]])
  await press(native, 's', ['command']); await pause(80)
  await click(native, '名称'); await press(native, 'a', ['command']); await type(native, '新名字')
  await press(native, 'n', ['command']); await pause(60)
  assert.equal((await native.desk.state()).windows.length, 1, '对话框开着，⌘N 不管用')
  await click(native, '存储')
  const s = await until(native, (x) => x.apps.finder.files.includes('文稿/新名字.txt'))
  assert.ok(s.apps.finder.files.includes('文稿/新名字.txt'), s.apps.finder.files.filter((f) => f.startsWith('文稿/')).join())
})

test('通知上的按钮，判题找得到', async (t) => {
  const native = await desk(t)
  await native.desk.evaluate(() => { Desk.notify({ title: '有人找你', body: '接不接', ms: 0, actions: [{ title: '接听' }] }) }); await pause(400)
  const [[x, y, w, h]] = await native.desk.evaluate(() => AX.spots('接听'))
  assert.ok(x > 1000 && y < 200 && w > 20 && h > 10, `${[x, y, w, h]}`)
})

/** 点一下菜单栏上的一项。菜单栏不在控件清单里，位置问桌面要。 */
const openMenu = async (native, title) => {
  const [[x, y, w, h]] = await native.desk.evaluate((t) => AX.spots(t), title)
  await native.request('screenInput', { do: 'click', ...middle([x, y, w, h]) }); await pause(80)
}
const buttons = async (native) => (await controls(native)).filter((e) => /^AX(Button|MenuItem)$/.test(e.role)).map((e) => e.label)

test('窗口左上角三个按钮带着“窗口”两个字：清单里没有光叫“关闭”的；菜单里还是“最小化”“缩放”', async (t) => {
  const native = await desk(t, [['browser', { url: 'https://read.example/' }]])
  const names = await buttons(native)
  assert.deepEqual(names.filter((n) => /关闭|最小化|缩放/.test(n)), ['关闭窗口', '最小化窗口', '缩放窗口'])
  await openMenu(native, '窗口')
  const menu = await buttons(native)
  assert.ok(menu.includes('最小化') && menu.includes('缩放'), menu.join())
  await press(native, 'escape'); await pause(80)
  await click(native, '关闭窗口')
  assert.equal((await native.desk.state()).windows.length, 0)
})

test('先选中文件，再开“文件”菜单：“重新命名”能点；什么都没选的时候是灰的', async (t) => {
  const native = await desk(t, [['finder', { path: '文稿' }]])
  const rename = async () => (await controls(native)).find((e) => e.role === 'AXMenuItem' && e.label === '重新命名')
  await openMenu(native, '文件')
  assert.equal((await rename()).enabled, false)
  await press(native, 'escape'); await pause(80)
  const file = (await native.desk.state()).apps.finder.files.find((f) => /^文稿\/[^/]+\.\w+$/.test(f)).split('/')[1]
  await click(native, file); await pause(80)
  await openMenu(native, '文件')
  assert.equal((await rename()).enabled, true)
})

test('浏览器的窗口都关了，从“历史记录”“书签”里点一项，新开一个窗口打开它', async (t) => {
  for (const [title, item, host] of [['历史记录', '慢读', 'read.example'], ['书签', '物集市', 'shop.example']]) {
    const native = await desk(t, [['browser', { url: 'https://read.example/' }]])
    await until(native, (s) => s.apps.browser.history.length > 0)
    await click(native, '关闭窗口')
    assert.equal((await native.desk.state()).windows.length, 0)
    await openMenu(native, title)
    await openMenu(native, item)
    const s = await until(native, (x) => x.apps.browser.tabs.some((y) => y.active && !y.loading && y.url.includes(host)))
    assert.deepEqual([s.windows.length, s.apps.browser.tabs.map((x) => new URL(x.url).host)], [1, [host]], title)
    assert.deepEqual(native.page.errors, [])
  }
})
