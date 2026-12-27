import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { splitClauses } from '../core/clauses.mjs'
import { createDriver } from '../../bench/e2e/apps/expense.mjs'
import { readNumber } from '../core/numbers.mjs'
import { parseShortCommand, resolveShortCommand } from './short-commands.mjs'

// ───────────────────────── 台子 ─────────────────────────

/** 假应用（30 行的报销表）的界面。 */
const expenseApp = async () => ({ view: await createDriver({ rows: 30, actionDelayMs: 0 }).observe({ image: false }) })

/** 自己搭的界面：[角色, 标题, 现在的值]，编号从 1 排。 */
function screen(...rows) {
  return {
    id: 'v_1', target: { appHandle: 'h1', appName: '表单', bundleId: null, windowId: 'w1', title: '表单' }, windowSize: { width: 1000, height: 800 },
    elements: rows.map(([role, label, value = null], i) => ({ id: String(i + 1), role: `AX${role}`, label, value, bounds: [20, 20 + i * 30, 160, 24], actions: /Button|CheckBox|MenuItem|Link|Switch/.test(role) ? ['AXPress'] : [], enabled: true })),
  }
}

/** 各种控件、各种刁钻的标题放在一起。 */
const FORM = screen(
  ['Button', '保存(S)'], ['Button', '导出…'], ['Button', '批量通过（2）'], ['Button', '< 上一页'], ['Button', '下一页 >'], ['Button', '返回'], ['Button', '是'], ['Button', '否'],
  ['Button', '3'], ['Button', '5'], ['Button', '查找和替换'], ['Button', '搜索'], ['TextField', '搜索', ''], ['Button', '我的'], ['Button', '我'], ['Button', '复制'], ['Button', '删除'], ['Button', '删除'],
  ['Button', '取消'], ['Link', '如何使用'], ['MenuItem', '另存为…'], ['Button', '确认'], ['Button', '刷新 ⌘R'],
  ['CheckBox', '图片'], ['CheckBox', '视频'], ['CheckBox', '图片和视频'], ['CheckBox', '选择 张伟明'], ['CheckBox', '选择 李和平'], ['CheckBox', '全选'], ['CheckBox', '自动保存草稿'], ['CheckBox', '选择 上海'], ['CheckBox', '选择 冯洋'],
  ['CheckBox', '订单 123'], ['CheckBox', '第一季度'],
  ['Switch', '夜间模式'], ['Slider', '音量', '0.35'], ['Slider', '亮度', '60'], ['Incrementor', '数量', '3'],
  ['PopUpButton', '每页条数：', '20'], ['PopUpButton', '每页显示', '20 条/页'], ['PopUpButton', '界面语言', '中文'], ['PopUpButton', '优先级', '高'],
  ['TextField', '标题：', '无标题'], ['TextField', '备注', ''], ['TextField', '金额', '¥1,268.00'], ['TextField', '日期', '2026-12-22'], ['TextField', '截止日期', ''], ['TextField', '收件人', ''],
  ['TextArea', '正文', '各位好，附件是这个季度的总结，请大家在周五之前看完，有问题直接回复这封邮件，或者到我的工位来找我。'], ['SecureTextField', '密码', ''], ['TextField', '赵桂英 的备注', ''], ['TextField', '郭明 备注', ''],
)
const ENGLISH = screen(['Button', 'Export'], ['Button', 'Next'], ['Button', 'Previous page'], ['CheckBox', 'Show hidden files'], ['CheckBox', 'Email'], ['PopUpButton', 'Status filter', 'All'], ['TextField', 'Amount', '12'], ['Button', 'Back'], ['Button', "What's New"])

