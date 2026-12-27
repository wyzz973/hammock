/**
 * 测试用的假 Gemini Live 服务器（经典接口 BidiGenerateContent），按官方 WebSocket 参考里的消息和字段演
 * （2026-12-21 读取；见 ../gemini-live.mjs 开头）。只监听 127.0.0.1 的系统分配端口。
 *
 *   const fake = await startFakeGeminiLive({ apiKey, inactivityMs })
 *   fake.liveUrl                        ws://127.0.0.1:<port>/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent
 *   const s = await fake.nextSession()    下一个会话（setup 被接受、回了 setupComplete 之后才 resolve；续接的连接也算一个）
 *   await fake.close()
 *
 * 会话 s 上的演法：
 *   s.userSays(text, { pieces, interim })     serverContent.inputTranscription（interim 时用 interimInputTranscription）
 *   s.voiceActivity('ACTIVITY_START'|'ACTIVITY_END')
 *   s.agentSays(text, { ms, pieces, complete })   modelTurn 的声音（24 kHz）和 outputTranscription 交替；complete 时接 generationComplete、turnComplete
 *   s.interrupt()                              serverContent.interrupted，然后 turnComplete
 *   s.turnComplete()   s.toolCall([{ id, name, args }])   s.goAway(timeLeft)   s.resumption(handle?)   s.usage()
 *   s.closeWith(code, reason)   s.terminate()
 *   记录：s.setup、s.received、s.audio（上行音频块：{ bytes, mimeType, silent }）、s.streamEnds、s.toolResponses、s.clientContents、
 *         s.ignored（文档说调用结束后的回复不再理会，这里记下来）、s.resumedFrom
 * 自动行为：setup 按参考校验（不合格以 1007 关闭）后回 setupComplete，配置了 sessionResumption 就马上发一个可续接的句柄；
 *   toolResponse 按参考校验 id、name、scheduling、willContinue；带 say（WHEN_IDLE / INTERRUPT）或被拒的 message 时让“它”照着说；
 *   clientContent 只收 role user（gemini-live-1 拒绝 role model，以 1007 关闭），turnComplete 时“它”回一句；
 *   inactivityMs 内收不到客户端消息以 1008 关闭（“Session closed due to client inactivity.”，没有 goAway）。
 */
import { startWsServer } from './ws-server.mjs'
import { tonePcm, splitText } from './fake-qwen-live.mjs'

export const FAKE_GEMINI_PATH = '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'
const SETUP_FIELDS = new Set(['model', 'generationConfig', 'systemInstruction', 'tools', 'realtimeInputConfig', 'sessionResumption', 'contextWindowCompression',
  'inputAudioTranscription', 'outputAudioTranscription', 'proactivity', 'historyConfig', 'labels'])
const SCHEDULING = new Set(['SILENT', 'WHEN_IDLE', 'INTERRUPT'])

function isB64(s) {
  return typeof s === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(s) && s.length % 4 === 0
}

function allZero(buf) {
  for (let i = 0; i < buf.length; i++) if (buf[i] !== 0) return false
  return true
}

function peak(buf) {
  let p = 0
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const v = Math.abs(buf.readInt16LE(i))
    if (v > p) p = v
  }
  return p
}

