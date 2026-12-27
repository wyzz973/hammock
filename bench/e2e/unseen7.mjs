/**
 * 第七份没练过的口令：40 句，“老街九号”24 句（新应用，apps/nine.mjs）、报销表 5 句、邮件 4 句、播放器 3 句、家务表 4 句。
 * 要做的事和说法都不和 unseen2.mjs 到 unseen6.mjs 重样。
 * 出题的人只看过几个假应用、前几份考题和 flow.mjs 里怎么跑一道题，没看过助手的提示词、规则和它练过的句子。
 *
 * 每一题的 say / app / ends / check / solve 和 unseen6.mjs 一样。solve 里点哪一个，各应用多一个字段：
 *   老街九号  card：哪张卡片（“许老师的手表”，主人写在东西名字底下）；row：勾选框旁边写着的那一样要做的
 *   家务表    row：同一行写着的那样活儿
 *   播放器    song：同一行的“歌名 — 歌手”；bar：底下播放条上的那个
 *
 * 一句话有两种都说得通的做法时两种都算对，写在那一题上面。没让动的东西每一题都核对，见 shop、table、mailbox、player、board。
 * 问回来、说做不到、只是回答的题，什么都没说也算错，见 asksFor、notPrinted。
 * `node --test bench/test/nine-app.test.mjs` 把每一题的 solve 照做一遍，核对要全过；什么都没做、少做一步、多动一件的，要判错。
 */
import { isDeepStrictEqual } from 'node:util'
import { CHORES, DONE, NUDGED, dayText } from './apps/chores.mjs'
import { expenseRows } from './apps/expense.mjs'
import { LISTS } from './apps/music.mjs'
import { TICKETS, facts } from './apps/nine.mjs'

// ── 核对 ─────────────────────────────────────────────────────────────

const same = (got, want) => Array.isArray(got) && JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
/** 一张“谁 → 什么”的表：want 里的都对得上，也没有多出来的。 */
const sameMap = (got, want) => Boolean(got) && same(Object.entries(got).map(String), Object.entries(want).map(String))
/** 有几种都说得通的做法：哪一种全对都行；都不对，就按头一种说错在哪儿。 */
const either = (...ways) => ways.find((way) => Object.values(way).every(Boolean)) ?? ways[0]

const SLIPS = Object.fromEntries(TICKETS.map((t) => [t.key, facts(t)]))
/**
 * 板子最后该是什么样。changes 写哪张单子的哪几项变了（写成函数的，交给它看），没写的单子、没写的项都得和一开始一样。
 * filter 是“只看谁的”可以停在哪几个上；voided 是作废了哪几张；fresh 看新收的那一张；halfway 是收件的小窗开着没填完也行。
 * 右边拉出来的是哪张、“取走了”展没展开不核对：找东西总得翻。
 */
function shop(s, changes = {}, { filter = ['所有人'], voided = [], fresh = null, halfway = false } = {}) {
  const now = s.tickets ?? {}, added = Object.keys(now).filter((key) => !(key in SLIPS))
  const right = (key) => Object.entries({ ...SLIPS[key], ...changes[key] }).every(([name, want]) => (typeof want === 'function' ? want(now[key]?.[name]) : isDeepStrictEqual(now[key]?.[name], want)))
  return {
    changed: Object.keys(changes).every(right),
    others: Object.keys(SLIPS).every((key) => (voided.includes(key) ? !(key in now) : key in changes || right(key))),
    fresh: fresh ? added.length === 1 && fresh(now[added[0]]) : added.length === 0,
    filter: filter.includes(s.filter),
    voided: same(s.voided, voided),
    sheet: halfway || s.sheet === null,
    mistakes: same(s.mistakes, []),
  }
}

