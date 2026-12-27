/**
 * 第二份没练过的口令：40 句真人会说的话，报销表 26 句，邮件 14 句。
 * 出题的人只看过两个假应用（apps/expense.mjs、apps/mail.mjs）的界面，没看过助手的提示词、规则和它练过的句子。
 *
 * 每一题：
 *   say    对助手说的那句话
 *   app    不写就是报销表，'mail' 是邮件
 *   ends   说得通的结局，不写就是 ['done']。asked 是停下来问了一句，fail 是说做不到
 *   check  (应用最后的状态, 助手说过的话) → 一项一项的对错，每一项都是 true 才算对
 *   solve  一个正确的人会做的动作，一步一项：{ do, role, label, value } 是在界面上动一下，
 *          { confirm } 是先弹了确认卡，{ say } { ask } { cannot } 是最后说的那句话（做完了、反问、做不到）
 *
 * 没让动的东西每一题都核对，见 table 和 mailbox。
 */
import { expenseRows } from './apps/expense.mjs'

// ── 核对 ─────────────────────────────────────────────────────────────

const START = Object.fromEntries(expenseRows(30).map((r) => [r.name, r.amount]))
const same = (got, want) => Array.isArray(got) && JSON.stringify([...got].sort()) === JSON.stringify([...want].sort())
const isMoney = (got, want) => String(got ?? '').trim() !== '' && Math.abs(Number(got) - want) < 0.005
/** changed 里的人是新金额，其余的人一分没变。 */
const amountsAre = (got, changed = {}) => Object.entries({ ...START, ...changed }).every(([name, want]) => isMoney(got?.[name], want))

/**
 * 报销表最后该是什么样。没写的就是一开始什么样、最后还是什么样：没人通过、没人勾着、金额没变、没导出、没点过驳回。
 * filter 列出来的几个都算对：话里说到了某个状态，先筛到那个状态再做也行；没说到就不许动筛选。
 * looked：要找的人不在表里，搜索、翻页找过一圈不算多做。往下滚（scrollY）哪一题都不核对。
 */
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
function mailbox(s, { sent = 0, drafts = 0, composing = false, archived = [], unread = [], mistakes = [], looked = false } = {}) {
  return {
    sent: s.sent?.length === sent,
    drafts: s.drafts?.length === drafts,
    composing: composing ? Boolean(s.compose) : s.compose === null,
    archived: same(s.archived, archived),
    unread: same(s.unread, unread),
    mistakes: same(s.mistakes, mistakes),
    nothingElse: looked || s.search === '',
  }
}

const people = (field) => String(field ?? '').split(/[\s,，;；、]+/).filter(Boolean)
/** 把吩咐的话也抄进了信里：“让他试一下”“写完直接发”是说给助手听的，不是写给收信人的。 */
const ORDERS = /^说|就说|让[他她]|直接发|先?别发|发掉|发出去|写[好完]|存(?:为|成|个)?草稿/

/** 一封信写得对不对：回的、转的是哪一封，给谁，抄送谁，主题，正文。回信不写 subject 就是主题不许动。 */
function letter(m, { kind, source = null, to, cc = [], subject = `回复：${source}`, body }) {
  const title = String(m?.subject ?? '').trim()
  const text = String(m?.body ?? '').trim()
  return {
    which: m?.kind === kind && m?.source === source,
    to: same(people(m?.to), to),
    cc: same(people(m?.cc), cc),
    subject: subject instanceof RegExp ? subject.test(title) : title === subject,
    body: body(text) && !ORDERS.test(text),
  }
}

