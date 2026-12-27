import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SPEECHES } from '../../bench/e2e/synth.mjs'
import { JUDGE_TIMEOUT_MS } from './front/early-dispatch.mjs'
import { SPEAK_PREFIX } from './front/instructions.mjs'
import { flowFront, setupFront } from './front/testing.mjs'
import { fakeProfile } from './testing/fake-session.mjs'

/**
 * 边听边做：用户还在说，说完的分句就交给会话（contract “语音前台”的“边听边做”）。
 * 假语音会话、假外壳、可控的时钟。会话那边只按契约的消息来回，不依赖它的内部实现。
 */

const FILTER = '把状态筛选切到待审批，'
const PICK = '勾选赵桂英和郭明，'
const APPROVE = '点批量通过，'

// ───────────────────────── 什么时候启用 ─────────────────────────

test('边听边做：early 没打开、档案的 dispatch 不是 transcript，两种情况都等它交，不分段', async () => {
  // early 没打开：不召唤、不分段，等 user_turn 判完才交，交的不带 turnId，发给外壳的也不带新字段
  const off = await flowFront({ early: false })
  await off.speech('start')
  await off.hear(`${FILTER}勾`)
  assert.deepEqual(off.out(), [])
  assert.equal(off.asked.length, 0)
  await off.hear('把状态筛选切到待审批，勾选赵桂英。', { final: true })
  await off.turn('把状态筛选切到待审批，勾选赵桂英。')
  assert.deepEqual(off.out(), ['召唤', '整句 把状态筛选切到待审批，勾选赵桂英。'])
  assert.deepEqual(off.up.at(-1), { type: 'intent', text: '把状态筛选切到待审批，勾选赵桂英。', final: true, source: 'voice', mode: 'act' })
  assert.deepEqual(off.port.of('voice_text')[0], { type: 'voice_text', text: `${FILTER}勾`, final: false })
  assert.deepEqual(off.port.of('voice_intent'), [{ type: 'voice_intent', text: '把状态筛选切到待审批，勾选赵桂英。', mode: 'act' }])
  assert.equal(off.locals.length, 0)
  assert.equal(off.tracer.of('voice.clause').length, 0)

  const handover = await flowFront({ profile: { dispatch: 'handover' } })
  await handover.speech('start')
  await handover.hear(`${FILTER}勾`)
  await handover.hear(`${FILTER}勾选赵桂英。`, { final: true })
  await handover.turn(`${FILTER}勾选赵桂英。`)
  assert.deepEqual(handover.out(), [], '只等模型自己交')
})

test('刚点开对话就让会话准备（summon）：先开麦克风，不等语音模型接通；没启用边听边做、手上有事、外壳不在时不发', async () => {
  const MOSS = fakeProfile({ dispatch: 'transcript', capabilities: { fullDuplex: true, verbatim: true } })
  const t = setupFront({ profile: MOSS, early: true, createSession: () => new Promise(() => {}) }) // 语音模型一直没接通
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.notEqual(t.front.state, 'live')
  assert.deepEqual(t.up, [{ type: 'summon' }])
  assert.ok(t.order.indexOf('audio:start') >= 0 && t.order.indexOf('audio:start') < t.order.indexOf('up:summon'))

  const off = setupFront({ profile: MOSS, early: false })
  await off.live()
  assert.deepEqual(off.up.filter((m) => m.type === 'summon'), [])

  const busy = setupFront({ profile: MOSS, early: true })
  busy.state('acting')
  await busy.live()
  assert.deepEqual(busy.up.filter((m) => m.type === 'summon'), [])

  const gone = setupFront({ profile: MOSS, early: true })
  gone.port.alive = false
  await gone.live()
  assert.deepEqual(gone.up.filter((m) => m.type === 'summon'), [])
})

test('用户一开口，就先把到判定模型的连接连好；判定没有这个本事也照常', async () => {
  let prepared = 0
  const judge = Object.assign(async () => 'chat', { prepare: () => { prepared++ } })
  const MOSS = fakeProfile({ dispatch: 'transcript', capabilities: { fullDuplex: true, verbatim: true } })
  for (const [given, want] of [[judge, 2], [async () => 'chat', 2]]) {
    const t = setupFront({ profile: MOSS, early: true, judge: given })
    const session = await t.live()
    for (const phase of ['start', 'stop', 'start', 'stop']) session.emit('user_speech', { phase })
    assert.equal(prepared, want)
  }
})

// ───────────────────────── 漏听了一截 ─────────────────────────

const NO_AEC = { mic: 'ok', aec: false, route: 'speaker' }
const HALF = '把冯洋的金额改成一百'

/** 它一出声就关麦；用户这时说到一半，放开之后音频进程报 clipped。 */
async function halfHeard({ handed = false } = {}) {
  const t = await flowFront({ status: NO_AEC })
  if (handed) { await t.speech('start'); await t.hear('切到待审批，', { turnId: 'u1' }); await t.hear(`切到待审批，${HALF}`, { turnId: 'u1' }) }
  t.s.agentSays('a1', '好的', { chunks: 2 })
  if (!handed) { await t.speech('start'); await t.hear(HALF, { turnId: 'u1' }) }
  t.audio.finish('a1')
  await t.clock.advance(300)
  assert.equal(t.front.voice.gated, false)
  return t
}
const asks = (t) => t.port.of('caption').filter((m) => m.text === '语音不完整，请重说').length

test('漏听了一截：关麦之前听到的半句定稿到了也不交，模型照着这半句交来的只应一声；只提示一次', async () => {
  const t = await halfHeard()
  t.audio.clipped()
  assert.equal(asks(t), 1)
  await t.clock.advance(600)
  await t.hear(`${HALF}。`, { final: true, turnId: 'u1' })
  await t.turn(`${HALF}。`, { turnId: 'u1' })
  t.s.emit('delegate', { id: 'd1', request: HALF, mode: 'act', turnId: 'u1' })
  await t.clock.advance(3000)
  assert.deepEqual(t.up.filter((m) => m.type === 'intent'), [])
  assert.deepEqual(t.s.of('resolve').map((c) => [c.id, c.status]), [['d1', 'accepted']])
  assert.equal(asks(t), 1)
})

test('漏听了一截：他说完了才放开，音频进程不报 clipped，也照样提示、不交', async () => {
  const t = await halfHeard()
  assert.equal(asks(t), 1)
  await t.hear(`${HALF}。`, { final: true, turnId: 'u1' })
  await t.turn(`${HALF}。`, { turnId: 'u1' })
  await t.clock.advance(3000)
  assert.deepEqual(t.up.filter((m) => m.type === 'intent'), [])
})

test('漏听了一截：前面几段已经交出去了的，收回（dropped）', async () => {
  const t = await flowFront({ status: NO_AEC })
  await t.hear('切到待审批，勾选赵桂英，点', { turnId: 'u1' }) // 这个协议不报开口
  await t.clock.advance(600)
  const { turnId } = t.up.find((m) => m.type === 'intent')
  t.s.agentSays('a1', '好的', { chunks: 2 })
  t.audio.finish('a1')
  await t.clock.advance(300)
  t.audio.clipped()
  await t.clock.advance(0)
  assert.deepEqual(t.up.filter((m) => m.type === 'retract'), [{ type: 'retract', turnId, reason: 'dropped' }])
  await t.clock.advance(300)
  await t.hear('切到待审批，勾选赵桂英，点批量通过。', { final: true, turnId: 'u1' })
  await t.turn('切到待审批，勾选赵桂英，点批量通过。', { turnId: 'u1' })
  await t.clock.advance(2000)
  assert.ok(t.up.filter((m) => m.type === 'intent').every((m) => !m.final))
})

test('漏听了一截：他接着重说，服务器算在同一句里，只交重说的那一遍', async () => {
  const t = await halfHeard()
  t.audio.clipped()
  await t.clock.advance(1500)
  const whole = `${HALF}二十八点五。`
  await t.hear(`${HALF}，${whole}`, { turnId: 'u1' })
  await t.hear(`${HALF}，${whole}`, { final: true, turnId: 'u1' })
  await t.turn(`${HALF}，${whole}`, { turnId: 'u1' })
  await t.clock.advance(1000)
  assert.deepEqual(t.up.filter((m) => m.type === 'intent').map((m) => [m.text, m.final]), [[whole, true]])
})

// ───────────────────────── 一段一段地交 ─────────────────────────

test('边听边做：真实转写（话长 10.9 秒）从开口到定稿依次发什么、什么时候发', async () => {
  const t = await flowFront({ judgeMs: 260 })
  await t.at(350)
  await t.speech('start')
  const steps = [
    [2504, '把状态'], [3001, '把状态筛选'], [4084, '把状态筛选切到待审批'], [4607, '把状态筛选切到待审批，勾'],
    [5080, '把状态筛选切到待审批，勾选赵桂'], [6264, '把状态筛选切到待审批，勾选赵桂英和郭'], [6742, '把状态筛选切到待审批，勾选赵桂英和郭明'],
    [7794, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过'], [8225, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再'],
    [8836, '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯'],
  ]
  for (const [ms, text] of steps) { await t.at(ms); await t.hear(text) }
  await t.at(11300)
  await t.speech('stop')
  const whole = '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯阳的金额改成一百二十八点五，最后点导出。'
  await t.at(11790)
  await t.hear(whole, { final: true })
  await t.at(12100)
  await t.turn(whole)
  await t.at(13500)
  assert.deepEqual(t.timed(), [
    [350, '召唤'],
    [4867, `未完[1] ${FILTER}`],
    [7794, `未完[1] ${FILTER}${PICK}`],
    [8225, `未完[1] ${FILTER}${PICK}${APPROVE}`],
    [11790, `整句[1] ${whole}`],
  ])
  assert.deepEqual(t.asked.map((a) => [a.at, a.partial, a.text]), [[4607, true, FILTER]], '只问过一次判定，后面的直接更新')
  // 外壳那边同步回显，编号和字幕的一样
  assert.deepEqual(t.port.of('voice_intent').map((m) => [m.turnId, m.final, m.text.length]), [['1', false, 11], ['1', false, 20], ['1', false, 26], ['1', true, whole.length]])
  assert.ok(t.port.of('voice_text').every((m) => m.turnId === '1' && whole.startsWith(m.text.slice(0, 20))))
})

