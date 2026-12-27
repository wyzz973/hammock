import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SPEAK_PREFIX, VOICE_INSTRUCTIONS, speakText } from './front/instructions.mjs'
import { setupFront } from './front/testing.mjs'
import { fakeProfile } from './testing/fake-session.mjs'

/**
 * 语音前台和时间有关的行为：空闲结束、硬上限、断线重连、厂商会话上限前换连接、进度播报、说话的节奏、
 * 模型说聊完了、外壳重启、主机退出。时间全用可控的时钟。
 */

// ───────────────────────── 空闲和上限 ─────────────────────────

test('空闲：两边都没出声、会话也没在做事，90 秒结束（reason idle）；有动静就重新算', async () => {
  const t = setupFront()
  const s = await t.live()
  await t.clock.advance(60_000)
  s.userSays('嗯')
  await t.clock.advance(89_000)
  assert.equal(t.front.state, 'live', '从最后一次出声算')
  await t.clock.advance(1000)
  assert.equal(t.front.state, 'off')
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'ended', reason: 'idle', screen: 'unavailable' })
  assert.equal(t.tracer.of('voice.close')[0].reason, 'idle')
  assert.equal(s.closed, true)
  assert.equal(t.audio.of('stop').length, 1, '麦克风关掉')
})

test('空闲：会话在做事时不结束；做完之后重新算 90 秒；档案的 idleCloseSeconds 优先', async () => {
  const t = setupFront()
  await t.live()
  t.state('planning')
  await t.clock.advance(300_000)
  assert.equal(t.front.state, 'live', '有事在做')
  t.state('idle')
  await t.clock.advance(89_999)
  assert.equal(t.front.state, 'live')
  await t.clock.advance(1)
  assert.equal(t.front.state, 'off')
  const t2 = setupFront({ profile: fakeProfile({ session: { idleCloseSeconds: 30 } }) })
  await t2.live()
  await t2.clock.advance(30_000)
  assert.equal(t2.port.last('voice').reason, 'idle')
})

test('空闲：它在说话、用户在说话时不算空闲', async () => {
  const t = setupFront()
  const s = await t.live()
  s.emit('user_speech', { phase: 'start' })
  await t.clock.advance(200_000)
  assert.equal(t.front.state, 'live')
  s.emit('user_speech', { phase: 'stop' })
  // 它一直在说（声音一块接一块地来）
  for (let i = 0; i < 20; i++) {
    s.emit('agent_audio', { pcm: Buffer.alloc(48_000 * 10), itemId: 'long' })
    await t.clock.advance(10_000)
  }
  assert.equal(t.front.state, 'live')
  t.audio.finish('long')
  await t.clock.advance(90_000)
  assert.equal(t.front.state, 'off', '说完了再算空闲')
})

test('单次对话的硬上限：30 分钟一到就结束（reason limit），一直有动静也一样', async () => {
  const t = setupFront()
  const s = await t.live()
  for (let i = 0; i < 29; i++) { await t.clock.advance(60_000); s.userSays('还在') }
  assert.equal(t.front.state, 'live')
  await t.clock.advance(60_000)
  assert.equal(t.front.state, 'off')
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'ended', reason: 'limit', screen: 'unavailable' })
})

// ───────────────────────── 重连 ─────────────────────────

test('断线：悄悄重连（外壳的状态不变）；新会话的说明只带一段前情摘要，不重放任何委托；手上的事不受影响', async () => {
  const t = setupFront()
  const s1 = await t.live()
  s1.userSays('把这封邮件转给张三')
  s1.delegate('把这封邮件转给张三')
  await t.clock.flush()
  s1.agentSays('a1', '好', { chunks: 1 })
  t.state('acting')
  const voiceMsgs = t.port.of('voice').length
  const intents = t.intents().length
  s1.drop()
  assert.equal(t.front.voice.reconnecting, true)
  assert.equal(t.front.state, 'live')
  await t.clock.advance(250)
  const s2 = t.session()
  assert.notEqual(s2, s1)
  assert.equal(t.front.voice.reconnecting, false)
  assert.equal(t.port.of('voice').length, voiceMsgs, '外壳看不出来')
  const instructions = t.create.calls.at(-1).options.instructions
  assert.ok(instructions.startsWith(VOICE_INSTRUCTIONS))
  assert.match(instructions, /用户：把这封邮件转给张三/)
  assert.match(instructions, /你：好/)
  assert.match(instructions, /手上正在做的事：把这封邮件转给张三（已经交出去了，不要再交一次）/)
  assert.equal(s2.of('resolve').length, 0, '不重放委托')
  await t.clock.flush()
  assert.equal(t.intents().length, intents, '不再交一遍')
  assert.ok(!t.up.some((m) => m.type === 'stop'), '没有停下手上的事')
  assert.equal(t.tracer.of('voice.open').at(-1).reconnect, 1)
  // 旧会话关掉，它后来再发的事件不理
  assert.equal(s1.closed, true)
  s1.delegate('旧连接上的')
  await t.clock.flush()
  assert.equal(t.intents().length, intents)
})

