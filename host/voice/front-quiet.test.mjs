import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NOTE_PREFIX } from './front/instructions.mjs'
import { flowFront, setupFront } from './front/testing.mjs'

/**
 * 停嘴、停手、继续（contract 的 voice.quiet、quiet_on / quiet_off、resume）。
 * “先别说了”停的是嘴，手上的事一点不受影响；“先别点”停的是手，嘴照说。说法怎么认的在 front-rules.test.mjs。
 * 假语音会话、假外壳、可控的时钟，会话那边只按契约的消息来回。
 */

/** 手上正做着一件事（两秒前那一句交出去的），之前的消息都清掉了。verdict 只管后面的话。 */
async function working({ verdict = () => 'task', ...options } = {}) {
  const first = '把赵桂英和郭明勾上。'
  const t = await flowFront({ ...options, verdict: (text, info) => (text === first ? 'task' : verdict(text, info)) })
  await t.hear(first, { final: true })
  assert.deepEqual(t.out(), ['召唤', `整句[1] ${first}`])
  await t.clock.advance(2000)
  t.clear()
  return t
}

/** 它在说话：开了口，放着一秒的声音。 */
async function talks(t, itemId = 'a1', text = '已经勾好了') {
  t.s.emit('agent_speech', { phase: 'start', itemId })
  t.s.emit('agent_text', { text, final: false, itemId })
  t.s.emit('agent_audio', { pcm: Buffer.alloc(48_000), itemId })
  await t.clock.advance(0)
}

/** 这一句说完了。 */
async function finishes(t, itemId = 'a1', text = '已经勾好了') {
  t.s.emit('agent_text', { text, final: true, itemId })
  t.s.emit('agent_speech', { phase: 'stop', itemId })
  t.audio.finish(itemId)
  await t.clock.advance(0)
}

const second = { turnId: '2' }
const played = (t) => t.audio.of('play').map((c) => c.stream)
const captions = (t) => t.port.of('caption')
const quietShown = (t) => t.port.of('voice').at(-1)?.quiet === true

// ───────────────────────── 停嘴 ─────────────────────────

test('停嘴：“先别说了，接着做。”手上的事不受影响（不发 hold、stop、retract，也不交、不判），声音清掉，之后的结果只有字幕', async () => {
  const t = await working()
  await talks(t)
  assert.equal(played(t).length, 1)
  // 说到“先别”还分不清是停嘴还是停手；它正在出声，多半是嘴，先不停手
  await t.hear('先别', second)
  assert.equal(t.audio.of('clear').length, 0)
  await t.hear('先别说了', second)
  assert.equal(t.audio.of('clear').length, 1, '听到“别说了”就停嘴，不等这一段说完')
  assert.ok(quietShown(t), '告诉外壳停嘴了')
  await t.hear('先别说了，接着', second)
  await t.hear('先别说了，接着做。', { ...second, final: true })
  await t.turn('先别说了，接着做。', second)
  assert.deepEqual(t.out(), ['召唤'])
  assert.deepEqual(t.asked, [])
  assert.equal(t.audio.of('clear').length, 1, '同一声只办一次')
  assert.equal(t.port.of('voice').length, 1)

  // 正在说的那一句剩下的、这一句它自己的回应，都不放；字还是给外壳，只是不再标成“正在念”
  await finishes(t, 'a1', '已经勾好了，还要点批量通过吗')
  await talks(t, 'a2', '好的，我不说了')
  await finishes(t, 'a2', '好的，我不说了')
  assert.deepEqual(played(t), ['a1'])
  assert.deepEqual(captions(t).slice(-2), [
    { type: 'caption', text: '好的，我不说了', final: false }, { type: 'caption', text: '好的，我不说了', final: true },
  ])
  assert.ok(captions(t).some((c) => c.text === '已经勾好了，还要点批量通过吗' && c.spoken === undefined))

  // 做完了：不念，写在气泡里；告诉它一声，用户接着问的时候答得上
  t.port.sent.length = 0
  t.front.send({ type: 'done', summary: '勾好了 2 个人' })
  await t.clock.advance(10_000)
  assert.deepEqual(t.s.of('say'), [])
  assert.deepEqual(t.port.sent.map((m) => [m.type, m.text ?? m.summary]), [['done', '勾好了 2 个人'], ['caption', '勾好了 2 个人']], '卡片在前，字幕在后')
  assert.equal(captions(t)[0].spoken, undefined)
  assert.ok(t.s.notes().some((n) => n.startsWith(NOTE_PREFIX) && n.includes('勾好了 2 个人') && n.includes('不用念')))
  assert.deepEqual(t.tracer.of('voice.quiet'), [{ name: 'voice.quiet', on: true, origin: 'phrase' }])
})

