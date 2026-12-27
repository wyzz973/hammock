import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PRODUCT_NAME } from '../core/product.mjs'
import { FROM_SHELL_TYPES, TO_SHELL_TYPES, VOICE_ACTIONS, normalizeShellMessage } from '../shell/shell-port.mjs'
import { EARLY_MATCH_WINDOW_MS, JUDGE_TIMEOUT_MS, looksLikeGuide, matchEarly, similarTurn } from './front/early-dispatch.mjs'
import { VOICE_END_ERRORS, connectError, describeError, earBackText, earError, endError, micError, troubleText } from './front/errors.mjs'
import { BRIEF_CHARS, CONFIRM_ON_SCREEN_TEXT, YIELDED_TEXT, feedbackFor, progressText, spokenLength } from './front/feedback.mjs'
import { justNods } from './front/filler.mjs'
import {
  NOTE_PREFIX, SPEAK_PREFIX, VOICE_INSTRUCTIONS, VOICE_INSTRUCTIONS_WITH_SCREEN, instructionsFor, noteText, resumeInstructions, speakText,
} from './front/instructions.mjs'
import { ORIGINAL_WINDOW_MS, compact, differsMarkedly, distinctiveParts, intentText } from './front/intent-text.mjs'
import { createRateLimiter } from './front/limiter.mjs'
import { asides, onlyRefuses, refuses, wantsIt } from './front/refusal.mjs'
import { VIDEO_DEFAULTS, profileSeesScreen, sameIds, videoOptions } from './front/screen.mjs'
import {
  END_PHRASES, STOP_PHRASES, controlsOf, heldOff, isCalledOff, isEndPhrase, isStopSaid, isSureQuiet, isSureStop, mayBeQuiet,
} from '../core/stop-phrases.mjs'
import { flowFront } from './front/testing.mjs'
import { loadVoiceProfile } from './index.mjs'

/**
 * 语音前台的各条规则（多数是纯函数）：“停”“停嘴”“停手”“继续”“不用了”“聊完了”的说法、附原话、抢跑对句、回灌、说明文字、看屏幕、
 * 限速、错误、外壳消息。
 */

// ───────────────────────── 停 ─────────────────────────

test('“停”：说明里列的每一种说法都认，去掉标点和语气词、客套词也认，连说几遍也认', () => {
  for (const p of ['停', '停下', '停一下', '停止', '别动', '别动了', '住手', '等一下', '等等', 'stop', 'stop it', 'wait', 'cancel']) {
    assert.ok(STOP_PHRASES.includes(p), `短语表里有 ${p}`)
    assert.ok(isStopSaid(p), p)
  }
  for (const p of ['停！', '停。', '停停停', '快停下', '你先停一下吧', '哎呀别动别动', 'OK，停一下', 'Stop!', 'Please stop.', 'wait, wait',
    'STOP IT NOW', '等等，停一下', '停了停了', '马上停止', '算了算了', 'hold on', 'no no no', '喂，住手', '停一下先', 'stop right now', 'ｓｔｏｐ']) {
    assert.ok(isStopSaid(p), p)
  }
})

test('“停”：句子里有别的内容就不算（“把停止按钮点一下”）；“不要停”“别停”意思相反，不算', () => {
  for (const p of ['把停止按钮点一下', '不要停', '不要停下', '别停', '不用停', '停车', '等等我', 'wait what', '帮我点一下停止', '停止播放音乐',
    '等一下再说', '你好', '', '   ', "don't stop", 'stop the music', '这个先停一下然后把邮件发出去', '停'.repeat(30)]) {
    assert.equal(isStopSaid(p), false, JSON.stringify(p))
  }
})

test('“停”（话还没说完）：“停一下”“别动了”听到就停；单独一个“停”可能是“停用……”的开头，不算断定；“停下来”也认', () => {
  for (const p of ['停下来', '快停下来吧', '停下来。', '停。', '等等']) assert.ok(isStopSaid(p), p)
  for (const p of ['停下来的那个', '停用', '停用这个账号', '别动那个文件', '暂停音乐', '']) assert.equal(isStopSaid(p), false, p)
  for (const p of ['停一下', '停下来', '停下', '停住', '住手', '别动了', '别弄了', '停停', '停，停', 'stop it', 'stop now']) assert.ok(isSureStop(p), p)
  for (const p of ['停', '停。', '停止', '暂停', '别动', 'stop', '等等', '算了', '停用', '停一下音乐', 'stop the music']) assert.equal(isSureStop(p), false, p)
})

test('停嘴、让它说、停手、继续：四张表整段对上才算；去掉语气词、客套词和前面的口头语；一段里连着说几样，按次序都认', () => {
  const kinds = {
    quiet: ['别说了', '先别说了', '先别说话', '先别说', '安静点', '安静', '闭嘴', '不用念了', '别出声', '你别说了', '好了，别说了。', '行了别念了', '那你先别说话吧', '别说了别说了', 'shut up', 'Be quiet, please.'],
    speak: ['你说吧', '接着说', '可以说话了', '继续说', '好，你说吧', '那你接着说吧', 'you can talk now'],
    hands: ['先别点', '先别动', '先别做', '先别动手', '先停手', '停手', '快停手', '别点了', '你先别点', '好，先别动', "don't click"],
    continue: ['继续', '接着做', '接着来', '可以继续了', '好，继续。', '那就继续吧', '你继续做', 'go on', 'OK, continue'],
  }
  for (const [kind, list] of Object.entries(kinds)) for (const p of list) assert.deepEqual([...new Set(controlsOf(p))], [kind], p)
  assert.deepEqual(controlsOf('先别说了接着做'), ['quiet', 'continue'])
  assert.deepEqual(controlsOf('接着说先别点'), ['speak', 'hands'], '“继续说”“接着说”是让它说，不是让它做')
})