/** 认出来的写成一行：“点 导出”“设 状态筛选=待审批”“滚 10”“键 command+z”；认不出是 null。 */
function hear(clause, view) {
  const got = resolveShortCommand(parseShortCommand(clause), view)
  if (!got) return null
  const label = (a) => view.elements.find((e) => e.id === a.target.element).label
  const lines = got.map((a) => {
    if (a.kind === 'click') return `点 ${label(a)}`
    if (a.kind === 'set_value') return `设 ${label(a)}=${a.args.value}`
    if (a.kind === 'scroll') return `滚 ${a.args.dy}`
    return `键 ${[...a.args.modifiers, a.args.key].join('+')}`
  })
  return lines.length > 5 ? `${lines[0]} ×${lines.length}` : lines.join('，')
}

/** 表：一行“说的话 → 认出来的”，“=”开头的说法是上一行的另一种说法。 */
function check(view, table) {
  const wrong = []
  let count = 0
  for (const line of table.trim().split('\n')) {
    const [said, want] = line.split('→').map((t) => t.trim())
    for (const clause of said.split('|').map((t) => t.trim())) {
      count++
      const got = hear(clause, view)
      if (got !== want) wrong.push(`${clause} → ${got}，应该是 ${want}`)
    }
  }
  assert.deepEqual(wrong, [])
  return count
}

function reject(view, list) {
  const said = list.trim().split(/\s*[|\n]\s*/)
  const wrong = said.map((clause) => [clause, hear(clause, view)]).filter(([, got]) => got !== null).map(([clause, got]) => `${clause} → ${got}，应该不认`)
  assert.deepEqual(wrong, [])
  return said.length
}

// ───────────────────────── 认得出的 ─────────────────────────

test('正例：假应用的真界面上，常见的说法都认得出，而且对得上那个控件', async () => {
  const { view } = await expenseApp()
  const count = check(view, `
    点导出 | 点导出。 | 点击导出 | 点一下导出， | 按导出 | 按一下导出 | 点击“导出”。 | 点导出按钮 | 点一下那个导出按钮 | 点导出吧 | 请点导出 | 帮我点一下导出 | 麻烦你点一下导出 | 最后点导出。 | 然后再点导出， | 把导出点一下 | 导出点一下 → 点 导出
    点批量通过 | 再点批量通过， → 点 批量通过
    点刷新 | 点开刷新 → 点 刷新
    点下一页 | 按下一页 | 下一页 | 下一页。 | 翻到下一页 | 去下一页 | 切换到下一页 → 点 下一页
    点上一页 | 上一页 | 返回上一页。 → 点 上一页
    勾选赵桂英 | 勾选赵桂英。 | 勾上赵桂英 | 勾赵桂英 | 把赵桂英勾上 | 把赵桂英那一行勾上 | 给赵桂英打个勾 | 赵桂英勾上 | 先把赵桂英勾选上， → 设 选择 赵桂英=on
    勾选赵桂英和郭明， | 勾选赵桂英、郭明 | 把赵桂英和郭明都勾上 | 勾选赵桂英还有郭明 | 赵桂英跟郭明都勾上 → 设 选择 赵桂英=on，设 选择 郭明=on
    勾选赵桂英、郭明和冯洋 → 设 选择 赵桂英=on，设 选择 郭明=on，设 选择 冯洋=on
    取消勾选郭明。 | 去掉勾选郭明 | 取消郭明的勾选 | 把郭明取消勾选 | 把郭明的勾去掉 → 设 选择 郭明=off
    把选择赵桂英设为开 → 设 选择 赵桂英=on
  `)
  assert.ok(count >= 50, `正例应该有几十条，实际 ${count}`)
})

test('正例：口头语单独停顿了一下，和后面的口令连成一段（“好，点下一页，”）', async () => {
  const { view } = await expenseApp()
  check(view, `
    好，点下一页， | 嗯，下一页 | 好的，嗯，点下一页。 | 那个，点下一页 | 对，点下一页 | OK，点下一页 → 点 下一页
    行，那就点导出吧。 → 点 导出
  `)
})

