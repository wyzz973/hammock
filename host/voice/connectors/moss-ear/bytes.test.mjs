/** MOSS 整段转写发出去的每个字节，锁死。换实现的时候这份不许改。 */
import assert from 'node:assert/strict'
import net from 'node:net'
import test from 'node:test'
import { transcribe } from '../testing/moss-ear.mjs'

/** 假服务：收全了就回一句话。@returns 收到的原样，端口换成 PORT */
async function sent(names) {
  let got = Buffer.alloc(0)
  let connection
  const server = net.createServer((socket) => {
    connection = socket.on('error', () => {})
    socket.on('data', (chunk) => {
      got = Buffer.concat([got, chunk])
      const head = got.indexOf('\r\n\r\n')
      if (head < 0 || got.length < head + 4 + Number(/content-length: (\d+)/i.exec(got.subarray(0, head).toString())?.[1])) return
      const body = 'event: transcript.text.done\ndata: {"text":"打开日历。"}\n\n'
      socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
    })
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address()
  const { text } = await transcribe({ profile: { audio: { inputRate: 16000 } }, credentials: { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'KEY', secrets: ['KEY'] }, pcm: Buffer.from([1, 0, 2, 0]), names })
  connection.destroy()
  server.close()
  assert.equal(text, '打开日历。')
  return got.toString('latin1').replace(`:${port}`, ':PORT')
}

const part = (name, body, more = '') => `------pcm16-mono-form\r\nContent-Disposition: form-data; name="${name}"${more}\r\n\r\n${body}\r\n`
const WAV = 'RIFF(\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80>\0\0\0}\0\0\x02\0\x10\0data\x04\0\0\0\x01\0\x02\0'
const request = (length, terms) => [
  'POST /v1/audio/transcriptions HTTP/1.1', 'User-Agent: node', 'Authorization: Bearer KEY', 'Accept: text/event-stream',
  'Content-Type: multipart/form-data; boundary=----pcm16-mono-form', 'Host: 127.0.0.1:PORT', 'Connection: keep-alive', `Content-Length: ${length}`, '', '',
].join('\r\n') + part('model', 'moss-transcribe-diarize-pro') + part('stream', 'true') + part('response_format', 'verbose_json') + terms
  + part('file', WAV, '; filename="a.wav"\r\nContent-Type: audio/wav') + '------pcm16-mono-form--\r\n'

test('不带名字', async () => {
  assert.equal(await sent([]), request(461, ''))
})

test('带名字：一个 JSON 数组，中文原样', async () => {
  const terms = Buffer.from('["周牧野","Visual Studio Code"]').toString('latin1')
  assert.equal(await sent(['周牧野', 'Visual Studio Code']), request(571, part('keyterms', terms)))
})
