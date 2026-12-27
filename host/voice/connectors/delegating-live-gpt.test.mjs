/**
 * delegating-live 连接器的 GPT-Live 方言（OpenAI Live API 的 client 委托）对着假服务器的全过程。
 * 全部离线：假服务器只监听 127.0.0.1 的临时端口；连接器的计时用假时钟推进。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { connect, estimateTokens, DEFAULT_TIMING } from './delegating-live.mjs'
import { gptLiveDialect } from './delegating-live/gpt-live.mjs'
import { startFakeGptLive, fakeTokens } from './testing/fake-gpt-live.mjs'
import { tonePcm } from './testing/fake-qwen-live.mjs'
import { loadVoiceProfile } from '../index.mjs'

const KEY = 'sk-fake-gpt-live-0123456789'
const T = DEFAULT_TIMING

class FakeClock {
  #t = 5_000_000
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
    seq: (types) => events.filter((e) => types.includes(e.type)).map((e) => (e.phase ? `${e.type}:${e.phase}` : e.type)),
    waitFor(pred, { timeoutMs = 2000 } = {}) {
      const p = match(pred)
      const hit = events.find(p)
      if (hit) return Promise.resolve(hit)
      return new Promise((resolve, reject) => {
        waiters.push({ pred: p, resolve, timer: setTimeout(() => reject(new Error('等了太久没等到事件')), timeoutMs) })
      })
    },
  }
}

/** 服务器发一条 usage 并等它到：消息按顺序处理，之前发的服务器消息此时都已经被连接器处理过了。 */
let syncSeq = 100000
async function sync(s, rec) {
  const n = ++syncSeq
  s.usage(n)
  await rec.waitFor((e) => e.type === 'usage' && e.seconds === n)
}

