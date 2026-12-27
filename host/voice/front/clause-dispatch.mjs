/**
 * 边听边做时，用户的话怎么一段一段地交给会话（contract “语音前台”的“边听边做”）。
 *
 * 一句话从开口到定稿：
 *
 *   开口                  summon（一句一次）：会话先把窗口看好
 *   新说完一段            还没交过：localCommand(这一段) 认得就交；认不得问 judge(已经说完的部分)，'task' 交，'chat' 等下一段再问
 *                         已经交过：不再问，直接更新
 *                         → intent { final: false, turnId, text: 从这句话开头到最后一个说完的分句 }
 *   像要改口              hold：会话先停住手（同一处只发一次）。还没成句的最后几个字：先交说完的再 hold；新说完的一段里：先 hold 再交
 *   最后几个字是“停”      立刻走现有的停止流程，不等定稿
 *   说给我们听的一段      “先别说了”“你说吧”“先别点”“继续”：照办，不问判定，不当成改口（见下）
 *   一直在说、没说完一段  每 5 秒把上一条 intent 原样再给会话一次，免得它以为断了
 *   定稿                  已经交过：intent { final: true, 整句 }；没交过：本机认得就交，认不得问 judge 整句，'task' 交
 *   不算数                已经交过的发 retract：不是对它说的（aside）、没听完就断了（dropped）
 *
 * 几条容易弄错的：
 *   同一句同一时刻只有一次判定在途。判的时候又说完了一段、或者定稿了：等结果出来，用最新的文字接着做该做的。
 *   转写会回头改前面的字：每次都给全的、照最新的给；和上次给的一样就不发。
 *   都排在 summon 后面，一条一条发。排着的时候又更新了就只发最新的一条。停不排队。
 *   定稿有两个来源（user_text 的 final、user_turn），先到的算数，后到的不重复发。不等 user_turn 才交：短口令只有定稿，
 *   等它要多花 0.3 到 0.5 秒；它后来说“不是对我说的”就收回。那其实是“它没有回应”，所以叫它别说话、先别做的时候不信（#unheeded）。
 *   交出去的文字从这句话的开头算起、不加工：会话按它认得出还是同一句，外壳按它画到哪儿为止是听清了的。
 *   没说完的一句，会话 15 秒没收到新的就收回，之后不再认这个编号。他停了那么久又接着说：换一个编号从头交（#renew）。
 *
 * 停嘴和停手是两件事（四张表在 ../../core/stop-phrases.mjs）。每一段先对这四张表，再看是不是“停”，最后才看像不像改口：
 *   停嘴、让它说          说完这一段就照办（“先别说了”不用等说完）；手上的事一点不受影响
 *   停手（“先别点”）      和“停”走同一条路，只是不清它正在说的话；“先别点导出”不是整段对上，照改口处理
 *   继续                  有停着的事就 resume；手上正做着就不用管；都不是，就是一句平常的话，照样判。
 *                         “……点批量通过，停一下。”常常一次就全到了，会话只听到前半句就停了：剩下的几段记在这里（#left），
 *                         跟在 resume 后面当新的一句交。停的时候只发停，不趁机补给它：万一次序乱了，喊停反而让它做了下去
 *   整句都是这些的不交给会话；和别的事混在一句里时，交出去的文字照样从句首给全，只是不拿这几段去问判定。
 *   “先别”两个字还分不清：它刚才在出声，多半是“先别说了”，等下一次更新；它没出声，先停住手。
 *   “不用了”“算了不弄了”   手上有事、或者刚停下不久：先停住手，这句话到此为止才当停手；后面还有别的是改口，照常交。没有事时是闲聊，
 *                         也不用问判定（判定五次里有三次认对）。它正问着用户什么时，这是回答，照常交
 *
 * 本机听写（音频进程的 ear）：转写比人说话晚一两秒，听写在停顿 0.2 秒之后就有字。它只多做一件事：没定稿时，
 * 把它先听到的接在转写后面（../hearing/ear.mjs），再走上面同一条路；只有 #cut 知道字是哪儿来的。没有它、或者它坏了，一切照旧。
 *   哪一段算哪一句：往回推 silenceMs 是这一段说完的时刻；上一句停口之前说完的、上一句停口时已经在听的那一段，都是上一句的。
 *   语音模型还没报开口就先留着，1 秒之内开口了再算。报开口比真的开口晚 0.35 到 0.85 秒，“停”这种短的话说完了它才报，所以
 *   比开口早 1 秒之内的也算这一句。
 *   我们正在出声（或者停声不到 0.3 秒）时听到的可能是回声，不算；段号跳了，是中间有一段它没听成。两种都一样：后面的也先不用，等转写
 *   说过了那里再说，漏掉的可能正好是“不要”。
 *   给外壳的字只用转写：听写先交出去的部分，等转写说到了再回显（#show）。
 *
 * 只听不说（档案 on-device，docs/dev/screen.md 第 4 节；io 里有 worth 就是）：没有语音模型，字只有本机听写这一份。两样不一样——
 *   不问判定：说完一段就交，是不是叫它做事由会话那边看着画面判断。只有口头语不交，也不为它召唤（worth，./filler.mjs）。
 *   它问了什么，只看得到字幕：最近一句是问句，接下来的话就是回答（和 #asking 一样看待，见 #awaiting）。
 *   字跟着嘴走：没定稿的字也送进来，update 的 stable 是到第几个字为止不会再变。后面的会回头改，所以一个字都不交，只用来早一点
 *   停住手、停下来（“不对”“停”），认错了不过是停一小会儿。
 *   每个停顿都交：停在哪儿就交到哪儿，按字面没说全的（“把冯洋的金额”“全选”）也交，会话先问起来。
 *
 * 这里只决定“现在该发什么”。外壳端口、判定、计时、轨迹都由 VoiceFront 通过 io 给，所以每条规则都能用假的来测。
 *
 * @typedef {Object} ClauseIO
 * @property {() => number} now
 * @property {(fn:() => void, ms:number) => unknown} timer
 * @property {(handle:unknown) => void} clearTimer
 * @property {(fn:() => unknown) => void} enqueue        排在这次对话要交的事后面，一件做完再做下一件
 * @property {() => void} summon                         以外壳的名义发 summon
 * @property {(msg:Object) => Object} up                 以外壳的名义交给会话；返回规整过的那条消息
 * @property {(msg:Object) => void} toShell
 * @property {(text:string, opts:{ ctl:AbortController, turnId:string, partial:boolean, context:Object }) => Promise<{verdict:'task'|'chat', ms:number, timedOut:boolean, aborted:boolean}>} judge
 *           不抛错：出错、超时、被中止都是 'chat'
 * @property {(text:string) => boolean} local            这一段本机直接认得出
 * @property {(text:string) => boolean} [worth]          只听不说时才有：这几个字值不值得交（不是口头语）。有它就不问 judge
 * @property {() => boolean} busy                        会话正在做事
 * @property {(p?:{ final:boolean }) => boolean} blocked   确认期间、正在结束对话：没交过的话不提前交。final：这句话已经说完了
 * @property {(text:string, opts:{ partial:boolean, hands:boolean }) => void} stop   现有的停止流程（立刻发 stop，清掉它没说完的声音）；
 *           hands：只停手，正在说的让它说完
 * @property {(on:boolean) => void} quiet                停嘴（true）、让它说（false）
 * @property {() => boolean} hushed                      现在是停嘴的（用户说的，或者点了光珠）
 * @property {() => boolean} resumable                   有停着的事，说“继续”就能接着做（用户接手了、出错停下了，或者刚停下不久）
 * @property {(text:string, opts:{ first:boolean, final:boolean, turnId:string }) => void} handed   交出去一次（记账和轨迹）
 * @property {() => number} sounded                       我们自己的声音最近响到什么时候：正在出声就是现在，没出过声是 -Infinity
 * @property {(name:string, attrs:Object) => void} trace
 */

import { countWords, freshStart, isHesitation, splitClauses } from '../../core/clauses.mjs'
import { retells, soundTail, sounds } from '../../core/sound.mjs'
import { NOTHING_HEARD, addHeard, mergeHeard, otherHearing } from '../hearing/ear.mjs'
import { looksLikeGuide, matchEarly, similarTurn } from './early-dispatch.mjs'
import { compact } from './intent-text.mjs'
import { controlsOf, heldOff, isCalledOff, isStopSaid, isSureQuiet, isSureStop, mayBeQuiet, withoutLeadIn } from '../../core/stop-phrases.mjs'

