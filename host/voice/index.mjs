/**
 * 会话连接器层的入口（见 host/core/contract.mjs 的“语音前台”一节）。语音前台只通过这里拿 VoiceSession：
 *
 *   const profiles = await listVoiceProfiles()
 *   const profile  = await loadVoiceProfile(id)
 *   const session  = await createVoiceSession(profileId, { instructions, language?, voice?, signal?, WebSocket? })
 *
 * 自带的档案在 host/voice/profiles/*.json，一个模型一份；以下划线开头的字段是依据说明（文档地址、价格、会话上限、已知的坑），
 * 加载时剥掉，不交给语音前台。编号以 m_ 开头的是用户自己接的，由 models.json 里的一条补全成一样的档案，用起来没有区别。
 * 凭据按档案的 provider 由 host/models/providers.mjs 解析（和规划模型同一套来源）；协议族导出了 needsCredentials: false 的（on-device）
 * 不用密钥，也就不去读；'optional' 的（cloud-ear）没有密钥也建得起来，credentials 是 null，差的是什么写在 lacking 里。
 *
 * 协议族按名字懒加载 ./connectors/<协议族>.mjs，各自导出 connect()（参数见 connectors/base.mjs 的开头）。
 * 某个协议族的文件还不存在时只有用到它的档案报 VOICE_CONFIG，别的协议族不受影响。
 *
 * 错误（都带 code，信息里不含密钥）：
 *   VOICE_CONFIG   没有这个档案、档案不合格、协议族文件缺失、没配好凭据（reason: 'no_key'，带 provider；信息里写了要设的变量名。
 *                  lacking 说得更细：'no_key' 是没有密钥，'no_base' 是有密钥、还差地址，例如百炼没填业务空间编号）
 *   其余（VOICE_AUTH / VOICE_CONNECT / VOICE_PROTOCOL）由连接器抛出
 */
import { access, readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describeProvider, knownSecrets, resolveProvider, vendorIdOf } from '../models/providers.mjs'
import { readUserModels } from '../settings/user-models.mjs'
import { voiceError } from './connectors/base.mjs'
import { earFromUserModel, validateCloudEar } from './connectors/cloud-ear/profile.mjs'
import { faultIn } from './connectors/fill.mjs'
import { liveFromUserModel } from './connectors/user-live.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const VOICE_PROFILES_DIR = join(HERE, 'profiles')
const VOICE_CONNECTORS_DIR = join(HERE, 'connectors')

/**
 * contract 的 VoiceProfile 字段；别的字段（包括以 _ 开头的依据说明）加载时剥掉。两个给设置界面用的：verified 是我们用真密钥在整块屏上跑通的
 * 日子，没跑过的是 null；place 是在选单里先摆出来、排第几，没写的收在“更多”里。
 */
const CONTRACT_FIELDS = ['id', 'label', 'vendor', 'provider', 'connector', 'model', 'audio', 'capabilities', 'dispatch', 'session', 'tier', 'verified', 'place']
/** contract 里列出的协议族。 */
export const VOICE_CONNECTORS = Object.freeze(['openai-realtime', 'delegating-live', 'gemini-live', 'doubao-realtime', 'moss-live', 'cloud-ear', 'on-device'])
const RATES = [16000, 24000]
const TIERS = ['tuned', 'runs', 'untested']

/** 递归剥掉以 _ 开头的字段。 */
function stripNotes(value) {
  if (Array.isArray(value)) return value.map(stripNotes)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) if (!k.startsWith('_')) out[k] = stripNotes(v)
    return out
  }
  return value
}

/** 只保留 contract 定义的字段。 */
function publicProfile(raw) {
  const out = {}
  for (const k of CONTRACT_FIELDS) if (raw[k] !== undefined) out[k] = stripNotes(structuredClone(raw[k]))
  return out
}

