/**
 * 整屏模式的每一步，动手之前先过一遍闸门：收不回来的（发送、删除、付款、盖掉文件……）弹确认卡，等用户点头。
 *
 * 判断和确认卡用的还是 host/actions/gate.mjs 那一套。这里只做两件事：
 *   - 把一条指令换成闸门认识的动作。画在画布上的按钮读不到控件，就拿模型写的名字当它的标题：认错了多问一句，不会少问。
 *   - 补上闸门没有的三条：聊天应用里光按回车就发出去了；网页上打字的框旁边有“发送”的也一样；光标不在字里时按 delete，删的是选中的那一项。
 */
import { createGate, assessRisk, canActEarly } from '../actions/gate.mjs'
import { isComplete } from '../core/clauses.mjs'
import { viewOf } from './aim.mjs'

/** 按回车就发出去的应用。 */
const CHAT_APPS = new Set([
  'com.tencent.xinWeChat', 'com.tencent.WeWorkMac', 'com.tencent.qq', 'com.alibaba.DingTalkMac', 'com.electron.lark', 'com.bytedance.macos.feishu', 'com.larksuite.larkApp',
  'com.apple.MobileSMS', 'com.tinyspeck.slackmacgap', 'com.hnc.Discord', 'ru.keepcoder.Telegram', 'org.telegram.desktop', 'net.whatsapp.WhatsApp',
  'com.microsoft.teams2', 'com.microsoft.teams', 'jp.naver.line.mac', 'org.whispersystems.signal-desktop', 'com.facebook.archon',
])
const CHAT_NAMES = /^(?:微信|wechat|企业微信|wecom|qq|钉钉|dingtalk|飞书|lark|feishu|信息|messages|slack|discord|telegram|whatsapp|teams|microsoft teams|line|signal|messenger)$/i
/** 跟这些说话，说错了再说一句就是，不算发给别人。 */
const ASSISTANTS = /chatgpt|claude|gemini|copilot|deepseek|kimi|豆包|doubao|元宝|通义|千问|qwen|文心|智谱|perplexity|grok/i
const SEARCH = /搜索|查找|搜一搜|search|find|filter|筛选|地址|address|url|网址/i
const SEND_TITLE = /^(?:发送|发出|发布|回复|评论|send|post|reply|comment)$/i
const TEXT_ROLES = new Set(['AXTextArea', 'AXTextField', 'AXComboBox', 'AXSearchField'])
const RETURNS = new Set(['return', 'enter', 'kp_enter'])
const DELETES = new Set(['delete', 'forward_delete'])
/** 光标在这些上面的，按 delete 删的是选中的那一项，不是字。 */
const LISTS = new Set(['AXOutline', 'AXTable', 'AXList', 'AXBrowser', 'AXGrid', 'AXRow', 'AXCell', 'AXImage', 'AXTabGroup'])
/** 话没说完也能先按的：只换看法，或者打开一个空的。 */
const EARLY_KEYS = new Set(['command+t', 'command+n', 'command+f', 'command+l', 'escape', 'esc', 'up', 'down', 'left', 'right', 'pageup', 'pagedown', 'home', 'end'])

const plain = (s) => String(s ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '').trim()

