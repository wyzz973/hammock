import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { NativeHelperClient } from './native-helper.mjs'

/**
 * 假 helper：一个立即退出的启动脚本（--ensure-shared 成功），加一个监听在客户端算出的套接字路径上的进程内服务器。
 * 服务器按行收帧，把请求交给 handler 决定怎么回复。不启动真实的 helper，不碰桌面。
 */
async function fakeHelper({ features = ['stop', 'esc-stop'], onFrame }) {
  const dir = await mkdtemp(join(tmpdir(), 'fake-helper-'))
  const helperPath = join(dir, 'helper.sh')
  await writeFile(helperPath, `#!/bin/sh\n# ${randomUUID()}\nexit 0\n`)
  await chmod(helperPath, 0o755)
  const runtimeKey = createHash('sha256').update(await readFile(helperPath)).digest('hex')
  const runtimeDirectory = await mkdtemp('/tmp/hammock-test-')
  const socketPath = join(runtimeDirectory, `${runtimeKey}.sock`)
  const received = []
  const connections = []
  const server = createServer((socket) => {
    connections.push(socket)
    let buffer = ''
    let greeted = false
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      buffer += chunk
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const frame = JSON.parse(line)
        if (!greeted) {
          greeted = true
          const ready = { type: 'ready', protocol: 1, runtimeKey, pid: process.pid, instanceId: 'fake' }
          if (features) ready.features = features
          socket.write(JSON.stringify(ready) + '\n')
          continue
        }
        received.push(frame)
        onFrame(frame, (reply) => socket.write(JSON.stringify(reply) + '\n'), socket)
      }
    })
    socket.on('error', () => {})
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, resolve)
  })
  const client = new NativeHelperClient({ helperPath, cwd: dir, runtimeDirectory, graceMs: 1000, timeoutMs: 5000 })
  return {
    client,
    received,
    push: (frame) => { for (const socket of connections) socket.write(JSON.stringify(frame) + '\n') },
    async close() {
      client.close()
      for (const socket of connections) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
      for (const mine of [runtimeDirectory, dir]) await rm(mine, { recursive: true, force: true })
    },
  }
}

test('requests behave as before while pushed event frames reach onEvent listeners', async () => {
  const helper = await fakeHelper({
    onFrame(frame, reply) {
      if (frame.method === 'requestScreenKeyframe') {
        // 回复之前先推一个事件帧：它不属于这个请求，不能被当成回复。
        reply({ type: 'event', subscriptionId: 'w1', event: 'changed', windowId: '7', seq: 1, t: 1 })
        reply({ id: frame.id, result: [{ pid: 1 }] })
      }
    },
  })
  try {
    const events = []
    const off = helper.client.onEvent((event) => events.push(event))
    helper.client.onEvent(() => { throw new Error('a broken listener does not break the connection') })
    assert.deepEqual(await helper.client.request('requestScreenKeyframe', {}), [{ pid: 1 }])
    assert.equal(events.length, 1)
    assert.equal(events[0].event, 'changed')
    assert.deepEqual(helper.client.features, ['stop', 'esc-stop'])
    assert.equal(helper.client.supports('stop'), true)
    off()
    helper.push({ type: 'event', event: 'stop', source: 'esc' })
    assert.deepEqual(await helper.client.request('requestScreenKeyframe', {}), [{ pid: 1 }])
    assert.equal(events.length, 1)
  } finally {
    await helper.close()
  }
})

test('stop is written immediately, fails the active and queued requests, and later requests run', async () => {
  let held = null
  const helper = await fakeHelper({
    onFrame(frame, reply) {
      if (frame.method === 'startScreenStream') { held = frame; return }
      if (frame.type === 'stop') {
        reply({ type: 'stopped', id: frame.id, scope: frame.scope, cancelled: [held.id], released: [{ kind: 'mouse', returnedToPress: true }],
                inputQuiet: true, failures: [], connections: 1, timing: { fenceMs: 0.02, inputQuietMs: 1.5, releasedMs: 18, ackMs: 18.1 } })
        reply({ id: held.id, error: { code: 'NATIVE_STOPPED', message: 'Stopped out of band' } })
        return
      }
      if (frame.method === 'requestScreenKeyframe') reply({ id: frame.id, result: [] })
    },
  })
  try {
    const active = helper.client.request('startScreenStream', { fps: 5 })
    const queued = helper.client.request('requestScreenKeyframe', {})
    while (!held) await new Promise((resolve) => setTimeout(resolve, 5))
    const result = await helper.client.stop()
    assert.equal(result.connected, true)
    assert.deepEqual(result.cancelled, [held.id])
    assert.equal(result.released[0].returnedToPress, true)
    assert.equal(result.timing.releasedMs, 18)
    assert.equal(typeof result.roundTripMs, 'number')
    await assert.rejects(active, { code: 'NATIVE_STOPPED' })
    await assert.rejects(queued, { code: 'NATIVE_STOPPED' })
    // 排队的请求没有发出去：服务器只见过 drag 和 stop。
    assert.deepEqual(helper.received.map((f) => f.method ?? f.type), ['startScreenStream', 'stop'])
    assert.deepEqual(await helper.client.request('requestScreenKeyframe', {}), [])
    assert.deepEqual(helper.received.map((f) => f.method ?? f.type), ['startScreenStream', 'stop', 'requestScreenKeyframe'])
  } finally {
    await helper.close()
  }
})