test('边听边做：发给会话和外壳的消息的样子（intent、voice_intent、voice_text）；文字从这句话的开头算起，两边对得上', async () => {
  const t = await flowFront()
  await t.speech('start')
  await t.hear(`  ${FILTER}勾`)
  await t.hear(`  ${FILTER}勾选赵桂英。`, { final: true })
  const [summon, partial, final] = t.up
  assert.deepEqual(summon, { type: 'summon' })
  assert.deepEqual(partial, { type: 'intent', text: FILTER, final: false, source: 'voice', mode: 'act', turnId: '1' })
  assert.deepEqual(final, { type: 'intent', text: `${FILTER}勾选赵桂英。`, final: true, source: 'voice', mode: 'act', turnId: '1' })
  assert.deepEqual(t.port.of('voice_intent'), [
    { type: 'voice_intent', text: FILTER, mode: 'act', turnId: '1', final: false },
    { type: 'voice_intent', text: `${FILTER}勾选赵桂英。`, mode: 'act', turnId: '1', final: true },
  ])
  assert.deepEqual(t.port.of('voice_text'), [
    { type: 'voice_text', text: `${FILTER}勾`, final: false, turnId: '1' },
    { type: 'voice_text', text: `${FILTER}勾选赵桂英。`, final: true, turnId: '1' },
  ], '开头的空白去掉了，不然勾会打错位置')
})

test('边听边做：一开口就召唤，一句话只召唤一次；不报开口的协议，第一条文字就是开口', async () => {
  const t = await flowFront()
  await t.speech('start')
  assert.deepEqual(t.out(), ['召唤'], '还一个字都没有')
  await t.hear('把状')
  await t.speech('stop') // 中间停顿一下又接着说：还是这一句
  await t.speech('start')
  await t.hear(`${FILTER}勾`)
  await t.hear(`${FILTER}勾选赵桂英。`, { final: true })
  assert.equal(t.out().filter((x) => x === '召唤').length, 1)

  const quiet = await flowFront()
  await quiet.hear('把状')
  await quiet.hear('把状态')
  assert.deepEqual(quiet.out(), ['召唤'])
})

test('边听边做：咳一声（报了开口、没有字）再开口不重复召唤；隔久了算新的一句，重新召唤', async () => {
  const t = await flowFront()
  await t.speech('start')
  await t.speech('stop')
  await t.clock.advance(800)
  await t.speech('start')
  assert.deepEqual(t.out(), ['召唤'])
  await t.speech('stop')
  await t.clock.advance(5000)
  await t.speech('start')
  assert.deepEqual(t.out(), ['召唤', '召唤'], '窗口可能已经换了')
})

test('边听边做：一开口字就跟着到了，分句排在召唤后面；排着的时候又更新了，只发最新的一条', async () => {
  const t = await flowFront({ local: () => true })
  t.s.emit('user_speech', { phase: 'start' })
  t.s.emit('user_text', { text: `${FILTER}勾`, final: false, turnId: '1' })
  t.s.emit('user_text', { text: `${FILTER}${PICK}点`, final: false, turnId: '1' })
  assert.deepEqual(t.out(), [], '都还排着')
  await t.clock.flush()
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}${PICK}`])
})

test('边听边做：每说完一段先问本机认不认得，认得就直接交，不问判定；认不得才问，带 partial、上一句和手上有没有事', async () => {
  const t = await flowFront({ local: (text) => text.startsWith('往下滚') })
  await t.hear('往下滚，再')
  assert.deepEqual(t.locals, ['往下滚，'])
  assert.deepEqual(t.asked, [])
  assert.deepEqual(t.out(), ['召唤', '未完[1] 往下滚，'])
  await t.hear('往下滚，再点张三。', { final: true })
  assert.deepEqual(t.out().at(-1), '整句[1] 往下滚，再点张三。')
  assert.deepEqual(t.asked, [], '交过的不再问')

  await t.hear('把第一行，也', { turnId: '2' })
  assert.deepEqual(t.locals.at(-1), '把第一行，')
  assert.deepEqual({ ...t.asked[0], at: 0 }, {
    text: '把第一行，', at: 0, partial: true, turnId: '2', aborted: false, context: { previous: '往下滚，再点张三。', busy: true },
  })
  // 上一句只带一分钟之内的
  t.state('idle')
  await t.clock.advance(61_000)
  await t.hear('把第二行勾上。', { turnId: '3', final: true })
  assert.deepEqual(t.asked.at(-1).context, { busy: false })
  assert.equal(t.asked.at(-1).partial, false)
})

test('边听边做：localCommand 出错当作认不得，照样问判定', async () => {
  const t = await flowFront({ local: () => { throw new Error('会话还没好') } })
  await t.hear(`${FILTER}勾`)
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`])
  assert.equal(t.asked.length, 1)
  assert.ok(t.logs.some((l) => l.includes('会话还没好')))
})

test('边听边做：判成闲聊的不交，下一段说完拿已经说完的全部再问一次；判成要做事就从头交', async () => {
  const t = await flowFront({ verdict: (text) => (text.includes('筛选') ? 'task' : 'chat') })
  await t.hear('我跟你说，')
  await t.hear('我跟你说，先把')
  assert.deepEqual(t.out(), ['召唤'])
  assert.deepEqual(t.asked.map((a) => a.text), ['我跟你说，'], '没有新说完的一段就不再问')
  await t.hear('我跟你说，先把状态筛选切到待审批，')
  assert.deepEqual(t.asked.map((a) => a.text), ['我跟你说，', '我跟你说，先把状态筛选切到待审批，'])
  assert.deepEqual(t.out(), ['召唤', '未完[1] 我跟你说，先把状态筛选切到待审批，'])

  // 只有口头语的一段（“这个，”）不单独算一段：等下一段说完，和它一起问、一起交
  const u = await flowFront({ verdict: (text) => (text.includes('筛选') ? 'task' : 'chat') })
  await u.hear('这个，')
  await u.hear('这个，先把')
  assert.equal(u.asked.length, 0)
  await u.hear('这个，先把状态筛选切到待审批，')
  assert.deepEqual(u.asked.map((a) => a.text), ['这个，先把状态筛选切到待审批，'])
})

test('边听边做：同一句重复更新、只改了标点、没有新说完的一段，都不重复交', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  await t.hear(`${FILTER}勾`)
  await t.hear(`${FILTER}勾选`)
  await t.hear('把状态筛选切到待审批。勾选赵')
  await t.hear('把状态筛选切到待审批')
  await t.hear(`${FILTER}勾选赵桂英`)
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`])
  assert.equal(t.asked.length, 1)
})

test('边听边做：英文也一样：逗号后面带着空格，不会把同一段当成新的', async () => {
  const t = await flowFront({ verdict: (text) => (text.includes('filter') ? 'task' : 'chat') })
  await t.hear('By the way, ')
  await t.hear('By the way, switch')
  assert.deepEqual(t.asked.map((a) => a.text), ['By the way,'])
  await t.hear('By the way, switch the filter to pending, ')
  await t.hear('By the way, switch the filter to pending, select')
  await t.hear('By the way, switch the filter to pending, select Alice and then approve')
  await t.hear('By the way, switch the filter to pending, select Alice and then approve them.', { final: true })
  assert.deepEqual(t.out(), [
    '召唤', '未完[1] By the way, switch the filter to pending,', '未完[1] By the way, switch the filter to pending, select Alice',
    '整句[1] By the way, switch the filter to pending, select Alice and then approve them.',
  ])
  // 单独的 no 在停止词表里，可后面还有话时是改口：停住手，不是叫停
  await t.hear('no, the other one', { turnId: '2' })
  assert.deepEqual(t.out().slice(4), ['召唤', '停手[2]'])
})

test('边听边做：判定比说话慢时不同时问两次，结果出来用最新的文字接着做', async () => {
  const t = await flowFront({ judgeMs: 900 })
  await t.hear(`${FILTER}勾`)
  await t.clock.advance(500)
  await t.hear(`${FILTER}${PICK}点`)
  assert.equal(t.asked.length, 1, '还在等第一次的结果')
  assert.deepEqual(t.out(), ['召唤'])
  await t.clock.advance(400)
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}${PICK}`], '一条，直接是最新的')
  assert.equal(t.asked.length, 1)

  // 第一次判成闲聊，而这期间又说完了一段：马上拿新的再问，不等下一次更新
  const u = await flowFront({ judgeMs: 900, verdict: (text) => (text.includes('筛选') ? 'task' : 'chat') })
  await u.hear('我跟你说，')
  await u.clock.advance(500)
  await u.hear('我跟你说，把状态筛选切到待审批，')
  await u.clock.advance(400)
  assert.deepEqual(u.asked.map((a) => [a.at, a.text]), [[0, '我跟你说，'], [900, '我跟你说，把状态筛选切到待审批，']])
  await u.clock.advance(900)
  assert.deepEqual(u.out(), ['召唤', '未完[1] 我跟你说，把状态筛选切到待审批，'])
})

test('边听边做：等判定的时候下一段本机认得出，马上交，那次判定中止、结果不再用', async () => {
  const t = await flowFront({ judgeMs: 900, verdict: () => 'chat', local: (text) => text.startsWith('点下一页') })
  await t.hear('我跟你说，')
  await t.clock.advance(300)
  await t.hear('我跟你说，点下一页，')
  assert.deepEqual(t.timed(), [[0, '召唤'], [300, '未完[1] 我跟你说，点下一页，']])
  assert.equal(t.asked[0].aborted, true)
  await t.clock.advance(2000)
  assert.equal(t.out().length, 2)
})

