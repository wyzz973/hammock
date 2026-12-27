/**
 * 一份档案这会儿走哪一家、用哪把密钥。能走好几家的（alternatives），走第一条配好了密钥的；一条都没配，照它自己写的那家报缺什么。
 *
 * 取到了就记着。没取到的不记：他补上了，下一句就能用。密钥被拒了（401、403）也忘掉，下一次重新取：他可能刚换过。
 */
import { getConnector } from './connectors/index.mjs'
import { waysOf } from './profiles.mjs'
import { knownSecrets, resolveProvider } from './providers.mjs'

/**
 * @typedef {Object} Way
 * @property {import('../core/contract.mjs').ModelProfile} profile   合好了这一家要改的参数，写请求照它写
 * @property {import('./providers.mjs').ProviderCredentials} provider
 * @property {string[]} secrets   清洗日志和报错用
 * @property {(req:import('./connectors/base.mjs').ChatRequest, signal?:AbortSignal) => AsyncGenerator<Object>} stream   发出去，流着读回来
 *
 * @param {import('../core/contract.mjs').ModelProfile} profile
 * @param {Object} [options]
 * @param {{baseUrl:string, apiKey:string|null}} [options.provider]   直接给凭据（测试用、试一试还没存的），不去找
 * @param {Object} [options.tuning]   盖在档案的 tuning 上面（测量用），不管走哪一家
 * @param {typeof fetch} [options.fetch]
 * @param {(w:string)=>void} [options.onWarning]
 * @returns {() => Promise<Way>}   没配好的抛 ProviderError
 */
export function createWay(profile, { provider: given, tuning, fetch, onWarning } = {}) {
  getConnector(profile.connector) // 写错了的，建的时候就报
  let found = null

  async function find() {
    const ways = waysOf(profile)
    if (given) return open(ways[0], given, [given.apiKey].filter(Boolean))
    let missing = null
    for (const way of ways) {
      try { return open(way, await resolveProvider(way.provider), await knownSecrets()) } catch (err) { missing ??= err }
    }
    throw missing
  }

  function open(way, provider, secrets) {
    const connector = getConnector(way.connector)
    return {
      profile: tuning ? { ...way, tuning: { ...way.tuning, ...tuning } } : way,
      provider,
      secrets,
      async* stream(req, signal) {
        try { yield* connector.stream(req, { provider, vendor: way.vendor, signal, fetch, secrets, onWarning }) } catch (err) {
          if (err?.status === 401 || err?.status === 403) found = null
          throw err
        }
      },
    }
  }

  return () => (found ??= find().catch((err) => { found = null; throw err }))
}
