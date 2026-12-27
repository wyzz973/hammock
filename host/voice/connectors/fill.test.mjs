/** 往空格子里填：填什么、去掉什么、发到哪儿、名字怎么给。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BEARER, faultIn, fill, termsOf, urlOf, valuesOf } from './fill.mjs'

test('空格子：有值的填上，没有值的整格去掉，去空了的那一层也去掉；false、null 是写明的，留着', () => {
  const shape = { a: '$model', b: 'Bearer $key', c: '$terms', d: { e: '$terms' }, f: ['$rate', '$terms'], g: true, h: false, i: null }
  assert.deepEqual(fill(shape, { key: 'K', model: 'm', rate: 16000 }), { a: 'm', b: 'Bearer K', f: [16000], g: true, h: false, i: null })
  assert.equal(fill({ c: '$terms' }, {}), undefined)
})

test('密钥：没写就是 Bearer，也能放在别的请求头、网址的参数里；没有密钥，那一格整个没有', () => {
  const of = (shape, apiKey) => fill(shape, valuesOf({ spec: {}, profile: { audio: {} }, credentials: { apiKey } }))
  assert.deepEqual(of(BEARER, 'K'), { Authorization: 'Bearer K' })
  assert.deepEqual(of({ 'api-key': '$key', 'X-Version': '2' }, 'K'), { 'api-key': 'K', 'X-Version': '2' })
  assert.deepEqual(of({ key: '$key', alt: 'ws' }, 'K'), { key: 'K', alt: 'ws' })
  for (const none of [null, undefined, '']) assert.deepEqual([of(BEARER, none), of({ key: '$key', alt: 'ws' }, none)], [undefined, { alt: 'ws' }])
})

test('往哪儿发：接在地址后面、接在主机后面、完整的网址；写成路径的，怎么写都在这一家的主机上', () => {
  for (const [endpoint, want] of [
    ['audio/x', 'https://a.example/b/v1/audio/x'], ['/ws', 'https://a.example/ws'], ['wss://c.example/s', 'wss://c.example/s'], ['realtime?intent=x', 'https://a.example/b/v1/realtime?intent=x'],
  ]) assert.equal(urlOf({ endpoint }, 'https://a.example/b/v1/'), want)
  for (const endpoint of ['//evil.example/x', '/\\evil.example', '\\\\evil.example', '@evil.example/x', '../../../x', '.evil.example', ':80/x']) assert.equal(new URL(urlOf({ endpoint }, 'https://a.example/b/v1')).host, 'a.example', endpoint)
})

test('写错的说得出来：不认识的空格子，看着是路径、其实是别的主机', () => {
  assert.equal(faultIn({ endpoint: '/v1/x', headers: { a: 'Token $key' }, form: { b: ['$terms'], c: '$audio' } }), null)
  for (const blank of ['$sound', '$locale']) assert.ok(faultIn({ endpoint: 'x', json: { a: { b: blank } } })?.includes(`不认识的空格子 ${blank}`), blank)
  for (const endpoint of ['//evil.example/x', '\\\\evil.example', '/\\evil.example']) assert.match(faultIn({ endpoint }), /指着别的主机/)
})

test('名字：不合这家规矩的丢掉，按它要的样子拼；一个不剩就不带', () => {
  const names = ['周牧野', 'Visual Studio Code', 'a<b', '换\n行', '一个长得超过十个字的名字啊']
  const rule = { without: '<', wideChars: 10 }
  assert.deepEqual(termsOf(names, rule), ['周牧野', 'Visual Studio Code'])
  assert.deepEqual(termsOf(names, { ...rule, words: 2 }), ['周牧野'])
  assert.deepEqual(termsOf(names, { ...rule, max: 1 }), ['周牧野'])
  assert.deepEqual(['json', 'weights'].map((as) => termsOf(['a', 'b'], { as, weight: 3 })), ['["a","b"]', { a: 3, b: 3 }])
  assert.equal(termsOf(['换\n行'], { as: 'json' }), '["换\\n行"]', '写成 JSON 的弄不坏请求，照带')
  assert.deepEqual([termsOf(['a<b'], rule), termsOf(['a'], undefined)], [undefined, undefined])
})

test('语言：多半只要 zh；写法不一样的查表，表里没有的不带', () => {
  const of = (locale, languages) => valuesOf({ spec: { languages }, profile: { audio: {} }, credentials: {}, locale }).language
  assert.deepEqual([of('zh-CN'), of('en-US'), of('zh-CN', { zh: 'cmn' }), of('zh-TW', { 'zh-TW': 'zht', zh: 'cmn' }), of('ja-JP', { zh: 'cmn' }), of(undefined)], ['zh', 'en', 'cmn', 'zht', undefined, undefined])
})

test('型号：这一段里写了用它的，没写用档案的', () => {
  const of = (spec) => valuesOf({ spec, profile: { model: 'big', audio: { inputRate: 24000 } }, credentials: {} })
  assert.deepEqual([of({}).model, of({ model: 'small' }).model, of({}).rate], ['big', 'small', 24000])
})
