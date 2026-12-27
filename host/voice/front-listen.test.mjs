/**
 * 只听不说的语音前台（档案 on-device，docs/dev/screen.md 第 4 节）：打开就听，本机听写，不出声。
 * 真的档案和连接器，假音频端口、假外壳、可控的时钟；不起进程，不开麦克风。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { worthHanding } from './front/filler.mjs'
import { listenFront, setupFront } from './front/testing.mjs'
import { FakeAudioPort } from './testing/fake-audio-port.mjs'

const LOCAL = { type: 'voice', available: true, local: true, screen: 'unavailable' }
const states = (t) => t.shown('voice').map((m) => [m.state, m.local === true])

// ───────────────────────── 打开就听 ─────────────────────────

test('startListening：外壳 hello 之后自己开始听，只收不放，听写带 speaking；发给外壳的 voice 都带 local', async () => {
  const t = await listenFront({ open: false })
  t.front.start()
  assert.equal(await t.front.startListening(), true)
  await t.clock.flush()
  assert.equal(t.front.state, 'off', '外壳还没连上：麦克风不能在看不见的时候开着')
  await t.hello()
  assert.equal(t.front.state, 'live')
  assert.deepEqual(t.audio.of('start'), [{
    method: 'start', inputRate: 16000, outputRate: 24000, frameMs: 20, output: false, ear: { locale: 'zh-CN', endMs: 200, speaking: true },
  }])
  assert.deepEqual(states(t), [['off', true], ['connecting', true], ['live', true]])
  assert.deepEqual(t.port.last('voice'), { ...LOCAL, state: 'live', muted: false, gated: false })
  assert.deepEqual(t.up.map((m) => m.type), ['hello'], '没人说话，不去叫会话')
})

test('startListening：外壳先到也一样；再调一次、再来一个同样的 hello 都不重开', async () => {
  const t = await listenFront({ open: false })
  await t.hello()
  assert.equal(t.front.state, 'off', '没叫它听就不听')
  await t.front.startListening()
  await t.clock.flush()
  assert.equal(t.front.state, 'live')
  await t.front.startListening()
  await t.hello()
  assert.equal(t.audio.of('start').length, 1)
  assert.equal(t.audios.length, 1)
})

test('startListening：别的档案、没有档案时什么也不做', async () => {
  for (const options of [{}, { profileId: null }]) {
    const t = setupFront(options)
    t.port.emit({ type: 'hello', pid: 1, windowIds: [] })
    assert.equal(await t.front.startListening(), false)
    await t.clock.flush()
    assert.equal(t.front.state, 'off')
    assert.equal(t.audios.length, 0)
    assert.ok(t.port.of('voice').every((m) => !('local' in m)))
  }
})

test('听写的语言照设置；没给就是普通话', async () => {
  const t = await listenFront({ ear: { locale: 'en-US', endMs: 300 } })
  assert.deepEqual(t.audio.startOptions.ear, { locale: 'en-US', endMs: 300, speaking: true })
})

test('听写没开好之前不算开着', async () => {
  const t = await listenFront({ open: false, earState: null })
  await t.hello()
  await t.front.startListening()
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  t.audio.ear('ok')
  await t.clock.flush()
  assert.equal(t.front.state, 'live')
})

test('不因为安静结束，也没有时长上限', async () => {
  const t = await listenFront()
  await t.at(3 * 3600_000)
  assert.equal(t.front.state, 'live')
  assert.deepEqual(t.port.sent, [])
})

// ───────────────────────── 说一句，交一句 ─────────────────────────

test('说一句：第一次有字就召唤，字跟着嘴走；停顿 0.2 秒定稿就交，再过 0.6 秒没有声音交整句', async () => {
  const t = await listenFront()
  await t.sound(true)
  await t.at(400)
  assert.deepEqual(t.out(), [], '只有声音')
  await t.draft('点批量')
  await t.draft('点批量通过')
  await t.at(1200)
  await t.piece('点批量通过。')
  await t.at(3000)
  assert.deepEqual(t.timed(), [[400, '召唤'], [1222, '未完[1] 点批量通过，'], [1822, '整句[1] 点批量通过。']])
  assert.deepEqual(t.shown('voice_text').map((m) => [m.text, m.final, m.turnId]), [
    ['点批量', false, '1'], ['点批量通过', false, '1'], ['点批量通过，', false, '1'], ['点批量通过。', true, '1'],
  ])
  const intents = t.intents()
  assert.ok(intents.every((m) => m.source === 'voice' && m.mode === 'act' && !('heard' in m)))
  assert.deepEqual(t.up[0], { type: 'summon' })
  assert.equal(t.tracer.of('voice.dispatch').length, 0, '没有问判定')
})

test('停一下接着说：每个停顿都交，没说全的也交，每段从句首给全；下一句换编号', async () => {
  const t = await listenFront()
  await t.piece('勾选赵桂英')
  await t.sound(true)
  await t.draft('把冯洋的金额')
  await t.piece('把冯洋的金额')
  await t.sound(true)
  await t.draft('改成')
  await t.piece('改成 128.5')
  await t.at(3000)
  await t.piece('全选')
  await t.at(6000)
  assert.deepEqual(t.out(), [
    '召唤', '未完[1] 勾选赵桂英，', '未完[1] 勾选赵桂英，把冯洋的金额', '未完[1] 勾选赵桂英，把冯洋的金额改成 128.5，', '整句[1] 勾选赵桂英，把冯洋的金额改成 128.5。',
    '召唤', '未完[2] 全选', '整句[2] 全选。',
  ])
})

test('停下来的几个字里还没说到是什么、只有改口的词、停在“不要”上的：不交，问不出什么', async () => {
  const t = await listenFront()
  await t.piece('勾选赵桂英')
  for (const said of ['再', '把']) await t.piece(said)
  assert.deepEqual(t.out(), ['召唤', '未完[1] 勾选赵桂英，'])
  await t.piece('冯洋')
  assert.deepEqual(t.out().slice(2), ['未完[1] 勾选赵桂英，再把冯洋'])
  await t.piece('不对')
  await t.piece('是')
  assert.deepEqual(t.out().slice(3), ['停手[1]'])
  await t.piece('郭明')
  assert.deepEqual(t.out().slice(4), ['未完[1] 勾选赵桂英，再把冯洋，不对，是，郭明，'])
  await t.piece('金额不要')
  assert.equal(t.out().length, 5)
  await t.piece('改')
  assert.deepEqual(t.out().slice(5), ['未完[1] 勾选赵桂英，再把冯洋，不对，是，郭明，金额不要改，'])
  for (const said of ['打开', 'open the', '那就点']) {
    const alone = await listenFront()
    await alone.piece(said)
    assert.deepEqual(alone.out(), ['召唤'], said)
  }
})

test('还没定稿的字只给人看，不交：它会回头改', async () => {
  const t = await listenFront()
  await t.sound(true)
  await t.draft('点导出，然后点删除')
  await t.at(900)
  assert.deepEqual(t.out(), ['召唤'])
  await t.piece('点导出，然后点设置')
  assert.deepEqual(t.out(), ['召唤', '未完[1] 点导出，然后点设置，'])
})

test('给了判定也不问；“指给我看”一类没有别人替它交，照样交', async () => {
  const asked = []
  const judge = Object.assign(async (text) => { asked.push(text); return 'chat' }, { prepare: () => asked.push('prepare') })
  const t = await listenFront({ judge, early: true })
  await t.piece('导出在哪儿，指给我看')
  await t.at(2000)
  assert.deepEqual(asked, [])
  assert.deepEqual(t.out(), ['召唤', '未完[1] 导出在哪儿，指给我看，', '整句[1] 导出在哪儿，指给我看。'])
})

test('口头语：“嗯”“那个”不交、不召唤、也不显示；“好的”手上有事才交；和别的话连着说的照交', async () => {
  const t = await listenFront()
  for (const said of ['嗯', '那个', '好的']) {
    await t.sound(true)
    await t.draft(said)
    await t.piece(said)
    await t.at(t.clock.now() - t.t0 + 2000)
  }
  assert.deepEqual([t.out(), t.port.sent], [[], []])
  await t.piece('嗯')
  await t.piece('点导出')
  assert.deepEqual(t.out(), ['召唤', '未完[4] 嗯，点导出，'])
  t.state('acting')
  await t.at(9000)
  t.clear()
  await t.piece('嗯')
  await t.at(11_000)
  assert.deepEqual(t.out(), [])
  await t.piece('好的')
  await t.at(13_000)
  assert.deepEqual(t.out(), ['召唤', '整句[6] 好的。'])
})

test('它问了一个问题：“嗯”“可以”就是回答，交', async () => {
  const t = await listenFront()
  t.state('acting')
  t.state('listening')
  await t.piece('嗯')
  await t.at(2000)
  assert.deepEqual(t.out(), ['召唤', '整句[1] 嗯。'])
})

test('它在屏幕上问了一句：接下来半分钟里“可以”“嗯”就是回答；交过一句别的就不算了', async () => {
  const t = await listenFront()
  const ask = () => {
    t.state('acting')
    t.front.send({ type: 'caption', text: '要我现在发出去吗？', final: true })
    t.state('idle')
    t.clear()
  }
  ask()
  await t.piece('可以')
  await t.at(2000)
  assert.deepEqual(t.out(), ['召唤', '未完[1] 可以', '整句[1] 可以。'])
  t.state('acting')
  t.state('idle')
  t.clear()
  await t.piece('可以')
  await t.at(4000)
  assert.deepEqual(t.out(), [], '答过了')
  ask()
  await t.piece('不用了')
  await t.at(6000)
  assert.deepEqual(t.out(), ['召唤', '整句[3] 不用了。'], '是回答，不是叫停')
  ask()
  await t.at(40_000)
  await t.piece('嗯')
  await t.at(42_000)
  assert.deepEqual(t.out(), [])
  t.front.send({ type: 'done', summary: '找到两封，要哪一封？' })
  t.front.send({ type: 'caption', text: '好了', final: true })
  await t.piece('嗯')
  await t.at(44_000)
  assert.deepEqual(t.out(), [], '后来说的不是问句')
})

test('哪些算口头语', () => {
  for (const s of ['', '，', '嗯', '嗯嗯', '啊，', '那个', '呃，这个', 'um', '嗯。那个……']) assert.equal(worthHanding(s, { engaged: true }), false, s)
  for (const s of ['好', '好的。', '嗯，好的', '行', '对对', 'OK', '可以']) {
    assert.equal(worthHanding(s), false, s)
    assert.equal(worthHanding(s, { engaged: true }), true, s)
  }
  for (const s of ['点下一页', '那个文件', '好好改一下', '不对', '对齐', '停', '行高调大', '可以发了']) assert.equal(worthHanding(s), true, s)
})

// ───────────────────────── 停、改口、继续 ─────────────────────────

test('手上有事时说“停”“别动”：刚听出来就先停住手，定稿就停，不当成一件事交', async () => {
  const t = await listenFront()
  t.state('acting')
  await t.sound(true)
  await t.at(300)
  await t.draft('停')
  assert.deepEqual(t.timed(), [[300, '召唤'], [300, '停手[1]']])
  await t.at(500)
  await t.piece('停。')
  assert.deepEqual(t.timed().slice(2), [[522, '停']])
  assert.equal(t.up.at(-1).source, 'voice')
  t.state('stopped')
  await t.at(3000)
  t.state('acting')
  t.clear()
  await t.sound(true)
  await t.draft('别动')
  assert.deepEqual(t.out(), ['召唤', '停手[2]'])
  await t.piece('别动')
  await t.at(6000)
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '停'])
})

test('“停”夹在还没定稿的一长串里也认得出；停完接着说的当新的一句交', async () => {
  const t = await listenFront()
  t.state('acting')
  await t.sound(true)
  await t.draft('停，改成')
  assert.deepEqual(t.out(), ['召唤', '停手[1]'])
  await t.draft('停，改成郭明')
  assert.deepEqual(t.out(), ['召唤', '停手[1]', '停'])
  t.state('stopped')
  await t.piece('停，改成郭明')
  await t.at(3000)
  assert.deepEqual(t.out().slice(3), ['召唤', '整句[said_1] 改成郭明。'])
})

test('没定稿的几段里最后是“停”：前面几段会变，不算说完，一段也不交', async () => {
  const t = await listenFront()
  t.state('acting')
  await t.sound(true)
  await t.draft('点导出，停')
  assert.deepEqual(t.out(), ['召唤', '停手[1]'])
  await t.piece('点导出，停一下')
  assert.deepEqual(t.out(), ['召唤', '停手[1]', '停'])
  t.state('stopped')
  await t.at(3000)
  assert.deepEqual(t.intents(), [])
})

test('话说到一半改口：没定稿的“不对”就先停住手，说完了再交', async () => {
  const t = await listenFront()
  await t.piece('勾选赵桂英')
  t.state('acting')
  await t.sound(true)
  await t.draft('不对')
  await t.draft('不对，是郭明')
  await t.piece('不对，是郭明')
  await t.at(3000)
  assert.deepEqual(t.out(), ['召唤', '未完[1] 勾选赵桂英，', '停手[1]', '未完[1] 勾选赵桂英，不对，是郭明，', '整句[1] 勾选赵桂英，不对，是郭明。'])
})

test('改口之后说出了换成什么，按字面没说全的也马上交；只说了不是什么、等会儿的，等下文', async () => {
  const t = await listenFront()
  await t.piece('找到张三发来的那封')
  await t.piece('不对')
  await t.piece('是李四发来的')
  assert.deepEqual(t.out(), ['召唤', '未完[1] 找到张三发来的那封，', '停手[1]', '未完[1] 找到张三发来的那封，不对，是李四发来的'])
  for (const said of ['不是张三发来的', '等会']) {
    const other = await listenFront()
    await other.piece('打开第一封')
    await other.piece(said)
    assert.deepEqual(other.out(), ['召唤', '未完[1] 打开第一封，', '停手[1]'], said)
  }
})

test('没说全的一段后面改了主意：一样先停住手', async () => {
  const t = await listenFront()
  t.state('acting')
  await t.piece('再把')
  await t.sound(true)
  await t.draft('不对')
  assert.deepEqual(t.out(), ['召唤', '停手[1]'])
})

test('“继续”：停着的事接着做，不当成一件事交', async () => {
  const t = await listenFront()
  t.state('acting')
  t.state('stopped')
  t.clear()
  await t.piece('继续')
  await t.at(2000)
  assert.deepEqual(t.out(), ['召唤', 'resume'])
})

test('手上没有事时说“算了”“停”：不交', async () => {
  const t = await listenFront()
  for (const said of ['算了', '停']) {
    await t.piece(said)
    await t.at(t.clock.now() - t.t0 + 2000)
  }
  assert.deepEqual(t.out(), ['召唤', '召唤'])
})

test('先给的字最后收回了：交过的、停住过手的都收回，外壳上的字也清掉', async () => {
  const t = await listenFront()
  t.state('acting')
  await t.sound(true)
  await t.draft('等等')
  await t.piece('')
  assert.deepEqual(t.out(), ['召唤', '停手[1]', '收回[1] dropped'])
  assert.deepEqual(t.port.last('voice_text'), { type: 'voice_text', text: '', final: true, turnId: '1' })
})

// ───────────────────────── 不出声 ─────────────────────────

test('会话发来的话原样给外壳，不念；做很久也不插话', async () => {
  const t = await listenFront()
  await t.piece('把这封邮件归档')
  const messages = [
    { type: 'state', state: 'acting', display: 1 }, { type: 'step', title: '正在点归档' }, { type: 'caption', text: '我来归档', final: true },
    { type: 'done', summary: '归档好了，一共 3 封' }, { type: 'fail', message: '点不了' }, { type: 'state', state: 'idle' },
    { type: 'confirm', id: 'c1', title: '发送？' }, { type: 'ink', id: 'i1', shape: 'circle', rect: { x: 1, y: 2, w: 3, h: 4 } },
  ]
  t.port.sent.length = 0
  for (const m of messages) if (m.type !== 'ink') t.front.send(m)
  t.state('acting')
  await t.at(120_000)
  assert.deepEqual(t.port.sent.filter((m) => !m.type.startsWith('voice')).slice(0, 7), messages.filter((m) => m.type !== 'ink'))
  for (const name of ['voice.say', 'voice.note']) assert.equal(t.tracer.of(name).length, 0, name)
  assert.deepEqual(t.audio.methods().filter((m) => m !== 'start'), [])
})

test('没有停嘴：“先别说了”不当成一件事，点光珠只回一条状态', async () => {
  const t = await listenFront()
  await t.piece('先别说了')
  await t.at(2000)
  assert.deepEqual(t.intents(), [])
  t.port.sent.length = 0
  await t.voice('quiet_on')
  assert.deepEqual(t.port.sent, [{ ...LOCAL, state: 'live', muted: false, gated: false }])
})

test('说“再见”不会把听关掉', async () => {
  const t = await listenFront()
  await t.piece('好了没事了，再见')
  await t.at(60_000)
  assert.equal(t.front.state, 'live')
})

test('会话在等他点确认：嘴上说的“不要”它自己认，说完了交给它，没说完的先不交；“停”照样停', async () => {
  const t = await listenFront()
  t.state('acting')
  t.front.send({ type: 'confirm', id: 'c1', title: '发送这封邮件' })
  t.clear()
  await t.piece('先不要发出去')
  assert.deepEqual(t.out(), [])
  await t.at(2000)
  assert.deepEqual(t.out(), ['召唤', '整句[1] 先不要发出去。'])
  t.clear()
  await t.piece('停')
  await t.at(4000)
  assert.deepEqual(t.out(), ['停'])
  assert.deepEqual(t.shown('caption'), [])
})

// ───────────────────────── 静音、开关 ─────────────────────────

test('静音：说好了的照交，说到一半的作废；放开接着听', async () => {
  const t = await listenFront()
  await t.piece('点下一页')
  await t.voice('mute')
  assert.deepEqual(t.out(), ['召唤', '未完[1] 点下一页，', '整句[1] 点下一页。'])
  assert.deepEqual(t.port.last('voice'), { ...LOCAL, state: 'live', muted: true, gated: false })
  assert.deepEqual(t.audio.of('setMuted').map((c) => c.muted), [true])
  await t.voice('unmute')
  t.clear()
  await t.piece('勾选郭明')
  await t.sound(true)
  await t.draft('点批量')
  await t.voice('mute')
  await t.at(5000)
  assert.deepEqual(t.out(), ['召唤', '未完[2] 勾选郭明，', '收回[2] dropped'])
})

test('用户关掉就不再自己开（外壳重启了也不开），点开始才又听', async () => {
  const t = await listenFront()
  await t.voice('stop')
  assert.deepEqual(t.port.last('voice'), { ...LOCAL, state: 'ended', reason: 'user' })
  assert.equal(t.audio.methods().at(-1), 'stop')
  t.port.onExit?.({ code: 1 })
  await t.hello(101)
  assert.equal(t.front.state, 'off')
  await t.voice('start')
  assert.equal(t.front.state, 'live')
})

test('外壳退出：麦克风马上关；新的外壳 hello 之后接着听', async () => {
  const t = await listenFront()
  t.port.onExit?.({ code: 1 })
  await t.clock.flush()
  assert.equal(t.front.state, 'off')
  assert.equal(t.audio.methods().at(-1), 'stop')
  await t.at(60_000)
  assert.equal(t.front.state, 'off')
  await t.hello(101)
  assert.equal(t.front.state, 'live')
})

test('主机退出：关掉麦克风，不再重开', async () => {
  const t = await listenFront()
  t.audio.exit(1)
  await t.front.stop()
  await t.at(60_000)
  assert.equal(t.front.state, 'off')
  assert.equal(t.audios.length, 1)
})

// ───────────────────────── 掉了自己重开 ─────────────────────────

/** 走 ms 毫秒，每次重开（又调了一次 audio.start）时调 onOpen(第几次)；返回各次离上一次多久，单位秒。 */
async function reopened(t, ms, onOpen = () => {}) {
  const starts = () => t.audios.reduce((n, a) => n + a.of('start').length, 0)
  const at = [t.clock.now()]
  let seen = starts()
  for (let passed = 0; passed < ms; passed += 100) {
    await t.clock.advance(100)
    if (starts() === seen) continue
    seen = starts()
    at.push(t.clock.now())
    await onOpen(at.length - 1)
    await t.clock.flush()
  }
  return at.slice(1).map((x, i) => Math.round((x - at[i]) / 1000))
}

