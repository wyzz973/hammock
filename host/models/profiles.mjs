/**
 * 能力档案：一个模型怎么连、会什么、怎么用（host/core/contract.mjs 的 ModelProfile）。
 * 内置的在 profiles/*.json；用户自己接的，由 models.json 里的一条（host/settings/user-models.mjs）补全而来，编号以 m_ 开头，用起来没有区别。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { THINKING_MODES } from '../core/contract.mjs'
import { readUserModels } from '../settings/user-models.mjs'
import { resolveProvider } from './providers.mjs'
import VENDORS from './vendors.json' with { type: 'json' }

export const PROFILES_DIR = join(import.meta.dirname, 'profiles')

const CONTRACT_FIELDS = ['id', 'label', 'vendor', 'provider', 'connector', 'model', 'capabilities', 'tuning', 'limits', 'alternatives', 'tier']

/** 只保留 contract 定义的字段（档案文件里以 _ 开头的是依据说明，不交给主机）。 */
export function publicProfile(raw) {
  const out = {}
  for (const k of CONTRACT_FIELDS) if (raw[k] !== undefined) out[k] = structuredClone(raw[k])
  return out
}

/** 换一家走的时候能跟着变的。会什么不许变：动手的那一层照它读坐标。 */
const WAY_FIELDS = ['provider', 'connector', 'vendor', 'model', 'tuning', 'tier']

export function validateProfile(profile, file) {
  for (const way of profile.alternatives ?? []) {
    if (!way.provider) throw new Error(`档案 ${file} 的 alternatives 里有一条没写 provider`)
    const extra = Object.keys(way).find((k) => !WAY_FIELDS.includes(k))
    if (extra) throw new Error(`档案 ${file} 的 alternatives 里不能写 ${extra}`)
  }
  for (const way of waysOf(profile)) validateWay(way, file)
}

function validateWay(p, file) {
  for (const k of ['id', 'label', 'vendor', 'provider', 'connector', 'model', 'capabilities', 'tier']) {
    if (p[k] === undefined) throw new Error(`档案 ${file} 缺少字段 ${k}`)
  }
  const c = p.capabilities
  for (const k of ['vision', 'thinking', 'coordSpace']) {
    if (c[k] === undefined) throw new Error(`档案 ${file} 的 capabilities 缺少 ${k}`)
  }
  if (!THINKING_MODES.includes(c.thinking)) throw new Error(`档案 ${file} 的 thinking 不对：${c.thinking}（只能是 ${THINKING_MODES.join('、')}）`)
  if (!['view-px', 'norm-1000', 'norm-1'].includes(c.coordSpace)) throw new Error(`档案 ${file} 的 coordSpace 不对：${c.coordSpace}`)
  if (!['tuned', 'runs', 'degraded', 'untested'].includes(p.tier)) throw new Error(`档案 ${file} 的 tier 不对：${p.tier}`)
  for (const [k, ms] of Object.entries(p.limits ?? {})) if (!(ms > 0)) throw new Error(`档案 ${file} 的 limits.${k} 不对：${ms}`)
}

function readProfiles(dir = PROFILES_DIR) {
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const raw = JSON.parse(readFileSync(join(dir, f), 'utf8'))
    validateProfile(raw, f)
    return raw
  })
}

/** 没试过的，快慢也没量过；会思考的开口前可能很久没有动静。宁可多等，档案的 limits 里另外写了的听它的。 */
const PATIENT = { firstEventMs: 20_000, stallMs: 20_000, roundMs: 120_000, spotMs: 20_000, routeMs: 30_000 }

/**
 * 一份档案能走的几家：它自己写的那家在前，alternatives 依次在后，各自合好了要改的参数（写 null 的是去掉那一项）。
 * @param {import('../core/contract.mjs').ModelProfile} profile
 */
export function waysOf({ alternatives = [], ...own }) {
  return [own, ...alternatives.map(({ tuning, ...way }) => ({ ...own, ...way, tuning: { ...own.tuning, ...tuning } }))]
    .map((way) => (way.tier === 'untested' ? { ...way, limits: { ...PATIENT, ...way.limits } } : way))
}