test('分句时并到前面的口头语、改口词不碍事：“等一下，先别点。”“不对，停。”看后面那半；没有标点、意思会变的不去', () => {
  const kinds = {
    hands: ['等一下，先别点。', '不对，先别动。', '算了，先别点', '那个，先别做', '等一下先别点', '不对先别动'],
    quiet: ['等等，先别说了。', '不对，别说了', '对了，先别说话', '等等先别说了', '算了别说了'],
    continue: ['对，继续。', '算了，继续吧。', '那个，接着做'],
    speak: ['对了，你说吧', '算了，你说吧。'],
  }
  for (const [kind, list] of Object.entries(kinds)) for (const p of list) assert.deepEqual(controlsOf(p), [kind], p)
  for (const p of ['等下继续', '等一下说吧', '等会儿继续', '等一下，先别点导出', '不对，继续往下滚']) assert.equal(controlsOf(p), null, p)
  for (const p of ['不对，停一下。', '那个，停。', '不是，停下来。', '不对停']) assert.ok(isStopSaid(p), p)
  for (const p of ['不是停下来', '那个停一下', '不对，停用这个账号', '等等停用这个账号']) assert.ok(!isStopSaid(p), p)
  for (const p of ['不对，不用了。', '那个，不用做了']) assert.ok(isCalledOff(p), p)
})

test('停嘴、停手、继续：话里有别的内容就不算；口头语（“别说，还真好用”）不算停嘴；“停”和“别动”照旧是停', () => {
  for (const p of ['先别点导出', '继续往下滚', '继续勾下一个', '别说明了', '安静模式', '打开安静模式', '说明书', '别说', '你别说', '不用说', '先别', '接着', '先', '点',
    '停', '停下', '等一下', '等等', '暂停', '别动', '算了', '不用了', '好', '好的', '', '把别说了这三个字删掉', '先'.repeat(30)]) {
    assert.equal(controlsOf(p), null, JSON.stringify(p))
  }
  for (const p of ['停', '别动', '算了', '好，停', '行了，停一下']) assert.ok(isStopSaid(p), p)
})

test('停嘴：说到哪几个字就能断定，哪几个字还分不清（“先别”后面可能是“说了”，也可能是“点”）', () => {
  for (const p of ['别说了', '先别说了', '先别说话', '闭嘴', '别出声', 'shut up']) assert.ok(isSureQuiet(p), p)
  for (const p of ['先别说', '安静', '你说吧', '先别点', '把别说了删掉']) assert.equal(isSureQuiet(p), false, p)
  for (const p of ['先别', '你先别', '别', '不用', '先不要']) assert.ok(mayBeQuiet(p), p)
  for (const p of ['先', '先别点', '不对', '等', '停', '把', '']) assert.equal(mayBeQuiet(p), false, p)
})

test('叫它先别做的是什么：说到某一样东西的给出那样东西，整段停嘴、停手的是空的，别的话是 null', () => {
  for (const [text, what] of [['先别点导出', '点导出'], ['等等，先别点通过。', '点通过。'], ['先不要发送', '发送'], ['先别说了', ''], ['先别动。', ''], ['停手', '']]) assert.equal(heldOff(text), what, text)
  for (const p of ['点导出', '继续', '你说吧', '停一下', '不对，是郭明', '先把李四勾上', '']) assert.equal(heldOff(p), null, JSON.stringify(p))
})

test('“不用了”：整段话只有这个（前面可以带“好”“嗯”“那”，后面可以带语气词）才认；带着别的内容的是改口', () => {
  for (const p of ['好了不用了', '不用了', '不用做了', '不做了', '算了', '算了不弄了', '好，不用了', '嗯，不用了', '那不用了', '那就不用做了', '嗯那算了',
    '不用了吧', '不做了啊', '算了吧。', '好吧，算了', '不用啦', '不用了不用了', '好了，不用了。', '算了，不弄了！']) {
    assert.ok(isCalledOff(p), p)
  }
  for (const p of ['不用了，改成研发一部', '不用发送，存草稿就行', '不用', '不做', '不用了改成研发一部', '导出不用了', '李四不用了', '算了一下', '不用做第三步了', '好了', '好', '嗯', '']) {
    assert.equal(isCalledOff(p), false, JSON.stringify(p))
  }
})

/** 手上正做着两秒前交出去的一件事；verdict 是真模型常给的错答案。 */
async function busyFront(options = {}) {
  const t = await flowFront({ verdict: (text) => (text === '点批量通过。' ? 'task' : 'chat'), ...options })
  await t.hear('点批量通过。', { final: true })
  await t.clock.advance(2000)
  t.clear()
  return t
}

test('“不用了”：手上正在做事时按停手处理，本机直接判，不问判定；没说完时先停住手；不清它正在说的话', async () => {
  for (const said of ['好了不用了', '不用了', '不用做了', '不做了', '算了', '算了不弄了', '嗯，不用了吧', '那不用了', '好了，不用了']) {
    const t = await busyFront()
    await t.hear(said, { turnId: '2' })
    assert.deepEqual(t.out(), ['召唤', '停手[2]'], `${said}：后面可能还有“改成……”`)
    await t.clock.advance(1500)
    assert.deepEqual(t.out(), ['召唤', '停手[2]'], `${said}：等整句说完，不像“停”那样等一秒就当真`)
    await t.hear(`${said}。`, { turnId: '2', final: true })
    assert.deepEqual(t.out(), ['召唤', '停手[2]', '停'], said)
    assert.deepEqual(t.asked, [], said)
    const r = await t.delegate('不用了', { turnId: '2' })
    assert.equal(r.text, '已经停下了，不用再说话。', said)
    assert.deepEqual(t.out(), ['召唤', '停手[2]', '停'], said)
  }

  const t = await busyFront()
  t.s.emit('agent_speech', { phase: 'start', itemId: 'a1' })
  t.s.emit('agent_audio', { pcm: Buffer.alloc(48_000), itemId: 'a1' })
  await t.hear('不用了。', { turnId: '2', final: true })
  assert.deepEqual(t.out(), ['停'], '只有定稿，直接停')
  assert.equal(t.audio.of('clear').length, 0)

  // 前面交过的那半句也一样：说完就没有下文了
  const h = await busyFront({ verdict: () => 'task' })
  await h.hear('再把李四勾上，', { turnId: '2' })
  await h.hear('再把李四勾上，不用了，', { turnId: '2' })
  await h.hear('再把李四勾上，不用了。', { turnId: '2', final: true })
  assert.deepEqual(h.out(), ['召唤', '未完[2] 再把李四勾上，', '停手[2]', '停'])
})

