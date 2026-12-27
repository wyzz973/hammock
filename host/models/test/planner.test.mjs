/**
 * 规划器（screen.mjs）测试：条目的次序，中止时断开连接，错误不带密钥，写不完时的保护，调优用的输入输出。全部离线。
 * 平常问谁、谁顶上，见 screen-planner.test.mjs。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ModelError } from '../connectors/base.mjs'
import { SCREEN_LIMITS } from '../dialects/screen.mjs'
import { createScreenPlanner } from '../screen.mjs'
import { PROVIDER, fakeFetch } from './helpers.mjs'

const profile = { id: 't', label: '甲', vendor: 'x', provider: 'x', connector: 'openai-chat', model: 'm', capabilities: { vision: true, coordSpace: 'view-px' }, tuning: { thinking: 'off' } }
const PICTURE = 'QUJD'.repeat(2000)
const look = { seq: 1, at: 0, display: { id: 1, x: 0, y: 0, width: 100, height: 60 }, picture: { data: PICTURE, width: 100, height: 60 }, front: null, controls: { elements: [], texts: [] } }
const now = { said: [{ text: '点一下' }], did: [], notes: [], look }

const chunk = (delta, more = {}) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, ...more }] })}\n\n`
/** 一段文字，七个字一片。 */
const text = (s) => s.match(/[\s\S]{1,7}/g).map((content) => chunk({ content })).join('')
const END = 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"prompt_cache_hit_tokens":8}}\n\ndata: [DONE]\n\n'

const make = (responses, options) => {
  const fetch = fakeFetch(responses)
  return createScreenPlanner('t', { profile, provider: PROVIDER, fetch, ...options }).then((planner) => ({ planner, fetch }))
}
const collect = async (planner, req = { now }) => { const items = []; for await (const item of planner.ask(req)) items.push(item); return items }
const lines = (items) => items.filter((i) => i.type === 'command').map((i) => i.command.line)

test('条目的次序：先说在问了，第一个字用了多久，写完一行出一条，最后带上整段原文和用量', async () => {
  const { planner } = await make([text('click "发送"#12\ndone "好了"\n') + END])
  const items = await collect(planner)
  assert.deepEqual(items.map((i) => (i.type === 'model' ? `model:${i.phase}` : i.type)), ['model:request', 'model:first_token', 'command', 'command', 'model:done'])
  assert.equal(typeof items[1].ms, 'number')
  assert.equal(items.at(-1).text, 'click "发送"#12\ndone "好了"\n')
  assert.deepEqual(items.at(-1).usage, { inputTokens: 10, outputTokens: 2, cachedInputTokens: 8, reasoningTokens: null })
})

test('signal 中止：立即结束，断开与模型的连接，不再出声', async () => {
  const { planner, fetch } = await make([{ text: text('click "发送"#12\n'), hang: true }])
  const ctl = new AbortController()
  const seen = []
  const t0 = Date.now()
  for await (const item of planner.ask({ now, signal: ctl.signal })) {
    seen.push(item)
    if (item.type === 'command') ctl.abort()
  }
  assert.ok(Date.now() - t0 < 2000, '中止后很快结束')
  assert.deepEqual([seen.at(-1).type, fetch.calls[0].aborted], ['command', true])
})

test('调用方提前结束迭代：同样断开连接；已经中止的 signal：不发请求', async () => {
  const { planner, fetch } = await make([{ text: text('click "发送"#12\n'), hang: true }])
  for await (const item of planner.ask({ now })) if (item.type === 'command') break
  assert.equal(fetch.calls[0].aborted, true)
  assert.deepEqual(await collect(planner, { now, signal: AbortSignal.abort() }), [])
  assert.equal(fetch.calls.length, 1)
})

test('HTTP 错误抛 ModelError，说得出是谁，信息里没有密钥', async () => {
  const { planner } = await make([{ status: 400, text: `{"error":{"message":"Upstream error: 400 key=${PROVIDER.apiKey}"}}` }])
  await assert.rejects(collect(planner), (e) => e instanceof ModelError && e.status === 400 && e.who === '甲' && !e.message.includes(PROVIDER.apiKey))
})

test('写到一半停住：到时间就断开，写出来的照样要，说明白是停住了', async () => {
  const { planner, fetch } = await make([{ text: text('click "发送"#12\n'), hang: true }], { limits: { stallMs: 120, firstEventMs: 10_000, roundMs: 10_000 } })
  const t0 = performance.now()
  const items = await collect(planner)
  assert.ok(performance.now() - t0 < 3000, '不等到别的超时')
  assert.deepEqual(lines(items), ['click "发送"#12'])
  assert.deepEqual(items.slice(-2).map((i) => i.message ?? i.phase), ['模型写到一半停住了', 'done'], '正常收尾，不是悄悄消失')
  assert.equal(fetch.calls[0].aborted, true)
})

test('一行没完没了地写：总共超过上限就断开；一直写得很慢，超过一轮的时限也断开', async () => {
  const flood = await make([{ text: text(`type "${Array.from({ length: 400 }, (_, i) => `第${i}句。`).join('')}`), hang: true }], { limits: { maxChars: 600 } })
  await assert.rejects(collect(flood.planner), { code: 'TIMEOUT', message: '写得太长，多半是在重复' })
  assert.equal(flood.fetch.calls[0].aborted, true)
  const slow = await make([{ text: text('done "还没写完'), hang: true }], { limits: { roundMs: 150, stallMs: 200 } })
  await assert.rejects(collect(slow.planner), { code: 'TIMEOUT', message: /还没写完$/ })
})

test('保护的缺省值：等第一个字不比中途停顿严；一轮的时限最宽', () => {
  assert.ok(SCREEN_LIMITS.firstEventMs >= SCREEN_LIMITS.stallMs)
  assert.ok(SCREEN_LIMITS.roundMs >= SCREEN_LIMITS.firstEventMs)
})

test('调优开关：dumpDir 把每一次的输入输出存成 JSON，图片只记长度，密钥不落盘', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-models-test-dump-'))
  try {
    const { planner } = await make([text(`click "发送"#12\nsay "${PROVIDER.apiKey}"\n`) + END], { dumpDir: dir })
    await collect(planner)
    const files = await readdir(dir)
    assert.equal(files.length, 1)
    const raw = await readFile(join(dir, files[0]), 'utf8')
    const record = JSON.parse(raw)
    assert.match(record.text, /^click "发送"#12\n/)
    assert.equal(record.profile, 't')
    assert.ok(record.request.system.length > 100)
    assert.ok(!raw.includes(PROVIDER.apiKey), '密钥不落盘')
    assert.ok(!raw.includes(PICTURE) && raw.includes(`<base64 ${PICTURE.length}>`), '图片内容不落盘')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
