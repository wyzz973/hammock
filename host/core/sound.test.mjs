import assert from 'node:assert/strict'
import { test } from 'node:test'
import { retells, sameSound, soundTail, sounds } from './sound.mjs'

const line = (t) => sounds(t).map((x) => x.s).join(' ')

test('一个汉字一项，一个数、一个英文词也各是一项；下标是原文的', () => {
  assert.equal(line('把冯洋的金额改成一百二十八点五，最后点导出。'), '把 冯 洋 的 金 额 改 成 128.5 最 后 点 导 出')
  assert.equal(line('点一百二十八点五'), '点 128.5')
  assert.equal(line('1,280 块'), '1280 块')
  const t = '改成 128.5，好'
  assert.deepEqual(sounds(t).map((x) => t.slice(x.from, x.to)), ['改', '成', '128.5', '好'])
})

test('读音一样就算一样：同音字、数字的两种写法、标点、大小写', () => {
  for (const [a, b] of [
    ['点下一页。', '点下一也'], ['切到待审批', '切到带审批'], ['点导出', '点倒出'], ['勾选冯洋', '勾选冯阳'],
    ['改成一百二十八点五', '改成128.5'], ['第三页', '第 3 页'], ['下一页', '下以页'], ['两封', '二封'], ['Q4 评审', 'q 四评审'], ['十分', '10 分'], ['回复陈静', '回复陈进'], ['调成静音', '掉成静音'],
  ]) assert.equal(sameSound(a, b), true, `${a} / ${b}`)
  for (const [a, b] of [['点通过', '点驳回'], ['改成 128.5', '改成 1285'], ['下一页', '上一页'], ['勾选郭明', '勾选郭明和冯洋'], ['第三页', '第四页'], ['回复陈静', '回复张静']]) assert.equal(sameSound(a, b), false, `${a} / ${b}`)
})

test('快的那份多听到了什么：两边字不同、差一两个字也接得上', () => {
  assert.equal(soundTail('把状态筛选切到待审批，', '把状态筛选切到带审批，勾选赵桂英和郭明，'), '勾选赵桂英和郭明，')
  assert.equal(soundTail('把状态筛选切到待审批，', '嗯把状态筛选切到带审批勾选赵桂英'), '勾选赵桂英')
  assert.equal(soundTail('把冯洋的金额改成一百二十八点五，', '把冯阳金额改成128.5，最后点倒出，'), '最后点倒出，')
  assert.equal(soundTail('', '点下一也，'), '点下一也，')
  assert.equal(soundTail('点下一页，', '点下一也'), '')
  assert.equal(soundTail('把状态筛选切到待审批，勾选赵桂英，', '把状态筛选'), '', '慢的那份反而在前面：没有多的')
})

test('两份对不上：返回 null，不硬接', () => {
  assert.equal(soundTail('把状态筛选切到待审批，', '今天天气怎么样我们出去走走吧好不好'), null)
  assert.equal(soundTail('回复晨晨，', '打开设置里面的网络'), null)
})

test('把同一件事又说了一遍：换了写法、补了前情都算；换了人、换了数不算', () => {
  for (const [request, text] of [
    ['把状态筛选切到待审批。', '把状态筛选切到待审批。'],
    ['在刚才切到「待审批」的列表里，勾选赵桂英这一条。', '勾选赵桂英。'],
    ['把状态筛选切换到待审批，勾选赵桂英和郭明，点击批量通过，把冯洋的金额改成128.5，最后点击导出', '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成一百二十八点五，最后点导出。'],
    ['点击导出', '那个，帮我点一下导出吧。'],
    ['Click Export now', 'click export'],
  ]) assert.equal(retells(request, text), true, `${request} / ${text}`)
  for (const [request, text] of [
    ['勾选赵桂芳', '勾选赵桂英。'],
    ['把赵桂英的金额改成99', '把冯洋的金额改成九十九。'],
    ['把冯洋的金额改成98', '把冯洋的金额改成九。'],
    ['点批量驳回', '点批量通过'],
    ['取消勾选赵桂英', '勾选赵桂英。'],
    ['把状态筛选切到待审批，再翻到第三页', '把状态筛选切到待审批，再翻到第二页'],
    ['勾选郭明', '勾选赵桂英和郭明，再点导出'],
    ['点导出', ''], ['', '点导出'], ['点导出', '嗯。'],
  ]) assert.equal(retells(request, text), false, `${request} / ${text}`)
})