function validateSetup(setup, issuedHandles) {
  if (!setup || typeof setup !== 'object') return 'setup 必须是对象'
  for (const k of Object.keys(setup)) if (!SETUP_FIELDS.has(k)) return `setup.${k} 不是 BidiGenerateContentSetup 的字段`
  if (typeof setup.model !== 'string' || !/^models\/[\w.-]+$/.test(setup.model)) return 'model 要写成 models/<模型>'
  const gc = setup.generationConfig
  if (gc && gc.responseModalities && JSON.stringify(gc.responseModalities) !== '["AUDIO"]') return 'responseModalities 只能是 ["AUDIO"]'
  const sc = gc?.speechConfig
  if (sc) {
    if (sc.languageCode !== undefined && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(sc.languageCode)) return `languageCode 不是合法的 BCP-47：${sc.languageCode}`
    const vc = sc.voiceConfig
    if (vc && !(typeof vc.prebuiltVoiceConfig?.voiceName === 'string' || typeof vc.voice === 'string')) return 'voiceConfig 不对'
  }
  if (setup.systemInstruction && !(Array.isArray(setup.systemInstruction.parts) && setup.systemInstruction.parts.every((p) => typeof p.text === 'string'))) return 'systemInstruction 只能放文字'
  const names = new Set()
  for (const tool of setup.tools || []) {
    for (const fd of tool.functionDeclarations || []) {
      if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(fd.name || '')) return `函数名不对：${fd.name}`
      if (names.has(fd.name)) return `函数名重复：${fd.name}`
      names.add(fd.name)
      if (typeof fd.description !== 'string') return `函数 ${fd.name} 缺 description`
      if (fd.behavior !== undefined && !['BLOCKING', 'NON_BLOCKING'].includes(fd.behavior)) return `behavior 不对：${fd.behavior}`
      if (fd.parameters && fd.parametersJsonSchema) return 'parameters 和 parametersJsonSchema 只能给一个'
      if (fd.parametersJsonSchema && fd.parametersJsonSchema.type !== 'object') return 'parametersJsonSchema 必须描述一个对象'
    }
  }
  for (const k of ['inputAudioTranscription', 'outputAudioTranscription']) if (setup[k] !== undefined && typeof setup[k] !== 'object') return `${k} 必须是对象`
  const sr = setup.sessionResumption
  if (sr !== undefined) {
    if (sr.transparent) return 'gemini-live-1 不支持 transparent 续接'
    if (sr.handle !== undefined && !issuedHandles.has(sr.handle)) return { code: 1008, reason: 'invalid session resumption handle' }
  }
  return null
}

