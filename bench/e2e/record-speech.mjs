#!/usr/bin/env node
/**
 * 录一遍真实的转写时序：把一组话用系统的语音合成读出来（say -o，不经过扬声器），按实时速度发给真的语音模型，
 * 把它发回来的转写、轮次、判断连同时刻存成文件。语音前台的测试（host/voice/front-clause.test.mjs、front-ear.test.mjs）按原来的节奏回放，
 * 不用再连、再花钱。
 *
 *   node bench/e2e/record-speech.mjs                    # 录 SPEECHES（synth.mjs）里还没录过的
 *   node bench/e2e/record-speech.mjs seven fix          # 只（重）录这几条。考题的（unseen.mjs）点了名才录，存在 speech-exam/
 *   node bench/e2e/record-speech.mjs --text "点下一页。" --name next
 *   node bench/e2e/record-speech.mjs --ear              # 把同样的声音喂给本机听写，时序补进已有的录音（不连网、不花钱）
 *
 * 一条连接里挨着录，中间隔 4 秒静音，连接最多开两条。真连接要花钱（MOSS 语音约 ¥0.25/分钟）。
 * 存下来的 bench/e2e/speech/<名字>.json：
 *   { name, say, speechMs, lastMs, events: [[t, type, payload], …] }   t 是从第一个有声音的 20 毫秒算起的毫秒数，speechMs 是话说完的时刻，
 *   lastMs 是最后一句有多长（有几句的才用得上）
 *   只留用户这边的事件：user_speech、user_text、user_turn，以及 delegate（它自己把事情交过来的时刻）。
 *   --ear 补上 heard: [[t, { n, text, final, silenceMs }], …]：音频进程（文件当麦克风）里的本机听写给出的，t 的算法一样。
 */
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createVoiceSession } from '../../host/voice/index.mjs'
import { SPEECHES, msOf, silence, synth, wavOf } from './synth.mjs'
import { UNSEEN } from './unseen.mjs'

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const DIR = join(REPO, 'bench/e2e/speech')
/** 考题的录音，规矩见 bench/README.md。 */
const EXAM_DIR = join(REPO, 'bench/e2e/speech-exam')

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    profile: { type: 'string', default: 'moss-live' }, voice: { type: 'string', default: 'Tingting' }, rate: { type: 'string', default: '190' },
    text: { type: 'string' }, name: { type: 'string' },
    ear: { type: 'boolean', default: false }, 'end-ms': { type: 'string', default: '200' }, audio: { type: 'string' },
  },
})

/** 这条录音存在哪儿。既不是练习的、又没和练习的放在一起的，就是考题的。 */
const fileOf = (name) => {
  const file = join(DIR, `${name}.json`)
  return args.text || Object.hasOwn(SPEECHES, name) || existsSync(file) ? file : join(EXAM_DIR, `${name}.json`)
}

if (args.ear) { await recordEar(); process.exit(0) }

const todo = args.text
  ? { [args.name || 'custom']: { say: [args.text] } }
  : Object.fromEntries(positionals.length
    ? Object.entries({ ...SPEECHES, ...UNSEEN }).filter(([name]) => positionals.includes(name))
    : Object.entries(SPEECHES).filter(([name]) => !existsSync(fileOf(name))))
if (Object.keys(todo).length === 0) { console.log('没有要录的'); process.exit(0) }

await mkdir(DIR, { recursive: true })
// 先都合成好，连上之后不等
const items = []
for (const [name, spec] of Object.entries(todo)) {
  const pcm = await synth(spec, args)
  items.push({ name, say: spec.say, pcm, speechMs: msOf(pcm), lastMs: pcm.lastMs })
}

/** 本机听写的时序：每条录音各起一个音频进程，几条同时听。声音从文件来，不碰麦克风，不出声。 */
async function recordEar() {
  const { AudioPort } = await import('../../host/voice/audio-port.mjs')
  const bin = resolve(args.audio || join(REPO, 'audio/.build/release/hammock-audio'))
  if (!existsSync(bin)) { console.error(`找不到音频进程：${bin}（先运行 scripts/build-audio.sh）`); process.exit(2) }
  const names = positionals.length ? positionals : (await readdir(DIR)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  const tmp = await mkdtemp(join(tmpdir(), 'hammock-ear-'))
  // 从仓库里启动会触发系统的文件夹授权询问，拷出去再跑
  const own = join(tmp, 'hammock-audio')
  await copyFile(bin, own); await chmod(own, 0o755)
  const LEAD = 700
  const queue = [...names]
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const name = queue.shift()
      const file = fileOf(name)
      const rec = JSON.parse(await readFile(file, 'utf8'))
      const pcm = await synth({ say: rec.say, gapMs: SPEECHES[name]?.gapMs }, args)
      if (Math.abs(msOf(pcm) - rec.speechMs) > 40) { console.error(`${name}：合成出来的声音和录音时不一样长（${msOf(pcm)} 对 ${rec.speechMs}），跳过`); continue }
      const wav = join(tmp, `${name}.wav`)
      await writeFile(wav, wavOf(Buffer.concat([silence(LEAD), pcm, silence(2500)])))
      const audio = new AudioPort({ helperPath: own, args: ['--input-file', wav, '--device-rate', '24000', '--simulate-aec'], env: { ...process.env, HAMMOCK_AUDIO_INHERIT_IDENTITY: '1' } })
      const heard = []
      let origin = null, state = null
      audio.on('frame', ({ seq }) => { origin ??= Date.now() - (seq + 1) * 20 + LEAD })
      audio.on('heard', (e) => heard.push([Date.now() - (origin ?? Date.now()), { n: e.n, text: e.text, final: e.final, silenceMs: e.silenceMs }]))
      audio.on('ear', (e) => { state = e })
      await audio.start({ inputRate: 16000, outputRate: 24000, frameMs: 20, ear: { locale: 'zh-CN', endMs: Number(args['end-ms']) } })
      await new Promise((r) => setTimeout(r, LEAD + rec.speechMs + 2000))
      await audio.dispose()
      if (state?.state !== 'ok') { console.error(`${name}：本机听写没开好：${state?.detail ?? '没有回音'}`); continue }
      await writeFile(file, `${JSON.stringify({ ...rec, heard }, null, 1)}\n`)
      const finals = heard.filter(([, e]) => e.final)
      console.log(`${name}：${finals.map(([t, e]) => `${t}（停了 ${e.silenceMs}）「${e.text}」`).join(' ')}　话长 ${rec.speechMs}`)
    }
  }))
  await rm(tmp, { recursive: true, force: true })
}

