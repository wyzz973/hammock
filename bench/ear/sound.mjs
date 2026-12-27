/**
 * 题目的声音：系统的语音合成写进文件（say -o，不经过扬声器），几条接成一段长录音，中间隔着安静，可以垫一层小的底噪。
 * 合成过的存在系统临时目录里，下次直接用。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { msOf, silence, synth } from '../e2e/synth.mjs'
import { LINES, WORDS } from './lines.mjs'

const CACHE = join(tmpdir(), 'hammock-ear-bench')

/** 普通话两女两男，一个带台湾口音；说得慢的和说得快的。 */
export const VOICES = { tingting: 'Tingting', meijia: 'Meijia', reed: 'Reed (中文（中国大陆）)', flo: 'Flo (中文（中国大陆）)' }
export const RATES = { normal: 185, fast: 250 }
/** 底噪比说话声轻多少分贝：开着空调的屋子。 */
export const NOISE_SNR_DB = 18

/** 底噪那一段抽这些句子，声音和干净的那两段错开。 */
const NOISY = ['s01', 's02', 's04', 's05', 's09', 's12', 'm01', 'm05', 'm07', 'n01', 'n03', 'n10', 'l05', 'r01']

/** 四段录音：a、b 干净的各一半，noise 垫了底噪，words 是一两个字的口令。每句轮着用一种声音和语速，不把所有组合都录一遍。 */
export const TAPES = {
  a: LINES.map((line, i) => ({ line, ...cast(i) })).filter((_, i) => i % 2 === 0),
  b: LINES.map((line, i) => ({ line, ...cast(i) })).filter((_, i) => i % 2 === 1),
  noise: NOISY.map((id, i) => ({ line: LINES.find((l) => l.id === id), ...cast(LINES.findIndex((l) => l.id === id) + 1 + 4 * (i % 2)), noise: true })),
  words: WORDS.flatMap((line, i) => (line.every ? Array.from({ length: 8 }, (_, k) => ({ line, ...cast(k) })) : [{ line, ...cast(i) }])),
}

function cast(i) {
  const voices = Object.keys(VOICES)
  return { voice: voices[i % voices.length], rate: Object.keys(RATES)[Math.floor(i / voices.length) % 2] }
}

/** 一段录音的声音和每句话的起止。pick：只要其中几条。 */
export async function tapeOf(name, { pick = () => true, ...opts } = {}) {
  const some = TAPES[name].filter(pick)
  const clips = []
  for (const c of some) clips.push(await clipOf(c.line, c.voice, c.rate))
  const { pcm, marks } = joinClips(clips, { ...opts, noise: name === 'noise' })
  return { pcm, items: some.map((c, i) => ({ ...c, ...marks[i], clip: clips[i] })) }
}

export const FRAME_MS = 20
const BYTES_PER_MS = 32 // 16 kHz、16 位、单声道

/** 一句话的声音，首尾没有声音的部分去掉，长度凑成整帧。 */
export async function clipOf(line, voice, rate) {
  const file = join(CACHE, `${line.id}-${voice}-${rate}-${hash(line.say)}.pcm`)
  try { return await readFile(file) } catch {}
  const pcm = Buffer.from(await synth({ say: [line.say] }, { voice: VOICES[voice], rate: RATES[rate] }))
  await mkdir(CACHE, { recursive: true })
  await writeFile(file, pcm)
  return pcm
}

/**
 * 几条声音接成一段。gapMs 是话和话之间的安静；noise 给了就整段垫底噪（安静的地方也有，和真的屋子一样）。
 * @returns {{ pcm:Buffer, marks:Array<{ fromMs:number, toMs:number }> }}   第一个、最后一个有声音的时刻
 */
export function joinClips(clips, { leadMs = 1500, gapMs = 2200, noise = false } = {}) {
  const parts = [silence(leadMs)]
  const marks = []
  let at = leadMs
  for (const pcm of clips) {
    marks.push({ fromMs: at, toMs: at + msOf(pcm) })
    parts.push(pcm, silence(gapMs))
    at += msOf(pcm) + gapMs
  }
  const pcm = Buffer.concat(parts)
  if (noise) addNoise(pcm, loudness(Buffer.concat(clips)) * 10 ** (-NOISE_SNR_DB / 20))
  return { pcm, marks }
}

/** 说话声有多响：有声音的那些帧的均方根。 */
function loudness(pcm) {
  let sum = 0
  let n = 0
  const frame = FRAME_MS * BYTES_PER_MS
  for (let i = 0; i + frame <= pcm.length; i += frame) {
    let s = 0
    for (let k = i; k < i + frame; k += 2) s += pcm.readInt16LE(k) ** 2
    if (s / (frame / 2) > 250 ** 2) { sum += s; n += frame / 2 }
  }
  return Math.sqrt(sum / Math.max(1, n))
}

/** 粉红噪声加一点嗡嗡声。随机数带种子，每次跑的都一样。 */
function addNoise(pcm, level) {
  const next = random(20261225)
  const b = [0, 0, 0]
  const samples = new Float64Array(pcm.length / 2)
  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    const w = next() * 2 - 1
    b[0] = 0.99765 * b[0] + w * 0.099046
    b[1] = 0.963 * b[1] + w * 0.2965164
    b[2] = 0.57 * b[2] + w * 1.0526913
    samples[i] = b[0] + b[1] + b[2] + w * 0.1848 + 0.4 * Math.sin(2 * Math.PI * 120 * i / 16000)
    sum += samples[i] ** 2
  }
  const gain = level / Math.sqrt(sum / samples.length)
  for (let i = 0; i < samples.length; i++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i * 2) + samples[i] * gain))), i * 2)
}

function random(seed) {
  let a = seed
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

function hash(text) {
  let h = 5381
  for (const c of text) h = (Math.imul(h, 33) ^ c.codePointAt(0)) >>> 0
  return h.toString(36)
}