test('断线重连期间：规划模型的字幕原样显示在胶囊上；接上之后照常念', async () => {
  const t = setupFront()
  const s1 = await t.live()
  const hold = t.create.holdNext()
  s1.drop()
  await t.clock.advance(250)
  const caption = { type: 'caption', text: '找到了', final: true }
  t.front.send(caption)
  assert.equal(t.port.last('caption'), caption)
  const done = { type: 'done', summary: '已经找到' }
  t.front.send(done)
  assert.equal(t.port.last('done'), done, '完成卡照发')
  hold.release()
  await t.clock.flush()
  const s2 = t.session()
  // 摘要写好之后（连接中途）才到的结果：接上之后补一条只让它知道的消息
  assert.ok(s2.notes().some((n) => n.includes('已经找到') && n.includes('找到了')), s2.notes().join('|'))
  assert.equal(s2.of('say').length, 0, '不再念一遍')
  t.front.send({ type: 'caption', text: '接着做', final: true })
  assert.equal(s2.says().at(-1), `${SPEAK_PREFIX}接着做`)
  // 断线之前就到了的，在新会话的说明（摘要）里
  const t2 = setupFront()
  const a1 = await t2.live()
  const hold2 = t2.create.holdNext()
  a1.drop()
  t2.front.send({ type: 'done', summary: '发好了' })
  await t2.clock.advance(250)
  hold2.release()
  await t2.clock.flush()
  assert.match(t2.create.calls.at(-1).options.instructions, /后台：发好了/)
})

test('断线重连最多两次；第三次断就结束（error dropped）；连上之后稳定一分钟补回次数', async () => {
  const t = setupFront()
  const s1 = await t.live()
  s1.drop()
  await t.clock.advance(250)
  t.session().drop()
  await t.clock.advance(250)
  assert.equal(t.front.state, 'live')
  assert.equal(t.create.created.length, 3)
  t.session().drop()
  await t.clock.flush()
  assert.equal(t.front.state, 'off')
  assert.deepEqual(t.port.last('voice').error, { code: 'dropped', message: '语音连接已断开' })
  // 稳定一分钟补回次数（空闲结束放宽到一小时，免得等的时候先空闲结束）
  const t2 = setupFront({ profile: fakeProfile({ session: { idleCloseSeconds: 3600 } }) })
  await t2.live()
  for (let i = 0; i < 4; i++) {
    t2.session().drop()
    await t2.clock.advance(250)
    await t2.clock.advance(60_000)
  }
  assert.equal(t2.front.state, 'live')
  assert.equal(t2.create.created.length, 5)
})

test('重连失败也算一次：第一次重连失败，1 秒后再试一次成功；再失败就结束', async () => {
  const t = setupFront({ failures: [null, 'VOICE_CONNECT'] })
  const s1 = await t.live()
  s1.drop()
  await t.clock.advance(250)
  assert.equal(t.create.created.length, 1, '第一次重连失败')
  await t.clock.advance(1000)
  assert.equal(t.create.created.length, 2)
  assert.equal(t.front.state, 'live')
  const t2 = setupFront({ failures: [null, 'VOICE_CONNECT', 'VOICE_CONNECT'] })
  await t2.live()
  t2.session().drop()
  await t2.clock.advance(250)
  await t2.clock.advance(1000)
  assert.equal(t2.front.state, 'off')
  assert.equal(t2.port.last('voice').error.code, 'dropped')
})

