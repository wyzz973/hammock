/**
 * 凭据解析：把能力档案里的 provider 名字解析成 { baseUrl, apiKey }。有哪些厂商、地址是什么、密钥写在哪个变量里，都在 vendors.json。
 *
 * 来源（都在仓库之外），前面的优先：
 *   - credentials.json：在设置里填的密钥（host/settings/credentials.mjs）。它只发给目录里的官方地址，不和下面几处写的地址混用。
 *     用户自己填地址的服务（c_ 开头，地址在 models.json）也从这里取，可以没有密钥：本机的多半不要。
 *   - 进程环境变量，方便测量台临时覆盖。
 *   - ~/.config/hammock/secrets.env：同样的变量名，用户自己写的，我们只读。路径可用 HAMMOCK_SECRETS_FILE 改（测试用）。
 *   DeepSeek 例外：$HAMMOCK_CONFIG_DIR/config.json（默认 ~/.config/hammock/config.json）的 api_key / base_url 在环境变量前面，
 *   不看 secrets.env。
 *
 * 目录里标着 hidden 的不给人看，只有写在档案里才用得上：
 *   - proxy-xai、proxy-openai：反代上的 grok-*、gpt-*，共用一个地址。变量名各有新旧两个：旧的是改名以前用户自己写进 secrets.env 的，照样认。
 *   - 写着 as 的：和那一家是同一个账号，给人看、填密钥都在那一家；那一家做它的 kinds 那几种事时，照它的地址和变量名。
 *     dashscope   百炼的听写和实时对话要用绑定业务空间的域名。编号在设置里填（连接的 fields.workspace），或者写在 DASHSCOPE_WORKSPACE_ID
 *                 里（北京地域）；DASHSCOPE_BASE_URL 可以直接给地址。都没有时报错
 *     volcengine  豆包的实时对话。密钥在“豆包语音”的控制台建，不一定和火山方舟（ark）的通用，所以目录里分成两家；
 *                 老用户把它写在 ARK_API_KEY 里，对话照样认
 *     xai-voice   xAI 的听写和实时对话，地址和它的基础模型不是同一个主机
 *
 * 语音档案（host/voice/）用的都是官方直连：反代不支持实时接口（探测过，/realtime 返回 404）。session.endpoint 是以 / 开头的路径时，
 * 接在这里的地址的主机后面，所以 moss 的地址不带 /v1；写着完整地址的（豆包）不看这里的地址。
 *
 * 密钥绝不进日志、报错信息或任何仓库内文件：本模块抛出的错误只说缺哪个变量、去哪里配，
 * 并提供 redactSecrets() 给连接器清洗上游返回的错误文本、给录制工具清洗样本。
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { allCredentials, readCredential } from '../settings/credentials.mjs'
import { configPath } from '../settings/paths.mjs'
import { readJson } from '../settings/store.mjs'
import { FIELD, readUserModels } from '../settings/user-models.mjs'
import VENDORS from './vendors.json' with { type: 'json' }

/**
 * @typedef {Object} ProviderCredentials
 * @property {string} name        provider 名字
 * @property {string} baseUrl     不带结尾斜杠
 * @property {string|null} apiKey 只在内存里传递，不要打印。null：这个服务没有填密钥，请求里就不带
 * @property {string} keySource   密钥来自哪里（credentials.json、env:变量名、secrets.env:变量名、config.json:api_key；没有密钥是 none），给人看的，不含密钥
 * @property {string} [host]      地址不是目录里那一家的时，它的主机名：东西发去了别处，要告诉用户
 */

const vendorOf = (id) => VENDORS.find((v) => v.id === id)
/** 每个 provider 去哪里找地址和密钥。写着 as 的，自己没写的都照那一家。 */
const PROVIDERS = Object.fromEntries(VENDORS.map((v) => [v.id, { ...vendorOf(v.as), ...v }]).filter(([, v]) => v.env))

/** 给人看的是哪一家：档案里写的 provider 可能是同一家的另一个名字。@returns {string} */
export const vendorIdOf = (provider) => vendorOf(provider)?.as ?? provider

