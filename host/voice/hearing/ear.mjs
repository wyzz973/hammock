/**
 * 把本机听写（音频进程的 ear、heard）和语音模型的转写拼成一份“说到此刻的话”。
 *
 * 两边各有长短。转写准，但比人说话晚 1 到 2 秒，逗号还要等下一个字出来才有；听写在停顿 0.2 秒之后就有字，但会写同音字、
 * 几乎不写逗号。所以：字用转写的，转写还没说到的才用听写的；在哪儿断句，两边谁先知道听谁的。
 *
 *   addHeard(heard, text, { lost, knows })   听写又定稿了一段，接到这句话听到的后面
 *   mergeHeard({ text, heard })              转写和听写拼成一份
 *   otherHearing(text, heard)                交给会话的字和听写有出入时，听写写的是什么（intent 的 heard，给规划模型对照）
 *   stopInstead(text)                        整句是“听一下”这个音的，写回“停一下”
 *
 * 纯函数，没有状态。哪一段算哪一句话、哪些不能听，由 ../front/clause-dispatch.mjs 定。
 *
 * @typedef {{ text:string, holes:number[] }} Heard
 *   text 是听写从这句话开头听到的全部，说全了的一段后面有逗号；holes 是没听全的地方（text 里的下标）：那里少了几个字，不知道是什么
 */

import { countWords, isComplete, isHesitation, splitClauses } from '../../core/clauses.mjs'
import { sameSound, soundTail, sounds } from '../../core/sound.mjs'
import { controlsOf, isCalledOff, isStopSaid } from '../../core/stop-phrases.mjs'

/** @type {Heard} */
export const NOTHING_HEARD = Object.freeze({ text: '', holes: Object.freeze([]) })

/** 对齐花的时间是字数的平方（300 字约 18 毫秒，每次更新都要对一遍）。一句话说了这么长是在口述，不差那一两秒。 */
const MAX_CHARS = 300

/** 首尾的标点和空格。只列断句用的：“50%”的百分号、“”里的引号不能去掉。 */
const HEAD = /^[\s，。、；：！？…,.;:!?]+/u
const TAIL = /[\s，。、；：！？…,.;:!?]+$/u
const ENDED = /[，。；！？,.;!?]\s*$/u

/**
 * 停在这些地方的，后面还有话。逗号是转写听懂了才断的，停顿只是停顿：人常常在数字、名字前面停一下（“改成……一百二十八点五”
 * “打开……计算器”）。所以在 isComplete 之外再严一点：错当成没说全，只是等转写，慢一两秒；错当成说全了，会把半句话交出去。
 */
const MORE_TO_COME = [
  // 动作要带一个结果（“点完成”“点生成”不在里面）
  /(?:改|换|设|设置|调|变|选|标|标记|命名|记|写|填)(?:成|为|作)$/,
  // 整段只有一个要带东西的动词，或者只有方向
  /^(?:请|帮我|麻烦|你|那|嗯|再|先|也|然后|接着|最后|并且)*(?:打开|点开|点击|选择|搜索?|查找?|找|输入|填写|写|回复|转发|发给|切换|[往向朝][上下左右])$/,
  // 后面跟的是原话：“回复陈晨说……”“备注写……”
  /(?<![小听再据解])说$|(?<![填编改重听手点按])写[上着]?$/,
  /^(?:please\s+|and\s+|then\s+|now\s+)*(?:open|click|tap|press|select|choose|type|search|find|set|change|switch|scroll|reply|send)$|\b(?:to|for|the|an?|in|on|of|with|and|or|as|into|at|my)$/i,
]

/** 开头的口头语。两边听得常不一样（“那个”写成“这个”，“嗯”有时没有），对不上时去掉它再对一遍。 */
const FILLER = /^(?:那个|这个|就是|然后呢?|好的|对了|[嗯呃啊哦噢喂那好行对]|[\s，。、…,.])+/u
const bare = (text) => text.replace(FILLER, '')
/** heard 比 said 多听到了什么（见 sound.mjs）；对不上是 null。 */
const beyond = (said, heard) => soundTail(said, heard) ?? soundTail(bare(said), bare(heard))

