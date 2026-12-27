/**
 * delegating-live 协议族：真全双工、自带“交给自己的后端”（委托）的实时语音接口。
 *
 * 它边听边说，判断出用户要办事时发一个委托事件（session.delegation.created），由我们自己的系统去做；进展和结果从旁白通道
 * （session.commentary.append，要说出来的）和静默通道（session.thinking.append，只让它知道）回灌，什么时候说、怎么说由它自己决定。
 * 两家思路一样、线上格式不同，方言在 ./delegating-live/ 下：
 *   qwen.mjs      阿里百炼 Qwen-Audio-3.1-Live 的 Client 模式
 *   gpt-live.mjs  OpenAI GPT-Live 的 client 委托
 * 两家共用的事件名（转写、声音、回执、用量、结束、错误）在这里解码；各家的差别（地址、第一条消息、委托事件的字段、
 * 回灌消息的写法）由方言给出。是哪一家的，档案的 session.dialect 写着。
 *
 * 对上层（contract 的 VoiceSession）的映射：
 *   委托事件 → 'delegate'，mode 一律 'act'：协议里没有区分；文字里像“教我”“指给我看”也不在这里猜，交给上层。
 *     千问的委托自带任务摘要（summary）；GPT-Live 的委托不带任务文字，从委托之前用户的转写里拼（buildRequestFromLog）。
 *     千问对同一个任务的补充（supplements，复用同一个 delegation_id）发成新的 'delegate'，id 为 “原编号#序号”，
 *     并带 supplementOf，回灌时仍用原来的 delegation_id。
 *   say()  → 旁白通道；note() → 静默通道。文字超过上限（两家都按 500 token）时截断在句子边界（fitToTokens），不改写。
 *     带的是最近一次没被拒绝的委托的编号；GPT-Live 一次委托都没有时 delegation_id 为 null
 *     （整个会话的背景）；千问的静默通道必须带这条连接上的委托编号，没有委托时 note() 写成一条普通消息（session.item.create）。
 *   resolve() → 两家都不要求确认收到委托：accepted 什么都不发（带 text 时走静默通道）；
 *     rejected 把 text 从旁白通道送过去让它说给用户；没有 text 时走静默通道，内容为 'rejected'。
 *   interrupt() → 空操作：两家都没有让客户端截断或取消它说话的事件（capabilities.truncate 为 false）。
 *   setMuted() → session.input_audio.mute / unmute（两家都要求显式发），静音期间本地也不再上送音频。
 *   协议里没有“停”和“结束对话”：千问能声明函数，声明成两个，调了就发 'stop'、'end'；GPT-Live 没有函数，由语音前台从用户的话里兜底。
 *   session.closed（服务器结束会话：到时长上限、安全拦截、对端挂断、上游断线）和意外断线 → 'error'（fatal）+ 'close'。
 *
 * 谁在说话、被打断（两家协议都没有对应的服务器事件，这里从别的事件推出来，推出来的事件带 derived: true）：
 *   两家都只有带会话时间轴（start_ms、end_ms，从会话开始算的毫秒）的转写片段；千问的声音片段也带时间轴，GPT-Live 的不带。
 *   'user_speech' / 'user_text'：用户的转写片段到了就算开口；片段停了 userHangoverMs，或时间轴上隔了 userGapMs，算一句说完。
 *   'agent_speech' / 'agent_text' / 'agent_audio'：按峰值把它的声音分成有声和静音，有声片段或它的转写片段到了就算开口
 *     （一句话之外的静音不往上送）；停了 agentHangoverMs 算这一句生成完了；之后再等 agentTextGraceMs 收迟到的转写再定稿。
 *   'interrupted'（语音前台对真全双工的模型只在收到它时才清掉还没放的声音，所以既不能漏也不能误发）：
 *     这一句停下时，同时满足这三条才算被打断——
 *       1. 用户在它这一句开口之后、停下之前（时间轴上至少早 overlapMinMs）开了口，说的不只是附和
 *          （“嗯”“对”“好的”“mm-hmm”一类，见 isBackchannel）；
 *       2. 它停下时用户还在说（用户这一句还没结束，或时间轴上结束得不早于它停下前 overlapRecentMs）；
 *       3. 它的话停在句子中间（转写不以句末标点结尾；没有转写时只凭前两条）。
 *     用户正压着它说实质内容时，判断“停下”的等待时间缩短为 bargeInHangoverMs，好早点清掉作废的声音。
 *     附和一声、它接着说：1 不成立（附和）或 2 不成立（附和早就说完了），不发。它说完一句、用户紧接着开口：3 不成立。
 *     另外，千问的声音片段带时间轴：新片段从已经发过的声音中间开始（时间轴倒回），说明之前那句后面的部分作废，立刻发。
 *     “停了多久”从估计的放完时刻算起（放音游标：收到就接着放），服务器比实时发得快时不会把还在放的一大段当成停了。
 *     限制：服务器如果领先实时发了很多，被打断时缓冲里的那一段只能等游标走完才能判断，那时已经放出去了。
 *   'user_turn'（一句说完，addressed 是不是对它说的）：两家都没有“转写完成”“为这一句建了回应”的事件，按它的反应判：
 *     附和 → false；它把这一句交出来了 → true；它在这一句开口之后开始了实质的回应（不只是附和）→ true；
 *     turnReactionMs 内没有 → false。user_text 带 turnId（就是这一句的 itemId）。
 *   'delegate' 的 turnId：委托事件不带“哪一句”，按时间轴对（#turnIdFor），对不准时不填。
 *   这些判断依赖时间阈值（DEFAULT_TIMING，档案 session.quirks.timing 可调），没有用真实接口校准过。
 */
import {
  EarlyEmitter, Timers, voiceError, codesIn, failureCode, pcmToBase64, base64ToPcm, pcmMs, summarizeForDebug,
} from './base.mjs'
import { openSocket } from './socket.mjs'
import { redactSecrets } from '../../models/providers.mjs'
import { qwenDialect } from './delegating-live/qwen.mjs'
import { gptLiveDialect } from './delegating-live/gpt-live.mjs'

export const DIALECTS = Object.freeze({ qwen: qwenDialect, 'gpt-live': gptLiveDialect })