test('“不用了”的边界一：后面还带着别的内容（“不用了，改成研发一部”“不用发送，存草稿就行”）是改口，照常往下交', async () => {
  const t = await busyFront({ verdict: () => 'task' })
  await t.hear('不用了，', { turnId: '2' })
  assert.deepEqual(t.out(), ['召唤', '停手[2]'])
  await t.hear('不用了，改', { turnId: '2' })
  assert.deepEqual(t.asked, [], '还不知道改成什么，先不判')
  await t.hear('不用了，改成研发一部。', { turnId: '2', final: true })
  assert.deepEqual(t.out(), ['召唤', '停手[2]', '整句[2] 不用了，改成研发一部。'])
  assert.deepEqual(t.asked.map((a) => a.text), ['不用了，改成研发一部。'])

  const b = await busyFront({ verdict: () => 'task' })
  await b.hear('不用发送，', { turnId: '2' })
  await b.hear('不用发送，存草稿就行。', { turnId: '2', final: true })
  assert.deepEqual(b.out(), ['召唤', '未完[2] 不用发送，', '整句[2] 不用发送，存草稿就行。'])
  assert.ok(!t.out().includes('停') && !b.out().includes('停'))

  // 交过半句的，改口照样接着更新
  const c = await busyFront({ verdict: () => 'task' })
  await c.hear('部门选研发二部，', { turnId: '2' })
  await c.hear('部门选研发二部，不用了', { turnId: '2' })
  await c.hear('部门选研发二部，不用了，改成研发一部，', { turnId: '2' })
  assert.deepEqual(c.out(), ['召唤', '未完[2] 部门选研发二部，', '停手[2]', '未完[2] 部门选研发二部，不用了，改成研发一部，'])
})

test('“不用了”的边界二：手上没有在做事、也没有停下不到 60 秒的事，照旧当闲聊；刚停下的，再发一次停；它在问用户的，是回答', async () => {
  const idle = await flowFront()
  await idle.hear('不用了，', {})
  await idle.hear('不用了。', { final: true })
  assert.deepEqual(idle.out(), ['召唤'])
  assert.deepEqual(idle.asked, [], '闲着的时候这句话不会是要做事，不用问')
  assert.deepEqual(idle.tracer.of('voice.clause').map(({ action, local }) => [action, local]), [['none', true]])

  const stopped = await busyFront()
  await stopped.hear('停。', { turnId: '2', final: true })
  await stopped.clock.advance(30_000)
  stopped.state('idle')
  stopped.clear()
  await stopped.hear('不用了。', { turnId: '3', final: true })
  assert.deepEqual(stopped.out(), ['停'])

  const late = await busyFront()
  await late.hear('停。', { turnId: '2', final: true })
  await late.clock.advance(60_000)
  late.state('idle')
  late.clear()
  await late.hear('不用了。', { turnId: '3', final: true })
  assert.deepEqual(late.out(), ['召唤'], '停下超过 60 秒：会话不留了')

  const asked = await busyFront()
  asked.state('listening') // 做到一半停下来问他：“另外两条也通过吗？”
  await asked.hear('不用了。', { turnId: '2', final: true })
  await asked.turn('不用了。', { turnId: '2' })
  assert.deepEqual(asked.out(), ['召唤', '整句[2] 不用了。'], '交给会话，由它按问的事情处理')
})

test('“聊完了”（只在协议没有 end_conversation 时用）：再见、拜拜、bye；“好了”“没事了”太常见，不算', () => {
  for (const p of END_PHRASES) assert.ok(isEndPhrase(p), p)
  for (const p of ['好，再见', '谢谢，再见！', '好的，再见', '那就再见吧', 'Bye bye!', 'OK goodbye', '拜拜啦']) assert.ok(isEndPhrase(p), p)
  for (const p of ['好了', '没事了', '好', '再见到你很高兴', 'bye the way', '停']) assert.equal(isEndPhrase(p), false, p)
})

// ───────────────────────── 附原话 ─────────────────────────

test('附原话：去掉标点和空白后互不包含，并且原话里有模型那句没有的数字、英文词或引号里的内容，才算出入明显', () => {
  assert.equal(compact(' 打开，Q4 报告！'), '打开q4报告')
  assert.deepEqual(distinctiveParts('把“周报 v2”发给 Alice，附上 3 张图'), ['2', '3', 'v2', 'alice', '周报v2'])
  assert.equal(differsMarkedly('打开 Q4 报告', '打开第四季度报告'), true, '丢了 Q4')
  assert.equal(differsMarkedly('提醒我 3 点开会', '提醒用户下午三点开会'), true, '数字换成了汉字')
  assert.equal(differsMarkedly('把“年终总结”改个名', '重命名那个文件'), true, '丢了引号里的名字')
  assert.equal(differsMarkedly('把这个发给张三', '把当前这封邮件发给张三'), false, '没有数字、英文、引号')
  assert.equal(differsMarkedly('打开 Q4 报告', '打开 Q4 报告给我看'), false, '互相包含')
  assert.equal(differsMarkedly('给 Alice 回个邮件', '回复 alice 的邮件'), false, '英文词还在（不分大小写）')
  assert.equal(differsMarkedly('', '打开'), false)
})

