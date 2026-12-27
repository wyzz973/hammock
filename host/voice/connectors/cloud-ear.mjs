/**
 * 会话连接器：云端听写（协议族 cloud-ear）。哪一家都走这里：档案的 session 里写着它有哪几条路、请求长什么样，这里照着接好；几只耳朵怎么拼成
 * 一句话，在 cloud-ear/session.mjs。
 *
 *   session.name     字幕里怎么称呼这一家
 *   session.live     实时的，可以没有。via 是哪一族（cloud-ear/profile.mjs 的 LIVE），其余的给那一族看；holdsMoney 是连一次就要先冻结一笔钱
 *   session.upload   整段的，可以没有（和 live 至少有一个），见 cloud-ear/upload.mjs。另外：early 写 false 是说到一半先不交；maxSeconds 是最多
 *                    收多少秒；hintShort 是一两个字的把本机听到的也当名字给它
 *   session.errors   这家自己的错误代号 → docs/dev/product-contract.md 第 4 节的代号。通用的认得出的不用写；'*' 是没列的都算什么
 *   session.timing   这一家的快慢，毫秒，盖过 cloud-ear/session.mjs 的 TIMING：giveUpMs 最多等多久，leadMs 开头补多少
 */
import { connectAhead } from '../../models/connectors/http.mjs'
import { failureCode, troubleOf, voiceError } from './base.mjs'
import * as commit from './cloud-ear/commit.mjs'
import { CloudEarSession } from './cloud-ear/session.mjs'
import { transcribe } from './cloud-ear/upload.mjs'
import { urlOf } from './fill.mjs'
import { openLive } from './moss-ear/live.mjs'

/** 没有密钥也能用：只剩本机听写，会说出来。 */
export const needsCredentials = 'optional'

/** 实时的几族各自怎么连。名字登记在 cloud-ear/profile.mjs 的 LIVE。 */
export const OPEN = Object.freeze({ commit: commit.open, moss: openLive })

/** 听写失败了是为什么，总给得出一个代号。own 是档案的 session.errors。 */
export const codeOf = (err, own) => failureCode(err, own) ?? (err?.code === 'VOICE_PROTOCOL' ? 'bad_request' : 'offline')

/** 照档案把两条路接好：编排器要的那几样。 */
export function wiring({ profile, credentials = null, language = 'zh-CN', timing }) {
  const { name = profile.label, live, upload, errors, timing: theirs } = profile.session
  return {
    timing: { ...theirs, ...timing },
    whyOf: (err) => troubleOf(codeOf(err, errors)),
    open: live ? (o) => OPEN[live.via]({ ...o, spec: live, name, locale: language }) : null,
    ask: upload ? (o) => transcribe({ ...o, spec: upload, name, locale: language }) : null,
    warm: !live && credentials ? () => connectAhead(urlOf(upload, credentials.baseUrl)) : null,
    early: upload?.early !== false, hintShort: upload?.hintShort, longestS: upload?.maxSeconds,
  }
}

/** 有人说话才去连，所以马上就好。 */
export async function connect({ signal, timing, ...o }) {
  if (signal?.aborted) throw voiceError('VOICE_CONNECT', '连接被取消', { aborted: true })
  return new CloudEarSession({ ...wiring({ ...o, timing }), ...o })
}

/**
 * 试一下用：一段话送过去听一次。有几条路就走几条，有一条不通就抛错；连一次就要先冻结一笔钱的那条不走。
 * @returns {Promise<{ model:string, text:string }[]>}   每条路用的型号、听出来的字，平时先用的在前
 */
export async function once({ profile, credentials, language, pcm, signal }) {
  const { live, upload } = profile.session
  const stop = new AbortController()
  const { open, ask } = wiring({ profile, credentials, language })
  const o = { profile, credentials, signal: AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]) }
  const ways = [live && !live.holdsMoney && [live, () => hearLive(open, pcm, o)], upload && [upload, async () => (await ask({ ...o, pcm })).text]].filter(Boolean)
  try {
    return await Promise.all(ways.map(async ([{ model = profile.model }, hear]) => ({ model, text: await hear() })))
  } finally { stop.abort() }
}

async function hearLive(open, pcm, o) {
  const live = await open(o)
  let said = ''
  live.on('words', ({ text, final }) => { if (final) said += text })
  try {
    o.signal.throwIfAborted() // 刚接通，另一条路就在这时候失败了：监听挂上去也等不到了
    await new Promise((resolve, reject) => {
      live.on('gone', reject)
      o.signal.addEventListener('abort', () => reject(o.signal.reason), { once: true })
      live.send(pcm)
      void live.flush().then(resolve)
    })
    return said
  } finally { void live.close() }
}
