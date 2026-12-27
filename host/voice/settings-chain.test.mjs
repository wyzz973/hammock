/**
 * 自己填地址的听写、实时对话，从头走到尾：在设置里试一下、存、选上，主机带着它起来，他说一句，交出来、做完。
 * 设置服务、主机进程都是真的；那一家的服务在本机，外壳、屏幕、动手的模型、音频进程是假的。密钥除了 credentials.json，哪儿都不许出现。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { REPO, SCREEN_STUB, readLines, startHost, until } from '../app/testing/host.mjs'
import * as models from '../app/settings-models.mjs'
import { createService } from '../settings/service.mjs'
import { startFakeRealtime } from './connectors/testing/fake-openai-realtime.mjs'
import * as voice from './index.mjs'

const KEY = 'fake-key-for-settings-chain-tests'
/** 本机听写写成了同音字；那一家听对了，说法也和本机的不一样，看得出交出去的是谁的。 */
const LOCAL = '把昨天修盖旁边的置顶弄成勾着的'
const CLOUD = '把昨天修改旁边的置顶给我勾上'
/** 试的时候送的那句话，不真的合成。 */
const say = async (lines, { locale, rate }) => ({ locale, pcm: Buffer.alloc(rate * 2 * 0.6, 7) })

const root = mkdtempSync(join(tmpdir(), 'hammock-chain-'))
after(() => rmSync(root, { recursive: true, force: true }))

/** 在设置里接上一个。@returns {Promise<{ id:string, answers:string }>}   那个型号的编号；设置服务回过的每一句 */
async function choose(dir, { kind, baseUrl, model }) {
  const said = []
  const service = createService({
    models: { ...models, listUserVoiceProfiles: voice.listUserVoiceProfiles }, env: { HAMMOCK_CONFIG_DIR: dir, HAMMOCK_SECRETS_FILE: join(dir, 'none.env') },
    checkEar: (o) => voice.checkEar({ ...o, say }), checkLive: (o) => voice.checkLive({ ...o, say }),
  })
  const ask = async (op, fields) => {
    await service.handle({ id: said.length, op, ...fields }, (m) => said.push(m))
    const { ok, result, error } = said.at(-1)
    assert.ok(ok, JSON.stringify(error))
    return result
  }
  const typed = { vendor: 'compatible', name: '书房那台', baseUrl, key: KEY }
  const checked = await ask('connection.check', { ...typed, kind, model })
  assert.equal(checked.ok, true, JSON.stringify(checked))
  const { connection } = await ask('connection.save', typed)
  const { model: mine } = await ask('model.save', { kind, connection: connection.id, model, label: '书房的' })
  const { voice: chosen } = await ask('set', { patch: { voiceProfile: mine.id } })
  assert.deepEqual([chosen.mode, chosen.using], [kind, mine.id])
  return { id: mine.id, answers: JSON.stringify(said) }
}

/** 主机带着刚存下来的设置起来，等它把 times 件事做完。@returns {Promise<{ got:Object[], output:string }>}   got 是外壳收到的 */
async function served(t, dir, { times = 1, env, meanwhile = () => {} }) {
  const logs = join(dir, 'logs')
  mkdirSync(logs)
  const [shell, audio] = ['shell.jsonl', 'hammock-audio'].map((name) => join(logs, name))
  writeFileSync(audio, `#!/bin/sh\nexec '${process.execPath}' '${join(REPO, 'host/voice/testing/fake-audio-helper.mjs')}'\n`, { mode: 0o755 })
  const h = await startHost({
    config: null,
    env: {
      HAMMOCK_CONFIG_DIR: dir, HAMMOCK_TRACE: '1', HAMMOCK_TRACE_DIR: join(logs, 'traces'), FAKE_SHELL_LOG: shell,
      HAMMOCK_AUDIO_PATH: audio, HAMMOCK_SCREEN_NATIVE_MODULE: SCREEN_STUB, HAMMOCK_SCREEN_PLANNER_MODULE: SCREEN_STUB,
      HAMMOCK_SCREEN_SCRIPT: JSON.stringify(Array(times).fill(['click "置顶"#4\ndone "勾上了"', 'done "勾上了"']).flat()), ...env,
    },
  })
  t.after(() => h.close())
  await meanwhile()
  await until(async () => (await readLines(shell)).filter((m) => m.type === 'done').length === times, { ms: 15_000, what: `做完。主机说：${h.output}` })
  await h.stop()
  return { got: await readLines(shell), output: h.output }
}

