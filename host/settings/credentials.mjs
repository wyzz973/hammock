/**
 * 设置里填的密钥：credentials.json（docs/dev/product-contract.md 第 3 节）。没有这个文件时，别处找密钥的次序和以前一样。
 * 用户自己写的 secrets.env 不归这里：只由 host/models/providers.mjs 读，谁都不写。
 */
import { credentialsPath } from './paths.mjs'
import { SettingsError, cleanPasted, editJson, readJson } from './store.mjs'
import { readUserModels } from './user-models.mjs'

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const keysIn = (data) => object(object(data).keys)
const keyOf = (entry) => (typeof entry?.key === 'string' && entry.key.trim()) || null

/**
 * 取一把密钥，没有是 null。
 * @param {string} id   连接的编号：内置厂商是它的名字（openai），自己填地址的是 c_ 开头的
 * @returns {string|null}
 */
export function readCredential(id, env = process.env) {
  const keys = keysIn(readJson(credentialsPath(env)).data)
  const entry = Object.hasOwn(keys, id) ? keys[id] : null
  // 自己填的地址，密钥记着是给哪儿的：models.json 被手改成别的地址，旧密钥不跟过去
  if (entry?.baseUrl && entry.baseUrl !== readUserModels(env).connections[id]?.baseUrl) return null
  return keyOf(entry)
}

/** 这份文件里所有的密钥，给日志、报错抹掉它们用。 */
export function allCredentials(env = process.env) {
  return Object.values(keysIn(readJson(credentialsPath(env)).data)).map(keyOf).filter(Boolean)
}

/** @returns {null|'backup'|'defaults'}   文件坏没坏，见 store.mjs 的 readJson */
export const credentialsBroken = (env = process.env) => readJson(credentialsPath(env)).broken

/** 粘来的密钥清一清（cleanPasted）；没填是 null。里面还有汉字之类的放不进请求头，一定不是密钥：抛 bad_key。 */
export function cleanKey(value) {
  const key = cleanPasted(value)
  if (/[^\x21-\x7e]/.test(key)) throw new SettingsError('bad_key', 'API 密钥包含无效字符')
  return key || null
}

/** @param {string} [baseUrl]   自己填地址的才给：这把密钥只发到这儿 */
export function saveCredential(id, key, { baseUrl, env = process.env } = {}) {
  editJson(credentialsPath(env), (data) => ({ version: 1, ...data, keys: { ...keysIn(data), [id]: { key, ...(baseUrl ? { baseUrl } : {}) } } }))
}

export function removeCredential(id, env = process.env) {
  editJson(credentialsPath(env), (data) => {
    if (!Object.hasOwn(keysIn(data), id)) return data
    const { [id]: gone, ...keys } = keysIn(data)
    return { ...data, keys }
  })
}