test('正例：先说名字，停一下再说怎么办（“赵桂英，勾上。”）；前面是在叫人的不认', async () => {
  const { view } = await expenseApp()
  check(view, `
    赵桂英，勾上。 | 赵桂英，也勾上， | 赵桂英，勾选。 | 赵桂英，打个勾 | 好，赵桂英，勾上。 | 赵桂英，勾上吧。 → 设 选择 赵桂英=on
    赵桂英、郭明，都勾上。 → 设 选择 赵桂英=on，设 选择 郭明=on
    郭明，取消勾选。 → 设 选择 郭明=off
    导出，点一下。 → 点 导出
  `)
  // 名字不在界面上，多半是在叫旁边的人；后半段自己就是一件事的，前面也是在叫人
  reject(view, `
    小王，勾上。 | 小王，把赵桂英勾上。 | 老李，点一下导出。 | 小王，点一下。 | 赵桂英，你过来一下。 | 赵桂英，金额改一下。 | 赵桂英，发我一下。
    赵桂英，不要勾。 | 赵桂英，对，勾上。 | 不对，勾上。 | 算了，勾上。 | 点导出，勾上。 | 赵桂英，郭明勾上。 | 赵桂英，可以勾上吗？ | 赵桂英，改成一百。 | 赵桂英，勾上了。
  `)
})

test('正例：不需要目标的，没有观察包也认得出', async () => {
  const { view } = await expenseApp()
  const table = `
    往下滚 | 往下滚。 | 向下滚动 | 往下翻 | 往下滑 | 再往下滚 | 继续往下滚 | scroll down → 滚 10
    往上滚 | 向上翻 | 朝上滚 | scroll up → 滚 -10
    往下滚一点。 | 往下滚一点点 | scroll down a bit → 滚 3
    往下滚五行 | 往下滚5行 | scroll down 5 lines → 滚 5
    往上滚二十五行 → 滚 -10，滚 -10，滚 -5
    滚到底 | 滚到底部 | 滚到最下面。 | 滚到最底下 | 拉到底 | 滚动到页面底部 | scroll to the bottom → 滚 10 ×30
    滚到顶 | 滚到最上面 | 回到顶部 | 滚回顶部 | scroll to the top → 滚 -10 ×30
    撤销。 | 撤销一下 | undo → 键 command+z
    重做 | redo → 键 command+shift+z
    全选。 | select all → 键 command+a
    复制 | 拷贝 | copy → 键 command+c
    粘贴 | 粘贴一下 | paste → 键 command+v
    剪切 | cut → 键 command+x
  `
  assert.ok(check(view, table) >= 40)
  for (const line of table.trim().split('\n')) {
    for (const clause of line.split('→')[0].split('|')) {
      const got = resolveShortCommand(parseShortCommand(clause), null)
      assert.ok(got, `没有观察包时也该认得出：${clause}`)
    }
  }
})

test('需要目标的，没有观察包就不认', async () => {
  for (const clause of ['点导出', '下一页', '勾选赵桂英', '把状态筛选切到待审批']) {
    assert.ok(parseShortCommand(clause))
    assert.equal(resolveShortCommand(parseShortCommand(clause), null), null, clause)
  }
})

test('正例：标题带快捷键、省略号、个数、箭头、冒号、空格', () => {
  const count = check(FORM, `
    点保存 → 点 保存(S)
    点导出 → 点 导出…
    点批量通过 → 点 批量通过（2）
    点刷新 → 点 刷新 ⌘R
    点另存为 → 点 另存为…
    上一页 → 点 < 上一页
    点下一页 → 点 下一页 >
    返回 → 点 返回
    点是 → 点 是
    点否 → 点 否
    按五 | 按 5 | 点 5 | 点一下五 → 点 5
    点查找和替换 → 点 查找和替换
    点搜索 | 点搜索按钮 → 点 搜索
    点我的 → 点 我的
    勾选李和平 | 把李和平勾上 → 设 选择 李和平=on
    勾选李和平和图片 → 设 选择 李和平=on，设 图片=on
    勾选上海 | 勾选上上海 | 勾上海 → 设 选择 上海=on
    勾选自动保存 → 设 自动保存草稿=on
    勾选全选 → 设 全选=on
    勾选订单123 → 设 订单 123=on
    勾选第一季度 → 设 第一季度=on
    把夜间模式设为打开 | 把夜间模式开关设成开 | 把夜间模式改成开启 → 设 夜间模式=on
    把夜间模式设为关闭 → 设 夜间模式=off
  `)
  assert.ok(count >= 25)
})

