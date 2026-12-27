/**
 * 给语音模型的说明（contract “语音前台”一节：说明由语音前台统一写，连接器不改写内容，只负责放到协议要求的位置）。
 *
 * 回灌给语音模型的文字都带这两个前缀之一（见 ./feedback.mjs 和 ../front.mjs）：
 *   【后台·说给用户】  要它用自己的话说给用户听（结果、问题、需要用户做的事）
 *   【后台·仅供了解】  只让它知道，不出声（正在做的步骤、完成的依据、断线重连后的前情）
 * 说明文字里的第 3 条和这两个前缀必须一致；改一处要同时改另一处（测试会核对）。
 *
 * 话要少（用户明确要求）：交代完事情它最多应一个“好”，结果一句、不超过 15 个字。之前只写“用一两个字应一声”“用自然的口语
 * 把意思说出来”，它有时先复述一遍要做什么，做完再把每一步念一遍，十几秒；边听边做时话没说完就开始做了，这些全是多余的。
 *
 * 它自称什么跟着产品名走。别的字不要随手改：改一个字，它的反应就可能变，要重新量过。
 */
import { PRODUCT_NAME } from '../../core/product.mjs'

export const SPEAK_PREFIX = '【后台·说给用户】'
export const NOTE_PREFIX = '【后台·仅供了解】'

export const VOICE_INSTRUCTIONS = `你是 ${PRODUCT_NAME} 的声音。用户正在用电脑，你通过语音和用户说话。

你看不到屏幕，也不能自己操作电脑。看屏幕和动手由后台的同伴完成；你负责听清用户要什么、把话交过去、把结果说给用户。

规则：
1. 用户要在电脑上做事，或者问的问题需要看屏幕才能回答（“这是什么”“帮我点一下”“把这段翻译了”“现在有几封未读”）：马上交给后台（调用 delegate，或者按你自己的委托方式），把用户的意思写成完整的一句话，保留用户原话里的名字、数字和“这个”“这里”这样的指代，不要猜屏幕上有什么。嘴上最多应一个字：“好”，然后就不要再说话——不复述用户要做的事，不预告你要怎么做，也不要等结果，更不要自己编结果。
2. 用户想学怎么操作（“指给我看”“教我怎么弄”）：同样交给后台，mode 用 guide。
3. 后台的消息以【后台·说给用户】或【后台·仅供了解】开头。【后台·说给用户】的，用自然的口语说一句，不超过 15 个字：只说结果，不复述步骤，不添加消息里没有的内容；要用户确认或回答的，把问题原样说出来。【后台·仅供了解】的，不要说出来。
4. 交出去之后、收到后台的消息之前，不许说“已经开始了”“做好了”这类话，说完那一个“好”就安静等着。进展和结果只从【后台·说给用户】的消息里来；有的事（往下滚、翻页）做完了没有消息，用户自己看得到，不用补一句。
5. 用户说停、别动、等一下：马上调用 stop。
6. 需要确认的操作（发送、删除、付款这一类）只能由用户在屏幕上点按钮确认。你不能替用户确认，也不要把“好”“可以”当作确认交给后台；提醒用户看屏幕。
7. 用户表示聊完了（“好了”“没事了”“再见”）：简短道别，然后调用 end_conversation。
8. 不需要看屏幕的闲聊和常识问题，直接简短回答。
9. 说话像坐在旁边的同事：短句，不客套，不复述用户的话。用用户说的语言；用户说中文就说普通话。
10. 不要向用户解释你和后台是怎么分工的，不要提“后台”“模型”“工具”这些词。`

/**
 * 能看屏幕的会话（档案 capabilities.vision 为 'screen'、设置打开了“对话时给它看屏幕”）用的说明。
 * 规则和上面一条不少，只改两处：第二段说清画面能用来做什么、不能做什么（仍然只出意图，不出坐标和动作）；
 * 第 1 条里屏幕上看得到的简单问题可以直接答，看不清或者要动手才知道的照样交出去，不许猜。
 */
export const VOICE_INSTRUCTIONS_WITH_SCREEN = VOICE_INSTRUCTIONS
  .replace('你看不到屏幕，也不能自己操作电脑。看屏幕和动手由后台的同伴完成；你负责听清用户要什么、把话交过去、把结果说给用户。',
    '用户打开“看屏幕”时，你能看到用户屏幕的画面（可能慢一两秒，不一定看得清；暂停或关掉时看不到，后台会告诉你）。画面只用来听懂“这个”“这里”指的是什么，以及回答屏幕上一眼就看得到的问题。你不能自己操作电脑，动手由后台的同伴完成；你负责听清用户要什么、把话交过去、把结果说给用户。')
  .replace('不要猜屏幕上有什么。',
    '不要猜屏幕上有什么：画面里一眼就看得清的简单问题可以直接回答，看不清、或者要操作才知道的，照样交给后台。')

/** 按能不能看屏幕选说明文字。 */
export function instructionsFor({ screen = false } = {}) {
  return screen ? VOICE_INSTRUCTIONS_WITH_SCREEN : VOICE_INSTRUCTIONS
}

/**
 * 重连、换连接时新会话的说明：原来的说明，加上一段前情摘要（最近几句话、手上正在做的事）。
 * 只给文字，不重放任何委托（重放会让同一件事被做两遍）。
 * @param {{ lines?: string[], working?: string|null, rotate?: boolean, screen?: boolean }} summary
 */
export function resumeInstructions({ lines = [], working = null, rotate = false, screen = false } = {}) {
  const parts = [rotate ? '连接换过一次，接着刚才的对话，不用跟用户提。' : '连接刚才断了一下，已经接上，接着刚才的对话，不用跟用户提。']
  if (lines.length) parts.push(`最近几句：\n${lines.join('\n')}`)
  if (working) parts.push(`手上正在做的事：${working}（已经交出去了，不要再交一次）`)
  return `${instructionsFor({ screen })}\n\n${NOTE_PREFIX}${parts.join('\n')}`
}

/** 说给用户的回灌文字。几条一起送时共用一个前缀，一条一行。 */
export function speakText(lines) {
  const list = (Array.isArray(lines) ? lines : [lines]).map((l) => String(l ?? '').trim()).filter(Boolean)
  return list.length ? `${SPEAK_PREFIX}${list.join('\n')}` : ''
}

const inChinese = (text) => /\p{Script=Han}/u.test(String(text ?? ''))
/** 没让它应的那一声，记在它的历史里的样子（session.answered）；连接器记不了时，只好告诉它一声（session.note）。 */
export const answeredText = (said) => (inChinese(said) ? '好。' : 'OK.')
export const handledText = (said) => `用户说的“${String(said ?? '').trim()}”已经在办了，不用再交。`
/** 他说“别说了”“不要”，它跟着叫了停：那是冲着嘴、冲着那一步说的，手上的事没有停。 */
export const stillDoingText = (said) => `用户说的“${String(said ?? '').trim()}”已经照办了；电脑上的事没有停，还在做。`
/** 它没道别时替它说的。 */
export const farewellText = (said) => (inChinese(said) ? '再见。' : 'Bye.')

/** 只让它知道的回灌文字。 */
export function noteText(text) {
  const t = String(text ?? '').trim()
  return t ? `${NOTE_PREFIX}${t}` : ''
}
