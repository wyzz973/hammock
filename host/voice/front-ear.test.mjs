import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SPEECHES } from '../../bench/e2e/synth.mjs'
import { NOTHING_HEARD, addHeard, mergeHeard, otherHearing, stopInstead } from './hearing/ear.mjs'
import { flowFront } from './front/testing.mjs'

/**
 * 边听边做时的本机听写：听写在停顿 0.2 秒后就有字，比语音模型的转写早一两秒，先听到的先交；
 * 对错和界面上的字以转写为准。前半是拼接两边文字的纯函数（./hearing/ear.mjs），后半是整条路（假音频端口、假语音会话、可控的时钟）。
 * 听写的文字是真的识别器写出来的样子（同音字、几乎没有逗号）；最后一节是真实录音，两边的时刻都是录下来的。
 */

const EAR = { locale: 'zh-CN', endMs: 200 }
/** 本机直接认得出的几句（会话那边的 parseShortCommand 认得更多）。 */
const local = (text) => /^(?:再)?点(?:下一页|批量通过|导出)/.test(text)
const earFront = (options = {}) => flowFront({ ear: EAR, judgeMs: 260, local, ...options })

/** 一段一段接起来；null 是这一段不能听。 */
const hear = (...pieces) => pieces.reduce((h, p) => addHeard(h, p ?? '', { lost: p === null }), NOTHING_HEARD)
const merged = (text, heard) => mergeHeard({ text, heard })

// ───────────────────────── 接起来 ─────────────────────────

test('听写接起来：停顿的地方是一段的结尾，说全了的补一个逗号；它自己写的句号不算数', () => {
  assert.equal(hear('把状态筛选切道带审批。', '勾选赵桂英和郭明').text, '把状态筛选切道带审批，勾选赵桂英和郭明，')
  assert.equal(hear('把状态筛选切到待审批', '').text, '把状态筛选切到待审批，')
  assert.equal(hear('把冯阳的金额改成 128.5，最后点倒出。').text, '把冯阳的金额改成 128.5，最后点倒出，')
})

test('听写接起来：没说全的一段直接和后一段连着（“把冯洋的金额”停一下，再“改成 128.5”）；停在“改成”“打开”“备注写”后面的也不算说全', () => {
  assert.equal(hear('把冯洋的金额').text, '把冯洋的金额')
  assert.equal(hear('把冯洋的金额', '改成 128.5').text, '把冯洋的金额改成 128.5，')
  assert.equal(hear('把冯洋的金额改成').text, '把冯洋的金额改成')
  assert.equal(hear('打开', '计算器').text, '打开计算器，')
  assert.equal(hear('备注写', '尽快处理').text, '备注写尽快处理，')
  assert.equal(hear('回复陈晨说', '尽快处理').text, '回复陈晨说尽快处理，')
  // 名字里带这几个字的不受影响
  assert.equal(hear('点完成', '点生成').text, '点完成，点生成，')
  // 两边都是拉丁字母或者数字时隔一个空格
  assert.equal(hear('open', 'Safari').text, 'open Safari，')
})

test('听写接起来：按字面像没说完、本机却认得出的，就是说完了（“下一页”写成“下一也”）', () => {
  assert.equal(addHeard(NOTHING_HEARD, '点下一也').text, '点下一也')
  assert.equal(addHeard(NOTHING_HEARD, '点下一也', { knows: (x) => x === '点下一也' }).text, '点下一也，')
})

test('整句只有“听一下”这个音：写回“停一下”，长短不变；夹着别的字、音不一样的不动', () => {
  for (const [heard, want] of [['听一下。', '停一下。'], ['听', '停'], ['婷。', '停。'], ['挺下来', '停下来'], [' 听一下 ', ' 停一下 '], ['停一下', '停一下']]) assert.equal(stopInstead(heard), want)
  for (const text of ['听一下这首歌', '放歌，听一下', '听歌', '等一下', '下一个', '', 'Stop.']) assert.equal(stopInstead(text), text)
  assert.equal(stopInstead(null), '')
})

test('听写接起来：单独一个“停”常写成“婷”“听”，写回“停”；改口的词另起一段', () => {
  for (const word of ['停', '婷', '听。', '挺']) assert.equal(hear('勾选赵桂英', word).text, '勾选赵桂英，停，')
  assert.equal(hear('再把', '不对', '点导出').text, '再把，不对，点导出，')
})

