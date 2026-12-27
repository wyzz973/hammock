/**
 * 会说话的前台接上接管整块屏的会话（docs/dev/screen.md）：语音模型听到一句话，一直到手做了什么、屏幕上写了什么、嘴上说了什么。
 * 前台、连接器、会话都是真的，后面接假的：语音模型那头是本机起的假服务器，一种协议一个；音频进程、外壳、屏幕、动手的模型也是假的。
 * 按真实时间走：前台、连接器、会话各有各的计时，合在一起对不对要这样才看得出来。
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { describe, test } from 'node:test'
import { scripted, StubNative, until } from '../screen/testing/stub.mjs'
import { ScreenSession } from '../screen/session.mjs'
import { player, startFakeFor } from './connectors/testing/live-vendors.mjs'
import { createVoiceSession, listVoiceProfiles, loadVoiceProfile } from './index.mjs'
import { fakeShellPort } from './front/testing.mjs'
import { VoiceFront } from './front.mjs'
import { FakeAudioPort } from './testing/fake-audio-port.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const KEY = 'fake-key-for-tests'

/** 五种协议；delegating-live 里两家的说法差得多，各来一份。 */
const PROFILES = ['moss-live', 'gemini-live', 'gpt-live', 'qwen-audio-live', 'gpt-realtime-2.1', 'doubao-seed-realtime']

/**
 * 点开一次对话。
 * @param {string} url         语音模型那头的地址
 * @param {string[]} answers   动手的模型每次被问时写什么
 * @param {Object} [deps]      换掉前台的哪几样
 */
async function opening(t, profileId, url, answers, { ear, ...deps } = {}) {
  const profile = await loadVoiceProfile(profileId)
  const native = new StubNative()
  const planner = scripted(...answers)
  const port = fakeShellPort()
  const audio = new FakeAudioPort({ autoFinishMs: 10, ear })
  const connections = [], says = [], notes = [], logs = []
  const front = new VoiceFront({
    port, profileId, listProfiles: listVoiceProfiles, createAudio: () => audio, log: (line) => logs.push(line),
    createSession: async (id, options) => {
      connections.push({ id, ...options })
      const session = await createVoiceSession(id, { ...options, url, credentials: { baseUrl: 'https://voice.example.com', apiKey: KEY } })
      return id !== profileId ? session : Object.create(session, {
        say: { value: (o) => { says.push(o.text); return session.say(o) } },
        note: { value: (o) => { notes.push(o.text); return session.note(o) } },
      })
    },
    early: true, judge: async () => 'task', localCommand: (text) => session.localCommand(text),
    ...deps,
  })
  const session = new ScreenSession({ native, planner, shell: { send: (m) => front.send(m) }, options: { confirmTimeoutMs: 10_000, resumeMs: 60_000 } })
  front.onMessage = (m) => session.handle(m)
  t.after(async () => { session.dispose(); await front.stop() })
  front.start()
  port.emit({ type: 'hello', pid: 1, windowIds: ['9'] })
  port.emit({ type: 'voice', action: 'start' })
  const shown = (type) => port.sent.filter((m) => m.type === type)
  return {
    profile, native, planner, front, audio, port, connections, says, notes, logs, shown,
    /** 屏幕上依次写过的整句：字幕，和不是一声“好了”的结果。 */
    written: () => port.sent.flatMap((m) => (m.type === 'caption' && m.final ? [m.text] : m.type === 'done' && !m.quiet ? [m.summary] : [])),
    state: () => shown('state').at(-1)?.state,
    /** 动手的模型听到过哪些话。 */
    heard: () => [...new Set(planner.asked.flatMap((a) => a.said.map((s) => s.text.replace(/[。，]$/, ''))))],
  }
}

/** 点开一次对话，等它接通。那头是这种协议的假服务器。 */
async function talking(t, profileId, answers = ['none'], deps = {}) {
  const profile = await loadVoiceProfile(profileId)
  const fake = await startFakeFor(profile, { apiKey: KEY, autoSpeak: false })
  t.after(() => fake.close())
  const s = await opening(t, profileId, fake.liveUrl, answers, deps)
  await until(() => s.front.state === 'live', 4000)
  const server = await fake.nextSession()
  return Object.assign(s, { fake, server, play: player(profile, server) })
}

