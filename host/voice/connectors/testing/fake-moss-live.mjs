/**
 * 测试用的假 MOSS-Live-1.1 服务器（WSS /v1/realtime）。事件名、字段按官方接口参考（2026-12-22 读取）演，
 * 事件的先后和时间关系按 2026-12-22 真实连接录下来的事件流演（脱敏后存在下面的 RECORDED 里；见 ../moss-live.README.md）。
 * 只监听 127.0.0.1 的系统分配端口，不碰网络。
 *
 *   const fake = await startFakeMossLive({ apiKey })
 *   fake.url                 ws://127.0.0.1:<port>          fake.liveUrl   ws://127.0.0.1:<port>/v1/realtime
 *   fake.handshakes          每次握手的请求（含被拒的）
 *   const s = await fake.nextSession()   下一个会话（media.configured 发出之后才 resolve）
 *   await fake.close()
 *
 * 选项：
 *   apiKey                   握手要的密钥（Authorization: Bearer …），不对回 401
 *   handshakeStatuses        头几次握手依次回这些 HTTP 状态（例如 [429, 429]），之后正常接受
 *   rejectHandshake          每次都回这个状态
 *   sessionUpdateError       session.updated 的 data.error 固定回这句（模拟配置被拒）
 *   mediaError               media.configured 的 data.error 固定回这句
 *   autoSpeak                缺省 true：response.create 之后自动“说”一句（speech 的转写就是原文）
 *   replyDelayMs             自动说之前等多久（缺省 5 毫秒；测排队时调大，让“正在进行”的窗口长一点）
 *   syncReplyText            同步工具的结果回去之后，原来那次回应接着走时说的话（缺省不出声就结束，实测是常态）
 *   onCancel                 'hold' 时收到 response.cancel 只记下来，什么时候收完由测试决定；缺省立刻照实测的顺序收完
 *   dropStacked              叠上去的 speech / instructions 怎么处理（实测会石沉大海）：
 *                            'call_ids'（缺省）只在工具结果引出的回应进行中时丢；'any' 任何回应进行中都丢；false 不丢
 *
 * 会话 s 的演法（都立刻发出；要隔开时间就在测试里 await）：
 *   s.send(action, data)                                   发一条 { action, data }（顺便记下哪些回应开始了、结束了）
 *   s.userTurn({ turn, text, outcome, runId, partials })   用户说了一句：input.speech.started → input.transcript.updated×n →
 *                                                          input.speech.stopped → input.transcript.done →（outcome 为 response 时
 *                                                          response.created）→ input.completed
 *   s.reply({ runId, turnId, text, ms, chunkMs })          它说一句：response.audio.started →（context + 二进制）×n → response.audio.done
 *                                                          → output.transcript.updated → output.transcript.done → response.ended
 *   s.audio({ runId, turnId, ms, chunkMs })                只发声音块（24 kHz PCM16 的正弦）
 *   s.functionCall({ name, args, callId, runId, mode })    response.function_call_arguments.done（异步的 task_id 是 “<runId>.call_<…>”）
 *   s.responseDone(callIds)                                response.done（汇总同样的调用，测去重）
 *   s.audioStop(runId, { reason })   s.interrupted(runId, { text, reason })
 *   s.serverClose({ reason, code })                        session.closing → session.closed → 关连接
 *   s.error(code, message)                                 error
 *   s.replay(events, { scale })                            按录下来的事件流重演（时间乘以 scale）；返回 Promise
 *   s.terminate()                                          不握手直接断（模拟断网）
 * 记录：s.received（全部客户端 JSON）、s.binaryFrames（原样）、s.audioFrames（去掉 0x00 的音频帧）、
 *   s.videoFrames（解析过帧头：{ source, tag, samples, flags, data }）、s.config（合并后的会话配置）、s.media、
 *   s.outputs（function_call_output）、s.responses（被接受的 response.create）、s.dropped（叠上去被丢的）、s.appends、
 *   s.cancels、s.playback（playback.* 回执）、s.mic（mic_state 的历史）、s.videoState、
 *   s.log（两个方向的 JSON 按先后：{ dir: 'in'|'out', action, data }）
 */
import { startWsServer } from './ws-server.mjs'

export const FAKE_MOSS_PATH = '/v1/realtime'
export const FAKE_MOSS_MODELS = Object.freeze(['moss-live-1.1', 'moss-live-1.1-2026-12-03', 'moss-live-1.0'])
const OUT_RATES = [48000, 24000, 16000]
const LANGS = ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'ru', 'it', 'pt', 'tr', 'el', 'id', 'ms']
const SESSION_FIELDS = ['persona', 'instructions', 'tools', 'scenario', 'idle_timeout_s', 'wake_policy', 'reply_language']
const ERR_BODY = {
  401: { error: { message: 'invalid api key', type: 'authentication_error', code: 'invalid_api_key' } },
  402: { error: { message: 'billing error', type: 'billing_error', param: null, code: 'insufficient_credits' } },
  429: { error: { message: 'concurrency limit exceeded', type: 'rate_limit_error', code: 'concurrency_limit_exceeded' } },
}

