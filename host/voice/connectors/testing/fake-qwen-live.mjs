/**
 * 测试用的假 Qwen-Audio-Live 服务器（百炼 /api-ws/v1/live 的 Client 模式），按官方文档的事件和字段演
 * （客户端事件、服务端事件两页，2026-12-21 读取；见 ../delegating-live/qwen.mjs 开头）。只监听 127.0.0.1 的系统分配端口。
 *
 *   const fake = await startFakeQwenLive({ apiKey })
 *   fake.url                          ws://127.0.0.1:<port>（连接器用 url 参数指向它；路径 /api-ws/v1/live 和 ?model= 由测试或连接器给）
 *   fake.liveUrl                      ws://127.0.0.1:<port>/api-ws/v1/live
 *   const s = await fake.nextSession()   下一个会话（第一条 session.update 被接受、回了 session.updated 之后才 resolve）
 *   await fake.close()
 *
 * 会话 s 上的演法（时间都是会话时间轴上的毫秒）：
 *   s.userSays(text, { startMs, ms, pieces })        用户的转写片段（session.input_transcript.delta）
 *   s.agentAudio({ startMs, ms, voiced })            它的一段声音（session.output_audio.delta，24 kHz，带 start_ms/end_ms）
 *   s.agentText(delta, { startMs, endMs })           它的一段转写（session.output_transcript.delta）
 *   s.agentSays(text, { startMs, ms, pieces })       声音和转写交替发，一口气发完
 *   s.delegate({ id, summary, offsetMs, context, supplements, raw })   session.delegation.created
 *   s.call({ name, callId, wrap })                   它调了声明过的函数。装在哪个事件里没核实，wrap 换一种装法
 *   s.transcribeIncoming(pieces, { everyMs })        上行有声音频每累计 everyMs 就把下一段当成用户的转写发出去
 *   s.usage(seconds)   s.sendError({ code, message, type })   s.closeSession(reason)（session.closed，然后断开）
 *   s.terminate()（不握手直接断，模拟断网）
 *   记录：s.received（全部客户端 JSON）、s.appends（三种回灌）、s.items（session.item.create 写进来的条目）、
 *         s.audioMs / s.voicedMs（收到的上行音频）、s.errors（回给客户端的错误）、s.muted、s.closedReason
 * 自动行为：session.update 校验后回 session.updated；三种回灌按文档校验后回执；commentary 默认让“它”照着说一遍
 * （autoSpeak，转写就是 content 原文）；mute / unmute 回执；session.close 回 session.closed 后断开。
 * 不合文档的客户端消息回 error（invalid_request_error / invalid_session_configuration / invalid_event_state）。
 * 选项 rejectTools：不收 session.tools，带着就回 error。
 */
import { startWsServer } from './ws-server.mjs'

export const FAKE_QWEN_PATH = '/api-ws/v1/live'
export const FAKE_QWEN_MODEL = 'qwen-audio-3.1-live'
const FOREGROUND_MODELS = ['qwen-audio-4.0-realtime-preview', 'qwen-audio-3.1-realtime-flash']
const VOICES = ['zhixia', 'yunshu', 'xiaoman', 'wanfeng', 'qingyou', 'poxiao', 'maiya', 'wulong', 'xuesong']
const IN_RATE = 16000
const OUT_RATE = 24000

/** 一段 PCM16 单声道小端：voiced 为 true 时是正弦（峰值约 8000），否则全零。 */
export function tonePcm(ms, rate, { voiced = true, freq = 220, amplitude = 8000 } = {}) {
  const n = Math.max(1, Math.round((ms * rate) / 1000))
  const buf = Buffer.alloc(n * 2)
  if (voiced) for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(amplitude * Math.sin((2 * Math.PI * freq * i) / rate)), i * 2)
  return buf
}

/** 把文字按字（码点）切成大致相等的 n 段。 */
export function splitText(text, pieces) {
  const chars = [...String(text)]
  const n = Math.max(1, Math.min(pieces, chars.length || 1))
  const size = Math.ceil(chars.length / n)
  const out = []
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(''))
  return out.length ? out : ['']
}

function isB64(s) {
  return typeof s === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(s) && s.length % 4 === 0
}

function peak(buf) {
  let p = 0
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const v = Math.abs(buf.readInt16LE(i))
    if (v > p) p = v
  }
  return p
}