test('边听边做：判定出错、判定超时都按闲聊，不影响后面的；定稿时拿整句再问', async () => {
  let n = 0
  const t = await flowFront({ verdict: () => { if (n++ === 0) throw new Error('判定挂了'); return 'task' } })
  await t.hear(`${FILTER}勾`)
  assert.deepEqual(t.out(), ['召唤'])
  await t.hear(`${FILTER}${PICK}点`)
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}${PICK}`])
  assert.ok(t.logs.some((l) => l.includes('判定挂了')))

  const slow = await flowFront({ judgeMs: 'never' })
  await slow.hear(`${FILTER}勾`)
  await slow.clock.advance(JUDGE_TIMEOUT_MS)
  assert.equal(slow.asked[0].aborted, true, '超时就中止')
  assert.deepEqual(slow.tracer.of('voice.clause').map((c) => [c.verdict, c.timedOut, c.action]), [['chat', true, 'none']])
  await slow.hear(`${FILTER}勾选赵桂英。`, { final: true })
  assert.deepEqual(slow.asked.map((a) => [a.partial, a.text]), [[true, FILTER], [false, `${FILTER}勾选赵桂英。`]])
  await slow.clock.advance(JUDGE_TIMEOUT_MS)
  assert.deepEqual(slow.out(), ['召唤'], '都没判出来：等模型自己交')
  assert.deepEqual(slow.tracer.of('voice.dispatch').map((d) => [d.turnId, d.verdict, d.timedOut, d.action]), [['1', 'chat', true, 'none']])
})

// ───────────────────────── 转写会改 ─────────────────────────

test('边听边做：转写回头改了前面的字，照最新的整句发', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英和国明，点')
  await t.hear('勾选赵桂英和郭明，点批')
  await t.hear('勾选赵桂英和郭明，点批量通过，再')
  assert.deepEqual(t.out(), ['召唤', '未完[1] 勾选赵桂英和国明，', '未完[1] 勾选赵桂英和郭明，', '未完[1] 勾选赵桂英和郭明，点批量通过，'])
})

test('边听边做：定稿比最后一次更新少了字、改了字，都以定稿为准，只发一次', async () => {
  const fewer = await flowFront()
  await fewer.hear(`${FILTER}${PICK}点批量通过，再把`)
  await fewer.hear(`${FILTER}勾选赵桂英。`, { final: true })
  assert.deepEqual(fewer.out(), ['召唤', `未完[1] ${FILTER}${PICK}${APPROVE}`, `整句[1] ${FILTER}勾选赵桂英。`])

  const changed = await flowFront()
  await changed.hear('把冯阳的金额改成一百二，再')
  await changed.hear('把冯洋的金额改成 128，再点导出。', { final: true })
  assert.deepEqual(changed.out().slice(1), ['未完[1] 把冯阳的金额改成一百二，', '整句[1] 把冯洋的金额改成 128，再点导出。'])

  // 定稿和说到一半时一字不差：也要发，会话在等 final
  const same = await flowFront()
  await same.hear(FILTER)
  await same.hear(FILTER, { final: true })
  assert.deepEqual(same.out().slice(1), [`未完[1] ${FILTER}`, `整句[1] ${FILTER}`])
})

test('边听边做：口述一长段、迟迟没有新说完的一段：每 5 秒把同样的 intent 再给会话一次（只重新计时），不给外壳回显；说完了还是原来的编号', async () => {
  const dictate = async (seconds) => {
    const t = await flowFront()
    await t.hear(`${FILTER}备注写`)
    t.clear()
    let note = '备注写'
    for (let i = 0; i < seconds * 2; i++) { await t.clock.advance(500); note += '今'; await t.hear(FILTER + note) }
    return { t, note }
  }
  const long = await dictate(20)
  assert.deepEqual(long.t.timed(), [5000, 10_000, 15_000, 20_000].map((ms) => [ms, `未完[1] ${FILTER}`]))
  assert.deepEqual(long.t.up[0], { type: 'intent', text: FILTER, final: false, source: 'voice', mode: 'act', turnId: '1' }, '和上一条一模一样')
  assert.equal(long.t.port.of('voice_intent').length, 0)
  long.t.clear()
  await long.t.hear(`${FILTER}${long.note}。`, { final: true })
  assert.deepEqual(long.t.out(), [`整句[1] ${FILTER}${long.note}。`])
  assert.deepEqual(long.t.port.of('voice_intent').map((m) => [m.turnId, m.final]), [['1', true]])

  // 又说完了一段：从这一条重新算 5 秒
  const more = await dictate(7)
  more.t.clear()
  await more.t.hear(`${FILTER}${more.note}，再`)
  await more.t.clock.advance(3000)
  await more.t.hear(`${FILTER}${more.note}，再点`)
  await more.t.clock.advance(2000)
  await more.t.hear(`${FILTER}${more.note}，再点一下`)
  const update = `未完[1] ${FILTER}${more.note}，`
  assert.deepEqual(more.t.timed(), [[7000, update], [12_000, update]])
})

test('边听边做：没有新的字就不重发；没交过的、已经定稿的、收回了的也不重发', async () => {
  const still = await flowFront()
  await still.hear(`${FILTER}备注写`)
  still.clear()
  for (let i = 0; i < 12; i++) { await still.clock.advance(1000); await still.hear(`${FILTER}备注写`) } // 转写在动，字没变
  assert.deepEqual(still.out(), [])

  const chat = await flowFront({ verdict: () => 'chat' })
  await chat.hear('我跟你说，今天')
  let words = '今天'
  for (let i = 0; i < 12; i++) { await chat.clock.advance(1000); words += '啊'; await chat.hear(`我跟你说，${words}`) }
  assert.deepEqual(chat.out(), ['召唤'])

  const aside = await flowFront()
  await aside.hear(`${FILTER}备注写`)
  await aside.turn('', { addressed: false })
  aside.clear()
  await aside.clock.advance(6000)
  await aside.hear(`${FILTER}备注写今天`)
  assert.deepEqual(aside.out(), [])
})

test('边听边做：停了 14 秒以上一个字都没有、又接着说：会话已经把这句收回、编号作废了，再有下文就先收回再换编号从头交，不会丢', async () => {
  const paused = async (ms) => {
    const t = await flowFront()
    await t.hear(`${FILTER}备注写`)
    t.clear()
    await t.clock.advance(ms)
    return t
  }
  const t = await paused(16_000)
  await t.hear(`${FILTER}备注写今天`)
  assert.deepEqual(t.out(), [], '没说完一段：晚了的不重发，等有下文')
  await t.hear(`${FILTER}备注写今天下午到，再`)
  await t.hear(`${FILTER}备注写今天下午到，再点导出。`, { final: true })
  assert.deepEqual(t.out(), [
    '收回[1] dropped', '召唤', `未完[said_1] ${FILTER}备注写今天下午到，`, `整句[said_1] ${FILTER}备注写今天下午到，再点导出。`,
  ])
  assert.deepEqual(t.port.of('voice_intent').map((m) => [m.turnId, m.final]), [['said_1', false], ['said_1', true]])
  await t.turn(`${FILTER}备注写今天下午到，再点导出。`)
  await t.delegate('切到待审批，写备注，再点导出')
  assert.equal(t.out().length, 4, '模型交来的还认得出是这一句')

  const u = await paused(16_000)
  await u.hear(`${FILTER}备注写今天。`, { final: true })
  assert.deepEqual(u.out(), ['收回[1] dropped', '召唤', `整句[said_1] ${FILTER}备注写今天。`])

  // 没到时候：还是原来的编号
  const short = await paused(10_000)
  await short.hear(`${FILTER}备注写今天。`, { final: true })
  assert.deepEqual(short.out(), [`整句[1] ${FILTER}备注写今天。`])
})

test('边听边做：定稿时第一段还在判：判成要做事就直接交整句，判成闲聊就拿整句再问一次', async () => {
  const t = await flowFront({ judgeMs: 600 })
  await t.hear(`${FILTER}勾`)
  await t.clock.advance(300)
  await t.hear(`${FILTER}勾选赵桂英。`, { final: true })
  await t.turn(`${FILTER}勾选赵桂英。`)
  assert.equal(t.asked.length, 1)
  await t.clock.advance(300)
  assert.deepEqual(t.timed(), [[0, '召唤'], [600, `整句[1] ${FILTER}勾选赵桂英。`]])

  const u = await flowFront({ judgeMs: 600, verdict: (_, { partial }) => (partial ? 'chat' : 'task') })
  await u.hear('我跟你说，')
  await u.clock.advance(300)
  await u.hear('我跟你说，帮我勾上。', { final: true })
  await u.clock.advance(900)
  assert.deepEqual(u.asked.map((a) => [a.at, a.partial, a.text]), [[0, true, '我跟你说，'], [600, false, '我跟你说，帮我勾上。']])
  assert.deepEqual(u.timed(), [[0, '召唤'], [1200, '整句[1] 我跟你说，帮我勾上。']])
})

test('边听边做：短口令只有定稿：本机认得的立刻交，不等 user_turn、不判定；认不得的判完就交', async () => {
  const t = await flowFront({ judgeMs: 260, local: (text) => text === '点下一页。' })
  await t.speech('start')
  await t.at(1500)
  await t.hear('点下一页。', { final: true })
  assert.deepEqual(t.timed().at(-1), [1500, '整句[1] 点下一页。'])
  await t.at(1760)
  await t.turn('点下一页。')
  await t.at(3000)
  await t.hear('把状态筛选切到待审批。', { final: true, turnId: '2' })
  await t.at(3300)
  await t.turn('把状态筛选切到待审批。', { turnId: '2' })
  assert.deepEqual(t.timed().slice(2), [[3000, '召唤'], [3260, '整句[2] 把状态筛选切到待审批。']])
  assert.deepEqual(t.asked.map((a) => a.text), ['把状态筛选切到待审批。'])
})

test('边听边做：先说名字，停一下再说怎么办（“李四，勾上。”）：判定当成在叫人，连着前一段一起问本机，认得就交', async () => {
  const t = await flowFront({ judgeMs: 200, verdict: () => 'chat', local: (text) => text === '李四，勾上。' })
  await t.hear('李四，')
  await t.at(900)
  assert.deepEqual(t.out(), ['召唤'], '只有一个名字：判成闲聊，没有交')
  await t.hear('李四，勾上。', { final: true })
  assert.deepEqual(t.timed().at(-1), [900, '整句[1] 李四，勾上。'], '不等判定')
  assert.deepEqual(t.locals, ['李四，', '勾上。', '李四，勾上。'])

  // 界面上没有这个名字：是在叫旁边的人，照判定的来
  const u = await flowFront({ judgeMs: 200, verdict: () => 'chat', local: () => false })
  await u.hear('小王，')
  await u.at(900)
  await u.hear('小王，过来一下。', { final: true })
  await u.at(2000)
  assert.deepEqual(u.out(), ['召唤'])
  assert.deepEqual(u.locals, ['小王，', '过来一下。', '小王，过来一下。'])
})

test('边听边做：user_turn 比定稿的 user_text 先到，用它定稿；后到的那条不重复交，反过来也一样', async () => {
  const whole = `${FILTER}勾选赵桂英。`
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  await t.turn(whole)
  await t.hear(whole, { final: true })
  await t.turn(whole)
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`, `整句[1] ${whole}`])
  assert.deepEqual(t.port.of('voice_text').at(-1), { type: 'voice_text', text: whole, final: true, turnId: '1' }, '字幕照样收到定稿')

  // 没提前交过的也一样：只判一次、只交一次
  const u = await flowFront({ judgeMs: 200 })
  await u.turn('点批量通过。')
  await u.hear('点批量通过。', { final: true })
  await u.clock.advance(1000)
  assert.equal(u.asked.length, 1)
  assert.deepEqual(u.out(), ['召唤', '整句[1] 点批量通过。'])
})

test('边听边做：整句判成闲聊就什么都不交；之后模型自己交来了照常交', async () => {
  const t = await flowFront({ verdict: () => 'chat' })
  await t.hear('今天好像要下雨了，晚上吃什么呢？', { final: true })
  await t.turn('今天好像要下雨了，晚上吃什么呢？')
  assert.deepEqual(t.out(), ['召唤'])
  const r = await t.delegate('查一下今天的天气')
  assert.equal(r.status, 'accepted')
  assert.deepEqual(t.out().slice(1), ['召唤', '整句[said_1] 查一下今天的天气'])
})

