/**
 * 测试用的假豆包实时服务器（Doubao-Seed-Realtime-1.0 的 JSON 事件协议），事件名和字段照官方文档的样例
 * （docs.volcengine.com/docs/doubao-voice/seedrealtime，2026-12-21 更新）。只监听 127.0.0.1 的临时端口。
 *
 *   const fake = await startFakeDoubao({ apiKey: 'k' })
 *   fake.url                                   ws://127.0.0.1:<port>/api/v3/realtime
 *   const s = await fake.nextSession()         收到 session.create 并回了 session.created 的会话
 *   s.create                                   收到的 session.create 整条消息
 *   s.userSays({ itemId, pieces, transcript }) 用户说一句：transcription.started → delta… → completed
 *   const r = s.beginResponse({ questionId, responseId })   response.created → output_audio.started
 *   r.audio(ms) / r.text(piece) / r.done()      声音、文字、结束（output_text.done → output_audio.done → response.done）
 *   s.respond({ text, audioMs })               一口气演完一个回应
 *   s.calls([{ name, args, callId }])          一次 response.function_call_arguments.done（items 里可以有几个并行的调用）
 *   s.serverCancel()                           服务器判定用户打断：response.canceled
 *   s.error({ code, message }) / s.close(code, reason) / s.drop()
 *   s.received / s.waitFor(type) / s.appendTimes / s.audioBytesIn
 *   照念（speech_text_buffer.replacement.append、.commit）收到就念；这两条带哪些字段是推断，官方样例里没有
 *
 * 选项：apiKey（不对就 401）、rejectCreate（{ code, message }：回 error 不回 session.created）、
 *       closeOnCreate（{ code, reason }）、replyToTools（收到 role 为 tool 的条目后自动演一个回应：{ text, audioMs }）
 */
import { startWsServer } from './ws-server.mjs'
import { pcmOfMs } from './fake-openai-realtime.mjs'