/** 只留最近几句：模型隔一两秒才把同一句交来，有时隔了好几句才补交，要认得出来。 */
const KEEP_TURNS = 20
/** 报了开口却一直没有字（咳了一声）：这么久之内又报一次算同一次，再久就是新的一句。 */
const BLANK_MS = 2000
/** 没有编号的协议把同一句的定稿又发了一遍：隔这么久之内的不算新的一句。 */
const REPEAT_MS = 1000
/** 最后只有一个“停”字：后面可能还有字（“停用这个账号”）。先让会话停住手，这么久没有别的字才当真。转写半秒到一秒更新一次。 */
const STOP_SETTLE_MS = 1000
/** 用户已经收声了：定稿再过 0.1 到 0.2 秒就到，不用等那么久。 */
const STOP_SETTLE_SILENT_MS = 400
/** 我们听到“停”的原话就停了，模型隔一两秒还会跟着调一次 stop：这么久之内的第一次当作回声。 */
const STOP_ECHO_MS = 8000
/** 判定时带上“上一句”：只带这么久之内交出去的。 */
const PREVIOUS_MS = 60_000
/** 这句话还没定稿、这么久之内还有新字：算他还在说。 */
const TALKING_MS = 2000
/** 他还在说、只是没有新说完的一段：隔这么久把上一条原样再给会话一次。 */
const AGAIN_MS = 5000
/** 没说完的一句，会话 15 秒没收到新的就收回。留 1 秒余量，免得两边前后脚。 */
const LAPSED_MS = 14_000
/** 听写听到了、语音模型还没报有人在说话：先留这么久。报开口可以晚这么多。 */
const EAR_WAIT_MS = 1000
/** 我们停声之后这么久之内，听到的还可能是自己的尾音。 */
const EAR_ECHO_MS = 300
/** 漏听了一截之后，这么久之内来的转写还是漏听之前说的：转写比说话慢半秒多。他看到字幕再重说，要更久。 */
const CUT_LAG_MS = 1000
/** 改口的同一处，转写和听写的写法不同时会差一两个字（多一个“嗯”、少一个“的”）。 */
const SAME_SPOT = 2

/** 要结束对话了。 */
const LEAVING = /再见|拜拜|回见|没事了|没别的|就这样吧|先这样|不聊了|\bbye\b/i
/** 他说的就是同样的事再来一次。 */
const ONCE_MORE = /再(?!见|说)[来做点弄搞试发导按翻滚走跑改勾选]|又(?:来|要)|重(?:新|来|做|复)|[一两二三几][次遍]|\b(?:again|repeat|once more)\b/i
/** 它这么久之内还在出声：这时说到“先别”，多半是“先别说了”。 */
const TALKED_MS = 3000
/** 只听不说时，它在屏幕上问了一句，这么久之内说的算回答。没有量过。 */
const ASKED_MS = 30_000
/** 停下的那一句里没交完的几段留这么久，和会话留着停下的那件事一样。 */
const LEFT_MS = 60_000

/**
 * 像是要改口。“不用了”后面多半跟着改成什么；英文单独的“no”也算：“no, the other one”是改口，不是叫停。
 * 四张表里的不算：“先别说了”不是改口。
 */
const wavering = (text) => !controlsOf(text) && (isHesitation(text) || isCalledOff(text) || /^\s*no\b/i.test(String(text ?? '')))
/**
 * 这一段是在叫停：'all' 手和嘴都停（“停”），'hands' 只停手（“先别点”），null 不是。
 * 四张表在前：“先别动”去掉客套的“先”就成了“别动”，要先认成停手。
 */
function stopKind(text) {
  const controls = controlsOf(text)
  if (controls) return controls.lastIndexOf('hands') > controls.lastIndexOf('continue') ? 'hands' : null
  return isStopSaid(text) ? 'all' : null
}
/** 停在这几个字上：后面接的是不要做什么，光听前半句意思正好反过来。 */
const NOT_WHAT = /(?:不要?|不用|别)[\s\p{P}]*$/u
/** 停下来的这几个字里还没有说到是什么：“再把”“那就点”“打开”。 */
const NO_OBJECT = /^(?:请|帮我?|麻烦|你|那|就|也|嗯|再|先|然后|接着|最后|并且|把|将|给|在|到|点[开击]?|按|选择?|勾选?|打开|搜索?|找|输入|填写?|写|切换|换成|改成|please|and|then|now|open|click|tap|press|select|type|search|find|set|change|switch|to|the|a)+$/iu
/**
 * 停了一下、字也定了，只是按字面没说全（“把冯洋的金额”“全选”）。也交，除非问不出什么：只有一个字的、
 * 还没说到是什么的、只有改口的词或者改口只说了一半的（“不对，是”“不是张三发来的”），和停在“不要”上的。像“停”的不在这里：有别的路。
 */
const worthTrying = (text) => countWords(text) > 1 && splitClauses(`${text}，`).clauses.length > 0
  && !NO_OBJECT.test(compact(text)) && !NOT_WHAT.test(text) && !halting(text) && !wavering(text.split(/[，,。]/u).at(-1))
/** 说到一半的“停”。“等等”“算了”后面多半还有话，归改口（先停住手），整句说完了才算叫停。“不对，停一下”看后面那半，是叫停。 */
const halting = (text) => stopKind(text) !== null && !wavering(withoutLeadIn(text))

/** 连着的两个字，一对一对的。 */
const pairs = (text) => Array.from(compact(text)).map((ch, i, all) => ch + (all[i + 1] ?? '')).slice(0, -1)
/** later 这句话里有没有 base 没说过、而 request 用上了的东西（两个字连着的算）：“第二封”之于“打开张三的第二封邮件”。 */
function brings(later, base, request) {
  const [had, asked] = [compact(base), compact(request)]
  return pairs(later).some((p) => asked.includes(p) && !had.includes(p))
}

/**
 * 这句话里叫它先别说、先别做。先别做的正是这句话前面叫它做的（“点批量通过，等等，先别点通过”），不算：那一步多半撤不回来，
 * 照旧收回最稳当。
 */
function askedToHoldOff(text) {
  return splitClauses(text, { final: true }).clauses.some((c) => {
    const what = heldOff(c.text)
    const before = compact(text.slice(0, c.start))
    return what !== null && !pairs(what).some((p) => before.includes(p))
  })
}

export class ClauseDispatch {
  #io
  #ids
  /** 最近几句，最新的在最后。matchEarly 也看它（turnId、text、at、state 四个字段）。 */
  #turns = []
  /** true 在说，false 停口了，null 这个协议没报过。 */
  #speaking = null
  /** 有一件事开着：交出去了，会话还没说完成、停下。没说完时会话手上可能没有步骤（状态是 listening），只看状态会以为它闲着。 */
  #open = false
  /** 会话停下来等用户回答（ask_user）。 */
  #asking = false
  /** 只听不说时，它最近在屏幕上问用户的时刻。 */
  #askedAt = -Infinity
  #previous = null
  #echo = null
  /**
   * 停下的那一句里会话还没听到的几段：{ turn, at, before, text, sure }。before 是更早一句还没交出去的，sure 是这句已经判过要做。
   * 交了新的事就不留了。
   */
  #left = null
  #heardAt = -Infinity
  /**
   * 本机听写：last 是见过的最大的段号，done 是上一个定稿的（还没有过是 null：对话开始时不一定从 0 数），echo 是听到了我们自己声音的那一段，
   * waiting 是语音模型还没报开口时听到的。段号只往上走，音频进程重启过也是。
   */
  #ear = { last: -1, done: null, echo: -1, waiting: [] }
  #closed = false

  /**
   * @param {{ io: ClauseIO, ids?: { conn:number, made:number } }} deps
   *   ids：编号用的计数，跨对话共用一份（同一个会话会收到好几次对话的话，编号不能撞）
   */
  constructor({ io, ids = { conn: 0, made: 0 } }) {
    this.#io = io
    this.#ids = ids
  }

