/**
 * 现在是什么样：几份文件、环境变量、自带的档案合在一起看（docs/dev/product-contract.md 第 4 节的 status）。什么都不改。
 * 还没存的改动也能先合进来看：存了以后会是什么样、会多发给谁。
 */
import { basename } from 'node:path'
import { SETTABLE, choiceOf, usesJudge, voiceJudgeProfileFrom, voiceProfileFrom, voiceScreenFrom, voiceSoundFrom } from './choices.mjs'
import { allCredentials, credentialsBroken } from './credentials.mjs'
import { hasOldSettings } from './old-settings.mjs'
import { configPath, credentialsPath, modelsPath, shellPath } from './paths.mjs'
import { readJson, readStored } from './store.mjs'
import { readUserModels } from './user-models.mjs'

/** 三个角色各写在哪个键里。 */
const ROLE_KEYS = Object.freeze({ hands: 'screenProfile', careful: 'screenCarefulProfile', standby: 'screenStandbyProfile' })

/** 本机听写不用密钥，声音不出这台机器。 */
export const ON_DEVICE = 'on-device'

const kindOfVoice = (profile) => (profile.capabilities?.speaks === false ? 'ear' : 'live')
/** 有几条路：云端听写有实时、整段两条，档案里分开写；别的只有一条。 */
const waysOf = ({ session: { live, upload, ...only } = {} }) => (live || upload ? [live, upload].filter(Boolean) : [only])
/** 每条路都写着完整地址的（豆包的对话），发去哪儿和这一家配的地址没有关系。 */
const fixed = (profile) => waysOf(profile).every(({ endpoint }) => /^(?:ws|http)s?:/.test(endpoint ?? ''))
/** 点“测试”时测的是哪几个型号：一条路一个，连一次先冻结一笔钱的那条不试（host/voice/connectors/cloud-ear.mjs 的 once）。 */
const triedOf = (profile) => waysOf(profile).filter((way) => !way.holdsMoney).map((way) => way.model ?? profile.model)
/** 末 4 位，好认出是哪一把；太短的不给，给了就露出一大截。 */
const tailOf = (key) => (key && key.length >= 12 ? key.slice(-4) : null)

/** 和 readStored 读到的一样，只是读到好的不顺手换备份。 */
const peek = (path) => { const { data, broken } = readJson(path); return broken ? readStored(path) : { stored: data, broken } }

/** 存好了 would.connection 以后，各家的密钥怎么找。规矩和 resolveProvider 的一样，只是这个连接还没写进文件，从手里这份来。 */
const resolveWith = (models, { id, key, moved }, { vendor, baseUrl, fields = {} }) => async (provider, o) => {
  if (models.vendorIdOf(provider) !== id) return models.resolveProvider(provider, o)
  if (vendor === 'compatible') {
    const apiKey = key ?? (moved ? null : await models.resolveProvider(id, o).then((kept) => kept.apiKey, () => null))
    return { baseUrl, apiKey, keySource: apiKey ? 'credentials.json' : 'none' }
  }
  const find = (typed) => models.resolveProvider(provider, { ...o, given: { key: typed, fields } })
  // 填了密钥、还差地址的（百炼的业务空间），真存下来以后会接着看别处写着的那把
  return find(key).catch((err) => { if (key && err.reason === 'no_base') return find(null); throw err })
}

/**
 * @param {Object} models   listVendors、listProfiles、listVoiceProfiles、resolveProvider、vendorIdOf、rolesNow、whoSees、JUDGE_PROFILE（host/app/settings-models.mjs），
 *   和 listUserVoiceProfiles（host/voice/index.mjs）
 * @param {Object|null} [would]   只算不写：还没存的改动，存了以后会是什么样。给了它就一个文件都不碰，空的也算
 * @param {Object} [would.stored]   config.json 会是这样
 * @param {{id:string, entry:Object, key:string|null, moved:boolean}} [would.connection]   会存成这样的一个连接：entry 写进 models.json，
 *   key 写进 credentials.json；moved 是换了地址，原来的密钥不能跟过去
 * @returns {Promise<{status:Object, all:Object[], judge:string|null, mine:Object, keyAt:(id:string)=>{key:string|null, from:string|null}, secrets:string[]}>}
 *   只有 status 能给界面。all 是全部能选的，连没处填密钥的也在，每个带着它的 kind、connection、key、baseUrl；judge 是对话时判定每句话的那个；
 *   mine 是 models.json；keyAt 是一个连接的密钥。后面几样只在这个进程里用
 */