function createSession(conn, request, opts, fake) {
  let seq = 0
  const evt = () => `event_${++seq}`
  const s = {
    conn,
    request,
    id: `sess_${Math.random().toString(36).slice(2, 10)}`,
    received: conn.received,
    configured: false,
    config: null,
    appends: [],
    items: [],
    errors: [],
    delegations: new Set(),
    calls: new Set(),
    audioMs: 0,
    voicedMs: 0,
    muted: false,
    closedReason: null,
    autoSpeak: opts.autoSpeak !== false,
    timeline: 0,                 // 它最后一段声音的结束位置（agentSays 不给 startMs 时接着往后排）
    transcribeQueue: [],
    transcribeEveryMs: 200,
    transcribeAcc: 0,
    seconds: 0,

    send(obj) { return conn.sendJson(obj) },

    error({ code = 'invalid_request', message = 'bad request', type = 'invalid_request_error', eventId } = {}) {
      const e = { type: 'error', event_id: evt(), error: { type, code, message, ...(eventId ? { event_id: eventId } : {}) } }
      s.errors.push(e)
      conn.sendJson(e)
      return e
    },
    sendError(args) { return s.error(args) },

    userSays(text, { startMs = s.audioMs, ms = 600, pieces = 2 } = {}) {
      const parts = splitText(text, pieces)
      const step = ms / parts.length
      parts.forEach((p, i) => {
        conn.sendJson({ type: 'session.input_transcript.delta', event_id: evt(), delta: p, start_ms: Math.round(startMs + i * step), end_ms: Math.round(startMs + (i + 1) * step) })
      })
    },

    agentAudio({ startMs = s.timeline, ms = 200, voiced = true } = {}) {
      const pcm = tonePcm(ms, OUT_RATE, { voiced })
      conn.sendJson({ type: 'session.output_audio.delta', event_id: evt(), delta: pcm.toString('base64'), start_ms: Math.round(startMs), end_ms: Math.round(startMs + ms) })
      s.timeline = Math.max(s.timeline, startMs + ms)
    },

    agentText(delta, { startMs = s.timeline, endMs = startMs + 200 } = {}) {
      conn.sendJson({ type: 'session.output_transcript.delta', event_id: evt(), delta, start_ms: Math.round(startMs), end_ms: Math.round(endMs) })
    },

    agentSays(text, { startMs = s.timeline, ms = 800, pieces = 2 } = {}) {
      const parts = splitText(text, pieces)
      const step = ms / parts.length
      parts.forEach((p, i) => {
        const at = startMs + i * step
        s.agentAudio({ startMs: at, ms: step })
        s.agentText(p, { startMs: at, endMs: at + step })
      })
    },

    delegate({ id = `del_${Math.random().toString(36).slice(2, 8)}`, summary, offsetMs = s.audioMs, context, supplements, raw } = {}) {
      s.delegations.add(id)
      const ev = raw || {
        type: 'session.delegation.created',
        event_id: evt(),
        offset_ms: offsetMs,
        delegation_id: id,
        ...(summary !== undefined ? { summary } : {}),
        context: context || { summary: summary || '', messages: [], incomplete: false, truncated: false },
        ...(supplements ? { supplements } : {}),
      }
      conn.sendJson(ev)
      return id
    },

    call({ name = 'stop', callId = `call_${Math.random().toString(36).slice(2, 8)}`, wrap = (item) => ({ type: 'session.item.created', item }) } = {}) {
      s.calls.add(callId)
      conn.sendJson({ event_id: evt(), ...wrap({ type: 'function_call', call_id: callId, name, arguments: '{}' }) })
      return callId
    },

    transcribeIncoming(pieces, { everyMs = 200 } = {}) {
      s.transcribeQueue.push(...pieces)
      s.transcribeEveryMs = everyMs
    },

    usage(seconds = s.seconds) {
      conn.sendJson({ type: 'session.usage.updated', event_id: evt(), usage: { seconds }, context_window: { usage_ratio: 0.01 } })
    },

    closeSession(reason = 'remote_hangup', { hangUp = true } = {}) {
      s.closedReason = reason
      conn.sendJson({
        type: 'session.closed', event_id: evt(), reason,
        session: { id: s.id, object: 'realtime.session', status: 'active', model: s.config?.model || FOREGROUND_MODELS[0] },
        usage: { seconds: s.seconds },
      })
      if (hangUp) setTimeout(() => conn.close(1000, '').catch?.(() => {}), 10)
    },

    terminate() { conn.terminate() },
  }

  const validEventId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 128
  const optionalEventId = (v) => v === undefined || (typeof v === 'string' && v.length <= 128)
  const checkTimes = (m) => {
    const has = m.start_ms !== undefined || m.end_ms !== undefined
    if (!has) return null
    if (m.start_ms === undefined || m.end_ms === undefined) return 'start_ms 和 end_ms 要成对出现'
    if (!Number.isFinite(m.start_ms) || !Number.isFinite(m.end_ms) || m.start_ms < 0 || m.end_ms < m.start_ms) return 'start_ms / end_ms 不合法'
    return null
  }

  conn.sendJson({
    type: 'session.created', event_id: evt(),
    session: {
      id: s.id, object: 'realtime.session', model: FOREGROUND_MODELS[0], modalities: ['text', 'audio'], voice: 'yunshu',
      turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 800, create_response: true, interrupt_response: true },
      model_inference: true,
    },
  })

  conn.onJson((m) => {
    if (!m || typeof m.type !== 'string') return s.error({ code: 'invalid_event', message: '缺少 type' })
    if (!optionalEventId(m.event_id)) return s.error({ code: 'invalid_event', message: 'event_id 最长 128 个字符' })
    if (!s.configured && m.type !== 'session.update') {
      return s.error({ code: 'invalid_event_state', message: `会话还没有配置，不能发 ${m.type}`, eventId: m.event_id })
    }
    switch (m.type) {
      case 'session.update': {
        const bad = (message) => s.error({ code: 'invalid_session_configuration', message, eventId: m.event_id })
        if (!validEventId(m.event_id)) return bad('session.update 的 event_id 必填')
        const cfg = m.session
        if (!cfg || typeof cfg !== 'object') return bad('缺少 session')
        if (!FOREGROUND_MODELS.includes(cfg.model)) return bad(`session.model 不对：${cfg.model}`)
        if (cfg.turn_detection?.type === 'duplex' && cfg.model !== 'qwen-audio-4.0-realtime-preview') return bad('双工对话要用 qwen-audio-4.0-realtime-preview')
        if (!cfg.delegation || !['client', 'responses'].includes(cfg.delegation.type)) return bad('session.delegation.type 必填（client 或 responses）')
        if (cfg.delegation.type === 'responses' && !cfg.delegation.responses?.model) return bad('responses 模式要 delegation.responses.model')
        if (cfg.voice !== undefined && !VOICES.includes(cfg.voice)) return bad(`不认识的音色：${cfg.voice}`)
        for (const k of ['input_audio_format', 'output_audio_format']) {
          if (cfg[k] !== undefined && cfg[k] !== 'pcm') return bad(`${k} 只能是 pcm`)
        }
        if (cfg.instructions !== undefined && typeof cfg.instructions !== 'string') return bad('instructions 必须是字符串')
        if (cfg.tools !== undefined && (opts.rejectTools || !cfg.tools.every((t) => t.type === 'function' && t.name && t.parameters?.type === 'object'))) return bad('tools 不对')
        s.configured = true
        s.config = cfg
        conn.sendJson({
          type: 'session.updated', event_id: evt(), client_event_id: m.event_id,
          session: { id: s.id, model: cfg.model, object: 'realtime.session', modalities: cfg.modalities || ['text', 'audio'], delegation: { type: cfg.delegation.type } },
        })
        fake._sessionReady(s)
        return
      }
      case 'session.input_audio.append': {
        if (!isB64(m.audio)) return s.error({ code: 'invalid_audio', message: 'audio 必须是 base64', eventId: m.event_id })
        const pcm = Buffer.from(m.audio, 'base64')
        if (pcm.length % 2) return s.error({ code: 'invalid_audio', message: 'PCM16 的字节数必须是偶数', eventId: m.event_id })
        const ms = (pcm.length / 2 / IN_RATE) * 1000
        const at = s.audioMs
        s.audioMs += ms
        s.seconds = Math.round(s.audioMs / 1000)
        if (peak(pcm) > 1000) {
          s.voicedMs += ms
          if (s.transcribeQueue.length) {
            s.transcribeAcc += ms
            if (s.transcribeAcc >= s.transcribeEveryMs) {
              s.transcribeAcc = 0
              const piece = s.transcribeQueue.shift()
              conn.sendJson({ type: 'session.input_transcript.delta', event_id: evt(), delta: piece, start_ms: Math.round(Math.max(0, at - s.transcribeEveryMs + ms)), end_ms: Math.round(at + ms) })
            }
          }
        }
        return
      }
      case 'session.input_audio.mute':
      case 'session.input_audio.unmute': {
        s.muted = m.type.endsWith('.mute')
        conn.sendJson({ type: s.muted ? 'session.input_audio.muted' : 'session.input_audio.unmuted', event_id: evt(), ...(m.event_id ? { client_event_id: m.event_id } : {}) })
        return
      }
      case 'session.thinking.append':
      case 'session.instruction.append':
      case 'session.commentary.append': {
        const kind = m.type.split('.')[1]
        const isCommentary = kind === 'commentary'
        if (!isCommentary || m.delegation_id !== undefined) {
          if (typeof m.delegation_id !== 'string' || !m.delegation_id) return s.error({ code: 'invalid_event', message: `${m.type} 的 delegation_id 必填`, eventId: m.event_id })
          if (!s.delegations.has(m.delegation_id)) return s.error({ code: 'invalid_event_state', message: `不认识的 delegation_id：${m.delegation_id}（必须来自这条连接收到的委托）`, eventId: m.event_id })
        }
        if (!isCommentary && typeof m.content !== 'string') return s.error({ code: 'invalid_event', message: `${m.type} 的 content 必填`, eventId: m.event_id })
        if (isCommentary && m.content !== undefined && typeof m.content !== 'string') return s.error({ code: 'invalid_event', message: 'content 必须是字符串', eventId: m.event_id })
        const t = checkTimes(m)
        if (t) return s.error({ code: 'invalid_event', message: t, eventId: m.event_id })
        s.appends.push({ kind, delegationId: m.delegation_id ?? null, content: m.content ?? '', eventId: m.event_id ?? null })
        const ack = { thinking: 'session.thinking.appended', instruction: 'session.instructions.appended', commentary: 'session.commentary.appended' }[kind]
        const at = Math.round(s.audioMs)
        conn.sendJson({ type: ack, event_id: evt(), start_ms: at, end_ms: at, ...(m.event_id ? { client_event_id: m.event_id } : {}) })
        if (isCommentary && s.autoSpeak && m.content) s.agentSays(m.content, { startMs: Math.max(s.timeline, s.audioMs), ms: 800, pieces: 2 })
        return
      }
      case 'session.item.create': {
        const { item } = m
        const right = item?.type === 'message' ? item.role && item.content?.every((c) => c.type === 'input_text' && typeof c.text === 'string')
          : item?.type === 'function_call_output' && s.calls.has(item.call_id) && typeof item.output === 'string'
        if (!right) return s.error({ code: 'invalid_event', message: '条目不对', eventId: m.event_id })
        s.items.push(item)
        return
      }
      case 'session.close': {
        if (!validEventId(m.event_id)) return s.error({ code: 'invalid_event', message: 'session.close 的 event_id 必填', eventId: m.event_id })
        s.closeSession('close_requested')
        return
      }
      default:
        return s.error({ code: 'invalid_event_type', message: `不认识的事件：${m.type}`, eventId: m.event_id })
    }
  })
  return s
}

