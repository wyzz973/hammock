/**
 * 命令行工具的测试：WAV 读写、报错的归类，以及 probe / list 对着本机假服务器跑一遍（--url）。
 * 用临时的空配置，不读用户的真实密钥文件。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkWavForProfile, explainError, runProbe, runList, parseArgs, EXIT } from './cli.mjs'
import { startFakeRealtime, pcmOfMs } from '../connectors/testing/fake-openai-realtime.mjs'
import { startFakeDoubao } from '../connectors/testing/fake-doubao-realtime.mjs'
import { parseWav, wavOf } from '../connectors/wav.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = join(HERE, 'cli.mjs')
const KEY = 'sk-cli-test-0123456789abcd'
const cleanups = []
after(async () => { for (const fn of cleanups.reverse()) await fn() })

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-voice-cli-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}
async function sandboxEnv(extra = {}) {
  const dir = await tempDir()
  await writeFile(join(dir, 'secrets.env'), '# 空\n')
  await mkdir(join(dir, 'cfg'))
  return { dir, env: { HAMMOCK_SECRETS_FILE: join(dir, 'secrets.env'), HAMMOCK_CONFIG_DIR: join(dir, 'cfg'), ...extra } }
}
async function fake(options) {
  const f = await startFakeRealtime({ apiKey: KEY, ...options })
  cleanups.push(() => f.close())
  return f
}
function capture() {
  const lines = { out: [], err: [] }
  return { lines, io: { out: (s) => lines.out.push(s), err: (s) => lines.err.push(s) } }
}

test('WAV：写出来再读回去一样；格式不对时说清怎么转', () => {
  const pcm = pcmOfMs(50, 24000)
  const wav = parseWav(wavOf(pcm, 24000))
  assert.deepEqual({ format: wav.format, channels: wav.channels, sampleRate: wav.sampleRate, bitsPerSample: wav.bitsPerSample }, { format: 1, channels: 1, sampleRate: 24000, bitsPerSample: 16 })
  assert.deepEqual(wav.data, pcm)
  const profile = { audio: { inputRate: 24000 } }
  checkWavForProfile(wav, profile)
  assert.throws(() => checkWavForProfile({ ...wav, sampleRate: 16000 }, profile, 'a.wav'), /采样率是 16000 Hz，这个档案要 24000 Hz.*ffmpeg -i a\.wav -ar 24000 -ac 1/)
  assert.throws(() => checkWavForProfile({ ...wav, channels: 2 }, profile), /单声道/)
  assert.throws(() => checkWavForProfile({ ...wav, format: 3, bitsPerSample: 32 }, profile), /浮点.*16 位/)
  assert.throws(() => parseWav(Buffer.from('not a wav file at all')), /不是 WAV/)
})

test('报错归类：密钥、网络、模型名、协议各有退出码和建议', () => {
  assert.equal(explainError({ code: 'VOICE_CONFIG', reason: 'no_key', message: 'x' }).kind, '没配密钥')
  assert.equal(explainError({ code: 'VOICE_AUTH', message: 'x' }).exit, EXIT.auth)
  assert.equal(explainError({ code: 'VOICE_CONNECT', status: 404, message: 'x' }).kind, '地址或模型名问题')
  assert.equal(explainError({ code: 'VOICE_CONNECT', netCode: 'ENOTFOUND', message: 'x' }).kind, '网络问题')
  assert.equal(explainError({ code: 'VOICE_CONNECT', status: 429, message: 'x' }).kind, '限流或额度问题')
  assert.equal(explainError({ code: 'VOICE_CONFIG', reason: 'model', message: 'x' }).kind, '模型名问题')
  assert.equal(explainError({ code: 'VOICE_PROTOCOL', message: 'x' }).exit, EXIT.protocol)
  assert.deepEqual(parseArgs(['probe', 'a', '--say', '你好', '--raw']), { _: ['probe', 'a'], say: '你好', raw: true })
})

test('probe on-device：没有服务可连，说清去哪儿试', async () => {
  const { env } = await sandboxEnv()
  const { lines, io } = capture()
  assert.equal(await runProbe('on-device', { seconds: '0.1' }, { ...io, env }), EXIT.config)
  assert.match(lines.err.join('\n'), /on-device 不连任何服务.*音频进程/)
  assert.deepEqual(lines.out, [])
})

test('probe --say --out：连上、调一次 say、逐条打印事件（音频只打字节数）、把它的声音存成 WAV', async () => {
  const f = await fake({ autoRespond: { text: '你好呀', audioMs: 100 } })
  const { dir, env } = await sandboxEnv({ OPENAI_API_KEY: KEY })
  const outWav = join(dir, 'answer.wav')
  const { lines, io } = capture()
  const code = await runProbe('gpt-realtime-2.1', { url: f.url, say: '你好', seconds: '0.5', out: outWav }, { ...io, env })
  assert.equal(code, EXIT.ok, lines.err.join('\n'))
  const text = lines.out.join('\n')
  assert.match(text, /已连上，会话配置被接受/)
  assert.match(text, /say\s+"你好"/)
  assert.match(text, /agent_audio\s+\S+ 4800 字节（100 毫秒）/)
  assert.match(text, /agent_text\s+\{"text":"你好呀","final":true/)
  assert.match(text, /usage/)
  assert.match(text, /close/)
  assert.ok(!text.includes(KEY) && !lines.err.join('').includes(KEY), '输出里不能有密钥')
  const wav = parseWav(await readFile(outWav))
  assert.equal(wav.sampleRate, 24000)
  assert.equal(wav.data.length, 4800)
  const s = await f.nextSession()
  const said = s.received.find((m) => m.type === 'conversation.item.create')
  assert.match(said.item.content[0].text, /【后台·说给用户】你好/)
})

test('probe 豆包：没给 --wav 时先发静音事件；say 走照念；声音存成 24 kHz 的 WAV', async () => {
  const ARK = 'ark-cli-test-0123456789'
  const f = await startFakeDoubao({ apiKey: ARK })
  cleanups.push(() => f.close())
  const { dir, env } = await sandboxEnv({ ARK_API_KEY: ARK })
  const outWav = join(dir, 'doubao.wav')
  const { lines, io } = capture()
  const code = await runProbe('doubao-seed-realtime', { url: f.url, say: '你好，我在。', seconds: '0.4', out: outWav }, { ...io, env })
  assert.equal(code, EXIT.ok, lines.err.join('\n'))
  const s = await f.nextSession()
  const types = s.received.map((m) => m.type)
  assert.deepEqual(types.slice(0, 3), ['session.create', 'input_audio_mute.commit', 'speech_text_buffer.replacement.append'])
  assert.ok(types.includes('session.close'), '结束时先发 session.close')
  assert.match(lines.out.join('\n'), /agent_audio\s+\S+ 1920 字节（40 毫秒）/)
  const wav = parseWav(await readFile(outWav))
  assert.equal(wav.sampleRate, 24000)
  assert.equal(wav.data.length, 1920)
})

test('probe --wav：按真实时间的节奏送进去，送完接着送静音', async () => {
  const f = await fake({})
  const { dir, env } = await sandboxEnv({ OPENAI_API_KEY: KEY })
  const input = join(dir, 'in.wav')
  await writeFile(input, wavOf(pcmOfMs(300, 24000), 24000))
  const times = []
  const t0 = Date.now()
  const probe = runProbe('gpt-realtime-2.1', { url: f.url, wav: input, seconds: '0.6' }, { ...capture().io, env })
  const s = await f.nextSession()
  s.waitFor((m) => { if (m.type === 'input_audio_buffer.append') times.push(Date.now()); return false }, { timeoutMs: 1500 }).catch(() => {})
  assert.equal(await probe, EXIT.ok)
  assert.ok(Date.now() - t0 >= 550, '要听满 --seconds')
  assert.ok(s.audioBytesIn >= pcmOfMs(300).length, `音频要全送到：只到了 ${s.audioBytesIn} 字节`)
  const span = times.at(-1) - times[0]
  assert.ok(span >= 250, `要按真实时间送：从第一帧到最后一帧只隔了 ${span} 毫秒`)
})

test('probe：WAV 采样率不对时报错退出（2），说明怎么转', async () => {
  const { dir, env } = await sandboxEnv({ OPENAI_API_KEY: KEY })
  const input = join(dir, 'in16k.wav')
  await writeFile(input, wavOf(pcmOfMs(100, 16000), 16000))
  const { lines, io } = capture()
  const code = await runProbe('gpt-realtime-2.1', { url: 'ws://127.0.0.1:9/', wav: input }, { ...io, env })
  assert.equal(code, EXIT.config)
  assert.match(lines.err.join('\n'), /采样率是 16000 Hz，这个档案要 24000 Hz/)
  assert.match(lines.err.join('\n'), /ffmpeg/)
})

test('probe：密钥被拒退出 3，没配密钥退出 2；都说清是密钥的问题，且不打印密钥', async () => {
  const f = await fake({})
  const wrong = 'sk-wrong-0000000000000000'
  const a = await sandboxEnv({ OPENAI_API_KEY: wrong })
  const c1 = capture()
  assert.equal(await runProbe('gpt-realtime-2.1', { url: f.url, seconds: '0.2' }, { ...c1.io, env: a.env }), EXIT.auth)
  assert.match(c1.lines.err.join('\n'), /密钥问题/)
  assert.ok(!c1.lines.err.join('\n').includes(wrong))
  const b = await sandboxEnv({})
  const c2 = capture()
  assert.equal(await runProbe('gpt-realtime-2.1', { url: f.url }, { ...c2.io, env: b.env }), EXIT.config)
  assert.match(c2.lines.err.join('\n'), /没配密钥.*OPENAI_API_KEY/)
  const c3 = capture()
  assert.equal(await runProbe('no-such-profile', {}, { ...c3.io, env: b.env }), EXIT.config)
  assert.match(c3.lines.err.join('\n'), /没有这个语音档案/)
})

test('list：列出档案和有没有密钥，不打印密钥', async () => {
  const { env } = await sandboxEnv({ OPENAI_API_KEY: KEY })
  const { lines, io } = capture()
  assert.equal(await runList({ out: io.out, env }), EXIT.ok)
  const text = lines.out.join('\n')
  assert.match(text.split('\n')[0], /档案\s+协议族\s+厂商\s+真全双工\s+密钥/)
  assert.match(text, /gpt-realtime-2\.1\s+openai-realtime\s+openai\s+否\s+有/)
  assert.match(text, /stepaudio-3-realtime\s+openai-realtime\s+stepfun\s+否\s+没有/)
  assert.match(text, /on-device\s+on-device\s+on-device\s+否\s+不用/)
  assert.ok(!text.includes(KEY))
})

function runCli(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.on('close', (code) => resolve({ code, out, err }))
  })
}

test('真的起一个进程跑命令行：list 和 probe 的退出码', async () => {
  const f = await fake({ autoRespond: { text: '在', audioMs: 40 } })
  const { env } = await sandboxEnv({ OPENAI_API_KEY: KEY })
  const list = await runCli(['list'], env)
  assert.equal(list.code, 0, list.err)
  assert.match(list.out, /gpt-realtime-2\.1/)
  const probe = await runCli(['probe', 'gpt-realtime-2.1', '--url', f.url, '--say', '在吗', '--seconds', '0.4'], env)
  assert.equal(probe.code, 0, probe.err)
  assert.match(probe.out, /agent_audio/)
  const bad = await runCli(['probe'], env)
  assert.equal(bad.code, EXIT.config)
})
