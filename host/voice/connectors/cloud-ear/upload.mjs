/**
 * 整段转写：一句话的声音一次送过去，回来一段字。请求长什么样写在档案的 session.upload 里，这里只管填（../fill.mjs）、发、读：
 *
 *   endpoint            往哪儿发，三种写法见 ../fill.mjs 的 urlOf
 *   form | json | raw   三选一：表单；JSON，声音是 base64；声音就是请求体。声音都是 WAV
 *   headers、query      headers 不写就是 Authorization: Bearer $key 和 Accept: application/json。Accept 要事件流的，按事件流读
 *   model、terms、languages   填空用的
 *   text                字在回应的哪一层，a.0.b 这样写；不写就是 text
 */
import { sseEvents } from '../../../models/connectors/base.mjs'
import { httpFetch } from '../../../models/connectors/http.mjs'
import { redactSecrets } from '../../../models/providers.mjs'
import { codesIn, errorBody, mostChars, voiceError } from '../base.mjs'
import { BEARER, fill, termsOf, urlOf, valuesOf } from '../fill.mjs'
import { wavOf } from '../wav.mjs'

const BOUNDARY = '----pcm16-mono-form'
/** 几分钟的话也就几 KB：收了这么多还没完，是那边坏了。 */
const MOST_BYTES = 1_000_000

/**
 * @param {Object} o
 * @param {Object} o.spec        档案的 session.upload
 * @param {string} o.name        这家叫什么，写在报错里
 * @param {Buffer} o.pcm         整句的声音，PCM16 单声道，档案的 inputRate
 * @param {string[]} [o.names]   照着写的名字
 * @returns {Promise<{ text:string, seconds:number }>}   seconds 是送了多长的声音。失败时抛的错带 code、status 和回应里写着的 codes
 */
export async function transcribe({ spec, name, profile, credentials, locale, pcm, names = [], signal }) {
  const { url, headers, body } = requestOf({ spec, profile, credentials, locale, pcm, names })
  const res = await httpFetch(url, { method: 'POST', signal, headers, body })
  const clean = (s) => redactSecrets(String(s ?? ''), credentials.secrets ?? [credentials.apiKey]).replace(/\s+/g, ' ').slice(0, 200)
  if (!res.ok) {
    const said = await errorBody(res.body)
    throw voiceError(res.status === 401 || res.status === 403 ? 'VOICE_AUTH' : 'VOICE_CONNECT', `${name} 转写回了 ${res.status}：${clean(said)}`, { status: res.status, codes: codesIn(said) })
  }
  const type = res.headers.get('content-type') ?? ''
  const answer = capped(res, name)
  const text = /event-stream/.test(`${headers.Accept} ${type}`) ? await readEvents(answer, name, clean) : await readWhole(answer, name, clean, type, spec.text)
  const seconds = pcm.length / 2 / profile.audio.inputRate
  if (text.length > mostChars(seconds)) throw voiceError('VOICE_PROTOCOL', `${name} 转写回了 ${text.length} 个字，${seconds.toFixed(1)} 秒说不了这么多`)
  return { text, seconds }
}

/** 一次请求 { url, headers, body }。 */
export function requestOf({ spec, profile, credentials, locale, pcm, names }) {
  const file = wavOf(pcm, profile.audio.inputRate)
  const values = { ...valuesOf({ spec, profile, credentials, locale }), terms: termsOf(names, spec.terms), bytes: file.length }
  const query = new URLSearchParams(Object.entries(fill(spec.query ?? {}, values) ?? {}).flatMap(([k, v]) => [v].flat().map((x) => [k, x])))
  const url = urlOf(spec, credentials.baseUrl) + (query.size ? `?${query}` : '')
  const headers = fill(spec.headers ?? { ...BEARER, Accept: 'application/json' }, values) ?? {}
  if (spec.raw) return { url, headers, body: file }
  if (spec.json) {
    const body = Buffer.from(JSON.stringify(fill(spec.json, { ...values, audio: file.toString('base64') })))
    return { url, headers: { ...headers, 'Content-Type': 'application/json' }, body }
  }
  return { url, headers: { ...headers, 'Content-Type': `multipart/form-data; boundary=${BOUNDARY}` }, body: form(fill(spec.form, { ...values, audio: file })) }
}

/** 边收边数，收不完的断开，当报错。 */
function capped(res, name) {
  let size = 0
  return new Response(res.body?.pipeThrough(new TransformStream({
    transform(chunk, out) {
      size += chunk.length
      if (size > MOST_BYTES) throw voiceError('VOICE_PROTOCOL', `${name} 转写回个没完，不收了`)
      out.enqueue(chunk)
    },
  })) ?? '')
}

async function readEvents(res, name, clean) {
  let said = ''
  for await (const { event, data } of sseEvents(res)) {
    let msg
    try { msg = JSON.parse(data) } catch { continue }
    const type = event === 'message' ? msg?.type : event
    if (type === 'transcript.text.delta') said += msg.delta ?? ''
    // 收到全文就走，不等它关连接：MOSS 还要再过 0.4 秒
    if (type === 'transcript.text.done') return String(msg.text ?? said).trim()
    if (type === 'error') throw voiceError('VOICE_PROTOCOL', `${name} 转写报错：${clean(JSON.stringify(msg.error ?? msg))}`, { codes: codesIn(msg) })
  }
  throw voiceError('VOICE_PROTOCOL', `${name} 转写没有说完就断了`)
}

/**
 * 一段 JSON，或者就是一段纯文字。回了 200 不等于听出来了：有的服务把报错装在里面，地址写错的时候还有回一个网页的。
 * 那些不是他说的话，交出去就真的照着做了。
 */
async function readWhole(res, name, clean, type, at = 'text') {
  const whole = await res.text()
  let answer
  try { answer = JSON.parse(whole) } catch { /* 不是 JSON */ }
  const inside = answer !== null && typeof answer === 'object' // 只说了“123”的，解析出来是个数
  const error = inside ? answer.error : null
  const failed = error && typeof error === 'object' ? Object.keys(error).length > 0 : Boolean(error)
  let said
  if (inside) said = failed ? undefined : at.split('.').reduce((v, k) => v?.[k], answer)
  else if (/^text\/plain/.test(type) && !/^\s*<(?!\|)/.test(whole)) said = whole
  if (typeof said !== 'string') throw voiceError('VOICE_PROTOCOL', `${name} 转写${failed ? '报错' : '回的不是约定的样子'}：${clean(whole)}`, { codes: codesIn(answer) })
  return said.replace(/<\|[^|]*\|>/g, '').trim() // SenseVoice 会带着 <|zh|><|NEUTRAL|> 这样的标记
}

/** 表单。数组是一格一个，对象是一段 JSON，Buffer 是声音。 */
function form(fields) {
  const parts = Object.entries(fields).flatMap(([name, v]) => (Array.isArray(v) ? v : [v]).flatMap((x) => part(name, x)))
  return Buffer.concat([...parts, Buffer.from(`--${BOUNDARY}--\r\n`)])
}

function part(name, v) {
  const [more, body] = Buffer.isBuffer(v) ? ['; filename="a.wav"\r\nContent-Type: audio/wav', v]
    : typeof v === 'object' ? ['\r\nContent-Type: application/json', JSON.stringify(v)] : ['', String(v)]
  return [Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"${more}\r\n\r\n`), Buffer.from(body), Buffer.from('\r\n')]
}
