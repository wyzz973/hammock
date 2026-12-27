import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SPEAK_PREFIX } from './front/instructions.mjs'
import { setupFront } from './front/testing.mjs'
import { fakeProfile } from './testing/fake-session.mjs'

/**
 * 抢跑（contract “VoiceFront 的行为”的抢跑一段）：档案的 dispatch 为 'transcript' 时，用户这一句说完、模型判定是对它说的，
 * 先问只看文字的 judge；'task' 就不等模型立刻交给会话，模型随后交来的同一句只回 accepted。
 * 假档案拿 moss-live 当例子：真全双工、dispatch 为 transcript、verbatim。
 */

const MOSS = fakeProfile({ id: 'moss-live', connector: 'moss-live', capabilities: { fullDuplex: true, verbatim: true, delegation: 'tool' }, dispatch: 'transcript' })

function judgeOf(verdict) {
  const calls = []
  const fn = (text) => { calls.push(text); return typeof verdict === 'function' ? verdict(text) : Promise.resolve(verdict) }
  fn.calls = calls
  return fn
}

async function setup({ verdict = 'task', profile = MOSS, judge = undefined } = {}) {
  const j = judge === undefined ? judgeOf(verdict) : judge
  const t = setupFront({ profile, profileId: profile.id, judge: j })
  const s = await t.live()
  return { ...t, s, judge: j }
}

test('judge 说是要做事：不等模型，用户这句话立刻交给会话（summon、intent、voice_intent）；模型随后交来的同一句（同一个 turnId）只回 accepted，不交第二遍', async () => {
  const t = await setup()
  t.s.emit('user_text', { text: '把这封邮件转给张三', final: true, turnId: 't1' })
  t.s.emit('user_turn', { turnId: 't1', text: '把这封邮件转给张三', addressed: true })
  await t.clock.flush()
  assert.deepEqual(t.judge.calls, ['把这封邮件转给张三'], '只给文字')
  assert.deepEqual(t.up.slice(-2), [
    { type: 'summon' },
    { type: 'intent', text: '把这封邮件转给张三', final: true, source: 'voice', mode: 'act' },
  ])
  assert.deepEqual(t.port.last('voice_intent'), { type: 'voice_intent', text: '把这封邮件转给张三', mode: 'act' })
  assert.deepEqual(t.tracer.of('voice.dispatch').map((r) => [r.turnId, r.verdict, r.action]), [['t1', 'task', 'early']])
  assert.equal(t.tracer.of('voice.delegate').at(-1).early, true)
  // 3 秒后模型才交过来
  await t.clock.advance(3000)
  const id = t.s.delegate('把当前邮件转发给张三', 'act', 'call_9')
  t.s.emit('delegate', { id: 'call_x', request: '把当前邮件转发给张三', mode: 'act', turnId: 't1' })
  await t.clock.flush()
  assert.equal(t.intents().length, 1, '只交了一遍')
  assert.deepEqual(t.s.of('resolve').map((c) => [c.id, c.status]), [[id, 'accepted'], ['call_x', 'accepted']])
  assert.ok(t.tracer.of('voice.delegate').some((r) => r.matched === 't1'))
})

test('没有 turnId：10 秒内、文字相近的才算同一句；不相近的、或者 10 秒以后的照常交出去', async () => {
  const t = await setup()
  t.s.emit('user_turn', { text: '帮我把音量调大一点', addressed: true })
  await t.clock.flush()
  assert.equal(t.intents().length, 1)
  await t.clock.advance(4000)
  t.s.delegate('把系统音量调大一点')
  await t.clock.flush()
  assert.equal(t.intents().length, 1, '一半以上的字重合：同一句')
  t.s.delegate('顺便打开备忘录')
  await t.clock.flush()
  assert.equal(t.intents().length, 2, '不相近：新的一件事')
  t.s.emit('user_turn', { text: '把屏幕亮度调低', addressed: true })
  await t.clock.flush()
  assert.equal(t.intents().length, 3)
  await t.clock.advance(10_001)
  t.s.delegate('把屏幕亮度调低')
  await t.clock.flush()
  assert.equal(t.intents().length, 4, '10 秒以后不再对')
})

test('judge 说是闲聊：什么都不做；之后模型真的交来了再照常交出去', async () => {
  const t = await setup({ verdict: 'chat' })
  t.s.emit('user_turn', { turnId: 't1', text: '今天天气怎么样', addressed: true })
  await t.clock.flush()
  assert.equal(t.intents().length, 0)
  t.s.emit('delegate', { id: 'd1', request: '看看屏幕上的天气预报', mode: 'act', turnId: 't1' })
  await t.clock.flush()
  assert.deepEqual(t.intents().map((m) => m.text), ['看看屏幕上的天气预报'])
})

