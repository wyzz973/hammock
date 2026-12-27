import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { applyNet } from '../../host/core/net.mjs'
import { loadConfig } from '../../host/settings/store.mjs'
import { createBridge } from './bridge.mjs'

/**
 * 应用包里主机的入口：先把和启动器的线接好，再起主机。换模块的环境变量一律不认。
 * 在包里和在仓库里，这个文件到 host/ 的相对位置是一样的。
 */
const root = resolve(process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)))

let leaving = false
let started = false
process.on('SIGTERM', () => {
  leaving = true
  if (!started) process.exit(0) // 主机自己的收尾还没登记上，这时没有东西要收
})

const launcher = createBridge({
  input: process.stdin,
  write: (line) => process.stdout.write(line),
  quit: (why) => {
    // 走主机自己的收尾（关外壳、音频、驱动连接）；它要是卡住了，也不能一直留着
    if (leaving) return
    console.log(`[app] ${why}，主机跟着退出`)
    process.kill(process.pid, 'SIGTERM')
    setTimeout(() => process.exit(1), 5000).unref()
  },
})

applyNet(await loadConfig()) // 走不走系统的代理、认不认这台 Mac 信任的证书：要在谁都还没联网的时候定下来
const { start } = await import(pathToFileURL(resolve(root, 'host/app/main.mjs')).href)
await start({ launcher, hooks: false })
started = true
