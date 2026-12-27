/**
 * 判卷：听出来的和说的差多少。标点、空格、大小写、数字写法（“三十”和 30、“九点”和 9:00）不算错。
 *
 *   wordErrors(said, heard)   { wrong, of, off }：错了几个字（多字、少字、错字都算），一共几个字；off 是按读音比还错几个
 *   hasName(text, name)       名字是不是一个字不差地在里面
 *   summarize(rows)           一组题的正确率
 */
import { sameSound, sounds } from '../../host/core/sound.mjs'

const clock = (text) => String(text ?? '').normalize('NFKC').replace(/(\d{1,2}):00/g, '$1点').replace(/(\d{1,2}):(\d\d)/g, '$1点$2分')
const items = (text) => sounds(clock(text)).map((x) => x.s)
const plain = (text) => clock(text).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')

function distance(a, b, same) {
  let row = b.map((_, j) => j + 1)
  row.unshift(0)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j - 1] + (same(a[i - 1], b[j - 1]) ? 0 : 1), row[j] + 1, next[j - 1] + 1)
    row = next
  }
  return row.at(-1)
}

export function wordErrors(said, heard) {
  const [a, b] = [items(said), items(heard)]
  return { wrong: distance(a, b, (x, y) => x === y), off: distance(a, b, (x, y) => x === y || sameSound(x, y)), of: a.length }
}

export const hasName = (text, name) => plain(text).includes(plain(name))

/**
 * @param {Array<{ line:Object, text:string }>} rows
 * @returns {{ n:number, words:number, sound:number, names:number, namesOf:number, whole:number, short:number, shortOf:number }}  都是 0 到 1，*Of 是个数
 */
export function summarize(rows) {
  const sum = { n: rows.length, wrong: 0, off: 0, of: 0, hit: 0, namesOf: 0, whole: 0, short: 0, shortOf: 0 }
  for (const { line, text } of rows) {
    const e = wordErrors(line.say, text)
    sum.wrong += Math.min(e.wrong, e.of)
    sum.off += Math.min(e.off, e.of)
    sum.of += e.of
    for (const name of line.names ?? []) { sum.namesOf++; if (hasName(text, name)) sum.hit++ }
    if (e.wrong === 0) sum.whole++
    if (line.kind === 'short') { sum.shortOf++; if (e.wrong === 0) sum.short++ }
  }
  const share = (x, of) => (of ? x / of : null)
  return {
    n: sum.n, words: share(sum.of - sum.wrong, sum.of), sound: share(sum.of - sum.off, sum.of),
    names: share(sum.hit, sum.namesOf), namesOf: sum.namesOf, whole: share(sum.whole, sum.n), short: share(sum.short, sum.shortOf), shortOf: sum.shortOf,
  }
}
