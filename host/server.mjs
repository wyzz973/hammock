/** 从仓库里起主机：node host/server.mjs。换模块的环境变量认。应用包里走 app/host/entry.mjs。 */
import { start } from './app/main.mjs'
import { applyNet } from './core/net.mjs'
import { loadConfig } from './settings/store.mjs'

applyNet(await loadConfig()) // 走不走系统的代理、认不认这台 Mac 信任的证书：要在谁都还没联网的时候定下来
await start({ hooks: true })
