/**
 * 用户自己接的服务和模型：models.json（docs/dev/product-contract.md 第 3 节）。不含密钥，可以给别人看。
 * 读得宽容：坏一条跳一条，不耽误别的。写的时候只动那一条，别的（包括这里看不懂的）原样留着。
 */
import { randomBytes } from 'node:crypto'
import { isNear } from '../core/net.mjs'
import { modelsPath } from './paths.mjs'
import { cleanPasted, editJson, readJson } from './store.mjs'

/** 基础模型、听写、实时对话。 */
export const KINDS = Object.freeze(['model', 'ear', 'live'])

/** 厂商要的额外几格（百炼的业务空间编号）要拼进网址的主机名里：只许有字母、数字和连字符。 */
export const FIELD = /^[A-Za-z0-9-]+$/
const DAY = /^\d{4}-\d\d-\d\d$/

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const text = (v) => (typeof v === 'string' && v.trim()) || null

/**
 * 服务的地址，去掉结尾的斜杠和多抄的接口名。不是网址、夹带用户名密码或者参数的是 null：密钥会藏在那些地方跟着地址到处显示。
 * 公网上不加密的也是 null：密钥和他说的话会明文过去。
 * @returns {string|null}
 */
export function serviceUrl(value) {
  let url
  try { url = new URL(cleanPasted(value)) } catch { return null }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash || inTheOpen(url)) return null
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '').replace(/\/(?:chat\/completions|responses|audio\/transcriptions)$/, '')
}

/** http:// 而且不在这台电脑、也不在局域网里。 */
export const inTheOpen = (url) => url.protocol === 'http:' && !isNear(url.hostname)

/** 一个连接里另外的两样，写得对的才认，都没有的就不带：额外填的几格；试通过的听写和对话，和试的日子。 */
function extras({ fields, probed }) {
  const good = (given, pattern) => Object.fromEntries(Object.entries(object(given)).filter(([, v]) => pattern.test(text(v) ?? '')).map(([id, v]) => [id, v.trim()]))
  const some = (v) => (Object.keys(v).length ? v : null)
  const filled = some(good(fields, FIELD))
  const tried = some(Object.fromEntries(KINDS.map((kind) => [kind, some(good(object(probed)[kind], DAY))]).filter(([, days]) => days)))
  return { ...(filled && { fields: filled }), ...(tried && { probed: tried }) }
}

/**
 * @typedef {{vendor:string, name?:string, baseUrl?:string, fields?:Object<string,string>, probed?:Object}} Connection
 *   name、baseUrl 只有 compatible 的才有：内置厂商的地址用目录里的。fields 是目录里写明要的几格（`{ "workspace": "llm-…" }`）；
 *   probed 是点“测试”通过了的：`{ "ear": { "型号": "2026-12-26" } }`
 * @typedef {{id:string, kind:string, connection:string, model:string, label:string, capabilities:Object, tuning:Object, limits:Object, probed:Object}} UserModel
 * @returns {{connections:Object<string,Connection>, models:UserModel[], broken:null|'backup'|'defaults'}}
 */
export function readUserModels(env = process.env) {
  const { data, broken } = readJson(modelsPath(env))
  const connections = {}
  for (const [id, raw] of Object.entries(object(data.connections))) {
    const { vendor, name, baseUrl } = object(raw)
    // 内置厂商一家一个，编号就是它的名字；自己填地址的编号以 c_ 开头，占不了内置的名字
    if (vendor !== 'compatible') { if (text(vendor) === id && /^[a-z]/.test(id)) connections[id] = { vendor, ...extras(raw) }; continue }
    const at = serviceUrl(baseUrl)
    if (/^c_\w+$/.test(id) && at) connections[id] = { vendor, name: text(name) ?? new URL(at).host, baseUrl: at, ...extras(raw) }
  }
  const models = []
  for (const raw of Array.isArray(data.models) ? data.models : []) {
    const m = object(raw)
    const [id, connection, model] = [m.id, m.connection, m.model].map(text)
    if (!/^m_\w+$/.test(id ?? '') || !connection || !model || !KINDS.includes(m.kind) || models.some((x) => x.id === id)) continue
    models.push({
      id, kind: m.kind, connection, model, label: text(m.label) ?? model,
      capabilities: object(m.capabilities), tuning: object(m.tuning), limits: object(m.limits), probed: object(m.probed),
    })
  }
  return { connections, models, broken }
}

/** 没人用过的编号。@param {'c_'|'m_'} prefix */
export function newId(prefix, taken) {
  for (;;) {
    const id = prefix + randomBytes(2).toString('hex')
    if (!taken.includes(id)) return id
  }
}

const list = (v) => (Array.isArray(v) ? v : [])

/** 存一个连接；已经有的，只换给了的几样。 */
export function saveConnection(id, fields, env = process.env) {
  editJson(modelsPath(env), (data) => {
    const connections = object(data.connections)
    return { version: 1, ...data, connections: { ...connections, [id]: { ...object(connections[id]), ...fields } } }
  })
}

/** 去掉一个连接，它底下的模型没了连接也用不了，一起去掉。 */
export function removeConnection(id, env = process.env) {
  editJson(modelsPath(env), (data) => {
    const { [id]: gone, ...connections } = object(data.connections)
    const models = list(data.models).filter((m) => object(m).connection !== id)
    if (gone === undefined && models.length === list(data.models).length) return data
    return { ...data, connections, models }
  })
}

/** 存一个模型；同一个编号的，只换给了的几样。 */
export function saveModel(model, env = process.env) {
  editJson(modelsPath(env), (data) => {
    const models = list(data.models)
    const at = models.findIndex((m) => object(m).id === model.id)
    return { version: 1, ...data, models: at < 0 ? [...models, model] : models.with(at, { ...models[at], ...model }) }
  })
}

export function removeModel(id, env = process.env) {
  editJson(modelsPath(env), (data) => {
    const models = list(data.models).filter((m) => object(m).id !== id)
    return models.length === list(data.models).length ? data : { ...data, models }
  })
}
