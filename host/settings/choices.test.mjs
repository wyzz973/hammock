import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as choices from './choices.mjs'

/** 设置窗口能改的那几项：写的是什么、谁定的、实际用的是什么。取值的老规矩由 ../config-today.test.mjs 对着标准答案查。 */
const { DEFAULT_SETTINGS, SETTABLE, choiceOf } = choices

test('能改的就是约定第 5 节那十二个，一个不多', () => {
  assert.deepEqual(Object.keys(SETTABLE).sort(), [
    'checkUpdates', 'screenCarefulProfile', 'screenHiddenApps', 'screenKeepAwake', 'screenProfile', 'screenSearchUrl', 'screenStandbyProfile',
    'systemCertificates', 'systemProxy', 'voiceLocale', 'voiceProfile', 'voiceSound',
  ])
  for (const key of ['systemProxy', 'systemCertificates', 'checkUpdates', 'voiceSound']) assert.ok(!(key in DEFAULT_SETTINGS), `${key} 不能混进 loadConfig() 的样子里`)
})

test('环境变量定死的盖过文件；空白的不算；没写、写得不对的都是缺省', () => {
  const stored = { screenProfile: ' gpt-6.2-astra ', screenCarefulProfile: 'NONE', screenKeepAwake: 'false', voiceLocale: '中文' }
  assert.deepEqual(choiceOf('screenProfile', stored, {}), { value: 'gpt-6.2-astra', from: 'config' })
  assert.deepEqual(choiceOf('screenProfile', stored, { HAMMOCK_SCREEN_PROFILE: 'grok-4.7' }), { value: 'grok-4.7', from: 'env' })
  assert.deepEqual(choiceOf('screenProfile', stored, { HAMMOCK_SCREEN_PROFILE: ' ' }), { value: 'gpt-6.2-astra', from: 'config' })
  assert.deepEqual(choiceOf('screenCarefulProfile', stored, {}), { value: 'off', from: 'config' })
  assert.deepEqual(choiceOf('screenKeepAwake', stored, {}), { value: null, from: 'default' })
  assert.deepEqual(choiceOf('screenKeepAwake', {}, { HAMMOCK_KEEP_AWAKE: '0' }), { value: false, from: 'env' })
  assert.deepEqual(choiceOf('voiceLocale', stored, {}), { value: null, from: 'default' })
})

test('说的“实际用的”和主机自己取的是同一个，写错了也一样', () => {
  const same = { screenHiddenApps: 'screenHiddenAppsFrom', screenSearchUrl: 'screenSearchUrlFrom', screenKeepAwake: 'screenKeepAwakeFrom', voiceSound: 'voiceSoundFrom' }
  const written = [undefined, null, false, true, 'false', 7, [], ['com.example.diary', 3], 'https://find.example/s?q=%s', 'https://find.example/']
  for (const env of [{}, { HAMMOCK_KEEP_AWAKE: '0', HAMMOCK_SEARCH_URL: 'https://env.example/?q=%s', HAMMOCK_VOICE_LOCALE: 'ja-JP' }]) {
    for (const value of written) {
      for (const [key, from] of Object.entries(same)) assert.deepEqual(SETTABLE[key].using({ [key]: value }, env), choices[from]({ [key]: value }, env), `${key} ${JSON.stringify(value)}`)
      assert.equal(SETTABLE.voiceLocale.using({ voiceLocale: value }, env), choices.voiceEarFrom({ voiceLocale: value }, env).locale)
    }
  }
})

test('说出声：没写、写得不对的都是出声，和以前一样；只有写了 false 才不出', () => {
  for (const settings of [undefined, {}, { voiceSound: null }, { voiceSound: 'false' }, { voiceSound: true }]) assert.equal(choices.voiceSoundFrom(settings), true)
  assert.equal(choices.voiceSoundFrom({ voiceSound: false }), false)
})

test('每句话要不要先判定一下：听写从来不用；对话里，照转写抢跑的才用', () => {
  const of = (dispatch, speaks) => choices.usesJudge({ dispatch, capabilities: { speaks } })
  assert.deepEqual([of('transcript'), of('handover'), of()], [true, false, false])
  assert.equal(of('transcript', false), false)
  assert.equal(choices.usesJudge(null), false, '读不到档案的，不用')
})
