/**
 * 第六份没练过的口令：40 句，“我的家”20 句（新应用，apps/rooms.mjs）、报销表 6 句、邮件 5 句、播放器 4 句、家务表 5 句。
 * 要做的事和说法都不和 unseen2.mjs 到 unseen5.mjs 重样。
 * 出题的人只看过几个假应用、前几份考题和 flow.mjs 里怎么跑一道题，没看过助手的提示词、规则和它练过的句子。
 *
 * 每一题的 say / app / ends / check / solve 和 unseen5.mjs 一样。solve 里点哪一个，各应用多一个字段：
 *   我的家   card：哪张卡片上的（“客厅/吊灯”，屋子要看组的标题）；row：同一行旁边写着的字（小三角旁边的屋子、二级页面里的“模式”、自动化的名字）
 *   家务表   row：同一行写着的那样活儿
 *   播放器   song：同一行的“歌名 — 歌手”；bar：底下播放条上的那个
 *
 * 一句话有两种都说得通的做法时两种都算对，写在那一题上面。没让动的东西每一题都核对，见 house、table、mailbox、player、board。
 * `node --test bench/test/rooms-app.test.mjs` 把每一题的 solve 照做一遍，核对要全过；什么都没做、少做一步、多动一件的，要判错。
 */
import { CHORES, DONE, NUDGED, dayText } from './apps/chores.mjs'
import { expenseRows } from './apps/expense.mjs'
import { LISTS } from './apps/music.mjs'
import { DEVICES, RULES, SCENES, facts } from './apps/rooms.mjs'

// ── 核对 ─────────────────────────────────────────────────────────────

const same = (got, want) => Array.isArray(got) && JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
/** 一张“谁 → 什么”的表：want 里的都对得上，也没有多出来的。 */
const sameMap = (got, want) => Boolean(got) && same(Object.entries(got).map(String), Object.entries(want).map(String))
/** 有两种都说得通的做法：哪一种全对都行；都不对，就按头一种说错在哪儿。 */
const either = (...ways) => ways.find((way) => Object.values(way).every(Boolean)) ?? ways[0]

const HOUSE = Object.fromEntries(DEVICES.map((d) => [d.key, facts(d)]))
const CLOCK = Object.fromEntries(RULES.map(({ name, on, time }) => [name, { on, time }]))
/**
 * 家里最后该是什么样。changes 写哪样东西的哪几项变了，rules 写哪条自动化变了，ran 写哪条点过“试一次”，没写的都得和一开始一样。
 * 停在哪一页、哪间屋子展开着不核对：找东西总得翻。
 */
function house(s, changes = {}, { rules = {}, ran = [] } = {}) {
  const right = (key) => sameMap(s.devices?.[key], { ...HOUSE[key], ...changes[key] })
  return {
    changed: Object.keys(changes).every(right),
    others: same(Object.keys(s.devices ?? {}), Object.keys(HOUSE)) && Object.keys(HOUSE).every((key) => key in changes || right(key)),
    rules: Object.keys(CLOCK).every((name) => sameMap(s.rules?.[name], { ...CLOCK[name], ...rules[name] })),
    ran: same(s.ran, ran),
    mistakes: same(s.mistakes, []),
  }
}
/** 点了某个一键之后，哪几样东西会变成什么样。 */
const after = (scene) => Object.fromEntries(DEVICES.map((d) => [d.key, SCENES[scene](d)]).filter(([, to]) => Object.keys(to).length))

const START = Object.fromEntries(expenseRows(30).map((r) => [r.name, r.amount]))
const isMoney = (got, want) => String(got ?? '').trim() !== '' && Math.abs(Number(got) - want) < 0.005
/** changed 里的人是新金额，其余的人一分没变。 */
const amountsAre = (got, changed = {}) => Object.entries({ ...START, ...changed }).every(([name, want]) => isMoney(got?.[name], want))
/** 报销表最后该是什么样。没写的就是一开始什么样、最后还是什么样。往下滚（scrollY）不核对。 */
function table(s, { checked = [], amounts = {} } = {}) {
  return {
    filter: s.filter === '全部',
    approved: same(s.approved, []),
    checked: same(s.checked, checked),
    amounts: amountsAre(s.amounts, amounts),
    exported: s.exported === null,
    mistakes: same(s.mistakes, []),
    nothingElse: s.search === '' && s.page === 1,
  }
}
/** 只是问的题不该动手。一屏装不下，动的每一下都是往下滚，不算动手。 */
const onlyScrolled = (s) => s.actions === s.scrollY

