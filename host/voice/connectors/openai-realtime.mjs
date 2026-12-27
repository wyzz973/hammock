/**
 * openai-realtime 协议族：OpenAI Realtime（GA，WebSocket）以及事件名相近的几家。
 *
 * 一份实现，各家的差异集中在下面的 VENDORS 表里（档案的 session.quirks 可以逐项覆盖），不在处理逻辑里到处判断厂商。用哪一种说法看档案的
 * session.dialect，没写就看 vendor：别的厂商照着其中一种做的，写上是哪一种就能接。
 *   openai     OpenAI Realtime GA（gpt-realtime-2.1 / -mini）。会话配置是 GA 的嵌套形态（session.type 'realtime'、
 *              audio.input / audio.output），事件名是 GA 的（response.output_audio.delta 等）
 *   xai        xAI Grok Voice。声称兼容 OpenAI Realtime：voice / instructions / turn_detection 平铺在 session 下，
 *              音频格式嵌套；用户转写的增量叫 ...transcription.updated，给的是累计文本；有 force_message（照念）
 *   dashscope  阿里百炼 qwen-audio-3.1-realtime（不声称兼容）：旧版 beta 的平铺配置和事件名（response.audio.delta），
 *              输入 16 kHz、输出 24 kHz，函数定义套一层 function，用户转写增量是 text（已定）+ stash（待定），
 *              smart_turn 模式下 speech_stopped 的 reason 为 turn_invalid 表示这句不用回应；不支持截断
 *   stepfun    阶跃 stepaudio-3-realtime（不声称兼容）：beta 命名，格式值是 'pcm16'，只有转写定稿没有增量，
 *              函数参数增量的字段叫 arguments；不支持截断；response.done 里没有用量
 *   openai-beta  OpenAI Realtime GA 之前的写法：平铺配置、beta 事件名，函数定义不套 function。自己搭的服务很多还是这一种
 * 别名表 EVENT_ALIASES 把 beta 事件名折算成 GA 名，所以几家共用同一套处理。依据见各档案的 _evidence。
 *
 * 和 VoiceSession 的对应（contract“语音前台”一节）：
 *   appendAudio → input_audio_buffer.append（静音时不送）
 *   say  → 等它空下来（没有回应在生成、用户没在说、刚说完的话没在等自动回应、上一句估计已经放完）再写一条
 *          “【后台·说给用户】…”的消息并请求一次回应；连续几次 say 合并成一次回应。消息在发 response.create 前一刻
 *          才写进对话，免得用户插话时被自动回应提前说掉一半、之后又说一遍
 *   note → 马上写一条“【后台·仅供了解】…”的消息，不请求回应（这几家都能只写不说）
 *          前缀语音前台已经加过时不再加（见 withPrefix）
 *   函数调用 → 参数完整（arguments.done / output_item.done / response.done 里任一个先到）后发 delegate、stop、end；
 *          stop 和 end 由连接器自己回“已受理”
 *   resolve → 在发起调用的那个回应结束后写 function_call_output。按官方的“异步函数调用”做法，函数结果可以晚到、
 *          对话照常进行，结果到了再请求回应；所以“已受理”只写结果、不请求回应——它在调用的同一个回应里已经应过
 *          一声了（官方叫 preamble），再请求一次就会为同一件事说两遍。真正的结果晚些由 say 带来。
 *          只有那个回应里它一个字没说、或者是“拒绝”时，才请求一次回应
 *   interrupt → 回应还在生成就 response.cancel；档案的 capabilities.truncate 为 true 时按已放出的毫秒数发
 *          conversation.item.truncate（WebSocket 下这是客户端的责任；不超过已经收到的音频长度，否则服务器报错）
 *   setMuted → 不送音频
 *   user_turn → 用户这一句已提交、转写定稿、并且随后有回应被创建时发（addressed 为 true）；
 *          smart_turn 判定这句不用回应（turn_invalid）时发 addressed 为 false。转写和回应谁先到都行
 */
import {
  VoiceEmitter, voiceError, codesIn, frontTools, pcmToBase64, base64ToPcm, pcmMs, summarizeForDebug,
} from './base.mjs'
import { openSocket, dialOf } from './socket.mjs'
import { BEARER } from './fill.mjs'
import { redactSecrets } from '../../models/providers.mjs'

/** 消息前缀：和语音前台写给模型的说明一致（host/voice/front/instructions.mjs）。 */
export const SAY_PREFIX = '【后台·说给用户】'
export const NOTE_PREFIX = '【后台·仅供了解】'

/** 加前缀；语音前台已经加过（它的 speakText / noteText）就不再加，免得出现两层。 */
function withPrefix(prefix, text) {
  return text.startsWith(SAY_PREFIX) || text.startsWith(NOTE_PREFIX) ? text : `${prefix}${text}`
}

