import { setTimeout as delay } from 'node:timers/promises'
import { createHttpServer } from '../http/server.mjs'
import { NativeHelperClient } from '../native/native-helper.mjs'
import { createHooks } from './hooks.mjs'
import { createPermissions } from './permissions.mjs'
import { createScreenMode } from './screen-mode.mjs'
import { createSession } from './session.mjs'
import { createShell } from './shell.mjs'

const HOST = '127.0.0.1'
/** 收尾：轨迹最多等这么久写完，还开着的网页连接最多等这么久断开。 */
const FLUSH_MS = 500
const CLOSE_MS = 1500
/** 自己要退的时候，收尾最多等这么久（启动器请它退，也是等这么久）。 */
const GIVE_UP_MS = 6000

let running = null // 起着的这一份：{ close }

/**
 * 把主机装起来，听上端口才算起好。端口被占、哪一块坏了，都抛出来。
 *
 * @param {Object} [o]
 * @param {import('./launcher.mjs').Launcher|null} [o.launcher]   和启动器的线，从应用包里起时才有
 * @param {boolean} [o.hooks]   认不认换模块的环境变量（./hooks.mjs）
 */
export async function start({ launcher = null, hooks: swappable = false } = {}) {
  if (running) throw new Error('主机已经起着了')
  const port = Number(process.env.HAMMOCK_PORT || 3947)
  const hooks = createHooks(swappable)
  // 权限引导用的驱动连接，一直开着
  const native = new NativeHelperClient()
  const session = createSession({ onBusy: (busy) => launcher?.report({ type: 'activity', busy }) })

  // 外壳、语音前台和会话互相要用，所以传取它们的函数：建好之前没有人来取
  let shell = null
  const mode = createScreenMode({
    session, hooks, permissions: createPermissions(native), hub: () => shell.hub, front: () => shell.front,
    settingsWindow: Boolean(launcher), onAnswered: () => launcher?.report({ type: 'done' }),
  })
  shell = await createShell({
    session, open: mode.open, hooks, launcher, onGone: giveUp,
    // 有启动器的由它走正常的退出，它会来请这里收尾；没有的自己收尾退出
    onQuit: () => (launcher ? launcher.report({ type: 'quit' }) : leave()),
  })
  const { hub, front } = shell
  const server = createHttpServer()

  async function close() {
    session.close()
    native.close()
    await hub.stop()
    await Promise.race([session.tracer.flush(), delay(FLUSH_MS)])
    await Promise.race([new Promise((done) => { server.close(done) }), delay(CLOSE_MS)])
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject).listen(port, HOST, () => { server.off('error', reject); resolve() })
  })
  running = { close }
  process.on('SIGINT', leave)
  process.on('SIGTERM', leave)
  console.log(`[hammock-host] listening on http://${HOST}:${port}`)
  hub.start()
  // 打开就听（只听不说的档案）。别的语音档案照旧等用户点麦克风
  void front?.startListening?.()?.catch?.((err) => console.warn('[host] 没能开始听：', err?.message || err))
  void hub.prepare()
}

/** 收尾：会话停下，外壳、驱动连接、端口都关掉。没起着、正在收的，都不会再收一遍。 */
export function stop() {
  if (!running) return Promise.resolve()
  running.closing ??= running.close().finally(() => {
    running = null
    process.off('SIGINT', leave)
    process.off('SIGTERM', leave)
  })
  return running.closing
}

const leave = () => { void stop().then(() => process.exit(0)) }

/** 胶囊没了：收完尾以 1 退出，启动器会重起一份。收尾卡住了也得走，不然就剩一个什么都用不了的主机。 */
const giveUp = () => {
  setTimeout(() => process.exit(1), GIVE_UP_MS)
  void stop().finally(() => process.exit(1))
}