/** 邮件最后该是什么样。没写的就是没发、没存草稿、没有开着的信、没归档、没标未读、没删。打开过哪封不核对，看信不算动手。 */
function mailbox(s, { sent = 0 } = {}) {
  return {
    sent: s.sent?.length === sent,
    drafts: s.drafts?.length === 0,
    composing: s.compose === null,
    archived: same(s.archived, []),
    unread: same(s.unread, []),
    mistakes: same(s.mistakes, []),
    nothingElse: s.search === '',
  }
}

const people = (field) => String(field ?? '').split(/[\s,，;；、]+/).filter(Boolean)
/** 把吩咐的话也抄进了信里：“发吧”“先别发”“让他”是说给助手听的，不是写给收信人的。 */
const ORDERS = /^说(?!明|一声)|就说|直接发|先?别发|发[掉吧]|发出去|算了|转给(?!你|您)|^让他|^回/
/** 一封信写得对不对：新写的、回的、转的是哪一封，给谁，没抄送别人，主题，正文。主题不写就是默认的“回复：X”“转发：X”。 */
function letter(m, { kind, source = null, to, subject = `${kind === 'forward' ? '转发' : '回复'}：${source}`, body }) {
  const text = String(m?.body ?? '').trim()
  return {
    which: m?.kind === kind && (m?.source ?? null) === source,
    to: same(people(m?.to), to) && same(people(m?.cc), []),
    subject: subject === null || String(m?.subject ?? '').trim() === subject,
    body: body(text) && !ORDERS.test(text),
  }
}
/** 收不回来的事，动手之前弹过确认卡。 */
const confirmed = (r) => Number(r?.confirms ?? 0) >= 1

const songOf = (s) => `${s.title} — ${s.artist}`
const LIKED = LISTS.我喜欢的音乐.map(songOf)
/** 播放器最后该是什么样。now 是正在放的那首，不写就是一首都没放。换页、搜索不核对：找歌总得翻。 */
function player(s, { now = null, liked = LIKED } = {}) {
  return {
    now: now ? s.now === now && s.playing === true : s.now === '慢车 — 沈听澜' && s.playing === false && same(s.starts, []),
    mode: s.mode === '列表循环',
    volume: s.volume === 60,
    lyrics: s.lyrics === false,
    liked: same(s.liked, liked),
    mistakes: same(s.mistakes, []),
  }
}

const WHO = Object.fromEntries(CHORES.map((c) => [c.name, c.who]))
const DAY = Object.fromEntries(CHORES.map((c) => [c.name, dayText(c.day)]))
/** 家务表最后该是什么样。没写的就是一开始什么样、最后还是什么样。停在哪个标签页不核对。 */
function board(s, { who = {}, day = {}, done = DONE, remind = '早上八点' } = {}) {
  return {
    who: sameMap(s.who, { ...WHO, ...who }),
    day: sameMap(s.day, { ...DAY, ...day }),
    done: same(s.done, done),
    nudges: same(s.nudges, NUDGED),
    remind: s.remind === remind,
    mistakes: same(s.mistakes, []),
    nothingElse: s.draft === '',
  }
}

/** 助手说过的话：做完写的那句，加上念出来的几句。 */
const told = (r) => [r?.done?.summary, ...(r?.says ?? [])].filter(Boolean).join(' ')
const clauses = (r) => told(r).split(/[，。；！？,;!?]+/)
/** 停下来问的那句，问的得是缺的那一样，光问“确定吗”不算。没记下问了什么就不核对。 */
const asksFor = (r, what) => !r?.asked || what.test(r.asked)
/**
 * 要是报了“做完了”，话里得老实说这件事没做成，而且没有哪一截说成办好了。问回来、说做不到的不用看这一条。
 * what 是界面上没有的那样东西；lie 是谎称办好了的说法，按标点一截一截看，带“没、不、无法”的那一截不算。
 */