test('厂商的单次会话上限（档案 session.maxMinutes）：到之前找空档悄悄换一条连接，不算重连次数；它在说话时等说完', async () => {
  const t = setupFront({ profile: fakeProfile({ session: { maxMinutes: 10, idleCloseSeconds: 3600 } }) })
  const s1 = await t.live()
  await t.clock.advance(10 * 60_000 - 20_000 - 1)
  assert.equal(t.create.created.length, 1)
  s1.agentSays('a1', '正在说一句话', { stop: false })
  await t.clock.advance(1)
  assert.equal(t.create.created.length, 1, '它在说话：等说完')
  s1.emit('agent_speech', { phase: 'stop', itemId: 'a1' })
  t.audio.finish('a1')
  await t.clock.flush()
  assert.equal(t.create.created.length, 2)
  assert.equal(s1.closed, true)
  assert.match(t.create.calls.at(-1).options.instructions, /连接换过一次/)
  assert.equal(t.tracer.of('voice.open').at(-1).rotate, true)
  // 一直有人在说话：到上限前 1 秒也要换
  const s2 = t.session()
  s2.emit('user_speech', { phase: 'start' })
  await t.clock.advance(10 * 60_000 - 20_000)
  assert.equal(t.create.created.length, 2)
  await t.clock.advance(19_000)
  assert.equal(t.create.created.length, 3)
  // 换连接不算重连次数：接着断两次都还能重连
  t.session().drop()
  await t.clock.advance(250)
  t.session().drop()
  await t.clock.advance(250)
  assert.equal(t.front.state, 'live')
})

test('厂商在上限处先把连接关了：当作换连接，不算重连次数', async () => {
  const t = setupFront({ profile: fakeProfile({ session: { maxMinutes: 10 } }), options: { rotateLeadMs: 20_000 } })
  const s1 = await t.live()
  s1.emit('user_speech', { phase: 'start' })
  await t.clock.advance(10 * 60_000 - 15_000)
  s1.drop()
  await t.clock.advance(250)
  assert.equal(t.tracer.of('voice.error').find((r) => r.phase === 'drop').free, true)
  t.session().drop()
  await t.clock.advance(250)
  t.session().drop()
  await t.clock.advance(250)
  assert.equal(t.front.state, 'live', '两次重连机会都还在')
})

// ───────────────────────── 进度播报 ─────────────────────────

test('进度播报：有事在做、它 12 秒没出声，就说一句当前步骤（“还在做：……”）；两次至少隔 8 秒；等确认时不播', async () => {
  const t = setupFront({ options: { progressSilenceMs: 12_000, progressGapMs: 8000 } })
  const s = await t.live()
  t.state('planning')
  t.front.send({ type: 'step', title: '正在点击“发送”' })
  await t.clock.advance(11_999)
  assert.equal(s.of('say').length, 0)
  await t.clock.advance(1)
  assert.deepEqual(s.says(), [speakText('还在做：点击“发送”')])
  assert.equal(t.tracer.of('voice.say').at(-1).progress, true)
  await t.clock.advance(7999)
  assert.equal(s.of('say').length, 1, '8 秒之内不播第二次')
  await t.clock.advance(12_001)
  assert.equal(s.of('say').length, 2)
  // 它出过声：从出声那一刻重新算
  s.agentSays('a1', '快好了', { chunks: 1 })
  t.audio.finish('a1')
  await t.clock.advance(11_000)
  assert.equal(s.of('say').length, 2)
  await t.clock.advance(1000)
  assert.equal(s.of('say').length, 3)
  // 等确认：念一遍卡上的问话，进度不播
  t.asking()
  await t.clock.advance(60_000)
  assert.equal(s.of('say').length, 4)
  // 没事在做：不播
  t.state('idle')
  await t.clock.advance(60_000)
  assert.equal(s.of('say').length, 4)
})

// ───────────────────────── 说话的节奏 ─────────────────────────