/** 一段 24 kHz PCM16 单声道小端的正弦（峰值约 8000）。 */
export function tonePcm(ms, rate = 24000, { freq = 220, amplitude = 8000 } = {}) {
  const n = Math.max(1, Math.round((ms * rate) / 1000))
  const buf = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(amplitude * Math.sin((2 * Math.PI * freq * i) / rate)), i * 2)
  return buf
}

/** 把文字按字切成 n 段的累计前缀（模拟 transcript.updated 的完整快照）。 */
export function prefixes(text, n) {
  const chars = [...String(text)]
  const k = Math.max(1, Math.min(n, chars.length))
  const out = []
  for (let i = 1; i <= k; i++) out.push(chars.slice(0, Math.ceil((chars.length * i) / k)).join(''))
  return out
}

let uid = 0
const nextId = (p) => `${p}${(++uid).toString(36).padStart(4, '0')}`

function createSession(conn, request, opts, fake) {
  const s = {
    conn,
    request,
    id: `sess-${nextId('')}`,
    received: conn.received,
    binaryFrames: [],
    audioFrames: [],
    videoFrames: [],
    attached: false,
    tagged: false,
    config: { tools: [] },
    media: null,
    outputs: [],
    responses: [],
    dropped: [],
    appends: [],
    cancels: [],
    playback: [],
    mic: [],
    videoState: [],
    log: [],                   // 两个方向的 JSON 按先后：{ dir: 'in'|'out', action, data }
    calls: new Map(),          // call_id → { name, acked, data }
    runs: new Map(),           // run_id → { turnId, ended, kind, clientEventId }
    turnSeq: 0,
    closed: false,
    autoSpeak: opts.autoSpeak !== false,

    send(action, data = {}) {
      if (action === 'response.created' && data.run_id && !s.runs.has(data.run_id)) {
        s.runs.set(data.run_id, { turnId: data.turn_id, ended: false, kind: 'model', clientEventId: data.client_event_id ?? null })
      }
      if ((action === 'response.ended' || action === 'response.interrupted') && s.runs.has(data.run_id)) s.runs.get(data.run_id).ended = true
      if (action === 'response.function_call_arguments.done') s.calls.set(data.call_id, { name: data.name, acked: false, data })
      s.log.push({ dir: 'out', action, data })
      return conn.sendJson({ action, data })
    },

    error(code, message = code, extra = {}) {
      return s.send('error', { type: 'error', error: { code, message, ...extra } })
    },

    nextTurn() { s.turnSeq += 1; return String(s.turnSeq) },

    activeRun() {
      for (const [id, r] of s.runs) if (!r.ended) return { id, ...r }
      return null
    },

    userTurn({ turn = s.nextTurn(), text = '你好。', outcome = 'response', runId = nextId('run-'), partials = 3 } = {}) {
      s.send('input.speech.started', {})
      const parts = prefixes(text.replace(/[。！？.!?]$/, ''), partials)
      for (const p of parts) s.send('input.transcript.updated', { stable_text: p, text: p, turn })
      s.send('input.speech.stopped', {})
      s.send('input.transcript.done', { text, turn })
      if (outcome === 'response') {
        s.send('response.created', { kind: 'speech', run_id: runId, turn_id: turn })
        s.send('input.completed', { item_id: nextId('item_'), outcome, run_id: runId, turn })
      } else {
        s.send('input.completed', { outcome, turn })
      }
      return { turn, runId }
    },

    audio({ runId, turnId, ms = 300, chunkMs = 100 } = {}) {
      const turn = turnId ?? s.runs.get(runId)?.turnId ?? '1'
      for (let done = 0; done < ms; done += chunkMs) {
        const len = Math.min(chunkMs, ms - done)
        s.send('response.audio.context', { run_id: runId, turn_id: turn, chunk_id: nextId('c'), duration_ms: len })
        conn.sendBinary(tonePcm(len))
      }
    },

    reply({ runId = nextId('run-'), turnId, text = '好的。', ms = 400, chunkMs = 100, created = false } = {}) {
      if (!s.runs.has(runId) || created) {
        s.send('response.created', { kind: 'speech', run_id: runId, turn_id: turnId ?? s.nextTurn() })
      }
      const turn = turnId ?? s.runs.get(runId).turnId
      s.send('response.audio.started', { kind: 'speech', run_id: runId, turn_id: turn })
      s.audio({ runId, turnId: turn, ms, chunkMs })
      s.send('response.audio.done', { run_id: runId, turn_id: turn })
      for (const p of prefixes(text, 2)) s.send('output.transcript.updated', { run_id: runId, text: p, turn_id: turn })
      s.send('output.transcript.done', { run_id: runId, text, turn_id: turn })
      s.send('response.ended', { item_id: nextId('item_'), run_id: runId, status: 'completed', turn_id: turn })
      return runId
    },

    functionCall({ name, args = {}, callId = nextId('call-'), runId, mode = 'async_effect', revision = 1, taskId } = {}) {
      const data = {
        arguments: typeof args === 'string' ? args : JSON.stringify(args),
        call_id: callId,
        item_id: `item_${callId}`,
        name,
        output_index: 0,
        response_id: nextId('run-tool-'),
        type: 'response.function_call_arguments.done',
      }
      if (mode !== 'sync') {
        Object.assign(data, {
          execution_mode: mode,
          task_id: taskId ?? `${runId ?? nextId('run-')}.call_${nextId('')}`,
          revision,
          arguments_sha256: '0'.repeat(64),
        })
      } else {
        // 实测（2026-12-22 的消息时序）：同步工具的调用是某一次回应发出的，那次回应停在调用上等结果——
        // 结果和 call_ids 回去之后是它接着走完（response.ended），服务器不为 call_ids 另发 response.created。
        let run = runId && s.runs.has(runId) && !s.runs.get(runId).ended ? runId : null
        if (!run) {
          run = runId ?? nextId('run-')
          s.send('response.created', { kind: 'speech', run_id: run, turn_id: s.nextTurn() })
        }
        data.response_id = run
        const rec = s.runs.get(run)
        rec.waitingCalls = rec.waitingCalls ?? new Set()
        rec.waitingCalls.add(callId)
      }
      s.send('response.function_call_arguments.done', data)
      return callId
    },

    responseDone(callIds) {
      const output = callIds.map((id, i) => {
        const c = s.calls.get(id)
        return { type: 'function_call', call_id: id, item_id: `item_${id}`, name: c?.name, arguments: c?.data?.arguments ?? '{}', output_index: i, status: 'completed' }
      })
      s.send('response.done', { type: 'response.done', response: { id: nextId('run-tool-'), status: 'completed', output } })
    },

    audioStop(runId, { reason = 'barge-in' } = {}) {
      s.send('response.audio.stop', { reason, run_id: runId, turn_id: s.runs.get(runId)?.turnId ?? '1' })
    },

    interrupted(runId, { text = '', reason = 'barge-in' } = {}) {
      s.send('response.interrupted', { item_id: nextId('item_'), reason, run_id: runId, text, turn_id: s.runs.get(runId)?.turnId ?? '1' })
    },

    usage() {
      return { total_duration_ms: 12000, audio_duration_ms: 9000, video_duration_ms: 0, standby_audio_duration_ms: 3000, standby_audio_and_video_duration_ms: 0, web_search_count: 0 }
    },

    serverClose({ reason = 'max duration reached', code = 1000 } = {}) {
      s.send('session.closing', { code, reason, reconnect: false })
      s.send('session.closed', { session_id: s.id, usage: s.usage() })
      s.closed = true
      setTimeout(() => conn.close(1000, '').catch?.(() => {}), 10)
    },

    /** 按录下来的事件流重演：events 是 [{ t, action, data } | { t, audio: { run, turn, ms } }]，t 是毫秒。 */
    replay(events, { scale = 1 } = {}) {
      const t0 = Math.min(...events.map((e) => e.t))
      return new Promise((resolve) => {
        let left = events.length
        for (const e of events) {
          setTimeout(() => {
            if (!s.closed && !conn.closed) {
              if (e.audio) s.audio({ runId: e.audio.run, turnId: e.audio.turn, ms: e.audio.ms })
              else s.send(e.action, e.data)
            }
            if (--left === 0) resolve()
          }, Math.max(0, (e.t - t0) * scale))
        }
      })
    },

    terminate() { conn.terminate() },
  }

  const speakBack = (runId, turnId, text) => {
    if (!s.autoSpeak) return
    setTimeout(() => { if (!conn.closed && !s.runs.get(runId)?.ended) s.reply({ runId, turnId, text, ms: 300 }) }, opts.replyDelayMs ?? 5)
  }

  const validTool = (t) => {
    if (!t || t.type !== 'function') return 'tools[].type 必须是 function'
    if (typeof t.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(t.name)) return `工具名不合法：${t.name}`
    if (t.name === 'delegate') return 'reserved tool name: delegate'
    if (typeof t.description !== 'string' || !t.description.trim()) return `工具 ${t.name} 没有说明`
    const mode = t.execution_mode ?? 'sync'
    if (!['sync', 'async_query', 'async_effect'].includes(mode)) return `execution_mode 不对：${mode}`
    if (mode === 'async_query' && t.read_only !== true) return 'async_query 必须 read_only true'
    if (mode === 'async_effect' && t.read_only !== false) return 'async_effect 必须 read_only false'
    return null
  }

  const validateUpdate = (cfg) => {
    if (!cfg || typeof cfg !== 'object') return 'missing session'
    for (const k of Object.keys(cfg)) if (!SESSION_FIELDS.includes(k)) return `unknown field: ${k}`
    if (cfg.instructions !== undefined && (typeof cfg.instructions !== 'string' || [...cfg.instructions].length > 16000)) return 'invalid instructions'
    if (cfg.tools !== undefined) {
      if (!Array.isArray(cfg.tools) || cfg.tools.length > 128) return 'invalid tools'
      const names = new Set()
      for (const t of cfg.tools) {
        const bad = validTool(t)
        if (bad) return bad
        if (names.has(t.name)) return `duplicate tool: ${t.name}`
        names.add(t.name)
      }
    }
    if (cfg.idle_timeout_s !== undefined && cfg.idle_timeout_s !== null && cfg.idle_timeout_s !== 0
      && !(Number.isFinite(cfg.idle_timeout_s) && cfg.idle_timeout_s >= 5 && cfg.idle_timeout_s <= 60)) return 'invalid idle_timeout_s'
    if (cfg.reply_language !== undefined && cfg.reply_language !== null && cfg.reply_language !== '' && cfg.reply_language !== 'auto'
      && !LANGS.includes(cfg.reply_language)) return 'invalid reply_language'
    if (cfg.scenario !== undefined && cfg.scenario !== null && typeof cfg.scenario === 'object'
      && cfg.scenario.preset !== undefined && !['eager', 'normal', 'cautious'].includes(cfg.scenario.preset)) return 'invalid scenario'
    if (cfg.wake_policy != null && !['speech', 'speech_and_vision', 'none'].includes(cfg.wake_policy.type)) return 'invalid wake_policy'
    return null
  }

  conn.onBinary((buf) => {
    s.binaryFrames.push(buf)
    if (!s.tagged) { s.audioFrames.push(buf); return }
    const tag = buf[0]
    if (tag === 0x00) s.audioFrames.push(buf.subarray(1))
    else if (tag === 0x05 || tag === 0x06) {
      s.videoFrames.push({ tag, source: tag === 0x06 ? 'screen' : 'camera', samples: buf.readBigUInt64LE(1), flags: buf[9], data: buf.subarray(10) })
    }
  })

  conn.onJson((m) => {
    const action = m?.action
    s.log.push({ dir: 'in', action, data: m })
    if (!s.attached && action !== 'attach_session') {
      s.error('invalid_request', '第一条消息必须是 attach_session')
      setTimeout(() => conn.close(1008, 'Invalid session option').catch?.(() => {}), 5)
      return
    }
    switch (action) {
      case 'attach_session':
        s.attached = true
        s.send('session_attached', { actual_model_id: 'moss-live-1.1-2026-12-03', delegation: m.delegation?.type ?? 'none', memory_scope: 'session', session_id: s.id })
        return
      case 'change_voice':
        s.send('voice_changed', { name: m.voice_name })
        return
      case 'session.update': {
        const bad = opts.sessionUpdateError ?? validateUpdate(m.session)
        if (bad) {
          s.send('session.updated', { error: opts.sessionUpdateError ?? `invalid session configuration: ${bad}`, tools: (s.config.tools || []).map((t) => t.name) })
          return
        }
        s.config = { ...s.config, ...m.session }
        const data = { error: '', tools: (s.config.tools || []).map((t) => t.name).sort() }
        if (m.session.reply_language) data.reply_language = m.session.reply_language
        s.send('session.updated', data)
        return
      }
      case 'media.mode':
        if (m.binary_protocol === 'tagged-v1') s.tagged = true
        return
      case 'media.configure': {
        s.media = m
        const out = m.output_audio || {}
        const rate = out.sample_rate ?? 48000
        const problem = opts.mediaError ?? (out.format && out.format !== 'pcm16' ? 'unsupported output_audio.format' : !OUT_RATES.includes(rate) ? 'invalid output_audio.sample_rate' : null)
        const video = { interval_ms: m.video?.interval_ms ?? 1000, jpeg_quality: m.video?.jpeg_quality ?? 0.75, max_long_side: m.video?.max_long_side ?? 512 }
        const codecs = m.video?.stream?.codecs
        if (Array.isArray(codecs)) {
          const codec = codecs.find((c) => ['vp9', 'vp8', 'h264'].includes(c))
          if (codec) {
            const st = m.video.stream
            // 实测：上传的长边和码率被压到 standard 预设的上限（960、1200 kbit/s）
            video.stream = {
              codec,
              fps: Math.min(30, st.fps ?? 30),
              bitrate_kbps: Math.min(1200, st.bitrate_kbps ?? 1200),
              keyframe_interval_ms: st.keyframe_interval_ms ?? 60000,
              max_long_side: Math.min(960, st.max_long_side ?? 960),
            }
          }
        }
        s.send('media.configured', {
          available: { input_audio: ['pcm16', 'opus'], output_audio: ['pcm16', 'opus', 'mp3'], profiles: ['low', 'standard'], video_codecs: ['vp9', 'vp8', 'h264'] },
          error: problem ?? '',
          input_audio: { channels: 1, format: 'pcm16', framing: 's16le', sample_rate: 16000 },
          output_audio: { channels: 1, format: 'pcm16', framing: 's16le', sample_rate: problem ? 48000 : rate },
          playback: m.playback ?? 'client',
          profile: 'custom',
          video,
        })
        if (!problem) fake._sessionReady(s)
        return
      }
      case 'mic_state':
        s.mic.push(m.enabled)
        return
      case 'video.state':
        s.videoState.push({ source: m.source, enabled: m.enabled })
        return
      case 'conversation.item.create': {
        const item = m.item || {}
        if (item.type === 'function_call_output') {
          const call = s.calls.get(item.call_id)
          if (!call) return s.error('unknown_call_id', `unknown call_id: ${item.call_id}`)
          call.acked = true
          s.outputs.push({ callId: item.call_id, output: item.output })
          s.send('conversation.item.created', { item: { call_id: item.call_id, id: `item_${item.call_id}`, type: 'function_call_output' }, type: 'conversation.item.created' })
          return
        }
        if (item.type === 'message') {
          const content = item.content
          if (!['user', 'assistant'].includes(item.role)) return s.error('invalid_item', 'role 不对')
          if (typeof content === 'string' && ([...content].length < 1 || [...content].length > 8000)) return s.error('invalid_item', 'content 长度要 1–8000')
          if (item.id !== undefined && (!/^[A-Za-z0-9_-]{1,64}$/.test(item.id) || item.id.startsWith('item_'))) return s.error('invalid_item', 'id 不合法')
          const id = item.id ?? nextId('item_')
          s.send('conversation.item.created', { item: { id, role: item.role, type: 'message' }, type: 'conversation.item.created' })
          return
        }
        return s.error('invalid_item', `不认识的 item.type：${item.type}`)
      }
      case 'response.create': {
        const r = m.response || {}
        const kinds = ['call_ids', 'speech', 'instructions'].filter((k) => r[k] !== undefined)
        if (kinds.length !== 1) return s.error('invalid_response_request', 'call_ids、speech、instructions 三选一')
        if (r.call_ids !== undefined) {
          if (!Array.isArray(r.call_ids) || !r.call_ids.length) return s.error('invalid_response_request', 'call_ids 不能为空')
          for (const id of r.call_ids) if (!s.calls.get(id)?.acked) return s.error('invalid_response_request', `call_id 还没有确认写入：${id}`)
        }
        if (r.speech !== undefined && (typeof r.speech !== 'string' || [...r.speech].length < 1 || [...r.speech].length > 2000)) return s.error('invalid_response_request', 'speech 长度要 1–2000')
        if (r.instructions !== undefined && (typeof r.instructions !== 'string' || [...r.instructions].length < 1 || [...r.instructions].length > 4000)) return s.error('invalid_response_request', 'instructions 长度要 1–4000')
        // 实测：工具结果引出的回应还没结束时再发 instructions，那一条石沉大海，没有任何回执
        const active = s.activeRun()
        const mode = opts.dropStacked === undefined ? 'call_ids' : opts.dropStacked
        if (r.call_ids === undefined && active && (mode === 'any' || (mode === 'call_ids' && active.kind === 'reply'))) {
          s.dropped.push({ ...r, eventId: m.event_id ?? null })
          return
        }
        s.responses.push({ ...r, eventId: m.event_id ?? null })
        if (r.call_ids !== undefined) {
          // 同步工具：发出这些调用的回应还停着等结果时，是它接着走完，不另开一次回应（见 functionCall）
          const resumed = new Set()
          for (const id of r.call_ids) {
            const run = s.calls.get(id)?.data?.response_id
            const rec = run ? s.runs.get(run) : null
            if (rec && !rec.ended && rec.waitingCalls?.has(id)) { rec.waitingCalls.delete(id); resumed.add(run) }
          }
          if (resumed.size) {
            for (const run of resumed) {
              const rec = s.runs.get(run)
              rec.kind = 'reply'
              setTimeout(() => {
                if (conn.closed || rec.ended) return
                // 缺省它拿到结果之后不出声就结束（实测是常态）；syncReplyText 给了就先把这句话说出来（实测有时会解说一句）
                if (opts.syncReplyText && s.autoSpeak) s.reply({ runId: run, turnId: rec.turnId, text: opts.syncReplyText, ms: 300 })
                else s.send('response.ended', { item_id: nextId('item_'), run_id: run, status: 'completed', turn_id: rec.turnId })
              }, opts.replyDelayMs ?? 5)
            }
            return
          }
        }
        const runId = nextId('run-')
        const turnId = s.nextTurn()
        s.send('response.created', { kind: 'speech', run_id: runId, turn_id: turnId, ...(m.event_id ? { client_event_id: m.event_id } : {}) })
        s.runs.get(runId).kind = r.call_ids ? 'reply' : 'app'
        const text = r.speech ?? (r.instructions !== undefined ? `（照指令说）${r.instructions}` : '好的，接着来。')
        speakBack(runId, turnId, text)
        return
      }
      case 'response.cancel': {
        s.cancels.push({ runId: m.run_id ?? null, eventId: m.event_id ?? null })
        if (opts.onCancel === 'hold') return // 测试自己决定什么时候收完
        let runId = m.run_id ?? null
        if (!runId && m.event_id) for (const [id, r] of s.runs) if (r.clientEventId === m.event_id) runId = id
        const run = runId ? s.runs.get(runId) : null
        if (!run || run.ended) return s.error('unknown_response', `unknown response: ${m.run_id ?? m.event_id}`)
        s.audioStop(runId, { reason: 'client' })
        s.interrupted(runId, { text: '', reason: 'client' })
        return
      }
      case 'session.thinking.append':
      case 'session.instructions.append': {
        const kind = action.split('.')[1]
        if (typeof m.content !== 'string' || ![...m.content].length) return s.error('invalid_content', 'content 必须非空')
        if ([...m.content].length > 2000) return s.error('content_too_long', 'content 最多 2000 个字符', { client_event_id: m.event_id ?? '' })
        if (m.delegation_id != null) return s.error('unknown_delegation_id', `unknown delegation: ${m.delegation_id}`, { client_event_id: m.event_id ?? '' })
        s.appends.push({ kind, content: m.content, eventId: m.event_id ?? null })
        const ack = `session.${kind}.appended`
        s.send(ack, { client_event_id: m.event_id ?? '', delegation_id: null, type: ack })
        return
      }
      case 'playback.chunk.completed':
      case 'playback.completed':
      case 'playback.stopped':
        s.playback.push({ ...m })
        return
      case 'client_context.update':
        s.send('client_context.updated', { accepted: true, error: '' })
        return
      case 'ping':
        s.send('pong', { client_timestamp: m.timestamp ?? null, server_recv_timestamp: Date.now() })
        return
      case 'session.close':
        s.closed = true
        s.send('session.closed', { session_id: s.id, usage: s.usage() })
        setTimeout(() => conn.close(1000, '').catch?.(() => {}), 5)
        return
      default:
        s.error('invalid_public_request', `unknown action: ${action}`)
    }
  })
  return s
}

