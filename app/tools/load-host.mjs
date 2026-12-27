/**
 * 把主机的模块一个一个真的载一遍，最后一行打印 JSON：{ version, problems }。check-bundle.mjs 用包里的 Node 起它。
 * 少一个接口、语法太新，光看文件看不出来，要等用户打开应用，主机起一次退一次。
 *
 * 载入只该定义东西。读包外面的文件、写文件、起别的程序，由起它时给的权限开关拦；联网在这里拦，Node 24 的那个开关还不管。
 */
import { writeSync } from 'node:fs'
import net from 'node:net'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 有一个函数、返回 42 的 WebAssembly。fetch 靠它解析回应，而重签时权限给少了，它是最先坏的那一样
const WASM = '0061736d010000000105016000017f03020100070501016600000a06010400412a0b'
if (new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(WASM, 'hex'))).exports.f() !== 42) throw new Error('WebAssembly 算错了')

net.Socket.prototype.connect = net.Server.prototype.listen = () => { throw Object.assign(new Error(), { code: 'ERR_ACCESS_DENIED', permission: 'Net' }) }
const DENIED = { Net: '联网', FileSystemRead: '读', FileSystemWrite: '写', ChildProcess: '起' }

const problems = new Map()
let loading = null
process.on('exit', () => {
  if (loading) problems.set(loading, `${loading}：载入的时候就把进程退了`)
  process.exitCode = 0
  writeSync(1, `\n${JSON.stringify({ version: process.versions.node, problems: [...problems.values()] })}`)
})

for (loading of process.argv.slice(2)) {
  try {
    await import(pathToFileURL(loading).href)
  } catch (thrown) {
    const err = thrown?.cause ?? thrown, denied = err?.code === 'ERR_ACCESS_DENIED'
    const why = denied ? `载入的时候就要${DENIED[err.permission] ?? err.permission} ${err.resource ?? ''}`.trim() : String(err).split('\n')[0]
    const at = String(err?.stack).match(/file:\/\/\S+\.mjs:\d+/g)?.find((frame) => !frame.startsWith(import.meta.url))
    // 一处坏了，用到它的都载不进来，只报一次。语法错误不说在哪个文件，就写头一个碰上的
    const same = at ? at + why : why
    if (!problems.has(same)) problems.set(same, `${at ? fileURLToPath(at) : loading}：${why}`)
  }
}
loading = null
process.exit() // 有谁一载入就开了计时器，不等它
