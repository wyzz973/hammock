/**
 * 测试用的假 Realtime 服务器：按 OpenAI Realtime（GA）文档里的事件顺序演，另有 openai-beta / xai / dashscope / stepfun 四种“口音”
 * （事件名和字段按各家文档的差异改写，见 DIALECTS）。只监听 127.0.0.1 的临时端口。
 *
 *   const fake = await startFakeRealtime({ dialect: 'openai', apiKey: 'test-key' })
 *   fake.url                              ws://127.0.0.1:<port>/v1/realtime
 *   const s = await fake.nextSession()    连上并发完 session.created 的那个会话
 *   await s.waitConfig()                  收到的 session.update 的 session（假服务器已经回了 session.updated）
 *   s.userTurn({ itemId, pieces, transcript, invalid? })   用户说一句：speech_started → speech_stopped → committed → 转写
 *   const r = s.beginResponse({ itemId })   开始一个回应：response.created → output_item.added
 *   r.audio(ms) / r.text(piece) / r.call({ name, args, fragments, callId }) / r.done({ status, reason, usage })
 *   s.respond({ text, audioMs, call })    一口气演完一个回应
 *                                         配置里只要文字的（output_modalities / modalities 只有 'text'）：一点声音都不给，字走 output_text
 *   s.speechStarted(itemId) / s.error({ type, code, message, event_id }) / s.close(code, reason) / s.drop()
 *   s.received                            收到的全部客户端消息（JSON）；s.waitFor(type) 等某种消息
 *   await s.heard()                       等连接器把先前发给它的都处理完（ping 排在后面，按次序回）
 *
 * 选项：
 *   dialect          'openai' | 'openai-beta' | 'xai' | 'dashscope' | 'stepfun'
 *   path             只认这个路径，别的 404
 *   apiKey           期望的密钥（不对就 401 拒绝握手，响应体像 OpenAI 的报错，里面带着收到的密钥，用来测清洗）
 *   rejectHandshake  直接用这个状态码拒绝握手（例如 404）
 *   sendCreated      false 时不发 session.created（测“等不到 created 也发配置”）
 *   configDelayMs    收到 session.update 之后过多久才回 session.updated
 *   rejectConfig     { type, code, message }：不回 session.updated，回一个 error；写成函数的，照收到的配置决定，回 null 就是收
 *   closeOnConfig    { code, reason }：收到配置就断开
 *   autoRespond      收到 response.create 时自动演一个回应：{ text, audioMs } 或 (session, msg) => void
 */
import { startWsServer } from './ws-server.mjs'

const GA = {
  audioDelta: 'response.output_audio.delta',
  audioDone: 'response.output_audio.done',
  transcriptDelta: 'response.output_audio_transcript.delta',
  transcriptDone: 'response.output_audio_transcript.done',
  textDelta: 'response.output_text.delta',
  textDone: 'response.output_text.done',
  itemCreated: 'conversation.item.added',
}
const BETA = {
  audioDelta: 'response.audio.delta',
  audioDone: 'response.audio.done',
  transcriptDelta: 'response.audio_transcript.delta',
  transcriptDone: 'response.audio_transcript.done',
  textDelta: 'response.text.delta',
  textDone: 'response.text.done',
  itemCreated: 'conversation.item.created',
}

