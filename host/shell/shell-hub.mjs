/**
 * 外壳和会话之间的路由：屏幕上只有一个外壳（一个胶囊），背后只有一个会话。
 *
 *   - 外壳发来的都交给会话。会话第一次用到才建（主机一起来就先建好，见 prepare）：没建成的话，下一次召唤、下一句话再建一遍；
 *     正在建的时候来的都等着，建好了按来的次序交。
 *   - hello 里是外壳自己的窗口编号，看屏幕时不看它们：会话还没建好时先记着，建好了交给它。
 *   - 退出不经过会话，会话没建好、建不成的时候也退得了。藏起来、叫回来和会话无关。
 *
 * 外壳端口可以是原生外壳端口本身，也可以是包着它的语音前台（host/voice/front.mjs 的 VoiceFront）：
 * 语音前台以外壳的名义发来召唤、意图和停止，形态和外壳发的一样；对话自己的消息（voice）它自己消化，不会到这里。
 */
export class ShellHub {
  #port
  #open
  #onQuit
  #log
  #session = null
  #opening = null
  #hello = null

  /**
   * @param {Object} deps
   * @param {{ send(msg:Object):boolean|void, start?():unknown, onMessage?:Function }} deps.port   原生外壳端口（或包着它的语音前台）
   * @param {()=>Promise<Object>} deps.openSession   把会话建好（host/screen/session.mjs）
   * @param {()=>void} [deps.onQuit]   用户在胶囊的菜单里点了退出
   * @param {(line:string)=>void} [deps.log]
   */
  constructor({ port, openSession, onQuit = () => {}, log = () => {} }) {
    this.#port = port
    this.#open = openSession
    this.#onQuit = onQuit
    this.#log = log
    port.onMessage = (msg) => { void this.#onMessage(msg) }
  }

  start() {
    this.#port.start?.()
    return this
  }

  /** 还没人开口就把会话建好、连接连好：第一句话不用等这些。不看屏幕。 */
  async prepare() {
    try { (await this.#ready())?.prepare() } catch (err) { this.#log(`提前准备没做成：${err?.message ?? err}`) }
  }

  /** 建好的会话，没建过就建。没建成是 null，下次再建一遍。 */
  #ready() {
    return this.#opening ??= this.#open().then((session) => {
      this.#session = session
      if (this.#hello) session.handle(this.#hello)
      return session
    }).catch((err) => {
      this.#opening = null
      this.#log(`会话没建成：${err?.message ?? err}`)
      return null
    })
  }

  /** 会话要说给外壳的。 */
  send(msg) {
    try { this.#port.send(msg) } catch (err) { this.#log(`发给外壳失败：${err?.message ?? err}`) }
  }

  /** 关掉外壳进程（host 退出时）。 */
  async stop() {
    await this.#port.stop?.()
  }

  async #onMessage(msg) {
    if (msg.type === 'hello') {
      this.#hello = msg
      this.#session?.handle(msg)
      return
    }
    if (msg.type === 'quit') {
      await null // 紧挨着的前一条是“停”：让会话先停手
      return this.#onQuit()
    }
    if (msg.type === 'capsule') return
    const session = await (msg.type === 'summon' || msg.type === 'intent' ? this.#ready() : this.#opening)
    if (!session) {
      this.#log(`外壳发来 ${msg.type}，但会话还没建，忽略`)
      return
    }
    session.handle(msg)
  }
}
