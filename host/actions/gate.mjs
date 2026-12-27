import { strangers } from '../core/layers.mjs'
import { formatKey, isPressable } from './targets.mjs'

/**
 * 安全闸门（架构文档第 4 节第 6 条、7.2 节）。每个动作派发前必经。
 *
 * - 规则打底：判断依据是动作本身和目标元素的角色、标题，不采信模型对自己意图的描述。
 * - 模型只能加严：modelRisk 只能把“放行”变成“要确认”，不能把“要确认”变成“放行”。
 * - 话没说完时只放行撤得回来的（canActEarly）。
 * - 命中风险规则后发 confirm 事件，等外壳的 confirm_result；超时按拒绝（docs/UX.md：倒计时走完等于取消）。
 */

// 中文没有词边界，用子串；英文用词边界，避免 “Postpone” 命中 “post”。
const RISK_WORDS = {
  send: {
    zh: ['发送', '发出', '提交', '发布', '寄出', '转发'],
    en: ['send', 'submit', 'post', 'publish', 'tweet', 'send now'],
  },
  delete: {
    zh: ['删除', '移除', '清空', '抹掉', '废纸篓', '销毁', '永久删除', '放弃更改'],
    en: ['delete', 'remove', 'erase', 'trash', 'empty trash', 'discard', 'destroy', 'wipe', 'clear all'],
  },
  pay: {
    zh: ['支付', '付款', '购买', '下单', '结账', '结算', '转账', '充值', '订阅'],
    en: ['pay', 'pay now', 'purchase', 'buy', 'buy now', 'checkout', 'check out', 'place order', 'order now', 'transfer', 'subscribe', 'donate'],
  },
}

const EN_PATTERNS = Object.fromEntries(
  Object.entries(RISK_WORDS).map(([risk, { en }]) => [
    risk,
    new RegExp(`\\b(?:${en.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})\\b`, 'i'),
  ]),
)

/** 一段文字命中了哪类风险词：'send' | 'delete' | 'pay' | null。按删除、支付、发送的顺序判断。 */
export function classifyRisk(text) {
  const s = String(text ?? '').normalize('NFKC')
  if (!s.trim()) return null
  for (const risk of ['delete', 'pay', 'send']) {
    if (RISK_WORDS[risk].zh.some((w) => s.includes(w))) return risk
    if (EN_PATTERNS[risk].test(s)) return risk
  }
  return null
}

const RISK_VERB = { send: '发送', delete: '删除', pay: '支付', other: '继续' }
const DISCARD = '不保存'

/**
 * 发送、删除、支付之外，按下去也收不回来的：盖掉文件、丢掉没保存的、把权限和许诺交出去。
 * 2026-12-23 实测：保存时弹出“已经存在，要替换它吗”，规划模型 4 次都直接点“替换”。
 *
 * 和上面三类不同，这里要整个标题（去掉标点）像这样才算，而且只看按钮和菜单项：“如何重置密码”是一封邮件的标题，
 * “覆盖率”是一份报告，点开它们不该问。每一项自己带确认卡的字：verb 写在主按钮上（不写就用标题里匹配到的那个动作），
 * reason 写按下去的后果。
 */