/**
 * @param {{ apiKey?: string, handshakeStatuses?: number[], rejectHandshake?: number, sessionUpdateError?: string,
 *   mediaError?: string, autoSpeak?: boolean, replyDelayMs?: number,
 *   dropStacked?: 'call_ids'|'any'|false }} [opts]
 */
export async function startFakeMossLive(opts = {}) {
  const apiKey = opts.apiKey ?? 'sk-fake-moss-0123456789'
  const queue = [...(opts.handshakeStatuses || [])]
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
      const forced = opts.rejectHandshake ?? queue.shift()
      if (forced) return { reject: forced, body: ERR_BODY[forced] ?? { error: { message: 'error', code: String(forced) } } }
      if (request.path !== FAKE_MOSS_PATH) return { reject: 404, body: { error: { message: `not found: ${request.path}` } } }
      if (request.headers.authorization !== `Bearer ${apiKey}`) return { reject: 401, body: ERR_BODY[401] }
      if (!FAKE_MOSS_MODELS.includes(request.query.model)) return { reject: 400, body: { error: { message: `unknown model: ${request.query.model}` } } }
      return null
    },
    onConnection(conn, request) {
      sessions.push(createSession(conn, request, opts, fake))
    },
  })
  fake.url = server.url
  fake.liveUrl = `${server.url}${FAKE_MOSS_PATH}`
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