/**
 * 听写又定稿了一段。停顿的地方就是一段的结尾：说全了的补一个逗号，没说全的直接和后一段连起来（“把冯洋的金额”停一下，再“改成 128.5”）。
 * 它自己写在末尾的句号不算数：定稿是我们按停顿逼它给的，它总会写一个。
 * @param {Heard} heard
 * @param {string} text
 * @param {Object} [o]
 * @param {boolean} [o.lost]    这一段不能听（我们正在出声，可能是回声）：只记下这里少了一段
 * @param {(piece:string) => boolean} [o.knows]   本机直接认得出：按字面像没说完的（“全选”“剪切”，“下一页”写成的“下一也”），认得出就是说完了
 * @returns {Heard}
 */
export function addHeard(heard, text, { lost = false, knows = () => false } = {}) {
  if (lost) return { text: heard.text, holes: [...heard.holes, heard.text.length] }
  let piece = String(text ?? '').replace(HEAD, '').replace(TAIL, '')
  if (countWords(piece) === 0) return heard
  // 单独一个“停”常写成“婷”“听”：只有这一个音的，就是在叫停
  if (sounds(piece).every((x) => sameSound(x.s, '停'))) piece = '停'
  let out = heard.text
  if (out && !ENDED.test(out)) out += joint(heard, piece)
  out += piece
  const { rest } = splitClauses(out)
  // 只有口头语、改口的词（“嗯”“不对”）时补上逗号也不会单独成段，后面接着说的看得出是从那儿开始的
  const filler = splitClauses(`${rest.text}，`).clauses.length === 0
  if (filler || saidAll(lastPart(rest.text), knows)) out += '，'
  return { text: out, holes: heard.holes }
}

/**
 * 整句就是“停一下”“停下来”这个音的，写回“停”。只差一个声调，听写和转写都爱往“听一下”写：2026-12-25 两条合成的“停一下”里有一条，
 * 本机和 MOSS 的两条路全写成了“听一下”。手上有事的时候才该用：没有事时，“听一下”就是听一下。长短不变。
 */
export function stopInstead(text) {
  const t = String(text ?? '')
  const m = /^([\s\p{P}]*)(\p{Script=Han})((?:一下|下来?)?[\s\p{P}]*)$/u.exec(t)
  return m && sameSound(m[2], '停') ? `${m[1]}停${m[3]}` : t
}

/** 前一段没说全，后一段怎么接。 */
function joint(heard, piece) {
  // 说到一半改了主意（“再把……不对”“再把……先别说了”），或者中间少了一段：不是接着说的
  if (isHesitation(piece) || isStopSaid(piece) || controlsOf(piece) || isCalledOff(piece) || heard.holes.at(-1) === heard.text.length) return '，'
  return /[a-z0-9]$/i.test(heard.text) && /^[a-z0-9]/i.test(piece) ? ' ' : ''
}

function saidAll(piece, knows) {
  // “安静点”“你说吧”就是说全了。“先别点”停一下，后面还可能是“……导出”：不补逗号，手先停住（hold），是不是真的停手再等一小会儿
  const controls = controlsOf(piece)
  if (controls) return !controls.includes('hands')
  if (isStopSaid(piece)) return true
  return (isComplete(piece) && !MORE_TO_COME.some((re) => re.test(piece))) || knows(piece)
}

/** 最后一个断句的标点之后的那一截（“1,280”“128.5”里的不算）。 */
const lastPart = (text) => text.split(/[，。；！？;!?]|[,.](?!\d)/u).at(-1).trim()

/**
 * 转写和听写拼成一份，之后照常切分句。没有多听到什么、或者两份对不上，就是转写自己。
 * @param {{ text:string, heard:Heard }} p   text 是还没定稿的转写（定稿了就不用听写了）
 * @returns {{ text:string, used:boolean }}  used：听写派上了用场（多听到了字，或者先知道了在哪儿断句）
 */
export function mergeHeard({ text, heard }) {
  const alone = { text, used: false }
  const { rest } = splitClauses(text)
  const said = text.slice(0, rest.start)
  if (!heard.text || said.length > MAX_CHARS) return alone
  const units = unitsOf(tailOf(said, heard))
  if (!units.length) return alone

  // 转写里没断句的几个字，已经说到听写这一段的结尾了：字用转写的，只借听写的断句
  let out = said
  let left = rest.text
  while (units.length) {
    const own = reached(left, units[0])
    if (own === null) break
    out += own + (ENDED.test(units.shift()) ? '，' : '')
    left = left.slice(own.length).replace(HEAD, '')
  }
  const more = units.join('')
  // 转写还没说到的：接上听写的。转写已经有的几个字和它说的不是一回事，就不接
  if (more && agrees(left, more)) return { text: out + more, used: true }
  return { text: out + left, used: out !== said }
}

