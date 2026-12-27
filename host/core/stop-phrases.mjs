/**
 * 从用户定稿的一句话里认出“停”（contract：有事情在做时，用户的话本身就是“停”一类，语音前台不等模型反应，直接停）。
 * 也认“聊完了”：协议里没有“结束”的连接器（delegation 'native'），由语音前台从用户的话里兜底。
 *
 * 规则：去掉标点和语气词，再去掉开头的“你、先、快、请、OK”这类和结尾的“先、please、now”这类，剩下的必须整句由
 * 短语表里的短语拼成（“停停停”“等等，停一下”也算）。整句里有别的内容（“把停止按钮点一下”）就不算。
 * 宁可多停，不要漏停：停的代价是用户再说一遍，漏停的代价是它接着动用户的电脑。
 * 短语表里不放“不”“不要”“不用了”：它们和“停”拼起来是“不要停”“不用停”，意思正好相反。
 *
 * 另有四张表：停嘴、让它说、停手、继续。“先别说了”喊的是嘴，“先别点”喊的是手，
 * 混在一起就会把活也停了，或者反过来接着点。一段话先对这四张表（controlsOf），再对“停”（isStopSaid），最后才看像不像改口。
 */

import { isLone } from './clauses.mjs'

/** 停：说明里列的那些，加上几个意思一样的说法。 */
export const STOP_PHRASES = Object.freeze([
  '停', '停下', '停一下', '停止', '停住', '暂停', '别动', '别动了', '不要动', '住手', '等一下', '等等', '别弄了', '算了',
  'stop', 'stop it', 'wait', 'cancel', 'hold on', 'abort', 'halt', 'freeze', 'no', 'never mind', 'nevermind',
])

/** 聊完了。只在协议里没有 end_conversation 时用，比“停”严：“好了”“没事了”太常见，不算。 */
export const END_PHRASES = Object.freeze([
  '再见', '拜拜', '不聊了', '结束对话', '结束吧',
  'bye', 'bye bye', 'goodbye', 'good bye', 'see you',
])

/** 停嘴：清掉正在放的，之后只出字幕。手上的事不受影响。 */
const QUIET_PHRASES = [
  '别说了', '别说话', '别讲了', '别讲话', '别念了', '不用念了', '不要念了', '不用说了', '不要说了', '不用说话', '不要说话',
  '别出声', '不要出声', '别吭声', '别吵了', '安静', '安静点', '安静一点', '安静一下', '保持安静', '闭嘴',
  'be quiet', 'quiet', 'shut up', 'stop talking', "don't talk", 'stop speaking', 'hush',
]
/** 让它说：恢复出声。 */
const SPEAK_PHRASES = [
  '说吧', '接着说', '继续说', '说话', '讲吧', '接着讲', '继续讲', '可以说了', '可以说话了', '可以讲了', '可以出声了', '出声吧',
  'you can talk', 'you can speak', 'keep talking', 'go on talking', 'talk to me',
]
/** 停手：和“停”一样停下手上的事，但不打断它正在说的话。带“先”的“别动”也在这里；单独的“别动”照旧是“停”（手和嘴都停）。 */
const HANDS_PHRASES = [
  '先别点', '别点了', '先别动', '先别做', '别做了', '先别动手', '别动手', '先停手', '停手', '先别弄', '先不要点', '不要点了',
  '先不要动', '先不要做', '先不要弄', 'hands off', "don't click", "don't touch anything", 'stop clicking',
]
/** 继续：停着的事接着做。 */
const CONTINUE_PHRASES = [
  '继续', '继续做', '继续弄', '继续干', '继续操作', '接着做', '接着来', '接着弄', '接着干', '可以继续了', '可以接着做了', '往下做',
  'continue', 'go on', 'keep going', 'carry on', 'resume', 'go ahead',
]
/**
 * 表里去掉语气词之后只剩这几个字的，常是口头语：“别说，这个还真好用”“不用说，他肯定不来”。只有带着“了”“话”，或者前面有“先”才算停嘴。
 */
const AMBIGUOUS = new Set(['别说', '你别说', '您别说', '还别说', '不用说', '不要说'])

/** 语气词：整句里出现在哪儿都去掉。 */
const PARTICLES = new Set([...'啊呀吧呢嘛哦噢喔哎唉诶欸嗯啦哇呐哈喂了'])
/** 开头可以去掉的词（按 token 序列）。 */
const LEADING = [['你'], ['您'], ['请'], ['先'], ['快'], ['快', '点'], ['赶', '紧'], ['马', '上'], ['立', '刻'], ['立', '即'], ['给', '我'],
  ['please'], ['ok'], ['okay'], ['hey'], ['oh'], ['just'], ['oops']]
/** “聊完了”开头还可以有的客套。 */
const END_LEADING = [['好'], ['好', '的'], ['行'], ['那'], ['那', '就'], ['那', '好'], ['谢', '谢'], ['thanks'], ['thank', 'you'], ['alright'], ['all', 'right']]
/** 结尾可以去掉的词。 */
const TRAILING = [['right', 'now'], ['for', 'now'], ['thank', 'you'], ['先'], ['please'], ['now'], ['thanks']]