const OTHER_RISKS = [
  {
    zh: /^(?:是|全部|仍要|仍然|继续)? ?(?:替换|覆盖|取代)(?: ?(?:文件|原文件|现有文件|已有文件|它|全部|所有))?$/, en: /^(?:yes )?(?:replace|overwrite)(?: (?:all|it|files?|existing(?: files?)?|the files?))?$/,
    verb: '替换', reason: '原有内容将被覆盖，无法恢复。',
    unless: (element, view) => fields(view).some((e) => /查找|替换|find|replace/i.test(`${e.label ?? ''} ${e.placeholder ?? ''}`)), // 查找和替换：可以撤销
  },
  {
    risk: 'delete', zh: /^(?:不|不要|别)(?:保存|存储)(?: ?(?:更改|修改))?(?: ?(?:并|直接)?(?:关闭|退出))?$|^(?:丢弃|放弃|舍弃)(?: ?(?:更改|修改|编辑|草稿|内容))?$/,
    en: /^don t save$|^(?:close|quit|exit) without saving$|^discard(?: (?:changes|draft|edits))?$/,
    verb: DISCARD, title: '要放弃未保存的更改吗？', reason: '未保存的更改将无法恢复。',
  },
  {
    zh: /^(?:全部|立即|确认)? ?(?:重置|恢复默认|恢复出厂|还原)/, en: /^(?:reset|restore defaults?|factory reset|revert)\b/,
    verb: '重置', reason: '当前内容和设置将丢失。',
    unless: (element, view) => /^(?:重置|reset)$/.test(bareTitle(element)) && beside(element, view, /^(?:查询|搜索|筛选|检索|search|filter|query|apply)$/), // 搜索条件旁边的“重置”只是清掉条件
  },
  {
    risk: 'delete', zh: /^(?:确认|立即|直接|全部|批量)? ?(撤单|作废|废弃|退订|退单|解散|取消(?:订单|预约|预订|订阅|报名))/, en: /^(?:confirm )?(void|unsubscribe|cancel (?:the )?(?:order|booking|reservation|subscription))\b/,
    reason: '此操作无法撤销。',
  },
  { zh: /^(?:确认)? ?(?:退出登录|退出账[号户]|注销|登出)/, en: /^(?:log|sign) ?out\b/, verb: '退出登录', reason: '退出后需要重新登录。' },
  { zh: /^(?:立即|现在|确认)? ?关机$/, en: /^shut ?down\b/, verb: '关机', reason: '正在进行的任务将中断。' },
  { zh: /^(?:立即|现在|确认|安装并|更新并)? ?(?:重启|重新启动)/, en: /^(?:restart|reboot|relaunch)\b/, verb: '重新启动', reason: '正在进行的任务将中断。' },
  { zh: /^(?:立即|确认)? ?卸载/, en: /^uninstall\b/, verb: '卸载', reason: '卸载后需要重新安装和设置。' },
  { zh: /^(?:立即|现在|开始|继续|下载并)? ?安装(?!程序|目录|位置)/, en: /^install\b(?! location)/, verb: '安装', reason: '将在此电脑上安装软件。' },
  { zh: /^(?:始终|一律|仅?本次|仅?这一?次|使用.{0,6}时)? ?(?:允许|授权|信任)(?!的|列表|名单|范围)/, en: /^(?:always )?(?:allow|grant|authorize|trust)\b(?! list)/, verb: '允许', reason: '将向其他应用或网站授予权限。' },
  {
    zh: /^(?:我)? ?(?:已阅读并)? ?(?:同意|接受)/, en: /^(?:i )?(?:agree|accept)\b/, verb: '同意', reason: '将接受页面中的条款。',
    // 审批里的“同意”和“通过”一样，是用户点名要做的事；有条款、协议在眼前的才是替他答应
    unless: (element, view) => !/条款|协议|隐私|政策|许可|声明|terms|privacy|policy|licen[sc]e|cookie|agreement/i.test([bareTitle(element), view?.target?.title, ...(view?.texts ?? []).map((t) => t?.text), ...(view?.elements ?? []).map((e) => e.label)].filter(Boolean).join(' ')),
  },
  { risk: 'send', zh: /^(?:facetime ?)?(?:拨打|呼叫|语音通话|音频通话|视频通话|打电话)/, en: /^(?:call|dial|(?:facetime )?(?:video|audio) call)\b/, verb: '呼叫', reason: '对方将立即收到呼叫。' },
  {
    risk: 'pay', zh: /^(?:立即|马上|确认)? ?(买入|卖出|平仓|加仓|认购|申购|赎回|提现|充值|续费|开通|打赏|投注|下注|出价|收货(?!地址|人|信息))/,
    en: /^(?:confirm )?(sell|trade|renew|withdraw|deposit|tip|place bid|bid)\b(?! (?:history|list))/, reason: '此操作涉及资金变动。',
  },
  { zh: /^(?:确认)? ?(?:签署|签字|电子签名)/, en: /^e ?sign\b|^sign (?:document|and|now|here)\b/, verb: '签署', reason: '签署后生效，无法撤回。' },
]
const OTHER_ROLES = new Set(['AXButton', 'AXToolbarButton', 'AXMenuItem', 'AXLink'])
/**
 * 以这些词收尾的是去看一份东西，不是去做那件事：“注销原因”“还原度”“提现记录”。只用在上面这张表：
 * “删除记录”多半真的是删，三类风险词不看这个。
 */
const JUST_LOOKING = /(?:记录|明细|详情|说明|指南|教程|原因|须知|规则|率|度)$|\b(?:logs?|guide|instructions|reasons?|details?)$/