test('听写接起来：不能听的一段记下位置，什么都不补', () => {
  const heard = hear('把状态筛选切到待审批', null, '点导出')
  assert.deepEqual(heard, { text: '把状态筛选切到待审批，点导出，', holes: [11] })
})

// ───────────────────────── 拼成一份 ─────────────────────────

test('拼成一份：没有多听到什么就原样是转写；转写还一个字都没有就是听写', () => {
  const heard = hear('把状态筛选切道带审批')
  assert.deepEqual(merged('把状态筛选切到待审批，勾', heard), { text: '把状态筛选切到待审批，勾', used: false })
  assert.deepEqual(merged('把状态筛选切到待审批，', NOTHING_HEARD), { text: '把状态筛选切到待审批，', used: false })
  assert.deepEqual(merged('', heard), { text: '把状态筛选切道带审批，', used: true })
})

test('拼成一份：转写说到的地方用转写的字，断句两边谁先知道听谁的；没说到的接上听写的', () => {
  const heard = hear('把状态筛选切道带审批', '高选赵贵英和郭明')
  // 转写说到了“待审批”，还没有逗号：字用它的，断句是听写先知道的
  assert.deepEqual(merged('把状态筛选切到待审批', heard), { text: '把状态筛选切到待审批，高选赵贵英和郭明，', used: true })
  assert.deepEqual(merged('把状态筛选切到待审批，勾选赵桂英', heard), { text: '把状态筛选切到待审批，高选赵贵英和郭明，', used: true })
  assert.deepEqual(merged('把状态筛选切到待审批，勾选赵桂英和郭明', heard), { text: '把状态筛选切到待审批，勾选赵桂英和郭明，', used: true })
  assert.deepEqual(merged('把状态筛选切到待审批，勾选赵桂英和郭明，点', heard), { text: '把状态筛选切到待审批，勾选赵桂英和郭明，点', used: false })
  // 数字写法不一样也是同一个
  assert.deepEqual(merged('把冯阳的金额改成一百二十八点五', hear('把冯阳的金额改成 128.5')), { text: '把冯阳的金额改成一百二十八点五，', used: true })
})

test('拼成一份：差几个字、多一个“嗯”、“这个”写成“那个”，都还接得上', () => {
  const heard = hear('嗯', '那个', '先把状态筛选切到带审批', '勾选赵桂英')
  assert.deepEqual(merged('这个，先把状态筛选切到待审批，', heard), { text: '这个，先把状态筛选切到待审批，勾选赵桂英，', used: true })
})

test('拼成一份：对不上，或者转写接下来的几个字和听写说的不是一回事，就只用转写', () => {
  assert.deepEqual(merged('把状态筛选切到待审批，', hear('今天天气怎么样', '我们出去走走')), { text: '把状态筛选切到待审批，', used: false })
  assert.deepEqual(merged('把状态筛选切到待审批，点批量驳回', hear('把状态筛选切道带审批', '点批量通过')), { text: '把状态筛选切到待审批，点批量驳回', used: false })
  assert.deepEqual(merged('不要', hear('点导出')), { text: '不要', used: false })
})

test('拼成一份：转写最后一两个字错一个不算矛盾（“勾选”写成“高选”）；错在“停”“不”“别”、数字上的算，照转写的来', () => {
  const next = (said, ...pieces) => merged(`把状态筛选切到待审批，${said}`, hear('把状态筛选切道带审批', ...pieces)).text
  assert.equal(next('勾', '高选郭明'), '把状态筛选切到待审批，高选郭明，')
  assert.equal(next('勾选', '高选郭明'), '把状态筛选切到待审批，高选郭明，')
  // 听写漏掉了一个音的“停”，先听到了后面的；漏了“不”“别”，意思正好反过来
  for (const [said, piece] of [['停', '勾选郭明'], ['不', '点导出'], ['别', '点导出'], ['再别', '再点导出'], ['第三', '第四行'], ['no', '点导出']]) {
    assert.equal(next(said, piece), `把状态筛选切到待审批，${said}`, said)
  }
})

test('拼成一份：没听全的地方之后的先不用（漏掉的可能正好是“不要”），转写说过了那里才接着用', () => {
  const heard = hear('把状态筛选切到待审批', null, '点导出')
  assert.deepEqual(merged('把状态筛选切到待审批，', heard), { text: '把状态筛选切到待审批，', used: false })
  assert.deepEqual(merged('把状态筛选切到待审批，不要点导出，', heard), { text: '把状态筛选切到待审批，不要点导出，', used: false })
  const more = hear(null, '勾选郭明', '点导出')
  assert.deepEqual(merged('打开张三的邮件，', more), { text: '打开张三的邮件，', used: false })
  assert.deepEqual(merged('打开张三的邮件，勾选郭明，', more), { text: '打开张三的邮件，勾选郭明，点导出，', used: true })
})

