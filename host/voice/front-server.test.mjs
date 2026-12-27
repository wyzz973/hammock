import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { REPO, SCREEN_STUB, readLines, startHost, until } from '../app/testing/host.mjs'

/**
 * 主机进程的接线（host/app/shell.mjs、voice.mjs）：配置了语音档案时语音前台包住原生外壳端口。
 * 假外壳进程、编出来的屏幕、照剧本回话的模型；语音、音频、屏幕画面都用测试钩子换成假的（不出声、不开麦克风、不截屏、不连网络）。
 */
const NOWHERE = 'host/voice/testing/does-not-exist.mjs'
const SCREEN = { HAMMOCK_SCREEN_NATIVE_MODULE: SCREEN_STUB, HAMMOCK_SCREEN_PLANNER_MODULE: SCREEN_STUB, HAMMOCK_JUDGE_MODULE: NOWHERE, HAMMOCK_SCREEN_FEED_MODULE: NOWHERE, HAMMOCK_TRACE: '1' }

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-voice-host-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { dir, file: (name) => join(dir, name) }
}

test('主机接上对话：外壳 hello 之后收到 voice；点麦克风开始对话；模型交来的事由会话做完，结果说给它听；它说聊完了就结束', async (t) => {
  const { file } = await setup(t)
  const [shellLog, voiceLog, inputs] = ['shell.jsonl', 'voice-calls.jsonl', 'native.jsonl'].map(file)
  const h = await startHost({
    env: {
      ...SCREEN,
      HAMMOCK_SCREEN_SCRIPT: JSON.stringify(['say "点一下"\nclick "置顶"#4\ndone "点好了"', 'done "点好了"']), HAMMOCK_SCREEN_NATIVE_LOG: inputs,
      HAMMOCK_VOICE_PROFILE: 'fake-voice',
      HAMMOCK_VOICE_MODULE: 'host/voice/testing/fake-session.mjs',
      HAMMOCK_AUDIO_MODULE: 'host/voice/testing/fake-audio-port.mjs',
      HAMMOCK_SCREEN_FEED_MODULE: 'host/voice/front/testing.mjs',
      HAMMOCK_VOICE_SCREEN: '1',
      FAKE_VOICE_PROFILE: JSON.stringify({ capabilities: { vision: 'screen' } }),
      FAKE_SHELL_LOG: shellLog,
      FAKE_SHELL_VOICE_START: '1',
      FAKE_VOICE_LOG: voiceLog,
      FAKE_VOICE_SCRIPT: JSON.stringify([
        { $delay: 100, event: 'user_text', text: '帮我把昨天那条弄到最上面', final: true },
        { event: 'delegate', id: 'call_1', request: '把昨天那条弄到最上面', mode: 'act' },
        { $on: 'say', $match: '点好了', event: 'end' },
      ]),
    },
  })
  try {
    assert.match(h.output, /\[host\] 对话：fake-voice（看屏幕 开）/)
    await until(async () => (await readLines(shellLog)).some((m) => m.type === 'voice' && m.state === 'ended'))
    const got = await readLines(shellLog)
    const voice = got.filter((m) => m.type === 'voice')
    assert.deepEqual(voice[0], { type: 'voice', available: true, state: 'off', screen: 'off' }, 'hello 之后先发一条')
    assert.deepEqual(voice.map((m) => m.state).filter((s, i, a) => s !== a[i - 1]), ['off', 'connecting', 'live', 'ended'])
    assert.ok(voice.some((m) => m.state === 'live' && m.screen === 'on'), '看屏幕的设置打开、画面源起来了')
    assert.equal(voice.at(-1).reason, 'agent')
    assert.deepEqual(got.find((m) => m.type === 'voice_intent'), { type: 'voice_intent', text: '把昨天那条弄到最上面', mode: 'act' })
    assert.deepEqual(got.find((m) => m.type === 'done'), { type: 'done', summary: '点好了' })
    assert.ok(!got.some((m) => m.type === 'caption' && m.text === '点一下'), '规划模型的话说出去了，不再显示成字幕')
    assert.equal((await readLines(inputs)).filter((m) => m.method === 'screenInput' && m.do === 'click').length, 1)
    const calls = await readLines(voiceLog)
    assert.equal(calls[0].method, 'create')
    assert.equal(calls[0].hasInstructions, true)
    assert.deepEqual(calls.find((c) => c.method === 'resolve'), { method: 'resolve', id: 'call_1', status: 'accepted', text: calls.find((c) => c.method === 'resolve').text })
    for (const said of ['点一下', '点好了']) assert.ok(calls.some((c) => c.method === 'say' && c.text.includes(said)), said)
    assert.ok(calls.some((c) => c.method === 'setVideo' && c.enabled === true))
    // 轨迹排着队写，外壳收到“结束”的时候最后一行可能还没落盘。按次序写的：voice.close 到了，前面的就都在
    const traces = await until(async () => {
      const rows = await readLines(join(h.dir, 'traces', 'voice.jsonl'))
      return rows.some((r) => r.name === 'voice.close') && rows
    }, { what: '轨迹里的 voice.close' })
    for (const name of ['voice.start', 'voice.open', 'voice.delegate', 'voice.say', 'voice.screen']) {
      assert.ok(traces.some((r) => r.name === name), `轨迹里有 ${name}`)
    }
  } finally { await h.close() }
})

