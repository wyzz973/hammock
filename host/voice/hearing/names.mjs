/**
 * 听写的提示词：屏幕上看得见的名字（窗口标题、控件、文字）和最近用过的词。人名、文件名、应用名光靠听是写不对的，“沈砚秋”和“沈艳秋”
 * 读音一模一样。这里不认识任何具体的应用或场景，名字全由会话给（VoiceFront 的 hint）。
 *
 *   tidyNames(list)                  给来的一堆文字 → 能当提示词的名字：拆开、去重，太短、太长、念不出来的不要
 *   addNames(known, more)            又看到一批：新的在前，总数有上限
 *   closestNames(names, heard, max)  名字太多，按“和听到的字读音像不像”挑最像的几个。也只有挑出来的会发给识别服务
 *   respell(text, names, other)      听写写成了同音字、拆开了字母的，换成屏幕上的写法
 *   apart(a, b)                      同一段声音的两份听写，听起来差多远：0 一样，1 毫不相干
 */
import { findSound, toPinyin } from '../../core/pinyin.mjs'
import { sounds } from '../../core/sound.mjs'

/** 识别服务一次最多收几个、一个最多几个字（MOSS 的 keyterms）。实时接口没写上限，但给了 135 个的那次几乎不管用，照同样的数给。 */
export const MAX_TERMS = 20
export const MAX_TERM_CHARS = 30
/** 记着多少个。一屏一两百个，装着的应用一两百个，再加上刚看过的。 */
const MAX_NAMES = 800

/** 窗口标题里隔开几样东西的符号：“季度复盘 — 已编辑”“收件箱 | 邮件”。连字符两边有空格的才算。 */
const JOINTS = /\s+[-–—·•]\s+|[|｜\n\r\t]+/u
/** 说得出口的：两个汉字，或者有字母、不止一个字符。 */
const SAYABLE = /\p{Script=Han}.*\p{Script=Han}|[a-z].*[a-z\d]|\d.*[a-z]/iu

/** @param {Iterable<unknown>} list  @returns {string[]} 先来的在前 */
export function tidyNames(list) {
  const out = new Set()
  for (const raw of list ?? []) {
    for (const part of String(raw ?? '').normalize('NFKC').split(JOINTS)) {
      const name = part.replace(/\s+/g, ' ').replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '')
      if ([...name].length <= MAX_TERM_CHARS && SAYABLE.test(name)) out.add(name)
    }
  }
  return [...out]
}

export const addNames = (known, more) => tidyNames([...(more ?? []), ...known]).slice(0, MAX_NAMES)

const spelt = new Map()
/** 名字的念法记着：每听到几个字，就要和几百个名字比一遍。 */
function lettersOf(name) {
  let own = spelt.get(name)
  if (own === undefined) {
    if (spelt.size >= 4 * MAX_NAMES) spelt.clear()
    spelt.set(name, own = letters(name))
  }
  return own
}

/** 念出来是什么样，写成一串字母：汉字用不带声调的拼音，前后鼻音、平翘舌并在一起（听写最分不清的就是它们），英文照字母，数照念法。 */
function letters(text) {
  const said = sounds(text).map((x) => x.s).join('').replace(/\d/g, (d) => '零一二三四五六七八九'[d])
  return toPinyin(said).filter((s) => /^[a-z]+$/.test(s)).map((s) => (s.length > 1 ? s.replace(/^([zcs])h/, '$1').replace(/ng$/, 'n') : s)).join('')
}

/** a 变成 b 要改几个字母（多、少、错都算）。inside：b 里最像 a 的那一截就行。超过 within 就不算了，给无穷大。 */
function edits(a, b, { inside = false, within = Infinity } = {}) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => (inside ? 0 : j))
  let least = 0
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    least = i
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), row[j] + 1, next[j - 1] + 1)
      if (next[j] < least) least = next[j]
    }
    if (least > within) return Infinity // 往后只会更多
    row = next
  }
  return inside ? least : row.at(-1)
}

