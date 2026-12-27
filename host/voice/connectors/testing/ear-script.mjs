/**
 * 随机的剧本：有人说话、停顿、接着说、云端听错、没听出来、连不上、断了、转写失败、静音……种子一样，剧本就一样；时间是假的，一个剧本约 0.1 秒。
 * 用来比两版编排器是不是一模一样（../cloud-ear/parity.test.mjs），也用来查只有一条路的守不守规矩（../cloud-ear/session.test.mjs）。
 */
import { createFakeClock } from '../../testing/fake-session.mjs'
import { voiceError } from '../base.mjs'
import { FakeLiveEar } from './fake-live-ear.mjs'

const LOCAL = ['停。', '退出。', '保存。', '打开。', '打开日历。', '把周目也那一行删掉，', '改成 128.5。', '把', '打开无边际，', '回复陈晨说', '会议纪要在哪？', '圣诞树删掉。', '帮我找一把', '打开 Visual Studio Code，然后新建一个文件。', '好', '', '继续。', '不要。', '把状态筛选切到待审批，']
const CLOUD = ['停。', '贵出。', '退出。', 'Before', '打开日历。', '把周牧野那一行删掉。', '改成 128.5。', '打开无边记，', '會議紀要在哪？', '把圣诞树删掉。', '谢谢大家。', '', '保存。', '把状态筛选切到待审批。', '不要。', '勾选周牧野']
const NAMES = [['周牧野', '无边记'], ['宝存', '访达'], ['陈晨', 'Visual Studio Code'], ['沈砚秋'], []]

export const FRAME_MS = 20
const failure = (status) => voiceError(status === 401 ? 'VOICE_AUTH' : 'VOICE_CONNECT', `回了 ${status}`, { status })