/** 各家的“口音”：用户转写的增量怎么写、函数参数增量怎么写、函数调用在哪里出现、有没有用量。 */
export const DIALECTS = {
  openai: {
    ...GA,
    userDelta: (itemId, sofar, piece) => ({ type: 'conversation.item.input_audio_transcription.delta', item_id: itemId, content_index: 0, delta: piece }),
    argsDelta: (c, piece) => ({ type: 'response.function_call_arguments.delta', response_id: c.responseId, item_id: c.itemId, output_index: 1, call_id: c.callId, delta: piece }),
    argsDone: (c) => ({ type: 'response.function_call_arguments.done', response_id: c.responseId, item_id: c.itemId, output_index: 1, call_id: c.callId, name: c.name, arguments: c.args }),
    callInDoneOnly: false,
    usage: true,
  },
  // GA 之前的写法：只是事件名不同
  get 'openai-beta'() { return { ...this.openai, ...BETA } },
  xai: {
    ...GA,
    // Grok：增量叫 ...updated，给的是累计文本（可能改正前面的字）
    userDelta: (itemId, sofar) => ({ type: 'conversation.item.input_audio_transcription.updated', item_id: itemId, transcript: sofar }),
    argsDelta: (c, piece) => ({ type: 'response.function_call_arguments.delta', call_id: c.callId, name: c.name, delta: piece }),
    argsDone: (c) => ({ type: 'response.function_call_arguments.done', call_id: c.callId, name: c.name, arguments: c.args }),
    callInDoneOnly: false,
    usage: true,
  },
  dashscope: {
    ...BETA,
    // 百炼：text 是已经确定的部分（累计），stash 是还没确定的尾巴
    userDelta: (itemId, sofar, piece, i, n) => ({
      type: 'conversation.item.input_audio_transcription.delta', item_id: itemId, content_index: 0,
      text: i === n - 1 ? sofar : sofar.slice(0, sofar.length - piece.length), stash: i === n - 1 ? '' : piece,
    }),
    argsDelta: (c, piece) => ({ type: 'response.function_call_arguments.delta', response_id: c.responseId, item_id: c.itemId, output_index: 1, call_id: c.callId, delta: piece }),
    argsDone: (c) => ({ type: 'response.function_call_arguments.done', response_id: c.responseId, item_id: c.itemId, output_index: 1, call_id: c.callId, name: c.name, arguments: c.args }),
    callInDoneOnly: false,
    usage: true,
  },
  stepfun: {
    ...BETA,
    userDelta: null, // 只有定稿
    // 阶跃：增量的字段叫 arguments，没有 item_id
    argsDelta: (c, piece) => ({ type: 'response.function_call_arguments.delta', call_id: c.callId, name: c.name, arguments: piece }),
    argsDone: (c) => ({ type: 'response.function_call_arguments.done', call_id: c.callId, name: c.name, arguments: c.args }),
    callInDoneOnly: false,
    usage: false,
  },
}

const PCM_RATE_OUT = 24000

function pcmOfMs(ms, rate = PCM_RATE_OUT) {
  const samples = Math.round((ms * rate) / 1000)
  const buf = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin(i / 8) * 3000), i * 2)
  return buf
}