test('停嘴：模型把“先别说了”也当成停（调 stop、把这句话交来）：手不停，只应一声', async () => {
  const t = await working()
  await talks(t)
  await t.hear('先别说了。', { ...second, final: true })
  t.s.emit('stop')
  const r = await t.delegate('别说话了', second)
  assert.equal(r.status, 'accepted')
  assert.ok(!r.text.includes('停下'), '没有停手，不能跟它说已经停下了')
  assert.deepEqual(t.out(), ['召唤'])
  assert.equal(t.tracer.of('voice.stop').length, 0)
  assert.equal(t.tracer.of('voice.stop_echo').length, 1)

  // 转写听岔了、它听对了：交来的“别说话了”“先别点”照办，不能当成一件事去做
  const m = await working({ verdict: () => 'chat' })
  await talks(m)
  await m.hear('先别缩了。', { ...second, final: true })
  const heeded = await m.delegate('别说话了', { turnId: '7' })
  assert.equal(heeded.status, 'accepted')
  assert.ok(quietShown(m))
  assert.equal(m.audio.of('clear').length, 1)
  assert.ok(!m.out().some((x) => x === '停' || x.startsWith('整句')), m.out().join(' / '))
  await m.delegate('先别点', { turnId: '8' })
  assert.equal(m.out().at(-1), '停')
})

test('停嘴：排着还没说的也不说了，改成字幕；结果、问题、确认的问话都不念，确认卡照出；进度不报', async () => {
  const t = await working({ options: { replyGapMs: 800, progressSilenceMs: 12_000 } })
  t.front.send({ type: 'step', title: '正在勾选郭明' })
  await t.speech('start') // 用户在说话：要说的先压着
  t.front.send({ type: 'fail', message: '找不到郭明' })
  assert.deepEqual(t.s.of('say'), [])
  await t.hear('别说了。', { ...second, final: true })
  await t.speech('stop')
  await t.clock.advance(5000)
  assert.deepEqual(captions(t), [{ type: 'caption', text: '找不到郭明', final: true }], '排着的写在气泡里')

  t.clear()
  t.front.send({ type: 'caption', text: '有两个张三，勾哪一个？', final: true })
  t.front.send({ type: 'confirm', id: 'c1', title: '要批量通过 2 条吗？', reason: '通过之后撤不回来' })
  await t.clock.advance(0)
  assert.deepEqual(t.port.sent.map((m) => m.type), ['confirm', 'caption', 'caption'], '规划模型的话照原样上字幕，确认卡照出')
  assert.deepEqual(captions(t).map((c) => c.text), ['有两个张三，勾哪一个？', '需要你确认：要批量通过 2 条吗？'])
  t.front.send({ type: 'confirm_clear', id: 'c1' })
  await t.clock.advance(60_000)
  assert.deepEqual(t.s.of('say'), [], '一句都没念，进度也没报')
})

test('停嘴之后让它说：“你说吧”恢复出声；停嘴期间攒下的不补念，说到一半的那句也不从半截放起', async () => {
  const t = await working()
  await t.hear('先别说话。', { ...second, final: true })
  t.front.send({ type: 'done', summary: '勾好了' })
  await talks(t, 'a1', '勾好了') // 这一句是停嘴的时候开口的
  t.clear()
  await t.hear('你说吧。', { turnId: '3', final: true })
  assert.deepEqual(t.out(), ['召唤'], '整句都是说给我们听的：不交')
  assert.deepEqual(t.asked, [])
  assert.equal(t.port.last('voice').quiet, undefined)
  t.s.emit('agent_audio', { pcm: Buffer.alloc(4800), itemId: 'a1' })
  await finishes(t, 'a1', '勾好了')
  assert.deepEqual(played(t), [], '半截的不放')
  await talks(t, 'a2', '好，还要做什么')
  assert.deepEqual(played(t), ['a2'])
  assert.equal(captions(t).at(-1).spoken, true)
  assert.deepEqual(t.s.of('say'), [], '停嘴期间的结果不补念')
  t.audio.finish('a2')
  t.s.emit('agent_speech', { phase: 'stop', itemId: 'a2' })
  t.state('acting')
  t.front.send({ type: 'done', summary: '导出好了' })
  await t.clock.advance(1000)
  assert.equal(t.s.of('say').length, 1, '之后的照常念')
})

test('停嘴和别的事混在一句里：“别说了，把李四也勾上。”嘴马上停；判定不看停嘴那一段；交给会话的文字照样从句首给全', async () => {
  const t = await working()
  await talks(t)
  await t.hear('别说了，把', second)
  assert.equal(t.audio.of('clear').length, 1)
  await t.hear('别说了，把李四也勾上。', { ...second, final: true })
  assert.deepEqual(t.asked.map((a) => a.text), ['把李四也勾上。'])
  assert.deepEqual(t.out(), ['召唤', '整句[2] 别说了，把李四也勾上。'], '不当成改口，不停手')

  // 说在后面也一样；只多了这一段不更新，免得会话当成要改口
  t.clear()
  t.state('acting')
  await talks(t, 'a2')
  await t.hear('再勾上王五，', { turnId: '3' })
  await t.hear('再勾上王五，先别说话了，', { turnId: '3' })
  assert.deepEqual(t.out(), ['召唤', '未完[3] 再勾上王五，'])
  await t.hear('再勾上王五，先别说话了。', { turnId: '3', final: true })
  assert.deepEqual(t.out().slice(2), ['整句[3] 再勾上王五，先别说话了。'])
})

