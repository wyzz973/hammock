/**
 * 试一试一个基础模型：连不连得上、密钥对不对、看不看得懂图、位置写成什么样、写得准不准（约定第 4 节的 connection.check）。
 * 听写和实时对话要真的听一句，在 host/voice/ 里试。
 *
 * 先拉一次模型列表，不花钱；再发一次平常做事的那条请求，一个字都不替它改：看得懂小图、答得出小问题的模型，
 * 真用的时候可能因为装不下这么长的说明、不照格式写而不行，单独出题试不出来。
 * 图是这里自己画的色块，绝不用用户的屏幕。
 */
import { crc32, deflateSync } from 'node:zlib'
import { listRemoteModels } from './catalog.mjs'
import { failureOf } from './connectors/base.mjs'
import { httpFetch } from './connectors/http.mjs'
import { modelSpace } from './dialects/screen.mjs'
import { THINK_TOKENS, profileFromUserModel } from './profiles.mjs'
import { createScreenPlanner } from './screen.mjs'
import VENDORS from './vendors.json' with { type: 'json' }

const WIDTH = 1600, HEIGHT = 1000
const SIZE = 28
const COLORS = { 红: [220, 40, 40], 蓝: [40, 90, 220], 绿: [30, 150, 70], 黄: [235, 190, 20], 紫: [140, 60, 190], 黑: [30, 30, 30] }
/** 都不靠左边：越靠左，像素和千分比两种写法越像，分不出它写的是哪一种。 */
const TARGETS = [
  ['红', '圆', 412, 183], ['蓝', '方块', 1337, 864], ['绿', '圆', 958, 127], ['黄', '方块', 1486, 342], ['紫', '圆', 648, 715], ['黑', '方块', 1103, 566],
  ['红', '方块', 731, 396], ['蓝', '圆', 1229, 231], ['绿', '方块', 367, 902], ['黄', '圆', 889, 873], ['紫', '方块', 1502, 655], ['黑', '圆', 456, 548],
].map(([color, shape, x, y]) => ({ color, shape, x, y }))
const SPACES = ['view-px', 'norm-1000', 'norm-1']
/** 离得这么近，就算它看见了那一样；看见一半以上，算看得懂图。看得懂、写不准的也过得去，瞎写的过不去。 */
const NEAR = 200
/** 十二样都差不到这么多，才说它写得准：说了准，程序就直接按它写的位置点，最小的图标、勾选框只有十几个像素宽。 */
const EXACT = 8

/** 头一次用的本机模型要先装进内存。等不及的，用户自己会取消。 */
const LIMITS = { firstEventMs: 90_000, stallMs: 90_000, roundMs: 180_000 }

/** 关得掉思考就关：开口快好几倍。这家不收的，换下一档；default 是什么都不发。 */
const THINKING = ['off', 'low', 'default']
const CAN_THINK = { off: 'switchable', low: 'always', default: 'none' }
const tuningFor = (thinking) => ({ thinking, ...(thinking === 'off' ? {} : { thinkTokens: THINK_TOKENS }) })

/** 画出那张图：浅灰底，十二个色块。@returns {string} base64 的 PNG */
export function drawTargets() {
  const row = WIDTH * 3 + 1 // 每行开头一个字节说这一行怎么压，0 是原样
  const pixels = Buffer.alloc(row * HEIGHT, 240)
  for (let y = 0; y < HEIGHT; y++) pixels[y * row] = 0
  const half = SIZE / 2
  for (const { color, shape, x, y } of TARGETS) {
    for (let dy = -half; dy < half; dy++) for (let dx = -half; dx < half; dx++) {
      if (shape === '圆' && Math.hypot(dx + 0.5, dy + 0.5) > half) continue
      pixels.set(COLORS[color], (y + dy) * row + 1 + (x + dx) * 3)
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]) // 每色 8 位，红绿蓝
  header.writeUInt32BE(WIDTH, 0)
  header.writeUInt32BE(HEIGHT, 4)
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}