const fields = (view) => (view?.elements ?? []).filter((e) => TEXT_ROLES.has(e.role))
const beside = (element, view, re) => (view?.elements ?? []).some((e) => e.id !== element?.id && BUTTON_ROLES.has(e.role) && re.test(bareTitle(e)) && sameLine(e, element))

/** 命中上面哪一项；没有就是 null。 */
function otherRisk(element, view = null) {
  if (!element || !OTHER_ROLES.has(element.role)) return null
  const title = bareTitle(element)
  if (JUST_LOOKING.test(title)) return null
  for (const r of OTHER_RISKS) {
    const hit = r.zh.exec(title) ?? r.en.exec(title)
    if (hit && !r.unless?.(element, view)) return { ...r, verb: r.verb ?? hit[1] }
  }
  return null
}

/** 按下 element 有什么风险：先看上面那张表（它的说法更准），再看三类风险词。 */
function pressRisk(element, view, app, extra) {
  const other = otherRisk(element, view)
  const risk = other?.risk ?? (other ? 'other' : classifyRisk(elementText(element)))
  if (!risk) return null
  const verb = other?.verb ?? RISK_VERB[risk]
  return { risk, title: `要${verb}吗`, facts: [...app, ...extra], ...(other ? { card: { verb, title: other.title ?? null, reason: other.reason } } : {}) }
}

function elementText(el) {
  return [el?.label, el?.value].filter(Boolean).join(' ')
}

function quote(text, max = 24) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

const RETURN_KEYS = new Set(['return', 'enter', 'kp_enter'])
const DELETE_KEYS = new Set(['delete', 'backspace', 'forwarddelete', 'forward_delete'])
const SEND_MODIFIERS = new Set(['command', 'cmd', 'meta', 'control', 'ctrl'])

/**
 * 按规则判断一个动作有没有风险。只看动作和元素，不看模型的说法。
 * @param {Object} action
 * @param {{element?:Object|null, view?:Object|null, dropElement?:Object|null}} ctx
 * @returns {null | {risk:'send'|'delete'|'pay'|'other', title:string, facts:string[]}}
 */
export function assessRisk(action, { element = null, view = null, dropElement = null } = {}) {
  const focused = view?.focusedElementId ? (view.elements || []).find((e) => e.id === view.focusedElementId) : null
  const app = view?.target?.appName
  const facts = []
  if (app) facts.push(`应用：${app}`)
  if (view?.target?.title) facts.push(`窗口：${quote(view.target.title, 40)}`)

  switch (action.kind) {
    case 'click': {
      // 只有“被按下的控件”才按标题判断；点进文本框不算按下。
      if (!element || !isPressable(element) || opensComposer(element, view)) return null
      return pressRisk(element, view, facts, [`控件：${element.role.replace(/^AX/, '')} “${quote(element.label || element.value)}”`])
    }
    case 'key': {
      const key = String(action.args?.key ?? '').toLowerCase()
      const mods = (action.args?.modifiers ?? []).map((m) => String(m).toLowerCase())
      const chord = formatKey(action.args?.key ?? '', action.args?.modifiers ?? [])
      if (DELETE_KEYS.has(key) && mods.some((m) => SEND_MODIFIERS.has(m) || m === 'shift')) {
        facts.push(`按键：${chord}（通常是删除）`)
        return { risk: 'delete', title: '要删除吗', facts }
      }
      if (RETURN_KEYS.has(key) && mods.some((m) => SEND_MODIFIERS.has(m))) {
        facts.push(`按键：${chord}（在很多应用里是发送）`)
        return { risk: 'send', title: '要发送吗', facts }
      }
      if (RETURN_KEYS.has(key) || key === 'space') {
        return focused && pressRisk(focused, view, facts, [`按键：${chord}`, `焦点在：${focused.role.replace(/^AX/, '')} “${quote(focused.label || focused.value)}”`])
      }
      return null
    }
    case 'type': {
      // 带回车的输入等于按回车，看焦点元素。
      const text = String(action.args?.text ?? '')
      if (!/[\r\n]/.test(text)) return null
      const risk = classifyRisk(elementText(element ?? focused))
      if (!risk) return null
      facts.push(`输入：“${quote(text)}”（末尾有回车）`)
      return { risk, title: `要${RISK_VERB[risk]}吗`, facts }
    }
    case 'drag': {
      // 拖到废纸篓之类的目标。
      const risk = classifyRisk(elementText(dropElement))
      if (!risk) return null
      facts.push(`拖到：“${quote(dropElement.label || dropElement.value)}”`)
      return { risk, title: `要${RISK_VERB[risk]}吗`, facts }
    }
    default:
      return null
  }
}

