/**
 * 连接器的公共部分：统一的请求/消息/事件形态（JSDoc）、HTTP 流式请求、SSE 解析、错误类型。
 *
 * 连接器解决“怎么跟这家的接口说话”。它把一个与厂商无关的 ChatRequest 变成流式的 ConnectorEvent，
 * 不关心屏幕和指令——那是方言（host/models/dialects/）的事。
 *
 * ───────────── 请求 ─────────────
 * @typedef {Object} ChatRequest
 * @property {string} model                     发给接口的模型名
 * @property {string} [system]                  系统提示
 * @property {Message[]} messages
 * @property {'off'|'minimal'|'low'|'medium'|'high'|'default'} [thinking]  由连接器按厂商翻译成各家参数
 * @property {number} [maxOutputTokens]
 * @property {string} [cacheKey]                前缀缓存的路由键（prompt_cache_key 等），厂商不支持时忽略
 * @property {Object} [extraBody]               浅合并进请求体，优先级最高（档案里的特殊参数）
 * @property {Object} [extraHeaders]
 *
 * ───────────── 消息 ─────────────
 * @typedef {Object} Message
 * @property {'user'|'assistant'} role
 * @property {Part[]} content
 *
 * Part 的种类（type）：
 *   text         { text }
 *   image        { mime, data }                     data 为 base64
 *
 * ───────────── 事件 ─────────────
 * ConnectorEvent（stream() 产出，按时间顺序）：
 *   { type:'open', status }                         响应头到达
 *   { type:'text', delta }
 *   { type:'thinking', delta }
 *   { type:'usage', usage }
 *   { type:'done', finishReason, usage }
 *
 * @typedef {Object} Usage
 * @property {number|null} inputTokens
 * @property {number|null} outputTokens
 * @property {number|null} cachedInputTokens
 * @property {number|null} reasoningTokens
 *
 * ───────────── 连接器 ─────────────
 * @typedef {Object} Connector
 * @property {string} name
 * @property {(req: ChatRequest, ctx: ConnectorContext) => {url:string, headers:Object, body:Object}} buildRequest   纯函数，便于测试
 * @property {(req: ChatRequest, ctx: ConnectorContext) => AsyncGenerator<ConnectorEvent>} stream
 *
 * @typedef {Object} ConnectorContext
 * @property {{baseUrl:string, apiKey:string|null}} provider   apiKey 为空：不带密钥（本机的服务多半不要）
 * @property {string} [vendor]                  例如 'openai'、'xai'、'deepseek'，决定厂商差异的处理
 * @property {AbortSignal} [signal]             中止时断开连接
 * @property {typeof fetch} [fetch]             测试时注入录制回放；缺省是 ./http.mjs 的 httpFetch
 * @property {string[]} [secrets]               清洗错误信息用
 * @property {(w:string)=>void} [onWarning]
 */
import { redactSecrets } from '../providers.mjs'
import { httpFetch } from './http.mjs'

/** 模型接口错误。message 已清洗，不含密钥。 */
export class ModelError extends Error {
  constructor(message, { status = null, code = null, retryable = false, retryAfterMs = null, cause } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'ModelError'
    this.status = status
    this.code = code
    this.retryable = retryable
    this.retryAfterMs = retryAfterMs // 接口说了隔多久再来
  }
}

/** Retry-After：几秒，或者一个时刻。没写、看不懂是 null。 */
export function retryAfter(headers, now = Date.now()) {
  const text = headers?.get?.('retry-after')?.trim()
  if (!text) return null
  const ms = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) * 1000 : Date.parse(text) - now
  return ms > 0 ? ms : null
}

/**
 * 怎么了，几个字，前面接模型的名字；键是 failureOf 的代号。换用备用模型时的字幕、停下来时的卡片（host/screen/trouble.mjs）都从这里拿，
 * 和设置窗口里的说法对得上（app/Sources/AppUI/Model/Trouble.swift）。
 */
const WHY = {
  no_key: '缺少密钥',
  bad_key: '密钥无效',
  no_access: '密钥无权使用此模型',
  no_money: '额度已用尽',
  busy: '繁忙',
  down: '服务异常',
  slow: '响应超时',
  offline: '无法连接',
  certificate: '证书不受信任',
  region: '不支持当前地区',
  no_model: '模型不存在',
  no_vision: '不支持图像',
  too_long: '内容超出上限',
  bad_request: '无法处理此请求',
  refused: '拒绝了此请求',
}

