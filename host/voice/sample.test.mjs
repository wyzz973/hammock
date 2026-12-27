/** 现合成一句话：挑谁的声音、怎么叫、用完删没删。不真的合成。 */
import assert from 'node:assert/strict'
import { access, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { test } from 'node:test'
import { speak, speakEither } from './sample.mjs'

const VOICES = `Albert              en_US    # Hello! My name is Albert.
Eddy (中文（中国大陆）)     zh_CN    # 你好！我叫Eddy。
Samantha (英语（美国）)   en_US    # Hello! My name is Samantha.
Thomas              fr_FR    # Bonjour ! Je m’appelle Thomas.
Tingting (中文（中国大陆）) zh_CN    # 你好！我叫婷婷。
`
/** 假的 say 和 afconvert：记下怎么叫的；转出来的 WAV，声音前面垫着一个别的块。 */
function fake({ broken = false, voices = VOICES } = {}) {
  const calls = []
  const chunk = (id, body) => { const head = Buffer.alloc(8); head.write(id); head.writeUInt32LE(body.length, 4); return Buffer.concat([head, body]) }
  const run = async (file, args) => {
    calls.push([file, ...args])
    if (args[1] === '?') return { stdout: voices }
    if (broken) throw new Error('坏了')
    if (file.endsWith('afconvert')) await writeFile(args.at(-1), Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), chunk('fmt ', Buffer.alloc(16)), chunk('FLLR', Buffer.alloc(100)), chunk('data', Buffer.from([1, 2, 3, 4]))]))
    return { stdout: '' }
  }
  return { calls, run }
}

test('挑像人说话的声音，转成要的采样率，用完就删', async () => {
  const { calls, run } = fake()
  assert.deepEqual(await speak('打开日历', { locale: 'zh-CN', rate: 24000, run }), Buffer.from([1, 2, 3, 4]))
  const [, said, turned] = calls
  assert.deepEqual([said[2], said.at(-1)], ['Tingting (中文（中国大陆）)', '打开日历'])
  assert.deepEqual(turned.slice(0, 7), ['/usr/bin/afconvert', '-f', 'WAVE', '-d', 'LEI16@24000', '-c', '1'])
  await assert.rejects(access(dirname(said[4])), { code: 'ENOENT' })
  const english = VOICES.replace('Tingting (中文（中国大陆）)', 'Tingting            ') // 系统是英文的，它后面没有括号
  for (const [locale, want, voices] of [['en-US', 'Samantha (英语（美国）)'], ['fr-FR', 'Thomas'], ['zh-CN', 'Tingting', english], ['zh-Hans', 'Tingting', english], ['zh-CN', 'Eddy (中文（中国大陆）)', VOICES.replace(/^Ting.*$/m, '')]]) {
    const one = fake({ voices })
    await speak('x', { locale, rate: 16000, run: one.run })
    assert.equal(one.calls[1][2], want)
  }
})

test('没有会说这种话的声音、合成不了：说清楚，临时的也删掉', async () => {
  await assert.rejects(speak('x', { locale: 'ko-KR', rate: 16000, run: fake().run }), /ko-KR/)
  const { calls, run } = fake({ broken: true })
  await assert.rejects(speak('x', { locale: 'zh-CN', rate: 16000, run }), /坏了/)
  await assert.rejects(access(dirname(calls[1][4])), { code: 'ENOENT' })
})

test('说中文的说中文那句，别的都说英文那句；没有会说中文的声音，也说英文那句', async () => {
  const lines = { zh: '打开日历', en: 'Open Calendar' }
  for (const [locale, voices, want] of [['zh-CN', VOICES, ['zh-CN', '打开日历']], ['ja-JP', VOICES, ['en-US', 'Open Calendar']], ['zh-CN', VOICES.replace(/^.*zh_CN.*$/gm, ''), ['en-US', 'Open Calendar']]]) {
    const { calls, run } = fake({ voices })
    const { locale: said } = await speakEither(lines, { locale, rate: 16000, run })
    assert.deepEqual([said, calls.at(-2).at(-1)], want)
  }
  await assert.rejects(speakEither(lines, { locale: 'zh-CN', rate: 16000, run: fake({ voices: '' }).run }), /en-US/)
  await assert.rejects(speakEither(lines, { locale: 'zh-CN', rate: 16000, signal: AbortSignal.abort(new Error('不试了')), run: fake({ broken: true }).run }), /不试了/)
})