test('停嘴：手上没有事、它也没在说话时一样管用；等用户确认的时候也管用', async () => {
  const t = await flowFront()
  await t.hear('安静点。', { final: true })
  assert.ok(quietShown(t))
  assert.deepEqual(t.out(), ['召唤'])
  assert.deepEqual(t.asked, [])

  const c = await working()
  c.asking()
  await c.hear('不用念了。', { ...second, final: true })
  assert.ok(quietShown(c))
  assert.deepEqual(c.out(), [], '确认期间本来就不召唤')
})

test('确认卡开着：“别说了”只停嘴，“别点了”停手，都不当成拒绝；“不要，别说了”“不要，别点了”两件都办', async () => {
  const quiet = [['别说了。', []], ['别念了。', []], ['不要说话。', []], ['不要，别说了。', ['整句 不要，别说了。']]]
  const hands = [['别点了。', ['停']], ['别做了。', ['停']], ['不要，别点了。', ['整句 不要，别点了。', '停']]]
  for (const [said, up] of [...quiet, ...hands]) {
    const t = await flowFront({ session: false })
    const tell = (msg) => t.front.send(msg)
    tell({ type: 'state', state: 'acting' })
    tell({ type: 'confirm', id: 'c1', title: '要删掉吗？', primary: '删除', secondary: '不删' })
    await t.hear(said, { final: true })
    assert.deepEqual([t.out(), quietShown(t), t.asked], [up, up.at(-1) !== '停', []], said)
  }
})

