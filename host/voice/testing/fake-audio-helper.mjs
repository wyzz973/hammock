#!/usr/bin/env node
/**
 * 按音频进程的协议说话的假进程（测 host/voice/audio-port.mjs 用；不碰麦克风和扬声器）。
 *
 * 启动后先发 hello。收到 start 之后报 status，然后按 frameMs 发麦克风帧、每 33 毫秒发一次音量；静音、暂时不听时不发帧。
 * 每一帧的每个采样都等于帧号（seq & 0x7fff），测试据此核对。
 * 播放按真实时间推进（FAKE_AUDIO_SPEED 倍速）：一句话收到 end 并且放完，发 played（done 为 true）；
 * clear 立刻回 played（done 为 false），毫秒数是这一句已经放出的时间；没有在放的句子时 stream 是空字符串。
 * start 带了 ear 就回一条 ear；FAKE_AUDIO_HEARD 给了的话，接着按时间发那些 heard（静音、暂时不听、停止之后不发）。
 * 暂时不听放开时缺省当作没人在说话，马上接着发帧；FAKE_AUDIO_CLIPPED 给了就当作用户说了一半。
 *
 * 环境变量：
 *   FAKE_AUDIO_STATUS         status 的内容（JSON），缺省 {"mic":"ok","aec":true,"route":"speaker"}
 *   FAKE_AUDIO_STATUS_DELAY   收到 start 之后多少毫秒报 status，缺省 10
 *   FAKE_AUDIO_NO_STATUS=1    收到 start 不回答（测超时）
 *   FAKE_AUDIO_ASK=<毫秒>     先发 permission asking，过这么久再报 status（测放宽的超时）
 *   FAKE_AUDIO_SPEED          播放的倍速，缺省 1
 *   FAKE_AUDIO_SILENT_CLEAR=1 不回答 clear（测超时）
 *   FAKE_AUDIO_CLEAR_DELAYS   逗号分隔，第 k 次 clear 过这么多毫秒再回答（缺的按 0）；回答按收到的顺序发，后面的不会抢在前面
 *   FAKE_AUDIO_CRASH_ON_START=1  收到 start 就以退出码 4 退出
 *   FAKE_AUDIO_EAR            ear 的内容（JSON），缺省 {"state":"ok"}
 *   FAKE_AUDIO_HEARD          JSON 数组，每项是一条 heard 加上 at：start 之后多少毫秒发。每次 start 都从头来一遍
 *   FAKE_AUDIO_HEARD_ANYWAY=1 静音、停止之后照样发 heard（测端口自己拦不拦）
 *   FAKE_AUDIO_CLIPPED=<毫秒>  暂时不听放开时发 clipped，过这么久（用户停了一下）才接着发帧；音量照发。静音会撤掉这段等待
 *   FAKE_AUDIO_ZEROS=<毫秒>    start 之后过这么久发 silent（麦克风收到的一直全是 0），停止之后也照发（测端口自己拦不拦）；帧照常发
 *   FAKE_AUDIO_LOG=<路径>     把收到的每条消息记进去（pcm 换成字节数，不记声音）
 * 收到 stream 为 "crash" 的 play 时以退出码 3 退出（模拟崩溃）；标准输入关掉就正常退出。
 */
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const env = process.env
const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const log = env.FAKE_AUDIO_LOG
const speed = Number(env.FAKE_AUDIO_SPEED || 1)

let session = null      // { inputRate, outputRate, frameMs, ear? }
let muted = false
let gated = false
let resumeAt = 0        // 说了一半，等停顿等到什么时候
let seq = 0
let frameTimer = null
let levelTimer = null
let playTimer = null
let heardTimers = []
let clearCount = 0
let lastReply = Promise.resolve()
const streams = []      // { id, samples, played, ended }
const finished = new Set()

out({ type: 'hello', pid: process.pid, version: 'fake', identity: 'inherited' })
process.stderr.write('fake audio helper ready\n')

