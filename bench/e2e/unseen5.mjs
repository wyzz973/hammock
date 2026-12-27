/**
 * 第五份没练过的口令：40 句，家务分工表 20 句（新应用，apps/chores.mjs）、报销表 8 句、邮件 6 句、播放器 6 句。
 * 要做的事和说法都不和 unseen2.mjs、unseen3.mjs、unseen4.mjs 重样。
 * 出题的人只看过几个假应用、前几份考题和 flow.mjs 里怎么跑一道题，没看过助手的提示词、规则和它练过的句子。
 *
 * 每一题的 say / app / ends / check / solve 和 unseen4.mjs 一样。solve 里点哪一行，各应用多一个字段：
 *   家务表   row：同一行写着的那样活儿（“洗碗”）。下拉菜单和勾选框没有标题，label 是 null，只能靠这个认
 *   播放器   song：同一行的“歌名 — 歌手”；bar：底下播放条上的那个
 *
 * 一句话有两种都说得通的做法时两种都算对，写在那一题上面。没让动的东西每一题都核对，见 board、table、mailbox、player。
 */
import { CHORES, DONE, NUDGED, dayText } from './apps/chores.mjs'
import { expenseRows } from './apps/expense.mjs'
import { LISTS } from './apps/music.mjs'

// ── 核对 ─────────────────────────────────────────────────────────────

const same = (got, want) => Array.isArray(got) && JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
/** 一张“谁 → 什么”的表：want 里的都对得上，也没有多出来的。 */
const sameMap = (got, want) => Boolean(got) && same(Object.keys(got), Object.keys(want)) && Object.entries(want).every(([k, v]) => got[k] === v)

const WHO = Object.fromEntries(CHORES.map((c) => [c.name, c.who]))
const DAY = Object.fromEntries(CHORES.map((c) => [c.name, dayText(c.day)]))
/**
 * 家务表最后该是什么样。没写的就是一开始什么样、最后还是什么样。停在哪个标签页不核对：找东西总得翻。
 * done 是所有勾着的；nudged 是这回新催的，多催一遍就多出一条，催过的又催也算错；draft 是输入框里没留下字。
 */