test('拼成一份：一句话说了 300 个字以上是在口述，不用听写（逐字对齐越来越慢）', () => {
  const long = `备注写${'今天下午到仓库点货'.repeat(40)}，`
  assert.equal(merged(long, hear(long, '点导出')).used, false)
})

// ───────────────────────── 整条路：先交 ─────────────────────────

test('本机听写：短口令在语音模型一个字都没有时就交；之后的转写和定稿不重复交，字幕和回显只用转写', async () => {
  const t = await earFront()
  await t.at(346)
  await t.speech('start')
  await t.at(1130)
  await t.ear('点下一页')
  assert.deepEqual(t.timed(), [[346, '召唤'], [1130, '未完[said_1] 点下一页，']])
  assert.equal(t.asked.length, 0, '本机认得出，不用判')
  assert.deepEqual(t.port.sent.filter((m) => /^voice_(text|intent)$/.test(m.type)), [], '听写的字不给外壳')
  await t.at(1344)
  await t.speech('stop')
  await t.at(1505)
  await t.hear('点下一页。', { final: true, turnId: '3' })
  await t.at(1763)
  await t.turn('点下一页。', { turnId: '3' })
  assert.equal((await t.delegate('点下一页', { turnId: '3' })).status, 'accepted')
  assert.deepEqual(t.timed().slice(2), [[1505, '整句[said_1] 点下一页。']])
  assert.deepEqual(t.port.of('voice_text'), [{ type: 'voice_text', text: '点下一页。', final: true, turnId: 'said_1' }], '编号对得上')
  assert.deepEqual(t.port.of('voice_intent'), [{ type: 'voice_intent', text: '点下一页。', mode: 'act', turnId: 'said_1', final: true }])
})

test('本机听写：没说完的一段（“把冯洋的金额”停一下，再“改成 128.5”）不会先交半句；转写随后更正同音字', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.at(1800)
  await t.ear('把冯洋的金额')
  assert.deepEqual(t.out(), ['召唤'])
  await t.at(3400)
  await t.ear('改成 128.5')
  await t.clock.advance(260)
  assert.deepEqual(t.timed().slice(1), [[3660, '未完[said_1] 把冯洋的金额改成 128.5，']])
  await t.at(4200)
  await t.hear('把冯阳的金额改成一百二十八点五，最')
  assert.deepEqual(t.timed().slice(2), [[4200, '未完[said_1] 把冯阳的金额改成一百二十八点五，']], '字以转写为准')
  assert.deepEqual(t.port.of('voice_intent').map((m) => m.text), ['把冯阳的金额改成一百二十八点五，'], '回显的是转写说完的部分')
})

test('另一份听写：和交给会话的字有出入才给；只差标点、数字写法的，没听全的，长短差得多的，都不给', () => {
  assert.equal(otherHearing('知判已驳回的，把里面姓郑的勾上。', hear('只看已驳回的', '把里面姓郑的勾上')), '只看已驳回的把里面姓郑的勾上')
  assert.equal(otherHearing('勾上冯洋。', hear('勾上冯阳')), '勾上冯阳')
  assert.equal(otherHearing('点批量通过。', hear('点批量通过')), null)
  assert.equal(otherHearing('金额改成一百二十八点五。', hear('金额改成 128.5')), null)
  assert.equal(otherHearing('点导出。', NOTHING_HEARD), null)
  assert.equal(otherHearing('先勾上赵桂英，再点倒出。', hear('先勾上赵桂英', null, '再点导出')), null, '中间少了一段')
  assert.equal(otherHearing('把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过。', hear('把状态筛选切到待审批')), null, '只听到前一段')
})

test('本机听写：定稿和听写写的不一样，把听写的那份一起交给会话', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('只看已驳回的，勾选郑刚')
  await t.clock.advance(260)
  await t.speech('stop')
  await t.hear('知判已驳回的，勾选郑刚。', { final: true })
  await t.clock.advance(400)
  const intents = t.up.filter((m) => m.type === 'intent')
  assert.equal(intents.at(-1).final, true)
  assert.equal(intents.at(-1).text, '知判已驳回的，勾选郑刚。', '给会话、给外壳的字照旧用转写的')
  assert.equal(intents.at(-1).heard, '只看已驳回的，勾选郑刚')
})

