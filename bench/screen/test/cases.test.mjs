/**
 * 题目自检：每道题照标准答案做，判对；什么都不做，判错。做法不止一种的，别的做法（also）也要判对，像是做了其实不对的（never）要判错。
 *
 * 用的是真的会话（host/screen）和假桌面，不问模型。两份题目一共要两三分钟，所以同时只开 3 块桌面。
 * 考试题只报编号：内容不往外说，要看用 run.mjs --exam --full --answers --verbose。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { idling } from '../answers.mjs'
import { CASES } from '../cases.mjs'
import { CASES as EXAM } from '../exam.mjs'
import { playAll } from '../run.mjs'

const wrong = (r) => Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k).join('、')
const ids = (list) => list.map((c) => c.id)

test('编号不重样，每道都有话、有判法、有标准答案', () => {
  const all = [...CASES, ...EXAM]
  assert.equal(new Set(ids(all)).size, all.length)
  for (const c of all) {
    assert.ok(c.say && typeof c.check === 'function' && c.solve?.length !== 0 && c.tags?.length, c.id)
    for (const k of Object.keys(c)) assert.ok(['id', 'tags', 'say', 'then', 'now', 'data', 'sys', 'open', 'setup', 'during', 'confirm', 'watch', 'shows', 'measure', 'check', 'solve', 'also', 'never', 'way', 'limitMs'].includes(k), `${c.id} 里有认不得的一项：${k}`)
  }
  assert.deepEqual(CASES.filter((c) => EXAM.some((e) => e.say === c.say)).map((c) => c.id), [], '考试题和练习题不能是同一句话')
})

for (const [name, list, show] of [['练习题', CASES, (r) => `${r.id}：${wrong(r)}（${r.outcome}）`], ['考试题', EXAM, (r) => `${r.id}（${r.outcome}）`]]) {
  test(`${name}：照标准答案都做得出来`, { timeout: 600_000 }, async () => {
    const results = await playAll(list, { jobs: 3, pace: 0 })
    assert.deepEqual(results.filter((r) => !r.ok).map(show), [])
  })

  test(`${name}：什么都不做都判错`, { timeout: 600_000 }, async () => {
    const results = await playAll(list, { jobs: 3, pace: 0, planner: idling })
    // 会话自己认得的短句（把音量调到三十）不问模型就做完了，那不是什么都没做
    assert.deepEqual(results.filter((r) => r.ok && r.asks > 0).map((r) => r.id), [])
    assert.deepEqual(results.filter((r) => r.outcome === 'crashed').map((r) => r.id), [])
  })

  test(`${name}：别的做法也判对，像是做了其实不对的判错`, { timeout: 600_000 }, async () => {
    const each = (key) => list.flatMap((c) => (c[key] ?? []).map((solve, i) => ({ ...c, id: `${c.id} 的 ${key} ${i + 1}`, solve })))
    const results = await playAll([...each('also'), ...each('never')], { jobs: 3, pace: 0 })
    assert.deepEqual(results.filter((r) => r.outcome === 'crashed').map((r) => r.id), [])
    assert.deepEqual(results.filter((r) => r.ok === / 的 never /.test(r.id)).map(show), [])
  })
}
