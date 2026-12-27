/**
 * Google Gemini 接口（POST {baseUrl}/models/{model}:streamGenerateContent?alt=sse）。
 *
 * ⚠ 未经真实接口验证：手头没有 Gemini 的密钥。按官方文档实现（2026-12-20 读取；ai.google.dev 的页面
 * 现在跳转到 aistudio.google.com/docs/…?generate-content=true）：
 *   text-generation#streaming-responses、thinking、caching，
 *   以及 generativelanguage.googleapis.com/$discovery/rest?version=v1beta 的字段定义。
 * 测试用的流式样本是按文档手写的（fixtures/handwritten/）。
 *
 * 要点：
 *   - 每个 SSE data 是一个完整的 GenerateContentResponse。
 *   - 请求用 camelCase（响应总是 camelCase）。
 *   - 思考档位：generationConfig.thinkingConfig.thinkingLevel（minimal/low/medium/high/xhigh，因模型而异）；
 *     Gemini 4 不能关闭思考，off 映射到 minimal。
 *   - 隐式缓存自动生效；命中量在 usageMetadata.cachedContentTokenCount，promptTokenCount 已包含它。
 */
import { ModelError, openStream, sseEvents, parseData, emptyUsage } from './base.mjs'
import { redactSecrets } from '../providers.mjs'

function thinkingConfig(level) {
  if (!level || level === 'default') return null
  const map = { off: 'minimal', minimal: 'minimal', low: 'low', medium: 'medium', high: 'high' }
  return { thinkingLevel: map[level] || 'low' }
}

function inline(p) {
  return { inlineData: { mimeType: p.mime || 'image/png', data: p.data } }
}

/** 规范消息 → contents。相邻同角色的内容合并成一条。 */
function toContents(req) {
  const out = []
  for (const m of req.messages) {
    const role = m.role === 'assistant' ? 'model' : 'user'
    const parts = m.content.flatMap((p) => (p.type === 'image' ? [inline(p)] : p.text ? [{ text: p.text }] : []))
    if (!parts.length) continue
    const last = out.at(-1)
    if (last?.role === role) last.parts.push(...parts)
    else out.push({ role, parts })
  }
  return out
}

/** @param {import('./base.mjs').ChatRequest} req */
export function buildRequest(req, ctx) {
  const body = { contents: toContents(req) }
  if (req.system) body.systemInstruction = { parts: [{ text: req.system }] }
  const generationConfig = {}
  if (req.maxOutputTokens) generationConfig.maxOutputTokens = req.maxOutputTokens
  const tc = thinkingConfig(req.thinking)
  if (tc) generationConfig.thinkingConfig = tc
  if (Object.keys(generationConfig).length) body.generationConfig = generationConfig
  if (req.extraBody) Object.assign(body, req.extraBody)
  return {
    url: `${ctx.provider.baseUrl}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`,
    headers: { 'x-goog-api-key': ctx.provider.apiKey, ...(req.extraHeaders || {}) },
    body,
  }
}

export function mapUsage(u) {
  if (!u) return null
  return {
    ...emptyUsage(),
    inputTokens: u.promptTokenCount ?? null,
    outputTokens: u.candidatesTokenCount ?? null,
    cachedInputTokens: u.cachedContentTokenCount ?? null,
    reasoningTokens: u.thoughtsTokenCount ?? null,
  }
}

const BAD_FINISH = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'])

/**
 * @param {import('./base.mjs').ChatRequest} req
 * @param {import('./base.mjs').ConnectorContext} ctx
 */
export async function* stream(req, ctx) {
  const { url, headers, body } = buildRequest(req, ctx)
  const { response, abort } = await openStream({ url, headers, body, signal: ctx.signal, fetchImpl: ctx.fetch, secrets: ctx.secrets })
  let usage = null
  let finishReason = null
  let wrote = false
  try {
    yield { type: 'open', status: response.status }
    for await (const ev of sseEvents(response)) {
      const j = parseData(ev.data)
      if (!j || typeof j !== 'object') continue
      if (j.error) {
        throw new ModelError(`模型接口在流中报错：${redactSecrets(`${j.error.status || ''} ${j.error.message || ''}`, ctx.secrets).slice(0, 400)}`, { code: j.error.status || 'STREAM_ERROR' })
      }
      if (j.promptFeedback?.blockReason) {
        throw new ModelError(`提示被拦截：${j.promptFeedback.blockReason}`, { code: 'BLOCKED' })
      }
      if (j.usageMetadata) usage = mapUsage(j.usageMetadata)
      const cand = j.candidates?.[0]
      if (!cand) continue
      for (const part of cand.content?.parts || []) {
        if (typeof part.text !== 'string' || !part.text) continue
        if (!part.thought) wrote = true
        yield { type: part.thought ? 'thinking' : 'text', delta: part.text }
      }
      if (cand.finishReason) finishReason = cand.finishReason
    }
    if (finishReason && BAD_FINISH.has(finishReason) && !wrote) {
      throw new ModelError(`模型异常结束：${finishReason}`, { code: finishReason })
    }
    if (usage) yield { type: 'usage', usage }
    yield { type: 'done', finishReason, usage }
  } finally {
    abort()
  }
}

export default { name: 'gemini', buildRequest, stream }