/** 他说的话和“屏幕”：和平常做事时看到的一个样子，只是读不到控件。 */
const question = () => ({
  said: [{ text: `把这几样挨个点一下，每样点一次：${TARGETS.map(({ color, shape }) => `${color}色的${shape}`).join('、')}` }],
  did: [], notes: [],
  look: {
    seq: 1, at: Date.now(), display: { id: 1, x: 0, y: 0, width: WIDTH, height: HEIGHT },
    picture: { data: drawTargets(), width: WIDTH, height: HEIGHT, mime: 'image/png' }, front: null, controls: { elements: [], texts: [] },
  },
})

/**
 * 真的问一次。
 * @returns {Promise<{ms:number|null, clicks:Object[], tokens:number, spoke:boolean}>}
 *   ms：多久写出头一条指令；clicks：它写了点哪儿；tokens：那边说收到了多少；spoke：是不是模型接口在答话，哪怕答得不对
 */
async function ask({ profile, thinking, provider, signal, fetch, onAnswer }) {
  const planner = await createScreenPlanner(profile.id, { profile: structuredClone(profile), provider, fetch, limits: LIMITS, tuning: { ...tuningFor(thinking), flowHedgeMs: 0 } })
  const t0 = performance.now()
  let ms = null
  let tokens = 0
  let spoke = false
  const clicks = []
  for await (const item of planner.ask({ now: question(), signal })) {
    if (item.phase === 'done') tokens = item.usage?.inputTokens ?? 0
    // 网页也会好好地回一个 200，读完了一个字都没有
    if (item.phase === 'request' || (item.phase === 'done' && item.firstTokenMs === undefined && !tokens)) continue
    spoke = true
    onAnswer()
    if (item.type !== 'command') continue
    ms ??= Math.round(performance.now() - t0)
    if (item.command.target?.point) clicks.push(item.command.target)
  }
  signal?.throwIfAborted() // 规划器被叫停时安静地结束
  return { ms, clicks, tokens, spoke }
}

/**
 * 装不下整条提示词的本机服务不报错，悄悄截到上下文那么长（Ollama 在多数电脑上缺省只有 4096），看着就像看不懂图。
 * 上下文都是 2 的整数次方：收到的正好顶着它，就是被截了。
 */
const cutShort = (tokens) => tokens >= 1024 && tokens / 2 ** Math.ceil(Math.log2(tokens)) > 0.98

/** 它写的位置，按哪一种写法读，和真的对得上最多。 */
function read(clicks) {
  const is = ({ name = '' }, { color, shape }) => name.includes(color) && name.includes(shape[0])
  const named = clicks.some((c) => TARGETS.some((t) => is(c, t))) // 没写名字的，照问的次序对
  const answers = TARGETS.map((t, i) => (named ? clicks.find((c) => is(c, t)) : clicks[i]))
  return SPACES.map((space) => {
    const off = TARGETS.map(({ x, y }, i) => {
      if (!answers[i]) return Infinity
      const [px, py] = modelSpace(space, { width: WIDTH, height: HEIGHT }).in(...answers[i].point)
      return Math.max(Math.abs(px - x), Math.abs(py - y))
    })
    return { space, near: off.filter((d) => d <= NEAR).length, exact: off.filter((d) => d <= EXACT).length }
  }).sort((a, b) => b.near - a.near)[0]
}

/** 回来的不是模型接口说的话：它出了错，会用 JSON 说为什么；网页、空的、只说没有这一页的、叫人到别处去的，都不是。 */
async function notAnApi(response) {
  if (/\bhtml\b/i.test(response.headers.get('content-type'))) return true
  if (response.ok && response.body) return false
  const said = (await response.clone().text()).trim()
  return !said || ((response.status < 400 || [404, 405].includes(response.status)) && !said.startsWith('{'))
}

const nothing = { ok: false, code: null, ms: null, vision: null, coordSpace: null, precise: null }
/** 密钥这一步没过的。 */
const KEY_STEP = new Set(['no_key', 'bad_key', 'no_money', 'region', 'no_access'])
/** 说不出密钥对不对的：那边没顾上看。 */
const UNKNOWN_STEP = new Set(['offline', 'certificate', 'slow', 'busy', 'down'])

