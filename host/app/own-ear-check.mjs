/**
 * 试一下这台 Mac 自带的听写（设置命令的 connection.check，连接写 on-device）：现合成一句话，当成麦克风收到的喂给音频进程，看它听成什么。
 * 不开真的麦克风，不出声，也不连网。装没装、支不支持这种话，和真的听的时候是同一套判断。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AudioPort } from '../voice/audio-port.mjs'
import { earError } from '../voice/front/errors.mjs'
import { speak } from '../voice/sample.mjs'

const RATE = 16_000
/** 头一次要把听写模型装进内存，等得久。 */
const LONGEST_MS = 20_000

/** message 原样显示在设置窗口里。 */
const wrong = (message) => Object.assign(new Error(message), { code: 'bad_request' })
const ASLEEP = '语音组件未启动。请重试'

/**
 * 参数和回答照 host/settings/service.mjs 的 CheckVoice。ms 是话说完到出字隔了多久。
 * @param {Object} o
 * @param {Function} [o.say]   现合成一句话，测试时换成假的；longestMs、log 也是测试用的
 */
export async function checkOwnEar({ locale, signal, onStep = () => {}, say = speak, env = process.env, longestMs = LONGEST_MS, log = (line) => console.warn('[own-ear]', line) }) {
  const stop = AbortSignal.any([AbortSignal.timeout(longestMs), ...(signal ? [signal] : [])])
  const dir = await mkdtemp(join(tmpdir(), 'own-ear-')), file = join(dir, 'say.pcm')
  // 文件设备用不着麦克风授权，也就不用另立一个身份
  const port = new AudioPort({ helperPath: env.HAMMOCK_AUDIO_PATH || undefined, args: ['--input-file', file], env: { ...env, HAMMOCK_AUDIO_INHERIT_IDENTITY: '1' }, maxRestarts: 0, onLog: log })
  try {
    // 没有会说这种话的声音，就试不了。不像试云端的那样换成英文说：换一种话，试的就是另一个模型
    const pcm = await say(/^zh/i.test(locale) ? '打开日历' : 'Open Calendar', { locale, rate: RATE, signal: stop }).catch((err) => {
      signal?.throwIfAborted()
      log(`合成不了：${err.message}`)
      throw wrong('无法合成测试语音。请重试')
    })
    await writeFile(file, pcm)

    const { promise, resolve, reject } = Promise.withResolvers()
    const leave = () => (signal?.aborted ? reject(signal.reason) : resolve({}))
    if (stop.aborted) leave()
    stop.addEventListener('abort', leave, { once: true })
    port.on('ear', ({ state, detail }) => { if (state === 'unavailable') { log(`本机听写开不了：${detail}`); resolve({ lost: earError(detail).code }) } })
    port.on('heard', ({ text, final, silenceMs }) => { if (final && text.trim()) resolve({ text: text.trim(), ms: silenceMs }) })
    port.on('exit', () => reject(wrong(ASLEEP)))
    port.start({ inputRate: RATE, outputRate: 24_000, output: false, ear: { locale, endMs: 200 } })
      .then(({ mic, detail }) => { if (mic !== 'ok') { log(detail); reject(wrong(ASLEEP)) } }, reject)
    const { lost, text = null, ms = null } = await promise
    if (lost === 'audio') throw wrong('本机识别启动失败。请重试')
    onStep({ step: 'words', ok: Boolean(text) })
    return { ok: Boolean(text), code: text ? null : lost ?? 'no_words', ms, text }
  } finally {
    await port.dispose()
    await rm(dir, { recursive: true, force: true })
  }
}