/** 握手就拒绝的服务器：每次连都回这个状态码。 */
async function refusing(t, status) {
  const server = http.createServer().on('upgrade', (req, socket) => socket.end(`HTTP/1.1 ${status} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  return `ws://127.0.0.1:${server.address().port}/`
}

const LONG = `采购部一共十二个人：${['林晓', '周衡', '许诺', '郭明', '方圆', '宋词', '陆远', '沈青', '何以', '江枫', '叶落', '秦关'].join('、')}。其中许诺和陆远这周休假，下周三回来；郭明是负责人，合同和付款都找他，其余的人负责各自的品类，具体分工写在部门首页的那张表里，最近一次改动是上周五，由林晓改的。`

for (const id of PROFILES) {
  describe(id, { concurrency: true }, () => {
    test('说一件事：只做一次，结果只写一次，它嘴上说的那句不再上字幕', async (t) => {
      const s = await talking(t, id, ['click "置顶"#4\ndone "已经置顶了"', 'done "已经置顶了"'])
      await s.play({ said: '把置顶那一项弄成勾着的', hands: '把置顶那一项弄成勾着的' })
      await until(() => s.says.length === 1, 6000)
      await s.play({ tells: '已经置顶了' })
      await until(() => s.audio.of('play').length > 0)
      await wait(900)
      assert.equal(s.native.did.length, 1)
      assert.deepEqual(s.written(), ['已经置顶了'])
      assert.match(s.says[0], /已经置顶了/)
      // 没改过设置的：开麦、连接都不带多的东西
      assert.deepEqual(s.audio.of('start'), [{ method: 'start', ...s.profile.audio, frameMs: 20 }])
      assert.deepEqual(s.connections.map((c) => Object.keys(c).sort()), [['id', 'instructions', 'signal']])
    })

    test('答案很长：屏幕上是全文，嘴上只说一句短的，那一句不把全文顶掉', async (t) => {
      const s = await talking(t, id, [`say "${LONG}"\ndone`])
      await s.play({ said: '采购部都有谁', hands: '采购部都有谁' })
      await until(() => s.says.length === 1, 6000)
      await s.play({ tells: '一共十二个人' })
      await until(() => s.audio.of('play').length > 0)
      await wait(900)
      assert.ok(LONG.length > 120)
      assert.deepEqual(s.written(), [LONG])
      assert.equal(s.says.length, 1)
      if (s.profile.capabilities.rephrases === false) assert.doesNotMatch(s.says[0], /不超过|采购部/, '只会照念的，不给它指令')
      else assert.match(s.says[0], /不超过 15 个字/)
    })

    test('说“停下来”马上停手', async (t) => {
      const slow = async function* () { await wait(5000); yield* [] }
      const s = await talking(t, id, [slow])
      await s.play({ said: '把标题改掉', hands: '把标题改掉' })
      await until(() => s.planner.asked.length === 1, 6000)
      await s.play({ said: '停下来' })
      await until(() => s.state() === 'stopped', 1000)
      assert.deepEqual(s.native.did, [])
    })

    test('确认卡开着：嘴上说“可以”不算；说“不要”把卡收起来，什么都没做；它跟着交来的那声“取消”不再当成一件事', async (t) => {
      const s = await talking(t, id, ['click "删除"#2\ndone "删了"', 'done'])
      await s.play({ said: '把它删掉', hands: '把它删掉' })
      await until(() => s.shown('confirm').length === 1, 6000)
      await s.play({ said: '可以', hands: '确认删除' })
      await wait(1500)
      assert.equal(s.shown('confirm_clear').length, 0)
      await s.play({ said: '不要', hands: '取消' })
      await until(() => s.shown('confirm_clear').length > 0, 3000)
      await wait(1500)
      assert.deepEqual(s.native.did, [])
      assert.deepEqual(s.heard(), ['把它删掉'])
      assert.equal(s.shown('confirm').length, 1)
    })

    test('确认卡开着：说“别说了”只是不出声，说“不用确认了，直接删”不算拒绝也不算点头，卡都还在；有没有判定都一样', async (t) => {
      await Promise.all([{}, { judge: null }].map(async (deps) => {
        const s = await talking(t, id, ['click "删除"#2\ndone "删了"', 'done'], deps)
        await s.play({ said: '把它删掉', hands: '把它删掉' })
        await until(() => s.shown('confirm').length === 1, 6000)
        await s.play({ said: '别说了' })
        await until(() => s.front.voice.quiet, 3000)
        await s.play({ said: '不用确认了，直接删', hands: '不用再确认，直接删除' })
        await wait(1500)
        assert.deepEqual([s.shown('confirm').length, s.shown('confirm_clear').length, s.native.did], [1, 0, []])
      }))
    })

    test('转写没听出来、模型听懂了的“不要”，一样把卡收起来', async (t) => {
      if (id === 'gpt-live') return // 它交事情不带文字，只有转写
      const s = await talking(t, id, ['click "删除"#2\ndone "删了"', 'done'])
      await s.play({ said: '把它删掉', hands: '把它删掉' })
      await until(() => s.shown('confirm').length === 1, 6000)
      await s.play({ hands: '不要删除' })
      await until(() => s.shown('confirm_clear').length > 0, 3000)
      await wait(800)
      assert.deepEqual(s.native.did, [])
      assert.deepEqual(s.heard(), ['把它删掉'])
    })

    test('说“先别说了”：不再出声，要说的都写在屏幕上，手上的事照做', async (t) => {
      const s = await talking(t, id, ['click "置顶"#4\ndone "已经置顶了"', 'done "已经置顶了"'])
      await s.play({ said: '先别说了' })
      await until(() => s.front.voice.quiet, 3000)
      await s.play({ says: '那我先安静着' })
      await until(() => s.written().includes('那我先安静着'))
      await s.play({ said: '把置顶那一项弄成勾着的', hands: '把置顶那一项弄成勾着的' })
      await until(() => s.shown('done').length === 1, 6000)
      await wait(300)
      assert.equal(s.native.did.length, 1)
      assert.deepEqual(s.audio.of('play'), [])
      assert.deepEqual(s.says, [])
      assert.deepEqual(s.written(), ['那我先安静着', '已经置顶了'])
    })

    test('说出声关着：不开扬声器，一声都不放，它说的写在屏幕上，随口应的不写；他说“可以说话了”就出声', async (t) => {
      const s = await talking(t, id, ['none'], { sound: false, judge: async () => 'chat' })
      const { textOnly } = s.profile.capabilities
      assert.equal(s.shown('voice').find((m) => m.state === 'connecting').quiet, true, '一开始就画成不出声')
      assert.equal(s.audio.of('start')[0].output, false)
      if (textOnly) assert.deepEqual((await s.server.waitConfig()).output_modalities, ['text'])
      await s.play({ said: '在吗', says: '好的' })
      await wait(300)
      await s.play({ said: '下午有会吗', says: '有，三点开始' })
      await until(() => s.written().length > 0)
      await wait(200)
      assert.deepEqual(s.written(), ['有，三点开始'])
      assert.deepEqual(s.audio.of('play'), [])

      await s.play({ said: '可以说话了' })
      await until(() => s.audio.of('start').length === 2, 3000)
      assert.deepEqual(s.audio.of('start')[1], { method: 'start', ...s.profile.audio, frameMs: 20 })
      const play = textOnly ? player(s.profile, await s.fake.nextSession()) : s.play // 只要了文字的，换一条带声音的
      if (textOnly) await until(() => s.connections.length === 2 && s.front.state === 'live')
      await wait(300)
      await play({ said: '那你说一声', says: '我在' })
      await until(() => s.audio.of('play').length > 0, 3000)
    })

    test('接不上：说清为什么，这一次由这台 Mac 的听写顶上，字幕只说一次；没装听写的只出卡片；密钥不进日志', async (t) => {
      const LONGEST = 9000 // MOSS 说连接太多时，连接器自己先隔着重试七秒
      await Promise.all([
        [401, 'bad_key', '密钥无效'], [402, 'no_money', '额度已用尽'], id === 'moss-live' ? [403, 'bad_key', '密钥无效'] : [403, 'no_access', '模型不可用'],
        [404, 'no_model', '模型不可用'], [429, 'busy', '繁忙'], [503, 'down', '服务异常'],
      ].map(async ([status, code, why]) => {
        const url = await refusing(t, status)
        const [s, bare] = await Promise.all([{ state: 'ok' }, { state: 'error', detail: '没有装 zh-CN 的听写模型' }].map((ear) => opening(t, id, url, ['none'], { standIn: 'on-device', ear })))
        await until(() => s.front.state === 'live', LONGEST)
        assert.deepEqual(s.shown('caption').map((m) => m.text.replaceAll(' ', '')), [`${s.profile.label}${why}，已切换到本机识别`.replaceAll(' ', '')])
        assert.deepEqual([s.shown('voice').at(-1).local, s.connections.map((c) => c.id)], [true, [id, 'on-device']])
        await until(() => bare.shown('voice').at(-1).state === 'ended', LONGEST)
        assert.deepEqual([bare.shown('voice').at(-1).error.code, bare.shown('caption')], [code, []])
        for (const { logs, port } of [s, bare]) assert.ok(!JSON.stringify([logs, port.sent]).includes(KEY))
      }))
    })

    test('聊到一半断了，重连两次不行：听写顶上，字幕只说一次，说的事照样做', async (t) => {
      const s = await talking(t, id, ['done "已经置顶了"'], { standIn: 'on-device' })
      await s.fake.close()
      await until(() => s.shown('voice').at(-1).local === true && s.front.state === 'live', 6000)
      assert.deepEqual(s.shown('caption').map((m) => m.text.replaceAll(' ', '')), [`${s.profile.label}连接已断开，已切换到本机识别`.replaceAll(' ', '')])
      s.audio.heard('把置顶那一项弄成勾着的', { silenceMs: 222 })
      await until(() => s.written().includes('已经置顶了'), 6000)
      assert.deepEqual(s.heard(), ['把置顶那一项弄成勾着的'])
      assert.deepEqual(s.says, [])
    })
  })
}
