/**
 * 把逐步更新的转写切成分句（边听边做用，见 host/voice/front/clause-dispatch.mjs）。语音前台、本机短口令和会话共用这一份，
 * 这样三处对“说完了一段”“哪些是新说的”的看法永远一致。纯函数，没有状态。
 *
 *   splitClauses(text, { final })     切成分句，附原文下标
 *   freshStart(planned, text)         和已经规划过的文字比，新的部分从哪里开始
 *   offsetOfWords(text, n)            前 n 个字（不算标点和空格）在原文里到哪儿为止
 *   countWords(text)                  有几个字（不算标点和空格）
 *   hasCorrection(text)               里面有没有改口的词
 *   isHesitation(text)                像是要改口：“等等”“不对”（还没成句的最后几个字用）
 *   isComplete(segment)               这一段话说全了没有：“把冯洋的金额”没有，“改成 128.5”有
 *   isLone(segment)                   整段只有改口的词或者口头语（“不对，”“那个，”）：自己不成一件事，看后面那段
 *
 * 转写的脾气（2026-12-22 量过）：每 0.5 秒更新一次；逗号要等下一个字出来才有；前面的字和标点会回头改。
 * 所以比较“是不是同一段话”一律不看标点、空格、大小写和全角半角。
 */

/** 分句的结尾。逗号和句点夹在数字中间的不算（“1,280”“128.5”）。顿号不算：“赵桂英、郭明”是一件事。 */
const HARD = new Set(['，', '。', '；', '！', '？', ';', '!', '?', '\n'])

/** 接续词：后面是新的一件事。前面那一段得像一句完整的话才切（见 isComplete）。 */
const CONNECTIVES = [
  { re: /^(?:然后|接着|随后|而后|并且)/ },
  // “最后一行”“滚到最后”里的“最后”不是接续词
  { re: /^最后(?![一二三四五六七八九十两几0-9个的那这行条页名次])./ },
  // “再”后面跟着动作才算（“再见”“再次”不算）
  { re: /^再(?=把|将|点|勾|选|打开|切|填|输|按|滚|往|向|去|给|写|删|改|设|搜|关|拖|复制|粘贴|剪切|新建|保存|看|回|来|帮|取消|双击|右键)/ },
  { re: /^(?:and\s+then|then|after\s+that|and\s+finally|finally)\b/i, word: true },
]

/** 以“把、将”开头的一段，说到动作才算说完（“把冯洋的金额”后面的“再改成”还是同一句）。 */
const OBJECT_FIRST = /^(?:请|帮我|麻烦|那|嗯|再|然后|接着|最后|并且|你)*(?:把|将)/
const VERB_AFTER_OBJECT = /(?:改|设|切|换|选|填|写|删|移|挪|拖|勾|调|放|发|拉|关|打开|复制|粘贴|剪|标|加|减|清|存|导|归|排|滚|点|取消|调成|变)/
/** 这样结尾的一段还没说完（“不要再点了”“先别再动”“点最后……”）。“你可以……”没说完，“说周四下午可以”说完了。 */
const DANGLING = /^(?:[那就也]|你|您|我|我们|现在|这样|是不是|能不能)*可以$|(?:不要|不用|别|先|要|想|能|会|请|帮我|麻烦|把|将|给|在|到|往|向|从|和|跟|与|(?<![一有早晚快慢])点|按|选|勾|切|第|的|是|就|都|也|还|又|不)$/

const SKIP = /[\s\p{P}\p{S}]/u

/**
 * 整段只有改口的词或者口头语：“不对，”“算了，”“这个，”“好，”。它自己不成一件事，和后面那段合成一段：
 * 单独交出去的话，“不对，”规划不出东西，会话以为改口的事已经处理完，接着去做他正要改掉的那一步。
 */
const LONE = /^(?:嗯|呃|啊|哦|噢|喂|那|那个|这个|就是|然后|然后呢|接着|好|好的|行|对|对了|不对|不是|不不|算了|等等|等一下|等下|错了|说错了|搞错了|no|wait|sorry|um|uh|okay|ok|so|well)+$/i
export const isLone = (text) => LONE.test(text.replace(/[\s\p{P}\p{S}]/gu, ''))

/**
 * 改口只说了一半就停了一下：“不对，是，”“说错了，应该，”“不对，换成，”“不对，把冯洋的金额，”“不是赵桂英，”。
 * 单独交出去一样规划不出东西，接着说的（“郭明”“是郭明”）又会被当成改口后面新的一件事，排到按钮后面去。所以也和后一段合在一起。
 */
