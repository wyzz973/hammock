/**
 * 照名字在界面上找是哪一个控件，和把一步写成“正在……”。纯函数。
 */

import { findSound, soundsLike } from '../core/pinyin.mjs'
import { callingOf } from '../core/rows.mjs'

/** 可以被“按下”的角色。安全闸门只对这类控件判断“发送、删除、支付”。 */
const PRESSABLE_ROLES = new Set([
  'AXButton', 'AXMenuItem', 'AXMenuBarItem', 'AXMenuButton', 'AXPopUpButton', 'AXLink',
  'AXCheckBox', 'AXRadioButton', 'AXDisclosureTriangle', 'AXTab', 'AXToolbarButton', 'AXSegment',
])

/** 算“控件”的角色；容器（AXGroup、AXScrollArea、AXWindow 等）不算。 */
const CONTROL_ROLES = new Set([
  ...PRESSABLE_ROLES,
  'AXTextField', 'AXTextArea', 'AXSearchField', 'AXSecureTextField', 'AXComboBox', 'AXSlider',
  'AXStepper', 'AXIncrementor', 'AXColorWell', 'AXCell', 'AXRow', 'AXImage', 'AXStaticText', 'AXSwitch',
])

/** 元素自己声明的动作里，表示“可以按”的那些。 */
const PRESS_ACTIONS = new Set(['AXPress', 'AXPick', 'AXConfirm', 'Press', 'Pick', 'Confirm'])

function hasPressAction(element) {
  return Array.isArray(element?.actions) && element.actions.some((a) => PRESS_ACTIONS.has(a))
}

export function isPressable(element) {
  if (!element) return false
  return PRESSABLE_ROLES.has(element.role) || hasPressAction(element)
}

function isControl(element) {
  return CONTROL_ROLES.has(element.role) || hasPressAction(element)
}

function normalize(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

const isDigit = (c) => c >= '0' && c <= '9'
/** 里面有没有这一截。数字不能从中间截开：“18:00”里没有“8:00”，“第 12 页”里没有“第 1”。 */
export function holds(text, part) {
  for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + 1)) {
    if (!(isDigit(text[i - 1]) && isDigit(part[0])) && !(isDigit(text[i + part.length]) && isDigit(part.at(-1)))) return true
  }
  return false
}

/**
 * 分数最高的那几个。完全相等 > 标题包含描述 > 描述包含标题 > 值匹配；同分时优先可操作的控件。
 * same、has 是“一样”和“包含”怎么算：先按字面，都对不上再按同音。
 */
function bestMatches(view, want, textOf, same, has, labelOf = (el) => el.label) {
  let top = 0
  let best = []
  for (const el of view.elements || []) {
    const label = textOf(labelOf(el))
    const value = textOf(el.value)
    let score = 0
    if (label && same(label, want)) score = 100
    else if (label && has(label, want)) score = 70
    else if (label && label.length >= 2 && has(want, label)) score = 50
    else if (value && same(value, want)) score = 45
    else if (value && has(value, want)) score = 30
    if (!score) continue
    if (isControl(el)) score += 5
    if (el.enabled === false) score -= 3
    if (score > top) { top = score; best = [] }
    if (score === top) best.push(el)
  }
  return best
}

/** 按同音比的时候，一段字切成几截：“冯洋 的金额” → 冯洋 / 金额。空格、标点、“的”在转写里常常多一个少一个，不看。 */
const chunks = (text) => normalize(text).split(/[\s\p{P}\p{S}的]+/u).filter(Boolean)
/** 一个字的同音字太多，两个字起才算数。 */
const audible = (text) => /\p{Script=Han}.*\p{Script=Han}/u.test(text)

/** 听起来包含 want，而且正好是完整的几截：“查看 冯洋（市场部）”里有“冯阳”，“指定联系人”里没有“置顶”。 */
function hasSound(text, want) {
  const all = chunks(text)
  return all.some((_, i) => {
    let joined = ''
    for (let k = i; k < all.length && joined.length < want.length; k++) joined += all[k]
    return soundsLike(joined, want)
  })
}

/**
 * 字面都对不上时，按同音再找一遍：描述常常是照着转写写的，“冯洋”会写成“冯阳”。这是猜的，所以更严：
 * 只有一个候选才算，好几个当作没找到；同一个音在界面上有两种写法（“冯洋”和“冯扬”），猜不出说的是谁，也当作没找到；
 * 描述比标题长的不算：两个字的标题在一长串描述里碰巧同音，是常有的事。
 */
function matchSound(view, describe, action) {
  const want = chunks(describe).join('')
  if (!audible(want)) return null
  const all = bestMatches(view, want, (text) => String(text ?? ''), (text) => soundsLike(chunks(text).join(''), want), (text) => text !== want && hasSound(text, want), (el) => callingOf(view, el))
  const found = all.length > 1 ? suited(all, action) : all
  if (found.length !== 1) return null
  const spellings = new Set()
  for (const text of [...(view.elements || []).flatMap((el) => [el.label, el.value]), ...(view.texts || []).map((t) => t.text)]) {
    const plain = chunks(text).join('')
    const at = findSound(plain, want)
    if (at >= 0) spellings.add(plain.slice(at, at + want.length))
  }
  return spellings.size > 1 ? null : { element: found[0], homophone: true }
}

const TICK_ROLES = new Set(['AXCheckBox', 'AXRadioButton', 'AXSwitch', 'AXToggle'])
const VALUE_ROLES = new Set(['AXTextField', 'AXTextArea', 'AXSearchField', 'AXSecureTextField', 'AXComboBox', 'AXPopUpButton', 'AXSlider', 'AXStepper', 'AXIncrementor'])
const ONOFF_VALUE = /^\s*(?:on|off|true|false|checked|unchecked)\s*$/i