function startSession(params) {
  session = params
  resumeAt = 0
  seq = 0
  clearInterval(frameTimer)
  clearInterval(levelTimer)
  clearInterval(playTimer)
  const frameSamples = (params.inputRate * params.frameMs) / 1000
  frameTimer = setInterval(() => {
    if (muted || gated || Date.now() < resumeAt) return
    const pcm = Buffer.alloc(frameSamples * 2)
    for (let i = 0; i < frameSamples; i++) pcm.writeInt16LE(seq & 0x7fff, i * 2)
    out({ type: 'audio', seq, pcm: pcm.toString('base64') })
    seq++
  }, params.frameMs)
  levelTimer = setInterval(() => {
    out({ type: 'level', input: muted ? 0 : 0.5, output: streams.some((s) => s.samples > s.played) ? 0.6 : 0 })
  }, 33)
  let last = Date.now()
  playTimer = setInterval(() => {
    const now = Date.now()
    let budget = ((now - last) / 1000) * params.outputRate * speed
    last = now
    while (streams.length && budget > 0) {
      const s = streams[0]
      const take = Math.min(budget, s.samples - s.played)
      s.played += take
      budget -= take
      if (s.played >= s.samples) {
        if (!s.ended) break
        streams.shift()
        finished.add(s.id)
        out({ type: 'played', stream: s.id, ms: Math.round((s.samples / params.outputRate) * 1000), done: true })
      }
    }
  }, 10)
  heardTimers.forEach(clearTimeout)
  heardTimers = []
  if (params.ear) {
    out({ type: 'ear', ...JSON.parse(env.FAKE_AUDIO_EAR || '{"state":"ok"}') })
    heardTimers = JSON.parse(env.FAKE_AUDIO_HEARD || '[]').map(({ at, ...m }) => setTimeout(() => {
      if ((session && !muted && !gated) || env.FAKE_AUDIO_HEARD_ANYWAY === '1') out({ type: 'heard', ...m })
    }, at))
  }
  if (env.FAKE_AUDIO_ZEROS) setTimeout(() => out({ type: 'silent' }), Number(env.FAKE_AUDIO_ZEROS))
  const status = JSON.parse(env.FAKE_AUDIO_STATUS || '{"mic":"ok","aec":true,"route":"speaker"}')
  if (env.FAKE_AUDIO_NO_STATUS === '1') return
  if (env.FAKE_AUDIO_ASK) {
    out({ type: 'permission', mic: 'asking' })
    setTimeout(() => out({ type: 'status', ...status }), Number(env.FAKE_AUDIO_ASK))
    return
  }
  setTimeout(() => out({ type: 'status', ...status }), Number(env.FAKE_AUDIO_STATUS_DELAY ?? 10))
}

function stopSession() {
  session = null
  muted = false
  gated = false
  clearInterval(frameTimer)
  clearInterval(levelTimer)
  clearInterval(playTimer)
  streams.length = 0
}

function streamFor(id) {
  let s = streams.find((x) => x.id === id)
  if (!s && !finished.has(id)) {
    for (const other of streams) other.ended = true
    s = { id, samples: 0, played: 0, ended: false }
    streams.push(s)
  }
  return s
}

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { out({ type: 'error', code: 'bad_message', message: '不是 JSON' }); return }
  if (log) {
    const logged = msg.type === 'play' ? { ...msg, pcm: Buffer.from(msg.pcm, 'base64').length } : msg
    appendFileSync(log, JSON.stringify(logged) + '\n')
  }
  switch (msg.type) {
    case 'start':
      if (env.FAKE_AUDIO_CRASH_ON_START === '1') process.exit(4)
      startSession({ inputRate: msg.inputRate, outputRate: msg.outputRate, frameMs: msg.frameMs ?? 20, ear: msg.ear })
      break
    case 'stop':
      stopSession()
      break
    case 'play': {
      if (msg.stream === 'crash') process.exit(3)
      if (!session) break
      const s = streamFor(msg.stream)
      if (s && !s.ended) s.samples += Buffer.from(msg.pcm, 'base64').length / 2
      break
    }
    case 'end': {
      const s = streams.find((x) => x.id === msg.stream)
      if (s) s.ended = true
      break
    }
    case 'clear': {
      if (env.FAKE_AUDIO_SILENT_CLEAR === '1') break
      const target = msg.stream ? streams.find((x) => x.id === msg.stream) : streams[0]
      const rate = session?.outputRate ?? 24000
      const reply = target
        ? { type: 'played', stream: target.id, ms: Math.round((target.played / rate) * 1000), done: false }
        : { type: 'played', stream: '', ms: 0, done: false }
      if (target) {
        if (msg.stream) streams.splice(streams.indexOf(target), 1)
        else streams.length = 0
        finished.add(target.id)
      }
      const wait = Number((env.FAKE_AUDIO_CLEAR_DELAYS || '').split(',')[clearCount++] || 0)
      const own = new Promise((r) => setTimeout(r, wait))
      lastReply = Promise.all([lastReply, own]).then(() => out(reply))
      break
    }
    case 'mute':
      muted = msg.muted === true
      resumeAt = 0
      break
    case 'gate': {
      const opened = session && gated && !muted && msg.gated !== true
      gated = msg.gated === true
      if (opened && env.FAKE_AUDIO_CLIPPED) {
        resumeAt = Date.now() + Number(env.FAKE_AUDIO_CLIPPED)
        out({ type: 'clipped' })
      }
      break
    }
    default:
      out({ type: 'error', code: 'bad_message', message: `不认识的 type：${msg.type}` })
  }
})
rl.on('close', () => process.exit(0))
