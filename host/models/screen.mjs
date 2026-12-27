/**
 * 接管整台电脑时用的规划器：看一眼、问一次，指令流着出来（docs/dev/screen.md 第 5 节）。
 *
 *   const planner = await createScreenPlanner(profileId)
 *   for await (const item of planner.ask({ turns, now, think, signal })) …
 *
 * 产出：
 *   { type:'model', phase:'request' }
 *   { type:'model', phase:'first_token', ms, resent? }
 *   { type:'model', phase:'stand_in', from, to, why, blur? }   动手的那个不行了，换另一个接着写；why 是几个字的原因，可能是 null；
 *                                        blur：顶上的这个写位置没有原来那个准
 *   { type:'command', command }          写完一行出一条，见 dialects/screen.mjs 的 Command
 *   { type:'prose', text }               不是指令的话
 *   { type:'error', message, line? }     像指令，可是读不懂；或者这一轮写不下去了
 *   { type:'model', phase:'done', ms, usage, text }
 * signal 中止时马上断开、安静结束。接口出错抛 ModelError（不含密钥）。
 *
 * 可以再给一个看得更准、也更慢的（careful）：要想一想的那几轮交给它，在地图上找路也由它来。没有配、它出了错，就用原来那个。
 * 反过来也一样：快的那个没钱了、连不上，它顶上，过一会儿再去找快的。写到一半断的不换：写出来的可能已经做了。
 * 动手的和看得准的是同一个时，没有别人能顶它，另外给一个顶班的（standby）。
 *
 * 它不记历史：以前几轮由循环保管，每次整个给。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { hedged } from './connectors/hedge.mjs'
import { connectAhead } from './connectors/http.mjs'
import { ModelError, failureOf, isAbortError, whyFailed } from './connectors/base.mjs'
import { loadProfile } from './profiles.mjs'
import { redactSecrets } from './providers.mjs'
import { mismatch } from './roles.mjs'
import { createWay } from './way.mjs'
import { encodeScreen, decodeScreen, encodeRoute, decodeRoute, encodeFollow, encodeSpot, decodeSpot, SCREEN_LIMITS } from './dialects/screen.mjs'

const SPEAKS = new Set(['text', 'thinking'])

/** 一个不行了，隔多久再去找它：它自己说了就听它的。 */
const REST_MS = 20_000
const LONG_REST_MS = 10 * 60_000
const restMs = (err) => Math.min(LONG_REST_MS, err?.retryAfterMs ?? (lasts(err) ? LONG_REST_MS : REST_MS))
/** 一时半会儿好不了的。401、402、403 是一口回绝，正文里说的不管归成哪一种都算；5xx 里写着没钱的也算。 */
const LASTING = new Set(['no_key', 'bad_key', 'no_access', 'no_money', 'region', 'no_model', 'no_vision'])
const lasts = (err) => LASTING.has(failureOf(err)) || [401, 402, 403].includes(err?.status) || failureOf({ message: err?.message }) === 'no_money'
/** 只是这一次问得不合适：换一张图、换一句话，下一回多半就好，不用歇。 */
const ONCE = new Set(['bad_request', 'too_long', 'refused'])
const once = (err) => ONCE.has(failureOf(err)) && !lasts(err)
/** 怎么了，给日志看的，只写代号：接口的原话里可能引着他说的话，日志又一直留着。 */
const codesOf = (err) => [failureOf(err), typeof err?.code === 'string' ? err.code : err?.name].filter(Boolean).join(' ')

/**
 * @param {string} profileId
 * @param {Object} [options]
 * @param {import('../core/contract.mjs').ModelProfile} [options.profile]   直接给档案，不按编号去读（测试用、试一试还没存的）
 * @param {{baseUrl:string, apiKey:string|null}} [options.provider]   直接给凭据，不去找
 * @param {typeof fetch} [options.fetch]
 * @param {Object} [options.tuning]   盖在档案的 tuning 上面（测量用）
 * @param {Partial<typeof SCREEN_LIMITS>} [options.limits]   盖在档案的 limits 上面
 * @param {string} [options.dumpDir]   每次问答的输入输出各存一份 JSON 到这个目录（也可以用环境变量 HAMMOCK_MODEL_DUMP_DIR）。
 *   图片只记长度，文字过一遍密钥清洗；里面有任务原话，只放临时目录
 * @param {(w:string)=>void} [options.onWarning]
 * @param {string|Object|null} [options.careful]   看得更准的那个的档案名，或者现成的规划器
 * @param {string|Object|null} [options.standby]   没有 careful（或者就是动手的这个）时，动手的用不了由谁顶上
 */