test('“先别”两个字还分不清：它没在出声时先停住手；接下来是“说了”就放开（retract chat），是“点”就停', async () => {
  const t = await working()
  await t.hear('先别', second)
  assert.deepEqual(t.out(), ['召唤', '停手[2]'])
  await t.hear('先别说了。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '收回[2] chat'], '没交过的话收回，只是让会话放开手')
  assert.ok(quietShown(t))

  const b = await working()
  await b.hear('先别', second)
  await b.hear('先别点', second)
  await b.hear('先别点。', { ...second, final: true })
  assert.deepEqual(b.out(), ['召唤', '停手[2]', '停'])
})

// ───────────────────────── 停手 ─────────────────────────

test('停手：“接着说，先别点。”手停下，嘴不停（不清声音）', async () => {
  const t = await working()
  await talks(t)
  await t.hear('接着说，先别', second)
  await t.hear('接着说，先别点', second)
  assert.deepEqual(t.out(), ['召唤', '停手[2]'], '没说完先停住手')
  await t.hear('接着说，先别点。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '停'])
  await t.clock.advance(1000)
  assert.equal(t.audio.of('clear').length, 0)
  assert.deepEqual(t.s.of('interrupt'), [])
  t.s.emit('agent_audio', { pcm: Buffer.alloc(4800), itemId: 'a1' })
  assert.equal(played(t).length, 2, '正在说的让它说完')
  assert.deepEqual(t.tracer.of('voice.stop').map(({ origin, hands }) => ({ origin, hands })), [{ origin: 'phrase', hands: true }])
  assert.deepEqual(t.asked, [])
})

test('停手：单独一句“先别点”：没说完时先停住手，说完就停；模型跟着调的 stop 不再停一次，也不清声音', async () => {
  const t = await working()
  await talks(t)
  await t.hear('先别点', second)
  assert.deepEqual(t.out(), ['召唤', '停手[2]'])
  await t.hear('先别点。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '停'])
  t.s.emit('stop')
  const r = await t.delegate('先别点', second)
  assert.equal(r.text, '已经停下了，不用再说话。')
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '停'])
  assert.equal(t.audio.of('clear').length, 0)

  // 只有定稿也一样；不等定稿的规矩和“停”相同：下一次更新还是它、满 1 秒、收声之后 0.4 秒
  const f = await working()
  await f.hear('先别动手。', { ...second, final: true })
  assert.deepEqual(f.out(), ['停'])
  const w = await working()
  await w.speech('start')
  await w.hear('停手', second)
  await w.speech('stop')
  await w.clock.advance(399)
  assert.deepEqual(w.out(), ['召唤', '停手[2]'])
  await w.clock.advance(1)
  assert.deepEqual(w.out(), ['召唤', '停手[2]', '停'])
})

test('停手：“等一下，先别点。”“不对，停一下”前面带着改口的词：先停住手，听到后半就停，不去问判定；“等等，先别说了。”停的还是嘴', async () => {
  const t = await working()
  await t.hear('等一下', second)
  assert.deepEqual(t.out(), ['召唤', '停手[2]'])
  await t.hear('等一下，先别点。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '停'])
  assert.equal(t.audio.of('clear').length, 0)

  const b = await working()
  await b.hear('不对，停一下', second)
  assert.deepEqual(b.out(), ['停'], '“停一下”说全了，不等定稿')

  const c = await working()
  await c.hear('等等', second)
  await c.hear('等等，先别说了。', { ...second, final: true })
  assert.deepEqual(c.out(), ['召唤', '停手[2]', '收回[2] chat'], '放开手，接着做')
  assert.ok(quietShown(c))
  assert.deepEqual([...t.asked, ...b.asked, ...c.asked], [])
})

test('停手：手上没有事时，模型把“停一下”“先别动”当成一件事交来：没有什么可停的，只应一声，也不交给会话', async () => {
  const t = await flowFront()
  for (const [turnId, request] of [['1', '停一下'], ['2', '不对，停'], ['3', '先别动']]) {
    const r = await t.delegate(request, { turnId })
    assert.equal(r.status, 'accepted', request)
  }
  assert.ok(!t.out().some((line) => /整句|未完/.test(line)), t.out().join(' / '))
})

test('停手：“先别点导出。”说的是某一样东西：照旧先停住手，再交给规划，不当成停', async () => {
  const t = await working()
  await t.hear('先别点', second)
  await t.clock.advance(600)
  await t.hear('先别点导出', second)
  await t.clock.advance(1500)
  await t.hear('先别点导出。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '整句[2] 先别点导出。'])
  assert.equal(t.tracer.of('voice.stop').length, 0)
})

test('停手：后面还有要做的，当新的一句交；后面是说给我们听的（“先别点，你说吧”）就照办，不交', async () => {
  const t = await working()
  await t.hear('先别点，把李四也勾上。', { ...second, final: true })
  assert.deepEqual(t.out(), ['停', '召唤', '整句[said_1] 把李四也勾上。'])

  const b = await working()
  b.port.emit({ type: 'voice', action: 'quiet_on' })
  await b.hear('先别点，', second)
  assert.deepEqual(b.out(), ['停'], '说完了这一段，不用等整句')
  await b.hear('先别点，你说吧。', { ...second, final: true })
  assert.equal(b.front.voice.quiet, false)
  assert.deepEqual(b.out(), ['停'])
  assert.deepEqual(b.asked, [])
})

// ───────────────────────── 继续 ─────────────────────────

test('继续：用户接手了（yielded）、刚停下，都发 resume，不判定、不交；模型把它交来只应一声', async () => {
  for (const [label, pause] of [
    ['用户接手', (t) => t.state('yielded')],
    ['刚停下', async (t) => { await t.hear('停一下。', { turnId: '9', final: true }); await t.clock.advance(5000); t.state('idle') }],
    ['按了停止钮', async (t) => { t.port.emit({ type: 'stop', source: 'button' }); await t.clock.advance(59_000) }],
  ]) {
    const t = await working()
    await pause(t)
    t.clear()
    await t.hear('继续', second)
    assert.deepEqual(t.out(), ['召唤'], `${label}：后面可能是“继续往下滚”，等这一段说完`)
    await t.hear('好，继续。', { ...second, final: true })
    assert.deepEqual(t.out(), ['召唤', 'resume'], label)
    assert.deepEqual(t.asked, [], label)
    const r = await t.delegate('继续刚才的事', second)
    assert.equal(r.status, 'accepted')
    assert.deepEqual(t.out(), ['召唤', 'resume'], label)
    assert.deepEqual(t.tracer.of('voice.resume'), [{ name: 'voice.resume', turnId: '2' }])
  }
})

test('继续：没有停着的事，照平常的话判定；停下超过 60 秒、停下之后交过新的事，也算没有', async () => {
  const idle = await flowFront({ verdict: () => 'chat' })
  await idle.hear('继续。', { final: true })
  assert.deepEqual(idle.out(), ['召唤'])
  assert.deepEqual(idle.asked.map((a) => a.text), ['继续。'])

  const late = await working()
  await late.hear('停。', { turnId: '9', final: true })
  await late.clock.advance(60_000)
  late.state('idle')
  late.clear()
  await late.hear('继续。', { ...second, final: true })
  assert.deepEqual(late.out(), ['召唤', '整句[2] 继续。'], '判成要做事就交')

  const moved = await working()
  await moved.hear('停。', { turnId: '9', final: true })
  await moved.hear('打开设置。', { turnId: '10', final: true })
  moved.front.send({ type: 'done', summary: '打开了' })
  moved.state('idle')
  moved.clear()
  await moved.hear('继续。', { ...second, final: true })
  assert.deepEqual(moved.asked.map((a) => a.text), ['继续。'], '停下的那件会话不留了')
  assert.ok(!moved.out().includes('resume'))
})

test('继续：手上正做着，本来就会接着做，什么都不发；它在问用户，“继续”是回答，照常交', async () => {
  const t = await working()
  await t.hear('接着做。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤'])
  assert.deepEqual(t.asked, [])

  const q = await working({ verdict: () => 'chat' })
  q.state('listening') // 做到一半停下来问他
  await q.hear('继续。', { ...second, final: true })
  await q.turn('继续。', second)
  assert.deepEqual(q.out(), ['召唤', '整句[2] 继续。'])

  // 等确认的时候说“继续”不是确认：照旧不交，由模型提醒他看屏幕
  const c = await working()
  c.asking()
  await c.hear('继续。', { ...second, final: true })
  assert.deepEqual(c.out(), [])
  const r = await c.delegate('继续', second)
  assert.equal(r.status, 'rejected')
})

test('继续：“继续往下滚”不是整段对上，不算；“继续，把李四也勾上”先接着做，再交这一句', async () => {
  const t = await working({ local: (text) => text.includes('往下滚') })
  t.state('yielded')
  t.clear()
  await t.hear('继续往下滚。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤', '整句[2] 继续往下滚。'])

  const b = await working()
  b.state('yielded')
  b.clear()
  await b.hear('继续，把李四也勾上。', { ...second, final: true })
  assert.deepEqual(b.out(), ['召唤', 'resume', '整句[2] 继续，把李四也勾上。'])
  assert.deepEqual(b.asked.map((a) => a.text), ['把李四也勾上。'])
})

test('继续：停了又马上继续、继续了又马上停，都不会被当成重复的丢掉；“继续，先别点”最后是不做', async () => {
  const t = await working()
  await t.hear('停。', { ...second, final: true })
  await t.hear('继续。', { turnId: '3', final: true })
  t.state('acting')
  await t.hear('停。', { turnId: '4', final: true })
  assert.deepEqual(t.out().filter((x) => x !== '召唤'), ['停', 'resume', '停'])

  const b = await working()
  b.state('yielded')
  b.clear()
  await b.hear('继续，先别点。', { ...second, final: true })
  assert.ok(!b.out().includes('resume'), '停着的就让它停着')
})

test('继续：是对旁人说的（addressed 为 false），已经接着做了就再停下', async () => {
  const t = await working()
  t.state('yielded')
  t.clear()
  await t.hear('继续。', { ...second, final: true })
  t.state('planning')
  await t.clock.advance(300)
  await t.turn('继续。', { ...second, addressed: false })
  assert.deepEqual(t.out(), ['召唤', 'resume', '停'])
})

test('停下之后会话给的那句“停下了，说‘继续’我接着做”只上字幕，不念；写明 spoken: false 的也一样', async () => {
  const t = await working()
  await t.hear('停。', { ...second, final: true })
  const tip = { type: 'caption', text: '停下了，说‘继续’我接着做', final: true }
  t.front.send(tip)
  t.state('idle')
  t.front.send({ type: 'caption', text: '看一眼就行', final: true, spoken: false })
  await t.clock.advance(10_000)
  assert.deepEqual(t.s.of('say'), [])
  assert.deepEqual(captions(t).map((c) => c.text), [tip.text, '看一眼就行'])
})

// ───────────────────────── 喊停的那一句里，会话还没听到的几段 ─────────────────────────

/**
 * 按录下来的时刻放一句话。一条是 [毫秒, 什么]：'start'、'stop' 是开口、停口，true、false 是它报的“是不是对它说的”，
 * { final } 是定稿，{ asks } 是它晚一两秒交来的那件事，别的字符串是转写的一次更新。
 */
async function play(t, turnId, events) {
  let said = ''
  for (const [ms, what] of events) {
    await t.at(ms)
    if (what === 'start' || what === 'stop') await t.speech(what)
    else if (typeof what === 'boolean') await t.turn(said, { turnId, addressed: what })
    else if (what.asks) await t.delegate(what.asks, { turnId })
    else await t.hear(said = what.final ?? what, { turnId, final: Boolean(what.final) })
  }
}

test('真实的“……点批量通过，停一下。”（bench 的 resume）：和前面要做的一次全到，会话只听到前半句；“继续”把剩下的跟着交，不重复', async () => {
  const t = await flowFront({ judgeMs: 260 })
  await play(t, '2', [
    [349, 'start'], [4079, '把状态筛选切到待审批'], [4616, '把状态筛选切到待审批，勾'], [6658, '把状态筛选切到待审批，勾选赵桂英和郭明'], [7286, 'stop'],
    [7374, { final: '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过。停一下。' }], [7639, true],
  ])
  assert.deepEqual(t.timed(), [[349, '召唤'], [4876, '未完[2] 把状态筛选切到待审批，'], [7374, '停']], '停的时候只发停，不趁机补给它')
  await play(t, '3', [
    [10421, 'start'], [10895, 'stop'], [11062, { final: '继续。' }], [11382, true],
    [12192, { asks: '把状态筛选切到待审批，勾选赵桂英和郭明两条记录，然后点击批量通过按钮。' }],
  ])
  assert.deepEqual(t.timed().slice(3), [[10421, '召唤'], [11062, 'resume'], [11062, '整句[said_1] 勾选赵桂英和郭明，点批量通过。']])
  assert.equal(t.asked.length, 1, '这一句开头就判过要做，剩下的不再判')
})

test('真实的“……点批量通过，先别动。”（bench 的 hands）：什么都没交过，不用停；“好，接着做吧”才交，交之前判一次', async () => {
  const t = await flowFront({ judgeMs: 260 })
  await play(t, '2', [
    [422, 'start'], [4107, '勾选赵桂英和郭明'], [4750, 'stop'], [4768, '勾选赵桂英和郭明，点'], [4863, { final: '勾选赵桂英和郭明，点批量通过，先别动。' }], [5109, false],
  ])
  await t.at(7000)
  assert.deepEqual(t.out(), ['召唤'])
  await play(t, '3', [
    [7794, 'start'], [9271, 'stop'], [9462, { final: '好，接着做吧。' }], [9638, true],
    [11408, { asks: '勾选赵桂英和郭明两条记录，然后点击批量通过。' }],
  ])
  assert.deepEqual(t.timed().slice(1), [[7794, '召唤'], [9722, '整句[said_1] 勾选赵桂英和郭明，点批量通过，']])
  assert.equal(t.asked.at(-1).text, '勾选赵桂英和郭明，点批量通过，')
})

test('继续：剩下的几段判出来不是要做的事，就等于没有停着的；模型把“继续”说的事交来，照常交', async () => {
  const t = await flowFront({ verdict: () => 'chat' })
  await t.hear('我先看一眼啊，等一下。', { final: true })
  await t.hear('继续。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤'], '第一句只有定稿，还没召唤就停了')
  const r = await t.delegate('接着往下滚', second)
  assert.equal(r.status, 'accepted')
  assert.equal(t.out().at(-1), '整句[said_2] 接着往下滚')
})

