import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DEFAULT_AUDIO_PATH } from '../voice/audio-port.mjs'
import { checkOwnEar } from './own-ear-check.mjs'

const FAKE = fileURLToPath(new URL('../voice/testing/fake-audio-helper.mjs', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'hammock-own-ear-'))
after(() => rmSync(root, { recursive: true, force: true }))

// 假的音频进程，外面包一层：记下喂给它的是哪个文件、有多大
const helper = join(root, 'helper'), fed = join(root, 'fed.json')
writeFileSync(helper, `#!${process.execPath}\nconst fs = require('node:fs'), [, , flag, file] = process.argv\nfs.writeFileSync(${JSON.stringify(fed)}, JSON.stringify({ flag, file, bytes: fs.readFileSync(file).length }))\nimport(${JSON.stringify(FAKE)})\n`, { mode: 0o755 })

const spoken = Buffer.alloc(32_000)
function check({ locale = 'zh-CN', say = async () => spoken, env, ...o } = {}) {
  const steps = [], said = [], logged = []
  const run = checkOwnEar({ locale, onStep: ({ step, ok }) => steps.push(`${step} ${ok}`), log: (line) => logged.push(line), say: (text, at) => { said.push([text, at.locale, at.rate]); return say(text, at) }, env: { PATH: process.env.PATH, HAMMOCK_AUDIO_PATH: helper, ...env }, ...o })
  return Object.assign(run, { steps, said, logged })
}

test('现合成的那句话当成麦克风收到的喂进去，听成什么回什么；不开麦克风、不放声音，用完不留东西', async () => {
  const log = join(root, 'received.jsonl')
  const run = check({ env: { FAKE_AUDIO_LOG: log, FAKE_AUDIO_HEARD: JSON.stringify([{ at: 5, n: 0, text: '打开', final: false, silenceMs: 0 }, { at: 10, n: 0, text: ' 打开日历。', final: true, silenceMs: 231 }]) } })
  assert.deepEqual(await run, { ok: true, code: null, ms: 231, text: '打开日历。' })
  assert.deepEqual([run.steps, run.said], [['words true'], [['打开日历', 'zh-CN', 16000]]])
  const { flag, file, bytes } = JSON.parse(readFileSync(fed, 'utf8'))
  assert.deepEqual([flag, bytes, existsSync(dirname(file))], ['--input-file', spoken.length, false])
  const { type, inputRate, output, ear } = JSON.parse(readFileSync(log, 'utf8').split('\n')[0])
  assert.deepEqual([type, inputRate, output, ear.locale], ['start', 16000, false, 'zh-CN'])
})

test('说英文的用英文试；听写没装、这台电脑用不了，各有各的代号；一个字没听出来也说得出来', async () => {
  const lost = (detail) => ({ FAKE_AUDIO_EAR: JSON.stringify({ state: 'unavailable', detail }) })
  const english = check({ locale: 'en-US', env: lost('系统里没有装 en-US 的听写模型（不会自动下载）') })
  assert.deepEqual([await english, english.said[0][0], english.steps], [{ ok: false, code: 'ear_missing', ms: null, text: null }, 'Open Calendar', ['words false']])
  assert.equal((await check({ env: lost('系统的本机听写不支持 zh-CN') })).code, 'ear_unsupported')
  assert.deepEqual(await check({ longestMs: 300, env: { FAKE_AUDIO_HEARD: JSON.stringify([{ at: 5, n: 0, text: ' ', final: true, silenceMs: 200 }]) } }), { ok: false, code: 'no_words', ms: null, text: null })
})

test('说不清的、起不来的，抛一句短的，会显示在设置窗口里：路径和内部的说法只进日志；叫停的马上停', async () => {
  const bad = (message) => ({ code: 'bad_request', message }), asleep = '语音组件未启动。请重试'
  const broken = check({ env: { FAKE_AUDIO_EAR: '{"state":"unavailable","detail":"识别器坏了"}' } })
  await assert.rejects(broken, bad('本机识别启动失败。请重试'))
  assert.match(broken.logged.join('\n'), /识别器坏了/)
  const mute = check({ say: async () => { throw new Error('没有会说 xx-YY 的系统声音') } })
  await assert.rejects(mute, bad('无法合成测试语音。请重试'))
  assert.match(mute.logged.join('\n'), /没有会说 xx-YY 的系统声音/)
  const lost = check({ env: { HAMMOCK_AUDIO_PATH: join(root, 'nowhere') } })
  await assert.rejects(lost, bad(asleep))
  assert.match(lost.logged.join('\n'), /找不到音频进程 .*nowhere/)
  await assert.rejects(check({ env: { FAKE_AUDIO_CRASH_ON_START: '1' } }), bad(asleep))
  const stop = new AbortController(), t0 = performance.now()
  setTimeout(() => stop.abort(new Error('叫停了')), 150)
  await assert.rejects(check({ signal: stop.signal }), { message: '叫停了' })
  assert.ok(performance.now() - t0 < 2000)
})

const REAL = process.env.HAMMOCK_AUDIO_PATH || DEFAULT_AUDIO_PATH
test('端到端：真的 hammock-audio、真的本机听写，不开麦克风', { skip: existsSync(REAL) ? false : `没有 ${REAL}：先运行 scripts/build-audio.sh` }, async (t) => {
  const binary = join(root, 'hammock-audio')
  copyFileSync(REAL, binary)
  const got = await checkOwnEar({ locale: 'zh-CN', env: { ...process.env, HAMMOCK_AUDIO_PATH: binary } }).catch((err) => t.skip(err.message))
  if (!got) return
  if (got.code?.startsWith('ear_')) return t.skip(`这台机器没有本机听写：${got.code}`)
  assert.match(got.text ?? '', /日历/)
  assert.ok(got.ms >= 200, `停满 200 毫秒才定稿（${got.ms}）`)
})
