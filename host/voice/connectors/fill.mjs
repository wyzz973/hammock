/**
 * 一条连接、一次请求长什么样，写在语音档案里，带着空格子；这里往里填。听写和实时对话用同一份。
 * 各家的差别大多只是一格叫什么、放在哪一层：写成数据，就不用按厂商写分支。
 *
 *   $key 密钥  $model 型号  $language zh  $rate 采样率  $terms 名字  $audio 声音  $bytes 声音有多少字节
 *
 * 没有值的格子整个去掉：没有密钥就没有那个请求头，没有名字就没有热词那一格。
 */
const BLANKS = ['key', 'model', 'language', 'rate', 'terms', 'audio', 'bytes']

/** 档案没写请求头的，就是这一个。 */
export const BEARER = Object.freeze({ Authorization: 'Bearer $key' })

/**
 * 往哪儿发：接在这一家的地址后面；/ 开头的接在主机后面。写成什么样都出不了这一家的主机，写完整网址的除外，那只有自带的档案能写。
 */
export function urlOf({ endpoint }, baseUrl) {
  if (/^(?:https?|wss?):/.test(endpoint)) return endpoint
  const base = String(baseUrl).replace(/\/+$/, '')
  return endpoint.startsWith('/') ? new URL(base).origin + endpoint : `${base}/${endpoint}`
}

/** 档案的这一段里写错了什么，一句话；没错是 null。 */
export function faultIn(spec) {
  if (/^[/\\]{2}/.test(spec.endpoint ?? '')) return `的 endpoint 不能这样开头：${spec.endpoint}（看着是路径，其实指着别的主机）`
  const strange = [...JSON.stringify(spec).matchAll(/\$(\w+)/g)].find(([, blank]) => !BLANKS.includes(blank))
  return strange ? `里有不认识的空格子 ${strange[0]}（只能是 ${BLANKS.map((b) => `$${b}`).join('、')}）` : null
}

export function fill(shape, values) {
  if (typeof shape === 'string') {
    const whole = /^\$(\w+)$/.exec(shape)
    if (whole) return values[whole[1]]
    let missing = false
    const text = shape.replace(/\$(\w+)/g, (_, name) => values[name] ?? ((missing = true), ''))
    return missing ? undefined : text
  }
  if (shape === null || typeof shape !== 'object') return shape
  const kept = Object.entries(shape).map(([k, v]) => [k, fill(v, values)]).filter(([, v]) => v !== undefined)
  if (!kept.length) return undefined
  return Array.isArray(shape) ? kept.map(([, v]) => v) : Object.fromEntries(kept)
}

/**
 * 挑出这家收得下的名字，拼成它要的样子。不合的丢掉：有的家只要有一个不合规矩，整个请求都不收。
 * @param {string[]} names
 * @param {Object} [rule]   没有的就是这家不收名字。as：json 是一段 JSON 数组，weights 是每个带着 weight，不写是一个数组；
 *   max 最多几个；chars 每个最多几个字，wideChars 是带汉字的；words 每个最多几个词；without 不能有的字符
 */
export function termsOf(names, rule) {
  if (!rule) return undefined
  const fits = (n) => {
    const most = /[^\x00-\x7f]/.test(n) ? rule.wideChars ?? rule.chars : rule.chars
    // 换行、响铃这样的：写成 JSON 时会转义，别的样子里会把请求弄坏
    return (rule.as === 'json' || !/[\x00-\x1f\x7f]/.test(n)) && [...n].length <= (most ?? Infinity) && n.split(' ').length <= (rule.words ?? Infinity)
      && ![...(rule.without ?? '')].some((c) => n.includes(c))
  }
  const list = names.filter(fits).slice(0, rule.max)
  if (!list.length) return undefined
  if (rule.as === 'json') return JSON.stringify(list)
  if (rule.as === 'weights') return Object.fromEntries(list.map((n) => [n, rule.weight]))
  return list
}

const short = (locale) => locale?.split('-')[0].toLowerCase()

/** 一条连接、一次请求里不变的那几格。语言多半只要 zh；这家的写法不一样，就在档案里写 languages 对照表，表里没有的不带。 */
export const valuesOf = ({ spec, profile, credentials, locale }) => ({
  key: credentials.apiKey || undefined, model: spec.model ?? profile.model, rate: profile.audio.inputRate,
  language: spec.languages ? spec.languages[locale] ?? spec.languages[short(locale)] : short(locale),
})