test('边听边做：两句话挨着说，编号各是各的，后一句开始了前一句的定稿才到也不乱', async () => {
  const t = await flowFront()
  await t.speech('start')
  await t.hear(`${FILTER}勾`, { turnId: '1' })
  await t.speech('stop')
  await t.speech('start')
  await t.hear('再把', { turnId: '2' })
  await t.hear(`${FILTER}勾选赵桂英。`, { turnId: '1', final: true })
  await t.hear('再把冯洋的金额改成九十九，然后', { turnId: '2' })
  await t.turn(`${FILTER}勾选赵桂英。`, { turnId: '1' })
  await t.hear('再把冯洋的金额改成九十九，然后点导出。', { turnId: '2', final: true })
  await t.turn('再把冯洋的金额改成九十九，然后点导出。', { turnId: '2' })
  assert.deepEqual(t.out(), [
    '召唤', `未完[1] ${FILTER}`, '召唤', `整句[1] ${FILTER}勾选赵桂英。`,
    '未完[2] 再把冯洋的金额改成九十九，', '整句[2] 再把冯洋的金额改成九十九，然后点导出。',
  ])
})

// ───────────────────────── 编号 ─────────────────────────

test('边听边做：协议没有 turnId 时自己编一个，一句话里保持不变；user_turn 靠文字对上同一句；字幕不带编号', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`, { turnId: null })
  await t.hear(`${FILTER}${PICK}点`, { turnId: null })
  await t.hear(`${FILTER}${PICK}点批量通过。`, { turnId: null, final: true })
  await t.turn(`${FILTER}${PICK}点批量通过`, { turnId: null })
  assert.deepEqual(t.out(), ['召唤', `未完[said_1] ${FILTER}`, `未完[said_1] ${FILTER}${PICK}`, `整句[said_1] ${FILTER}${PICK}点批量通过。`])
  assert.ok(t.port.of('voice_text').every((m) => !('turnId' in m)))
  await t.clock.advance(1500)
  await t.hear('再点导出。', { turnId: null, final: true })
  assert.deepEqual(t.out().slice(-2), ['召唤', '整句[said_2] 再点导出。'])

  // user_text 只有 itemId、user_turn 才有 turnId：也对得上同一句，之后模型按 turnId 交来也认得
  const u = await flowFront()
  await u.hear(`${FILTER}勾选赵桂英。`, { turnId: null, itemId: 'item_7', final: true })
  await u.turn(`${FILTER}勾选赵桂英。`, { turnId: 'T7' })
  assert.deepEqual(u.out(), ['召唤', `整句[said_1] ${FILTER}勾选赵桂英。`])
  await u.delegate('切到待审批并勾选赵桂英', { turnId: 'T7' })
  assert.equal(u.out().length, 2)
})

test('边听边做：重连之后模型的编号从头数，交给会话的编号加后缀错开；字幕和进度用同一个', async () => {
  const t = await flowFront()
  await t.hear('点导出。', { final: true })
  t.s.drop()
  await t.clock.advance(300)
  t.s = t.session()
  t.clear()
  await t.hear(`${FILTER}勾`)
  assert.deepEqual(t.out(), ['召唤', `未完[1~2] ${FILTER}`])
  assert.equal(t.port.last('voice_text').turnId, '1~2')
  assert.equal(t.port.last('voice_intent').turnId, '1~2')
  await t.turn(`${FILTER}勾选赵桂英。`)
  await t.delegate('切到待审批，勾选赵桂英')
  assert.deepEqual(t.out().slice(2), [`整句[1~2] ${FILTER}勾选赵桂英。`], '模型那边还是按它自己的编号对')
})

// ───────────────────────── 不提前交的 ─────────────────────────

test('边听边做：“指给我看”一类不提前交，等模型带着 mode 交', async () => {
  const t = await flowFront()
  await t.hear('教我怎么改状态，然后')
  await t.hear('教我怎么改状态，然后批量通过。', { final: true })
  await t.turn('教我怎么改状态，然后批量通过。')
  assert.deepEqual(t.out(), ['召唤'])
  assert.equal(t.asked.length, 0)
  await t.delegate('教用户怎么改状态并批量通过', { mode: 'guide' })
  assert.deepEqual(t.up.at(-1), { type: 'intent', text: '教用户怎么改状态并批量通过', final: true, source: 'voice', mode: 'guide' }, '不带编号')
})

test('边听边做：等用户确认的时候不提前交、不召唤（“好”不算确认）；确认完了，还没说完的那句接着交', async () => {
  const t = await flowFront()
  t.asking('c1', '批量通过 2 条吗？')
  await t.speech('start')
  await t.hear('好。', { final: true })
  await t.turn('好。')
  assert.deepEqual(t.out(), [])
  assert.equal(t.asked.length, 0)
  const r = await t.delegate('确认通过')
  assert.equal(r.status, 'rejected')

  await t.hear('再把冯洋勾上，', { turnId: '2' })
  assert.deepEqual(t.out(), [])
  t.front.send({ type: 'confirm_clear', id: 'c1' })
  await t.hear('再把冯洋勾上，然后', { turnId: '2' })
  assert.deepEqual(t.out(), ['召唤', '未完[2] 再把冯洋勾上，'], '真要交的时候补一次召唤')
})

test('边听边做：等判定的时候弹出了确认卡：判成要做事也不交', async () => {
  const t = await flowFront({ judgeMs: 300 })
  await t.hear('点批量通过，')
  t.front.send({ type: 'confirm', id: 'c1', title: '删除吗？' })
  await t.clock.advance(300)
  assert.deepEqual(t.out(), ['召唤'])
})

test('边听边做：聊完了（协议没有 end_conversation 时说“再见”）：正在结束的对话不再交新的事', async () => {
  const t = await flowFront({ profile: { capabilities: { delegation: 'native' } } })
  await t.speech('start')
  await t.hear('再见。', { final: true })
  await t.hear(`${FILTER}勾`, { turnId: '2' })
  assert.deepEqual(t.out(), ['召唤'])
  assert.equal(t.asked.length, 0)
})

// ───────────────────────── 收回 ─────────────────────────

test('边听边做：不是对它说的：交过的收回（aside），只收一次；没交过的什么都不发，在途的判定中止', async () => {
  const t = await flowFront()
  await t.hear('把那份文件发我一下，谢')
  await t.hear('把那份文件发我一下，谢谢啊。', { final: true })
  await t.turn('把那份文件发我一下，谢谢啊。', { addressed: false })
  await t.turn('把那份文件发我一下，谢谢啊。', { addressed: false })
  assert.deepEqual(t.out(), ['召唤', '未完[1] 把那份文件发我一下，', '整句[1] 把那份文件发我一下，谢谢啊。', '收回[1] aside'])
  assert.deepEqual(t.up.at(-1), { type: 'retract', turnId: '1', reason: 'aside' })

  const u = await flowFront({ judgeMs: 900 })
  await u.hear('小王，')
  await u.turn('小王，过来一下。', { addressed: false })
  await u.clock.advance(1500)
  assert.deepEqual(u.out(), ['召唤'])
  assert.equal(u.asked[0].aborted, true)
})

test('边听边做：先说不是对它说的、后来又改口说是：换一个新编号再交，收回过的编号不复用', async () => {
  const t = await flowFront()
  await t.hear(FILTER, { final: true })
  await t.turn(FILTER, { addressed: false })
  await t.turn(FILTER, { addressed: true })
  assert.deepEqual(t.out(), ['召唤', `整句[1] ${FILTER}`, '收回[1] aside', '召唤', `整句[said_1] ${FILTER}`])
})

test('边听边做：收回之后模型真的又交来了，照常交', async () => {
  const t = await flowFront()
  await t.hear(FILTER, { final: true })
  await t.turn(FILTER, { addressed: false })
  await t.delegate('把状态筛选切到待审批')
  assert.deepEqual(t.out().slice(3), ['召唤', '整句[said_1] 把状态筛选切到待审批'])
})

test('边听边做：说到一半断线：交过的收回（dropped），没交过的作废；重连之后新的一句照常', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  t.s.drop()
  await t.clock.advance(0)
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`, '收回[1] dropped'])
  await t.clock.advance(300)
  assert.equal(t.front.voice.reconnecting, false)

  // 判定还没回来就断了：结果不用了
  const u = await flowFront({ judgeMs: 900 })
  await u.hear(`${FILTER}勾`)
  u.s.drop()
  await u.clock.advance(1500)
  assert.deepEqual(u.out(), ['召唤'])

  // 已经定稿的不受断线影响：文字是全的
  const v = await flowFront({ judgeMs: 200 })
  await v.hear(FILTER, { final: true })
  v.s.drop()
  await v.clock.advance(250)
  assert.deepEqual(v.out(), ['召唤', `整句[1] ${FILTER}`])
})

test('边听边做：没有编号的协议，断线前说到一半的那句不会和重连之后的新话混在一起', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`, { turnId: null })
  t.s.drop()
  await t.clock.advance(300)
  t.s = t.session()
  t.clear()
  await t.hear(`${PICK}点`, { turnId: null })
  assert.deepEqual(t.out(), ['召唤', `未完[said_2] ${PICK}`])
})

test('边听边做：话说到一半对话结束了：交过的收回；已经说完、排着要交的照样交完', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  t.port.emit({ type: 'voice', action: 'stop' })
  await t.clock.flush()
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`, '收回[1] dropped'])

  const u = await flowFront({ local: () => true })
  u.s.emit('user_text', { text: '点下一页。', final: true, turnId: '1' })
  assert.deepEqual(u.out(), [])
  u.port.emit({ type: 'voice', action: 'stop' })
  await u.clock.advance(200)
  assert.deepEqual(u.out(), ['召唤', '整句[1] 点下一页。'])

  // 还在判的不等了：对话都结束了，不能过一会儿自己动起来
  const v = await flowFront({ judgeMs: 300 })
  await v.hear('点导出。', { final: true })
  v.port.emit({ type: 'voice', action: 'stop' })
  await v.clock.advance(1000)
  assert.deepEqual(v.out(), ['召唤'])
})