/** 有种子的随机数（mulberry32）。 */
export function random(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 说一声 flush 就定稿的那一类：提交了几次就定稿几段，先提交的先有下文。别的问法一概不该用。 */
export class FlushEar extends FakeLiveEar {
  #owed = []
  get listening() { throw new Error('有 flush 的，不该问它在不在听') }
  reach() { throw new Error('有 flush 的，不该 ping 它') }
  flush() {
    const { promise, resolve } = Promise.withResolvers()
    this.#owed.push(resolve)
    return promise
  }
  starts() {}
  /** 没提交过就没有定稿，回 false。 */
  settles(turn, text) {
    const done = this.#owed.shift()
    if (!done) return false
    if (text) this.emit('words', { turn, text, final: true })
    done()
    return true
  }
}

/** 一个剧本：建会话的几样条件，和一件一件的事。 */
export function scriptOf(seed) {
  const r = random(seed)
  const pick = (a) => a[Math.floor(r() * a.length)]
  const setup = {
    credentials: r() < 0.06 ? null : { apiKey: 'k', baseUrl: 'http://127.0.0.1' },
    timing: r() < 0.15 ? { liveMsPerHour: pick([-1, 4000, 12_000]) } : r() < 0.2 ? { ringMs: pick([400, 1600]), giveUpMs: 2000 } : {},
    openMs: pick([20, 300, 500, 900]), knows: r() < 0.3,
  }
  const kinds = [
    [20, () => ['say', pick(LOCAL), pick([300, 600, 1000, 2000, 4000])]], [14, () => ['pass', pick([20, 100, 240, 420, 600, 1300, 3000, 5200])]],
    [8, () => ['starts']], [10, () => ['hears', pick(CLOUD)]], [16, () => ['settles', pick(CLOUD)]], [3, () => ['idle']], [2, () => ['gone']],
    [10, () => ['answer', pick(CLOUD), Math.floor(r() * 3)]], [3, () => ['fail', pick([401, 402, 429, 500]), Math.floor(r() * 3)]], [2, () => ['refuse', pick([null, 401, 402, 500])]],
    [3, () => ['hint', pick(NAMES)]], [2, () => ['mute', r() < 0.5]], [3, () => ['sound', r() < 0.5]], [2, () => ['draft', pick(LOCAL).replace(/[。？，]$/, '')]], [1, () => ['skip']], [1, () => ['stuck', r() < 0.5]],
  ]
  const things = Array.from({ length: 6 + Math.floor(r() * 40) }, () => {
    let x = r() * 100
    return kinds.find(([share]) => (x -= share) < 0)[1]()
  })
  return { setup, things: [...things, ['pass', 12_000], ['close']] }
}

/**
 * 演一遍。lines 是发生的每一件事，一件一行：连、送出去的每一帧、名字、问、会话报的每个事件，前面带着时刻。
 * @param {Function} Session
 * @param {Object} o     另外交给会话的（early、longestS……）；live、upload 写 false 是没有这一条路；Live 是哪种假的实时
 */
export async function play(Session, { setup, things }, { profile, live: hasLive = true, upload: hasUpload = true, Live = FakeLiveEar, timing, ...o }) {
  const clock = createFakeClock(1_000_000)
  const t0 = clock.now()
  const [lines, events, lives, asks] = [[], [], [], []]
  const put = (...x) => lines.push(`${clock.now() - t0} ${x.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ')}`)
  let refuse = null

  const open = ({ signal }) => new Promise((resolve, reject) => {
    const live = new Live()
    const id = lives.push(live) - 1
    put('连', id)
    const { send, setNames, reach, flush, close } = live
    Object.assign(live, {
      shut: false,
      send: (pcm) => { put('送', id, pcm.readUInt16LE(0), pcm.length); live.late ||= live.shut; send.call(live, pcm) },
      setNames: (names) => { put('名字', id, names); setNames.call(live, names) },
      reach: () => { put('到了没有', id); return reach.call(live) },
      ...(flush && { flush: () => { put('提交', id); return flush.call(live) } }),
      close: () => { put('关', id); live.shut = true; return close.call(live) },
    })
    signal.addEventListener('abort', () => { put('不连了', id); live.shut = true; reject(voiceError('VOICE_CONNECT', '取消了', { aborted: true })) })
    const why = refuse
    clock.setTimeout(() => { if (why) { live.shut = true; reject(failure(why)) } else resolve(live) }, setup.openMs)
  })
  const ask = ({ pcm, names, signal }) => new Promise((resolve, reject) => {
    const one = { done: false, seconds: pcm.length / 32000 }
    const id = asks.push(one) - 1
    const end = (fn) => (v) => { one.done = true; fn(v) }
    Object.assign(one, { answer: end((text) => resolve({ text, seconds: one.seconds })), fail: end(reject) })
    signal.addEventListener('abort', () => { put('不问了', id); one.fail(signal.reason) })
    put('问', id, pcm.length, pcm.length ? pcm.readUInt16LE(0) : -1, names)
  })
  const session = new Session({
    profile, credentials: setup.credentials, timing: { ...setup.timing, ...timing }, knows: setup.knows ? (t) => /停|打开。?$/.test(t) : undefined,
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, ...o, open: hasLive ? open : null, ask: hasUpload ? ask : null,
  })
  for (const type of ['user_speech', 'user_text', 'user_turn', 'clipped', 'source', 'ear', 'usage', 'error', 'close']) {
    session.on(type, (p) => { put(type, p ?? null); events.push({ type, at: clock.now() - t0, ...p }) })
  }

  let frame = 0
  const pass = async (ms) => {
    for (let i = 0; i < ms; i += FRAME_MS) {
      const pcm = Buffer.alloc(FRAME_MS * 32)
      pcm.writeUInt16LE((++frame % 65000) + 1, 0) // 每一帧都认得出来；补的安静是 0
      session.appendAudio(pcm)
      await clock.advance(FRAME_MS)
    }
  }
  let n = 0
  let turn = 0
  let endOf = events.length
  const now = () => lives.at(-1)
  const waiting = (k) => { const w = asks.filter((x) => !x.done); return w[k % (w.length || 1)] }
  const acts = {
    async say(text, ms) {
      session.speaking(true)
      await pass(Math.min(600, ms))
      session.heard({ n, text: text.replace(/[。？，]$/, ''), final: false })
      await pass(Math.max(0, ms - 600) + 200)
      session.speaking(false)
      await pass(FRAME_MS)
      session.heard({ n: n++, text, final: true })
    },
    pass,
    starts: () => now()?.starts(),
    hears: (text) => now()?.hears(String(turn), text),
    settles: (text) => { if (now()?.settles(String(turn), text) !== false) turn++ },
    idle: () => now()?.emit('idle'),
    gone: () => now()?.emit('gone', voiceError('VOICE_CONNECT', '断开了')),
    answer: (text, k) => waiting(k)?.answer(text),
    fail: (status, k) => waiting(k)?.fail(failure(status)),
    refuse: (status) => { refuse = status },
    hint: (names) => session.hint(names),
    mute: (on) => session.setMuted(on),
    sound: (on) => session.speaking(on),
    draft: (text) => session.heard({ n, text, final: false }),
    skip: () => { n++ }, // 音频进程漏了一段
    stuck: (on) => { if (now()) now().stuck = on ? new Promise(() => {}) : null },
    close: () => { endOf = events.length; return session.close('done') },
  }
  for (const [what, ...args] of things) {
    await acts[what](...args)
    await clock.flush()
  }
  await clock.advance(1000)
  put('剩下的计时器', clock.pending())
  return { lines, events: events.slice(0, endOf), lives, asks, timers: clock.pending() }
}