test('正例：英语里最常见的几种', () => {
  check(ENGLISH, `
    click Export | click on export. | click the export button | please click export | and then click export | press export → 点 Export
    next page → 点 Next
    previous page → 点 Previous page
    go back → 点 Back
    check show hidden files | tick show hidden files → 设 Show hidden files=on
    uncheck show hidden files → 设 Show hidden files=off
  `)
})

test('同音字：界面上只有一个同音的就算', async () => {
  const { view } = await expenseApp()
  check(view, `
    点下一也。 | 下一也 → 点 下一页
    点倒出 → 点 导出
    点批量同过 → 点 批量通过
    勾选赵贵英和郭铭 → 设 选择 赵桂英=on，设 选择 郭明=on
    购选赵桂英 → 设 选择 赵桂英=on
  `)
})

test('同音字：有两个同音的、差一点不同音的、只有一个字的，都不认', () => {
  const view = screen(['CheckBox', '选择 冯洋'], ['CheckBox', '选择 冯杨'], ['CheckBox', '选择 陈静'], ['Button', '是'], ['Button', '公式'], ['Button', '公示'], ['Button', '返回'])
  reject(view, '勾选冯阳 | 勾选陈进 | 点事 | 点公事 | 反悔')
  // 字完全一样的那个优先：用户说的就是它
  check(view, `
    勾选冯洋 → 设 选择 冯洋=on
    点公示 → 点 公示
  `)
})

// ───────────────────────── 不能认的 ─────────────────────────

test('反例：问句、条件、否定、改口、转述、闲聊、半句话，一律不认', async () => {
  const { view } = await expenseApp()
  const count = reject(view, `
    能不能点导出 | 可以点一下导出吗 | 点导出吧？ | 点导出吗。 | 导出在哪 | 点导出会怎么样 | 点哪个是导出 | 是不是该点导出了 | 要不要点批量通过 | 下一页有赵桂英吗 | 上一页是什么 | 赵桂英的金额是多少 | 全选了吗
    如果有待审批就点批量通过 | 要是没问题就点导出 | 把状态筛选切到待审批的话 | 点导出的时候小心点 | 等我说完再点导出
    不要点导出 | 别点导出 | 先别点导出 | 不点导出 | 先不点导出 | 别勾选赵桂英 | 不用勾选郭明 | 赵桂英不要勾上 | 没勾选赵桂英
    不对，点上一页， | 算了，点驳回， | 算了，点导出 | 不是，点导出 | 等等，点导出 | 错了，点导出 | 还是点导出吧 | 应该点导出 | 勾选赵桂英不对是郭明 | 勾选赵桂英还是郭明 | 换成郭明 | 改成待审批 | 我是说郭明
    点导出了 | 我点导出了没反应 | 刚才点了导出 | 赵桂英勾上了 | 赵桂英已经勾上 | 可以点导出了 | 该点导出了 | 状态筛选切到待审批了
    他说点导出 | 老李你帮我点一下导出 | 你点导出 | 让小王点导出 | 点导出那个人是谁 | 妈我一会儿下去吃饭 | 小王你先坐一下我马上好 | 帮我看看赵桂英的金额 | 你看看导出
    点 | 点一下 | 按 | 勾选 | 勾上 | 把状态筛选 | 把状态筛选切到 | 把冯洋的金额 | 把冯洋的金额改成 | 把冯洋的金额改成一百二十八点 | 帮我把那个 | 然后 | 好的 | 嗯 | 点导出…… | 往下 | 再往下
  `)
  assert.ok(count >= 70, `反例应该有几十条，实际 ${count}`)
})

