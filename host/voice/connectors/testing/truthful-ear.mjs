/**
 * 照实听的一场：每一帧声音里写着它是第几个字，后端收到哪几个字就回哪几个字，多送了、少送了、次序乱了都看得出来。时间是假的。
 * 本机听写也照真的演：开口 0.04 秒报 speaking，字慢 0.4 秒，停满 0.2 秒报停下，再过 20 毫秒定稿（audio/README.md）。
 */
import { createFakeClock } from '../../testing/fake-session.mjs'
import { VoiceEmitter, voiceError } from '../base.mjs'

const FRAME_MS = 20
const CHAR_FRAMES = 10
export const plain = (text) => text.replace(/[\s\p{P}]+/gu, '')

/**
 * @param {Function} Session
 * @param {string[][]} sentences   一句一个数组，里面是停顿隔开的几段，标点是本机断的
 * @param {Object} o               另外的都交给会话
 * @param {Object} o.profile
 * @param {number|null|Function} [o.liveMs]     提交之后多久定稿；null 是一直没有下文；可以是 (第几次) => 数、null 或者 { status }（连不上）。不写就没有实时
 * @param {number|null|Function} [o.uploadMs]   问了之后多久回来，写法一样，{ status } 是回了个错。不写就没有整段
 * @param {(char:string)=>string} [o.mishear]   本机听错成什么
 * @param {()=>number} [o.r]                    随机数：没定稿的字什么时候报。缺省一个都不报
 * @returns {Promise<{ got:{ text:string, via:string, ms:number, early:{ text:string, at:number }[] }[], asked:number[], sources:string[] }>}
 *   一句一条：ms 是嘴停了多久交出来，early 是没说完就交了的，at 从开场算；asked 是每次问了多少秒的声音
 */
export async function talk(Session, sentences, { profile, liveMs, uploadMs, openMs = 500, pauseMs = 420, restMs = 3000, mishear = (c) => c, r = () => 1, ...o }) {
  const clock = createFakeClock(1_000_000)
  const t0 = clock.now()
  const after = (ms, fn) => clock.setTimeout(fn, ms)
  const bytes = (FRAME_MS * profile.audio.inputRate * 2) / 1000
  const spoken = []
  const decode = (pcm) => {
    let text = ''
    for (let i = 0; i < pcm.length; i += bytes) { const k = pcm.readUInt16LE(i); if (k) text += spoken[k - 1] }
    return text
  }
  const turnOf = (how, i) => (typeof how === 'function' ? how(i) : how)
  const refused = (how) => voiceError('VOICE_CONNECT', `回了 ${how.status}`, how)

  let opened = 0
  let flushes = 0
  class Live extends VoiceEmitter {
    #turn = 0
    #text = ''
    #done = 0
    #before = Promise.resolve()
    setNames() {}
    async close() { this.shut = true; return { seconds: 1 } }
    send(pcm) {
      if (this.shut) throw new Error('关了还在送')
      const more = decode(pcm)
      this.#text += more
      const [turn, text] = [this.#turn, this.#text]
      if (more && r() < 0.5) after(100 + 800 * r(), () => { if (turn === this.#done) this.emit('words', { turn: String(turn), text, final: false }) })
    }
    flush() {
      const [turn, text, how] = [this.#turn++, this.#text, turnOf(liveMs, flushes++)]
      this.#text = ''
      const answered = how === null ? new Promise(() => {}) : new Promise((ok) => after(how, ok))
      this.#before = Promise.all([this.#before, answered]).then(() => {
        this.#done = turn + 1
        if (text) this.emit('words', { turn: String(turn), text: `${text}，`, final: true })
      })
      return this.#before
    }
  }
  const asked = []
  const session = new Session({
    profile, credentials: { apiKey: 'k', baseUrl: 'http://127.0.0.1' }, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, ...o,
    open: liveMs === undefined ? null : () => new Promise((ok, no) => {
      const how = turnOf(liveMs, opened++)
      after(openMs, () => (how?.status ? no(refused(how)) : ok(new Live())))
    }),
    ask: uploadMs === undefined ? null : ({ pcm, signal }) => new Promise((ok, no) => {
      const how = turnOf(uploadMs, asked.length)
      const seconds = ((pcm.length / bytes) * FRAME_MS) / 1000
      const text = decode(pcm)
      asked.push(seconds)
      signal.addEventListener('abort', () => no(signal.reason))
      if (how?.status) after(50, () => no(refused(how)))
      else if (how !== null) after(how, () => ok({ text: text && `${text}。`, seconds }))
    }),
  })
  const [turns, sources, stops] = [new Map(), [], []]
  const turnAt = (id) => turns.get(id) ?? turns.set(id, { early: [] }).get(id)
  session.on('user_text', ({ turnId, text, stable, final }) => {
    const t = turnAt(turnId)
    if (final) Object.assign(t, { text, at: clock.now() - t0 })
    else if (stable && text.slice(0, stable) !== t.early.at(-1)?.text) t.early.push({ text: text.slice(0, stable), at: clock.now() - t0 })
  })
  session.on('ear', ({ turnId, via }) => { turnAt(turnId).via = via })
  session.on('source', ({ source, why }) => sources.push(why ?? source))

  const pass = async (frames, mark = 0) => {
    for (let i = 0; i < frames; i++) {
      const pcm = Buffer.alloc(bytes)
      if (i === 5) pcm.writeUInt16LE(mark, 0)
      session.appendAudio(pcm)
      await clock.advance(FRAME_MS)
    }
  }
  let n = 0
  for (const phrases of sentences) {
    for (const [i, phrase] of phrases.entries()) {
      const chars = [...plain(phrase)]
      const local = chars.map(mishear).join('')
      const mine = n
      after(40, () => session.speaking(true))
      for (let c = 1; c <= chars.length; c++) {
        await pass(CHAR_FRAMES, spoken.push(chars[c - 1]))
        after(400, () => { if (n === mine) session.heard({ n, text: local.slice(0, c), final: false }) })
      }
      if (i === phrases.length - 1) stops.push(clock.now() - t0)
      await pass(200 / FRAME_MS)
      session.speaking(false)
      await pass(1)
      session.heard({ n: n++, text: local + phrase.slice(chars.length), final: true })
      await pass(((i === phrases.length - 1 ? restMs : pauseMs) - 220) / FRAME_MS)
    }
  }
  await clock.advance(9000)
  await session.close()
  return { got: [...turns.values()].map(({ at, ...t }, i) => ({ ...t, ms: at - stops[i] })), asked, sources }
}
