/**
 * “测试”“测试连接”要送出去的那句话：在这台电脑上现合成，写进临时文件，读完就删，不出声。听写和实时对话都用它。
 * 包里不带录音：macOS 的许可不许把系统声音录下来分发。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { parseWav } from './connectors/wav.mjs'

/** 像人说话的几个，排前面的先用。别的多半是老式的机器音（Eddy、Flo……）和逗着玩的（Bells、Bubbles）：各家都听不好。 */
const NATURAL = ['Tingting', 'Meijia', 'Samantha', 'Daniel']

/** 会说这种话的声音。list 是 say -v ? 打出来的，名字后面有时带着括号。 */
function voiceFor(list, locale) {
  const { language, region } = new Intl.Locale(locale).maximize() // 只写了 zh、写成 zh-Hans 的也认
  const names = [...list.matchAll(/^(.+?)\s+([a-z]{2,3}_[A-Z]{2})\s+#/gm)].filter(([, , of]) => of === `${language}_${region}`).map(([, name]) => name)
  return NATURAL.map((n) => names.find((name) => name.split(' (')[0] === n)).find(Boolean) ?? names[0]
}

/**
 * @param {string} text
 * @param {Object} o
 * @param {string} o.locale   zh-CN 这样写
 * @param {number} o.rate     采样率
 * @returns {Promise<Buffer>}   PCM16 单声道。没有会说这种话的声音、合成不了，就抛错
 */
export async function speak(text, { locale, rate, signal, run = promisify(execFile) }) {
  const voice = voiceFor((await run('/usr/bin/say', ['-v', '?'], { signal })).stdout, locale)
  if (!voice) throw new Error(`没有会说 ${locale} 的系统声音`)
  const dir = await mkdtemp(join(tmpdir(), 'say-'))
  try {
    const [aiff, wav] = ['a.aiff', 'a.wav'].map((name) => join(dir, name))
    const limits = { signal, timeout: 20_000 }
    await run('/usr/bin/say', ['-v', voice, '-o', aiff, text], limits)
    await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', `LEI16@${rate}`, '-c', '1', aiff, wav], limits)
    const { data } = parseWav(await readFile(wav))
    if (!data.length) throw new Error('出来的是空的')
    return data
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * 他说中文就说中文的那句，说别的话的都说英文的；这台电脑没有会说中文的声音，也说英文的：试的是连不连得上、听不听得出字，说哪种话都行。
 * @param {{ zh:string, en:string }} lines   同一句话的两种说法
 * @returns {Promise<{ locale:string, pcm:Buffer }>}   locale 是真说的那种
 */
export async function speakEither({ zh, en }, { locale, ...o }) {
  if (/^zh/i.test(locale)) {
    try { return { locale, pcm: await speak(zh, { locale, ...o }) } } catch { o.signal?.throwIfAborted() }
  }
  return { locale: 'en-US', pcm: await speak(en, { locale: 'en-US', ...o }) }
}
