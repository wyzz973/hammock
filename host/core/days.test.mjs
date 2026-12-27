import assert from 'node:assert/strict'
import { test } from 'node:test'
import { daysIn } from './days.mjs'

const AT = new Date(2026, 11, 23, 22, 40).getTime() // 星期三晚上

test('昨天明天后天：算好是几月几日、星期几；半夜说的也不会差一天', () => {
  assert.deepEqual(daysIn('后天上午开会', AT), ['后天是 12 月 25 日星期五'])
  assert.deepEqual(daysIn('大后天和明早都有事，昨天的删掉', AT), ['大后天是 12 月 26 日星期六', '明早是 12 月 24 日星期四', '昨天是 12 月 22 日星期二'])
  assert.deepEqual(daysIn('明天还是明天', new Date(2026, 11, 31, 23, 59).getTime()), ['明天是 2027 年 1 月 1 日星期五'])
})

test('星期几：带上“这、下、上”的照说的算，一周从星期一开始', () => {
  assert.deepEqual(daysIn('下周三，不对，下下个星期一', AT), ['下周三是 12 月 30 日星期三', '下下个星期一是 2027 年 1 月 4 日星期一'])
  assert.deepEqual(daysIn('这周二的会，上礼拜天的账', AT), ['这周二是 12 月 22 日星期二', '上礼拜天是 12 月 20 日星期日'])
  assert.deepEqual(daysIn('这周日', new Date(2026, 11, 27, 9).getTime()), ['这周日是 12 月 27 日星期日'])
})

test('光说星期几：还没到的就是这周的，已经过了的说不准，不写', () => {
  assert.deepEqual(daysIn('周五去取', AT), ['周五是 12 月 25 日星期五'])
  assert.deepEqual(daysIn('周二去取', AT), [])
})

test('下周、周末：写出从哪天到哪天', () => {
  assert.deepEqual(daysIn('下周的安排', AT), ['下周是 12 月 28 日星期一到 2027 年 1 月 3 日星期日'])
  assert.deepEqual(daysIn('周末去爬山', AT), ['周末是 12 月 26 日星期六和 12 月 27 日星期日'])
})

test('不是说哪一天的不管', () => {
  for (const said of ['每周三提醒我', '一周的菜谱', '周围有什么吃的', '星期几', '今天的会', '', null]) assert.deepEqual(daysIn(said, AT), [], String(said))
})