function createSession(conn, request, options) {
  const d = DIALECTS[options.dialect || 'openai']
  let seq = 0
  let config = null
  let configWaiters = []
  let current = null // 正在演的回应
  const audioByItem = new Map()
  const s = {
    request,
    received: conn.received,
    get config() { return config },
    audioBytesIn: 0,
    send(msg) { conn.sendJson({ event_id: `evt_${++seq}`, ...msg }) },
    waitFor(type, opts) { return conn.waitJson(type, opts) },
    heard() { return conn.ping() },
    waitConfig({ timeoutMs = 2000 } = {}) {
      if (config) return Promise.resolve(config)
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('没等到 session.update')), timeoutMs)
        configWaiters.push((c) => { clearTimeout(t); resolve(c) })
      })
    },
    speechStarted(itemId) { s.send({ type: 'input_audio_buffer.speech_started', audio_start_ms: 1000, item_id: itemId }) },
    speechStopped(itemId, extra = {}) { s.send({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: 2000, item_id: itemId, ...extra }) },
    /** 用户说一句。pieces：转写的增量；invalid：百炼 smart_turn 判定这句不用回应。 */
    userTurn({ itemId = `item_user_${seq + 1}`, pieces = ['你好'], transcript, invalid = false, completed = true } = {}) {
      s.speechStarted(itemId)
      s.speechStopped(itemId, invalid ? { reason: 'turn_invalid' } : {})
      if (!invalid) s.send({ type: 'input_audio_buffer.committed', previous_item_id: null, item_id: itemId })
      let sofar = ''
      pieces.forEach((piece, i) => {
        sofar += piece
        if (d.userDelta) s.send(d.userDelta(itemId, sofar, piece, i, pieces.length))
      })
      if (completed) s.send({ type: 'conversation.item.input_audio_transcription.completed', item_id: itemId, content_index: 0, transcript: transcript ?? sofar })
      return itemId
    },
    /** 配置里只要了文字。 */
    get wordsOnly() { return JSON.stringify(config?.output_modalities ?? config?.modalities) === '["text"]' },
    beginResponse({ responseId = `resp_${seq + 1}`, itemId = `item_agent_${seq + 1}` } = {}) {
      const { wordsOnly } = s
      const r = {
        id: responseId,
        itemId,
        said: '',
        calls: [],
        audioMs: 0,
        finished: false,
        audio(ms = 40) {
          if (wordsOnly) return r
          const pcm = pcmOfMs(ms)
          r.audioMs += ms
          audioByItem.set(itemId, (audioByItem.get(itemId) || 0) + ms)
          s.send({ type: d.audioDelta, response_id: responseId, item_id: itemId, output_index: 0, content_index: 0, delta: pcm.toString('base64') })
          return r
        },
        text(piece) {
          r.said += piece
          s.send({ type: wordsOnly ? d.textDelta : d.transcriptDelta, response_id: responseId, item_id: itemId, output_index: 0, content_index: 0, delta: piece })
          return r
        },
        /** 一次函数调用，参数分 fragments 片到达。 */
        call({ name = 'delegate', args = {}, fragments = 3, callId = `call_${seq + 1}`, itemId: callItem = `item_call_${seq + 1}`, rawArgs } = {}) {
          const c = { name, callId, itemId: callItem, responseId, args: rawArgs ?? JSON.stringify(args) }
          r.calls.push(c)
          if (d.callInDoneOnly) return r
          s.send({ type: 'response.output_item.added', response_id: responseId, output_index: 1, item: { id: callItem, object: 'realtime.item', type: 'function_call', status: 'in_progress', call_id: callId, name, arguments: '' } })
          const size = Math.ceil(c.args.length / fragments)
          for (let i = 0; i < fragments; i++) {
            const piece = c.args.slice(i * size, (i + 1) * size)
            if (piece) s.send(d.argsDelta(c, piece))
          }
          s.send(d.argsDone(c))
          s.send({ type: 'response.output_item.done', response_id: responseId, output_index: 1, item: { id: callItem, object: 'realtime.item', type: 'function_call', status: 'completed', call_id: callId, name, arguments: c.args } })
          return r
        },
        done({ status = 'completed', reason, usage } = {}) {
          if (r.finished) return r
          r.finished = true
          if (current === r) current = null
          if (r.audioMs) s.send({ type: d.audioDone, response_id: responseId, item_id: itemId, output_index: 0, content_index: 0 })
          if (r.said && status === 'completed') s.send({ type: wordsOnly ? d.textDone : d.transcriptDone, response_id: responseId, item_id: itemId, output_index: 0, content_index: 0, [wordsOnly ? 'text' : 'transcript']: r.said })
          const output = []
          if (r.said || r.audioMs) output.push({ id: itemId, object: 'realtime.item', type: 'message', role: 'assistant', status: status === 'completed' ? 'completed' : 'incomplete', content: [wordsOnly ? { type: 'output_text', text: r.said } : { type: 'output_audio', transcript: r.said }] })
          for (const c of r.calls) output.push({ id: c.itemId, object: 'realtime.item', type: 'function_call', call_id: c.callId, name: c.name, arguments: c.args })
          const body = {
            object: 'realtime.response', id: responseId, status,
            status_details: status === 'completed' ? null : { type: status, reason: reason || null },
            output,
          }
          if (d.usage) body.usage = usage || { total_tokens: 30, input_tokens: 20, output_tokens: 10, input_token_details: { text_tokens: 12, audio_tokens: 8, cached_tokens: 0 }, output_token_details: { text_tokens: 4, audio_tokens: 6 } }
          s.send({ type: 'response.done', response: body })
          return r
        },
      }
      current = r
      s.send({ type: 'response.created', response: { object: 'realtime.response', id: responseId, status: 'in_progress', status_details: null, output: [], usage: null } })
      s.send({ type: 'response.output_item.added', response_id: responseId, output_index: 0, item: { id: itemId, object: 'realtime.item', type: 'message', role: 'assistant', status: 'in_progress', content: [] } })
      return r
    },
    respond({ text = '好的', audioMs = 40, call, status, reason, responseId, itemId } = {}) {
      const r = s.beginResponse({ responseId, itemId })
      if (audioMs) r.audio(audioMs)
      if (text) r.text(text)
      if (call) r.call(call)
      return r.done({ status, reason })
    },
    get current() { return current },
    error(error) { s.send({ type: 'error', error: { type: 'invalid_request_error', code: null, message: '出错了', param: null, ...error } }) },
    close(code = 1000, reason = '') { return conn.close(code, reason) },
    drop() { conn.terminate() },
    audioMsOf(itemId) { return audioByItem.get(itemId) || 0 },
  }

  conn.onJson((msg) => {
    switch (msg.type) {
      case 'session.update': {
        if (options.closeOnConfig) { conn.close(options.closeOnConfig.code, options.closeOnConfig.reason); return }
        const refused = typeof options.rejectConfig === 'function' ? options.rejectConfig(msg.session) : options.rejectConfig
        if (refused) { s.error(refused); return }
        config = msg.session
        const reply = () => s.send({ type: 'session.updated', session: { id: 'sess_fake', object: 'realtime.session', ...msg.session } })
        if (options.configDelayMs) setTimeout(reply, options.configDelayMs)
        else reply()
        for (const w of configWaiters.splice(0)) w(config)
        break
      }
      case 'input_audio_buffer.append':
        s.audioBytesIn += Buffer.from(String(msg.audio || ''), 'base64').length
        break
      case 'conversation.item.create':
        s.send({ type: d.itemCreated, previous_item_id: null, item: { id: msg.item?.id || `item_c_${seq + 1}`, ...msg.item } })
        break
      case 'conversation.item.truncate': {
        const total = audioByItem.get(msg.item_id)
        if (total === undefined || msg.audio_end_ms > total) {
          s.error({ code: 'invalid_value', message: 'audio_end_ms is greater than the audio duration', param: 'audio_end_ms', event_id: msg.event_id })
        } else {
          s.send({ type: 'conversation.item.truncated', item_id: msg.item_id, content_index: msg.content_index, audio_end_ms: msg.audio_end_ms })
        }
        break
      }
      case 'response.cancel':
        if (current) current.done({ status: 'cancelled', reason: 'client_cancelled' })
        else s.error({ code: 'response_cancel_not_active', message: 'Cancellation failed: no active response found', event_id: msg.event_id })
        break
      case 'response.create':
        if (current) {
          s.error({ code: 'conversation_already_has_active_response', message: 'Conversation already has an active response in progress', event_id: msg.event_id })
        } else if (typeof options.autoRespond === 'function') {
          options.autoRespond(s, msg)
        } else if (options.autoRespond) {
          s.respond(options.autoRespond)
        }
        break
      default:
        break
    }
  })
  return s
}

export async function startFakeRealtime(options = {}) {
  const pending = []
  const waiters = []
  const server = await startWsServer({
    handshake(request) {
      if (options.rejectHandshake) return { reject: options.rejectHandshake, body: { error: { message: 'Not found', type: 'invalid_request_error' } } }
      if (options.path && request.path !== options.path) return { reject: 404, body: { detail: 'Not Found' } }
      if (options.apiKey !== undefined) {
        const auth = request.headers.authorization || ''
        if (auth !== `Bearer ${options.apiKey}`) {
          return { reject: 401, body: { error: { message: `Incorrect API key provided: ${auth.replace(/^Bearer\s+/, '')}. You can find your API key at https://platform.openai.com.`, type: 'invalid_request_error', code: 'invalid_api_key' } } }
        }
      }
      return null
    },
    onConnection(conn, request) {
      const s = createSession(conn, request, options)
      if (options.sendCreated !== false) s.send({ type: 'session.created', session: { id: 'sess_fake', object: 'realtime.session', model: request.query.model, type: 'realtime' } })
      const w = waiters.shift()
      if (w) w(s)
      else pending.push(s)
    },
  })
  return {
    url: `${server.url}/v1/realtime`,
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

export { pcmOfMs }
