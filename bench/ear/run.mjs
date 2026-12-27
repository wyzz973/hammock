/**
 * 考耳朵：bench/ear 的几段录音当麦克风放给它听，看它把什么字、在什么时候交给会话。声音从文件进，不开麦克风，不出声，不碰桌面。
 *
 *   node bench/ear/run.mjs --ear moss-ear --tape a --out /tmp/a.json     考一段，每句的结果存下来
 *   node bench/ear/run.mjs --show /tmp/a.json /tmp/b.json                几份合成一张表；加 --wrong 把错的一条条列出来
 *
 *   --ear    听写档案的编号，自带的（host/voice/profiles/）、用户自己接的（m_ 开头）都行，平时怎么用就怎么考。缺省 moss-ear
 *            后面加 /upload   只走它备用的那条路：整句录完再送去转写。只写 upload 就是 moss-ear/upload
 *            on-device        只有本机听写，不花钱
 *   --tape   a、b 各 21 句，noise 14 句垫了底噪，words 33 条一两个字的口令；可以写几段，用逗号隔开。缺省全部
 *   --line   只考这几句，写编号（lines.mjs）；--voice 只考这几种声音（sound.mjs）。都用逗号隔开
 *   --price  一小时多少钱。平时用档案里的（_evidence.perHour），那里没写的要自己给；自己机器上跑的写 0
 *   --max    估出来要花的钱超过这么多就不跑，缺省 1.5，币种跟着档案。moss-ear 四段全跑约 ¥1.6，upload 约 ¥0.1
 *
 * 几段可以分几个进程同时跑，MOSS 一个账号最多同时 3 条连接。密钥照平时的办法找（host/models/providers.mjs）。要先
 * swift build -c release --package-path audio。
 */
