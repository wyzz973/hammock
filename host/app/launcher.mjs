import { normalizeShellMessage } from '../shell/shell-port.mjs'

/**
 * 主机和启动器（菜单栏上的那个应用）之间说什么（docs/dev/product-contract.md 第 6 节）。怎么送是 app/host/bridge.mjs 的事。
 *
 *   启动器 → 主机
 *     { type: 'capsule', hidden }                          菜单里点了显示、隐藏胶囊；又打开了一次应用，也是显示。原样转给外壳
 *     { type: 'voice', action: 'mute'|'unmute'|'start' }   菜单里点了静音、取消静音、开始聆听
 *     { type: 'prefs', hotkey?, reduceMotion? }            设置窗口改了外壳管的那两样，原样转给外壳。没提到的不动，null 是恢复缺省
 *     { type: 'say', text }                                引导最后一屏替他说一句，最长 200 字：当成他在胶囊里打的，确认卡照出。
 *                                                          手上有事、胶囊还没起来就不接。日志里只写收到过，不写说了什么
 *   主机 → 启动器
 *     { type: 'voice', available, state, muted, reason?, code? }
 *         code：对话为什么断的（contract 里 voice 消息的 error.code）；reason 是 'disabled'：用户自己选了不听，不是故障
 *     { type: 'done' }                                     做完了一件事；只是问、答完了的也报（由 ./main.mjs 报）
 *     { type: 'open', page? }                              用户在卡片上、胶囊的菜单里点了要开设置窗口。没写 page 是上次看的那一页
 *     { type: 'capsule', hidden, listening? }              胶囊藏起来了、出来了。listening 是藏之前在不在听：'live'|'muted'|'off'。主机意外没了，
 *                                                          启动器用 HAMMOCK_CAPSULE_HIDDEN 把它交给重起的那一份，胶囊接着藏，叫回来接着听
 *     { type: 'quit' }                                     用户在胶囊的菜单里点了退出，照启动器正常的退出走（由 ./main.mjs 报）
 *     { type: 'activity', busy }                           手上有没有事，变了才报；没报过就是没有（由 ./main.mjs 报）
 *
 * @typedef {Object} Launcher
 * @property {(event:Object)=>void} report
 * @property {((msg:Object)=>void)|null} onMessage   由主机装上；装上之前来的话没有人接，丢掉
 */

const ACTIONS = ['mute', 'unmute', 'start']
const SAY_CHARS = 200
/** 会话在这几种状态里就是手上有事，和报给启动器的 activity 一样算。 */
const WORKING = ['planning', 'acting', 'listening']

const MODIFIERS = ['ctrl', 'option', 'shift', 'cmd']
const KEY = /^(?:[a-z0-9]|space|return|tab|escape|delete|left|right|up|down|f[1-9]|f1[0-2])$/
/** 快捷键，写法和外壳存的一样（"ctrl+shift+space"）：几个修饰键加一个键。只有 shift 的不行，平常打字会误触发。 */
function isHotkey(text) {
  if (typeof text !== 'string') return false
  const held = text.split('+'), key = held.pop()
  return KEY.test(key) && held.some((k) => k !== 'shift') && held.every((k, i) => MODIFIERS.includes(k) && held.indexOf(k) === i)
}
const PREFS = { hotkey: (v) => v === null || isHotkey(v), reduceMotion: (v) => v === null || v === true }

/** 对话为什么断的 → 设置的哪一页改得好。带上它，卡片上的“重试”就换成“打开设置”。没列的，去了设置也没用。 */
const FIXED_IN = {
  no_key: 'voice', bad_key: 'voice', no_access: 'voice', no_model: 'voice', no_money: 'voice', region: 'voice', ear_missing: 'voice', ear_unsupported: 'voice',
  offline: 'model', certificate: 'model', // 走系统的代理、信任系统里的证书，那两个开关在“模型”页上
}
function pointToSettings(msg) {
  const open = msg.type === 'voice' ? FIXED_IN[msg.error?.code] : null
  return open ? { ...msg, error: { ...msg.error, open } } : msg
}

const LISTENING = ['live', 'muted', 'off']
/** 启动器重起主机时带来的：胶囊藏着，藏之前在不在听。没藏着是 null。 */
export const hiddenFrom = (value) => (LISTENING.includes(value) ? value : null)