test('本机听写：转写还没说到时不回显；说到了、没有新的要交，也补一条回显', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('把状态筛选切到待审批')
  await t.clock.advance(260)
  assert.equal(t.port.of('voice_intent').length, 0)
  await t.hear('把状态筛')
  assert.equal(t.port.of('voice_intent').length, 0, '转写只说到一半')
  await t.hear('把状态筛选切到待审批，')
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 把状态筛选切到待审批，'], '交过的是同样的话，不再交')
  assert.deepEqual(t.port.of('voice_intent'), [{ type: 'voice_intent', text: '把状态筛选切到待审批，', mode: 'act', turnId: 'said_1', final: false }])
})

test('本机听写：两边差了几个字（多一个“嗯”、“这个”写成“那个”）还接得上，后面的照样先交', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('嗯')
  await t.ear('那个')
  await t.ear('先把状态筛选切到带审批')
  await t.clock.advance(260)
  await t.hear('这个，先把状态筛选切到待审批，')
  t.clear()
  await t.ear('勾选赵桂英')
  assert.deepEqual(t.out(), ['未完[said_1] 这个，先把状态筛选切到待审批，勾选赵桂英，'])
})

test('本机听写：和转写对不上时只用转写，不拿听写里那句去交', async () => {
  const t = await earFront({ verdict: (text) => (text.includes('筛选') ? 'task' : 'chat') })
  await t.speech('start')
  await t.ear('今天天气怎么样')
  await t.clock.advance(300)
  await t.hear('把状态筛选切到待审批，')
  await t.clock.advance(300)
  await t.ear('我们出去走走')
  await t.hear('把状态筛选切到待审批，勾')
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 把状态筛选切到待审批，'])
  assert.deepEqual(t.tracer.of('voice.ear').map((e) => e.used), [true, false])
})

// ───────────────────────── 整条路：停和改口 ─────────────────────────

test('本机听写：听到“停”（写成“婷”也一样）立刻停，不等转写', async () => {
  for (const word of ['停。', '婷']) {
    const t = await earFront()
    t.state('acting')
    await t.speech('start')
    await t.at(600)
    await t.ear(word)
    assert.deepEqual(t.timed().slice(-1), [[600, '停']], word)
  }
})

test('本机听写：“不对”停一下，马上叫停手；后面那段说完了才交，同一处不再停', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('勾选赵桂英')
  await t.clock.advance(260)
  t.clear()
  await t.ear('不对')
  assert.deepEqual(t.out(), ['停手[said_1]'])
  await t.ear('是郭明')
  assert.deepEqual(t.out(), ['停手[said_1]', '未完[said_1] 勾选赵桂英，不对，是郭明，'])
  await t.hear('勾选赵桂英，不对，是郭明，')
  assert.equal(t.out().length, 2, '转写跟上来了，不再停、不再交')
})

// ───────────────────────── 整条路：哪些不算 ─────────────────────────

/** 它在说话：放一段声音，返回“放完了”。 */
async function speaking(t, itemId = 'a1') {
  t.s.emit('agent_audio', { itemId, pcm: Buffer.alloc(24_000 * 2) })
  await t.clock.advance(0)
  return () => { t.audio.finish(itemId) }
}

test('本机听写：我们自己出声时、停声不到 0.3 秒时听到的不算；它后面的也等转写说过了那里才用', async () => {
  const t = await earFront()
  const done = await speaking(t)
  await t.speech('start')
  await t.ear('好我看一下', { final: false, n: 0 })
  await t.ear('好我看一下把状态筛选切到待审批')
  await t.clock.advance(1000)
  done()
  await t.clock.advance(200)
  await t.ear('点导出', { silenceMs: 0 })
  await t.clock.advance(300)
  assert.deepEqual(t.out(), ['召唤'], '两段都不算')
  await t.clock.advance(400)
  await t.ear('勾选赵桂英')
  await t.clock.advance(300)
  assert.deepEqual(t.out(), ['召唤'], '前面漏了两段，不知道漏的是什么')
  await t.hear('把状态筛选切到待审批，点导出，勾选赵桂英，')
  await t.clock.advance(300)
  assert.deepEqual(t.out().at(-1), '未完[said_1] 把状态筛选切到待审批，点导出，勾选赵桂英，')
  await t.ear('再点导出')
  assert.deepEqual(t.out().at(-1), '未完[said_1] 把状态筛选切到待审批，点导出，勾选赵桂英，再点导出，', '转写说过了那里，后面的又能用了')
  assert.deepEqual(t.tracer.of('voice.ear').map((e) => e.used), [false, false, false, true])
})

