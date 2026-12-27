/**
 * gemini-live 连接器（经典 BidiGenerateContent，gemini-live-1）对着假服务器的全过程。
 * 全部离线：假服务器只监听 127.0.0.1 的临时端口；连接器的计时（保活、续接、说完的判断）多数用假时钟推进，
 * 保活防 120 秒超时那一条用真时钟、缩短的时间。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { failureCode } from './base.mjs'
import { connect, DEFAULT_TIMING, mapLanguage, parseDuration, describeClose } from './gemini-live.mjs'
import { startFakeGeminiLive, FAKE_GEMINI_PATH } from './testing/fake-gemini-live.mjs'
import { tonePcm } from './testing/fake-qwen-live.mjs'
import { loadVoiceProfile, createVoiceSession } from '../index.mjs'

const KEY = 'test-gemini-key-not-real-0123'
const T = DEFAULT_TIMING

class FakeClock {
  #t = 9_000_000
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

async function until(fn, { timeoutMs = 2000, what = '条件' } = {}) {
  const start = Date.now()
  for (;;) {
    if (fn()) return
    if (Date.now() - start > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒，${what}还不成立`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** 服务器发一条 usageMetadata 并等它到：之前发的服务器消息此时都已经处理过了。 */
async function sync(s, rec) {
  const n = rec.of('usage').length + 1
  s.usage()
  await until(() => rec.of('usage').length >= n, { what: 'usage 到达' })
}

async function setup({ fakeOpts = {}, instructions = '你是电脑的语音助手。', clock = new FakeClock(), timing, profilePatch } = {}) {
  const fake = await startFakeGeminiLive({ apiKey: KEY, ...fakeOpts })
  let profile = await loadVoiceProfile('gemini-live')
  if (profilePatch) profile = profilePatch(profile)
  const session = await connect({ profile, credentials: { apiKey: KEY, baseUrl: 'https://generativelanguage.googleapis.com/v1beta', secrets: [KEY] }, instructions, url: fake.liveUrl, clock, timing })
  const rec = record(session)
  const s = await fake.nextSession()
  return { fake, session, rec, s, clock, profile }
}

test('小工具：语言、时长、关闭码', () => {
  assert.equal(mapLanguage('zh'), 'zh-Hans')
  assert.equal(mapLanguage('zh-CN'), 'zh-Hans')
  assert.equal(mapLanguage('zh-TW'), 'zh-Hant')
  assert.equal(mapLanguage('en-US'), 'en-US')
  assert.equal(mapLanguage(''), undefined)
  assert.equal(parseDuration('57.5s'), 57500)
  assert.equal(parseDuration({ seconds: 5, nanos: 500000000 }), 5500)
  assert.equal(describeClose(1008, 'Session closed due to client inactivity.').reason, 'idle')
  assert.equal(describeClose(1008, 'API key not valid').code, 'VOICE_AUTH')
  assert.equal(describeClose(1011, '504 DEADLINE_EXCEEDED: session exceeded maximum duration').reason, 'limit')
  assert.equal(describeClose(1011, 'Failed to generate content: deadline exceeded').reason, 'limit')
  for (const why of ['You exceeded your current quota, please check your plan and billing details.', 'Resource has been exhausted (e.g. check quota).', 'rate_limit_exceeded']) {
    assert.deepEqual([describeClose(1011, why).reason, failureCode(describeClose(1011, why))], ['error', 'busy'], why)
  }
  assert.equal(describeClose(1006, '').reason, 'dropped')
})

