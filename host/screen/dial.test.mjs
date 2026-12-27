import test from 'node:test'
import assert from 'node:assert/strict'
import { amountAt, amountsIn, changedAmount, closestStop, nextStop } from './dial.mjs'

const values = (text) => amountsIn(text).map((a) => a.value)

test('一行字里的数：时间换成秒，千分位、小数、负号都认，横线连着的日期不是负数', () => {
  assert.deepEqual(values('月光 62'), [62])
  assert.deepEqual(values('1:30 / 1:02:03'), [90, 3723])
  assert.deepEqual(values('¥1,280.50'), [1280.5])
  assert.deepEqual(values('−12 dB'), [-12])
  assert.deepEqual(values('2026-12-25'), [2026, 12, 25])
  assert.deepEqual(values('没有数'), [])
  assert.deepEqual(amountsIn('0.5 和 62').map((a) => a.step), [0.1, 1])
})

const line = (text, x, y, w = 60) => ({ text, bounds: [x, y, w, 16] })

test('哪个数跟着变了：离手最近的那个；没变的、不在原处的不算；跟着手走的气泡算', () => {
  const before = [line('调到 62', 100, 20), line('58', 420, 200, 20), line('10:08:01', 900, 5)]
  const after = [line('调到 62', 100, 20), line('61', 420, 200, 20), line('10:08:02', 900, 5)]
  assert.deepEqual(changedAmount(before, after, { near: [300, 208], shift: [24, 0] }), { bounds: [420, 200, 20, 16], k: 0, was: 58, now: 61, step: 1 })
  assert.equal(changedAmount(before, before, { near: [300, 208] }), null)
  const bubble = changedAmount([line('30%', 290, 170, 30)], [line('42%', 370, 170, 30)], { near: [300, 208], shift: [80, 0] })
  assert.deepEqual([bubble.was, bubble.now], [30, 42])
  // 一行里有好几个数，盯住变了的那一个
  const time = changedAmount([line('0:42 / 3:20', 500, 300, 90)], [line('0:58 / 3:20', 500, 300, 90)], { near: [300, 308] })
  assert.deepEqual([time.k, time.was, time.now], [0, 42, 58])
  assert.equal(amountAt([line('1:10 / 3:20', 502, 300, 90)], time).value, 70)
  assert.equal(amountAt([line('别的地方 5', 20, 20)], time), null)
})

/** 照 nextStop 一步一步挪，挪到最近的那一处要几步。 */
function settle(valueOf, want, { limits = [-400, 400], nudge = 24, most = 12 } = {}) {
  const seen = new Map([[0, valueOf(0)], [nudge, valueOf(nudge)]])
  let steps = 0
  for (; steps < most && ![...seen.values()].includes(want); steps++) { const p = nextStop(seen, want, limits, steps); if (p === null) break; seen.set(p, valueOf(p)) }
  return { value: closestStop(seen, want)[1], steps }
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

test('照它变的快慢挪过去：直的两三步就到；反着变的、忽快忽慢的、一格一格跳的、到头的，也停得下来', () => {
  const straight = (p) => clamp(Math.round(40 + p / 3), 0, 100)
  for (const want of [0, 5, 41, 62, 99, 100]) { const got = settle(straight, want); assert.equal(got.value, want); assert.ok(got.steps <= 4, `${want} 挪了 ${got.steps} 步`) }
  assert.equal(settle((p) => clamp(Math.round(40 - p / 3), 0, 100), 70).value, 70)
  const bent = (p) => Math.round(20 * 10 ** ((p + 200) / 200)) // 20 到 20000，像音箱上的频率旋钮
  assert.ok(Math.abs(settle(bent, 440, { limits: [-200, 400] }).value - 440) / 440 < 0.03)
  const coarse = (p) => clamp(Math.round((40 + p / 3) / 10) * 10, 0, 100)
  assert.equal(settle(coarse, 63, { nudge: 80 }).value, 60)
  const past = settle(straight, 140)
  assert.equal(past.value, 100)
  assert.ok(past.steps <= 4)
  assert.equal(nextStop(new Map([[0, 5], [24, 5]]), 9, [-100, 100]), null, '根本没变')
})
