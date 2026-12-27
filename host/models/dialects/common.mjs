/**
 * 读指令时共用的两样：各家写按键的说法换成驱动认识的键名；模型把工具调用的标记写成了文字，从话里去掉。
 */

// ───────────────────────── 按键 ─────────────────────────

const MODIFIERS = {
  cmd: 'command', command: 'command', meta: 'command', super: 'command', win: 'command', '⌘': 'command',
  ctrl: 'control', control: 'control', '⌃': 'control',
  alt: 'option', option: 'option', opt: 'option', '⌥': 'option',
  shift: 'shift', '⇧': 'shift',
  fn: 'fn',
}

/** 各家写法 → helper 认识的键名（见 driver/Sources/HammockDriver/Act/KeyboardInput.swift）。 */
const KEY_NAMES = {
  return: 'return', enter: 'return', kp_enter: 'kp_enter',
  tab: 'tab', space: 'space', ' ': 'space',
  backspace: 'delete', back_space: 'delete',
  delete: 'delete', del: 'forward_delete', forward_delete: 'forward_delete', forwarddelete: 'forward_delete',
  escape: 'escape', esc: 'escape',
  home: 'home', end: 'end',
  pageup: 'pageup', page_up: 'pageup', pagedown: 'pagedown', page_down: 'pagedown',
  left: 'left', arrowleft: 'left', left_arrow: 'left',
  right: 'right', arrowright: 'right', right_arrow: 'right',
  up: 'up', arrowup: 'up', up_arrow: 'up',
  down: 'down', arrowdown: 'down', down_arrow: 'down',
  capslock: 'capslock', caps_lock: 'capslock',
}

/** 规范化一个键名；字母数字和 F 键原样小写。 */
function normalizeKeyName(k) {
  const raw = k.trim()
  if (raw.length === 1) return raw.toLowerCase()
  const low = raw.toLowerCase().replace(/[\s-]+/g, '_')
  return KEY_NAMES[low] || KEY_NAMES[low.replace(/_/g, '')] || low
}

/**
 * 解析组合键：'cmd+shift+a'、'Control+C'、'ctrl-s' 都可以。加号键本身写成 '+' 或 'cmd++'。
 * @returns {{key:string, modifiers:string[]}}
 */
export function parseKeyCombo(input) {
  const text = String(input ?? '').trim()
  const plus = /^(?:(.*[^\s+]\s*)\+)?\s*\+$/.exec(text) // 结尾的加号是键，不是分隔符；只有加号的“++”还是读不懂
  const tokens = [...(plus ? (plus[1] ?? '').trim() : text).split(/\s*\+\s*|(?<=\w)-(?=\w)/).filter(Boolean), ...(plus ? ['+'] : [])]
  const modifiers = []
  let key = null
  for (const t of tokens) {
    const m = MODIFIERS[t.toLowerCase()]
    if (m && (tokens.length > 1 || key !== null)) { if (!modifiers.includes(m)) modifiers.push(m); continue }
    key = t
  }
  if (key === null && modifiers.length) key = tokens[tokens.length - 1]
  if (!key) throw new TypeError(`无法解析按键：${JSON.stringify(input)}`)
  return { key: normalizeKeyName(key), modifiers }
}

/** @param {string[]} list */
export function normalizeModifiers(list) {
  const out = []
  for (const m of list) {
    const n = MODIFIERS[m.toLowerCase()]
    if (n && !out.includes(n)) out.push(n)
  }
  return out.length ? out : undefined
}

/* ───────── 漏成文字的工具调用标记 ───────── */