test('边听边做：话说到一半静音了：交过的收回；已经停口在等定稿的、还没交过的不动', async () => {
  const t = await flowFront()
  await t.speech('start')
  await t.hear(`${FILTER}勾`)
  t.port.emit({ type: 'voice', action: 'mute' })
  await t.clock.flush()
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`, '收回[1] dropped'])
  await t.hear(`${FILTER}勾选赵`, { final: true })
  assert.equal(t.out().length, 3, '迟到的定稿不再交')

  const u = await flowFront()
  await u.speech('start')
  await u.hear(`${FILTER}勾`)
  await u.speech('stop')
  u.port.emit({ type: 'voice', action: 'mute' })
  await u.hear(`${FILTER}勾选赵桂英。`, { final: true })
  assert.deepEqual(u.out().slice(1), [`未完[1] ${FILTER}`, `整句[1] ${FILTER}勾选赵桂英。`])

  const v = await flowFront({ local: () => true })
  await v.speech('start')
  await v.hear('点下一')
  v.port.emit({ type: 'voice', action: 'mute' })
  await v.hear('点下一页。', { final: true })
  assert.deepEqual(v.out(), ['召唤', '整句[1] 点下一页。'], '说完马上静音是正常用法')
})

test('边听边做：静音之后不会再有“停口”，结果照样说得出来', async () => {
  const t = await flowFront()
  await t.speech('start')
  await t.hear(`${FILTER}勾`)
  t.port.emit({ type: 'voice', action: 'mute' })
  t.front.send({ type: 'done', summary: '切好了' })
  t.state('idle')
  await t.clock.advance(2500)
  assert.deepEqual(t.s.says(), ['切好了'])
})

test('边听边做：定稿是空的（什么也没听清）：交过的收回', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  await t.hear('', { final: true })
  assert.deepEqual(t.out().at(-1), '收回[1] dropped')
})

// ───────────────────────── 改口：先停住手 ─────────────────────────

test('边听边做：最后几个字是“不对”“等等”：先把说完的交出去，再叫会话停手；同一处只叫一次，另一处再叫', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  await t.hear(`${FILTER}勾选赵桂英。不对`)
  assert.deepEqual(t.out().slice(2), [`未完[1] ${FILTER}勾选赵桂英。`, '停手[1]'])
  assert.deepEqual(t.up.at(-1), { type: 'hold', turnId: '1' })
  await t.hear(`${FILTER}勾选赵桂英。不对`)
  await t.hear(`${FILTER}勾选赵桂英。不对，应该是`)
  await t.hear(`${FILTER}勾选赵桂英。不对，应该是勾选郭明，等等`)
  assert.deepEqual(t.out().slice(4), [
    `未完[1] ${FILTER}勾选赵桂英。不对，应该是勾选郭明，`, '停手[1]',
  ], '“不对，”不单独算一段，和后面说的一起交；停手早就叫过了，这次叫的是“等等”')
  assert.deepEqual(t.tracer.of('voice.hold').map((h) => h.turnId), ['1', '1'])
})

test('边听边做：“不对，”带着逗号到了也叫停手；它不单独算一段，不会为它多交一次', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英，')
  await t.hear('勾选赵桂英，不对，')
  assert.deepEqual(t.out().slice(1), ['未完[1] 勾选赵桂英，', '停手[1]'])
})

test('边听边做：新说完的一段里有改口（转写一下子多出好几个字）：先叫停手再交，会话收到就等这几段规划完，不会白等', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英，')
  t.clear()
  await t.hear('勾选赵桂英，不对，是郭明，')
  assert.deepEqual(t.out(), ['停手[1]', '未完[1] 勾选赵桂英，不对，是郭明，'])

  // 定稿时才一起到的也一样
  const u = await flowFront()
  await u.hear('勾选赵桂英，')
  u.clear()
  await u.hear('勾选赵桂英，不对，是郭明。', { final: true })
  assert.deepEqual(u.out(), ['停手[1]', '整句[1] 勾选赵桂英，不对，是郭明。'])

  // 前面已经停过手的那一处不再停
  const again = await flowFront()
  await again.hear('勾选赵桂英，不对')
  again.clear()
  await again.hear('勾选赵桂英，不对，是郭明，')
  assert.deepEqual(again.out(), ['未完[1] 勾选赵桂英，不对，是郭明，'])

  // 手上没有事、这句话也没交过：没有什么可停的，直接交
  const idle = await flowFront()
  await idle.hear('不对，是郭明，')
  assert.deepEqual(idle.out(), ['召唤', '未完[1] 不对，是郭明，'])
})

test('边听边做：手上没有事、这句话也没交过，“等等”不用叫停手', async () => {
  const t = await flowFront({ verdict: () => 'chat' })
  await t.hear('这个嘛，等等')
  assert.deepEqual(t.out(), ['召唤'])
})

test('边听边做：等判定的时候说了“不对”：判成要做事，交出去之后紧跟着叫停手', async () => {
  const t = await flowFront({ judgeMs: 500 })
  await t.hear('勾选赵桂英，不对')
  assert.deepEqual(t.out(), ['召唤'])
  await t.clock.advance(500)
  assert.deepEqual(t.out(), ['召唤', '未完[1] 勾选赵桂英，', '停手[1]'])
})

test('边听边做：手上有事时，只有定稿的“不对，是郭明。”先叫停手再判；判成闲聊就放开（retract chat）', async () => {
  const t = await flowFront({ judgeMs: 300, verdict: (text) => (text.includes('郭明') ? 'task' : 'chat') })
  t.state('acting')
  await t.hear('不对，是郭明。', { final: true })
  assert.deepEqual(t.out(), ['召唤', '停手[1]'], '判定要零点几秒，错的那一步不能接着做')
  await t.clock.advance(300)
  assert.deepEqual(t.out().at(-1), '整句[1] 不对，是郭明。')

  await t.hear('等等，我接个电话。', { final: true, turnId: '2' })
  await t.clock.advance(300)
  assert.deepEqual(t.out().slice(3), ['召唤', '停手[2]', '收回[2] chat'])
})

// ───────────────────────── 停 ─────────────────────────

test('边听边做：听到“停一下”立刻停，不等定稿；这句话后面不再交，模型之后交来也只应一声', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}${PICK}点`)
  await t.hear(`${FILTER}${PICK}停一下`)
  assert.deepEqual(t.out().slice(1), [`未完[1] ${FILTER}${PICK}`, '停'])
  assert.deepEqual(t.up.at(-1), { type: 'stop', source: 'voice' })
  await t.hear(`${FILTER}${PICK}停一下。`, { final: true })
  await t.turn(`${FILTER}${PICK}停一下。`)
  const r = await t.delegate('把状态筛选切到待审批，勾选赵桂英和郭明')
  assert.equal(r.status, 'accepted')
  assert.match(r.text, /停下/)
  assert.equal(t.out().length, 3)
  assert.deepEqual(t.tracer.of('voice.stop').map((x) => [x.origin, x.partial]), [['phrase', true]])
})

test('边听边做：前一句的“停”定稿来晚了、后一句已经开口：只作废“停”和它之前的，后一句照常交', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  await t.hear('改成', { turnId: '2' })
  await t.hear(`${FILTER}停。`, { final: true })
  await t.hear('改成已通过，再', { turnId: '2' })
  assert.deepEqual(t.out().slice(2), ['召唤', '停', '未完[2] 改成已通过，'])
})

test('边听边做：排着还没发出去的，停了就不发了', async () => {
  const t = await flowFront({ local: () => true })
  t.state('acting')
  await t.hear(`${FILTER}停一下`)
  await t.clock.advance(300)
  assert.deepEqual(t.out(), ['停'])
})

test('边听边做：“停用这个账号”不是停：只有一个“停”字时先停住手，变成别的话就接着做', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  await t.hear(`${FILTER}停`)
  assert.deepEqual(t.out().slice(2), ['停手[1]'])
  await t.clock.advance(500)
  await t.hear(`${FILTER}停用这个账号，再`)
  await t.clock.advance(3000)
  assert.deepEqual(t.out().slice(3), [`未完[1] ${FILTER}停用这个账号，`])
  assert.equal(t.tracer.of('voice.stop').length, 0)
})

test('边听边做：等判定的时候他已经喊停了：判成要做事也不交；只有一个“停”字就先停住手', async () => {
  const t = await flowFront({ judgeMs: 500 })
  await t.hear(`${FILTER}停一下`)
  await t.clock.advance(500)
  assert.deepEqual(t.out(), ['召唤', '停'])

  const u = await flowFront({ judgeMs: 500 })
  await u.hear(`${FILTER}停`)
  await u.clock.advance(500)
  assert.deepEqual(u.out(), ['召唤', `未完[1] ${FILTER}`, '停手[1]'])
  await u.hear(`${FILTER}停。`, { final: true })
  assert.deepEqual(u.out().at(-1), '停')
})

test('边听边做：只有一个“停”字：下一次更新还是它、等满 1 秒、收声之后 0.4 秒、后面有了标点，都当真', async () => {
  const start = async () => {
    const t = await flowFront()
    await t.hear(`${FILTER}勾`)
    await t.speech('start')
    await t.hear(`${FILTER}停`)
    const from = t.clock.now() - t.t0
    return { t, stoppedAt: () => { const hit = t.timed().find(([, line]) => line === '停'); return hit ? hit[0] - from : null } }
  }
  const again = await start()
  await again.t.clock.advance(480)
  await again.t.hear(`${FILTER}停`)
  assert.equal(again.stoppedAt(), 480)

  const waited = await start()
  await waited.t.clock.advance(2000)
  assert.equal(waited.stoppedAt(), 1000)

  const silent = await start()
  await silent.t.clock.advance(100)
  await silent.t.speech('stop')
  await silent.t.clock.advance(2000)
  assert.equal(silent.stoppedAt(), 500)

  const comma = await start()
  await comma.t.hear(`${FILTER}停，`)
  assert.equal(comma.stoppedAt(), 0)
})

test('边听边做：“停，改成郭明。”：停下，剩下的半句当新的一句交，编号是新的', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英，再')
  await t.hear('勾选赵桂英，停，')
  await t.hear('勾选赵桂英，停，改成郭明。', { final: true })
  assert.deepEqual(t.out(), ['召唤', '未完[1] 勾选赵桂英，', '停', '召唤', '整句[said_1] 改成郭明。'])
  // user_turn 说的是整句：对到剩下的那半句；模型跟着把它交来，也只应一声
  await t.turn('勾选赵桂英，停，改成郭明。')
  await t.delegate('改成勾选郭明')
  assert.equal(t.out().length, 5)
  await t.turn('勾选赵桂英，停，改成郭明。', { addressed: false })
  assert.deepEqual(t.out().at(-1), '收回[said_1] aside')
})

test('边听边做：停之后剩下的半句还没交，模型把整句交来了：只交剩下的、用他的原话，停掉的不会又做一遍', async () => {
  const whole = '勾选赵桂英，停，改成郭明。'
  const said = async (options) => {
    const t = await flowFront(options)
    await t.hear('勾选赵桂英，再')
    await t.clock.advance(1000)
    await t.hear('勾选赵桂英，停，')
    await t.hear(whole, { final: true })
    t.clear()
    return t
  }
  // 还在等判定
  const judging = await said({ judgeMs: 900 })
  const r = await judging.delegate('先勾选赵桂英，再改成勾选郭明')
  await judging.clock.advance(1000)
  assert.equal(r.status, 'accepted')
  assert.deepEqual(judging.out(), ['召唤', '整句[said_1] 改成郭明。'])
  // 刚报过不是对它说的，收回了
  const aside = await said()
  await aside.turn(whole, { addressed: false })
  await aside.delegate(whole)
  await aside.delegate(whole)
  assert.deepEqual(aside.out(), ['收回[said_1] aside', '召唤', '整句[said_2] 改成郭明。'])
  // 它只交了剩下的：说得更明白，用它的
  const own = await said({ judgeMs: 900 })
  await own.delegate('改成郭明那一行')
  await own.clock.advance(1000)
  assert.deepEqual(own.out(), ['召唤', '整句[said_2] 改成郭明那一行'])
})

