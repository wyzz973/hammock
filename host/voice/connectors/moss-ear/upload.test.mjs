import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { startFakeMossTranscribe } from '../testing/fake-moss-transcribe.mjs'
import { transcribe } from '../testing/moss-ear.mjs'

const KEY = 'sk-test-1234567890abcdef'
const PROFILE = { audio: { inputRate: 16000 } }
let fake
before(async () => { fake = await startFakeMossTranscribe({ apiKey: KEY }) })
after(() => fake.close())
const ask = (o = {}) => transcribe({ profile: PROFILE, credentials: { baseUrl: fake.baseUrl, apiKey: KEY, secrets: [KEY] }, pcm: Buffer.alloc(32000, 7), ...o })

test('整句送过去：声音一字节不差，名字是 JSON 数组；收到全文就回，不等它关连接', async () => {
  fake.answer = () => '把沈砚秋的那封邮件转发给陆知遥。'
  assert.deepEqual(await ask({ names: ['沈砚秋', '陆知遥'] }), { text: '把沈砚秋的那封邮件转发给陆知遥。', seconds: 1 })
  const { fields, pcm, rate } = fake.requests.at(-1)
  assert.deepEqual(fields, { model: 'moss-transcribe-diarize-pro', stream: 'true', response_format: 'verbose_json', keyterms: '["沈砚秋","陆知遥"]' })
  assert.equal(rate, 16000)
  assert.ok(pcm.equals(Buffer.alloc(32000, 7)))
  await ask()
  assert.equal('keyterms' in fake.requests.at(-1).fields, false, '没有名字就不带')
})

test('没听出字是空的，不算出错', async () => {
  fake.answer = () => ''
  assert.deepEqual(await ask(), { text: '', seconds: 1 })
})

test('出错都带 code 和 status，信息里没有密钥', async () => {
  const wrong = await ask({ credentials: { baseUrl: fake.baseUrl, apiKey: 'sk-wrong-abcdef123456', secrets: ['sk-wrong-abcdef123456'] } }).catch((e) => e)
  assert.deepEqual([wrong.code, wrong.status], ['VOICE_AUTH', 401])
  assert.doesNotMatch(wrong.message, /sk-wrong/)
  for (const [answer, code, status] of [
    [{ status: 402 }, 'VOICE_CONNECT', 402], [{ status: 429 }, 'VOICE_CONNECT', 429],
    [{ error: { message: 'boom' } }, 'VOICE_PROTOCOL', undefined], [{ cut: '说到一半' }, 'VOICE_PROTOCOL', undefined],
  ]) {
    fake.answer = () => answer
    const err = await ask().catch((e) => e)
    assert.deepEqual([err.code, err.status], [code, status])
  }
})

test('中途不要了：马上掐掉', async () => {
  let release
  fake.answer = () => new Promise((r) => { release = r })
  const ctl = new AbortController()
  const asking = ask({ signal: ctl.signal })
  while (!release) await new Promise((r) => setTimeout(r, 5))
  ctl.abort(new Error('不要了'))
  await assert.rejects(asking, /不要了/)
  while (!fake.requests.at(-1).aborted) await new Promise((r) => setTimeout(r, 5))
  release('晚了')
})