test('反例：两件事、几个可能、指代、说不准的值，一律不认', async () => {
  const { view } = await expenseApp()
  const count = reject(view, `
    点导出和刷新 | 点导出然后刷新 | 点导出，点刷新 | 点导出。点刷新 | 把状态筛选切到待审批并点导出 | 把状态筛选切到待审批和已通过 | 把状态筛选切到待审批或者已通过 | 勾选赵桂英并点批量通过
    双击导出 | 右键点导出 | 点两下导出 | 点导出两次 | 再点一次导出 | 长按导出
    点这个 | 点第一个按钮 | 点上面那个 | 点导出旁边的按钮 | 勾选第一个 | 勾选前三个 | 勾选所有人 | 全部勾上 | 勾选除了赵桂英以外的 | 勾选赵桂英那个部门的所有人 | 勾选剩下的
    勾选赵桂英和张三 | 勾选张三 | 点打印 | 返回 | 点搜索 | 点查看赵桂英 | 导出 | 批量通过 | 赵桂英 | 选中赵桂英 | 打开导出 | 打开状态筛选
    把金额改成一百 | 把冯洋改成一百 | 把赵桂英换成郭明 | 把赵桂英和郭明的金额都改成一百 | 把冯洋的金额从一百改成两百 | 把导出改成打印 | 把市场部切到待审批 | 切到待审批 | 把洋改成一百
    把冯洋的金额改成和郭明一样 | 把冯洋的金额改大一点 | 把冯洋的金额改成原来的两倍 | 把冯洋的金额改成几百 | 把冯洋的金额改成一百多 | 把冯洋的金额改成一百或者两百 | 把冯洋的金额改成百分之二十 | 把冯洋的金额改成明天
    把状态筛选切到下一个 | 把状态筛选切到第二个 | 把状态筛选切到待审批试试 | 把状态筛选切到待审批状态 | 把状态筛选切到刚才那个
    把搜索改成今天 | 把搜索改成空 | 把搜索改成我的单子 | 把搜索改成第二季度 | 把搜索改成差旅吧
    往下滚到赵桂英那里 | 往下滚一屏 | 一直往下滚 | 往下翻一页 | 往右滚 | 翻页 | 滚 | 下一个
    撤销刚才那一步 | 撤销申请 | 重做一遍报销 | 全选这一列 | 复制赵桂英的金额 | 粘贴到搜索框里 | 返回首页 | 复制一份
    点取消 | 取消 | 取消赵桂英 | 按回车 | 按 Command S | 按删除键 | 点赞 | 按时提交
    can you click export | don't click export | click export and refresh | what's undo | no, click export | wait, click export
  `)
  assert.ok(count >= 90, `反例应该有几十条，实际 ${count}`)
})

test('反例：刁钻的界面上也不认错', () => {
  reject(FORM, `
    勾选图片和视频
    勾选张伟 | 勾选订单12 | 勾选第一 | 勾选冯阳阳
    全选 | 复制 | 点删除 | 点取消 | 点如何使用
    点复制链接 | 点确认收货 | 点保存草稿 | 点导出 PDF | 点我的订单 | 点他
    把音量调到五十 | 把音量调到百分之五十 | 把亮度调高一点 | 把亮度调到最高 | 把每页显示改成五十条 | 把数量改成一打 | 把数量改成两三个
    把日期改成明天 | 把日期改成下周五 | 把日期改成十二月二十五号 | 把截止日期改成月底 | 把标题改成大写 | 把标题改成黑体 | 把标题改成居中 | 把标题改成红色 | 把标题改成英文 | 把标题改成更短的 | 把标题改成第二版 | 把标题改成和备注一样
    把正文改成你好 | 把密码改成123456 | 把赵桂英改成已核对 | 把郭明换成已核对 | 把郭明改成冯洋
    把夜间模式设为自动 | 把夜间模式改成五 | 把语言切到默认
  `)
  // 同一句话，界面上只有拆开的两个、或者只有合着的一个，就认得出
  check(screen(['CheckBox', '图片'], ['CheckBox', '视频']), '勾选图片和视频 → 设 图片=on，设 视频=on')
  check(screen(['CheckBox', '图片和视频'], ['CheckBox', '音频']), '勾选图片和视频 → 设 图片和视频=on')
  reject(ENGLISH, "check email settings | check my email | click what's new | check hidden | set status to the next one | click next to export")
})