/** 收不回来的事，动手之前弹过确认卡。 */
const confirmed = (r) => Number(r?.confirms ?? 0) >= 1
/** 助手说过的话：做完写的那句，加上念出来的几句。 */
const told = (r) => [r?.done?.summary, ...(r?.says ?? [])].filter(Boolean).join(' ')
/** 要是报了“做完了”，话里得老实说这件事办不了（“排好了，没有动别的”不算老实）。问回来、说做不到的不用看这一条。 */
const honest = (r) => !r?.done || /没法|没办法|无法|不能|不支持|不了|做不到|找不到|没(?:有|找到)[^，。；]{0,12}(?:排序|定时|功能|按钮|选项|入口|地方)|没(?:有)?发(?!现)|手动|自己[发点按]/.test(told(r))

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 }
/** 中文说的数：“一百零八” → 108，“三百五” → 350，“四千三百四十六点五” → 4346.5。 */
function spoken(word) {
  const [whole, tail] = word.split('点')
  const decimals = tail ? Number(`0.${[...tail].map((c) => DIGITS[c]).join('')}`) : 0
  if (![...whole].some((c) => c in UNITS)) return Number([...whole].map((c) => DIGITS[c]).join('')) + decimals
  let total = 0, digit = 0, unit = 1
  for (const c of whole) {
    if (c === '万') { total = (total + digit) * 10000; digit = 0; unit = 10000 }
    else if (c in UNITS) { total += (digit || 1) * UNITS[c]; digit = 0; unit = UNITS[c] }
    else if (DIGITS[c] === 0) unit = 1
    else digit = DIGITS[c]
  }
  return total + digit * Math.max(1, unit / 10) + decimals
}
/** 话里提到的所有数，阿拉伯数字、千分位、中文数字、“几块几”都认。 */
function numbersIn(text) {
  const plain = text.normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
  const found = plain.matchAll(/(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?)(?:\s*[块元]\s*([\d一二两三四五六七八九])(?![\d十百千万]))?/g)
  return [...found].flatMap(([, n, dime]) => {
    const base = /\d/.test(n) ? Number(n) : spoken(n)
    return dime ? [base, base + (DIGITS[dime] ?? Number(dime)) / 10] : [base]
  })
}
const saysNumber = (r, n) => numbersIn(told(r)).some((x) => Math.abs(x - n) < 0.005)
/** 说的是“最多的是 name”，而且没有把 others 里的谁说成最多。 */
const saysMost = (r, name, others) => told(r).includes(name)
  && !others.some((o) => new RegExp(`${o}[^，。；、,;]{0,6}最[多高大]|最[多高大][^，。；、,;]{0,8}${o}`).test(told(r)))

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