/** 同一行里好几样东西都叫这个名字，看要做什么：设成 on、off 的是勾选框，填值的是输入框、下拉菜单，点的是那一整条。 */
function suited(list, action) {
  const kind = action?.kind
  if (kind === 'set_value') return list.filter((el) => (ONOFF_VALUE.test(action.args?.value ?? '') ? TICK_ROLES : VALUE_ROLES).has(el.role))
  if (kind === 'click') return list.filter((el) => !TICK_ROLES.has(el.role) && !VALUE_ROLES.has(el.role))
  return list
}

/**
 * 自己没有标题的控件，按人会怎么叫它来找（core/rows.mjs）：“赵桂英”是她那一行的勾选框，“冯洋的金额”是那一格。
 * 真实应用的列表多半是这样。只认整个对上的：这是推出来的名字，不像标题那样可以只写一部分。
 */
function matchCalling(view, describe, action) {
  const want = chunks(describe).join('')
  if (!want) return null
  const all = (view.elements || []).filter((el) => !el.label && isControl(el) && chunks(callingOf(view, el)).join('') === want)
  const found = all.length > 1 ? suited(all, action) : all
  if (found.length === 1) return { element: found[0] }
  return all.length ? { candidates: found.length ? found : all } : null
}

/**
 * 按描述找元素，规则见 bestMatches。action 可以不给，给了能在同一行的几样东西里分得更清（见 suited）。
 * 返回 { element } 或 { candidates }（并列，多于一个）或 null；字面对不上、按同音对上的是 { element, homophone: true }。
 */
export function matchDescribe(view, describe, action = null) {
  const want = normalize(describe)
  if (!want) return null
  const found = bestMatches(view, want, normalize, (a, b) => a === b, holds)
  if (found.length === 0) return matchCalling(view, describe, action) ?? matchSound(view, describe, action)
  return found.length === 1 ? { element: found[0] } : { candidates: found }
}

// ───────────────────────── 文案 ─────────────────────────
// docs/UX.md 第 11 节：当前步骤不超过 12 个字，用“正在……”开头。

const VERBS = {
  click: '点击', type: '输入', key: '按', drag: '拖动', hover: '指向', set_value: '填写', open_app: '打开', use_window: '切换到',
}

const KEY_SYMBOLS = {
  command: '⌘', cmd: '⌘', meta: '⌘', control: '⌃', ctrl: '⌃', option: '⌥', alt: '⌥', shift: '⇧', fn: 'fn',
  return: '↩', enter: '↩', tab: '⇥', escape: 'esc', esc: 'esc', backspace: '⌫', delete: '⌦', space: '空格',
  up: '↑', down: '↓', left: '←', right: '→', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→',
}

export function formatKey(key, modifiers = []) {
  const sym = (k) => KEY_SYMBOLS[String(k).toLowerCase()] ?? String(k)
  return `${modifiers.map(sym).join('')}${sym(key)}`
}

/** 显示宽度：汉字算 1，半角字符算 0.5。 */
function width(text) {
  let w = 0
  for (const ch of text) w += ch.charCodeAt(0) < 0x2e80 ? 0.5 : 1
  return w
}

function clip(text, budget) {
  if (width(text) <= budget) return text
  let out = ''
  for (const ch of text) {
    if (width(out + ch) > budget - 1) break
    out += ch
  }
  return out + '…'
}

const CHECK_ROLES = new Set(['AXCheckBox', 'AXRadioButton', 'AXSwitch', 'AXToggle'])
const POPUP_ROLES = new Set(['AXPopUpButton', 'AXMenuButton'])
/** 要把它关掉。规定写 off；模型偶尔写别的，也认。 */
const OFF = /^\s*(?:off|false|no|unchecked|关.*|否|不.*|取消.*)\s*$/i

/**
 * set_value 是在做什么，要看控件是哪一种：勾选“赵桂英”，选择“待审批”，填写“金额”。没有标题的勾选框只说“正在勾选”。
 * 勾选框的标题常常自己带着“选择”（“选择 赵桂英”），去掉它：位置只有 12 个字，要留给名字。
 */
function valueTitle(action, element) {
  const value = String(action.args?.value ?? '')
  if (CHECK_ROLES.has(element?.role)) {
    return { verb: OFF.test(value) ? '取消勾选' : '勾选', object: String(element.label ?? '').trim().replace(/^(?:选择|勾选|选中)[\s:：]*(?=\S{2})/, '') }
  }
  if (POPUP_ROLES.has(element?.role) && value.trim()) return { verb: '选择', object: value }
  return { verb: VERBS.set_value, object: element ? element.label || element.value || element.role.replace(/^AX/, '') : '' }
}

/** 一个动作的当前步骤文字，例如“正在点击“发送””。 */
export function stepTitle(action, element = null) {
  let verb = VERBS[action.kind] ?? '操作'
  let object = ''
  if (action.kind === 'type') object = String(action.args?.text ?? '')
  else if (action.kind === 'key') object = formatKey(action.args?.key ?? '', action.args?.modifiers ?? [])
  else if (action.kind === 'open_app') object = String(action.args?.app ?? '')
  else if (action.kind === 'use_window') object = String(action.args?.window ?? '')
  else if (action.kind === 'set_value') ({ verb, object } = valueTitle(action, element))
  else if (element) object = element.label || element.value || element.role.replace(/^AX/, '')
  const head = `正在${verb}`
  if (!object) return head
  const bare = action.kind === 'key'
  const budget = 12 - width(head) - (bare ? 0 : 1)
  const body = clip(object.replace(/\s+/g, ' ').trim(), Math.max(2, budget))
  return bare ? `${head}${body}` : `${head}“${body}”`
}
