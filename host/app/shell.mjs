import { NativeShellPort } from '../shell/native-shell.mjs'
import { ShellHub } from '../shell/shell-hub.mjs'
import { voiceProfileFrom } from '../settings/choices.mjs'
import { loadConfig } from '../settings/store.mjs'
import { createTracer } from '../lib/trace.mjs'
import { connectLauncher, hiddenFrom } from './launcher.mjs'
import { createVoiceFront } from './voice.mjs'

/**
 * 原生外壳（contract “外壳”一段，标准输入输出），一层套一层：外壳端口 → 和启动器的线（从应用包里起时才有）→ 语音前台（选了语音档案才有）
 * → 把话交给会话的 ShellHub。这里只建不起：起外壳要等端口听上以后（./main.mjs）。
 * 轨迹记在 shell 这个文件里。
 *
 * @param {Object} deps
 * @param {() => Promise<Object>} deps.open   把会话背后做事的那一套建好（./screen-mode.mjs）
 * @param {() => void} deps.onGone   外壳反复退出、不再起它了
 * @param {() => void} deps.onQuit   用户在胶囊的菜单里点了退出
 * @returns {Promise<{ hub: ShellHub, front: Object|null }>}   front 是语音前台
 */
export async function createShell({ session, open, hooks, launcher, onGone, onQuit }) {
  const settings = await loadConfig()
  const profileId = voiceProfileFrom(settings)
  const hidden = launcher ? hiddenFrom(process.env.HAMMOCK_CAPSULE_HIDDEN) : null
  const native = new NativeShellPort({
    // 设置窗口是启动器的，没有它就没有设置可开
    args: [...(process.env.HAMMOCK_SHELL_ARGS || '').split(/\s+/).filter(Boolean), ...(launcher ? [] : ['--no-settings'])],
    hidden: Boolean(hidden),
    tracer: createTracer('shell'),
    onLog: (line) => console.warn('[hammock-shell]', line),
    onDegraded: () => {
      console.warn('[host] 原生外壳反复退出，主机跟着退出，等启动器重起')
      onGone()
    },
  })
  // 没有语音档案只有一种可能：他写了 off
  const port = launcher ? connectLauncher(native, launcher, { deaf: !profileId, hidden }) : native
  const front = !profileId ? null : await createVoiceFront({
    port, profileId, settings, hooks, hidden,
    // 会话本机认不认得出这一段。还没建好时是 false
    localCommand: (text) => Boolean(session.screen?.localCommand(text)),
  }).catch((err) => {
    console.warn('[host] 对话没接上：', err?.message || err)
    return null
  })
  const hub = new ShellHub({ port: front ?? port, openSession: open, onQuit, log: (line) => console.warn('[host]', line) })
  return { hub, front }
}