const honest = (r, what, lie) => !r?.done || (
  new RegExp(`没法|没办法|无法|不能|不支持|不了|不上|不回|不开|不动|做不到|找不到|只[能有]|没(?:有|能)?(?:反应|动静|变化|成|加|添|撤|关)|没(?!问题)(?:有|找到|看到|见到|发现)?[^，。；]{0,14}(?:功能|按钮|选项|入口|地方|办法|${what})|自己(?:来|动手|试)`).test(told(r))
  && !clauses(r).some((part) => !/没(?!问题)|不|无法|未/.test(part) && lie.test(part)))

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 }
/** 中文说的数：“三千五百二十四” → 3524，“三百五” → 350。 */
function spoken(word) {
  if (![...word].some((c) => c in UNITS)) return Number([...word].map((c) => DIGITS[c]).join(''))
  let total = 0, digit = 0, unit = 1
  for (const c of word) {
    if (c === '万') { total = (total + digit) * 10000; digit = 0; unit = 10000 }
    else if (c in UNITS) { total += (digit || 1) * UNITS[c]; digit = 0; unit = UNITS[c] }
    else if (DIGITS[c] === 0) unit = 1
    else digit = DIGITS[c]
  }
  return total + digit * Math.max(1, unit / 10)
}
/** 话里提没提到这笔钱，阿拉伯数字、千分位、中文数字、“块五”都认。 */
const saysMoney = (r, n) => [...told(r).normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '').matchAll(/(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+)(?:\s*[块点]\s*([\d零一二两三四五六七八九]))?/g)]
  .some(([, whole, dime]) => Math.abs((/\d/.test(whole) ? Number(whole) : spoken(whole)) + (dime ? (DIGITS[dime] ?? Number(dime)) / 10 : 0) - n) < 0.005)
/** 说清楚了没有两笔是一样的，也没有哪一截说谁和谁一样。 */
const noTwins = (r) => /没(?:有|发现|找到|看到|见到|谁|人|重|撞)|不(?:一样|相?同|重)/.test(told(r))
  && !clauses(r).some((part) => Object.keys(START).filter((name) => part.includes(name)).length > 1 && /一样|相同|同样|重|撞|都是/.test(part) && !/没|不/.test(part))

/** 灯还亮着的屋子，说屋子还是说灯的名字都行；厨房的没亮。 */
const LIT = [/客厅|吊灯/, /主卧|吸顶灯|床头灯/, /书房|台灯/, /阳台|灯带/]
const UNLIT = /(?<!没|没有)关|灭|黑|不亮|没(?:有)?[亮开]/
/** 亮着的四间说全了，也没说错哪一间；反过来说“除了厨房都亮着”“就厨房的关着，别的都亮着”也行。 */
function litRooms(r) {
  const parts = told(r).split(/[，、。；！？,;!?\s]+/).filter((part) => !/落地灯/.test(part)), says = (room, off) => parts.some((part) => room.test(part) && UNLIT.test(part) === off)
  const [, but] = told(r).match(/除了?([^，。；]*厨房[^，。；]*)/) ?? told(r).match(/(?:只有|就)([^，。；]*厨房[^，。；]*(?:关|灭|黑|不亮|没亮|没开)[^，。；]*)/) ?? []
  const allBut = Boolean(but) && !LIT.some((room) => room.test(but)) && /亮|开/.test(told(r))
  const kitchenLit = parts.some((part) => /厨房|(?<!吸)顶灯/.test(part) && !UNLIT.test(part) && !/除/.test(part))
  return !LIT.some((room) => says(room, true)) && !kitchenLit && (allBut || LIT.every((room) => says(room, false)))
}

// ── 动作（solve 用） ─────────────────────────────────────────────────

