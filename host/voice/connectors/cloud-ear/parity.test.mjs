/**
 * 编排器接上 MOSS，演随机的剧本：连接、送出去的每一帧、问的每一次、报的每个事件，连时刻都要和存下来的一样。记录在 ../testing/ear-parity.json：
 * 别家要的东西加进来，MOSS 的一点都不该变。它和编排器还只认 MOSS 的时候只差有意改的一处：上一句是马上就报错的，这一句照样去问，不当成白等。
 *
 *   平时                          64 个剧本，十几秒
 *   HAMMOCK_EAR_SCRIPTS=1800     动过 session.mjs，合进去之前跑全，三四分钟
 *   HAMMOCK_EAR_RECORD=1         有意改了 MOSS 的行为，看过确实该变，再重新存一份
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { fakeProfile } from '../../testing/fake-session.mjs'
import { play, scriptOf } from '../testing/ear-script.mjs'
import { MossEarSession } from '../testing/moss-ear.mjs'

const FILE = new URL('../testing/ear-parity.json', import.meta.url)
/** scripts：几个剧本各自的，四十行一个散列，好知道从哪儿开始不一样；hundreds：1 到 1800，一百个剧本一个散列。 */
const kept = JSON.parse(readFileSync(FILE, 'utf8'))
const PART = 40
const HUNDREDS = Math.ceil((Number(process.env.HAMMOCK_EAR_SCRIPTS) || 0) / 100)
const profile = fakeProfile({ id: 'moss-ear', provider: 'moss', connector: 'cloud-ear', audio: { inputRate: 16000, outputRate: 24000 }, capabilities: { speaks: false } })

const hash = (text, length) => createHash('sha256').update(text).digest('hex').slice(0, length)
const linesOf = async (seed, more) => (await play(MossEarSession, scriptOf(seed), { profile, ...more })).lines
const sumsOf = (lines) => Array.from({ length: Math.ceil(lines.length / PART) }, (_, i) => hash(lines.slice(i * PART, (i + 1) * PART).join('\n'), 6))
async function hundredOf(h) {
  const all = []
  for (let seed = h * 100 + 1; seed <= (h + 1) * 100; seed++) all.push((await linesOf(seed)).join('\n'))
  return hash(all.join('\n'), 12)
}

/** 头一处不一样：哪个剧本，从这几行里开始。都一样是 null。 */
async function difference(seeds, more) {
  for (const seed of seeds) {
    const lines = await linesOf(seed, more)
    const [before, now] = [kept.scripts[seed].split(' '), sumsOf(lines)]
    const at = Array.from({ length: Math.max(before.length, now.length) }, (_, i) => i).find((i) => before[i] !== now[i])
    if (at !== undefined) return { seed, now: lines.slice(at * PART, (at + 1) * PART) }
  }
  return null
}

const seeds = Object.keys(kept.scripts).map(Number)
if (process.env.HAMMOCK_EAR_RECORD) {
  test('重新存一份', async () => {
    for (const seed of seeds) kept.scripts[seed] = sumsOf(await linesOf(seed)).join(' ')
    for (const h of kept.hundreds.keys()) kept.hundreds[h] = await hundredOf(h)
    writeFileSync(FILE, `${JSON.stringify(kept, null, 1)}\n`)
  })
}

test(`${seeds.length} 个剧本，和存下来的一模一样`, async () => {
  assert.equal(await difference(seeds), null)
})

for (let h = 0; h < Math.min(HUNDREDS, kept.hundreds.length); h++) {
  test(`第 ${h * 100 + 1} 到 ${(h + 1) * 100} 个剧本，和存下来的一模一样`, async () => {
    assert.equal(await hundredOf(h), kept.hundreds[h])
  })
}

test('真的比得出来：MOSS 特有的少了哪样都对不上', async () => {
  for (const [more, seed] of [[{ hintShort: false }, 1], [{ timing: { leadMs: 300 } }, 3]]) assert.ok(await difference([seed], more), JSON.stringify(more))
})