/** 时间阈值（毫秒；voicedPeak 是 PCM16 的峰值）。 */
export const DEFAULT_TIMING = Object.freeze({
  userHangoverMs: 900,        // 用户的转写片段停这么久算一句说完（墙钟）
  userGapMs: 1200,            // 时间轴上相邻两个用户片段隔这么远算两句
  agentHangoverMs: 700,       // 它的有声片段和转写片段停这么久算这一句生成完了（墙钟）
  bargeInHangoverMs: 350,     // 用户正压着它说实质内容时用这个
  agentGapMs: 1500,           // 时间轴上它的两个转写片段隔这么远算两句
  agentTextGraceMs: 400,      // 停下之后再等这么久收迟到的转写，然后定稿
  overlapMinMs: 200,          // 打断的条件 1：用户开口至少早于它停下这么久
  overlapRecentMs: 300,       // 打断的条件 2：用户的话结束得不早于它停下前这么久
  rewindToleranceMs: 40,      // 千问：时间轴倒回超过这么多才算
  voicedPeak: 300,            // 一段声音的峰值超过这个算有声（-40 dBFS 左右）
  delegationSettleMs: 400,    // GPT-Live：委托事件到了之后等迟到的转写
  delegationMaxWaitMs: 1500,  // 一个片段都没有时最多等这么久
  requestWindowMs: 30000,     // 拼委托文字只看委托之前这么久的话
  requestToleranceMs: 300,    // 委托位置之后这么近的片段也算
  requestGapMs: 1200,         // 拼接时两个片段隔这么远就加分隔
  requestMaxChars: 600,
  turnReactionMs: 2500,       // user_turn：一句说完后等它这么久，没有实质的回应就算不是对它说的（addressed false）
  turnLinkWindowMs: 12000,    // delegate 的 turnId：只在委托前这么久里找引出它的那一句
  substantiveAudioMs: 1000,   // 它没有转写时，一句话的声音有这么长才算实质的回应
  startTimeoutMs: 15000,      // 等会话配置被接受
  closeTimeoutMs: 3000,       // session.close 之后等 session.closed
})

// ───────────────────────── 文字 ─────────────────────────

const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/
const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '…', '；', ';', '\n'])
const CLAUSE_END = new Set(['，', ',', '、', '：', ':'])
const CLOSERS = new Set(['”', '’', '"', "'", '」', '』', '）', ')', '】', ']', '》'])

function charTokens(ch) {
  const cp = ch.codePointAt(0)
  if (cp > 0xffff) return 2
  return WIDE.test(ch) ? 1 : 0.3
}

/**
 * 估计 token 数（没有分词器，往多里估）：中日韩字符算 1 个，BMP 以外的字符（表情等）算 2 个，其余字符算 0.3 个。
 */
export function estimateTokens(text) {
  let t = 0
  for (const ch of String(text ?? '')) t += charTokens(ch)
  return Math.ceil(t)
}

/** 在 text 里找最后一个边界（边界之后的下标）；sentence 为 true 找句末，否则找分句。 */
function lastBoundary(text, full, sentence) {
  let best = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    let hit = false
    if (sentence) {
      if (SENTENCE_END.has(ch)) hit = true
      else if (ch === '.') {
        const next = full[i + 1]
        const prev = text[i - 1]
        // “3.5”“e.g”里的点不算；点后面是空白、结尾或中文才算句末
        hit = (next === undefined || /\s/.test(next) || WIDE.test(next)) && !(prev && /\d/.test(prev) && next && /\d/.test(next))
      }
    } else if (CLAUSE_END.has(ch) || /\s/.test(ch)) {
      hit = true
    }
    if (!hit) continue
    let j = i + 1
    while (j < text.length && CLOSERS.has(text[j])) j++
    best = j
  }
  return best
}

/**
 * 把文字截到 maxTokens 以内（留一成余量），截在句子边界。预算内最后一个句子边界留下的不到一半时
 * （前面是一个很长、中间没有句号的句子），退到分句边界（逗号、顿号、空白），再不行硬截。不加省略号，不改写。
 * @returns {{ text: string, truncated: boolean }}
 */
export function fitToTokens(text, maxTokens, { safety = 0.9 } = {}) {
  const s = String(text ?? '').trim()
  const budget = Math.max(1, Math.floor(maxTokens * safety))
  if (estimateTokens(s) <= budget) return { text: s, truncated: false }
  let acc = 0
  let limit = 0
  for (const ch of s) {
    const w = charTokens(ch)
    if (acc + w > budget) break
    acc += w
    limit += ch.length
  }
  const head = s.slice(0, limit)
  const sentence = lastBoundary(head, s, true)
  const clause = lastBoundary(head, s, false)
  let cut = sentence
  if (cut < limit / 2) cut = Math.max(sentence, clause)
  if (cut <= 0) cut = limit
  return { text: s.slice(0, cut).trimEnd(), truncated: true }
}

/** 这句话是不是以句末标点结尾（跳过结尾的引号、括号）。 */
export function endsSentence(text) {
  const s = String(text ?? '').trimEnd()
  let i = s.length - 1
  while (i >= 0 && CLOSERS.has(s[i])) i--
  if (i < 0) return false
  return ['。', '！', '？', '!', '?', '…', '.'].includes(s[i])
}

const BACKCHANNEL_CJK = /^(?:嗯哼|嗯嗯|嗯|哦|噢|喔|啊|呃|哈哈|呵呵|对的|对|是的|是|好的|好|行|可以|没错|明白|了解|知道了|收到)+$/
const BACKCHANNEL_LATIN = new Set([
  'ok', 'okay', 'yeah', 'yes', 'yep', 'yup', 'right', 'sure', 'mm', 'mhm', 'hmm', 'uhhuh', 'mmhmm', 'uh', 'um', 'ah', 'oh', 'gotit', 'isee', 'cool', 'nice',
])

/** 是不是只是附和（“嗯”“对对”“好的”“mm-hmm”），不是要打断它。空字符串也算。 */
export function isBackchannel(text) {
  const t = String(text ?? '').toLowerCase().replace(/[-‐]/g, '').replace(/[\s\p{P}\p{S}]+/gu, ' ').trim()
  if (!t) return true
  if (BACKCHANNEL_CJK.test(t.replace(/\s+/g, ''))) return true
  const words = t.split(' ').filter(Boolean)
  if (words.length <= 3) {
    if (words.every((w) => BACKCHANNEL_LATIN.has(w))) return true
    if (BACKCHANNEL_LATIN.has(words.join(''))) return true
  }
  return false
}