const REPAIR_HEAD = /^(?:(?:嗯|呃|啊|哦|噢|诶|欸|哎呀?|那个?|等等|等一?下|不对|我?(?:说|搞|弄|选|勾|写|填)?错了|(?:不不?|不是|这个?|就是|然后呢?|接着|好的?|行|对了?)(?=[\s\p{P}]|$))[\s\p{P}]*)+/u
const REPAIR_BARE = /^(?:换成|改成|改为|换为|换作|应该|不是|我(?:刚才|刚刚|刚)?(?:说|要|指)的)/
const HALF_SAID = new RegExp([
  '^(?:就|而|也|那|是|要|应该|换成|改成|改为|换为|换作|我(?:刚才|刚刚|刚)?(?:说|要|指)的|点|按|勾选?|选|把|将|给|[那这]个?人?)*$', // 只有动作，没说是什么
  '^不是(?![的吧啊呀嘛吗呢]$)[^是\\s\\p{P}]{1,12}$', // 只说了不是什么
  '(?:[和跟与第]|换成|改成|改为|换为|应该是?)$',
].join('|'), 'u')
const FILLER_TAIL = /(?:[\s\p{P}]+(?:嗯|呃|啊|哦|那个?|这个?|就是))+$/u
function isHalfRepair(text) {
  const s = text.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')
  const head = REPAIR_HEAD.exec(s)?.[0] ?? ''
  const said = s.slice(head.length).replace(FILLER_TAIL, '')
  if (!/[不错]/.test(head) && !REPAIR_BARE.test(said)) return false
  const object = said.replace(/^(?:是|应该|要|得)+(?=把|将)/, '') // “应该把冯洋的金额，”
  return HALF_SAID.test(said) || (OBJECT_FIRST.test(object) && !isComplete(object))
}

export function isComplete(segment) {
  const s = segment.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')
  if (countWords(s) < 2 || DANGLING.test(s)) return false
  if (OBJECT_FIRST.test(s)) return VERB_AFTER_OBJECT.test(s.replace(OBJECT_FIRST, ''))
  return true
}

const isDigit = (ch) => ch !== undefined && ch >= '0' && ch <= '9'

/**
 * @param {string} text
 * @param {{ final?: boolean }} [opts]   final：用户说完了，最后一段也算说完
 * @returns {{ clauses: Array<{ text:string, start:number, end:number }>, rest: { text:string, start:number } }}
 *   下标是 UTF-16 的。clauses 首尾相接，盖住 [0, rest.start)，每一段带着它后面的标点；rest 是还没说完的部分。
 *   只有标点和空格的不单独成段，并到前一段（开头的并到第一段）。只有改口的词或口头语的（“不对，”）、改口只说了一半的（“不是赵桂英，”）并到后一段；
 *   后面还没有说完的一段时留在 rest 里，说完了（final）又没有下文的才单独成段（“……，算了。”）。
 */
