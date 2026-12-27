/**
 * Anthropic 的 Messages 接口（POST {baseUrl}/v1/messages，stream: true）。
 *
 * ⚠ 未经真实接口验证：手头没有 Anthropic 的密钥。按官方文档实现（2026-12-20 读取）：
 *   https://platform.claude.com/docs/en/build-with-claude/streaming
 *   https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 *   https://platform.claude.com/docs/en/build-with-claude/thinking
 * 测试用的流式样本是按文档事件格式手写的（fixtures/handwritten/）。
 *
 * 要点：
 *   - SSE 事件：message_start → (content_block_start → content_block_delta* → content_block_stop)* → message_delta → message_stop，
 *     ping 可能出现在任何位置；HTTP 200 之后也可能来一个 error 事件。
 *   - 缓存：请求体顶层的 cache_control:{type:'ephemeral'} 是自动缓存（落在最后一个可缓存块上）。
 *   - 版本头用 2023-06-01：2026-10-21 版会对 temperature 等参数报 400，两版都有效。
 *   - 思考开关因模型而异（Opus 5.5 不能关，Sonnet 5.5 的 disabled 会 400），由档案选 thinking 档位。
 */
import { ModelError, openStream, sseEvents, parseData, emptyUsage } from './base.mjs'
import { redactSecrets } from '../providers.mjs'

export const ANTHROPIC_VERSION = '2023-06-01'

function thinkingParams(level) {
  if (!level || level === 'default') return {}
  if (level === 'off') return { thinking: { type: 'disabled' } }
  const effort = level === 'minimal' || level === 'low' ? 'low' : level === 'medium' ? 'medium' : 'high'
  return { thinking: { type: 'adaptive' }, output_config: { effort } }
}

function imageBlock(p) {
  return { type: 'image', source: { type: 'base64', media_type: p.mime || 'image/png', data: p.data } }
}

function textOrImage(parts) {
  const out = []
  for (const p of parts) {
    if (p.type === 'text' && p.text) out.push({ type: 'text', text: p.text })
    else if (p.type === 'image') out.push(imageBlock(p))
  }
  return out
}

/** 规范消息 → messages。相邻的 user 消息合并成一条。 */
function toAnthropicMessages(req) {
  const out = []
  for (const m of req.messages) {
    const content = textOrImage(m.content)
    if (!content.length) continue
    const last = out.at(-1)
    if (m.role === 'user' && last?.role === 'user') last.content.push(...content)
    else out.push({ role: m.role, content })
  }
  return out
}

/** @param {import('./base.mjs').ChatRequest} req */
export function buildRequest(req, ctx) {
  const body = {
    model: req.model,
    max_tokens: req.maxOutputTokens || 4096,
    stream: true,
    messages: toAnthropicMessages(req),
    cache_control: { type: 'ephemeral' },
  }
  if (req.system) body.system = [{ type: 'text', text: req.system }]
  Object.assign(body, thinkingParams(req.thinking))
  if (req.extraBody) Object.assign(body, req.extraBody)
  const headers = {
    'x-api-key': ctx.provider.apiKey,
    'anthropic-version': ANTHROPIC_VERSION,
    ...(req.extraHeaders || {}),
  }
  const base = ctx.provider.baseUrl.replace(/\/v1$/, '')
  return { url: `${base}/v1/messages`, headers, body }
}

export function mapUsage(u, prev = null) {
  if (!u) return prev
  const cur = prev ? { ...prev } : emptyUsage()
  const read = u.cache_read_input_tokens
  const write = u.cache_creation_input_tokens
  if (u.input_tokens != null || read != null || write != null) {
    const input = (u.input_tokens ?? 0) + (read ?? 0) + (write ?? 0)
    cur.inputTokens = input
    if (read != null) cur.cachedInputTokens = read
  }
  if (u.output_tokens != null) cur.outputTokens = u.output_tokens
  if (u.output_tokens_details?.thinking_tokens != null) cur.reasoningTokens = u.output_tokens_details.thinking_tokens
  return cur
}

/**
 * @param {import('./base.mjs').ChatRequest} req
 * @param {import('./base.mjs').ConnectorContext} ctx
 */
export async function* stream(req, ctx) {
  const { url, headers, body } = buildRequest(req, ctx)
  const { response, abort } = await openStream({ url, headers, body, signal: ctx.signal, fetchImpl: ctx.fetch, secrets: ctx.secrets })
  let wrote = false
  let usage = null
  let finishReason = null
  try {
    yield { type: 'open', status: response.status }
    for await (const ev of sseEvents(response)) {
      const j = parseData(ev.data)
      if (!j || typeof j !== 'object') continue
      const type = j.type || ev.event
      if (type === 'message_start') {
        usage = mapUsage(j.message?.usage, usage)
      } else if (type === 'content_block_start') {
        const text = j.content_block?.type === 'text' && j.content_block.text
        if (text) { wrote = true; yield { type: 'text', delta: text } }
      } else if (type === 'content_block_delta') {
        const d = j.delta || {}
        if (d.type === 'text_delta' && d.text) { wrote = true; yield { type: 'text', delta: d.text } }
        else if (d.type === 'thinking_delta' && d.thinking) yield { type: 'thinking', delta: d.thinking }
      } else if (type === 'message_delta') {
        if (j.delta?.stop_reason) finishReason = j.delta.stop_reason
        usage = mapUsage(j.usage, usage)
      } else if (type === 'message_stop') {
        break
      } else if (type === 'error') {
        const e = j.error || {}
        throw new ModelError(`模型接口在流中报错：${redactSecrets(`${e.type || ''} ${e.message || ''}`, ctx.secrets).slice(0, 400)}`, {
          code: e.type || 'STREAM_ERROR',
          retryable: e.type === 'overloaded_error' || e.type === 'rate_limit_error' || e.type === 'api_error',
        })
      }
    }
    // 安全分类器拦下的也是 HTTP 200，内容多半是空的：不说出来，看着就像它什么都没写
    if (finishReason === 'refusal' && !wrote) {
      throw new ModelError('模型不肯回答这一次', { code: 'REFUSED' })
    }
    if (usage) yield { type: 'usage', usage }
    yield { type: 'done', finishReason, usage }
  } finally {
    abort()
  }
}

export default { name: 'anthropic-messages', buildRequest, stream }