  /** 有事开着（正在做，或者交出去了还没完）。 */
  get engaged() { return this.#io.busy() || this.#open }
  /** 他还没说完：到这个时刻都没有新字才算停了。没有在说的就是 -Infinity。 */
  get talkingUntil() {
    const t = this.#turns.at(-1)
    return t && !t.final && (t.text || t.heard.text) ? t.at + TALKING_MS : -Infinity
  }
  /** 最近一次听到用户的字的时刻。 */
  get heardAt() { return this.#heardAt }
  /** 只听不说时，这几个字要不要理会：口头语不用。它正问着用户什么的时候，“嗯”就是回答。 */
  heeds(text) { return !this.#io.worth || this.#awaiting || this.#io.worth(text) }
  /** 在等用户回答。 */
  get #awaiting() { return this.#asking || this.#io.now() - this.#askedAt < ASKED_MS }

  // ───────────── 连接 ─────────────

  /** 接上了一条语音连接。模型的句子编号每条连接从头数（MOSS 是 "1"、"2"……）：旧的编号从此对不上号。 */
  connected() {
    this.#ids.conn++
    this.#speaking = null
    // 旧连接上的话不会再有下文。留着它们，是因为模型看了前情摘要可能又把同一件事交一遍
    for (const t of this.#turns) {
      t.turnId = null
      t.itemId = null
      t.turned = true
      if (!t.final) this.#finalize(t)
    }
  }

  /** 连接断了、要换连接、对话结束：没听完的话不算数。已经定稿的不动，文字是全的。 */
  dropped() {
    for (const t of this.#turns) if (!t.final) this.#retract(t, 'dropped')
    this.#speaking = null
    this.#ear.waiting = []
  }

  /** 对话结束了：之后回来的判定不再管用。已经定稿、排着要交的照样交完。 */
  close() {
    this.dropped()
    this.#closed = true
  }

  /**
   * 静音了：已经交出去、话说到一半的不算数。已经停口、在等定稿的不算说到一半。还没交过的不管：定稿到了照常判
   * （说完“点下一页”马上静音是正常用法）。
   */
  muted() {
    const t = this.#turns.at(-1)
    if (this.#speaking !== false && t && !t.final && (t.handed || t.held)) this.#retract(t, 'dropped')
    this.#speaking = false
    this.#ear.waiting = []
  }

  /**
   * 他正在说的这句漏听了一截（没有回声消除，我们出声的时候不听）：听到的几个字不能当真，“点通过”前面可能还有“不要”，
   * “改成一百”后面可能还有“二十八点五”。交过的收回，没交过的定稿到了也不交，模型照着这半句交来的也只应一声。
   * 他接着重说的，服务器可能还算在同一句里：漏听之后多出来的字，定稿之后当新的一句。
   */
  clipped() {
    this.#ear.waiting = []
    const t = this.#turns.at(-1)
    if (!t || t.final || t.cut) return
    this.#retract(t, 'dropped')
    t.state = 'dispatched'
    t.cut = { text: t.text, at: this.#io.now() }
  }

  // ───────────── 用户说话 ─────────────

  /** user_speech：开口就召唤，会话先把窗口看好。 */
  speech(phase) {
    const last = this.#turns.at(-1)
    const now = this.#io.now()
    if (phase === 'stop') {
      this.#speaking = false
      if (last) last.ended = { at: now, n: this.#ear.last }
      if (last?.stopping) this.#armStop(last)
      return
    }
    if (phase !== 'start') return
    this.#speaking = true
    if (last && !last.final && (!last.dead || last.stopped)) {
      // 已经有字、还没定稿：是这句话中间的停顿，不是新的一句
      if (last.text || now - last.at < BLANK_MS) { last.ended = null; return }
      // 报了开口，却一直没有转写：语音模型没当成一句话。只凭听写就交出去的，收回
      if (last.heard.text) { this.#finalize(last, last.at); this.#retract(last, 'dropped') } else this.#turns.pop()
    }
    const turn = this.#add()
    this.#summon(turn)
    if (this.#listen(turn, this.#takeWaiting())) this.#advance(turn)
  }

  /**
   * 本机听写听到了一段。只有定稿的作数；没定稿的也要看，从它知道这一段开始了、是不是在我们出声的时候听到的。
   * @param {{ n:number, text?:string, final?:boolean, silenceMs?:number }} p   text 是这一段到现在为止的全文
   */
  heard({ n, text = '', final = false, silenceMs = 0 }) {
    const ear = this.#ear
    const now = this.#io.now()
    ear.last = n
    const endedAt = now - silenceMs // 这一段说完的时刻
    if (endedAt < this.#io.sounded() + EAR_ECHO_MS) ear.echo = n
    if (!final) return
    const skipped = ear.done !== null && n > ear.done + 1 // 中间有一段作废了，语音模型却可能听到了
    ear.done = n
    const piece = { n, text, silenceMs, endedAt, at: now, lost: ear.echo === n, skipped }
    const last = this.#turns.at(-1)
    const talking = last && !last.final ? last : null
    const over = talking ? this.#turns.at(-2) : last // 最近一句说完了的
    if (over?.ended && (endedAt <= over.ended.at || n <= over.ended.n)) { this.#traceEar(over, piece, false); return }
    if (!talking) { ear.waiting = [...this.#takeWaiting(), piece]; return }
    if (endedAt < talking.startedAt - EAR_WAIT_MS) { this.#traceEar(talking, piece, false); return }
    this.#listen(talking, [piece])
    this.#summon(talking)
    this.#advance(talking)
  }

  /**
   * 这条转写是哪一句的（没有就新开一句）。返回这一句，id 是交给会话的编号：外壳那条 voice_text 要带同一个。
   * @param {{ turnId?:string|null, itemId?:string|null, text?:string }} p
   */
  open({ turnId = null, itemId = null, text = '' }) {
    let turn = this.#find(turnId, itemId)
    if (!turn) {
      const last = this.#turns.at(-1)
      const keyed = Boolean(turnId || itemId)
      const blank = last && !last.final && !last.turnId && !last.itemId
      if (blank && (!keyed || !last.text)) turn = last // 开口时先占了位的；没有编号的协议，就是正在说的这一句
      else if (!keyed && last?.final && this.#io.now() - last.at < REPEAT_MS && similarTurn(last.text, text)) turn = last
      else {
        turn = this.#add()
        this.#listen(turn, this.#takeWaiting()) // 不报开口的协议：第一条文字就是开口
      }
    }
    turn.turnId ??= turnId
    turn.itemId ??= itemId
    turn.id ??= turnId ? this.#idFor(turnId) : this.#makeId()
    return turn
  }

  /** user_text：文字是累计的，每次给全的。stable：到第几个字为止不会再变（只听不说时才给，见开头）。 */
  update(turn, { text, final = false, stable = Infinity }) {
    if (turn.final) return // 定稿之后不再变（user_turn 可能先到过）
    turn.stable = final ? Infinity : stable
    turn.at = this.#heardAt = this.#io.now()
    if (compact(text) !== compact(turn.text)) turn.stirred = true
    turn.text = String(text ?? '')
    if (turn.cut && turn.at - turn.cut.at < CUT_LAG_MS) turn.cut.text = turn.text // 转写慢半拍：这些还是漏听之前说的
    if (final) this.#finalize(turn)
    // 定稿是空的：什么也没听清
    if (final && countWords(turn.text) === 0) { this.#retract(turn, 'dropped'); return }
    this.#summon(turn) // 不报开口的协议，第一条文字就是开口
    this.#advance(turn)
  }

  /** user_turn：这一句说完了，以及是不是对它说的。返回这一句（拆成了两句的，是后一句）。 */
  turned({ turnId = null, text = '', addressed }) {
    let turn = this.#find(turnId, turnId) ?? this.#unturned(turnId, text) ?? this.open({ turnId, text })
    turn.turned = true
    while (turn.next) turn = turn.next // “停，改成郭明”拆成了两句：现在管用的是后一句
    turn.turned = true
    turn.turnId ??= turnId
    if (addressed === false && !this.#unheeded(text || turn.text)) { this.#aside(turn); return turn }
    // 先说不是对它说的，后来又改口说是（它真的开口回应了）：收回过的那句当新的一句再交
    if (turn.aside) return this.#replace(turn, text || turn.text, { hand: turn.handed })
    if (!turn.final) this.update(turn, { text: text || turn.text, final: true })
    // 它问了用户一个问题，这一句就是回答：“可以”“第二个”判不出是不是要做事，不等判定
    if (addressed === true && this.#awaiting && turn.final && !turn.handed && !turn.dead && !turn.heeded && !this.#blocked(turn)) this.#hand(turn)
    return turn
  }

  /**
   * 协议报“不是对它说的”，其实是“它没有回应”。叫它别说话、先别做的时候，听懂了正好是不回应，说明不了什么：录下来的“……，先别说了，
   * 再勾选郭明……”“……，先别动。”报的都是 false（bench/e2e/speech/ 的 quiet、hands）。信了的话，停嘴之后每句话都要做到一半又收回。
   * 真是对旁人说的，判定那一关还在（“对旁人说的话”不算要做的事）。
   */
  #unheeded(text) {
    return this.#io.hushed() || askedToHoldOff(text)
  }

  /** 这一句已经照办了（确认卡上的“不要”）：不交，也不问判定。交过前半句的，那半句收回。“不要，别说了”后面那半，在这里照办。 */
  obeyed(turn, text) {
    if (turn.final) return
    turn.at = this.#heardAt = this.#io.now()
    turn.text = String(text ?? '')
    this.#finalize(turn)
    this.#cut(turn)
    this.#obey(turn)
    if (this.#heardStop(turn, turn.clauses)) return
    turn.held ||= turn.handed
    this.#heed(turn)
  }

  // ───────────── 模型自己交来、停、会话的消息 ─────────────

  /**
   * 语音模型自己把一件事交来了（delegate）。返回 null：是另一件事，照常交给会话。
   * 返回一句话：就是它，我们已经交了（或者正要交），只应一声；done 为 true 表示连做都做完了。
   */
  claim({ turnId = null, request, mode = 'act' }) {
    let hit = matchEarly(this.#turns, { turnId, request, now: this.#io.now() })
    // 没有编号、只是文字像：里面有后一句才说的东西，那是冲着后一句来的，得照常交
    if (hit && !turnId && this.#turns.slice(this.#turns.indexOf(hit) + 1).some((t) => !t.handed && !t.dead && brings(t.text, hit.text, request))) hit = null
    if (hit) {
      // 同一句话引出来的第二件事，和这句话、和上次交来的都不像：那是另一件事
      const again = hit.state === 'matched' && hit.requests.length > 0
      if (again && !similarTurn(hit.text, request) && !hit.requests.some((r) => similarTurn(r, request))) return null
      hit.state = 'matched'
      hit.requests.push(request)
      return hit
    }
    const before = this.#leftover(turnId, request)
    if (before) {
      before.state = 'matched'
      before.requests.push(request)
      return before
    }
    const waiting = turnId ? this.#find(turnId, turnId)
      : this.#turns.findLast((t) => !t.handed && !t.dead && t.text && ((t.final && t.judging) || similarTurn(t.text, request)))
    if (!waiting) return null
    const ours = mode === 'act' && !this.#blocked(waiting)
    // “点导出，停，改成郭明”：停之后剩下的半句还没交，它把整句交来了。照它的做，停掉的会又做一遍：只交剩下的，用他的原话。
    // 刚才说不是对它说的、已经收回了，也一样
    if (ours && waiting.origin && (waiting.aside || !(waiting.handed || waiting.dead)) && brings(waiting.origin.text, waiting.text, request)) {
      const rest = waiting.aside ? this.#replace(waiting, waiting.text, { hand: true }) : waiting
      rest.state = 'matched'
      rest.requests.push(request)
      if (rest === waiting) this.#hand(rest)
      return rest
    }
    if (waiting.handed || waiting.dead) return null
    if (!waiting.final && ours) {
      // 用户还没说完，它就交来了：这一句是要做事，不用再判。文字还是用他的原话，后面说的接着更新
      waiting.wanted = true
      waiting.requests.push(request)
      if (waiting.seen) this.#hand(waiting)
      return waiting
    }
    // 说完了、还在等判定：用它整理好的这一句，我们不再交
    this.#kill(waiting)
    waiting.state = 'superseded'
    return null
  }

  /**
   * 带着这一句的编号交来，说的却是前面早就交出去的一句：那句的应声没让它说（covers），在它看来还没人办，轮到它开口就先补交
   * （真 MOSS 上问它天气冷不冷，它先把前两句各交了一遍）。照着再做一遍，“点导出”就点了两次。
   * 用得上这一句里才有的东西、或者这一句说的就是“再来一次”，那是冲着这一句来的，照常交。
   */
  #leftover(turnId, request) {
    const here = this.#find(turnId, turnId)
    if (!here || ONCE_MORE.test(here.text) || retells(request, here.text)) return null
    return this.#turns.findLast((t) => t !== here && t.turnId && t.state === 'dispatched' && !t.cut
      && retells(request, t.text) && !brings(here.text, t.text, request)) ?? null
  }

  /**
   * 语音模型的这一句（turnId 是它那边的编号）已经交给会话了：不用它再应一声。返回这一句的文字，没有交是 null。
   * 话里还说了再见、没事了的不算：它要道别，然后结束对话。
   */
  covers(turnId) {
    const t = this.#find(turnId, null)
    return t?.handed && !t.dead && !LEAVING.test(t.text) ? t.text : null
  }

  /** 它交来的另一件事照常交出去了：下一句的“上一句”是它。 */
  handedByModel(text) {
    this.#open = true
    this.#asking = false
    this.#left = null
    this.#previous = { turn: null, text, at: this.#io.now() }
  }

  /** 给它交来的那件事编一个号（文字是它改写过的，和用户那句的对不上，不能用那句的编号）。 */
  makeId() { return this.#makeId() }

  /**
   * 不是从用户的原话听出来的停：停止钮、两次 Esc，或者模型调了 stop（byModel）。说到一半的、还没交的都不做了。
   * 模型调的：它可能接着就把要改做的事交来（“别弄了，改成郭明”），所以不把那当成重复的；没说完的那句，定稿之后再看剩下什么。
   */
  halted({ byModel = false } = {}) {
    this.#open = false
    for (const t of this.#turns) {
      if (!t.text && !t.heard.text) continue // 刚开口、还没有字：停之后要说的话
      const unfinished = !t.final
      this.#halt(t)
      if (byModel && t.state === 'dispatched') t.state = 'stopped'
      if (byModel && unfinished) t.stopped = true
    }
  }

  /**
   * 模型调的这次 stop，是不是刚才那声“停”的回声。是的话不再停一次：用户可能接着交代了别的（“停，改成郭明”），
   * 一两秒后才到的 stop 会把那件也停掉。那之后他又说完了别的话，就可能是冲着那句来的，照停。只认一次。
   */
  echoesStop() {
    const e = this.#echo
    this.#echo = null
    if (!e || this.#io.now() - e.at > STOP_ECHO_MS) return false
    return !this.#turns.some((t) => t !== e.turn && t.origin !== e.turn && t.final && t.at >= e.at)
  }

  /** 会话发给外壳的消息：看一件事开着没有、是不是在等用户回答。 */
  session(msg, { wasRunning = false, running = false } = {}) {
    const shown = msg.type === 'caption' ? msg.text : msg.type === 'done' ? msg.summary : null
    if (this.#io.worth && shown) this.#askedAt = /[?？]\s*$/.test(shown) ? this.#io.now() : -Infinity
    if (msg.type === 'done') {
      this.#open = false
      for (const t of this.#turns) if (t.sentFinal) t.done = true
      return
    }
    if (msg.type !== 'state') return
    if (running) this.#open = true
    else if (msg.state !== 'listening') this.#open = false
    // 用户还没说完、手上没有步骤时也是 listening：那不是在问他
    this.#asking = msg.state === 'listening' && (this.#asking || (wasRunning && !this.#turns.some((t) => t.handed && !t.final && !t.dead)))
  }

  // ───────────── 一句话往前走 ─────────────

  /** 又听到了一些（转写更新了，或者听写多听到一段）：切开，看看新说完了哪几段，再决定做什么。 */
  #advance(turn) {
    if (!turn.dead) this.#cut(turn)
    for (const piece of turn.pieces.splice(0)) this.#traceEar(turn, piece, !turn.dead && turn.earUsed && !piece.lost && !piece.skipped)
    if (turn.dead) {
      if (turn.final && turn.stopped) this.#afterStop(turn)
      else if (turn.final && turn.cut) this.#afterCut(turn)
      return
    }
    const from = freshStart(turn.seen, turn.said, { final: turn.final })
    const fresh = turn.clauses.filter((c) => c.end > from)
    this.#obey(turn)
    if (this.#heardStop(turn, fresh)) return
    if (turn.final) { this.#finish(turn, fresh); return }
    // 只多了一句“先别说了”：不为它更新一遍，会话会当成要改口停住手
    const plain = fresh.filter((c) => this.#ordinary(turn, c))
    if (plain.length) this.#grow(turn, plain)
    else if (turn.handed) this.#again(turn)
    this.#doubt(turn)
    this.#catchUp(turn)
  }

  // ───────────── 说给我们听的：停嘴、让它说、继续 ─────────────

  /** 说完一段就照办，不等定稿。按次序数着，每个只办一次：同一段会随着转写再来几遍。停手不在这儿，见 #heardStop。 */
  #obey(turn) {
    const said = turn.clauses.flatMap((c) => controlsOf(c.text) ?? [])
    if (isSureQuiet(turn.rest.text)) said.push('quiet')
    for (const kind of said.slice(turn.obeyed)) {
      if (kind === 'quiet' || kind === 'speak') this.#io.quiet(kind === 'quiet')
      // 模型一两秒后多半会跟着调一次 stop（“先别说了”它也当成停）：那说的是嘴，不能把手停掉
      if (kind === 'quiet') this.#echo = { turn, at: this.#io.now() }
      if (kind === 'continue') this.#continue(turn)
    }
    turn.obeyed = Math.max(turn.obeyed, said.length)
  }

  /** “继续”：会话停着就让它接着做；停下的那一句里它没听到的几段，跟在后面交给它。 */
  #continue(turn) {
    const free = !this.#awaiting && !this.#io.blocked() // 在等他回答、等他确认的时候，“继续”不是这个意思
    const left = free && this.#left && this.#io.now() - this.#left.at < LEFT_MS ? this.#left : null
    if (this.#io.resumable()) {
      turn.went = turn.resumed = true
      this.#io.enqueue(() => {
        if (turn.dead) return // 后面又说了“先别点”
        this.#io.up({ type: 'resume' })
        this.#io.trace('voice.resume', { turnId: turn.id })
      })
    } else if (left || (free && this.engaged)) turn.went = true // 正做着的，本来就会接着做
    turn.left = left
    if (left) this.#revive(turn, left)
  }

  /** 停下的那一句里没交完的几段，当新的一句交。排在“继续”前面：是更早说的，“继续，先别点”要能把它也停掉。 */
  #revive(turn, { turn: from, at, before, text, sure }) {
    this.#left = null
    const next = this.#add()
    this.#turns.splice(this.#turns.indexOf(turn), 0, this.#turns.pop())
    turn.revived = next
    next.revives = turn
    next.id = this.#makeId()
    next.text = before + text
    next.summoned = turn.summoned // 说“继续”的时候已经召唤过了
    next.turned = true
    next.obeyed = Infinity // 里面的“先别说了”当时就照办过了
    next.ended = from.ended ?? { at, n: -1 }
    this.#finalize(next)
    this.#cut(next)
    if (sure && !this.#blocked(next)) this.#hand(next)
    else this.#finish(next, next.clauses)
  }

  /** 这一段是要交给会话的话。四张表里的不是；“继续”没有着落（没有停着的、也没有正在做的）时，是一句平常的话。 */
  #ordinary(turn, clause) {
    const controls = controlsOf(clause.text)
    return !controls || (controls.includes('continue') && !turn.went)
  }

  /** 整句都是说给我们听的：不交给会话，也不问判定。模型晚一两秒把它交来时只应一声（state 是 dispatched，claim 认得出）。 */
  #heed(turn) {
    this.#dropJudge(turn)
    turn.heeded = true
    turn.state = 'dispatched'
    if (turn.held) this.#takeBack(turn, 'chat') // “先别”刚出口时停住了手，让它放开
  }

  /**
   * 把听到的切成说完的几段（clauses、said）和还没说完的几个字（rest），记在这一句上。后面（判、交、停手）只看这几样，不管字是哪儿来的。
   * 没定稿时，转写后面接上听写先听到的（../hearing/ear.mjs）；定稿了，整句用语音模型的，听写的不再看。shown 是转写自己说完的部分，给外壳用。
   */
  #cut(turn) {
    const own = splitClauses(turn.text, { final: turn.final })
    const merged = turn.final ? { text: turn.text, used: false } : mergeHeard({ text: turn.text, heard: turn.heard })
    const { clauses, rest } = merged.text === turn.text ? own : splitClauses(merged.text)
    turn.shown = turn.text.slice(0, own.rest.start)
    turn.words = merged.text
    turn.earUsed = merged.used
    turn.clauses = clauses
    turn.rest = rest
    let end = rest.start
    if (turn.stable < Infinity) {
      // 后面的字还会变：不算说完，只看里面有没有要先停住手的。有好几处的看最后一处
      const settled = clauses.filter((c) => c.end <= turn.stable)
      const loose = [...clauses.slice(settled.length), rest]
      end = settled.at(-1)?.end ?? 0
      const half = turn.words.slice(end, turn.stable)
      if (worthTrying(half)) {
        settled.push({ text: half, start: end, end: turn.stable })
        end = turn.stable
      }
      turn.clauses = settled
      turn.rest = loose.findLast((c) => halting(c.text) || wavering(c.text)) ?? { text: turn.words.slice(end), start: end }
      turn.shown = turn.words.slice(0, end)
    }
    turn.said = turn.words.slice(0, end)
  }

  /** 听写的几段算这一句的。返回有没有。 */
  #listen(turn, pieces) {
    if (!pieces.length) return false
    turn.id ??= this.#makeId() // 语音模型还一个字都没给：自己编一个，它的编号来了也不换
    turn.at = this.#heardAt = this.#io.now()
    turn.stirred = true
    for (const p of pieces) {
      if (p.skipped) turn.heard = addHeard(turn.heard, '', { lost: true })
      turn.heard = addHeard(turn.heard, p.text, { lost: p.lost, knows: (piece) => this.#io.local(piece) })
    }
    turn.pieces.push(...pieces)
    return true
  }

  /** 开口之前听到、还没过期的几段。过期的是没有人对它说话（语音模型没报）：不要了。 */
  #takeWaiting() {
    const pieces = this.#ear.waiting
    this.#ear.waiting = []
    const alive = (p) => this.#io.now() - p.at <= EAR_WAIT_MS
    for (const p of pieces) if (!alive(p)) this.#traceEar(null, p, false)
    return pieces.filter(alive)
  }

  /**
   * 新说完的几段里有像改口的：先让会话停住手，再把这几段交过去，它收到就知道等这几段规划完再动。反过来的话，它会一直停着，
   * 等下一次更新或者等满 3 秒。手上没有事就没有什么可停的。
   */
  #waver(turn, fresh) {
    if (!this.#engagedBy(turn)) return
    const spot = fresh.find((c) => wavering(c.text))
    if (spot) this.#hold(turn, spot.start)
  }

  /** 还没成句的最后几个字像是要改口：让会话先停住手，听他接下来怎么说。 */
  #doubt(turn) {
    if (turn.final || turn.dead || !this.#engagedBy(turn)) return
    const { text, start } = turn.rest
    if (!wavering(text)) return
    // “先别”后面是“说了”还是“点”，还不知道。它没在出声时先停住手：等错了不过停一小会儿，漏了就真的点下去了
    if (mayBeQuiet(text) && this.#io.now() - this.#io.sounded() < TALKED_MS) return
    this.#hold(turn, start)
  }

  /** 又说完了一段（fresh 里只有要交给会话的，说给我们听的不在里面）。 */
  #grow(turn, fresh) {
    this.#waver(turn, fresh)
    if (turn.handed) {
      turn.seen = turn.said
      this.#renew(turn)
      this.#mark(turn, 'update')
      this.#send(turn)
      return
    }
    if (this.#blocked(turn)) return // 不记“看过了”：确认卡一收，下次更新就接着看这几段
    turn.seen = turn.said
    if (isCalledOff(turn.said) || fresh.every((c) => halting(c.text))) return // 手上没有事时的一声“停”“不用了”：不是一件事，也用不着判
    if (turn.wanted || this.#knows(turn, fresh)) { this.#hand(turn, { local: !turn.wanted }); return }
    if (!turn.judging) void this.#ask(turn)
  }

  /** 定稿。 */
  #finish(turn, heard) {
    if (!turn.handed && turn.clauses.length && !turn.clauses.some((c) => this.#ordinary(turn, c))) { this.#heed(turn); return }
    const fresh = heard.filter((c) => this.#ordinary(turn, c))
    if (!turn.handed && this.#blocked(turn)) { this.#settle(turn); return }
    if (!turn.handed && !this.#awaiting && isCalledOff(turn.said)) {
      this.#mark(turn, 'none', { local: true }) // 手上没有事：一句闲聊
      this.#settle(turn)
      return
    }
    // 短的一句只有定稿（“不对，是郭明。”）也一样：判定还要零点几秒，手上的事先停住，别把他说错的那一步接着做了
    this.#waver(turn, fresh)
    if (turn.handed) {
      this.#renew(turn)
      this.#mark(turn, 'final')
      this.#send(turn)
      return
    }
    if (turn.wanted || this.#knows(turn, fresh)) { this.#hand(turn, { local: !turn.wanted }); return }
    // 前半句还在判：等结果，不并发。判成要做事就直接交整句
    if (!turn.judging) void this.#ask(turn)
  }

  /**
   * 新说完的几段里有本机直接认得出的。先说名字、停一下再说怎么办的（“李四，勾上。”），连着前一段一起认：判定听不出李四是屏幕上的
   * 一行还是身边的一个人，界面上有没有这个名字才知道。
   */
  #knows(turn, fresh) {
    if (this.#io.worth) return fresh.some((c) => this.heeds(c.text))
    return fresh.some((c) => {
      if (this.#io.local(c.text)) return true
      const before = turn.clauses[turn.clauses.findIndex((x) => x.start === c.start) - 1]
      return before !== undefined && this.#io.local(turn.words.slice(before.start, c.end))
    })
  }

  /** 问一次判定：没说完时问已经说完的部分，定稿了问整句。只听不说时不问，走到这儿的只有口头语。 */
  async #ask(turn) {
    if (this.#io.worth) {
      turn.state = 'chat'
      if (turn.final) this.#settle(turn)
      return
    }
    const final = turn.final
    const text = turn.said.trimEnd()
    const n = turn.clauses.length
    const job = { ctl: new AbortController() }
    turn.judging = job
    turn.state = 'judging'
    const prev = this.#previous
    const previous = prev && prev.turn !== turn && this.#io.now() - prev.at <= PREVIOUS_MS ? prev.text : null
    const judged = await this.#io.judge(this.#question(turn), {
      ctl: job.ctl, turnId: turn.id, partial: !final,
      context: { ...(previous ? { previous } : {}), busy: this.#engagedBy(turn) },
    })
    // 等的时候这一句作废了、本机认出来了、模型自己交来了，或者对话结束了：结果不用了
    const current = turn.judging === job && !this.#closed
    if (turn.judging === job) turn.judging = null
    const go = current && judged.verdict === 'task' && !this.#blocked(turn)
    if (final) {
      this.#io.trace('voice.dispatch', {
        turnId: turn.id, verdict: judged.verdict, ms: judged.ms,
        ...(judged.timedOut ? { timedOut: true } : {}), ...(judged.aborted ? { aborted: true } : {}), action: go ? 'early' : 'none',
      })
    }
    if (!current) return
    if (go) { this.#hand(turn, { judged }); return }
    turn.state = 'chat'
    if (!final) this.#mark(turn, 'none', { judged, n, chars: text.length })
    if (turn.final) {
      if (final || this.#blocked(turn)) this.#settle(turn)
      else void this.#ask(turn)
    } else if (!this.#blocked(turn) && freshStart(text, turn.seen) < turn.seen.length) {
      void this.#ask(turn) // 判的时候又说完了一段
    }
  }

  /** 拿去问判定的文字：说给我们听的几段去掉，“先别说了”会让它把后面要做的事也判成闲聊。 */
  #question(turn) {
    const asked = turn.clauses.filter((c) => this.#ordinary(turn, c))
    if (asked.length === turn.clauses.length) return turn.said.trimEnd()
    return asked.map((c) => turn.words.slice(c.start, c.end)).join('').trim()
  }

  /** 这句话要做，交出去。 */
  #hand(turn, { local = false, judged = null } = {}) {
    this.#dropJudge(turn)
    turn.handed = true
    turn.state = turn.requests.length ? 'matched' : 'dispatched'
    this.#asking = false
    this.#askedAt = -Infinity
    this.#left = null // 说了新的一件事：停下的那件不留了，会话也是这样
    this.#summon(turn, { force: true })
    this.#mark(turn, turn.final ? 'final' : 'intent', { local, judged })
    this.#send(turn)
    // 等判定的时候他可能已经在喊停、说“不对”了：那时手上还没有事，没当回事，现在再看一眼（喊停的话，刚排上的这条不会发出去）
    if (!turn.final && !this.#heardStop(turn, turn.clauses.slice(-1))) this.#doubt(turn)
  }

  /** 最后没有要做的事：叫停过手的，让会话放开。之后模型自己交来的照常交。 */
  #settle(turn) {
    this.#dropJudge(turn)
    if (turn.held) this.#retract(turn, 'chat')
    turn.state = 'chat'
    // “继续”只落在这几段上，它们却不是要做的事：等于没有着落。模型要是把“继续”说的那件事交来，得照常交
    const asked = turn.revives
    if (asked && !asked.resumed && !asked.handed && !asked.dead) Object.assign(asked, { state: 'chat', heeded: false })
  }

  /** 不是对它说的。 */
  #aside(turn) {
    if (!turn.final) this.#finalize(turn)
    if (turn.stopped) return // 已经停了，没有什么要收回
    turn.aside = true
    // 对旁人说的“继续”，我们已经让它接着做了：再停下，不能就这么做下去
    if (turn.resumed && !turn.handed && !turn.dead) this.#io.stop('', { partial: false, hands: true })
    if (turn.revived) {
      this.#retract(turn.revived, 'aside')
      this.#left = { ...turn.left, at: this.#io.now() } // 和会话停下的那件一样，他真说“继续”的时候还要接着做
    }
    this.#retract(turn, 'aside')
  }

  // ───────────── 停 ─────────────

  /**
   * 听到“停”了吗（fresh 是新说完的几段）。返回 true：这次更新到此为止（已经停了，或者要再等一等才知道是不是停）。
   * 手上没有事开着时，“停”只是一句话。
   */
  #heardStop(turn, fresh) {
    const { clauses, rest } = turn
    const engaged = this.#engagedBy(turn)
    const pending = turn.stopping
    this.#clearStop(turn)
    if (turn.final) {
      // 最后一段是“停”：整句都不做了（“……，等等。”说完就没有下文了，也是叫停）
      const last = clauses.at(-1)
      if (last && isCalledOff(last.text) && !this.#awaiting && (engaged || this.#io.resumable())) { this.#stop(turn, last, true); return true }
      const hit = last && stopKind(last.text) ? last : engaged ? fresh.findLast((c) => halting(c.text)) : null
      if (!hit) return false
      this.#stop(turn, hit, engaged)
      return true
    }
    if (!engaged) return false
    const hit = fresh.findLast((c) => halting(c.text)) ?? (isSureStop(rest.text) && halting(rest.text) ? rest : null)
    if (hit) { this.#stop(turn, hit, true); return true }
    // 说到“不用了”：后面还有没有别的，要等定稿才知道。先停住手，也先不交：交了就等于放开手
    const tail = countWords(rest.text) ? rest : clauses.at(-1)
    if (tail && isCalledOff(tail.text) && !this.#awaiting) { this.#hold(turn, tail.start); return true }
    if (!halting(rest.text)) return false
    // 只有一个“停”字、“先别点”：先停住手。下一次更新还是它、或者等到点了，才当真；变成“停用这个账号”“先别点导出”就接着往下走。
    // 这时刚说完的那几段也先不交：交了就等于放开手
    const said = compact(rest.text)
    if (pending?.said === said) { this.#stop(turn, rest, true); return true }
    turn.stopping = { said, hit: rest, timer: null }
    this.#armStop(turn)
    this.#hold(turn, rest.start)
    return true
  }

  #armStop(turn) {
    const s = turn.stopping
    if (s.timer != null) this.#io.clearTimer(s.timer)
    s.timer = this.#io.timer(() => {
      s.timer = null
      if (turn.stopping === s && !turn.dead) this.#stop(turn, s.hit, true)
    }, this.#speaking === false ? STOP_SETTLE_SILENT_MS : STOP_SETTLE_MS)
  }

  #clearStop(turn) {
    if (turn.stopping?.timer != null) this.#io.clearTimer(turn.stopping.timer)
    turn.stopping = null
  }

  /**
   * 停：这一句和它之前说的都不做了（后一句可能已经开口了，那是停之后要做的）。“停”后面要是还有别的事，定稿之后当新的一句。
   * hit 是喊停的那一段（text，和它从哪儿开始）。
   */
  #stop(turn, { text: said, start }, engaged) {
    let before = ''
    for (const t of this.#turns) {
      if (t === turn) break
      if (t.final && !t.dead && (t.judging || t.queued)) before += this.#unheard(t, t.sent ?? '', t.words, t.clauses)
      this.#halt(t)
    }
    this.#keep(turn, said, start, before)
    this.#halt(turn)
    turn.stopped = true
    if (engaged) {
      this.#open = false
      this.#echo = { turn, at: this.#io.now() }
      this.#io.stop(said, { partial: !turn.final, hands: stopKind(said) !== 'all' })
    }
    if (turn.final) this.#afterStop(turn)
  }

  /**
   * 停的时候，会话还没听到的几段先记下（见 #left）。没有新的就留着原来的：说完“……，先别动”他可能又说一遍“先别动”。
   * “不用了”“算了”前面的不记：那是不要了，不是先放一放。
   */
  #keep(turn, said, start, before) {
    turn.known ??= turn.sent ?? (turn.state === 'chat' ? turn.seen : '') // 判成闲聊的几段也不用再交
    if (isCalledOff(said)) return
    const text = this.#unheard(turn, turn.known, turn.words, turn.clauses, start)
    if (before || text) this.#left = { turn, at: this.#io.now(), before, text, sure: turn.handed }
  }

  /**
   * text 里到 until 为止，会话还没听到的几段。known 是它听到过的，按读音对：听写和转写的字常常不一样，按字比会把整句当成新的。
   * 对不上就当没有：少做一段他会再说，做两遍收不回来。
   */
  #unheard(turn, known, text, clauses, until = Infinity) {
    const things = clauses.filter((c) => c.end <= until && this.#ordinary(turn, c) && !stopKind(c.text))
    if (!things.length) return ''
    const { end } = things.at(-1)
    const tail = known ? soundTail(known, text.slice(0, end)) : text.slice(0, end)
    const from = end - (tail ?? '').length
    const first = things.find((c) => c.start + c.end >= 2 * from) // 对齐可能差一两个字：从大半都是新的那一段算起
    return first ? text.slice(first.start, end) : ''
  }

  #afterStop(turn) {
    this.#cut(turn)
    const { clauses } = turn
    const at = clauses.findLastIndex((c, i) => stopKind(c.text) || (i === clauses.length - 1 && isCalledOff(c.text)))
    // 喊停的时候话可能还没定稿：没交完的几段照定稿的字重新记（定稿还可能一下子多出几段）
    const left = this.#left?.turn === turn ? this.#left : null
    if (left) this.#left = null
    if (at >= 0) this.#keep(turn, clauses[at].text, clauses[at].start, left?.before ?? '')
    // 定稿里根本没有“停”：刚才听错了（或者是模型叫的停），整句重新看一遍
    const rest = at < 0 ? turn.text : turn.text.slice(clauses[at].end)
    if (countWords(rest) >= 2) this.#replace(turn, rest)
    else if (at >= 0) turn.state = 'dispatched' // 话停在“停”上：模型叫停之后又把这一句交来，也不做
  }

  /** 漏听了一截的那句定稿了：漏听之后又说的（多半是重说了一遍）当新的一句。 */
  #afterCut(turn) {
    const rest = soundTail(turn.cut.text, turn.text) ?? ''
    if (countWords(rest) >= 2) this.#replace(turn, rest)
  }

  /** 这一句作废，剩下的（或者整句）当新的一句定稿来办。编号是新编的：文字的起点变了，和原来那句对不上。 */
  #replace(turn, text, { hand = false } = {}) {
    const next = this.#add({ turnId: turn.turnId, itemId: turn.itemId })
    turn.turnId = null
    turn.itemId = null
    turn.state = 'replaced'
    turn.next = next
    next.id = this.#makeId()
    next.origin = turn
    next.turned = turn.turned
    next.text = text.trimStart()
    this.#finalize(next)
    next.ended = turn.ended
    this.#cut(next)
    this.#obey(next)
    if (hand && !this.#blocked(next) && next.clauses.some((c) => this.#ordinary(next, c))) this.#hand(next)
    else this.#finish(next, next.clauses)
    return next
  }

  // ───────────── 发 ─────────────

  /** 召唤：一句话一次。确认期间不召唤，真要交的时候再补（force）；口头语也不召唤，等有别的字了再说。 */
  #summon(turn, { force = false } = {}) {
    if (turn.summoned || (!force && (this.#io.blocked() || !this.heeds(turn.text)))) return
    turn.summoned = true
    this.#io.enqueue(() => { if (!turn.dead) this.#io.summon() })
  }

  /** 把最新的文字交给会话，外壳上回显转写说到的部分。排着的时候又更新了，只发最新的一条；和上次一样不发；定稿只发一次。 */
  #send(turn) {
    const text = turn.said.trimEnd()
    this.#open = true
    this.#previous = { turn, text, at: this.#io.now() }
    this.#io.handed(text, { first: turn.sends++ === 0, final: turn.final, turnId: turn.id })
    if (turn.queued) return
    turn.queued = true
    this.#io.enqueue(() => {
      turn.queued = false
      if (turn.dead || turn.sentFinal) return
      const latest = turn.said.trimEnd()
      if (!turn.final && latest === turn.sent) return
      turn.sent = latest
      turn.sentAt = this.#io.now()
      turn.sentFinal = turn.final
      turn.stirred = false
      const heard = otherHearing(latest, turn.heard)
      this.#io.up({ type: 'intent', text: latest, final: turn.final, mode: 'act', source: 'voice', turnId: turn.id, ...(heard ? { heard } : {}) })
      if (turn.final || turn.shown.trimEnd() !== turn.echoed) this.#show(turn)
    })
  }

  /**
   * 外壳上只有转写的字，所以回显的也只到转写说完的地方。听写先交出去的部分，这时可能还一个字都没有：不回显，等转写说到了再补（#catchUp）。
   */
  #show(turn) {
    const text = turn.shown.trimEnd()
    if (!text) return
    turn.echoed = text
    this.#io.toShell({ type: 'voice_intent', text, mode: 'act', turnId: turn.id, final: turn.final })
  }

  /** 听写先交出去的那几段，转写跟上来了（没有新的要交给会话）：给外壳补上回显。 */
  #catchUp(turn) {
    const behind = () => turn.sent !== null && !turn.final && !turn.dead && countWords(turn.shown) > countWords(turn.echoed)
    if (behind()) this.#io.enqueue(() => { if (behind()) this.#show(turn) })
  }

  /**
   * 他还在说，只是没有新说完的一段（口述一长段话）：会话只收得到说完的，看不出他还在说，15 秒没动静就当他断了。
   * 所以每 5 秒把上一条原样再给它一次，它只重新计时。这 5 秒里一个新的字都没有就不发；已经晚了的也不发，留给 #renew。
   */
  #again(turn) {
    const waited = this.#io.now() - turn.sentAt
    if (turn.sent === null || turn.queued || !turn.stirred || waited < AGAIN_MS || waited >= LAPSED_MS) return
    turn.sentAt = this.#io.now()
    turn.stirred = false
    this.#io.enqueue(() => {
      if (turn.dead || turn.sentFinal) return
      this.#io.up({ type: 'intent', text: turn.sent, final: false, mode: 'act', source: 'voice', turnId: turn.id })
    })
  }

  /**
   * 他停了很久（一个字都没有，所以没有 #again）又接着说：会话已经把这句当成没说完就断了，收回了，原来的编号它不再认。
   * 先收回旧的（它已经收回过的话什么也不会发生），再换一个编号从头交。
   */
  #renew(turn) {
    if (turn.sent === null || this.#io.now() - turn.sentAt < LAPSED_MS) return
    const turnId = turn.id
    this.#io.enqueue(() => {
      this.#io.up({ type: 'retract', turnId, reason: 'dropped' })
      this.#io.trace('voice.retract', { turnId, reason: 'dropped' })
    })
    turn.id = this.#makeId()
    turn.sent = null
    turn.echoed = ''
    turn.summoned = false
    this.#summon(turn, { force: true })
  }

  /** 同一处只停一次。位置按读音数：转写跟上来换掉听写的字时，数字的写法会变，前面还可能多一个“嗯”、少一个“的”。 */
  #hold(turn, start) {
    if (this.#awaiting) return // 它停下来在等他回答，手上没有在动的；停了再放开，这个回答就跟着收回了
    const at = sounds(turn.words.slice(0, start)).length
    if (turn.holds.some((h) => Math.abs(h - at) <= SAME_SPOT)) return
    turn.holds.push(at)
    turn.held = true
    const turnId = turn.id
    this.#io.enqueue(() => {
      if (turn.dead) return
      turn.heldSent = true
      this.#io.up({ type: 'hold', turnId })
      this.#io.trace('voice.hold', { turnId })
    })
  }

  /** 这句话不算数：还没发出去的不发了；会话已经知道有这句的，告诉它收回。 */
  #retract(turn, reason) {
    if (turn.dead) return
    this.#kill(turn)
    turn.state = 'retracted'
    if (this.#previous?.turn === turn) this.#previous = null
    if (turn.handed || turn.held) this.#takeBack(turn, reason)
  }

  /** 会话已经知道有这句话（交过，或者为它停住了手）才用告诉它。 */
  #takeBack(turn, reason) {
    this.#io.enqueue(() => {
      if (turn.sent === null && !turn.heldSent) return
      this.#io.up({ type: 'retract', turnId: turn.id, reason })
      this.#io.trace('voice.retract', { turnId: turn.id, reason })
    })
  }

  /**
   * 定稿了。记下这一句在哪儿结束：什么时候停口的、那时听写见过的最大的段号。那时已经在听、之后才定稿的一段还是这一句的，不能算到
   * 下一句头上。报过停口的，停口时已经记好了：定稿晚零点几秒才到，这期间他可能已经开始说下一句，不能拿现在的段号来盖。
   * 没报过的（协议不报，或者后一句已经开口、这句的定稿才到）：是最近一句就按现在算，不是就只看时刻（endedAt，缺省是最后一次听到它的时刻）。
   */
  #finalize(turn, endedAt = null) {
    turn.final = true
    if (turn.ended) return
    const latest = turn === this.#turns.at(-1)
    turn.ended = { at: endedAt ?? (latest ? this.#io.now() : turn.at), n: latest && endedAt === null ? this.#ear.last : -1 }
  }

  /** 什么都不再发。 */
  #kill(turn) {
    turn.dead = true
    this.#dropJudge(turn)
    this.#clearStop(turn)
  }

  /** 停了：不再发；模型晚一两秒把它交来时只应一声，不能又做起来。 */
  #halt(turn) {
    const settled = turn.state === 'retracted' || turn.state === 'superseded' || turn.state === 'replaced'
    this.#kill(turn)
    if (!settled) turn.state = 'dispatched'
  }

  #dropJudge(turn) {
    const job = turn.judging
    turn.judging = null
    job?.ctl.abort(new Error('这句话不用判了'))
  }

  // ───────────── 小的 ─────────────

  /** 对这一句来说有没有事开着：手上有事，或者这句话的前半句已经交出去了。 */
  #engagedBy(turn) {
    return this.engaged || turn.handed
  }

