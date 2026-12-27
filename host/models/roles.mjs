/**
 * 三个角色各是谁：主模型 hands（每一步都由它看屏幕、写指令）、视觉模型 careful（没有字的图标、沿着路和线走、卡住了请它）、备用模型 standby（主模型用不了时换它）。
 * 主机、设置页、隐私页都用这一份，界面不许自己推（docs/dev/product-contract.md 第 4 节）。
 */
import { DEFAULT_CAREFUL_PROFILE, DEFAULT_SCREEN_PROFILE, choiceOf } from '../settings/choices.mjs'
import { listProfiles, listUserProfiles } from './profiles.mjs'
import { resolveProvider } from './providers.mjs'
import VENDORS from './vendors.json' with { type: 'json' }

/**
 * 没写视觉模型时，有 OpenAI（代理）的密钥才自动用上。官方的那把不算：它可能是为语音配的，画面不能因此悄悄多发一家，要用得自己选。
 */
const CAREFUL_KEY = 'proxy-openai'
const STANDBY_KEY = 'deepseek'

const OFF = /^(?:off|none|0|false)$/i
const written = (v) => (typeof v === 'string' && v.trim()) || null
const vendorOf = (id) => VENDORS.find((v) => v.id === id)
/** 用户的模型没测过的，照那一家的习惯。 */
const spaceOf = (p) => p.capabilities?.coordSpace ?? vendorOf(p.provider)?.coordSpace ?? 'view-px'

/**
 * 主模型是 hands，再请 other 帮忙，为什么不行；行的是 null。
 * 两边写位置的办法不一样时，执行的那一层分不清哪个位置是谁写的，所以不混用。
 * @returns {'missing'|'same'|'no_vision'|'other_space'|null}
 */
export function mismatch(hands, other) {
  if (!other) return 'missing'
  if (other.id === hands?.id) return 'same'
  if (other.capabilities?.vision === false) return 'no_vision'
  return hands && spaceOf(other) !== spaceOf(hands) ? 'other_space' : null
}

/**
 * @typedef {{using:string|null, why:string}} Role   using 是档案名。why：
 *   default 没写，用缺省的 | chosen 自己写的 | auto 没写，配了密钥就自动用上 | careful_covers 有视觉模型的，就由它兼备用
 *   没有的时候：off 写了不用 | no_key 没写，自动的那个又没有密钥 | not_needed 主模型自己就看得准 | same 就是主模型
 *   | other_space 写位置的办法和主模型不一样 | no_vision 看不了图 | missing 没有这个档案
 *   主模型、自己选的那个没有密钥，也是 no_key，using 照样写着是谁：好说清缺的是哪个服务商的
 *
 * @param {Object} o
 * @param {string|null} [o.hands]     设置里写的（环境变量优先，由调用方先取好），没写是空；careful、standby 同，写 off 是不用
 * @param {string|null} [o.careful]
 * @param {string|null} [o.standby]
 * @param {Object[]} o.profiles       listProfiles() 给的，加上用户自己的（要有 id、provider、capabilities）
 * @param {(provider:string)=>any} o.hasKey   这一家的密钥配好了没有；自己填地址的，没填也算
 * @returns {{hands:Role, careful:Role, standby:Role}}   hands.using 从不为空：没有这个档案的也原样给，由规划器报出来
 */
export function chooseRoles({ hands, careful, standby, profiles, hasKey }) {
  const find = (id) => profiles.find((p) => p.id === id)
  const using = written(hands) ?? DEFAULT_SCREEN_PROFILE
  const doing = find(using)
  const invite = (choice, auto, key) => {
    const own = written(choice)
    if (own && OFF.test(own)) return { using: null, why: 'off' }
    if (!own && !hasKey(key)) return { using: null, why: 'no_key' }
    const other = find(own ?? auto)
    const why = mismatch(doing, other)
    return why ? { using: null, why } : { using: other.id, why: !own ? 'auto' : hasKey(other.provider) ? 'chosen' : 'no_key' }
  }
  const second = invite(careful, DEFAULT_CAREFUL_PROFILE, CAREFUL_KEY)
  if (!second.using && !written(careful) && doing?.tuning?.precise) second.why = 'not_needed'
  return {
    hands: { using, why: !doing ? 'missing' : doing.capabilities?.vision === false ? 'no_vision' : !hasKey(doing.provider) ? 'no_key' : written(hands) ? 'chosen' : 'default' },
    careful: second,
    standby: second.using ? { using: second.using, why: second.why === 'no_key' ? 'no_key' : 'careful_covers' } : invite(standby, DEFAULT_SCREEN_PROFILE, STANDBY_KEY),
  }
}

