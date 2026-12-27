/**
 * 测试听写和实时对话共用的几样（./ear-check.mjs、./talk-check.mjs）：送过去的那句话，走到哪一步、停在哪一步怎么报，地址写漏了怎么说。
 */
import VENDORS from '../models/vendors.json' with { type: 'json' }

const PHRASE = { zh: '打开日历', en: 'Open Calendar' }

const CONNECT_STEP = new Set(['offline', 'certificate', 'slow'])
const KEY_STEP = new Set(['no_key', 'bad_key', 'no_money', 'region', 'no_access'])
/** 说不出密钥对不对的：那边没顾上看。 */
const UNKNOWN_STEP = new Set(['busy', 'down'])

export const wrong = (message, more) => Object.assign(new Error(message), { code: 'bad_request', ...more })

/** @param {Object} o   longestMs 是最多试多久；别的同 checkEar、checkLive */
export function startCheck({ vendor, baseUrl, locale, signal, onStep, say, longestMs }) {
  const address = baseUrl || VENDORS.find((v) => v.id === vendor)?.baseUrl
  const stop = AbortSignal.any([AbortSignal.timeout(longestMs), ...(signal ? [signal] : [])])
  const told = new Set()
  /** 走到一步说一声，一步只说一次。 */
  const step = (name, ok = true) => { if (!told.has(name)) { told.add(name); onStep({ step: name, ok }) } }
  return {
    address, stop, step,
    /** 没成。看代号就知道停在哪一步，它前面的几步都算过了。 */
    fail(code) {
      step('connect', !CONNECT_STEP.has(code))
      if (KEY_STEP.has(code)) step('key', false)
      else if (!CONNECT_STEP.has(code) && !UNKNOWN_STEP.has(code)) {
        step('key')
        step('words', code === 'no_task')
        if (code === 'no_task') step('task', false)
      }
    },
    async sample(rate) {
      try { return await say(PHRASE, { locale, rate, signal: stop }) } catch (err) {
        signal?.throwIfAborted()
        throw wrong('无法合成测试语音。请重试', { cause: err })
      }
    },
    /** 自己填的地址多半是少写了 /v1：补上能通的，抛错说该写成什么。 */
    async suggestV1(err, connect) {
      const right = `${address}/v1`
      if (err.status !== 404 || vendor !== 'compatible' || /\/v\d+$/.test(address) || !await connect(right).then(() => true, () => false)) return
      step('connect')
      throw wrong(`地址缺少 /v1，应为 ${right}`, { baseUrl: right })
    },
  }
}