/** 字母差了四成以上的不算像。量过的 36 处名字里最远的正好是 0.4：“Figma”本机写成了“fitmolly”。 */
const FAR = 0.4

/**
 * 和听到的字读音最像的几个名字，最像的在前。长的名字对上了比短的更说明问题：“di tu”在一句长话里碰巧就能凑出来。
 * 不像的不给：多给一个，识别就多一个机会往错的地方改，屏幕上的字也多发出去一个。
 */
export function closestNames(names, heard, max = MAX_TERMS) {
  const said = names.length ? letters(heard) : ''
  if (!said) return []
  return names
    .map((name) => { const own = lettersOf(name); const off = edits(own, said, { inside: true, within: FAR * own.length }); return { name, off, worth: own.length - 2 * off } })
    .filter((n) => n.off < Infinity && n.worth > 0)
    .sort((a, b) => b.worth - a.worth)
    .slice(0, max)
    .map((n) => n.name)
}

const HAN_NAME = /^\p{Script=Han}{2,}$/u
const LATIN_NAME = /^(?=.*[a-z])[a-z\d]+(?: ?[a-z\d]+)*$/i
/** 两个汉字的，同音的常用词太多：光凭读音换，“放大一点”会变成“访达一点”。 */
export const tooCommon = (name) => HAN_NAME.test(name) && name.length === 2

/** 另一份听写正好写着这个名字的，这一份最多差这么多也换：“在审批”和“待审批”差一个声母，“周牧野”和“周木业”差一个韵母。 */
const CLOSE = 0.2

/** text 里听起来最像 name 的一处，字数一样、差不过 CLOSE。没有是 -1。 */
function nearest(text, name) {
  let [best, at] = [CLOSE, -1]
  for (let i = 0; i + name.length <= text.length; i++) {
    const heard = text.slice(i, i + name.length)
    if (!HAN_NAME.test(heard)) continue
    const own = lettersOf(name)
    const off = edits(letters(heard), own) / own.length
    if (off <= best) [best, at] = [off, i]
  }
  return at
}

/** @param {string} [other]  同一段声音的另一份听写：它正好写着的名字，两个汉字的也换，差一点点的也换 */
export function respell(text, names, other = '') {
  let out = String(text ?? '')
  const done = [] // 换过的几处，后面的名字不能再动
  const free = (from, to) => done.every((d) => to <= d.from || from >= d.to)
  const put = (from, to, name) => {
    const grown = name.length - (to - from)
    for (const d of done) if (d.from >= to) { d.from += grown; d.to += grown }
    done.push({ from, to: from + name.length })
    out = out.slice(0, from) + name + out.slice(to)
  }
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    if (HAN_NAME.test(name)) {
      const seconded = other.includes(name)
      if (out.includes(name) || (tooCommon(name) && !seconded)) continue
      let at = findSound(out, name)
      if (at < 0 && seconded && !tooCommon(name)) at = nearest(out, name)
      const heard = out.slice(at, at + name.length)
      if (at >= 0 && free(at, at + name.length) && !names.includes(heard)) put(at, at + name.length, name)
    } else if (LATIN_NAME.test(name)) {
      // “G M V”“Q 三”：字母、数字之间多了空格，数字写成了汉字
      const own = [...name.replace(/ /g, '')].map((c) => (/\d/.test(c) ? `(?:${c}|${'零一二三四五六七八九'[c]})` : c)).join('\\s*')
      const hit = new RegExp(`(?<![a-z\\d])${own}(?![a-z\\d])`, 'i').exec(out)
      if (hit && free(hit.index, hit.index + hit[0].length)) put(hit.index, hit.index + hit[0].length, name)
    }
  }
  return out
}

export function apart(a, b) {
  const [x, y] = [letters(a), letters(b)]
  return x.length || y.length ? edits(x, y) / Math.max(x.length, y.length) : 0
}
