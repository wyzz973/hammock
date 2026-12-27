import { test } from 'node:test'
import assert from 'node:assert/strict'
import { likeness, pickThing, pin, spans } from './match.mjs'

const word = (text, x, y, w = 60, h = 16, more = {}) => ({ text, bounds: [x, y, w, h], ocr: true, ...more })
const button = (label, x, y, w = 60, h = 24) => ({ id: label, role: 'AXButton', label, bounds: [x, y, w, h] })
const eye = { near: 48, snap: 14 }
const glyph = (x, y, w = 16, h = 16) => ({ bounds: [x, y, w, h] })
/** 这几个图形里，这一点附近有哪些。 */
const among = (...list) => async ([px, py], radius) => list.map((g) => ({ ...g, distance: Math.hypot(Math.max(g.bounds[0] - px, 0, px - g.bounds[0] - g.bounds[2]), Math.max(g.bounds[1] - py, 0, py - g.bounds[1] - g.bounds[3])) })).filter((g) => g.distance <= radius).sort((a, b) => a.distance - b.distance)
/** 看得准的那个：记下问过什么。 */
const careful = (point) => { const asked = []; return Object.assign(async (t) => { asked.push(t.name); return { point } }, { asked }) }

test('字有多像：一字不差、数换了写法、同音，都算就是它；一截的、认错一个字的打折', () => {
  assert.equal(likeness('导出为 PDF…', '导出为PDF'), 1)
  assert.equal(likeness('1 月 9 日 上午', '一月九号上午'), 0.95)
  assert.equal(likeness('登录', '登陆'), 0.9)
  assert.ok(likeness('保存副本', '保存') > 0.6 && likeness('保存副本', '保存') < 0.9)
  assert.ok(likeness('宜传海报', '宣传海报', { ocr: true }) > 0.5 && likeness('宜传海报', '宣传海报') === 0)
  assert.equal(likeness('保存', '删除'), 0)
  assert.equal(likeness('', '保存'), 0)
})

test('一截要按词对：英文单词、数都不从中间切开', () => {
  assert.equal(likeness('Profile', 'File'), 0)
  assert.equal(likeness('2026-12-25 14:00', '4:00'), 0)
  assert.ok(likeness('2026-12-25 14:00', '14:00') > 0)
  assert.ok(likeness('Buy now', 'Buy') > 0.5)
  assert.equal(likeness('一篇很长的文章，里面碰巧写着鸡蛋两个字，它可不叫鸡蛋', '鸡蛋'), 0)
})

test('整块屏上只有一处写着这几个字：就是它，位置写偏多远都不要紧', () => {
  const things = [word('账单', 900, 600), word('报表', 900, 640)]
  const got = pickThing({ name: '账单' }, things, [200, 100], { near: 48, all: true })
  assert.deepEqual([got.sure, got.thing.text], [true, '账单'])
  assert.equal(pickThing({ name: '账单' }, things, [200, 100], { near: 48 }).sure, false, '屏上的字没认全：别处可能还有一个')
  assert.equal(pickThing({ name: '账单' }, things, null, { near: 48, all: true }).sure, true)
})

test('有一字不差的，不看只沾点边的；控件和它上面的字是一样东西，不算两处', () => {
  const got = pickThing({ name: '保存' }, [word('保存副本', 100, 100), button('保存', 300, 100), word('保存', 315, 104, 30)], [110, 105], { near: 48, all: true })
  assert.deepEqual([got.sure, got.thing.role], [true, 'AXButton'])
})

test('同名的好几个：误差圈里只有一个的就是它；圈里有两个、圈里没有，都不敢定', () => {
  const things = [word('购买', 500, 100), word('购买', 500, 140), word('购买', 500, 400)]
  const at = (point) => pickThing({ name: '购买' }, things, point, { near: 48, all: true })
  assert.deepEqual([at([510, 395]).sure, at([510, 395]).thing.bounds[1]], [true, 400])
  assert.equal(at([520, 128]).sure, false)
  assert.equal(at([200, 700]).sure, false)
  assert.equal(at(null).sure, false)
})

test('同名的好几个、又没写位置：开着的菜单盖在最上面，先算它里面的；再是最前面那个窗口里的；还分不清就不猜', async () => {
  const row = { id: '6', role: 'AXRow', label: '家里的猫', bounds: [210, 317, 157, 29] }, item = { id: '9', role: 'AXMenuItem', label: '家里的猫', bounds: [900, 400, 160, 22] }
  const menu = pickThing({ name: '家里的猫' }, [row, item], null, { near: 48, all: true })
  assert.deepEqual([menu.sure, menu.thing], [true, item])
  const words = [word('下载', 100, 100), word('下载', 900, 500)]
  assert.deepEqual(pickThing({ name: '下载' }, words, null, { near: 48, all: true, front: [600, 300, 700, 500] }).thing.bounds[0], 900)
  assert.equal(pickThing({ name: '下载' }, words, null, { near: 48, all: true, front: [0, 0, 1500, 900] }).sure, false)
  assert.equal(await pin({ name: '下载' }, null, { things: words, all: true, eye }), null)
})

