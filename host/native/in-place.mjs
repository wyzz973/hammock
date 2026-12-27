// 直接从应用包里起驱动（HAMMOCK_DRIVER_IN_PLACE=1）：它算在外层应用头上，权限就都记在用户看得见的那个应用名下。
// 没有这个变量时用不到这里：驱动请系统把自己单独起一份（native-helper.mjs 的 #ensureShared）。
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { NativeError } from './errors.mjs'

/** 开着的驱动，按文件的校验和。一个主机里好几条连接共用一个进程，也就共用一个口令。 */
const running = new Map()

/** 由系统单独起的时候它拿不到主机的环境（里面有密钥），这里也只给系统本来会给的几样。 */
const ENVIRONMENT = ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', '__CF_USER_TEXT_ENCODING']

/** 请它退出时最多等这么久。它自己给收尾留 3 秒，到点强行走。 */
const RETIRE_MS = 5000

/**
 * 有开着的就用它，没有就起一个。
 * @param {{ helperPath: string, runtimeKey: string, directory: string }} location
 * @param {{ connectTimeoutMs: number, conflictWaitMs?: number }} options  conflictWaitMs：上一个还没退干净时最多等多久
 * @returns {Promise<{ token: string, exited: Promise<void>, leave: () => void }>}  token 是这一次的口令，握手要带上
 */
export function driverInPlace(location, options) {
  const { runtimeKey } = location
  let driver = running.get(runtimeKey)
  if (!driver) {
    driver = start(location, options)
    running.set(runtimeKey, driver)
    const forget = () => { if (running.get(runtimeKey) === driver) running.delete(runtimeKey) }
    driver.then(({ exited }) => exited.then(forget), forget)
  }
  return driver
}

/** 请开着的那个松开按着的键、断开连接、退出，等它走干净。没有开着的就没有事。 */
export async function retireInPlace(runtimeKey) {
  const driver = await running.get(runtimeKey)?.catch(() => null)
  if (!driver) return
  driver.leave()
  await Promise.race([driver.exited, delay(RETIRE_MS, undefined, { ref: false })])
}

async function start(location, { connectTimeoutMs, conflictWaitMs = 5000 }) {
  const until = performance.now() + conflictWaitMs
  for (;;) {
    try { return await launch(location, connectTimeoutMs) } catch (err) {
      if (err.code !== 'NATIVE_RUNTIME_CONFLICT' || performance.now() >= until) throw err
      await delay(100)
    }
  }
}

function launch({ helperPath, runtimeKey, directory }, connectTimeoutMs) {
  const token = randomBytes(32).toString('hex')
  const child = spawn(helperPath, [
    '--serve',
    '--runtime-key', runtimeKey,
    '--runtime-directory', directory,
    '--startup-timeout-ms', String(connectTimeoutMs),
    '--token-fd', '0',
  ], {
    cwd: '/',
    detached: true, // 不跟主机一组：启动器会强行结束主机那一组，驱动得留口气把按着的键松开。连接一断它自己会退
    env: Object.fromEntries(ENVIRONMENT.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]])),
    stdio: 'pipe',
  })
  // 口令只走这根管道：参数谁都看得见。它已经退了时写不进去，为什么退的下面会说。
  child.stdin.on('error', () => {})
  child.stdin.end(`${token}\n`)

  const { promise, resolve, reject } = Promise.withResolvers()
  const exited = new Promise((done) => { child.once('exit', () => done()) })
  let stdout = '', stderr = '', settled = false
  const timer = setTimeout(() => {
    settled = true
    child.kill('SIGKILL')
    reject(new NativeError('NATIVE_CONNECT_TIMEOUT', `Native helper exceeded ${connectTimeoutMs}ms`))
  }, connectTimeoutMs + 2_000)

  child.stderr.setEncoding('utf8').on('data', (chunk) => { if (!settled) stderr += chunk })
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    if (settled) return
    stdout += chunk
    if (!stdout.includes('\n') || parse(stdout)?.type !== 'ready') return
    settled = true
    clearTimeout(timer)
    // 它开着不该拖住主机：主机该退就退，连接一断它自己也就退了。
    for (const handle of [child, child.stdin, child.stdout, child.stderr]) handle.unref()
    resolve({ token, exited, leave: () => { child.ref(); child.kill('SIGTERM') } })
  })
  child.on('error', (err) => {
    clearTimeout(timer)
    reject(new NativeError('NATIVE_STARTUP', `Could not spawn helper: ${err.message}`, { cause: err }))
  })
  child.on('close', (code, signal) => {
    clearTimeout(timer)
    const failure = parse(stdout)
    if (failure?.type === 'error' && failure.code && failure.message) reject(new NativeError(failure.code, failure.message))
    else reject(new NativeError('NATIVE_STARTUP', `Native helper failed (exit ${code}, signal ${signal})${stderr.trim() ? `: ${stderr.trim()}` : ''}`))
  })
  return promise
}

/** 标准输出的第一行。 */
function parse(text) {
  try { return JSON.parse(text.split('\n', 1)[0]) } catch { return null }
}