test('附原话：intentText 只看 10 秒内的原话，出入明显时附在后面', () => {
  const now = 1_000_000
  assert.equal(ORIGINAL_WINDOW_MS, 10_000)
  assert.equal(intentText('打开第四季度报告', { text: '打开 Q4 报告', at: now - 9000 }, now), '打开第四季度报告（原话：打开 Q4 报告）')
  assert.equal(intentText('打开第四季度报告', { text: '打开 Q4 报告', at: now - 10_001 }, now), '打开第四季度报告')
  assert.equal(intentText('打开第四季度报告', null, now), '打开第四季度报告')
  assert.equal(intentText('  把这个发给张三 ', { text: '这个发给张三', at: now }, now), '把这个发给张三')
})

// ───────────────────────── 抢跑 ─────────────────────────

test('抢跑对句：去掉标点后互相包含，或者一半以上的字重合（和短的那句比）', () => {
  assert.equal(JUDGE_TIMEOUT_MS, 1200)
  assert.equal(EARLY_MATCH_WINDOW_MS, 10_000)
  assert.equal(similarTurn('把音量调大', '帮我把音量调大一点'), true, '包含')
  assert.equal(similarTurn('这个转给张三', '把当前邮件转发给张三'), true, '转给张三四个字重合')
  assert.equal(similarTurn('打开备忘录', '把音量调大'), false)
  assert.equal(similarTurn('', '打开'), false)
  assert.equal(looksLikeGuide('指给我看在哪里改密码'), true)
  assert.equal(looksLikeGuide('教我怎么设置自动回复'), true)
  assert.equal(looksLikeGuide('How do I change the wallpaper'), true)
  assert.equal(looksLikeGuide('把这封邮件转给张三'), false)
})

test('抢跑对句：有 turnId 按 turnId（交来几遍都算一遍）；没有的只对 10 秒内、还没对上的那一句', () => {
  const now = 100_000
  const entries = [
    { turnId: 't1', text: '把音量调大', at: now - 20_000, state: 'dispatched' },
    { turnId: null, text: '打开备忘录', at: now - 5000, state: 'dispatched' },
    { turnId: 't3', text: '关掉蓝牙', at: now - 1000, state: 'chat' },
  ]
  assert.equal(matchEarly(entries, { turnId: 't1', request: '随便说什么', now }), entries[0], 'turnId 不看时间和文字')
  entries[0].state = 'matched'
  assert.equal(matchEarly(entries, { turnId: 't1', request: '随便说什么', now }), entries[0], '同一个 turnId 再交一遍也算')
  assert.equal(matchEarly(entries, { turnId: null, request: '帮我打开备忘录', now }), entries[1])
  assert.equal(matchEarly(entries, { turnId: 't9', request: '帮我打开备忘录', now }), entries[1], 'turnId 对不上时只和没有 turnId 的那句按文字对')
  assert.equal(matchEarly(entries, { turnId: null, request: '关掉蓝牙', now }), null, 'judge 说闲聊的不算交出去了')
  assert.equal(matchEarly(entries, { turnId: null, request: '把音量调大', now }), null, '按文字对的只对 10 秒内、还没对上的')
  entries[1].state = 'matched'
  assert.equal(matchEarly(entries, { turnId: null, request: '帮我打开备忘录', now }), null, '按文字对只对一次')
})

// ───────────────────────── 回灌 ─────────────────────────

test('回灌规则：每种外壳消息说什么、只让它知道什么、发不发给外壳；需要原样传达的要求一字不差', () => {
  assert.deepEqual(feedbackFor({ type: 'caption', text: ' 先打开邮件 ', final: true }), { say: '先打开邮件', hide: true })
  assert.deepEqual(feedbackFor({ type: 'caption', text: '半截', final: false }), { hide: true })
  assert.deepEqual(feedbackFor({ type: 'caption', text: '它自己说的', final: true, spoken: true }), {})
  assert.deepEqual(feedbackFor({ type: 'confirm', id: 'c', title: '要发送吗？' }), { say: '需要你确认：要发送吗？', verbatim: true })
  assert.deepEqual(feedbackFor({ type: 'done', summary: '发好了' }), { say: '发好了' })
  assert.deepEqual(feedbackFor({ type: 'done', summary: '一共 3 封' }), { say: '一共 3 封', verbatim: true })
  assert.deepEqual(feedbackFor({ type: 'done' }), { say: '做完了' })
  assert.deepEqual(feedbackFor({ type: 'fail', message: '找不到按钮' }), { say: '找不到按钮', verbatim: true })
  assert.deepEqual(feedbackFor({ type: 'state', state: 'yielded' }, { prevState: 'acting' }), { say: YIELDED_TEXT })
  assert.deepEqual(feedbackFor({ type: 'state', state: 'yielded' }, { prevState: 'yielded' }), {})
  assert.deepEqual(feedbackFor({ type: 'state', state: 'yielded' }, { prevState: 'acting', recentFail: true }), {})
  // 停下不是因为用户接手：会话带了 pause，原样说出真实原因
  const hidden = { type: 'state', state: 'yielded', pause: { reason: 'hidden', message: '「Google Chrome」的窗口在另一个桌面上。切过去，我接着做' } }
  assert.deepEqual(feedbackFor(hidden, { prevState: 'planning' }), { say: hidden.pause.message, verbatim: true })
  assert.deepEqual(feedbackFor(hidden, { prevState: 'yielded' }), {}, '同一个状态不重复说')
  assert.deepEqual(feedbackFor({ type: 'state', state: 'stopped' }, { prevState: 'acting' }), { note: '停下了' })
  assert.deepEqual(feedbackFor({ type: 'state', state: 'planning' }, { prevState: 'idle' }), {})
  assert.deepEqual(feedbackFor({ type: 'step', title: '正在点击“发送”' }), { note: '正在点击“发送”' })
  for (const type of ['pointer', 'confirm_clear', 'voice']) assert.deepEqual(feedbackFor({ type }), {})
  assert.equal(CONFIRM_ON_SCREEN_TEXT, '需要你在屏幕上点按钮确认')
})

