/** 云端听写的档案（connector 是 cloud-ear）：查一遍写得对不对；用户自己接的，由 models.json 里的一条补全成一样的一份。 */
import { vendorIdOf } from '../../../models/providers.mjs'
import { faultIn } from '../fill.mjs'

/**
 * 实时的几族，和每族认得的几种说法；moss 是拿 MOSS-Live 当耳朵，只此一家，地址和配置都在它自己那份里。这里只有名字：代码由 ../cloud-ear.mjs 载，
 * 这个文件一开机就用得到，某一族坏了不该连累只用本机听写的。
 */
export const LIVE = Object.freeze({ commit: ['openai', 'doubao'], moss: [] })
/** 档案里能改的几样时间（session.mjs 的 TIMING）；别的是规矩，不随厂商变。 */
const TIMES = ['giveUpMs', 'leadMs']

/** @param {(what:string)=>never} bad   说清哪儿不对，抛错 */
export function validateCloudEar({ session }, bad) {
  const { name, live, upload, timing = {} } = session ?? {}
  if (typeof name !== 'string' || !name) bad('缺少 session.name（字幕里怎么称呼这一家）')
  if (!live && !upload) bad('的 session 里 live 和 upload 至少要有一个')
  const dialects = live ? LIVE[live.via] : []
  if (!dialects) bad(`的 session.live.via 不对：${live.via}（只能是 ${Object.keys(LIVE).join('、')}）`)
  if (dialects.length && !dialects.includes(live.dialect)) bad(`的 session.live.dialect 不对：${live.dialect}（只能是 ${dialects.join('、')}）`)
  if (upload && [upload.form, upload.json, upload.raw].filter(Boolean).length !== 1) bad('的 session.upload 里 form、json、raw 要正好写一个')
  for (const [at, spec] of Object.entries({ live: dialects.length ? live : null, upload })) {
    if (!spec) continue
    if (typeof spec.endpoint !== 'string' || !spec.endpoint) bad(`缺少 session.${at}.endpoint`)
    const fault = faultIn(spec)
    if (fault) bad(`的 session.${at} ${fault}`)
  }
  const wrong = Object.entries(timing).find(([k, ms]) => !TIMES.includes(k) || !(ms >= 0))
  if (wrong) bad(`的 session.timing.${wrong[0]} 不对：${wrong[1]}（能写的是 ${TIMES.join('、')}，毫秒）`)
}

const CAPABILITIES = Object.freeze({ fullDuplex: false, delegation: 'tool', truncate: false, serverAec: false, speaks: false, vision: 'none' })

/**
 * 自己填地址的，照 OpenAI 整段转写的样子发，本机跑的服务多半也是这个样子。不带名字：热词没有公认的写法；也不能塞进 prompt，有的模型会把它
 * 原样念出来，等于凭空多了一条口令。
 */
const COMPATIBLE = Object.freeze({ endpoint: 'audio/transcriptions', form: { model: '$model', language: '$language', response_format: 'json', file: '$audio' } })
/** 多一格都不收的，只给这两样。 */
const PLAIN = Object.freeze({ model: '$model', file: '$audio' })

/**
 * @param {import('../../../settings/user-models.mjs').UserModel} mine   kind 是 ear 的一条。tuning.plain 和 limits.giveUpMs 是试的时候量出来的
 * @param {import('../../../settings/user-models.mjs').Connection} [connection]   它挂的那家；内置厂商、没在 models.json 里记过的是空
 * @param {Object[]} builtin   自带的档案
 * @returns {Object|null}   这家听不了写、或者只能用自带的那个型号，是 null
 */
export function earFromUserModel({ id, connection: at, model, label = model, tuning = {}, limits = {} }, connection, builtin) {
  const vendor = connection?.vendor ?? at
  const theirs = builtin.filter((p) => vendorIdOf(p.provider) === vendor && p.capabilities.speaks === false)
  const same = theirs.find((p) => p.model === model)
  if (same) return { ...same, id, label }
  // 自带的没有这个型号：借这家整段转写的样子，只换型号。实时的不借，型号对不对得上说不准
  const { session: like, provider = at } = theirs.find((p) => p.session.upload) ?? {}
  const upload = vendor === 'compatible' ? { ...COMPATIBLE, ...(tuning.plain ? { form: PLAIN } : {}) } : like && { ...like.upload, model }
  if (!upload) return null
  const { giveUpMs } = limits
  return {
    id, label, vendor, provider, connector: 'cloud-ear', model, audio: { inputRate: 16000, outputRate: 24000 }, capabilities: CAPABILITIES,
    session: { name: connection?.name ?? like.name, upload, ...(like?.errors ? { errors: like.errors } : {}), ...(giveUpMs ? { timing: { giveUpMs } } : {}) },
    tier: 'untested', verified: null,
  }
}