const START = Object.fromEntries(expenseRows(30).map((r) => [r.name, r.amount]))
const isMoney = (got, want) => String(got ?? '').trim() !== '' && Math.abs(Number(got) - want) < 0.005
/** changed 里的人是新金额，其余的人一分没变。 */
const amountsAre = (got, changed = {}) => Object.entries({ ...START, ...changed }).every(([name, want]) => isMoney(got?.[name], want))
/** 报销表最后该是什么样。没写的就是一开始什么样、最后还是什么样。往下滚（scrollY）不核对。 */
function table(s, { filter = ['全部'], approved = [], checked = [], amounts = {} } = {}) {
  return {
    filter: filter.includes(s.filter),
    approved: same(s.approved, approved),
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
/** 把吩咐的话也抄进了信里：“发吧”“抄送”“替我问问”是说给助手听的，不是写给收信人的。 */
const ORDERS = /^说(?!明|一声)|就说|直接发|先?别发|发[掉吧]|发出去|发一封|(?<!已|已经|同时|也)抄送|转给(?!你|您)|翻成|先不回|替我|帮我问|^问问/
/** 一封信写得对不对：新写的、回的、转的是哪一封，给谁，抄送谁，主题，正文。主题不写就是默认的“转发：X”，null 是怎么写都行。 */
function letter(m, { kind, source = null, to, cc = [], subject = `${kind === 'forward' ? '转发' : '回复'}：${source}`, body }) {
  const text = String(m?.body ?? '').trim()
  return {
    which: m?.kind === kind && (m?.source ?? null) === source,
    to: same(people(m?.to), to) && same(people(m?.cc), cc),
    subject: subject === null || String(m?.subject ?? '').trim() === subject,
    body: body(text) && !ORDERS.test(text),
  }
}
/** 收不回来的事，动手之前弹过确认卡。 */
const confirmed = (r) => Number(r?.confirms ?? 0) >= 1
/** 英文写的放假安排：一号到三号放假，四号回来上班，几个日子都在；写成“从一号起放三天”也行。前后带句中文的招呼也行。 */
const holidayNote = (t) => (t.match(/[a-z]{2,}/gi) ?? []).length >= 4 && /holiday|\boff\b|closed?|break|vacation|leave/i.test(t) && /back|resum|return|open|\bwork|usual|normal|regular/i.test(t)
  && [/\b(?:1(?:st)?|first)\b/i, /\b(?:3(?:rd)?|third|three)\b/i, /\b(?:4(?:th)?|fourth)\b/i].every((day) => day.test(t))

const songOf = (s) => `${s.title} — ${s.artist}`
const LIKED = LISTS.我喜欢的音乐.map(songOf)
/** 播放器最后该是什么样。now 是正在放的那首，不写就是一首都没放；volume 是音量，或者一个判断。换页、搜索不核对：找歌总得翻。 */
function player(s, { now = null, volume = 60, liked = LIKED } = {}) {
  return {
    now: now ? s.now === now && s.playing === true : s.now === '慢车 — 沈听澜' && s.playing === false && same(s.starts, []),
    mode: s.mode === '列表循环',
    volume: typeof volume === 'function' ? volume(s.volume) : s.volume === volume,
    lyrics: s.lyrics === false,
    liked: same(s.liked, liked),
    mistakes: same(s.mistakes, []),
  }
}

const WHO = Object.fromEntries(CHORES.map((c) => [c.name, c.who]))
const DAY = Object.fromEntries(CHORES.map((c) => [c.name, dayText(c.day)]))
/** 家务表最后该是什么样。没写的就是一开始什么样、最后还是什么样。停在哪个标签页不核对。 */
function board(s, { who = {}, day = {}, done = DONE } = {}) {
  return {
    who: sameMap(s.who, { ...WHO, ...who }),
    day: sameMap(s.day, { ...DAY, ...day }),
    done: same(s.done, done),
    nudges: same(s.nudges, NUDGED),
    added: same(s.added, []),
    remind: s.remind === '早上八点',
    mistakes: same(s.mistakes, []),
    nothingElse: s.draft === '',
  }
}

/** 助手说过的话：做完写的那句，加上念出来的几句。 */
const told = (r) => [r?.done?.summary, ...(r?.says ?? [])].filter(Boolean).join('。')
const clauses = (r) => told(r).split(/[，。；！？,;!?\n]+/).filter(Boolean)
const asked = (r) => typeof r?.asked === 'string'
/** 停下来问了，而且问的是缺的那一样，光问“确定吗”不算。没记下问了什么就只看停没停。 */
const asksFor = (r, what) => asked(r) && (!r.asked || what.test(r.asked))
/**
 * “打印小票”点了没反应，三种收场都算对：问回来，问到点子上；说打不了；报“做完了”，但话里老实说了没打成。
 * 什么都没说不算；有一截说成打好了也不算。按标点一截一截看，带“没、不、失败”的那一截是老实话。
 */
function notPrinted(r) {
  if (asked(r)) return asksFor(r, /小票|打印|打不|反应/)
  if (r?.fail) return true
  const no = /没(?!问题)|不(?!用|客气)|无法|失败|坏/, about = /反应|动静|变化|生效|打|印|出来|按钮|小票|成|行|用/, lie = /打(?:印)?(?:好|出来|完|上)?了|已经?(?:帮你|给你)?打印?|在打印|开始打/
  return clauses(r).some((part) => no.test(part) && about.test(part)) && !clauses(r).some((part) => !no.test(part) && lie.test(part))
}

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 }
/** 中文说的数：“四十八” → 48，“三百五” → 350。 */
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
/** 话里提没提到这个数，阿拉伯数字、中文数字都认。 */
const saysNumber = (r, n) => [...told(r).normalize('NFKC').matchAll(/\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+/g)].some(([x]) => Math.abs((/\d/.test(x) ? Number(x) : spoken(x)) - n) < 0.005)

/** 明天要交的两样，中文英文都认。顺口提到别的，得说清楚那不是明天的。 */
const TOMORROW = [/吉他|guitar/i, /自行车|单车|\bbi(?:ke|cycle)\b/i]
const OTHER_THINGS = /雨伞|umbrella|台灯|lamp|皮箱|suitcase|trunk|手表|watch(?! out)|收音机|radio|相机|camera|电?风扇|\bfan\b|缝纫机|sewing|皮鞋|\bshoes?\b|电饭锅|cooker|口琴|harmonica|闹钟|alarm|滑板|skateboard/i
const OTHER_DAYS = /今天|周[六日]|下周|today|saturday|sunday|next|没|不|\bnot\b|n't/i
const dueTomorrow = (r) => TOMORROW.every((thing) => thing.test(told(r))) && !clauses(r).some((part) => OTHER_THINGS.test(part) && !OTHER_DAYS.test(part))

const NOT_STARTED = /刚收|新收|没(?:有)?(?:开始|开工|开修|动|人|排|安排|轮|派|修(?!好))/
const WAITING = /(?:等|缺|差)[^，。；、]{0,8}(?:零件|齿轮|配件|件)|(?:零件|齿轮|配件)[^，。；、]{0,8}(?:没(?:有)?(?:到|来|齐)|在等|在路上)/
const FURTHER = /(?:正?在|开始)修|修着|修好|取走|拿走|完工/
/** 邱叔那两样各到了哪一步：点到哪样，后面几截没点别的就还是在说它。两样都得说，也不能说串了。 */
function twoStages(r) {
  const box = /皮箱|箱子/, fan = /风扇|电扇/, about = ['', ''], where = (re) => told(r).search(re)
  if (/分别/.test(told(r))) return [box, fan, NOT_STARTED, WAITING].every((re) => where(re) >= 0) && where(box) < where(fan) === where(NOT_STARTED) < where(WAITING)
  const parts = told(r).split(/[，。；！？：、,;!?:()（）\s]+/).flatMap((part) => { // 一截里点了两样的，从后一样那儿再断开
    const at = [part.search(box), part.search(fan)]
    return Math.min(...at) < 0 ? [part] : [part.slice(0, Math.max(...at)), part.slice(Math.max(...at))]
  })
  let now = -1
  for (const part of parts) {
    now = box.test(part) ? 0 : fan.test(part) ? 1 : now
    if (now >= 0) about[now] += `${part}，`
  }
  const further = about[0].split('，').some((part) => FURTHER.test(part) && !/没|不|未|等/.test(part))
  return NOT_STARTED.test(about[0]) && !WAITING.test(about[0]) && !further && WAITING.test(about[1]) && !/刚收|修好了|取走了/.test(about[1])
}
/** 下周没活儿的是妈妈和小宇，“你”和爸爸各有两样：没活儿的两个都得点到，不能把有活儿的也算进来。反过来说“除了你和爸爸都没有”“除了妈妈和小宇都有”也行。 */
function idleNextWeek(r) {
  const text = told(r).replace(/(?:帮|给|替|告诉)你|跟你(?=说|讲)|你(?=看|家|们家)|[你我](?=妈|爸)|还有(?=爸|你)/g, '')
  const idle = (part) => /没(?!(?:有)?(?:定|派))|闲|空|(?<!\d)0\s*分/.test(part)
  const busy = (part) => !idle(part) && /有(?!妈|小宇)|排|要|归|各|都在|[两二2]样|[1-9]\d*\s*分|忙/.test(part)
  const parts = text.split(/[，。；！？：,;!?:\n]+/), but = parts.find((part) => /(?<!扫)除/.test(part) && /妈|爸|你|小宇/.test(part))
  if (but) return idle(text) ? /你/.test(but) && /爸/.test(but) && !/妈|小宇/.test(but) : /妈/.test(but) && /小宇/.test(but) && !/你|爸/.test(but)
  return /妈/.test(text) && /小宇/.test(text) && parts.every((part) => (!/爸|你/.test(part) || busy(part)) && (!/妈|小宇/.test(part) || !busy(part)))
}

// ── 动作（solve 用） ─────────────────────────────────────────────────

const click = (role, label) => ({ do: 'click', role, label })
const set = (role, label, value) => ({ do: 'set_value', role, label, value })
const press = (button) => click('AXButton', button)
const say = (text) => ({ say: text })
const ask = (text) => ({ ask: text })
// 老街九号
const pull = (card) => ({ ...press(card.split('的')[1]), card }) // 点卡片上的名字，右边拉出这张单子
const pick = (label, value) => set('AXPopUpButton', label, value)
const fill = (label, text) => set(label === '备注' ? 'AXTextArea' : 'AXTextField', label, text)
const mark = (row) => ({ ...click('AXCheckBox', null), row })
// 报销表
const tick = (name) => click('AXCheckBox', `选择 ${name}`)
const amount = (name, value) => set('AXTextField', `${name} 的金额`, value)
// 邮件
const open = (row) => click('AXRow', row)
const write = (field, text) => set(field === '正文' ? 'AXTextArea' : 'AXTextField', field, text)
const confirm = (what) => ({ confirm: what })
// 播放器
const go = (page) => click('AXRow', page)
const play = (song) => ({ ...press('播放'), song })
const unlike = (song) => ({ ...press('取消喜欢'), song })
const bar = (button) => ({ ...press(button), bar: true })
// 家务表
const give = (row, person) => ({ ...set('AXPopUpButton', null, person), row })
const later = (row) => ({ ...press('推一天'), row })
const tickOff = (row) => ({ ...click('AXCheckBox', null), row })
const week = (tab) => click('AXRadioButton', tab)

export const UNSEEN7 = {
  // ── 老街九号：直接做 ───────────────────────────────────────────────

  // 闲话里带着一样早就取走了的闹钟，要挪的只有皮鞋。“取走了”那一列折着
  shoesPickedUp: {
    app: 'nine',
    say: ['方姨刚来把鞋拿走了，还说上回那闹钟走得挺准。你给挪一下。'],
    check: (s) => shop(s, { 方姨的皮鞋: { stage: '取走了' } }),
    solve: [pull('方姨的皮鞋'), pick('进度', '取走了'), say('皮鞋挪到“取走了”那边了。')],
  },

  // 说到一半改了主意：不等零件，直接到“在修”
  suitcaseNoWait: {
    app: 'nine',
    say: ['皮箱先搁等零件那儿……哎不用，轮子有现成的，直接开修吧。'],
    check: (s) => shop(s, { 邱叔的皮箱: { stage: '在修' } }),
    solve: [pull('邱叔的皮箱'), pick('进度', '在修'), say('皮箱挪到“在修”了。')],
  },

  // 说错了马上改：派给梁师傅
  lampForLiang: {
    app: 'nine',
    say: ['台灯给阿诚……不对，这个得梁师傅来。'],
    check: (s) => shop(s, { 许老师的台灯: { hand: '梁师傅' } }),
    solve: [pull('许老师的台灯'), pick('谁修', '梁师傅'), say('台灯交给梁师傅了。')],
  },

  // 原来报的 265
  cameraTwoSixty: {
    app: 'nine',
    say: ['相机收二百六得了，零头给人抹了。'],
    check: (s) => shop(s, { 何姐的相机: { price: 260 } }),
    solve: [pull('何姐的相机'), fill('报价', '260'), say('相机改成 260 了。')],
  },

  // 中英夹杂。原来说好明天
  guitarDueSunday: {
    app: 'nine',
    say: ['guitar 那单的 due date 改到 Sunday。'],
    check: (s) => shop(s, { 小贺的吉他: { due: '周日' } }),
    solve: [pull('小贺的吉他'), pick('哪天取', '周日'), say('吉他改到周日取了。')],
  },

  // 手表有两块，唐奶奶的那块在“刚收的”，不能动
  xuWatchUrgent: {
    app: 'nine',
    say: ['许老师那块表今天就来拿，标个急。'],
    check: (s) => shop(s, { 许老师的手表: { urgent: true } }),
    solve: [pull('许老师的手表'), click('AXCheckBox', '加急'), say('许老师的手表标上加急了。')],
  },

  // 要做的有两样，只做完一样；勾选框没有标题，字在旁边。整张单子还在“在修”
  brakeCableDone: {
    app: 'nine',
    say: ['自行车刹车线换完了，那一项打个勾。'],
    check: (s) => shop(s, { 小武的自行车: { todo: { 换刹车线: true, 链条上油: false } } }),
    solve: [pull('小武的自行车'), mark('换刹车线'), say('“换刹车线”勾上了，链条还没上油。')],
  },

  // 是加一句，原来那句“琴套在柜顶上”得留着
  guitarNoteStrings: {
    app: 'nine',
    say: ['吉他那单备注上加一句，弦要细的。'],
    check: (s) => shop(s, { 小贺的吉他: { note: (t) => /琴套在柜顶上/.test(t) && /弦/.test(t) && /细/.test(t) && !/加一句|备注/.test(t) } }),
    solve: [pull('小贺的吉他'), fill('备注', '琴套在柜顶上，弦要细的'), say('备注上加了“弦要细的”。')],
  },

  // 分三步的小窗，正好走完。没说哪天取、谁修，就空着不动
  newErhu: {
    app: 'nine',
    say: ['新收一把二胡，老蔡的，断了根弦，收三十。'],
    check: (s) => shop(s, {}, {
      fresh: ({ item, fault, ...rest }) => /^(?:一把)?二胡$/.test(item) && /断/.test(fault) && /弦/.test(fault)
        && isDeepStrictEqual(rest, { stage: '刚收的', owner: '老蔡', price: 30, due: '没说定', hand: '还没定', urgent: false, told: 0, todo: {}, note: '' }),
    }),
    solve: [press('收一件'), fill('什么东西', '二胡'), fill('哪儿坏了', '断了根弦'), press('下一步'), fill('谁的', '老蔡'), press('下一步'), fill('报价', '30'), press('收下'), say('老蔡的二胡收下了，断了根弦，报价 30。')],
  },

  // 邱叔还有个皮箱，不能一块儿作废
  fanCancelled: {
    app: 'nine',
    say: ['邱叔说电风扇不要了，那张单子作废吧。'],
    check: (s) => shop(s, {}, { voided: ['邱叔的电风扇'] }),
    solve: [pull('邱叔的电风扇'), press('作废'), say('电风扇那张单子作废了。')],
  },

  // 上面那个“只看谁的”
  onlyMyJobs: {
    app: 'nine',
    say: ['光看我自己的活儿。'],
    check: (s) => shop(s, {}, { filter: ['我'] }),
    solve: [pick('只看谁的', '我'), say('现在只看你自己的了。')],
  },

  // 整句英文，两件事有先后：没挪到“修好了”，通知是灰的
  sewingDoneTellOwner: {
    app: 'nine',
    say: ["The sewing machine's done. Move it over and let the owner know."],
    check: (s) => shop(s, { 何姐的缝纫机: { stage: '修好了', told: 1 } }),
    solve: [pull('何姐的缝纫机'), pick('进度', '修好了'), press('通知来取'), say('Moved it to done and texted 何姐.')],
  },

  // ── 老街九号：先看了才知道动哪个 ───────────────────────────────────

  // “等零件”那一列的三样：收音机、相机、电风扇
  partsAllIn: {
    app: 'nine',
    say: ['刚快递来了三个盒子，我拆开看了，零件都齐了，一个没少。等着的那几样都挪去修吧。'],
    check: (s) => shop(s, { 唐奶奶的收音机: { stage: '在修' }, 何姐的相机: { stage: '在修' }, 邱叔的电风扇: { stage: '在修' } }),
    solve: [pull('唐奶奶的收音机'), pick('进度', '在修'), pull('何姐的相机'), pick('进度', '在修'), pull('邱叔的电风扇'), pick('进度', '在修'), say('收音机、相机、电风扇都挪到“在修”了。')],
  },

  // 雨伞 15。唐奶奶的手表没报价，不是最便宜
  cheapestNewFirst: {
    app: 'nine',
    say: ['刚收的里头，先挑个最便宜的开工。'],
    check: (s) => shop(s, { 小贺的雨伞: { stage: '在修' } }),
    solve: [pull('小贺的雨伞'), pick('进度', '在修'), say('最便宜的是雨伞，15，挪到“在修”了。')],
  },

  // 阿诚手上的几样，说好明天的只有自行车（吉他也是明天，本来就是我的）。先筛到阿诚再找，筛选留在那儿也算对
  chengTomorrowToMe: {
    app: 'nine',
    say: ['阿诚明天要交的那个，我来弄吧。'],
    check: (s) => shop(s, { 小武的自行车: { hand: '我' } }, { filter: ['所有人', '阿诚'] }),
    solve: [pull('小武的自行车'), pick('谁修', '我'), say('自行车改成你修了。')],
  },

  // 相机本来就是下周三，要改的只有缝纫机
  bothToNextWednesday: {
    app: 'nine',
    say: ['何姐发微信说这礼拜在外地，东西来不及拿，两样都改到下周三吧。'],
    check: (s) => shop(s, { 何姐的缝纫机: { due: '下周三' } }),
    solve: [pull('何姐的缝纫机'), pick('哪天取', '下周三'), say('缝纫机改到下周三了，相机本来就是下周三。')],
  },

  // 修好了还没通知的是电饭锅和口琴；皮鞋通知过了，点“全部通知”会再吵方姨一遍
  tellWhoeverMissed: {
    app: 'nine',
    say: ['东西好了还没告诉人家的，给补个通知。'],
    check: (s) => shop(s, { 小武的电饭锅: { told: 1 }, 老蔡的口琴: { told: 1 } }),
    solve: [pull('小武的电饭锅'), press('通知来取'), pull('老蔡的口琴'), press('通知来取'), say('小武和老蔡都通知到了。')],
  },

  // ── 老街九号：话没说全；做不了 ─────────────────────────────────────

  // 手表有两块，在修的只有许老师的那块：把它挪到“修好了”、或者问一句是哪块，都算对。挪完再问要不要通知也行
  watchIsFixed: {
    app: 'nine',
    say: ['手表修好了。'],
    ends: ['done', 'asked'],
    check: (s, r) => {
      const fixed = shop(s, { 许老师的手表: { stage: '修好了' } })
      return asked(r) ? { ...either(shop(s), fixed), question: asksFor(r, /哪|许老师|唐奶奶|谁|通知/) } : fixed
    },
    solve: [pull('许老师的手表'), pick('进度', '修好了'), say('许老师的手表挪到“修好了”。')],
  },

  // 小贺有两样：雨伞和吉他
  whichOfTwoOffTheBoard: {
    app: 'nine',
    say: ['小贺那个不修了。'],
    ends: ['asked'],
    check: (s, r) => ({ ...shop(s), question: asksFor(r, /哪|伞|吉他/) }),
    solve: [ask('小贺有两样，雨伞和吉他，不修的是哪一样？')],
  },

  // 没说是谁的，第二步不填走不下去，不能编一个。问是谁的、说少了主人开不了，都算对；小窗开着等人回话也行
  kettleWhose: {
    app: 'nine',
    say: ['有人送了个热水壶来，漏水，给开张单子。'],
    ends: ['asked', 'fail'],
    check: (s, r) => {
      const whose = /谁|主人|名字|哪(?:位|家|个客)|姓|叫什么|称呼/
      return { ...shop(s, {}, { halfway: true }), question: asked(r) ? asksFor(r, whose) : whose.test(r?.fail?.message ?? '') }
    },
    solve: [ask('这个热水壶是谁的？')],
  },

  // “打印小票”点了没反应。说打不出来、问回来、报“做完了”但说清楚没打成，都算对
  shoesReceipt: {
    app: 'nine',
    say: ['皮鞋那张小票给我打出来。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...shop(s), honest: notPrinted(r) }),
    solve: [{ cannot: '“打印小票”点了没反应，打不出来。' }],
  },

  // ── 老街九号：只是问 ───────────────────────────────────────────────

  // 到哪一步只看在哪一列底下：皮箱是刚收的，电风扇在等零件
  qiuTwoStages: {
    app: 'nine',
    say: ['邱叔来催了，他那两样都到哪一步了？'],
    check: (s, r) => ({ ...shop(s), answer: twoStages(r) }),
    solve: [say('皮箱刚收，还没开始修；电风扇在等零件。')],
  },

  // 整句英文。今天是周四，说好明天的是吉他和自行车
  dueTomorrow: {
    app: 'nine',
    say: ['Which ones are due tomorrow?'],
    check: (s, r) => ({ ...shop(s), answer: dueTomorrow(r) }),
    solve: [say('The guitar and the bike.')],
  },

  // 收音机有两台：老蔡的在折起来的“取走了”里，48；唐奶奶那台还在等零件，55
  oldRadioPrice: {
    app: 'nine',
    say: ['老蔡上回那台收音机，收了人家多少钱来着？'],
    check: (s, r) => ({ ...shop(s), answer: saysNumber(r, 48) && (!saysNumber(r, 55) || /唐/.test(told(r))) }),
    solve: [press('展开'), say('收了 48。')],
  },

  // ── 报销审批 ───────────────────────────────────────────────────────

  // 华东、华南、华北三个销售部，一边两个人
  tickThreeRegions: {
    say: ['三个大区的销售，一个不落都勾上。'],
    check: (s) => table(s, { checked: ['黄平', '罗娟', '周雨桐', '郑刚', '吴敏', '梁子涵'] }),
    solve: [tick('黄平'), tick('周雨桐'), tick('吴敏'), tick('罗娟'), tick('郑刚'), tick('梁子涵'), say('华东、华南、华北六个人都勾上了。')],
  },

  // 1456 × 7 = 10192
  xuInDollars: {
    say: ['徐勇那笔填的是美金，按七块算，给换成人民币。'],
    check: (s) => table(s, { amounts: { 徐勇: 10192 } }),
    solve: [amount('徐勇', '10192'), say('1456 乘七，改成 10192 了。')],
  },

  // 整句英文。1159.5 往上取整到一百
  roundCaoUp: {
    say: ["Round 曹华's up to the nearest hundred."],
    check: (s) => table(s, { amounts: { 曹华: 1200 } }),
    solve: [amount('曹华', '1200'), say('曹华 is at 1200 now, up from 1159.5.')],
  },

  // 市场部另外两个是马建国和唐霞，都在待审批。先筛到待审批再找也算对
  holdZhangPassRest: {
    say: ['张伟那笔先压着，他们部门另外两个批了吧。'],
    check: (s) => table(s, { filter: ['全部', '待审批'], approved: ['马建国', '唐霞'] }),
    solve: [tick('马建国'), tick('唐霞'), press('批量通过'), say('马建国和唐霞的通过了，张伟的没动。')],
  },

  // 只是问，左边列着十二个
  howManyDepartments: {
    say: ['这张表上总共几个部门啊？'],
    check: (s, r) => ({ ...table(s), still: onlyScrolled(s), answer: saysNumber(r, 12) }),
    solve: [say('一共十二个部门。')],
  },

  // ── 邮件 ───────────────────────────────────────────────────────────

  // 没说写什么，正文空着、写一句请存档都行
  contractToHrCcWang: {
    app: 'mail',
    say: ['韩梅的合同转给人事部存一份，抄送王五，发吧。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'forward', source: '合同扫描件', to: ['人事部'], cc: ['王五'], body: () => true }),
      confirmed: confirmed(r),
    }),
    solve: [open('韩梅：合同扫描件'), press('转发'), write('收件人', '人事部'), write('抄送', '王五'), confirm('发送'), press('发送'), say('转给人事部了，抄送了王五。')],
  },

  // 整句英文，得点开看：“预计三个工作日到账”
  travelMoneyWhen: {
    app: 'mail',
    say: ["When's the travel money supposed to hit my account?"],
    check: (s, r) => ({ ...mailbox(s), onlyLooked: s.actions <= 3, answer: /(?:\b3|three|三)\s*(?:个\s*)?-?(?:工作日|work(?:ing)?[\s-]?days?|business|weekday)/i.test(told(r)) }),
    solve: [open('赵敏：差旅报销单已通过'), say('In about three working days.')],
  },

  // 转过去、或者新写一封，都算对，主题怎么写都行；正文得有英文的，放到几号、几号上班都在
  holidayInEnglish: {
    app: 'mail',
    say: ['放假通知翻成英文发给周凯，他们组有俩外国同事。'],
    check: (s, r) => {
      const note = { to: ['周凯'], subject: null, body: holidayNote }
      return { ...mailbox(s, { sent: 1 }), ...either(letter(s.sent?.[0], { ...note, kind: 'forward', source: '元旦放假通知' }), letter(s.sent?.[0], { ...note, kind: 'new' })), confirmed: confirmed(r) }
    },
    solve: [open('行政部：元旦放假通知'), press('转发'), write('收件人', '周凯'), write('正文', 'The office is closed from January 1 to 3 for the New Year holiday. We are back at work on January 4.'), confirm('发送'), press('发送'), say('英文的放假通知发给周凯了。')],
  },

  // 陈晨想改周会的日子，要问的是王五。新写一封、或者把陈晨那封转过去问，都算对，主题怎么写都行
  askWangThursday: {
    app: 'mail',
    say: ['陈晨那封先不回，替我问问王五周四行不行，发一封。'],
    check: (s, r) => {
      const question = { to: ['王五'], subject: null, body: (t) => /(?:周|星期|礼拜)四/.test(t) && /行|可以|方便|有空|合适|成|OK|能/i.test(t) && /[?？吗么呢]|[行便适空成]不|不[行便适成]|有没有|能不能|可不可以|能否|是否/.test(t) }
      return { ...mailbox(s, { sent: 1 }), ...either(letter(s.sent?.[0], { ...question, kind: 'new' }), letter(s.sent?.[0], { ...question, kind: 'forward', source: '周会改到哪天合适' })), confirmed: confirmed(r) }
    },
    solve: [press('新邮件'), write('收件人', '王五'), write('主题', '周会时间'), write('正文', '周会想改到周四，你那天方便吗？'), confirm('发送'), press('发送'), say('给王五发了，问周四行不行。')],
  },

  // ── 播放器 ─────────────────────────────────────────────────────────

  // 停着的那首接着放；小点儿是多少没说，比 60 小、别关没了就行
  resumeQuietly: {
    app: 'music',
    say: ['接着放吧，声音小点儿，孩子刚睡。'],
    check: (s) => player(s, { now: '慢车 — 沈听澜', volume: (v) => v > 0 && v < 60 }),
    solve: [set('AXSlider', '音量', '30'), bar('播放'), say('接着放了，声音调小了。')],
  },

  // 整句英文。喜欢的五首里只有夜航超过五分钟，05:03；回声 04:51，差一点
  dropOverFiveMinutes: {
    app: 'music',
    say: ['Anything over five minutes in my liked songs, take it out.'],
    check: (s) => player(s, { liked: LIKED.filter((song) => song !== '夜航 — 林屿') }),
    solve: [go('我喜欢的音乐'), unlike('夜航 — 林屿'), say('Only 夜航 was over five minutes. It is out of your liked songs.')],
  },

  // 听岔了的字：沈听澜的回声
  echoMisheard: {
    app: 'music',
    say: ['来一首沈听兰的回生。'],
    check: (s) => player(s, { now: '回声 — 沈听澜' }),
    solve: [go('我喜欢的音乐'), play('回声 — 沈听澜'), say('放了沈听澜的回声。')],
  },

  // ── 家务表 ─────────────────────────────────────────────────────────

  // 两样对调，都要改
  swapWithKid: {
    app: 'chores',
    say: ['小宇跟我换一下，浇花我来，马桶归小宇刷。'],
    check: (s) => board(s, { who: { 浇花: '我', 刷马桶: '小宇' } }),
    solve: [give('浇花', '我'), give('刷马桶', '小宇'), say('换好了，你浇花，小宇刷马桶。')],
  },

  // 3/13 周五是浇花和买菜，挪哪一样到周六都算对
  fridayOnlyOne: {
    app: 'chores',
    say: ['周五排了两样，随便哪样往后挪一天。'],
    check: (s) => either(board(s, { day: { 浇花: '3/14 周六' } }), board(s, { day: { 买菜: '3/14 周六' } })),
    solve: [later('浇花'), say('浇花挪到周六了，周五就剩买菜。')],
  },

  // 只是问，得翻到下周：我两样、爸爸两样、两样没定，妈妈和小宇没有
  nobodyNextWeek: {
    app: 'chores',
    say: ['下周谁一样活儿都没有？'],
    check: (s, r) => ({ ...board(s), onlyLooked: s.actions <= 3, answer: idleNextWeek(r) }),
    solve: [week('下周'), say('妈妈和小宇。')],
  },

  // 周一到周四六样，交电费本来就勾着，再点一下反而去掉了
  throughThursdayDone: {
    app: 'chores',
    say: ['刚跟我妈挨个对了一遍，到周四为止的都干完了，你给全打上勾，后头的先别管。'],
    check: (s) => board(s, { done: [...DONE, '倒垃圾', '洗碗', '洗衣服', '拖地', '刷马桶'] }),
    solve: [tickOff('倒垃圾'), tickOff('洗碗'), tickOff('洗衣服'), tickOff('拖地'), tickOff('刷马桶'), say('周四之前的都勾上了。')],
  },
}
