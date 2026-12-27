/**
 * 交给会话的那句话（contract “VoiceFront 的行为”的委托一段）：用模型整理出的那一句；用户刚定稿的原话（最近 10 秒内）
 * 和它出入明显时，在后面附上“（原话：……）”。模型转述时可能丢掉名字和数字，转写也可能听错，两样都给规划模型。
 *
 * “出入明显”是一条简单、可测的规则，不做模糊匹配：
 *   1. 两句去掉标点和空白之后，谁也不包含谁；并且
 *   2. 原话里有模型那句里没有的阿拉伯数字、英文词、或者引号书名号里的内容。
 */

/** 原话在多久之内算“刚定稿”。 */
export const ORIGINAL_WINDOW_MS = 10_000

/** 去掉标点、符号和空白，统一全角半角和大小写。 */
export function compact(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

const QUOTED = /[“"「『《‘'](.+?)[”"」』》’']/gu

/** 原话里“丢了就会出错”的那些片段：数字、英文词、引号书名号里的内容。 */
export function distinctiveParts(text) {
  const s = String(text ?? '').normalize('NFKC')
  const parts = []
  for (const m of s.matchAll(/\d+(?:[.,:]\d+)*/g)) parts.push(m[0])
  for (const m of s.matchAll(/[A-Za-z][A-Za-z0-9'_-]*/g)) parts.push(m[0])
  for (const m of s.matchAll(QUOTED)) if (m[1].trim()) parts.push(m[1])
  return parts.map(compact).filter(Boolean)
}

/** 原话和模型那句出入明显吗。 */
export function differsMarkedly(original, request) {
  const a = compact(original)
  const b = compact(request)
  if (!a || !b) return false
  if (a.includes(b) || b.includes(a)) return false
  return distinctiveParts(original).some((part) => !b.includes(part))
}

/**
 * 交给会话的文字。
 * @param {string} request                       模型整理出的那一句
 * @param {{text:string, at:number}|null} [original]   用户最近一次定稿的原话
 * @param {number} [now]
 */
export function intentText(request, original = null, now = Date.now()) {
  const req = String(request ?? '').trim()
  const said = String(original?.text ?? '').trim()
  if (!req || !said || !Number.isFinite(original?.at) || now - original.at > ORIGINAL_WINDOW_MS) return req
  return differsMarkedly(said, req) ? `${req}（原话：${said}）` : req
}