/** 模型为什么不行，几个字给人看。接口原样的报错是一串英文 JSON，只进日志。说不清的是 null。 */
export function whyFailed(err) {
  // 5xx 都是那边的毛病，他做不了什么，不细分
  return WHY[err?.status >= 500 ? 'down' : failureOf(err)] ?? null
}

/** 换了根证书、过期、名字对不上：公司网络和会解密流量的代理最常见。 */
const CERTIFICATE = /^(?:CERT_|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED|UNABLE_TO_(?:GET|VERIFY|DECRYPT|DECODE)|ERR_TLS_CERT)/
/** 状态码靠不住的先看正文：同一件事，各家有的用 400 报，有的用 403、404、429。次序要紧，前面的先认。 */
const SAID = [
  ['no_money', /insufficient[\s_-]*(?:user[\s_-]*)?(?:balance|quota|funds|credit)|balance (?:is )?(?:too low|insufficient|not enough)|(?:credit_balance|spend_limit|usage_limit)_\w+|used all available credits|spending limit|arrearage|overdue|余额不足|欠费/i],
  ['region', /unsupported_country|country, region|location is not supported|not (?:available|supported) in (?:your|this) (?:country|region|location)/i],
  ['bad_key', /(?:incorrect|invalid|unknown)[\s_-]*(?:x-)?api[\s_-]*key|api[\s_-]*key[\s_-]*(?:is )?(?:not valid|invalid|expired)|authentication_error/i],
  ['no_vision', /(?:image|vision|multi-?modal)(?!.{0,20}(?:format|type|size)).{0,80}(?:not supported|unsupported|(?:not|n't) support|only supported by|expected `?text)|(?:not support|missing|not a|no endpoints found).{0,60}(?:image|vision|multi-?modal)(?!.{0,20}(?:format|type|size))|at most 0 image|content must be a string|不支持.{0,10}(?:图|视觉)/i],
  ['too_long', /context[\s_](?:length|window|size)|maximum context|prompt is too long|too many (?:input )?tokens|input token count/i],
  ['no_model', /model_not_found|model.{0,80}(?:does not exist|not found|not exist)|(?:unknown|invalid|no such) model|no models? loaded|模型不存在/i],
  ['refused', /content[_\s]?(?:filter|policy)|data_?inspection_?failed/i],
]
/** HTTP 200 之后才报的错，没有状态码。 */
const SAID_IN_STREAM = [['busy', /overloaded|rate_?limit|RESOURCE_EXHAUSTED/i], ['down', /server_error|api_error|INTERNAL|UNAVAILABLE/i]]
const CUT_OFF = /^(?:NETWORK|ECONN\w+|ENOTFOUND|EAI_AGAIN|E(?:HOST|NET)UNREACH|ETIMEDOUT|EPIPE|ERR_PROXY_TUNNEL)$/
const BLOCKED = new Set(['REFUSED', 'BLOCKED', 'SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'])

/**
 * 模型为什么不行，归成 docs/dev/product-contract.md 第 4 节的代号，给界面挑文案、挑按钮。说不清的是 null。
 * 说给他听的那几个字（whyFailed）和歇多久再去找它（../screen.mjs）都照这个归类来。
 * @returns {string|null}
 */
export function failureOf(err) {
  const { status = null, code = null, name, message = '' } = err ?? {}
  if (name === 'ProviderError') return 'no_key'
  const codes = []
  for (let e = err; e && codes.length < 5; e = e.cause) codes.push(String(e.code ?? ''))
  if (codes.some((c) => CERTIFICATE.test(c))) return 'certificate'
  if (name === 'TimeoutError' || code === 'TIMEOUT' || status === 408 || status === 504) return 'slow'
  if (codes.some((c) => CUT_OFF.test(c))) return 'offline'
  if (BLOCKED.has(code)) return 'refused'
  // codes：回应里写着的代号，听写那边单独带着。正文太长时 message 里没有它们
  const said = (rules) => rules.find(([, re]) => [message, code, ...(err?.codes ?? [])].some((s) => re.test(String(s))))?.[0]
  if (status === null || status < 500) {
    const why = said(SAID) ?? (status === null ? said(SAID_IN_STREAM) : null)
    if (why && (status !== 429 || why === 'no_money')) return why // 429 不是没钱就是忙：里面写的 too many tokens 说的是每分钟的量
  }
  const byStatus = { 401: 'bad_key', 402: 'no_money', 403: 'no_access', 404: 'no_model', 413: 'too_long', 429: 'busy', 529: 'busy' }[status]
  return byStatus ?? (status >= 500 ? 'down' : status >= 400 ? 'bad_request' : null)
}

export function isAbortError(err) {
  return err?.name === 'AbortError' || err?.code === 'ABORT_ERR' || err?.name === 'TimeoutError'
}

/** 带密钥的请求头；没有密钥的服务一个字都不带。 */
export const bearer = ({ apiKey }) => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {})

/**
 * 发一个流式 POST。返回 { response, abort }；非 2xx 时读出错误体、清洗后抛 ModelError。
 * 调用方必须在结束（包括提前结束）时调用 abort()，保证连接被断开。
 */
export async function openStream({ url, headers, body, signal, fetchImpl = httpFetch, secrets = [] }) {
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal.reason)
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason)
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const abort = () => {
    signal?.removeEventListener('abort', onAbort)
    if (!controller.signal.aborted) controller.abort()
  }
  let response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (err) {
    abort()
    if (isAbortError(err)) throw err
    throw new ModelError(`连接模型接口失败：${redactSecrets(err?.message || String(err), secrets)}`, { code: 'NETWORK', retryable: true, cause: err })
  }
  if (!response.ok) {
    const err = await httpError(response, secrets)
    abort()
    throw err
  }
  return { response, abort }
}

