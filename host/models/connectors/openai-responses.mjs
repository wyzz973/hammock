/**
 * OpenAI 的 Responses 接口（POST {baseUrl}/responses，stream: true）。
 *
 * 已实测：反代上的 gpt-6.1-terra、gpt-6.3-astra、grok-4.7、grok-4.20-non-reasoning。
 *
 * 要点：
 *   - 无状态（store:false），每次把历史完整再发一遍。
 *   - 系统提示放在 input 的第一条 system 消息里，不用 instructions：OpenAI 文档说 GPT-6.2 起 instructions
 *     追加在 input 之后、不计入缓存；xAI 不允许 instructions 与 previous_response_id 同用。
 *   - 不认识的事件（例如反代的 response.metadata）忽略。
 */
import { ModelError, bearer, openStream, sseEvents, parseData, emptyUsage, dataUrl } from './base.mjs'
import { redactSecrets } from '../providers.mjs'

const EFFORT = { minimal: 'minimal', low: 'low', medium: 'medium', high: 'high' }

const RESPONSES_QUIRKS = {
  openai: {
    reasoning: (level) => (level === 'default' || !level ? null : { effort: level === 'off' ? 'none' : EFFORT[level] || 'low' }),
    include: ['reasoning.encrypted_content'],
    cacheKey: true,
  },
  xai: {
    reasoning: (level) => (level === 'default' || level === 'off' || !level ? null : { effort: level === 'minimal' ? 'low' : EFFORT[level] || 'low' }),
    include: null,
    cacheKey: true,
  },
  deepseek: {
    reasoning: (level) => (level === 'default' || !level ? null : { effort: level === 'off' ? 'none' : level === 'minimal' || level === 'low' ? 'low' : 'high' }),
    include: null,
    cacheKey: false,
  },
  generic: {
    reasoning: (level) => (level === 'default' || !level ? null : { effort: level === 'off' ? 'none' : EFFORT[level] || 'low' }),
    include: null,
    cacheKey: false,
  },
}

function quirksFor(vendor) {
  return RESPONSES_QUIRKS[vendor] || RESPONSES_QUIRKS.generic
}

/** 规范消息 → Responses 的 input 条目。 */
function toInputItems(req) {
  const items = []
  if (req.system) items.push({ role: 'system', content: req.system })
  for (const m of req.messages) {
    if (m.role === 'user') items.push({ role: 'user', content: m.content.map((p) => (p.type === 'image' ? { type: 'input_image', image_url: dataUrl(p) } : { type: 'input_text', text: p.text })) })
    else for (const p of m.content) if (p.text) items.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: p.text }] })
  }
  return items
}

/** @param {import('./base.mjs').ChatRequest} req */
export function buildRequest(req, ctx) {
  const q = quirksFor(ctx.vendor)
  const body = {
    model: req.model,
    input: toInputItems(req),
    stream: true,
    store: false,
  }
  const reasoning = q.reasoning(req.thinking)
  if (reasoning) body.reasoning = reasoning
  if (q.include) body.include = q.include
  if (req.maxOutputTokens) body.max_output_tokens = req.maxOutputTokens
  if (req.cacheKey && q.cacheKey) body.prompt_cache_key = req.cacheKey
  if (req.extraBody) Object.assign(body, req.extraBody)
  return {
    url: `${ctx.provider.baseUrl}/responses`,
    headers: { ...bearer(ctx.provider), ...(req.extraHeaders || {}) },
    body,
  }
}

export function mapUsage(u) {
  if (!u) return null
  return {
    ...emptyUsage(),
    inputTokens: u.input_tokens ?? null,
    outputTokens: u.output_tokens ?? null,
    cachedInputTokens: u.input_tokens_details?.cached_tokens ?? null,
    reasoningTokens: u.output_tokens_details?.reasoning_tokens ?? null,
  }
}

/**
 * @param {import('./base.mjs').ChatRequest} req
 * @param {import('./base.mjs').ConnectorContext} ctx
 */
export async function* stream(req, ctx) {
  const { url, headers, body } = buildRequest(req, ctx)
  const { response, abort } = await openStream({ url, headers, body, signal: ctx.signal, fetchImpl: ctx.fetch, secrets: ctx.secrets })
  let usage = null
  let finishReason = null
  try {
    yield { type: 'open', status: response.status }
    for await (const ev of sseEvents(response)) {
      const j = parseData(ev.data)
      if (j === null) break
      if (!j || typeof j !== 'object') continue
      const type = j.type || ev.event
      switch (type) {
        case 'response.output_text.delta':
          if (j.delta) yield { type: 'text', delta: j.delta }
          break
        case 'response.reasoning_summary_text.delta':
        case 'response.reasoning_text.delta':
          if (j.delta) yield { type: 'thinking', delta: j.delta }
          break
        case 'response.completed':
        case 'response.incomplete': {
          const r = j.response || {}
          usage = mapUsage(r.usage)
          finishReason = type === 'response.incomplete' ? (r.incomplete_details?.reason || 'incomplete') : 'completed'
          break
        }
        case 'response.failed': {
          const e = j.response?.error || {}
          throw new ModelError(`模型生成失败：${redactSecrets(`${e.code || ''} ${e.message || JSON.stringify(e)}`, ctx.secrets).slice(0, 400)}`, { code: e.code || 'RESPONSE_FAILED' })
        }
        case 'error':
          throw new ModelError(`模型接口在流中报错：${redactSecrets(`${j.code || ''} ${j.message || ''}`, ctx.secrets).slice(0, 400)}`, { code: j.code || 'STREAM_ERROR' })
        default:
          break
      }
    }
    if (usage) yield { type: 'usage', usage }
    yield { type: 'done', finishReason, usage }
  } finally {
    abort()
  }
}

export default { name: 'openai-responses', buildRequest, stream }
