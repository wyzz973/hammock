import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CAREFUL_PROFILE, DEFAULT_SETTINGS, DEFAULT_VOICE_SCREEN_PAUSE_APPS, screenCarefulFrom, screenHiddenAppsFrom, screenKeepAwakeFrom, screenSearchUrlFrom, voiceEarFrom, voiceProfileFrom } from './choices.mjs'

/** 看屏幕、动手的几个设置（docs/dev/screen.md）：screenProfile、screenHiddenApps 这些，和缺省的语音档案。 */

test('看得更准的那个模型：没写就看有没有密钥，off 是不用，环境变量优先', () => {
  assert.equal(DEFAULT_SETTINGS.screenCarefulProfile, null)
  assert.equal(screenCarefulFrom({}, {}), null)
  assert.equal(screenCarefulFrom({}, {}, { hasKey: true }), DEFAULT_CAREFUL_PROFILE)
  assert.equal(screenCarefulFrom({ screenCarefulProfile: 'off' }, {}, { hasKey: true }), null)
  assert.equal(screenCarefulFrom({ screenCarefulProfile: 'grok-4.7' }, {}, { hasKey: true }), 'grok-4.7')
  assert.equal(screenCarefulFrom({ screenCarefulProfile: 'grok-4.7' }, { HAMMOCK_SCREEN_CAREFUL: 'none' }, { hasKey: true }), null)
})

test('没写语音档案就用 MOSS 听写，能改回只用本机，写 off 是不要', () => {
  assert.equal(voiceProfileFrom({}, {}), 'moss-ear')
  assert.equal(voiceProfileFrom({ voiceProfile: 'on-device' }, {}), 'on-device')
  assert.equal(voiceProfileFrom({}, { HAMMOCK_VOICE_PROFILE: 'on-device' }), 'on-device')
  assert.equal(voiceProfileFrom({ voiceProfile: 'moss-live' }, {}), 'moss-live')
  assert.equal(voiceProfileFrom({ voiceProfile: 'off' }, {}), null)
  assert.equal(voiceProfileFrom({ voiceProfile: 'moss-live' }, { HAMMOCK_VOICE_PROFILE: 'off' }), null)
})

test('不进画面的应用：缺省是密码管理器；写了就照写的，空的名单是都让看', () => {
  assert.deepEqual(screenHiddenAppsFrom({}), [...DEFAULT_VOICE_SCREEN_PAUSE_APPS])
  assert.deepEqual(screenHiddenAppsFrom({ screenHiddenApps: [' com.example.diary ', 3, ''] }), ['com.example.diary'])
  assert.deepEqual(screenHiddenAppsFrom({ screenHiddenApps: [] }), [])
})

test('上网搜用的网址：环境变量优先；没有 %s、不是网址的不用', () => {
  assert.equal(screenSearchUrlFrom({}, {}), null)
  assert.equal(screenSearchUrlFrom({ screenSearchUrl: 'https://find.example/s?wd=%s' }, {}), 'https://find.example/s?wd=%s')
  assert.equal(screenSearchUrlFrom({ screenSearchUrl: 'https://a.example/?q=%s' }, { HAMMOCK_SEARCH_URL: 'https://b.example/?q=%s' }), 'https://b.example/?q=%s')
  for (const bad of ['https://find.example/', 'file:///etc/%s', 'javascript:%s', 'find.example/%s', 7]) assert.equal(screenSearchUrlFrom({ screenSearchUrl: bad }, {}), null, String(bad))
})

test('听写听哪种话：缺省中文，写了就用写的，写得不像的不用', () => {
  assert.equal(voiceEarFrom(DEFAULT_SETTINGS, {}).locale, 'zh-CN')
  assert.equal(voiceEarFrom({ voiceLocale: 'en-US' }, {}).locale, 'en-US')
  assert.equal(voiceEarFrom({ voiceLocale: 'en-US' }, { HAMMOCK_VOICE_LOCALE: 'ja-JP' }).locale, 'ja-JP')
  assert.equal(voiceEarFrom({ voiceLocale: '中文' }, {}).locale, 'zh-CN')
})

test('干活时屏幕不睡：缺省不睡，设置里或者环境变量里关得掉', () => {
  assert.equal(screenKeepAwakeFrom({}, {}), true)
  assert.equal(screenKeepAwakeFrom(null, {}), true)
  assert.equal(screenKeepAwakeFrom({ screenKeepAwake: false }, {}), false)
  assert.equal(screenKeepAwakeFrom({}, { HAMMOCK_KEEP_AWAKE: '0' }), false)
  assert.equal(screenKeepAwakeFrom({ screenKeepAwake: false }, { HAMMOCK_KEEP_AWAKE: '1' }), true)
})