function joinUtterances(a, b) {
  const left = a.trimEnd()
  const right = b.trimStart()
  const last = left.slice(-1)
  if (!left) return right
  if (/[。！？!?.,，；;、…:：]/.test(last)) return left + (WIDE.test(last) ? '' : ' ') + right
  if (WIDE.test(last)) return `${left}，${right}`
  return `${left} ${right}`
}

/**
 * GPT-Live 的委托不带任务文字：从委托位置（offsetMs）之前用户的转写片段里拼出“用户想做的事”。
 *   只用 seq 大于 afterSeq 的片段（上一次委托已经用过的不再用），只看委托前 windowMs 内、委托后 toleranceMs 以内开始的片段；
 *   片段按到达顺序直接接上（转写片段本来就是连续的增量），时间轴上隔得远的两段之间加分隔；最长 maxChars（保留结尾）。
 * @param {{ seq: number, text: string, startMs: number|null, endMs: number|null }[]} log
 * @returns {{ text: string, lastSeq: number }}
 */
export function buildRequestFromLog(log, {
  offsetMs = null, afterSeq = 0, windowMs = DEFAULT_TIMING.requestWindowMs, toleranceMs = DEFAULT_TIMING.requestToleranceMs,
  gapMs = DEFAULT_TIMING.requestGapMs, maxChars = DEFAULT_TIMING.requestMaxChars,
} = {}) {
  const upper = offsetMs != null ? offsetMs + toleranceMs : Infinity
  const lower = offsetMs != null ? offsetMs - windowMs : -Infinity
  const picked = log.filter((f) => f.seq > afterSeq
    && (f.startMs == null || f.startMs <= upper)
    && (f.endMs == null || f.endMs >= lower))
  let text = ''
  let prevEnd = null
  for (const f of picked) {
    if (!f.text) continue
    if (text && prevEnd != null && f.startMs != null && f.startMs - prevEnd > gapMs) text = joinUtterances(text, f.text)
    else text += f.text
    if (f.endMs != null) prevEnd = f.endMs
  }
  text = text.replace(/\s+/g, ' ').trim()
  if (text.length > maxChars) {
    text = text.slice(text.length - maxChars)
    const m = /[。！？!?.，,；;、]\s*/.exec(text)
    if (m && m.index < maxChars * 0.4) text = text.slice(m.index + m[0].length)
    text = text.trim()
  }
  return { text, lastSeq: picked.length ? picked[picked.length - 1].seq : 0 }
}

/** PCM16 小端的峰值有没有超过 threshold（超过就提前返回）。 */
function peakAbove(buf, threshold) {
  const n = buf.length >> 1
  for (let i = 0; i < n; i++) {
    const v = buf.readInt16LE(i * 2)
    if (v > threshold || v < -threshold) return true
  }
  return false
}

// ───────────────────────── 会话 ─────────────────────────

/** 照哪一家的说法。 */
export function pickDialect({ id, session }) {
  const name = session?.dialect
  if (Object.hasOwn(DIALECTS, name)) return DIALECTS[name]
  throw voiceError('VOICE_CONFIG', `语音档案 ${id} 的 session.dialect 不对：${name}（只能是 ${Object.keys(DIALECTS).join('、')}）`)
}

function num(v) {
  return Number.isFinite(v) ? v : null
}

/** session.closed 的 reason → 'close' 事件的 reason。 */
function mapCloseReason(reason) {
  switch (reason) {
    case 'expired': return 'limit'
    case 'content': return 'content'
    case 'connection_lost': return 'dropped'
    case 'remote_hangup': return 'remote'
    case 'close_requested': return 'remote'
    default: return 'remote'
  }
}

const CLOSE_TEXT = {
  expired: '会话到了时长上限，服务器结束了会话',
  content: '内容被安全过滤拦下，服务器结束了会话',
  connection_lost: '服务器那边的连接断了，会话结束',
  remote_hangup: '服务器结束了会话',
  close_requested: '服务器结束了会话',
}

function mapVendorError(e) {
  const s = `${e.type || ''} ${e.code || ''}`
  if (/auth|api[_-]?key|permission|unauthori|forbidden/i.test(s)) return 'VOICE_AUTH'
  if (/server_error|internal|unavailable|overload|rate_limit|quota/i.test(s)) return 'VOICE_CONNECT'
  return 'VOICE_PROTOCOL'
}

class DelegatingLiveSession {
  #profile
  #dialect
  #credentials
  #instructions
  #voice
  #debug
  #T
  #emitter = new EarlyEmitter()
  #channel = null
  #offs = []
  #timers
  #tag = Math.random().toString(36).slice(2, 6)
  #eventSeq = 0
  #appendMax

  #tools
  #started = false
  #startWaiter = null
  #muted = false
  #closing = false
  #closePromise = null
  #closeWaiter = null
  #finished = false
  #socketClosed = false
  #serverClosed = null
  #sessionId = null

  #calls = new Set()
  #delegations = new Map()
  #order = []
  #pending = []
  #inputLog = []
  #inputSeq = 0
  #consumedSeq = 0

  #turnSeq = { in: 0, out: 0 }
  #user = null
  #lastUser = null
  #turnHistory = []
  #awaiting = []
  #delegatedTurns = new Set()
  #usedTurns = new Set()
  #lastDelegation = null
  #agent = null
  #agentPending = null
  #lastOutAudioEndMs = null

  constructor({ profile, dialect, credentials, instructions, voice, debug, clock, timing }) {
    this.#profile = profile
    this.#dialect = dialect
    this.#credentials = credentials
    this.#instructions = instructions
    this.#voice = voice
    this.#debug = typeof debug === 'function' ? debug : null
    this.#timers = new Timers(clock)
    this.#T = { ...DEFAULT_TIMING, ...(profile?.session?.quirks?.timing || {}), ...(timing || {}) }
    const q = profile?.session?.quirks || {}
    this.#appendMax = Number.isInteger(q.appendMaxTokens) && q.appendMaxTokens > 0 ? q.appendMaxTokens : dialect.appendMaxTokens
    this.#tools = dialect.tools
    const audio = Object.freeze({ inputRate: profile.audio.inputRate, outputRate: profile.audio.outputRate })
    this.api = Object.freeze({
      profile,
      audio,
      appendAudio: (pcm) => this.appendAudio(pcm),
      setMuted: (muted) => this.setMuted(muted),
      say: (args) => this.say(args),
      note: (args) => this.note(args),
      resolve: (id, args) => this.resolve(id, args),
      interrupt: (args) => this.interrupt(args),
      close: (reason) => this.close(reason),
      on: (type, listener) => this.#emitter.on(type, listener),
    })
  }

