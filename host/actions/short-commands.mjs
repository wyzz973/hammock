import { hasCorrection, isHesitation } from '../core/clauses.mjs'
import { readNumber } from '../core/numbers.mjs'
import { findSound, soundsLike } from '../core/pinyin.mjs'
import { callingOf } from '../core/rows.mjs'
import { isPressable } from './targets.mjs'

/**
 * 本机直接认得出的话。认得出就不问模型，省掉 0.6 秒。
 *
 * 分两步：
 *   parseShortCommand(clause)          只看话。整段对上一种说法才算，前后只能多出口头语
 *   resolveShortCommand(parsed, view)  拿界面来定。目标在界面上只对得上一个才算
 *
 * 一段话常常有几种读法：“按下一页”是“按 + 下一页”还是“按下 + 一页”，“勾选图片和视频”是一个勾选框还是两个。
 * 靠规则猜不准，所以第一步把读法都留着，第二步看哪一种在界面上对得上：正好一种才算，一种都没有、或者不止一种，都返回 null。
 *
 * 这里只求准，不求全。认错一次用户要自己改回来，认不出只是晚半秒，所以下面到处是“拿不准就算了”。
 * 点下去撤不回来的按钮（导出、批量通过）照样认：放不放行、什么时候放行归安全闸门。
 */

const TICKS = new Set(['AXCheckBox', 'AXSwitch', 'AXToggle'])
const TEXTS = new Set(['AXTextField', 'AXTextArea', 'AXSearchField', 'AXComboBox'])
const DIALS = new Set(['AXSlider', 'AXStepper', 'AXIncrementor'])
const isSettable = (role) => role === 'AXPopUpButton' || TICKS.has(role) || TEXTS.has(role) || DIALS.has(role)

/** 一段口令没有这么长。 */
const MAX_LENGTH = 60

// ───────────────────────── 听话 ─────────────────────────

/** 问句、条件句、说到一半：不是口令。 */
const UNSURE = new RegExp([
  '[?]', '\\.\\.+$', '[吗呢嘛么][\\s,。.!;]*$',
  '什么|怎么|怎样|咋|哪|谁|多少|为何|为啥|如何|是否|能否|可否|能不能|可不可以|要不要|会不会|是不是|有没有|行不行|好不好|对不对',
  '如果|要是|假如|假设|倘若|万一|除非|一旦|的话|的时候',
  '\\b(?:what|how|where|when|why|which|who|whether|if|unless|until|can|could|would|should|shall|will|is|are|was|were|do|does|did|has|have)\\b',
].join('|'), 'i')

/**
 * 前后可以多出来的话。后面停顿了一下的，“行，”“那个，”“对，”也是口头语（分句时它们并在后一段的前面）；没停顿就可能是标题里的字。
 * “了”不在里面：“点导出了”多半是在说刚才的事（“点导出了，没反应”），不是口令。
 */
const HEADS = [
  /^(?:嗯|呃|啊|哦|噢|喂|那个?|这个|就是|然后呢?|接着|好的?|行|对了?|um|uh|okay|ok|so|well)+[\s,、。.!]*[,、。.!][\s,、。.!]*/i,
  /^(?:请|麻烦(?:你|您)?|帮我|给我|再|然后|接着|接下来|随后|最后|首先|先|并且|并|还有|也|那么|那就|那|嗯+|呃+|好的|好)\s*/,
  /^(?:please|now|then|and|also|finally|okay|ok)\s+/i,
]
const TAIL = /[\s,]*(?:一下子?|吧|嗯|谢谢|please|thanks|thank you)$/i

/** 去掉口头语之后剩下的，每去掉一层算一种：“再”也可能是标题里的字。 */
function trims(said) {
  const heads = [said]
  for (let s = said, m; (m = HEADS.map((re) => re.exec(s)).find(Boolean)); heads.push(s)) s = s.slice(m[0].length)
  // 中间还有停顿的不是一段话（数字里的逗号不算）
  if (/[。;!]|,(?!\d{3})/.test(heads.at(-1))) return []
  const out = new Set()
  for (let s of heads) {
    out.add(s)
    for (let m; (m = TAIL.exec(s)) && m.index > 0;) out.add(s = s.slice(0, m.index))
  }
  return [...out].filter(Boolean)
}