/** 旧版 beta 事件名 → GA 事件名。几家的事件都先折算一遍。 */
const EVENT_ALIASES = Object.freeze({
  'response.audio.delta': 'response.output_audio.delta',
  'response.audio.done': 'response.output_audio.done',
  'response.audio_transcript.delta': 'response.output_audio_transcript.delta',
  'response.audio_transcript.done': 'response.output_audio_transcript.done',
  'response.text.delta': 'response.output_text.delta',
  'response.text.done': 'response.output_text.done',
  'conversation.item.created': 'conversation.item.added',
  'response.canceled': 'response.cancelled',
  // 百炼 smart_turn 模式下的“嗯”“啊”一类，不进上下文，只当作一句不用回应的话
  'conversation.item.ambient_audio_transcription.delta': 'conversation.item.input_audio_transcription.delta',
  'conversation.item.ambient_audio_transcription.completed': 'conversation.item.input_audio_transcription.completed',
})

/**
 * 各家的差异。档案的 session.quirks 浅合并在上面（对象字段整体替换）。
 *   sessionShape   'ga' | 'grok' | 'flat'       会话配置的形态（见 buildSession）
 *   toolShape      'flat' | 'nested'            函数定义平铺，还是套一层 { type:'function', function:{...} }
 *   transcript     'delta' | 'cumulative' | 'stash' | 'final'   用户转写的增量怎么拼（final：只有定稿）
 *   transcription  会话配置里打开用户转写的那一段（各家形态不同）；null 不写
 *   turnDetection  轮次检测（优先语义式，其次服务器的语音活动检测）
 *   audioFormat    flat 形态的 input_audio_format / output_audio_format 的值
 *   modalities     flat 形态的 modalities
 *   noteRole       say / note 写进对话的消息用什么角色
 *   verbatim       say({ verbatim:true }) 的做法：null（做不到，忽略）| 'force_message'（xAI 的照念条目）
 *   cancelWithId   response.cancel 带不带 response_id（只有 OpenAI 的文档写了这个字段）
 *   reasoningEffort  推理档位（只有支持的模型才写）
 *   createdWaitMs  等 session.created 的时间，等不到也发会话配置
 *   configTimeoutMs  等会话配置被接受（session.updated）的时间
 *   autoResponseMs   用户说完以后等服务器自动回应的时间，过了还没回应才让排队的 say 出声
 *   toolNames      函数改名（见 base.mjs 的 frontTools）
 *   extraSession   浅合并进会话配置的厂商字段
 *   extraHeaders   握手时多带的请求头
 */
export const VENDORS = Object.freeze({
  openai: Object.freeze({
    sessionShape: 'ga',
    toolShape: 'flat',
    transcript: 'delta',
    transcription: { model: 'gpt-transcribe', languages: ['zh', 'en'] },
    turnDetection: { type: 'semantic_vad', eagerness: 'auto', create_response: true, interrupt_response: true },
    noteRole: 'system',
    verbatim: null,
    cancelWithId: true,
  }),
  xai: Object.freeze({
    sessionShape: 'grok',
    toolShape: 'flat',
    transcript: 'cumulative',
    transcription: { model: 'grok-transcribe' },
    turnDetection: { type: 'server_vad' },
    noteRole: 'user',
    verbatim: 'force_message',
  }),
  dashscope: Object.freeze({
    sessionShape: 'flat',
    toolShape: 'nested',
    transcript: 'stash',
    transcription: {},
    turnDetection: { type: 'smart_turn_v2' },
    audioFormat: 'pcm',
    modalities: ['text', 'audio'],
    noteRole: 'system',
    verbatim: null,
  }),
  stepfun: Object.freeze({
    sessionShape: 'flat',
    toolShape: 'nested',
    transcript: 'final',
    transcription: null,
    turnDetection: { type: 'server_vad', prefix_padding_ms: 300, silence_duration_ms: 600 },
    audioFormat: 'pcm16',
    modalities: ['text', 'audio'],
    noteRole: 'system',
    verbatim: null,
  }),
  'openai-beta': Object.freeze({
    sessionShape: 'flat',
    toolShape: 'flat',
    transcript: 'delta',
    transcription: { model: 'whisper-1' },
    turnDetection: { type: 'server_vad' },
    audioFormat: 'pcm16',
    modalities: ['text', 'audio'],
    noteRole: 'system',
    verbatim: null,
    extraHeaders: { 'OpenAI-Beta': 'realtime=v1' },
  }),
})

const COMMON_DEFAULTS = Object.freeze({
  createdWaitMs: 2000,
  configTimeoutMs: 10_000,
  autoResponseMs: 1200,
  connectTimeoutMs: 15_000,
  placeholderMs: 5000,
})

/** 档案 → 这次会话用的差异表。 */
export function vendorQuirks(profile) {
  const name = profile.session?.dialect ?? profile.vendor
  if (!Object.hasOwn(VENDORS, name)) {
    throw voiceError('VOICE_CONFIG', `语音档案 ${profile.id}：openai-realtime 协议族没有 ${name} 这种说法（session.dialect 写 ${Object.keys(VENDORS).join('、')} 里的一种）`)
  }
  return { ...COMMON_DEFAULTS, ...structuredClone(VENDORS[name]), ...structuredClone(profile.session?.quirks || {}) }
}

function toolDefs(specs, shape) {
  return specs.map((t) => (shape === 'nested'
    ? { type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }
    : { type: 'function', name: t.name, description: t.description, parameters: t.parameters }))
}