test('音频进程掉了：隔 1、2、5 秒重开，之后每 10 秒，一直到好为止；这期间是 connecting，静音照旧', async () => {
  const t = await listenFront()
  await t.voice('mute')
  t.clear()
  t.audio.exit(1)
  await t.clock.flush()
  assert.deepEqual(t.shown('voice'), [{ ...LOCAL, state: 'connecting', muted: true }])
  assert.deepEqual(await reopened(t, 40_000, (n) => { if (n < 6) t.audio.exit(1) }), [1, 2, 5, 10, 10, 10])
  assert.equal(t.front.state, 'live')
  assert.deepEqual(t.port.last('voice'), { ...LOCAL, state: 'live', muted: true, gated: false })
  assert.deepEqual(t.audio.methods(), ['start', 'setMuted'])
  assert.equal(t.shown('voice').some((m) => m.state === 'ended'), false)
})

test('重开之后好好听了一分钟：下次掉了又从 1 秒数起', async () => {
  const t = await listenFront()
  t.audio.exit(1)
  assert.deepEqual(await reopened(t, 9000, (n) => { if (n < 3) t.audio.exit(1) }), [1, 2, 5])
  await t.clock.advance(61_000)
  t.audio.exit(1)
  assert.deepEqual(await reopened(t, 5000), [1])
})

