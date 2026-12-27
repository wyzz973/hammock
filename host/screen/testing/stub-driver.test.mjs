// 假的驱动进程自己会走：它是单独的一组进程，测试收拾主机的时候带不走它，留下来就一直占着。
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { driverInPlace } from '../../native/in-place.mjs'
import { NativeHelperClient } from '../../native/native-helper.mjs'
import { endAll } from '../../native/testing/processes.mjs'

/** 照主机起它的样子，包成一个可执行的脚本。 */
async function stub(t) {
  const directory = await mkdtemp('/tmp/hammock-test-'), helperPath = join(directory, 'driver.sh')
  t.after(async () => {
    await endAll(directory)
    await rm(directory, { recursive: true, force: true })
  })
  await writeFile(helperPath, `#!/bin/sh\n[ $# -gt 0 ] || exit 0\necho $$ > "${directory}/pid"\nexec "${process.execPath}" "${join(import.meta.dirname, 'stub-driver.mjs')}" "${directory}/log" "$@"\n`, { mode: 0o755 })
  // 新写出来的程序头一次跑，系统要先查一遍，机器忙的时候要几秒。先空跑一次，下面定的时间才只管它自己
  await promisify(execFile)(helperPath)
  const pid = () => Number(readFileSync(join(directory, 'pid'), 'utf8'))
  return { directory, helperPath, runtimeKey: 'a'.repeat(64), pid }
}
const gone = (pid) => { try { process.kill(pid, 0); return false } catch { return true } }
const leaves = async (pid, ms) => { for (const end = Date.now() + ms; Date.now() < end; await delay(25)) if (gone(pid)) return true; return false }

test('一直没有主机连过来：等够时间就走，套接字也收掉', async (t) => {
  const it = await stub(t), { exited } = await driverInPlace(it, { connectTimeoutMs: 400 })
  await exited
  assert.ok(!existsSync(join(it.directory, `${it.runtimeKey}.sock`)))
})

test('起它的进程没连过来就没了：不等到时间，马上走', async (t) => {
  const it = await stub(t)
  const host = spawn(process.execPath, ['--input-type=module', '-e', `import { driverInPlace } from ${JSON.stringify(new URL('../../native/in-place.mjs', import.meta.url).href)}
await driverInPlace(${JSON.stringify(it)}, { connectTimeoutMs: 60000 })
process.kill(process.pid, 'SIGKILL')`], { stdio: 'inherit' })
  await new Promise((done) => host.once('exit', done))
  assert.ok(await leaves(it.pid(), 5000), '起它的进程早没了，它还在')
})

test('主机连着就不走，断开就走', async (t) => {
  const it = await stub(t), client = new NativeHelperClient({ helperPath: it.helperPath, runtimeDirectory: it.directory, inPlace: true, connectTimeoutMs: 1000 })
  await client.request('lookScreen', {})
  await delay(1300)
  assert.ok(!gone(it.pid()))
  await client.request('lookScreen', {})
  client.close()
  assert.ok(await leaves(it.pid(), 5000))
})
