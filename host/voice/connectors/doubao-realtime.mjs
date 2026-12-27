/**
 * doubao-realtime 协议族：火山引擎 豆包实时音视频通话模型 Doubao-Seed-Realtime-1.0 的新协议（JSON 事件，WebSocket）。
 * 旧的二进制帧接口（/api/v3/realtime/dialogue）不做。依据见档案 doubao-seed-realtime.json 的 _evidence
 * （官方文档 2026-12-21 更新；事件样例取自文档站自己的 JSON 接口；没有用真实密钥跑过）。
 *
 * 和 OpenAI Realtime 像，但这些地方不一样（各处都按文档写，推断的地方标了“推断”）：
 *   - 鉴权只有一个 X-Api-Key 请求头（密钥在“豆包语音”控制台建，不一定和火山方舟的通用）
 *   - 第一条是 session.create（session.model 固定 '1.3.0.0'），服务器回 session.created；厂商特有的设置放在
 *     和 session 并列的 extension 对象里（asr / tts / dialog）
 *   - 输出格式不写就是 Ogg Opus，所以一定要写 pcm_s16le；输入只收 16 kHz
 *   - 没有 response.create：函数结果回完（role 为 tool 的条目，并行的调用要一次回齐）模型自己接着说
 *   - 没有 speech_started / speech_stopped：用户转写的 started 当作开口，completed（模型判定说完了）当作说完；
 *     服务器发 response.canceled 表示用户开口打断了它（真全双工，打不打断由模型判断）
 *   - 音频要按真实时间的节奏送（20 毫秒一包），麦克风关掉时要发 input_audio_mute.commit，打开时发 unmute，
 *     否则服务器超时。连接器还会在 400 毫秒收不到音频时自己补发静音事件（例如没有回声消除、它说话时外面不送麦克风）
 *   - 让它说一句给定的话只有“照念”：speech_text_buffer.replacement.append 给字，.commit 开念（只有 speech_text_buffer.commit 的
 *     那条是开场打招呼用的）。带哪些字段、对话中途能不能用是推断。所以 say 一律照念，capabilities.verbatim 为 true、rephrases 为 false：
 *     叫它“用自己的话说说”，它会把这句吩咐也念出来
 *   - note：conversation.item.create 要求用户和助手成对写，所以写成一问一答（用户：“【后台·仅供了解】…”，
 *     助手：“知道了。”），不出声（推断）
 *   - 结束时先发 session.close 等 session.closed，再断开（直接断开服务器记一条 ContextCanceled）
 */
import {
  VoiceEmitter, voiceError, codesIn, frontTools, pcmToBase64, base64ToPcm, pcmMs, summarizeForDebug,
} from './base.mjs'
import { openSocket, dialOf } from './socket.mjs'
import { redactSecrets } from '../../models/providers.mjs'

export const NOTE_PREFIX = '【后台·仅供了解】'
const SAY_PREFIX = '【后台·说给用户】'

/** 照念之前去掉“说给用户”的前缀（语音前台在不照念的时候会加上；这一家只能照念，前缀不能念出来）。 */
function speakable(text) {
  return String(text ?? '').split('\n').map((line) => (line.startsWith(SAY_PREFIX) ? line.slice(SAY_PREFIX.length) : line)).join('\n').trim()
}

const DEFAULTS = Object.freeze({
  model: '1.3.0.0',
  configTimeoutMs: 10_000,
  connectTimeoutMs: 15_000,
  autoMuteMs: 400,          // 这么久收不到麦克风帧就补发 input_audio_mute.commit
  turnAnswerMs: 3000,       // 用户说完后这么久没有回应，就认为这句不是对它说的
  closeWaitMs: 1000,        // 发了 session.close 等 session.closed 的时间
  noteAck: '知道了。',
  extension: null,          // 原样放进 session.create 的 extension（asr / tts / dialog）
})

/** session.create 的内容。纯函数，测试直接调用。 */
export function buildCreate(q, { profile, instructions, voice, tools, sessionId }) {
  const session = {
    model: profile.model || q.model,
    ...(sessionId ? { id: sessionId } : {}),
    instructions,
    audio: {
      input: { format: { type: 'pcm', rate: profile.audio.inputRate } },
      output: { format: { type: 'pcm_s16le', rate: profile.audio.outputRate }, ...(voice ? { voice } : {}), speed: 0, loudness: 0 },
    },
    tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters })),
  }
  const msg = { type: 'session.create', session }
  if (q.extension && typeof q.extension === 'object') msg.extension = structuredClone(q.extension)
  return msg
}