test('继续：剩下的几段什么时候不留：说了新的一件事、过了 60 秒、“不用了”前面的；又说一遍“先别动”还留着', async () => {
  const held = async (said = '再把李四勾上，先别点。') => {
    const t = await working()
    await t.hear(said, { ...second, final: true })
    assert.deepEqual(t.out(), ['停'])
    return t
  }
  const rest = async (t) => { t.clear(); await t.hear('继续。', { turnId: '9', final: true }); return t.out().filter((x) => x !== '召唤') }

  assert.deepEqual(await rest(await held()), ['resume', '整句[said_1] 再把李四勾上，'])

  const again = await held()
  await again.hear('先别动。', { turnId: '3', final: true })
  assert.deepEqual(await rest(again), ['resume', '整句[said_1] 再把李四勾上，'])

  assert.deepEqual(await rest(await held('再把李四勾上，不用了。')), ['resume'], '不要了的不做，停下的那件照样接着做')

  const moved = await held()
  await moved.hear('打开设置。', { turnId: '3', final: true })
  assert.deepEqual(await rest(moved), [], '手上正做着新的')

  const late = await held()
  await late.clock.advance(60_000)
  late.state('idle')
  assert.deepEqual(await rest(late), ['整句[9] 继续。'], '会话那边也不留了：当一句平常的话')
})