async function recordLane(lane) {
  if (!lane.length) return
  // 交事情、停、结束三个函数由连接器自己声明，和主机里一样；它交过来的一律只应一声，什么都不真的做
  const session = await createVoiceSession(args.profile, {
    instructions: '你是电脑助手的语音前台。用户交代要在电脑上做的事时，用 computer_task 交出去，自己最多说一个字“好”。不要复述。',
  })
  let sink = null
  for (const type of ['user_speech', 'user_text', 'user_turn', 'delegate']) {
    session.on(type, (e) => {
      sink?.(type, e)
      if (type === 'delegate') session.resolve(e.id, { status: 'accepted', text: '已经在做了' })
    })
  }
  const t0 = Date.now()
  let sentFrames = 0
  let playing = null
  const timer = setInterval(() => {
    while (sentFrames * 40 < Date.now() - t0) {
      let frame = Buffer.alloc(1280)
      if (playing) {
        const at = playing.sent * 1280
        if (playing.sent === 0) playing.startedAt = Date.now()
        if (at < playing.pcm.length) { playing.pcm.subarray(at, at + 1280).copy(frame) ; playing.sent++ }
      }
      session.appendAudio(frame)
      sentFrames++
    }
  }, 20)
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  await sleep(1500)
  for (const item of lane) {
    const events = []
    playing = { pcm: item.pcm, sent: 0, startedAt: null }
    sink = (type, e) => { if (playing.startedAt != null) events.push([Date.now() - playing.startedAt, type, strip(type, e)]) }
    while (playing.startedAt == null || Date.now() < playing.startedAt + item.speechMs) await sleep(20)
    // 等它的定稿和判断；它自己把事情交过来要 2 到 6 秒
    const until = Date.now() + 7000
    while (Date.now() < until) {
      await sleep(50)
      if (events.some(([t, type]) => type === 'delegate' && t > item.speechMs) && events.some(([t, type, p]) => type === 'user_turn' && t > item.speechMs - 500)) break
    }
    sink = null
    await writeFile(fileOf(item.name), `${JSON.stringify({ name: item.name, say: item.say, voice: args.voice, profile: args.profile, speechMs: item.speechMs, lastMs: item.lastMs, events }, null, 1)}\n`)
    const finals = events.filter(([, type, p]) => type === 'user_text' && p.final)
    console.log(`${item.name}：话长 ${item.speechMs}，更新 ${events.filter(([, t, p]) => t === 'user_text' && !p.final).length} 次，定稿 ${finals.map(([t, , p]) => `${t - item.speechMs > 0 ? '+' : ''}${t - item.speechMs}“${p.text}”`).join(' / ') || '没有'}，` +
      `轮次 ${events.filter(([, t]) => t === 'user_turn').map(([t, , p]) => `${t - item.speechMs}:${p.addressed}`).join(' ') || '没有'}，它来交 ${events.filter(([, t]) => t === 'delegate').map(([t, , p]) => `+${t - item.speechMs}“${p.request}”`).join(' / ') || '没有'}`)
    playing = null
    await sleep(2500)
  }
  clearInterval(timer)
  await session.close('done')
}
function strip(type, e) {
  if (type === 'user_speech') return { phase: e.phase }
  if (type === 'user_text') return { text: e.text, final: e.final === true, ...(e.turnId ? { turnId: e.turnId } : {}) }
  if (type === 'user_turn') return { text: e.text, addressed: e.addressed, ...(e.turnId ? { turnId: e.turnId } : {}) }
  return { request: e.request, mode: e.mode, ...(e.turnId ? { turnId: e.turnId } : {}) }
}

const lanes = [items.filter((_, i) => i % 2 === 0), items.filter((_, i) => i % 2 === 1)]
await Promise.all(lanes.map(recordLane))
process.exit(0)
