/**
 * 连接器单元测试：SSE 解析、各家请求体的差异、错误清洗。
 * Anthropic 与 Gemini 用按官方文档手写的流（fixtures/handwritten/），未经真实接口验证。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { getConnector } from '../connectors/index.mjs'
import { sseEvents, ModelError } from '../connectors/base.mjs'
import { buildRequest as chatBuild } from '../connectors/openai-chat.mjs'
import { buildRequest as respBuild } from '../connectors/openai-responses.mjs'
import { buildRequest as anthBuild } from '../connectors/anthropic-messages.mjs'
import { buildRequest as gemBuild } from '../connectors/gemini.mjs'
import { HANDWRITTEN, fakeFetch, readText, PROVIDER } from './helpers.mjs'

async function run(name, text, req = { model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }, ctx = {}) {
  const fetch = fakeFetch([text])
  const events = []
  for await (const e of getConnector(name).stream(req, { provider: PROVIDER, fetch, ...ctx })) events.push(e)
  return { events, fetch }
}

test('SSE 解析：CRLF、注释、多行 data、切在任意字节', async () => {
  const text = ': comment\r\nevent: a\r\ndata: {"x":1}\r\n\r\ndata: line1\ndata: line2\n\ndata: [DONE]\n\n'
  for (let seed = 1; seed < 6; seed++) {
    const fetch = fakeFetch([text], { seed })
    const res = await fetch('u', { body: '{}' })
    const out = []
    for await (const ev of sseEvents(res)) out.push(ev)
    assert.deepEqual(out, [{ event: 'a', data: '{"x":1}' }, { event: 'message', data: 'line1\nline2' }, { event: 'message', data: '[DONE]' }])
  }
})

test('openai-chat：流中的 error 对象和 HTTP 错误都抛 ModelError，且不带密钥', async () => {
  await assert.rejects(run('openai-chat', 'data: {"error":{"message":"bad"}}\n\n'), (e) => e instanceof ModelError && /bad/.test(e.message))
  const fetch = fakeFetch([{ status: 401, text: `{"error":{"message":"invalid key ${PROVIDER.apiKey}"}}` }])
  const it = getConnector('openai-chat').stream({ model: 'm', messages: [] }, { provider: PROVIDER, fetch, secrets: [PROVIDER.apiKey] })
  await assert.rejects(it.next(), (e) => e instanceof ModelError && e.status === 401 && !e.message.includes(PROVIDER.apiKey) && /redacted/.test(e.message))
})

const said = (role, ...content) => ({ role, content: content.map((c) => (typeof c === 'string' ? { type: 'text', text: c } : c)) })
const PICTURE = { type: 'image', mime: 'image/png', data: 'AA' }
/** 一轮说过话、带一张图的请求。 */
const REQ = { model: 'm', system: 's', messages: [said('user', 'go'), said('assistant', 'click 1,2'), said('user', 'next', PICTURE)], thinking: 'off', cacheKey: 'k' }
const bodyOf = (build, vendor, req = REQ) => build(req, { provider: PROVIDER, vendor }).body

test('openai-chat：系统提示在最前，图片是 data URL；缓存的键只给认它的', () => {
  const { messages, prompt_cache_key } = bodyOf(chatBuild, 'openai')
  assert.deepEqual(messages, [
    { role: 'system', content: 's' }, { role: 'user', content: 'go' }, { role: 'assistant', content: 'click 1,2' },
    { role: 'user', content: [{ type: 'text', text: 'next' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }] },
  ])
  assert.equal(prompt_cache_key, 'k')
  assert.equal(bodyOf(chatBuild, 'deepseek').prompt_cache_key, undefined)
})

test('openai-responses：系统提示放在 input 里；不存；加密的推理只向 OpenAI 要', () => {
  const body = bodyOf(respBuild, 'openai')
  assert.deepEqual(body.input, [
    { role: 'system', content: 's' }, { role: 'user', content: [{ type: 'input_text', text: 'go' }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'click 1,2' }] },
    { role: 'user', content: [{ type: 'input_text', text: 'next' }, { type: 'input_image', image_url: 'data:image/png;base64,AA' }] },
  ])
  assert.deepEqual([body.reasoning, body.store, body.prompt_cache_key, body.include], [{ effort: 'none' }, false, 'k', ['reasoning.encrypted_content']])
  assert.equal(bodyOf(respBuild, 'xai').include, undefined)
})