function createSession(conn, request, options) {
  let seq = 0
  let current = null
  let replacement = ''
  let createWaiters = []
  const s = {
    request,
    received: conn.received,
    create: null,
    audioBytesIn: 0,
    appendTimes: [],
    send(msg) { conn.sendJson({ event_id: `event_${++seq}`, ...msg }) },
    waitFor(type, opts) { return conn.waitJson(type, opts) },
    waitCreate({ timeoutMs = 2000 } = {}) {
      if (s.create) return Promise.resolve(s.create)
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('没等到 session.create')), timeoutMs)
        createWaiters.push((c) => { clearTimeout(t); resolve(c) })
      })
    },
    userSays({ itemId = `item_u${seq + 1}`, pieces = ['你好'], transcript, completed = true } = {}) {
      s.send({ type: 'conversation.item.input_audio_transcription.started', item_id: itemId })
      let sofar = ''
      for (const piece of pieces) {
        sofar += piece
        s.send({ type: 'conversation.item.input_audio_transcription.delta', item_id: itemId, content_index: 0, delta: piece })
      }
      if (completed) s.send({ type: 'conversation.item.input_audio_transcription.completed', item_id: itemId, content_index: 0, transcript: transcript ?? sofar })
      return itemId
    },
    beginResponse({ questionId = `q_${seq + 1}`, responseId = `resp_${seq + 1}`, ttsType = 'default' } = {}) {
      const r = {
        questionId,
        responseId,
        said: '',
        finished: false,
        audio(ms = 40) {
          s.send({ type: 'response.output_audio.delta', question_id: questionId, response_id: responseId, delta: pcmOfMs(ms).toString('base64') })
          return r
        },
        text(piece) {
          r.said += piece
          s.send({ type: 'response.output_text.delta', question_id: questionId, response_id: responseId, delta: piece })
          return r
        },
        done({ usage } = {}) {
          if (r.finished) return r
          r.finished = true
          if (current === r) current = null
          if (r.said) s.send({ type: 'response.output_text.done', question_id: questionId, response_id: responseId, text: r.said })
          s.send({ type: 'response.output_audio.done', question_id: questionId, response_id: responseId, status_code: '20000002' })
          s.send({
            type: 'response.done',
            response: { usage: usage || { total_tokens: 120, input_tokens: 100, output_tokens: 20, input_token_details: { text_tokens: 80, audio_tokens: 20, image_tokens: 0, cached_tokens: 50 }, output_token_details: { text_tokens: 8, audio_tokens: 12 } } },
          })
          return r
        },
      }
      current = r
      s.send({ type: 'response.created', question_id: questionId })
      s.send({ type: 'response.output_audio.started', question_id: questionId, response_id: responseId, tts_type: ttsType })
      return r
    },
    respond({ text = '好的', audioMs = 40, ...ids } = {}) {
      const r = s.beginResponse(ids)
      if (audioMs) r.audio(audioMs)
      if (text) r.text(text)
      return r.done()
    },
    calls(list) {
      s.send({
        type: 'response.function_call_arguments.done',
        items: list.map((c, i) => ({ id: `item_fc_${seq + 1}_${i}`, type: 'function_call', call_id: c.callId || `call_${seq + 1}_${i}`, name: c.name || 'delegate', arguments: c.rawArgs ?? JSON.stringify(c.args || {}) })),
      })
    },
    serverCancel() {
      const r = current
      current = null
      s.send({ type: 'response.canceled', ...(r ? { question_id: r.questionId } : {}) })
    },
    get current() { return current },
    error({ code = '40000000', message = '出错了', type = 'invalid_request_error' } = {}) {
      s.send({ type: 'error', error: { type, code, message, param: null } })
    },
    close(code = 1000, reason = '') { return conn.close(code, reason) },
    drop() { conn.terminate() },
  }

  conn.onJson((msg) => {
    switch (msg.type) {
      case 'session.create':
        if (options.closeOnCreate) { conn.close(options.closeOnCreate.code, options.closeOnCreate.reason); return }
        s.create = msg
        for (const w of createWaiters.splice(0)) w(msg)
        if (options.rejectCreate) s.error(options.rejectCreate)
        else s.send({ type: 'session.created', session: { id: 'dialog_fake_1' } })
        break
      case 'input_audio_buffer.append':
        s.audioBytesIn += Buffer.from(String(msg.audio || ''), 'base64').length
        s.appendTimes.push(Date.now())
        break
      case 'conversation.item.create': {
        const items = msg.items || []
        if (items.length && items.every((it) => it.role === 'tool')) {
          if (options.replyToTools) s.respond(options.replyToTools)
        } else {
          s.send({ type: 'conversation.item.added', items: items.map((it) => ({ ...it, status: 'completed', call_id: '' })) })
        }
        break
      }
      case 'speech_text_buffer.replacement.append':
        replacement += msg.text ?? ''
        break
      case 'speech_text_buffer.replacement.commit': {
        // 没给过字就没什么可念
        if (!replacement) break
        replacement = ''
        // 照念：文档只写了会有 output_audio.started / delta / done
        const qid = `q_say_${seq + 1}`
        const rid = `resp_say_${seq + 1}`
        s.send({ type: 'response.output_audio.started', question_id: qid, response_id: rid, tts_type: 'chat_tts_text' })
        s.send({ type: 'response.output_audio.delta', question_id: qid, response_id: rid, delta: pcmOfMs(40).toString('base64') })
        s.send({ type: 'response.output_audio.done', question_id: qid, response_id: rid, status_code: '20000002' })
        break
      }
      case 'response.cancel':
        current = null
        s.send({ type: 'response.canceled' })
        break
      case 'session.close':
        s.send({ type: 'session.closed' })
        setTimeout(() => conn.close(1000, 'closed'), 5)
        break
      default:
        break
    }
  })
  return s
}

export async function startFakeDoubao(options = {}) {
  const pending = []
  const waiters = []
  const server = await startWsServer({
    handshake(request) {
      if (options.apiKey !== undefined && request.headers['x-api-key'] !== options.apiKey) {
        return { reject: 401, body: { error: { code: '45000010', message: `invalid X-Api-Key: ${request.headers['x-api-key'] || ''}` } } }
      }
      return null
    },
    onConnection(conn, request) {
      const s = createSession(conn, request, options)
      s.waitCreate({ timeoutMs: 5000 }).then(() => {
        const w = waiters.shift()
        if (w) w(s)
        else pending.push(s)
      }, () => {})
    },
  })
  return {
    url: `${server.url}/api/v3/realtime`,
    server,
    nextSession({ timeoutMs = 2000 } = {}) {
      if (pending.length) return Promise.resolve(pending.shift())
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('没等到新的会话')), timeoutMs)
        waiters.push((s) => { clearTimeout(t); resolve(s) })
      })
    },
    close: () => server.close(),
  }
}
