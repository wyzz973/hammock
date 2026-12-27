import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 假的屏幕流 helper，给 ScreenFeed 的测试用。不启动真实的 helper，不采集屏幕，不碰桌面。
 *
 * 和 host/native/native-helper.test.mjs 的做法一样：helperPath 是一个立即退出的启动脚本（--ensure-shared 成功），
 * 另有一个进程内的服务器监听在客户端按脚本哈希算出的套接字路径上，按行收发 JSON。所以 ScreenFeed 走的是真实的
 * NativeHelperClient（握手、请求、推送帧、断开）。
 *
 *   const helper = await startFakeScreenHelper({ features?, onRequest? })
 *   helper.helperPath、runtimeDirectory   给 new ScreenFeed({ helperPath, runtimeDirectory })。套接字放在自己的目录里，不碰真驱动那一处
 *   helper.requests                  收到的请求 [{ method, params }]（握手不算）
 *   helper.connections               当前的连接数
 *   helper.frame({ keyframe?, seq?, captureMs?, data?, streamId? })   推一帧（data 是 Buffer，缺省是一个最小的 AUD 加片）
 *   helper.state(state, reason?)     推一个 screen.state
 *   helper.disconnect()              断开所有连接（模拟 helper 退出）
 *   await helper.close()
 *
 * 缺省的回复：startScreenStream → { streamId: 's1', width: 960, height: 600, fps, codec: 'h264', state: 'live' }，
 * stopScreenStream → { stopped: true, stats }，requestScreenKeyframe → { requested: true }。
 * onRequest(request, reply) 可以接管：调用 reply({ result }) 或 reply({ error: { code, message } })，
 * 或者返回 false 表示照缺省回复；不调用 reply 也不返回 false 就是不回（挂着）。挂着的请求收到客户端的取消帧时，
 * 和真的 helper 一样回 NATIVE_CANCELLED；每个请求只回一次。
 */
export async function startFakeScreenHelper({ features = ['screen-stream', 'stop'], onRequest = null, streamId = 's1' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'fake-screen-helper-'))
  const helperPath = join(dir, 'helper.sh')
  await writeFile(helperPath, `#!/bin/sh\n# ${randomUUID()}\nexit 0\n`)
  await chmod(helperPath, 0o755)
  const runtimeKey = createHash('sha256').update(await readFile(helperPath)).digest('hex')
  const runtimeDirectory = await mkdtemp('/tmp/hammock-test-') // 套接字的全路径最多 103 个字节，光文件名就占 69
  const socketPath = join(runtimeDirectory, `${runtimeKey}.sock`)
  const sockets = new Set()
  const requests = []
  let seq = 0

  const send = (socket, frame) => {
    if (!socket.destroyed) socket.write(JSON.stringify(frame) + '\n')
  }
  const broadcast = (frame) => { for (const socket of sockets) send(socket, frame) }

  const defaultReply = (request) => {
    if (request.method === 'startScreenStream') {
      return { result: { streamId, width: 960, height: 600, fps: request.params.fps, codec: 'h264', state: 'live' } }
    }
    if (request.method === 'stopScreenStream') return { result: { stopped: true, stats: { frames: seq, keyframes: 1, bytes: 0 } } }
    if (request.method === 'requestScreenKeyframe') return { result: { requested: true } }
    return { error: { code: 'UNSUPPORTED', message: `Unsupported native operation: ${request.method}` } }
  }

  const server = createServer((socket) => {
    sockets.add(socket)
    let buffer = ''
    let greeted = false
    /** 这条连接上还没回复的请求：id → reply。 */
    const pending = new Map()
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      buffer += chunk
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        let frame
        try { frame = JSON.parse(line) } catch { continue }
        if (!greeted) {
          greeted = true
          const ready = { type: 'ready', protocol: 1, runtimeKey, pid: process.pid, instanceId: 'fake-screen' }
          if (features) ready.features = features
          send(socket, ready)
          continue
        }
        if (frame.type === 'cancel') {
          // 和真的 helper 一样：取消一个还没回复的请求，回 NATIVE_CANCELLED。
          pending.get(frame.id)?.({ error: { code: 'NATIVE_CANCELLED', message: 'Native operation cancelled' } })
          continue
        }
        if (typeof frame.method !== 'string') continue
        const request = { method: frame.method, params: frame.params ?? {} }
        requests.push(request)
        const reply = (answer) => {
          if (!pending.has(frame.id)) return
          pending.delete(frame.id)
          send(socket, { id: frame.id, ...answer })
        }
        pending.set(frame.id, reply)
        let handled = false
        if (onRequest) handled = onRequest(request, reply) !== false
        if (!handled) reply(defaultReply(request))
      }
    })
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, resolve)
  })

  return {
    helperPath,
    runtimeDirectory,
    requests,
    get connections() { return sockets.size },
    /** 推一帧。缺省数据是一个 AUD 加一个很短的片，够 ScreenFeed 当成 Buffer 用。 */
    frame({ keyframe = false, seq: number, captureMs = Date.now(), data = null, streamId: id = streamId } = {}) {
      seq = number ?? seq + 1
      const payload = data ?? Buffer.from([0, 0, 0, 1, 0x09, keyframe ? 0x10 : 0x30, 0, 0, 0, 1, keyframe ? 0x65 : 0x41, 0x88, seq & 0xff])
      broadcast({ type: 'event', event: 'screen.frame', streamId: id, seq, keyframe, captureMs, data: payload.toString('base64') })
    },
    state(state, reason, { streamId: id = streamId } = {}) {
      const frame = { type: 'event', event: 'screen.state', streamId: id, state, t: Date.now() }
      if (reason) frame.reason = reason
      broadcast(frame)
    },
    disconnect() { for (const socket of sockets) socket.destroy() },
    async close() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
      for (const mine of [runtimeDirectory, dir]) await rm(mine, { recursive: true, force: true })
    },
  }
}