export function splitClauses(text, { final = false } = {}) {
  const s = String(text ?? '')
  const cuts = []
  let from = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    const boundary = HARD.has(ch)
      || (ch === ',' && !(isDigit(s[i - 1]) && isDigit(s[i + 1])))
      || (ch === '.' && !isDigit(s[i + 1]) && (i + 1 < s.length ? /\s/.test(s[i + 1]) : final))
    if (boundary) {
      // “1,”后面还没出来：可能是“1,280”
      if (ch === ',' && i + 1 === s.length && isDigit(s[i - 1]) && !final) break
      let j = i + 1
      while (j < s.length && (HARD.has(s[j]) || /[\s”’"')）》]/.test(s[j]))) j++
      cuts.push(j)
      from = j
      i = j - 1
      continue
    }
    if (i === from) continue
    const tail = s.slice(i, i + 16)
    const hit = CONNECTIVES.find((c) => c.re.test(tail) && (!c.word || /\s/.test(s[i - 1])))
    if (hit && isComplete(s.slice(from, i))) {
      cuts.push(i)
      from = i
      // 接续词自己不再拆（“and then”里的 then）
      i += hit.re.exec(tail)[0].length - 1
    }
  }
  if (final && from < s.length) cuts.push(s.length)

  const clauses = []
  let start = 0
  for (const end of cuts) {
    if (end <= start) continue
    const part = s.slice(start, end)
    if (countWords(part) === 0) {
      // 只有标点：并到前一段；开头的留给第一段
      if (clauses.length) { const last = clauses.at(-1); last.end = end; last.text = s.slice(last.start, end); start = end }
      continue
    }
    clauses.push({ text: part, start, end })
    start = end
  }

  const whole = []
  let open = null // 还在等后一段的开头
  clauses.forEach((c, i) => {
    const begin = open ?? c.start
    const text = s.slice(begin, c.end)
    if ((isLone(text) || isHalfRepair(text)) && !(final && i === clauses.length - 1)) { open = begin; return }
    whole.push({ text, start: begin, end: c.end })
    open = null
  })
  if (open !== null) start = open
  return { clauses: whole, rest: { text: s.slice(start), start } }
}

/** 去掉标点、空格，统一大小写和全角半角；at[i] 是第 i 个字在原文里的结束下标，from[i] 是开始下标。 */
function words(text) {
  const s = String(text ?? '')
  const out = []
  const from = []
  const at = []
  for (let i = 0; i < s.length;) {
    const ch = String.fromCodePoint(s.codePointAt(i))
    const next = i + ch.length
    // 小数点算字：“128.5”和“1285”不是一回事
    const point = ch === '.' && isDigit(s[i - 1]) && isDigit(s[next])
    if (point || !SKIP.test(ch)) {
      for (const c of ch.normalize('NFKC').toLowerCase()) { out.push(c); from.push(i); at.push(next) }
    }
    i = next
  }
  return { out, from, at }
}

/** 有几个字（不算标点和空格）。 */
export function countWords(text) {
  return words(text).out.length
}

/** 前 n 个字在原文里到哪儿为止（UTF-16 下标），后面紧跟着的标点和空格一起算上；n 超过总数时是全长。 */
export function offsetOfWords(text, n) {
  const s = String(text ?? '')
  if (!(n > 0)) return 0
  const { at } = words(s)
  if (n >= at.length) return s.length
  let end = at[n - 1]
  while (end < s.length && SKIP.test(s[end])) end++
  return end
}

/**
 * 新的部分从哪里开始。planned 是已经规划过的文字，text 是最新的整句。
 * 前面的字没变：从 planned 说到的地方开始。前面的字被改了：从改动所在的那个分句的开头开始（它和它后面的都算新的）。
 * @returns {number} text 里的 UTF-16 下标；没有新的时等于 text.length
 */
export function freshStart(planned, text, { final = false } = {}) {
  const s = String(text ?? '')
  const a = words(planned).out
  const b = words(s)
  let n = 0
  while (n < a.length && n < b.out.length && a[n] === b.out[n]) n++
  // 数字接着长（“128，”变成“128.5，”）是改了，不是多说了一段
  const grown = n === a.length && n > 0 && isDigit(a[n - 1]) && (isDigit(b.out[n]) || b.out[n] === '.')
  if (n === a.length && !grown) return offsetOfWords(s, n)
  // 新的整句比规划过的还短，前面一样：没有新的
  if (n === b.out.length) return s.length
  const changedAt = b.from[grown ? n - 1 : n]
  const { clauses, rest } = splitClauses(s, { final })
  const hit = clauses.find((c) => changedAt >= c.start && changedAt < c.end)
  return hit ? hit.start : rest.start
}

const CORRECTION_ZH = /(?<!是)不是|不对|错了|搞错|说错|弄错|等等|等一下|等下|等会|(?<![分级类特区识性个告差辨鉴])别(?![的人名处])|不要|不用|取消|撤回|撤销|算了|应该|还是|先不|换成别|改主意|[哦噢啊]不(?![错过])|不不/
/** 没有“不对”也是改口：一段话上来就是“换成郭明”“改成周五”（前面没有“把……”），或者“我说的是……”。 */
const MEANT_ZH = /我(?:刚才|刚刚|刚)?(?:是说|说的是|的意思是|指的是)/
const CHANGE_ZH = /(?:^|[，。；！？,.;!?\s])(?:那|那就|就|嗯|哦)?(?:换成|改成|换为|改为|换作)/g
/** 空格也可能只是夹着英文（“把 Title 改成 abc”）：这一段前面有“把、将”的不算。 */
const isBareChange = (s) => MEANT_ZH.test(s) || [...s.matchAll(CHANGE_ZH)].some((m) => {
  const before = s.slice(0, m.index + (/^[，。；！？,.;!?\s]/.test(m[0]) ? 1 : 0)).split(/[，。；！？,.;!?\n]/).at(-1)
  return !/[把将]/.test(before)
})
const CORRECTION_EN = /\b(?:no|nope|wait|actually|instead|cancel|don['’]?t|do not|never ?mind|scratch that|i mean|sorry)\b/i

/** 里面有没有改口的词。宁可多认：认错了只是那一步晚一点做。 */
export function hasCorrection(text) {
  const s = String(text ?? '').normalize('NFKC')
  return CORRECTION_ZH.test(s) || isBareChange(s) || CORRECTION_EN.test(s)
}

const HESITATION_ZH = /(?:^|[，。；！？,.;!?\s嗯啊呃额哎])(?:等等|等一下|等下|等会儿?|慢着|不对|不是|错了|先别|别别|哎呀|搞错了|说错了|算了|[哦噢]不(?![错过])|不不)/
const HESITATION_EN = /\b(?:wait|hold on|no no|scratch that|never ?mind|actually)\b/i

/** 像是要改口：先停住手，听听接下来怎么说。只认一段话开头的“等等、不对、算了”这类，“看看对不对”“等等级调整”不算。 */
export function isHesitation(text) {
  const s = String(text ?? '').normalize('NFKC').trim()
  if (!s) return false
  if (/^等等(?=级|人|号)/.test(s)) return false
  return HESITATION_ZH.test(s) || HESITATION_EN.test(s)
}