/** 校验一份档案；不合格时抛 VOICE_CONFIG，说清是哪个文件哪个字段。 */
export function validateVoiceProfile(p, file = p?.id ?? '?') {
  const bad = (what) => { throw voiceError('VOICE_CONFIG', `语音档案 ${file} ${what}`) }
  if (!p || typeof p !== 'object') bad('不是 JSON 对象')
  for (const k of ['id', 'label', 'vendor', 'provider', 'connector', 'model']) {
    if (typeof p[k] !== 'string' || !p[k]) bad(`缺少字段 ${k}（字符串）`)
  }
  if (!VOICE_CONNECTORS.includes(p.connector)) bad(`的 connector 不对：${p.connector}（只能是 ${VOICE_CONNECTORS.join('、')}）`)
  if (!p.audio || typeof p.audio !== 'object') bad('缺少字段 audio')
  for (const k of ['inputRate', 'outputRate']) {
    if (!RATES.includes(p.audio[k])) bad(`的 audio.${k} 不对：${p.audio[k]}（只能是 16000 或 24000）`)
  }
  const c = p.capabilities
  if (!c || typeof c !== 'object') bad('缺少字段 capabilities')
  for (const k of ['fullDuplex', 'truncate', 'serverAec']) {
    if (typeof c[k] !== 'boolean') bad(`的 capabilities.${k} 必须是 true 或 false`)
  }
  if (!['native', 'tool'].includes(c.delegation)) bad(`的 capabilities.delegation 不对：${c.delegation}（只能是 native 或 tool）`)
  // 可以不写的几样：speaks（出不出声）、rephrases（会不会用自己的话说）不写是会，别的不写是不会
  for (const k of ['speaks', 'rephrases', 'verbatim', 'textOnly']) {
    if (c[k] !== undefined && typeof c[k] !== 'boolean') bad(`的 capabilities.${k} 必须是 true 或 false`)
  }
  if (c.vision !== undefined && !['none', 'screen'].includes(c.vision)) bad(`的 capabilities.vision 不对：${c.vision}（只能是 none 或 screen）`)
  if (p.dispatch !== undefined && !['handover', 'transcript'].includes(p.dispatch)) bad(`的 dispatch 不对：${p.dispatch}（只能是 handover 或 transcript）`)
  if (p.session !== undefined && (typeof p.session !== 'object' || p.session === null || Array.isArray(p.session))) bad('的 session 必须是对象')
  if (!TIERS.includes(p.tier)) bad(`的 tier 不对：${p.tier}（只能是 ${TIERS.join('、')}）`)
  if (p.verified != null && !/^\d{4}-\d\d-\d\d$/.test(p.verified)) bad(`的 verified 不对：${p.verified}（写跑通的日子，2026-12-26 这样；没跑过是 null）`)
  if (p.place !== undefined && !(Number.isInteger(p.place) && p.place > 0)) bad(`的 place 不对：${p.place}（写排第几；收在“更多”里的不写）`)
  if (p.connector === 'cloud-ear') return validateCloudEar(p, bad)
  const { endpoint, headers, query } = p.session ?? {}
  const fault = faultIn({ endpoint, headers, query })
  if (fault) bad(`的 session ${fault}`)
}

const warned = new Set()
function defaultWarn(message) {
  // 同一条警告只打一次（档案目录每次调用都会重读）
  if (warned.has(message)) return
  warned.add(message)
  console.warn(`[voice] ${message}`)
}

/**
 * 读整个档案目录。宽容：一份档案不合格（JSON 坏了、字段不对、id 重复）只跳过这一份并记一条警告，
 * 别的档案照常返回——几个人同时往 profiles/ 里放文件，写到一半的一份不该让整个目录加载失败。
 * @returns {Promise<{ valid: Object[], invalid: { file: string, id: string|null, error: Error }[] }>}
 */
