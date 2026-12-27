import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LAUNCHER_BUNDLE_IDS } from '../core/product.mjs'
import { createUtteranceJudge } from '../models/judge.mjs'
import { until } from '../screen/testing/stub.mjs'
import { FakeScreenFeed, fakeShellPort } from '../voice/front/testing.mjs'
import { listVoiceProfiles } from '../voice/index.mjs'
import { FakeAudioPort } from '../voice/testing/fake-audio-port.mjs'
import { createVoiceFront } from './voice.mjs'

const SPEAKING = ['HAMMOCK_SCREEN_FEED_MODULE', 'HAMMOCK_JUDGE_MODULE']

/** 建一个语音前台，只建不起。swaps：换上的模块；一个函数的意思是载它的时候出错。 */
async function build(t, profileId, { swaps = {}, settings = {}, port = { send() {} } } = {}) {
  const loaded = [], said = []
  for (const kind of ['log', 'warn']) t.mock.method(console, kind, (...parts) => said.push(parts.join(' ')))
  const hooks = {
    value: () => '',
    async load(name) {
      loaded.push(name)
      if (typeof swaps[name] === 'function') swaps[name]()
      return swaps[name] ?? null
    },
  }
  const front = await createVoiceFront({ port, profileId, settings, hooks, localCommand: () => false })
  t.mock.restoreAll()
  return { front, loaded, said: said.join('\n') }
}

test('只听不说的：只载听要用的，看屏幕、判定的都不载，也不抱怨它们', async (t) => {
  const broken = Object.fromEntries(SPEAKING.map((name) => [name, () => { throw new Error('不该载') }]))
  const { front, loaded, said } = await build(t, 'on-device', { swaps: broken, settings: { voiceScreen: true } })
  assert.equal(typeof front.startListening, 'function')
  assert.deepEqual(loaded.sort(), ['HAMMOCK_AUDIO_MODULE', 'HAMMOCK_VOICE_MODULE'])
  assert.equal(said, '[host] 对话：on-device（看屏幕 关）')
})

test('会出声的：另外两样都载；判定建一次，先把连接连好', async (t) => {
  let prepared = 0
  const judge = Object.assign(async () => 'chat', { prepare: () => { prepared++ } })
  const { front, loaded, said } = await build(t, 'moss-live', { swaps: { HAMMOCK_JUDGE_MODULE: { createUtteranceJudge: async () => judge } }, settings: { voiceScreen: true } })
  assert.ok(front)
  assert.deepEqual(loaded.sort(), ['HAMMOCK_AUDIO_MODULE', ...SPEAKING, 'HAMMOCK_VOICE_MODULE'].sort())
  assert.equal(prepared, 1)
  assert.match(said, /^\[host\] 对话：moss-live（看屏幕 开，一句话的判定已接/)
})

test('会出声的少了哪样都照样能聊，说一声少了什么', async (t) => {
  const gone = () => { throw new Error('坏了') }
  const { front, said } = await build(t, 'moss-live', { swaps: Object.fromEntries(SPEAKING.map((name) => [name, gone])), settings: { voiceScreen: true } })
  assert.ok(front)
  for (const line of [/设置打开了看屏幕，但 .*screen.*坏了/, /想用一句话的判定，但 .*judge.*坏了/]) assert.match(said, line)
})

/** 点开一次对话，记下跟音频进程、语音模型各说了什么。connect 是假的那家：抛错就是接不上。 */
async function talk(t, profileId, { connect, ...options } = {}) {
  const port = fakeShellPort(), audio = new FakeAudioPort(), feed = new FakeScreenFeed(), asked = [], says = [], listeners = {}
  const swaps = {
    HAMMOCK_SCREEN_FEED_MODULE: { ScreenFeed: function ScreenFeed() { return feed } },
    HAMMOCK_AUDIO_MODULE: { AudioPort: function AudioPort() { return audio } },
    HAMMOCK_JUDGE_MODULE: { createUtteranceJudge: async () => { throw new Error('没有密钥') } },
    HAMMOCK_VOICE_MODULE: {
      listVoiceProfiles, listUserVoiceProfiles: async () => [{ ...(await listVoiceProfiles()).find((p) => p.id === 'gpt-realtime-2.1'), id: 'm_3c4d', label: '我的 Live' }],
      async createVoiceSession(id, { instructions, signal, setTimeout, clearTimeout, knows, ...rest }) {
        asked.push({ id, ...rest })
        await connect?.(id)
        return {
          on: (type, fn) => { listeners[type] = fn; return () => {} }, say: ({ text }) => { says.push(text) },
          appendAudio() {}, setMuted() {}, setNames() {}, note() {}, setVideo() {}, appendVideo() {}, video: rest.video ?? null, close: async () => {},
        }
      },
    },
  }
  const { front } = await build(t, profileId, { swaps, port, ...options })
  t.after(() => front.stop())
  t.mock.method(console, 'warn', () => {})
  front.start()
  port.emit({ type: 'hello', pid: 1, windowIds: ['9'] })
  port.emit({ type: 'voice', action: 'start' })
  await until(() => ['live', 'off'].includes(front.state) && port.last('voice'))
  return {
    front, port, audio, feed, asked, says,
    /** 它开口说了一句。 */
    speak: (itemId, text) => listeners.agent_text({ itemId, text, final: true }),
  }
}