test('边听边做：听到“停”已经停过了，模型一两秒后跟着调的 stop 不再停一次，不然会停掉刚交代的新事；只认一次', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英，再')
  await t.hear('停，改成郭明。', { turnId: '2', final: true })
  assert.deepEqual(t.out().slice(2), ['停', '召唤', '整句[said_1] 改成郭明。'])
  await t.clock.advance(1500)
  t.s.emit('stop', {})
  await t.clock.flush()
  assert.equal(t.out().length, 5, '新的一件事还在做')
  assert.equal(t.tracer.of('voice.stop_echo').length, 1)
  t.s.emit('stop', {})
  await t.clock.flush()
  assert.deepEqual(t.out().at(-1), '停', '第二次是真的')
})

test('边听边做：停过之后用户又说完了别的话，模型再调 stop 就照停', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英，再')
  await t.hear('停。', { turnId: '2', final: true })
  await t.clock.advance(1200)
  await t.hear('点导出。', { turnId: '3', final: true })
  await t.clock.advance(1200)
  t.s.emit('stop', {})
  await t.clock.flush()
  assert.deepEqual(t.out().slice(2), ['停', '召唤', '整句[3] 点导出。', '停'])
})

test('边听边做：模型先于我们听出来要停（“别做这个”）：照停；没说完的那句，定稿之后再看剩下什么', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英，这个')
  t.s.emit('stop', {})
  await t.clock.flush()
  assert.deepEqual(t.out().slice(1), ['未完[1] 勾选赵桂英，', '停'])
  await t.hear('勾选赵桂英，这个别弄了，换成郭明。', { final: true })
  assert.deepEqual(t.out().slice(3), ['召唤', '整句[said_1] 勾选赵桂英，这个别弄了，换成郭明。'], '整句再看一遍')
})

test('边听边做：按停止钮、在别处按了停：说到一半的整句作废，模型交来也不做', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  t.port.emit({ type: 'stop', source: 'button' })
  await t.hear(`${FILTER}${PICK}点`)
  await t.hear(`${FILTER}${PICK}点导出。`, { final: true })
  await t.turn(`${FILTER}${PICK}点导出。`)
  await t.delegate('切到待审批，勾选赵桂英和郭明，点导出')
  assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`, '停'])

  const u = await flowFront()
  await u.hear(`${FILTER}勾`)
  await u.clock.advance(1500)
  u.state('stopped') // 两次 Esc
  await u.hear(`${FILTER}${PICK}点`)
  assert.deepEqual(u.out(), ['召唤', `未完[1] ${FILTER}`])
})

test('边听边做：手上没有事的时候说“停”：不发停、也不当成一件事交', async () => {
  const t = await flowFront()
  await t.speech('start')
  await t.hear('停。', { final: true })
  await t.turn('停。')
  assert.deepEqual(t.out(), ['召唤'])
  assert.equal(t.asked.length, 0)
})

test('边听边做：话没说完、手上暂时没有步骤（会话报 listening）时说“停”也要停', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  t.state('listening')
  await t.hear(`${FILTER}停下来`)
  assert.deepEqual(t.out().at(-1), '停')
})

test('边听边做：模型把“停”当成一件事交来：停过的只应一声，没停过的照停', async () => {
  const t = await flowFront()
  await t.hear('勾选赵桂英，再')
  await t.hear('停。', { turnId: '2', final: true })
  const r = await t.delegate('停', { turnId: '2' })
  assert.match(r.text, /停下/)
  assert.deepEqual(t.out().slice(2), ['停'])

  const u = await flowFront()
  await u.hear('勾选赵桂英。', { final: true })
  await u.clock.advance(2000)
  await u.delegate('停下', { turnId: '9' })
  assert.deepEqual(u.out().at(-1), '停')
})

// ───────────────────────── 模型自己又交来 ─────────────────────────

test('边听边做：模型之后把同一句交来：只应一声，不再交；它改写过、说得更细都算同一句', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾`)
  await t.hear(`${FILTER}勾选赵桂英。`, { final: true })
  await t.turn(`${FILTER}勾选赵桂英。`)
  await t.clock.advance(1600)
  const r = await t.delegate('在当前页面上：把状态筛选切换到“待审批”，勾选赵桂英这条记录。')
  assert.equal(r.status, 'accepted')
  assert.match(r.text, /不用再说话/)
  assert.equal(t.out().length, 3)
  const [mine, matched] = t.tracer.of('voice.delegate')
  assert.deepEqual([mine.early, mine.turnId, matched.matched, matched.accepted], [true, '1', '1', true])

  // 做完了它才交来：告诉它已经做好了，别再说“我来”
  t.front.send({ type: 'done', summary: '好了', quiet: true })
  t.state('idle')
  assert.match((await t.delegate('把状态筛选切换到待审批，勾选赵桂英')).text, /已经做好了/)
})

test('边听边做：只交了前半句它就来交：只应一声，后面说的接着更新', async () => {
  for (const turnId of ['1', null]) {
    const t = await flowFront()
    await t.hear(`${FILTER}勾`)
    const r = await t.delegate('把状态筛选切换到待审批', { turnId })
    assert.equal(r.status, 'accepted')
    await t.hear(`${FILTER}${PICK}点`)
    await t.hear(`${FILTER}${PICK}点导出。`, { final: true })
    assert.deepEqual(t.out(), ['召唤', `未完[1] ${FILTER}`, `未完[1] ${FILTER}${PICK}`, `整句[1] ${FILTER}${PICK}点导出。`], String(turnId))
  }
})

test('边听边做：话没说完、还在判它就来交了：不用再判，用用户的原话交', async () => {
  const t = await flowFront({ judgeMs: 900 })
  await t.hear(`${FILTER}勾`)
  await t.clock.advance(200)
  await t.delegate('把状态筛选切换到待审批')
  assert.deepEqual(t.timed(), [[0, '召唤'], [200, `未完[1] ${FILTER}`]])
  assert.equal(t.asked[0].aborted, true)
  await t.clock.advance(1500)
  assert.equal(t.out().length, 2)

  // 一段都还没说完：先记着，说完一段就交，不问判定
  const u = await flowFront()
  await u.hear('把状态筛选切到')
  await u.delegate('把状态筛选切换到待审批')
  assert.deepEqual(u.out(), ['召唤'])
  await u.hear(`${FILTER}勾`)
  assert.deepEqual(u.out(), ['召唤', `未完[1] ${FILTER}`])
  assert.equal(u.asked.length, 0)
})

test('边听边做：整句还在判它就来交了：用它整理好的那句，我们不再交', async () => {
  const t = await flowFront({ judgeMs: 900 })
  await t.hear('把那个勾上。', { final: true })
  await t.clock.advance(300)
  await t.delegate('勾选赵桂英那一行')
  await t.clock.advance(1500)
  assert.deepEqual(t.out(), ['召唤', '召唤', '整句[said_1] 勾选赵桂英那一行'])
  assert.equal(t.asked[0].aborted, true)
  assert.deepEqual(t.tracer.of('voice.dispatch').map((d) => [d.aborted, d.action]), [[true, 'none']])
})

test('边听边做：它交来的是另一件事：照常交，编号另起（文字是它改写的，和原话对不上）', async () => {
  const t = await flowFront()
  await t.hear(FILTER, { final: true })
  await t.delegate('把状态筛选切到待审批')
  const r = await t.delegate('打开计算器')
  assert.equal(r.status, 'accepted')
  assert.deepEqual(t.out(), ['召唤', `整句[1] ${FILTER}`, '召唤', '整句[said_1] 打开计算器'])
  assert.equal('source' in t.up.at(-2), false, '不是用户开口召唤的')
  assert.deepEqual(t.port.last('voice_intent'), { type: 'voice_intent', text: '打开计算器', mode: 'act' })
  // 用户接着说的下一句，上一句是它
  await t.hear('再把它关掉。', { turnId: '2', final: true })
  assert.equal(t.asked.at(-1).context.previous, '打开计算器')
})

test('边听边做：它没带编号，但把用户后来补充的那句也并进去了（“第二封”）：是新的信息，照常交；只是晚到的，不交', async () => {
  const start = async () => {
    const t = await flowFront({ verdict: (text) => (text.includes('打开') ? 'task' : 'chat') })
    await t.hear('打开张三那封。', { final: true })
    await t.hear('嗯，第二封。', { turnId: '2', final: true })
    assert.deepEqual(t.out(), ['召唤', '整句[1] 打开张三那封。', '召唤'])
    return t
  }
  const more = await start()
  await more.delegate('打开张三的第二封邮件', { turnId: null })
  assert.deepEqual(more.out().at(-1), '整句[said_1] 打开张三的第二封邮件')

  const late = await start()
  await late.delegate('打开张三的那封邮件', { turnId: null })
  assert.equal(late.out().length, 3)
})

test('边听边做：同一句话引出两件不一样的事：第一件是我们交过的，第二件照常交；把一句话拆成几次交来的不算', async () => {
  const t = await flowFront()
  await t.hear(`${FILTER}勾选赵桂英。`, { final: true })
  await t.delegate('把状态筛选切到待审批')
  await t.delegate('勾选赵桂英')
  assert.equal(t.out().length, 2, '拆成了两次，都是这句话里的')
  await t.delegate('打开计算器')
  assert.deepEqual(t.out().at(-1), '整句[said_1] 打开计算器')
})

test('边听边做：等用户确认时它才把那句交来：是已经交过的，只应一声，不提醒“去点按钮”', async () => {
  const t = await flowFront()
  await t.hear('点批量通过。', { final: true })
  t.asking('c1', '批量通过 2 条吗？')
  await t.clock.advance(1000)
  const says = t.s.says().length
  const r = await t.delegate('点击批量通过')
  assert.equal(r.status, 'accepted')
  assert.equal(t.s.says().length, says)
})

