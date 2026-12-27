/**
 * 试一下一家听写：把一小段话真的送过去，看回不回字（设置命令的 connection.check，kind 是 ear）。不碰麦克风，也不出声，花的钱不到一分。
 * 实时、整段两条路都有的，两条都要听得出字；连一次就要先冻结一笔钱的那条不试（档案的 session.live.holdsMoney）。
 */
import { startCheck, wrong } from './check.mjs'
import { codeOf, once } from './connectors/cloud-ear.mjs'
import { earFromUserModel } from './connectors/cloud-ear/profile.mjs'
import { speakEither } from './sample.mjs'

/** 头一次用的本机服务要先把模型装进内存，等得久。比 SLOW_MS 还慢的再问一次，照第二次的算。 */
const LONGEST_MS = 90_000
const SLOW_MS = 3000
/** 会话里最多等多久：说得长的，比试的这一句慢。 */
const GIVE_UP_MS = [4500, 15_000]

/**
 * @param {Object} o
 * @param {Object[]} o.builtin       自带的档案（index.mjs 给）
 * @param {string} o.vendor          目录里给人看的编号，百炼是 qwen
 * @param {string} [o.baseUrl]       听写用的地址，业务空间已经拼好。不给就用目录里的
 * @param {string|null} [o.key]
 * @param {string} o.model
 * @param {string} [o.locale]        他说哪种话
 * @param {AbortSignal} [o.signal]   叫停时抛 signal.reason
 * @param {(e:{step:'connect'|'key'|'words', ok:boolean})=>void} [o.onStep]
 * @param {Function} [o.say]         现合成一句话，测试时换成假的
 * @returns {Promise<{ok:boolean, code:string|null, ms:number|null, text:string|null, tried?:string[], tuning?:Object, limits?:Object}>}
 *   text 是它听出来的字。能用的另外带着 tried（真的试过的是哪几个型号），和原样存进 models.json 那个模型里的两样，earFromUserModel 照它补全。
 *   说得清哪儿不行的，ok 是 false、code 是约定的代号；说不清的抛出来，message 是那边的原话，没有密钥
 */
export async function checkEar({ builtin, vendor, baseUrl, key = null, model, locale = 'zh-CN', signal, onStep = () => {}, say = speakEither }) {
  const { address, stop, step, fail, sample, suggestV1 } = startCheck({ vendor, baseUrl, locale, signal, onStep, say, longestMs: LONGEST_MS })
  const failed = (code) => { fail(code); return { ok: false, code, ms: null, text: null } }

  let said = null
  let failure = null
  // 多一格都不收的，再少带几格试一次
  for (const tuning of vendor === 'compatible' ? [{}, { plain: true }] : [{}]) {
    const profile = earFromUserModel({ id: 'm_probe', connection: vendor, model, tuning }, { vendor, name: model }, builtin)
    if (!profile) throw wrong('此模型不能用于语音识别')
    // '*' 是会话里用的：没列的都当连不上。试的时候要说实话
    const { '*': _, ...errors } = profile.session.errors ?? {}
    said ??= await sample(profile.audio.inputRate)
    const ask = async (at) => {
      const t0 = performance.now()
      const heard = await once({ profile, credentials: { baseUrl: at, apiKey: key, secrets: [key].filter(Boolean) }, language: said.locale, pcm: said.pcm, signal: stop })
      return { heard, ms: Math.round(performance.now() - t0) }
    }
    try {
      let { heard, ms } = await ask(address)
      if (ms > SLOW_MS) ({ heard, ms } = await ask(address))
      if (!heard.every(({ text }) => text)) return failed('no_words')
      for (const name of ['connect', 'key', 'words']) step(name)
      const [usual, most] = GIVE_UP_MS
      return {
        ok: true, code: null, ms, text: heard[0].text, tried: heard.map((way) => way.model),
        tuning, limits: ms * 3 > usual ? { giveUpMs: Math.min(most, ms * 3) } : {},
      }
    } catch (err) {
      signal?.throwIfAborted()
      await suggestV1(err, ask)
      failure = err
      const code = codeOf(err, errors)
      if (code !== 'bad_request') return failed(code)
    }
  }
  fail('bad_request')
  throw wrong(failure.message)
}
