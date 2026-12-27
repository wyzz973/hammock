/**
 * 抢跑（contract “VoiceFront 的行为”的抢跑一段，档案的 dispatch 为 'transcript' 时才用）：
 * 有的模型应一声很快，把事情交出来却要等好几秒（MOSS-Live-1.1 实测：话说完 0.4 秒转写定稿，委托要 3 到 6 秒才到）。
 * 用户这一句说完、模型判定是对它说的（user_turn 的 addressed），就先问一个只看文字的判定（judge）：
 * 是要电脑做事，就不等模型，立刻交给会话；之后模型把同一句交过来时只回 accepted，不再交第二遍。
 *
 * 这里是“同一句”怎么对上的规则，简单、可测，不做模糊匹配：
 *   有 turnId 就按 turnId 对；
 *   没有 turnId 时，只和 10 秒内抢跑交出去的句子对：去掉标点和空白后互相包含，或者有一半以上的字重合
 *   （按字计数取交集，和较短的一句比）。
 */

import { compact } from './intent-text.mjs'

/**
 * judge 最多等这么久，没回答按 'chat'（等模型自己交）。contract：1200 毫秒——实测 deepseek-flash 判一句的中位数约 0.26 秒，
 * 约 6% 超过 0.8 秒，但都在 1.2 秒以内。
 */
export const JUDGE_TIMEOUT_MS = 1200
/** 没有 turnId 时，模型交来的事只和这么久之内抢跑交出去的句子对。 */
export const EARLY_MATCH_WINDOW_MS = 10_000

/** 两句话算不算同一句（没有 turnId 时用）。 */
export function similarTurn(a, b) {
  const x = compact(a)
  const y = compact(b)
  if (!x || !y) return false
  if (x.includes(y) || y.includes(x)) return true
  const counts = new Map()
  for (const ch of x) counts.set(ch, (counts.get(ch) ?? 0) + 1)
  let common = 0
  for (const ch of y) {
    const n = counts.get(ch) ?? 0
    if (n > 0) { common++; counts.set(ch, n - 1) }
  }
  const shorter = Math.min([...x].length, [...y].length)
  return common * 2 > shorter
}

/**
 * “指给我看”一类的请求不抢跑：judge 只分“做事”和“闲聊”，分不出要不要动手；按“帮我做”交出去就可能替用户动了手。
 * 这类话等模型自己交（它会带上 mode guide）。
 */
const GUIDE_WORDS = /指给我看|教我|教一下|怎么(弄|做|操作|设置|用|打开|找)|在哪(里|儿)?|演示|show me|how (do|can|to)|where (is|are|do)|walk me through/i

export function looksLikeGuide(text) {
  return GUIDE_WORDS.test(String(text ?? ''))
}

/**
 * 模型交来的一件事对得上哪一句抢跑交出去的话。
 * @param {Array<{turnId?:string|null, text:string, at:number, state:string}>} entries   抢跑记录（state 为 'dispatched' 的才算）
 * @param {{ turnId?:string|null, request:string, now:number }} delegate
 * @returns {Object|null}
 */
export function matchEarly(entries, { turnId = null, request, now }) {
  if (turnId != null && turnId !== '') {
    // 按 turnId 对上的，这一句交来几遍都只算一遍
    const byId = entries.find((e) => e.turnId === turnId && (e.state === 'dispatched' || e.state === 'matched'))
    if (byId) return byId
    // 带了 turnId 但对不上：只有抢跑那一句没有 turnId 时才按文字对
  }
  // 按文字对的只对一次：同样的话再交一遍，可能是用户真的又要了一遍
  const open = entries.filter((e) => e.state === 'dispatched')
  for (let i = open.length - 1; i >= 0; i--) {
    const e = open[i]
    if (turnId != null && turnId !== '' && e.turnId != null) continue
    if (now - e.at > EARLY_MATCH_WINDOW_MS) continue
    if (similarTurn(e.text, request)) return e
  }
  return null
}