export async function look(models, env = process.env, would = null) {
  const { stored: kept, broken } = would ? peek(configPath(env)) : readStored(configPath(env))
  const stored = would?.stored ?? kept
  const mine = readUserModels(env)
  let resolve = models.resolveProvider
  if (would?.connection) {
    const { id, entry } = would.connection, { fields, ...rest } = { ...mine.connections[id], ...entry }
    mine.connections[id] = { ...rest, ...(Object.keys(fields ?? {}).length ? { fields } : {}) }
    resolve = resolveWith(models, would.connection, mine.connections[id])
  }
  const vendors = models.listVendors()
  const [screens, voices, own, chosen] = await Promise.all([models.listProfiles({ env }), models.listVoiceProfiles(), models.listUserVoiceProfiles({ env }), models.rolesNow(stored, env, resolve)])

  const connections = new Map()
  for (const { id, name } of vendors) if (id !== 'compatible') connections.set(id, { id, vendor: id, name })
  for (const [id, { vendor, name, baseUrl }] of Object.entries(mine.connections)) if (vendor === 'compatible') connections.set(id, { id, vendor, name, baseUrl })

  // 有没有密钥、发到哪儿：和主机用同一个函数找，说的和做的就是一回事。同一家做不同的事，走的地址可能不一样
  const asked = new Map()
  const reach = async (provider, kind) => {
    const at = `${kind} ${provider}`
    if (!asked.has(at)) asked.set(at, await resolve(provider, { env, kind }).catch(({ reason }) => ({ apiKey: null, reason })))
    const { apiKey: key, keySource, baseUrl, host = null, reason = null } = asked.get(at)
    return { key, from: key && keySource.split(':')[0].replace('credentials.json', 'credentials'), baseUrl, host, reason }
  }
  const keys = new Map()
  for (const { id, vendor } of connections.values()) {
    // 同一家的几种事，认的变量可能不一样：豆包的对话也认老用户写在 ARK_API_KEY 里的那把。有一种认得，就算接上了
    const found = await Promise.all(vendors.find((v) => v.id === vendor).kinds.map((kind) => reach(id, kind)))
    keys.set(id, found.find(({ key }) => key) ?? found[0])
  }
  const keyAt = (id) => keys.get(id) ?? { key: null, from: null }

  const turn = ({ place = 99 }) => place
  const all = []
  for (const p of [
    ...screens.map((p) => ({ ...p, kind: 'model' })),
    ...voices.toSorted((a, b) => turn(a) - turn(b)).map((p) => ({ ...p, kind: kindOfVoice(p) })),
    ...mine.models.filter((m) => m.kind === 'model').map((m) => ({ ...m, provider: m.connection, mine: true })),
    ...own.map((p) => ({ ...p, kind: kindOfVoice(p), mine: true })),
  ]) {
    const { key, baseUrl, host, reason } = await reach(p.provider, p.kind), connection = models.vendorIdOf(p.provider)
    all.push({ mine: false, capabilities: {}, ...p, connection, key, baseUrl, host: fixed(p) ? null : host, reason })
  }

  const choices = { model: [], ear: [], live: [] }
  for (const p of all) {
    const { kind, id, label, model, connection, key, capabilities } = p
    const vendor = connections.get(connection)?.vendor ?? null
    const it = { id, label, model, connection, vendor, ready: connection === ON_DEVICE || Boolean(key) || vendor === 'compatible', mine: p.mine }
    if (kind !== 'model') {
      // 他自己点“测试”通过的，日子记在那个连接上；有两条路的，两条都有日子才算
      const days = triedOf(p).map((tried) => mine.connections[connection]?.probed?.[kind]?.[tried])
      const passed = days.every(Boolean) ? days.sort()[0] : null
      Object.assign(it, { verified: passed ?? p.verified ?? null, more: !p.mine && !p.place })
    }
    if (kind === 'live') Object.assign(it, { vision: capabilities.vision === 'screen', textOnly: capabilities.textOnly === true })
    choices[kind].push(it)
  }

  const roles = Object.fromEntries(Object.entries(ROLE_KEYS).map(([role, key]) => [role, { ...choiceOf(key, stored, env), ...chosen[role] }]))

  // 用哪只耳朵、和谁对话。using 照主机真正会做的说：云端听写没有密钥，本机听写顶着（host/voice/connectors/cloud-ear/session.mjs）；
  // 实时对话没有密钥就接不上，名字写错了的等于没有
  const written = choiceOf('voiceProfile', stored, env)
  const wanted = voiceProfileFrom(stored, env)
  const mode = ['ear', 'live'].find((kind) => choices[kind].some((c) => c.id === wanted)) ?? 'off'
  const picked = choices[mode]?.find((c) => c.id === wanted) ?? null
  const able = picked?.ready === true
  const profile = picked && all.find((p) => p.id === wanted)
  const talking = mode === 'live' && able ? profile : null
  const voice = {
    mode, ...written, using: able ? wanted : mode === 'ear' ? ON_DEVICE : null,
    why: wanted && mode === 'off' ? 'unknown' : wanted && !able ? 'no_key' : written.from === 'default' ? 'default' : 'chosen',
    // 密钥有了，只差这一家另外要填的那一格（百炼的业务空间编号）。why 不改：启动器把不认识的 why 当成“写着的名字不在了”
    ...(profile?.reason === 'no_base' && keyAt(profile.connection).key ? { lacking: 'no_base' } : {}),
    locale: SETTABLE.voiceLocale.using(stored, env),
    sound: voiceSoundFrom(stored),
    screen: talking?.capabilities.vision === 'screen' && voiceScreenFrom(stored, env).enabled,
  }
  const judging = voiceJudgeProfileFrom(stored, env) ?? models.JUDGE_PROFILE
  const judge = talking && usesJudge(talking) && choices.model.some((c) => c.id === judging && c.ready) ? judging : null
  const sees = models.whoSees(roles, { voice, judge, choices: all, connections: [...connections.values()] })
  // 收名字的那几家（档案里写了 terms），另外还收到屏幕上和他说的读音像的几个名字
  const ear = mode === 'ear' && all.find((p) => p.id === voice.using)
  if (ear && waysOf(ear).some((way) => way.terms)) sees.push({ ...sees.find((x) => x.what === 'audio'), what: 'names' })

  const files = [[configPath(env), broken], [modelsPath(env), mine.broken], [credentialsPath(env), credentialsBroken(env)]].filter(([, using]) => using).map(([path, using]) => ({ file: basename(path), path, using }))
  const others = Object.entries(SETTABLE).filter(([, rule]) => rule.using)
  const shell = readJson(shellPath(env)).data
  const status = {
    broken: files.length ? files : null,
    vendors,
    connections: [...connections.values()].filter(({ id }) => mine.connections[id] || keyAt(id).key).map((c) => {
      const { key, from, host } = keyAt(c.id), { fields } = mine.connections[c.id] ?? {}
      const via = host ?? all.find((p) => p.connection === c.id && p.host)?.host
      return { ...c, hasKey: Boolean(key), tail: tailOf(key), from, ...(via ? { host: via } : {}), ...(fields ? { fields } : {}) }
    }),
    // 界面上没处填密钥、现在又没有密钥的，不列出来
    choices: Object.fromEntries(Object.entries(choices).map(([kind, list]) => [kind, list.filter((c) => c.ready || c.mine || connections.has(c.connection))])),
    roles,
    voice,
    sees,
    settings: Object.fromEntries(others.map(([key, rule]) => [key, { ...choiceOf(key, stored, env), using: rule.using(stored, env) }])),
    shell: { hotkey: typeof shell.hotkey === 'string' ? shell.hotkey : null, reduceMotion: typeof shell.reduceMotion === 'boolean' ? shell.reduceMotion : null },
    ...(hasOldSettings(env) ? { importable: true } : {}),
  }
  return { status, all, judge, mine, keyAt, secrets: [...allCredentials(env), ...[...asked.values()].flatMap((found) => found.apiKey ?? [])] }
}
