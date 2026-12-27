/**
 * 测试用的假 GPT-Live 服务器（OpenAI Live API 的 WebSocket 主连接，client 委托），按官方参考里的事件和字段演
 * （primary-websocket 参考、voice-websockets 与 live-delegation 指南，2026-12-21 读取；见 ../delegating-live/gpt-live.mjs 开头）。
 * 只监听 127.0.0.1 的系统分配端口。
 *
 *   const fake = await startFakeGptLive({ apiKey })
 *   fake.liveUrl                       ws://127.0.0.1:<port>/v1/live/sessions
 *   const s = await fake.nextSession()   下一个会话（session.start 被接受、回了 session.started 之后才 resolve）
 *   await fake.close()
 *
 * 会话 s 上的演法（时间是会话时间轴上的毫秒；主连接上的声音片段不带时间，转写片段带）：
 *   s.userSays(text, { startMs, ms, pieces })      session.input_transcript.delta
 *   s.agentAudio({ ms, voiced })                    session.output_audio.delta（只有 delta）
 *   s.agentText(delta, { startMs, endMs })          session.output_transcript.delta
 *   s.agentSays(text, { startMs, ms, pieces })
 *   s.delegate({ id, offsetMs })                    session.delegation.created（只有 delegation.id / type / target，不带任务文字）
 *   s.transcribeIncoming(pieces, { everyMs })       上行有声音频每累计 everyMs 就发下一段用户转写
 *   s.usage(seconds)   s.sendError({ type, code, message })   s.closeSession(reason)   s.terminate()
 *   记录：s.received、s.appends、s.audioMs、s.errors、s.config、s.muted、s.closedReason
 * 自动行为：session.start 按参考校验后回 session.started（带 expires_at）；commentary / thinking / instructions 按参考校验
 * （delegation_id 必须有、为 null 或已知的 client 委托；content 必填、最多 500 token）后回执；commentary 默认让“它”照着说
 * （autoSpeak）；mute / unmute 回执；session.close 回 session.closed 后断开。带查询参数的握手直接拒绝（文档：GPT-Live 不收查询参数）。
 */
import { startWsServer } from './ws-server.mjs'
import { tonePcm, splitText } from './fake-qwen-live.mjs'

export const FAKE_GPT_PATH = '/v1/live/sessions'
const SESSION_FIELDS = new Set(['model', 'instructions', 'audio', 'delegation', 'input', 'safety_identifier', 'speech_eagerness', 'store', 'triggers', 'client'])

