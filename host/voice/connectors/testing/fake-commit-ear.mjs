/**
 * 假的“提交式”实时听写，会 OpenAI、豆包两种说法。声音里每一帧写着它是第几个字：收到就报没定稿的，提交一次就把这一段定稿。
 * 只监听 127.0.0.1。
 */
import { startWsServer } from './ws-server.mjs'

const HEARD = 'conversation.item.input_audio_transcription.'
const HELLO = { openai: 'session.update', doubao: 'session.create' }
const WORDS = [...'零一二三四五六七八九十']
const bytesOf = (rate) => (20 * rate * 2) / 1000

/** 20 毫秒的声音，写着第 k 个字；0 是安静。 */
export function frameOf(k, rate) {
  const pcm = Buffer.alloc(bytesOf(rate))
  pcm.writeUInt16LE(k, 0)
  return pcm
}

/**
 * @param {'openai'|'doubao'} dialect
 * @param {Object} o
 * @param {number} o.rate
 * @param {Function} [o.handshake]   见 ws-server.mjs
 * @param {(send:Function, msg:Object)=>void} [o.onSetup]   收到配置怎么回，缺省马上说收下了
 * @param {(send:Function, one:{ id:string, event:string, text:string, ms:number })=>void} [o.onCommit]   提交了怎么回，缺省马上定稿
 * @returns {Promise<{ url:string, log:Object[], spans:Object[], request:Object, conn:Object, close:Function }>}   log 是收到的每条，spans 是提交的每段
 */
export async function startFakeCommitEar(dialect, { rate, handshake, onSetup, onCommit }) {
  const fake = { log: [], spans: [], request: null, conn: null }
  const server = await startWsServer({
    handshake,
    onConnection(conn, request) {
      Object.assign(fake, { conn, request })
      const send = (type, more) => conn.sendJson({ type, ...more })
      let [text, bytes] = ['', 0]
      const soft = (id, more) => {
        if (dialect === 'openai') send(`${HEARD}delta`, { item_id: id, delta: more })
        else send(`${HEARD}partial`, { item_id: id, partial_transcript: text })
      }
      conn.onJson((msg) => {
        fake.log.push(msg)
        const id = `it${fake.spans.length}`
        if (msg.type === HELLO[dialect]) {
          if (onSetup) onSetup(send, msg)
          else send(msg.type.replace(/e$/, 'ed'), { session: {} })
        } else if (msg.type === 'input_audio_buffer.append') {
          const pcm = Buffer.from(msg.audio, 'base64')
          let more = ''
          for (let i = 0; i < pcm.length; i += bytesOf(rate)) { const k = pcm.readUInt16LE(i); if (k) more += WORDS[k] }
          text += more
          bytes += pcm.length
          if (more) soft(id, more)
        } else if (msg.type === 'input_audio_buffer.commit') {
          const one = { id, event: msg.event_id, text, ms: (bytes / rate / 2) * 1000 }
          fake.spans.push(one)
          ;[text, bytes] = ['', 0]
          if (onCommit) onCommit(send, one)
          else { committed(send, one); completed(send, one) }
        } else if (msg.type === 'session.close') send('session.closed')
      })
    },
  })
  return Object.assign(fake, { url: server.url, close: () => server.close() })
}

export const committed = (send, { id }) => send('input_audio_buffer.committed', { item_id: id })
export const completed = (send, { id, text }) => send(`${HEARD}completed`, { item_id: id, transcript: text, usage: { total_tokens: 10 } })
export const failed = (send, { id }, error) => send(`${HEARD}failed`, { item_id: id, error })