  /** 没交过的话现在能不能提前交。“指给我看”一类等模型带着 mode 交；只听不说时没有别人会交。 */
  #blocked(turn) {
    return this.#io.blocked({ final: turn.final }) || (!this.#io.worth && (looksLikeGuide(turn.text) || looksLikeGuide(turn.words)))
  }

  #traceEar(turn, { n, text, silenceMs }, used) {
    this.#io.trace('voice.ear', { turnId: turn?.id ?? null, n, chars: text.length, silenceMs, used })
  }

  #mark(turn, action, { local = false, judged = null, n = turn.clauses.length, chars = turn.said.trimEnd().length } = {}) {
    this.#io.trace('voice.clause', {
      turnId: turn.id, n, chars,
      ...(judged ? { verdict: judged.verdict, ms: judged.ms, ...(judged.timedOut ? { timedOut: true } : {}) } : {}),
      local, action,
    })
  }

  #find(turnId, itemId) {
    if (!turnId && !itemId) return null
    return this.#turns.findLast((t) => (turnId && t.turnId === turnId) || (itemId && t.itemId === itemId)) ?? null
  }

  /** user_turn 对不上编号时：还没收到过 user_turn 的里面，文字一样的那一句；没有的话，最近的那一句（在说，或者文字差不多）。 */
  #unturned(turnId, text) {
    const usable = (t) => !t.turned && !(turnId && t.turnId)
    const key = compact(text)
    const same = this.#turns.findLast((t) => usable(t) && t.text && compact(t.text) === key)
    if (same) return same
    const last = this.#turns.at(-1)
    return last && usable(last) && (!last.final || similarTurn(last.text, text)) ? last : null
  }

  #add({ turnId = null, itemId = null } = {}) {
    const turn = {
      // 听到的：text 是最新的转写，heard 是听写听到的，words 是两边拼起来的（没有听写时就是转写，定稿了只用转写）；
      // said 是 words 里说完的部分（从这句话的开头算起、不加工），shown 是转写自己说完的部分；ended 是停口的时刻和那时听写的段号
      turnId, itemId, id: null, text: '', final: false, at: this.#io.now(), startedAt: this.#io.now(), ended: null,
      // stable 是 text 到第几个字为止不会再变
      heard: NOTHING_HEARD, pieces: [], earUsed: false, stable: Infinity,
      words: '', said: '', shown: '', clauses: [], rest: { text: '', start: 0 },
      // 怎么处理的：state 'heard'|'judging'|'chat'|'dispatched'|'matched'|'superseded'|'retracted'|'stopped'|'replaced'
      // （matchEarly 只认 dispatched 和 matched），seen 是已经判过或者交过的部分，wanted 是模型先说了这句要做
      state: 'heard', seen: '', summoned: false, judging: null, wanted: false, requests: [],
      handed: false, sends: 0, queued: false, sent: null, sentAt: -Infinity, sentFinal: false, done: false,
      // echoed 是回显给外壳的最后一条，stirred 是上次交给会话之后又听到了新的字
      echoed: '', stirred: false,
      // cut：漏听了一截（见 clipped），text 是漏听之前听到的
      holds: [], held: false, heldSent: false, stopping: null, stopped: false, cut: null,
      // 说给我们听的：obeyed 是照办了几个，went 是“继续”有了着落，resumed 是因此让会话接着做了，heeded 是整句都是、不交给会话
      obeyed: 0, went: false, resumed: false, heeded: false,
      // 停的时候，known 是会话听到过的部分。说“继续”的那一句：left 是接着交的那几段，revived 是它们当成的新的一句，revives 从那边指回来
      known: null, left: null, revived: null, revives: null,
      turned: false, aside: false, dead: false, origin: null, next: null,
    }
    this.#turns.push(turn)
    while (this.#turns.length > KEEP_TURNS) this.#clearStop(this.#turns.shift())
    return turn
  }

  /** 交给会话的编号：第一条连接原样用模型给的；之后的连接从头编号，加后缀错开。 */
  #idFor(turnId) {
    return this.#ids.conn > 1 ? `${turnId}~${this.#ids.conn}` : turnId
  }

  #makeId() {
    return `said_${++this.#ids.made}`
  }
}
