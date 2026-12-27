/**
 * OpenAI 兼容的聊天接口（POST {baseUrl}/chat/completions，stream: true）。
 *
 * 已实测：反代上的 gpt-6.1-terra / gpt-6.3-astra、grok-4.7 / grok-4.20-non-reasoning，DeepSeek 直连的 deepseek-flash。
 *
 * 厂商差异（vendor 决定）：
 *   - 思考开关：OpenAI 用 reasoning_effort（none/minimal/low/medium/high）；xAI 只有 grok-4.7 这类推理模型接受
 *     reasoning_effort，且不接受 none；DeepSeek 用 thinking:{type:'enabled'|'disabled'}，开启时再配 reasoning_effort。
 *     智谱、火山方舟关思考的写法和 DeepSeek 一样；百炼、硅基流动是 enable_thinking:false。
 *   - 用量：OpenAI/xAI 在最后一个 choices 为空的块里给 usage；DeepSeek 把 usage 放在带 finish_reason 的最后一块；
 *     xAI 可能每块都带，取最后一次非空的。缓存命中：prompt_tokens_details.cached_tokens 或 prompt_cache_hit_tokens。
 */
import { ModelError, bearer, openStream, sseEvents, parseData, emptyUsage, dataUrl } from './base.mjs'
import { redactSecrets } from '../providers.mjs'

const EFFORT = { minimal: 'minimal', low: 'low', medium: 'medium', high: 'high' }

/** 每家厂商的差异。没列出的厂商按 generic 处理。 */
const CHAT_QUIRKS = {
  openai: {
    thinking: (level) => (level === 'default' || !level ? {} : { reasoning_effort: level === 'off' ? 'none' : EFFORT[level] || 'low' }),
    cacheKey: (key) => ({ prompt_cache_key: key }),
  },
  xai: {
    // grok-4.7 不接受 none；非推理模型不接受这个参数。off 时什么都不发，由档案选合适的档位。
    thinking: (level) => (level === 'default' || level === 'off' || !level ? {} : { reasoning_effort: level === 'minimal' ? 'low' : EFFORT[level] || 'low' }),
    cacheKey: (key) => ({ prompt_cache_key: key }),
  },
  deepseek: {
    thinking: (level) => {
      if (level === 'default' || !level) return {}
      if (level === 'off') return { thinking: { type: 'disabled' } }
      return { thinking: { type: 'enabled' }, reasoning_effort: level === 'minimal' || level === 'low' ? 'low' : 'high' }
    },
    cacheKey: null,            // 文档：prompt_cache_key 被忽略
  },
  generic: {
    thinking: (level) => (level === 'default' || !level ? {} : { reasoning_effort: level === 'off' ? 'none' : EFFORT[level] || 'low' }),
    cacheKey: null,
  },
}
/** 别的都和 generic 一样，只是关思考的写法不同。没实测过，照各家文档（2026-12-26 读取）。 */
const turnsOffWith = (off) => ({ ...CHAT_QUIRKS.generic, thinking: (level) => (level === 'off' ? off : CHAT_QUIRKS.generic.thinking(level)) })
CHAT_QUIRKS.zhipu = CHAT_QUIRKS.ark = turnsOffWith({ thinking: { type: 'disabled' } })
CHAT_QUIRKS.qwen = CHAT_QUIRKS.siliconflow = turnsOffWith({ enable_thinking: false })

function quirksFor(vendor) {
  return CHAT_QUIRKS[vendor] || CHAT_QUIRKS.generic
}

function userContent(parts) {
  const usable = parts.filter((p) => p.type === 'text' || p.type === 'image')
  if (usable.every((p) => p.type === 'text')) return usable.map((p) => p.text).join('\n')
  return usable.map((p) => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: dataUrl(p) } }))
}

/** 规范消息 → chat/completions 的 messages。 */
function toChatMessages(req) {
  const out = []
  if (req.system) out.push({ role: 'system', content: req.system })
  for (const m of req.messages) {
    if (m.role === 'user') out.push({ role: 'user', content: userContent(m.content) })
    else {
      const text = m.content.map((p) => p.text).join('')
      if (text) out.push({ role: 'assistant', content: text })
    }
  }
  return out
}

/** @param {import('./base.mjs').ChatRequest} req */
export function buildRequest(req, ctx) {
  const q = quirksFor(ctx.vendor)
  const body = {
    model: req.model,
    messages: toChatMessages(req),
    stream: true,
    stream_options: { include_usage: true },
  }
  Object.assign(body, q.thinking(req.thinking))
  if (req.maxOutputTokens) body.max_tokens = req.maxOutputTokens
  if (req.cacheKey && q.cacheKey) Object.assign(body, q.cacheKey(req.cacheKey))
  if (req.extraBody) Object.assign(body, req.extraBody)
  return {
    url: `${ctx.provider.baseUrl}/chat/completions`,
    headers: { ...bearer(ctx.provider), ...(req.extraHeaders || {}) },
    body,
  }
}

export function mapUsage(u) {
  if (!u) return null
  return {
    ...emptyUsage(),
    inputTokens: u.prompt_tokens ?? null,
    outputTokens: u.completion_tokens ?? null,
    cachedInputTokens: u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? null,
    reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? null,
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
      if (j.error) {
        throw new ModelError(`模型接口在流中报错：${redactSecrets(JSON.stringify(j.error), ctx.secrets).slice(0, 400)}`, { code: 'STREAM_ERROR' })
      }
      if (j.usage) {
        usage = mapUsage(j.usage)
      }
      const choice = j.choices?.[0]
      if (!choice) continue
      const d = choice.delta || {}
      const r = typeof d.reasoning_content === 'string' ? d.reasoning_content : typeof d.reasoning === 'string' ? d.reasoning : ''
      if (r) yield { type: 'thinking', delta: r }
      if (typeof d.content === 'string' && d.content) yield { type: 'text', delta: d.content }
      if (choice.finish_reason) finishReason = choice.finish_reason
    }
    if (usage) yield { type: 'usage', usage }
    yield { type: 'done', finishReason, usage }
  } finally {
    abort()
  }
}

export default { name: 'openai-chat', buildRequest, stream }