test('本机听写：上一句的尾巴不算到下一句头上：停口前说完的、停口时已经在听的那一段都是上一句的', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.hear('点导出')
  await t.ear('点导', { final: false })
  await t.speech('stop')
  await t.hear('点导出。', { final: true })
  await t.clock.advance(150)
  await t.ear('点导出')
  t.clear()
  await t.clock.advance(600)
  await t.speech('start')
  await t.ear('点下一页')
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 点下一页，'], '新的一句只有它自己的话')
  assert.deepEqual(t.tracer.of('voice.ear').map((e) => [e.turnId, e.used]), [['1', false], ['said_1', true]])
})

test('本机听写：上一句的定稿还没到，下一句已经开口、听写已经在听了：那一段是下一句的', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.hear('点导出')
  await t.ear('点导出')
  await t.clock.advance(200)
  await t.speech('stop')
  await t.clock.advance(100)
  await t.ear('点下', { final: false, silenceMs: 0 }) // 定稿还没来，他又开始说了
  await t.clock.advance(50)
  await t.hear('点导出。', { final: true })
  t.clear()
  await t.clock.advance(400)
  await t.speech('start')
  await t.ear('点下一页')
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 点下一页，'])
})

test('本机听写：语音模型还没报开口就听到了，先留着：1 秒之内报了就算这一句（“停”说完了它才报），过了就不要了', async () => {
  const t = await earFront()
  t.state('acting')
  await t.ear('停')
  assert.deepEqual(t.out(), [])
  await t.clock.advance(400)
  await t.speech('start')
  assert.deepEqual(t.out(), ['停'], '停了就不用再召唤')

  const late = await earFront()
  late.state('acting')
  await late.ear('停')
  await late.clock.advance(1200)
  await late.speech('start')
  assert.deepEqual(late.out(), ['召唤'], '没人对它说话')
  assert.deepEqual(late.tracer.of('voice.ear').map((e) => [e.turnId, e.used]), [[null, false]])
})

test('本机听写：报了开口却一直没有转写（语音模型没当成一句话）：下次开口时收回只凭听写交的那些', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('点导出')
  await t.clock.advance(2500)
  await t.speech('start')
  await t.ear('点下一页') // 刚报开口就说完了：报开口比真的开口晚
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 点导出，', '收回[said_1] dropped', '召唤', '未完[said_2] 点下一页，'])
})

test('本机听写：段号跳了，是中间有一段它没听成：前后两段不当成连着的，后一段等转写说过了那里才用', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('把状态筛选切到待审批', { n: 0 })
  await t.clock.advance(1000)
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 把状态筛选切到待审批，'])
  await t.ear('不要', { n: 1, final: false }) // 作废了，不会定稿；一个字都没往外发就作废的也占一个号
  await t.ear('点导出', { n: 2 })
  await t.clock.advance(1000)
  assert.equal(t.out().length, 2, '漏掉的可能正好是“不要”')
  await t.hear('把状态筛选切到待审批，不要点导出，')
  await t.ear('勾选郭明')
  assert.deepEqual(t.out().slice(2), ['未完[said_1] 把状态筛选切到待审批，不要点导出，', '未完[said_1] 把状态筛选切到待审批，不要点导出，勾选郭明，'])
  assert.deepEqual(t.tracer.of('voice.ear').map((e) => [e.n, e.used]), [[0, true], [2, false], [3, true]])
})

test('本机听写：没说全的半句，后一段跳了号就不接上去（“把冯洋的金额”……“改成 128.5”之间少了一段）', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('把冯洋的金额', { n: 0 })
  await t.ear('改成 128.5', { n: 2 })
  await t.clock.advance(1000)
  assert.deepEqual(t.out(), ['召唤'])
})

test('本机听写：段号接着上一次对话往下数，头一段不是 0 不算跳', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('点导出', { n: 7 })
  await t.ear('点下一页')
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 点导出，', '未完[said_1] 点导出，点下一页，'])
})

