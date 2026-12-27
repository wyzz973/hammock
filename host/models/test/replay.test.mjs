/**
 * 录制回放：真实接口录下的流（fixtures/streams/，2026-12-20），连接器离线读一遍，和存下来的 fixtures/streams/read.json 比：
 * 写了什么、想了什么、怎么结束的、用了多少。流里不认识的（函数调用、加密的推理）都要跳得过去。
 *
 * 有意改了读法的，先看清差别，再更新存下来的那份：
 *   node --test --test-update-snapshots host/models/test/replay.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { getConnector } from '../connectors/index.mjs'
import { FIXTURES, STREAMS, fakeFetch, readText, PROVIDER } from './helpers.mjs'

const streams = (await readdir(STREAMS)).filter((f) => f.endsWith('.sse')).sort()
const VENDORS = { deepseek: 'deepseek', gpt: 'openai', grok: 'xai' }
/** 文件名写着是哪个模型、走的哪种协议。 */
const wayOf = (file) => ({ connector: getConnector(file.includes('-responses-') ? 'openai-responses' : 'openai-chat'), vendor: VENDORS[file.split('-')[0]] })

/** 整条流读完，各种事件各归各的。 */
async function read(file) {
  const { connector, vendor } = wayOf(file)
  const fetch = fakeFetch([await readText(join(STREAMS, file))], { seed: file.length })
  const got = { text: '', thinking: '' }
  for await (const ev of connector.stream({ model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }, { provider: PROVIDER, vendor, fetch })) {
    if (ev.type === 'text' || ev.type === 'thinking') got[ev.type] += ev.delta
    if (ev.type === 'done') Object.assign(got, { finishReason: ev.finishReason, usage: ev.usage })
  }
  return got
}

/** 可能对得回账号的字段，和它们的占位：账号的编号、缓存的分组、加密的推理、那一轮在后台的编号。 */
const NOBODY = '00000000-0000-0000-0000-000000000000'
const MASKS = { safety_identifier: 'user-REDACTED', prompt_cache_key: NOBODY, turn_id: NOBODY, encrypted_content: 'REDACTED' }
const FIELD = new RegExp(`"(${Object.keys(MASKS).join('|')})"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'g')
const unmasked = (text) => [...text.matchAll(FIELD)].filter(([, field, value]) => value !== MASKS[field] && !value.includes(NOBODY)).map(([, field]) => field)

test('录制样本存在且不含密钥和请求头', async () => {
  assert.ok(streams.length >= 8, `录制样本太少：${streams.length}`)
  for (const f of streams) {
    const text = await readText(join(STREAMS, f))
    assert.doesNotMatch(text, /\bsk-[A-Za-z0-9]{16,}/, `${f} 里像是有密钥`)
    assert.doesNotMatch(text, /authorization|x-api-key|x-goog-api-key/i, `${f} 里有请求头字样`)
  }
})

test('样本里对得回账号的字段都换成了占位（样本在公开的仓库里）', async () => {
  const files = (await readdir(FIXTURES, { recursive: true })).filter((f) => /\.(?:sse|json|txt)$/.test(f) && !f.startsWith('handwritten'))
  assert.ok(files.length > 10)
  for (const f of files) {
    const text = await readText(join(FIXTURES, f))
    assert.deepEqual(unmasked(text), [], `${f} 里还有原值`)
    assert.doesNotMatch(text, /\b(?:user|org|proj)-(?!REDACTED)(?=\w*\d)\w{12,}/, `${f} 里像是有账号的编号`)
  }
  const raw = '{"safety_identifier": "user-Fake123","prompt_cache_key":"fake-cache","turn_id":null,"items":[{"encrypted_content":"a\\"b=="}],"text":"不动"}'
  assert.deepEqual(unmasked(raw), ['safety_identifier', 'prompt_cache_key', 'encrypted_content'])
})

test('录下来的每一条流，读出来的和存下来的一样', async (t) => {
  const all = {}
  for (const file of streams) all[file] = await read(file)
  t.assert.fileSnapshot(all, join(STREAMS, 'read.json'))
})