async function until(fn, { timeoutMs = 2000, what = '条件' } = {}) {
  const start = Date.now()
  for (;;) {
    if (fn()) return
    if (Date.now() - start > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒，${what}还不成立`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

async function setup({ fakeOpts = {}, instructions = 'You are the voice of a desktop assistant.', clock = new FakeClock() } = {}) {
  const fake = await startFakeGptLive({ apiKey: KEY, ...fakeOpts })
  const profile = await loadVoiceProfile('gpt-live')
  const session = await connect({ profile, credentials: { apiKey: KEY, baseUrl: 'https://api.openai.com/v1', secrets: [KEY] }, instructions, url: fake.liveUrl, clock })
  const rec = record(session)
  const s = await fake.nextSession()
  return { fake, session, rec, s, clock, profile }
}

test('GPT-Live 地址：baseUrl 接上 /live/sessions，不加任何查询参数（反代的路径前缀保留）', async () => {
  const profile = await loadVoiceProfile('gpt-live')
  assert.equal(gptLiveDialect.dial({ profile, credentials: { baseUrl: 'https://api.openai.com/v1' } }).url, 'wss://api.openai.com/v1/live/sessions')
  assert.equal(gptLiveDialect.dial({ profile, credentials: { baseUrl: 'https://gw.example.com/openai/v1' } }).url, 'wss://gw.example.com/openai/v1/live/sessions')
  await assert.rejects(connect({ profile: { ...profile, audio: { inputRate: 16000, outputRate: 24000 } }, credentials: { apiKey: KEY }, url: 'ws://127.0.0.1:1' }),
    (e) => e.code === 'VOICE_CONFIG' && /共用/.test(e.message))
})

test('GPT-Live：握手不带查询参数、带密钥；第一条 session.start（model、说明原样、音频格式、音色、client 委托），等 session.started 才返回', async () => {
  const instructions = 'You are the voice of a desktop assistant.\nDelegation policy: delegate anything that needs the computer.'
  const { fake, session, s } = await setup({ instructions })
  try {
    const hs = fake.handshakes[0]
    assert.equal(hs.path, '/v1/live/sessions')
    assert.deepEqual(hs.query, {})
    assert.equal(hs.headers.authorization, `Bearer ${KEY}`)
    const first = s.received[0]
    assert.equal(first.type, 'session.start')
    assert.ok(first.event_id)
    assert.deepEqual(first.session, {
      model: 'gpt-live-1.2',
      audio: { format: { type: 'audio/pcm', rate: 24000 }, output: { voice: 'marin' } },
      delegation: { type: 'client' },
      instructions,
    })
    assert.deepEqual(session.audio, { inputRate: 24000, outputRate: 24000 })
  } finally {
    await session.close()
    await fake.close()
  }
})

test('GPT-Live：密钥错 → VOICE_AUTH（不带密钥）；session.start 被拒 → VOICE_PROTOCOL', async () => {
  const profile = await loadVoiceProfile('gpt-live')
  const fake = await startFakeGptLive({ apiKey: 'sk-another-key-0000000000' })
  try {
    await assert.rejects(connect({ profile, credentials: { apiKey: KEY, secrets: [KEY] }, url: fake.liveUrl }), (e) => e.code === 'VOICE_AUTH' && !e.message.includes(KEY))
  } finally {
    await fake.close()
  }
  const fake2 = await startFakeGptLive({ apiKey: KEY, rejectStart: { code: 'invalid_model', message: 'model not available' } })
  try {
    await assert.rejects(connect({ profile, credentials: { apiKey: KEY }, url: fake2.liveUrl }), (e) => e.code === 'VOICE_PROTOCOL' && /invalid_model/.test(e.message))
  } finally {
    await fake2.close()
  }
})

test('GPT-Live 委托不带文字：从委托之前用户的转写拼出 request（等迟到的片段）；下一次委托只用新的话；turnId 对上那一句', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.transcribeIncoming(['帮我打开', '日历'], { everyMs: 200 })
    for (let i = 0; i < 20; i++) session.appendAudio(tonePcm(20, 24000))
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '帮我打开日历')
    assert.equal(Buffer.from(s.received.find((m) => m.type === 'session.input_audio.append').audio, 'base64').length, 960, '20 毫秒 24 kHz')
    s.delegate({ id: 'del_1', offsetMs: 450 })
    // 委托事件到了之后又来一段迟到的转写（还在委托位置之前）
    s.userSays('看看', { startMs: 400, ms: 100, pieces: 1 })
    await sync(s, rec)
    assert.equal(rec.of('user_text').length, 3)
    assert.equal(rec.of('delegate').length, 0, '还在等迟到的片段')
    clock.advance(T.delegationSettleMs)
    const d = await rec.waitFor('delegate')
    const turnId = rec.of('user_text')[0].turnId
    assert.deepEqual(d, { type: 'delegate', id: 'del_1', request: '帮我打开日历看看', mode: 'act', turnId })
    session.resolve('del_1', { status: 'accepted' })
    // 第二次：只用委托之后的新话
    clock.advance(T.userHangoverMs + T.turnReactionMs)
    s.userSays('再把音量调小', { startMs: 5000, ms: 800, pieces: 2 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '再把音量调小')
    s.delegate({ id: 'del_2', offsetMs: 5900 })
    await sync(s, rec)
    clock.advance(T.delegationSettleMs)
    const d2 = await rec.waitFor((e) => e.type === 'delegate' && e.id === 'del_2')
    assert.equal(d2.request, '再把音量调小')
    assert.equal(d2.turnId, rec.of('user_text').at(-1).turnId)
    assert.equal(s.received.filter((m) => /append$/.test(m.type) && m.type !== 'session.input_audio.append').length, 0, 'accepted 不发任何东西')
  } finally {
    await session.close()
    await fake.close()
  }
})

test('GPT-Live：委托时一句转写都没有 → 最多等 delegationMaxWaitMs，之后照样发（request 为空字符串，交给上层）', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.delegate({ id: 'del_x', offsetMs: 100 })
    await sync(s, rec)
    clock.advance(T.delegationSettleMs)
    assert.equal(rec.of('delegate').length, 0)
    clock.advance(T.delegationMaxWaitMs)
    const d = await rec.waitFor('delegate')
    assert.equal(d.request, '')
    assert.equal('turnId' in d, false)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('GPT-Live 回灌：委托之前 delegation_id 为 null；之后用委托编号；say 原文不改、它照着说；超过 500 token 截在句子边界', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    session.note({ text: 'The user is looking at the Calendar app.' })
    session.say({ text: 'One moment.' })
    await until(() => s.appends.length === 2)
    assert.deepEqual(s.appends.map((a) => [a.kind, a.delegationId, a.content]), [['thinking', null, 'The user is looking at the Calendar app.'], ['commentary', null, 'One moment.']])
    s.userSays('打开日历', { startMs: 0, ms: 500, pieces: 1 })
    s.delegate({ id: 'del_c', offsetMs: 600 })
    await sync(s, rec)
    clock.advance(T.delegationSettleMs)
    await rec.waitFor('delegate')
    session.note({ text: '已经打开日历' })
    const long = '明天的安排如下。' + '上午九点在三楼会议室开项目例会，大约一个小时。'.repeat(40) + '就这些。'
    session.say({ text: long })
    await until(() => s.appends.length === 4)
    assert.equal(s.errors.length, 0, '服务器没有报超长')
    assert.deepEqual([s.appends[2].kind, s.appends[2].delegationId, s.appends[2].content], ['thinking', 'del_c', '已经打开日历'])
    const sent = s.appends[3]
    assert.equal(sent.delegationId, 'del_c')
    assert.ok(long.startsWith(sent.content) && sent.content.endsWith('。') && sent.content.length < long.length)
    assert.ok(estimateTokens(sent.content) <= 450 && fakeTokens(sent.content) <= 500)
    // 它照着说：转写就是 commentary 的原文
    await rec.waitFor((e) => e.type === 'agent_text' && e.text === 'One moment.')
    // rejected：旁白说出原因
    s.delegate({ id: 'del_r', offsetMs: 9000 })
    await sync(s, rec)
    clock.advance(T.delegationSettleMs + T.delegationMaxWaitMs)
    await rec.waitFor((e) => e.type === 'delegate' && e.id === 'del_r')
    session.resolve('del_r', { status: 'rejected', text: '需要你在屏幕上点按钮确认' })
    await until(() => s.appends.length === 5)
    assert.deepEqual([s.appends[4].kind, s.appends[4].delegationId, s.appends[4].content], ['commentary', 'del_r', '需要你在屏幕上点按钮确认'])
    // 被拒绝的委托不再当作后续回灌的默认对象
    session.say({ text: '好了。' })
    await until(() => s.appends.length === 6)
    assert.equal(s.appends[5].delegationId, 'del_c')
  } finally {
    await session.close()
    await fake.close()
  }
})

test('GPT-Live 打断（声音不带时间）：用户压着它说实质的话、它收声 → interrupted；附和一声 → 不发', async () => {
  const { fake, session, rec, s, clock } = await setup({ fakeOpts: { autoSpeak: false } })
  try {
    s.agentAudio({ ms: 500 })
    s.agentText('I found three flights for tomorrow, ', { startMs: 1000, endMs: 1500 })
    await rec.waitFor('agent_text')
    clock.advance(500)
    s.agentAudio({ ms: 500 })
    s.agentText('the first one leaves at', { startMs: 1500, endMs: 2000 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text.endsWith('leaves at'))
    clock.advance(200)
    s.userSays('wait, not tomorrow', { startMs: 1700, ms: 600, pieces: 2 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === 'wait, not tomorrow')
    clock.advance(300 + T.bargeInHangoverMs)
    const intr = await rec.waitFor('interrupted')
    assert.equal(intr.itemId, rec.of('agent_speech')[0].itemId)
    clock.advance(T.agentTextGraceMs + T.userHangoverMs + T.turnReactionMs)

    // 第二句：附和一声，它接着说完
    const before = rec.of('interrupted').length
    s.agentAudio({ ms: 600 })
    s.agentText('The second one is cheaper, ', { startMs: 9000, endMs: 9600 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text.startsWith('The second'))
    clock.advance(300)
    s.userSays('mm-hmm', { startMs: 9300, ms: 200, pieces: 1 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === 'mm-hmm')
    clock.advance(300)
    s.agentAudio({ ms: 700 })
    s.agentText('and it has a window seat.', { startMs: 9600, endMs: 10300 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text.endsWith('window seat.'))
    clock.advance(700 + T.agentHangoverMs + T.agentTextGraceMs)
    assert.equal(rec.of('interrupted').length, before)
    const last = rec.of('agent_text').at(-1)
    assert.deepEqual([last.text, last.final], ['The second one is cheaper, and it has a window seat.', true])
  } finally {
    await session.close()
    await fake.close()
  }
})

test('GPT-Live：静音、到时长上限（expired）、意外断开、close()', async () => {
  const a = await setup()
  try {
    a.session.setMuted(true)
    a.session.appendAudio(tonePcm(20, 24000))
    a.session.setMuted(false)
    await a.s.conn.waitJson('session.input_audio.unmute')
    assert.deepEqual(a.s.received.slice(1).map((m) => m.type), ['session.input_audio.mute', 'session.input_audio.unmute'])
    a.s.usage(42)
    const u = await a.rec.waitFor('usage')
    assert.deepEqual([u.vendor, u.seconds], ['gpt-live', 42])
    a.s.closeSession('expired')
    const c = await a.rec.waitFor('close')
    assert.equal(c.reason, 'limit')
    const e = a.rec.of('error')[0]
    assert.deepEqual([e.code, e.fatal, e.reason, e.vendorReason], ['VOICE_CONNECT', true, 'limit', 'expired'])
  } finally {
    await a.fake.close()
  }
  const b = await setup()
  try {
    b.s.sendError({ type: 'invalid_request_error', code: 'unknown_parameter', message: 'Unknown parameter' })
    const e = await b.rec.waitFor('error')
    assert.deepEqual([e.code, e.fatal, e.vendorCode], ['VOICE_PROTOCOL', false, 'unknown_parameter'])
    b.s.terminate()
    const c = await b.rec.waitFor('close')
    assert.equal(c.reason, 'dropped')
  } finally {
    await b.fake.close()
  }
  const c = await setup()
  try {
    await c.session.close('idle')
    assert.equal(c.s.received.at(-1).type, 'session.close')
    assert.equal(c.s.closedReason, 'close_requested')
    assert.equal((await c.rec.waitFor('close')).reason, 'idle')
  } finally {
    await c.fake.close()
  }
})