test('没改过设置的：开麦、连接带的和从前一样，开着扬声器，不提他说哪种话', async (t) => {
  const { audio, asked, port } = await talk(t, 'gemini-live')
  const [{ method, ...started }] = audio.of('start')
  assert.deepEqual(started, { inputRate: 16000, outputRate: 24000, frameMs: 20 })
  assert.deepEqual(asked, [{ id: 'gemini-live' }])
  assert.equal(port.last('voice').quiet, undefined)
})

test('没有 voiceSound 的（从前自己写好 voiceProfile 的）：长的照旧让它整句说、说什么上什么字幕，换过听写语言也不告诉它；在设置里选过的，全文写在屏幕上，嘴上只说短的', async (t) => {
  const long = `采购部一共十二个人，${'这周休假的有两位，'.repeat(5)}其余都在`
  const run = async (settings) => {
    const { front, port, asked, says, speak } = await talk(t, 'gemini-live', { settings: { voiceLocale: 'en-US', ...settings } })
    front.send({ type: 'state', state: 'acting' })
    front.send({ type: 'done', summary: long })
    await until(() => says.length > 0)
    speak('a1', '一共十二个人')
    return { language: asked[0].language, short: /不超过 15 个字/.test(says[0]), whole: says[0].includes(long), captions: port.of('caption').map((m) => m.text) }
  }
  assert.deepEqual(await run({}), { language: undefined, short: false, whole: true, captions: ['一共十二个人'] })
  assert.deepEqual(await run({ voiceSound: true }), { language: 'en-US', short: true, whole: true, captions: [] })
})

test('voiceSound 关了：不开扬声器，能只要文字的就只要文字；改过说哪种话的，告诉它', async (t) => {
  const quiet = await talk(t, 'gpt-realtime-2.1', { settings: { voiceSound: false, voiceLocale: 'en-US' } })
  assert.equal(quiet.audio.of('start')[0].output, false)
  assert.deepEqual(quiet.asked, [{ id: 'gpt-realtime-2.1', language: 'en-US', textOnly: true }])
  assert.equal(quiet.port.last('voice').quiet, true)
  assert.deepEqual((await talk(t, 'gemini-live', { settings: { voiceSound: false } })).asked, [{ id: 'gemini-live' }], '它不能只要文字')
})

test('给它看屏幕时，引导和设置窗口开在最前面，画面也停着；自己把应用名单写空了的也一样', async (t) => {
  const { feed } = await talk(t, 'moss-live', { settings: { voiceScreen: true, voiceScreenPauseApps: ['com.example.vault'] } })
  await until(() => feed.of('start').length > 0)
  assert.deepEqual(feed.of('start')[0].pauseForApps, ['com.example.vault', ...LAUNCHER_BUNDLE_IDS])
  const none = await talk(t, 'moss-live', { settings: { voiceScreen: true, voiceScreenPauseApps: [] } })
  await until(() => none.feed.of('start').length > 0)
  assert.deepEqual(none.feed.of('start')[0].pauseForApps, LAUNCHER_BUNDLE_IDS)
})

test('用户自己接的对话也找得到', async (t) => {
  assert.deepEqual((await talk(t, 'm_3c4d')).asked, [{ id: 'm_3c4d' }])
})

test('接不上的：由自带的听写顶上，用他说的那种话听', async (t) => {
  const refuse = (id) => { if (id === 'gemini-live') throw Object.assign(new Error('不认这把密钥'), { code: 'VOICE_AUTH', status: 401 }) }
  const { front, asked, audio } = await talk(t, 'gemini-live', { connect: refuse, settings: { voiceLocale: 'en-US' } })
  await until(() => front.state === 'live')
  assert.deepEqual(asked.map(({ id, language }) => [id, language]), [['gemini-live', undefined], ['on-device', 'en-US']])
  assert.equal(audio.of('start').at(-1).ear.locale, 'en-US')
})

test('判定出错：日志里只写代号，接口的原话不写，里面可能引着他说的话', async (t) => {
  const refuse = async (url, { body }) => new Response(JSON.stringify({ error: { message: `cannot parse: ${/我晚点到/.exec(body)}` } }), { status: 400 })
  let judge
  await build(t, 'moss-live', { swaps: { HAMMOCK_JUDGE_MODULE: { createUtteranceJudge: async (id, options) => (judge = await createUtteranceJudge(id, { ...options, fetch: refuse, provider: { baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'not-a-key' } })) } } })
  const warned = t.mock.method(console, 'warn', () => {})
  assert.equal(await judge('给小明发消息说我晚点到'), 'chat')
  assert.deepEqual(warned.mock.calls.map((c) => c.arguments.join(' ')), ['[voice] 判定出错：bad_request HTTP_400'])
})

test('接不上的：没有这个档案、模块坏了，说清楚，主机照常起', async (t) => {
  const lost = await build(t, 'no-such')
  assert.equal(lost.front, null)
  assert.match(lost.said, /对话没接：没有这个语音档案：no-such（已有：.*on-device/)
  const broken = await build(t, 'on-device', { swaps: { HAMMOCK_AUDIO_MODULE: () => { throw new Error('坏了') } } })
  assert.equal(broken.front, null)
  assert.match(broken.said, /对话没接（语音档案 on-device）：.*audio.*坏了/)
})