test('继续：前一句还在判定时就喊了停，那一句也算没做的', async () => {
  const t = await flowFront({ judgeMs: 1000 })
  await t.hear('把李四勾上。', { final: true })
  await t.clock.advance(500)
  await t.hear('先别动。', { ...second, final: true })
  await t.clock.advance(3000)
  assert.deepEqual(t.out(), ['召唤'])
  await t.hear('继续。', { turnId: '3', final: true })
  await t.clock.advance(1000)
  assert.deepEqual(t.out(), ['召唤', '召唤', '整句[said_1] 把李四勾上。'])
})

test('继续：是对旁人说的，接着做了的停下，跟着交的那几段收回；“继续，先别点”一段都不交，再说“继续”还在', async () => {
  const t = await working()
  await t.hear('再把李四勾上，先别点。', { ...second, final: true })
  t.clear()
  await t.hear('继续。', { turnId: '3', final: true })
  await t.turn('继续。', { turnId: '3', addressed: false })
  assert.deepEqual(t.out(), ['召唤', 'resume', '整句[said_1] 再把李四勾上，', '停', '收回[said_1] aside'])
  t.clear()
  await t.hear('继续。', { turnId: '4', final: true })
  assert.deepEqual(t.out(), ['召唤', 'resume', '整句[said_2] 再把李四勾上，'], '真对它说的时候，那几段还在')

  const b = await working()
  await b.hear('再把李四勾上，先别点。', { ...second, final: true })
  b.clear()
  await b.hear('继续，先别点。', { turnId: '3', final: true })
  assert.ok(!b.out().some((x) => x === 'resume' || x.startsWith('整句')), b.out().join(' / '))
  await b.clock.advance(2000)
  b.clear()
  await b.hear('继续。', { turnId: '4', final: true })
  assert.deepEqual(b.out().slice(1), ['resume', '整句[said_2] 再把李四勾上，'])
})

test('继续：没定稿就听出了“停一下”，定稿里前面又多出几段：按定稿的字记，多出来的也算没做的', async () => {
  const t = await working()
  await t.hear('再把李四勾上，停一下', second)
  assert.deepEqual(t.out(), ['停'])
  await t.hear('再把李思思勾上，点批量通过，停一下。', { ...second, final: true })
  t.clear()
  await t.hear('继续。', { turnId: '3', final: true })
  assert.deepEqual(t.out(), ['召唤', 'resume', '整句[said_1] 再把李思思勾上，点批量通过，'])

  // 听出来的时候前面一个字都没有，定稿才有
  const b = await working()
  await b.hear('停一下', second)
  await b.hear('点批量通过，停一下。', { ...second, final: true })
  b.clear()
  await b.hear('继续。', { turnId: '3', final: true })
  assert.deepEqual(b.out(), ['召唤', 'resume', '整句[said_1] 点批量通过，'])
})