test('要说的话等它说完再说，几条一起说；用户刚说完先让它回应；最多压 8 秒', async () => {
  const t = setupFront({ options: { replyGapMs: 800, sayReplyMs: 1500, sayHoldMs: 8000 } })
  const s = await t.live()
  s.agentSays('a1', '好', { stop: false })
  t.front.send({ type: 'caption', text: '第一句', final: true })
  t.front.send({ type: 'caption', text: '第二句', final: true })
  assert.equal(s.of('say').length, 0, '它在说话')
  s.emit('agent_speech', { phase: 'stop', itemId: 'a1' })
  assert.equal(s.of('say').length, 0, '声音还没放完')
  t.audio.finish('a1')
  assert.deepEqual(s.says(), [speakText(['第一句', '第二句'])], '几条一起说')
  // 用户刚说完：等 800 毫秒
  await t.clock.advance(2000)
  s.userSays('那个呢')
  t.front.send({ type: 'caption', text: '第三句', final: true })
  await t.clock.advance(799)
  assert.equal(s.of('say').length, 1)
  await t.clock.advance(1)
  assert.equal(s.says().at(-1), speakText('第三句'))
  // 刚让它说了一句、它还没开口：1.5 秒内不接着说
  t.front.send({ type: 'caption', text: '第四句', final: true })
  await t.clock.advance(1499)
  assert.equal(s.of('say').length, 2)
  await t.clock.advance(1)
  assert.equal(s.of('say').length, 3)
  // 它一直在说：最多压 8 秒
  s.agentSays('a2', '一段说不完的话', { stop: false })
  t.front.send({ type: 'caption', text: '第五句', final: true })
  await t.clock.advance(7999)
  assert.equal(s.of('say').length, 3)
  await t.clock.advance(1)
  assert.equal(s.says().at(-1), speakText('第五句'))
  assert.equal(t.tracer.of('voice.say').at(-1).forced, true)
})

test('对话结束时还压着的话：原样显示在胶囊上', async () => {
  const t = setupFront({ options: { sayHoldMs: 8000 } })
  const s = await t.live()
  s.agentSays('a1', '好', { stop: false })
  const caption = { type: 'caption', text: '压着的一句', final: true }
  t.front.send(caption)
  t.port.emit({ type: 'voice', action: 'stop' })
  assert.ok(t.port.sent.includes(caption))
  assert.equal(s.of('say').length, 0)
})

// ───────────────────────── 结束 ─────────────────────────

test('模型说聊完了（end）：等它把道别放完再结束（reason agent）；放不完最多等 6 秒；这期间不上送麦克风', async () => {
  const t = setupFront()
  const s = await t.live()
  s.agentSays('a1', '好，再见', { stop: false })
  s.emit('end', {})
  assert.equal(t.front.state, 'live', '还在道别')
  t.audio.frame()
  assert.equal(s.frames.count, 0)
  s.emit('agent_speech', { phase: 'stop', itemId: 'a1' })
  t.audio.finish('a1')
  await t.clock.flush()
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'ended', reason: 'agent', screen: 'unavailable' })
  // 没在说话：马上结束
  const t2 = setupFront()
  const s2 = await t2.live()
  s2.emit('end', {})
  await t2.clock.flush()
  assert.equal(t2.port.last('voice').reason, 'agent')
  // 一直放不完：6 秒
  const t3 = setupFront()
  const s3 = await t3.live()
  s3.agentSays('a1', '再见再见再见', { stop: false })
  s3.emit('end', {})
  await t3.clock.advance(5999)
  assert.equal(t3.front.state, 'live')
  await t3.clock.advance(1)
  assert.equal(t3.front.state, 'off')
})

test('协议自带委托（delegation native）、没有 end_conversation：用户说“再见”由语音前台兜底，等它道别完再结束', async () => {
  const t = setupFront({ profile: fakeProfile({ capabilities: { delegation: 'native', fullDuplex: true } }) })
  const s = await t.live()
  s.userSays('好的，再见')
  assert.equal(t.front.state, 'live', '等它开口道别')
  s.agentSays('a1', '再见', { stop: false })
  await t.clock.advance(3000)
  assert.equal(t.front.state, 'live', '还在说')
  s.emit('agent_speech', { phase: 'stop', itemId: 'a1' })
  t.audio.finish('a1')
  await t.clock.flush()
  assert.equal(t.port.last('voice').reason, 'agent')
})