test('anthropic-messages：按文档的请求和流（未经真实接口验证）', async () => {
  const { events, fetch } = await run('anthropic-messages', await readText(join(HANDWRITTEN, 'anthropic.sse')), REQ)
  const heard = (type) => events.filter((e) => e.type === type).map((e) => e.delta).join('')
  assert.deepEqual([heard('text'), heard('thinking')], ["I'll click the button and type hello.", 'The Increment primary button is at the top left.'])
  assert.deepEqual(events.at(-1), { type: 'done', finishReason: 'end_turn', usage: { inputTokens: 312 + 6100, outputTokens: 89, cachedInputTokens: 6100, reasoningTokens: null } })
  const { url, headers, body } = fetch.calls[0]
  assert.ok(url.endsWith('/v1/messages'))
  assert.deepEqual([headers['x-api-key'], headers['anthropic-version']], [PROVIDER.apiKey, '2023-06-01'])
  assert.deepEqual([body.cache_control, body.thinking, body.max_tokens > 0], [{ type: 'ephemeral' }, { type: 'disabled' }, true])
  assert.deepEqual(body.messages.at(-1).content[1].source, { type: 'base64', media_type: 'image/png', data: 'AA' })
})

test('anthropic-messages：200 之后的 error 事件抛 ModelError；挨着的两条 user 合成一条', async () => {
  await assert.rejects(run('anthropic-messages', await readText(join(HANDWRITTEN, 'anthropic-error.sse'))), (e) => e instanceof ModelError && e.code === 'overloaded_error' && e.retryable)
  const { messages } = bodyOf(anthBuild, undefined, { model: 'x', messages: [said('user', 'a'), said('user', 'b'), said('assistant', '')] })
  assert.deepEqual(messages, [{ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }])
})

test('gemini：按文档的请求和流（未经真实接口验证）', async () => {
  const { events, fetch } = await run('gemini', await readText(join(HANDWRITTEN, 'gemini.sse')), { ...REQ, model: 'gemini-helium' })
  assert.deepEqual(events.filter((e) => ['text', 'thinking'].includes(e.type)).map((e) => e.type), ['thinking', 'text'])
  assert.equal(events.at(-1).usage.cachedInputTokens, 1024)
  const { url, headers, body } = fetch.calls[0]
  assert.ok(url.endsWith('/models/gemini-helium:streamGenerateContent?alt=sse'))
  assert.equal(headers['x-goog-api-key'], PROVIDER.apiKey)
  assert.deepEqual([body.generationConfig.thinkingConfig, body.systemInstruction.parts[0].text], [{ thinkingLevel: 'minimal' }, 's'])
  assert.deepEqual(body.contents.map((c) => c.role), ['user', 'model', 'user'])
  assert.deepEqual(body.contents[2].parts[1], { inlineData: { mimeType: 'image/png', data: 'AA' } })
  assert.equal(bodyOf(gemBuild, undefined, { ...REQ, thinking: 'low' }).generationConfig.thinkingConfig.thinkingLevel, 'low')
})

test('没有密钥的服务：不带空的 Authorization', () => {
  const req = { model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }
  const headers = (build, apiKey) => build(req, { provider: { baseUrl: 'http://127.0.0.1:9/v1', apiKey }, vendor: 'compatible' }).headers
  for (const build of [chatBuild, respBuild]) assert.deepEqual([headers(build, null), headers(build, 'fake-key-0001')], [{}, { Authorization: 'Bearer fake-key-0001' }])
})

test('openai-chat：关思考的写法各家不一样，别的档位照旧', () => {
  const sent = (vendor, thinking) => {
    const { thinking: t, enable_thinking: e, reasoning_effort: r } = chatBuild({ model: 'm', messages: [], thinking }, { provider: PROVIDER, vendor }).body
    return JSON.parse(JSON.stringify({ t, e, r }))
  }
  for (const vendor of ['zhipu', 'ark', 'deepseek']) assert.deepEqual(sent(vendor, 'off'), { t: { type: 'disabled' } }, vendor)
  for (const vendor of ['qwen', 'siliconflow']) assert.deepEqual(sent(vendor, 'off'), { e: false }, vendor)
  for (const vendor of ['zhipu', 'ark', 'qwen', 'siliconflow', 'moonshot', 'compatible']) assert.deepEqual([sent(vendor, 'low'), sent(vendor, 'default')], [{ r: 'low' }, {}], vendor)
  for (const vendor of ['compatible', 'openai']) assert.deepEqual(sent(vendor, 'off'), { r: 'none' })
  assert.deepEqual([sent('xai', 'off'), sent('xai', 'low')], [{}, { r: 'low' }], 'xAI 不收 none')
})

test('anthropic-messages：不肯回答的也是 200，内容是空的：要报出来；写到一半才停的，写出来的留着', async () => {
  const flow = (...events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  const refusal = { type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 0 } }
  await assert.rejects(run('anthropic-messages', flow({ type: 'message_start', message: {} }, refusal, { type: 'message_stop' })), (err) => err instanceof ModelError && err.code === 'REFUSED')
  const { events } = await run('anthropic-messages', flow(
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'click 1,2\n' } },
    { type: 'content_block_stop', index: 0 }, refusal, { type: 'message_stop' },
  ))
  assert.deepEqual([events.find((e) => e.type === 'text').delta, events.at(-1).type, events.at(-1).finishReason], ['click 1,2\n', 'done', 'refusal'])
})