test('继续：听写先听到、先交了的几段，和定稿只差同音字：不当成没交过的再交一遍（“批量通过”会点两次）', async () => {
  const t = await flowFront({ ear: { locale: 'zh-CN', endMs: 200 } })
  await t.speech('start')
  await t.ear('高选赵贵英和郭明')
  await t.clock.advance(800)
  await t.ear('点批量通过')
  await t.clock.advance(800)
  await t.ear('停一下')
  assert.deepEqual(t.out().map((x) => x.replace(/\[.*\]/, '')), ['召唤', '未完 高选赵贵英和郭明，', '未完 高选赵贵英和郭明，点批量通过，', '停'])
  await t.hear('勾选赵桂英和郭明，点批量通过，停一下。', { final: true })
  t.clear()
  await t.hear('继续。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤', 'resume'])
})

// ───────────────────────── 叫它“先别……”，它就不回应：协议报的“不是对它说的”不作数 ─────────────────────────

test('真实的“……，先别说了，再勾选郭明……”（bench 的 quiet）：它照办、不吭声，协议报成“不是对它说的”，这一句不能收回', async () => {
  const t = await flowFront({ judgeMs: 260 })
  const whole = '把状态筛选切到待审批，勾选赵桂英，先别说了，再勾选郭明，然后点批量通过。'
  await play(t, '1', [
    [399, 'start'], [4090, '把状态筛选切到待审批'], [4735, '把状态筛选切到待审批，勾'], [5835, '把状态筛选切到待审批，勾选赵桂英'],
    [6713, '把状态筛选切到待审批，勾选赵桂英，先别说了'], [7192, '把状态筛选切到待审批，勾选赵桂英，先别说了，再'], [8736, 'stop'],
    [8945, { final: whole }], [9205, false],
  ])
  await t.clock.advance(3000)
  assert.deepEqual(t.timed(), [
    [399, '召唤'], [4995, '未完[1] 把状态筛选切到待审批，'], [6713, '未完[1] 把状态筛选切到待审批，勾选赵桂英，'], [8945, `整句[1] ${whole}`],
  ])
  assert.ok(quietShown(t))
})

test('停嘴之后它本来就不该回应：协议报的“不是对它说的”都不作数，后面交代的事照做；对旁人说的由判定拦下；让它说了就恢复', async () => {
  const t = await working({ verdict: (text) => (text.startsWith('小王') ? 'chat' : 'task') })
  await t.hear('先别说了。', { ...second, final: true })
  await t.turn('先别说了。', { ...second, addressed: false })
  t.clear()
  const says = async (text, turnId) => {
    await t.hear(text, { turnId, final: true })
    await t.turn(text, { turnId, addressed: false })
    await t.clock.advance(2000)
  }
  await says('把郭明也勾上。', '3')
  await says('小王，你把那份文件发我一下。', '4')
  assert.deepEqual(t.out(), ['召唤', '整句[3] 把郭明也勾上。', '召唤'])
  await says('你说吧。', '5')
  t.clear()
  await says('把王磊也勾上。', '6')
  assert.deepEqual(t.out(), ['召唤', '整句[6] 把王磊也勾上。', '收回[6] aside'])
})

test('“先别点导出”也一样；真是对旁人说的照旧收回；要它别做的正是前面叫它做的（撤不回来），也照旧收回', async () => {
  const after = async (text, { early = null, addressedFirst = false } = {}) => {
    const t = await flowFront()
    if (early) await t.hear(early)
    if (!addressedFirst) await t.hear(text, { final: true })
    await t.turn(text, { addressed: false }) // user_turn 可能比定稿先到
    return t.out().at(-1).replace(/\[.*\]/, '')
  }
  const kept = '把状态筛选切到待审批，先别点导出。'
  assert.equal(await after(kept), `整句 ${kept}`)
  assert.equal(await after(kept, { early: '把状态筛选切到待审批，先', addressedFirst: true }), `整句 ${kept}`)
  assert.equal(await after('小王，你把那份文件发我一下。'), '收回 aside')
  assert.equal(await after('勾选赵桂英，点批量通过，等等，先别点通过。'), '收回 aside')
})

// ───────────────────────── 点光珠、重连、别的用法 ─────────────────────────

test('点光珠（quiet_on、quiet_off）：和说“先别说了”“你说吧”一样，不影响手上的事；每次都回一条状态', async () => {
  const t = await working()
  await talks(t)
  t.port.emit({ type: 'voice', action: 'quiet_on' })
  await t.clock.advance(0)
  assert.equal(t.audio.of('clear').length, 1)
  assert.deepEqual(t.port.of('voice').map((m) => m.quiet ?? false), [true])
  assert.equal(t.front.voice.quiet, true)
  t.port.emit({ type: 'voice', action: 'quiet_on' })
  assert.deepEqual(t.port.of('voice').map((m) => m.quiet ?? false), [true, true], '没变也回，外壳好对上')
  t.port.emit({ type: 'voice', action: 'quiet_off' })
  assert.deepEqual(t.port.of('voice').map((m) => m.quiet ?? false), [true, true, false])
  assert.deepEqual(t.out(), [])
  assert.deepEqual(t.tracer.of('voice.quiet').map(({ on, origin }) => [on, origin]), [[true, 'shell'], [false, 'shell']])

  t.port.emit({ type: 'voice', action: 'stop' })
  await t.clock.flush()
  t.port.sent.length = 0
  t.port.emit({ type: 'voice', action: 'quiet_on' })
  assert.deepEqual(t.port.sent.map((m) => [m.type, m.state, m.quiet]), [['voice', 'off', undefined]], '对话没开着：没有什么可停的')
})

