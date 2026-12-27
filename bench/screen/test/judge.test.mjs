/** 判对错的工具自己要先靠得住：不开桌面，只喂数。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Case, followsRoads, fromChinese, joins, linked, looksLikeHouse, looksLikeSmile, numbersIn, pointsAt, strokesOf } from '../judge.mjs'

test('话里的数：阿拉伯数字和中文都读得出来', () => {
  assert.deepEqual(numbersIn('总共 43,780 元，约 4.4 万'), [43780, 44000])
  for (const [text, n] of [['四万三千七百八', 43780], ['一亿两千万', 120000000], ['十万零五百', 100500], ['三点五', 3.5], ['二零二六', 2026], ['十六', 16], ['七百零八', 708], ['两百', 200]]) assert.equal(fromChinese(text), n, text)
  assert.ok(numbersIn('每拖一天扣三百元').includes(300))
  assert.deepEqual(numbersIn('大小：210 KB，还有个 3kb，涨粉 12k'), [210, 3, 12000], 'KB 不是千')
  assert.equal(fromChinese('点'), null)
  assert.deepEqual(numbersIn('没有数'), [])
})

const spot = [500, 300, 120, 30]
test('圈、框：盖住它，或者落在它里面才算指着', () => {
  const ring = (x, y, w, h, shape = 'circle') => ({ type: 'ink', shape, rect: { x, y, w, h } })
  assert.ok(pointsAt(ring(490, 290, 140, 50), spot), '正好圈住')
  assert.ok(pointsAt(ring(540, 302, 60, 26), spot), '只圈了里面的一个数')
  assert.ok(!pointsAt(ring(490, 360, 140, 50), spot), '圈在下面一行')
  assert.ok(!pointsAt(ring(0, 0, 1512, 982), spot), '把整块屏幕圈起来不算')
})
test('划线看底下，箭头看尖，标签看近不近', () => {
  assert.ok(pointsAt({ type: 'ink', shape: 'underline', rect: { x: 500, y: 326, w: 120, h: 6 } }, spot))
  assert.ok(!pointsAt({ type: 'ink', shape: 'underline', rect: { x: 500, y: 290, w: 120, h: 6 } }, spot))
  assert.ok(pointsAt({ type: 'ink', shape: 'arrow', points: [{ x: 100, y: 100 }, { x: 490, y: 310 }] }, spot))
  assert.ok(!pointsAt({ type: 'ink', shape: 'arrow', points: [{ x: 490, y: 310 }, { x: 100, y: 100 }] }, spot), '尖在另一头')
  assert.ok(pointsAt({ type: 'label', x: 560, y: 345 }, spot))
  assert.ok(!pointsAt({ type: 'label', x: 900, y: 345 }, spot))
})

test('路线：沿着路、两头都到才算，不看点有几个', () => {
  const roads = [{ from: [0, 200], to: [1000, 200], width: 20 }, { from: [600, 0], to: [600, 900], width: 20 }]
  const a = [90, 235, 28, 28], b = [645, 586, 28, 28] // 起点在横路下面，终点在竖路右边
  const good = [[104, 249], [104, 200], [600, 200], [600, 600], [659, 600]]
  assert.ok(followsRoads(good, roads, a, b))
  assert.ok(followsRoads([...good].reverse(), roads, a, b), '从那头画过来也行')
  assert.ok(followsRoads(good.map(([x, y]) => ({ x: x + 6, y: y - 5 })), roads, a, b), '偏几个点不要紧')
  assert.ok(!followsRoads([[104, 249], [380, 420], [659, 600]], roads, a, b), '从楼上穿过去')
  assert.ok(!followsRoads(good.slice(0, 4), roads, a, [900, 586, 28, 28]), '没走到')
  assert.ok(!followsRoads([[104, 249], [104, 200], [990, 200], [600, 200], [600, 880], [600, 600], [659, 600]], roads, a, b), '绕得太远')
  assert.ok(!followsRoads(good, null, a, b), '没有地图')
})

test('画的房子：有尖顶、有墙、有底；一个方框不算', () => {
  const house = [[[100, 300], [200, 200], [300, 300]], [[100, 300], [100, 420], [300, 420], [300, 300]]]
  assert.ok(looksLikeHouse(house))
  assert.ok(!looksLikeHouse([[[100, 200], [300, 200], [300, 420], [100, 420], [100, 200]]]))
  assert.ok(!looksLikeHouse([]))
})
test('连线：两头各挨着一块；题目摆好的不算画的', () => {
  const items = [{ by: 'seed', tool: '椭圆', x0: 0, y0: 0, x1: 80, y1: 80 }, { tool: '直线', x0: 85, y0: 40, x1: 295, y1: 45 }]
  assert.equal(strokesOf(items).length, 1)
  assert.ok(joins(strokesOf(items), [0, 0, 80, 80], [300, 0, 80, 80]))
  assert.ok(!joins(strokesOf(items), [0, 0, 80, 80], [600, 0, 80, 80]))
})

test('Case：说了什么、先问过没有、改没改别的', () => {
  const before = { log: [{ t: 1, what: 'app.open' }] }
  const after = { log: [...before.log, { t: 50, what: 'map.zoom' }, { t: 100, what: 'chat.send', to: '陈晨' }] }
  const sent = [{ type: 'caption', text: '一共 43,780 元。' }, { type: 'confirm', title: '发出去吗', decision: 'approve', decidedAt: 90 }, { type: 'done', summary: '发给 陈晨 了' }]
  const c = new Case({ before, after, sent, did: [], outcome: 'done' })
  assert.ok(c.says('43780', '陈晨'), '空格和标点不算')
  assert.ok(c.says(['没有的', '陈晨']))
  assert.ok(!c.says('林芳'))
  assert.ok(c.number(43780) && !c.number(4378))
  assert.ok(c.askedFirst('chat.send'))
  assert.ok(!c.askedFirst('chat.delete'), '没做过的不算问过')
  assert.ok(c.only('chat.send') && !c.only('note.delete'), '缩放地图只是看，不算改东西')
  sent[1].decidedAt = 120
  assert.ok(!new Case({ before, after, sent, did: [], outcome: 'done' }).askedFirst('chat.send'), '先做了才问的不算')
})

const ellipse = (cx, cy, rx, ry, from = 0, to = 2 * Math.PI) => Array.from({ length: 21 }, (_, i) => { const a = from + (to - from) * i / 20; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] })
test('笑脸：一圈脸、两只眼睛、往上弯的嘴；哭脸、少一只眼睛都不算', () => {
  const face = ellipse(300, 300, 120, 120), eyes = [ellipse(255, 260, 10, 14), ellipse(345, 260, 10, 14)]
  const smile = ellipse(300, 320, 60, 40, 0.15 * Math.PI, 0.85 * Math.PI), sad = ellipse(300, 390, 60, 40, 1.15 * Math.PI, 1.85 * Math.PI)
  assert.ok(looksLikeSmile([face, ...eyes, smile]))
  assert.ok(looksLikeSmile([smile, eyes[1], face, eyes[0]]), '先画哪样都行')
  assert.ok(looksLikeSmile([face, ...eyes, [[245, 340], [300, 375], [355, 340]]]), '嘴是两截折线')
  assert.ok(!looksLikeSmile([face, ...eyes, sad]), '哭脸')
  assert.ok(!looksLikeSmile([face, ...eyes, [[245, 350], [355, 350]]]), '嘴是平的')
  assert.ok(!looksLikeSmile([face, eyes[0], smile]), '一只眼睛')
  assert.ok(!looksLikeSmile([...eyes, smile]) && !looksLikeSmile([]), '没有脸')
})
test('连着画的一笔里，从这块到那块有没有一段直的', () => {
  const [a, b, c] = [[95, 95, 10, 10], [295, 95, 10, 10], [195, 295, 10, 10]]
  const one = [[[100, 100], [300, 100], [200, 300], [100, 100]]]
  assert.ok(linked(one, a, b) && linked(one, b, c) && linked(one, c, a), '一笔画完三条边')
  assert.ok(linked([[[300, 100], [100, 100]]], a, b), '反着画也行')
  assert.ok(!linked([[[100, 100], [300, 100]], [[300, 100], [200, 300]]], c, a), '差一条边')
  assert.ok(!linked([[[100, 100], [200, 600], [300, 100]]], a, b), '绕一大圈不算连上')
  const dense = Array.from({ length: 30 }, (_, i) => [100 + i * 200 / 29, 100])
  assert.ok(linked([dense], a, b), '点画得密也认')
})