// ───────────────────────── 录下来的事件流（2026-12-22 真实连接，脱敏） ─────────────────────────
// t 是毫秒：插话那段以用户开口为 0，其余以用户那句话说完为 0。编号（run_id、call_id、item_id、session_id、哈希）换成了假的，
// 文字是合成录音的内容和模型的原话。声音块合并成段（{ audio: { run, ms } }）：真实的是每块 100 毫秒，开头约 2 秒的量一下子发完，
// 之后按实时速度发。

/** 函数调用模式：“帮我打开计算器，算一下十二乘以三十四等于多少。” → 应一声（1.4 秒出声）→ computer_task（话说完 3.6 秒）。 */
const TOOL_TURN = [
  { t: -5040, action: 'input.speech.started', data: {} },
  { t: -1730, action: 'input.transcript.updated', data: { stable_text: '帮我打开计算器', text: '帮我打开计算器', turn: '1' } },
  { t: -1320, action: 'input.transcript.updated', data: { stable_text: '帮我打开计算器，算', text: '帮我打开计算器，算', turn: '1' } },
  { t: -780, action: 'input.transcript.updated', data: { stable_text: '帮我打开计算器，算一下', text: '帮我打开计算器，算一下', turn: '1' } },
  { t: -290, action: 'input.transcript.updated', data: { stable_text: '帮我打开计算器，算一下十二乘', text: '帮我打开计算器，算一下十二乘', turn: '1' } },
  { t: 229, action: 'input.transcript.updated', data: { stable_text: '帮我打开计算器，算一下十二乘以', text: '帮我打开计算器，算一下十二乘以', turn: '1' } },
  { t: 300, action: 'input.speech.stopped', data: {} },
  { t: 393, action: 'input.transcript.done', data: { text: '帮我打开计算器，算一下十二乘以三十四等于多少。', turn: '1' } },
  { t: 635, action: 'response.created', data: { kind: 'speech', run_id: 'run-rec-ack', turn_id: '1' } },
  { t: 636, action: 'input.completed', data: { item_id: 'item_rec_u1', outcome: 'response', run_id: 'run-rec-ack', turn: '1' } },
  { t: 1387, action: 'response.audio.started', data: { kind: 'speech', run_id: 'run-rec-ack', turn_id: '1' } },
  { t: 1391, audio: { run: 'run-rec-ack', turn: '1', ms: 2000 } },
  { t: 3145, action: 'output.transcript.updated', data: { run_id: 'run-rec-ack', text: '好，', turn_id: '1' } },
  { t: 3544, action: 'output.transcript.updated', data: { run_id: 'run-rec-ack', text: '好，这就去', turn_id: '1' } },
  {
    t: 3574,
    action: 'response.function_call_arguments.done',
    data: {
      arguments: '{"mode": "act", "request": "打开计算器，计算 12 乘以 34，并把结果显示出来。"}',
      arguments_sha256: '1'.repeat(64),
      call_id: 'call-rec-task',
      execution_mode: 'async_effect',
      item_id: 'item_call-rec-task',
      name: 'computer_task',
      output_index: 0,
      response_id: 'run-rec-tool1',
      revision: 1,
      task_id: 'run-rec-ack.call_0000000000000001',
    },
  },
  { t: 3600, audio: { run: 'run-rec-ack', turn: '1', ms: 1900 } },
  { t: 4512, action: 'output.transcript.updated', data: { run_id: 'run-rec-ack', text: '好，这就去开计算器。', turn_id: '1' } },
  { t: 4607, action: 'response.audio.done', data: { run_id: 'run-rec-ack', turn_id: '1' } },
  { t: 6305, action: 'output.transcript.updated', data: { run_id: 'run-rec-ack', text: '好，这就去开计算器。\n\n正在开，算出来我告诉你。', turn_id: '1' } },
  { t: 6564, action: 'output.transcript.done', data: { run_id: 'run-rec-ack', text: '好，这就去开计算器。\n\n正在开，算出来我告诉你。', turn_id: '1' } },
  { t: 6567, action: 'response.ended', data: { item_id: 'item_rec_a1', run_id: 'run-rec-ack', status: 'completed', turn_id: '1' } },
]

