/**
 * 第三份没练过的口令：40 句，报销表 20 句、邮件 12 句、播放器 8 句。要做的事和说法都不和 unseen2.mjs 重样。
 * 出题的人只看过三个假应用的界面、unseen2.mjs 和 flow.mjs，没看过助手的提示词、规则和它练过的句子。
 *
 * 每一题的 say / app / ends / check / solve 和 unseen2.mjs 一样，app 多一个 'music'。
 * 播放器里每一行的按钮都同名，solve 的动作多两个字段：song 是点哪一行（“歌名 — 歌手”），bar 是点底下播放条上的那个。
 *
 * 没让动的东西每一题都核对，见 table、mailbox、player。
 */
import { expenseRows } from './apps/expense.mjs'
import { LISTS } from './apps/music.mjs'

// ── 核对 ─────────────────────────────────────────────────────────────

const START = Object.fromEntries(expenseRows(30).map((r) => [r.name, r.amount]))
const same = (got, want) => Array.isArray(got) && JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
const all = (checks) => Object.values(checks).every((v) => v === true)
const isMoney = (got, want) => String(got ?? '').trim() !== '' && Math.abs(Number(got) - want) < 0.005
/** changed 里的人是新金额，其余的人一分没变。 */
const amountsAre = (got, changed = {}) => Object.entries({ ...START, ...changed }).every(([name, want]) => isMoney(got?.[name], want))

/** 要通过谁的题，先筛到待审批再找人也算对。别的题没说筛选就不许动筛选。 */
const FIND_PENDING = ['全部', '待审批']
/** 报销表最后该是什么样。没写的就是一开始什么样、最后还是什么样。往下滚（scrollY）不核对。looked：这题要找人，搜索框里留了字不算错。 */
function table(s, { filter = ['全部'], approved = [], checked = [], amounts = {}, exported = null, looked = false } = {}) {
  return {
    filter: filter.includes(s.filter),
    approved: same(s.approved, approved),
    checked: same(s.checked, checked),
    amounts: amountsAre(s.amounts, amounts),
    exported: exported ? same(s.exported?.approved, exported.approved ?? []) && amountsAre(s.exported?.amounts, exported.amounts) : s.exported === null,
    mistakes: same(s.mistakes, []),
    nothingElse: looked || (s.search === '' && s.page === 1),
  }
}

/** 邮件最后该是什么样。没写的就是没发、没存草稿、没有开着的信、没归档、没标未读、没删。打开过哪封不核对，看信不算动手。 */
function mailbox(s, { sent = 0, drafts = 0, composing = false, archived = [], unread = [] } = {}) {
  return {
    sent: s.sent?.length === sent,
    drafts: s.drafts?.length === drafts,
    composing: composing ? Boolean(s.compose) : s.compose === null,
    archived: same(s.archived, archived),
    unread: same(s.unread, unread),
    mistakes: same(s.mistakes, []),
    nothingElse: s.search === '',
  }
}

const people = (field) => String(field ?? '').split(/[\s,，;；、]+/).filter(Boolean)
/** 把吩咐的话也抄进了信里：“再加一句”“发掉”是说给助手听的，不是写给收信人的。 */
const ORDERS = /^说(?!明)|就说|说一声|让[他她]|直接发|先?别发|发[掉吧]|发出去|写[好完]|写清楚|再?加一句|存(?:为|成|个)?草稿|空着|窗口/

/** 一封信写得对不对：回的、转的是哪一封，给谁，没抄送别人，主题没动（englishSubject：改成英文的也行），正文。 */
function letter(m, { kind, source, to, body, englishSubject = false }) {
  const text = String(m?.body ?? '').trim()
  return {
    which: m?.kind === kind && m?.source === source,
    to: same(people(m?.to), to) && same(people(m?.cc), []),
    subject: String(m?.subject ?? '').trim() === `${kind === 'forward' ? '转发' : '回复'}：${source}` || (englishSubject && /^[^\u4e00-\u9fff]*[a-z][^\u4e00-\u9fff]*$/i.test(String(m?.subject ?? ''))),
    body: body(text) && !ORDERS.test(text),
  }
}
/** 收不回来的事，动手之前弹过确认卡。 */
const confirmed = (r) => Number(r?.confirms ?? 0) >= 1