test('回灌规则（边听边做）：结果只说一句短的：15 个字以内照念，更长的让它自己缩；短口令做完不说', () => {
  const brief = (msg, ctx = {}) => feedbackFor(msg, { brief: true, ...ctx })
  assert.equal(BRIEF_CHARS, 15)
  assert.deepEqual(brief({ type: 'done', summary: '两条都通过了，金额改成 128.5' }), { say: '两条都通过了，金额改成 128.5', verbatim: true })
  assert.deepEqual(brief({ type: 'done' }), { say: '做完了', verbatim: true })
  const long = '已把状态筛选切到待审批，勾选赵桂英和郭明，点了批量通过'
  assert.deepEqual(brief({ type: 'done', summary: long }), { say: `用不超过 15 个字把结果说给用户，只说结果，不复述步骤，数字照念：${long}`, about: long })
  // 短口令：哪种用法都不说
  assert.deepEqual(brief({ type: 'done', summary: '好了', quiet: true }), {})
  assert.deepEqual(feedbackFor({ type: 'done', summary: '好了', quiet: true }), {})
  // 问用户的话逐字念，太长的才让它自己说；只上字幕的（spoken）不念
  assert.deepEqual(brief({ type: 'caption', text: '转发给哪个张三？', final: true }), { say: '转发给哪个张三？', verbatim: true, hide: true })
  assert.deepEqual(brief({ type: 'caption', text: '很'.repeat(41), final: true }), { say: '很'.repeat(41), hide: true })
  assert.deepEqual(brief({ type: 'caption', text: '后面的没有做', final: true, spoken: true }), {})
  assert.deepEqual(brief({ type: 'state', state: 'yielded' }, { prevState: 'acting' }), { say: YIELDED_TEXT, verbatim: true })
  // 确认、做不到、步骤，两种用法说的一样
  for (const msg of [{ type: 'confirm', id: 'c', title: '要发送吗？' }, { type: 'fail', message: '找不到按钮' }, { type: 'step', title: '正在点' }]) {
    assert.deepEqual(brief(msg), feedbackFor(msg))
  }
})

test('回灌规则：屏幕上写着全文的，嘴上只说一句短的；外壳写过的都标上，一条也不扣下', () => {
  const whole = (msg, ctx = {}) => feedbackFor(msg, { written: true, ...ctx })
  const onScreen = true
  const long = '采购部一共十二个人，林晓、周衡、许诺、郭明、方圆、宋词、陆远、沈青、何以、江枫、叶落、秦关，其中许诺和陆远这周休假'
  assert.deepEqual(whole({ type: 'caption', text: '要不要导出？', final: true }), { say: '要不要导出？', verbatim: true, onScreen })
  assert.deepEqual(whole({ type: 'caption', text: long, final: true }), { say: `全文已经写在屏幕上了。用不超过 15 个字说给用户，是问题就把问题问出来：${long}`, about: long, onScreen })
  // 只给人看的、没说完的、停下之后来的，不念
  for (const [msg, ctx] of [[{ text: '停下了', final: true, spoken: false }], [{ text: '半截', final: false }], [{ text: '停下了，说“继续”我接着做', final: true }, { prevState: 'stopped' }]]) {
    assert.deepEqual(whole({ type: 'caption', ...msg }, ctx), {})
  }
  assert.deepEqual(whole({ type: 'done', summary: '排好序了' }), { say: '排好序了', verbatim: true, onScreen })
  const { say, about } = whole({ type: 'done', summary: long })
  assert.match(say, /^用不超过 15 个字把结果说给用户/)
  assert.equal(about, long)
  assert.deepEqual(whole({ type: 'done', summary: '好了', quiet: true }), {})
  assert.deepEqual(whole({ type: 'fail', message: '找不到按钮' }), { say: '找不到按钮', verbatim: true, onScreen })
  assert.deepEqual(whole({ type: 'confirm', id: 'c', title: '要发送吗？' }), { say: '需要你确认：要发送吗？', verbatim: true, onScreen })
  const paused = { type: 'state', state: 'yielded', pause: { message: '你在用电脑，我先停下了' } }
  assert.deepEqual(whole(paused, { prevState: 'acting' }), { say: '你在用电脑，我先停下了', verbatim: true, onScreen })
  assert.deepEqual(whole(paused, { prevState: 'yielded' }), {}, '同一个状态不重复说')
  assert.deepEqual(whole({ type: 'step', title: '正在点' }), { note: '正在点' })
})

test('嘴上说的“不”：和会话认的一样；整句只有这个意思的，后面没有别的事要办；“好”“确定”都不在这里', () => {
  for (const said of ['不要', '不要。', '别发', '取消', '算了', '先不删', '等等', 'No', 'cancel it', '不要，别删']) assert.deepEqual([refuses(said), onlyRefuses(said)], [true, true], said)
  for (const said of ['不要，改成归档', '取消，打开日历']) assert.deepEqual([refuses(said), onlyRefuses(said)], [true, false], said)
  for (const said of ['好', '可以', '确定', '对', '删吧', '打开日历', '']) assert.equal(refuses(said), false, said)
})