test('stop is refused by helpers that do not announce it and is a no-op without a connection', async () => {
  const helper = await fakeHelper({ features: null, onFrame(frame, reply) { reply({ id: frame.id, result: {} }) } })
  try {
    const idle = await helper.client.stop()
    assert.equal(idle.connected, false)
    await helper.client.request('permissionStatus', {})
    assert.deepEqual(helper.client.features, [])
    await assert.rejects(helper.client.stop(), { code: 'NATIVE_UNSUPPORTED' })
  } finally {
    await helper.close()
  }
})

test('a stop that is never acknowledged times out and one pending at disconnect is rejected', async () => {
  const helper = await fakeHelper({
    onFrame(frame, reply, socket) {
      if (frame.method === 'permissionStatus') reply({ id: frame.id, result: {} })
      if (frame.type === 'stop' && frame.scope === 'all') socket.destroy()
    },
  })
  try {
    await helper.client.request('permissionStatus', {})
    await assert.rejects(helper.client.stop({ timeoutMs: 50 }), { code: 'NATIVE_TIMEOUT' })
    await assert.rejects(helper.client.stop({ scope: 'all', timeoutMs: 2000 }), { code: 'NATIVE_EOF' })
  } finally {
    await helper.close()
  }
})

test('a request that times out reports the timeout, not the cancellation it sent to the helper', async () => {
  let waiting = null
  const helper = await fakeHelper({
    onFrame(frame, reply) {
      if (frame.type === 'cancel') reply({ id: waiting, error: { code: 'NATIVE_CANCELLED', message: 'Operation was cancelled' } })
      else waiting = frame.id
    },
  })
  try {
    await assert.rejects(helper.client.request('openPermissionSettings', {}, { timeoutMs: 40 }), { code: 'NATIVE_TIMEOUT' })
    const ctl = new AbortController()
    setTimeout(() => ctl.abort(), 40)
    await assert.rejects(helper.client.request('openPermissionSettings', {}, { signal: ctl.signal }), { code: 'NATIVE_CANCELLED' })
  } finally {
    await helper.close()
  }
})

test('extra error fields from the helper arrive on err.details and plain errors have none', async () => {
  const helper = await fakeHelper({
    onFrame(frame, reply) {
      if (frame.method === 'startScreenStream') {
        reply({ id: frame.id, error: { code: 'PERMISSION_DENIED', message: 'Screen Recording permission is required', permission: 'screenRecording' } })
      } else {
        reply({ id: frame.id, error: { code: 'STALE_APP', message: 'Application handle expired' } })
      }
    },
  })
  try {
    await assert.rejects(helper.client.request('startScreenStream', { fps: 5 }), (err) => {
      assert.equal(err.code, 'PERMISSION_DENIED')
      assert.deepEqual(err.details, { permission: 'screenRecording' })
      return true
    })
    await assert.rejects(helper.client.request('permissionStatus', {}), (err) => {
      assert.equal(err.code, 'STALE_APP')
      assert.equal(err.details, undefined)
      return true
    })
  } finally {
    await helper.close()
  }
})

// ───────────────────────── 整屏模式：几个请求同时在路上 ─────────────────────────

const SCREEN = ['stop', 'screen']

test('整屏的方法不排队：慢的控件读取堵不住看画面，各按编号对回复', async () => {
  const later = []
  const helper = await fakeHelper({
    features: SCREEN,
    onFrame(frame, reply) {
      if (frame.method === 'frontElements') later.push(() => reply({ id: frame.id, result: { elements: [] } }))
      if (frame.method === 'lookScreen') reply({ id: frame.id, result: { seq: frame.params.n } })
    },
  })
  try {
    const slow = helper.client.request('frontElements', {})
    const looks = await Promise.all([1, 2, 3].map((n) => helper.client.request('lookScreen', { n })))
    assert.deepEqual(looks.map((l) => l.seq), [1, 2, 3])
    assert.equal(later.length, 1)
    later[0]()
    assert.deepEqual(await slow, { elements: [] })
  } finally { await helper.close() }
})