const DIGITS = { 零: '0', 〇: '0', 一: '1', 幺: '1', 二: '2', 两: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' }
const spoken = (s) => plain(s).toLowerCase().replace(/[零〇一幺二两三四五六七八九]/g, (c) => DIGITS[c])
/** 这几个字他说过没有。一个一个念出来的数字也算（“一三八零”就是 1380）。 */
export const heardIn = (text, said) => spoken(said).includes(spoken(text))

/** 问东西在哪儿、怎么弄。 */
const WHERE = /哪[儿里]|在哪|怎么/

/** 这是不是一个搜东西的框。 */
export function isSearch(target, look) {
  const e = target?.id !== undefined ? look.controls?.elements?.find((x) => x.id === String(target.id)) : null
  return e?.role === 'AXSearchField' || /搜|查找|search|find/i.test(`${target?.name ?? ''} ${e?.label ?? ''} ${e?.placeholder ?? ''}`)
}

/**
 * 在现在的焦点上按一下回车，是不是就把话发出去了。
 * @param {Object} view   aim.mjs 的 viewOf
 * @param {{writing?:boolean, field?:Object|null}} [o]   writing：刚在这儿打过字；field：打在哪个框里
 */
export function returnSends(view, { writing = false, field = null } = {}) {
  const focused = field ?? view.elements.find((e) => e.focused) ?? null
  const place = `${view.target?.appName ?? ''} ${view.target?.title ?? ''}`
  if (focused && (focused.role === 'AXSearchField' || SEARCH.test(`${focused.label ?? ''} ${focused.placeholder ?? ''}`))) return false
  if (ASSISTANTS.test(place)) return false
  const chat = CHAT_APPS.has(view.target?.bundleId) || CHAT_NAMES.test(String(view.target?.appName ?? '').trim())
  if (chat) return focused ? TEXT_ROLES.has(focused.role) : writing
  if (!focused?.bounds || !TEXT_ROLES.has(focused.role)) return false
  // 旁边有“发送”：左右挨着，或者就在它下面一点
  const [x, y, w, h] = focused.bounds
  return view.elements.some((e) => e.bounds && e.role !== 'AXStaticText' && SEND_TITLE.test(plain(e.label)) && e.enabled !== false
    && e.bounds[1] < y + h + 70 && e.bounds[1] + e.bounds[3] > y - 20 && e.bounds[0] < x + w + 160 && e.bounds[0] + e.bounds[2] > x - 40)
}

/**
 * 光按 delete 是在改字，还是在删选中的那一项。看光标在不在字里；看不出来的（读不到光标，或者停在一整块网页上），看刚做了什么：
 * 在打字、双击选中了一个词，就是在改字。说不准的算删东西，多问一句。
 */
function editing(view, { writing, picked }) {
  const focused = view.elements.find((e) => e.focused)
  if (TEXT_ROLES.has(focused?.role)) return true
  return !LISTS.has(focused?.role) && Boolean(writing || picked?.words)
}

/** 一条指令换成闸门认识的动作。 */
function actionOf(command) {
  const { verb } = command
  if (verb === 'click') return { kind: 'click', args: { button: command.button, count: command.count } }
  if (verb === 'hold' && command.target) return { kind: 'click', args: { button: 'left', count: 1 } }
  if (verb === 'type') return { kind: 'type', args: { text: command.text } }
  if (verb === 'fill') return { kind: 'type', args: { text: command.text } }
  if (verb === 'press') return { kind: 'key', args: { key: command.key, modifiers: command.modifiers } }
  if (verb === 'drag') return { kind: 'drag', args: {} }
  if (verb === 'set') return { kind: 'set_value', args: { value: command.value } }
  return null
}

const known = (aimed) => aimed?.element ?? (aimed?.name ? { id: 'named', role: 'AXButton', label: aimed.name, value: null, bounds: aimed.rect } : null)

/**
 * 动的是哪几样。菜单是右键点出来的，菜单里的“删除”删的就是右键点的那一项；按 delete、⌘delete 删的是刚点中的、选中的那几项。
 * 别的（窗口上的“删除”按钮）说不准是谁，不猜。
 */
function subjectOf(command, { look, picked, said = '' }) {
  if (command.verb === 'click') return picked?.menu ? picked.names : null
  if (command.verb !== 'press' || !DELETES.has(command.key)) return null
  if (picked?.names && !picked.menu && (!picked.loose || picked.names.every((n) => mentioned(n, said)))) return picked.names
  const chosen = (look.controls?.elements ?? []).filter((e) => e.selected && (e.label || e.value))
  return chosen.length && chosen.every((e) => alike(e, chosen[0])) ? chosen.map((e) => String(e.label || e.value)) : null
}

/** 这个名字他提到过：“大扫除，12-27 09:30 到 11:30”，他说的是“把大扫除删掉”。 */
const mentioned = (name, said) => name.split(/[，,、：:|\s]+/).some((part) => plain(part).length > 1 && heardIn(part, said))

/** 同一张单子里的：角色一样，宽窄也一样。边栏里选中的文件夹和列表里选中的那一条不是一批。 */
const alike = (a, b) => a.role === b.role && Math.abs((a.bounds?.[2] ?? 0) - (b.bounds?.[2] ?? 0)) <= 2

/** 刚点的这一样叫什么；它要是选中的一批里的一个，动的就是整批。 */
export function namesOf({ name, element, item }, look) {
  const own = String(element?.label || item?.text || element?.value || name || '').trim()
  if (element?.selected) {
    const all = (look.controls?.elements ?? []).filter((e) => e.selected && alike(e, element) && (e.label || e.value))
    if (all.length > 1 && all.some((e) => e.id === element.id)) return all.map((e) => String(e.label || e.value))
  }
  return own ? [own.length > 24 && name && plain(own).includes(plain(name)) ? name : own] : null
}

let actionSeq = 0

export class ScreenGate {
  #gate

  constructor({ shell, confirmTimeoutMs = 30_000, tracer = null }) {
    this.#gate = createGate({ shell, confirmTimeoutMs, tracer })
  }

  /** 有没有一张确认卡正等着。 */
  get waiting() { return this.#gate.pending.length > 0 }
  resolve(id, decision) { return this.#gate.resolveConfirm(id, decision) }
  cancelAll() { this.#gate.cancelAll() }
  /** 他嘴上说了“不要”：和点“不同意”一样。 */
  denyAll() { for (const { id } of this.#gate.pending) this.#gate.resolveConfirm(id, 'deny') }

  /**
   * @param {import('../models/dialects/screen.mjs').Command} command
   * @param {Object} ctx
   * @param {import('./eyes.mjs').Look} ctx.look
   * @param {Object|null} [ctx.aimed]   目标（aim 的结果）
   * @param {Object|null} [ctx.drop]    拖到哪儿
   * @param {Object|null} [ctx.under]   这一点上真正是什么（elementAt）
   * @param {boolean} [ctx.writing]     刚在这儿打过字
   * @param {{names?:string[], menu?:boolean, words?:boolean}|null} [ctx.picked]   刚点中的是什么（hands.mjs 的 #picked）
   */
  #assess(command, { look, aimed = null, drop = null, under = null, writing = false, picked = null }) {
    const action = actionOf(command)
    if (!action) return { action: null, risk: null }
    const view = viewOf(look)
    const element = known(aimed)
    let risk = assessRisk(action, { element, view, dropElement: known(drop) })
    // 点下去的那一点上，真正是什么：清单可能是旧的，模型也可能把名字写错
    const real = !risk && under && command.verb === 'click' ? assessRisk(action, { element: under, view }) : null
    risk ??= real
    // 模型给它起的名字里带着“发送、删除”：控件自己没有标题时（只有图标），这就是唯一的线索
    if (!risk && command.verb === 'click' && aimed?.element && aimed.name && !aimed.element.label && !aimed.element.value) risk = assessRisk(action, { element: { ...aimed.element, role: 'AXButton', label: aimed.name }, view })
    const enters = (command.verb === 'press' && RETURNS.has(command.key) && !command.modifiers.length) || (/\n\s*$/.test(command.text ?? '') && (command.verb === 'type' || command.verb === 'fill'))
    if (!risk && enters && returnSends(view, { writing: writing || command.verb !== 'press', field: command.verb === 'fill' ? aimed?.element ?? null : null })) risk = { risk: 'send', title: '要发送吗', facts: [] }
    if (!risk && command.verb === 'press' && DELETES.has(command.key) && !command.modifiers.length && !editing(view, { writing, picked })) risk = { risk: 'delete', title: '要删除吗', facts: [] }
    return { action, risk, element: real ? under : element, view }
  }

  /**
   * 他还没说完时，这一条能不能先做。
   * @param {Object} ctx   同 pass，加上 said：他到现在为止说的。给了就要对一下：听到“帮我找一把”，模型会自己猜一个“伞”打进去
   */
  early(command, ctx) {
    const { verb } = command
    if (command.risky || ['hold', 'down', 'up', 'chase'].includes(verb)) return false // 按着不放的、连着点的，等他说完
    if (ctx.said !== undefined) {
      if ((verb === 'type' || verb === 'fill') && !heardIn(command.text, ctx.said)) return false
      const leaves = verb === 'url' || verb === 'search' || (verb === 'open' && !heardIn(command.app, ctx.said))
      if ((leaves || verb === 'set' || verb === 'volume') && !isComplete(ctx.said)) return false
      if (leaves && WHERE.test(ctx.said)) return false // 问的多半是眼前这个窗口里的，先别走开
    }
    if (['open', 'url', 'search', 'volume', 'window', 'scroll', 'hover', 'wait', 'watch', 'zoom', 'screen', 'say', 'ink', 'route', 'label', 'clear', 'none'].includes(verb)) return true
    const { action, risk, element, view } = this.#assess(command, ctx)
    if (!action || risk) return false
    if (verb === 'press') return EARLY_KEYS.has([...command.modifiers, command.key].join('+'))
    if (verb === 'type' || verb === 'fill') return !/\n/.test(command.text)
    if (verb === 'set') return true
    return canActEarly(action, { element, view })
  }

  /** 这一条收不收得回来。收不回来的不许不看结果就连着做。 */
  risky(command, ctx) { return Boolean(command.risky || this.#assess(command, ctx).risk) }

  /**
   * 收不回来的先问。
   * @returns {Promise<{allowed:true, confirmed?:boolean} | {allowed:false, reason:string, detail:string, notice?:string, cancelled?:boolean}>}
   */
  async pass(command, ctx) {
    const { action, risk, element, view } = this.#assess(command, ctx)
    if (!action || (!risk && !command.risky)) return { allowed: true }
    const act = { id: `s_${++actionSeq}`, ...action }
    // 闸门自己再判断一次，用同一个控件；它没认出来的（回车就发出去）按模型的说法加严
    return this.#gate.evaluate(act, { element, view, dropElement: known(ctx.drop), modelRisk: risk?.risk ?? 'other', ruled: Boolean(risk), subject: subjectOf(command, ctx), signal: ctx.signal })
  }
}