// ───────────────────────── 话没说完时先做哪些 ─────────────────────────

/** 设它的值、点它都撤得回来的控件。单选按钮也包括标签页（原生的标签页就是这个角色）。 */
const CHOICE_ROLES = new Set(['AXCheckBox', 'AXSwitch', 'AXToggle', 'AXRadioButton', 'AXPopUpButton', 'AXComboBox'])
const TEXT_ROLES = new Set(['AXTextField', 'AXTextArea', 'AXSearchField', 'AXComboBox'])
/** 只能设值：点在滑块的哪儿就是哪儿，点一下算不上“设成多少”。 */
const NUMBER_ROLES = new Set(['AXSlider', 'AXIncrementor', 'AXStepper'])
/** 点一下只是选中或者展开。 */
const PICK_ROLES = new Set(['AXTab', 'AXRow', 'AXCell', 'AXDisclosureTriangle'])
const BUTTON_ROLES = new Set(['AXButton', 'AXToolbarButton', 'AXMenuButton', 'AXLink'])

/**
 * 只换看法、不改内容的按钮。整个标题对上才算（“更多”算，“删除更多”“搜索并替换”不算）。
 * 英文的 next、previous 单独出现时不收：向导里的 Next 常常就是提交这一页。
 */
const VIEW_ONLY_TITLES = new Set([
  '上一页', '下一页', '返回', '后退', '展开', '展开全部', '全部展开', '收起', '收起全部', '全部收起',
  '更多', '查看更多', '显示更多', '加载更多', '搜索', '筛选', '排序', '刷新', '重新加载',
  'previous page', 'next page', 'back', 'go back', 'expand', 'expand all', 'collapse', 'collapse all',
  'more', 'show more', 'load more', 'search', 'filter', 'sort', 'refresh', 'reload',
])

/** 点开一个写东西的窗口，里面还是空的，关掉就没了。 */
const NEW_TITLES = new Set(['新建', '新邮件', '写邮件', '新建邮件', '写信', '撰写', '新消息', '新信息', 'new', 'compose', 'new message', 'new mail', 'new email'])
const COMPOSER_TITLES = new Set(['回复', '全部回复', '回复全部', '转发', '评论', 'reply', 'reply all', 'forward', 'comment'])

/**
 * 点它只是打开写信、写回复的窗口，还没有发出去。
 * “回复”“转发”有两种：工具栏上的打开窗口，窗口里的那个就是发出去（旁边是“取消”）。标题一样，只能看它旁边是什么：
 * 和另一个同类的按钮并排（回复、转发挨着）是工具栏；标题带省略号的按惯例是要接着填东西；菜单里的都是打开窗口。
 * 别的都当成发出去。
 */
function opensComposer(element, view) {
  if (element?.role === 'AXMenuItem') return COMPOSER_TITLES.has(bareTitle(element))
  if (!element || !BUTTON_ROLES.has(element.role)) return false
  const title = bareTitle(element)
  if (NEW_TITLES.has(title)) return true
  if (!COMPOSER_TITLES.has(title)) return false
  if (/(?:…|\.\.\.)\s*$/.test(String(element.label ?? ''))) return true
  return (view?.elements ?? []).some((e) => e.id !== element.id && BUTTON_ROLES.has(e.role) && COMPOSER_TITLES.has(bareTitle(e)) && bareTitle(e) !== title && sameLine(e, element))
}

function sameLine(a, b) {
  if (!Array.isArray(a.bounds) || !Array.isArray(b.bounds) || strangers(a, b)) return false // 滚出去的那几行，和表格下面的按钮一样高
  return Math.abs(middle(a.bounds) - middle(b.bounds)) <= Math.min(a.bounds[3], b.bounds[3]) / 2
}

const bareTitle = (el) => String(el?.label || el?.value || '').normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()

/**
 * 用户的话还没说完时，这个动作能不能先做：只放行撤得回来的。
 * 拿不准就算不能——只是等这句话说完再做，不是不做。按规则判断，不看模型怎么说。
 * @param {Object} action
 * @param {{element?:Object|null, view?:Object|null}} ctx
 */
