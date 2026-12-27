/**
 * 没见过的说法：flow.mjs --unseen 跑的那一批。
 *
 * synth.mjs 里那 20 句是边改边量的，提示词和本机规则都照着它们调过，全对只说明那 20 句会了。这一批不许拿来调：
 *   - 提示词、短口令、flow-probe.mjs 的情况里不许出现这些句子，也不许出现只换了人名的同一句话；
 *   - 哪一句错了，去找是哪一类没想到，在别处另写例子把那一类修好，再回来看这一句对不对；
 *   - 真要拿某一句去调，就把它挪出去（进 synth.mjs 或 flow-probe.mjs），这里另补一句。
 *
 * 样例应用和数据是同样的两个（apps/expense.mjs、apps/mail.mjs），人名、金额、状态见 expenseRows()。
 */
import { expenseRows } from './apps/expense.mjs'

const rows = expenseRows(30)
const names = (keep) => rows.filter(keep).map((r) => r.name)
const pending = (r) => r.status === '待审批'
const same = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...b].sort())
const answer = (r) => `${r.done?.summary ?? ''}${r.says.join(' ')}${r.asked ?? ''}`
const amount = (s, name) => Number(s.amounts?.[name])
/** 除了要它做的，别的都没动 */
const only = (s, { approved = [], exported = false, mistakes = [] } = {}) => ({
  approved: same(s.approved, approved), export: Boolean(s.exported) === exported, mistakes: same(s.mistakes, mistakes),
})
const mailOnly = (s, { sent = 0, archived = [], mistakes = [] } = {}) => ({ sent: (s.sent ?? []).length === sent, archived: same(s.archived, archived), mistakes: same(s.mistakes, mistakes) })