/** 原句（去掉空白和标点之后）超过这么多个字就不算“很短的一句话”。 */
const MAX_CHARS = 24

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/u

/** 规整成 token：每个汉字一个 token，每个拉丁单词一个 token。语气词去掉。 */
export function tokenize(text) {
  const s = String(text ?? '').normalize('NFKC').toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
  const tokens = []
  let word = ''
  const flush = () => { if (word) { tokens.push(word.replace(/^'+|'+$/g, '')); word = '' } }
  for (const ch of s) {
    if (CJK.test(ch)) {
      flush()
      if (!PARTICLES.has(ch)) tokens.push(ch)
    } else if (/\s/.test(ch)) {
      flush()
    } else {
      word += ch
    }
  }
  flush()
  return tokens.filter(Boolean)
}

function startsWith(tokens, seq, at = 0) {
  if (tokens.length - at < seq.length) return false
  return seq.every((t, i) => tokens[at + i] === t)
}

/** 一次去掉一个开头或者结尾的客套词，每去一次给出一版（第一版是原样），至少留一个 token。 */
function* stripped(tokens, leading) {
  let out = tokens
  while (out) {
    yield out
    const head = leading.find((seq) => out.length > seq.length && startsWith(out, seq))
    const tail = head ? null : TRAILING.find((seq) => out.length > seq.length && startsWith(out, seq, out.length - seq.length))
    out = head ? out.slice(head.length) : tail ? out.slice(0, -tail.length) : null
  }
}

/** 去掉开头和结尾的客套词，至少留一个 token。 */
const strip = (tokens, leading) => [...stripped(tokens, leading)].at(-1) ?? tokens

/** tokens 能不能整句切成 phrases 里的短语（每个短语已经 tokenize 过）。 */
function segmentable(tokens, phrases) {
  if (!tokens.length) return false
  const ok = new Array(tokens.length + 1).fill(false)
  ok[0] = true
  for (let i = 0; i < tokens.length; i++) {
    if (!ok[i]) continue
    for (const p of phrases) if (startsWith(tokens, p, i)) ok[i + p.length] = true
  }
  return ok[tokens.length]
}

const STOP_TOKENS = STOP_PHRASES.map(tokenize).filter((t) => t.length)
const END_TOKENS = END_PHRASES.map(tokenize).filter((t) => t.length)

const compactText = (text) => String(text ?? '').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '')
const compactLength = (text) => compactText(text).length

function matches(text, phrases, leading) {
  if (compactLength(text) > MAX_CHARS) return false
  const tokens = tokenize(text)
  if (!tokens.length) return false
  return segmentable(tokens, phrases) || segmentable(strip(tokens, leading), phrases)
}

// 长的先试：“那就”要整个去掉，不能先去掉“那”剩下“就”
const byLength = (list) => [...list].sort((a, b) => b.length - a.length)
const END_LEADING_ALL = byLength([...LEADING, ...END_LEADING])
/** 一段话前面可以有的客套（“好，继续。”“行了，别说了。”都是一段）。 */
const CONTROL_LEADING = END_LEADING_ALL

/** 改口的词后面直接跟着“先别”“停”，中间没有标点：“等一下先别点”。跟着“继续”“说吧”的不算：“等下继续”是过一会儿再说。 */
const RUN_ON = /^(\s*(?:不对|错了|算了|等等|等一下|等下|慢着))(?=先|别|不用|不要|停)/u

/**
 * 去掉分句时并到这一段前面的口头语、改口词：“等一下，先别点。”“不对，停。”“那个，先别说了。”都是一段，叫它做什么看后面那半。
 * 哪些算口头语由分句说了算（会并到后一段里的就是），免得两边各有一张表。中间没有标点的不去：“不是停下来，是慢一点”“那个停一下”
 * 说的是别的意思。
 */
export function withoutLeadIn(text) {
  const parts = String(text ?? '').replace(RUN_ON, '$1，').split(/(?<=[，。；！？,;!?])/u)
  while (parts.length > 1 && (isLone(parts[0]) || !/[\p{L}\p{N}]/u.test(parts[0]))) parts.shift()
  return parts.join('')
}

/**
 * 这一段是在叫停。短语表之外还认“停下来”，前面可以有客套、口头语、改口词（“行了，停一下。”“不对，停。”是一段）。话没说完时
 * 能不能当真，看 isSureStop。
 */
export function isStopSaid(text) {
  return matches(withoutLeadIn(text).replace(/停下来/g, '停下'), STOP_TOKENS, CONTROL_LEADING)
}

const CONTROL_TOKENS = Object.entries({ quiet: QUIET_PHRASES, speak: SPEAK_PHRASES, hands: HANDS_PHRASES, continue: CONTINUE_PHRASES })
  .flatMap(([kind, phrases]) => phrases.map((p) => ({ kind, tokens: tokenize(p) })))
  .sort((a, b) => b.tokens.length - a.tokens.length) // 长的先试：“继续说”不是“继续”加“说”