test('说到一半掉了：交过的收回；重开之后照常听，句子的编号不重', async () => {
  const t = await listenFront()
  await t.piece('勾选赵桂英')
  t.audio.exit(1)
  await reopened(t, 1500)
  await t.piece('点导出')
  await t.at(6000)
  assert.deepEqual(t.out(), ['召唤', '未完[1] 勾选赵桂英，', '收回[1] dropped', '召唤', '未完[1~2] 点导出，', '整句[1~2] 点导出。'])
})

test('音频进程自己重启过（端口补发了 start）：断在半截的声音不能一直算在说', async () => {
  const t = await listenFront()
  await t.piece('点导出')
  await t.sound(true)
  await t.draft('点批量')
  t.audio.ear('ok')
  await t.at(10_000)
  assert.deepEqual(t.out(), ['召唤', '未完[1] 点导出，', '整句[1] 点导出。'])
  assert.equal(t.audios.length, 1)
})

test('麦克风没了、听写坏了：先关干净再重开', async () => {
  const t = await listenFront()
  t.audio.setStatus({ mic: 'unavailable', aec: false, route: 'unknown' })
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  assert.deepEqual(t.audio.methods(), ['start', 'stop'])
  assert.deepEqual(await reopened(t, 4000, (n) => { if (n === 2) t.audio.status = { mic: 'ok', aec: false, route: 'unknown' } }), [1, 2], '第二次还是没有，第三次才有')
  t.clear()
  await reopened(t, 6000)
  assert.equal(t.front.state, 'live')
  t.audio.ear('unavailable', '听写坏了')
  await t.clock.flush()
  assert.equal(t.front.state, 'connecting')
  assert.equal(t.audio.methods().at(-1), 'stop')
  await reopened(t, 11_000)
  assert.equal(t.front.state, 'live')
})