test('缺省的耳朵：什么都不用点，打开就听；说一句，马上就做。不建判定；没有 MOSS 密钥就用本机的，说一声', async (t) => {
  const { file } = await setup(t)
  const [shellLog, audioLog, inputs, helper] = ['shell.jsonl', 'audio.jsonl', 'native.jsonl', 'hammock-audio'].map(file)
  await writeFile(helper, `#!/bin/sh\nexec '${process.execPath}' '${join(REPO, 'host/voice/testing/fake-audio-helper.mjs')}'\n`, { mode: 0o755 })
  const h = await startHost({
    env: {
      ...SCREEN, HAMMOCK_VOICE_PROFILE: '', HAMMOCK_AUDIO_PATH: helper, FAKE_AUDIO_LOG: audioLog, FAKE_SHELL_LOG: shellLog,
      FAKE_AUDIO_HEARD: JSON.stringify([
        { at: 300, n: 0, text: '把置顶那一项', final: false, silenceMs: 0 },
        // 本机自己认不出来的说法，要问模型。听成了“修盖”，屏幕上写着“昨天修改”：会话看过一眼，听写就照着写
        { at: 900, n: 0, text: '把昨天修盖旁边的置顶弄成勾着的', final: true, silenceMs: 222 },
      ]),
      HAMMOCK_SCREEN_NATIVE_LOG: inputs, HAMMOCK_SCREEN_SCRIPT: JSON.stringify(['click "置顶"#4\ndone "勾上了"', 'done "勾上了"']),
    },
  })
  try {
    await until(async () => (await readLines(shellLog)).some((m) => m.type === 'done'))
    await until(async () => (await readLines(shellLog)).some((m) => m.type === 'voice_text' && m.final))
    const got = await readLines(shellLog)
    assert.match(h.output, /对话：moss-ear/)
    assert.deepEqual(got.filter((m) => m.type === 'caption' && /MOSS/.test(m.text)).map((m) => m.text), ['缺少 MOSS 密钥，已切换到本机识别'])
    assert.doesNotMatch(h.output, /判定/)
    assert.ok(got.some((m) => m.type === 'voice' && m.state === 'live' && m.local === true))
    assert.deepEqual(got.filter((m) => m.type === 'voice_text').map((m) => [m.text, m.final]), [['把置顶那一项', false], ['把昨天修改旁边的置顶弄成勾着的', false], ['把昨天修改旁边的置顶弄成勾着的。', true]])
    assert.equal(got.find((m) => m.type === 'done').summary, '勾上了')
    assert.equal((await readLines(inputs)).filter((m) => m.method === 'screenInput' && m.do === 'click').length, 1, '交了两次（没说完、说完），只点一下')
    const start = (await readLines(audioLog)).find((m) => m.type === 'start')
    assert.equal(start.output, false)
    assert.deepEqual(start.ear, { locale: 'zh-CN', endMs: 200, speaking: true })
  } finally { await h.close() }
})

test('配置了语音档案但语音模块还没就绪：主机照常启动，外壳收不到 voice，打字照样做', async (t) => {
  const { file } = await setup(t)
  const shellLog = file('shell.jsonl')
  const h = await startHost({
    config: { voiceProfile: 'qwen-audio-live', voiceScreen: false },
    env: {
      ...SCREEN, HAMMOCK_VOICE_MODULE: NOWHERE, HAMMOCK_AUDIO_MODULE: NOWHERE, FAKE_SHELL_LOG: shellLog, HAMMOCK_SCREEN_SCRIPT: JSON.stringify(['click "保存"#1\ndone "存好了"', 'done "存好了"']),
      FAKE_SHELL_SEND: JSON.stringify([{ $delay: 100, type: 'intent', text: '把这一页存起来', final: true, source: 'text' }]),
    },
  })
  try {
    assert.match(h.output, /对话没接（语音档案 qwen-audio-live）/)
    await until(async () => (await readLines(shellLog)).some((m) => m.type === 'done'))
    await delay(100)
    assert.ok(!(await readLines(shellLog)).some((m) => m.type === 'voice'), '没有语音前台，外壳端口原样')
  } finally { await h.close() }
})
