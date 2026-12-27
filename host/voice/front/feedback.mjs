/**
 * 回灌规则：会话发给外壳的消息，VoiceFront 在转发的同时看一眼，决定让语音模型说什么（say）、只让它知道什么（note），
 * 以及对话开着时这条消息还要不要发给外壳（hide）。对应 contract “VoiceFront 的行为”里的回灌一段：
 *
 *   caption（规划模型要对用户说的话）→ say；对话开着时不再发给外壳（外壳显示的是语音模型真正说出的那句）。
 *           只上字幕、不念的照发给外壳：停下之后会话给的那句
 *   confirm → say “需要你确认：<title>”      done → say 结果      fail → say 原因
 *   state 变成 yielded → say “你在用这个窗口，我先停下了”；带 pause 时说 pause.message（停下的真实原因）
 *   step → note（不出声；胶囊上已经在显示）
 *
 * 补充（contract 没写，不出声，只为让它答得上“做到哪了”）：state 变成 stopped 写成 note。
 * 前缀（【后台·说给用户】/【后台·仅供了解】）由 VoiceFront 加，这里只给正文。
 *
 * verbatim：需要原样传达的内容（确认的问话、做不到的原因、带数字的结果）要求一字不差地念（档案 capabilities.verbatim
 * 为 true 的连接器照做，别的连接器忽略），免得它自己添油加醋。
 *
 * brief（边听边做）：结果只说一句、不超过 15 个字、不复述步骤。实测只告诉它“把结果说给用户”时，
 * 它会把七步从头念一遍，十几秒。所以本来就短的逐字念，长的写成“用不超过 15 个字……”的指令让它自己缩；问话也逐字念。
 * 短口令（done.quiet：往下滚、翻页）做完了眼睛看得见，不说；也不写 note——写一条会把待机的语音会话唤醒。
 *
 * written（docs/dev/screen.md）：会话说的话、结果、做不到的原因，外壳都原样写在屏幕上，名字、数字一个不少。嘴上只说
 * 一句短的：短的照念，长的让它自己缩。这一句不再上字幕（onScreen），不然会把屏幕上的全文顶掉；停嘴的时候也不用替它再写一遍。
 */

export const YIELDED_TEXT = '你在用这个窗口，我先停下了'
export const CONFIRM_ON_SCREEN_TEXT = '需要你在屏幕上点按钮确认'

/** 边听边做时，一句结果最多念这么几个字。 */
export const BRIEF_CHARS = 15
/** 规划模型要说的话（多半是问你一个问题），不超过这么长就逐字念。 */
const EXACT_CHARS = 40

const text = (v) => (typeof v === 'string' ? v.trim() : '')

/** 念出来有多长：汉字、数字一个算一个，英文一个词算一个，标点不算。 */
export function spokenLength(s) {
  return (String(s ?? '').normalize('NFKC').match(/[A-Za-z]+(?:['’][A-Za-z]+)*|[\p{L}\p{N}]/gu) ?? []).length
}

/**
 * 进度播报（contract：有事在做、而它已经 12 秒没出声时 say 一句当前的步骤）。
 * 步骤标题是“正在……”开头的（docs/UX.md），播报时换成“还在做：……”。
 */
export function progressText(stepTitle) {
  const t = text(stepTitle).replace(/^正在/, '').trim()
  return t ? `还在做：${t}` : ''
}

/**
 * @param {Object} msg                 会话发给外壳的消息（contract “外壳”一段，主机 → 外壳）
 * @param {Object} [ctx]
 * @param {string|null} [ctx.prevState]   上一条 state 的状态
 * @param {boolean} [ctx.recentFail]      刚刚发过 fail（会话在模型出错时先发 fail 再进 yielded，那不是用户接手）
 * @param {boolean} [ctx.brief]           边听边做：结果只说一句短的
 * @param {boolean} [ctx.written]         原文都写在屏幕上（前台的 alongside）
 * @returns {{ say?: string, verbatim?: boolean, note?: string, hide?: boolean, about?: string, onScreen?: boolean }}
 *   about：say 是一句指令时，它说的是什么（记进前情摘要的是这个，不是指令）；onScreen：屏幕上已经写着了
 */
export function feedbackFor(msg, { prevState = null, recentFail = false, brief = false, written = false } = {}) {
  if (!msg || typeof msg !== 'object') return {}
  if (written) {
    const fb = alongside(msg, { prevState, recentFail })
    return fb.say ? { ...fb, onScreen: true } : fb
  }
  switch (msg.type) {
    case 'caption': {
      // 带 spoken 的是它自己念过的；写明 false 的、停下之后来的是只给人看的
      if (typeof msg.spoken === 'boolean' || prevState === 'stopped') return {}
      const t = text(msg.text)
      // 半截的字幕不念也不显示：等定稿的那句一起念
      if (msg.final === false || !t) return { hide: true }
      return { say: t, ...(brief && spokenLength(t) <= EXACT_CHARS ? { verbatim: true } : {}), hide: true }
    }
    case 'confirm':
      return { say: `需要你确认：${text(msg.title) || '有一步要你点头'}`, verbatim: true }
    case 'done': {
      if (msg.quiet) return {}
      const summary = text(msg.summary)
      if (brief) return briefDone(summary)
      const say = summary || '做完了'
      return { say, ...(/\d/.test(say) ? { verbatim: true } : {}) }
    }
    case 'fail': {
      const t = text(msg.message)
      return { say: t || '这件事没做成', verbatim: true }
    }
    case 'state':
      if (msg.state === prevState) return {}
      // 停下不是因为用户接手（看不到窗口、模型没回应）：会话把真实原因放在 pause.message 里，原样说出来
      if (msg.state === 'yielded' && text(msg.pause?.message)) return { say: text(msg.pause.message), verbatim: true }
      if (msg.state === 'yielded' && !recentFail) return { say: YIELDED_TEXT, ...(brief ? { verbatim: true } : {}) }
      if (msg.state === 'stopped') return { note: '停下了' }
      return {}
    case 'step': {
      const t = text(msg.title)
      return t ? { note: t } : {}
    }
    default:
      return {}
  }
}

/** 屏幕上已经写着全文，嘴上说什么。 */
function alongside(msg, { prevState, recentFail }) {
  switch (msg.type) {
    case 'caption':
      if (typeof msg.spoken === 'boolean' || prevState === 'stopped' || msg.final === false) return {}
      return shortly(text(msg.text))
    case 'state':
      if (msg.state === 'yielded' && msg.state !== prevState && text(msg.pause?.message)) return shortly(text(msg.pause.message))
      break
    default:
  }
  return feedbackFor(msg, { prevState, recentFail, brief: true })
}

/** 不长的照念，长的让它挑要紧的说。 */
function shortly(t) {
  if (!t) return {}
  if (spokenLength(t) <= EXACT_CHARS) return { say: t, verbatim: true }
  return { say: `全文已经写在屏幕上了。用不超过 ${BRIEF_CHARS} 个字说给用户，是问题就把问题问出来：${t}`, about: t }
}

/** 边听边做的结果：短的照念，长的让它自己缩成一句。 */
function briefDone(summary) {
  if (spokenLength(summary) <= BRIEF_CHARS) return { say: summary || '做完了', verbatim: true }
  return { say: `用不超过 ${BRIEF_CHARS} 个字把结果说给用户，只说结果，不复述步骤，数字照念：${summary}`, about: summary }
}