test('等着重开的时候用户关掉、外壳退出：不再开', async () => {
  for (const leave of [(t) => t.voice('stop'), async (t) => { t.port.onExit?.({ code: 1 }) }, (t) => t.front.stop()]) {
    const t = await listenFront()
    t.audio.exit(1)
    await t.clock.flush()
    await leave(t)
    assert.deepEqual(await reopened(t, 30_000), [])
    assert.equal(t.front.state, 'off')
  }
})

// ───────────────────────── 开不起来 ─────────────────────────

const fails = async (options) => {
  const t = await listenFront({ open: false, ...options })
  await t.hello()
  await t.front.startListening()
  await t.clock.flush()
  return t
}
const ended = (code, message) => ({ ...LOCAL, state: 'ended', reason: 'error', error: { code, message } })

test('没有麦克风权限、没有麦克风、没装听写模型、这台电脑用不了听写：告诉外壳为什么，不重试', async () => {
  const cases = [
    [{ status: { mic: 'denied', aec: false, route: 'unknown' } }, 'mic_denied', '麦克风未授权'],
    [{ status: { mic: 'unavailable', aec: false, route: 'unknown' } }, 'mic_unavailable', '未找到可用的麦克风'],
    [{ earState: { state: 'unavailable', detail: '系统里没有装普通话（中国大陆）的听写模型（不会自动下载）' } }, 'ear_missing', '未安装语音组件'],
    [{ earState: { state: 'unavailable', detail: '系统的本机听写不支持 ca-ES' } }, 'ear_unsupported', '本机识别不可用'],
    [{ audioFactory: () => { throw new Error('没有') } }, 'audio', '无法使用麦克风'],
    [{ audioFactory: () => Object.assign(new FakeAudioPort({ status: { mic: 'unavailable', aec: false, route: 'unknown' } }), { alive: false }) }, 'audio', '无法使用麦克风'],
  ]
  for (const [options, code, message] of cases) {
    const t = await fails(options)
    assert.deepEqual(t.port.last('voice'), ended(code, message))
    assert.deepEqual(await reopened(t, 30_000), [], code)
    assert.equal(t.front.state, 'off')
  }
})