/** 有事在做时用户说“停。” → “好，停了。”（1.4 秒出声）→ stop_task（话说完 2.2 秒）。 */
const STOP_TURN = [
  { t: -70, action: 'input.speech.started', data: {} },
  { t: 302, action: 'input.speech.stopped', data: {} },
  { t: 402, action: 'input.transcript.done', data: { text: '停。', turn: '2' } },
  { t: 658, action: 'response.created', data: { kind: 'speech', run_id: 'run-rec-stop', turn_id: '2' } },
  { t: 659, action: 'input.completed', data: { item_id: 'item_rec_u2', outcome: 'response', run_id: 'run-rec-stop', turn: '2' } },
  { t: 1418, action: 'response.audio.started', data: { kind: 'speech', run_id: 'run-rec-stop', turn_id: '2' } },
  { t: 1694, audio: { run: 'run-rec-stop', turn: '2', ms: 800 } },
  {
    t: 2193,
    action: 'response.function_call_arguments.done',
    data: {
      arguments: '{}', arguments_sha256: '2'.repeat(64), call_id: 'call-rec-stop',
      execution_mode: 'async_effect', item_id: 'item_call-rec-stop', name: 'stop_task', output_index: 0, response_id: 'run-rec-tool2',
      revision: 1, task_id: 'run-rec-stop.call_0000000000000002',
    },
  },
  { t: 2274, action: 'response.audio.done', data: { run_id: 'run-rec-stop', turn_id: '2' } },
  { t: 2493, action: 'output.transcript.done', data: { run_id: 'run-rec-stop', text: '好，停了。', turn_id: '2' } },
  { t: 2494, action: 'response.ended', data: { item_id: 'item_rec_a2', run_id: 'run-rec-stop', status: 'completed', turn_id: '2' } },
]