  // ── 连接 ──

  async open({ url, headers, signal, WebSocketImpl }) {
    const d = this.#dialect
    const secrets = this.#credentials?.secrets || (this.#credentials?.apiKey ? [this.#credentials.apiKey] : [])
    this.#channel = await openSocket({ url, headers, WebSocketImpl, signal, secrets })
    const ch = this.#channel
    this.#offs.push(ch.onJson((msg) => this.#onMessage(msg)))
    this.#offs.push(ch.onClose((info) => this.#onSocketClose(info)))
    this.#offs.push(ch.onError((err) => this.#onSocketError(err)))

    const started = new Promise((resolve, reject) => { this.#startWaiter = { resolve, reject } })
    const timer = this.#timers.after(this.#T.startTimeoutMs, () => {
      this.#failStart(voiceError('VOICE_CONNECT', `${d.label}：${Math.round(this.#T.startTimeoutMs / 1000)} 秒内会话配置没有被接受`, { retryable: true }))
    })
    const onAbort = () => this.#failStart(voiceError('VOICE_CONNECT', `${d.label}：连接被取消`, { aborted: true }))
    signal?.addEventListener('abort', onAbort, { once: true })
    this.#configure()
    try {
      await started
    } catch (err) {
      this.#finished = true
      this.#timers.clear()
      for (const off of this.#offs.splice(0)) off()
      try { this.#channel.terminate?.() } catch {}
      throw err
    } finally {
      this.#timers.cancel(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    this.#emitter.release()
    return this.api
  }

  #configure() {
    this.#send(this.#dialect.startMessage({
      profile: this.#profile, instructions: this.#instructions, voice: this.#voice, tools: this.#tools, eventId: this.#eventId('start'),
    }))
  }

  #failStart(err) {
    const w = this.#startWaiter
    if (!w || this.#started) return
    this.#startWaiter = null
    w.reject(err)
  }

  // ── 小工具 ──

  #eventId(kind) {
    this.#eventSeq += 1
    return `evt_${kind}_${this.#tag}_${this.#eventSeq}`
  }

  #send(msg) {
    if (!this.#channel || this.#socketClosed) return false
    if (this.#debug) {
      try { this.#debug('out', summarizeForDebug(msg)) } catch {}
    }
    return this.#channel.sendJson(msg)
  }

  #redact(text) {
    return redactSecrets(String(text ?? ''), this.#credentials?.secrets || [this.#credentials?.apiKey].filter(Boolean))
  }

  #nextItem(kind) {
    this.#turnSeq[kind] += 1
    return `${kind}-${this.#tag}-${this.#turnSeq[kind]}`
  }

  // ── 上层调用 ──

  appendAudio(pcm) {
    if (this.#finished || this.#closing || this.#muted || !pcm) return
    let buf = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm.buffer ? new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) : pcm)
    if (buf.length % 2) buf = buf.subarray(0, buf.length - 1)
    if (!buf.length) return
    this.#send(this.#dialect.audio(pcmToBase64(buf)))
  }

  setMuted(muted) {
    const m = Boolean(muted)
    if (m === this.#muted) return
    this.#muted = m
    if (this.#finished || this.#closing) return
    this.#send(this.#dialect.mute(m, this.#eventId(m ? 'mute' : 'unmute')))
  }

  /** 最近一次没被拒绝的委托的 delegation_id；没有时 null。 */
  #targetDelegation() {
    return this.#order.findLast((rec) => rec.resolved !== 'rejected')?.wireId ?? null
  }

  #append(kind, delegationId, content) {
    const fitted = fitToTokens(content, this.#appendMax)
    if (!fitted.text) return null
    const eventId = this.#eventId(kind)
    const msg = kind === 'commentary'
      ? this.#dialect.commentary({ delegationId, content: fitted.text, eventId })
      : this.#dialect.thinking({ delegationId, content: fitted.text, eventId })
    this.#send(msg)
    return fitted
  }

  /** verbatim 忽略：两家都没有“一字不差地念”的通道（旁白会被转述），capabilities.verbatim 为 false。 */
  say({ text } = {}) {
    if (this.#finished || this.#closing) return
    const content = String(text ?? '').trim()
    if (!content) return
    this.#append('commentary', this.#targetDelegation(), content)
  }

  note({ text } = {}) {
    if (this.#finished || this.#closing) return
    const content = String(text ?? '').trim()
    if (!content) return
    const delegationId = this.#targetDelegation()
    if (delegationId == null && this.#dialect.thinkingNeedsDelegation) {
      this.#send(this.#dialect.message({ content: fitToTokens(content, this.#appendMax).text, eventId: this.#eventId('note') }))
      return
    }
    this.#append('thinking', delegationId, content)
  }

  resolve(id, { status, text } = {}) {
    if (this.#finished || this.#closing) return
    const rec = this.#delegations.get(String(id))
    if (!rec || rec.resolved) return
    rec.resolved = status === 'rejected' ? 'rejected' : 'accepted'
    const content = String(text ?? '').trim()
    if (rec.resolved === 'rejected') {
      if (content) this.#append('commentary', rec.wireId, content)
      else this.#append('thinking', rec.wireId, 'rejected')
    } else if (content) {
      this.#append('thinking', rec.wireId, content)
    }
  }

  /** 两家都没有截断或取消它说话的事件：空操作。还没放的声音由上层自己清（收到 'interrupted' 时）。 */
  interrupt() {}

  close(reason) {
    if (this.#closePromise) return this.#closePromise
    const why = reason ? String(reason) : 'client'
    this.#closePromise = (async () => {
      if (this.#finished) return
      this.#closing = true
      if (!this.#socketClosed) {
        const done = new Promise((resolve) => { this.#closeWaiter = resolve })
        const timer = this.#timers.after(this.#T.closeTimeoutMs, () => this.#closeWaiter?.())
        this.#send(this.#dialect.close(this.#eventId('close')))
        await done
        this.#timers.cancel(timer)
        this.#closeWaiter = null
        if (!this.#socketClosed) {
          try { await this.#channel.close(1000, '') } catch {}
        }
      }
      this.#finish({ code: 1000, reason: why })
    })()
    return this.#closePromise
  }

  // ── 服务器消息 ──

  #onMessage(msg) {
    if (this.#finished || !msg || typeof msg !== 'object') return
    if (this.#debug) {
      try { this.#debug('in', summarizeForDebug(msg)) } catch {}
    }
    const d = this.#dialect
    const type = msg.type
    if (type === d.startedType) {
      if (!this.#started && this.#startWaiter) {
        const info = d.parseStarted(msg)
        this.#sessionId = info.sessionId ?? this.#sessionId
        this.#started = true
        const w = this.#startWaiter
        this.#startWaiter = null
        w.resolve(info)
      }
      return
    }
    switch (type) {
      case 'session.output_audio.delta': return this.#onAgentAudio(msg)
      case 'session.output_transcript.delta': return this.#onAgentText(msg)
      case 'session.input_transcript.delta': return this.#onUserText(msg)
      case 'session.delegation.created': return this.#onDelegation(d.decodeDelegation(msg))
      case 'session.usage.updated':
        this.#emitter.emit('usage', {
          vendor: d.name,
          seconds: num(msg.usage?.seconds),
          contextWindowUsageRatio: num(msg.context_window?.usage_ratio),
        })
        return
      case 'session.closed': return this.#onServerClosed(msg)
      case 'error': return this.#onServerError(d.decodeError(msg))
      case 'session.created':
        this.#sessionId ??= msg.session?.id ?? null
        return
      default: {
        const call = d.decodeCall?.(msg)
        // 不是函数调用的：回执（*.appended、input_audio.muted/unmuted）、session.warmed、info 等只进 debug
        if (call) this.#onCall(call)
      }
    }
  }

  /** 它调了我们声明的函数：马上回收到了。同一次调用可能出现在几个事件里，只算一次。 */
  #onCall({ id, name }) {
    if (this.#calls.has(id)) return
    this.#calls.add(id)
    const event = { stop: 'stop', end_conversation: 'end' }[name]
    this.#send(this.#dialect.callOutput({ id, output: { status: event ? 'accepted' : 'rejected' }, eventId: this.#eventId('call') }))
    if (event) this.#emitter.emit(event, { id })
    else this.#emitter.emit('error', { code: 'VOICE_PROTOCOL', message: `${this.#dialect.label} 调用了不认识的函数：${name}`, fatal: false })
  }

  #onServerError(e) {
    const detail = [e.code, e.message].filter(Boolean).join('：')
    const message = this.#redact(`${this.#dialect.label} 报错：${detail || '（没有说明）'}`).slice(0, 500)
    const err = voiceError(mapVendorError(e), message, { codes: codesIn(e), vendorCode: e.code ?? null, vendorType: e.type ?? null })
    if (!this.#started) {
      if (this.#tools.length && err.code === 'VOICE_PROTOCOL' && !failureCode(err, this.#profile.session?.errors)) {
        // 函数怎么声明是推断的：不收就不带着再来一次，“停”照旧由语音前台从用户的话里听。欠费、型号不对的，再来一次也一样
        this.#tools = []
        return this.#configure()
      }
      this.#failStart(err)
      return
    }
    const { code, codes, vendorCode, vendorType } = err
    this.#emitter.emit('error', { code, codes, message, fatal: false, vendorCode, vendorType, clientEventId: e.clientEventId ?? null })
  }

  #onServerClosed(msg) {
    const reason = typeof msg.reason === 'string' ? msg.reason : null
    this.#serverClosed = { reason }
    if (Number.isFinite(msg.usage?.seconds)) this.#emitter.emit('usage', { vendor: this.#dialect.name, seconds: msg.usage.seconds, final: true })
    if (!this.#started) {
      this.#failStart(voiceError('VOICE_CONNECT', `${this.#dialect.label}：会话配置完成之前服务器就结束了会话（${reason || '没有说明'}）`))
      return
    }
    if (this.#closing) {
      this.#closeWaiter?.()
      return
    }
    const mapped = mapCloseReason(reason)
    this.#emitter.emit('error', {
      code: 'VOICE_CONNECT',
      message: `${this.#dialect.label}：${CLOSE_TEXT[reason] || `服务器结束了会话（${reason || '没有说明'}）`}`,
      fatal: true,
      reason: mapped,
      vendorReason: reason,
    })
    // 服务器说完 session.closed 会自己断；不断的话我们来断
    const ch = this.#channel
    this.#timers.after(200, () => {
      if (!this.#socketClosed) ch.close(1000, '').catch(() => {})
    })
  }

  #onSocketClose(info) {
    this.#socketClosed = true
    const code = info?.code ?? 1006
    const why = info?.reason ? `：${this.#redact(info.reason).slice(0, 200)}` : ''
    if (!this.#started) {
      this.#failStart(voiceError('VOICE_CONNECT', `${this.#dialect.label}：会话配置完成之前连接就断了（关闭码 ${code}${why}）`, { closeCode: code, retryable: true }))
      return
    }
    if (this.#closing) {
      this.#closeWaiter?.()
      return
    }
    if (this.#serverClosed) {
      this.#finish({ code, reason: mapCloseReason(this.#serverClosed.reason) })
      return
    }
    this.#emitter.emit('error', { code: 'VOICE_CONNECT', message: `${this.#dialect.label}：连接意外断开（关闭码 ${code}${why}）`, fatal: true, reason: 'dropped' })
    this.#finish({ code, reason: 'dropped' })
  }

  #onSocketError(err) {
    if (this.#finished || this.#closing || !this.#started) return
    this.#emitter.emit('error', { code: err?.code || 'VOICE_CONNECT', message: this.#redact(err?.message || String(err)), fatal: false })
  }

  #finish({ code, reason }) {
    if (this.#finished) return
    // 收尾：还开着的一句话按停下处理（不判打断），然后才 close
    if (this.#agent) {
      const a = this.#agent
      this.#agent = null
      this.#timers.cancel(a.timer)
      this.#emitter.emit('agent_speech', { phase: 'stop', itemId: a.itemId, derived: true })
      this.#agentPending = a
    }
    this.#finalizeAgentPending()
    if (this.#user) this.#endUser()
    this.#finished = true
    this.#timers.clear()
    for (const job of this.#pending) job.done = true
    this.#pending = []
    for (const off of this.#offs.splice(0)) off()
    this.#emitter.emit('close', { code, reason })
  }

  // ── 委托 ──

  #onDelegation(ev) {
    if (!ev?.id) {
      this.#emitter.emit('error', { code: 'VOICE_PROTOCOL', message: `${this.#dialect.label}：委托事件没有编号，忽略`, fatal: false })
      return
    }
    if (ev.target && ev.target !== 'client') return
    const known = this.#delegations.get(ev.id)
    if (known) {
      // 千问：同一个任务的补充（复用同一个 delegation_id）；没有新的补充就是重复的事件
      const more = ev.supplements.slice(known.supplementsSeen)
      for (const text of more) {
        known.supplementsSeen += 1
        const id = `${known.id}#${known.supplementsSeen}`
        this.#delegations.set(id, { id, wireId: known.wireId, resolved: null, supplementsSeen: 0 })
        this.#emitter.emit('delegate', { id, request: text, mode: 'act', supplementOf: known.id })
      }
      return
    }
    const rec = { id: ev.id, wireId: ev.id, resolved: null, supplementsSeen: ev.supplements.length }
    this.#delegations.set(ev.id, rec)
    this.#order.push(rec)
    const last = this.#lastDelegation
    const link = { offsetMs: ev.offsetMs, wall: this.#timers.now(), prev: last ? { offsetMs: last.offsetMs, wall: last.wall } : null }
    this.#lastDelegation = link
    if (!this.#dialect.requestFromTranscript) {
      let request = [ev.summary, ...ev.supplements].filter(Boolean).join('；')
      if (!request) {
        const taken = this.#takeRequest(ev.offsetMs)
        request = taken.text
        link.usesTurns = taken.turns
      }
      this.#emitDelegate(rec, request, link)
      return
    }
    const job = { rec, link, offsetMs: ev.offsetMs, since: this.#timers.now(), settled: false, done: false, timer: null }
    this.#pending.push(job)
    job.timer = this.#timers.after(this.#T.delegationSettleMs, () => {
      job.settled = true
      this.#drainPending(false)
    })
  }

  #takeRequest(offsetMs) {
    const T = this.#T
    const out = buildRequestFromLog(this.#inputLog, {
      offsetMs, afterSeq: this.#consumedSeq, windowMs: T.requestWindowMs, toleranceMs: T.requestToleranceMs, gapMs: T.requestGapMs, maxChars: T.requestMaxChars,
    })
    const turns = new Set()
    if (out.lastSeq) {
      // 拼进这次委托的话，所在的句子算“已经交出去了”，下一次委托找 turnId 时不再算它
      for (const f of this.#inputLog) if (f.seq > this.#consumedSeq && f.seq <= out.lastSeq && f.turnId) turns.add(f.turnId)
      for (const id of turns) this.#usedTurns.add(id)
      this.#consumedSeq = Math.max(this.#consumedSeq, out.lastSeq)
    }
    return { ...out, turns }
  }

  /** GPT-Live：按到达顺序把等转写的委托发出去。force 为 true 时不管有没有拼出文字都发。 */
  #drainPending(force) {
    while (this.#pending.length) {
      const job = this.#pending[0]
      if (!job.settled && !force) return
      const T = this.#T
      const peek = buildRequestFromLog(this.#inputLog, {
        offsetMs: job.offsetMs, afterSeq: this.#consumedSeq, windowMs: T.requestWindowMs, toleranceMs: T.requestToleranceMs, gapMs: T.requestGapMs, maxChars: T.requestMaxChars,
      })
      const waited = this.#timers.now() - job.since
      if (!peek.text && !force && waited < T.delegationMaxWaitMs) {
        // 一个片段都还没到：再等等（新片段到了会再试，最多等到 delegationMaxWaitMs）
        if (!job.waiting) {
          job.waiting = true
          this.#timers.cancel(job.timer)
          job.timer = this.#timers.after(T.delegationMaxWaitMs - waited, () => this.#drainPending(true))
        }
        return
      }
      this.#pending.shift()
      job.done = true
      this.#timers.cancel(job.timer)
      const { text, turns } = this.#takeRequest(job.offsetMs)
      job.link.usesTurns = turns
      this.#emitDelegate(job.rec, text, job.link)
      force = false
    }
  }

  /**
   * 引出这次委托的那一句（delegate 的 turnId）。两家的委托事件都不带“哪一句”，按会话时间轴对：
   * 上一次委托之后、这次委托之前 turnLinkWindowMs 以内开口的、不只是附和的用户句子，正好一句时就是它；
   * 没有或有好几句（对不准）时不填，让上层按文字去对。
   */
  #turnIdFor(link) {
    const T = this.#T
    const prev = link.prev
    const turns = [...this.#turnHistory]
    if (this.#user) turns.push(this.#snapshotUser(this.#user))
    const hits = turns.filter((t) => {
      if (!t.text || t.backchannel) return false
      if (this.#delegatedTurns.has(t.turnId)) return false // 已经是前一次委托的那一句
      if (this.#usedTurns.has(t.turnId) && !link.usesTurns?.has(t.turnId)) return false
      if (link.offsetMs != null && t.startMs != null) {
        if (t.startMs > link.offsetMs + T.requestToleranceMs) return false
        if ((t.endMs ?? t.startMs) < link.offsetMs - T.turnLinkWindowMs) return false
        if (prev?.offsetMs != null && (t.endMs ?? t.startMs) <= prev.offsetMs) return false
        return true
      }
      if (t.startWall > link.wall) return false
      if (t.endWall < link.wall - T.turnLinkWindowMs) return false
      return !prev || t.startWall > prev.wall
    })
    return hits.length === 1 ? hits[0].turnId : undefined
  }

  #emitDelegate(rec, request, link) {
    const turnId = this.#turnIdFor(link)
    if (turnId) {
      // 它把这一句交出来了：当然是对它说的。这一句还没说完的话，说完时直接报 addressed
      this.#delegatedTurns.add(turnId)
      const waiting = this.#awaiting.find((t) => t.turnId === turnId)
      if (waiting) this.#reportTurn(waiting, true)
    }
    this.#emitter.emit('delegate', turnId ? { id: rec.id, request, mode: 'act', turnId } : { id: rec.id, request, mode: 'act' })
  }

  // ── 用户这一侧 ──

  #onUserText(msg) {
    const delta = typeof msg.delta === 'string' ? msg.delta : ''
    if (!delta) return
    const T = this.#T
    const now = this.#timers.now()
    const startMs = num(msg.start_ms)
    const endMs = num(msg.end_ms)
    let u = this.#user
    if (u && startMs != null && u.endMs != null && startMs - u.endMs > T.userGapMs) {
      this.#endUser()
      u = null
    }
    if (!u) {
      u = { itemId: this.#nextItem('in'), text: '', startMs, endMs, startWall: now, lastWall: now, timer: null }
      this.#user = u
      this.#emitter.emit('user_speech', { phase: 'start', itemId: u.itemId, derived: true })
    }
    this.#inputSeq += 1
    this.#inputLog.push({ seq: this.#inputSeq, text: delta, startMs, endMs, turnId: u.itemId })
    if (this.#inputLog.length > 600) this.#inputLog.splice(0, this.#inputLog.length - 400)
    u.text += delta
    if (u.startMs == null && startMs != null) u.startMs = startMs
    if (endMs != null) u.endMs = u.endMs == null ? endMs : Math.max(u.endMs, endMs)
    u.lastWall = now
    this.#emitter.emit('user_text', { text: u.text.trim(), final: false, itemId: u.itemId, turnId: u.itemId })
    this.#timers.cancel(u.timer)
    u.timer = this.#timers.after(T.userHangoverMs, () => this.#endUser())
    // 用户正压着它说实质内容：它一停就按打断判断，等待时间缩短
    if (this.#agent) this.#armAgentStop()
    // GPT-Live：有委托在等转写
    if (this.#pending.length) this.#drainPending(false)
  }

  #snapshotUser(u) {
    const text = u.text.trim()
    return {
      turnId: u.itemId, text, startMs: u.startMs, endMs: u.endMs, startWall: u.startWall, endWall: u.lastWall,
      backchannel: isBackchannel(text), reported: false, timer: null,
    }
  }

  /**
   * 用户一句说完：user_speech stop、user_text final，然后决定 user_turn 的 addressed。
   * 两家协议都没有“这一句转写完成”“为这一句建了回应”的事件，所以按它的反应判断：
   *   附和（isBackchannel）→ 马上报 false；它已经把这一句交出来了（delegate 带着这一句的 turnId）→ 马上报 true；
   *   它在这一句开口之后开始说、而且说的不只是附和（#checkSubstantive）→ true；turnReactionMs 内都没有 → false。
   */
  #endUser() {
    const u = this.#user
    if (!u) return
    this.#timers.cancel(u.timer)
    this.#user = null
    this.#lastUser = { startMs: u.startMs, endMs: u.endMs, startWall: u.startWall, endWall: u.lastWall, text: u.text }
    this.#emitter.emit('user_speech', { phase: 'stop', itemId: u.itemId, derived: true })
    this.#emitter.emit('user_text', { text: u.text.trim(), final: true, itemId: u.itemId, turnId: u.itemId })
    const t = this.#snapshotUser(u)
    this.#turnHistory.push(t)
    if (this.#turnHistory.length > 40) this.#turnHistory.splice(0, this.#turnHistory.length - 30)
    if (!t.text) return
    this.#awaiting.push(t)
    if (t.backchannel) return this.#reportTurn(t, false)
    if (this.#delegatedTurns.has(t.turnId)) return this.#reportTurn(t, true)
    const a = this.#agent || this.#agentPending
    if (a && a.substantive && this.#startedAfter(a, t)) return this.#reportTurn(t, true)
    t.timer = this.#timers.after(this.#T.turnReactionMs, () => this.#reportTurn(t, false))
  }

  /** 它这一句是不是在用户那一句开口之后才开始的（时间轴优先，没有就用到达时间）。 */
  #startedAfter(a, t) {
    if (a.startMs != null && t.startMs != null) return a.startMs > t.startMs
    return a.startWall >= t.startWall
  }

  #reportTurn(t, addressed) {
    if (t.reported) return
    t.reported = true
    this.#timers.cancel(t.timer)
    const i = this.#awaiting.indexOf(t)
    if (i >= 0) this.#awaiting.splice(i, 1)
    this.#emitter.emit('user_turn', { turnId: t.turnId, text: t.text, addressed: Boolean(addressed) })
  }

  /**
   * 它这一句一旦成了“实质的回应”（文字不只是附和；没有转写时声音够长）：
   *   用户那一句还开着、而它是在用户停下之后才开口的 → 用户那一句到此为止（不再等 userHangoverMs）；
   *   等着判断的用户句子里，在它开口之前开口的 → addressed true。
   */
  #checkSubstantive(a) {
    if (a.substantive) return
    const T = this.#T
    const text = a.text.trim()
    if (text ? isBackchannel(text) : a.audioMs < T.substantiveAudioMs) return
    a.substantive = true
    const u = this.#user
    if (u) {
      const afterUser = a.startMs != null && u.endMs != null ? a.startMs >= u.endMs : a.startWall >= u.lastWall
      if (afterUser) this.#endUser()
    }
    for (const t of [...this.#awaiting]) if (this.#startedAfter(a, t)) this.#reportTurn(t, true)
  }

  // ── 它这一侧 ──

  #onAgentAudio(msg) {
    const pcm = base64ToPcm(msg.delta)
    if (!pcm.length) return
    const T = this.#T
    const now = this.#timers.now()
    const startMs = num(msg.start_ms)
    const endMs = num(msg.end_ms)
    // 时间轴倒回：新片段从已经发过的声音中间开始，之前那句后面的部分作废（只有声音带时间的方言才看得出来）
    if (startMs != null && this.#lastOutAudioEndMs != null && startMs < this.#lastOutAudioEndMs - T.rewindToleranceMs) {
      const victim = this.#agent || this.#agentPending
      if (victim && !victim.interrupted) {
        victim.interrupted = true
        this.#emitter.emit('interrupted', { itemId: victim.itemId, derived: true })
        if (victim === this.#agent) this.#stopAgent({ judged: true })
        this.#finalizeAgentPending()
      }
      this.#lastOutAudioEndMs = null
    }
    if (endMs != null) this.#lastOutAudioEndMs = this.#lastOutAudioEndMs == null ? endMs : Math.max(this.#lastOutAudioEndMs, endMs)
    const voiced = peakAbove(pcm, T.voicedPeak)
    let a = this.#agent
    if (!a) {
      if (!voiced) return // 一句话之外的静音不往上送
      a = this.#startAgent(now)
    }
    this.#emitter.emit('agent_audio', { pcm, itemId: a.itemId })
    const ms = pcmMs(pcm.length, this.#profile.audio.outputRate)
    a.audioMs += ms
    // 放音游标：按“收到就接着放”估计这段声音什么时候放完。服务器比实时发得快时，“停了”要从放完那一刻算起，
    // 否则它领先发来的一大段还在放，这边就以为它停了（会把附和误判成打断、把一句话切成两句）
    a.playCursor = Math.max(a.playCursor, now) + ms
    if (voiced) {
      a.lastActivityWall = Math.max(a.lastActivityWall, a.playCursor)
      if (startMs != null && a.startMs == null) a.startMs = startMs
      if (endMs != null) a.endMs = a.endMs == null ? endMs : Math.max(a.endMs, endMs)
      this.#armAgentStop()
    }
    this.#checkSubstantive(a)
  }

  #onAgentText(msg) {
    const delta = typeof msg.delta === 'string' ? msg.delta : ''
    if (!delta) return
    const T = this.#T
    const now = this.#timers.now()
    const startMs = num(msg.start_ms)
    const endMs = num(msg.end_ms)
    let a = this.#agent
    if (a && startMs != null && a.textEndMs != null && startMs - a.textEndMs > T.agentGapMs) {
      this.#stopAgent()
      a = null
    }
    if (!a) {
      const p = this.#agentPending
      if (p && (startMs == null || p.textEndMs == null || startMs - p.textEndMs <= T.agentGapMs)) {
        // 刚停下那一句的迟到转写
        p.text += delta
        if (endMs != null) p.textEndMs = p.textEndMs == null ? endMs : Math.max(p.textEndMs, endMs)
        this.#emitter.emit('agent_text', { text: p.text.trim(), final: false, itemId: p.itemId })
        this.#timers.cancel(p.timer)
        p.timer = this.#timers.after(T.agentTextGraceMs, () => this.#finalizeAgentPending())
        this.#checkSubstantive(p)
        return
      }
      a = this.#startAgent(now)
    }
    a.text += delta
    if (startMs != null) {
      if (a.textStartMs == null) a.textStartMs = startMs
      if (a.startMs == null || startMs < a.startMs) a.startMs = startMs
    }
    if (endMs != null) {
      a.textEndMs = a.textEndMs == null ? endMs : Math.max(a.textEndMs, endMs)
      a.endMs = a.endMs == null ? endMs : Math.max(a.endMs, endMs)
    }
    a.lastActivityWall = Math.max(a.lastActivityWall, now)
    this.#emitter.emit('agent_text', { text: a.text.trim(), final: false, itemId: a.itemId })
    this.#armAgentStop()
    this.#checkSubstantive(a)
  }

  #startAgent(now) {
    this.#finalizeAgentPending()
    const a = {
      itemId: this.#nextItem('out'), text: '', startMs: null, endMs: null, textStartMs: null, textEndMs: null,
      startWall: now, lastActivityWall: now, playCursor: now, audioMs: 0, timer: null, interrupted: false, substantive: false,
    }
    this.#agent = a
    this.#emitter.emit('agent_speech', { phase: 'start', itemId: a.itemId, derived: true })
    return a
  }

  /** 用户这一句是不是在它这一句开口之后才开口、说的不只是附和。 */
  #bargesIn(a, u) {
    if (!u || isBackchannel(u.text)) return false
    if (u.startMs != null && a.startMs != null) return u.startMs > a.startMs
    return u.startWall > a.startWall
  }

  #armAgentStop() {
    const a = this.#agent
    if (!a) return
    const T = this.#T
    const wait = this.#bargesIn(a, this.#user) ? T.bargeInHangoverMs : T.agentHangoverMs
    this.#timers.cancel(a.timer)
    a.timer = this.#timers.after(a.lastActivityWall + wait - this.#timers.now(), () => this.#stopAgent())
  }

  /** 见文件开头“被打断”的三条。 */
  #judgeInterrupted(a) {
    const T = this.#T
    const u = this.#user || this.#lastUser
    if (!u || isBackchannel(u.text)) return false
    let during
    if (u.startMs != null && a.startMs != null && a.endMs != null) during = u.startMs > a.startMs && u.startMs < a.endMs - T.overlapMinMs
    else during = u.startWall > a.startWall && u.startWall < a.lastActivityWall
    if (!during) return false
    let still = this.#user === u
    if (!still) {
      if (u.endMs != null && a.endMs != null) still = u.endMs >= a.endMs - T.overlapRecentMs
      else still = u.endWall >= a.lastActivityWall - T.overlapRecentMs
    }
    if (!still) return false
    if (a.text.trim() && endsSentence(a.text)) return false
    return true
  }

  #stopAgent({ judged = false } = {}) {
    const a = this.#agent
    if (!a) return
    this.#timers.cancel(a.timer)
    this.#agent = null
    if (!judged && !a.interrupted && this.#judgeInterrupted(a)) {
      a.interrupted = true
      this.#emitter.emit('interrupted', { itemId: a.itemId, derived: true })
    }
    this.#emitter.emit('agent_speech', { phase: 'stop', itemId: a.itemId, derived: true })
    this.#finalizeAgentPending()
    this.#agentPending = a
    a.timer = this.#timers.after(this.#T.agentTextGraceMs, () => this.#finalizeAgentPending())
  }

  #finalizeAgentPending() {
    const p = this.#agentPending
    if (!p) return
    this.#timers.cancel(p.timer)
    this.#agentPending = null
    if (p.text.trim()) this.#emitter.emit('agent_text', { text: p.text.trim(), final: true, itemId: p.itemId })
  }
}

