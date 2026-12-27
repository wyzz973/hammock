/**
 * 他说的“后天”“下周三”是几月几日。快的模型算日子常常差一天，本机算好写给它。
 *
 *   daysIn('后天上午开会，下周三再说', at)  → ['后天是 12 月 25 日星期五', '下周三是 12 月 30 日星期三']
 *
 * 说不准的不写：光说“周二”而这周二已经过了，可能是下周，也可能就是说过去那天；“每周三”不是一天。
 */
const NEAR = { 大前天: -3, 前天: -2, 昨天: -1, 昨晚: -1, 明天: 1, 明早: 1, 明晚: 1, 后天: 2, 大后天: 3 }
const WEEKS = { 上上: -2, 上: -1, 这: 0, 本: 0, 下: 1, 下下: 2 }
const DAYS = '一二三四五六日'
const WORDS = /大[前后]天|[前昨明后]天|昨晚|明[早晚]|(?<![每一两几整])(上上|下下|[上下这本])?(个)?(?:周|星期|礼拜)([一二三四五六日天末])?/g

/** at 那天往后数 n 天，不管几点。 */
const shift = (at, n) => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12) }

export function daysIn(said, at) {
  const now = new Date(at)
  const name = (d) => `${d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()} 年 `}${d.getMonth() + 1} 月 ${d.getDate()} 日星期${'日一二三四五六'[d.getDay()]}`
  const today = (now.getDay() + 6) % 7 // 星期一是 0
  const out = new Map()
  for (const [word, week, , day] of String(said ?? '').matchAll(WORDS)) {
    if (word in NEAR) { out.set(word, `${word}是 ${name(shift(at, NEAR[word]))}`); continue }
    if (!week && !day) continue // 光是“周”“星期”两个字
    const start = 7 * (WEEKS[week] ?? 0) - today
    if (!day) out.set(word, `${word}是 ${name(shift(at, start))}到 ${name(shift(at, start + 6))}`)
    else if (day === '末') out.set(word, `${word}是 ${name(shift(at, start + 5))}和 ${name(shift(at, start + 6))}`)
    else {
      const n = start + (day === '天' ? 6 : DAYS.indexOf(day))
      if (week || n >= 0) out.set(word, `${word}是 ${name(shift(at, n))}`)
    }
  }
  return [...out.values()]
}
