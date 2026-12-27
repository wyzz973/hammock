#!/usr/bin/env node
/**
 * 语音档案的命令行小工具。拿到密钥后的第一条验证命令：报错要让人一眼看出是密钥、网络、模型名还是协议的问题。
 *
 *   node host/voice/tools/cli.mjs list                     列出档案：协议族、厂商、是不是真全双工、有没有密钥（只说有没有）
 *   node host/voice/tools/cli.mjs probe <档案> [选项]      连上去，逐条打印收到的事件（音频只打印字节数）
 *
 * probe 的选项：
 *   --wav <文件>        按真实时间的节奏把它送进去（要求 PCM16 单声道，采样率等于档案的 audio.inputRate），
 *                       送完接着送静音，好让服务器判定这句话说完了
 *   --say <一句话>      连上以后调用一次 say（让它把这句话的意思说给你听）
 *   --out <文件>        把它的声音存成 WAV（档案的 audio.outputRate）
 *   --seconds <N>       一共听多少秒（缺省：有 --wav 时是音频长度加 8 秒，否则 10 秒）
 *   --url <ws://…>      直接连这个地址（指向假服务器；命令行自己的测试就用它）
 *   --instructions <…>  给模型的说明（缺省一段很短的测试说明）
 *   --raw               同时打印原始协议消息（音频换成字节数）
 *
 * 退出码：0 正常；2 档案或配置（含没配密钥）；3 密钥被拒；4 网络、地址、限流；5 协议对不上；1 其他。
 * 密钥从 ~/.config/hammock/secrets.env 或环境变量读，永远不打印。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createVoiceSession, listVoiceProfiles, listInvalidVoiceProfiles, loadVoiceProfile, describeVoiceCredentials } from '../index.mjs'
import { pcmMs, pcmBytes } from '../connectors/base.mjs'
import { parseWav, wavOf } from '../connectors/wav.mjs'

const DEFAULT_INSTRUCTIONS = '这是一次连接测试。请用一两句简短的中文回答；收到以“【后台·说给用户】”开头的消息时，把它的意思简短地说给用户听。'

export const EXIT = Object.freeze({ ok: 0, other: 1, config: 2, auth: 3, connect: 4, protocol: 5 })

export function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { out._.push(a); continue }
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) out[key] = true
    else { out[key] = next; i++ }
  }
  return out
}

// ───────────────────────── WAV ─────────────────────────

/** 检查输入的 WAV 是不是档案要的格式；不是时说清怎么转。 */
export function checkWavForProfile(wav, profile, file = '输入文件') {
  const want = profile.audio.inputRate
  const problems = []
  if (wav.format !== 1) problems.push(`编码是 ${wav.format === 3 ? '浮点' : `格式 ${wav.format}`}，要 PCM 整数`)
  if (wav.bitsPerSample !== 16) problems.push(`位深是 ${wav.bitsPerSample} 位，要 16 位`)
  if (wav.channels !== 1) problems.push(`是 ${wav.channels} 声道，要单声道`)
  if (wav.sampleRate !== want) problems.push(`采样率是 ${wav.sampleRate} Hz，这个档案要 ${want} Hz`)
  if (problems.length) {
    throw new Error(`${file} 的格式不对：${problems.join('；')}。可以这样转：ffmpeg -i ${file} -ar ${want} -ac 1 -c:a pcm_s16le 转好的.wav`)
  }
}

// ───────────────────────── 报错 ─────────────────────────

/** 把错误翻译成“是哪一类问题”加一句建议，以及退出码。 */
export function explainError(err) {
  const code = err?.code
  const msg = err?.message || String(err)
  if (code === 'VOICE_CONFIG') {
    if (err.reason === 'no_key') return { exit: EXIT.config, kind: '没配密钥', text: msg, hint: '把密钥写进 ~/.config/hammock/secrets.env（或设成环境变量），变量名见上面' }
    if (err.reason === 'model') return { exit: EXIT.config, kind: '模型名问题', text: msg, hint: '核对档案的 model 字段，以及这个模型在你的账号里有没有开通' }
    return { exit: EXIT.config, kind: '档案或配置问题', text: msg, hint: '看看 host/voice/profiles/ 里的档案，或者命令行参数' }
  }
  if (code === 'VOICE_AUTH') return { exit: EXIT.auth, kind: '密钥问题', text: msg, hint: '服务器拒绝了密钥：检查密钥有没有贴错、是不是这家的（国内站和国际站不通用）、有没有开通这个模型' }
  if (code === 'VOICE_CONNECT') {
    if (err.aborted) return { exit: EXIT.connect, kind: '已取消', text: msg, hint: '' }
    if (err.status === 404) return { exit: EXIT.connect, kind: '地址或模型名问题', text: msg, hint: '握手返回 404：地址不对，或者这个模型名没有实时接口；核对档案的 model 和 session.endpoint' }
    if (err.status === 429 || err.reason === 'rate') return { exit: EXIT.connect, kind: '限流或额度问题', text: msg, hint: '等一会儿再试，或者到控制台看额度' }
    if (err.status) return { exit: EXIT.connect, kind: '服务器拒绝连接', text: msg, hint: '看上面的 HTTP 状态码和服务器说明' }
    return { exit: EXIT.connect, kind: '网络问题', text: msg, hint: '检查网络、proxy 设置和地址（在国内连境外的接口可能要配 proxy）' }
  }
  if (code === 'VOICE_PROTOCOL') return { exit: EXIT.protocol, kind: '协议问题', text: msg, hint: '连上了，但服务器的回应和连接器预期的不一样：多半是厂商改了接口，或档案的 session.quirks 不对；加 --raw 看原始消息' }
  return { exit: EXIT.other, kind: '其他错误', text: msg, hint: '' }
}