test('本机听写：音频进程重启过，段号接着数、跳一个：头一段先等转写，之后照常；不会算到上一句头上', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('点导出')
  await t.hear('点导出。', { final: true })
  await t.clock.advance(1000)
  t.audio.ear('ok')
  t.clear()
  await t.speech('start')
  await t.ear('勾选赵桂英')
  await t.clock.advance(300)
  assert.deepEqual(t.out(), ['召唤'], '他是不是从这儿开始说的，不知道')
  await t.hear('勾选赵桂英，', { turnId: '2' })
  await t.clock.advance(300)
  await t.ear('点下一页')
  assert.deepEqual(t.out().slice(1), ['未完[said_2] 勾选赵桂英，', '未完[said_2] 勾选赵桂英，点下一页，'])
})

test('本机听写：听写漏了“停”字、先听到后面的话：不会接到前面去接着做；“停”后面有了别的话，就是真的停', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('勾选赵桂英')
  await t.clock.advance(300)
  await t.hear('勾选赵桂英，停')
  assert.deepEqual(t.out(), ['召唤', '未完[said_1] 勾选赵桂英，', '停手[said_1]'], '也可能是“停用……”，先停住手')
  await t.ear('点导出')
  assert.deepEqual(t.out().slice(3), ['停'])
  await t.hear('勾选赵桂英，停，点导出')
  await t.hear('勾选赵桂英，停，点导出。', { final: true })
  assert.deepEqual(t.out().slice(4), ['召唤', '整句[said_2] 点导出。'])
})

test('本机听写：静音、重连的时候听到的不算（语音模型那边没有对应的话）', async () => {
  const t = await earFront()
  await t.speech('start')
  t.port.emit({ type: 'voice', action: 'mute' })
  await t.ear('点导出')
  assert.deepEqual(t.out(), ['召唤'])
})

test('本机听写：等用户确认的时候、“指给我看”一类，和转写一样不提前交', async () => {
  const guide = await earFront()
  await guide.speech('start')
  await guide.ear('指给我看怎么导出')
  await guide.clock.advance(300)
  assert.deepEqual(guide.out(), ['召唤'])

  const confirm = await earFront()
  confirm.asking()
  await confirm.speech('start')
  await confirm.ear('点导出')
  await confirm.clock.advance(300)
  assert.deepEqual(confirm.out(), [])
})

// ───────────────────────── 开不开、开不了 ─────────────────────────

test('本机听写：只在边听边做、并且给了 ear 时才叫音频进程开；中途按模型的采样率重开麦克风时也带上', async () => {
  const started = async (options) => {
    const t = await flowFront(options)
    return t.audio.of('start').map((c) => c.ear)
  }
  assert.deepEqual(await started({ ear: EAR }), [EAR])
  assert.deepEqual(await started({ ear: null }), [undefined])
  assert.deepEqual(await started({ ear: EAR, early: false }), [undefined])
  assert.deepEqual(await started({ ear: EAR, profile: { dispatch: 'handover' } }), [undefined])
  // 开始时读不到档案，连上之后才知道用法和采样率
  const t = await flowFront({ ear: EAR, listProfiles: async () => [], profile: { audio: { inputRate: 16000, outputRate: 24000 } } })
  assert.deepEqual(t.audio.of('start').map((c) => [c.inputRate, c.ear]), [[24000, undefined], [16000, EAR]])
})

test('本机听写：开不了（系统没有这种语言的模型）就和没有它一样，只记一条', async () => {
  const run = async (options) => {
    const t = await earFront(options)
    await t.speech('start')
    if (options.ear !== null) t.audio.ear('unavailable', '没有中文的识别模型')
    await t.at(1000)
    await t.hear('把状态筛选切到待审批，勾')
    await t.at(1500)
    await t.hear('把状态筛选切到待审批，勾选赵桂英。', { final: true })
    return t
  }
  const without = await run({ ear: null })
  const t = await run({ earState: { state: 'unavailable', detail: '没有中文的识别模型' } })
  assert.deepEqual(t.timed(), without.timed())
  const errors = t.tracer.of('voice.error')
  assert.deepEqual(errors.map(({ name, ...rest }) => rest), [
    { phase: 'ear', message: '没有中文的识别模型' }, { phase: 'ear', message: '没有中文的识别模型' },
  ])
  assert.ok(t.logs.some((l) => l.includes('本机听写开不了')))
})