async function readProfiles(dir = VOICE_PROFILES_DIR, onWarning = defaultWarn) {
  let files
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort()
  } catch (err) {
    if (err?.code === 'ENOENT') return { valid: [], invalid: [] }
    throw err
  }
  const valid = []
  const invalid = []
  const seen = new Map()
  for (const f of files) {
    let raw
    try {
      raw = JSON.parse(await readFile(join(dir, f), 'utf8'))
    } catch (err) {
      const error = voiceError('VOICE_CONFIG', `语音档案 ${f} 不是合法的 JSON：${err?.message ?? err}`)
      invalid.push({ file: f, id: null, error })
      onWarning?.(`跳过 ${error.message}`)
      continue
    }
    try {
      validateVoiceProfile(raw, f)
      if (seen.has(raw.id)) throw voiceError('VOICE_CONFIG', `语音档案 ${f} 和 ${seen.get(raw.id)} 的 id 重复：${raw.id}（用先读到的那份）`)
    } catch (error) {
      invalid.push({ file: f, id: typeof raw?.id === 'string' ? raw.id : null, error })
      onWarning?.(`跳过 ${error.message}`)
      continue
    }
    seen.set(raw.id, f)
    valid.push(raw)
  }
  return { valid, invalid }
}

/** 找一份档案；没有时说清楚：是档案不合格被跳过了，还是根本没有。 */
async function findProfile(profileId, { dir, onWarning } = {}) {
  const { valid, invalid } = await readProfiles(dir, onWarning)
  const raw = valid.find((p) => p.id === profileId)
  if (raw) return raw
  const broken = invalid.find((x) => x.id === profileId || x.file === `${profileId}.json`)
  if (broken) throw voiceError('VOICE_CONFIG', `语音档案 ${profileId} 不能用：${broken.error.message}`, { file: broken.file })
  const known = valid.map((p) => p.id).join('、') || '（没有）'
  throw voiceError('VOICE_CONFIG', `没有这个语音档案：${profileId}（已有：${known}）`)
}

/**
 * 所有合格的语音档案（contract 的 VoiceProfile 形态），按 id 排序。不合格的跳过并警告。
 * @param {{ dir?: string, onWarning?: (message: string) => void }} [options]
 * @returns {Promise<import('../core/contract.mjs').VoiceProfile[]>}
 */
export async function listVoiceProfiles({ dir, onWarning } = {}) {
  const { valid } = await readProfiles(dir, onWarning)
  return valid.map(publicProfile).sort((a, b) => a.id.localeCompare(b.id))
}

/** models.json 里的一条，听写和实时对话各自怎么补全成档案。 */
const FROM_USER = { ear: earFromUserModel, live: liveFromUserModel }

/** 用户自己接的听写和实时对话。坏一条跳一条。listVoiceProfiles 不带上它们：设置那边自己会加，带上就重复了。 */
export async function listUserVoiceProfiles({ env = process.env, dir, onWarning = defaultWarn } = {}) {
  const { connections, models } = readUserModels(env)
  const mine = models.filter((m) => FROM_USER[m.kind])
  if (!mine.length) return []
  const builtin = await listVoiceProfiles({ dir, onWarning })
  return mine.flatMap((m) => {
    try {
      const profile = FROM_USER[m.kind](m, connections[m.connection], builtin)
      if (!profile) throw voiceError('VOICE_CONFIG', `${m.connection} 接不了 ${m.model}（kind 是 ${m.kind}）`)
      validateVoiceProfile(profile)
      return [publicProfile(profile)]
    } catch (error) {
      onWarning?.(`跳过 models.json 里的 ${m.id}：${error.message}`)
      return []
    }
  })
}

/** 读一份档案（contract 字段），自带的和用户自己接的都认。没有、或者这一份不合格时抛 VOICE_CONFIG。 */
export async function loadVoiceProfile(profileId, { dir, onWarning, env } = {}) {
  const mine = /^m_/.test(profileId) ? (await listUserVoiceProfiles({ env, dir, onWarning })).find((p) => p.id === profileId) : null
  return mine ?? publicProfile(await findProfile(profileId, { dir, onWarning }))
}