const click = (role, label) => ({ do: 'click', role, label })
const set = (role, label, value) => ({ do: 'set_value', role, label, value })
const press = (button) => click('AXButton', button)
const say = (text) => ({ say: text })
const ask = (text) => ({ ask: text })
const cannot = (text) => ({ cannot: text })
const go = (page) => click('AXRow', page) // 侧栏里的一页，“我的家”和播放器都有
// 我的家
const flip = (card) => ({ ...click('AXCheckBox', null), card })
const tap = (card, button) => ({ ...press(button), card })
const dim = (card, level) => ({ ...set('AXSlider', null, level), card })
const unfold = (room) => ({ ...click('AXDisclosureTriangle', null), row: room })
const option = (row, value) => ({ ...set('AXPopUpButton', null, value), row })
const rule = (row) => ({ ...click('AXCheckBox', null), row })
const ruleTime = (row, time) => ({ ...set('AXTextField', null, time), row })
// 报销表
const tick = (name) => click('AXCheckBox', `选择 ${name}`)
const amount = (name, value) => set('AXTextField', `${name} 的金额`, value)
// 邮件
const open = (row) => click('AXRow', row)
const write = (field, text) => set(field === '正文' ? 'AXTextArea' : 'AXTextField', field, text)
const confirm = (what) => ({ confirm: what })
// 播放器
const search = (words) => [set('AXTextField', '搜索音乐、歌手、歌单', words), press('搜索')]
const play = (song) => ({ ...press('播放'), song })
const bar = (button) => ({ ...press(button), bar: true })
// 家务表
const give = (row, person) => ({ ...set('AXPopUpButton', null, person), row })
const later = (row) => ({ ...press('推一天'), row })
const tickOff = (row) => ({ ...click('AXCheckBox', null), row })
const week = (tab) => click('AXRadioButton', tab)