/**
 * 一段话（splitClauses 切出来的一段）整段是四张表里的话：按说的次序给出是哪几种（“别说了接着做”是停嘴加继续），不是就是 null。
 * @returns {Array<'quiet'|'speak'|'hands'|'continue'>|null}
 */
export function controlsOf(text) {
  const said = withoutLeadIn(text)
  if (compactLength(text) > MAX_CHARS || AMBIGUOUS.has(compactText(said))) return null
  for (const tokens of stripped(tokenize(said), CONTROL_LEADING)) {
    const kinds = kindsOf(tokens, 0, new Map())
    if (kinds) return kinds
  }
  return null
}

/** 从第 i 个 token 起，剩下的整个由表里的短语拼成：依次是哪几种；拼不成是 null。 */
function kindsOf(tokens, i, memo) {
  if (i === tokens.length) return i ? [] : null
  if (memo.has(i)) return memo.get(i)
  let found = null
  for (const p of CONTROL_TOKENS) {
    if (!startsWith(tokens, p.tokens, i)) continue
    const rest = kindsOf(tokens, i + p.tokens.length, memo)
    if (rest) { found = [p.kind, ...rest]; break }
  }
  memo.set(i, found)
  return found
}

/** 话还没说完，刚说到这儿：后面可能是让它停嘴（“先别”接着“说了”）。这时先别把手也停住，等一等再看。 */
export function mayBeQuiet(text) {
  return [...stripped(tokenize(text), CONTROL_LEADING)].some((tokens) => tokens.length > 0
    && CONTROL_TOKENS.some((p) => p.kind === 'quiet' && p.tokens.length > tokens.length && startsWith(p.tokens, tokens)))
}

/** 说到这几个字就能断定是让它停嘴，不用等这一段说完：它正说着，多念一秒都嫌长。“安静”不算，可能是“安静模式”。 */
const SURE_QUIET = /别说了|别说话|别讲了|别讲话|别念了|不用念了|别出声|别吭声|闭嘴|shut\s+up|be\s+quiet|stop\s+talking/iu

export function isSureQuiet(text) {
  return Boolean(controlsOf(text)?.includes('quiet')) && SURE_QUIET.test(String(text ?? '').normalize('NFKC'))
}

/**
 * 不要它做了：“不用了”“好了，不用做了”“算了不弄了”。不进上面的表，因为只看这一段定不下来：话到这儿就完了才是停手，后面还有别的
 * （“不用了，改成研发一部”）是改口；手上没有事的时候只是一句闲聊。什么时候算，由 ./clause-dispatch.mjs 定。
 * “了”不能省：光一个“不用”，后面多半还有话（“不用发送，存草稿就行”）。
 */
const CALLED_OFF = /^(?:好[的了吧]?|行了?|[嗯呃啊哦]|那就?)*(?:(?:算|不用|不用做|不用弄|不做|不弄)[了啦][吧啊呀哈哦嘛呢]*)+$/u

export function isCalledOff(text) {
  return CALLED_OFF.test(compactText(withoutLeadIn(text)))
}

/**
 * 这一段叫它先别做的是什么：“先别点导出”是“点导出”；整段就是停嘴、停手的是空字符串（什么都别说、都别做）；不是这种话是 null。
 */
export function heldOff(text) {
  const controls = controlsOf(text)
  if (controls) return controls.some((k) => k === 'quiet' || k === 'hands') ? '' : null
  return /先(?:别|不要|不用|甭)(.+)$/su.exec(String(text ?? '').normalize('NFKC'))?.[1] ?? null
}

/** 说到这几个字就能断定，后面再接什么字也不会变成别的意思。 */
const SURE_STOP = /停下|停一下|停住|住手|别动了|别弄了|不要动了|停[^\p{L}\p{N}]*停|\bstop\s+(?:it|now|right\s+now|stop)\b/iu

/**
 * isSureStop：话还没说完，但已经能断定是叫停。单独的“停”“停止”“暂停”“别动”不算：
 * 后面可能是“停用这个账号”“暂停音乐”“别动那个文件”，要再等一等（怎么等见 host/voice/front/clause-dispatch.mjs）。
 */
export function isSureStop(text) {
  return isStopSaid(text) && SURE_STOP.test(String(text ?? '').normalize('NFKC'))
}

/** 这句话本身就是“聊完了”一类。 */
export function isEndPhrase(text) {
  return matches(text, END_TOKENS, END_LEADING_ALL)
}

/** 这句话以道别收尾：“没别的事了，再见。” */
export function saysGoodbye(text) {
  const last = String(text ?? '').split(/[，。！？、；,.!?;\s]+/u).filter(Boolean).at(-1)
  return Boolean(last) && (isEndPhrase(last) || isEndPhrase(text))
}