test('Gemini：地址带 key；setup 有 models/ 前缀、只要 AUDIO、语言 zh-Hans、说明原样、三个非阻塞函数、两边转写、续接、上下文压缩；setupComplete 之后才返回', async () => {
  const instructions = '你是电脑的语音助手。\n凡是要在电脑上做的事都调用 delegate。'
  const { fake, session, s } = await setup({ instructions })
  try {
    const hs = fake.handshakes[0]
    assert.equal(hs.path, FAKE_GEMINI_PATH)
    assert.equal(hs.query.key, KEY)
    const setupMsg = s.received[0]
    assert.deepEqual(Object.keys(setupMsg), ['setup'])
    const st = setupMsg.setup
    assert.equal(st.model, 'models/gemini-live-1')
    assert.deepEqual(st.generationConfig, { responseModalities: ['AUDIO'], speechConfig: { languageCode: 'zh-Hans' } })
    assert.deepEqual(st.systemInstruction, { parts: [{ text: instructions }] })
    const fds = st.tools[0].functionDeclarations
    assert.deepEqual(fds.map((f) => [f.name, f.behavior, Boolean(f.parametersJsonSchema)]), [['delegate', 'NON_BLOCKING', true], ['stop', 'NON_BLOCKING', false], ['end_conversation', 'NON_BLOCKING', false]])
    assert.deepEqual(fds[0].parametersJsonSchema.required, ['request'])
    assert.deepEqual(st.inputAudioTranscription, {})
    assert.deepEqual(st.outputAudioTranscription, {})
    assert.deepEqual(st.sessionResumption, {})
    assert.deepEqual(st.contextWindowCompression, { triggerTokens: 12000, slidingWindow: { targetTokens: 4000 } })
    assert.deepEqual(session.audio, { inputRate: 16000, outputRate: 24000 })
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini：密钥被拒（握手 403，或 setup 后 1008）→ VOICE_AUTH，报错里没有密钥；setup 被拒（1007）→ VOICE_PROTOCOL；duplex 模型直接报配置错误', async () => {
  const profile = await loadVoiceProfile('gemini-live')
  const wrong = await startFakeGeminiLive({ apiKey: 'test-gemini-other-key-000000' })
  try {
    await assert.rejects(connect({ profile, credentials: { apiKey: KEY, secrets: [KEY] }, url: wrong.liveUrl }), (e) => e.code === 'VOICE_AUTH' && !e.message.includes(KEY))
  } finally {
    await wrong.close()
  }
  const closer = await startFakeGeminiLive({ apiKey: KEY, authFailure: 'close' })
  try {
    await assert.rejects(connect({ profile, credentials: { apiKey: KEY, secrets: [KEY] }, url: closer.liveUrl }), (e) => e.code === 'VOICE_AUTH' && /1008/.test(e.message))
  } finally {
    await closer.close()
  }
  const strict = await startFakeGeminiLive({ apiKey: KEY })
  try {
    const bad = { ...profile, session: { ...profile.session, language: 'not a code!' } }
    await assert.rejects(connect({ profile: bad, credentials: { apiKey: KEY }, url: strict.liveUrl }), (e) => e.code === 'VOICE_PROTOCOL' && /1007/.test(e.message))
  } finally {
    await strict.close()
  }
  await assert.rejects(connect({ profile: { ...profile, model: 'gemini-live-duplex-1' }, credentials: { apiKey: KEY }, url: 'ws://127.0.0.1:1' }), (e) => e.code === 'VOICE_CONFIG' && /Live Interactions/.test(e.message))
})

test('Gemini：经 createVoiceSession 也能连上（按协议族名字懒加载）', async () => {
  const fake = await startFakeGeminiLive({ apiKey: KEY })
  try {
    const session = await createVoiceSession('gemini-live', { instructions: 'hi', language: 'zh', credentials: { apiKey: KEY, baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }, url: fake.liveUrl })
    const s = await fake.nextSession()
    assert.equal(s.setup.systemInstruction.parts[0].text, 'hi')
    await session.close()
  } finally {
    await fake.close()
  }
})

test('Gemini 一轮：用户说 → 它回应（声音、转写）→ generationComplete → turnComplete；事件顺序和 user_turn（addressed true）', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.transcribeIncoming(['帮我看看', '明天的天气'], { everyMs: 200 })
    for (let i = 0; i < 20; i++) session.appendAudio(tonePcm(20, 16000))
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '帮我看看明天的天气')
    assert.deepEqual(s.audio.slice(0, 2).map((a) => [a.bytes, a.mimeType]), [[640, 'audio/pcm;rate=16000'], [640, 'audio/pcm;rate=16000']])
    s.agentSays('明天晴，十五度。', { ms: 1000, pieces: 2 })
    await rec.waitFor('user_turn')
    assert.deepEqual(rec.seq(['user_speech', 'user_text', 'user_turn', 'agent_speech', 'agent_text', 'interrupted']), [
      'user_speech:start', 'user_text', 'user_text',
      'user_speech:stop', 'agent_speech:start', 'agent_text', 'agent_text',
      'agent_speech:stop', 'agent_text',
      'user_text', 'user_turn',
    ])
    const userTexts = rec.of('user_text')
    const turnId = userTexts[0].turnId
    assert.ok(userTexts.every((e) => e.turnId === turnId && e.itemId === turnId))
    assert.deepEqual([userTexts.at(-1).text, userTexts.at(-1).final], ['帮我看看明天的天气', true])
    assert.deepEqual(rec.of('user_turn')[0], { type: 'user_turn', turnId, text: '帮我看看明天的天气', addressed: true })
    const final = rec.of('agent_text').at(-1)
    assert.deepEqual([final.text, final.final], ['明天晴，十五度。', true])
    assert.equal(rec.of('agent_audio')[0].pcm.length, 500 * 24 * 2)
    assert.equal(new Set([...rec.of('agent_audio'), ...rec.of('agent_speech'), ...rec.of('agent_text')].map((e) => e.itemId)).size, 1)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini 打断：serverContent.interrupted 原样转成 interrupted（带那一轮的 itemId），之后的声音不再送；它说话时冒出的转写不算开口，等 interrupted 才算', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.userSays('讲个长一点的故事', { pieces: 1 })
    s.agentSays('从前有一座山，山里有一座庙，', { ms: 1000, pieces: 2, complete: false })
    await rec.waitFor((e) => e.type === 'agent_text' && e.text.endsWith('一座庙，'))
    const itemId = rec.of('agent_speech')[0].itemId
    s.userSays('等一下', { pieces: 1 }) // 转写先到（顺序不保证）
    await sync(s, rec)
    assert.equal(rec.of('user_speech').filter((e) => e.phase === 'start').length, 1, '它说话时冒出来的转写先不算开口')
    assert.equal(rec.of('user_text').some((e) => e.text.includes('等一下')), false, '先存着')
    s.send({ serverContent: { interrupted: true } })
    s.agentAudio(200) // 被打断之后、这一轮结束之前迟到的声音
    s.turnComplete()
    const intr = await rec.waitFor('interrupted')
    assert.equal(intr.itemId, itemId)
    const barge = await rec.waitFor((e) => e.type === 'user_text' && e.text === '等一下')
    assert.notEqual(barge.turnId, rec.of('user_text')[0].turnId, '打断的话是新的一句')
    await sync(s, rec)
    assert.equal(rec.of('agent_audio').length, 2, '迟到的声音不要')
    assert.deepEqual(rec.seq(['interrupted', 'agent_speech', 'user_speech']), [
      'user_speech:start', 'user_speech:stop', 'agent_speech:start', 'interrupted', 'agent_speech:stop', 'user_speech:start',
    ])
    const turns = rec.of('user_turn')
    assert.deepEqual(turns.map((t) => [t.text, t.addressed]), [['讲个长一点的故事', true]], '被打断的那一轮回应的那一句定稿')
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini：它回应时到的转写没有打断它 → 它开口后不久到的算上一句迟到的尾巴，很久以后到的等它说完算新的一句', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.userSays('帮我查一下北京', { pieces: 1 })
    s.agentSays('好的，', { ms: 300, pieces: 1, complete: false })
    await rec.waitFor('agent_text')
    s.userSays('明天的天气', { pieces: 1 }) // 迟到的尾巴（它开口后马上到）
    await sync(s, rec)
    clock.advance(T.lateTranscriptMs + 100)
    s.userSays('嗯', { pieces: 1 }) // 它说着的时候用户附和，没有打断
    s.send({ serverContent: { generationComplete: true } })
    s.turnComplete()
    const t = await rec.waitFor('user_turn')
    assert.deepEqual([t.text, t.addressed], ['帮我查一下北京明天的天气', true])
    const fresh = await rec.waitFor((e) => e.type === 'user_text' && e.text === '嗯')
    assert.notEqual(fresh.turnId, t.turnId)
    assert.equal(rec.of('interrupted').length, 0)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini 函数调用：delegate → delegate（带 turnId）；accepted / say / note / rejected 的 FunctionResponse（willContinue、scheduling）；它照着 say 说', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.userSays('帮我打开日历', { pieces: 1 })
    await rec.waitFor('user_text')
    const [callId] = s.toolCall([{ name: 'delegate', args: { request: '打开日历', mode: 'act' } }])
    const d = await rec.waitFor('delegate')
    assert.deepEqual(d, { type: 'delegate', id: callId, request: '打开日历', mode: 'act', turnId: rec.of('user_text')[0].turnId })
    session.resolve(callId, { status: 'accepted' })
    session.note({ text: '日历已经打开' })
    session.say({ text: '日历打开了，明天下午三点有个会。' })
    await until(() => s.toolResponses.length === 3, { what: '三个回复' })
    assert.deepEqual(s.toolResponses, [
      { id: callId, name: 'delegate', response: { status: 'accepted' }, willContinue: true, scheduling: 'SILENT' },
      { id: callId, name: 'delegate', response: { note: '日历已经打开' }, willContinue: true, scheduling: 'SILENT' },
      { id: callId, name: 'delegate', response: { say: '日历打开了，明天下午三点有个会。' }, willContinue: true, scheduling: 'WHEN_IDLE' },
    ])
    await rec.waitFor((e) => e.type === 'agent_text' && e.final && e.text === '日历打开了，明天下午三点有个会。')
    // 第二个委托被拒：willContinue false、WHEN_IDLE，它把原因说出来；之后这个调用不再回
    const [call2] = s.toolCall([{ name: 'delegate', args: { request: '删除所有文件', mode: 'guide' } }])
    const d2 = await rec.waitFor((e) => e.type === 'delegate' && e.id === call2)
    assert.equal(d2.mode, 'guide')
    session.resolve(call2, { status: 'rejected', text: '需要你在屏幕上点按钮确认' })
    session.say({ text: '这句应该落到还开着的第一个调用上' })
    await until(() => s.toolResponses.length === 5, { what: '第五个回复' })
    assert.deepEqual(s.toolResponses[3], { id: call2, name: 'delegate', response: { status: 'rejected', message: '需要你在屏幕上点按钮确认' }, willContinue: false, scheduling: 'WHEN_IDLE' })
    assert.equal(s.toolResponses[4].id, callId)
    assert.equal(s.ignored.length, 0)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini：stop、end_conversation → stop、end，连接器马上回 { ok: true }（SILENT）', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    const [stopId, endId] = s.toolCall([{ name: 'stop' }, { name: 'end_conversation' }])
    await rec.waitFor('end')
    assert.deepEqual(rec.seq(['stop', 'end']), ['stop', 'end'])
    assert.equal(rec.of('stop')[0].id, stopId)
    await until(() => s.toolResponses.length === 2)
    assert.deepEqual(s.toolResponses.map((r) => [r.id, r.name, r.response, r.scheduling, r.willContinue]), [
      [stopId, 'stop', { ok: true }, 'SILENT', undefined],
      [endId, 'end_conversation', { ok: true }, 'SILENT', undefined],
    ])
    session.resolve(stopId, { status: 'accepted' }) // 已经回过了：不再发
    await sync(s, rec)
    assert.equal(s.toolResponses.length + s.ignored.length, 2)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini：没有开着的调用时 say / note 走 clientContent；它正在说时先攒着，这一轮结束再一起发', async () => {
  const { fake, session, rec, s } = await setup({ fakeOpts: { autoSpeak: false } })
  try {
    session.note({ text: '用户刚才打开了设置' })
    await until(() => s.clientContents.length === 1)
    assert.deepEqual(s.clientContents[0], { turns: [{ role: 'user', parts: [{ text: '用户刚才打开了设置' }] }], turnComplete: false })
    s.agentSays('好的，', { ms: 400, pieces: 1, complete: false })
    await rec.waitFor('agent_text')
    session.note({ text: '第二步完成' })
    session.say({ text: '设置已经改好了。' })
    await sync(s, rec)
    assert.equal(s.clientContents.length, 1, '它在说：先攒着，不打断')
    s.send({ serverContent: { generationComplete: true } })
    s.turnComplete()
    await until(() => s.clientContents.length === 2, { what: '攒着的那条' })
    assert.deepEqual(s.clientContents[1], { turns: [{ role: 'user', parts: [{ text: '第二步完成' }, { text: '设置已经改好了。' }] }], turnComplete: true })
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini user_turn：用户说完、它这一轮什么都没说（turnComplete 没有输出）→ addressed false；只停了转写也没回应 → 等够时间报 false', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    s.voiceActivity('ACTIVITY_START')
    s.userSays('你吃饭了吗老王', { pieces: 2 })
    s.voiceActivity('ACTIVITY_END')
    s.turnComplete()
    const t = await rec.waitFor('user_turn')
    assert.deepEqual([t.text, t.addressed], ['你吃饭了吗老王', false])
    assert.deepEqual(rec.seq(['user_speech']), ['user_speech:start', 'user_speech:stop'])
    // 没有 voiceActivity、也没有 turnComplete：转写停了 userHangoverMs，再等 turnReactionMs
    s.userSays('嗯这个嘛', { pieces: 1 })
    await rec.waitFor((e) => e.type === 'user_text' && e.text === '嗯这个嘛')
    clock.advance(T.userHangoverMs)
    assert.equal(rec.of('user_turn').length, 1)
    clock.advance(T.turnReactionMs)
    const t2 = rec.of('user_turn')[1]
    assert.deepEqual([t2.text, t2.addressed], ['嗯这个嘛', false])
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini：静音发 audioStreamEnd、静音期间不上送；音频停了 streamPauseMs 也发一次；45 秒没发东西就发 100 毫秒静音保活', async () => {
  const { fake, session, rec, s, clock } = await setup()
  try {
    session.appendAudio(tonePcm(20, 16000))
    clock.advance(T.streamPauseMs)
    await until(() => s.streamEnds === 1, { what: '停了一秒之后的 audioStreamEnd' })
    session.appendAudio(tonePcm(20, 16000))
    session.setMuted(true)
    session.appendAudio(tonePcm(20, 16000))
    await until(() => s.streamEnds === 2, { what: '静音时的 audioStreamEnd' })
    assert.equal(s.audio.length, 2, '静音期间不上送')
    clock.advance(T.keepaliveIdleMs + T.keepaliveCheckMs)
    await until(() => s.audio.length === 3, { what: '保活的静音' })
    assert.deepEqual(s.audio[2], { bytes: 3200, mimeType: 'audio/pcm;rate=16000', silent: true })
    session.setMuted(false)
    session.appendAudio(tonePcm(20, 16000))
    await until(() => s.audio.length === 4)
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini 保活（真时钟）：服务器 inactivityMs 没收到消息就以 1008 关；开着保活就不会被关，关掉保活就会 → error（fatal，idle）+ close', async () => {
  const alive = await setup({ fakeOpts: { inactivityMs: 300 }, clock: null, timing: { keepaliveIdleMs: 60, keepaliveCheckMs: 30 } })
  try {
    await new Promise((r) => setTimeout(r, 700))
    assert.equal(alive.rec.of('close').length, 0, '保活让连接一直开着')
    assert.ok(alive.s.audio.filter((a) => a.silent).length >= 3)
  } finally {
    await alive.session.close()
    await alive.fake.close()
  }
  const idle = await setup({ fakeOpts: { inactivityMs: 150 }, clock: null, timing: { keepaliveIdleMs: 60_000, keepaliveCheckMs: 30_000 } })
  try {
    const c = await idle.rec.waitFor('close', { timeoutMs: 3000 })
    assert.equal(c.reason, 'idle')
    const e = idle.rec.of('error')[0]
    assert.deepEqual([e.fatal, e.reason, e.closeCode], [true, 'idle', 1008])
  } finally {
    await idle.fake.close()
  }
})

test('Gemini goAway + 续接：等它不在说话，用最新的句柄开新连接、换过去、关旧的；上层看到的还是同一个会话；续接后 say 走 clientContent', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    const [callId] = s.toolCall([{ name: 'delegate', args: { request: '打开日历' } }])
    await rec.waitFor('delegate')
    session.resolve(callId, { status: 'accepted' })
    s.agentSays('好的，', { ms: 300, pieces: 1, complete: false }) // 它正在说
    await rec.waitFor('agent_text')
    const handle = s.resumption('handle-latest')
    s.goAway('20s')
    await sync(s, rec)
    assert.equal(fake.sessions.length, 1, '它在说话时不换')
    s.send({ serverContent: { generationComplete: true } })
    s.turnComplete()
    const s2 = await fake.nextSession()
    assert.equal(s2.resumedFrom, handle)
    assert.deepEqual(s2.setup.sessionResumption, { handle })
    assert.equal(s2.setup.systemInstruction.parts[0].text, s.setup.systemInstruction.parts[0].text, '续接时配置照旧')
    await until(() => s.closed, { what: '旧连接被关掉' })
    session.appendAudio(tonePcm(20, 16000))
    session.say({ text: '日历打开了。' })
    await until(() => s2.audio.length === 1 && s2.clientContents.length === 1, { what: '新连接收到音频和 say' })
    assert.deepEqual(s2.clientContents[0], { turns: [{ role: 'user', parts: [{ text: '日历打开了。' }] }], turnComplete: true })
    assert.equal(s2.toolResponses.length, 0, '续接后不再回旧连接上的调用')
    assert.equal(rec.of('close').length, 0)
    assert.equal(rec.of('error').length, 0)
    s2.agentSays('收到。', { ms: 300, pieces: 1 })
    await rec.waitFor((e) => e.type === 'agent_text' && e.final && e.text.includes('收到'))
  } finally {
    await session.close()
    await fake.close()
  }
})

