/** 厂商目录（vendors.json）里给人看的那些，和每一家有哪些模型。 */
import { ANTHROPIC_VERSION } from './connectors/anthropic-messages.mjs'
import { ModelError, bearer, failureOf, httpError } from './connectors/base.mjs'
import { httpFetch } from './connectors/http.mjs'
import { redactSecrets } from './providers.mjs'
import VENDORS from './vendors.json' with { type: 'json' }

const LIST_MS = 15_000
const NO_LIST = '此地址未提供模型列表'

/**
 * 能让用户接的厂商，照界面上的次序。
 * @returns {{id:string, name:string, blurb:string, kinds:string[], keyUrl:string|null, keyRequired:boolean, verified:string|null, pick:string|null,
 *   fields:{id:string, name:string, hint:string, url:string, kinds:string[]}[]}[]}
 *   kinds 能拿来做什么；keyUrl 去哪儿拿密钥；verified 用真密钥跑通的日期，null 是还没试过；pick 选了这一家时先推荐哪个内置档案，null 是没有，让他自己挑；
 *   fields 除了密钥还要填的几格：url 去哪儿看，kinds 做这几种事才要
 */
export function listVendors() {
  return VENDORS.filter((v) => !v.hidden)
    .map(({ id, name, blurb, kinds, keyUrl, keyRequired, verified, pick = null, fields = [] }) => ({ id, name, blurb, kinds, keyUrl, keyRequired, verified, pick, fields }))
}

/** 列表里写没写它能不能看图：各家的字段不一样，没写是 null。 */
function seesImages(row) {
  const takes = row.input_modalities ?? row.architecture?.input_modalities
  if (Array.isArray(takes)) return takes.includes('image')
  const said = row.capabilities?.image_input?.supported ?? row.supports_image_in
  return typeof said === 'boolean' ? said : null
}

/** 各家列表的地址、请求头，和怎么读出一行一个的模型。 */
function shapeOf({ connector, list = '/models' }, base, key) {
  if (connector === 'anthropic-messages') {
    return { url: `${base.replace(/\/v1$/, '')}/v1/models?limit=1000`, headers: { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }, rows: (json) => json.data }
  }
  if (connector === 'gemini') {
    return {
      url: `${base}/models?pageSize=1000`, headers: { 'x-goog-api-key': key },
      rows: (json) => json.models?.filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => ({ ...m, id: m.name.replace(/^models\//, '') })),
    }
  }
  return { url: `${base}${list}`, headers: bearer({ apiKey: key }), rows: (json) => json.data ?? json.models }
}

/**
 * 这一家有哪些模型。不花钱，也顺便看出地址和密钥对不对。
 * @param {Object} o
 * @param {string} o.vendor        vendors.json 的 id
 * @param {string} [o.baseUrl]     自己填地址的（compatible）一定要给；内置厂商的不给就用目录里的
 * @param {string|null} [o.key]    没有密钥的不带
 * @param {AbortSignal} [o.signal]   中止时抛 signal.reason
 * @param {typeof fetch} [o.fetch]   测试用
 * @returns {Promise<{id:string, vision:boolean|null}[]>}   vision：能不能看图，列表里没说是 null
 *   失败抛 Error：code 是约定第 4 节的代号，message 里没有密钥。地址少写了 /v1 的是 bad_request，message 写着该是什么，baseUrl 就是那个地址
 */
export async function listRemoteModels({ vendor, baseUrl, key = null, signal, fetch = httpFetch }) {
  const spec = VENDORS.find((v) => v.id === vendor)
  const base = String(baseUrl || spec?.baseUrl || '').replace(/\/+$/, '')
  const failed = (code, message, more) => Object.assign(new Error(redactSecrets(message, [key])), { code, ...more })
  if (!base) throw failed('bad_request', '未填写地址')

  async function ask(at) {
    const { url, headers, rows } = shapeOf(spec, at, key)
    const response = await fetch(url, { headers, signal: AbortSignal.any([AbortSignal.timeout(LIST_MS), ...(signal ? [signal] : [])]) })
    if (!response.ok) throw await httpError(response, [key])
    let list = null
    const text = await response.text()
    try { list = rows(JSON.parse(text)) } catch { /* 回的是网页，不是 JSON */ }
    // 没有这个地址的，有的回 404，有的照样回 200、正文里说一句（LM Studio）
    if (!Array.isArray(list)) throw new ModelError(NO_LIST, { status: 404 })
    return list.filter((row) => row?.id).map((row) => ({ id: String(row.id), vision: seesImages(row) }))
  }

  try { return await ask(base) } catch (err) {
    signal?.throwIfAborted()
    if (err.status === 404) {
      // 最常见的写错：本机服务的地址少了结尾的 /v1
      const right = `${base}/v1`
      const works = vendor === 'compatible' && !/\/v\d+$/.test(base) && await ask(right).then(() => true, () => false)
      signal?.throwIfAborted()
      throw works ? failed('bad_request', `地址缺少 /v1，应为 ${right}`, { baseUrl: right }) : failed('bad_request', NO_LIST)
    }
    throw failed(failureOf(err) ?? 'bad_request', err.name === 'TimeoutError' ? '响应超时' : err.message)
  }
}