export async function createScreenPlanner(profileId, options = {}) {
  const { careful: carefulId = null, standby: standbyId = null, ...own } = options
  const fast = await createOne(profileId, own)
  /** 另外请一个。搭不搭得起来，规矩在 roles.mjs。 */
  const other = async (id, what) => {
    const one = typeof id !== 'string' ? id : id === profileId ? null : await createScreenPlanner(id, { ...own, profile: undefined, provider: undefined }).catch((err) => { options.onWarning?.(`${what}的那个模型用不了：${err?.message ?? err}`); return null })
    const why = one && mismatch(fast.profile, one.profile)
    if (why === 'other_space') options.onWarning?.(`${what}的那个模型没有用上：${one.profile.label} 写位置的办法和 ${fast.profile.label} 不一样`)
    return why ? null : one
  }
  const helper = await other(carefulId, '看得更准')
  const relief = helper ?? await other(standbyId, '顶班')
  const aims = (one) => Boolean(one.profile.tuning?.precise)
  let writer = fast // 这一轮是谁写的
  let restUntil = 0
  const resting = () => Boolean(relief) && performance.now() < restUntil
  let dim = { until: 0, why: null } // 看得准的那个歇到什么时候
  const dimmed = () => performance.now() < dim.until
  const tire = (err) => {
    const why = whyFailed(err)
    if (!why || once(err)) return
    dim = { until: performance.now() + restMs(err), why }
    options.onWarning?.(`${helper.profile.label} 不行了，先不请它看：${codesOf(err)}`)
  }
  /** 单独请一个看一眼。它歇着就不等了；没问成是 null：少一条线、少一个凭据，不耽误别的。 */
  const see = (one, what) => async (req) => {
    if (one === helper && dimmed()) return null
    try { return await one[what](req) } catch (err) {
      if (one === helper && !req.signal?.aborted) tire(err)
      return null
    }
  }
  const precise = helper ?? (fast.profile.tuning?.precise ? fast : null)
  return {
    ...fast,
    careful: helper,
    /** 看得准的那个这会儿请不动：是谁、为什么。好着的是 null。 */
    get dim() { return helper && dimmed() ? { who: helper.profile.label, why: dim.why } : null },
    /** 这一轮写指令的看得准不准：准的，它写的位置就算数。顶班的不一定准。 */
    get precise() { return aims(writer) },
    async* ask(req = {}) {
      const order = !relief ? [fast] : (helper && req.think && !dimmed()) || resting() ? [relief, fast] : [fast, relief]
      let failed = null // 两个都不行时，报平常用的那个
      for (const one of order) {
        let wrote = false
        writer = one
        try {
          for await (const item of one.ask(req)) { wrote ||= item.type !== 'model'; yield item }
          return
        } catch (err) {
          if (one === fast) failed = err
          else if (helper && !req.signal?.aborted) tire(err)
          if (wrote || req.signal?.aborted || one === order.at(-1)) throw failed ?? err
          if (one !== fast) continue
          restUntil = performance.now() + restMs(err)
          options.onWarning?.(`${fast.profile.label} 不行了，换 ${relief.profile.label}：${codesOf(err)}`)
          yield { type: 'model', phase: 'stand_in', from: fast.profile.label, to: relief.profile.label, why: whyFailed(err), ...(aims(fast) && !aims(relief) ? { blur: true } : {}) }
        }
      }
    },
    /** 两边的连接都先连好：顶班、想一想、找路，头一次都不用现连。 */
    async prepare() { await Promise.all([fast.prepare(), relief?.prepare()]) },
    /** 沿着路怎么走。null：没有看得准的模型，或者图上看不出来。 */
    route: precise ? see(precise, 'trace') : async () => null,
    /** 名字对不上字的东西（图标、色块）在图里的哪儿，也归看得准的那个。平常那个自己就看得准，它写的位置就算数，不用再问。 */
    spot: helper ? see(helper, 'find') : null,
    /** 沿着画面上现成的一条线怎么走。null：没有看得准的模型，或者图里没有这条线。 */
    along: precise ? see(precise, 'follow') : async () => null,
  }
}