/**
 * 接在外壳端口外面，用起来还是一个外壳端口：发给外壳的顺便看一眼；菜单里的动作当作外壳发来的，和点胶囊上的麦克风走同一条路。
 * @param {import('../shell/native-shell.mjs').NativeShellPort} port
 * @param {Launcher} launcher
 * @param {Object} [o]
 * @param {boolean} [o.deaf]              用户自己选了不听
 * @param {'live'|'muted'|'off'|null} [o.hidden]   起来时胶囊藏着：藏之前在不在听
 * @param {number} [o.voiceDeadlineMs]    外壳起来之后这么久还没有对话的消息，就当对话没接上
 */
export function connectLauncher(port, launcher, { deaf = false, hidden = null, voiceDeadlineMs = 10_000 } = {}) {
  let toHost = null
  let voice = null
  let greeted = false // 胶囊起来了：它的第一句话是 hello
  let busyUntil = 0 // 手上有事，到什么时候为止

  /** 只报启动器用得着的几项；没变就不报。用户说的话不经过这里。 */
  function tell({ available, state, muted, reason, error }) {
    const next = { type: 'voice', available: Boolean(available), state, muted: Boolean(muted), ...(reason ? { reason } : {}), ...(error?.code ? { code: error.code } : {}) }
    if (JSON.stringify(next) === JSON.stringify(voice)) return
    voice = next
    launcher.report(next)
  }

  /** 外壳藏起来了、出来了。语音前台随后就把麦克风关掉，藏之前在不在听要在这时记下；藏着又藏一次的，还是头一次的。 */
  function capsule(msg) {
    hidden = !msg.hidden ? null : hidden ?? (!['live', 'connecting'].includes(voice?.state) ? 'off' : voice.muted ? 'muted' : 'live')
    launcher.report({ type: 'capsule', hidden: msg.hidden, ...(hidden ? { listening: hidden } : {}) })
  }

  /** 要听了、要做事了：先叫胶囊出来。 */
  const reveal = () => { if (hidden) port.send({ type: 'capsule', hidden: false }) }

  /** 写得不对的只丢那一项，别的照转。 */
  function pass(prefs) {
    const good = {}
    for (const [name, fits] of Object.entries(PREFS)) {
      if (!Object.hasOwn(prefs, name)) continue
      if (fits(prefs[name])) good[name] = prefs[name]
      else console.warn(`[app] 启动器给的 ${name} 不对，没有换`)
    }
    if (Object.keys(good).length) port.send({ type: 'prefs', ...good })
  }

  /** 替他说一句：和他在胶囊里打字、按回车发来的是同一条消息。 */
  function say(raw) {
    const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
    const why = !text ? '没有话' : [...text].length > SAY_CHARS ? '太长了'
      : !toHost || !greeted || !port.alive ? '胶囊还没起来' : performance.now() < busyUntil ? '手上有事' : null
    if (why) return console.warn(`[app] 启动器要替他说一句，没有接：${why}`)
    busyUntil = performance.now() + 1000 // 会话还没来得及报：连点两下不会说两遍
    console.log('[app] 启动器替他说了一句')
    reveal()
    toHost(normalizeShellMessage({ type: 'intent', text, final: true, source: 'text', mode: 'act' }))
  }

  launcher.onMessage = (msg) => {
    if (msg?.type === 'capsule' && typeof msg.hidden === 'boolean') port.send({ type: 'capsule', hidden: msg.hidden })
    if (msg?.type === 'prefs') pass(msg)
    if (msg?.type === 'say') say(msg.text)
    if (msg?.type === 'voice' && ACTIONS.includes(msg.action)) {
      if (msg.action === 'start') reveal()
      toHost?.(normalizeShellMessage({ type: 'voice', action: msg.action }))
    }
  }

  return {
    get alive() { return port.alive },
    get degraded() { return port.degraded },
    get pid() { return port.pid },
    get sentCounts() { return port.sentCounts },
    set onExit(fn) { port.onExit = fn },
    set onMessage(fn) {
      toHost = fn
      port.onMessage = (msg) => {
        if (msg.type === 'hello') greeted = true
        if (msg.type === 'capsule') capsule(msg)
        if (msg.type === 'open') launcher.report(msg)
        else fn?.(msg)
      }
    },
    start() {
      if (deaf) tell({ available: false, state: 'off', reason: 'disabled' })
      else setTimeout(() => { if (!voice) tell({ available: false, state: 'off' }) }, voiceDeadlineMs).unref()
      port.start()
      return this
    },
    send(msg) {
      if (msg?.type === 'voice') tell(msg)
      if (msg?.type === 'state') busyUntil = WORKING.includes(msg.state) ? Infinity : 0
      if (msg?.type === 'done') launcher.report({ type: 'done' })
      return port.send(pointToSettings(msg))
    },
    stop: (options) => port.stop(options),
  }
}
