import { VoiceEmitter } from '../base.mjs'

/** 假的 MOSS 实时听写（../moss-ear/live.mjs 的 openLive 返回的那样），字由测试说了算，不连网。 */
export class FakeLiveEar extends VoiceEmitter {
  #open = 0
  /** 收到的每一帧的头两个字节；连接器补的安静是 0。 */
  frames = []
  /** 每次换的名字。 */
  names = []
  closed = false
  /** 测“声音还堵在路上”：给一个 Promise，它好了才算收到。 */
  stuck = null

  get listening() { return this.#open > 0 }
  send(pcm) { this.frames.push(pcm.readUInt16LE(0)) }
  setNames(names) { this.names.push(names) }
  reach() { return this.stuck ?? Promise.resolve() }
  async close() { this.closed = true; return { seconds: 3, standby: 1 } }

  /** 它听到有人说话了；听出来几个字；这一轮定稿。 */
  starts() { this.#open++ }
  hears(turn, text) { this.emit('words', { turn, text, final: false }) }
  settles(turn, text) { this.#open = Math.max(0, this.#open - 1); this.emit('words', { turn, text, final: true }) }
}