async function createOne(profileId, options) {
  const profile = options.profile ?? await loadProfile(profileId)
  if (options.tuning) profile.tuning = { ...profile.tuning, ...options.tuning }
  if (!profile.capabilities?.vision) throw new Error(`模型 ${profile.label ?? profile.id} 看不了图，接管整台电脑要用能看图的`)
  const wayNow = createWay(profile, options)
  const cacheKey = `hammock-screen-${randomUUID()}`
  const limitsOf = (way) => ({ ...SCREEN_LIMITS, ...way.profile.limits, ...options.limits })
  const dumpDir = options.dumpDir ?? process.env.HAMMOCK_MODEL_DUMP_DIR ?? null
  let dumped = 0

  /** 调优用：发了什么、回了什么，各存一份；图片只记大小。有任务原话，只放临时目录。 */
  async function dump(record, known) {
    if (!dumpDir) return
    try {
      await mkdir(dumpDir, { recursive: true })
      const json = JSON.stringify(record, (k, v) => (typeof v === 'string' && v.length > 4000 && /^[A-Za-z0-9+/=\s]+$/.test(v) ? `<base64 ${v.length}>` : v), 1)
      await writeFile(join(dumpDir, `${Date.now()}-${String(++dumped).padStart(3, '0')}-screen.json`), redactSecrets(json, known))
    } catch (err) { options.onWarning?.(`没存下模型的输入输出：${err?.message ?? err}`) }
  }

  /** 出错时带上是谁。 */
  async function* ask(req) {
    try { yield* askOnce(req) } catch (err) { throw err && typeof err === 'object' ? Object.assign(err, { who: profile.label }) : err }
  }

  async function* askOnce({ turns = [], now, think = false, signal } = {}) {
    if (signal?.aborted) return
    const way = await wayNow()
    const limits = limitsOf(way)
    const req = encodeScreen({ profile: way.profile, turns, now, think, cacheKey })
    const controller = new AbortController()
    const onAbort = () => controller.abort(signal.reason)
    signal?.addEventListener('abort', onAbort, { once: true })
    const t0 = performance.now()
    yield { type: 'model', phase: 'request' }

    let guard = null
    let last = null
    let text = ''
    let usage = null
    let first = null
    let resent = false
    let told = false
    const trip = (why) => { if (!guard && !controller.signal.aborted) { guard = why; controller.abort() } }
    const dog = setInterval(() => {
      const t = performance.now()
      if (t - t0 > limits.roundMs) trip(`这一轮超过 ${Math.round(limits.roundMs / 1000)} 秒还没写完`)
      else if (last === null ? t - t0 > limits.firstEventMs : t - last > limits.stallMs) trip(last === null ? '模型一直没有回应' : '模型写到一半停住了')
    }, Math.min(250, limits.stallMs / 4))
    dog.unref?.()

    const open = (sig) => way.stream(req, sig)
    const afterMs = think ? 0 : way.profile.tuning?.flowHedgeMs ?? 0
    const events = afterMs ? hedged(open, { afterMs, signal: controller.signal, speaks: (ev) => SPEAKS.has(ev.type), onChosen: (second) => { resent = second } }) : open(controller.signal)
    async function* tap() {
      for await (const ev of events) {
        last = performance.now()
        if (first === null && SPEAKS.has(ev.type)) first = Math.round(last - t0)
        if (ev.type === 'text') { text += ev.delta; if (text.length > limits.maxChars) trip('写得太长，多半是在重复') }
        if (ev.type === 'usage' || ev.type === 'done') usage = ev.usage ?? usage
        yield ev
      }
    }
    let failure = null
    let count = 0
    try {
      for await (const item of decodeScreen(tap())) {
        if (!told && first !== null) { told = true; yield { type: 'model', phase: 'first_token', ms: first, ...(resent ? { resent } : {}) } }
        count++
        yield item
      }
    } catch (err) {
      if (!controller.signal.aborted && !isAbortError(err)) failure = err
    } finally {
      clearInterval(dog)
      signal?.removeEventListener('abort', onAbort)
      if (!controller.signal.aborted) controller.abort()
      await dump({ at: new Date().toISOString(), profile: profile.id, request: req, text, guard, firstTokenMs: first, ms: Math.round(performance.now() - t0), aborted: signal?.aborted ?? false }, way.secrets)
    }
    if (signal?.aborted) return
    if (failure) throw failure
    if (guard && !count) throw new ModelError(guard, { code: 'TIMEOUT', retryable: true })
    if (guard) yield { type: 'error', message: guard }
    yield { type: 'model', phase: 'done', ms: Math.round(performance.now() - t0), text, ...(first !== null ? { firstTokenMs: first } : {}), ...(usage ? { usage } : {}) }
  }

  const space = profile.capabilities.coordSpace

  /** 单独问一句，等它写完；最多等 limits 里的哪一项。出错、超时照样抛出来。 */
  async function once(encode, question, limit, signal) {
    const way = await wayNow()
    const stop = AbortSignal.any([AbortSignal.timeout(limitsOf(way)[limit]), ...(signal ? [signal] : [])])
    const req = encode({ profile: way.profile, ...question })
    let text = ''
    for await (const ev of way.stream(req, stop)) if (ev.type === 'text') text += ev.delta
    stop.throwIfAborted() // 有的连接器断开时安静地结束
    await dump({ at: new Date().toISOString(), profile: profile.id, request: req, text }, way.secrets)
    return text
  }

  /** 在地图截图上找一条路。图上看不出来是 null。 */
  async function trace({ picture, from, to, signal }) {
    return decodeRoute(await once(encodeRoute, { picture, from, to }, 'routeMs', signal), picture, space)
  }

  /** 沿着图里现成的一条线走。图里没有是 null。 */
  async function follow({ picture, name, from, to, signal }) {
    return decodeRoute(await once(encodeFollow, { picture, name, from, to }, 'routeMs', signal), picture, space)
  }

  /** 这样东西在图里的哪儿。@returns {Promise<{point:[number, number]|null}|null>}   point 是 null：它看了，说图里没有；整个是 null：什么都没答 */
  async function find({ picture, name, look, beside, said, not, grip, signal }) {
    const text = await once(encodeSpot, { picture, name, look, beside, said, not, grip }, 'spotMs', signal)
    return text ? { point: decodeSpot(text, picture, space) } : null
  }

  return {
    profile,
    ask,
    trace,
    follow,
    find,
    /** 他刚开口就先把连接连好，省几十毫秒。从不抛错。 */
    async prepare() { try { connectAhead((await wayNow()).provider.baseUrl) } catch {} },
  }
}