/** error 事件 → contract 的错误码。文档的规矩：5 开头的码可以重连，4 开头的停下来改配置。 */
export function classifyDoubaoError(error = {}) {
  const code = String(error.code ?? error.status_code ?? '')
  const message = String(error.message ?? '')
  const all = `${code} ${error.type ?? ''} ${message}`
  if (code === '45000003' || /abnormal silence/i.test(message)) return { code: 'VOICE_CONNECT', reason: 'idle', fatal: true }
  if (/ExceededConcurrentDurationLimit|concurren/i.test(all)) return { code: 'VOICE_CONNECT', reason: 'rate', fatal: true }
  if (/unauthori|forbidden|api.?key|invalid.?key|permission|鉴权|密钥|未开通|not activated/i.test(all)) return { code: 'VOICE_AUTH', reason: 'auth', fatal: true }
  if (/InvalidSpeaker/i.test(all)) return { code: 'VOICE_CONFIG', reason: 'voice', fatal: true }
  if (/^5/.test(code)) return { code: 'VOICE_CONNECT', reason: 'server', fatal: true }
  return { code: 'VOICE_PROTOCOL', reason: 'protocol', fatal: false }
}

export async function connect({ profile, credentials, instructions = '', voice, signal, WebSocketImpl, url, debug }) {
  const q = { ...DEFAULTS, ...structuredClone(profile.session?.quirks || {}) }
  const tools = frontTools(q.toolNames)
  const secrets = credentials?.secrets || [credentials?.apiKey].filter(Boolean)
  const redact = (s) => redactSecrets(String(s ?? ''), secrets)
  const dial = dialOf({ profile, credentials, url }, { endpoint: 'realtime', headers: { ...q.extraHeaders, 'X-Api-Key': '$key' } })
  const socket = await openSocket({ ...dial, WebSocketImpl, signal, secrets, timeoutMs: q.connectTimeoutMs })

  const emitter = new VoiceEmitter()
  const emit = (type, payload) => emitter.emit(type, payload)
  const { inputRate, outputRate } = profile.audio
  const startedAt = Date.now()

  // ── 状态 ──
  let configured = false
  let closed = false
  let closeEmitted = false
  let closingByClient = false
  let closeReason = 'client'
  let sessionId = null
  let muted = false       // 调用方要求的静音
  let wireMuted = false   // 已经告诉服务器“麦克风关着”
  let muteTimer = null
  let speaking = false    // 文档的状态机：response.created → SPEAKING，canceled / done → LISTENING
  let current = null      // { questionId, responseId, itemId, text, audioBytes, started, textFinal, dropped }
  let userSpeaking = false
  let lastUserItem = null
  let clientCancelAt = 0
  let playbackEndsAt = 0
  let sayTimer = null
  let seq = 0
  const turns = new Map() // 用户转写的 item_id → { text, final, emitted, timer }
  let pendingTurn = null  // 转写定稿、等回应的那一句
  const sayQueue = []
  /** 一次 function_call_arguments.done 里的调用要一起回 */
  const batches = []      // { calls: [{ callId, canonical, resolution }], sent }
  const callIndex = new Map()

  const send = (msg) => {
    if (closed && msg.type !== 'session.close') return false
    if (msg.type !== 'input_audio_buffer.append') {
      try { debug?.('out', summarizeForDebug(msg)) } catch {}
    }
    return socket.sendJson(msg)
  }

  // ── 麦克风：静音事件 ──
  function wireMute(value) {
    if (closed || wireMuted === value) return
    wireMuted = value
    send({ type: value ? 'input_audio_mute.commit' : 'input_audio_unmute.commit' })
  }
  function armAutoMute() {
    clearTimeout(muteTimer)
    if (!q.autoMuteMs || closed) return
    muteTimer = setTimeout(() => wireMute(true), q.autoMuteMs)
    muteTimer.unref?.()
  }

  // ── 用户这一句 ──
  function turn(itemId) {
    let t = turns.get(itemId)
    if (!t) turns.set(itemId, (t = { text: '', final: false, emitted: false, timer: null }))
    return t
  }
  function emitTurn(itemId, addressed) {
    const t = turns.get(itemId)
    if (!t || t.emitted || !t.final) return
    t.emitted = true
    clearTimeout(t.timer)
    if (pendingTurn === itemId) pendingTurn = null
    emit('user_turn', { turnId: itemId, text: t.text, addressed })
  }

  // ── 照念（say）的排队：等它没在说、用户没在说、上一句估计放完 ──
  function scheduleSay() {
    clearTimeout(sayTimer)
    sayTimer = null
    if (!sayQueue.length || closed || !configured) return
    if (speaking || userSpeaking) return
    const wait = playbackEndsAt - Date.now()
    if (wait > 0) {
      sayTimer = setTimeout(scheduleSay, wait)
      sayTimer.unref?.()
      return
    }
    const text = sayQueue.splice(0).join('\n')
    send({ type: 'speech_text_buffer.replacement.append', event_id: `hammock_say_${++seq}`, text })
    send({ type: 'speech_text_buffer.replacement.commit', event_id: `hammock_say_${++seq}` })
  }

  // ── 它说的话 ──
  // 一次回应：response.created 只带 question_id，音频和文字事件带 question_id 和 response_id，所以先按 question_id 对
  const droppedIds = new Set() // 被打断的回应：之后漏过来的声音和文字作废
  function newResponse(qid, rid) {
    current = { questionId: qid, responseId: rid, itemId: qid || rid || `resp_local_${++seq}`, text: '', audioBytes: 0, started: false, stopped: false, textFinal: false, dropped: false, ended: false }
    return current
  }
  function isDropped(msg) {
    return (msg.question_id && droppedIds.has(msg.question_id)) || (msg.response_id && droppedIds.has(msg.response_id))
  }
  function ensureCurrent(msg) {
    const qid = msg.question_id || null
    const rid = msg.response_id || null
    const c = current
    if (c && !c.ended) {
      const otherQuestion = qid && c.questionId && qid !== c.questionId
      const otherResponse = rid && c.responseId && rid !== c.responseId && !(qid && qid === c.questionId)
      if (!otherQuestion && !otherResponse) {
        if (qid && !c.questionId) c.questionId = qid
        if (rid && !c.responseId) c.responseId = rid
        return c
      }
    }
    return newResponse(qid, rid)
  }
  function startSpeech(c) {
    if (c.started) return
    c.started = true
    emit('agent_speech', { phase: 'start', itemId: c.itemId })
  }
  function stopSpeech(c) {
    if (!c || !c.started || c.stopped) return
    c.stopped = true
    emit('agent_speech', { phase: 'stop', itemId: c.itemId })
  }
  function finishText(c, text) {
    if (!c || c.textFinal) return
    if (typeof text === 'string' && text) c.text = text
    if (!c.text) return
    c.textFinal = true
    emit('agent_text', { text: c.text, final: true, itemId: c.itemId })
  }
  function dropCurrent() {
    const c = current
    if (!c) return null
    c.dropped = true
    c.ended = true
    if (c.questionId) droppedIds.add(c.questionId)
    if (c.responseId) droppedIds.add(c.responseId)
    finishText(c)
    stopSpeech(c)
    return c
  }
  function endResponse() {
    if (current) {
      finishText(current)
      stopSpeech(current)
      current.ended = true
    }
    speaking = false
    scheduleSay()
  }

  // ── 函数调用 ──
  function sendBatch(b) {
    if (b.sent || b.calls.some((c) => !c.resolution)) return
    b.sent = true
    const items = b.calls.map((c) => {
      const { status, text } = c.resolution
      let out
      if (c.canonical === 'delegate' && status === 'accepted') {
        out = { status: 'accepted', note: text || '已经交给电脑去做了。简短地应一声就行，不要说已经做完；做完以后会直接播报结果。' }
      } else if (status === 'accepted') {
        out = { status: 'accepted' }
      } else {
        out = { status: 'rejected', reason: text || '现在做不了。' }
      }
      return { call_id: c.callId, role: 'tool', content: [{ type: 'input_text', text: JSON.stringify(out) }] }
    })
    send({ type: 'conversation.item.create', items })
  }
  function handleCalls(list) {
    const b = { calls: [], sent: false }
    for (const it of list || []) {
      if (!it?.call_id || callIndex.has(it.call_id)) continue
      const c = { callId: it.call_id, name: it.name, canonical: tools.fromWire(it.name), resolution: null }
      b.calls.push(c)
      callIndex.set(c.callId, { call: c, batch: b })
    }
    if (!b.calls.length) return
    batches.push(b)
    const turnId = lastUserItem || undefined
    for (const c of b.calls) {
      const raw = (list.find((x) => x.call_id === c.callId) || {}).arguments
      let args
      try {
        args = typeof raw === 'string' ? (raw.trim() ? JSON.parse(raw) : {}) : (raw || {})
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('不是对象')
      } catch {
        c.resolution = { status: 'rejected', text: '参数不是合法的 JSON 对象，请重新调用。', auto: true }
        emit('error', { code: 'VOICE_PROTOCOL', message: `函数 ${c.name} 的参数不是合法的 JSON：${redact(raw).slice(0, 120)}`, fatal: false })
        continue
      }
      if (c.canonical === 'delegate') {
        const request = typeof args.request === 'string' ? args.request.trim() : ''
        if (!request) { c.resolution = { status: 'rejected', text: 'request 是空的：请把用户的意思写成完整的一句话再调用。', auto: true }; continue }
        emit('delegate', { id: c.callId, request, mode: args.mode === 'guide' ? 'guide' : 'act', ...(turnId ? { turnId } : {}) })
      } else if (c.canonical === 'stop') {
        c.resolution = { status: 'accepted', auto: true }
        emit('stop', { id: c.callId })
      } else if (c.canonical === 'end_conversation') {
        c.resolution = { status: 'accepted', auto: true }
        emit('end', { id: c.callId })
      } else {
        c.resolution = { status: 'rejected', text: `没有叫 ${c.name} 的函数。`, auto: true }
        emit('error', { code: 'VOICE_PROTOCOL', message: `模型调用了不认识的函数：${c.name}`, fatal: false })
      }
    }
    sendBatch(b)
  }

  // ── 服务器事件 ──
  let onConfigured = null
  let onConfigFailed = null
  let limitHit = false

  function handle(msg) {
    if (!msg || typeof msg !== 'object') return
    if (msg.type !== 'response.output_audio.delta') {
      try { debug?.('in', summarizeForDebug(msg)) } catch {}
    }
    switch (msg.type) {
      case 'session.created':
        sessionId = msg.session?.id || sessionId
        if (!configured) { configured = true; onConfigured?.() }
        break
      case 'session.updated':
        break
      case 'error': {
        const e = msg.error || msg
        const cls = classifyDoubaoError(e)
        const text = redact(e.message || e.code || '未知错误')
        const what = e.code || e.type || 'error' // 有的只写了 type
        const codes = codesIn(e)
        if (!configured) {
          const prefix = cls.code === 'VOICE_AUTH' ? '密钥或开通的问题' : cls.reason === 'voice' ? '音色不对' : '会话配置被拒绝'
          onConfigFailed?.(voiceError(cls.code, `${prefix}（${what}）：${text}`, { serverCode: e.code, codes, reason: cls.reason }))
          break
        }
        if (cls.reason === 'idle') limitHit = true
        emit('error', { code: cls.code, codes, message: `服务器报错（${what}）：${text}`, fatal: cls.fatal, reason: cls.reason })
        break
      }
      case 'conversation.item.input_audio_transcription.started': {
        userSpeaking = true
        if (msg.item_id) turn(msg.item_id)
        // 上一句定稿后一直没等到回应：那句不是对它说的
        if (pendingTurn && pendingTurn !== msg.item_id) emitTurn(pendingTurn, false)
        emit('user_speech', { phase: 'start' })
        break
      }
      case 'conversation.item.input_audio_transcription.delta': {
        if (!msg.item_id) break
        const t = turn(msg.item_id)
        if (t.final) break
        t.text += String(msg.delta ?? '')
        emit('user_text', { text: t.text, final: false, itemId: msg.item_id, turnId: msg.item_id })
        break
      }
      case 'conversation.item.input_audio_transcription.completed':
      case 'conversation.item.input_audio_transcription.failed': {
        if (!msg.item_id) break
        const t = turn(msg.item_id)
        if (t.final) break
        if (typeof msg.transcript === 'string') t.text = msg.transcript
        t.final = true
        lastUserItem = msg.item_id
        if (userSpeaking) { userSpeaking = false; emit('user_speech', { phase: 'stop' }) }
        emit('user_text', { text: t.text, final: true, itemId: msg.item_id, turnId: msg.item_id })
        pendingTurn = msg.item_id
        t.timer = setTimeout(() => emitTurn(msg.item_id, false), q.turnAnswerMs)
        t.timer.unref?.()
        scheduleSay()
        break
      }
      case 'response.created': {
        speaking = true
        newResponse(msg.question_id || null, msg.response_id || null)
        if (pendingTurn) emitTurn(pendingTurn, true)
        break
      }
      case 'response.output_audio.started':
        if (!isDropped(msg)) ensureCurrent(msg)
        break
      case 'response.output_audio.delta': {
        if (isDropped(msg)) break
        const c = ensureCurrent(msg)
        if (c.dropped) break
        const pcm = base64ToPcm(msg.delta)
        if (!pcm.length) break
        startSpeech(c)
        c.audioBytes += pcm.length
        playbackEndsAt = Math.max(playbackEndsAt, Date.now()) + pcmMs(pcm.length, outputRate)
        emit('agent_audio', { pcm, itemId: c.itemId })
        break
      }
      case 'response.output_audio.done':
        if (!isDropped(msg)) stopSpeech(ensureCurrent(msg))
        break
      case 'response.output_text.delta': {
        if (isDropped(msg)) break
        const c = ensureCurrent(msg)
        if (c.dropped || c.textFinal) break
        c.text += String(msg.delta ?? '')
        emit('agent_text', { text: c.text, final: false, itemId: c.itemId })
        break
      }
      case 'response.output_text.done': {
        if (isDropped(msg)) break
        const c = ensureCurrent(msg)
        if (!c.dropped) finishText(c, msg.text)
        break
      }
      case 'response.function_call_arguments.done':
        handleCalls(msg.items || (msg.call_id ? [msg] : []))
        break
      case 'response.canceled':
      case 'response.cancelled': {
        const c = current && !current.ended ? dropCurrent() : null
        speaking = false
        playbackEndsAt = 0
        // 我们自己刚发过 response.cancel 的，不算服务器判定的打断
        if (Date.now() - clientCancelAt > 2000) emit('interrupted', c?.itemId ? { itemId: c.itemId } : {})
        clientCancelAt = 0
        scheduleSay()
        break
      }
      case 'response.done': {
        const usage = msg.response?.usage
        if (usage) emit('usage', { vendor: profile.vendor, model: profile.model, responseId: current?.responseId ?? null, ...usage })
        endResponse()
        break
      }
      case 'session.closed':
        onSessionClosed?.()
        break
      default:
        break
    }
  }

  // ── 关闭 ──
  let onSessionClosed = null
  const onAbortLater = () => { api.close('aborted') }
  function finish({ code, reason }) {
    if (closeEmitted) return
    closeEmitted = true
    closed = true
    clearTimeout(muteTimer)
    clearTimeout(sayTimer)
    for (const t of turns.values()) clearTimeout(t.timer)
    signal?.removeEventListener('abort', onAbortLater)
    emit('close', { code, reason })
  }

  socket.onJson(handle)
  socket.onError((err) => {
    if (!configured) return
    emit('error', { code: err.code || 'VOICE_PROTOCOL', message: redact(err.message), fatal: false })
  })

  // ── 建会话 ──
  await new Promise((resolve, reject) => {
    let done = false
    const settle = (fn, v) => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      offClose()
      onConfigured = null
      onConfigFailed = null
      fn(v)
    }
    const fail = (err) => {
      settle(reject, err)
      closed = true
      socket.close(1000, 'config failed').catch(() => {})
    }
    onConfigured = () => settle(resolve)
    onConfigFailed = fail
    const onAbort = () => fail(voiceError('VOICE_CONNECT', '连接被取消', { aborted: true }))
    signal?.addEventListener('abort', onAbort, { once: true })
    const offClose = socket.onClose((info) => {
      const why = redact(info.reason || '')
      const auth = /auth|api.?key|unauthori|forbidden|密钥|鉴权/i.test(why)
      closed = true
      settle(reject, voiceError(auth ? 'VOICE_AUTH' : 'VOICE_CONNECT', `会话建立之前连接就断了（关闭码 ${info.code}${why ? `，${why}` : ''}）`, { closeCode: info.code }))
    })
    const timer = setTimeout(() => fail(voiceError('VOICE_PROTOCOL', `${Math.round(q.configTimeoutMs / 1000)} 秒没等到 session.created`)), q.configTimeoutMs)
    timer.unref?.()
    send(buildCreate(q, { profile, instructions: String(instructions ?? ''), voice, tools: tools.specs, sessionId: q.sessionId }))
  })

  socket.onClose((info) => {
    const max = Number(profile.session?.maxMinutes)
    const limit = limitHit || (max > 0 && (Date.now() - startedAt) / 60000 >= max - 0.5)
    if (!closeEmitted && !closingByClient) {
      emit('error', {
        code: 'VOICE_CONNECT',
        message: limit ? '服务器因为太久没有交互或到了时长上限断开了连接' : `连接被服务器断开（关闭码 ${info.code}${info.reason ? `，${redact(info.reason)}` : ''}）`,
        fatal: true,
        reason: limit ? 'limit' : 'dropped',
      })
    }
    finish({ code: info.code, reason: closingByClient ? closeReason : limit ? 'limit' : info.code === 1006 ? 'network' : 'server' })
  })
  signal?.addEventListener('abort', onAbortLater, { once: true })
  armAutoMute()

  const api = {
    profile,
    audio: { inputRate, outputRate },
    /** 服务器给的会话编号（等于旧接口的 dialog id；断线后带上它可以续上，见 quirks.sessionId）。 */
    get sessionId() { return sessionId },
    /** 这个连接器不发画面（档案没有 capabilities.vision）：按约定 video 为 null，开关和送帧都不做事。 */
    video: null,
    setVideo() {},
    appendVideo() {},
    appendAudio(pcm) {
      if (closed || muted || !pcm?.length) return
      if (wireMuted) wireMute(false)
      send({ type: 'input_audio_buffer.append', audio: pcmToBase64(pcm) })
      armAutoMute()
    },
    setMuted(value) {
      muted = Boolean(value)
      if (muted) { clearTimeout(muteTimer); wireMute(true) }
      else armAutoMute()
    },
    say({ text } = {}) {
      // 这一家只能照念（verbatim 参数无论真假都照念）；语音前台不照念时会加“说给用户”的前缀，念之前去掉
      const t = speakable(text)
      if (!t || closed) return
      sayQueue.push(t)
      scheduleSay()
    },
    note({ text } = {}) {
      const t = String(text ?? '').trim()
      if (!t || closed) return
      const id = `hammock_note_${++seq}`
      send({
        type: 'conversation.item.create',
        items: [
          { id: `${id}_u`, type: 'message', role: 'user', content: [{ type: 'input_text', text: t.startsWith(NOTE_PREFIX) ? t : `${NOTE_PREFIX}${t}` }] },
          { id: `${id}_a`, type: 'message', role: 'assistant', content: [{ type: 'input_text', text: q.noteAck }] },
        ],
      })
    },
    resolve(id, { status = 'accepted', text } = {}) {
      const entry = callIndex.get(id)
      if (!entry || entry.batch.sent || closed) return
      const { call, batch } = entry
      if (call.resolution && !call.resolution.auto) return
      call.resolution = { status: status === 'rejected' ? 'rejected' : 'accepted', text: text ? String(text) : undefined }
      sendBatch(batch)
    },
    interrupt() {
      // 没有截断（capabilities.truncate 为 false）：只让它停下正在说的这一句
      if (closed) return
      if (speaking) {
        clientCancelAt = Date.now()
        send({ type: 'response.cancel' })
      }
      dropCurrent()
      playbackEndsAt = 0
    },
    async close(reason = 'client') {
      if (closeEmitted) return
      closingByClient = true
      closeReason = String(reason || 'client')
      clearTimeout(muteTimer)
      clearTimeout(sayTimer)
      // 先 session.close，等 session.closed（最多 closeWaitMs），再断开
      if (!closed) {
        const closedAck = new Promise((r) => { onSessionClosed = r })
        send({ type: 'session.close', event_id: `hammock_close_${++seq}` })
        closed = true
        const t = setTimeout(() => onSessionClosed?.(), q.closeWaitMs)
        await closedAck
        clearTimeout(t)
      }
      await socket.close(1000, closeReason.slice(0, 60)).catch(() => {})
      finish({ code: 1000, reason: closeReason })
    },
    on(type, listener) {
      return emitter.on(type, listener)
    },
  }
  return api
}