/**
 * @param {{ apiKey?: string, model?: string, autoSpeak?: boolean, rejectHandshake?: { status: number, body?: any } }} [opts]
 */
export async function startFakeQwenLive(opts = {}) {
  const apiKey = opts.apiKey ?? 'sk-fake-qwen-0123456789'
  const model = opts.model ?? FAKE_QWEN_MODEL
  const ready = []
  const waiters = []
  const sessions = []
  const fake = {
    sessions,
    handshakes: [],
    _sessionReady(s) {
      const w = waiters.shift()
      if (w) { clearTimeout(w.timer); w.resolve(s) } else ready.push(s)
    },
  }
  const server = await startWsServer({
    handshake(request) {
      fake.handshakes.push(request)
      if (opts.rejectHandshake) return { reject: opts.rejectHandshake.status, body: opts.rejectHandshake.body }
      if (request.path !== FAKE_QWEN_PATH) return { reject: 404, body: { code: 'NotFound', message: `没有这个路径：${request.path}` } }
      if (request.headers.authorization !== `Bearer ${apiKey}`) {
        return { reject: 401, body: { code: 'InvalidApiKey', message: 'Invalid API-key provided.' } }
      }
      if (request.query.model !== model) return { reject: 400, body: { code: 'InvalidParameter', message: `model 不对：${request.query.model}` } }
      return null
    },
    onConnection(conn, request) {
      sessions.push(createSession(conn, request, opts, fake))
    },
  })
  fake.url = server.url
  fake.liveUrl = `${server.url}${FAKE_QWEN_PATH}`
  fake.server = server
  fake.nextSession = ({ timeoutMs = 2000 } = {}) => {
    if (ready.length) return Promise.resolve(ready.shift())
    return new Promise((resolve, reject) => {
      const w = { resolve, timer: setTimeout(() => reject(new Error(`等了 ${timeoutMs} 毫秒没等到会话配置`)), timeoutMs) }
      w.timer.unref?.()
      waiters.push(w)
    })
  }
  fake.close = () => server.close()
  return fake
}