/** 会话配置（session.update 的 session）。纯函数，测试直接调用。 */
export function buildSession(q, { profile, instructions, language: locale, voice, tools, textOnly = false }) {
  const { inputRate, outputRate } = profile.audio
  const language = locale?.split('-')[0] // 这几家都只认 zh、en，不认 en-US
  const defs = toolDefs(tools, q.toolShape)
  let session
  if (q.sessionShape === 'ga') {
    let transcription = null
    if (q.transcription) {
      transcription = { ...q.transcription }
      if (Array.isArray(transcription.languages)) {
        transcription.languages = [...new Set([language, ...transcription.languages].filter(Boolean))]
      } else if (language && transcription.language === undefined) {
        transcription.language = language
      }
    }
    session = {
      type: 'realtime',
      instructions,
      output_modalities: [textOnly ? 'text' : 'audio'],
      audio: {
        input: { format: { type: 'audio/pcm', rate: inputRate }, transcription, turn_detection: q.turnDetection ?? null },
        output: { format: { type: 'audio/pcm', rate: outputRate }, ...(voice ? { voice } : {}) },
      },
      tools: defs,
      tool_choice: 'auto',
    }
    if (q.noiseReduction) session.audio.input.noise_reduction = q.noiseReduction
    if (q.reasoningEffort) session.reasoning = { effort: q.reasoningEffort }
  } else if (q.sessionShape === 'grok') {
    const transcription = q.transcription
      ? { ...q.transcription, ...(language && !q.transcription.language_hint ? { language_hint: language } : {}) }
      : null
    session = {
      instructions,
      ...(voice ? { voice } : {}),
      turn_detection: q.turnDetection ?? null,
      audio: {
        input: { format: { type: 'audio/pcm', rate: inputRate }, ...(transcription ? { transcription } : {}) },
        output: { format: { type: 'audio/pcm', rate: outputRate } },
      },
      tools: defs,
    }
    if (q.reasoningEffort) session.reasoning = { effort: q.reasoningEffort }
  } else if (q.sessionShape === 'flat') {
    session = {
      modalities: textOnly ? ['text'] : q.modalities || ['text', 'audio'],
      instructions,
      ...(voice ? { voice } : {}),
      input_audio_format: q.audioFormat || 'pcm16',
      output_audio_format: q.audioFormat || 'pcm16',
      turn_detection: q.turnDetection ?? null,
      tools: defs,
    }
    if (q.transcription) {
      const tr = { ...q.transcription, ...(language && q.transcription.language === undefined ? { language } : {}) }
      if (Object.keys(tr).length) session.input_audio_transcription = tr
    }
  } else {
    throw voiceError('VOICE_CONFIG', `档案 ${profile.id} 的 session.quirks.sessionShape 不对：${q.sessionShape}`)
  }
  if (q.extraSession && typeof q.extraSession === 'object') Object.assign(session, structuredClone(q.extraSession))
  return session
}

/** 服务器的 error 事件 → contract 的错误码，以及是不是致命、是哪一类（limit / auth / model / rate / server / protocol）。 */
export function classifyServerError(error = {}) {
  const code = String(error.code ?? '')
  const type = String(error.type ?? '')
  const message = String(error.message ?? '')
  const all = `${code} ${type} ${message}`
  if (/session_expired|max(imum)?[ _-]?duration/i.test(all)) return { code: 'VOICE_CONNECT', reason: 'limit', fatal: true }
  if (/invalid_api_key|unauthori[sz]ed|authenticat|InvalidApiKey|access[_ ]?denied|permission|forbidden|incorrect api key|密钥|鉴权/i.test(all)) {
    return { code: 'VOICE_AUTH', reason: 'auth', fatal: true }
  }
  if (/model_not_found|invalid_model|model.{0,40}(not found|does not exist|not supported|unsupported)|模型不存在/i.test(all)) {
    return { code: 'VOICE_CONFIG', reason: 'model', fatal: true }
  }
  if (/rate[_ ]?limit|quota|insufficient|throttl|too many/i.test(all)) return { code: 'VOICE_CONNECT', reason: 'rate', fatal: false }
  if (type === 'server_error') return { code: 'VOICE_CONNECT', reason: 'server', fatal: true }
  return { code: 'VOICE_PROTOCOL', reason: 'protocol', fatal: false }
}

const ACTIVE_RESPONSE = /active[_ ]response|already has an active response|response.{0,30}in progress/i

/**
 * 连接并配置一个会话（参数见 base.mjs 的开头）。会话配置被服务器接受（session.updated）之后才返回 VoiceSession。
 */