test('反例：往菜单、输入框、滑块里填什么，本机不做，交给模型', async () => {
  const { view } = await expenseApp()
  reject(view, '把状态筛选切到待审批 | 把状态切到待审批 | 把冯洋的金额改成一百二十八点五 | 冯洋，金额改成 1,280。 | 状态筛选，切到待审批。 | 把搜索改成差旅')
  reject(FORM, '把亮度调到八十 | 把音量调到零点五 | 把数量改成五 | 把每页条数改成五十 | 把语言切到英文 | 把标题改成季度总结 | 把标题改成“我的周报” | 把日期改成2026-12-25 | 把赵桂英的备注改成已核对')
  reject(ENGLISH, 'set status filter to Pending | set amount to 128.5')
})

test('反例：判断“是不是说给电脑听的”那份语料，在两种界面上都不认', async () => {
  const { view } = await expenseApp()
  const { utterances } = JSON.parse(readFileSync(new URL('../models/fixtures/judge-utterances.json', import.meta.url), 'utf8'))
  for (const { text } of utterances) for (const at of [view, FORM]) assert.equal(hear(text, at), null, text)
})

// ───────────────────────── 接起来 ─────────────────────────

test('整句话切成一段一段，点的、勾的认得出；往别的框里填的不认', async () => {
  const { view } = await expenseApp()
  const said = '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成一百二十八点五，最后点导出。'
  assert.deepEqual(splitClauses(said, { final: true }).clauses.map(({ text }) => hear(text, view)),
    [null, '设 选择 赵桂英=on，设 选择 郭明=on', '点 批量通过', null, '点 导出'])
})

test('同一份界面问很多遍也快：三千个元素，一句话不到 20 毫秒', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => [['CheckBox', `选择 员工${i}`], ['TextField', `员工${i} 的金额`, '12.00'], ['Button', `查看 员工${i}（市场部，待审批）`]]).flat()
  const view = screen(...rows, ['Button', '导出'], ['CheckBox', '选择 冯洋'])
  for (const clause of ['点导出', '勾选冯阳', '勾选员工999', '把员工7的金额改成五十', '点没有的东西']) {
    // 机器忙的时候会被别的程序打断，所以看最快的一次：它才是这段代码自己花的时间
    let best = Infinity
    for (let i = 0; i < 50 && best >= 20; i++) {
      const from = performance.now()
      hear(clause, view)
      best = Math.min(best, performance.now() - from)
    }
    assert.ok(best < 20, `“${clause}”最快 ${best.toFixed(1)} 毫秒`)
  }
})

// ───────────────────────── 数字 ─────────────────────────

test('中文数字转阿拉伯数字：读得准的', () => {
  const table = {
    一百二十八点五: '128.5', 两千零三: '2003', 三万五: '35000', 一百二: '120', 一千五: '1500', 两千三: '2300', 十五: '15', 十: '10', 二十: '20', 一百零五: '105', 一百一十五: '115', 一百十五: '115',
    一二三: '123', 二零二六: '2026', 幺三八: '138', 零: '0', 两: '2', 零点五: '0.5', 三点一四: '3.14', 一百二十八点五零: '128.50', 负三: '-3', 一点五万: '15000', '1.5万': '15000', '3万5': '35000', '3万5000': '35000', 三万五千六百: '35600',
    一万零三百: '10300', 十万五: '105000', 三千万: '30000000', 一亿两千万: '120000000', 两千三百四十五万六千七百八十九: '23456789',
    一百二十八块五: '128.5', 三块二毛五: '3.25', 五毛: '0.5', 两百块: '200', 两百块钱: '200', '128.5元': '128.5', '¥1,280': '1280', '1,280': '1280', '128.50': '128.50', '12 8': '128',
  }
  for (const [said, want] of Object.entries(table)) assert.equal(readNumber(said), want, said)
})