function createSession(conn, request, opts, fake) {
  let callSeq = 0
  const s = {
    conn,
    request,
    received: conn.received,
    setup: null,
    configured: false,
    audio: [],
    audioMs: 0,
    streamEnds: 0,
    toolResponses: [],
    clientContents: [],
    ignored: [],
    calls: new Map(),           // id → { name, open }
    resumedFrom: null,
    closed: false,
    transcribeQueue: [],
    transcribeEveryMs: 200,
    transcribeAcc: 0,
    autoSpeak: opts.autoSpeak !== false,
    inactivityTimer: null,

    send(obj) { return conn.sendJson(obj) },
    userSays(text, { pieces = 2, interim = false } = {}) {
      for (const p of splitText(text, pieces)) conn.sendJson({ serverContent: { [interim ? 'interimInputTranscription' : 'inputTranscription']: { text: p } } })
    },
    voiceActivity(type) { conn.sendJson({ voiceActivity: { type, audioOffset: `${(s.audioMs / 1000).toFixed(3)}s` } }) },
    agentAudio(ms = 200) {
      conn.sendJson({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tonePcm(ms, 24000).toString('base64') } }] } } })
    },
    agentSays(text, { ms = 800, pieces = 2, complete = true } = {}) {
      const parts = splitText(text, pieces)
      for (const p of parts) {
        s.agentAudio(ms / parts.length)
        conn.sendJson({ serverContent: { outputTranscription: { text: p } } })
      }
      if (complete) {
        conn.sendJson({ serverContent: { generationComplete: true } })
        s.turnComplete()
      }
    },
    turnComplete() { conn.sendJson({ serverContent: { turnComplete: true, interactionStatus: 'IDLE' } }) },
    interrupt() {
      conn.sendJson({ serverContent: { interrupted: true } })
      s.turnComplete()
    },
    toolCall(calls) {
      const functionCalls = calls.map((c) => {
        const id = c.id || `function-call-${++callSeq}`
        s.calls.set(id, { name: c.name, open: true })
        return { id, name: c.name, args: c.args || {} }
      })
      conn.sendJson({ toolCall: { functionCalls } })
      return functionCalls.map((c) => c.id)
    },
    goAway(timeLeft = '5s') { conn.sendJson({ goAway: { timeLeft } }) },
    resumption(handle = `handle-${Math.random().toString(36).slice(2, 10)}`, resumable = true) {
      if (resumable) fake.handles.add(handle)
      conn.sendJson({ sessionResumptionUpdate: resumable ? { newHandle: handle, resumable: true } : { resumable: false } })
      return handle
    },
    usage() { conn.sendJson({ usageMetadata: { promptTokenCount: 120, responseTokenCount: 30, totalTokenCount: 150 } }) },
    transcribeIncoming(pieces, { everyMs = 200 } = {}) {
      s.transcribeQueue.push(...pieces)
      s.transcribeEveryMs = everyMs
    },
    closeWith(code, reason = '') {
      s.closed = true
      clearTimeout(s.inactivityTimer)
      return conn.close(code, reason)
    },
    terminate() {
      s.closed = true
      clearTimeout(s.inactivityTimer)
      conn.terminate()
    },
  }

  const touch = () => {
    clearTimeout(s.inactivityTimer)
    if (!s.configured || s.closed) return
    s.inactivityTimer = setTimeout(() => {
      if (!s.closed) s.closeWith(1008, 'Session closed due to client inactivity.').catch?.(() => {})
    }, opts.inactivityMs ?? 120000)
    s.inactivityTimer.unref?.()
  }
  conn.onClose(() => { s.closed = true; clearTimeout(s.inactivityTimer) })

  conn.onJson((m) => {
    if (s.closed) return
    const keys = Object.keys(m || {})
    if (keys.length !== 1) return s.closeWith(1007, '每条消息只能有一个字段')
    const [kind] = keys
    if (!s.configured) {
      if (kind !== 'setup') return s.closeWith(1007, '第一条消息必须是 setup')
      if (opts.authFailure === 'close') return s.closeWith(1008, 'API key not valid. Please pass a valid API key.')
      const bad = validateSetup(m.setup, fake.handles)
      if (bad) return typeof bad === 'string' ? s.closeWith(1007, bad) : s.closeWith(bad.code, bad.reason)
      s.setup = m.setup
      s.configured = true
      s.resumedFrom = m.setup.sessionResumption?.handle ?? null
      if (s.resumedFrom) fake.handles.delete(s.resumedFrom)
      conn.sendJson({ setupComplete: {} })
      if (m.setup.sessionResumption && opts.issueHandle !== false) s.resumption()
      touch()
      fake._sessionReady(s)
      return
    }
    touch()
    switch (kind) {
      case 'setup':
        return s.closeWith(1007, 'setup 只能发一次')
      case 'realtimeInput': {
        const ri = m.realtimeInput
        if (ri.audioStreamEnd) s.streamEnds += 1
        if (ri.audio) {
          const { data, mimeType } = ri.audio
          if (!isB64(data) || !/^audio\/pcm;rate=\d+$/.test(mimeType || '')) return s.closeWith(1007, 'realtimeInput.audio 要有 base64 的 data 和 audio/pcm;rate=… 的 mimeType')
          const pcm = Buffer.from(data, 'base64')
          if (pcm.length % 2) return s.closeWith(1007, 'PCM16 的字节数必须是偶数')
          const rate = Number(mimeType.split('=')[1])
          const ms = (pcm.length / 2 / rate) * 1000
          s.audio.push({ bytes: pcm.length, mimeType, silent: allZero(pcm) })
          s.audioMs += ms
          if (peak(pcm) > 1000 && s.transcribeQueue.length) {
            s.transcribeAcc += ms
            if (s.transcribeAcc >= s.transcribeEveryMs) {
              s.transcribeAcc = 0
              conn.sendJson({ serverContent: { inputTranscription: { text: s.transcribeQueue.shift() } } })
            }
          }
        }
        return
      }
      case 'clientContent': {
        const cc = m.clientContent
        for (const t of cc.turns || []) {
          if (t.role === 'model') return s.closeWith(1007, 'gemini-live-1 的 BidiGenerateContent 不收 role 为 model 的轮次')
          if (t.role !== 'user' || !Array.isArray(t.parts) || !t.parts.every((p) => typeof p.text === 'string')) return s.closeWith(1007, 'clientContent.turns 不对')
        }
        s.clientContents.push(cc)
        if (cc.turnComplete && s.autoSpeak) {
          const last = cc.turns.at(-1).parts.at(-1).text
          s.agentSays(`收到：${last}`, { ms: 400, pieces: 1 })
        }
        return
      }
      case 'toolResponse': {
        for (const fr of m.toolResponse.functionResponses || []) {
          const call = s.calls.get(fr.id)
          if (!call) return s.closeWith(1007, `toolResponse 的 id 不认识：${fr.id}`)
          if (fr.name !== call.name) return s.closeWith(1007, `toolResponse 的 name 和调用对不上：${fr.name}`)
          if (!fr.response || typeof fr.response !== 'object') return s.closeWith(1007, 'FunctionResponse.response 必须是对象')
          if (fr.scheduling !== undefined && !SCHEDULING.has(fr.scheduling)) return s.closeWith(1007, `scheduling 不对：${fr.scheduling}`)
          if (fr.willContinue !== undefined && typeof fr.willContinue !== 'boolean') return s.closeWith(1007, 'willContinue 必须是布尔值')
          if (!call.open) {
            s.ignored.push(fr) // 文档：调用结束之后的回复不再理会
            continue
          }
          s.toolResponses.push(fr)
          if (fr.willContinue !== true) call.open = false
          const scheduling = fr.scheduling || 'WHEN_IDLE'
          const speak = fr.response.say || (fr.response.status === 'rejected' ? fr.response.message : null)
          if (speak && scheduling !== 'SILENT' && s.autoSpeak) s.agentSays(speak, { ms: 600, pieces: 2 })
        }
        return
      }
      default:
        return s.closeWith(1007, `不认识的客户端消息：${kind}`)
    }
  })
  return s
}

