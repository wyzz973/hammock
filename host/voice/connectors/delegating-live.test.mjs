/**
 * delegating-live 连接器：文字工具、委托文字的拼法，以及千问方言（Qwen-Audio-Live 的 Client 模式）对着假服务器的全过程。
 * GPT-Live 方言见 delegating-live-gpt.test.mjs。全部离线：假服务器只监听 127.0.0.1 的临时端口；
 * 连接器的计时（一句话说完、打断的判断）用假时钟推进，结果是确定的。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  connect, fitToTokens, estimateTokens, endsSentence, isBackchannel, buildRequestFromLog, pickDialect, DEFAULT_TIMING,
} from './delegating-live.mjs'
import { qwenDialect } from './delegating-live/qwen.mjs'
import { startFakeQwenLive, tonePcm } from './testing/fake-qwen-live.mjs'
import { loadVoiceProfile, createVoiceSession } from '../index.mjs'

const KEY = 'sk-fake-qwen-0123456789'
const T = DEFAULT_TIMING

/** 假时钟：setTimeout 只在 advance() 时按时间先后触发。 */
class FakeClock {
  #t = 1_000_000
  #seq = 0
  #timers = new Map()
  now() { return this.#t }
  setTimeout(fn, ms) {
    const id = ++this.#seq
    this.#timers.set(id, { at: this.#t + Math.max(0, ms), fn })
    return id
  }
  clearTimeout(id) { this.#timers.delete(id) }
  advance(ms) {
    const end = this.#t + ms
    for (;;) {
      let next = null
      for (const [id, t] of this.#timers) if (t.at <= end && (!next || t.at < next[1].at || (t.at === next[1].at && id < next[0]))) next = [id, t]
      if (!next) break
      this.#timers.delete(next[0])
      this.#t = next[1].at
      next[1].fn()
    }
    this.#t = end
  }
}

const EVENT_TYPES = ['user_speech', 'user_text', 'user_turn', 'agent_speech', 'agent_audio', 'agent_text', 'interrupted', 'delegate', 'stop', 'end', 'usage', 'error', 'close']

/** 记下 VoiceSession 发出的全部事件。waitFor 等第一条满足条件的（早到的也算）。 */
function record(session) {
  const events = []
  const waiters = []
  for (const type of EVENT_TYPES) {
    session.on(type, (payload) => {
      const ev = { type, ...payload }
      events.push(ev)
      for (const w of [...waiters]) {
        if (w.pred(ev)) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.timer); w.resolve(ev) }
      }
    })
  }
  const match = (p) => (typeof p === 'string' ? (e) => e.type === p : p)
  return {
    events,
    of: (type) => events.filter((e) => e.type === type),
    seq: (types = EVENT_TYPES.filter((t) => t !== 'agent_audio' && t !== 'usage')) => events.filter((e) => types.includes(e.type)).map((e) => (e.phase ? `${e.type}:${e.phase}` : e.type)),
    waitFor(pred, { timeoutMs = 2000 } = {}) {
      const p = match(pred)
      const hit = events.find(p)
      if (hit) return Promise.resolve(hit)
      return new Promise((resolve, reject) => {
        const w = { pred: p, resolve, timer: setTimeout(() => reject(new Error('等了太久没等到事件')), timeoutMs) }
        waiters.push(w)
      })
    },
  }
}

/** 等到条件成立（轮询，每 5 毫秒一次）。 */
async function until(fn, { timeoutMs = 2000, what = '条件' } = {}) {
  const start = Date.now()
  for (;;) {
    if (fn()) return
    if (Date.now() - start > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒，${what}还不成立`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

async function setup({ fakeOpts = {}, instructions = '你是电脑的语音助手。', clock = new FakeClock(), connectOpts = {} } = {}) {
  const fake = await startFakeQwenLive({ apiKey: KEY, ...fakeOpts })
  const profile = await loadVoiceProfile('qwen-audio-live')
  const session = await connect({
    profile, credentials: { apiKey: KEY, baseUrl: 'https://ws-test.cn-beijing.maas.aliyuncs.com', secrets: [KEY] },
    instructions, url: fake.liveUrl, clock, ...connectOpts,
  })
  const rec = record(session)
  const s = await fake.nextSession()
  return { fake, session, rec, s, clock, profile }
}

// ───────────────────────── 文字工具 ─────────────────────────

test('fitToTokens：不超就原样；超了截在句子边界，是原文的前缀', () => {
  assert.deepEqual(fitToTokens('  好的。  ', 500), { text: '好的。', truncated: false })
  const text = '已经打开了日历。' + '明天上午九点开会。'.repeat(80)
  const r = fitToTokens(text, 500)
  assert.equal(r.truncated, true)
  assert.ok(estimateTokens(r.text) <= 450)
  assert.ok(text.startsWith(r.text), '只截不改')
  assert.ok(r.text.endsWith('。'), '截在句号后面')
  // 一个很长、中间没有句号的句子：退到逗号
  const comma = '第一句。' + '然后点开设置，'.repeat(100)
  const r2 = fitToTokens(comma, 500)
  assert.ok(r2.text.endsWith('，') && r2.text.length > 300)
  // 英文：句号后面是空白才算句末，3.5 里的点不算
  const en = `Version 3.5 is out. ${'This sentence is long enough to matter here. '.repeat(60)}`
  const r3 = fitToTokens(en, 500)
  assert.ok(r3.text.endsWith('.') && en.startsWith(r3.text) && estimateTokens(r3.text) <= 450)
})

test('endsSentence / isBackchannel', () => {
  assert.equal(endsSentence('好的。'), true)
  assert.equal(endsSentence('Would you like that?"'), true)
  assert.equal(endsSentence('我帮你查一下，'), false)
  assert.equal(endsSentence('明天上午'), false)
  for (const t of ['嗯', '嗯嗯。', '对对对', '好的好的', 'mm-hmm', 'Uh huh.', 'yeah', '']) assert.equal(isBackchannel(t), true, t)
  for (const t of ['停', '等一下', '不是这个', '帮我打开日历', 'wait', 'no stop']) assert.equal(isBackchannel(t), false, t)
})

test('buildRequestFromLog：只取委托之前、没用过的片段，隔得远的两段加分隔', () => {
  const log = [
    { seq: 1, text: '帮我打开', startMs: 1000, endMs: 1500 },
    { seq: 2, text: '日历', startMs: 1500, endMs: 1900 },
    { seq: 3, text: '看看明天', startMs: 5000, endMs: 5500 },
    { seq: 4, text: '有什么安排', startMs: 5500, endMs: 6200 },
    { seq: 5, text: '谢谢', startMs: 9000, endMs: 9300 },
  ]
  assert.deepEqual(buildRequestFromLog(log, { offsetMs: 6400 }), { text: '帮我打开日历，看看明天有什么安排', lastSeq: 4 })
  assert.deepEqual(buildRequestFromLog(log, { offsetMs: 6400, afterSeq: 2 }), { text: '看看明天有什么安排', lastSeq: 4 })
  assert.equal(buildRequestFromLog(log, { offsetMs: 6400, windowMs: 2000 }).text, '看看明天有什么安排', '只看委托前 windowMs 内的话')
  const en = [{ seq: 1, text: 'Open', startMs: 0, endMs: 300 }, { seq: 2, text: ' Safari', startMs: 300, endMs: 700 }, { seq: 3, text: 'and search weather', startMs: 3000, endMs: 4000 }]
  assert.equal(buildRequestFromLog(en, { offsetMs: 4100 }).text, 'Open Safari and search weather')
})

test('方言选择与千问的地址：业务空间域名换成 wss 接上路径；通用域名直接报配置错误', async () => {
  const profile = await loadVoiceProfile('qwen-audio-live')
  assert.equal(pickDialect(profile).name, 'qwen')
  for (const session of [{ dialect: 'toString' }, {}, undefined]) {
    assert.throws(() => pickDialect({ ...profile, session }), (e) => e.code === 'VOICE_CONFIG' && e.message.includes(`session.dialect 不对：${session?.dialect}`), '没写的不照厂商和型号猜')
  }
  const { url } = qwenDialect.dial({ profile, credentials: { baseUrl: 'https://ws-abc123.cn-beijing.maas.aliyuncs.com' } })
  assert.equal(url, 'wss://ws-abc123.cn-beijing.maas.aliyuncs.com/api-ws/v1/live?model=qwen-audio-3.1-live')
  assert.throws(() => qwenDialect.dial({ profile, credentials: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' } }),
    (e) => e.code === 'VOICE_CONFIG' && /业务空间/.test(e.message))
  await assert.rejects(connect({ profile: { ...profile, audio: { inputRate: 24000, outputRate: 24000 } }, credentials: { apiKey: KEY }, url: 'ws://127.0.0.1:1' }),
    (e) => e.code === 'VOICE_CONFIG' && /16000/.test(e.message))
})

// ───────────────────────── 千问：连接 ─────────────────────────

test('千问：握手带密钥和 model，第一条是 session.update（说明原样、双工、Client 委托、停和结束对话两个函数），等 session.updated 才返回', async () => {
  const instructions = '你是电脑的语音助手。用户要在电脑上做事时交给后端。\n不要编造结果。'
  const { fake, session, s } = await setup({ instructions })
  try {
    const hs = fake.handshakes[0]
    assert.equal(hs.path, '/api-ws/v1/live')
    assert.equal(hs.query.model, 'qwen-audio-3.1-live')
    assert.equal(hs.headers.authorization, `Bearer ${KEY}`)
    const first = s.received[0]
    assert.equal(first.type, 'session.update')
    assert.ok(first.event_id && first.event_id.length <= 128)
    const { tools, ...rest } = first.session
    assert.deepEqual(tools.map((t) => [t.type, t.name]), [['function', 'stop'], ['function', 'end_conversation']], '交事情走它自带的委托，不另声明')
    assert.deepEqual(rest, {
      model: 'qwen-audio-4.0-realtime-preview',
      modalities: ['text', 'audio'],
      turn_detection: { type: 'duplex' },
      input_audio_format: 'pcm',
      output_audio_format: 'pcm',
      delegation: { type: 'client' },
      instructions,
      voice: 'zhixia',
    })
    assert.deepEqual(session.audio, { inputRate: 16000, outputRate: 24000 })
    assert.equal(session.profile.id, 'qwen-audio-live')
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：密钥错 → VOICE_AUTH，报错里没有密钥；会话配置被拒 → VOICE_PROTOCOL', async () => {
  const fake = await startFakeQwenLive({ apiKey: 'sk-the-right-key-000000' })
  const profile = await loadVoiceProfile('qwen-audio-live')
  try {
    await assert.rejects(connect({ profile, credentials: { apiKey: KEY, secrets: [KEY] }, url: fake.liveUrl }),
      (e) => e.code === 'VOICE_AUTH' && !e.message.includes(KEY))
  } finally {
    await fake.close()
  }
  const fake2 = await startFakeQwenLive({ apiKey: KEY })
  try {
    await assert.rejects(connect({ profile: { ...profile, session: { ...profile.session, voice: 'nobody' } }, credentials: { apiKey: KEY }, url: fake2.liveUrl }),
      (e) => e.code === 'VOICE_PROTOCOL' && /invalid_session_configuration/.test(e.message))
  } finally {
    await fake2.close()
  }
})

test('千问：经 createVoiceSession（按协议族名字懒加载）也能连上', async () => {
  const fake = await startFakeQwenLive({ apiKey: KEY })
  try {
    const session = await createVoiceSession('qwen-audio-live', { instructions: 'hi', credentials: { apiKey: KEY, baseUrl: 'https://x.cn-beijing.maas.aliyuncs.com' }, url: fake.liveUrl })
    const s = await fake.nextSession()
    assert.equal(s.config.instructions, 'hi')
    await session.close()
  } finally {
    await fake.close()
  }
})

// ───────────────────────── 千问：听和说 ─────────────────────────

test('千问：麦克风帧原样上送；收到的音频变成转写 → user_speech、累计的 user_text，停顿后定稿', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.transcribeIncoming(['帮我打开', '日历'], { everyMs: 200 })
    for (let i = 0; i < 20; i++) session.appendAudio(tonePcm(20, 16000))
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '帮我打开日历')
    const audio = s.received.filter((m) => m.type === 'session.input_audio.append')
    assert.equal(audio.length, 20)
    assert.equal(Buffer.from(audio[0].audio, 'base64').length, 640, '20 毫秒 16 kHz 是 640 字节')
    assert.equal(Math.round(s.audioMs), 400)
    clock.advance(T.userHangoverMs)
    assert.deepEqual(rec.seq(['user_speech', 'user_text']), ['user_speech:start', 'user_text', 'user_text', 'user_speech:stop', 'user_text'])
    const texts = rec.of('user_text')
    assert.deepEqual(texts.map((e) => [e.text, e.final]), [['帮我打开', false], ['帮我打开日历', false], ['帮我打开日历', true]])
    assert.ok(texts.every((e) => e.itemId === texts[0].itemId && e.turnId === texts[0].itemId), 'turnId 就是这一句的 itemId')
    assert.equal(rec.of('user_speech')[0].derived, true)
    // 它一直没回应：等 turnReactionMs 之后报“不是对它说的”
    assert.equal(rec.of('user_turn').length, 0)
    clock.advance(T.turnReactionMs)
    assert.deepEqual(rec.of('user_turn').map((e) => [e.turnId, e.text, e.addressed]), [[texts[0].itemId, '帮我打开日历', false]])
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：它的声音和文字 → agent_speech、agent_audio（24 kHz）、累计的 agent_text；一句话之外的静音不往上送', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.agentAudio({ startMs: 0, ms: 200, voiced: false }) // 还没开口的静音
    s.agentSays('今天北京晴，最高十五度。', { startMs: 200, ms: 1000, pieces: 2 })
    s.agentAudio({ startMs: 1200, ms: 100, voiced: false }) // 一句话里的停顿：照样送
    await rec.waitFor((e) => e.type === 'agent_text' && e.text === '今天北京晴，最高十五度。')
    await until(() => rec.of('agent_audio').length === 3, { what: '三段声音' })
    const audio = rec.of('agent_audio')
    assert.equal(audio[0].pcm.length, 500 * 24 * 2, '500 毫秒 24 kHz')
    // 1 秒的声音一口气到了：要等它（按收到就放）放完、再过 agentHangoverMs 才算停
    clock.advance(1000)
    assert.equal(rec.of('agent_speech').length, 1, '还在放就不算停')
    clock.advance(T.agentHangoverMs)
    clock.advance(T.agentTextGraceMs)
    assert.deepEqual(rec.seq(['agent_speech', 'agent_text', 'interrupted']), ['agent_speech:start', 'agent_text', 'agent_text', 'agent_speech:stop', 'agent_text'])
    const final = rec.of('agent_text').at(-1)
    assert.equal(final.final, true)
    assert.equal(final.text, '今天北京晴，最高十五度。')
    const ids = new Set([...rec.of('agent_speech'), ...rec.of('agent_text'), ...audio].map((e) => e.itemId))
    assert.equal(ids.size, 1, '同一句话同一个 itemId')
  } finally {
    await session.close()
    await fake.close()
  }
})

// ───────────────────────── 千问：委托与回灌 ─────────────────────────

test('千问：委托 → delegate（摘要作 request，mode act）；accepted 什么都不发；say 走旁白、原文不改，它照着说；note 走静默', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.delegate({ id: 'del_1', summary: '打开日历，查看明天下午的安排', offsetMs: 1200 })
    const d = await rec.waitFor('delegate')
    assert.deepEqual({ id: d.id, request: d.request, mode: d.mode }, { id: 'del_1', request: '打开日历，查看明天下午的安排', mode: 'act' })
    const before = s.received.length
    session.resolve('del_1', { status: 'accepted' })
    session.note({ text: '已经打开日历' })
    session.say({ text: '明天下午三点有一个会。' })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text === '明天下午三点有一个会。')
    const sent = s.received.slice(before)
    assert.deepEqual(sent.map((m) => m.type), ['session.thinking.append', 'session.commentary.append'], 'accepted 不发任何东西')
    assert.equal(sent[0].delegation_id, 'del_1')
    assert.equal(sent[0].content, '已经打开日历')
    assert.equal(sent[1].delegation_id, 'del_1')
    assert.equal(sent[1].content, '明天下午三点有一个会。')
    assert.equal(s.errors.length, 0)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：没有委托时 say 不带 delegation_id，note 写成一条普通消息；超长的 say 截在句子边界', async () => {
  const { fake, session, s } = await setup({ fakeOpts: { autoSpeak: false } })
  try {
    session.note({ text: '第一步：打开浏览器' })
    session.say({ text: '浏览器打开了。' })
    const long = '我在设置里找到了三个相关的选项。' + '第一个是显示器的分辨率，现在是默认值。'.repeat(60) + '要改哪一个？'
    session.say({ text: long })
    await until(() => s.appends.length === 2, { what: '两条旁白' })
    assert.equal(s.received.filter((m) => m.type === 'session.thinking.append').length, 0, '静默通道必须带委托编号，这时用不了')
    assert.deepEqual(s.items, [{ type: 'message', role: 'system', content: [{ type: 'input_text', text: '第一步：打开浏览器' }] }])
    assert.deepEqual(s.appends[0], { kind: 'commentary', delegationId: null, content: '浏览器打开了。', eventId: s.appends[0].eventId })
    const cut = s.appends[1].content
    assert.ok(long.startsWith(cut) && cut.endsWith('。'))
    assert.ok(estimateTokens(cut) <= 450 && cut.length < long.length)
    assert.equal(s.errors.length, 0)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：rejected 带文字 → 旁白说出来；不带文字 → 静默通道告诉它；同一任务的补充发成新的 delegate', async () => {
  const { fake, session, rec, s } = await setup({ fakeOpts: { autoSpeak: false } })
  try {
    s.delegate({ id: 'del_a', summary: '删除桌面上的截图' })
    s.delegate({ id: 'del_b', summary: '清空废纸篓' })
    await until(() => rec.of('delegate').length === 2, { what: '两个委托' })
    session.resolve('del_a', { status: 'rejected', text: '需要你在屏幕上点按钮确认' })
    session.resolve('del_b', { status: 'rejected' })
    session.resolve('del_b', { status: 'accepted' }) // 第二次回应被忽略
    await until(() => s.appends.length === 2, { what: '两条回灌' })
    assert.deepEqual(s.appends.map((a) => [a.kind, a.delegationId, a.content]), [
      ['commentary', 'del_a', '需要你在屏幕上点按钮确认'],
      ['thinking', 'del_b', 'rejected'],
    ])
    // 补充：同一个 delegation_id，带 supplements
    s.delegate({ id: 'del_c', summary: '打开天气' })
    await until(() => rec.of('delegate').length === 3, { what: '第三个委托' })
    s.delegate({ id: 'del_c', supplements: [{ summary: '要看上海的', context: { summary: '要看上海的' } }] })
    const sup = await rec.waitFor((e) => e.type === 'delegate' && e.supplementOf === 'del_c')
    assert.deepEqual({ id: sup.id, request: sup.request, mode: sup.mode }, { id: 'del_c#1', request: '要看上海的', mode: 'act' })
    session.say({ text: '上海今天多云。' })
    await until(() => s.appends.length === 3, { what: '补充的回灌' })
    assert.equal(s.appends[2].delegationId, 'del_c', '补充的回灌仍用原来的 delegation_id')
    // 重复的委托事件（没有新的补充）不再发
    s.delegate({ id: 'del_c', supplements: [{ summary: '要看上海的' }] })
    s.usage(3)
    await rec.waitFor('usage')
    assert.equal(rec.of('delegate').length, 4)
  } finally {
    await session.close()
    await fake.close()
  }
})

// ───────────────────────── 千问：打断 ─────────────────────────

// 下面几个用例按实时节奏演：服务器每发一段，假时钟就往前走这一段的长度（“放完”），再发下一段。

test('千问打断：它说到一半，用户压着它说“等一下”、它收声 → interrupted（带那一句的 itemId），在 agent_speech stop 之前', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.agentAudio({ startMs: 1000, ms: 500 })
    s.agentText('我帮你查一下明天的天气，', { startMs: 1000, endMs: 1500 })
    await rec.waitFor('agent_text')
    clock.advance(500)
    s.agentAudio({ startMs: 1500, ms: 500 })
    s.agentText('北京明天', { startMs: 1500, endMs: 2000 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text.endsWith('北京明天'))
    clock.advance(200) // 第二段放到 1700
    s.userSays('等一下', { startMs: 1700, ms: 400, pieces: 1 }) // 它还在说（到 2000），用户 1700 开口
    await rec.waitFor('user_text')
    assert.equal(rec.of('interrupted').length, 0, '第二段还没放完时不判')
    clock.advance(300 + T.bargeInHangoverMs) // 它收声了：没有第三段
    const intr = await rec.waitFor('interrupted')
    const itemId = rec.of('agent_speech')[0].itemId
    assert.equal(intr.itemId, itemId)
    assert.equal(intr.derived, true)
    assert.deepEqual(rec.seq(['agent_speech', 'interrupted']), ['agent_speech:start', 'interrupted', 'agent_speech:stop'])
    clock.advance(T.agentTextGraceMs)
    const final = rec.of('agent_text').at(-1)
    assert.deepEqual([final.text, final.final, final.itemId], ['我帮你查一下明天的天气，北京明天', true, itemId])
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：用户只是附和一声、它接着说完 → 不发 interrupted，也不把一句话切成两句；附和的 user_turn 为 false', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.agentAudio({ startMs: 1000, ms: 600 })
    s.agentText('今天北京天气晴，', { startMs: 1000, endMs: 1600 })
    await rec.waitFor('agent_text')
    clock.advance(300)
    s.userSays('嗯', { startMs: 1300, ms: 200, pieces: 1 })
    await rec.waitFor('user_text')
    clock.advance(300) // 附和期间它一直在说
    s.agentAudio({ startMs: 1600, ms: 800 })
    s.agentText('最高气温十五度。', { startMs: 1600, endMs: 2400 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text.endsWith('十五度。'))
    clock.advance(800 + T.agentHangoverMs + T.agentTextGraceMs + T.userHangoverMs)
    assert.equal(rec.of('interrupted').length, 0)
    assert.deepEqual(rec.seq(['agent_speech']), ['agent_speech:start', 'agent_speech:stop'])
    assert.deepEqual(rec.of('user_turn').map((e) => [e.text, e.addressed]), [['嗯', false]])
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：它说完一句（问号结尾）、用户紧接着说 → 不发 interrupted；用户插的话早就说完了、它才停在逗号上 → 也不发', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.agentSays('要我帮你订吗？', { startMs: 1000, ms: 1000, pieces: 2 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text === '要我帮你订吗？')
    clock.advance(900) // 放到 1900
    s.userSays('要的，订明天的', { startMs: 1900, ms: 800, pieces: 2 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '要的，订明天的')
    clock.advance(100 + T.bargeInHangoverMs + T.agentTextGraceMs)
    assert.equal(rec.of('agent_speech').at(-1).phase, 'stop')
    assert.equal(rec.of('interrupted').length, 0)
    clock.advance(T.userHangoverMs + T.turnReactionMs)
    // 第二句：用户插了一句实质的话，但它停下的时候用户早就说完了
    s.agentAudio({ startMs: 4000, ms: 1500 })
    s.agentText('好的，我先打开订票的网站，', { startMs: 4000, endMs: 5500 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text.startsWith('好的，我先'))
    clock.advance(200)
    s.userSays('用携程', { startMs: 4200, ms: 300, pieces: 1 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '用携程')
    clock.advance(T.userHangoverMs) // 用户这一句结束，它还在放
    s.agentAudio({ startMs: 5500, ms: 300 })
    await until(() => rec.of('agent_audio').length >= 4, { what: '后面的声音' })
    clock.advance(700 + T.agentHangoverMs + T.agentTextGraceMs)
    assert.equal(rec.of('agent_speech').at(-1).phase, 'stop')
    assert.equal(rec.of('interrupted').length, 0)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问 user_turn 与 turnId：它在这一句之后开始实质的回应 → addressed true（不等停顿超时）；委托按时间轴带上引出它的那一句', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.userSays('帮我打开日历', { startMs: 1000, ms: 800, pieces: 2 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '帮我打开日历')
    clock.advance(300)
    s.agentSays('好的，我来打开日历。', { startMs: 2100, ms: 1000, pieces: 2 }) // 用户的转写停了之后它才开口
    const turn = await rec.waitFor('user_turn')
    const turnId = rec.of('user_text')[0].turnId
    assert.deepEqual({ turnId: turn.turnId, text: turn.text, addressed: turn.addressed }, { turnId, text: '帮我打开日历', addressed: true })
    assert.deepEqual(rec.seq(['user_speech', 'user_turn']), ['user_speech:start', 'user_speech:stop', 'user_turn'], '它开口了，这一句就到此为止')
    s.delegate({ id: 'del_t', summary: '打开日历', offsetMs: 2300 })
    const d = await rec.waitFor('delegate')
    assert.equal(d.turnId, turnId)
    // 委托先到、这一句还没说完：说完时直接报 addressed true
    clock.advance(3000)
    s.userSays('再把音量调小一点', { startMs: 9000, ms: 900, pieces: 2 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '再把音量调小一点')
    s.delegate({ id: 'del_v', summary: '把音量调小', offsetMs: 9950 })
    const d2 = await rec.waitFor((e) => e.type === 'delegate' && e.id === 'del_v')
    const turn2 = rec.of('user_text').at(-1).turnId
    assert.equal(d2.turnId, turn2)
    clock.advance(T.userHangoverMs)
    const t2 = await rec.waitFor((e) => e.type === 'user_turn' && e.turnId === turn2)
    assert.equal(t2.addressed, true)
    // 委托前有两句实质的话、对不准：不填 turnId
    clock.advance(5000)
    s.userSays('打开微信', { startMs: 20000, ms: 600, pieces: 1 })
    clock.advance(T.userHangoverMs)
    s.userSays('算了先打开备忘录', { startMs: 22000, ms: 800, pieces: 1 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '算了先打开备忘录')
    s.delegate({ id: 'del_w', summary: '打开备忘录', offsetMs: 23000 })
    const d3 = await rec.waitFor((e) => e.type === 'delegate' && e.id === 'del_w')
    assert.equal('turnId' in d3, false)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：声音时间轴倒回（新片段从已经发过的声音中间开始）→ 立刻给前一句发 interrupted', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.agentAudio({ startMs: 1000, ms: 2000 }) // 一口气发到 3000
    s.agentText('我先说一大段话，', { startMs: 1000, endMs: 3000 })
    await rec.waitFor('agent_text')
    const first = rec.of('agent_speech')[0].itemId
    s.agentAudio({ startMs: 2000, ms: 300 }) // 从 2000 重新开始：之前 2000 以后的作废
    const intr = await rec.waitFor('interrupted')
    assert.equal(intr.itemId, first)
    await until(() => rec.of('agent_speech').length === 3, { what: '新的一句' })
    assert.deepEqual(rec.seq(['agent_speech', 'interrupted']), ['agent_speech:start', 'interrupted', 'agent_speech:stop', 'agent_speech:start'])
    assert.notEqual(rec.of('agent_speech')[2].itemId, first)
  } finally {
    await session.close()
    await fake.close()
  }
})

// ───────────────────────── 千问：静音、错误、结束 ─────────────────────────

test('千问：静音发 mute / unmute，静音期间不上送音频；interrupt() 什么都不发', async () => {
  const { fake, session, s } = await setup()
  try {
    session.setMuted(true)
    session.setMuted(true)
    session.appendAudio(tonePcm(20, 16000))
    session.interrupt({ playedMs: 300 })
    session.setMuted(false)
    session.appendAudio(tonePcm(20, 16000))
    await s.conn.waitJson('session.input_audio.append')
    assert.deepEqual(s.received.slice(1).map((m) => m.type), ['session.input_audio.mute', 'session.input_audio.unmute', 'session.input_audio.append'])
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：它调了停、结束对话 → stop、end，马上回收到了；装在哪个事件里都认，同一次调用只算一次', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    const wraps = [(item) => ({ type: 'session.item.created', item }), (item) => ({ type: 'response.event', event: { type: 'response.output_item.done', item } }), (item) => ({ ...item, type: 'session.function_call.done' })]
    for (const [i, wrap] of wraps.entries()) s.call({ name: 'stop', callId: `call_${i}`, wrap })
    for (const wrap of wraps) s.call({ name: 'end_conversation', callId: 'call_end', wrap })
    await rec.waitFor('end')
    s.call({ name: 'fly', callId: 'call_odd' })
    const odd = await rec.waitFor('error')
    assert.equal(odd.fatal, false)
    assert.deepEqual(rec.events.filter((e) => ['stop', 'end'].includes(e.type)), [
      { type: 'stop', id: 'call_0' }, { type: 'stop', id: 'call_1' }, { type: 'stop', id: 'call_2' }, { type: 'end', id: 'call_end' },
    ])
    await until(() => s.items.length === 5, { what: '每次调用回一条结果' })
    assert.deepEqual(s.items.map((it) => [it.type, it.call_id, JSON.parse(it.output).status]), [
      ['function_call_output', 'call_0', 'accepted'], ['function_call_output', 'call_1', 'accepted'], ['function_call_output', 'call_2', 'accepted'],
      ['function_call_output', 'call_end', 'accepted'], ['function_call_output', 'call_odd', 'rejected'],
    ])
    assert.deepEqual(s.errors, [])
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：服务器不收函数声明 → 不带函数再配一次，照样接得上', async () => {
  const { fake, session, s } = await setup({ fakeOpts: { rejectTools: true } })
  try {
    assert.deepEqual(s.received.map((m) => [m.type, 'tools' in m.session]), [['session.update', true], ['session.update', false]])
    assert.equal(session.profile.id, 'qwen-audio-live')
  } finally {
    await session.close()
    await fake.close()
  }
})

test('千问：会话中的错误事件 → error（不致命，带厂商的 code）', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.sendError({ type: 'server_error', code: 'internal_error', message: `boom ${KEY}` })
    const e = await rec.waitFor('error')
    assert.equal(e.fatal, false)
    assert.equal(e.code, 'VOICE_CONNECT')
    assert.equal(e.vendorCode, 'internal_error')
    assert.ok(!e.message.includes(KEY), '报错里不带密钥')
  } finally {
    await session.close()
    await fake.close()
  }
})

for (const [reason, mapped] of [['expired', 'limit'], ['remote_hangup', 'remote'], ['content', 'content'], ['connection_lost', 'dropped']]) {
  test(`千问：服务器结束会话（${reason}）→ error（fatal，reason ${mapped}）然后 close`, async () => {
    const { fake, session, rec, s } = await setup()
    try {
      s.agentSays('好的，', { startMs: 0, ms: 400, pieces: 1 })
      await rec.waitFor('agent_text')
      s.closeSession(reason)
      const c = await rec.waitFor('close')
      assert.equal(c.reason, mapped)
      const e = rec.of('error')[0]
      assert.equal(e.fatal, true)
      assert.equal(e.reason, mapped)
      assert.equal(e.vendorReason, reason)
      const seq = rec.seq(['agent_speech', 'error', 'close'])
      assert.deepEqual(seq, ['agent_speech:start', 'error', 'agent_speech:stop', 'close'], '还开着的一句话在 close 之前收尾')
      await session.close() // 已经结束了也可以调
    } finally {
      await fake.close()
    }
  })
}

test('千问：连接意外断开 → error（fatal，dropped）然后 close；close() 走 session.close → session.closed', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.terminate()
    const c = await rec.waitFor('close')
    assert.equal(c.reason, 'dropped')
    assert.equal(rec.of('error')[0].reason, 'dropped')
  } finally {
    await fake.close()
  }
  const second = await setup()
  try {
    await second.session.close('user')
    assert.equal(second.s.received.at(-1).type, 'session.close')
    assert.ok(second.s.received.at(-1).event_id)
    assert.equal(second.s.closedReason, 'close_requested')
    const c = await second.rec.waitFor('close')
    assert.equal(c.reason, 'user')
    assert.equal(second.rec.of('error').length, 0)
    second.session.say({ text: '关了之后不再发' })
  } finally {
    await second.fake.close()
  }
})