test('写了挨着谁的：同一行的，隔得再远也是；一张卡片里的，是紧跟在标题下面的那个', () => {
  const table = [word('草莓', 40, 100), word('樱桃', 40, 130), button('下架', 900, 96), button('下架', 900, 126)]
  const row = pickThing({ name: '下架', beside: '樱桃' }, table, [905, 105], { near: 48, all: true })
  assert.deepEqual([row.sure, row.thing.bounds[1]], [true, 126])
  const cards = [word('草莓', 40, 100), word('樱桃', 260, 100), button('购买', 40, 150), button('购买', 260, 150), word('西瓜', 40, 300), button('购买', 40, 350)]
  const card = pickThing({ name: '购买', beside: '樱桃' }, cards, null, { near: 48, all: true })
  assert.deepEqual([card.sure, card.thing.bounds.slice(0, 2)], [true, [260, 150]])
})

test('认成一行的几段各算一样', () => {
  const bar = word('任务  招聘', 560, 80, 70, 14, { words: [{ text: '任务', bounds: [560, 80, 24, 14] }, { text: '招聘', bounds: [606, 80, 24, 14] }] })
  const got = pickThing({ name: '招聘' }, [bar], [700, 90], { near: 48, all: true })
  assert.deepEqual([got.sure, got.thing.bounds], [true, [606, 80, 24, 14]])
})

test('名字只是一行字里的一截：瞄那一截，不瞄整行的正中间；一行里有两处的各算一处', () => {
  const [[x, , w]] = spans(word('周四下午三点彩排', 100, 50, 160, 20), '三点')
  assert.deepEqual([Math.round(x), Math.round(w)], [180, 40])
  assert.equal(spans(word('上午 9:00 到上午 11:00', 0, 0, 200, 20), '上午').length, 2)
  assert.deepEqual(spans(button('保存副本', 0, 0), '保存'), [], '控件不拆')
  assert.deepEqual(spans(word('Profile settings', 0, 0), 'file'), [])
  const got = pickThing({ name: '三点' }, [word('周四下午三点彩排', 100, 50, 160, 20)], null, { near: 48, all: true })
  assert.equal(Math.round(got.thing.bounds[0]), 180)
})

test('两行都有这几个字：挨着的那几个字就在其中一行里的，就是那一行的', () => {
  const lines = [word('周三下午三点评审', 100, 50, 160, 20), word('周四下午三点彩排', 100, 76, 160, 20)]
  const got = pickThing({ name: '三点', beside: '周四下午三点彩排' }, lines, [110, 55], { near: 48, all: true })
  assert.deepEqual([got.sure, got.thing.bounds.map(Math.round)], [true, [180, 76, 40, 20]])
})

test('说的是样子：不和屏幕上的字比，只和控件的名字比', () => {
  const things = [word('删除', 100, 100), button('删除', 400, 100, 20, 20)]
  assert.equal(pickThing({ name: '删除', look: true }, things, null, { near: 48, all: true }).thing.role, 'AXButton')
  assert.equal(pickThing({ name: '齿轮图标', look: true }, [word('齿轮图标的说明', 100, 100)], [100, 100], { near: 48, all: true }).thing, null)
})

test('名字对得上就不再问：点它的正中间', async () => {
  const spot = careful([1, 1])
  assert.deepEqual(await pin({ name: '账单' }, [100, 100], { things: [word('账单', 900, 600)], all: true, eye, spot }), { point: [930, 608], rect: [900, 600, 60, 16], thing: word('账单', 900, 600), by: 'name' })
  assert.deepEqual(spot.asked, [])
})

test('没有字的：请看得准的看一眼，落在图形上就点图形的正中间，落在同名的字上就点那几个字', async () => {
  const gear = await pin({ name: '齿轮图标', look: true }, [700, 40], { things: [], eye, shapes: among(glyph(800, 30)), spot: careful([806, 41]) })
  assert.deepEqual([gear.by, gear.point], ['spot', [808, 38]])
  const twins = [word('购买', 500, 100), word('购买', 500, 140)]
  const buy = await pin({ name: '购买' }, [520, 128], { things: twins, all: true, eye, spot: careful([531, 149]) })
  assert.deepEqual([buy.by, buy.rect], ['spot', [500, 140, 60, 16]])
  // 说的那一点附近什么也没有：就点那一点
  assert.deepEqual((await pin({ name: '红色的圆', look: true }, null, { things: [], eye, spot: careful([300, 200]) })).point, [300, 200])
})

test('看得准的说图里没有：不点；可屏幕上明明写着这几个字，就信写着的', async () => {
  assert.deepEqual(await pin({ name: '放大镜', look: true }, [10, 10], { things: [], eye, spot: careful(null) }), { missing: true })
  const got = await pin({ name: '购买' }, [520, 131], { things: [word('购买', 500, 100), word('购买', 500, 140)], all: true, eye, spot: careful(null) })
  assert.deepEqual([got.by, got.rect[1]], ['guess', 140])
})