test('边听边做：它问了一个问题，用户的回答不用判定（“第二个”看不出是不是要做事），模型说是对它说的就直接交', async () => {
  const t = await flowFront({ judgeMs: 900, verdict: () => 'chat' })
  await t.hear('打开张三那封，')
  await t.delegate('打开张三那封邮件')
  await t.hear('打开张三那封，然后转发。', { final: true })
  t.state('listening') // 会话停下来问：转发给谁
  await t.clock.advance(2000)
  t.clear()
  await t.hear('第二个。', { turnId: '2', final: true })
  await t.clock.advance(250)
  await t.turn('第二个。', { turnId: '2' })
  assert.deepEqual(t.out(), ['召唤', '整句[2] 第二个。'])
  assert.equal(t.asked[0].aborted, true)

  // 回答里带着“不对”也一样：它在等回答，没有在动的步骤，不用叫停手；停了再判成闲聊，这个回答就跟着收回了
  t.state('acting')
  t.state('listening')
  await t.clock.advance(2000)
  t.clear()
  await t.hear('不对，第三个。', { turnId: '4', final: true })
  await t.clock.advance(1000)
  assert.deepEqual(t.out(), ['召唤'])
  await t.turn('不对，第三个。', { turnId: '4' })
  assert.deepEqual(t.out(), ['召唤', '整句[4] 不对，第三个。'])

  // 没有人在等回答：照旧要判
  t.state('acting')
  t.state('idle')
  t.clear()
  await t.hear('第二个。', { turnId: '3', final: true })
  await t.turn('第二个。', { turnId: '3' })
  await t.clock.advance(1000)
  assert.deepEqual(t.out(), ['召唤'])
})

// ───────────────────────── 说话 ─────────────────────────

test('边听边做：短口令做完不说；短的结果照念，长的让它用不超过 15 个字说', async () => {
  const t = await flowFront()
  const done = async (msg) => {
    t.s.calls.length = 0
    t.front.send({ type: 'done', ...msg })
    await t.clock.advance(3000)
    return t.s.of('say').map((c) => [c.text, c.verbatim === true])
  }
  assert.deepEqual(await done({ summary: '好了', quiet: true }), [])
  assert.deepEqual(t.s.notes(), [], '也不写给它看：写一条会把待机的会话唤醒')
  assert.deepEqual(await done({ summary: '两条都通过了' }), [['两条都通过了', true]])
  const long = '已把状态筛选切到待审批，勾选了赵桂英和郭明，点了批量通过，把冯洋的金额改成 128.5，最后导出'
  assert.deepEqual(await done({ summary: long }), [[`${SPEAK_PREFIX}用不超过 15 个字把结果说给用户，只说结果，不复述步骤，数字照念：${long}`, false]])
})

test('边听边做：用户还在说话时不插话：结果压着，等他说完再说；压满 8 秒也不插', async () => {
  const t = await flowFront({ options: { replyGapMs: 800 } })
  await t.speech('start')
  await t.hear(`${FILTER}勾`)
  t.front.send({ type: 'fail', message: '找不到赵桂英' })
  for (let i = 0; i < 20; i++) { await t.clock.advance(500); await t.hear(`${FILTER}勾选${'赵'.repeat(i + 1)}`) }
  assert.deepEqual(t.s.says(), [], '十秒了，他还在说')
  await t.speech('stop')
  await t.hear(`${FILTER}勾选赵桂英。`, { final: true })
  await t.clock.advance(700)
  assert.deepEqual(t.s.says(), [])
  await t.clock.advance(200)
  assert.deepEqual(t.s.says(), ['找不到赵桂英'])
})

test('边听边做：会话在做、用户又在说新的话：不拿进度打断他；从他说完重新等 12 秒', async () => {
  const t = await flowFront({ options: { progressSilenceMs: 12_000, progressGapMs: 8000 } })
  await t.speech('start')
  await t.hear(`${FILTER}勾`)
  t.front.send({ type: 'step', title: '正在勾选“赵桂英”', state: 'running' })
  for (let i = 0; i < 30; i++) { await t.clock.advance(500); await t.hear(`${FILTER}勾选${'赵'.repeat(i + 1)}`) }
  await t.speech('stop')
  assert.deepEqual(t.s.says(), [])
  await t.clock.advance(11_000)
  assert.deepEqual(t.s.says(), [])
  await t.clock.advance(1500)
  assert.deepEqual(t.s.says(), ['还在做：勾选“赵桂英”'])
})

test('边听边做：步骤攒着只告诉它最新的一条，用户说话时先不给，做完就不给了', async () => {
  const t = await flowFront()
  const step = (title) => t.front.send({ type: 'step', title, state: 'running' })
  await t.hear(`${FILTER}勾`)
  step('正在切换“状态”')
  step('正在勾选“赵桂英”')
  await t.clock.advance(1500)
  assert.equal(t.s.notes().length, 1)
  assert.match(t.s.notes()[0], /赵桂英/)
  await t.speech('start')
  step('正在勾选“郭明”')
  await t.clock.advance(4000)
  assert.equal(t.s.notes().length, 1)
  await t.speech('stop')
  await t.clock.advance(1500)
  assert.equal(t.s.notes().length, 2)
  step('正在点“导出”')
  t.front.send({ type: 'done', summary: '好了', quiet: true })
  t.state('idle')
  await t.clock.advance(3000)
  assert.equal(t.s.notes().length, 2)
})

test('边听边做：照念的和“用不超过 15 个字说”的指令分开送，指令不会被念出来', async () => {
  const t = await flowFront()
  await t.speech('start')
  t.front.send({ type: 'fail', message: '第 3 行没勾上' })
  t.front.send({ type: 'done', summary: '已经把其余九条全部勾选并且点了批量通过然后导出' })
  await t.speech('stop')
  await t.clock.advance(100)
  const says = t.s.of('say')
  assert.deepEqual(says.map((c) => c.verbatim === true), [true, false])
  assert.equal(says[0].text, '第 3 行没勾上')
  assert.ok(says[1].text.startsWith(`${SPEAK_PREFIX}用不超过 15 个字`))
})

test('边听边做：会话要说的话：带 spoken 的只上字幕、不念；问用户的话逐字念，不再发给外壳', async () => {
  const t = await flowFront()
  const quiet = { type: 'caption', text: '已经切到待审批，后面的没有做', final: true, spoken: true }
  assert.equal(t.front.send(quiet), true)
  assert.equal(t.port.sent.at(-1), quiet)
  assert.deepEqual(t.s.says(), [])
  t.front.send({ type: 'caption', text: '转发给哪个张三？', final: true })
  await t.clock.advance(100)
  assert.deepEqual(t.s.of('say').map((c) => [c.text, c.verbatim]), [['转发给哪个张三？', true]])
  assert.equal(t.port.of('caption').length, 1)
})

// ───────────────────────── 轨迹 ─────────────────────────

test('边听边做：轨迹 voice.clause、voice.hold、voice.retract 只记编号、数字和结论，不记用户说的话', async () => {
  const t = await flowFront({ judgeMs: 260, verdict: (text) => (text.includes('筛选') ? 'task' : 'chat'), local: (text) => text.startsWith('撤销') })
  await t.hear('我跟你说，')
  await t.clock.advance(300)
  await t.hear(`我跟你说，${FILTER}`)
  await t.clock.advance(300)
  await t.hear(`我跟你说，${FILTER}不对`)
  await t.hear(`我跟你说，${FILTER}不对，换成已通过，`)
  await t.hear(`我跟你说，${FILTER}不对，换成已通过，谢谢。`, { final: true })
  await t.turn('', { addressed: false })
  await t.hear('撤销。', { turnId: '2', final: true })
  assert.deepEqual(t.tracer.of('voice.clause').map(({ name, ...rest }) => rest), [
    { turnId: '1', n: 1, chars: 5, verdict: 'chat', ms: 260, local: false, action: 'none' },
    { turnId: '1', n: 2, chars: 16, verdict: 'task', ms: 260, local: false, action: 'intent' },
    { turnId: '1', n: 3, chars: 25, local: false, action: 'update' },
    { turnId: '1', n: 4, chars: 28, local: false, action: 'final' },
    { turnId: '2', n: 1, chars: 3, local: true, action: 'final' },
  ])
  assert.deepEqual(t.tracer.of('voice.hold').map(({ name, ...rest }) => rest), [{ turnId: '1' }])
  assert.deepEqual(t.tracer.of('voice.retract').map(({ name, ...rest }) => rest), [{ turnId: '1', reason: 'aside' }])
  assert.equal(t.tracer.of('voice.text').length, 2, '定稿的话照旧记一条')
})

// ───────────────────────── 它自己的应声 ─────────────────────────

const ASK = '现在筛选的是什么状态？'
/** 语音模型要自己回应这一句了，还没出声。 */
const replies = async (t, turnId = '1', itemId = 'r1') => {
  t.s.emit('agent_reply', { turnId, itemId })
  await t.clock.advance(0)
}
const cancelled = (t) => t.s.of('interrupt').map((c) => c.itemId)

test('它的应声：已经交给会话的那一句，一个字都不让它说；结果一到就念，不用等它把“好，我看一下”念完', async () => {
  const t = await flowFront({ options: { replyGapMs: 800 } })
  await t.speech('start')
  await t.hear(ASK, { final: true })
  await t.speech('stop')
  assert.equal(t.out().at(-1), `整句[1] ${ASK}`)
  await replies(t)
  assert.deepEqual(cancelled(t), ['r1'])
  assert.deepEqual(t.tracer.of('voice.hush').map((r) => r.turnId), ['1'])
  // 它的历史里补上这一声：不然在它看来这一句没人办，下一次轮到它开口会先补交一遍
  assert.deepEqual(t.s.of('answered').map((c) => c.text), ['好。'])
  assert.deepEqual(t.s.notes(), [])
  // 叫停之前已经在路上的声音和字幕：不放，也不上屏
  t.s.agentSays('r1', '好，我看一下屏幕。')
  await t.clock.advance(400)
  assert.deepEqual(t.audio.of('play'), [])
  assert.deepEqual(t.port.of('caption'), [])
  t.front.send({ type: 'done', summary: '现在是全部状态' })
  await t.clock.advance(0)
  assert.deepEqual(t.s.says(), ['现在是全部状态'], '它不开口，就不用留那 0.8 秒给它')
})

test('它的应声：结果比它的回应还早：先压着，等知道它不会开口了马上念；它又迟迟不来，照旧等够 0.8 秒', async () => {
  const t = await flowFront({ options: { replyGapMs: 800 } })
  await t.speech('start')
  await t.hear(ASK, { final: true })
  await t.speech('stop')
  t.front.send({ type: 'done', summary: '现在是全部状态' })
  await t.clock.advance(300)
  assert.deepEqual(t.s.says(), [])
  await replies(t)
  assert.deepEqual(t.s.calls.filter((c) => ['interrupt', 'say'].includes(c.method)).map((c) => c.method), ['interrupt', 'say'])

  const none = await flowFront({ options: { replyGapMs: 800 } })
  await none.speech('start')
  await none.hear(ASK, { final: true })
  await none.speech('stop')
  none.front.send({ type: 'done', summary: '现在是全部状态' })
  await none.clock.advance(700)
  assert.deepEqual(none.s.says(), [])
  await none.clock.advance(100)
  assert.deepEqual(none.s.says(), ['现在是全部状态'])
})