export class ProviderError extends Error {
  /** @param {'no_key'|'no_base'|'unknown'} reason */
  constructor(message, reason) {
    super(message)
    this.name = 'ProviderError'
    this.code = 'PROVIDER_CONFIG'
    this.reason = reason
  }
}

export function secretsFilePath(env = process.env) {
  return env.HAMMOCK_SECRETS_FILE || join(homedir(), '.config', 'hammock', 'secrets.env')
}

/** 解析 KEY=value 格式的 env 文件。支持注释、空行、export 前缀和成对引号。 */
export function parseEnvFile(text) {
  const out = {}
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    } else {
      // 去掉行尾注释（值里没有引号时）
      const hash = value.indexOf(' #')
      if (hash >= 0) value = value.slice(0, hash).trim()
    }
    out[m[1]] = value
  }
  return out
}

async function readSecretsFile(env) {
  try {
    return parseEnvFile(await readFile(secretsFilePath(env), 'utf8'))
  } catch {
    return {}
  }
}

function trimBase(url) {
  return String(url || '').trim().replace(/\/+$/, '')
}

/** 已知的 provider 名字。 */
export function providerNames() {
  return Object.keys(PROVIDERS)
}

/** 不是目录里那一家的主机，就说出是哪个。反代的两条目录里没有地址，名字上已经写着了。 */
function elsewhere({ baseUrl, workspaceUrl }, at) {
  const host = URL.parse(at)?.hostname
  const theirs = !host || (baseUrl ? host === new URL(baseUrl).hostname : !workspaceUrl || host.endsWith(workspaceUrl.split('{id}')[1]))
  return theirs ? {} : { host }
}

/**
 * 把 provider 名字解析成地址和密钥。缺配置时抛 ProviderError，信息里不含任何密钥。
 *
 * @param {string} name
 * @param {Object} [options]
 * @param {Record<string,string|undefined>} [options.env]
 * @param {'model'|'ear'|'live'} [options.kind]   拿来做什么：百炼的听写、实时对话走另一个地址
 * @param {{key?:string|null, fields?:Object}} [options.given]   正在设置里填、还没存的，排在存着的前面
 * @returns {Promise<ProviderCredentials>}
 */