/** 它在念一段长播报时用户插话“等一下，先别说了。”：开口 1.2 秒后服务器叫停（barge-in），这一句定稿是用户听到的部分；插话本身 no_response。 */
const BARGE_IN = [
  { t: -2550, action: 'response.created', data: { kind: 'speech', run_id: 'run-rec-long', turn_id: '1' } },
  { t: -2500, action: 'response.audio.started', data: { kind: 'speech', run_id: 'run-rec-long', turn_id: '1' } },
  { t: -2400, audio: { run: 'run-rec-long', turn: '1', ms: 2000 } },
  { t: -2100, action: 'output.transcript.updated', data: { run_id: 'run-rec-long', text: '下', turn_id: '1' } },
  { t: -1500, action: 'output.transcript.updated', data: { run_id: 'run-rec-long', text: '下面说一下', turn_id: '1' } },
  { t: -1000, audio: { run: 'run-rec-long', turn: '1', ms: 1500 } },
  { t: -400, action: 'output.transcript.updated', data: { run_id: 'run-rec-long', text: '下面说一下今天的天气：', turn_id: '1' } },
  { t: 200, action: 'output.transcript.updated', data: { run_id: 'run-rec-long', text: '下面说一下今天的天气：上午', turn_id: '1' } },
  { t: 350, action: 'input.speech.started', data: {} },
  { t: 400, audio: { run: 'run-rec-long', turn: '1', ms: 1000 } },
  { t: 600, action: 'output.transcript.updated', data: { run_id: 'run-rec-long', text: '下面说一下今天的天气：上午晴，', turn_id: '1' } },
  { t: 1140, action: 'output.transcript.updated', data: { run_id: 'run-rec-long', text: '下面说一下今天的天气：上午晴，气', turn_id: '1' } },
  { t: 1184, action: 'response.audio.stop', data: { reason: 'barge-in', run_id: 'run-rec-long', turn_id: '1' } },
  { t: 1185, action: 'response.interrupted', data: { item_id: 'item_rec_l1', reason: 'barge-in', run_id: 'run-rec-long', text: '下面说一下今天的天气：上午晴，气', turn_id: '1' } },
  { t: 1300, audio: { run: 'run-rec-long', turn: '1', ms: 500 } },
  { t: 2310, action: 'input.speech.stopped', data: {} },
  { t: 2400, action: 'input.transcript.done', data: { text: '等一下，先别说了。', turn: '2' } },
  { t: 2790, action: 'input.completed', data: { outcome: 'no_response', turn: '2' } },
]