/** 每个角色什么时候看得到画面，什么时候听得到你说的话。 */
const SEEN = {
  hands: { screen: ['always'], words: ['always'] },
  careful: { screen: ['icons', 'routes', 'stuck', 'hands_down'], words: ['icons', 'stuck', 'hands_down'] },
  standby: { screen: ['hands_down'], words: ['hands_down'] },
}

/**
 * 照现在的选择，什么会发给谁（约定里的 sees）。
 *   what   screen 屏幕画面 | words 你说的话，已经转成字的 | audio 说话的声音
 *          | progress 做到哪一步、结果是什么，写成了字：按钮和窗口的名字、打进去的前几个字会在里面
 *          | names 屏幕上和你说的读音像的几个名字：听写的档案里写了收不收，由 host/settings/status.mjs 补上
 *   when   always 一直 | icons 找没有字的图标 | routes 沿着路、沿着线走 | stuck 卡住了要想一想 | hands_down 动手的用不了 | listening 你说话的时候
 * 选了也用不上的不写：没有密钥的那一家什么都收不到。
 * @param {{hands:{using:string|null, why?:string}, careful:{using:string|null, why?:string}, standby:{using:string|null, why?:string}}} roles
 * @param {Object} o
 * @param {{mode:string, using:string|null, screen?:boolean}} [o.voice]   screen：对话的时候也给它看屏幕（设置 voiceScreen 打开了，档案又看得了）
 * @param {string|null} [o.judge]   对话的时候每句话先拿去判定的那个模型，没有是 null（host/settings/choices.mjs 的 usesJudge）
 * @param {{id:string, label:string, connection:string, host?:string}[]} o.choices   能选的模型、听写、对话。
 *   host：走的不是那一家自己的地址时，经过哪个主机
 * @param {{id:string, name?:string}[]} [o.connections]   用户接的服务，取他起的名字
 * @returns {{who:string, what:string, when:string[]}[]}
 */
export function whoSees(roles, { voice = null, judge = null, choices, connections = [] }) {
  const out = []
  const add = (id, what, when) => {
    const { connection, label, host } = choices.find((c) => c.id === id) ?? {}
    if (!connection || connection === 'on-device') return
    const name = vendorOf(connection)?.name ?? connections.find((c) => c.id === connection)?.name ?? label
    const who = host ? `${name}（经 ${host}）` : name
    const same = out.find((x) => x.who === who && x.what === what)
    if (!same) out.push({ who, what, when: [...when] })
    else if (!same.when.includes('always')) same.when = when.includes('always') ? [...when] : [...new Set([...same.when, ...when])]
  }
  const talking = voice?.mode === 'live'
  // 主模型的档案没有、看不了图，规划器建不起来，谁也不找；它只是没有密钥，每次都由备用的来
  const works = ['missing', 'no_vision'].includes(roles.hands.why) ? [] : Object.keys(SEEN).filter((role) => roles[role].why !== 'no_key')
  for (const role of works) add(roles[role].using, 'screen', SEEN[role].screen)
  if (talking && voice.screen) add(voice.using, 'screen', ['always'])
  for (const role of works) add(roles[role].using, 'words', SEEN[role].words)
  add(judge, 'words', ['always'])
  if (voice && voice.mode !== 'off') add(voice.using, 'audio', talking ? ['always'] : ['listening'])
  if (talking) add(voice.using, 'progress', ['always'])
  return out
}

/**
 * 照这台机器上现在的设置、档案、密钥，三个角色是谁：主机开会话时用。
 * @param {typeof resolveProvider} [resolve]   怎么找一家的密钥。设置命令先算一遍、还没存的时候，给的是带上那把新密钥的（host/settings/status.mjs）
 */
export async function rolesNow(settings, env = process.env, resolve = resolveProvider) {
  const [hands, careful, standby] = ['screenProfile', 'screenCarefulProfile', 'screenStandbyProfile'].map((key) => choiceOf(key, settings, env).value)
  const profiles = [...await listProfiles({ env }), ...listUserProfiles(env)]
  const asked = [...new Set([CAREFUL_KEY, STANDBY_KEY, ...profiles.map((p) => p.provider)])]
  const keys = await Promise.all(asked.map((id) => resolve(id, { env }).then(() => id, () => null)))
  return chooseRoles({ hands, careful, standby, profiles, hasKey: (id) => keys.includes(id) })
}