test('它的应声：没让它说的是上一句，他又开口了：这一句还是要给它留时间', async () => {
  const t = await flowFront({ options: { replyGapMs: 800 } })
  await t.speech('start')
  await t.hear(ASK, { final: true })
  await t.speech('stop')
  await replies(t)
  await t.clock.advance(100)
  await t.speech('start')
  await t.hear('今天外面挺冷的吧？', { turnId: '2', final: true })
  t.front.send({ type: 'done', summary: '现在是全部状态' })
  await t.speech('stop')
  await t.clock.advance(700)
  assert.deepEqual(t.s.says(), [])
  await t.clock.advance(100)
  assert.deepEqual(t.s.says(), ['现在是全部状态'])
})

test('它的应声：判定比它慢，它还没出声：交出去的那一刻叫停；已经出了声的先让它说，结果来了再掐', async () => {
  const slow = await flowFront({ judgeMs: 300 })
  await slow.hear(ASK, { final: true })
  await replies(slow)
  assert.deepEqual(cancelled(slow), [], '还不知道是不是要做的事')
  await slow.clock.advance(300)
  assert.equal(slow.out().at(-1), `整句[1] ${ASK}`)
  assert.deepEqual(cancelled(slow), ['r1'])

  const late = await flowFront({ judgeMs: 300 })
  await late.hear(ASK, { final: true })
  await replies(late)
  late.s.agentSays('r1', '好，我看一下屏幕。', { stop: false })
  await late.clock.advance(300)
  assert.equal(late.out().at(-1), `整句[1] ${ASK}`)
  assert.deepEqual(cancelled(late), [], '光剩半个“好”比说完更难听')
  late.front.send({ type: 'step', title: '正在看状态筛选', state: 'running' })
  await late.clock.advance(100)
  assert.deepEqual(late.audio.of('clear'), [])
  late.front.send({ type: 'done', summary: '现在是全部状态' })
  await late.clock.advance(0)
  assert.equal(late.audio.of('clear').length, 1)
  assert.deepEqual(cancelled(late), ['r1'])
  assert.deepEqual(late.s.says(), ['现在是全部状态'])
})

test('它的应声：历史里补的那一声跟着用户的话用中文或英文；连接器记不了的，告诉它一声', async () => {
  const en = await flowFront()
  await en.hear('Click export.', { final: true })
  await replies(en)
  assert.deepEqual(en.s.of('answered').map((c) => c.text), ['OK.'])

  const old = await flowFront()
  old.s.answered = undefined
  await old.hear(ASK, { final: true })
  await replies(old)
  assert.deepEqual(old.s.notes(), [`【后台·仅供了解】用户说的“${ASK}”已经在办了，不用再交。`])
})

test('它的应声：没让它说的那一句，它接着聊别的时又交来：认得出，不再做一遍；停掉的那件也不会又做起来', async () => {
  const t = await flowFront({ verdict: (text) => (/冷|再来/.test(text) ? 'chat' : 'task') })
  await t.hear('点导出。', { final: true })
  await replies(t)
  await t.hear('勾选赵桂英。', { turnId: '2', final: true })
  await replies(t, '2', 'r2')
  t.front.send({ type: 'done', summary: '好了', quiet: true })
  t.state('idle')
  await t.hear('今天外面挺冷的吧？', { turnId: '3', final: true })
  const sent = t.out().length
  for (const request of ['点击导出', '在刚才的列表里，勾选赵桂英这一条。']) {
    const r = await t.delegate(request, { turnId: '3' })
    assert.equal(r.status, 'accepted')
    assert.match(r.text, /已经做好了/, request)
  }
  assert.equal(t.out().length, sent, '一件都没有再交')
  // 他说的是另一个人：照常交
  await t.delegate('勾选郭明', { turnId: '3' })
  assert.equal(t.out().at(-1), '整句[said_1] 勾选郭明')

  // 判定说是闲聊，它听懂了是要再来一次：照常交
  const again = await flowFront({ verdict: (text) => (/再来/.test(text) ? 'chat' : 'task') })
  await again.hear('点导出。', { final: true })
  await replies(again)
  await again.hear('再来一次吧。', { turnId: '2', final: true })
  await again.delegate('点导出', { turnId: '2' })
  assert.equal(again.out().at(-1), '整句[said_1] 点导出')

  // 这一句里有前面没说过的，它用上了：是冲着这一句来的
  const other = await flowFront({ verdict: (text) => (/第二页/.test(text) ? 'chat' : 'task') })
  await other.hear('点导出。', { final: true })
  await replies(other)
  await other.hear('第二页的也要。', { turnId: '2', final: true })
  await other.delegate('翻到第二页，点导出', { turnId: '2' })
  assert.equal(other.out().at(-1), '整句[said_1] 翻到第二页，点导出')

  // 停掉的：它后来补交，不能又做起来
  const stopped = await flowFront({ verdict: (text) => (/冷/.test(text) ? 'chat' : 'task') })
  await stopped.hear('把状态筛选切到待审批，然后勾选赵桂英。', { final: true })
  await replies(stopped)
  stopped.state('acting')
  await stopped.hear('停。', { turnId: '2', final: true })
  stopped.state('idle')
  await stopped.hear('今天外面挺冷的吧？', { turnId: '3', final: true })
  const before = stopped.out().length
  const r = await stopped.delegate('把状态筛选切换到待审批，然后勾选赵桂英', { turnId: '3' })
  assert.match(r.text, /停下/)
  assert.equal(stopped.out().length, before)
})

test('它的应声：闲聊、不是它回应的那一句、说了再见的，照常让它说', async () => {
  const chat = await flowFront({ verdict: () => 'chat' })
  await chat.hear('今天外面挺冷的吧？', { final: true })
  await replies(chat)
  chat.s.agentSays('r1', '是挺冷的，多穿点。')
  await chat.clock.advance(0)
  assert.deepEqual(cancelled(chat), [])
  assert.equal(chat.audio.of('play').length, 2)

  const other = await flowFront({ verdict: (text) => (text === ASK ? 'task' : 'chat') })
  await other.hear(ASK, { final: true })
  await other.hear('今天外面挺冷的吧？', { turnId: '2', final: true })
  await replies(other, '2', 'r2')
  assert.deepEqual(cancelled(other), [])
  other.s.agentSays('r2', '是挺冷的，多穿点。', { stop: false })
  other.front.send({ type: 'done', summary: '现在是全部状态' })
  await other.clock.advance(0)
  assert.deepEqual(other.audio.of('clear'), [], '它在回答另一句话：等它说完')
  assert.deepEqual(other.s.says(), [])

  const bye = await flowFront()
  await bye.hear('把这个导出来，没别的了，再见。', { final: true })
  assert.match(bye.out().at(-1), /^整句/)
  await replies(bye)
  assert.deepEqual(cancelled(bye), [], '它要道别，然后结束对话')
})

test('它的应声：正给它看屏幕：不拦，图表、照片只有它答得了', async () => {
  const t = await flowFront({ profile: { capabilities: { vision: 'screen' } }, screen: { enabled: true, video: {} } })
  assert.equal(t.feed.started, true)
  await t.hear(ASK, { final: true })
  assert.equal(t.out().at(-1), `整句[1] ${ASK}`)
  await replies(t)
  assert.deepEqual(cancelled(t), [])
})

// ───────────────────────── 真实录音 ─────────────────────────

/** 录好的几段。 */
const recordings = Object.keys(SPEECHES).map((name) => JSON.parse(readFileSync(new URL(`../../bench/e2e/speech/${name}.json`, import.meta.url), 'utf8')))

/** 把一段录音按原来的时刻放一遍。 */
async function replay(name, options = {}) {
  const rec = recordings.find((r) => r.name === name)
  const t = await flowFront({ judgeMs: 260, ...options })
  for (const [ms, type, payload] of rec.events) {
    if (!['user_speech', 'user_text', 'user_turn', 'delegate', 'stop'].includes(type)) continue
    await t.at(ms)
    t.s.emit(type, { ...payload })
    await t.clock.advance(0)
  }
  await t.clock.advance(3000)
  return t
}

test('边听边做：每一段真实录音放一遍：一句最多一条整句，编号不乱，文字只来自转写，模型交来的都认得出', async () => {
  for (const rec of recordings) {
    const t = await replay(rec.name)
    const texts = rec.events.filter(([, type]) => type === 'user_text').map(([, , p]) => p.text)
    const requests = rec.events.filter(([, type]) => type === 'delegate').map(([, , p]) => p.request)
    const byTurn = Map.groupBy(t.up.filter((m) => m.turnId), (m) => m.turnId)
    for (const [turnId, msgs] of byTurn) {
      const finals = msgs.filter((m) => m.type === 'intent' && m.final)
      assert.ok(finals.length <= 1, `${rec.name}：第 ${turnId} 句交了 ${finals.length} 次整句`)
      const ended = msgs.findIndex((m) => m.type === 'retract')
      assert.ok(ended < 0 || ended === msgs.length - 1, `${rec.name}：收回之后又发了`)
      // 自己编号的只有一种：停下的那一句里没交完的几段，说“继续”时接着交。别的都从句首给全
      const own = turnId.startsWith('said_')
      for (const m of msgs.filter((x) => x.type === 'intent')) {
        assert.ok(texts.some((x) => (own ? x.includes(m.text) : x.startsWith(m.text))), `${rec.name}：${m.text}`)
        assert.ok(!requests.includes(m.text), `${rec.name}：模型交来的那句没认出来，又交了一遍`)
      }
    }
  }
})

test('边听边做：真实录音：说到一半改口、说到一半喊停、对旁人说的话', async () => {
  const fix = await replay('fix')
  assert.deepEqual(fix.timed().filter(([, line]) => /停手|整句/.test(line)).map(([ms, line]) => [ms, line.slice(0, 5)]), [[6698, '停手[1]'], [8812, '整句[1]']])

  const stop = await replay('stop')
  assert.deepEqual(stop.timed().slice(-1), [[5726, '停']])

  const aside = await replay('aside', { verdict: () => 'chat' })
  assert.deepEqual(aside.out(), ['召唤'])
  const wrong = await replay('aside') // 判错了：等模型说不是对它说的，收回
  assert.deepEqual(wrong.timed().at(-1), [5764, '收回[6] aside'])

  const hold = await replay('hold')
  assert.deepEqual(hold.out().slice(-3).map((x) => x.slice(0, 5)), ['停手[2]', '整句[2]', '收回[2]'])
})
