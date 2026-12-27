/** 用户自己接的实时对话：models.json 里的一条，补全成和自带的一样的档案。听写的那一半在 ./cloud-ear/profile.mjs。 */
import { vendorIdOf } from '../../models/providers.mjs'

/** 没写的能力一律当不会：说错了会，就会拿它去做它做不到的事。 */
const NOTHING = Object.freeze({ fullDuplex: false, delegation: 'tool', truncate: false, serverAec: false, textOnly: false, vision: 'none' })
/** 自己填地址的，没写接口样子时按 OpenAI Realtime 现在的写法。 */
const COMPATIBLE = Object.freeze({ connector: 'openai-realtime', dialect: 'openai', inputRate: 24000, outputRate: 24000 })

const words = (model) => new Set(model.toLowerCase().split(/[^a-z0-9]+/))
/** 名字里一样的词有几个：同一家有几种接口时，型号靠它归到最像的那一份。 */
const alike = (a, b) => words(a).intersection(words(b)).size

/**
 * @param {import('../../settings/user-models.mjs').UserModel} mine   kind 是 live 的一条。tuning 里 connector、inputRate、outputRate 之外的，
 *   都是档案 session 的那几格（dialect、endpoint、headers、query、voice……），密钥写成 $key
 * @param {import('../../settings/user-models.mjs').Connection} [connection]   它挂的那家；内置厂商、没在 models.json 里记过的是空
 * @param {Object[]} builtin   自带的档案
 * @returns {Object|null}   这家没有实时对话的，是 null
 */
export function liveFromUserModel({ id, connection: at, model, label = model, capabilities = {}, tuning = {} }, connection, builtin) {
  const vendor = connection?.vendor ?? at
  if (vendor === 'compatible') {
    const { connector, inputRate, outputRate, ...session } = { ...COMPATIBLE, ...tuning }
    if (/^[a-z]+:/i.test(session.endpoint ?? '')) throw new Error(`endpoint 只能写路径：${session.endpoint}`) // 密钥会跟着去那个主机
    return {
      id, label, vendor, provider: at, connector, model, audio: { inputRate, outputRate }, capabilities: { ...NOTHING, ...capabilities },
      session, tier: 'untested', verified: null,
    }
  }
  const theirs = builtin.filter((p) => vendorIdOf(p.provider) === vendor && p.capabilities.speaks !== false)
  const same = theirs.find((p) => p.model === model)
  if (same) return { ...same, id, label }
  // 自带的没有这个型号：借最像的那份，只换型号。看不看得见屏幕、能不能只要文字，各个型号不一样，不跟着借
  const [like] = theirs.toSorted((a, b) => alike(b.model, model) - alike(a.model, model))
  if (!like) return null
  const { place: _, ...rest } = like
  return { ...rest, id, label, model, capabilities: { ...like.capabilities, textOnly: false, vision: 'none', ...capabilities }, tier: 'untested', verified: null }
}
