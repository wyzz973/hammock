import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_EAR_PROFILE, DEFAULT_SETTINGS, DEFAULT_VOICE_SCREEN_PAUSE_APPS, voiceJudgeProfileFrom, voiceProfileFrom, voiceScreenFrom } from '../settings/choices.mjs'

/**
 * 对话相关的设置（host/settings/choices.mjs）：voiceProfile、voiceScreen、voiceScreenPauseApps、voiceJudgeProfile。环境变量优先。
 */

test('设置的缺省值：耳朵没写、不看屏幕；暂停名单缺省是常见的密码管理器和“钥匙串访问”', () => {
  assert.equal(DEFAULT_SETTINGS.voiceProfile, null)
  assert.equal(DEFAULT_SETTINGS.voiceScreen, false)
  assert.equal(DEFAULT_SETTINGS.voiceScreenPauseApps, null)
  assert.ok(DEFAULT_VOICE_SCREEN_PAUSE_APPS.includes('com.apple.keychainaccess'))
  assert.ok(DEFAULT_VOICE_SCREEN_PAUSE_APPS.includes('com.1password.1password'))
})

test('语音档案：环境变量 HAMMOCK_VOICE_PROFILE 优先，其次设置里的 voiceProfile；空白算没有，用缺省的耳朵；off 是不要', () => {
  assert.equal(voiceProfileFrom({ voiceProfile: 'qwen-audio-live' }, {}), 'qwen-audio-live')
  assert.equal(voiceProfileFrom({ voiceProfile: 'qwen-audio-live' }, { HAMMOCK_VOICE_PROFILE: ' moss-live ' }), 'moss-live')
  assert.equal(voiceProfileFrom({ voiceProfile: '  ' }, { HAMMOCK_VOICE_PROFILE: '' }), DEFAULT_EAR_PROFILE)
  assert.equal(voiceProfileFrom({}, {}), DEFAULT_EAR_PROFILE)
  assert.equal(voiceProfileFrom({ voiceProfile: 'off' }, {}), null)
  assert.equal(voiceProfileFrom(null, { HAMMOCK_VOICE_PROFILE: 'x' }), 'x')
})

test('看屏幕：HAMMOCK_VOICE_SCREEN（1/0）优先，其次 voiceScreen（必须是 true）；暂停名单没写时用缺省的', () => {
  assert.deepEqual(voiceScreenFrom({}, {}), { enabled: false, pauseForApps: [...DEFAULT_VOICE_SCREEN_PAUSE_APPS] })
  assert.equal(voiceScreenFrom({ voiceScreen: true }, {}).enabled, true)
  assert.equal(voiceScreenFrom({ voiceScreen: 'yes' }, {}).enabled, false, '只认布尔的 true')
  assert.equal(voiceScreenFrom({ voiceScreen: false }, { HAMMOCK_VOICE_SCREEN: '1' }).enabled, true)
  assert.equal(voiceScreenFrom({ voiceScreen: true }, { HAMMOCK_VOICE_SCREEN: '0' }).enabled, false)
  assert.equal(voiceScreenFrom({ voiceScreen: true }, { HAMMOCK_VOICE_SCREEN: '' }).enabled, true, '空的环境变量算没设')
  assert.deepEqual(voiceScreenFrom({ voiceScreenPauseApps: ['com.example.vault', ' ', 3] }, {}).pauseForApps, ['com.example.vault'])
  assert.deepEqual(voiceScreenFrom({ voiceScreenPauseApps: [] }, {}).pauseForApps, [], '显式写空名单就是不按应用暂停')
})

test('判定用的档案：HAMMOCK_JUDGE_PROFILE 优先，其次 voiceJudgeProfile；都没有时交给判定模块用它自己的缺省', () => {
  assert.equal(DEFAULT_SETTINGS.voiceJudgeProfile, null)
  assert.equal(voiceJudgeProfileFrom({}, {}), undefined)
  assert.equal(voiceJudgeProfileFrom({ voiceJudgeProfile: ' deepseek-flash ' }, {}), 'deepseek-flash')
  assert.equal(voiceJudgeProfileFrom({ voiceJudgeProfile: 'deepseek-flash' }, { HAMMOCK_JUDGE_PROFILE: 'other' }), 'other')
})