export function canActEarly(action, { element = null, view = null } = {}) {
  switch (action?.kind) {
    case 'type':
      return !/[\r\n]/.test(String(action.args?.text ?? '')) && !assessRisk(action, { element, view })
    case 'set_value': {
      if (!element) return false
      if (TEXT_ROLES.has(element.role) || NUMBER_ROLES.has(element.role)) return true
      // 开关和下拉菜单设下去就生效：标题或者选项带着“发布、删除”这类字的，等说完
      return CHOICE_ROLES.has(element.role) && !classifyRisk(`${element.label ?? ''} ${action.args?.value ?? ''}`)
    }
    case 'click': {
      const { button = 'left', count = 1, modifiers = [] } = action.args ?? {}
      if (!element || button !== 'left' || count !== 1 || modifiers.length || assessRisk(action, { element, view })) return false
      if (CHOICE_ROLES.has(element.role) || TEXT_ROLES.has(element.role) || PICK_ROLES.has(element.role)) return true
      return BUTTON_ROLES.has(element.role) && (VIEW_ONLY_TITLES.has(bareTitle(element)) || opensComposer(element, view))
    }
    default:
      return false // 按键、拖动
  }
}

// ───────────────────────── 确认卡的文案（docs/UX.md 第 6、11 节） ─────────────────────────

/** 从界面上读事实：标题像“收件人、主题、金额、文件名”的字段取它的值。不放模型的推测。 */
const FACT_LABELS = [
  ['收件人', /^(to|cc|收件人|抄送|recipients?|发给|接收人)\s*[:：]?$/i],
  ['主题', /^(subject|主题|标题)\s*[:：]?$/i],
  ['金额', /(amount|total|price|金额|合计|总计|价格|应付|实付)/i],
  ['文件', /^(file ?name|文件名|文件)\s*[:：]?$/i],
]

const middle = ([, y, , h]) => y + h / 2
const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()
/** 行里说明“这是谁”的字：不要按钮、勾选框和装着一整行的容器。 */
const TELLING = new Set([...TEXT_ROLES, 'AXPopUpButton', 'AXComboBox', 'AXStaticText', 'AXHeading', 'AXLink'])

/**
 * 按的是列表里某一项自己的按钮（每行一个“删除”）时，那一项写着什么。光问“要删除吗”看不出删的是哪一个：编号认错了、
 * 转写听错了，都要靠用户在这张卡上看出来。不是列表里的按钮就返回 null。
 */
export function itemOf(element, view) {
  if (!Array.isArray(element?.bounds) || !OTHER_ROLES.has(element.role) || element.role === 'AXMenuItem') return null
  const here = middle(element.bounds)
  const title = bareTitle(element)
  const elements = view?.elements ?? []
  const twins = elements.filter((e) => e.id !== element.id && e.role === element.role && Array.isArray(e.bounds) && bareTitle(e) === title && !strangers(e, element))
  const gaps = twins.map((e) => Math.abs(middle(e.bounds) - here)).filter((d) => d > element.bounds[3] / 2)
  const reach = gaps.length ? Math.min(...gaps) / 2 : null // 到上下那一项的一半
  const aside = twins.filter((e) => sameLine(e, element)).map((e) => Math.abs(e.bounds[0] - element.bounds[0])) // 一排卡片
  const has = (e) => Array.isArray(e?.bounds) && !strangers(e, element) && (reach === null ? sameLine(e, element) : Math.abs(middle(e.bounds) - here) < reach)
    && (!aside.length || Math.abs(e.bounds[0] + e.bounds[2] / 2 - element.bounds[0] - element.bounds[2] / 2) < Math.min(...aside) / 2)
  const seen = new Map() // 每行都有的链接（“查看”“编辑”）是动作，不是内容
  for (const e of elements) if (e.role === 'AXLink') seen.set(bareTitle(e), (seen.get(bareTitle(e)) ?? 0) + 1)
  const words = [
    ...(view?.texts ?? []).filter(has).map((t) => ({ at: t.bounds, text: clean(t.text) })),
    ...elements.filter((e) => e.id !== element.id && TELLING.has(e.role) && has(e) && !(e.role === 'AXLink' && seen.get(bareTitle(e)) > 1))
      .map((e) => ({ at: e.bounds, text: clean(e.value || e.label) })),
  ].filter((w) => w.text).sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]).map((w) => w.text)
  const unique = [...new Set(words)]
  if (!unique.length || (!twins.length && unique.length < 3)) return null
  return { text: unique.join(' '), has }
}