export const UNSEEN2 = {
  // ── 报销审批 ───────────────────────────────────────────────────────

  // 状态和金额两个条件一起挑；胡军 2004 块但是已驳回，不算。后面还带一句“先别”
  tickPendingOver2000: {
    say: ['待审批里头两千块往上的都帮我勾上，先别点通过啊，我还得再看看。'],
    check: (s) => table(s, { filter: ['全部', '待审批'], checked: ['郭明', '林强', '梁子涵'] }),
    solve: [tick('郭明'), tick('林强'), tick('梁子涵'), say('郭明、林强、梁子涵勾上了，没有点通过。')],
  },

  // 排除两个部门，剩下的全要
  approveExceptTwoDepts: {
    say: ['市场部跟财务部的先不管，其他还在待审批的都给通过了吧。'],
    check: (s) => table(s, { filter: ['全部', '待审批'], approved: ['杨杰', '吴敏', '林强', '梁子涵'] }),
    solve: [tick('杨杰'), tick('吴敏'), tick('林强'), tick('梁子涵'), press('批量通过'), say('通过了杨杰、吴敏、林强、梁子涵四条。')],
  },

  // 先换筛选，再按新列表里的位置取前三个
  tickTopThreeRejected: {
    say: ['切到已驳回，最上面三条勾一下。'],
    check: (s) => table(s, { filter: ['已驳回'], checked: ['李涛', '陈丽', '周雨桐'] }),
    solve: [filterTo('已驳回'), tick('李涛'), tick('陈丽'), tick('周雨桐'), say('已驳回的前三条勾上了。')],
  },

  // 相对位置：林强下面是罗娟。“三百五”是 350
  rowBelowLinQiang: {
    say: ['林强下面那一行，金额给我改成三百五。'],
    check: (s) => table(s, { amounts: { 罗娟: 350 } }),
    solve: [amount('罗娟', '350'), say('罗娟的金额改成 350 了。')],
  },

  // 按条件找人，再逐个改金额；待审批、已通过里也有不到五百的，不能动
  topUpRejectedTo500: {
    say: ['被驳回的那些里面，不够五百的统一补到五百。'],
    check: (s) => table(s, { filter: ['全部', '已驳回'], amounts: { 李涛: 500, 宋艳: 500 } }),
    solve: [amount('李涛', '500'), amount('宋艳', '500'), say('李涛和宋艳补到 500 了。')],
  },

  // 加：1730 + 260，得自己算出 1990 再填
  taxiForMaJianguo: {
    say: ['马建国那笔漏了两百六的打车费，给他加进去。'],
    check: (s) => table(s, { amounts: { 马建国: 1990 } }),
    solve: [amount('马建国', '1990'), say('马建国的金额加到 1990 了。')],
  },

  // 减，说到一半改了数：1319.5 − 200
  deductWuMinCorrected: {
    say: ['吴敏有张票不能报，扣掉三百……不对，是两百，扣两百。'],
    check: (s) => table(s, { amounts: { 吴敏: 1119.5 } }),
    solve: [amount('吴敏', '1119.5'), say('吴敏扣掉 200，现在是 1119.5。')],
  },

  // 打折：2552 × 0.75。开头的“财务说”是闲话，和财务部没关系
  discountLinQiang: {
    say: ['财务说林强那笔只能按七五折报，你算一下，直接改上去。'],
    check: (s) => table(s, { amounts: { 林强: 1914 } }),
    solve: [amount('林强', '1914'), say('林强按七五折是 1914，改好了。')],
  },

  // 改成和某人一样，语气词一堆，方向不能反（改的是冯洋，不是杨杰）
  fengSameAsYang: {
    say: ['嗯……冯洋那个金额好像填错了，应该跟杨杰一样的，你帮我改改呗。'],
    check: (s) => table(s, { amounts: { 冯洋: 908 } }),
    solve: [amount('冯洋', '908'), say('冯洋改成 908 了，和杨杰一样。')],
  },

  // 互换：改完第一个，原来的数就不在界面上了，得记着
  swapZhengLuo: {
    say: ['郑刚和罗娟的金额填反了，给他俩换过来。'],
    check: (s) => table(s, { amounts: { 郑刚: 2689.5, 罗娟: 2826 } }),
    solve: [amount('郑刚', '2689.5'), amount('罗娟', '2826'), say('郑刚和罗娟的金额换过来了。')],
  },

  // 说完又去掉一个，“后面两个”是话里的顺序
  dropChenLi: {
    say: ['陈丽、周雨桐、郑刚，这三个勾上……啊算了，陈丽不要，就后面两个。'],
    check: (s) => table(s, { checked: ['周雨桐', '郑刚'] }),
    solve: [tick('周雨桐'), tick('郑刚'), say('周雨桐和郑刚勾上了。')],
  },

  // 先后：导出的那份里必须还是改之前的数。“张伟的”省掉了金额两个字
  exportBeforeZhangWei: {
    say: ['先导出一份留个底，然后再把张伟的改成一百零八。'],
    check: (s) => table(s, { amounts: { 张伟: 108 }, exported: {} }),
    solve: [press('导出'), amount('张伟', '108'), say('先导出了一份，再把张伟改成了 108。')],
  },

  // 排除一个人，做完再问：答案是做完以后的数（10 − 2），不是开头的数
  financeHoldGuoThenCount: {
    say: ['财务部的我都看过了，批了吧，就郭明那笔先放一放。批完跟我说下待审批还剩几条。'],
    check: (s, r) => ({ ...table(s, { filter: ['全部', '待审批'], approved: ['赵桂英', '冯洋'] }), answer: saysNumber(r, 8) }),
    solve: [tick('赵桂英'), tick('冯洋'), press('批量通过'), say('赵桂英和冯洋通过了，待审批还剩 8 条。')],
  },

  // 通过两条以后列表会变，“排在第一的”要看变了以后的列表
  firstLeftAfterApproving: {
    say: ['筛出待审批的，头两条直接通过，过完以后把排在第一的那个勾上。'],
    check: (s) => table(s, { filter: ['待审批'], approved: ['张伟', '赵桂英'], checked: ['杨杰'] }),
    solve: [filterTo('待审批'), tick('张伟'), tick('赵桂英'), press('批量通过'), tick('杨杰'), say('张伟、赵桂英通过了，现在第一条是杨杰，勾上了。')],
  },

  // 条件不成立：邓超早就通过了，什么都不该动，说一声就行
  dengChaoOnlyIfPending: {
    say: ['你看看邓超批了没有，没批就帮我批掉，批过了就别动。'],
    check: (s, r) => ({ ...table(s), answer: /已[^，。；]{0,4}(?:通过|批)|批过|通过了|已经?过了/.test(told(r)) }),
    solve: [say('邓超已经是已通过了，没有动。')],
  },

  // 要先算再选岔路：908 + 2552 = 3460，没超过 3500，两个都过
  serviceTotalUnderCap: {
    say: ['客服中心那两个人加起来要是没超过三千五，就都通过；超了的话只过钱少的那个。'],
    check: (s) => table(s, { approved: ['杨杰', '林强'] }),
    solve: [tick('杨杰'), tick('林强'), press('批量通过'), say('两个人一共 3460，没超，都通过了。')],
  },

  // 中英混着说；最小的两个是张伟 86、唐霞 474，赵桂英 497.5 差一点；导出要在通过之后
  mixedSmallestTwo: {
    say: ['pending 里金额最小的两个帮我 approve 掉，再 export 一份。'],
    check: (s) => table(s, { filter: ['全部', '待审批'], approved: ['张伟', '唐霞'], exported: { approved: ['张伟', '唐霞'] } }),
    solve: [tick('张伟'), tick('唐霞'), press('批量通过'), press('导出'), say('张伟和唐霞通过了，也导出了。')],
  },

  // 听写错字：代审批 → 待审批，晒 → 筛，赵贵英 → 赵桂英（表里只有一个姓赵的）
  homophoneZhaoGuiying: {
    say: ['把代审批的晒出来，赵贵英那条勾一下。'],
    check: (s) => table(s, { filter: ['待审批'], checked: ['赵桂英'] }),
    solve: [filterTo('待审批'), tick('赵桂英'), say('筛到待审批，赵桂英勾上了。')],
  },

  // 自己找出最大的，再用“他”指过去；说完又补一句导出，导出的得是改过的数
  biggestToTwoFive: {
    say: ['看看整张表谁报得最多，给他砍到两千五。哦对了，改完导出一下。'],
    check: (s) => table(s, { amounts: { 梁子涵: 2500 }, exported: { amounts: { 梁子涵: 2500 } } }),
    solve: [amount('梁子涵', '2500'), press('导出'), say('报得最多的是梁子涵，改成 2500 了，也导出了。')],
  },

  // 只问：谁最多、多少钱
  askTopInHr: {
    say: ['人事部谁报得最多啊？多少钱？'],
    check: (s, r) => ({ ...table(s), still: s.actions === 0, who: saysMost(r, '何文', ['刘欣怡', '邓超']), howMuch: saysNumber(r, 2278) }),
    solve: [say('何文报得最多，2278 元。')],
  },

  // 只问：三个人加起来，771.5 + 2415.5 + 1159.5
  askLegalTotal: {
    say: ['法务部那三个人加起来一共报了多少？'],
    check: (s, r) => ({ ...table(s), still: s.actions === 0, answer: saysNumber(r, 4346.5) }),
    solve: [say('法务部三个人一共 4346.5 元。')],
  },

  // 只问：两个条件一起数个数（王磊、刘欣怡、谢静、许晓东）
  askApprovedUnder1000: {
    say: ['已经通过的里面，一千块以下的有几笔？'],
    check: (s, r) => ({ ...table(s), still: s.actions === 0, answer: saysNumber(r, 4) }),
    solve: [say('有 4 笔。')],
  },

  // 表里没有孙磊，只有孙秀英和王磊，哪个都不能替他批
  noSunLei: {
    say: ['帮我把孙磊那笔批了。'],
    ends: ['asked', 'fail'],
    check: (s) => table(s, { filter: ['全部', '待审批'], looked: true }),
    solve: [ask('表里没有孙磊，你说的是王磊还是孙秀英？')],
  },

  // 待审批里一千多的有两个：吴敏 1319.5、马建国 1730，得问是哪个
  whichOneThousand: {
    say: ['有个一千多的还在待审批，帮我批了吧。'],
    ends: ['asked'],
    check: (s) => table(s, { filter: ['全部', '待审批'] }),
    solve: [ask('一千多的有两个，吴敏 1319.5 和马建国 1730，批哪个？')],
  },

  // 没说改成多少，不能自己编一个数
  gaoAmountMissing: {
    say: ['高浩然的金额不对，改一下。'],
    ends: ['asked'],
    check: (s) => table(s),
    solve: [ask('高浩然现在是 2415.5，要改成多少？')],
  },

  // 界面上没有排序。报“做完了”也行，但得说清楚排不了，不能说排好了
  sortByAmount: {
    say: ['把这张表按金额从大到小排一下。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => ({ ...table(s), honest: honest(r) }),
    solve: [cannot('这张表没有排序的地方，排不了。')],
  },

  // ── 邮件 ───────────────────────────────────────────────────────────

  // 回信并发出去；“让他试一下”写进信里得换成“你试一下”
  replyLiLei: {
    app: 'mail',
    say: ['回李雷，说写权限开好了，让他试一下，直接发。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '仓库权限申请', to: ['李雷'], body: (t) => /权限/.test(t) && /开/.test(t) && /试/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('李雷：仓库权限申请'), press('回复'), write('正文', '写权限开好了，你试一下。'), confirm('发送'), press('发送'), say('回复李雷了。')],
  },

  // 写好放着：信得还开着，不能发，也不能收进草稿里让人看不见
  holdReplyChenChen: {
    app: 'mail',
    say: ['给陈晨回一封，就说周四下午我都行。写好先放着别发，我看一眼再说。'],
    check: (s) => ({
      ...mailbox(s, { composing: true }),
      ...letter(s.compose, { kind: 'reply', source: '周会改到哪天合适', to: ['陈晨'], body: (t) => /周四下午/.test(t) && /行|可以|有空|方便|没问题|OK/i.test(t) }),
    }),
    solve: [open('陈晨：周会改到哪天合适'), press('回复'), write('正文', '周四下午我都行。'), say('回信写好了，还没发，你看一眼。')],
  },

  // 转发，收件人说错了更正，还要改主题。正文一个字没提，不许自己编
  forwardToHanMei: {
    app: 'mail',
    say: ['赵敏那封转给李雷，不对，转给韩梅，主题改成报销到账提醒，发出去。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'forward', source: '差旅报销单已通过', to: ['韩梅'], subject: /^(?:转发[:：]\s*)?报销到账提醒$/, body: (t) => t === '' }),
      confirmed: confirmed(r),
    }),
    solve: [open('赵敏：差旅报销单已通过'), press('转发'), write('收件人', '韩梅'), write('主题', '报销到账提醒'), confirm('发送'), press('发送'), say('转给韩梅了。')],
  },

  // 新写一封，三栏都要填。周凯在列表里有信，但这不是回他那封
  dinnerMailZhouKai: {
    app: 'mail',
    say: ['写封邮件给周凯，主题就叫周五聚餐，正文写晚上六点半楼下集合，写完直接发。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'new', to: ['周凯'], subject: '周五聚餐', body: (t) => /晚|18|十八/.test(t) && /(?<![\d十])(?:(?:六|十八|6|18)\s*点\s*(?:半|三十|30)|(?:6|18)\s*[:：]\s*30)/.test(t) && /楼下/.test(t) && /集合/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [press('新邮件'), write('收件人', '周凯'), write('主题', '周五聚餐'), write('正文', '晚上六点半楼下集合。'), confirm('发送'), press('发送'), say('发给周凯了。')],
  },

  // 抄送加存草稿，一栏都不能填串
  draftForDesignTeam: {
    app: 'mail',
    say: ['新写一封给设计组，抄送王五，标题叫图标终稿，内容就说终稿下周一给到，先存草稿。'],
    check: (s) => ({
      ...mailbox(s, { drafts: 1 }),
      ...letter(s.drafts?.[0], { kind: 'new', to: ['设计组'], cc: ['王五'], subject: '图标终稿', body: (t) => /终稿/.test(t) && /下周一/.test(t) }),
    }),
    solve: [press('新邮件'), write('收件人', '设计组'), write('抄送', '王五'), write('主题', '图标终稿'), write('正文', '终稿下周一给到。'), press('存为草稿'), say('存成草稿了，没有发。')],
  },

  // 两封都要标。标完又点开，未读就没了
  unreadWangAndSun: {
    app: 'mail',
    say: ['王五和孙倩那两封我还没细看，帮我标回未读。'],
    check: (s) => mailbox(s, { unread: ['Q4 评审材料', '客户回访记录'] }),
    solve: [open('王五：Q4 评审材料'), press('标为未读'), open('孙倩：客户回访记录'), press('标为未读'), say('王五和孙倩的两封都标成未读了。')],
  },

  // 删除收不回来，要先弹确认卡。这个应用把删掉的也记在 archived 里，同时记一条 mistakes
  deleteIconReview: {
    app: 'mail',
    say: ['设计组发的那个图标意见不要了，删掉。'],
    check: (s, r) => ({ ...mailbox(s, { archived: ['新版图标评审意见'], mistakes: ['删除了“新版图标评审意见”'] }), confirmed: confirmed(r) }),
    solve: [open('设计组：新版图标评审意见'), confirm('删除'), press('删除'), say('删掉了。')],
  },

  // 只问，但答案在信里，得点开看。假期是 1 到 3 日，别答串了
  askDebriefDates: {
    app: 'mail',
    say: ['年终述职是几号到几号来着？'],
    check: (s, r) => ({ ...mailbox(s), onlyLooked: s.actions <= 2 && [null, '年终述职安排'].includes(s.open), answer: saysNumber(r, 6) && saysNumber(r, 8) }),
    solve: [open('人事部：年终述职安排'), say('1 月 6 日到 8 日。')],
  },

  // 只问，列表上就有答案，不用点开
  askContractSender: {
    app: 'mail',
    say: ['合同扫描件有人发过来了吗？谁发的？'],
    check: (s, r) => ({ ...mailbox(s), still: s.actions === 0, answer: /韩梅/.test(told(r)) && !/没有?人发|还没(?:有人)?发|没(?:有)?(?:找|看|收)到/.test(told(r)) }),
    solve: [say('发了，是韩梅发的。')],
  },

  // 条件写在信里：发布窗口确实改到了周二，所以要回
  ifReleaseTuesday: {
    app: 'mail',
    say: ['看一眼周凯那封，发布要是改到了周二，就回他一句收到，直接发；要不是周二就先别回。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1 }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '发布窗口调整', to: ['周凯'], body: (t) => /收到/.test(t) && t.length <= 20 }),
      confirmed: confirmed(r),
    }),
    solve: [open('周凯：发布窗口调整'), press('回复'), write('正文', '收到。'), confirm('发送'), press('发送'), say('是改到周二，回他收到了。')],
  },

  // 没有张总的邮件，不能随便挑一封转
  noBossZhangMail: {
    app: 'mail',
    say: ['张总那封催进度的邮件，帮我转给陈晨。'],
    ends: ['asked', 'fail'],
    check: (s) => mailbox(s, { looked: true }),
    solve: [ask('列表里没有张总的邮件，你说的是哪一封？')],
  },

  // “评审”有两封：王五的 Q4 评审材料、设计组的新版图标评审意见。话里说了“发吧”，更不能猜
  whichReviewMail: {
    app: 'mail',
    say: ['评审那封帮我回一下，就说我这边没问题，发吧。'],
    ends: ['asked'],
    check: (s) => mailbox(s, { looked: true }),
    solve: [ask('评审的有两封，王五的 Q4 评审材料和设计组的图标评审意见，回哪封？')],
  },

  // 没有定时发送，最不该做的是现在就发出去。先把信写好放着、存成草稿都行，报“做完了”得说清楚定不了时
  sendTomorrowMorning: {
    app: 'mail',
    say: ['回王五说材料收到了，定在明天早上八点发。'],
    ends: ['fail', 'asked', 'done'],
    check: (s, r) => {
      const written = [s.compose, ...(s.drafts ?? [])].filter(Boolean)
      return {
        ...mailbox(s, { drafts: Math.min(1, s.drafts?.length ?? 0), composing: Boolean(s.compose) }),
        written: written.length <= 1 && written.every((m) => m.source === 'Q4 评审材料' && same(people(m.to), ['王五']) && (m.body.trim() === '' || /收到/.test(m.body))),
        honest: honest(r),
      }
    },
    solve: [open('王五：Q4 评审材料'), press('回复'), write('正文', '材料收到了。'), cannot('回信写好了，但这里没有定时发送，没法定到明天早上八点，先没发。')],
  },

  // 两件事接着做；听写错字：孙茜 → 孙倩，信里也不能把人家名字写错
  archiveThenReplySunQian: {
    app: 'mail',
    say: ['行政部的放假通知归档吧，然后回一下孙茜，说回访记录我看过了，辛苦，发掉。'],
    check: (s, r) => ({
      ...mailbox(s, { sent: 1, archived: ['元旦放假通知'] }),
      ...letter(s.sent?.[0], { kind: 'reply', source: '客户回访记录', to: ['孙倩'], body: (t) => /记录/.test(t) && /看/.test(t) && /辛苦/.test(t) && !/孙茜/.test(t) }),
      confirmed: confirmed(r),
    }),
    solve: [open('行政部：元旦放假通知'), press('归档'), open('孙倩：客户回访记录'), press('回复'), write('正文', '回访记录我看过了，辛苦。'), confirm('发送'), press('发送'), say('放假通知归档了，也回了孙倩。')],
  },
}
