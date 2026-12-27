/**
 * 测试起的进程怎么收拾：按命令行里的路径认，那是这个测试自己的临时目录。不记进程号：号会被别的程序接着用，照着去结束会伤到不相干的。
 */
import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

/** 命令行里带着这个路径的进程，还有没有。 */
export const running = (path) => spawnSync('/usr/bin/pgrep', ['-f', path]).status === 0

/** 都结束掉，等它们真的没了。删目录之前先叫它：还有人往里写的时候，目录删不掉。 */
export async function endAll(path) {
  spawnSync('/usr/bin/pkill', ['-KILL', '-f', path])
  for (let i = 0; running(path); i++) {
    if (i === 200) throw new Error(`还有进程没结束：${path}`)
    await delay(25)
  }
}
