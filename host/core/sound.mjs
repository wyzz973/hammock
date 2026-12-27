import { readNumber } from './numbers.mjs'
import { soundsLike } from './pinyin.mjs'

/**
 * 两段话听起来是不是一样（边听边做用，见 host/voice/hearing/ear.mjs）。
 *
 * 同一句话会有好几种写法：本机听写常写同音字（“下一页”写成“下一也”），语音模型的转写自己前后也会改字，
 * 数字有的写“一百二十八点五”、有的写“128.5”。写法不同、读音一样，就不是用户改了主意，不用重新规划、更不能重做。
 *
 *   sounds(text)            拆成一项一项的：一个汉字一项，一个数、一个英文词也各是一项
 *   sameSound(a, b)         读音是不是完全一样
 *   soundTail(said, heard)  两份转写一快一慢：heard 比 said 多听到了什么
 *   retells(request, text)  request 是不是把 text 说的事又说了一遍（换了说法、补了前情都算）
 * 不分声调，前后鼻音、平翘舌也不分（听写最常在这上面写错），不看标点、空格、大小写。
 * 只用来比同一段声音的两份转写。找界面上的东西不要用它：“陈静”和“陈进”会当成一个人，那里用 pinyin.mjs。
 */

/** 一位数写成汉字，照字的读音比：“第一页”“第1页”“下以页”听起来都一样。“两”和“二”当成一个。 */
const DIGIT_CHARS = '零一二三四五六七八九'
const readDigit = (value) => (value === '10' ? '十' : DIGIT_CHARS[value])

const NUMERAL = /[\d零〇一二两三四五六七八九幺]/u
/** 数里面可以有的字。“点”只有夹在数字中间才算（“点一百二十八点五”的头一个“点”是动词）。 */
const IN_NUMBER = /[\d零〇一二两三四五六七八九幺十百千万亿]/u
const WORD = /[a-z]/i
const SKIP = /[\s\p{P}\p{S}]/u

/** @returns {Array<{ s:string, from:number, to:number }>} s 是这个字（或者数、英文词的统一写法），from、to 是原文下标 */
export function sounds(text) {
  const t = String(text ?? '')
  const out = []
  for (let i = 0; i < t.length;) {
    const ch = String.fromCodePoint(t.codePointAt(i))
    const n = numberAt(t, i)
    if (n) {
      out.push({ s: /^(?:\d|10)$/.test(n.value) ? readDigit(n.value) : n.value, from: i, to: n.end })
      i = n.end
      continue
    }
    if (WORD.test(ch.normalize('NFKC'))) {
      let j = i
      while (j < t.length && WORD.test(t[j].normalize('NFKC'))) j++
      out.push({ s: t.slice(i, j).normalize('NFKC').toLowerCase(), from: i, to: j })
      i = j
      continue
    }
    const end = i + ch.length
    if (!SKIP.test(ch)) out.push({ s: ch.normalize('NFKC').toLowerCase(), from: i, to: end })
    i = end
  }
  return out
}

/** 从这里开始的一个数，取能读得准的最长的一段：“一百二十八点五最后”→ 128.5。单独一个“十”“百”“万”不算数，照字的读音。 */
function numberAt(t, i) {
  const first = t[i].normalize('NFKC')
  if (!NUMERAL.test(first) && first !== '十') return null
  let j = i
  while (j < t.length) {
    const c = t[j].normalize('NFKC')
    if (IN_NUMBER.test(c)) { j++; continue }
    const next = t[j + 1]?.normalize('NFKC')
    if (j > i && next && /[.点]/.test(c) && NUMERAL.test(next)) { j++; continue }
    // “1,280”里的逗号
    if (c === ',' && /\d/.test(t[j - 1] ?? '') && /^\d{3}(?!\d)/.test(t.slice(j + 1))) { j++; continue }
    break
  }
  for (let end = j; end > i; end--) {
    const value = readNumber(t.slice(i, end))
    if (value !== null) return { value, end }
  }
  return null
}

const HAN = /^\p{Script=Han}$/u
/** 两项听起来一样。多音字按“有没有一个读音相同”算。 */
const alike = (x, y) => x.s === y.s || (HAN.test(x.s) && HAN.test(y.s) && soundsLike(x.s, y.s, { loose: true }))

export function sameSound(a, b) {
  const [x, y] = [sounds(a), sounds(b)]
  return x.length === y.length && x.every((item, i) => alike(item, y[i]))
}

/**
 * said 是走得慢的那份转写里已经说完的部分，heard 是走得快的那份从头到现在的全文。返回 heard 多听到的那一截原文：
 * 没有多的是空字符串，两份对不上是 null。
 * 两份各有各的错，所以容许差几个字（多一个“嗯”、少一个“的”、名字没听对）：四个字里最多错一个。
 */
export function soundTail(said, heard) {
  const a = sounds(said)
  const b = sounds(heard)
  if (!a.length) return String(heard ?? '').replace(LEADING, '')
  if (b.length < a.length / 2) return ''
  // cost[j]：said 全部用完、heard 用到第 j 项时差几个字
  let cost = b.map((_, j) => j + 1)
  cost.unshift(0)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(cost[j - 1] + (alike(a[i - 1], b[j - 1]) ? 0 : 1), cost[j] + 1, next[j - 1] + 1)
    cost = next
  }
  // 差得一样多时，取用掉的字数最接近的：错一个字比少一个字常见
  let best = 0
  for (let j = 1; j <= b.length; j++) {
    if (cost[j] < cost[best] || (cost[j] === cost[best] && Math.abs(j - a.length) < Math.abs(best - a.length))) best = j
  }
  if (cost[best] > (a.length < 3 ? 0 : Math.max(1, Math.floor(a.length / 4)))) return null
  return best === 0 ? null : String(heard).slice(b[best - 1].to).replace(LEADING, '')
}
const LEADING = /^[\s\p{P}\p{S}]+/u

/** 说不说都一样的字：比两句话是不是一件事时不看。 */
const FILLER = /帮我|帮忙|麻烦你?|给我|一下|然后|那个|这个|[请把将的了吧呗呢啊嗯呃哦呀嘛就再先也，。]/gu
/**
 * request 是模型整理过的一句，text 是用户的原话：text 里的东西是不是（几乎）都按次序说到了。多说的不算不同（“在刚才切到待审批的列表里，
 * 勾选赵桂英这一条”就是“勾选赵桂英”）；少说的，五项里少一项就不是了（“勾选赵桂英”和“勾选赵桂芳”是两件事）。数一个都不能差，
 * 一句说要、一句说不要的也不是。
 */
const COUNT = /^[\d零一二三四五六七八九十]/u
const UNDO = /不|别|取消|去掉|撤|反选|\b(?:not?|don'?t|un\w+)\b/iu
export function retells(request, text) {
  const want = sounds(String(text ?? '').replace(FILLER, ' '))
  const got = sounds(request)
  if (!want.length || !got.length || UNDO.test(request) !== UNDO.test(text)) return false
  if (want.some((w) => COUNT.test(w.s) && !got.some((g) => g.s === w.s))) return false
  // row[j]：want 的前几项和 got 的前 j 项，按次序最多对上几项
  let row = new Array(got.length + 1).fill(0)
  for (const w of want) {
    const next = [0]
    for (let j = 1; j <= got.length; j++) next[j] = alike(w, got[j - 1]) ? row[j - 1] + 1 : Math.max(row[j], next[j - 1])
    row = next
  }
  return row.at(-1) > want.length * 0.8
}
