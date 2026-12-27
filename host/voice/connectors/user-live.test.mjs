/** 用户自己接的实时对话：models.json 里的一条补全成档案。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listVoiceProfiles, validateVoiceProfile } from '../index.mjs'
import { liveFromUserModel } from './user-live.mjs'

const builtin = await listVoiceProfiles()
const own = (id) => builtin.find((p) => p.id === id)
const MINE = { id: 'm_3c4d', kind: 'live', connection: 'c_9a1b', model: 'some-live-1', label: '我的 Live', capabilities: {}, tuning: {}, limits: {}, probed: {} }
const HOUSE = { vendor: 'compatible', name: '书房那台', baseUrl: 'http://localhost:8000/v1' }
const made = (more, connection = HOUSE) => liveFromUserModel({ ...MINE, ...more }, connection, builtin)

test('自己填地址的：没写的按 OpenAI Realtime 现在的写法，没写的能力一律当不会', () => {
  const profile = made({})
  validateVoiceProfile(profile)
  assert.deepEqual([profile.id, profile.label, profile.provider, profile.connector, profile.model, profile.tier, profile.verified], ['m_3c4d', '我的 Live', 'c_9a1b', 'openai-realtime', 'some-live-1', 'untested', null])
  assert.deepEqual([profile.session, profile.audio], [{ dialect: 'openai' }, { inputRate: 24000, outputRate: 24000 }])
  const { delegation, vision, ...can } = profile.capabilities
  assert.deepEqual([delegation, vision], ['tool', 'none'])
  assert.ok(Object.values(can).every((v) => v === false), JSON.stringify(can))
})

test('自己填地址的：接口样子、采样率、密钥怎么带、地址后面接什么，写了的照写的', () => {
  const profile = made({
    capabilities: { truncate: true },
    tuning: { dialect: 'openai-beta', inputRate: 16000, voice: 'alloy', endpoint: '/openai/v1/realtime', headers: { 'api-key': '$key' }, query: { model: '$model', 'api-version': '1' } },
  })
  validateVoiceProfile(profile)
  assert.deepEqual(profile.audio, { inputRate: 16000, outputRate: 24000 })
  assert.deepEqual(profile.session, { dialect: 'openai-beta', voice: 'alloy', endpoint: '/openai/v1/realtime', headers: { 'api-key': '$key' }, query: { model: '$model', 'api-version': '1' } })
  assert.equal(profile.capabilities.truncate, true)
})

test('自己填地址的只许写路径：写完整网址、// 开头的都不收，密钥会跟着去别的主机', () => {
  for (const endpoint of ['wss://evil.example/v1', 'WSS://evil.example/v1', 'https://evil.example']) assert.throws(() => made({ tuning: { endpoint } }), /只能写路径/)
  assert.throws(() => validateVoiceProfile(made({ tuning: { endpoint: '//evil.example/v1' } })), /别的主机/)
})

test('内置厂商：型号就是自带的那个，用自带的；别的型号借名字最像的那份，只换型号', () => {
  const at = (connection, model) => made({ connection, model }, null)
  assert.deepEqual(at('openai', 'gpt-live-1.2'), { ...own('gpt-live'), id: 'm_3c4d', label: '我的 Live' })
  for (const [connection, model, like] of [
    ['openai', 'gpt-realtime-3', 'gpt-realtime-2.1'], ['openai', 'gpt-live-1.3', 'gpt-live'], ['gemini', 'gemini-4-live', 'gemini-live'],
    ['qwen', 'qwen-audio-3.2-live', 'qwen-audio-live'], ['qwen', 'qwen3.8-omni-flash-realtime', 'qwen-audio-3.1-realtime-flash'], ['moss', 'moss-live-2', 'moss-live'],
    ['doubao', '1.4.0.0', 'doubao-seed-realtime'], ['xai', 'grok-voice-4', 'grok-voice-3'], ['stepfun', 'stepaudio-4-realtime', 'stepaudio-3-realtime'],
  ]) {
    const profile = at(connection, model)
    validateVoiceProfile(profile)
    assert.deepEqual([profile.model, profile.provider, profile.connector, profile.session], [model, own(like).provider, own(like).connector, own(like).session], model)
    assert.deepEqual([profile.capabilities.vision, profile.capabilities.textOnly, profile.place], ['none', false, undefined], '各个型号不一样的，不跟着借')
  }
})

test('没有实时对话的那家、连接已经没有了的，是 null', () => {
  assert.equal(made({ connection: 'deepseek' }, null), null)
  assert.equal(made({ connection: 'c_gone' }, null), null)
})
