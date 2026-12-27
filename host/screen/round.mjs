/**
 * 问模型一次。模型一边写，这边一边收着；做的人按自己的快慢来取。
 *
 * 他又开口了：没做的不做了（drop），正在做的那一条做完。他还没说完时问的，收不回来的先压着；等到他说完、
 * 话还是那句话，压着的接着做（finish），不用重新问一次。
 */
export class Round {
  #queue = []
  #wake = Promise.withResolvers()
  #over = false
  #error = null
  #ctl = new AbortController()
  #cut = false
  #outer
  #onOuter

  /**
   * @param {Object} o
   * @param {AbortSignal} o.signal   这件事整个停了
   * @param {boolean} o.final        问的时候他已经说完了
   * @param {string} [o.key]         问的是哪句话（去掉标点），finish 时对一下
   */
  constructor({ signal, final, key = '' }) {
    this.final = final
    this.key = key
    this.#outer = signal
    this.#onOuter = () => { this.#cut = true; this.#ctl.abort(signal.reason); this.#nudge() }
    if (signal.aborted) this.#onOuter()
    else signal.addEventListener('abort', this.#onOuter, { once: true })
  }

  /** 这一次问话的中止信号：没写完的不要了、正在等的不等了。已经按下去的键鼠不看它。 */
  get signal() { return this.#ctl.signal }
  /** 因为他又开口，或者整件事停了，后面的都不做了。 */
  get dropped() { return this.#cut }
  /**
   * @param {AsyncIterable<Object>} stream
   * @param {(item:Object)=>void} [onItem]   刚收到、还没轮到做的时候叫一声：能提前准备的先准备起来
   */
  read(stream, onItem = null) {
    void (async () => {
      try {
        for await (const item of stream) { this.#queue.push(item); this.#nudge(); if (!this.dropped) onItem?.(item) }
      } catch (err) { this.#error = err } finally { this.#over = true; this.#nudge() }
    })()
    return this
  }

  /** 下一样东西；写完了、不要了是 null。模型那边出的错在这儿抛。 */
  async next() {
    for (;;) {
      if (this.dropped) return null
      if (this.#queue.length) return this.#queue.shift()
      if (this.#over) { if (this.#error) throw this.#error; return null }
      await this.#wake.promise
    }
  }

  /** 等他说完。@returns {Promise<boolean>} false：话变了或者停了，压着的不做了 */
  async untilFinal() {
    while (!this.final && !this.dropped) await this.#wake.promise
    return this.final && !this.dropped
  }

  /** 他说完了，还是那句话。 */
  finish() { this.final = true; this.#nudge() }

  drop() { this.#cut = true; this.#ctl.abort(new Error('他又开口了')); this.#nudge() }

  /** 收尾：做完了，或者看一眼再问，后面写的都不要了。 */
  close() {
    this.#outer.removeEventListener('abort', this.#onOuter)
    if (!this.#ctl.signal.aborted) this.#ctl.abort(new Error('这一轮完了'))
  }

  #nudge() { const w = this.#wake; this.#wake = Promise.withResolvers(); w.resolve() }
}