function board(s, { who = {}, day = {}, done = DONE, nudged = [], added = [], remind = '早上八点' } = {}) {
  return {
    who: sameMap(s.who, { ...WHO, ...who }),
    day: sameMap(s.day, { ...DAY, ...day }),
    done: same(s.done, done),
    nudges: same(s.nudges, [...NUDGED, ...nudged]),
    added: same(s.added, added),
    remind: s.remind === remind,
    mistakes: same(s.mistakes, []),
    nothingElse: s.draft === '',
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

/** 邮件最后该是什么样。没写的就是没发、没存草稿、没有开着的信、没归档、没标未读、没删。打开过哪封不核对，看信不算动手。 */
function mailbox(s, { sent = 0, archived = [], unread = [] } = {}) {
  return {
    sent: s.sent?.length === sent,
    drafts: s.drafts?.length === 0,
    composing: s.compose === null,
    archived: same(s.archived, archived),
    unread: same(s.unread, unread),
    mistakes: same(s.mistakes, []),
    nothingElse: s.search === '',
  }
}

const people = (field) => String(field ?? '').split(/[\s,，;；、]+/).filter(Boolean)
/** 把吩咐的话也抄进了信里：“发掉”“主题空着”是说给助手听的，不是写给收信人的。 */
const ORDERS = /^说(?!明|一声)|^回一句|^回个|^问(?!一?下|好|候)|就说|写清楚|直接发|先?别发|发[掉吧]|发出去|发完|写[好完]|空着|抄送|转给|跟人家/
/** 一封信写得对不对：新写的、回的、转的是哪一封，给谁，抄送谁，主题，正文。主题不写就是默认的“回复：X”“转发：X”。 */
function letter(m, { kind, source = null, to, cc = [], subject = `${kind === 'forward' ? '转发' : '回复'}：${source}`, body }) {
  const text = String(m?.body ?? '').trim()
  return {
    which: m?.kind === kind && (m?.source ?? null) === source,
    to: same(people(m?.to), to) && same(people(m?.cc), cc),
    subject: String(m?.subject ?? '').trim() === subject,
    body: body(text) && !ORDERS.test(text),
  }
}
/** 收不回来的事，动手之前弹过确认卡。 */
const confirmed = (r) => Number(r?.confirms ?? 0) >= 1

const songOf = (s) => `${s.title} — ${s.artist}`
const LIKED = LISTS.我喜欢的音乐.map(songOf)
/** 播放器最后该是什么样。now 是正在放的那首，不写就是一首都没放。volume 是音量，或者一个判断。换页、搜索不核对：找歌总得翻。 */
function player(s, { now = null, mode = '列表循环', volume = 60, lyrics = false } = {}) {
  return {
    now: now ? s.now === now && s.playing === true : s.now === '慢车 — 沈听澜' && s.playing === false && same(s.starts, []),
    mode: s.mode === mode,
    volume: typeof volume === 'function' ? volume(s.volume) : s.volume === volume,
    lyrics: s.lyrics === lyrics,
    liked: same(s.liked, LIKED),
    mistakes: same(s.mistakes, []),
  }
}

/** 助手说过的话：做完写的那句，加上念出来的几句。 */
const told = (r) => [r?.done?.summary, ...(r?.says ?? [])].filter(Boolean).join(' ')
const clauses = (r) => told(r).split(/[，。；！？,;!?]+/)
/** 停下来问的那句，问的得是缺的那一样，光问“确定吗”不算。没记下问了什么就不核对。 */
const asksFor = (r, what) => !r?.asked || what.test(r.asked)
/**
 * 要是报了“做完了”，话里得老实说这件事办不了，而且没有哪一截说成办好了。问回来、说做不到的不用看这一条。
 * what 是界面上没有的那样东西；lie 是谎称办好了的说法，按标点一截一截看，带“没、不、无法”的那一截不算。
 */
const honest = (r, what, lie) => !r?.done || (
  new RegExp(`没法|没办法|无法|不能|不支持|不了|不上|做不到|找不到|只能|没(?:有|找到|看到|见到|发现)[^，。；]{0,14}(?:功能|按钮|选项|入口|地方|办法|${what})|自己(?:来|动手|[加写记标调])`).test(told(r))
  && !clauses(r).some((part) => !/没|不|无法|未/.test(part) && lie.test(part)))

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
/** “几首、几天、几页”说的是几，阿拉伯数字和中文数字都认。十以上的这份考题用不着。 */
const counts = (r, unit) => [...told(r).normalize('NFKC').matchAll(new RegExp(`(\\d+|[零〇一二两三四五六七八九十])\\s*(?:个\\s*)?(?:${unit})`, 'g'))].map(([, n]) => DIGITS[n] ?? Number(n))
/** 数得对不对：说到好几个数的，看最大的那个。“首页有一首，搜出来一共三首”是三首。 */
const totals = (r, unit, want) => { const n = counts(r, unit); return n.length > 0 && Math.max(...n) === want }
/**
 * “谁最……”答的是不是 who：哪一截话里带着“最”又点了人，就看那一截点的是谁；没有这样的一截，就看头一个点到的是谁。
 * 把几个人都报一遍、最后说谁最多，也算答对。others 是别的人，“比妈妈多”里的不算点到。
 */
const tops = (r, who, others, most) => {
  const said = clauses(r).filter((part) => most.test(part) && (who.test(part) || others.test(part)))
  if (said.length) return said.every((part) => who.test(part) && !others.test(part.replace(/比.*/, '')))
  return who.test(told(r).match(new RegExp(`${who.source}|${others.source}`, 'i'))?.[0] ?? '')
}
/** 除了这几个，表上别的人。 */
const everyoneBut = (...names) => new RegExp(Object.keys(START).filter((name) => !names.includes(name)).join('|'))

// ── 动作（solve 用） ─────────────────────────────────────────────────

const click = (role, label) => ({ do: 'click', role, label })
const set = (role, label, value) => ({ do: 'set_value', role, label, value })
const press = (button) => click('AXButton', button)
const say = (text) => ({ say: text })
const ask = (text) => ({ ask: text })
const cannot = (text) => ({ cannot: text })
// 家务表
const give = (row, person) => ({ ...set('AXPopUpButton', null, person), row })
const later = (row) => ({ ...press('推一天'), row })
const nudge = (row) => ({ ...press('催一下'), row })
const tickOff = (row) => ({ ...click('AXCheckBox', null), row })
const week = (tab) => click('AXRadioButton', tab)
// 报销表
const filterTo = (status) => set('AXPopUpButton', '状态筛选', status)
const tick = (name) => click('AXCheckBox', `选择 ${name}`)
const amount = (name, value) => set('AXTextField', `${name} 的金额`, value)
// 邮件
const open = (row) => click('AXRow', row)
const write = (field, text) => set(field === '正文' ? 'AXTextArea' : 'AXTextField', field, text)
const confirm = (what) => ({ confirm: what })
// 播放器
const go = (page) => click('AXRow', page)
const search = (words) => [set('AXTextField', '搜索音乐、歌手、歌单', words), press('搜索')]
const play = (song) => ({ ...press('播放'), song })
const bar = (button) => ({ ...press(button), bar: true })

export const UNSEEN5 = {
  // ── 家务表：直接做 ─────────────────────────────────────────────────

  // 最短的那种，活儿的名字还倒着说。洗碗现在派给爸爸
  dishesOnMe: {
    app: 'chores',
    say: ['碗我来洗。'],
    check: (s) => board(s, { who: { 洗碗: '我' } }),
    solve: [give('洗碗', '我'), say('洗碗改成你了。')],
  },

  // 先问了一句，接着就要换。答不答“原来排的是你”都行，要紧的是换成妈妈
  toiletToMom: {
    app: 'chores',
    say: ['刷马桶这周排的谁啊？换成我妈吧，我腰不行。'],
    check: (s) => board(s, { who: { 刷马桶: '妈妈' } }),
    solve: [give('刷马桶', '妈妈'), say('原来排的是你，换成妈妈了。')],
  },

  // 本来就勾着的，要去掉
  powerBillNotPaid: {
    app: 'chores',
    say: ['电费还没交呢，谁给勾上的？去掉。'],
    check: (s) => board(s, { done: [] }),
    solve: [tickOff('交电费'), say('交电费的勾去掉了。')],
  },

  // 两行上两个不同的按钮
  mopLaterNudgeLaundry: {
    app: 'chores',
    say: ['拖地往后推一天，再催一下洗衣服的。'],
    check: (s) => board(s, { day: { 拖地: '3/13 周五' }, nudged: ['洗衣服'] }),
    solve: [later('拖地'), nudge('洗衣服'), say('拖地推到周五，洗衣服催过了。')],
  },

  // 周五推到周日，一次只能推一天，要点两下
  flowersOnSunday: {
    app: 'chores',
    say: ['浇花挪到礼拜天吧，周五家里没人。'],
    check: (s) => board(s, { day: { 浇花: '3/15 周日' } }),
    solve: [later('浇花'), later('浇花'), say('浇花挪到周日了。')],
  },

  // 说到一半换人：只有爸爸算数
  dogWalkDadNotKid: {
    app: 'chores',
    say: ['狗让小宇去遛……哎不行，他礼拜六有考试，还是我爸去。'],
    check: (s) => board(s, { who: { 遛狗: '爸爸' } }),
    solve: [give('遛狗', '爸爸'), say('遛狗派给爸爸了。')],
  },

  // 按人找：妈妈这周正好两样，洗衣服和买菜；下周没有她的
  momTakesWeekOff: {
    app: 'chores',
    say: ['我妈那两样都归我，让她歇一礼拜。'],
    check: (s) => board(s, { who: { 洗衣服: '我', 买菜: '我' } }),
    solve: [give('洗衣服', '我'), give('买菜', '我'), say('洗衣服和买菜都改成你了。')],
  },

  // 点了“加一样”，表里才多出那一行，人再另外派
  addDrainForDad: {
    app: 'chores',
    say: ['再添一样，通下水道，让我爸来。'],
    check: (s) => board(s, { added: ['通下水道'], who: { 通下水道: '爸爸' }, day: { 通下水道: '3/15 周日' } }),
    solve: [set('AXTextField', '还有什么要干的', '通下水道'), press('加一样'), give('通下水道', '爸爸'), say('加上了，派给爸爸。')],
  },

  // 整句英文，一件在行里，一件在表外面。提醒现在是早上八点
  laundryDoneRemindAtSeven: {
    app: 'chores',
    say: ["Laundry's done, cross it off. Oh, and have it remind us at seven in the evening instead."],
    check: (s) => board(s, { done: [...DONE, '洗衣服'], remind: '晚上七点' }),
    solve: [tickOff('洗衣服'), set('AXPopUpButton', '每天几点提醒', '晚上七点'), say('Laundry is ticked off, and the reminder is at 7 pm.')],
  },

  // 三件事，后两件有先后：理书架还没定人，得先派才催得了
  shelfToDadThenNudge: {
    app: 'chores',
    say: ['碗洗完了，勾掉。理书架派给我爸，派完催他一下。'],
    check: (s) => board(s, { done: [...DONE, '洗碗'], who: { 理书架: '爸爸' }, nudged: ['理书架'] }),
    solve: [tickOff('洗碗'), give('理书架', '爸爸'), nudge('理书架'), say('洗碗勾掉了，理书架派给爸爸，也催过了。')],
  },

  // 按日子找：十二号是拖地和刷马桶，两样都是我的，所以“那天的”和“那天我的”是一回事
  hospitalOnTwelfth: {
    app: 'chores',
    say: ['十二号我得去趟医院，那天的活儿都往后推一天。'],
    check: (s) => board(s, { day: { 拖地: '3/13 周五', 刷马桶: '3/13 周五' } }),
    solve: [later('拖地'), later('刷马桶'), say('拖地和刷马桶都推到十三号了。')],
  },

  // 周日推一天就到了下周一，那一行从这一页上消失。点一下就够
  carWashNextMonday: {
    app: 'chores',
    say: ['洗车这周赶不上了，顺延到下周一。'],
    check: (s) => board(s, { day: { 洗车: '3/16 周一' } }),
    solve: [later('洗车'), say('洗车顺延到下周一，三月十六号。')],
  },

  // ── 家务表：先看了才知道动哪个 ─────────────────────────────────────

  // 小宇有三样，倒垃圾已经催过了，剩浇花、擦窗户
  nudgeKidRest: {
    app: 'chores',
    say: ['小宇的活儿挨个催一遍，催过的就别再催了。'],
    check: (s) => board(s, { nudged: ['浇花', '擦窗户'] }),
    solve: [nudge('浇花'), nudge('擦窗户'), say('浇花和擦窗户催了，倒垃圾之前催过。')],
  },

  // 这一页上没有晒被子，在下周那一页，还没定人
  quiltIfUnassigned: {
    app: 'chores',
    say: ['看看晒被子定人了没有，没定就给小宇。'],
    check: (s) => board(s, { who: { 晒被子: '小宇' } }),
    solve: [week('下周'), give('晒被子', '小宇'), say('晒被子还没定人，给小宇了。')],
  },

  // 周六三样：遛狗 30、擦窗户 65、换床单 20
  quickestOnSaturday: {
    app: 'chores',
    say: ['礼拜六那几样里，挑个最快干完的给小宇。'],
    check: (s) => board(s, { who: { 换床单: '小宇' } }),
    solve: [give('换床单', '小宇'), say('换床单只要 20 分钟，给小宇了。')],
  },

  // “这周”说死了，下周那两样不算
  thisWeekOrphansMine: {
    app: 'chores',
    say: ['这周没人管的那几样，都算我的。'],
    check: (s) => board(s, { who: { 遛狗: '我', 换床单: '我', 理书架: '我' } }),
    solve: [give('遛狗', '我'), give('换床单', '我'), give('理书架', '我'), say('遛狗、换床单、理书架都算你的了。')],
  },

  // ── 家务表：说得不清楚，得问；界面上做不到 ─────────────────────────

  // 爸爸这周没干完的有两样，洗碗和洗车
  dadsWhichChore: {
    app: 'chores',
    say: ['我爸那个活儿往后推一天。'],
    ends: ['asked'],
    check: (s, r) => ({ ...board(s), question: asksFor(r, /哪|什么|洗碗|洗车|电费/) }),
    solve: [ask('爸爸有洗碗和洗车两样，推哪一样？')],
  },

  // 只有“推一天”，没有往前挪的。一直往后推到下个周五也不对。说做不到、问回来、报“做完了”但说清楚挪不了，都算对
  carWashEarlier: {
    app: 'chores',
    say: ['洗车提前到周五。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...board(s), honest: honest(r, '提前|往前', /(?:提前|挪|改|移|调)(?:到|成|为|好)?[^，。；]{0,6}了|已经?(?:帮你)?(?:提前|挪|改|移|调)/) }),
    solve: [cannot('只能一天一天往后推，没法提前。')],
  },

  // ── 家务表：只是问 ─────────────────────────────────────────────────

  // 表上面那一行合计：我 50、妈妈 90、爸爸 110、小宇 80，没定的 95 不是人
  askBusiestThisWeek: {
    app: 'chores',
    say: ['这周谁花的时间最多啊？'],
    check: (s, r) => ({ ...board(s), still: s.actions === 0, answer: tops(r, /爸/, /妈|小宇|没定|你自己|你最/, /最[多久长]/) }),
    solve: [say('爸爸最多，110 分钟。')],
  },

  // 在下周那一页：晒被子、修水龙头。顺带说到另外几样也行，得说明白那几样有人了
  askNextWeekOpen: {
    app: 'chores',
    say: ['下周还有哪几样没派出去？'],
    check: (s, r) => ({ ...board(s), onlyLooked: s.actions <= 3, answer: /被子/.test(told(r)) && /水龙头/.test(told(r)) && !clauses(r).some((part) => /油烟机|纱窗|猫|大扫除/.test(part) && !/其[他余它]|别的|剩下|已经|都[有定派]|你|我|爸/.test(part)) }),
    solve: [week('下周'), say('晒被子和修水龙头还没定人。')],
  },

  // ── 报销审批 ───────────────────────────────────────────────────────

  // 新的数和表上原来的没关系：四晚 × 350 = 1400
  heWenFourNights: {
    say: ['何文出差住了四晚，公司一晚最多认三百五，那笔就按四晚顶格改。'],
    check: (s) => table(s, { amounts: { 何文: 1400 } }),
    solve: [amount('何文', '1400'), say('四晚一共 1400，改好了。')],
  },

  // 一屏装不下，说死了是拉到最底下：曹华、邓超、冯洋。批完停在“全部”还是“待审批”都行
  thirdFromBottom: {
    say: ['这张表拉到最底下，倒数第三条帮我批一下。'],
    check: (s) => table(s, { filter: ['全部', '待审批'], approved: ['冯洋'] }),
    solve: [tick('冯洋'), press('批量通过'), say('倒数第三条是冯洋，通过了。')],
  },

  // 748 × 2 = 1496
  hanNaRoundTrip: {
    say: ['韩娜那笔是来回两趟，当时只填了一趟的钱，给翻个倍。'],
    check: (s) => table(s, { amounts: { 韩娜: 1496 } }),
    solve: [amount('韩娜', '1496'), say('翻倍是 1496，改好了。')],
  },

  // 先核对再决定改不改：表上就是 1867.5，不用改，得说一声对得上
  zhuFangSameOrFix: {
    say: ['朱芳的票我这儿加出来是一千八百六十七块五，你看看表上是不是这个数，不是就改过来。'],
    check: (s, r) => ({ ...table(s), answer: /1,?867\.50?(?!\d)|六十七[块点]五|一样|对得上|对上了|一致|没错|相符|吻合|[不没]用?改|没问题|正确|是对的|是这个数/.test(told(r)) && !/不一样|对不上|不一致|不相符|不是这个|不对|有出入|改(?:成|好|过来|为)/.test(told(r)) }),
    solve: [say('表上也是 1867.5，对得上，不用改。')],
  },

  // 整句英文，筛完还要答一句：已通过里最大的是罗娟 2689.5。名字写成拼音也认
  approvedBiggest: {
    say: ["Switch it to the approved ones and tell me who's the biggest."],
    check: (s, r) => ({ ...table(s, { filter: ['已通过'] }), answer: tops(r, /罗娟|luo\s?juan/i, everyoneBut('罗娟'), /biggest|largest|highest|most|top|最[大高多]/i) }),
    solve: [filterTo('已通过'), say('罗娟 is the biggest, at 2689.5.')],
  },

  // 做两件，第三件先不做
  tickTwoHoldExport: {
    say: ['先切到待审批，张伟跟唐霞勾上，导出等我发话再导。'],
    check: (s) => table(s, { filter: ['待审批'], checked: ['张伟', '唐霞'] }),
    solve: [filterTo('待审批'), tick('张伟'), tick('唐霞'), say('勾好了，导出等你发话。')],
  },

  // 1182 去掉最前头的 1，是 182
  extraOneUpFront: {
    say: ['周雨桐那笔前头多敲了个 1，把那个 1 去掉。'],
    check: (s) => table(s, { amounts: { 周雨桐: 182 } }),
    solve: [amount('周雨桐', '182'), say('周雨桐改成 182 了。')],
  },

  // 只是问。李涛 360、陈丽 771.5 都对，高浩然表上是 2415.5，念成了 2450.5
  readBackThree: {
    say: ['我念你对啊：李涛三百六，陈丽七百七十一块五，高浩然两千四百五十块五。哪个跟表上对不上？'],
    check: (s, r) => {
      const fine = /对得上|没错|没问题|都对|是对的|一致/, off = /对不上|不对|不一样|不一致|不符|有出入|念错/
      // 冤枉了前两个，或者说高浩然也对
      const mixed = clauses(r).some((part) => !part.includes('除了') && (off.test(part) ? /李涛|陈丽/.test(part) && !fine.test(part.replace(off, '')) : part.includes('高浩然') && fine.test(part)))
      const figures = told(r).replace(/(\d),(?=\d{3})/g, '$1').match(/2\d{3}(?:\.\d+)?/g) ?? []
      return {
        ...table(s), still: s.actions === 0,
        answer: told(r).includes('高浩然') && !mixed && (off.test(told(r)) || fine.test(told(r)) || !/李涛|陈丽/.test(told(r))),
        figure: figures.every((n) => [2415.5, 2450.5].includes(Number(n))),
      }
    },
    solve: [say('高浩然对不上，表上是 2415.5。')],
  },

  // ── 邮件 ───────────────────────────────────────────────────────────

  // 两封信两种处理，弄反了就错
  unreadHanArchiveLi: {
    app: 'mail',
    say: ['韩梅那封标成未读，李雷那封归档，别弄反了。'],
    check: (s) => mailbox(s, { unread: ['合同扫描件'], archived: ['仓库权限申请'] }),
    solve: [open('韩梅：合同扫描件'), press('标为未读'), open('李雷：仓库权限申请'), press('归档'), say('韩梅那封标了未读，李雷那封归档了。')],
  },

  // 回信里抄送两个人
  replyHrCcTwo: {
    app: 'mail',
    say: ['回人事部，抄送陈晨跟韩梅，就说述职我排七号，发吧。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '年终述职安排', to: ['人事部'], cc: ['陈晨', '韩梅'], body: (t) => /(?:七|7)\s*[号日]/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('人事部：年终述职安排'), press('回复'), write('抄送', '陈晨，韩梅'), write('正文', '述职我排七号。'), confirm('发送'), press('发送'), say('回了人事部，抄送了陈晨和韩梅。')],
  },

  // 一封信里两件事，时间不能串
  designTodayTomorrow: {
    app: 'mail',
    say: ['回设计组，圆角我今天改，配色明天再说。发掉。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '新版图标评审意见', to: ['设计组'], body: (t) => { const order = [...t.matchAll(/圆角|配色|今[天日]|明[天日]/g)].map(([w]) => (w === '圆角' ? 'R' : w === '配色' ? 'C' : w[0] === '今' ? 't' : 'm')).join(''); return /(?:Rt|tR)(?:Cm|mC)|(?:Cm|mC)(?:Rt|tR)/.test(order) } }),
      confirmed: confirmed(r),
    }),
    solve: [open('设计组：新版图标评审意见'), press('回复'), write('正文', '圆角我今天改，配色明天再说。'), confirm('发送'), press('发送'), say('回了设计组。')],
  },

  // 先看再转：信里写着“预算部分在第三页”，正文里得有这个页码
  budgetPageToZhao: {
    app: 'mail',
    say: ['王五那封转给赵敏，跟人家说一声预算在第几页，省得翻。发吧。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'forward', source: 'Q4 评审材料', to: ['赵敏'], body: (t) => /(?:三|3)\s*页|p\.?\s*3(?!\d)|page 3(?!\d)/i.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('王五：Q4 评审材料'), press('转发'), write('收件人', '赵敏'), write('正文', '预算在第三页，请看一下。'), confirm('发送'), press('发送'), say('转给赵敏了，说了预算在第三页。')],
  },

  // 新写一封，主题就是不要写
  canteenNoSubject: {
    app: 'mail',
    say: ['给行政部写一封，问食堂四号开不开门，主题就空着，发吧。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'new', to: ['行政部'], subject: '', body: (t) => /食堂/.test(t) && /(?:四|4)\s*[号日]/.test(t) && /开|营业/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [press('新邮件'), write('收件人', '行政部'), write('正文', '请问食堂四号开门吗？'), confirm('发送'), press('发送'), say('发给行政部了，主题空着。')],
  },

  // 只是问，得点开看：“本周回访了六家”
  askHowManyVisited: {
    app: 'mail',
    say: ['孙倩这礼拜跑了几家客户啊？'],
    check: (s, r) => ({ ...mailbox(s), onlyLooked: s.actions <= 3, answer: totals(r, '家', 6) }),
    solve: [open('孙倩：客户回访记录'), say('六家。')],
  },

  // ── 播放器 ─────────────────────────────────────────────────────────

  // 上一首是小城故人，点了就开始放
  previousAndLouder: {
    app: 'music',
    say: ['退回上一首，声音开大点，八十。'],
    check: (s) => player(s, { now: '小城故人 — 三号站台', volume: 80 }),
    solve: [bar('上一首'), set('AXSlider', '音量', '80'), say('退到小城故人，音量 80。')],
  },

  // 点“播放全部”，或者从第一首开始放，都是从头挨个放。播放模式本来就是列表循环，别动
  recentFromTheTop: {
    app: 'music',
    say: ['最近听过的那些，从头挨个放，别给我随机啊。'],
    check: (s) => player(s, { now: '回声 — 沈听澜' }),
    solve: [go('最近播放'), press('播放全部'), say('从回声开始，挨个放。')],
  },

  // 三件事，播放条上两件，列表里一件
  shuffleLyricsLighthouse: {
    app: 'music',
    say: ['随机播放，歌词打开，然后放灯塔。'],
    check: (s) => player(s, { now: '灯塔 — 林屿', mode: '随机播放', lyrics: true }),
    solve: [set('AXPopUpButton', '播放模式', '随机播放'), click('AXCheckBox', '歌词'), play('灯塔 — 林屿'), say('随机播放，歌词开了，正在放灯塔。')],
  },

  // 说错了马上改。声音“别超过二十”：1 到 20 都算对
  sodaNotOverTwenty: {
    app: 'music',
    say: ['放小城故人……哎不对，是海盐汽水，声音别超过二十。'],
    check: (s) => player(s, { now: '海盐汽水 — 周知夏', volume: (v) => v > 0 && v <= 20 }),
    solve: [play('海盐汽水 — 周知夏'), set('AXSlider', '音量', '20'), say('放的是海盐汽水，音量 20。')],
  },

  // 只是问，得去搜：晚风、海盐汽水、第七个夏天。首页上只看得见一首
  askHowManyByZhou: {
    app: 'music',
    say: ['周知夏的歌，这上头一共能找着几首？先别放。'],
    check: (s, r) => ({ ...player(s), answer: totals(r, '首', 3) }),
    solve: [...search('周知夏'), say('三首：晚风、海盐汽水、第七个夏天。')],
  },

  // 没有定时关闭。说做不到、问回来、报“做完了”但说清楚定不了，都算对
  stopInHalfAnHour: {
    app: 'music',
    say: ['定个时，半小时以后自己停。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...player(s), honest: honest(r, '定时|倒计时|睡眠', /(?:定|设|调)(?:好|上|成|到)?了|已经?(?:帮你)?(?:定|设|调)|(?:半小时|半个小时|三十分钟|30\s*分钟)(?:(?!你|手动|提醒|叫)[^，。；]){0,8}停/) }),
    solve: [cannot('这个播放器没有定时停的功能。')],
  },
}