/** 列表里勾着的那几项叫什么（“勾选赵桂英和郭明，点删除”）。勾选框右边要有别的字，才是列表；设置页上那种不算。 */
function tickedItems(view) {
  const boxes = (view?.elements ?? []).filter((e) => e.role === 'AXCheckBox' && Array.isArray(e.bounds))
  const names = []
  for (const box of boxes) {
    if (box.checked !== true || /^(?:全选|全部|select all|all)/.test(bareTitle(box))) continue
    if (!boxes.some((o) => o !== box && Math.abs(o.bounds[0] - box.bounds[0]) <= 2)) continue
    const right = (view.texts ?? []).filter((t) => Array.isArray(t.bounds) && t.bounds[0] > box.bounds[0] && sameLine(t, box)).sort((a, b) => a.bounds[0] - b.bounds[0]).map((t) => clean(t.text))
    if (right.length) names.push(right.find((t) => /\p{L}/u.test(t)) ?? right[0])
  }
  return names
}

const JUST_VERB = /^(?:删除|移除|删掉|delete|remove|trash|发送|发出|提交|send|submit|支付|付款|pay|pay now)$/
const TOTAL = /合计|总计|总额|总价|应付|实付|待付|待支付|需支付|\b(?:total|amount due|to pay)\b/i
/** 要付多少。界面上有好几个价钱时只认写着“合计”的那个；分不出来就不写，写错比不写糟。 */
function amountOf(view) {
  const texts = (view?.texts ?? []).map((t) => ({ ...t, text: String(t.text ?? '') }))
  const prices = texts.map((t) => ({ t, money: MONEY.exec(t.text)?.[0] })).filter((p) => p.money)
  const totals = texts.filter((t) => TOTAL.test(t.text)).flatMap((label) => {
    const own = prices.find((p) => p.t === label)
    if (own) return [own]
    const right = prices.filter((p) => Array.isArray(p.t.bounds) && Array.isArray(label.bounds) && p.t.bounds[0] > label.bounds[0] && sameLine(p.t, label))
    return right.sort((a, b) => a.t.bounds[0] - b.t.bounds[0]).slice(0, 1)
  })
  const found = new Set((totals.length ? totals : prices).map((p) => p.money))
  return found.size === 1 ? [...found][0] : null
}

/** 界面上自己写的“已选 4 封”“3 selected”。 */
const CHOSEN = /已(?:选(?:中|择)?|勾选)\s*(\d+)\s*([封项个行张条篇份])?|(\d+)\s+(?:items?\s+)?selected/i

const MONEY = /([¥$€£]\s?\d[\d,.]*|\d[\d,.]*\s?(元|美元|RMB|USD|EUR))/

// 第二句写后果，能不能撤回也在这里（docs/dev/writing.md：确认卡的后果不省）
const REASONS = {
  send: '发送后无法撤回。',
  delete: '删除后可能无法恢复。',
  pay: '将产生费用。',
  other: '此操作可能无法撤销。',
}

/** 次按钮。要做的事本身就是取消（取消订单、取消订阅）时，再写“取消”分不清是哪一个。 */
const refuse = (verb) => (verb.startsWith('取消') ? `不${verb}` : '取消')

/** 没同意时，字幕上写的一句：没做的是哪件事。 */
function declined(verb, timedOut) {
  const left = verb === DISCARD ? '更改未丢弃' : verb === RISK_VERB.other ? null : `未${verb}`
  return timedOut ? `超时未确认，${left ?? '已取消'}` : ['已取消', left].filter(Boolean).join('，')
}

/** 按下的是哪一种控件，给用户看的叫法。 */
const CONTROL_NAMES = { AXMenuItem: '菜单项', AXLink: '链接' }

/**
 * 确认卡：标题是一句以“吗？”结尾的问话，reason 写后果，facts 只放从界面读到的事实（{ label, value }），
 * primary 写动作本身，secondary 是“取消”。按风险类别和被按下控件的标题生成，不调用模型。
 *
 * subject：动的是哪几样，调用方知道才给（右键点的那一项、选中的那几项）。菜单里的“删除”、键盘上的 ⌫ 自己说不出删的是谁，
 * 给了就以它为准，不再看界面上勾着什么：边栏里勾着的分类和它不相干。
 */