test('Gemini goAway 但没有可续接的句柄 → 到期限时 error（fatal，limit）+ close；服务器 1011（超时长）→ limit；断线 → dropped', async () => {
  const a = await setup({ fakeOpts: { issueHandle: false } })
  try {
    a.s.goAway('4s')
    await sync(a.s, a.rec)
    a.clock.advance(4000)
    const c = await a.rec.waitFor('close')
    assert.equal(c.reason, 'limit')
    assert.deepEqual([a.rec.of('error')[0].fatal, a.rec.of('error')[0].reason], [true, 'limit'])
  } finally {
    await a.fake.close()
  }
  const b = await setup()
  try {
    b.s.closeWith(1011, '504 DEADLINE_EXCEEDED: session exceeded maximum duration')
    const c = await b.rec.waitFor('close')
    assert.deepEqual([c.code, c.reason], [1011, 'limit'])
  } finally {
    await b.fake.close()
  }
  const d = await setup()
  try {
    d.s.agentSays('我正在', { ms: 200, pieces: 1, complete: false })
    await d.rec.waitFor('agent_text')
    d.s.terminate()
    const c = await d.rec.waitFor('close')
    assert.equal(c.reason, 'dropped')
    assert.deepEqual(d.rec.seq(['agent_speech', 'error', 'close']), ['agent_speech:start', 'error', 'agent_speech:stop', 'close'])
  } finally {
    await d.fake.close()
  }
})

test('Gemini：usageMetadata → usage；close() 用 1000 关连接，发 close（reason 照传）', async () => {
  const { fake, session, rec, s } = await setup()
  try {
    s.usage()
    const u = await rec.waitFor('usage')
    assert.deepEqual([u.vendor, u.totalTokenCount], ['google', 150])
    await session.close('user')
    const c = await rec.waitFor('close')
    assert.deepEqual([c.code, c.reason], [1000, 'user'])
    await until(() => s.closed)
    assert.equal(rec.of('error').length, 0)
  } finally {
    await fake.close()
  }
})
