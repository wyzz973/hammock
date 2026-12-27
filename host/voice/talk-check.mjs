/**
 * 试一下一家实时对话：连上去，把一小段话真的送过去，看它听不听得见、会不会把事交出来（设置命令的 connection.check，kind 是 live）。
 * 交出来的事只看一眼，绝不去做。不碰麦克风，也不出声；它回的声音直接丢掉。
 */
import { startCheck, wrong } from './check.mjs'
import { failureCode } from './connectors/base.mjs'
import { liveFromUserModel } from './connectors/user-live.mjs'
import { instructionsFor } from './front/instructions.mjs'
import { createVoiceSession } from './index.mjs'
import { speakEither } from './sample.mjs'

/** 一次最多这么久：多半按时长收钱。有的家把事交出来要三到六秒。 */
const LONGEST_MS = 15_000
const FRAME_MS = 20
/** 说话之前垫的一点静音。有的家头几帧听不全。 */
const LEAD_MS = 200
/** 自己填地址的，先按 OpenAI Realtime 现在的写法，不认再按老的。等一种被认下来最多这么久，留出时间试另一种。 */
const DIALECTS = ['openai', 'openai-beta']
const ACCEPT_MS = 4000

/**
 * @param {Object} o
 * @param {Object[]} o.builtin       自带的档案（index.mjs 给）
 * @param {string} o.vendor          目录里给人看的编号，百炼是 qwen
 * @param {string} [o.baseUrl]       实时对话用的地址，业务空间已经拼好。不给就用目录里的
 * @param {string|null} [o.key]
 * @param {string} o.model
 * @param {string} [o.locale]        他说哪种话
 * @param {AbortSignal} [o.signal]   叫停时抛 signal.reason，抛的时候连接已经关干净了
 * @param {(e:{step:'connect'|'key'|'words'|'task', ok:boolean})=>void} [o.onStep]
 * @param {Function} [o.say]         现合成一句话，测试时换成假的
 * @param {Function} [o.open]        建会话，测试时指到假服务器
 * @param {number} [o.longestMs]     测试时缩短
 * @returns {Promise<{ok:boolean, code:string|null, ms:number|null, text:string|null, taskMs:number|null, tuning?:Object}>}
 *   ms 是多久接通；text 是它听成了什么；taskMs 是说完之后多久把事交出来。能用的另外带着 tuning，原样存进 models.json 那个模型里，
 *   liveFromUserModel 照它补全。说得清哪儿不行的，ok 是 false、code 是约定的代号；说不清的抛出来，message 是那边的原话，没有密钥
 */
export async function checkLive({
  builtin, vendor, baseUrl, key = null, model, locale = 'zh-CN', signal, onStep = () => {}, say = speakEither, open = createVoiceSession, longestMs = LONGEST_MS,
}) {
  const { address, stop, step, fail, sample, suggestV1 } = startCheck({ vendor, baseUrl, locale, signal, onStep, say, longestMs })
  const failed = (code, text = null) => { fail(code); return { ok: false, code, ms: null, text, taskMs: null } }
  const ways = (vendor === 'compatible' ? DIALECTS.map((dialect) => ({ dialect })) : [{}])
    .map((tuning) => ({ tuning, profile: liveFromUserModel({ id: 'm_probe', connection: vendor, model, tuning }, { vendor }, builtin) }))
  if (!ways[0].profile) throw wrong('此模型不能用于实时语音')
  const said = await sample(ways[0].profile.audio.inputRate)
  const connect = (profile, at) => open(profile.id, {
    profile: ways.length > 1 ? { ...profile, session: { ...profile.session, quirks: { configTimeoutMs: ACCEPT_MS } } } : profile,
    credentials: { baseUrl: at, apiKey: key, secrets: [key].filter(Boolean) }, instructions: instructionsFor(), signal: stop,
    ...(said.locale === 'zh-CN' ? {} : { language: said.locale }), // 和真的对话一样，缺省的那种不说
  })

  let failure = null
  for (const { tuning, profile } of ways) {
    const { errors } = profile.session
    const t0 = performance.now()
    let session = null
    try {
      session = await connect(profile, address)
      const ms = Math.round(performance.now() - t0)
      for (const name of ['connect', 'key']) step(name)
      const { code, text, taskMs } = await converse(session, { pcm: said.pcm, stop, errors, heard: () => step('words') })
      signal?.throwIfAborted()
      if (code) return failed(code, text)
      for (const name of ['words', 'task']) step(name)
      return { ok: true, code: null, ms, text, taskMs, tuning }
    } catch (err) {
      signal?.throwIfAborted()
      if (stop.aborted) return failed('slow')
      await suggestV1(err, async (at) => (await connect(profile, at)).close())
      const code = failureCode(err, errors)
      if (code && code !== 'bad_request') return failed(code)
      failure = err
    } finally {
      await session?.close('checked')
    }
  }
  fail('bad_request')
  throw wrong(failure.message)
}

/**
 * 说一遍，等它把事交出来。照真人说话的快慢送，说完接着送静音：它要听到安静才知道说完了。
 * @returns {Promise<{ code:string|null, text:string|null, taskMs:number|null }>}   code 是没成的那种：到时间了也没交，或者那边半路上不行了
 */
async function converse(session, { pcm, stop, errors, heard }) {
  const bytesPerMs = (session.audio.inputRate * 2) / 1000
  const silence = Buffer.alloc(bytesPerMs * FRAME_MS)
  const speech = Buffer.concat([Buffer.alloc(bytesPerMs * LEAD_MS), pcm])
  const t0 = performance.now()
  let sent = 0
  const feeding = setInterval(() => {
    for (; sent * FRAME_MS < performance.now() - t0; sent++) {
      const piece = speech.subarray(sent * silence.length, (sent + 1) * silence.length)
      session.appendAudio(Buffer.concat([piece, silence], silence.length))
    }
  }, FRAME_MS)
  const finishedAt = t0 + speech.length / bytesPerMs

  const lines = new Map()
  const textOf = () => [...lines.values()].join('').trim() || null
  try {
    return await new Promise((resolve) => {
      const done = (code, { text = textOf(), taskMs = null } = {}) => resolve({ code, text, taskMs })
      const timeUp = () => done(textOf() ? 'no_task' : 'no_words')
      session.on('user_text', ({ text, itemId }) => { lines.set(itemId, text); if (textOf()) heard() })
      session.on('delegate', ({ request }) => done(null, { text: textOf() ?? request, taskMs: Math.max(0, Math.round(performance.now() - finishedAt)) }))
      session.on('error', (err) => {
        const code = failureCode(err, errors)
        if (!stop.aborted && (code || err.fatal)) done(code ?? 'down')
      })
      if (stop.aborted) timeUp()
      else stop.addEventListener('abort', timeUp, { once: true })
    })
  } finally {
    clearInterval(feeding)
  }
}
