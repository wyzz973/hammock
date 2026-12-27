/** 自带的会说话的档案：界面上看得到的几样，和接不上的时候认不认得出为什么。发出去的在 live-bytes.test.mjs。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createVoiceSession, listVoiceProfiles } from '../index.mjs'
import { failureCode } from './base.mjs'
import { startWsServer } from './testing/ws-server.mjs'

const live = (await listVoiceProfiles()).filter((p) => p.capabilities.speaks !== false)

test('名字是给人看的：各不相同，不带协议、委托、括号里的说明', () => {
  assert.equal(live.length, 11)
  assert.equal(new Set(live.map((p) => p.label)).size, live.length)
  for (const { label } of live) assert.doesNotMatch(label, /[（(]|Bidi|Client|Realtime API|WebSocket|协议|委托|函数/i, label)
})

test('先摆出来的四家，按这个次序；其余收在“更多”里', () => {
  assert.deepEqual(live.filter((p) => p.place).sort((a, b) => a.place - b.place).map((p) => p.id), ['moss-live', 'gemini-live', 'gpt-live', 'qwen-audio-live'])
})

test('接不上是为什么：握手时说的、配置之后说的，代号写在 code 里、只写在 type 里，都认得；同一家的，和听写说的一样', async (t) => {
  /** 握手就拒（状态码、正文），或者一收到配置就报错。回归成的代号。 */
  const why = async (id, [status, body]) => {
    const profile = live.find((p) => p.id === id)
    const server = await startWsServer({
      handshake: () => (status ? { reject: status, body } : null),
      onConnection(conn) {
        conn.onJson((m) => { if (/^session\.(?:update|start|create)$/.test(m.type)) conn.sendJson({ type: 'error', error: body }) })
        if (profile.connector === 'openai-realtime') conn.sendJson({ type: 'session.created', session: { id: 's' } })
      },
    })
    t.after(() => server.close())
    const err = await createVoiceSession(id, { profile, credentials: { apiKey: 'k' }, url: server.url, instructions: '', signal: AbortSignal.timeout(3000) }).catch((e) => e)
    return failureCode(err, profile.session.errors)
  }
  const BAILIAN = ['qwen-audio-live', 'qwen-audio-3.1-realtime-flash', 'qwen-audio-3.1-realtime-plus']
  for (const [ids, said, code] of [
    // insufficient_quota 在百炼只是太快，在 OpenAI 是没钱
    [BAILIAN, [429, { code: 'insufficient_quota', message: 'You exceeded your current request rate' }], 'busy'],
    [BAILIAN, [403, { code: 'AllocationQuota.FreeTierOnly', message: 'The free tier has been exhausted.' }], 'no_money'],
    [BAILIAN, [0, { type: 'invalid_request_error', code: 'ModelNotFound', message: 'nope' }], 'no_model'],
    [BAILIAN, [0, { type: 'invalid_request_error', code: 'Arrearage', message: 'Access denied' }], 'no_money'],
    [['stepaudio-3-realtime'], [429, { error: { type: 'project_credit_limit_exceeded', message: 'x' } }], 'no_money'],
    [['doubao-seed-realtime'], [0, { type: 'authentication_error', message: 'request rejected' }], 'bad_key'],
    [['doubao-seed-realtime'], [0, { type: 'authorization_error', message: 'service not opened' }], 'no_access'],
    [['doubao-seed-realtime'], [0, { type: 'rate_limit_error', message: 'too many requests' }], 'busy'],
    [['gpt-live', 'gpt-realtime-2.1'], [0, { type: 'insufficient_quota', message: 'You exceeded your current plan' }], 'no_money'],
    [['gpt-live', 'gpt-realtime-2.1'], [0, { type: 'rate_limit_error', code: 'slow_down', message: 'please wait' }], 'busy'],
    [['gpt-realtime-2.1'], [429, { error: { message: '很长的一段话。'.repeat(60), code: 'credit_balance_exhausted' } }], 'no_money'],
  ]) for (const id of ids) assert.equal(await why(id, said), code, `${id} ${JSON.stringify(said)}`)
})
