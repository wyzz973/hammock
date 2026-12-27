/** 攒够这么久送一包。 */
const PACK_MS = 100

/** 往实时的连接上送声音：小帧合成大包；只能照说话的速度收的，攒着的慢慢送；配置还没被接受的时候先攒着。 */
export class Sender {
  #queue = []
  #o
  #held
  #timer = null
  /** 照 pace，下一包最早什么时候能送。 */
  #free = -Infinity
  #over = false

  /**
   * @param {Object} o
   * @param {(pcm:Buffer)=>void} o.write
   * @param {number} o.rate        采样率，PCM16 单声道
   * @param {number} [o.pace]      最多比说话快几倍
   * @param {boolean} [o.held]     先攒着，release() 之后才送
   */
  constructor({ write, rate, pace = Infinity, held = false, now = Date.now, setTimeout: setT = globalThis.setTimeout, clearTimeout: clearT = globalThis.clearTimeout }) {
    const perMs = (rate * 2) / 1000
    this.#o = { write, perMs, chunk: PACK_MS * perMs, pace, now, setT, clearT }
    this.#held = held
  }

  push(pcm) { this.#queue.push(pcm); this.#run() }

  /** 前面的声音都送出去之后做：提交、换名字。不满一包的尾巴先送掉。 */
  after(fn) { this.#queue.push(fn); this.#run() }

  release() { this.#held = false; this.#run() }

  stop() {
    this.#over = true
    this.#o.clearT(this.#timer)
    this.#queue = []
  }

  #run() {
    const { write, perMs, chunk, pace, now, setT } = this.#o
    while (!this.#over && !this.#held && this.#timer === null && this.#queue.length) {
      let [n, bytes] = [0, 0]
      while (n < this.#queue.length && typeof this.#queue[n] !== 'function' && bytes < chunk) bytes += this.#queue[n++].length
      if (n === 0) { this.#queue.shift()(); continue }
      if (bytes < chunk && n === this.#queue.length) return // 不满一包，后面也没有等着它的事
      const wait = this.#free - now()
      if (wait > 0) { this.#timer = setT(() => { this.#timer = null; this.#run() }, wait); return }
      write(Buffer.concat(this.#queue.splice(0, n)))
      this.#free = Math.max(this.#free, now()) + bytes / perMs / pace
    }
  }
}
