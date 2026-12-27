/**
 * 假的驱动进程：照应用包里直接起的那种起（--serve，host/native/in-place.mjs），说同一套协议，屏幕是 StubNative 编的，不碰桌面。
 * 主机的入口（app/host/entry.mjs）不认换模块的变量，要整个起起来，屏幕只能这样换。
 *
 *   node stub-driver.mjs <记在哪个文件> --serve --runtime-key … --runtime-directory … --token-fd 0
 *
 * 发过来的请求一行一条记下来。一开始最前面的是启动器自己的窗口（引导、设置）；打开哪个应用，最前面就换成哪个。
 */
import { appendFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { LAUNCHER_BUNDLE_IDS } from '../../core/product.mjs'
import { StubNative } from './stub.mjs'

const [log, ...args] = process.argv.slice(2), given = (name) => args[args.indexOf(name) + 1]
const runtimeKey = given('--runtime-key'), path = join(given('--runtime-directory'), `${runtimeKey}.sock`)

const native = new StubNative()
native.front = { ...native.front, bundleId: LAUNCHER_BUNDLE_IDS[0], name: '启动器', title: '说一句试试' }
native.after = ({ do: what, app }) => {
  if (what === 'open') native.front = { ...native.front, windowId: '9', pid: 9, bundleId: 'com.example.opened', name: app, title: app }
  native.change()
}

const open = new Set()
const leave = () => { rmSync(path, { force: true }); process.exit(0) }
process.on('SIGTERM', leave)
// 主机还没连过来就停了，下面那句“主机走了，它也走”轮不到：和真的一样等够时间就走；起它的进程没了，不等了
const alone = setTimeout(leave, Number(given('--startup-timeout-ms'))).unref()
setInterval(() => { if (process.ppid === 1) leave() }, 200).unref()

for await (const token of createInterface({ input: process.stdin })) {
  createServer((socket) => {
    const write = (frame) => socket.write(`${JSON.stringify(frame)}\n`), running = new Map()
    open.add(socket)
    clearTimeout(alone)
    native.onEvent(write)
    const lines = createInterface({ input: socket }).on('error', () => {})
    lines.once('line', (hello) => {
      if (JSON.parse(hello).token !== token) return socket.destroy()
      write({ type: 'ready', protocol: 1, runtimeKey, pid: process.pid, instanceId: 'stub', features: ['esc-stop', 'screen', 'screen-text', 'stop'] })
      lines.on('line', async (line) => {
        const { id, type, scope, method, params } = JSON.parse(line)
        if (type === 'cancel') return running.get(id)?.abort()
        if (type === 'stop') return write({ type: 'stopped', id, scope, cancelled: [], released: [], inputQuiet: true })
        appendFileSync(log, `${JSON.stringify({ method, ...params })}\n`)
        const controller = new AbortController()
        running.set(id, controller)
        write(await native.request(method, params, controller).then((result) => ({ id, result }), ({ code = 'NATIVE_ERROR', message }) => ({ id, error: { code, message } })))
        running.delete(id)
      })
    })
    // 主机走了，它也走
    socket.on('error', () => {}).on('close', () => { open.delete(socket); if (!open.size) leave() })
  }).listen(path, () => console.log(JSON.stringify({ type: 'ready' })))
}