/** 假服务器自己的 token 估计（和连接器的估法无关）：中日韩字符一个算 1，其余每 4 个字符算 1。 */
export function fakeTokens(text) {
  let wide = 0
  let other = 0
  for (const ch of String(text)) {
    if (/[\u2e80-\u9fff\uac00-\ud7ff\uff00-\uffef]/.test(ch)) wide += 1
    else other += 1
  }
  return wide + Math.ceil(other / 4)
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
  const evt = () => `evt_${++seq}`
  const s = {
    conn,
    request,
    id: `live_${Math.random().toString(36).slice(2, 10)}`,
    received: conn.received,
    started: false,
    config: null,
    rate: 24000,
    appends: [],
    errors: [],
    delegations: new Set(),
    audioMs: 0,
    muted: false,
    closedReason: null,
    autoSpeak: opts.autoSpeak !== false,
    transcribeQueue: [],
    transcribeEveryMs: 200,
    transcribeAcc: 0,

    error({ type = 'invalid_request_error', code = null, message = 'bad request', param = null, clientEventId } = {}) {
      const e = { type: 'error', event_id: evt(), error: { type, code, message, param, ...(clientEventId ? { client_event_id: clientEventId } : {}) } }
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

    agentAudio({ ms = 200, voiced = true } = {}) {
      conn.sendJson({ type: 'session.output_audio.delta', delta: tonePcm(ms, s.rate, { voiced }).toString('base64') })
    },

    agentText(delta, { startMs = s.audioMs, endMs = startMs + 200 } = {}) {
      conn.sendJson({ type: 'session.output_transcript.delta', event_id: evt(), delta, start_ms: Math.round(startMs), end_ms: Math.round(endMs) })
    },

    agentSays(text, { startMs = s.audioMs, ms = 800, pieces = 2 } = {}) {
      const parts = splitText(text, pieces)
      const step = ms / parts.length
      parts.forEach((p, i) => {
        s.agentAudio({ ms: step })
        s.agentText(p, { startMs: startMs + i * step, endMs: startMs + (i + 1) * step })
      })
    },

    delegate({ id = `del_${Math.random().toString(36).slice(2, 8)}`, offsetMs = s.audioMs } = {}) {
      s.delegations.add(id)
      conn.sendJson({ type: 'session.delegation.created', event_id: evt(), offset_ms: Math.round(offsetMs), delegation: { id, type: 'delegation', target: 'client' } })
      return id
    },

    transcribeIncoming(pieces, { everyMs = 200 } = {}) {
      s.transcribeQueue.push(...pieces)
      s.transcribeEveryMs = everyMs
    },

    usage(seconds = Math.round(s.audioMs / 1000)) {
      conn.sendJson({ type: 'session.usage.updated', event_id: evt(), usage: { seconds }, context_window: { usage_ratio: 0.02 } })
    },

    closeSession(reason = 'remote_hangup', { hangUp = true } = {}) {
      s.closedReason = reason
      conn.sendJson({
        type: 'session.closed', event_id: evt(), reason,
        usage: { seconds: Math.round(s.audioMs / 1000) },
        session: { id: s.id, model: s.config?.model, status: 'active', expires_at: 1788555600 },
      })
      if (hangUp) setTimeout(() => conn.close(1000, '').catch?.(() => {}), 10)
    },

    terminate() { conn.terminate() },
  }

  const validateStart = (m) => {
    const cfg = m.session
    if (!cfg || typeof cfg !== 'object') return 'session.start 缺少 session'
    for (const k of Object.keys(cfg)) if (!SESSION_FIELDS.has(k)) return `session.${k} 不是 Live 会话的字段`
    if (typeof cfg.model !== 'string' || !cfg.model) return 'session.model 必填'
    if (cfg.instructions != null && typeof cfg.instructions !== 'string') return 'instructions 必须是字符串'
    const f = cfg.audio?.format
    if (f !== undefined) {
      const ok = (f.type === 'audio/pcm' && [16000, 24000].includes(f.rate)) || (['audio/pcmu', 'audio/pcma'].includes(f.type) && f.rate === 8000)
      if (!ok) return `audio.format 不对：${JSON.stringify(f)}`
    }
    const v = cfg.audio?.output?.voice
    if (v !== undefined && typeof v !== 'string' && !(v && typeof v.id === 'string')) return 'audio.output.voice 不对'
    const d = cfg.delegation
    if (d != null) {
      if (!['client', 'responses', 'decisions'].includes(d.type)) return `delegation.type 不对：${d.type}`
      if (d.acknowledgement_delay_ms !== undefined && !(Number.isInteger(d.acknowledgement_delay_ms) && d.acknowledgement_delay_ms >= 0 && d.acknowledgement_delay_ms <= 800)) return 'acknowledgement_delay_ms 只能是 0 到 800 的整数'
    }
    if (cfg.speech_eagerness !== undefined && !['low', 'medium', 'high'].includes(cfg.speech_eagerness)) return 'speech_eagerness 不对'
    return null
  }

  conn.onJson((m) => {
    if (!m || typeof m.type !== 'string') return s.error({ message: '缺少 type' })
    if (!s.started && m.type !== 'session.start') {
      return s.error({ code: 'session_not_started', message: `第一条必须是 session.start，收到的是 ${m.type}`, clientEventId: m.event_id })
    }
    switch (m.type) {
      case 'session.start': {
        if (s.started) return s.error({ code: 'session_already_started', message: '会话已经开始了', clientEventId: m.event_id })
        if (opts.rejectStart) return s.error({ ...opts.rejectStart, clientEventId: m.event_id })
        const bad = validateStart(m)
        if (bad) return s.error({ code: 'invalid_value', message: bad, clientEventId: m.event_id })
        s.started = true
        s.config = m.session
        s.rate = m.session.audio?.format?.rate || 24000
        conn.sendJson({
          type: 'session.started', event_id: evt(), ...(m.event_id ? { client_event_id: m.event_id } : {}),
          session: {
            id: s.id, model: m.session.model, status: 'active', expires_at: 1788555600,
            instructions: m.session.instructions ?? null, speech_eagerness: m.session.speech_eagerness || 'medium', input: [],
            audio: { format: m.session.audio?.format || { type: 'audio/pcm', rate: 24000 }, output: { voice: m.session.audio?.output?.voice || 'marin' } },
            delegation: m.session.delegation ?? { type: 'client' },
          },
        })
        fake._sessionReady(s)
        return
      }
      case 'session.input_audio.append': {
        if (!isB64(m.audio)) return s.error({ code: 'invalid_audio', message: 'audio 必须是 base64', clientEventId: m.event_id })
        const pcm = Buffer.from(m.audio, 'base64')
        if (pcm.length % 2) return s.error({ code: 'invalid_audio', message: 'PCM 的字节数必须是偶数', clientEventId: m.event_id })
        const ms = (pcm.length / 2 / s.rate) * 1000
        const at = s.audioMs
        s.audioMs += ms
        if (peak(pcm) > 1000 && s.transcribeQueue.length) {
          s.transcribeAcc += ms
          if (s.transcribeAcc >= s.transcribeEveryMs) {
            s.transcribeAcc = 0
            conn.sendJson({ type: 'session.input_transcript.delta', event_id: evt(), delta: s.transcribeQueue.shift(), start_ms: Math.round(Math.max(0, at - s.transcribeEveryMs + ms)), end_ms: Math.round(at + ms) })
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
      case 'session.commentary.append':
      case 'session.thinking.append':
      case 'session.instructions.append': {
        const kind = m.type.split('.')[1]
        if (!('delegation_id' in m)) return s.error({ code: 'missing_required_parameter', param: 'delegation_id', message: 'delegation_id 必填（可以是 null）', clientEventId: m.event_id })
        if (m.delegation_id !== null && (typeof m.delegation_id !== 'string' || !s.delegations.has(m.delegation_id))) {
          return s.error({ code: 'invalid_value', param: 'delegation_id', message: `delegation_id 必须是已知的 client 委托：${m.delegation_id}`, clientEventId: m.event_id })
        }
        if (typeof m.content !== 'string') return s.error({ code: 'missing_required_parameter', param: 'content', message: 'content 必填', clientEventId: m.event_id })
        if (fakeTokens(m.content) > 500) return s.error({ code: 'string_above_max_length', param: 'content', message: 'content 超过 500 token', clientEventId: m.event_id })
        s.appends.push({ kind, delegationId: m.delegation_id, content: m.content, eventId: m.event_id ?? null })
        const at = Math.round(s.audioMs)
        conn.sendJson({ type: `${m.type.replace(/\.append$/, '')}.appended`, event_id: evt(), ...(m.event_id ? { client_event_id: m.event_id } : {}), start_ms: at, end_ms: at })
        if (kind === 'commentary' && s.autoSpeak && m.content) s.agentSays(m.content, { startMs: s.audioMs, ms: 800, pieces: 2 })
        return
      }
      case 'session.close': {
        s.closeSession('close_requested')
        return
      }
      default:
        return s.error({ code: 'unknown_event', message: `不认识的事件：${m.type}`, clientEventId: m.event_id })
    }
  })
  return s
}

/**
 * @param {{ apiKey?: string, autoSpeak?: boolean, rejectStart?: { type?, code?, message? } }} [opts]
 */
export async function startFakeGptLive(opts = {}) {
  const apiKey = opts.apiKey ?? 'sk-fake-gpt-live-0123456789'
  const ready = []
  const waiters = []
  const fake = {
    sessions: [],
    handshakes: [],
    _sessionReady(s) {
      const w = waiters.shift()
      if (w) { clearTimeout(w.timer); w.resolve(s) } else ready.push(s)
    },
  }
  const server = await startWsServer({
    handshake(request) {
      fake.handshakes.push(request)
      if (request.path !== FAKE_GPT_PATH) return { reject: 404, body: { error: { message: `Invalid URL (GET ${request.path})`, type: 'invalid_request_error' } } }
      if (Object.keys(request.query).length) return { reject: 400, body: { error: { message: 'GPT-Live does not accept query parameters', type: 'invalid_request_error' } } }
      if (request.headers.authorization !== `Bearer ${apiKey}`) return { reject: 401, body: { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } } }
      return null
    },
    onConnection(conn, request) {
      fake.sessions.push(createSession(conn, request, opts, fake))
    },
  })
  fake.url = server.url
  fake.liveUrl = `${server.url}${FAKE_GPT_PATH}`
  fake.server = server
  fake.nextSession = ({ timeoutMs = 2000 } = {}) => {
    if (ready.length) return Promise.resolve(ready.shift())
    return new Promise((resolve, reject) => {
      const w = { resolve, timer: setTimeout(() => reject(new Error(`等了 ${timeoutMs} 毫秒没等到 session.started`)), timeoutMs) }
      w.timer.unref?.()
      waiters.push(w)
    })
  }
  fake.close = () => server.close()
  return fake
}