/**
 * @param {{ apiKey?: string, inactivityMs?: number, authFailure?: 'handshake'|'close', autoSpeak?: boolean, issueHandle?: boolean }} [opts]
 */
export async function startFakeGeminiLive(opts = {}) {
  const apiKey = opts.apiKey ?? 'test-gemini-key-not-real-0123'
  const ready = []
  const waiters = []
  const fake = {
    sessions: [],
    handshakes: [],
    handles: new Set(),
    _sessionReady(s) {
      const w = waiters.shift()
      if (w) { clearTimeout(w.timer); w.resolve(s) } else ready.push(s)
    },
  }
  const server = await startWsServer({
    handshake(request) {
      fake.handshakes.push(request)
      if (request.path !== FAKE_GEMINI_PATH) return { reject: 404, body: { error: { code: 404, message: 'Not Found', status: 'NOT_FOUND' } } }
      const key = request.query.key ?? request.headers['x-goog-api-key']
      if (key !== apiKey && opts.authFailure !== 'close') {
        return { reject: 403, body: { error: { code: 403, message: 'API key not valid. Please pass a valid API key.', status: 'PERMISSION_DENIED' } } }
      }
      return null
    },
    onConnection(conn, request) {
      fake.sessions.push(createSession(conn, request, opts, fake))
    },
  })
  fake.url = server.url
  fake.liveUrl = `${server.url}${FAKE_GEMINI_PATH}`
  fake.server = server
  fake.nextSession = ({ timeoutMs = 2000 } = {}) => {
    if (ready.length) return Promise.resolve(ready.shift())
    return new Promise((resolve, reject) => {
      const w = { resolve, timer: setTimeout(() => reject(new Error(`等了 ${timeoutMs} 毫秒没等到 setupComplete`)), timeoutMs) }
      w.timer.unref?.()
      waiters.push(w)
    })
  }
  fake.close = async () => {
    for (const s of fake.sessions) clearTimeout(s.inactivityTimer)
    await server.close()
  }
  return fake
}