/** 设置目录、日志、轨迹里，除了 credentials.json 一处密钥都没有。 */
function assertHidden(dir, ...texts) {
  const files = readdirSync(dir, { recursive: true }).filter((f) => !/^credentials\.json/.test(f) && statSync(join(dir, f)).isFile())
  assert.ok(files.some((f) => f.endsWith('voice.jsonl')) && files.includes('models.json'), files.join('、'))
  for (const text of [...texts, ...files.map((f) => `${f}：${readFileSync(join(dir, f), 'utf8')}`)]) assert.ok(!text.includes(KEY), text.slice(0, 200))
}

test('听写：设置里试过、存下、选上的，主机载得进；交出去的是它听的；屏幕上的名字不给它', async (t) => {
  const asked = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req.setEncoding('latin1')) body += chunk
    asked.push([req.url, req.headers.authorization, [...body.matchAll(/ name="(\w+)"/g)].map((m) => m[1]).join(' ')])
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text: CLOUD }))
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => { server.close(); server.closeAllConnections() })
  const dir = mkdtempSync(join(root, 'ear-'))
  const { id, answers } = await choose(dir, { kind: 'ear', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'whisper-large-v3' })
  // 说两句：头一句说完，会话看过屏幕，第二句才有名字可给
  const heard = [0, 1].flatMap((n) => [{ at: 300 + n * 3000, n, text: LOCAL.slice(0, 5), final: false, silenceMs: 0 }, { at: 1200 + n * 3000, n, text: LOCAL, final: true, silenceMs: 222 }])
  const { got, output } = await served(t, dir, { times: 2, env: { FAKE_AUDIO_HEARD: JSON.stringify(heard) } })
  assert.match(output, new RegExp(`对话：${id}`))
  assert.deepEqual(got.filter((m) => m.type === 'voice_text' && m.final).map((m) => m.text), [`${CLOUD}。`, `${CLOUD}。`])
  assert.deepEqual(got.filter((m) => m.type === 'caption').map((m) => m.text), [], '没有换成本机的')
  assert.deepEqual(got.filter((m) => m.type === 'done').map((m) => m.summary), ['勾上了', '勾上了'])
  assert.ok(asked.length >= 3)
  for (const one of asked) assert.deepEqual(one, ['/v1/audio/transcriptions', `Bearer ${KEY}`, 'model language response_format file'])
  assertHidden(dir, answers, output)
})

test('实时对话：设置里试过、存下、选上的，主机载得进；他说一句，它交出来的做完了', async (t) => {
  const fake = await startFakeRealtime({ apiKey: KEY })
  t.after(() => fake.close())
  /** 它听见一句，把事交出来。 */
  const answers = async (said) => {
    const server = await fake.nextSession()
    await server.waitConfig()
    await until(() => server.audioBytesIn > 0, { what: '声音送过来' })
    server.userTurn({ pieces: [said] })
    server.respond({ text: '', audioMs: 0, call: { name: 'delegate', args: { request: said, mode: 'act' } } })
  }
  const dir = mkdtempSync(join(root, 'live-'))
  const [chosen] = await Promise.all([choose(dir, { kind: 'live', baseUrl: fake.url.replace('ws', 'http').replace('/realtime', ''), model: 'my-live-1' }), answers('打开日历')])
  const { got, output } = await served(t, dir, { env: { FAKE_SHELL_VOICE_START: '1' }, meanwhile: () => answers(CLOUD) })
  assert.match(output, new RegExp(`对话：${chosen.id}`))
  assert.ok(got.some((m) => m.type === 'voice' && m.state === 'live' && !m.local), '接上的是它，不是顶上来的本机听写')
  assert.deepEqual(got.filter((m) => m.type === 'voice_intent').map((m) => m.text), [CLOUD])
  assert.equal(got.find((m) => m.type === 'done').summary, '勾上了')
  assertHidden(dir, chosen.answers, output)
})