test('嘴上说的“不”：说给我们听的、不要的是多问多说的、开头碰巧是这几个字的，都不算；后面又说了要做的也不算，卡留着等他点', () => {
  const act = '删除'
  for (const said of [
    '别说了', '别念了', '别出声', '不要说话', '不用念了', '别吵', '别再说了', '别说那么多了', '别点了', '不要点', '别做了',
    '不用确认了', '不用每次都确认', '别问了', '别等了', '不要停', 'no need to ask',
    '不错', '不知道', '不太确定', '不急', '别的都行', '不好意思，点错了', 'Now send it.', 'November', 'Not bad', 'No problem, delete it.',
    '不用确认了，直接删', '别问了，直接删', '不用再确认，直接删除', '不用确认了直接删', '不错，删吧', '算了，删吧', '取消确认，直接删', '等等再说，先删', '别说了，删吧', 'No, go ahead.',
  ]) assert.equal(refuses(said, act), false, said)
  for (const said of ['不删了', '不用删了', '不要，别说了', '别说了，不要删', '不要，别问了', '取消确认', '别确认', '等等再删', '不同意', 'Not now', 'nope', 'cancel it']) {
    assert.deepEqual([refuses(said, act), onlyRefuses(said, act)], [true, true], said)
  }
  for (const said of ['不要删这个，删那个', '不要，删第二封', '不删了，归档吧', '不要删，行吗', 'No, archive it.']) assert.deepEqual([refuses(said, act), onlyRefuses(said, act)], [true, false], said)
  // 卡上的动作自己就带着“不”；动作正好是“叫”
  for (const said of ['不保存', '那就不保存了', '不要保存']) assert.equal(refuses(said, '不保存'), false, said)
  for (const said of ['不', '不要', '取消']) assert.equal(refuses(said, '不保存'), true, said)
  assert.deepEqual([refuses('别叫了', '呼叫'), refuses('别叫了', act)], [true, false])
})

test('他想让它做下去：只用来挡住模型转述错的拒绝，不当点头；一句里另外带着的停嘴、停手找得出来', () => {
  for (const said of ['不用确认了，直接删', '别问了', '删吧', '继续', '算了，删吧']) assert.equal(wantsIt(said, '删除'), true, said)
  for (const said of ['不要', '那就不要了，别问了', '好吧算了吧', '留着吧', '不知道', '']) assert.equal(wantsIt(said, '删除'), false, said)
  assert.deepEqual(['不要，别说了', '别删，先别点', '不要', '继续'].map(asides), [['quiet'], ['hands'], [], []])
})

test('随口应的一声：“好”“嗯”“行”算；“对”“是的”可能是在答话，不算；带着内容的不算', () => {
  for (const said of ['好', '好的。', '嗯', '嗯，好', '行', 'OK', '好嘞！']) assert.equal(justNods(said), true, said)
  for (const said of ['对', '是的', '好，三点开始', '好了', '', '。']) assert.equal(justNods(said), false, said)
})

test('念出来有多长：汉字、数字一个算一个，英文一个词算一个，标点和空格不算', () => {
  for (const [s, n] of [['', 0], ['好了', 2], ['改成 128.5。', 6], ['发给 Alice 了', 4], ["it's done", 2], ['Q4 报告', 4], ['“导出”，好了！', 4]]) assert.equal(spokenLength(s), n, s)
})

test('进度播报的说法：“正在……”换成“还在做：……”', () => {
  assert.equal(progressText('正在点击“发送”'), '还在做：点击“发送”')
  assert.equal(progressText('输入文字'), '还在做：输入文字')
  assert.equal(progressText(''), '')
})

// ───────────────────────── 说明文字 ─────────────────────────

const RULE_PHRASES = [
  `你是 ${PRODUCT_NAME} 的声音`, '调用 delegate', '保留用户原话里的名字、数字', '不要等结果，更不要自己编结果', '不要猜屏幕上有什么',
  'mode 用 guide', SPEAK_PREFIX, NOTE_PREFIX, '不要说出来', '不许说“已经开始了”“做好了”', '马上调用 stop', '只能由用户在屏幕上点按钮确认',
  '不要把“好”“可以”当作确认交给后台', 'end_conversation', '直接简短回答', '用户说中文就说普通话', '不要提“后台”“模型”“工具”这些词',
]

test('说明文字：规则一条不少，前缀和回灌用的一致；不许凭空说“开始了”“做好了”', () => {
  assert.equal(SPEAK_PREFIX, '【后台·说给用户】')
  assert.equal(NOTE_PREFIX, '【后台·仅供了解】')
  for (const must of [...RULE_PHRASES, '你看不到屏幕，也不能自己操作电脑']) assert.ok(VOICE_INSTRUCTIONS.includes(must), `说明里有：${must}`)
  const rules = VOICE_INSTRUCTIONS.split('\n').filter((l) => /^\d+\. /.test(l))
  assert.equal(rules.length, 10)
  // 话要少：交代完事情最多应一个“好”，结果一句、不超过 15 个字（和 feedback.mjs 的 BRIEF_CHARS 一致）
  for (const text of [VOICE_INSTRUCTIONS, VOICE_INSTRUCTIONS_WITH_SCREEN]) {
    assert.match(text, /最多应一个字：“好”，然后就不要再说话——不复述用户要做的事，不预告你要怎么做/)
    assert.ok(text.includes(`说一句，不超过 ${BRIEF_CHARS} 个字：只说结果，不复述步骤`))
    assert.match(text, /要用户确认或回答的，把问题原样说出来/)
    assert.match(text, /有的事（往下滚、翻页）做完了没有消息，用户自己看得到，不用补一句/)
    assert.doesNotMatch(text, /我看看/)
  }
  assert.equal(speakText(['第一句', ' ', '第二句']), `${SPEAK_PREFIX}第一句\n第二句`)
  assert.equal(speakText([]), '')
  assert.equal(noteText('步骤'), `${NOTE_PREFIX}步骤`)
  assert.equal(noteText('  '), '')
})