export async function connect({ profile, credentials, instructions = '', language, voice, textOnly = false, signal, WebSocketImpl, url, debug }) {
  const q = vendorQuirks(profile)
  const tools = frontTools(q.toolNames)
  const secrets = credentials?.secrets || [credentials?.apiKey].filter(Boolean)
  const redact = (s) => redactSecrets(String(s ?? ''), secrets)
  const dial = dialOf({ profile, credentials, url }, { endpoint: 'realtime', headers: { ...q.extraHeaders, ...BEARER }, query: { model: '$model' } })
  const socket = await openSocket({ ...dial, WebSocketImpl, signal, secrets, timeoutMs: q.connectTimeoutMs })

  const emitter = new VoiceEmitter()
  const { inputRate, outputRate } = profile.audio
  const truncateCapable = Boolean(profile.capabilities?.truncate)
  const startedAt = Date.now()

  // ── 状态 ──
  let configured = false
  let closed = false
  let muted = false
  let closeEmitted = false
  let closingByClient = false
  let closeReason = 'client'
  let limitHit = false
  let userSpeaking = false
  let awaitingAuto = false
  let autoTimer = null
  let flushTimer = null
  let placeholderTimer = null
  let playbackEndsAt = 0
  let lastAgentItem = null
  let eventSeq = 0
  let pendingResponseEvent = null // 我们发出的 response.create 的 event_id，等 response.created 或报错
  /** 当前（最近一个）回应 */
  let response = null
  const responses = new Map() // id → { id, turnId, spoke, active, items:Set, calls:[], cancelled }
  const items = new Map() // 它的条目 id → { responseId, audioBytes, text, textFinal, started, stopped }
  const userTurns = new Map() // 用户条目 id → { text, final, responded, invalid, emitted }
  let pendingTurn = null // 已提交、还没对上回应的用户条目
  const calls = new Map() // call_id → { callId, itemId, name, args, responseId, dispatched, canonical, resolution, outputSent }
  const callByItem = new Map()
  const droppedResponses = new Set() // interrupt 之后不再出声的回应
  const recentErrors = new Map() // 同一条错误 3 秒内只报一次
  /** 排队的回应请求：{ items: [要先写进对话的消息], force?: string } */
  const queue = []

  const send = (msg) => {
    if (closed) return false
    if (msg.type !== 'input_audio_buffer.append') {
      try { debug?.('out', summarizeForDebug(msg)) } catch {}
    }
    return socket.sendJson(msg)
  }
  const emit = (type, payload) => emitter.emit(type, payload)
  const emitError = (payload) => {
    const now = Date.now()
    const last = recentErrors.get(payload.message)
    if (!payload.fatal && last && now - last < 3000) return
    recentErrors.set(payload.message, now)
    emit('error', payload)
  }

  // ── 回应的排队 ──
  const responseBusy = () => Boolean(response && response.active)
  const canRespond = () => configured && !closed && !responseBusy() && !userSpeaking && !awaitingAuto && Date.now() >= playbackEndsAt
  function scheduleFlush() {
    clearTimeout(flushTimer)
    flushTimer = null
    if (!queue.length || closed) return
    if (canRespond()) return flush()
    // 只差“上一句还没放完”时，等到估计放完再试
    if (configured && !responseBusy() && !userSpeaking && !awaitingAuto) {
      flushTimer = setTimeout(scheduleFlush, Math.max(10, playbackEndsAt - Date.now()))
      flushTimer.unref?.()
    }
  }
  function flush() {
    const job = queue.shift()
    if (!job) return
    for (const it of job.items) send({ type: 'conversation.item.create', item: it })
    if (job.force) {
      // xAI 的照念条目本身就是一轮，不再请求回应
      send({ type: 'conversation.item.create', item: { type: 'force_message', role: 'assistant', content: [{ type: 'output_text', text: job.force }] } })
      if (queue.length) scheduleFlush()
      return
    }
    pendingResponseEvent = `hammock_resp_${++eventSeq}`
    send({ type: 'response.create', event_id: pendingResponseEvent })
    // response.created 到之前也当作“有回应在生成”，免得接着又发一个；太久没到就放弃这个占位
    response = { id: null, turnId: null, spoke: false, active: true, items: new Set(), calls: [], cancelled: false, requested: true }
    clearTimeout(placeholderTimer)
    placeholderTimer = setTimeout(() => {
      if (response && response.requested && !response.id) {
        response = null
        pendingResponseEvent = null
        scheduleFlush()
      }
    }, q.placeholderMs)
    placeholderTimer.unref?.()
  }
  function requestResponse({ items: its = [], force } = {}) {
    if (force) {
      queue.push({ items: its, force })
    } else {
      const open = queue.find((j) => !j.force)
      if (open) open.items.push(...its)
      else queue.push({ items: its })
    }
    scheduleFlush()
  }

  const message = (role, text) => ({ type: 'message', role, content: [{ type: 'input_text', text }] })

  // ── 用户这一句 ──
  function turn(itemId) {
    let t = userTurns.get(itemId)
    if (!t) userTurns.set(itemId, (t = { text: '', final: false, responded: false, invalid: false, emitted: false }))
    return t
  }
  function maybeEmitTurn(itemId) {
    const t = userTurns.get(itemId)
    if (!t || t.emitted || !t.final) return
    if (t.responded || t.invalid) {
      t.emitted = true
      emit('user_turn', { turnId: itemId, text: t.text, addressed: t.responded })
    }
  }
  function userText(itemId, text, final) {
    const t = turn(itemId)
    if (t.final) return
    t.text = text
    if (final) t.final = true
    emit('user_text', { text, final: Boolean(final), itemId, turnId: itemId })
    if (final) maybeEmitTurn(itemId)
  }

  // ── 它说的话 ──
  function agentItem(itemId, responseId) {
    let it = items.get(itemId)
    if (!it) {
      items.set(itemId, (it = { responseId, audioBytes: 0, text: '', textFinal: false, started: false, stopped: false }))
      responses.get(responseId)?.items.add(itemId)
    }
    return it
  }
  function startSpeech(itemId, it) {
    if (it.started) return
    it.started = true
    const r = responses.get(it.responseId)
    if (r) r.spoke = true
    emit('agent_speech', { phase: 'start', itemId })
  }
  function stopSpeech(itemId, it) {
    if (!it.started || it.stopped) return
    it.stopped = true
    emit('agent_speech', { phase: 'stop', itemId })
  }
  function finishText(itemId, it, text) {
    if (it.textFinal) return
    if (typeof text === 'string' && text) it.text = text
    if (!it.text) return
    it.textFinal = true
    emit('agent_text', { text: it.text, final: true, itemId })
  }

  // ── 函数调用 ──
  function callFor(msg) {
    const id = msg.call_id || (msg.item_id && callByItem.get(msg.item_id))
    if (!id) return null
    let c = calls.get(id)
    if (!c) {
      const responseId = msg.response_id || response?.id || null
      c = { callId: id, itemId: msg.item_id || null, name: msg.name || null, args: '', responseId, dispatched: false, canonical: null, resolution: null, outputSent: false }
      calls.set(id, c)
      if (c.itemId) callByItem.set(c.itemId, id)
      ;(responses.get(responseId) || response)?.calls.push(c)
    }
    if (msg.name && !c.name) c.name = msg.name
    if (msg.item_id && !c.itemId) { c.itemId = msg.item_id; callByItem.set(msg.item_id, id) }
    return c
  }
  function dispatchCall(c, argsText) {
    if (c.dispatched) return
    c.dispatched = true
    if (typeof argsText === 'string') c.args = argsText
    const canonical = tools.fromWire(c.name)
    c.canonical = canonical
    let args = {}
    try {
      args = c.args && c.args.trim() ? JSON.parse(c.args) : {}
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('不是对象')
    } catch {
      c.resolution = { status: 'rejected', text: '参数不是合法的 JSON 对象，请重新调用。', auto: true }
      emitError({ code: 'VOICE_PROTOCOL', message: `函数 ${c.name} 的参数不是合法的 JSON：${redact(c.args).slice(0, 120)}`, fatal: false })
      return afterResolution(c)
    }
    const turnId = responses.get(c.responseId)?.turnId || undefined
    if (canonical === 'delegate') {
      const request = typeof args.request === 'string' ? args.request.trim() : ''
      if (!request) {
        c.resolution = { status: 'rejected', text: 'request 是空的：请把用户的意思写成完整的一句话再调用。', auto: true }
        return afterResolution(c)
      }
      emit('delegate', { id: c.callId, request, mode: args.mode === 'guide' ? 'guide' : 'act', ...(turnId ? { turnId } : {}) })
    } else if (canonical === 'stop') {
      c.resolution = { status: 'accepted', auto: true }
      emit('stop', { id: c.callId })
    } else if (canonical === 'end_conversation') {
      c.resolution = { status: 'accepted', auto: true }
      emit('end', { id: c.callId })
    } else {
      c.resolution = { status: 'rejected', text: `没有叫 ${c.name} 的函数。`, auto: true }
      emitError({ code: 'VOICE_PROTOCOL', message: `模型调用了不认识的函数：${c.name}`, fatal: false })
    }
    afterResolution(c)
  }
  /** 调用的回应已经结束、结果也有了：写 function_call_output，需要时请求一次回应。 */
  function afterResolution(c) {
    if (!c.resolution || c.outputSent || closed) return
    const r = responses.get(c.responseId)
    if (r && r.active) return // 等发起调用的回应结束再写
    c.outputSent = true
    const { status, text } = c.resolution
    let output
    if (c.canonical === 'delegate' && status === 'accepted') {
      output = { status: 'accepted', note: text || `已经交给电脑去做了。不要复述，也不要说已经做完；进展和结果会用“${SAY_PREFIX}”开头的消息告诉你。` }
    } else if (status === 'accepted') {
      output = { status: 'accepted' }
    } else {
      output = { status: 'rejected', reason: text || '现在做不了。' }
    }
    send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.callId, output: JSON.stringify(output) } })
    // 只在需要它开口时请求回应：拒绝；或者调用 delegate 的那个回应里它一个字没说
    const silent = r ? !r.spoke : false
    if (status === 'rejected' || (c.canonical === 'delegate' && silent)) requestResponse()
  }

  // ── 服务器事件 ──
  let onConfigured = null
  let onConfigFailed = null

  function handle(msg) {
    if (!msg || typeof msg !== 'object') return
    const type = EVENT_ALIASES[msg.type] || msg.type
    if (type !== 'response.output_audio.delta') {
      try { debug?.('in', summarizeForDebug(msg)) } catch {}
    }
    switch (type) {
      case 'session.created':
        if (configSent && !configured) {
          // 配置发出去之后又来一条 session.created：当作配置被接受（阶跃文档里 session.updated 的样例写成了 session.created）
          configured = true
          onConfigured?.()
          break
        }
        sendConfig()
        break
      case 'session.updated':
        if (!configured) {
          configured = true
          onConfigured?.()
        }
        break
      case 'error': {
        const e = msg.error || {}
        const cls = classifyServerError(e)
        const text = redact(e.message || e.code || '未知错误')
        const codes = codesIn(e)
        if (!configured) {
          const prefix = cls.code === 'VOICE_AUTH' ? '密钥被拒绝' : cls.reason === 'model' ? '模型名不对或没有开通' : '会话配置被拒绝'
          onConfigFailed?.(voiceError(cls.code, `${prefix}（${e.code || e.type || 'error'}）：${text}`, { serverCode: e.code, codes, reason: cls.reason }))
          break
        }
        const aboutOurResponse = (pendingResponseEvent && e.event_id === pendingResponseEvent)
          || (!e.event_id && ACTIVE_RESPONSE.test(`${e.code} ${e.message}`) && /response/i.test(`${e.param} ${e.message}`))
        if (aboutOurResponse) {
          pendingResponseEvent = null
          if (response && response.requested && !response.id) response = null
          if (ACTIVE_RESPONSE.test(`${e.code} ${e.message}`) || /response\.create/.test(String(e.param))) {
            // 撞上了服务器自己创建的回应：放回队首，等那个回应结束再请求
            queue.unshift({ items: [] })
            break
          }
        }
        if (cls.reason === 'limit') limitHit = true
        emitError({ code: cls.code, codes, message: `服务器报错（${e.code || e.type || 'error'}）：${text}`, fatal: cls.fatal, reason: cls.reason })
        break
      }
      case 'input_audio_buffer.speech_started':
        userSpeaking = true
        if (msg.item_id) turn(msg.item_id)
        emit('user_speech', { phase: 'start' })
        break
      case 'input_audio_buffer.speech_stopped':
        userSpeaking = false
        emit('user_speech', { phase: 'stop' })
        if (msg.reason === 'turn_invalid') {
          // smart_turn 判定这句不用回应（附和、对旁人说的话），不会有回应
          if (msg.item_id) { turn(msg.item_id).invalid = true; maybeEmitTurn(msg.item_id) }
        } else {
          if (msg.item_id) { turn(msg.item_id); pendingTurn = msg.item_id }
          if (q.turnDetection && q.turnDetection.create_response !== false) {
            awaitingAuto = true
            clearTimeout(autoTimer)
            autoTimer = setTimeout(() => { awaitingAuto = false; scheduleFlush() }, q.autoResponseMs)
            autoTimer.unref?.()
          }
        }
        scheduleFlush()
        break
      case 'input_audio_buffer.committed':
        if (msg.item_id && !turn(msg.item_id).invalid) pendingTurn = msg.item_id
        break
      case 'conversation.item.input_audio_transcription.delta': {
        if (!msg.item_id) break
        const t = turn(msg.item_id)
        if (q.transcript === 'stash') userText(msg.item_id, `${msg.text ?? ''}${msg.stash ?? ''}`, false)
        else if (q.transcript === 'cumulative') userText(msg.item_id, String(msg.transcript ?? msg.text ?? msg.delta ?? ''), false)
        else userText(msg.item_id, t.text + String(msg.delta ?? ''), false)
        break
      }
      case 'conversation.item.input_audio_transcription.updated':
        if (msg.item_id) userText(msg.item_id, String(msg.transcript ?? msg.text ?? msg.delta ?? ''), false)
        break
      case 'conversation.item.input_audio_transcription.completed':
        if (msg.item_id) userText(msg.item_id, String(msg.transcript ?? msg.text ?? ''), true)
        break
      case 'conversation.item.input_audio_transcription.failed':
        if (msg.item_id) userText(msg.item_id, turn(msg.item_id).text, true)
        break
      case 'response.created': {
        const id = msg.response?.id || `resp_local_${responses.size + 1}`
        const ours = response && response.requested && !response.id
        const r = ours ? response : { spoke: false, items: new Set(), calls: [], cancelled: false }
        Object.assign(r, { id, active: true, requested: false, turnId: r.turnId || pendingTurn || null })
        if (ours) { pendingResponseEvent = null; clearTimeout(placeholderTimer) }
        response = r
        responses.set(id, r)
        awaitingAuto = false
        clearTimeout(autoTimer)
        if (pendingTurn) {
          turn(pendingTurn).responded = true
          maybeEmitTurn(pendingTurn)
          pendingTurn = null
        }
        break
      }
      case 'response.output_item.added': {
        const item = msg.item || {}
        if (item.type === 'function_call') callFor({ call_id: item.call_id, item_id: item.id, name: item.name, response_id: msg.response_id })
        else if (item.id && item.role !== 'user') agentItem(item.id, msg.response_id || response?.id)
        break
      }
      case 'response.output_audio.delta': {
        const responseId = msg.response_id || response?.id
        if (droppedResponses.has(responseId)) break
        const itemId = msg.item_id || responseId
        const it = agentItem(itemId, responseId)
        const pcm = base64ToPcm(msg.delta)
        if (!pcm.length) break
        startSpeech(itemId, it)
        it.audioBytes += pcm.length
        lastAgentItem = itemId
        // 估计这一句什么时候放完（语音前台收到就放）；排队的 say 等它放完再出声
        playbackEndsAt = Math.max(playbackEndsAt, Date.now()) + pcmMs(pcm.length, outputRate)
        emit('agent_audio', { pcm, itemId })
        break
      }
      case 'response.output_audio_transcript.delta':
      case 'response.output_text.delta': {
        const responseId = msg.response_id || response?.id
        if (droppedResponses.has(responseId)) break
        const itemId = msg.item_id || responseId
        const it = agentItem(itemId, responseId)
        if (it.textFinal) break
        it.text += String(msg.delta ?? '')
        const r = responses.get(it.responseId)
        if (r && it.text) r.spoke = true
        emit('agent_text', { text: it.text, final: false, itemId })
        break
      }
      case 'response.output_audio_transcript.done':
      case 'response.output_text.done': {
        const responseId = msg.response_id || response?.id
        if (droppedResponses.has(responseId)) break
        const itemId = msg.item_id || responseId
        finishText(itemId, agentItem(itemId, responseId), msg.transcript ?? msg.text)
        break
      }
      case 'response.output_audio.done': {
        const itemId = msg.item_id || msg.response_id || response?.id
        const it = items.get(itemId)
        if (it) stopSpeech(itemId, it)
        break
      }
      case 'response.function_call_arguments.delta': {
        const c = callFor(msg)
        if (!c || c.dispatched) break
        if (typeof msg.delta === 'string') c.args += msg.delta
        else if (typeof msg.arguments === 'string') c.args = msg.arguments.startsWith(c.args) ? msg.arguments : c.args + msg.arguments
        break
      }
      case 'response.function_call_arguments.done': {
        const c = callFor(msg)
        if (c) dispatchCall(c, typeof msg.arguments === 'string' ? msg.arguments : c.args)
        break
      }
      case 'response.output_item.done': {
        const item = msg.item || {}
        if (item.type === 'function_call') {
          const c = callFor({ call_id: item.call_id, item_id: item.id, name: item.name, response_id: msg.response_id })
          if (c) dispatchCall(c, typeof item.arguments === 'string' ? item.arguments : c.args)
        } else if (item.id && items.has(item.id)) {
          const it = items.get(item.id)
          if (!droppedResponses.has(it.responseId)) {
            const transcript = (item.content || []).map((p) => p?.transcript ?? p?.text ?? '').join('')
            finishText(item.id, it, transcript || undefined)
          }
          stopSpeech(item.id, it)
        }
        break
      }
      case 'response.done':
      case 'response.cancelled': {
        const body = msg.response || {}
        const id = body.id || msg.response_id || response?.id
        const r = responses.get(id) || null
        // 有的厂商只在 response.done 里给出函数调用；先发出去，回应结束后再补写结果
        for (const out of body.output || []) {
          if (out?.type === 'function_call') {
            const c = callFor({ call_id: out.call_id, item_id: out.id, name: out.name, response_id: id })
            if (c && !c.dispatched) dispatchCall(c, typeof out.arguments === 'string' ? out.arguments : c.args)
          }
        }
        const status = type === 'response.cancelled' ? 'cancelled' : body.status
        if (r) {
          r.active = false
          r.cancelled = status === 'cancelled'
          for (const itemId of r.items) {
            const it = items.get(itemId)
            if (!it) continue
            finishText(itemId, it)
            stopSpeech(itemId, it)
          }
          if (status === 'cancelled' && body.status_details?.reason !== 'client_cancelled' && !droppedResponses.has(id)) {
            // 服务器判定它被打断了（用户开口）：还没放的声音作废
            const last = [...r.items].filter((x) => items.get(x)?.audioBytes).pop()
            playbackEndsAt = 0
            emit('interrupted', last ? { itemId: last } : {})
          }
        }
        if (status === 'failed') {
          const err = body.status_details?.error || {}
          emitError({ code: 'VOICE_PROTOCOL', codes: codesIn(err), message: `这次回应失败了：${redact(err.message || err.code || err.type || '原因不明')}`, fatal: false })
        }
        if (body.usage) emit('usage', { vendor: profile.vendor, model: profile.model, responseId: id ?? null, ...body.usage })
        if (r) for (const c of r.calls) afterResolution(c)
        scheduleFlush()
        break
      }
      case 'rate_limits.updated':
        if (Array.isArray(msg.rate_limits)) emit('usage', { vendor: profile.vendor, model: profile.model, rateLimits: msg.rate_limits })
        break
      default:
        break
    }
  }

  let configSent = false
  let config = null
  function sendConfig() {
    if (configSent || closed) return
    configSent = true
    config = buildSession(q, { profile, instructions: String(instructions ?? ''), language, voice, tools: tools.specs, textOnly })
    send({ type: 'session.update', session: config })
  }

  // ── 关闭 ──
  const onAbortLater = () => { api.close('aborted') }
  function finish({ code, reason }) {
    if (closeEmitted) return
    closeEmitted = true
    closed = true
    clearTimeout(autoTimer)
    clearTimeout(flushTimer)
    clearTimeout(placeholderTimer)
    signal?.removeEventListener('abort', onAbortLater)
    emit('close', { code, reason })
  }

  socket.onJson(handle)
  socket.onError((err) => {
    if (!configured) return
    emitError({ code: err.code || 'VOICE_PROTOCOL', message: redact(err.message), fatal: false })
  })

  // ── 等会话配置被接受 ──
  await new Promise((resolve, reject) => {
    let done = false
    const settle = (fn, v) => {
      if (done) return
      done = true
      clearTimeout(createdTimer)
      clearTimeout(configTimer)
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
      const auth = info.code === 1008 || info.code === 4001 || info.code === 4003 || /auth|api.?key|unauthori|forbidden|密钥|鉴权/i.test(why)
      closed = true
      settle(reject, voiceError(auth ? 'VOICE_AUTH' : 'VOICE_CONNECT', `会话配置被接受之前连接就断了（关闭码 ${info.code}${why ? `，${why}` : ''}）`, { closeCode: info.code }))
    })
    const createdTimer = setTimeout(sendConfig, q.createdWaitMs)
    createdTimer.unref?.()
    const configTimer = setTimeout(() => {
      fail(voiceError('VOICE_PROTOCOL', `${Math.round(q.configTimeoutMs / 1000)} 秒没等到服务器接受会话配置（session.updated）：${configSent ? '配置发出去了，服务器没回' : '没等到 session.created'}`))
    }, q.configTimeoutMs)
    configTimer.unref?.()
  })

  // 配置被接受之后才开始转发关闭
  socket.onClose((info) => {
    const max = Number(profile.session?.maxMinutes)
    const limit = limitHit || (max > 0 && (Date.now() - startedAt) / 60000 >= max - 0.5)
    if (!closeEmitted && !closingByClient) {
      emit('error', {
        code: 'VOICE_CONNECT',
        message: limit
          ? `到了单次会话的时长上限（${max || '?'} 分钟），服务器断开了连接`
          : `连接被服务器断开（关闭码 ${info.code}${info.reason ? `，${redact(info.reason)}` : ''}）`,
        fatal: true,
        reason: limit ? 'limit' : 'dropped',
      })
    }
    finish({ code: info.code, reason: closingByClient ? closeReason : limit ? 'limit' : info.code === 1006 ? 'network' : 'server' })
  })
  signal?.addEventListener('abort', onAbortLater, { once: true })

  const api = {
    profile,
    audio: { inputRate, outputRate },
    /** 测试和命令行用：发给服务器的会话配置。 */
    get config() { return config },
    /** 这个连接器不发画面（档案没有 capabilities.vision）：按约定 video 为 null，开关和送帧都不做事。 */
    video: null,
    setVideo() {},
    appendVideo() {},
    appendAudio(pcm) {
      if (closed || muted || !pcm?.length) return
      send({ type: 'input_audio_buffer.append', audio: pcmToBase64(pcm) })
    },
    setMuted(value) {
      muted = Boolean(value)
    },
    say({ text, verbatim } = {}) {
      const t = String(text ?? '').trim()
      if (!t || closed) return
      if (verbatim && q.verbatim === 'force_message' && profile.capabilities?.verbatim) {
        requestResponse({ force: t })
        return
      }
      requestResponse({ items: [message(q.noteRole, withPrefix(SAY_PREFIX, t))] })
    },
    note({ text } = {}) {
      const t = String(text ?? '').trim()
      if (!t || closed) return
      send({ type: 'conversation.item.create', item: message(q.noteRole, withPrefix(NOTE_PREFIX, t)) })
    },
    resolve(id, { status = 'accepted', text } = {}) {
      const c = calls.get(id)
      if (!c || c.outputSent || closed) return
      if (c.resolution && !c.resolution.auto) return
      c.resolution = { status: status === 'rejected' ? 'rejected' : 'accepted', text: text ? String(text) : undefined }
      afterResolution(c)
    },
    interrupt({ playedMs, itemId } = {}) {
      if (closed) return
      const r = response
      if (r && r.active) {
        send(r.id && q.cancelWithId ? { type: 'response.cancel', response_id: r.id } : { type: 'response.cancel' })
        if (r.id) droppedResponses.add(r.id)
      }
      playbackEndsAt = 0
      const target = itemId || lastAgentItem
      const it = target ? items.get(target) : null
      if (!it) return
      droppedResponses.add(it.responseId)
      finishText(target, it)
      if (truncateCapable && it.audioBytes > 0 && Number.isFinite(playedMs)) {
        const total = pcmMs(it.audioBytes, outputRate)
        const end = Math.max(0, Math.min(Math.floor(playedMs), total))
        if (end < total) send({ type: 'conversation.item.truncate', item_id: target, content_index: 0, audio_end_ms: end })
      }
    },
    async close(reason = 'client') {
      if (closeEmitted) return
      closingByClient = true
      closeReason = String(reason || 'client')
      closed = true
      clearTimeout(autoTimer)
      clearTimeout(flushTimer)
      clearTimeout(placeholderTimer)
      await socket.close(1000, closeReason.slice(0, 60)).catch(() => {})
      finish({ code: 1000, reason: closeReason })
    },
    on(type, listener) {
      return emitter.on(type, listener)
    },
  }
  return api
}