import { chmod, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { AudioPort, DEFAULT_AUDIO_PATH } from '../../host/voice/audio-port.mjs'
import { connect as connectCloud } from '../../host/voice/connectors/cloud-ear.mjs'
import { connect as connectLocal } from '../../host/voice/connectors/on-device.mjs'
import { loadVoiceProfile, loadVoiceProfileRaw, resolveVoiceCredentials } from '../../host/voice/index.mjs'
import { msOf, wavOf } from '../e2e/synth.mjs'
import { LINES, SCREEN, WORDS } from './lines.mjs'
import { hasName, summarize, wordErrors } from './score.mjs'
import { TAPES, tapeOf } from './sound.mjs'

const GAP_MS = 1700

const bare = (text) => String(text ?? '').replace(/[\s\p{P}\p{S}]+/gu, '')
const byId = new Map([...LINES, ...WORDS].map((l) => [l.id, l]))

/** 要考的那一个：档案，走哪条路，一小时多少钱 { unit, live?, standby?, upload? }。 */
async function earOf(name, given) {
  const [id, way] = (name === 'upload' ? 'moss-ear/upload' : name).split('/')
  const profile = await loadVoiceProfile(id)
  const { live, upload } = profile.session
  if (profile.capabilities.speaks !== false || ![undefined, 'upload'].includes(way) || (way && !(live && upload))) throw new Error(`没有这个：${name}`)
  if (id === 'on-device') return { profile, price: { unit: '¥' } }
  const written = /^m_/.test(id) ? null : (await loadVoiceProfileRaw(id))._evidence?.perHour
  const price = given === undefined ? written : { unit: written?.unit ?? '¥', live: Number(given), upload: Number(given) }
  if (!price) throw new Error(`${name} 的档案里没写一小时多少钱，要用 --price 给`)
  return { profile, price, way: way ?? (live ? 'live' : 'only') }
}

/** 几句话挨得近，录音里的安静也差不多都送了，每句还要补 0.6 秒；整段转写的只送话。只有整段的，每停一下就从头问一遍，算两遍。 */
function estimate({ price, way }, { pcm, items }) {
  if (!way) return 0
  const spoken = items.reduce((sum, i) => sum + i.toMs - i.fromMs, 0) / 1000
  const seconds = way === 'live' ? msOf(pcm) / 1000 + 0.6 * items.length : (spoken + 0.4 * items.length) * (way === 'only' ? 2 : 1)
  return (seconds * (way === 'live' ? price.live : price.upload)) / 3600
}

async function open({ profile, way }) {
  if (!way) return connectLocal({ profile })
  // 一小时能连的时间给成负的，它就只走整段转写
  return connectCloud({ profile, credentials: await resolveVoiceCredentials(profile), language: 'zh-CN', timing: way === 'upload' ? { liveMsPerHour: -1 } : {} })
}

/** 放一段录音，回每句话的结果。时刻都是录音里的：开口、说完最后一个字算 0。 */
async function hear(ear, tape, pick) {
  const { pcm, items } = await tapeOf(tape, { gapMs: GAP_MS, pick })
  const dir = await mkdtemp(join(tmpdir(), 'hammock-ear-'))
  const [wav, helper] = [join(dir, 'tape.wav'), join(dir, 'hammock-audio')]
  await writeFile(wav, wavOf(pcm))
  // 换个地方跑：和装着的应用用同一个文件，系统会把它算到应用头上
  await copyFile(process.env.HAMMOCK_AUDIO_PATH || DEFAULT_AUDIO_PATH, helper)
  await chmod(helper, 0o755)
  const audio = new AudioPort({ helperPath: helper, args: ['--input-file', wav], env: { ...process.env, HAMMOCK_AUDIO_INHERIT_IDENTITY: '1' }, onLog: (line) => { if (process.env.HAMMOCK_EAR_LOG) console.error(line) } })
  const session = await open(ear)
  session.hint(SCREEN)

  let [frames, lastAt] = [0, performance.now()]
  const now = () => frames * 20 + performance.now() - lastAt
  const turns = new Map() // 哪一句话 → { texts:[{ at, text, stable, final }], ear, endAt }
  const turnOf = (id) => { if (!turns.has(id)) turns.set(id, { at: now(), texts: [], ear: null, endAt: null }); return turns.get(id) }
  const [spent, sources, errors] = [{ live: 0, standby: 0, upload: 0 }, [], []]
  session.on('user_text', (p) => turnOf(p.turnId).texts.push({ at: now(), text: p.text, stable: p.final ? p.text.length : p.stable ?? 0 }))
  session.on('user_turn', (p) => { turnOf(p.turnId).endAt = now(); turnOf(p.turnId).said = p.text })
  session.on('ear', (p) => { turnOf(p.turnId).ear = p })
  session.on('usage', (u) => { if (u.via === 'upload') spent.upload += u.seconds; else { spent.live += u.seconds; spent.standby += u.standby ?? 0 } })
  session.on('source', (p) => sources.push(p.why ?? p.source))
  session.on('error', (p) => errors.push(`${p.code} ${p.message}`))
  audio.on('frame', ({ pcm: heard }) => { frames++; lastAt = performance.now(); session.appendAudio(heard) })
  audio.on('speaking', (p) => session.speaking(p.speaking === true))
  audio.on('heard', (p) => session.heard(p))
  try {
    const status = await audio.start({ ...ear.profile.audio, frameMs: 20, output: false, ear: { locale: 'zh-CN', endMs: 200, speaking: true } })
    if (status.mic !== 'ok') throw new Error(`音频进程没开起来：${status.detail ?? status.mic}`)
    const total = msOf(pcm) + 1500
    while (now() < total) await new Promise((r) => setTimeout(r, 100))
    await audio.stop()
    await session.close()
    await new Promise((r) => setTimeout(r, 1500)) // 用了多少，关掉之后才报
  } finally {
    audio.dispose?.()
    await rm(dir, { recursive: true, force: true })
  }

  const rows = items.map(({ line, voice, rate, noise, fromMs, toMs }) => ({ tape, id: line.id, voice, rate, ...(noise ? { noise } : {}), fromMs, toMs, turns: [] }))
  for (const t of turns.values()) (rows.findLast((r) => r.fromMs < t.at) ?? rows[0]).turns.push(t)
  return { rows: rows.map((r) => settle(r)), spent, sources, errors }
}

/** 一句话的几轮（多半就一轮）合起来。 */
function settle({ turns, fromMs, toMs, ...row }) {
  const join = (key) => (turns.some((t) => t.ear?.[key] !== undefined) ? turns.map((t) => t.ear?.[key] ?? '').join('') : undefined)
  const last = turns.findLast((t) => t.said)
  const text = turns.map((t) => t.said ?? '').join('')
  const texts = turns.flatMap((t) => t.texts)
  const since = (at, from) => (at === undefined || at === null ? null : Math.round(at - from))
  return {
    ...row, text, local: join('local'), live: join('live'), upload: join('upload'), via: turns.map((t) => t.ear?.via ?? (t.said ? 'local' : null)).filter(Boolean).join('+') || null,
    showMs: since(texts.find((e) => e.text)?.at, fromMs),                     // 开口 → 屏幕上有字
    giveMs: since(texts.find((e) => e.stable > 0)?.at, fromMs),               // 开口 → 有字交给会话
    // 说完 → 整句的字都交给会话了；说完 → 会话知道他说完了
    sureMs: last ? since(last.texts.find((e) => e.stable > 0 && bare(e.text.slice(0, e.stable)) === bare(last.said))?.at, toMs) : null,
    turnMs: since(last?.endAt, toMs),
    steps: texts.map((e) => `${since(e.at, fromMs)} ${e.text.slice(0, e.stable)}|${e.text.slice(e.stable)}`), // 开口后多久，| 前面的是交给会话的
  }
}

// ───────────────────────── 表 ─────────────────────────

const pc = (v) => (v === null ? '—' : (v * 100).toFixed(1))
const at = (list, p) => { const s = list.filter((v) => v !== null).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : '—' }

const GROUPS = [
  ['句子，全部', (r) => r.tape !== 'words'],
  ['句子，自然的声音', (r) => r.tape !== 'words' && natural(r)],
  ['句子，机器音', (r) => r.tape !== 'words' && !natural(r)],
  ['其中垫了底噪的', (r) => r.tape === 'noise'],
  ['一两个字，全部', (r) => r.tape === 'words'],
  ['一两个字，自然的声音', (r) => r.tape === 'words' && natural(r)],
]
/** Reed、Flo 是老式合成的机器音，真人不这么说话：分开看。 */
const natural = (r) => r.voice === 'tingting' || r.voice === 'meijia'

/** name 是那一家叫什么。 */
function show(rows, name, { wrong = false } = {}) {
  const lines = ['| | 谁听的 | 字 % | 读音 % | 名字 % | 短口令整句 % | 整句 % | 条数 |', '|---|---|---|---|---|---|---|---|']
  for (const [title, pick] of GROUPS) {
    const group = rows.filter(pick)
    if (!group.length) continue
    for (const [label, key] of [['本机听写', 'local'], [`${name} 实时`, 'live'], [`${name} 整段`, 'upload'], ['交给会话的', 'text']]) {
      const some = group.filter((r) => r[key] !== undefined)
      if (!some.length) continue
      const s = summarize(some.map((r) => ({ line: byId.get(r.id), text: r[key] })))
      lines.push(`| ${title} | ${label} | ${pc(s.words)} | ${pc(s.sound)} | ${pc(s.names)} | ${pc(s.short)} | ${pc(s.whole)} | ${some.length} |`)
    }
  }
  lines.push('', '| 毫秒（中位 / 九成 / 最慢） | 开口 → 有字 | 开口 → 有字交给会话 | 说完 → 整句的字都交了 | 说完 → 会话知道说完了 |', '|---|---|---|---|---|')
  for (const [title, pick] of GROUPS) {
    const group = rows.filter(pick)
    if (group.length) lines.push(`| ${title} | ${['showMs', 'giveMs', 'sureMs', 'turnMs'].map((k) => [0.5, 0.9, 1].map((p) => at(group.map((r) => r[k]), p)).join(' / ')).join(' | ')} |`)
  }
  const via = {}
  for (const r of rows) via[r.via ?? '没听到'] = (via[r.via ?? '没听到'] ?? 0) + 1
  lines.push('', `用的谁的：${Object.entries(via).map(([k, n]) => `${k} ${n}`).join('，')}`)
  if (wrong) {
    for (const r of rows) {
      const line = byId.get(r.id)
      const e = wordErrors(line.say, r.text)
      const lost = (line.names ?? []).filter((n) => !hasName(r.text, n))
      if (e.wrong || lost.length) lines.push(`${r.tape} ${r.id} ${r.voice}-${r.rate} 错 ${e.wrong}/${e.of}：${line.say} → ${r.text || '（没有）'}｜${r.via}｜本机 ${r.local ?? '—'}｜实时 ${r.live ?? '—'}｜整段 ${r.upload ?? '—'}`)
    }
  }
  return lines.join('\n')
}

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { ear: { type: 'string', default: 'moss-ear' }, tape: { type: 'string', default: Object.keys(TAPES).join(',') }, line: { type: 'string' }, voice: { type: 'string' }, price: { type: 'string' }, max: { type: 'string', default: '1.5' }, out: { type: 'string' }, show: { type: 'boolean' }, wrong: { type: 'boolean' } },
})
if (o.show) {
  const saved = await Promise.all(positionals.map(async (f) => JSON.parse(await readFile(f, 'utf8'))))
  console.log(show(saved.flatMap((s) => s.rows), [...new Set(saved.map((s) => s.name ?? 'MOSS'))].join('、'), o))
} else {
  const tapes = o.tape.split(',')
  const strange = tapes.filter((t) => !TAPES[t])
  if (strange.length) throw new Error(`没有这个：${strange.join('、')}`)
  const ear = await earOf(o.ear, o.price)
  const { unit, live = 0, standby = 0, upload = 0 } = ear.price
  const has = (list, v) => !list || list.split(',').includes(v)
  const pick = (c) => has(o.line, c.line.id) && has(o.voice, c.voice)
  const guess = (await Promise.all(tapes.map(async (t) => estimate(ear, await tapeOf(t, { gapMs: GAP_MS, pick }))))).reduce((a, b) => a + b, 0)
  console.error(`${o.ear}，${tapes.join('、')}：估计 ${unit}${guess.toFixed(2)}`)
  if (guess > Number(o.max)) throw new Error(`超过 --max ${o.max}，没跑`)
  const got = { ear: o.ear, name: ear.profile.session.name, tapes, rows: [], spent: { live: 0, standby: 0, upload: 0 }, sources: [], errors: [] }
  for (const tape of tapes) {
    const one = await hear(ear, tape, pick)
    got.rows.push(...one.rows)
    for (const k of Object.keys(got.spent)) got.spent[k] += one.spent[k]
    got.sources.push(...one.sources)
    got.errors.push(...one.errors)
    if (o.out) await writeFile(o.out, JSON.stringify(got, null, 1))
  }
  console.log(show(got.rows, got.name, o))
  const cost = (got.spent.live * live + got.spent.standby * standby + got.spent.upload * upload) / 3600
  if (ear.way) console.log(`花了 ${unit}${cost.toFixed(2)}：实时 ${got.spent.live.toFixed(0)} 秒，待机 ${got.spent.standby.toFixed(0)} 秒，整段 ${got.spent.upload.toFixed(0)} 秒${got.sources.length ? `；换过耳朵：${got.sources.join('、')}` : ''}${got.errors.length ? `；出错：${got.errors.join('；')}` : ''}`)
  process.exit(0) // 听写进程收尾要几秒，不等
}