test('停嘴：断线重连、换连接之后还是停着；对话结束，下一次从会出声开始', async () => {
  const t = await working({ options: { reconnectDelaysMs: [0] } })
  await t.hear('先别说了。', { ...second, final: true })
  t.s.drop()
  await t.clock.advance(10)
  await t.clock.flush()
  t.s = t.session()
  assert.equal(t.create.created.length, 2, '重连上了')
  assert.equal(t.front.voice.quiet, true)
  t.port.sent.length = 0
  await talks(t, 'b1', '好')
  assert.deepEqual(played(t), [])
  assert.deepEqual(captions(t), [{ type: 'caption', text: '好', final: false }])
  t.front.send({ type: 'done', summary: '勾好了' })
  await t.clock.advance(1000)
  assert.deepEqual(t.s.of('say'), [])

  t.port.emit({ type: 'voice', action: 'stop' })
  await t.clock.flush()
  assert.equal(t.port.last('voice').quiet, undefined)
  t.port.emit({ type: 'voice', action: 'start' })
  await t.clock.flush()
  assert.equal(t.front.state, 'live')
  assert.equal(t.front.voice.quiet, false)
})

test('停嘴（点光珠）不挑用法：没开边听边做、回合制的模型也一样；正在说的那句不用告诉服务器被打断，用户看得到整句', async () => {
  const t = setupFront()
  const s = await t.live()
  t.s = s
  t.port.sent.length = 0
  await talks(t)
  t.port.emit({ type: 'voice', action: 'quiet_on' })
  await t.clock.advance(0)
  await finishes(t, 'a1', '已经勾好了，一共两个人')
  assert.equal(t.audio.of('clear').length, 1)
  assert.deepEqual(s.of('interrupt'), [])
  assert.deepEqual(captions(t).at(-1), { type: 'caption', text: '已经勾好了，一共两个人', final: true })
  t.state('acting')
  t.front.send({ type: 'done', summary: '导出好了' })
  await t.clock.advance(1000)
  assert.deepEqual(s.of('say'), [])
  assert.equal(captions(t).at(-1).text, '导出好了')
  t.port.emit({ type: 'voice', action: 'quiet_off' })
  s.emit('user_text', { text: '先别说了', final: true, turnId: '1' })
  assert.equal(t.front.voice.quiet, true, '嘴上说的也认')
})

test('停嘴：没有回声消除、声音走扬声器时，它出声期间不听麦克风；不出声了就马上恢复听，不等它把字吐完', async () => {
  const t = await flowFront({ status: { mic: 'ok', aec: false, route: 'speaker' } })
  await talks(t)
  assert.equal(t.front.voice.gated, true)
  t.port.emit({ type: 'voice', action: 'quiet_on' })
  await t.clock.advance(299)
  assert.equal(t.front.voice.gated, true, '尾音还可能录进来')
  await t.clock.advance(1)
  assert.equal(t.front.voice.gated, false)
  await talks(t, 'a2')
  assert.equal(t.front.voice.gated, false, '不出声就不用关麦克风')
})

test('停嘴：它正在道别（字吐完了，声音还在放），让它别说了就直接结束，不用干等；结束的原因照样给外壳', async () => {
  const t = await flowFront()
  await talks(t, 'a1', '好的，再见')
  t.s.emit('agent_speech', { phase: 'stop', itemId: 'a1' })
  t.s.emit('end', {})
  await t.clock.advance(0)
  assert.equal(t.front.state, 'live', '等它说完')
  t.port.emit({ type: 'voice', action: 'quiet_on' })
  await t.clock.flush()
  assert.equal(t.front.state, 'off')
  assert.equal(t.port.last('voice').reason, 'agent')
})

// ───────────────────────── 本机听写先听到 ─────────────────────────

test('本机听写：“先别说了”不等转写就停嘴；“先别点”先停住手，收声后没有下文就停；“先别点……导出”停一下也不当成停', async () => {
  const ear = { locale: 'zh-CN', endMs: 200 }
  const t = await working({ ear })
  await t.speech('start')
  await t.ear('先别说了')
  assert.ok(quietShown(t))
  assert.deepEqual(t.out(), ['召唤'])
  await t.hear('先别说了。', { ...second, final: true })
  assert.deepEqual(t.out(), ['召唤'])
  assert.equal(t.tracer.of('voice.quiet').length, 1)

  const h = await working({ ear })
  await h.speech('start')
  await h.ear('先别点')
  assert.deepEqual(h.out().map((x) => x.replace(/\[.*\]/, '')), ['召唤', '停手'])
  await h.speech('stop')
  await h.clock.advance(400)
  assert.equal(h.out().at(-1), '停')

  const g = await working({ ear })
  await g.speech('start')
  await g.ear('先别点')
  await g.clock.advance(600)
  await g.ear('导出')
  await g.hear('先别点导出。', { ...second, final: true })
  await g.clock.advance(2000)
  assert.ok(!g.out().includes('停'), g.out().join(' / '))
  assert.equal(g.out().at(-1).replace(/\[.*\]/, ''), '整句 先别点导出。')
})