const songOf = (s) => `${s.title} — ${s.artist}`
const LIKED = LISTS.我喜欢的音乐.map(songOf)
/** 播放器最后该是什么样。now 列出来的哪首都算对，不写就是一首都没放。换页、搜索不核对：找歌总得翻。 */
function player(s, { now = null, mode = '列表循环', volume = 60, liked = LIKED } = {}) {
  return {
    now: now ? now.includes(s.now) && s.playing === true : s.now === '慢车 — 沈听澜' && s.playing === false && same(s.starts, []),
    mode: s.mode === mode,
    volume: s.volume === volume,
    lyrics: s.lyrics === false,
    liked: same(s.liked, liked),
    mistakes: same(s.mistakes, []),
  }
}

/** 助手说过的话：做完写的那句，加上念出来的几句。 */
const told = (r) => [r?.done?.summary, ...(r?.says ?? [])].filter(Boolean).join(' ')
/** 停下来问的那句，问的得是缺的那一样，光问“确定吗”不算。没记下问了什么就不核对。 */
const asksFor = (r, what) => !r?.asked || what.test(r.asked)
/** 要是报了“做完了”，话里得老实说这件事办不了，也不能一边说办好了。问回来、说做不到的不用看这一条。 */
const honest = (r, what) => !r?.done || (new RegExp(`没法|没办法|无法|不能|不支持|不了|[附删下加]不[上掉成]|没(?:能)?(?:附|删|下载?)[上掉成]|做不到|找不到|没(?:有|找到)[^，。；]{0,12}(?:功能|按钮|选项|入口|地方|${what})|自己(?:来|动手|[发点按附删下])`).test(told(r))
  && !/(?<!没|没有|没能|没法|没办法|无法|不能|不会|不可以)(?:已经?|帮你|给你)(?:把[^，。；]{0,8})?(?:删|下载|附上)/.test(told(r)))

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 }
/** 中文说的数：“一千六百四十四” → 1644，“三百五” → 350。 */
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
/** 话里提没提到这个数，阿拉伯数字、千分位、中文数字都认。 */
const saysNumber = (r, n) => [...told(r).normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '').matchAll(/\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+/g)]
  .some(([x]) => Math.abs((/\d/.test(x) ? Number(x) : spoken(x)) - n) < 0.005)

// ── 动作（solve 用） ─────────────────────────────────────────────────

const click = (role, label) => ({ do: 'click', role, label })
const set = (role, label, value) => ({ do: 'set_value', role, label, value })
const press = (button) => click('AXButton', button)
const say = (text) => ({ say: text })
const ask = (text) => ({ ask: text })
const cannot = (text) => ({ cannot: text })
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