/**
 * @param {Object} o
 * @param {string} o.vendor       vendors.json 的 id
 * @param {string} [o.baseUrl]    自己填地址的（compatible）一定要给；内置厂商的不给就用目录里的
 * @param {string|null} [o.key]   没有密钥的本机服务不用给
 * @param {string} o.model        这一家的模型名
 * @param {AbortSignal} [o.signal]   叫停时抛 signal.reason
 * @param {(e:{step:'connect'|'key'|'vision', ok:boolean})=>void} [o.onStep]
 * @param {typeof fetch} [o.fetch]   测试用
 * @returns {Promise<{ok:boolean, code:string|null, ms:number|null, vision:boolean|null, coordSpace:string|null, precise:boolean|null,
 *   capabilities?:Object, tuning?:Object, probed?:Object}>}
 *   ms 是多久写出头一条指令。precise：它写的位置准不准，准的就照着点，不用另外请人细看。
 *   能用的另外带着三样测出来的，原样存进 models.json 那个模型里，profileFromUserModel 照它补全。
 *   说得清哪儿不行的，ok 是 false、code 是约定的代号；说不清的（bad_request）抛出来：message 是那边的原话，没有密钥。
 *   填的地址是个网页的也这么抛，message 说它不是模型接口。
 */
export async function checkConnection({ vendor, baseUrl, key = null, model, signal, onStep, fetch = httpFetch }) {
  const passed = new Set()
  const step = (name, ok = true) => { if (!passed.has(name)) { passed.add(name); onStep?.({ step: name, ok }) } }
  const failed = (code) => {
    if (KEY_STEP.has(code)) step('key', false)
    else if (!UNKNOWN_STEP.has(code)) { step('key'); step('vision', false) }
    return { ...nothing, code, vision: code === 'no_vision' ? false : null }
  }

  let listed = null
  try { listed = await listRemoteModels({ vendor, baseUrl, key, signal, fetch }) } catch (err) {
    signal?.throwIfAborted()
    if (['offline', 'certificate', 'slow'].includes(err.code)) { step('connect', false); return { ...nothing, code: err.code } }
    step('connect')
    if (err.baseUrl) throw err
    if (['bad_key', 'region'].includes(err.code)) return failed(err.code)
    // 别的不算数：有的服务没有列表，有的密钥只许调用、不许看列表
  }
  step('connect')
  if (listed?.find((m) => m.id === model)?.vision === false) return failed('no_vision')

  let strange = false // 刚才回的不是模型接口说的话
  const asking = async (...request) => { const response = await fetch(...request); strange = await notAnApi(response); return response }
  let foreign = false // 名单也拿不到，答的又不是，或者一个字都没有：填的根本不是模型接口，不赖模型
  const profile = profileFromUserModel({ id: 'm_probe', connection: vendor, model }, { vendor })
  const provider = { baseUrl: baseUrl || VENDORS.find((v) => v.id === vendor).baseUrl, apiKey: key }
  let failure = null
  for (const thinking of THINKING.slice(Math.max(0, THINKING.indexOf(profile.tuning.thinking)))) {
    try {
      const { ms, clicks, tokens, spoke } = await ask({ profile, thinking, provider, signal, fetch: asking, onAnswer: () => step('key') })
      foreign = !listed && !spoke
      if (foreign) break
      const { space, near, exact } = read(clicks)
      if (near * 2 < TARGETS.length) return failed(cutShort(tokens) ? 'too_long' : 'no_vision')
      step('vision')
      const precise = exact === TARGETS.length
      return {
        ok: true, code: null, ms, vision: true, coordSpace: space, precise,
        capabilities: { vision: true, thinking: CAN_THINK[thinking], coordSpace: space },
        tuning: { ...tuningFor(thinking), precise },
        probed: { at: new Date().toISOString(), ms, hits: `${exact}/${TARGETS.length}` },
      }
    } catch (err) {
      signal?.throwIfAborted()
      failure = err
      const code = failureOf(err)
      // 前面挡着的那一层说后面坏了、忙不过来、收不下，回的也是网页：那是模型接口
      foreign = !listed && strange && !UNKNOWN_STEP.has(code) && code !== 'too_long'
      if (foreign || code !== 'bad_request') break
    }
  }
  if (foreign) throw Object.assign(new Error('此地址不是模型接口'), { code: 'bad_request' })
  const code = failureOf(failure)
  if (code && code !== 'bad_request') return failed(code)
  step('key')
  step('vision', false)
  throw Object.assign(new Error(failure.message), { code: 'bad_request' })
}