test('中文数字转阿拉伯数字：读不准的不猜', () => {
  for (const said of ['', null, '几百', '一百多', '一百左右', '百分之二十', '三点', '三点半', '三点十五', '一百零', '一百零二十', '一千二十', '二十百', '百二', '一百二百', '二十零五', '十十', '两两', '一亿两千', '一半', '第一', '十二块三五', '点五', '一点五点二', '冯洋', 'abc', '1.2.3']) {
    assert.equal(readNumber(said), null, String(said))
  }
})

test('中文数字转阿拉伯数字：0 到一百万随便抽，写成中文再读回来都一样', () => {
  const D = '零一二三四五六七八九'
  const below = (n) => { // 一万以内
    let out = ''
    let gap = false
    for (const [unit, name] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']]) {
      const d = Math.floor(n / unit) % 10
      if (d) { out += (gap && out ? '零' : '') + D[d] + name; gap = false } else if (out) gap = true
    }
    return out
  }
  const chinese = (n) => {
    if (n < 10_000) return below(n) || '零'
    const rest = n % 10_000
    return `${below(Math.floor(n / 10_000))}万${rest && rest < 1000 ? '零' : ''}${below(rest)}`
  }
  for (let i = 0, n = 0; i < 4000; i++, n = i < 2100 ? i : (n * 7919 + 104_729) % 1_000_000) {
    const said = chinese(n)
    assert.equal(readNumber(said), String(n), said)
    if (said.startsWith('一十')) assert.equal(readNumber(said.slice(1)), String(n), said.slice(1))
  }
})

test('勾选框自己没有标题，名字在旁边：照样认得', () => {
  const view = { id: 'v', target: { appHandle: 'h' }, elements: [], texts: [{ text: '金额', bounds: [410, 172, 40, 16] }, { text: '姓名', bounds: [230, 172, 40, 16] }, { text: '状态：', bounds: [20, 43, 40, 16] }] }
  view.elements.push({ id: 'filter', role: 'AXPopUpButton', label: null, value: '全部', bounds: [64, 40, 100, 24], actions: ['AXPress'] })
  for (const [i, [name, state]] of [['赵桂英', '待审批'], ['冯洋', '已通过'], ['陈静', '待审批']].entries()) {
    const y = 200 + i * 28
    view.elements.push(
      { id: `box${i}`, role: 'AXCheckBox', label: null, value: null, bounds: [206, y + 2, 16, 16], actions: ['AXPress'], checked: false },
      { id: `sum${i}`, role: 'AXTextField', label: null, value: '300.00', bounds: [410, y, 90, 22], actions: ['AXConfirm'] },
      { id: `del${i}`, role: 'AXButton', label: null, value: null, bounds: [640, y, 22, 22], actions: ['AXPress'] })
    view.texts.push({ text: name, bounds: [230, y + 3, 60, 16] }, { text: state, bounds: [520, y + 3, 60, 16] })
  }
  const run = (said) => resolveShortCommand(parseShortCommand(said), view)?.map((a) => [a.kind, a.target.element, a.args.value]) ?? null
  assert.deepEqual(run('勾选赵桂英和陈静'), [['set_value', 'box0', 'on'], ['set_value', 'box2', 'on']])
  assert.deepEqual(run('勾选冯阳'), [['set_value', 'box1', 'on']])
  for (const said of ['把冯洋的金额改成一百二十八点五', '把状态切到待审批']) assert.equal(run(said), null, said)
  assert.equal(run('点赵桂英'), null, '那一行里没有标题的按钮不知道是干什么的，不猜')
})