/** 转写说完的部分之后，听写还多听到了什么。没听全的地方之后的不能用，除非转写已经说过了那里：少的可能正好是“不要”。 */
function tailOf(said, heard) {
  const at = reachedAt(said, heard)
  if (at === null) return ''
  const covered = heard.text.slice(0, at).replace(TAIL, '').length // 转写说到的最后一个字
  const hole = heard.holes.find((h) => h >= covered)
  return heard.text.slice(at, hole)
}

/** 转写说完的部分，说到了听写的哪儿（heard.text 的下标）；对不上是 null。 */
function reachedAt(said, heard) {
  const tail = beyond(said, heard.text)
  if (tail !== null) return heard.text.length - tail.length
  // 从头对不上：转写可能已经说过了没听全的地方。从那之后的听写，找转写里的哪一段开始对得上
  const starts = heard.holes.length ? splitClauses(said).clauses.map((c) => c.start) : []
  for (const hole of heard.holes.toReversed()) {
    const part = heard.text.slice(hole)
    for (const start of starts) {
      const more = soundTail(said.slice(start), part)
      if (more !== null && more.length < part.length) return heard.text.length - more.length
    }
  }
  return null
}

/** 一段一段地看；最后可能有一段还没说全。 */
function unitsOf(tail) {
  const { clauses, rest } = splitClauses(tail)
  const units = [...clauses.map((c) => c.text), rest.text].filter((u) => countWords(u) > 0)
  // 开头单独一个字是对齐剩下的（“切到待审批”听写多写了一个“的”），不成一段
  if (units.length && countWords(units[0]) < 2 && !isStopSaid(units[0])) units.shift()
  return units
}

/** 转写里没断句的几个字说到这一段的结尾了没有。说到了：其中属于这一段的部分；还没有、或者对不上：null。 */
function reached(left, unit) {
  if (countWords(left) === 0) return null
  const over = soundTail(unit, left)
  if (over === null || (over === '' && soundTail(left, unit) !== '')) return null
  const own = left.slice(0, left.length - over.length).replace(TAIL, '')
  return sameSound(lastWord(own), lastWord(unit)) ? own : null
}

const lastWord = (text) => sounds(text).at(-1)?.s ?? ''

/** 转写听到了这些字、听写没有：一个音的“停”它常常漏掉，“不”“别”漏了意思就反了；数错了就是另一行。 */
const NO_SLIP = /[^\p{Script=Han}]|[停等别不没先算慢零〇一二两三四五六七八九十百千万]/u

/**
 * 转写里没断句的几个字，是不是听写接下来那些话的开头。只有一两个字时错一个不算矛盾：听写把“勾选”写成“高选”是常事，
 * 真的说了两件不同的事，后面很快就看得出来。
 */
function agrees(left, more) {
  if (beyond(left, more) !== null) return true
  const [mine, theirs] = [sounds(bare(left)), sounds(bare(more))]
  const wrong = mine.filter((m, i) => !theirs[i] || !sameSound(m.s, theirs[i].s))
  return mine.length <= 2 && wrong.length <= 1 && !wrong.some((m) => NO_SLIP.test(m.s))
}

const written = (text) => sounds(text).map((x) => x.s)

/**
 * 同一句话的两份听写各有各的错字：转写把“只看”写成“知判”，听写写对了；听写把“勾上”写成“高尚”，转写写对了。把另一份也给
 * 规划模型，两份对着看认得出原话。只差标点、少听了一截、长短差得多的不给：那时它帮不上忙，只会添乱。
 * @param {string} text   交给会话的字
 * @param {Heard} heard
 * @returns {string|null}
 */
export function otherHearing(text, heard) {
  const other = heard.text.replace(TAIL, '')
  if (!other || heard.holes.length || other.length > MAX_CHARS) return null
  const [mine, theirs] = [written(text), written(other)] // 数字写法不同（“一百二”和“120”）不算出入
  if (!mine.length || mine.join(' ') === theirs.join(' ')) return null
  return Math.abs(mine.length - theirs.length) <= Math.max(2, mine.length * 0.3) ? other : null
}