/**
 * 试一下一家听写、一家实时对话：真的送一句话过去，看听不听得出字、会不会把事交出来。参数和回答照 host/settings/service.mjs 的 CheckVoice。
 * 点了按钮才用得上，所以到时候再载。
 */
export const checkEar = async (o) => (await import('./ear-check.mjs')).checkEar({ builtin: await listVoiceProfiles(), ...o })
export const checkLive = async (o) => (await import('./talk-check.mjs')).checkLive({ builtin: await listVoiceProfiles(), ...o })

/** 读一份档案的全部字段（包括依据说明），给命令行和测试看。 */
export async function loadVoiceProfileRaw(profileId, { dir, onWarning } = {}) {
  return structuredClone(await findProfile(profileId, { dir, onWarning }))
}

/** 给命令行看：不合格被跳过的档案和原因。 */
export async function listInvalidVoiceProfiles({ dir } = {}) {
  const { invalid } = await readProfiles(dir, null)
  return invalid.map(({ file, id, error }) => ({ file, id, message: error.message }))
}

const connectorCache = new Map()

/**
 * 按协议族的名字加载连接器模块。文件不存在时抛 VOICE_CONFIG，说清缺哪个文件。
 * @param {string} name
 * @param {{ dir?: string }} [options]   dir 只给测试用
 */
export async function loadVoiceConnector(name, { dir = VOICE_CONNECTORS_DIR } = {}) {
  if (!/^[a-z0-9-]+$/.test(String(name))) throw voiceError('VOICE_CONFIG', `协议族的名字不对：${name}`)
  const file = join(dir, `${name}.mjs`)
  const cacheKey = file
  if (connectorCache.has(cacheKey)) return connectorCache.get(cacheKey)
  try {
    await access(file)
  } catch {
    const shown = dir === VOICE_CONNECTORS_DIR ? `host/voice/connectors/${name}.mjs` : file
    throw voiceError('VOICE_CONFIG', `协议族 ${name} 还没有实现：缺文件 ${shown}`, { missing: shown })
  }
  const mod = await import(pathToFileURL(file).href)
  if (typeof mod.connect !== 'function') {
    throw voiceError('VOICE_CONFIG', `协议族 ${name} 的文件没有导出 connect()：${file}`)
  }
  connectorCache.set(cacheKey, mod)
  return mod
}

/** 拿来做什么：同一家的听写、对话，走的地址可能不一样。 */
const kindOf = (profile) => (profile.capabilities?.speaks === false ? 'ear' : 'live')

/**
 * 解析档案的凭据：{ name, baseUrl, apiKey, keySource, secrets }。没有密钥时抛 VOICE_CONFIG（reason: 'no_key'）。
 * secrets 是本机全部已知密钥（清洗报错用），只在内存里传。
 */
export async function resolveVoiceCredentials(profile, { env = process.env } = {}) {
  let c
  try {
    c = await resolveProvider(profile.provider, { env, kind: kindOf(profile) })
  } catch (err) {
    // 没有密钥、没有地址都算“没配好”，语音前台据此告诉用户去哪里填
    const lacking = ['no_key', 'no_base'].includes(err?.reason) ? err.reason : null
    // 没有地址的时候它不往下看密钥：这一家做别的事认得出密钥，才是只差地址
    const keyed = lacking === 'no_base' && await resolveProvider(vendorIdOf(profile.provider), { env }).then((m) => Boolean(m.apiKey), () => false)
    throw voiceError('VOICE_CONFIG', `语音档案 ${profile.id} 用不了：${err?.message ?? err}`, {
      reason: lacking ? 'no_key' : 'provider',
      provider: profile.provider,
      ...(lacking ? { lacking: keyed ? 'no_base' : 'no_key' } : {}),
    })
  }
  const secrets = [...new Set([c.apiKey, ...(await knownSecrets({ env }))])].filter(Boolean)
  return { ...c, secrets }
}