test('听着的时候麦克风权限被关掉：重试没有用，告诉外壳', async () => {
  const t = await listenFront()
  t.audio.setStatus({ mic: 'denied', aec: false, route: 'unknown' })
  await t.clock.flush()
  assert.equal(t.port.last('voice').error.code, 'mic_denied')
  assert.equal(t.front.state, 'off')
})

test('第一次就没开起来（进程崩了、没有回应、听写迟迟没有准备好）：一样自己重试，一次只算一次', async () => {
  const crashed = await fails({ status: { mic: 'error', aec: false, route: 'unknown' } })
  assert.equal(crashed.front.state, 'connecting')
  crashed.audio.exit(1) // 报了错再退出：是一回事
  assert.deepEqual(await reopened(crashed, 8500, () => { crashed.audio.exit(1) }), [1, 2, 5])
  let hold
  const racing = await fails({ audioFactory: () => { const a = new FakeAudioPort(); hold = a.holdStart(); return a } })
  hold.release({ mic: 'error', aec: false, route: 'unknown' })
  racing.audio.exit(1) // start 的结果还没轮到处理，退出先到了
  assert.deepEqual(await reopened(racing, 3500), [1])
  const throws = await fails({ startError: new Error('坏了') })
  assert.deepEqual(await reopened(throws, 4000), [1, 2])
  const silent = await fails({ earState: null })
  assert.equal(silent.front.state, 'connecting')
  assert.deepEqual(await reopened(silent, 17_000), [16], '等 15 秒，再隔 1 秒')
  silent.audio.ear('ok')
  await silent.clock.flush()
  assert.equal(silent.front.state, 'live')
})

test('一直打不开：连着三次之后说一声，只说一次', async () => {
  const t = await listenFront()
  t.audio.exit(1)
  await reopened(t, 60_000, () => { t.audio.exit(1) })
  assert.deepEqual(t.shown('caption').map((m) => m.text), ['麦克风不可用，正在重试'])
})