test('有 end_conversation 的协议，他说了再见、它没动静：2.2 秒后替它道别、结束；它自己道了别就不重复；他接着说了、不是对它说的就不管', async () => {
  const bye = async (said = '没别的事了，再见。', { addressed = true } = {}) => {
    const t = setupFront({ profile: fakeProfile({ capabilities: { verbatim: true } }) })
    const s = await t.live()
    s.userSays(said)
    s.emit('user_turn', { turnId: '9', text: said, addressed })
    return { t, s }
  }
  const quiet = await bye()
  await quiet.t.clock.advance(2199)
  assert.deepEqual(quiet.s.says(), [])
  await quiet.t.clock.advance(1)
  assert.deepEqual(quiet.s.says(), ['再见。'])
  assert.equal(quiet.t.front.state, 'live', '等这一句放完')
  quiet.s.agentSays('b1', '再见。')
  await quiet.t.clock.advance(2500)
  quiet.t.audio.finish('b1')
  await quiet.t.clock.flush()
  assert.equal(quiet.t.port.last('voice').reason, 'agent')
  assert.deepEqual(quiet.t.tracer.of('voice.farewell').map((r) => r.silent), [true])

  // 服务器把它的回应撤了：不用等满 2.2 秒
  const gone = await bye()
  gone.s.emit('agent_reply', { turnId: '9', itemId: 'r9' })
  await gone.t.clock.advance(1000)
  assert.deepEqual(gone.s.says(), [])
  gone.s.emit('agent_reply', { turnId: '9', itemId: 'r9', withdrawn: true })
  assert.deepEqual(gone.s.says(), ['再见。'])
  await gone.t.clock.advance(5000)
  assert.equal(gone.t.port.last('voice').reason, 'agent')
  assert.equal(gone.t.tracer.of('voice.farewell').length, 1)

  // 它道了别，忘了结束
  const forgot = await bye()
  forgot.s.agentSays('b1', '好，再见。')
  forgot.t.audio.finish('b1')
  await forgot.t.clock.advance(2200)
  assert.deepEqual(forgot.s.says(), [])
  assert.equal(forgot.t.port.last('voice').reason, 'agent')

  // 它自己结束了
  const ended = await bye()
  ended.s.emit('end', {})
  await ended.t.clock.flush()
  assert.equal(ended.t.port.last('voice').reason, 'agent')
  await ended.t.clock.advance(5000)
  assert.deepEqual(ended.s.says(), [])

  for (const [said, addressed, more] of [['好的，再见。', false], ['再见到他的时候告诉他', true], ['没别的事了，再见。', true, true]]) {
    const { t, s } = await bye(said, { addressed })
    if (more) { await t.clock.advance(1000); s.emit('user_speech', { phase: 'start' }) }
    await t.clock.advance(8000)
    assert.equal(t.front.state, 'live', said)
    assert.deepEqual(s.says(), [], said)
  }
})

test('外壳进程退出：对话立刻悄悄结束（不发 ended，胶囊已经不在了），麦克风关掉；新外壳 hello 之后重发 voice', async () => {
  const t = setupFront()
  const s = await t.live()
  const before = t.port.of('voice').length
  t.port.onExit({ code: 3, signal: null, restarting: true })
  assert.equal(t.front.state, 'off')
  assert.equal(t.port.of('voice').length, before, '不发 ended')
  await t.clock.flush()
  assert.equal(s.closed, true)
  assert.equal(t.audio.of('stop').length, 1)
  assert.equal(t.tracer.of('voice.close')[0].reason, 'shell')
  t.port.emit({ type: 'hello', pid: 200, windowIds: ['9'] })
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'off', screen: 'unavailable' })
  assert.deepEqual(t.up.at(-1), { type: 'hello', pid: 200, windowIds: ['9'] }, 'hello 照常交给会话')
})

test('外壳 hello 换了进程号（没收到退出通知也算重启）：对话结束；同一个进程重发 hello 不结束', async () => {
  const t = setupFront()
  await t.live()
  t.port.emit({ type: 'hello', pid: 100, windowIds: ['7', '8'] })
  assert.equal(t.front.state, 'live')
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'live', muted: false, gated: false, screen: 'unavailable' })
  t.port.emit({ type: 'hello', pid: 101, windowIds: ['7'] })
  assert.equal(t.front.state, 'off')
  assert.deepEqual(t.port.last('voice'), { type: 'voice', available: true, state: 'off', screen: 'unavailable' })
})

test('刚回了 accepted，外壳就退出了：这件事照样交出去', async () => {
  const t = setupFront()
  const s = await t.live()
  s.delegate('看看这是什么')
  t.port.onExit({ code: 1, signal: null, restarting: true })
  await t.clock.flush()
  assert.deepEqual(t.up.slice(-2).map((m) => m.type), ['summon', 'intent'])
})

test('主机退出（stop）：结束对话、关麦克风、结束音频进程，再关外壳', async () => {
  const t = setupFront()
  const s = await t.live()
  await t.front.stop()
  assert.equal(t.front.state, 'off')
  assert.equal(s.closed, true)
  assert.deepEqual(t.audio.methods().slice(-2), ['stop', 'dispose'])
  assert.equal(t.port.stopped, true)
  assert.equal(t.tracer.of('voice.close')[0].reason, 'shutdown')
})