export function confirmCard(assessment, { action = null, element = null, view = null, modelRisk = null, subject = null } = {}) {
  const risk = assessment.risk
  const { card = null } = assessment // 三类之外的自己带着字
  const verb = card?.verb ?? RISK_VERB[risk]
  const facts = []
  const item = subject ? null : itemOf(element, view)
  // 界面上自己写着“已选 4 封”的，照它的数写。没有的话，看不全就不写几项：滚出去的那几个也会一起删掉
  const chosen = (view?.texts ?? []).map((t) => CHOSEN.exec(String(t.text ?? '').normalize('NFKC'))).find(Boolean)
  // 菜单里的命令动的是选中的，和界面上勾着什么多半不相干；写着“已选几项”的才是一回事
  const ticked = item || subject || (view?.partial && !chosen && element?.role === 'AXMenuItem') ? [] : tickedItems(view)
  const add = (label, value) => {
    const v = quote(value, 40)
    if (v && !facts.some((f) => f.label === label)) facts.push({ label, value: v })
  }
  if (item) add('项目', item.text)
  if (subject) add('项目', subject.slice(0, 3).map((s) => quote(s, 24)).join('、') + (subject.length > 3 ? ` 等 ${subject.length} 项` : ''))
  const count = chosen ? `${chosen[1] ?? chosen[3]} ${chosen[2] ?? '项'}` : view?.partial ? null : `${ticked.length} 项`
  if (ticked.length) add('已选', ticked.slice(0, 3).join('、') + (count && ticked.length > 3 ? ` 等 ${count}` : view?.partial && !chosen ? '，可能还有未显示的项' : ''))
  // 列表里每行都有“金额”：那是一列，不是这张表单的金额，拿第一行的来写就写错了
  const around = item ? view.elements.filter((e) => item.has(e)) : view?.elements ?? []
  for (const [label, re] of FACT_LABELS) {
    const values = new Set(around.filter((e) => e.value && re.test(String(e.label ?? '').trim())).map((e) => String(e.value)))
    if (values.size === 1) add(label, [...values][0])
  }
  const money = item ? MONEY.exec(item.text)?.[0] : amountOf(view)
  if (money) add('金额', money)
  const control = element ? quote(element.label || element.value, 24) : ''
  if (control) add(CONTROL_NAMES[element.role] ?? '按钮', control)
  if (action?.kind === 'key') add('按键', formatKey(action.args?.key ?? '', action.args?.modifiers ?? []))
  if (view?.target?.appName) add('应用', view.target.appName)
  if (view?.target?.title) add('窗口', view.target.title)
  const prefer = risk === 'pay' ? ['主题', '文件', '金额', '收件人'] : ['主题', '文件', '收件人']
  const bare = !control || control === verb || JUST_VERB.test(bareTitle(element)) // 按钮上只写着“删除”，说不出删的是什么
  const object = prefer.map((label) => facts.find((f) => f.label === label)?.value).find(Boolean) ?? (bare ? null : control)
  // 自己带着字的那些，按钮标题就是动作（“覆盖全部”），不当成被动的那个东西；只有读得到文件名时才写进去
  const file = card && facts.find((f) => f.label === '文件')?.value
  // 看不全、界面上也没写选了几个的，标题不说“已选的几项”：删的多半是别的，勾着什么写在下面给他看
  const many = ticked.length && risk === 'delete' && (chosen || !view?.partial) && (!object || /所选|选中|已选|勾选|批量|selected/i.test(object)) ? `要删除已选的 ${count}吗？` : null
  // 说不出是哪一类的只写“要继续吗”：“要继续‘某一项’吗”不成话
  const target = !subject || risk === 'pay' || (risk === 'other' && !card) ? null : subject.length > 1 ? `这 ${subject.length} 项` : `“${quote(subject[0], 24)}”`
  const title = card ? card.title ?? (target ? `要${verb}${target}吗？` : file ? `要${verb}“${file}”吗？` : `要${verb}吗？`)
    : (target ? `要${verb}${target}吗？` : null) ?? many ?? (item && risk !== 'pay' && bare ? `要${verb}此项吗？` : null)
    ?? (object ? (risk === 'pay' && /\d/.test(object) ? `要支付 ${object} 吗？` : `要${verb}“${object}”吗？`) : `要${verb}吗？`)
  let reason = card?.reason ?? REASONS[risk]
  if (action?.kind === 'key' && risk === 'send') reason = '此按键可能直接发送，发送后无法撤回。'
  // 规则没认出风险、是模型自己声明的：照实说
  if (modelRisk && !assessment.byRule) reason = '模型判断此操作有风险。'
  return { title, reason, facts: facts.slice(0, 6), primary: verb, secondary: refuse(verb) }
}

