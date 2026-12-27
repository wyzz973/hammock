/**
 * 测量用的话和它们的声音：系统的语音合成写进文件（say -o，不经过扬声器），转成 16 kHz 单声道 PCM16。
 * record-speech.mjs（录语音模型的转写时序、录本机听写的时序）和 bench/ear/（听得准不准）共用，保证说的是同一段声音。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** 要录的话。say 有几句的，句与句之间按 gapMs 隔开（同一件事里接着说）。 */
export const SPEECHES = {
  seven: { say: ['把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，再把冯洋的金额改成一百二十八点五，最后点导出。'] },
  fix: { say: ['把状态筛选切到待审批，勾选赵桂英。不对，应该是勾选郭明，然后点批量通过。'] },
  hold: { say: ['勾选赵桂英和郭明，点批量通过，等等，先别点通过。'] },
  stop: { say: ['把状态筛选切到待审批，勾选赵桂英和郭明，停。'] },
  one: { say: ['把冯洋的金额改成九十九。'] },
  next: { say: ['点下一页。'] },
  scroll: { say: ['往下滚一点。'] },
  filter: { say: ['把状态筛选切到待审批。'] },
  follow: { say: ['把状态筛选切到待审批。', '再把赵桂英勾上。', '不对，是郭明。'], gapMs: 2600 },
  ask: { say: ['现在筛选的是什么状态？'] },
  chat: { say: ['今天外面好像要下雨了，晚上吃什么呢？'] },
  aside: { say: ['小王，你把那份文件发我一下，谢谢啊。'] },
  slow: { say: ['嗯，那个，先把状态筛选切到待审批，然后呢，把赵桂英，还有郭明，都勾上，再点一下批量通过。'] },
  // 要先比较再动手的；停嘴不停手；停手之后再继续
  top: { say: ['把待审批里面金额最大的两个勾上，然后点导出。'] },
  quiet: { say: ['把状态筛选切到待审批，勾选赵桂英，先别说了，再勾选郭明，然后点批量通过。'] },
  resume: { say: ['把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过，停一下。', '继续。'], gapMs: 3200 },
  hands: { say: ['勾选赵桂英和郭明，点批量通过，先别动。', '好，接着做吧。'], gapMs: 3200 },
  // 邮件（bench/e2e/apps/mail.mjs）：要用的输入框点开之后才有；发送要确认；改口加“先不要发送”
  forward: { say: ['打开王五那封 Q4 评审材料，转发给张三，抄送李四，正文写麻烦看一下第三页，然后发送。'] },
  tidy: { say: ['把设计组那封归档，再把人事部那封标成未读。'] },
  reply: { say: ['回复陈晨那封，就说周四下午可以，不对，说周五上午可以，先不要发送。'] },
}

function pcmOf(wav) {
  let off = 12
  while (off + 8 <= wav.length) {
    const id = wav.toString('ascii', off, off + 4); const size = wav.readUInt32LE(off + 4)
    if (id === 'data') return wav.subarray(off + 8, off + 8 + Math.min(size, wav.length - off - 8))
    off += 8 + size + (size % 2)
  }
  throw new Error('不是 WAV')
}

export function wavOf(pcm, rate = 16000) {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

const FRAME = 640 // 20 毫秒
const loud = (pcm, at) => { let sum = 0; for (let i = at; i < at + FRAME; i += 2) { const v = pcm.readInt16LE(i); sum += v * v } return Math.sqrt(sum / (FRAME / 2)) > 250 }

/** 去掉首尾没有声音的部分：合成出来的文件尾巴上有一段静音，“话说完”要按最后一个有声音的 20 毫秒算。 */
export function trim(pcm) {
  let a = 0, b = pcm.length - (pcm.length % FRAME)
  while (a < b && !loud(pcm, a)) a += FRAME
  while (b > a && !loud(pcm, b - FRAME)) b -= FRAME
  return pcm.subarray(a, b)
}

export const silence = (ms) => Buffer.alloc(Math.round(ms) * 32)
export const msOf = (pcm) => Math.round(pcm.length / 32)

/** 把一条话（一句或几句）合成一段声音。返回的 Buffer 带 lastMs：最后一句有多长（只有一句时就是全长）。 */
export async function synth({ say, gapMs = 0 }, { voice = 'Tingting', rate = '190' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-say-'))
  try {
    const parts = []
    for (const [i, text] of say.entries()) {
      const aiff = join(dir, `s${i}.aiff`), wav = join(dir, `s${i}.wav`)
      await run('/usr/bin/say', ['-v', voice, '-r', String(rate), '-o', aiff, text])
      await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav])
      parts.push(trim(pcmOf(await readFile(wav))))
    }
    return Object.assign(Buffer.concat(parts.flatMap((p, i) => (i ? [silence(gapMs), p] : [p]))), { lastMs: msOf(parts.at(-1)) })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
