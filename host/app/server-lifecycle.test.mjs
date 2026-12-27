import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SCREEN_STUB, readLines, startHost, until } from './testing/host.mjs'

/** 主机怎么起、怎么收：从仓库里起的那个入口。启动器认的那一行、从包里起的，见 app/host/entry.test.mjs。 */

const ENV = { HAMMOCK_SCREEN_NATIVE_MODULE: SCREEN_STUB, HAMMOCK_SCREEN_PLANNER_MODULE: SCREEN_STUB, HAMMOCK_SCREEN_SCRIPT: '[]', HAMMOCK_VOICE_PROFILE: 'off' }
const gone = (pid) => { try { process.kill(pid, 0); return false } catch { return true } }

test('先听上端口再起外壳；还没人开口就把会话建好，不看屏幕；退出时外壳一起收掉，记录写完', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-lifecycle-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const native = join(dir, `${signal}.jsonl`)
    const h = await startHost({ env: { ...ENV, HAMMOCK_SCREEN_NATIVE_LOG: native, HAMMOCK_TRACE: '1' } })
    try {
      await until(() => h.output.includes('fake shell ready'))
      assert.ok(h.output.indexOf('listening on') < h.output.indexOf('fake shell ready'))
      await until(async () => (await readLines(native)).length, { what: '会话建好了，先问一声权限' })
      const { pid } = await until(async () => (await readLines(join(h.dir, 'traces/shell.jsonl'))).find((r) => r.name === 'shell.start'))
      assert.equal(gone(pid), false)
      assert.deepEqual(await h.stop(signal), { code: 0, signal: null })
      assert.equal(gone(pid), true)
      const asked = (await readLines(native)).map((c) => c.method)
      assert.deepEqual([asked.filter((m) => m === 'permissionStatus').length, asked.includes('lookScreen')], [1, false])
    } finally { await h.close() }
  }
})

test('端口被占着：说清楚，以 1 退出，不起外壳', async () => {
  const taken = createServer()
  await new Promise((r) => taken.listen(0, '127.0.0.1', r))
  try {
    await assert.rejects(startHost({ env: { ...ENV, HAMMOCK_PORT: String(taken.address().port) } }), (err) => {
      assert.match(err.message, /EADDRINUSE/)
      assert.doesNotMatch(err.message, /fake shell ready/)
      return true
    })
  } finally { taken.close() }
})
