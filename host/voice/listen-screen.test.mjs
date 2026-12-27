/**
 * 只听不说的前台接上接管整块屏的会话（docs/dev/screen.md 第 4、6 节）：从听写出来的字，一直到手做了什么。
 * 前台、连接器、会话都是真的；音频进程、外壳、屏幕、模型是假的。按真实时间走：两边各有各的计时，合在一起对不对要这样才看得出来。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { scripted, StubNative, until } from '../screen/testing/stub.mjs'
import { ScreenSession } from '../screen/session.mjs'
import { createVoiceSession, listVoiceProfiles } from './index.mjs'
import { fakeShellPort } from './front/testing.mjs'
import { VoiceFront } from './front.mjs'
import { FakeAudioPort } from './testing/fake-audio-port.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function listening(t, ...answers) {
  const native = new StubNative()
  const planner = scripted(...answers)
  const port = fakeShellPort()
  const audio = new FakeAudioPort()
  const front = new VoiceFront({
    port, profileId: 'on-device', createSession: createVoiceSession, listProfiles: listVoiceProfiles, createAudio: () => audio, log: () => {},
    localCommand: (text) => session.localCommand(text),
  })
  const session = new ScreenSession({ native, planner, shell: { send: (m) => front.send(m) }, options: { confirmTimeoutMs: 10_000, resumeMs: 60_000 } })
  const ends = []
  session.on('idle', (e) => ends.push(e.outcome))
  front.onMessage = (m) => session.handle(m)
  t.after(async () => { session.dispose(); await front.stop() })
  front.start()
  port.emit({ type: 'hello', pid: 1, windowIds: ['9'] })
  await front.startListening()
  await until(() => front.state === 'live')
  let n = 0
  return {
    native, planner, front, ends,
    shown: (type) => port.sent.filter((m) => m.type === type),
    /** 每次问模型时给它的话；前面带“…”的是还没说完。 */
    asked: () => planner.asked.map((a) => a.said.map((s) => `${s.final ? '' : '…'}${s.text}`)),
    /** 说一段，停下 0.22 秒后定稿。没定稿的字先到。 */
    async say(...pieces) {
      for (const text of pieces) {
        audio.speaking(true)
        await wait(60)
        audio.heard(text, { final: false, n })
        audio.speaking(false)
        await wait(22)
        audio.heard(text, { n: n++, silenceMs: 222 })
        await wait(120)
      }
    },
  }
}

describe('听到的话，手上做了什么', { concurrency: true }, () => {
  test('说一句：停下来就开始做，说完了不重新问，只做一遍', async (t) => {
    const s = await listening(t, 'click "置顶"#4\ndone "好了"', 'done "好了"')
    await s.say('把置顶那一项弄成勾着的') // 本机自己认不出来的说法（host/screen/quick.mjs），要问模型
    await until(() => s.native.did.length === 1)
    assert.deepEqual(s.asked()[0], ['…把置顶那一项弄成勾着的'], '还没说完就开始了')
    await until(() => s.ends.length)
    await wait(700)
    assert.deepEqual(s.ends, ['done'])
    assert.equal(s.native.did.length, 1)
    assert.equal(s.shown('done')[0].summary, '好了')
    assert.deepEqual(s.shown('voice_text').at(-1), { type: 'voice_text', text: '把置顶那一项弄成勾着的。', final: true, turnId: '1' })
  })

  test('嗯一声：不看屏幕，也不问模型', async (t) => {
    const s = await listening(t, 'none')
    await s.say('嗯')
    await wait(800)
    assert.equal(s.planner.asked.length, 0)
    assert.ok(!s.native.calls.some((c) => c.method === 'lookScreen'))
  })

  test('做到一半说“停”，马上停手；说“继续”接着做', async (t) => {
    const slow = async function* () { await wait(600); yield* [] }
    const s = await listening(t, slow, 'say "接着做了"\ndone')
    await s.say('把标题改掉')
    await until(() => s.planner.asked.length === 1)
    await s.say('停')
    await until(() => s.shown('state').at(-1)?.state === 'stopped')
    assert.deepEqual(s.native.did, [])
    await wait(700)
    await s.say('继续')
    await until(() => s.shown('caption').some((m) => m.text === '接着做了'), 4000)
    assert.equal(s.planner.asked.length, 2)
  })

  test('收不回来的要他点头：嘴上说“可以”不算，说“不要”把卡收起来，什么都没做', async (t) => {
    const s = await listening(t, 'click "删除"#2\ndone "删了"')
    await s.say('把它删掉')
    await until(() => s.shown('confirm').length === 1, 4000)
    await s.say('可以')
    await until(() => s.shown('caption').some((m) => /卡片上点按确认/.test(m.text)))
    assert.deepEqual(s.native.did, [])
    await wait(700)
    await s.say('不要')
    await until(() => s.shown('confirm_clear').length > 0, 4000)
    assert.deepEqual(s.native.did, [])
  })

  test('它在屏幕上问了一句，回答“可以”照样交给它', async (t) => {
    const s = await listening(t, 'say "要现在保存吗？"\ndone', 'click "保存"#1\ndone "存好了"', 'done "存好了"')
    await s.say('帮我看看要不要保存')
    await until(() => s.shown('caption').some((m) => /要现在保存吗/.test(m.text)), 4000)
    await until(() => s.ends.length === 1)
    await wait(700)
    await s.say('可以')
    await until(() => s.ends.length === 2, 4000)
    assert.equal(s.native.did.length, 1)
  })
})