// 标记里可能带的前缀：DeepSeek 的 ｜｜DSML｜｜（竖线有全角有半角，一根或两根），或者 XML 命名空间。
const MARKUP_PREFIX = '(?:[｜|]{1,2}\\s*DSML\\s*[｜|]{1,2}\\s*|antml:)?'
const MARKUP_TAG = new RegExp([
  '</?\\s*[｜|]{1,2}\\s*DSML\\s*[｜|]{1,2}',                                  // DeepSeek：<｜｜DSML｜｜ invoke name="…">
  '</?(?:antml:)?(?:function_calls|invoke|parameter)\\b[^<>]*>',             // XML 式函数调用
  '</?tool_calls?>',                                                         // Hermes / Qwen：<tool_call>{…}</tool_call>
  '<[｜|]\\s*tool[▁_ ](?:calls?|sep|outputs?)(?:[▁_ ](?:begin|end))?\\s*[｜|]>', // DeepSeek 旧式特殊记号
  '<\\|(?:python_tag|tool_calls?(?:_begin|_end)?|tool_calls_section_(?:begin|end))\\|>', // Llama / Kimi
  '^\\s*\\[TOOL_CALLS\\]',                                                   // Mistral
].join('|'), 'i')
// 会跨行的块：[开头, 结尾]，外层的排在前面。开头在这一行、结尾不在时，后面的行都属于这一块。
const MARKUP_BLOCKS = [
  [new RegExp(`<\\s*${MARKUP_PREFIX}(?:function_)?calls\\b`, 'i'), new RegExp(`</\\s*${MARKUP_PREFIX}(?:function_)?calls\\b`, 'i')],
  [/<tool_calls?>/i, /<\/tool_calls?>/i],
  [/<[｜|]\s*tool[▁_ ]calls[▁_ ]begin\s*[｜|]>/i, /<[｜|]\s*tool[▁_ ]calls[▁_ ]end\s*[｜|]>/i],
  [/<\|tool_calls_section_begin\|>/i, /<\|tool_calls_section_end\|>/i],
  [new RegExp(`<\\s*${MARKUP_PREFIX}invoke\\b`, 'i'), new RegExp(`</\\s*${MARKUP_PREFIX}invoke\\b`, 'i')],
  [new RegExp(`<\\s*${MARKUP_PREFIX}parameter\\b`, 'i'), new RegExp(`</\\s*${MARKUP_PREFIX}parameter\\b`, 'i')],
  [/<\|tool_call_begin\|>/i, /<\|tool_call_end\|>/i],
]
// 模型把自己的推理包在标签里吐出来（实测 deepseek-flash：单独一行 <analysis>）：那是想法，不是说给用户听的，
// 也不是指令。整段不念、不执行，也不算格式错误。
const THINKING_OPEN = /^\s*<(analysis|think|thinking|reasoning|scratchpad)>/i

/**
 * 模型把自己的工具调用标记当成文字吐出来（没有声明工具，或者接口没有把它解析成调用时会这样）。
 * 实测 deepseek-flash（2026-12-21，一行一条指令，18 次里 1 次）：
 *   <｜｜DSML｜｜ calls>
 *   <｜｜DSML｜｜ invoke name="observe">[[60,262,460,64]]</｜｜DSML｜｜ parameter>
 *   </｜｜DSML｜｜ invoke>
 *   </｜｜DSML｜｜ calls>
 * 这些不是旁白：念给用户是乱码，而且整轮没有指令时会话会当成“只说了话”停下来等人。
 * 也不去猜它想调用什么：参数名是模型自己编的，猜错一个会改变状态的动作，比多问一轮代价大。
 * 所以只做一件事：把标记从旁白里去掉，并报一条解码失败，让会话带着说明重新规划、模型照格式重写。
 *
 * 只该用在本来要当旁白的文字上。合法指令里引号括起来的内容（比如让模型输入一段 XML）不经过这里。
 */
export function createMarkupFilter() {
  let closer = null     // 夹在一段标记块中间时，等的那个结尾
  let first = null      // 第一处标记的原文（截短），报错用
  let reported = false
  return {
    /** 现在是不是夹在一段标记块中间（开头见过了，结尾还没到）。 */
    get inside() { return closer !== null },
    /**
     * 喂一行，返回其中可以当旁白的部分：没有标记时原样返回；标记前面的话留下，标记和它后面的去掉；
     * 夹在标记块中间的行整行去掉（那是模型编的参数值，可能长得像指令）。
     */
    feed(line) {
      const s = String(line ?? '')
      if (closer) {
        if (closer.test(s)) closer = null
        return ''
      }
      const thinking = THINKING_OPEN.exec(s)
      if (thinking) {
        const end = new RegExp(`</${thinking[1]}>`, 'i')
        const rest = s.slice(thinking.index + thinking[0].length)
        const done = end.exec(rest)
        if (done) return rest.slice(done.index + done[0].length).trim()
        closer = end
        return ''
      }
      const m = MARKUP_TAG.exec(s)
      if (!m) return s
      const tail = s.slice(m.index)
      if (first === null) first = tail.trim().slice(0, 80)
      for (const [open, close] of MARKUP_BLOCKS) {
        const o = open.exec(tail)
        if (o && !close.test(tail.slice(o.index + o[0].length))) { closer = close; break }
      }
      return s.slice(0, m.index).trim()
    },
    /** 有标记被去掉时，取一次解码失败的说明；没有，或者已经取过，返回 null。 */
    takeError() {
      if (first === null || reported) return null
      reported = true
      return `把工具调用标记写成了文字（${first}），没有执行`
    },
  }
}
