/** 读中文数字：语音转写里的数有时写成汉字（“一百二十八点五”），界面上要填、要比的是“128.5”。零依赖。 */

const DIGITS = { 〇: 0, 零: 0, 一: 1, 幺: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const PLACES = { 十: 10, 百: 100, 千: 1000 }
const GROUPS = { 万: 1e4, 亿: 1e8 }
const POWERS = { 十: 1, 百: 2, 千: 3, 万: 4, 亿: 8 }

/**
 * “一百二十八点五”→“128.5”，“三万五”→“35000”，“一百二十八块五”→“128.5”，“一二三”→“123”。
 * 读不准的（“几百”“一百多”“三点半”“百分之二十”“一千二十”）返回 null。
 */
export function readNumber(text) {
  let s = String(text ?? '').normalize('NFKC').replace(/[\s,]/g, '').replace(/^[¥$€£]/, '')
  const sign = /^[负-]/.test(s) ? '-' : ''
  s = s.slice(sign.length).replace(/(?:块钱|元整|块整)$/, '元').replace(/圆/g, '元')
  const money = /^(.+?)[元块](?:([\d一二三四五六七八九])(?:[毛角](?:([\d一二三四五六七八九])分?)?)?)?$/.exec(s)
  if (money) {
    const whole = plainNumber(money[1])
    const cents = [money[2], money[3]].filter(Boolean).map(digit).join('')
    return whole === null || (cents && whole.includes('.')) ? null : `${sign}${whole}${cents && `.${cents}`}`
  }
  const dimes = /^([\d一二三四五六七八九])[毛角]$/.exec(s)
  const n = dimes ? `0.${digit(dimes[1])}` : plainNumber(s)
  return n === null ? null : sign + n
}

const digit = (c) => (/\d/.test(c) ? c : String(DIGITS[c]))

function plainNumber(s) {
  if (/^\d+(?:\.\d+)?$/.test(s)) return s
  const [whole, frac, ...more] = s.split(/[点.]/)
  if (more.length) return null
  const n = wholeNumber(whole)
  if (frac === undefined || n === null) return n
  const m = /^([\d零〇一二三四五六七八九]+)([十百千万亿]*)$/.exec(frac)
  if (!m) return null
  const tail = [...m[1]].map(digit).join('')
  const shift = [...m[2]].reduce((sum, c) => sum + POWERS[c], 0)
  if (!shift) return `${n}.${tail}`
  // “一点五万”：挪小数点，不做乘法，免得出 15000.000000000002
  const all = (n + tail).padEnd(n.length + shift, '0')
  const [a, b] = [all.slice(0, n.length + shift).replace(/^0+(?=\d)/, ''), all.slice(n.length + shift)]
  return b ? `${a}.${b}` : a
}

/** 整数部分。单位必须一级比一级小，中间跳过一级要有“零”，否则不认。 */
function wholeNumber(s) {
  if (!s) return null // “点五”“元”前面什么都没有
  if (/^\d+$/.test(s)) return s
  if (/^[零〇一二三四五六七八九幺]{2,}$/.test(s)) return [...s].map(digit).join('') // 按位读
  const parts = s.match(/\d+|./gu) ?? []
  let total = 0, section = 0, held = null, zero = false
  let place = Infinity, group = Infinity // 刚用过的单位
  // 前一个单位正好大十倍，中间没有跳过；“亿”后面接的是几千万，不看
  const gapless = (unit) => unit * 10 === (place < Infinity ? place : group) || (place === Infinity && group !== 1e4 && !zero)
  for (const p of parts) {
    if (p in PLACES) {
      const unit = PLACES[p]
      if (held === null && unit === 10 && !zero) held = 1 // “十五”“一百十五”
      if (held === null || held > 9 || held === 0 || unit >= place || gapless(unit) === zero) return null
      section += held * unit
      place = unit
      held = null
      zero = false
    } else if (p in GROUPS) {
      const unit = GROUPS[p]
      if (held !== null && !(place === Infinity || place === 10 || zero)) return null // “一百二万”
      section += held ?? 0
      if (!section || unit >= group || section >= 1e4) return null
      total += section * unit
      group = unit
      section = 0
      place = Infinity
      held = null
      zero = false
    } else if (p === '零' || p === '〇') {
      if (held !== null || zero) return null
      if (parts.length > 1 && place === Infinity && group === Infinity) return null
      zero = true
    } else {
      const n = /\d/.test(p) ? Number(p) : p === '幺' ? undefined : DIGITS[p]
      if (n === undefined || held !== null) return null
      held = n
    }
  }
  if (zero && held === null) return parts.length === 1 ? '0' : null
  if (group === 1e8 && section) return null // “一亿两千”说的多半是一亿两千万
  if (held !== null) {
    const unit = place < Infinity ? place : group
    if (unit === Infinity) section += held
    else if (zero) { if (unit <= 10 || held > 9) return null; section += held }
    else if (held > 9) { if (place < Infinity || held >= unit) return null; section += held } // “3万5000”
    else section += held * (unit / 10) // “一百二”是 120，“三万五”是 35000，“二十五”是 25
  }
  return String(total + section)
}
