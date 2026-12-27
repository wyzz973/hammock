/**
 * 确认卡开着的时候，他嘴上说的“不”。会话收到就把卡收起来，那一步不做。“好”“确定”“可以”一律不在这里：点头只认点击和键盘，
 * 别人的声音、视频里的声音都可能说“好”。
 *
 * 会话只看整句的开头（host/screen/session.mjs 的 NO）。开头是这几个字，说的不一定是“不”，所以这里先照它的认，再按标点一段一段地看：
 *   ours   “别说了”“先别点”：说给我们听的（../../core/stop-phrases.mjs），和这张卡不相干
 *   go     “直接删”“删吧”“继续”：卡上写着的那个动作。前面说过“算了”“不用确认”也别替他拒绝
 *   ask    “不用确认了”“别问了”：不要的是多问这一句
 *   no     “不要”“别发”“取消”
 *   other  “不错”“不知道”“别再说了”“No problem”，和后面跟着的别的事
 * 不算拒绝的，卡就留在那儿等他点。
 */
import { controlsOf } from '../../core/stop-phrases.mjs'
import { compact } from './intent-text.mjs'

const NO = /^(?:不|别|取消|算了|先不|等等|no|cancel)/
/** 英文得是整个词，“now”“November”不是。“no problem”“not bad”也不是。 */
const ENGLISH = /^\s*[a-z]/i
const ENGLISH_NO = /^\s*(?:no|nope|not|cancel)\b(?!\s+(?:an?\s+)?(?:problems?|worr(?:y|ies)|doubts?|issues?|objections?|matter|rush|hurry|idea|clue|bad|sure)\b)/i
const DONT = '(?:不用|不必|不需要|不要|不许|不准|别|不)(?:再|老是?|总是?|一直)?(?:跟我|给我|向我)?'
const ASK = new RegExp(`^(?:${DONT}(?:问|提示|提醒|请示|等|停|犹豫|担心|怕|客气|谢)|(?:不用|不必|不需要|(?:不要|别)(?:再|老|总|一直)).{0,3}确认|noneedto(?:ask|confirm|check|wait|worry))`)
const OTHER = new RegExp(`^(?:不错|不赖|不好意思|不过|不[管止仅但光]|不要紧|不碍事|不介意|不反对|别(?:的|人|家|处|忘)|[不别]着?急|不[太大]?(?:知道|清楚|确定|明白|懂|记得|一定)|${DONT}(?:说|讲|念|读|出声|发出?声|吭声|吵|叫|响|啰嗦|唠叨|解释|废话))`)
/** 说动作的时候前后带着的字：“那就直接删了吧”。 */
const LEAD = /^(?:那|就|还是|要不|不然|算了|先|快点?|赶紧|马上|现在|直接|尽管|可以|确定|你|请|帮我|给我|都|全部?|(?:把|将)(?:它|这个|这些|这封|这条)们?)+/
const TAIL = /(?:了|吧|掉|呗|啊|呀|嘛|哦|它们?|出去?|款|钱|就(?:行|好|可以))+$/

/** 这几个字说的是不是卡上那个动作（act）：“删”“删除”。有的动作自己就带着“不”（“不保存”），那要整个对上，说成“不要保存”也是它。 */
const names = (said, act) => Boolean(said && act)
  && (said === act || said.replace(/^(?:不[要用]|别)/, '不') === act || (!NO.test(said) && act.includes(said)))

function kindOf(piece, act) {
  const controls = controlsOf(piece)
  if (controls) return controls.includes('continue') ? 'go' : 'ours'
  const said = compact(piece)
  const bare = said.replace(LEAD, '').replace(TAIL, '')
  if (names(bare, act) || /^(?:just|please)?doit$/.test(bare)) return 'go'
  if (names(bare.replace(/^(?:不[要用想能]?|别)/, ''), act)) return 'no' // 要呼叫谁的时候，“别叫了”是不要呼叫
  if (ASK.test(bare)) return 'ask'
  if (OTHER.test(bare)) return 'other'
  return (ENGLISH.test(piece) ? ENGLISH_NO.test(piece) : NO.test(said) || NO.test(bare)) ? 'no' : 'other'
}

const piecesOf = (text) => String(text ?? '').split(/[，。；！？、,.;!?\n]+/).filter((p) => compact(p))
const kindsOf = (text, act) => piecesOf(text).map((p) => kindOf(p, compact(act)))
/** 说了“不”，后面也没有再说要做。 */
const declined = (kinds) => kinds.lastIndexOf('no') > kinds.lastIndexOf('go')

/** 是在拒绝：“不要”“别发”“取消”，后面带着别的话也算（“不要，改成归档”）。act 是卡的主按钮上写的动作。 */
export const refuses = (text, act = '') => NO.test(compact(text)) && declined(kindsOf(text, act))

/** 整句只有这个意思。后面还跟着别的事的，那件事照常要办。 */
export const onlyRefuses = (text, act = '') => refuses(text, act) && !kindsOf(text, act).some((kind) => kind === 'other' || kind === 'go')

/** 他是想让它做下去（这不算点头，卡还是要点）：模型把这样一句转述成了“取消”，不能照它的来。 */
export const wantsIt = (text, act = '') => {
  const kinds = kindsOf(text, act)
  return !declined(kinds) && kinds.some((kind) => kind === 'go' || kind === 'ask')
}

/** 一句话里说给我们听的那几段：“不要，别说了”里有一句停嘴。 */
export const asides = (text) => piecesOf(text).flatMap((p) => controlsOf(p) ?? []).filter((kind) => kind !== 'continue')