test('整屏的方法不挡排队的请求，排队的也不挡它们；键鼠按写出去的先后到', async () => {
  const waiting = []
  const helper = await fakeHelper({
    features: SCREEN,
    onFrame(frame, reply) {
      if (frame.method === 'requestScreenKeyframe') waiting.push(() => reply({ id: frame.id, result: 'old' }))
      else reply({ id: frame.id, result: frame.params.n ?? null })
    },
  })
  try {
    const old = helper.client.request('requestScreenKeyframe', {})
    assert.deepEqual(await Promise.all([1, 2, 3].map((n) => helper.client.request('screenInput', { n }))), [1, 2, 3])
    assert.deepEqual(helper.received.filter((f) => f.method === 'screenInput').map((f) => f.params.n), [1, 2, 3])
    waiting[0]()
    assert.equal(await old, 'old')
  } finally { await helper.close() }
})

test('不要了：看的当场撒手，动手的等 helper 说停住了', async () => {
  const cancels = []
  const helper = await fakeHelper({
    features: SCREEN,
    onFrame(frame, reply) { if (frame.type === 'cancel') cancels.push(() => reply({ id: frame.id, error: { code: 'NATIVE_CANCELLED', message: 'stopped' } })) },
  })
  try {
    const ctl = new AbortController()
    const look = helper.client.request('lookScreen', {}, { signal: ctl.signal })
    const drag = helper.client.request('screenInput', { do: 'drag' }, { signal: ctl.signal })
    let dragged = null
    const watched = drag.catch((err) => { dragged = err.code })
    await until(() => helper.received.length === 2)
    ctl.abort()
    await assert.rejects(look, { code: 'NATIVE_CANCELLED' })
    await until(() => cancels.length === 2)
    assert.equal(dragged, null)
    cancels[1]()
    await watched
    assert.equal(dragged, 'NATIVE_CANCELLED')
    // 迟到的回复没人要，连接照常用
    cancels[0]()
    await assert.rejects(helper.client.request('lookScreen', {}, { signal: ctl.signal }), { code: 'NATIVE_CANCELLED' })
    assert.equal(helper.received.filter((f) => f.method).length, 2)
  } finally { await helper.close() }
})

test('等太久报超时；断线时在路上的都报断线；helper 的错误照原样带出来', async () => {
  const helper = await fakeHelper({
    features: SCREEN,
    onFrame(frame, reply, socket) {
      if (frame.params?.bad) reply({ id: frame.id, error: { code: 'LOOK_CHANGED', message: 'moved', difference: 0.4 } })
      if (frame.params?.drop) socket.destroy()
    },
  })
  try {
    await assert.rejects(helper.client.request('lookScreen', {}, { timeoutMs: 30 }), { code: 'NATIVE_TIMEOUT' })
    await assert.rejects(helper.client.request('screenInput', { bad: true }), (err) => err.code === 'LOOK_CHANGED' && err.details.difference === 0.4)
    const hanging = assert.rejects(helper.client.request('frontElements', {}), { code: 'NATIVE_EOF' })
    await assert.rejects(helper.client.request('screenInput', { drop: true }), { code: 'NATIVE_EOF' })
    await hanging
  } finally { await helper.close() }
})

test('运行目录：缺省是固定的那一处；换了也只认自己的、别人进不去的真目录', async (t) => {
  assert.equal(new NativeHelperClient().config.runtimeDirectory, `/tmp/hammock-driver-${userInfo().uid}`)
  const root = await mkdtemp('/tmp/hammock-test-')
  t.after(() => rm(root, { recursive: true, force: true }))
  const helperPath = join(root, 'helper.sh')
  await writeFile(helperPath, '#!/bin/sh\ntouch "$0.ran"\nexit 1\n', { mode: 0o755 })
  const [open, link, file] = ['open', 'link', 'file'].map((name) => join(root, name))
  await mkdir(open)
  await chmod(open, 0o755)
  await symlink(root, link)
  await writeFile(file, '')
  for (const runtimeDirectory of [open, link, file]) {
    await assert.rejects(new NativeHelperClient({ helperPath, runtimeDirectory }).request('permissionStatus', {}), { code: 'NATIVE_RUNTIME_DIRECTORY' })
  }
  assert.ok(!existsSync(`${helperPath}.ran`), '目录不对，不该去起驱动')
})

test('helper 没说会看整块屏：当场说清楚，不发出去', async () => {
  const helper = await fakeHelper({ features: ['stop'], onFrame(frame, reply) { reply({ id: frame.id, result: 1 }) } })
  try {
    await assert.rejects(helper.client.request('lookScreen', {}), { code: 'NATIVE_UNSUPPORTED' })
    assert.equal(helper.received.length, 0)
  } finally { await helper.close() }
})

async function until(check, ms = 2000) {
  for (const end = Date.now() + ms; !check();) {
    if (Date.now() > end) throw new Error(`等不到：${check}`)
    await new Promise((r) => setTimeout(r, 4))
  }
}