/**
 * 所有内置的能力档案（contract 的 ModelProfile 形态），按 id 排序。
 * 能走好几家的，给的是这会儿会走的那一家：第一条配好了密钥的；一把都没有，是用户能自己去填密钥的那一家。
 * @returns {Promise<import('../core/contract.mjs').ModelProfile[]>}
 */
export async function listProfiles({ dir, env = process.env } = {}) {
  const ready = (way) => resolveProvider(way.provider, { env }).then(() => way, () => null)
  const list = await Promise.all(readProfiles(dir).map(publicProfile).map(async (profile) => {
    const ways = waysOf(profile)
    if (ways.length === 1) return profile
    return (await Promise.all(ways.map(ready))).find(Boolean) ?? ways.find((way) => VENDORS.some((v) => v.id === way.provider && !v.hidden)) ?? ways[0]
  }))
  return list.sort((a, b) => a.id.localeCompare(b.id))
}

/** 读一个档案（contract 字段），内置的和用户自己的都行。能走好几家的，几家都在 alternatives 里，走哪一家见 way.mjs。 */
export async function loadProfile(profileId, { dir, env = process.env } = {}) {
  const raw = readProfiles(dir).find((p) => p.id === profileId)
  if (raw) return publicProfile(raw)
  const { connections, models } = readUserModels(env)
  const mine = models.find((m) => m.id === profileId && m.kind === 'model')
  const profile = mine && profileFromUserModel(mine, connections[mine.connection])
  if (!profile) throw new Error(`没有这个能力档案：${profileId}`)
  return profile
}

/** 用户自己接的基础模型，补全成档案。写坏了的跳过，不耽误别的。 */
export function listUserProfiles(env = process.env) {
  const { connections, models } = readUserModels(env)
  return models.filter((m) => m.kind === 'model').flatMap((m) => {
    try { return profileFromUserModel(m, connections[m.connection]) ?? [] } catch { return [] }
  })
}

/** 用户自己填的地址，多半是本机的：头一次要先把模型装进内存；读完那么长的提示词之前，有的先回个头就没有动静了。 */
const LOCAL = { firstEventMs: 60_000, stallMs: 60_000, roundMs: 180_000, spotMs: 60_000, routeMs: 60_000 }
/** 输出的上限多半含思考。关不掉思考的，要另外给它留出来，不然只问一个位置也会空着回来。 */
export const THINK_TOKENS = 2000

const template = ({ id, connector, coordSpace = 'view-px', thinking = 'off' }) => ({
  vendor: id,
  connector,
  capabilities: { vision: true, thinking: thinking === 'off' ? 'switchable' : 'always', coordSpace },
  tuning: { thinking, ...(thinking === 'off' ? {} : { thinkTokens: THINK_TOKENS }) },
  limits: id === 'compatible' ? LOCAL : {},
  tier: 'untested',
})

/**
 * 用户自己接的一个模型 → 能力档案。同一家的同一个模型有内置档案的，照内置的；没有的从模板起。存下来的（测出来的、他自己改的）盖在上面。
 * @param {import('../settings/user-models.mjs').UserModel} mine
 * @param {import('../settings/user-models.mjs').Connection} [connection]   没有的，看它的编号是不是哪家内置厂商的名字
 * @returns {import('../core/contract.mjs').ModelProfile|null}   null：它的连接已经没有了，或者那一家只管听写、对话
 */
export function profileFromUserModel({ id, connection: at, model, label = model, capabilities, tuning, limits }, connection) {
  const vendor = VENDORS.find((v) => v.id === (connection?.vendor ?? at) && !v.hidden && v.kinds.includes('model'))
  if (!vendor) return null
  const { capabilities: can, tuning: tuned, limits: patience, ...base } = readProfiles().flatMap(waysOf).find((p) => p.provider === vendor.id && p.model === model) ?? template(vendor)
  const profile = publicProfile({
    ...base, id, label, provider: at, model,
    capabilities: { ...can, ...capabilities },
    tuning: { ...tuned, ...tuning },
    limits: { ...patience, ...limits },
  })
  validateProfile(profile, `${id}（models.json）`)
  return profile
}
