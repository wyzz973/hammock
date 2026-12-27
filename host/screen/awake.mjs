/**
 * 干活、盯着的时候不让屏幕睡过去、锁上。他说完就不碰电脑了，放着几分钟一锁，后面就什么都看不见。
 *
 *   const awake = createAwake()
 *   awake(true)    他开口了、开始做了：屏幕黑着的先亮起来，然后一直亮着
 *   awake(false)   没事了：放开，什么时候锁屏还是听系统的
 *
 * 用系统自带的 caffeinate：-u 算他在用电脑（黑着的会亮），-d 屏幕不睡，-i 机器不睡，-w 主机没了它自己也走。
 */
import { spawn } from 'node:child_process'

const TOOL = '/usr/bin/caffeinate'

export function createAwake({ run = spawn, pid = process.pid, lingerMs = 2000 } = {}) {
  let held = null
  let letGo = null
  const start = (args) => {
    const child = run(TOOL, args, { stdio: 'ignore' })
    child.on('error', () => { if (held === child) held = null }) // 起不来就算了，不耽误干活
    child.on('exit', () => { if (held === child) held = null })
    child.unref()
    return child
  }
  return (on) => {
    clearTimeout(letGo)
    letGo = null
    if (on) {
      if (held) return
      start(['-u', '-t', '2'])
      held = start(['-d', '-i', '-w', String(pid)])
      return
    }
    if (!held) return
    // 一件事接着一件事说，不要放开又抓住
    letGo = setTimeout(() => { const child = held; held = null; child?.kill() }, lingerMs)
    letGo.unref?.()
  }
}