export async function resolveProvider(name, { env = process.env, kind = 'model', given = {} } = {}) {
  const spec = PROVIDERS[VENDORS.find((v) => v.as === name && v.kinds?.includes(kind))?.id ?? name]
  if (!spec) {
    const { baseUrl } = readUserModels(env).connections[name] ?? {}
    if (!baseUrl) throw new ProviderError(`未知的 provider：${name}（已知：${providerNames().join('、')}）`, 'unknown')
    const apiKey = readCredential(name, env)
    return { name, baseUrl, apiKey, keySource: apiKey ? 'credentials.json' : 'none' }
  }
  const found = (baseUrl, apiKey, keySource) => ({ name, baseUrl, apiKey, keySource, ...elsewhere(spec, baseUrl) })
  const { key: keyVars, workspace: workspaceVar } = spec.env, baseVars = [spec.env.base ?? []].flat()
  const file = await readSecretsFile(env)
  const pick = (v) => (env[v] ? { value: env[v], source: `env:${v}` } : file[v] ? { value: file[v], source: `secrets.env:${v}` } : null)

  // 绑定业务空间的域名：只认像主机名一段的编号，不拼进别的东西
  const bound = (value) => {
    const id = String(value ?? '').trim()
    if (id && !FIELD.test(id)) {
      throw new ProviderError(`provider ${name} 的 ${workspaceVar} 格式不对：只能有字母、数字和连字符（在百炼控制台的业务空间管理里看）`, 'no_base')
    }
    return id ? spec.workspaceUrl.replace('{id}', id) : null
  }
  const vendor = vendorIdOf(name)
  const typed = workspaceVar ? bound((given.fields ?? readUserModels(env).connections[vendor]?.fields)?.workspace) : null
  const written = () => (workspaceVar ? bound(pick(workspaceVar)?.value) : null)

  const filled = given.key || (spec.baseUrl || workspaceVar ? readCredential(vendor, env) : null)
  const official = filled && (spec.baseUrl ?? typed ?? written())
  if (official) return found(official, filled, 'credentials.json')
  if (given.key) throw new ProviderError(`provider ${name} 没有地址：还没有填业务空间编号`, 'no_base')

  if (spec.inConfig) {
    const cfg = readJson(configPath(env)).data
    const apiKey = String(cfg.api_key || env.DEEPSEEK_API_KEY || '').trim()
    const baseUrl = trimBase(cfg.base_url || env.DEEPSEEK_BASE_URL || spec.baseUrl)
    if (!apiKey) {
      throw new ProviderError(`provider ${name} 没有密钥：请在 ${configPath(env)} 的 api_key 里填写，或设置 DEEPSEEK_API_KEY`, 'no_key')
    }
    return found(baseUrl, apiKey, cfg.api_key ? 'config.json:api_key' : 'env:DEEPSEEK_API_KEY')
  }

  const baseUrl = typed ?? (trimBase(baseVars.map(pick).find(Boolean)?.value || spec.baseUrl) || written())
  if (!baseUrl && workspaceVar) {
    throw new ProviderError(`provider ${name} 没有地址：请在 ${secretsFilePath(env)} 里填 ${workspaceVar}（北京地域的业务空间）和 ${keyVars.join(' 或 ')}；也可以用 ${baseVars.join(' 或 ')} 直接给地址`, 'no_base')
  }
  if (!baseUrl) {
    throw new ProviderError(`provider ${name} 没有地址：请在 ${secretsFilePath(env)} 里设置 ${baseVars.join(' 或 ')}`, 'no_base')
  }
  const key = keyVars.map(pick).find(Boolean)
  if (!key) {
    throw new ProviderError(`provider ${name} 没有密钥：请在 ${secretsFilePath(env)} 或环境变量里设置 ${keyVars.join(' 或 ')}`, 'no_key')
  }
  return found(baseUrl, String(key.value).trim(), key.source)
}

/** 只给人看的描述：地址、有没有密钥、来源。不含密钥。 */
export async function describeProvider(name, options) {
  try {
    const c = await resolveProvider(name, options)
    return { name, baseUrl: c.baseUrl, hasKey: Boolean(c.apiKey), keySource: c.keySource }
  } catch (err) {
    return { name, baseUrl: null, hasKey: false, error: err.message }
  }
}

/**
 * 收集本机所有已知密钥，用于清洗日志和样本。只在内存里用。
 * @returns {Promise<string[]>}
 */
export async function knownSecrets({ env = process.env } = {}) {
  const out = new Set(allCredentials(env))
  const file = await readSecretsFile(env)
  const cfg = readJson(configPath(env)).data
  for (const spec of Object.values(PROVIDERS)) {
    for (const v of spec.env.key) {
      if (env[v]) out.add(String(env[v]).trim())
      if (file[v]) out.add(String(file[v]).trim())
    }
  }
  if (cfg.api_key) out.add(String(cfg.api_key).trim())
  return [...out].filter((s) => s.length >= 8)
}

const KEY_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,          // OpenAI / DeepSeek / 反代 风格
  /\bxai-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,         // Google API key
  /\bAQ\.[0-9A-Za-z_-]{20,}/g,         // Google 新发的
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /("?(?:x-api-key|x-goog-api-key|authorization)"?\s*[:=]\s*"?)[^"\s,}]{8,}/gi,
]

/**
 * 把文本里的密钥替换掉。secrets 里列出的精确值和常见密钥格式都会被替换。
 * @param {string} text
 * @param {string[]} [secrets]
 */
export function redactSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (s && s.length >= 8) out = out.split(s).join('«redacted»')
  }
  for (const re of KEY_PATTERNS) {
    out = out.replace(re, (m, prefix) => (typeof prefix === 'string' && m.startsWith(prefix) ? `${prefix}«redacted»` : '«redacted»'))
  }
  return out
}