/**
 * @typedef {Object} Reading   一种读法
 * @property {'fixed'|'click'|'tick'|'set'} as
 * @property {Object[]} [actions]     fixed：不需要目标，动作现成
 * @property {string[]} [names]       click、set：目标的几种叫法（“导出按钮”“导出”）
 * @property {string[][]} [lists]     tick：几种断法，每种是一串名字
 * @property {string} [value]         tick：on 或 off；set：原话里的值
 * @property {string} rest            口令之外的字，用来找改口的词
 *
 * @param {string} clause
 * @returns {Reading[]|null}
 */
export function parseShortCommand(clause) {
  const text = String(clause ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (!text || text.length > MAX_LENGTH || UNSURE.test(text) || isHesitation(text)) return null
  const bare = text.replace(/[\s,、。.;!]+$/, '')
  const readings = [
    ...trims(bare).flatMap((s) => [...readFixed(s), ...readClick(s), ...readTick(s), ...readSet(s)]),
    ...readTopicFirst(bare),
  ]
    // “取消勾选”“撤销”是口令本身；剩下的字里有改口的词，就交给模型
    .filter((r) => !hasCorrection(r.rest))
  return readings.length ? readings : null
}

// 不需要目标的

const key = (k, ...more) => [{ kind: 'key', args: { key: k, modifiers: ['command', ...more] } }]
const KEYS = {
  撤销: key('z'), 重做: key('z', 'shift'), 全选: key('a'), 复制: key('c'), 拷贝: key('c'), 粘贴: key('v'), 剪切: key('x'),
  undo: key('z'), redo: key('z', 'shift'), 'select all': key('a'), copy: key('c'), paste: key('v'), cut: key('x'),
}

/** 单位是行，正数向下。滚一下是 10 行，“一点”是 3 行；一行折成多少点，见 host/screen/quick.mjs。 */
const SCROLL_STEP = 10
const SCROLL_BIT = 3
/**
 * 滚到头没有可靠的一步到位的办法：End、⌘↓ 看焦点在哪，在访达里 ⌘↓ 还会打开选中的文件。
 * 所以写成连着滚 300 行，动手的看到这么多就不照着滚，交给模型看着画面滚（host/screen/quick.mjs 的 scrolled）。
 */
const SCROLL_TO_END = 30

const scroll = (dy) => ({ kind: 'scroll', args: { dy } })
const SCROLL = /^(?:继续)?[往向朝](下|上)(?:滚|翻|滑|划)动?(一点点?|一些|点)?(?:([\d一二两三四五六七八九十]+)行)?$/
const SCROLL_END = /^(?:一直)?(?:[往向](?:下|上))?(?:(?:滚|翻|滑|划|拉)动?[到回]|回到)(?:页面|网页|列表)?的?(?:最?(底|顶)(?:部|端|下|上)?|最(下|上)[面边])$/
const SCROLL_EN = /^scroll (down|up)(?: (a bit|a little|a little bit))?(?: (?:by )?(\d+) lines?)?$/i
const SCROLL_END_EN = /^(?:scroll|go) (?:all the way )?to the (bottom|top|end)(?: of the page)?$/i
/** 本机听写会写成同音字的，按这几句的读音对。 */
const SCROLL_PLAIN = ['往下滚', '往上滚', '向下滚', '向上滚', '往下翻', '往上翻', '往下滑', '往上滑', '向下滚动', '向上滚动', '往下滚一点', '往上滚一点', '往下翻一点', '往上翻一点',
  '滚到底', '滚到顶', '滚到底部', '滚到顶部', '滚到最下面', '滚到最上面']

function scrolling(s) {
  let m = SCROLL.exec(s) ?? SCROLL_EN.exec(s)
  if (m) {
    if (m[2] && m[3]) return null
    const lines = m[3] ? Number(readNumber(m[3])) : m[2] ? SCROLL_BIT : SCROLL_STEP
    if (!(lines >= 1 && lines <= 100)) return null
    const sign = /下|down/i.test(m[1]) ? 1 : -1
    return Array.from({ length: Math.ceil(lines / SCROLL_STEP) }, (_, i) => scroll(sign * Math.min(SCROLL_STEP, lines - i * SCROLL_STEP)))
  }
  m = SCROLL_END.exec(s) ?? SCROLL_END_EN.exec(s)
  if (!m) return null
  const down = /底|下|bottom|end/i.test(m[1] ?? m[2])
  if (s.startsWith('回到') && down) return null
  return Array.from({ length: SCROLL_TO_END }, () => scroll(down ? SCROLL_STEP : -SCROLL_STEP))
}

function readFixed(s) {
  const known = (list) => list.find((k) => k === s.toLowerCase()) ?? list.find((k) => soundsLike(k, s))
  const phrase = scrolling(s) ? s : known(SCROLL_PLAIN) ?? known(Object.keys(KEYS))
  return phrase ? [{ as: 'fixed', actions: scrolling(phrase) ?? KEYS[phrase], phrase, rest: '' }] : []
}

// 点

const PRESS = ['点击', '点选', '点开', '点按', '单击', '轻点', '按下', '点', '按', '摁']
const PRESS_LAST = /^(?:把|将)\s*(.+?)\s*(?:点击|点开|点|按下|按|摁)(?:一?下)?$/
const PRESS_TOPIC = /^(.+?)\s*(?:点|按|摁)一下$/
const PRESS_EN = /^(?:click|press|tap)(?: on)?\s+(.+)$/i
const BUTTON = /\s*的?(?:这个|那个)?(?:按钮|按键|button)$/i
/** “按回车”“按 Delete”说的是键盘。 */
const KEYBOARD = /^(?:回车|空格|退格|换行|方向|enter|return|space|tab|esc|escape|delete|backspace|shift|command|cmd|control|ctrl|option|alt|fn|home|end|f\d{1,2}|[上下左右])$/i

/** 这几句不用说“点”：界面上有这个名字的按钮就算（没有就不认）。 */
const PAGES = { 上一页: ['上一页'], 下一页: ['下一页'], 返回: ['返回'], 返回上一页: ['返回上一页', '上一页', '返回'], 'next page': ['next page', 'next'], 'previous page': ['previous page', 'previous'], 'go back': ['back', 'go back'] }
const TURN = /^(?:切换|翻|跳|切|转|去|到|看|回)到?(?=[上下]一)/

function readClick(s) {
  const out = []
  const add = (raw, names) => { if (raw.trim()) out.push({ as: 'click', names, rest: raw }) }
  for (const verb of PRESS) {
    if (!s.startsWith(verb)) continue
    const rest = s.slice(verb.length)
    if (/[按摁]/.test(verb) && KEYBOARD.test(rest.trim())) return []
    for (const raw of new Set([rest, rest.replace(/^一?下\s*/, '')])) add(raw, callings(raw, BUTTON))
  }
  for (const re of [PRESS_LAST, PRESS_TOPIC, PRESS_EN]) {
    const m = re.exec(s)
    if (m) add(m[1], callings(m[1], BUTTON))
  }
  const page = s.replace(TURN, '')
  // “返回”只认这两个字：同音的“反悔”是另一个意思
  const known = Object.keys(PAGES).find((k) => k === page.toLowerCase() || (k !== '返回' && soundsLike(k, page)))
  if (known) out.push({ as: 'click', names: PAGES[known], rest: '' })
  return out
}

/** 一个目标的几种叫法：原样、去掉“那个”、去掉“按钮”、数字换写法（“按五”“按 5”）。带引号的就是引号里的。 */
function callings(raw, suffix) {
  const quoted = /^["“”'‘’「『《](.+)["“”'‘’」』》]$/.exec(raw.trim())
  if (quoted) return [quoted[1]]
  const out = new Set()
  for (const a of [raw.trim(), raw.trim().replace(/^(?:[那这]个?|the )\s*/i, '')]) for (const b of [a, a.replace(suffix, '')]) if (b) out.add(b)
  for (const name of [...out]) if (/^[零一二两三四五六七八九十百]+$/.test(name) && readNumber(name)) out.add(readNumber(name))
  return [...out]
}

// 勾选

const TICK_FIRST = ['勾选上', '勾选', '勾上', '勾'] // “勾选上海”是“勾选 + 上海”，几种都试
const TICK = [
  [/^(?:把|将)\s*(.+?)\s*(?:全都|都|也|全)?(?:勾选上?|勾上|勾起来|打上?勾)$/, 'on'],
  [/^给\s*(.+?)\s*(?:全都|都|也|全)?(?:打[上个]?勾|勾选?上)$/, 'on'],
  [/^(.+?)\s*(?:全都|都|也|全)?(?:勾选上|勾上|打上勾)$/, 'on'],
  [/^(?:取消|去掉)(?:勾选|打勾)\s*(.+)$/, 'off'],
  [/^(?:取消|去掉)\s*(.+?)\s*的(?:勾选|勾)$/, 'off'],
  [/^(?:把|将)\s*(.+?)\s*(?:全都|都|也|全)?(?:取消|去掉)(?:勾选|打勾)$/, 'off'],
  [/^(?:把|将)\s*(.+?)\s*(?:前面)?的(?:勾选|勾)\s*(?:都|也)?(?:去掉|取消掉?)$/, 'off'],
  // 英语的 check 也是“看一看”，下面只认标题完全一样的
  [/^(?:check|tick)\s+(.+)$/i, 'on'],
  [/^(?:uncheck|untick)\s+(.+)$/i, 'off'],
]
const AND = /\s*(?:、|,|以及|还有|和|跟|与|及| and )\s*/i
const TICK_WORDS = /\s*的?(?:[那这]一?[行条项个]|勾选框|复选框|选项)?$/

function readTick(said) {
  // “勾选”不常说，听写爱写成同音的“购选”“够选”
  const word = /^(?:取消|去掉)?(\p{Script=Han}{2})/u.exec(said)?.[1]
  const s = word && soundsLike(word, '勾选') ? said.replace(word, '勾选') : said
  const names = TICK_FIRST.filter((verb) => s.startsWith(verb)).map((verb) => [s.slice(verb.length).trim(), 'on'])
  for (const [re, value] of TICK) { const m = re.exec(s); if (m) names.push([m[1], value]) }
  return names.flatMap(([rest, value]) => {
    const lists = cuts(rest)
    return lists?.length ? [{ as: 'tick', value, lists, exact: /^\w/.test(s), rest }] : []
  })
}

/** “A、B和C”的所有断法。“和”也可能是名字里的字（李和平），每一处都试断和不断。 */
function cuts(text) {
  const bits = text.split(new RegExp(`(${AND.source})`, 'i'))
  const joints = (bits.length - 1) / 2
  if (joints > 6) return null
  const out = []
  for (let mask = 0; mask < 1 << joints; mask++) {
    const list = [bits[0]]
    for (let i = 0; i < joints; i++) {
      if (mask & (1 << i)) list.push(bits[i * 2 + 2])
      else list[list.length - 1] += bits[i * 2 + 1] + bits[i * 2 + 2]
    }
    if (list.every((n) => n.trim())) out.push(list.map((n) => n.trim()))
  }
  return out
}

// 设成

const SETS = ['切换到', '切换成', '切换为', '切到', '切成', '切为', '设置为', '设置成', '设置到', '设为', '设成', '设到', '改成', '改为', '改到',
  '选成', '选为', '选择为', '换成', '换为', '换到', '调成', '调到', '调为', '填成', '填为', '填写为', '写成', '写为']
const SET_EN = /^(?:set|change|switch)\s+(.+?)\s+to\s+(.+)$/i
const FIELD = /\s*的?(?:这个|那个)?(?:下拉框|下拉菜单|下拉列表|输入框|文本框|开关|滑块|勾选框|复选框|框|field|box|menu)$/i

function readSet(s) {
  const out = []
  const add = (name, value) => {
    const names = callings(name, FIELD).filter((n) => flatten(n, true).s.length >= 2)
    const v = value.replace(/^[\s:]+/, '').trim()
    if (names.length && v) out.push({ as: 'set', names, value: v, rest: `${name} ${v}` })
  }
  const body = s.replace(/^(?:把|将)\s*/, '')
  for (let i = 1; i < body.length; i++) for (const verb of SETS) if (body.startsWith(verb, i)) add(body.slice(0, i), body.slice(i + verb.length))
  const m = SET_EN.exec(s)
  if (m) add(m[1], m[2])
  return out
}

// 先说名字

/**
 * 先说名字、停一下再说怎么办：“李四，勾上”“冯洋，金额改成一百二”。后半段单独不成一件事，只能是在说前面那个。
 * “小王，把门关上”的后半段自己就是一件事，前面是在叫人，不在这里。
 */
const TOPIC_TICK = /^([^,。;!]+),\s*(?:全都|都|也|全)?(?:(勾选上?|勾上|勾起来|打[上个]?勾)|取消(?:勾选|打勾))(?:吧|一下)?$/
const TOPIC_PRESS = /^([^,。;!]+),\s*[点按]一下吧?$/
const TOPIC_SET = new RegExp(`^([^,。;!]+),\\s*([^,。;!]{0,8}?(?:${SETS.join('|')})(?:[^,。;!]|,(?=\\d{3}))+)$`)

function readTopicFirst(said) {
  const s = said.replace(HEADS[0], '')
  let m
  if ((m = TOPIC_TICK.exec(s))) {
    const lists = cuts(m[1].trim())
    return lists?.length ? [{ as: 'tick', value: m[2] ? 'on' : 'off', lists, exact: false, rest: m[1] }] : []
  }
  if ((m = TOPIC_PRESS.exec(s))) return [{ as: 'click', names: callings(m[1], BUTTON), rest: m[1] }]
  // “冯洋，金额改成……”中间少一个“的”；“状态筛选，切到……”不少
  if ((m = TOPIC_SET.exec(s))) return [...readSet(m[1] + m[2]), ...readSet(`${m[1]}的${m[2]}`)]
  return []
}

// ───────────────────────── 看界面 ─────────────────────────

/** 对上了好几个：不许猜。 */
const MANY = Symbol('many')

/**
 * @param {Reading[]|null} readings
 * @param {Object|null} view   换好固定编号的观察包。没有的时候只认不需要目标的
 * @returns {Object[]|null}    要做的动作
 */
export function resolveShortCommand(readings, view) {
  if (!readings) return null
  const screen = view ? screenOf(view) : null
  const found = new Map()
  for (const reading of readings) {
    const got = RESOLVE[reading.as](reading, screen)
    if (got === MANY) return null
    if (got) found.set(JSON.stringify(got), got)
  }
  return found.size === 1 ? [...found.values()][0] : null
}

const RESOLVE = {
  fixed({ actions, phrase }, screen) {
    // 界面上正好有个按钮叫“全选”“复制”：说的是哪个，本机分不清
    if (screen && find([...screen.press, ...screen.ticks], [phrase], SAME) !== null) return MANY
    return structuredClone(actions) // 现成的动作是共用的，给出去的要能随便改
  },

  click({ names }, screen) {
    if (!screen) return null
    const hit = findBy(screen.press, names, [SAME, SOUND])
    if (!hit || hit === MANY) return hit
    return [{ kind: 'click', target: { element: hit.id }, args: {} }]
  },

  tick({ lists, value, exact }, screen) {
    if (!screen) return null
    const levels = exact ? [SAME] : [SAME, LOOSE, TICK_HAS, SOUND, TICK_SOUND]
    const cache = new Map()
    const one = (raw) => {
      if (!cache.has(raw)) cache.set(raw, findBy(screen.ticks, callings(raw, TICK_WORDS), levels))
      return cache.get(raw)
    }
    const whole = []
    for (const list of lists) {
      const hits = list.map(one)
      if (hits.includes(null)) continue
      if (hits.includes(MANY)) return MANY
      if (new Set(hits).size === hits.length) whole.push(hits)
    }
    if (whole.length !== 1) return whole.length ? MANY : null
    return whole[0].map((el) => ({ kind: 'set_value', target: { element: el.id }, args: { value } }))
  },

  /** 只有勾选框、开关能照着做；说的是别的框，填什么、怎么填交给模型。 */
  set({ names, value }, screen) {
    if (!screen) return null
    const hit = findBy(screen.fields, names, [SAME, LOOSE, FIELD_HAS, SOUND, FIELD_SOUND])
    if (!hit || hit === MANY) return hit
    if (!TICKS.has(hit.role)) return MANY
    const said = value.replace(/^["“”'‘’「『](.+)["“”'‘’」』]$/, '$1').trim()
    const to = ON.test(said) ? 'on' : OFF.test(said) ? 'off' : null
    return to && [{ kind: 'set_value', target: { element: hit.id }, args: { value: to } }]
  },
}

const ON = /^(?:开|打开|开启|开着|启用|勾选|勾上|选中|是|on|yes|true)$/i
const OFF = /^(?:关|关闭|关掉|关上|停用|禁用|不勾选?|不选|否|off|false)$/i

/** 一份观察包只整理一次：说完一句话要问好几遍。 */
const screens = new WeakMap()

function screenOf(view) {
  let screen = screens.get(view)
  if (screen) return screen
  screen = { press: [], ticks: [], fields: [] }
  for (const el of view.elements ?? []) {
    const press = isPressable(el) && !TEXTS.has(el.role) // “点搜索”说的是按钮；搜索框声明了“确认”，也算能按，但不是要按它
    const ticks = TICKS.has(el.role)
    const fields = isSettable(el.role)
    if (!press && !ticks && !fields) continue
    const label = el.label || callingOf(view, el) // 列表里的勾选框、输入框多半自己没有标题，按旁边的字叫它
    const item = { el, titles: label ? titlesOf(label) : [] }
    if (!item.titles.length) continue
    if (press && (el.label || !ticks)) screen.press.push(item) // “点赵桂英”不一定是要勾上她
    if (ticks) screen.ticks.push(item)
    if (fields) screen.fields.push(item)
  }
  screens.set(view, screen)
  return screen
}

// ───────────────────────── 比名字 ─────────────────────────

/** 不念出来的字符：空格、引号、括号、冒号一类标点、箭头。 */
const SILENT = /[\s"“”'‘’「」『』《》〈〉【】[\]{}():,、。;!?·…•▾▼▲▸▶►◀◂›»‹«→←↗⌄]/u

/** 标题里附带的东西：快捷键（“保存(S)”“保存 ⌘S”）、个数（“批量通过（2）”）、省略号、翻页箭头。 */
const HINTS = [/\s*\(&?[a-z0-9]\)/i, /\s*\(?(?:[⌘⌃⌥⇧]\s*)+\S{1,3}\)?$/u, /\s*\(?(?:ctrl|cmd|command|control|alt|option|shift)(?:\s*\+\s*\w+)+\)?$/i, /\s*\(\d{1,4}\+?\)$/]
const EDGES = /^[\s<]+|(?:[\s>]|\.{2,})+$/g

/** 去掉不念的字符，记住每个字原来在哪：同音对上之后要拿回界面上的写法，还要看它旁边是什么字。 */
function flatten(text, dropDe = false) {
  const raw = String(text ?? '').normalize('NFKC').replace(EDGES, '')
  let s = ''
  const at = []
  for (let i = 0; i < raw.length; i++) {
    if (SILENT.test(raw[i]) || (dropDe && raw[i] === '的')) continue
    s += raw[i].toLowerCase()
    at.push(i)
  }
  return { raw, s, at }
}

/** 一个标题的几种念法：原样、去掉附带的东西。 */
function titlesOf(label) {
  const raw = label.normalize('NFKC')
  const short = HINTS.reduce((t, re) => t.replace(re, ''), raw)
  return [...new Set([raw, short])].map((t) => ({ full: flatten(t), loose: flatten(t, true) })).filter((t) => t.full.s)
}

const HAN = /\p{Script=Han}/u
const HAN_ONLY = /^\p{Script=Han}+$/u
const isWordy = (a, b) => Boolean(a && b) && ((/[\d.]/.test(a) && /[\d.]/.test(b)) || (/[a-z]/i.test(a) && /[a-z]/i.test(b)))

/** 标题里从 i 开始有这个名字，算不算数。数字和英文单词不能从中间截开。 */
function splitsWord(title, i, n) {
  const [from, to] = [title.at[i], title.at[i + n - 1]]
  return isWordy(title.raw[from - 1], title.raw[from]) || isWordy(title.raw[to], title.raw[to + 1])
}

/** 名字后面剩下的字。 */
const after = (title, i, n) => title.raw.slice(title.at[i + n - 1] + 1)

/**
 * 勾选框的标题里多半是人名、文件名。两三个字的名字后面紧跟着别的汉字，多半是另一个人（“张伟”和“选择 张伟明”）。
 * 说“第一个”“全部”的不能按字面在标题里找。
 */
const POINTING = /^(?:第.+|[前后].+|全部|所有.*|其[他它余].*|剩下.*|[这那].*|[他她它]们?|上面.*|下面.*|每.*|除.*)$/
const fitsTick = (title, i, name) => {
  const next = after(title, i, name.length)[0]
  return !POINTING.test(name) && !(name.length <= 3 && HAN_ONLY.test(name) && next && HAN.test(next) && next !== '的')
}

/** “状态”说的是“状态筛选”，算；“赵桂英”说的不是“赵桂英 的备注”，后面还有“的”，它只是修饰。 */
const fitsField = (title, i, name) => !POINTING.test(name) && !after(title, i, name.length).includes('的')

/** 同音至少要两个汉字：一个字的同音字太多（“是”“事”）。 */
const canSound = (name) => /\p{Script=Han}.*\p{Script=Han}/u.test(name)
const seek = (title, name, i, fits) => (name.length >= 2 && i >= 0 && !splitsWord(title, i, name.length) && fits(title, i, name) ? i : -1)

/** 几种比法，给出名字在标题里从第几个字开始，-1 是没对上。SAME 连“的”也要一样，别的不管“的”。 */
const SAME = (t, n) => (t.full.s === n.full ? 0 : -1)
const LOOSE = (t, n) => (t.loose.s === n.loose ? 0 : -1)
const SOUND = (t, n) => (canSound(n.loose) && soundsLike(t.loose.s, n.loose) ? 0 : -1)
const has = (fits) => (t, n) => seek(t.loose, n.loose, t.loose.s.indexOf(n.loose), fits)
const hasSound = (fits) => (t, n) => (canSound(n.loose) ? seek(t.loose, n.loose, findSound(t.loose.s, n.loose), fits) : -1)
const [TICK_HAS, TICK_SOUND, FIELD_HAS, FIELD_SOUND] = [has(fitsTick), hasSound(fitsTick), has(fitsField), hasSound(fitsField)]

/** 一级一级找，前一级有就不看后一级。 */
function findBy(items, names, levels) {
  for (const level of levels) {
    const hit = find(items, names, level)
    if (hit) return hit
  }
  return null
}

/** 按一种比法找：一个都没有是 null，不止一个是 MANY。 */
function find(items, names, level) {
  const wants = names.map((raw) => ({ full: flatten(raw).s, loose: flatten(raw, true).s })).filter((n) => n.full)
  let hit = null
  for (const item of items) {
    for (const title of item.titles) {
      if (!wants.some((n) => level(title, n) >= 0)) continue
      if (hit && hit !== item.el) return MANY
      hit = item.el
    }
  }
  return hit
}
