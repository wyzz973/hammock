/**
 * 测试用的假 MOSS 整段转写（POST /v1/audio/transcriptions，SSE）。事件名和先后按 2026-12-25 真接口回的演：
 * 几条 transcript.text.delta，一条 transcript.text.done，过一会儿才关连接。只监听 127.0.0.1。
 *
 *   const fake = await startFakeMossTranscribe({ apiKey })
 *   fake.baseUrl     给 credentials.baseUrl
 *   fake.requests    每次请求 { fields, pcm, rate, aborted }
 *   fake.answer      (request) → 字；或者 { status, body }、{ error }、{ cut: '说到一半的字' }；返回 Promise 就等它
 *   await fake.close()
 */
import { createServer } from 'node:http'

export async function startFakeMossTranscribe({ apiKey, answer = () => '打开日历。' } = {}) {
  const fake = { requests: [], answer }
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const fail = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (req.method !== 'POST' || req.url !== '/v1/audio/transcriptions') return fail(404, { error: { message: 'not found' } })
    if (apiKey && req.headers.authorization !== `Bearer ${apiKey}`) return fail(401, { error: { message: `invalid api key: ${req.headers.authorization}`, code: 'invalid_api_key' } })
    const one = { ...parse(req.headers['content-type'], Buffer.concat(chunks)), aborted: false }
    fake.requests.push(one)
    res.on('close', () => { if (!res.writableEnded) one.aborted = true })
    const got = await fake.answer(one)
    if (res.destroyed) return
    if (got?.status) return fail(got.status, got.body ?? { error: { message: 'nope' } })
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    if (got?.error) { send('error', { error: got.error }); return res.end() }
    const text = got?.cut ?? got
    for (let i = 0; i < text.length; i += 4) send('transcript.text.delta', { delta: text.slice(i, i + 4) })
    if (got?.cut) return res.end()
    send('transcript.text.done', { text })
    setTimeout(() => res.end(), 50).unref()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  fake.baseUrl = `http://127.0.0.1:${server.address().port}`
  fake.close = () => new Promise((r) => { server.close(r); server.closeAllConnections() })
  return fake
}

function parse(type, body) {
  const boundary = `--${/boundary=(.+)$/.exec(type)[1]}`
  const fields = {}
  let file = null
  for (let at = body.indexOf(boundary); ;) {
    const next = body.indexOf(boundary, at + boundary.length)
    if (next < 0) break
    const part = body.subarray(at + boundary.length + 2, next - 2)
    const split = part.indexOf('\r\n\r\n')
    const head = part.subarray(0, split).toString()
    const name = /name="([^"]+)"/.exec(head)[1]
    if (/filename=/.test(head)) file = part.subarray(split + 4)
    else fields[name] = part.subarray(split + 4).toString()
    at = next
  }
  return { fields, rate: file.readUInt32LE(24), pcm: file.subarray(44) }
}
