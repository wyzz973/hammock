/**
 * doubao-realtime 协议族的测试：对着本机的假服务器（testing/fake-doubao-realtime.mjs），不连网。
 * 断言 VoiceSession 发出的事件和顺序，以及连接器发给服务器的内容。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createVoiceSession, loadVoiceProfile } from '../index.mjs'
import { FRONT_TOOL_SPECS } from './base.mjs'
import { buildCreate, classifyDoubaoError, NOTE_PREFIX } from './doubao-realtime.mjs'
import { startFakeDoubao } from './testing/fake-doubao-realtime.mjs'
import { pcmOfMs } from './testing/fake-openai-realtime.mjs'

const KEY = 'doubao-test-key-0123456789'
const fakes = []
after(() => Promise.all(fakes.map((f) => f.close())))
async function fake(options = {}) {
  const f = await startFakeDoubao({ apiKey: KEY, ...options })
  fakes.push(f)
  return f
}

async function profile(quirks = {}) {
  const p = await loadVoiceProfile('doubao-seed-realtime')
  p.session = { ...p.session, quirks: { autoMuteMs: 0, turnAnswerMs: 150, closeWaitMs: 200, configTimeoutMs: 1500, ...quirks } }
  return p
}

function record(session) {
  const log = []
  for (const type of ['user_speech', 'user_text', 'user_turn', 'agent_speech', 'agent_audio', 'agent_text', 'interrupted', 'delegate', 'stop', 'end', 'usage', 'error', 'close']) {
    session.on(type, (payload) => log.push({ type, ...payload }))
  }
  return log
}
async function until(pred, { timeoutMs = 1500, what = '条件' } = {}) {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`等了 ${timeoutMs} 毫秒没等到${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function open(f, p, extra = {}) {
  const prof = p || await profile()
  const session = await createVoiceSession(prof.id, {
    profile: prof,
    credentials: { apiKey: KEY, baseUrl: 'https://ark.example/api/v3' },
    url: f.url,
    instructions: '你是语音前台。',
    ...extra,
  })
  const s = await f.nextSession()
  return { session, s, log: record(session) }
}

test('session.create：model 1.3.0.0、16k 输入、pcm_s16le 24k 输出、音色、三个函数；X-Api-Key 鉴权；session.created 之后才返回', async () => {
  const f = await fake()
  const { session, s } = await open(f, await profile({ extension: { dialog: { extra: { strict_audit: true } } } }))
  assert.equal(s.request.headers['x-api-key'], KEY)
  assert.equal(s.request.headers.authorization, undefined)
  const c = s.create
  assert.equal(c.type, 'session.create')
  assert.equal(c.session.model, '1.3.0.0')
  assert.equal(c.session.instructions, '你是语音前台。')
  assert.deepEqual(c.session.audio.input.format, { type: 'pcm', rate: 16000 })
  assert.deepEqual(c.session.audio.output.format, { type: 'pcm_s16le', rate: 24000 }, '不写输出格式缺省是 Ogg Opus')
  assert.equal(c.session.audio.output.voice, 'zh_female_vv_jupiter_bigtts')
  assert.deepEqual(c.session.tools.map((t) => t.name), FRONT_TOOL_SPECS.map((t) => t.name))
  assert.equal(c.session.tools[0].type, 'function')
  assert.deepEqual(c.extension, { dialog: { extra: { strict_audit: true } } }, 'extension 和 session 并列')
  assert.equal(session.sessionId, 'dialog_fake_1')
  assert.deepEqual(session.audio, { inputRate: 16000, outputRate: 24000 })
  assert.equal(session.video, null)
  await session.close()
})

test('握手 401：VOICE_AUTH 且不带密钥；session.create 被拒：映射错误码', async () => {
  const f = await fake()
  const p = await profile()
  await assert.rejects(
    createVoiceSession(p.id, { profile: p, credentials: { apiKey: 'wrong-key-abcdefghijk', baseUrl: 'https://x' }, url: f.url, instructions: '' }),
    (err) => err.code === 'VOICE_AUTH' && err.status === 401 && !err.message.includes('wrong-key-abcdefghijk'),
  )
  const g = await fake({ rejectCreate: { code: '55000001', message: 'ClientError:InvalidSpeaker' } })
  await assert.rejects(open(g, p), (err) => err.code === 'VOICE_CONFIG' && /音色/.test(err.message))
  const h = await fake({ rejectCreate: { code: '40000001', message: 'bad request' } })
  await assert.rejects(open(h, p), (err) => err.code === 'VOICE_PROTOCOL')
  const k = await fake({ closeOnCreate: { code: 1011, reason: 'boom' } })
  await assert.rejects(open(k, p), (err) => err.code === 'VOICE_CONNECT')
})

test('上行：appendAudio 送 base64；静音时发 input_audio_mute.commit，恢复时发 unmute', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  const pcm = pcmOfMs(20, 16000)
  assert.equal(pcm.length, 640)
  session.appendAudio(pcm)
  await until(() => s.audioBytesIn === 640)
  session.setMuted(true)
  session.appendAudio(pcm)
  await s.waitFor('input_audio_mute.commit')
  session.setMuted(false)
  session.appendAudio(pcm)
  await s.waitFor('input_audio_unmute.commit')
  await until(() => s.audioBytesIn === 1280)
  const seq = s.received.map((m) => m.type).filter((t) => t !== 'session.create')
  assert.deepEqual(seq, ['input_audio_buffer.append', 'input_audio_mute.commit', 'input_audio_unmute.commit', 'input_audio_buffer.append'])
  await session.close()
})

test('麦克风帧断了 400 毫秒以上：自己补发静音事件，帧回来时先发 unmute', async () => {
  const f = await fake()
  const { session, s } = await open(f, await profile({ autoMuteMs: 60 }))
  session.appendAudio(pcmOfMs(20, 16000))
  await s.waitFor('input_audio_mute.commit', { timeoutMs: 500 })
  session.appendAudio(pcmOfMs(20, 16000))
  await s.waitFor('input_audio_unmute.commit')
  await until(() => s.audioBytesIn === 1280) // 声音是另一帧，不一定和 unmute 一起到
  const seq = s.received.map((m) => m.type).filter((t) => t !== 'session.create')
  assert.deepEqual(seq.slice(0, 4), ['input_audio_buffer.append', 'input_audio_mute.commit', 'input_audio_unmute.commit', 'input_audio_buffer.append'])
  await session.close()
})

test('下行：用户的话、user_turn、它的声音和文字、用量，顺序正确', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.userSays({ itemId: 'item_u1', pieces: ['帮我', '打开微信'] })
  const r = s.beginResponse({ questionId: 'q1', responseId: 'resp_1' })
  r.audio(40).text('好的').audio(40).text('。')
  r.done()
  await until(() => log.some((e) => e.type === 'usage'))
  const kinds = log.filter((e) => e.type !== 'agent_audio').map((e) => `${e.type}${e.phase ? `:${e.phase}` : ''}${e.final ? ':final' : ''}`)
  assert.deepEqual(kinds, [
    'user_speech:start', 'user_text', 'user_text', 'user_speech:stop', 'user_text:final',
    'user_turn',
    'agent_speech:start', 'agent_text', 'agent_text', 'agent_text:final', 'agent_speech:stop',
    'usage',
  ])
  assert.deepEqual(log.find((e) => e.type === 'user_turn'), { type: 'user_turn', turnId: 'item_u1', text: '帮我打开微信', addressed: true })
  const audio = log.filter((e) => e.type === 'agent_audio')
  assert.equal(audio.length, 2)
  assert.equal(audio[0].itemId, 'q1', '按 question_id 认同一个回应（response.created 只带 question_id）')
  assert.equal(audio[1].itemId, 'q1')
  assert.equal(log.find((e) => e.type === 'agent_text' && e.final).text, '好的。')
  assert.equal(log.find((e) => e.type === 'usage').input_tokens, 100)
  await session.close()
})

test('说完了却一直没有回应：user_turn 的 addressed 为 false（不是对它说的）', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.userSays({ itemId: 'item_u1', pieces: ['你先去吃饭吧'] })
  await until(() => log.some((e) => e.type === 'user_turn'), { timeoutMs: 1000 })
  assert.deepEqual(log.find((e) => e.type === 'user_turn'), { type: 'user_turn', turnId: 'item_u1', text: '你先去吃饭吧', addressed: false })
  // 下一句开口时上一句还没等到回应，也是 false
  s.userSays({ itemId: 'item_u2', pieces: ['嗯'], completed: true })
  s.userSays({ itemId: 'item_u3', pieces: ['打开日历'] })
  s.respond({ text: '好', questionId: 'q3' })
  await until(() => log.filter((e) => e.type === 'user_turn').length === 3)
  const turns = log.filter((e) => e.type === 'user_turn').map((e) => [e.turnId, e.addressed])
  assert.deepEqual(turns, [['item_u1', false], ['item_u2', false], ['item_u3', true]])
  await session.close()
})

test('并行的函数调用：delegate 带 turnId；结果用 role 为 tool 的条目一次回齐；之后它自己接着说', async () => {
  const f = await fake({ replyToTools: { text: '好的，马上。', audioMs: 20 } })
  const { session, s, log } = await open(f)
  s.userSays({ itemId: 'item_u1', pieces: ['打开备忘录然后停'] })
  s.calls([
    { name: 'delegate', args: { request: '打开备忘录', mode: 'act' }, callId: 'call_a' },
    { name: 'stop', args: {}, callId: 'call_b' },
  ])
  await until(() => log.some((e) => e.type === 'delegate') && log.some((e) => e.type === 'stop'))
  assert.deepEqual(log.find((e) => e.type === 'delegate'), { type: 'delegate', id: 'call_a', request: '打开备忘录', mode: 'act', turnId: 'item_u1' })
  await sleep(20)
  assert.ok(!s.received.some((m) => m.type === 'conversation.item.create'), 'delegate 还没回，不能只回一半')
  session.resolve('call_a', { status: 'accepted' })
  const out = await s.waitFor('conversation.item.create')
  assert.deepEqual(out.items.map((it) => [it.call_id, it.role, JSON.parse(it.content[0].text).status]), [['call_a', 'tool', 'accepted'], ['call_b', 'tool', 'accepted']])
  assert.ok(!s.received.some((m) => m.type === 'response.create'), '这个协议没有 response.create')
  await until(() => log.some((e) => e.type === 'agent_text' && e.final))
  assert.equal(log.find((e) => e.type === 'agent_text' && e.final).text, '好的，马上。')
  session.resolve('call_a', { status: 'rejected' })
  await sleep(20)
  assert.equal(s.received.filter((m) => m.type === 'conversation.item.create').length, 1, '重复 resolve 被忽略')
  await session.close()
})

test('拒绝、坏参数、end_conversation', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  s.calls([{ name: 'delegate', args: { request: '删除下载文件夹' }, callId: 'call_x' }])
  await until(() => log.some((e) => e.type === 'delegate'))
  session.resolve('call_x', { status: 'rejected', text: '需要你在屏幕上点按钮确认' })
  const out = await s.waitFor('conversation.item.create')
  assert.deepEqual(JSON.parse(out.items[0].content[0].text), { status: 'rejected', reason: '需要你在屏幕上点按钮确认' })
  s.calls([{ name: 'delegate', rawArgs: '{oops', callId: 'call_bad' }])
  const bad = await s.waitFor((m) => m.type === 'conversation.item.create' && m.items[0].call_id === 'call_bad')
  assert.equal(JSON.parse(bad.items[0].content[0].text).status, 'rejected')
  assert.ok(log.some((e) => e.type === 'error' && e.code === 'VOICE_PROTOCOL'))
  s.calls([{ name: 'end_conversation', args: {}, callId: 'call_end' }])
  await until(() => log.some((e) => e.type === 'end'))
  assert.deepEqual(log.find((e) => e.type === 'end'), { type: 'end', id: 'call_end' })
  await session.close()
})

test('say：一律照念（speech_text_buffer.replacement 给字、开念），等它说完、用户说完再念，几句合成一次', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  const r = s.beginResponse({ questionId: 'q1', responseId: 'resp_1' })
  r.audio(40).text('我看看')
  await until(() => log.some((e) => e.type === 'agent_text'))
  session.say({ text: '已经打开了备忘录' })
  session.say({ text: '还新建了一条', verbatim: true })
  await sleep(20)
  assert.ok(!s.received.some((m) => m.type.startsWith('speech_text_buffer.')), '它还在说，不能插进去')
  r.done()
  await s.waitFor('speech_text_buffer.replacement.commit')
  const [append, commit] = s.received.filter((m) => m.type.startsWith('speech_text_buffer.'))
  assert.deepEqual([append.type, append.text], ['speech_text_buffer.replacement.append', '已经打开了备忘录\n还新建了一条'])
  assert.deepEqual([commit.type, 'text' in commit], ['speech_text_buffer.replacement.commit', false], '字只在前一条里给一次')
  await until(() => log.filter((e) => e.type === 'agent_audio').length === 2, { what: '照念的声音' })
  const sayAudio = log.filter((e) => e.type === 'agent_audio')[1]
  assert.match(sayAudio.itemId, /^q_say_/, '照念的声音作为它新的一句话发出（按服务器给的 question_id）')
  assert.notEqual(sayAudio.itemId, 'q1')
  await session.close()
})

test('照念之前去掉语音前台加的“说给用户”前缀；note 已有前缀时不再加', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  session.say({ text: '【后台·说给用户】已经打开了\n【后台·说给用户】还关掉了一个窗口' })
  const m = await s.waitFor('speech_text_buffer.replacement.append')
  assert.equal(m.text, '已经打开了\n还关掉了一个窗口')
  session.note({ text: `${NOTE_PREFIX}第 3 步` })
  const n = await s.waitFor('conversation.item.create')
  assert.equal(n.items[0].content[0].text, `${NOTE_PREFIX}第 3 步`)
  await session.close()
})

test('note：写成一问一答（用户的“仅供了解”和助手的“知道了”），不出声', async () => {
  const f = await fake()
  const { session, s } = await open(f)
  session.note({ text: '第 2 步：点了“新建”' })
  const m = await s.waitFor('conversation.item.create')
  assert.equal(m.items.length, 2)
  assert.deepEqual(m.items.map((it) => [it.role, it.content[0].text]), [['user', `${NOTE_PREFIX}第 2 步：点了“新建”`], ['assistant', '知道了。']])
  await sleep(20)
  assert.ok(!s.received.some((x) => x.type.startsWith('speech_text_buffer.')))
  await session.close()
})

test('服务器判定的打断（response.canceled）：发 interrupted，漏过来的声音作废', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  const r = s.beginResponse({ questionId: 'q1', responseId: 'resp_1' })
  r.audio(40).text('我先说一下')
  s.userSays({ itemId: 'item_u2', pieces: ['等等'], completed: false })
  s.serverCancel()
  r.audio(40) // 打断之后漏过来的
  await until(() => log.some((e) => e.type === 'interrupted'))
  await sleep(20)
  assert.equal(log.find((e) => e.type === 'interrupted').itemId, 'q1')
  assert.equal(log.filter((e) => e.type === 'agent_audio').length, 1)
  const seq = log.filter((e) => ['agent_speech', 'user_speech', 'interrupted'].includes(e.type)).map((e) => `${e.type}${e.phase ? `:${e.phase}` : ''}`)
  assert.deepEqual(seq, ['agent_speech:start', 'user_speech:start', 'agent_speech:stop', 'interrupted'])
  await session.close()
})

test('interrupt：它在说时发 response.cancel，自己取消的不再报 interrupted', async () => {
  const f = await fake()
  const { session, s, log } = await open(f)
  const r = s.beginResponse({ questionId: 'q1', responseId: 'resp_1' })
  r.audio(40)
  await until(() => log.some((e) => e.type === 'agent_audio'))
  session.interrupt({ playedMs: 20 })
  await s.waitFor('response.cancel')
  await sleep(30)
  assert.ok(!log.some((e) => e.type === 'interrupted'))
  assert.ok(!s.received.some((m) => /truncate/.test(m.type)), '这个协议没有截断')
  await session.close()
})

test('运行中的错误：45000003（太久没交互）是致命的，随后 close 带 limit；close() 先发 session.close', async () => {
  const f = await fake()
  const a = await open(f)
  a.s.error({ code: '45000003', message: 'Abnormal silence audio' })
  a.s.close(1000, 'idle')
  await until(() => a.log.some((e) => e.type === 'close'))
  const err = a.log.find((e) => e.type === 'error')
  assert.equal(err.fatal, true)
  assert.equal(err.reason, 'idle')
  assert.equal(a.log.at(-1).reason, 'limit')
  const b = await open(f)
  await b.session.close('user')
  assert.ok(b.s.received.some((m) => m.type === 'session.close'), '要先发 session.close')
  assert.deepEqual(b.log.filter((e) => e.type === 'close').map((e) => e.reason), ['user'])
  assert.ok(!b.log.some((e) => e.type === 'error'))
})

test('服务器断开（1006）：致命错误后 close', async () => {
  const f = await fake()
  const { s, log } = await open(f)
  s.drop()
  await until(() => log.some((e) => e.type === 'close'))
  assert.deepEqual(log.slice(-2).map((e) => e.type), ['error', 'close'])
  assert.equal(log.at(-1).reason, 'network')
})

test('buildCreate 和 classifyDoubaoError', async () => {
  const p = await profile()
  const msg = buildCreate({ model: '1.3.0.0', extension: null }, { profile: p, instructions: 'x', voice: 'v', tools: FRONT_TOOL_SPECS, sessionId: 'dlg_1' })
  assert.equal(msg.session.id, 'dlg_1', '续接时带上上次的会话编号')
  assert.equal(msg.extension, undefined)
  assert.equal(classifyDoubaoError({ code: '45000003' }).reason, 'idle')
  assert.equal(classifyDoubaoError({ code: '55000001', message: 'ExceededConcurrentDurationLimit' }).reason, 'rate')
  assert.equal(classifyDoubaoError({ code: '52000022', message: 'AudioChatError' }).fatal, true)
  assert.equal(classifyDoubaoError({ code: '40000010', message: 'empty conversation deleted messages' }).fatal, false)
})