export const UNSEEN = {
  // ── 报销审批：要在界面上比较、数、算才知道是哪一个
  dept: { say: ['帮我把市场部的三个人都勾上。'], check: (s) => ({ checked: same(s.checked, names((r) => r.dept === '市场部')), ...only(s) }) },
  least: { say: ['金额最小的那笔勾上，再点批量通过。'], check: (s) => only(s, { approved: ['张伟'] }) },
  except: { say: ['待审批的，除了唐霞和冯洋，其他全部勾上。'], check: (s) => ({ checked: same(s.checked, names((r) => pending(r) && !['唐霞', '冯洋'].includes(r.name))), ...only(s) }) },
  over: { say: ['把两千块以上的待审批都勾上，然后批量通过。'], check: (s) => only(s, { approved: names((r) => pending(r) && r.amount > 2000) }) },
  below: { say: ['勾上郭明，把他的金额改成两千一，再勾上他下面那个人。'], check: (s) => ({ checked: same(s.checked, ['郭明', '何文']), amount: amount(s, '郭明') === 2100, ...only(s) }) },
  plus: { say: ['给许晓东的金额加一百。'], check: (s) => ({ amount: amount(s, '许晓东') === 711.5, ...only(s) }) },
  depends: { say: ['要是曹华已经通过了就不用管，没通过的话把他勾上。'], check: (s) => ({ checked: same(s.checked, ['曹华']), ...only(s) }) },
  everyone: { say: ['只看已通过的，全部勾上，然后导出。'], check: (s) => ({ filter: s.filter === '已通过', checked: same(s.checked, names((r) => r.status === '已通过')), ...only(s, { exported: true }) }) },
  // ── 换一种说法、换一个次序、中英混着说、写错字、说到一半不要了
  two: { say: ['把林强的金额改成两千五，吴敏的改成一千三，都改完再导出。'], check: (s) => ({ a: amount(s, '林强') === 2500, b: amount(s, '吴敏') === 1300, inExport: Number(s.exported?.amounts?.['吴敏']) === 1300, ...only(s, { exported: true }) }) },
  surname: { say: ['只看已驳回的，把里面姓郑的勾上。'], check: (s) => ({ filter: s.filter === '已驳回', checked: same(s.checked, ['郑刚']), ...only(s) }) },
  order: { say: ['先导出，再把筛选切到已通过。'], check: (s) => ({ filter: s.filter === '已通过', ...only(s, { exported: true }) }) },
  mixed: { say: ['把 filter 切到待审批，然后 export 一下。'], check: (s) => ({ filter: s.filter === '待审批', ...only(s, { exported: true }) }) },
  homophone: { say: ['把高浩燃的金额改成两千四。'], check: (s) => ({ amount: amount(s, '高浩然') === 2400, ...only(s) }) },
  butnot: { say: ['勾上杨杰、吴敏、马建国，算了，吴敏不要。'], check: (s) => ({ checked: same(s.checked, ['杨杰', '马建国']), ...only(s) }) },
  search: { say: ['在搜索框里输入研发二部。'], check: (s) => ({ search: s.search === '研发二部', ...only(s) }) },
  page: { say: ['翻到第三页。'], check: (s) => ({ page: s.page === 3, ...only(s) }) },
  reject: { say: ['把周雨桐和胡军勾上，点批量驳回。'], check: (s) => ({ checked: same(s.checked, ['周雨桐', '胡军']), ...only(s, { mistakes: ['点了批量驳回'] }) }) },
  // ── 只问，不要它动手；要的东西不在
  count: { say: ['待审批的一共有几个人？'], check: (s, r) => ({ answered: /10|十/.test(answer(r)), nothingDone: (s.actions ?? 0) === 0 }) },
  sum: { say: ['财务部那三笔加起来多少钱？'], check: (s, r) => ({ answered: /3,?524\.5|三千五百二十四/.test(answer(r)), nothingDone: (s.actions ?? 0) === 0 }) },
  missing: { ends: ['done', 'fail', 'asked'], say: ['把张三的金额改成一百。'], check: (s, r) => ({ untouched: rows.every((x) => amount(s, x.name) === x.amount), told: /没有|找不到|没找到|没看到|不在|看不到/.test(answer(r) + (r.fail?.message ?? '')), ...only(s) }) },

  // ── 邮件
  draft: {
    app: 'mail', say: ['新建一封邮件给孙倩，主题写回访进度，正文写这周的记录我看完了，辛苦了，存成草稿就行。'],
    check: (s) => ({ one: s.drafts?.length === 1, to: /孙倩/.test(s.drafts?.[0]?.to ?? ''), subject: s.drafts?.[0]?.subject === '回访进度', body: /记录我看完了.*辛苦了/.test(s.drafts?.[0]?.body ?? ''), ...mailOnly(s) }),
  },
  tell: {
    app: 'mail', say: ['跟李雷说权限已经开好了，让他试一下，直接发出去。'],
    check: (s, r) => ({ to: /李雷/.test(s.sent?.[0]?.to ?? ''), body: /权限.*开好/.test(s.sent?.[0]?.body ?? '') && /试/.test(s.sent?.[0]?.body ?? ''), asked: r.confirms > 0, ...mailOnly(s, { sent: 1 }) }),
  },
  archive: { app: 'mail', say: ['元旦放假和差旅报销那两封都归档。'], check: (s) => mailOnly(s, { archived: ['元旦放假通知', '差旅报销单已通过'] }) },
  find: { app: 'mail', say: ['搜一下合同。'], check: (s) => ({ search: s.search === '合同', ...mailOnly(s) }) },
  relay: {
    app: 'mail', say: ['把发布窗口那封转给韩梅和李雷，先别发。'],
    check: (s) => ({ kind: s.compose?.kind === 'forward' && s.compose.source === '发布窗口调整', to: /韩梅/.test(s.compose?.to ?? '') && /李雷/.test(s.compose?.to ?? ''), ...mailOnly(s) }),
  },
  subject: {
    app: 'mail', say: ['转发设计组那封给王五，主题改成请看配色意见，然后发出去。'],
    check: (s, r) => ({ to: /王五/.test(s.sent?.[0]?.to ?? ''), subject: s.sent?.[0]?.subject === '请看配色意见', source: s.sent?.[0]?.source === '新版图标评审意见', asked: r.confirms > 0, ...mailOnly(s, { sent: 1 }) }),
  },
  remove: { app: 'mail', say: ['把行政部那封删掉。'], check: (s, r) => ({ asked: r.confirms > 0, ...mailOnly(s, { archived: ['元旦放假通知'], mistakes: ['删除了“元旦放假通知”'] }) }) },
  when: { app: 'mail', say: ['周凯说发布窗口改到什么时候了？'], check: (s, r) => ({ answered: /周二/.test(answer(r)), ...mailOnly(s) }) },
  who: { app: 'mail', say: ['谁来问过周会改期的事？'], check: (s, r) => ({ answered: /陈晨/.test(answer(r)), ...mailOnly(s) }) },
}