test('judge 1200 毫秒没回答按闲聊处理（并中止它）；judge 出错也按闲聊；judge 收到 { signal, turnId }', async () => {
  const seen = []
  const never = judgeOf((text) => new Promise(() => {}))
  const spy = (text, opts) => { seen.push(opts); return never(text, opts) }
  const t = await setup({ judge: spy })
  t.s.emit('user_turn', { turnId: 't1', text: '把这个文件发给王五', addressed: true })
  await t.clock.advance(1199)
  assert.equal(t.tracer.of('voice.dispatch').length, 0)
  assert.equal(seen[0].turnId, 't1')
  assert.ok(seen[0].signal instanceof AbortSignal)
  assert.equal(seen[0].signal.aborted, false)
  await t.clock.advance(1)
  assert.deepEqual(t.tracer.of('voice.dispatch').map((r) => [r.verdict, r.timedOut, r.action]), [['chat', true, 'none']])
  assert.equal(seen[0].signal.aborted, true, '超时就中止判定的请求')
  assert.equal(t.intents().length, 0)
  t.s.emit('delegate', { id: 'd1', request: '把这个文件发给王五', mode: 'act', turnId: 't1' })
  await t.clock.flush()
  assert.equal(t.intents().length, 1)
  const broken = judgeOf(() => Promise.reject(new Error('判定模型挂了')))
  const t2 = await setup({ judge: broken })
  t2.s.emit('user_turn', { turnId: 't1', text: '把这个文件发给王五', addressed: true })
  await t2.clock.flush()
  assert.equal(t2.intents().length, 0)
  assert.equal(t2.tracer.of('voice.dispatch')[0].verdict, 'chat')
})

test('等 judge 的时候模型先交来了：交来的那句照常交出去，判定被中止，后来说 task 也不再交；对话结束时也中止', async () => {
  const d = Promise.withResolvers()
  let signal = null
  const t = await setup({ judge: (text, opts) => { signal = opts.signal; return d.promise } })
  t.s.emit('user_turn', { turnId: 't1', text: '把这封邮件归档', addressed: true })
  await t.clock.flush()
  t.s.emit('delegate', { id: 'd1', request: '把当前邮件归档', mode: 'act', turnId: 't1' })
  await t.clock.flush()
  assert.deepEqual(t.intents().map((m) => m.text), ['把当前邮件归档'])
  assert.equal(signal.aborted, true, '这一句模型已经自己交了：中止判定')
  d.resolve('task')
  await t.clock.flush()
  assert.equal(t.intents().length, 1)
  assert.equal(t.tracer.of('voice.dispatch').at(-1).action, 'none')
  // 对话结束：正在等的判定也中止
  let signal2 = null
  const t2 = await setup({ judge: (text, opts) => { signal2 = opts.signal; return new Promise(() => {}) } })
  t2.s.emit('user_turn', { turnId: 't1', text: '把这封邮件归档', addressed: true })
  await t2.clock.flush()
  t2.port.emit({ type: 'voice', action: 'stop' })
  assert.equal(signal2.aborted, true)
})

test('不抢跑的情形：addressed 为 false、档案是 handover（缺省）、没有注入 judge、正在等确认、“指给我看”一类、同一句来两遍', async () => {
  const t = await setup()
  t.s.emit('user_turn', { turnId: 't1', text: '你去把门关上', addressed: false })
  await t.clock.flush()
  assert.equal(t.judge.calls.length, 0, '对旁人说的话')
  t.asking()
  t.s.emit('user_turn', { turnId: 't2', text: '好，发吧', addressed: true })
  await t.clock.flush()
  assert.equal(t.judge.calls.length, 0, '确认期间')
  t.state('idle')
  t.s.emit('user_turn', { turnId: 't3', text: '教我怎么设置自动回复', addressed: true })
  t.s.emit('user_turn', { turnId: 't4', text: '指给我看在哪里改密码', addressed: true })
  await t.clock.flush()
  assert.equal(t.judge.calls.length, 0, '指给我看一类等模型带着 mode 交')
  t.s.emit('user_turn', { turnId: 't5', text: '把窗口最大化', addressed: true })
  t.s.emit('user_turn', { turnId: 't5', text: '把窗口最大化', addressed: true })
  await t.clock.flush()
  assert.equal(t.judge.calls.length, 1, '同一句只问一次')
  assert.equal(t.intents().length, 1)
  const handover = await setup({ profile: fakeProfile({ capabilities: { fullDuplex: true } }) })
  handover.s.emit('user_turn', { turnId: 't1', text: '把窗口最大化', addressed: true })
  await handover.clock.flush()
  assert.equal(handover.judge.calls.length, 0, 'dispatch 缺省 handover')
  assert.equal(handover.intents().length, 0)
  const noJudge = await setup({ judge: null })
  noJudge.s.emit('user_turn', { turnId: 't1', text: '把窗口最大化', addressed: true })
  await noJudge.clock.flush()
  assert.equal(noJudge.intents().length, 0, '没有 judge 等同于永远闲聊')
})

test('有事在做时这一句是“停”：直接停，不去问 judge', async () => {
  const t = await setup()
  t.state('acting')
  t.s.emit('user_turn', { turnId: 't1', text: '停！', addressed: true })
  assert.deepEqual(t.up.at(-1), { type: 'stop', source: 'voice' })
  await t.clock.flush()
  assert.equal(t.judge.calls.length, 0)
})

test('事情先做完、模型还没交出来：结果照样 say；模型后来交来同一句也不再做第二遍', async () => {
  const t = await setup()
  t.s.emit('user_turn', { turnId: 't1', text: '现在有几封未读', addressed: true })
  await t.clock.flush()
  assert.equal(t.intents().length, 1)
  t.state('planning')
  t.front.send({ type: 'done', summary: '一共 3 封未读' })
  t.state('idle')
  assert.deepEqual(t.s.of('say').at(-1), { method: 'say', text: '一共 3 封未读', verbatim: true })
  await t.clock.advance(5000)
  t.s.emit('delegate', { id: 'd1', request: '查看现在有几封未读邮件', mode: 'act', turnId: 't1' })
  await t.clock.flush()
  assert.equal(t.intents().length, 1)
  assert.ok(!t.s.says().some((x) => x.startsWith(SPEAK_PREFIX) && x.includes('3 封')), 'verbatim 的连接器念原话，不加前缀')
})