/** 待机中开口：首字不丢，session.resumed 和 response.created 同时到（话说完 0.69 秒），应答延迟和活跃时一样。 */
const STANDBY_WAKE = [
  { t: -3230, action: 'session.paused', data: { idle_timeout_s: 20, reason: 'idle_timeout', wake_policy: { type: 'speech' } } },
  { t: -2380, action: 'input.speech.started', data: {} },
  { t: -200, action: 'input.transcript.updated', data: { stable_text: '你好', text: '你好', turn: '1' } },
  { t: 300, action: 'input.transcript.updated', data: { stable_text: '你好，你能', text: '你好，你能', turn: '1' } },
  { t: 340, action: 'input.speech.stopped', data: {} },
  { t: 437, action: 'input.transcript.done', data: { text: '你好，你能听到我说话吗？', turn: '1' } },
  { t: 686, action: 'session.resumed', data: { paused_ms: 3914, reason: 'speech' } },
  { t: 687, action: 'response.created', data: { kind: 'speech', run_id: 'run-rec-hi', turn_id: '1' } },
  { t: 688, action: 'input.completed', data: { item_id: 'item_rec_u3', outcome: 'response', run_id: 'run-rec-hi', turn: '1' } },
  { t: 1116, action: 'response.audio.started', data: { kind: 'speech', run_id: 'run-rec-hi', turn_id: '1' } },
  { t: 1119, audio: { run: 'run-rec-hi', turn: '1', ms: 1700 } },
  { t: 1259, action: 'response.audio.done', data: { run_id: 'run-rec-hi', turn_id: '1' } },
  { t: 2880, action: 'output.transcript.updated', data: { run_id: 'run-rec-hi', text: '在的，听得清清楚楚。', turn_id: '1' } },
  { t: 2960, action: 'output.transcript.done', data: { run_id: 'run-rec-hi', text: '在的，听得清清楚楚。', turn_id: '1' } },
  { t: 2961, action: 'response.ended', data: { item_id: 'item_rec_a3', run_id: 'run-rec-hi', status: 'completed', turn_id: '1' } },
]

export const RECORDED = Object.freeze({ toolTurn: TOOL_TURN, stopTurn: STOP_TURN, bargeIn: BARGE_IN, standbyWake: STANDBY_WAKE })