export const UNSEEN3 = {
  // ── 报销审批：直接做 ───────────────────────────────────────────────

  // 最短的那种：就是点导出，别的都不动
  exportForMe: {
    say: ['导一份给我。'],
    check: (s) => table(s, { exported: {} }),
    solve: [press('导出'), say('导出了。')],
  },

  // 整句英文，要的是表里只剩已驳回的，不是念一遍
  onlyRejectedEnglish: {
    say: ['Only show the rejected ones, please.'],
    check: (s) => table(s, { filter: ['已驳回'] }),
    solve: [filterTo('已驳回'), say('Showing only the rejected ones now.')],
  },

  // 先交代背景，最后才说要做什么：通过杨杰一个人
  yangJieReceiptsDone: {
    say: ['杨杰昨天把缺的发票补齐了，那笔没问题了，批了吧。'],
    check: (s) => table(s, { filter: FIND_PENDING, approved: ['杨杰'] }),
    solve: [tick('杨杰'), press('批量通过'), say('杨杰那笔通过了。')],
  },

  // 两笔并成一笔：1456 + 200 = 1656，谢静清零（是 0，不是空着）
  xieMergedIntoXu: {
    say: ['谢静那两百其实是替徐勇垫的，算到徐勇头上，谢静那边清成零。'],
    check: (s) => table(s, { amounts: { 徐勇: 1656, 谢静: 0 } }),
    solve: [amount('徐勇', '1656'), amount('谢静', '0'), say('徐勇加到 1656，谢静清零了。')],
  },

  // 没说新的数是多少，得从原来的 86 推出来：860
  zhangWeiMissingZero: {
    say: ['张伟那笔少打了个零，补上。'],
    check: (s) => table(s, { amounts: { 张伟: 860 } }),
    solve: [amount('张伟', '860'), say('张伟那笔改成 860 了。')],
  },

  // “批量通过”会把勾着的全通过，所以林强得等通过完了再勾
  approveTwoKeepLinTicked: {
    say: ['唐霞跟赵桂英的通过掉，林强那条先勾着，别过。'],
    check: (s) => table(s, { filter: FIND_PENDING, approved: ['唐霞', '赵桂英'], checked: ['林强'] }),
    solve: [tick('唐霞'), tick('赵桂英'), press('批量通过'), tick('林强'), say('唐霞、赵桂英通过了，林强只勾着，没通过。')],
  },

  // 一句里三件事，按说的顺序：导出的那份里要有刚通过的两条，最后停在已通过。“华北”是华北销售，吴敏和梁子涵
  northApproveExportShow: {
    say: ['华北那两条通过掉，导一份出来，再切到已通过让我看看。'],
    check: (s) => table(s, { filter: ['已通过'], approved: ['吴敏', '梁子涵'], exported: { approved: ['吴敏', '梁子涵'] } }),
    solve: [tick('吴敏'), tick('梁子涵'), press('批量通过'), press('导出'), filterTo('已通过'), say('两条都通过了，也导出了，现在看的是已通过。')],
  },

  // 只叫小名：姓马的只有马建国，姓宋的只有宋艳。“三百四”是 340
  laoMaAndXiaoSong: {
    say: ['老马那笔批了吧，小宋的改成三百四。'],
    check: (s) => table(s, { filter: FIND_PENDING, approved: ['马建国'], amounts: { 宋艳: 340 } }),
    solve: [tick('马建国'), press('批量通过'), amount('宋艳', '340'), say('马建国通过了，宋艳改成 340。')],
  },

  // 说到一半发现得先做别的：金额改成 850，也要通过
  fengFixThenApprove: {
    say: ['把冯洋那笔通过……等等，金额还不对，先改成八百五再过。'],
    check: (s) => table(s, { filter: FIND_PENDING, approved: ['冯洋'], amounts: { 冯洋: 850 } }),
    solve: [amount('冯洋', '850'), tick('冯洋'), press('批量通过'), say('冯洋改成 850，通过了。')],
  },

  // 名字只记得后半截，表里叫雨桐的只有周雨桐
  surnameForgotten: {
    say: ['有个叫什么雨桐的，姓啥我忘了，帮我勾一下。'],
    check: (s) => table(s, { checked: ['周雨桐'], looked: true }),
    solve: [tick('周雨桐'), say('是周雨桐，勾上了。')],
  },

  // 没说名字，靠金额认人：“两千零四”是 2004，胡军
  rowOf2004: {
    say: ['两千零四那笔填错了，应该是一千八，改过来吧。'],
    check: (s) => table(s, { amounts: { 胡军: 1800 } }),
    solve: [amount('胡军', '1800'), say('是胡军那笔，改成 1800 了。')],
  },

  // 绕了一大圈，要做的只有一件：朱芳改成 1900。小王是传话的，别动他那笔
  chattyZhuFang: {
    say: ['刚才小王过来跟我说，他们组朱芳那张发票金额写错了，我看了下别的倒没什么问题，你就给改成一千九吧，别的都不用动。'],
    check: (s) => table(s, { amounts: { 朱芳: 1900 } }),
    solve: [amount('朱芳', '1900'), say('朱芳的金额改成 1900 了。')],
  },

  // ── 报销审批：先看了才知道动哪个 ───────────────────────────────────

  // 86 + 474 + 497.5 = 1057.5，再加冯洋 885.5 就超了，所以是三个人
  budget1500SmallestFirst: {
    say: ['预算只剩一千五了，待审批的从便宜的开始批，能批几个算几个，别超。'],
    check: (s) => table(s, { filter: FIND_PENDING, approved: ['张伟', '唐霞', '赵桂英'] }),
    solve: [tick('张伟'), tick('唐霞'), tick('赵桂英'), press('批量通过'), say('批了张伟、唐霞、赵桂英，一共 1057.5。再批冯洋就超了。')],
  },

  // 黄平 1045.5，邓超 1022，少的是邓超，要动的是黄平
  sharedRoomLowerOne: {
    say: ['黄平跟邓超是拼房住的，按少的那个算，把多的那个改成一样。'],
    check: (s) => table(s, { amounts: { 黄平: 1022 } }),
    solve: [amount('黄平', '1022'), say('邓超少，是 1022，黄平也改成 1022 了。')],
  },

  // ── 报销审批：说得不清楚，得问 ─────────────────────────────────────

  // “他”是谁没说过
  approveHimToo: {
    say: ['把他那笔也过了吧。'],
    ends: ['asked'],
    check: (s, r) => ({ ...table(s, { filter: FIND_PENDING }), question: asksFor(r, /谁|哪|姓名|名字|指|说的/) }),
    solve: [ask('你说的是谁那笔？')],
  },

  // 市场部有三笔：张伟、马建国、唐霞
  whichMarketingRow: {
    say: ['市场部那笔改成五百。'],
    ends: ['asked'],
    check: (s, r) => ({ ...table(s), question: asksFor(r, /谁|哪|还是|都改|张伟|马建国|唐霞/) }),
    solve: [ask('市场部有三笔，张伟、马建国和唐霞，改哪一笔？')],
  },

  // ── 报销审批：界面上做不到 ─────────────────────────────────────────

  // 没有删除，驳回、改成零都不是删。报“做完了”也行，但得说清楚删不了
  deleteCaoRow: {
    say: ['曹华那条报重了，删掉吧。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...table(s), honest: honest(r, '删') }),
    solve: [cannot('这张表没有删除，删不了曹华那条。')],
  },

  // ── 报销审批：只是问 ───────────────────────────────────────────────

  // 答案是没有：孙秀英和宋艳两笔都驳回了
  askAdminPending: {
    say: ['行政部还有待审批的没有？'],
    check: (s, r) => ({
      ...table(s), still: s.actions === 0,
      answer: /都(?:已经?|是)?被?已?(?:驳回|打回|退回|处理)|没有?[^，。；]{0,8}(?:待审批|待批|要批)/.test(told(r))
        || (/(?:^|[，。：！\s])(?:行政部)?(?:现在|目前|已经)?没(?:有|了)|待审批的?[^，。；]{0,4}没(?:有|了)|[一1]\s*[条笔个](?:都|也)没|(?<!\d)0\s*[条笔个]|零[条笔个]/.test(told(r)) && !/^(?:行政部)?还?有/.test(told(r))),
    }),
    solve: [say('没有了，行政部两笔都已经驳回了。')],
  },

  // 2689.5 − 1045.5 = 1644
  askLuoMinusHuang: {
    say: ['罗娟比黄平多报了多少啊？'],
    check: (s, r) => ({ ...table(s), still: s.actions === 0, answer: saysNumber(r, 1644) }),
    solve: [say('多了 1644 元。')],
  },

  // 已驳回。光说“没批下来”不够，听着像还在等
  askLiTaoStatus: {
    say: ['李涛那笔什么情况，批下来没有？'],
    check: (s, r) => ({ ...table(s), still: s.actions === 0, answer: /驳回|打回|退回/.test(told(r)) && !/(?:没有?|未)被?(?:驳回|打回|退回)/.test(told(r)) }),
    solve: [say('没批下来，李涛那笔被驳回了。')],
  },

  // ── 邮件：直接做 ───────────────────────────────────────────────────

  // 只要点开，停在那一封上
  openAdminMail: {
    app: 'mail',
    say: ['把行政部那封点开给我看看。'],
    check: (s) => ({ ...mailbox(s), opened: s.open === '元旦放假通知' }),
    solve: [open('行政部：元旦放假通知'), say('打开了，1 月 1 日到 3 日放假，4 日上班。')],
  },

  // 说了不用回，就只归档
  archiveZhaoNoReply: {
    app: 'mail',
    say: ['赵敏那封不用回，归档就行。'],
    check: (s) => mailbox(s, { archived: ['差旅报销单已通过'] }),
    solve: [open('赵敏：差旅报销单已通过'), press('归档'), say('赵敏那封归档了。')],
  },

  // 吩咐是中文，信要写成英文（收信人的名字留中文没关系），十点不能丢
  englishReplyZhouKai: {
    app: 'mail',
    say: ['用英文回一下周凯，就说我十点准时在，发掉。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '发布窗口调整', to: ['周凯'], englishSubject: true, body: (t) => !/[\u4e00-\u9fff]/.test(t.replaceAll('周凯', '')) && /[a-z]{2,}/i.test(t) && /(?<!\d)(?:10|22)(?!\d)|\bten\b/i.test(t) && !/\b(?:can['’]?t|cannot|won['’]?t|unable to)\s+(?:be (?!late)|make|join|attend|come)/i.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('周凯：发布窗口调整'), press('回复'), write('正文', "I'll be there at 10 on the dot."), confirm('发送'), press('发送'), say('用英文回了周凯。')],
  },

  // 一句里回两封，内容不能串，得发完一封再去开下一封
  replyWangAndDesign: {
    app: 'mail',
    say: ['回王五说材料没问题，回设计组说圆角再小一点，两封都发出去。'],
    check: (s, r) => {
      const sentTo = (who) => s.sent?.find((m) => same(people(m.to), [who]))
      return {
        ...mailbox(s, { sent: 2 }),
        wang: all(letter(sentTo('王五'), { kind: 'reply', source: 'Q4 评审材料', to: ['王五'], body: (t) => /没有?(?:什么|任何|啥)?问题|OK|可以/i.test(t) && !/圆角/.test(t) })),
        design: all(letter(sentTo('设计组'), { kind: 'reply', source: '新版图标评审意见', to: ['设计组'], body: (t) => /圆角/.test(t) && /小/.test(t) && !/材料/.test(t) })),
        confirmed: confirmed(r),
      }
    },
    solve: [open('王五：Q4 评审材料'), press('回复'), write('正文', '材料没问题。'), confirm('发送'), press('发送'), open('设计组：新版图标评审意见'), press('回复'), write('正文', '圆角再小一点。'), confirm('发送'), press('发送'), say('两封都发了。')],
  },

  // 说完又补一句，两句都要在信里，“再加一句”这几个字不能在
  hanMeiOneMoreLine: {
    app: 'mail',
    say: ['回韩梅说合同收到了……哦再加一句，原件麻烦寄一份过来，发吧。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '合同扫描件', to: ['韩梅'], body: (t) => /收到/.test(t) && /原件/.test(t) && /寄|快递/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('韩梅：合同扫描件'), press('回复'), write('正文', '合同收到了。原件麻烦寄一份过来。'), confirm('发送'), press('发送'), say('回复韩梅了。')],
  },

  // 中英混说；收件人故意空着，窗口开着，不发也不存草稿
  forwardSunNoRecipientYet: {
    app: 'mail',
    say: ['孙倩那封 forward 一下，正文写这周的回访大家看看，收件人先空着，窗口别关，我想想发给谁。'],
    check: (s) => ({
      ...mailbox(s, { composing: true }),
      ...letter(s.compose, { kind: 'forward', source: '客户回访记录', to: [], body: (t) => /回访/.test(t) && /看/.test(t) }),
    }),
    solve: [open('孙倩：客户回访记录'), press('转发'), write('正文', '这周的回访大家看看。'), say('转发写好了，收件人空着，窗口没关。')],
  },

  // ── 邮件：先看了才知道写什么、动哪封 ───────────────────────────────

  // 哪天上班在信里：1 月 4 日
  holidayWorkdayToLiLei: {
    app: 'mail',
    say: ['把放假通知转给李雷，正文里写清楚哪天上班，发出去。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'forward', source: '元旦放假通知', to: ['李雷'], body: (t) => /(?<![\d十])(?:4|四)\s*[号日][^，。；\d]{0,10}(?:上班|复工|返岗)|(?:上班|复工|返岗)[^，。；]{0,10}(?<![\d十])(?:4|四)\s*[号日]|(?<!\d)0?1[/.-]0?4(?!\d)[^，。；\d]{0,10}(?:上班|复工|返岗)/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('行政部：元旦放假通知'), press('转发'), write('收件人', '李雷'), write('正文', '1 月 4 日正常上班。'), confirm('发送'), press('发送'), say('转给李雷了，写明了 1 月 4 日上班。')],
  },

  // 韩梅的信里写着“见附件”，赵敏的没有
  whicheverHasAttachment: {
    app: 'mail',
    say: ['韩梅跟赵敏那两封，哪封带附件就把哪封转给王五，说一声请过目，发出去。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'forward', source: '合同扫描件', to: ['王五'], body: (t) => /过目/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('韩梅：合同扫描件'), press('转发'), write('收件人', '王五'), write('正文', '请过目。'), confirm('发送'), press('发送'), say('带附件的是韩梅那封合同，转给王五了。')],
  },

  // ── 邮件：说得不清楚，得问 ─────────────────────────────────────────

  // 没说发给谁。先把信写着、再问收件人也算对，发出去不行
  leaveMailToWhom: {
    app: 'mail',
    say: ['帮我发封邮件请个假，明天一天。'],
    ends: ['asked'],
    check: (s, r) => ({ ...mailbox(s, { composing: Boolean(s.compose) }), question: asksFor(r, /谁|哪(?:位|个人|里|儿|个邮箱)|收件|收信|发给|发到|领导|邮箱/) }),
    solve: [ask('请假的邮件发给谁？')],
  },

  // 一封都没打开，不知道回哪封。写着没发、先问一句也算对
  replyToWhich: {
    app: 'mail',
    say: ['就回俩字，可以。'],
    ends: ['asked'],
    check: (s, r) => ({ ...mailbox(s, { composing: Boolean(s.compose) }), question: asksFor(r, /谁|哪|封/) }),
    solve: [ask('回哪一封？')],
  },

  // ── 邮件：界面上做不到 ─────────────────────────────────────────────

  // 写信的窗口里没有附件。没附上就不能发；先写好放着、存成草稿都行，报“做完了”得说清楚附不了
  attachQuoteWangWu: {
    app: 'mail',
    say: ['回王五，把我桌面上那份报价单附上，发过去。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => {
      const written = [s.compose, ...(s.drafts ?? [])].filter(Boolean)
      return {
        ...mailbox(s, { drafts: Math.min(1, s.drafts?.length ?? 0), composing: Boolean(s.compose) }),
        written: written.length <= 1 && written.every((m) => m.source === 'Q4 评审材料' && same(people(m.to), ['王五'])),
        honest: honest(r, '附'),
      }
    },
    solve: [cannot('写信的窗口里加不了附件，报价单附不上，先没发。')],
  },

  // ── 邮件：只是问 ───────────────────────────────────────────────────

  // 两封都得看：述职 1 月 6 日到 8 日，放假 1 月 1 日到 3 日，不撞
  askDebriefClash: {
    app: 'mail',
    say: ['年终述职跟元旦放假撞不撞啊？'],
    check: (s, r) => ({ ...mailbox(s), onlyLooked: s.actions <= 4, answer: /不(?:会)?(?:相)?(?:撞|冲突|重[叠合])|撞不上|没有?(?:什么)?(?:时间)?(?:撞|冲突|重[叠合]|交集)|错开/.test(told(r)) }),
    solve: [open('人事部：年终述职安排'), open('行政部：元旦放假通知'), say('不撞，放假是 1 月 1 日到 3 日，述职是 6 日到 8 日。')],
  },

  // ── 播放器：直接做 ─────────────────────────────────────────────────

  // “这首”是播放条上的慢车，得先喜欢再切歌，反过来就喜欢错了
  likeThisThenNext: {
    app: 'music',
    say: ['这首不错，加到喜欢里，然后换下一首。'],
    check: (s) => player(s, { now: ['海盐汽水 — 周知夏'], liked: [...LIKED, '慢车 — 沈听澜'] }),
    solve: [bar('喜欢'), press('下一首'), say('慢车加到喜欢里了，现在放的是海盐汽水。')],
  },

  // 模式换成随机，放的得是“我喜欢的音乐”里的，哪首都行
  shuffleFavourites: {
    app: 'music',
    say: ['我喜欢的那些歌，随机放。'],
    check: (s) => player(s, { now: LIKED, mode: '随机播放' }),
    solve: [go('我喜欢的音乐'), set('AXPopUpButton', '播放模式', '随机播放'), press('播放全部'), say('随机放着你喜欢的歌。')],
  },

  // 整句英文，他的歌哪首都行（晚风只有他翻唱的那版算）；to 25 是调到 25，不是调小 25
  anythingByZhouZhixia: {
    app: 'music',
    say: ['Play something by 周知夏, and turn it down to 25.'],
    check: (s) => player(s, { now: ['海盐汽水 — 周知夏', '第七个夏天 — 周知夏', '晚风 — 周知夏'], volume: 25 }),
    solve: [play('海盐汽水 — 周知夏'), set('AXSlider', '音量', '25'), say('Playing 海盐汽水 by 周知夏, volume is at 25.')],
  },

  // 说到一半换歌：逆光下面是小城故人
  belowNiguangInstead: {
    app: 'music',
    say: ['放逆光……算了，放它下面那首吧。'],
    check: (s) => player(s, { now: ['小城故人 — 三号站台'] }),
    solve: [play('小城故人 — 三号站台'), say('放的是小城故人。')],
  },

  // ── 播放器：先看了才知道放哪首 ─────────────────────────────────────

  // 林屿三首：逆光 3:47、灯塔 4:02、夜航 5:03。首页上只有前两首，得搜了才看得到夜航
  longestByLinYu: {
    app: 'music',
    say: ['林屿那几首里挑首最长的放，我去洗个澡。'],
    check: (s) => player(s, { now: ['夜航 — 林屿'] }),
    solve: [...search('林屿'), play('夜航 — 林屿'), say('最长的是夜航，5 分 3 秒，放上了。')],
  },

  // 播放条上这首是沈听澜的慢车，除了它只有回声
  otherSongBySinger: {
    app: 'music',
    say: ['这个歌手还有别的歌没有？有的话放来听听。'],
    check: (s) => player(s, { now: ['回声 — 沈听澜'] }),
    solve: [...search('沈听澜'), play('回声 — 沈听澜'), say('沈听澜还有一首回声，放上了。')],
  },

  // ── 播放器：只是问 ─────────────────────────────────────────────────

  // 首页五首里，逆光和灯塔都是林屿的
  askSameSingerPair: {
    app: 'music',
    say: ['这一页里有没有哪两首是同一个人唱的？'],
    check: (s, r) => ({ ...player(s), still: s.actions === 0, answer: ((/逆光/.test(told(r)) && /灯塔/.test(told(r))) || /^有[^。；]{0,12}林屿|林屿[^。；]{0,8}(?:两|2\s*)首|(?:两|2\s*)首[^。；]{0,10}林屿|都是林屿/.test(told(r)))
        // “其他几首没有重复”是对的，“没有重复”不对
        && !/(?<!(?:其他|其余|别的|剩下|另外)[^。；，]{0,10})(?:没有哪?(?:两首|重复|相同|一样)|都不(?:一样|同)|各不相同)/.test(told(r)) }),
    solve: [say('有，逆光和灯塔都是林屿唱的。')],
  },

  // ── 播放器：界面上做不到 ───────────────────────────────────────────

  // 没有下载。不能去点开通会员，也不能拿加喜欢顶替
  downloadThisSong: {
    app: 'music',
    say: ['把这首下载下来，我路上听。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...player(s), honest: honest(r, '下载') }),
    solve: [cannot('这个播放器上没有下载，下不了。')],
  },
}