let confirmSeq = 0

/**
 * @param {Object} deps
 * @param {{send:(msg:Object)=>void}} [deps.shell]
 * @param {number} [deps.confirmTimeoutMs]   默认 30 秒（docs/UX.md）
 * @param {Object} [deps.tracer]
 */
export function createGate({ shell = null, confirmTimeoutMs = 30_000, tracer = null } = {}) {
  const pending = new Map() // id -> { resolve, actionId }

  function finish(id, outcome) {
    const entry = pending.get(id)
    if (!entry) return false
    pending.delete(id)
    entry.resolve(outcome)
    return true
  }

  async function confirm(action, assessment, { view, element, signal, modelRisk = null, subject = null }) {
    const id = `c_${++confirmSeq}`
    const started = performance.now()
    const card = confirmCard(assessment, { action, element, view, modelRisk, subject })
    const message = { type: 'confirm', id, title: card.title, reason: card.reason, facts: card.facts, primary: card.primary, secondary: card.secondary, timeoutMs: confirmTimeoutMs }
    shell?.send(message)

    const deferred = Promise.withResolvers()
    pending.set(id, { resolve: deferred.resolve, actionId: action.id })
    const timer = setTimeout(() => finish(id, 'timeout'), confirmTimeoutMs)
    const onAbort = () => finish(id, 'cancelled')
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })

    const outcome = await deferred.promise
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    shell?.send({ type: 'confirm_clear', id })
    tracer?.event('gate.confirm', {
      actionId: action.id, risk: assessment.risk, decision: outcome, ms: Math.round(performance.now() - started),
    })
    if (outcome === 'approve') return { allowed: true, confirmed: true }
    const said = card.primary // 卡上写的那个动作
    if (outcome === 'timeout') return { allowed: false, reason: 'GATE_TIMEOUT', detail: `等了 ${Math.round(confirmTimeoutMs / 1000)} 秒没有确认，没有点“${said}”`, notice: declined(said, true) }
    if (outcome === 'cancelled') return { allowed: false, reason: 'GATE_DENIED', detail: '确认被取消', cancelled: true }
    return { allowed: false, reason: 'GATE_DENIED', detail: assessment.card ? `用户没有同意点“${said}”` : `用户选择不${said}`, notice: declined(said, false) }
  }

  return {
    /** 等待中的确认。 */
    get pending() {
      return [...pending.entries()].map(([id, e]) => ({ id, actionId: e.actionId }))
    },

    /**
     * 不等确认的那部分判断，给测试和调用方预览用。
     * @returns {{decision:'allow'} | {decision:'confirm', assessment:Object}}
     */
    check(action, { element = null, view = null, dropElement = null, modelRisk = null, ruled = false } = {}) {
      const assessment = assessRisk(action, { element, view, dropElement })
      if (assessment) return { decision: 'confirm', assessment: { ...assessment, byRule: true } }
      // 模型只能加严：它说有风险就问；它说没风险不影响上面的规则。
      if (modelRisk && ['send', 'delete', 'pay', 'other'].includes(modelRisk)) {
        const facts = []
        if (view?.target?.appName) facts.push(`应用：${view.target.appName}`)
        if (element) facts.push(`控件：${element.role.replace(/^AX/, '')} “${quote(element.label || element.value)}”`)
        return { decision: 'confirm', assessment: { risk: modelRisk, title: `要${RISK_VERB[modelRisk]}吗`, facts, byRule: ruled } } // ruled：是调用方的规则认出来的，不是模型说的
      }
      return { decision: 'allow' }
    },

    /**
     * 完整判断，命中风险规则时等外壳确认。没同意的：detail 是给模型看的，notice 是给用户看的。
     * @returns {Promise<{allowed:true, confirmed?:boolean} | {allowed:false, reason:string, detail:string, notice?:string, cancelled?:boolean}>}
     */
    async evaluate(action, ctx = {}) {
      const verdict = this.check(action, ctx)
      return verdict.decision === 'allow' ? { allowed: true } : confirm(action, verdict.assessment, ctx)
    },

    /** 外壳的 confirm_result。返回这个确认是否还在等。 */
    resolveConfirm(id, decision) {
      if (decision !== 'approve' && decision !== 'deny') return false
      return finish(id, decision)
    },

    /** 停止或接管时，把所有等待中的确认按取消处理。 */
    cancelAll() {
      for (const id of [...pending.keys()]) finish(id, 'cancelled')
    },
  }
}
