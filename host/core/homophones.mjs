import { findSound } from './pinyin.mjs'

/**
 * 用户的话里写成了同音字、而界面上有原词的（听写把“待审批”写成“带审批”）。
 *
 * 提示词里早就说了“可能写成同音字，以界面上的为准”，规划模型照样常常认不出来：“把状态筛选切到带审批”，2026-12-23 问 8 次，
 * 8 次都说没有要做的。本机先按读音对一遍，把对上的指给它看，8 次都写对了。只指出来，不改原话：要写进备注里的“性命攸关”，
 * 界面上碰巧有“姓名”，换不换由模型看。
 */

/** 一次最多指出几处。 */
const MOST = 4

const HAN_WORD = /^\p{Script=Han}{2,12}$/u

/** 界面上的词：标题、值、文字，按空格和标点拆开；“发票_11月.pdf”这样和别的写在一起的，连着的汉字也单算一个。 */
export function wordsOnScreen(view) {
  const all = [...(view?.elements ?? []).flatMap((e) => [e.label, e.value]), ...(view?.texts ?? []).map((t) => t.text)]
  return new Set(all.flatMap((t) => {
    const text = String(t ?? '').normalize('NFKC')
    return [...text.split(/[\s,、():;|/]+/), ...(text.match(/\p{Script=Han}+/gu) ?? [])]
  }).filter((w) => w.length >= 2))
}

/**
 * @param {string} text    用户的话
 * @param {Object|null} view
 * @param {{loose?:boolean}} [o]   loose：前后鼻音、平翘舌不分的也指出来（“许明”和“许敏”），带 near: true；这样的可能是两个人，
 *                                 话里那一处界面上只有一个像的才说
 * @returns {Array<{heard:string, screen:string, near?:boolean}>}   heard 是原话里的写法，screen 是界面上的写法；按在话里的先后
 */
export function misheard(text, view, { loose = false } = {}) {
  const said = String(text ?? '').normalize('NFKC')
  const words = wordsOnScreen(view)
  const found = []
  // 长的先对：“批量通过”对上了，就不再单看“通过”
  const missing = [...words].filter((w) => HAN_WORD.test(w) && !said.includes(w)).sort((a, b) => b.length - a.length)
  const match = (near) => {
    const hits = []
    for (const word of missing) {
      const at = findSound(said, word, { loose: near })
      if (at < 0) continue
      const [heard, end] = [said.slice(at, at + word.length), at + word.length]
      if (words.has(heard) || found.some((f) => at < f.end && f.at < end)) continue
      const hit = { heard, screen: word, at, end, near }
      if (near) hits.push(hit); else found.push(hit)
    }
    return hits
  }
  match(false)
  if (loose) { const hits = match(true); found.push(...hits.filter((h) => !hits.some((x) => x !== h && h.at < x.end && x.at < h.end))) }
  return found.sort((a, b) => a.at - b.at).slice(0, MOST).map(({ heard, screen, near }) => ({ heard, screen, ...(near ? { near } : {}) }))
}