/** 给人看：这份档案的 provider 有没有密钥（不含密钥本身）。不用密钥的是 needed: false。 */
export async function describeVoiceCredentials(profile, { env = process.env } = {}) {
  const connector = await loadVoiceConnector(profile.connector).catch(() => null)
  if (connector?.needsCredentials === false) return { name: profile.provider, baseUrl: null, hasKey: false, needed: false }
  return describeProvider(profile.provider, { env, kind: kindOf(profile) })
}

/**
 * 建一个语音会话。连接建立、会话配置被服务器接受之后才返回 VoiceSession。
 *
 * @param {string} profileId
 * @param {Object} options
 * @param {string} options.instructions         给模型的说明（语音前台统一写；连接器只负责放到协议要求的位置）
 * @param {string} [options.language]           例如 'zh'
 * @param {string} [options.voice]              覆盖档案的音色
 * @param {AbortSignal} [options.signal]
 * @param {Function} [options.WebSocket]        替换内置的 WebSocket 客户端（WHATWG 形态的类，测试用）
 * @param {Object} [options.profile]            直接给档案对象（测试用），不读 profiles/
 * @param {Object} [options.credentials]        直接给凭据 { baseUrl, apiKey }（测试用），不读本机配置
 * @param {string} [options.url]                直接给 WebSocket 地址（命令行的 --url，指向假服务器）
 * @param {(direction: 'in'|'out', message: Object) => void} [options.debug]   原始消息旁路（音频已换成字节数）
 * @param {Object} [options.video]              { fps, maxLongSide, bitrateKbps, keyframeIntervalMs, sampleLongSide?, sampleIntervalMs? }
 * @param {boolean} [options.textOnly]          只要文字，不生成声音
 * @param {(text: string) => boolean} [options.knows]   本机直接认得出的短口令（只听不说的用）
 * @param {Function} [options.setTimeout]       只听不说的自己计时，测试时换成假的
 * @param {Function} [options.clearTimeout]
 * @param {Record<string,string|undefined>} [options.env]
 * @param {string} [options.dir]                档案目录（测试用）
 * @param {string} [options.connectorsDir]      连接器目录（测试用）
 */
export async function createVoiceSession(profileId, options = {}) {
  const profile = options.profile
    ? (validateVoiceProfile(options.profile, options.profile.id), publicProfile(options.profile))
    : await loadVoiceProfile(profileId, { dir: options.dir, env: options.env })
  const connector = await loadVoiceConnector(profile.connector, options.connectorsDir ? { dir: options.connectorsDir } : undefined)
  let credentials = null
  let lacking
  if (connector.needsCredentials === false) {
    // 本机的，不用密钥
  } else if (options.credentials) {
    const given = options.credentials
    credentials = { name: profile.provider, keySource: 'options', ...given, secrets: [...new Set([given.apiKey, ...(given.secrets || [])])].filter(Boolean) }
  } else {
    try {
      credentials = await resolveVoiceCredentials(profile, { env: options.env })
    } catch (err) {
      if (connector.needsCredentials !== 'optional' || err?.reason !== 'no_key') throw err
      lacking = err.lacking
    }
  }
  if (options.signal?.aborted) throw voiceError('VOICE_CONNECT', '连接被取消', { aborted: true })
  return connector.connect({
    profile,
    credentials,
    lacking,
    instructions: String(options.instructions ?? ''),
    language: options.language ?? profile.session?.language,
    voice: options.voice ?? profile.session?.voice,
    signal: options.signal,
    WebSocketImpl: options.WebSocket ?? options.WebSocketImpl,
    url: options.url,
    debug: options.debug,
    // 给它看屏幕（contract：档案 capabilities.vision 为 'none' 时连接器让 session.video 为 null）
    video: options.video,
    // 只要文字（只有 capabilities.textOnly 为 true 的连接器用）
    textOnly: options.textOnly,
    knows: options.knows,
    setTimeout: options.setTimeout,
    clearTimeout: options.clearTimeout,
  })
}