test('没有看得准的可问、没问成：旁边正好只有一个图形就是它；好几个取最近的；一个没有照写的位置', async () => {
  const one = among(glyph(100, 100)), two = among(glyph(100, 100), glyph(122, 100))
  assert.deepEqual([(await pin({ name: '星星', look: true }, [96, 104], { things: [], eye, shapes: one })).by, (await pin({ name: '星星', look: true }, [96, 104], { things: [], eye, shapes: one })).point], ['shape', [108, 108]])
  assert.equal((await pin({ name: '星星', look: true }, [119, 104], { things: [], eye, shapes: two, spot: async () => null })).by, 'guess')
  assert.deepEqual(await pin({ name: '星星', look: true }, [500, 500], { things: [], eye, shapes: one }), { point: [500, 500], rect: null, thing: null, by: 'guess' })
  assert.equal(await pin({ name: '星星', look: true }, null, { things: [], eye }), null)
})

test('写位置的模型本来就看得准：照它写的，贴到旁边的图形上，不再问', async () => {
  const spot = careful([1, 1])
  const got = await pin({ name: '星星', look: true }, [106, 109], { things: [], eye: { ...eye, precise: true }, shapes: among(glyph(100, 100)), spot })
  assert.deepEqual([got.by, got.point, spot.asked], ['place', [108, 108], []])
})

test('只写了位置、没说是什么：照写的', async () => {
  assert.deepEqual(await pin({}, [5, 6], { things: [], eye }), { point: [5, 6], rect: null, thing: null, by: 'place' })
})

test('按过没反应的地方不再按：同名的换另一个，没有另一个就请看得准的看，看来看去还是那儿就说不行', async () => {
  const label = word('下载', 100, 100), link = word('下载', 500, 400), here = [{ point: [130, 108], times: 1 }], ask = (more) => pin({ name: '下载' }, [130, 108], { all: true, eye, not: here, ...more })
  assert.deepEqual((await ask({ things: [label, link] })).rect, [500, 400, 60, 16], '写着的位置是那儿也不按，换另一个')
  const other = careful([330, 220])
  assert.deepEqual((await ask({ things: [label], spot: other })).point, [330, 220])
  assert.deepEqual(await ask({ things: [label], spot: careful([131, 107]) }), { dead: true })
  assert.deepEqual(await ask({ things: [label], spot: careful(null) }), { dead: true }, '字明明在那儿，只是按了没用：不能说没找着')
  // 图形也一样：旁边那个才是
  assert.deepEqual((await pin({ name: '星星', look: true }, [108, 108], { things: [], eye, shapes: among(glyph(100, 100), glyph(122, 100)), not: [{ point: [108, 108], times: 1 }] })).point, [130, 108])
  assert.deepEqual(await pin({ name: '星星', look: true }, [108, 108], { things: [], eye: { ...eye, precise: true }, not: [{ point: [108, 108], times: 1 }] }), { dead: true })
})

test('真的控件按了没反应，让它再按一次：应用正忙的时候头一下会丢。两次都没有，就不按了', async () => {
  const save = { role: 'AXButton', label: '保存', bounds: [100, 100, 60, 20] }, ask = (times) => pin({ name: '保存' }, null, { things: [save], all: true, eye, spot: careful(null), not: [{ point: [130, 110], times }] })
  assert.equal((await ask(1)).by, 'name')
  assert.deepEqual(await ask(2), { dead: true })
})

test('只写了位置：紧挨着一个小图形的，点它的正中间；大的、旁边没有的，照写的', async () => {
  const shapes = among(glyph(100, 100), { bounds: [300, 300, 200, 30] })
  const at = async (point) => { const { point: p, by } = await pin({}, point, { things: [], eye, shapes }); return [p, by] }
  assert.deepEqual(await at([112, 103]), [[108, 108], 'place'])
  assert.deepEqual(await at([120, 108]), [[108, 108], 'place'], '差四个点')
  assert.deepEqual(await at([126, 108]), [[126, 108], 'place'], '差十个点：不是它')
  assert.deepEqual(await at([420, 310]), [[420, 310], 'place'], '一条长长的滑轨：点在哪儿有讲究')
})

test('写的位置正好落在刚变了样的一小处：就是它，不用再问；说了挨着谁的、变了一大片的，还是要问', async () => {
  const spot = careful([500, 500]), shapes = among(glyph(100, 100), glyph(124, 100)), ask = (target, fresh) => pin({ look: true, ...target }, [105, 111], { things: [], eye, shapes, spot, fresh })
  const got = await ask({ name: '亮着的灯' }, [[92, 92, 32, 32]])
  assert.deepEqual([got.by, got.point, spot.asked.length], ['fresh', [108, 108], 0])
  assert.equal((await ask({ name: '亮着的灯', beside: '客厅' }, [[92, 92, 32, 32]])).by, 'spot')
  assert.equal((await ask({ name: '亮着的灯' }, [[0, 0, 600, 400]])).by, 'spot')
  assert.equal((await ask({ name: '亮着的灯' }, [[400, 92, 32, 32]])).by, 'spot', '变的是别处')
})