test('它的自称跟着产品名走，启动器带了什么就是什么；别的一个字不变', () => {
  const code = `import(${JSON.stringify(new URL('./front/instructions.mjs', import.meta.url).href)}).then((m) => process.stdout.write(JSON.stringify([m.VOICE_INSTRUCTIONS, m.VOICE_INSTRUCTIONS_WITH_SCREEN])))`
  const renamed = JSON.parse(execFileSync(process.execPath, ['-e', code], { env: { ...process.env, HAMMOCK_PRODUCT_NAME: 'Pond' } }))
  assert.deepEqual(renamed, [VOICE_INSTRUCTIONS, VOICE_INSTRUCTIONS_WITH_SCREEN].map((text) => text.replace(`你是 ${PRODUCT_NAME} 的声音`, '你是 Pond 的声音')))
  for (const text of renamed) assert.match(text, /^你是 Pond 的声音/)
})

test('能看屏幕的说明：规则一条不少，说清画面只用来听懂指代、回答一眼看得到的问题，动手仍然交给后台', () => {
  for (const must of RULE_PHRASES) assert.ok(VOICE_INSTRUCTIONS_WITH_SCREEN.includes(must), `说明里有：${must}`)
  assert.ok(!VOICE_INSTRUCTIONS_WITH_SCREEN.includes('你看不到屏幕'))
  assert.match(VOICE_INSTRUCTIONS_WITH_SCREEN, /你能看到用户屏幕的画面/)
  assert.match(VOICE_INSTRUCTIONS_WITH_SCREEN, /你不能自己操作电脑，动手由后台的同伴完成/)
  assert.match(VOICE_INSTRUCTIONS_WITH_SCREEN, /看不清、或者要操作才知道的，照样交给后台/)
  assert.equal(VOICE_INSTRUCTIONS_WITH_SCREEN.split('\n').filter((l) => /^\d+\. /.test(l)).length, 10)
  assert.equal(instructionsFor({ screen: true }), VOICE_INSTRUCTIONS_WITH_SCREEN)
  assert.equal(instructionsFor(), VOICE_INSTRUCTIONS)
})

test('重连时的说明：原来的说明加一段前情摘要（最近几句、手上正在做的事），写明不要再交一次', () => {
  const text = resumeInstructions({ lines: ['用户：把邮件转给张三', '你：好'], working: '把邮件转给张三' })
  assert.ok(text.startsWith(VOICE_INSTRUCTIONS))
  assert.match(text, /【后台·仅供了解】连接刚才断了一下/)
  assert.match(text, /最近几句：\n用户：把邮件转给张三\n你：好/)
  assert.match(text, /手上正在做的事：把邮件转给张三（已经交出去了，不要再交一次）/)
  assert.match(resumeInstructions({ rotate: true }), /连接换过一次/)
  assert.doesNotMatch(resumeInstructions({}), /手上正在做的事/)
  assert.ok(resumeInstructions({ screen: true }).startsWith(VOICE_INSTRUCTIONS_WITH_SCREEN))
})

// ───────────────────────── 看屏幕 ─────────────────────────

test('看屏幕：video 选项的缺省值，档案的 session.video 里的正数逐项覆盖；只有 vision 为 screen 的档案能看', () => {
  assert.deepEqual({ ...VIDEO_DEFAULTS }, { fps: 5, maxLongSide: 960, bitrateKbps: 1200, keyframeIntervalMs: 2000, sampleLongSide: 960, sampleIntervalMs: 1000 })
  assert.deepEqual(videoOptions(null), { ...VIDEO_DEFAULTS })
  assert.deepEqual(videoOptions({ session: { video: { fps: 2, maxLongSide: 0, bitrateKbps: 'x', extra: 1 } } }), { ...VIDEO_DEFAULTS, fps: 2 })
  assert.equal(profileSeesScreen({ capabilities: { vision: 'screen' } }), true)
  assert.equal(profileSeesScreen({ capabilities: { vision: 'none' } }), false)
  assert.equal(profileSeesScreen({ capabilities: {} }), false)
  assert.equal(sameIds(['1', '2'], [2, 1]), true)
  assert.equal(sameIds(['1'], ['1', '2']), false)
})

// ───────────────────────── 其他 ─────────────────────────

test('限速：任意一秒里最多放行 max 次', () => {
  let now = 0
  const limiter = createRateLimiter({ max: 3, windowMs: 1000, now: () => now })
  assert.deepEqual([limiter.take(), limiter.take(), limiter.take(), limiter.take()], [true, true, true, false])
  now = 999
  assert.equal(limiter.take(), false)
  now = 1000
  assert.equal(limiter.take(), true)
})

test('结束的错误：麦克风、密钥、连接的说法固定，不带厂商的原文', () => {
  assert.deepEqual(micError({ mic: 'denied' }), { code: 'mic_denied', message: VOICE_END_ERRORS.mic_denied })
  assert.deepEqual(micError({ mic: 'unavailable' }).code, 'mic_unavailable')
  assert.deepEqual(micError(null).code, 'mic_unavailable')
  assert.equal(connectError({ code: 'VOICE_AUTH', message: 'HTTP 401 sk-xxx' }).code, 'bad_key')
  assert.equal(connectError({ code: 'VOICE_CONFIG', reason: 'no_key' }).code, 'no_key')
  assert.equal(connectError({ code: 'VOICE_CONFIG', reason: 'provider' }).code, 'connect')
  assert.equal(connectError(new Error('x')).code, 'connect')
  assert.ok(!JSON.stringify(connectError({ code: 'VOICE_AUTH', message: 'HTTP 401 sk-xxx' })).includes('sk-'))
  assert.deepEqual(endError('dropped'), { code: 'dropped', message: '语音连接已断开' })
  for (const [code, message] of Object.entries(VOICE_END_ERRORS)) {
    assert.ok(!/AI|代理|任务|执行/.test(message), `${code} 的说法里不出现 AI、代理、任务、执行`)
  }
  assert.equal(describeError({ code: 'VOICE_CONNECT', message: 'x'.repeat(500) }).length, 300)
})