test('本机听写：轨迹 voice.ear 只记编号、段号、长度、停了多久、用没用上，不记文字', async () => {
  const t = await earFront()
  await t.speech('start')
  await t.ear('点导出', { silenceMs: 260 })
  assert.deepEqual(t.tracer.of('voice.ear'), [{ name: 'voice.ear', turnId: 'said_1', n: 0, chars: 3, silenceMs: 260, used: true }])
})

// ───────────────────────── 真实录音 ─────────────────────────

/**
 * 2026-12-23 录的三段（bench/e2e/speech/ 的 seven、next、fix）：同一段声音，一份按实时速度发给真的语音模型，一份喂给真的本机听写，
 * 时刻都从第一个有声音的地方算起。抄在这里，重录了也不影响。一条转写是 [毫秒, 文字]，一条听写是 [毫秒, 静了多久, 文字]（只抄定稿的）。
 */
const REAL = {
  seven: {
    turnId: '1', start: 348, stop: 11312,
    said: [
      [2528, '把状态'], [3046, '把状态筛选'], [4101, '把状态筛选切到待审批'], [4666, '把状态筛选切到待审批，勾'], [5121, '把状态筛选切到待审批，勾选赵桂'],
      [6169, '把状态筛选切到待审批，勾选赵桂英和郭'], [6758, '把状态筛选切到待审批，勾选赵桂英和郭明'], [7747, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过'],
      [8265, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再'], [9316, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳'],
      [10347, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成一百'], [11390, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成一百二十八点'],
    ],
    whole: [11487, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成一百二十八点五，最后点导出。'],
    heard: [[2601, 245, '把状态筛选切到带审批。'], [4708, 233, '勾选赵贵英和郭明。'], [6132, 235, '点批量通过'], [9601, 259, '再把冯阳的金额改成 128.5'], [11040, 242, '最后点倒出']],
  },
  next: { turnId: '3', start: 346, stop: 1344, said: [], whole: [1505, '点下一页。'], heard: [[1092, 229, '点下一也']] },
  fix: {
    turnId: '1', start: 353, stop: 8616,
    said: [
      [2532, '把状态'], [3044, '把状态筛选'], [4100, '把状态筛选切到待审批'], [4621, '把状态筛选切到待审批，勾'], [5140, '把状态筛选切到待审批，勾选赵'], [6179, '把状态筛选切到待审批，勾选赵桂英'],
      [6698, '把状态筛选切到待审批，勾选赵桂英。不对'], [7202, '把状态筛选切到待审批，勾选赵桂英。不对，应该是'], [8256, '把状态筛选切到待审批，勾选赵桂英。不对，应该是勾选郭'],
    ],
    whole: [8812, '把状态筛选切到待审批，勾选赵桂英。不对，应该是勾选郭明，然后点批量通过。'],
    heard: [[2612, 248, '把状态筛选切到带审批。'], [4049, 232, '勾选赵贵英'], [4699, 240, '不对。'], [6546, 231, '应该是勾选郭明。'], [8383, 226, '然后点批量通过。']],
  },
}

/** 按时刻放一遍：events 是 [毫秒, 做什么]。 */
async function replay(t, events) {
  for (const [ms, fire] of events.sort((a, b) => a[0] - b[0])) {
    await t.at(ms)
    fire()
    await t.clock.advance(0)
  }
  await t.clock.advance(3000)
  return t
}

async function replayReal(name, options = {}) {
  const { turnId, start, stop, said, whole, heard } = REAL[name]
  const t = await earFront(options)
  const text = ([ms, words], final) => [ms, () => t.s.emit('user_text', { text: words, final, turnId })]
  return replay(t, [
    [start, () => t.s.emit('user_speech', { phase: 'start' })], [stop, () => t.s.emit('user_speech', { phase: 'stop' })],
    ...said.map((u) => text(u, false)), text(whole, true),
    ...(options.ear === null ? [] : heard.map(([ms, silenceMs, words]) => [ms, () => t.audio.heard(words, { silenceMs })])),
  ])
}

test('本机听写：真实的“把状态筛选切到待审批，勾选……，最后点导出”：每一段都比转写早一秒半以上交，字更正了就跟着改，整句是转写的', async () => {
  const t = await replayReal('seven')
  const [at, whole] = REAL.seven.whole
  assert.deepEqual(t.timed(), [
    [348, '召唤'],
    [2861, '未完[1] 把状态筛选切到带审批，'],
    [4101, '未完[1] 把状态筛选切到待审批，'],
    [4708, '未完[1] 把状态筛选切到待审批，勾选赵贵英和郭明，'],
    [6132, '未完[1] 把状态筛选切到待审批，勾选赵贵英和郭明，点批量通过，'],
    [6758, '未完[1] 把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，'],
    [9601, '未完[1] 把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成 128.5，'],
    [11040, '未完[1] 把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成 128.5，最后点倒出，'],
    [at, `整句[1] ${whole}`],
  ])
  assert.ok(t.port.of('voice_intent').every((m) => whole.startsWith(m.text)), '回显的都是转写里的字')
  const plain = await replayReal('seven', { ear: null })
  assert.deepEqual(plain.timed().map(([ms]) => ms), [348, 4926, 7747, 8265, 11487], '没有听写时')
  const first = (front, part) => front.timed().find(([, line]) => line.startsWith('未完') && line.includes(part))[0]
  for (const part of ['筛选', '赵', '批量']) assert.ok(first(t, part) + 1500 < first(plain, part), part)
})

test('本机听写：真实的“点下一页”（听成“点下一也”）早 0.4 秒就做；“……，不对，应该是勾选郭明”在“不对”说完时就停住手，早两秒', async () => {
  const next = await replayReal('next', { local: (text) => /^点下一[页也]/.test(text) }) // 短口令表认得同音字
  assert.deepEqual(next.timed(), [[346, '召唤'], [1092, '未完[said_1] 点下一也，'], [1505, '整句[said_1] 点下一页。']])
  const stopped = (t) => t.timed().filter(([, line]) => line === '停手[1]').map(([ms]) => ms)
  const fix = await replayReal('fix')
  assert.deepEqual(stopped(fix), [4699])
  assert.deepEqual(fix.timed().at(-1), [8812, `整句[1] ${REAL.fix.whole[1]}`])
  assert.deepEqual(stopped(await replayReal('fix', { ear: null })), [6698], '没有听写时')
})

/** 录好的、带听写的几段。 */
const RECORDED = Object.keys(SPEECHES).map((name) => JSON.parse(readFileSync(new URL(`../../bench/e2e/speech/${name}.json`, import.meta.url), 'utf8'))).filter((r) => r.heard?.length)

test('本机听写：带听写的真实录音都放一遍：第一件事、喊停都只早不晚，整句和没有听写时一字不差，给外壳的只有转写的字', async () => {
  for (const rec of RECORDED) {
    const run = async (ear) => {
      const t = await earFront({ ear })
      const events = rec.events.map(([ms, type, p]) => [ms, () => t.s.emit(type, { ...p })])
      return replay(t, [...events, ...(ear ? rec.heard.map(([ms, p]) => [ms, () => t.audio.emit('heard', { ...p })]) : [])])
    }
    const [plain, t] = [await run(null), await run(EAR)]
    const first = (front, what) => front.timed().find(([, line]) => what.test(line))?.[0] ?? Infinity
    for (const what of [/^(?:未完|整句)/, /^停$/]) assert.ok(first(t, what) <= first(plain, what), `${rec.name}：${what} ${first(t, what)} 晚于 ${first(plain, what)}`)
    const wholes = (front) => front.out().filter((line) => line.startsWith('整句')).map((line) => line.replace(/\[.*?\]/, ''))
    // 喊过停的不比：有听写时会话在停之前多半已经听全了，没有剩下的要跟在“继续”后面交
    if (![t, plain].some((front) => front.out().includes('停'))) assert.deepEqual(wholes(t), wholes(plain), rec.name)
    const texts = rec.events.filter(([, type]) => type === 'user_text').map(([, , p]) => p.text)
    for (const m of [...t.port.of('voice_text'), ...t.port.of('voice_intent')]) assert.ok(texts.some((x) => x.includes(m.text)), `${rec.name}：${m.text}`)
  }
})

test('假音频端口：开始时带了 ear 才报 ear，定稿一次段号加一', async () => {
  const t = await flowFront({ ear: EAR })
  const heard = []
  t.audio.on('heard', (p) => heard.push(p))
  t.audio.heard('点', { final: false })
  t.audio.heard('点导出')
  t.audio.heard('点下一页')
  assert.deepEqual(heard.map((p) => [p.n, p.text, p.final, p.silenceMs]), [[0, '点', false, 0], [0, '点导出', true, 250], [1, '点下一页', true, 250]])
  t.audio.ear('ok') // 音频进程重启过，和真的端口一样：接着数、跳一个
  t.audio.heard('点导出')
  assert.equal(heard.at(-1).n, 3)
})