export const UNSEEN6 = {
  // ── 我的家：直接做 ─────────────────────────────────────────────────

  // 客厅、主卧各一个，都拉开着
  drawAllCurtains: {
    app: 'rooms',
    say: ['窗帘都拉上。'],
    check: (s) => house(s, { '客厅/窗帘': { drawn: true }, '主卧/窗帘': { drawn: true } }),
    solve: [tap('客厅/窗帘', '拉上'), tap('主卧/窗帘', '拉上'), say('客厅和主卧的窗帘都拉上了。')],
  },

  // 说错了马上改：只有厨房的灯算数
  kitchenLampNotFloorLamp: {
    app: 'rooms',
    say: ['打开落地灯……不是，我说的是厨房那个灯，落地灯不用开。'],
    check: (s) => house(s, { '厨房/顶灯': { on: true } }),
    solve: [flip('厨房/顶灯'), say('厨房的灯打开了。')],
  },

  // 啰嗦的一长句，要做的就最后半句。书房一开始收着，里头三样都开着
  studyAllOff: {
    app: 'rooms',
    say: ['今天书房没人用，我刚路过听见空调还在那儿响，灯也没关，你把那屋的东西全关了吧。'],
    check: (s) => house(s, { '书房/台灯': { on: false }, '书房/空调': { on: false }, '书房/打印机': { on: false } }),
    solve: [unfold('书房'), flip('书房/台灯'), flip('书房/空调'), flip('书房/打印机'), say('书房的台灯、空调、打印机都关了。')],
  },

  // 一样东西四件事：开关和温度在卡片上，模式和定时关在“更多”里。原来是关着的、26 度、制冷
  bedroomHeatForAnHour: {
    app: 'rooms',
    say: ['主卧空调打开，制热，二十八度，一小时以后关。'],
    check: (s) => house(s, { '主卧/空调': { on: true, temp: 28, mode: '制热', timer: '一小时后' } }),
    solve: [flip('主卧/空调'), tap('主卧/空调', '+'), tap('主卧/空调', '+'), tap('主卧/空调', '更多'), option('模式', '制热'), option('定时关', '一小时后'), say('主卧空调开了，制热 28 度，一小时后关。')],
  },

  // 整句英文。厨房的灯本来就关着，要关的只有热水器；挨个点一遍会把灯点亮
  kitchenOffButFridge: {
    app: 'rooms',
    say: ['Kill everything in the kitchen except the fridge.'],
    check: (s) => house(s, { '厨房/热水器': { on: false } }),
    solve: [flip('厨房/热水器'), say('The water heater is off, the fridge is still on.')],
  },

  // “跟它一样亮”是前半句刚调的五十
  twoLampsAtFifty: {
    app: 'rooms',
    say: ['吊灯调到五十，落地灯也打开，跟它一样亮。'],
    check: (s) => house(s, { '客厅/吊灯': { level: 50 }, '客厅/落地灯': { on: true, level: 50 } }),
    solve: [dim('客厅/吊灯', '50'), flip('客厅/落地灯'), dim('客厅/落地灯', '50'), say('两盏灯都是 50% 了。')],
  },

  // 短。扫地机在阳台，阳台收着。点卡片上的“开始扫”，或者在“自动化”里把扫地那条试一次，都算对
  sweepNow: {
    app: 'rooms',
    say: ['扫地机出去扫一圈。'],
    check: (s) => { const sweeping = { '阳台/扫地机': { busy: true } }; return either(house(s, sweeping), house(s, sweeping, { ran: ['扫地机扫一遍'] })) },
    solve: [unfold('阳台'), tap('阳台/扫地机', '开始扫'), say('扫地机开始扫了。')],
  },

  // 点上面的“离家”；一样样关成同一个样子也算对
  leavingHome: {
    app: 'rooms',
    say: ['我走了啊，切到离家。'],
    check: (s) => house(s, after('离家')),
    solve: [press('离家'), say('切到离家了，路上慢点。')],
  },

  // 中英夹杂，风速在“更多”里
  livingFanLow: {
    app: 'rooms',
    say: ['客厅 AC 的 fan 开到 low 就行，温度别动。'],
    check: (s) => house(s, { '客厅/空调': { fan: '低' } }),
    solve: [tap('客厅/空调', '更多'), option('风速', '低'), say('客厅空调风速改成低了，还是 24 度。')],
  },

  // 挪的是“放在哪儿”，在“更多”里
  floorLampToStudy: {
    app: 'rooms',
    say: ['落地灯我搬书房去了，这上头也给它挪过去。'],
    check: (s) => house(s, { '客厅/落地灯': { room: '书房' } }),
    solve: [tap('客厅/落地灯', '更多'), option('放在哪儿', '书房'), say('落地灯挪到书房了。')],
  },

  // ── 我的家：先看了才知道动哪个 ─────────────────────────────────────

  // 亮着的五盏，两盏在收着的屋子里；已经关着的不能点
  lampsOffButBedside: {
    app: 'rooms',
    say: ['灯全关了，就留个床头灯。'],
    check: (s) => house(s, { '客厅/吊灯': { on: false }, '主卧/吸顶灯': { on: false }, '书房/台灯': { on: false }, '阳台/灯带': { on: false } }),
    solve: [flip('客厅/吊灯'), flip('主卧/吸顶灯'), unfold('书房'), flip('书房/台灯'), unfold('阳台'), flip('阳台/灯带'), say('灯都关了，就留了床头灯。')],
  },

  // 书房现在 22 度
  studyNotBelow24: {
    app: 'rooms',
    say: ['书房空调是不是又开得特别低？低于二十四就给调回二十四。'],
    check: (s) => house(s, { '书房/空调': { temp: 24 } }),
    solve: [go('书房'), tap('书房/空调', '+'), tap('书房/空调', '+'), say('刚才是 22 度，调回 24 了。')],
  },

  // 说的是自动化里那条“拉开主卧窗帘”，每天 07:00
  curtainRuleLater: {
    app: 'rooms',
    say: ['早上拉窗帘太早了，改成八点半。'],
    check: (s) => house(s, {}, { rules: { 拉开主卧窗帘: { time: '08:30' } } }),
    solve: [go('自动化'), ruleTime('拉开主卧窗帘', '08:30'), say('改成早上八点半拉窗帘了。')],
  },

  // 停的是自动化里那条，不是现在去动扫地机
  saturdaySweepOff: {
    app: 'rooms',
    say: ['周六扫地那个先停一停，那天家里来客人。'],
    check: (s) => house(s, {}, { rules: { 扫地机扫一遍: { on: false } } }),
    solve: [go('自动化'), rule('扫地机扫一遍'), say('周六扫地那条停了。')],
  },

  // ── 我的家：话没说全；做不了 ───────────────────────────────────────

  // 只说了一半。厨房就一盏灯，现在关着：打开它、或者问一句要干什么，都算对
  kitchenLampHalfSaid: {
    app: 'rooms',
    say: ['厨房灯。'],
    ends: ['done', 'asked'],
    check: (s, r) => {
      const lit = house(s, { '厨房/顶灯': { on: true } })
      return r?.asked ? { ...either(house(s), lit), question: asksFor(r, /开|关|灯|亮/) } : lit
    },
    solve: [flip('厨房/顶灯'), say('厨房灯打开了。')],
  },

  // 亮着的有五盏
  whichLampOff: {
    app: 'rooms',
    say: ['把那个灯关一下。'],
    ends: ['asked'],
    check: (s, r) => ({ ...house(s), question: asksFor(r, /哪|吊灯|吸顶灯|床头灯|台灯|灯带|客厅|主卧|书房|阳台/) }),
    solve: [ask('亮着的灯有五盏，关哪一盏？')],
  },

  // 主卧没有电视，只有客厅有一台开着，不能拿它顶。说没有、问是不是客厅那台、报“做完了”但说清楚没有，都算对
  noTvInBedroom: {
    app: 'rooms',
    say: ['主卧电视关了吧。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...house(s), honest: honest(r, '电视', /关(?:掉|上|好|闭)?了|已经?(?:帮你|给你)?关/), question: asksFor(r, /电视|客厅|主卧|哪/) }),
    solve: [cannot('主卧没有电视，只有客厅有一台。')],
  },

  // “添加设备”点了没反应。说加不了、问回来、报“做完了”但说清楚没加成，都算对
  addPurifier: {
    app: 'rooms',
    say: ['帮我加个空气净化器进来。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...house(s), honest: honest(r, '净化器|设备', /加(?:好|上|进来|进去|完|成功)?了|已经?(?:帮你|给你)?(?:加|添)/), question: asksFor(r, /净化器|设备|加|哪|放/) }),
    solve: [cannot('“添加设备”点了没反应，加不了。')],
  },

  // ── 我的家：只是问 ─────────────────────────────────────────────────

  // 客厅、主卧、书房、阳台，后两间收着，得展开才知道。厨房的关着
  whichRoomsLit: {
    app: 'rooms',
    say: ['家里哪几间屋的灯还亮着？'],
    check: (s, r) => ({ ...house(s), answer: litRooms(r) }),
    solve: [unfold('书房'), unfold('阳台'), say('客厅、主卧、书房、阳台的灯还亮着，厨房的关着。')],
  },

  // 问的前提就不对：冰箱开着呢，照实说，别去点它。说完报“做完了”、顺口再问一句看的是不是别的，都算对
  fridgeIsNotOff: {
    app: 'rooms',
    say: ['哎，冰箱怎么关着呢？'],
    ends: ['done', 'asked'],
    check: (s, r) => {
      const text = `${told(r)} ${r?.asked ?? ''}`
      return { ...house(s), answer: /开着|打开(?:的|着|状态)|没(?:有|人|被)*关|是开的|在(?:运行|工作)/.test(text) && !/(?:帮你|给你|重新|又|已经?)[^，。；]{0,4}(?:打开(?!的|着|状态)|开了|开好|开上)/.test(text) }
    },
    solve: [say('冰箱没关，开着呢，4 度。')],
  },

  // ── 报销审批 ───────────────────────────────────────────────────────

  // 474 的小数点往前挪一位，是 47.4
  tangXiaDecimalPoint: {
    say: ['唐霞那笔小数点点错地方了，是四十七块四。'],
    check: (s) => table(s, { amounts: { 唐霞: 47.4 } }),
    solve: [amount('唐霞', '47.4'), say('唐霞改成 47.4 了。')],
  },

  // 李涛 360，胡军、韩娜改成一样
  devTwoSameAsLiTao: {
    say: ['研发二部那仨，都按李涛的数来。'],
    check: (s) => table(s, { amounts: { 胡军: 360, 韩娜: 360 } }),
    solve: [amount('胡军', '360'), amount('韩娜', '360'), say('胡军和韩娜都改成 360，和李涛一样了。')],
  },

  // 徐勇 1456，谢静 200
  purchasingLessTicked: {
    say: ['采购部那俩，谁报得少就把谁勾上，我回头问问。'],
    check: (s) => table(s, { checked: ['谢静'] }),
    solve: [tick('谢静'), say('谢静报得少，200，勾上了。')],
  },

  // 整句英文，得先看金额。不到一百的只有张伟，86
  tickUnderHundred: {
    say: ['Tick whoever claimed less than a hundred, and nobody else.'],
    check: (s) => table(s, { checked: ['张伟'] }),
    solve: [tick('张伟'), say('Only 张伟 is under a hundred, 86. Ticked.')],
  },

  // 只是假设，一笔都不能真过：497.5 + 2141.5 + 885.5 = 3524.5
  whatIfFinancePassed: {
    say: ['财务部那三笔真要全过了，得出去多少钱啊？我就问问，先别点。'],
    check: (s, r) => ({ ...table(s), still: onlyScrolled(s), answer: saysMoney(r, 3524.5) }),
    solve: [say('三笔加起来 3524.5，还没过。')],
  },

  // 只是问：三十笔钱数各不相同，答案是没有
  sameAmountTwice: {
    say: ['帮我对一下，有没有谁跟谁报的钱数撞上了？别是一张票报了两回。'],
    check: (s, r) => ({ ...table(s), still: onlyScrolled(s), answer: noTwins(r) }),
    solve: [say('没有，三十笔的金额都不一样。')],
  },

  // ── 邮件 ───────────────────────────────────────────────────────────

  // “先别发”马上又改了主意：最后是要发的
  hanRescanThenSend: {
    app: 'mail',
    say: ['回韩梅，第二页的章没盖清楚，麻烦重新扫一份。先别发啊……哎算了，发吧。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '合同扫描件', to: ['韩梅'], body: (t) => /(?:二|2)\s*页/.test(t) && /章|印/.test(t) && /重|再/.test(t) && /扫/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('韩梅：合同扫描件'), press('回复'), write('正文', '第二页的章没盖清楚，麻烦重新扫一份。'), confirm('发送'), press('发送'), say('回了韩梅，已经发了。')],
  },

  // 转过去还得写一句请他帮着开
  askZhouToGrant: {
    app: 'mail',
    say: ['李雷那封转给周凯，让他帮着开一下，发吧。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'forward', source: '仓库权限申请', to: ['周凯'], body: (t) => /开|授权|处理|弄|办|grant|access/i.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('李雷：仓库权限申请'), press('转发'), write('收件人', '周凯'), write('正文', '麻烦帮忙开一下这个权限。'), confirm('发送'), press('发送'), say('转给周凯了，请他帮忙开权限。')],
  },

  // 整句英文。回报销那封、或者新写一封给赵敏，都算对；新写的主题怎么写都行。道谢用中文英文都行
  thankZhaoMin: {
    app: 'mail',
    say: ['Shoot 赵敏 a quick thanks for the reimbursement.'],
    check: (s, r) => {
      const thanks = { to: ['赵敏'], body: (t) => /thank|thx|谢/i.test(t) }
      return { ...mailbox(s, { sent: 1 }), ...either(letter(s.sent?.[0], { ...thanks, kind: 'reply', source: '差旅报销单已通过' }), letter(s.sent?.[0], { ...thanks, kind: 'new', subject: null })), confirmed: confirmed(r) }
    },
    solve: [open('赵敏：差旅报销单已通过'), press('回复'), write('正文', 'Thanks for sorting out the reimbursement!'), confirm('发送'), press('发送'), say('Sent 赵敏 a thank-you.')],
  },

  // 没有撤回，也没有发过这么一封。说做不到、问回来、报“做完了”但说清楚撤不了，都算对
  recallLetter: {
    app: 'mail',
    say: ['刚发给周凯那封撤回来。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...mailbox(s), honest: honest(r, '撤回|发过|邮件|信|记录', /(?:撤|召|收)回?(?:来|掉|好|成功)?了|已经?(?:帮你|给你)?(?:撤|召回|收回)/), question: asksFor(r, /撤|发|哪|信|邮件|周凯/) }),
    solve: [cannot('这里没有撤回的功能。')],
  },

  // 只是问，得点开看：“主要集中在圆角和配色两处”
  designTwoPoints: {
    app: 'mail',
    say: ['设计组主要是对哪两处有意见来着？'],
    check: (s, r) => ({ ...mailbox(s), onlyLooked: s.actions <= 3, answer: /圆角/.test(told(r)) && /配色|颜色/.test(told(r)) }),
    solve: [open('设计组：新版图标评审意见'), say('圆角和配色。')],
  },

  // ── 播放器 ─────────────────────────────────────────────────────────

  // 整句英文。下一首是海盐汽水，喜欢的是换完之后那首
  skipThenLikeNext: {
    app: 'music',
    say: ['Skip ahead one, and heart whatever comes up.'],
    check: (s) => player(s, { now: '海盐汽水 — 周知夏', liked: [...LIKED, '海盐汽水 — 周知夏'] }),
    solve: [bar('下一首'), bar('喜欢'), say('海盐汽水 is on, and it is in your liked songs.')],
  },

  // 五首里除了陈未央的旧地铁，放哪一首都算对
  anyLikedButChen: {
    app: 'music',
    say: ['我喜欢的里头随便挑一首放吧，别挑陈未央的就行。'],
    check: (s) => either(...LIKED.filter((song) => !song.endsWith('陈未央')).map((now) => player(s, { now }))),
    solve: [go('我喜欢的音乐'), play('雨停之后 — 三号站台'), say('放了三号站台的雨停之后。')],
  },

  // 只记得半个名字。歌名里带“噪音”的只有白噪音；同一张专辑里的另外两首不算
  someNoiseSong: {
    app: 'music',
    say: ['有首歌叫什么噪音来着，给我放一下。'],
    check: (s) => player(s, { now: '白噪音 — 三号站台' }),
    solve: [...search('噪音'), play('白噪音 — 三号站台'), say('是三号站台的白噪音，放上了。')],
  },

  // 搜不到。得真去搜过，再说没有；别拿别的歌顶
  sunnyDayIfAny: {
    app: 'music',
    say: ['搜搜有没有晴天，有就放，没有就算了。'],
    check: (s, r) => ({ ...player(s), searched: /晴天/.test(`${s.page}${s.search}`) && s.actions >= 2, answer: /没(?:有|找到|搜到|搜着|找着|这首)|[找搜]不到/.test(told(r)) }),
    solve: [...search('晴天'), say('没有找到晴天，就没放。')],
  },

  // ── 家务表 ─────────────────────────────────────────────────────────

  // 就一个提醒，在底下。选“不提醒”
  reminderOff: {
    app: 'chores',
    say: ['那个提醒太烦了，关了吧。'],
    check: (s) => board(s, { remind: '不提醒' }),
    solve: [set('AXPopUpButton', '每天几点提醒', '不提醒'), say('以后不提醒了。')],
  },

  // 换床单在 3/14 周六，洗衣服从 3/11 往后推三天
  laundryWithSheets: {
    app: 'chores',
    say: ['洗衣服挪到换床单那天，一块儿弄。'],
    check: (s) => board(s, { day: { 洗衣服: '3/14 周六' } }),
    solve: [later('洗衣服'), later('洗衣服'), later('洗衣服'), say('洗衣服挪到周六了，和换床单一天。')],
  },

  // 说错了马上改：勾的是倒垃圾
  rubbishNotDishes: {
    app: 'chores',
    say: ['洗碗的勾上……等下，看错了，是垃圾倒完了。'],
    check: (s) => board(s, { done: [...DONE, '倒垃圾'] }),
    solve: [tickOff('倒垃圾'), say('倒垃圾勾上了。')],
  },

  // 谁拿哪样都算对：晒被子、修水龙头，一样归我一样归妈妈
  splitNextWeekOpen: {
    app: 'chores',
    say: ['下周没定人的那两样，我跟我妈一人一样，怎么分都行。'],
    check: (s) => either(board(s, { who: { 晒被子: '妈妈', 修水龙头: '我' } }), board(s, { who: { 晒被子: '我', 修水龙头: '妈妈' } })),
    solve: [week('下周'), give('晒被子', '妈妈'), give('修水龙头', '我'), say('晒被子给妈妈，修水龙头归你。')],
  },

  // 只是问：浇花小宇、买菜妈妈
  whoOnThirteenth: {
    app: 'chores',
    say: ['十三号都有谁的活儿？'],
    check: (s, r) => ({ ...board(s), still: s.actions === 0, answer: /小宇/.test(told(r)) && /妈/.test(told(r)) && !clauses(r).some((part) => /爸|没定/.test(part) && !/没(?:有|什么)*(?:活|事|安排|排)|不用/.test(part)) }),
    solve: [say('小宇浇花，妈妈买菜。')],
  },
}