/**
 * 建一个 delegating-live 会话（参数见 base.mjs 的开头）。连接建立、会话配置被服务器接受之后才返回 VoiceSession。
 * 另外两个只给测试用的参数：clock（{ now, setTimeout, clearTimeout }，换成假时钟）和 timing（覆盖 DEFAULT_TIMING）。
 * language 两家都没有对应的字段，不用。
 */
export async function connect({ profile, credentials, instructions = '', language, voice, signal, WebSocketImpl, url, debug, clock, timing } = {}) {
  void language
  if (!profile || profile.connector !== 'delegating-live') {
    throw voiceError('VOICE_CONFIG', `delegating-live 连接器收到的档案不对：${profile?.id ?? '（没有档案）'}`)
  }
  const dialect = pickDialect(profile)
  const bad = dialect.checkAudio(profile.audio)
  if (bad) throw voiceError('VOICE_CONFIG', `语音档案 ${profile.id}：${bad}`)
  const creds = credentials || {}
  const dial = dialect.dial({ profile, credentials: creds, url })
  const session = new DelegatingLiveSession({
    profile, dialect, credentials: creds, instructions: String(instructions ?? ''), voice: voice ?? profile.session?.voice, debug, clock, timing,
  })
  return session.open({ ...dial, signal, WebSocketImpl })
}

export default { connect }