/** 非 2xx 的回应 → ModelError。正文清洗过，不含密钥。 */
export async function httpError(response, secrets = []) {
  let text = ''
  try { text = await response.text() } catch {}
  const status = response.status
  return new ModelError(`模型接口返回 HTTP ${status}：${redactSecrets(text, secrets).slice(0, 600) || response.statusText}`, {
    status,
    code: `HTTP_${status}`,
    retryable: status === 408 || status === 409 || status === 429 || status >= 500,
    retryAfterMs: retryAfter(response.headers),
  })
}

/**
 * 把响应体解析成 SSE 事件：{ event, data }。data 是原始字符串（多行 data 用 \n 拼接）。
 * 支持 \n 与 \r\n、注释行、无 event 行的流；遇到 data: [DONE] 时产出 { event:'done', data:'[DONE]' }。
 */
export async function* sseEvents(response) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buf = ''
  let event = null
  let data = []
  const flush = function* () {
    if (data.length === 0) { event = null; return }
    const payload = data.join('\n')
    yield { event: event || 'message', data: payload }
    event = null
    data = []
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let idx
      while ((idx = buf.indexOf('\n')) >= 0) {
        let line = buf.slice(0, idx)
        buf = buf.slice(idx + 1)
        if (line.endsWith('\r')) line = line.slice(0, -1)
        if (line === '') { yield* flush(); continue }
        if (line.startsWith(':')) continue
        const colon = line.indexOf(':')
        const field = colon < 0 ? line : line.slice(0, colon)
        let value2 = colon < 0 ? '' : line.slice(colon + 1)
        if (value2.startsWith(' ')) value2 = value2.slice(1)
        if (field === 'event') event = value2
        else if (field === 'data') data.push(value2)
      }
    }
    buf += decoder.decode()
    if (buf.trim()) {
      for (const raw of buf.split(/\r?\n/)) {
        if (raw.startsWith('data:')) data.push(raw.slice(5).replace(/^ /, ''))
        else if (raw.startsWith('event:')) event = raw.slice(6).trim()
      }
    }
    yield* flush()
  } finally {
    try { await reader.cancel() } catch {}
  }
}

/** 解析一条 SSE data；[DONE] 返回 null；不是 JSON 返回 undefined。 */
export function parseData(data) {
  if (data === '[DONE]') return null
  try { return JSON.parse(data) } catch { return undefined }
}

export function emptyUsage() {
  return { inputTokens: null, outputTokens: null, cachedInputTokens: null, reasoningTokens: null }
}

/** 把图片 part 变成 data URL。 */
export function dataUrl(part) {
  return `data:${part.mime || 'image/png'};base64,${part.data}`
}