// ───────────────────────── list ─────────────────────────

export async function runList({ out = console.log, env = process.env } = {}) {
  const profiles = await listVoiceProfiles({ onWarning: () => {} })
  const rows = []
  for (const p of profiles) {
    const cred = await describeVoiceCredentials(p, { env })
    rows.push([
      p.id,
      p.connector,
      p.vendor,
      p.capabilities.fullDuplex ? '是' : '否',
      cred.needed === false ? '不用' : cred.hasKey ? '有' : '没有',
      p.tier,
    ])
  }
  const head = ['档案', '协议族', '厂商', '真全双工', '密钥', '级别']
  const width = (s) => [...String(s)].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)
  const widths = head.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i]))))
  const fmt = (r) => r.map((c, i) => String(c) + ' '.repeat(widths[i] - width(c))).join('  ').trimEnd()
  out(fmt(head))
  for (const r of rows) out(fmt(r))
  const invalid = await listInvalidVoiceProfiles()
  for (const x of invalid) out(`（跳过了 ${x.file}：${x.message}）`)
  return EXIT.ok
}

// ───────────────────────── probe ─────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))

export async function runProbe(id, opts = {}, { out = console.log, err = console.error, env = process.env } = {}) {
  if (!id) {
    err('用法：node host/voice/tools/cli.mjs probe <档案> [--wav 输入.wav] [--say "一句话"] [--out 回答.wav] [--seconds N] [--url ws://…]')
    return EXIT.config
  }
  let profile
  let wav = null
  try {
    profile = await loadVoiceProfile(id, { onWarning: () => {} })
    if (opts.wav) {
      wav = parseWav(await readFile(opts.wav))
      checkWavForProfile(wav, profile, opts.wav)
    }
  } catch (e) {
    const x = e.code ? explainError(e) : { exit: EXIT.config, kind: '输入文件问题', text: e.message, hint: '' }
    err(`✖ ${x.kind}：${x.text}`)
    if (x.hint) err(`  ${x.hint}`)
    return x.exit
  }
  if (profile.capabilities.speaks === false) {
    const alone = (await describeVoiceCredentials(profile, { env })).needed === false
    err(`✖ 没有什么可连：${profile.id} ${alone ? '不连任何服务，听写在音频进程里' : '等本机听写听出了字才连，要和音频进程一起跑'}。拿一段 WAV 当麦克风怎么试，见 audio/README.md 的“文件设备”`)
    return EXIT.config
  }
  const seconds = Number(opts.seconds) > 0 ? Number(opts.seconds) : wav ? pcmMs(wav.data.length, wav.sampleRate) / 1000 + 8 : 10
  const t0 = performance.now()
  const stamp = () => `[${((performance.now() - t0) / 1000).toFixed(3).padStart(7)}s]`
  const print = (type, text) => out(`${stamp()} ${type.padEnd(13)} ${text}`)

  out(`档案 ${profile.id}：${profile.label}（${profile.connector} / ${profile.vendor} / ${profile.model}）`)
  out(`音频：上行 ${profile.audio.inputRate} Hz，下行 ${profile.audio.outputRate} Hz；${profile.capabilities.fullDuplex ? '真全双工' : '回合制'}；听 ${seconds} 秒`)
  let session
  try {
    session = await createVoiceSession(profile.id, {
      instructions: typeof opts.instructions === 'string' ? opts.instructions : DEFAULT_INSTRUCTIONS,
      url: typeof opts.url === 'string' ? opts.url : undefined,
      env,
      debug: opts.raw ? (dir, msg) => out(`${stamp()} ${dir === 'out' ? '→' : '←'} ${JSON.stringify(msg).slice(0, 400)}`) : undefined,
    })
  } catch (e) {
    const x = explainError(e)
    err(`✖ ${x.kind}：${x.text}`)
    if (x.hint) err(`  ${x.hint}`)
    return x.exit
  }
  out(`${stamp()} 已连上，会话配置被接受`)

  const agentPcm = []
  const stats = { events: 0, audioOutBytes: 0, audioInBytes: 0, firstAudioMs: null, delegates: 0, errors: 0 }
  let finished = false
  let fatal = null
  let resolveDone
  const done = new Promise((r) => { resolveDone = r })
  const show = (payload) => JSON.stringify(payload, (k, v) => (k === 'pcm' ? undefined : v))
  for (const type of ['user_speech', 'user_text', 'user_turn', 'agent_speech', 'agent_text', 'interrupted', 'stop', 'usage']) {
    session.on(type, (p) => { stats.events++; print(type, show(p)) })
  }
  session.on('agent_audio', ({ pcm, itemId }) => {
    stats.events++
    stats.audioOutBytes += pcm.length
    if (stats.firstAudioMs === null) stats.firstAudioMs = Math.round(performance.now() - t0)
    agentPcm.push(pcm)
    print('agent_audio', `${itemId ?? ''} ${pcm.length} 字节（${pcmMs(pcm.length, profile.audio.outputRate)} 毫秒）`)
  })
  session.on('delegate', (p) => {
    stats.events++
    stats.delegates++
    print('delegate', `${show(p)}  （命令行自动回了 accepted）`)
    session.resolve(p.id, { status: 'accepted' })
  })
  session.on('end', (p) => { stats.events++; print('end', show(p)); resolveDone() })
  session.on('error', (p) => {
    stats.events++
    stats.errors++
    print('error', show(p))
    if (p.fatal) fatal = p
  })
  session.on('close', (p) => {
    stats.events++
    print('close', show(p))
    finished = true
    resolveDone()
  })

  // 上行：有 --wav 就按真实时间送；没有就告诉连接器“麦克风关着”（要求显式静音的厂商据此发静音事件）
  const rate = profile.audio.inputRate
  const frame = pcmBytes(20, rate)
  const pump = (async () => {
    if (!wav) { session.setMuted(true); return }
    const silence = Buffer.alloc(frame)
    const start = performance.now()
    let i = 0
    while (!finished && performance.now() - t0 < seconds * 1000) {
      const off = i * frame
      const chunk = off < wav.data.length ? wav.data.subarray(off, Math.min(wav.data.length, off + frame)) : silence
      session.appendAudio(chunk.length === frame ? chunk : Buffer.concat([chunk, Buffer.alloc(frame - chunk.length)]))
      stats.audioInBytes += frame
      i++
      await sleep(start + i * 20 - performance.now())
    }
  })()

  if (typeof opts.say === 'string' && opts.say.trim()) {
    print('say', JSON.stringify(opts.say))
    session.say({ text: opts.say })
  }

  const timer = setTimeout(resolveDone, seconds * 1000)
  await done
  clearTimeout(timer)
  finished = true
  await pump
  await session.close('probe done')

  if (opts.out) {
    const pcm = Buffer.concat(agentPcm)
    await writeFile(opts.out, wavOf(pcm, profile.audio.outputRate))
    out(`它的声音存到了 ${opts.out}（${pcmMs(pcm.length, profile.audio.outputRate)} 毫秒）`)
  }
  out(`汇总：事件 ${stats.events} 条；送出音频 ${pcmMs(stats.audioInBytes, rate)} 毫秒；收到音频 ${pcmMs(stats.audioOutBytes, profile.audio.outputRate)} 毫秒`
    + `${stats.firstAudioMs !== null ? `，第一段声音在 ${(stats.firstAudioMs / 1000).toFixed(2)} 秒` : '，没有收到声音'}；委托 ${stats.delegates} 次；错误 ${stats.errors} 条`)
  if (fatal) {
    const x = explainError({ code: fatal.code, message: fatal.message, reason: fatal.reason })
    err(`✖ ${x.kind}：${x.text}`)
    if (x.hint) err(`  ${x.hint}`)
    return x.exit
  }
  return EXIT.ok
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const [cmd, id] = args._
  if (cmd === 'list') return runList()
  if (cmd === 'probe') return runProbe(id, args)
  console.error('用法：\n  node host/voice/tools/cli.mjs list\n  node host/voice/tools/cli.mjs probe <档案> [--wav 输入.wav] [--say "一句话"] [--out 回答.wav] [--seconds N] [--url ws://…] [--raw]')
  return EXIT.config
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then((code) => { process.exitCode = code }, (e) => { console.error(e); process.exitCode = EXIT.other })
}