test('接不上是为什么：照状态码和那边的话分，档案里写着的先认，说不清的是 connect', () => {
  const told = (more, own) => connectError(Object.assign(new Error(more.message ?? 'x'), { code: 'VOICE_CONNECT', ...more }), own).code
  const cases = [
    [{ code: 'VOICE_AUTH', status: 401 }, 'bad_key'],
    [{ code: 'VOICE_AUTH', status: 403 }, 'no_access'],
    [{ code: 'VOICE_AUTH', status: 403, message: 'unsupported_country_region_territory' }, 'region'],
    [{ code: 'VOICE_AUTH', status: 403, message: 'API key not valid. Please pass a valid API key.' }, 'bad_key'],
    [{ status: 402 }, 'no_money'],
    [{ status: 429, message: '被限流或额度用完（握手返回 HTTP 429）：You exceeded your current quota, insufficient_quota' }, 'no_money'],
    [{ status: 404 }, 'no_model'],
    [{ code: 'VOICE_CONFIG', reason: 'model', message: 'The model `x` does not exist or you do not have access to it.' }, 'no_model'],
    [{ status: 429 }, 'busy'],
    [{ status: 503 }, 'down'],
    [{ cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }) }, 'offline'],
    [{ cause: Object.assign(new Error('x'), { code: 'ERR_PROXY_TUNNEL' }) }, 'offline'],
    [{ cause: Object.assign(new Error('x'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }) }, 'certificate'],
    [{ status: 400 }, 'connect'],
    [{ code: 'VOICE_PROTOCOL', message: '应答不合规' }, 'connect'],
  ]
  for (const [err, code] of cases) assert.equal(told(err), code, JSON.stringify(err))
  assert.equal(told({ code: 'VOICE_AUTH', status: 403 }, { 403: 'bad_key' }), 'bad_key')
  assert.equal(told({ codes: ['45000010'] }, { 45000010: 'no_money' }), 'no_money')
  for (const [err] of cases) assert.equal(connectError(err).message, VOICE_END_ERRORS[connectError(err).code])
})

test('本机识别用不了：没装模型的、这台电脑用不了的分开说；声音组件报的每一种都分得出，它的原话不给用户看', async () => {
  const sources = await Promise.all(['SpeechRecognizer.swift', 'Runtime.swift'].map((f) => readFile(new URL(`../../audio/Sources/HammockAudio/${f}`, import.meta.url), 'utf8')))
  const reasons = [...sources.join('').matchAll(/EarUnavailable\("(.+?)"\)/g)].map(([, reason]) => reason)
  assert.equal(reasons.length, 5)
  assert.deepEqual(reasons.map((r) => [r, earError(r).code]).filter(([, code]) => code === 'ear_missing').map(([r]) => r), ['系统里没有装 \\(name) 的听写模型（不会自动下载）'])
  for (const reason of reasons) assert.match(earError(reason).code, /^ear_(?:missing|unsupported)$/, reason)
  for (const reason of reasons) assert.match(earError(reason).message, /^(?:未安装语音组件|本机识别不可用)$/, reason)
  assert.equal(earError('识别的结果流自己结束了').code, 'audio')
  assert.equal(earError('').code, 'audio')
})

test('切换到本机识别时那句字幕：名字从档案来，英文名和汉字之间空一格', async () => {
  const moss = await loadVoiceProfile('moss-ear')
  assert.deepEqual(['no_key', 'auth', 'billing', 'unreachable', 'slow'].map((why) => troubleText(why, moss)), [
    '缺少 MOSS 密钥，已切换到本机识别', 'MOSS 密钥无效，已切换到本机识别', 'MOSS 额度已用尽，已切换到本机识别', '无法连接 MOSS，已切换到本机识别', 'MOSS 响应超时，已切换到本机识别',
  ])
  assert.equal(earBackText(moss), '已切换回 MOSS')
  assert.equal(troubleText('没见过的', moss), '无法连接 MOSS，已切换到本机识别')
  const cjk = { provider: 'siliconflow', session: { name: '硅基流动' } }
  assert.deepEqual([troubleText('auth', cjk), troubleText('billing', cjk), earBackText(cjk)], ['硅基流动密钥无效，已切换到本机识别', '硅基流动额度已用尽，已切换到本机识别', '已切换回硅基流动'])
  assert.equal(troubleText('no_base', { provider: 'dashscope', session: { name: '阿里云百炼' } }), '阿里云百炼缺少业务空间 ID，已切换到本机识别')
  const live = { provider: 'gemini', label: 'Gemini Live', session: {} }
  assert.deepEqual(['connect', 'offline', 'bad_key', 'no_money', 'no_model', 'dropped'].map((code) => troubleText(code, live)), [
    '无法连接 Gemini Live，已切换到本机识别', '无法连接 Gemini Live，已切换到本机识别', 'Gemini Live 密钥无效，已切换到本机识别',
    'Gemini Live 额度已用尽，已切换到本机识别', 'Gemini Live 模型不可用，已切换到本机识别', 'Gemini Live 连接已断开，已切换到本机识别',
  ])
})

test('外壳消息的增补：端口认 voice、voice_level、voice_text、voice_intent，收 voice（含 screen_on/off、quiet_on/off）', () => {
  for (const type of ['voice', 'voice_level', 'voice_text', 'voice_intent']) assert.ok(TO_SHELL_TYPES.includes(type), type)
  assert.ok(FROM_SHELL_TYPES.includes('voice'))
  assert.deepEqual([...VOICE_ACTIONS], ['start', 'stop', 'mute', 'unmute', 'screen_on', 'screen_off', 'quiet_on', 'quiet_off'])
  for (const action of VOICE_ACTIONS) assert.deepEqual(normalizeShellMessage({ type: 'voice', action, extra: 1 }), { type: 'voice', action })
  assert.throws(() => normalizeShellMessage({ type: 'voice', action: 'interrupt' }), /voice 的 action/)
  assert.deepEqual(normalizeShellMessage({ type: 'stop', source: 'voice' }), { type: 'stop', source: 'voice' })
})
