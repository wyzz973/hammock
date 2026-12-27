import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SETTINGS, voiceEarFrom, voiceEarlyFrom } from './choices.mjs'

/** 边听边做、本机听写的两个开关（host/settings/choices.mjs）：voiceEarly、voiceEar。 */

test('边听边做：缺省开；设置写 false 或 HAMMOCK_VOICE_EARLY=0 关；环境变量优先', () => {
  assert.equal(DEFAULT_SETTINGS.voiceEarly, true)
  assert.equal(voiceEarlyFrom({}, {}), true)
  assert.equal(voiceEarlyFrom({ voiceEarly: false }, {}), false)
  assert.equal(voiceEarlyFrom({ voiceEarly: false }, { HAMMOCK_VOICE_EARLY: '1' }), true)
  assert.equal(voiceEarlyFrom({ voiceEarly: true }, { HAMMOCK_VOICE_EARLY: 'off' }), false)
  assert.equal(voiceEarlyFrom({ voiceEarly: true }, { HAMMOCK_VOICE_EARLY: 'maybe' }), true, '认不出的值当没设')
})

test('本机听写：缺省开；设置写 false 或 HAMMOCK_VOICE_EAR=0 关；开着时给出音频进程要的选项', () => {
  assert.equal(DEFAULT_SETTINGS.voiceEar, true)
  const on = voiceEarFrom({}, {})
  assert.deepEqual(on, { locale: 'zh-CN', endMs: 200 })
  assert.equal(voiceEarFrom({ voiceEar: false }, {}), null)
  assert.deepEqual(voiceEarFrom({ voiceEar: false }, { HAMMOCK_VOICE_EAR: '1' }), on)
  assert.equal(voiceEarFrom({}, { HAMMOCK_VOICE_EAR: 'off' }), null)
})
