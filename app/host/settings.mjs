import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { checkOwnEar } from '../../host/app/own-ear-check.mjs'
import { applyNet } from '../../host/core/net.mjs'
import * as models from '../../host/app/settings-models.mjs'
import { createService } from '../../host/settings/service.mjs'
import * as voice from '../../host/voice/index.mjs'

/**
 * 设置命令（docs/dev/product-contract.md 第 4 节）：启动器用包里的 node 起它，一行一个 JSON 进，一行一个 JSON 出，标准输入断了就退。
 * 主机没起来也能用。这里只管收发，每件事怎么做在 host/settings/service.mjs。
 */
console.log = console.error // 标准输出只走回答，别处随手打的日志会把它弄乱

const service = createService({
  models: { ...models, listUserVoiceProfiles: voice.listUserVoiceProfiles },
  checkEar: voice.checkEar,
  checkLive: voice.checkLive,
  checkOwnEar,
  net: applyNet,
  trash: (paths) => promisify(execFile)('/usr/bin/trash', ['-s', ...paths]),
  log: (text) => console.error('[settings]', text),
})
const busy = new Set()

function receive(line) {
  let request = null
  try { request = JSON.parse(line) } catch { /* 读不懂的也回一句。报错里会带着原文，不能打出来 */ }
  const doing = service.handle(request, (message) => process.stdout.write(`${JSON.stringify(message)}\n`)).finally(() => busy.delete(doing))
  busy.add(doing)
}

let rest = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  const lines = (rest + chunk).split('\n')
  rest = lines.pop()
  for (const line of lines) if (line.trim()) receive(line)
})
process.stdin.on('end', leave)
process.stdin.on('error', leave)
process.stdout.on('error', () => process.exit(0)) // 没有人听了

/** 联网的停下，手上写文件的做完，话说完再走。启动器两秒后会强行结束它，自己先收住。 */
async function leave() {
  setTimeout(() => process.exit(0), 1000).unref()
  service.close()
  await Promise.allSettled(busy)
  process.stdout.write('', () => process.exit(0))
}
