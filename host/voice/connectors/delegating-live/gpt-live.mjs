/**
 * delegating-live 的方言：OpenAI GPT-Live 的 client 委托（Live API，WebSocket 主连接）。
 *
 * ⚠ 未经真实接口验证：手头没有 OpenAI 的密钥。按官方文档实现（2026-12-21 读取）：
 *   主连接参考   https://developers.openai.com/api/reference/resources/live/primary-websocket
 *   WebSocket   https://developers.openai.com/api/docs/guides/voice-websockets
 *   委托与工具   https://developers.openai.com/api/docs/guides/live-delegation
 *   会话管理     https://developers.openai.com/api/docs/guides/live-conversations
 *
 * 要点：
 *   - wss://api.openai.com/v1/live/sessions，不许带任何查询参数（模型名也不能放 URL 里）；鉴权只能用服务器端密钥
 *     Authorization: Bearer（没有给客户端用的临时密钥）。
 *   - 连上后第一条必须是 session.start：model、instructions（≤16384 token）、audio.format { type: 'audio/pcm', rate }、
 *     audio.output.voice（缺省 marin）、delegation { type: 'client' }。模型、说明、音频格式、音色、委托方式开始后都不能改。
 *     等 session.started 之后才发音频。音频格式上下行共用一个：PCM16 16000 或 24000。
 *   - 委托：session.delegation.created 只有 delegation.id、target 和时间轴位置 offset_ms，**不带任务文字**；
 *     要做什么得从用户的转写（session.input_transcript.delta）里拼，见 ../delegating-live.mjs 的 buildRequestFromLog。
 *   - 回灌：session.commentary.append（要说出来的，它会转述）和 session.thinking.append（不出声）都是
 *     { delegation_id: string|null, content }，每条最多 500 token；任何一条都会取消所有还没发出的自动应答。
 *     delegation_id 非空时必须是已知的 client 委托。
 *   - 不要求确认收到委托；没有让客户端取消、截断它说话的事件，也没有“一句说完”的事件；
 *     主连接上的 session.output_audio.delta 不带时间；转写片段带 start_ms、end_ms（从会话开始算的毫秒）。
 *   - 结束：session.close → session.closed（reason：close_requested、expired、content、remote_hangup、connection_lost；
 *     expired 是到了时长上限，文档没给具体数字，session.started 里有 expires_at）。断开的会话不能续上。
 */
import { dialOf } from '../socket.mjs'

/** 接在 provider 的 baseUrl（https://api.openai.com/v1）后面的路径。 */
const GPT_LIVE_PATH = 'live/sessions'
const GPT_LIVE_RATES = Object.freeze([16000, 24000])
const SPEECH_EAGERNESS = Object.freeze(['low', 'medium', 'high'])

export const gptLiveDialect = Object.freeze({
  name: 'gpt-live',
  label: 'GPT-Live',
  /** 文档：每条 append 最多 500 token。 */
  appendMaxTokens: 500,
  /** delegation_id 可以是 null（整个会话的背景）。 */
  thinkingNeedsDelegation: false,
  /** 委托事件不带任务文字，要从转写里拼。 */
  requestFromTranscript: true,
  startedType: 'session.started',
  tools: [],

  checkAudio({ inputRate, outputRate } = {}) {
    if (inputRate !== outputRate || !GPT_LIVE_RATES.includes(inputRate)) {
      return `GPT-Live 的 WebSocket 音频格式上下行共用一个，只能是 16000 或 24000（档案写的是 ${inputRate}/${outputRate}）`
    }
    return null
  },

  /** 连到哪儿（参数见 ../socket.mjs 的 dialOf）。不加任何查询参数。 */
  dial(call) {
    return dialOf(call, { endpoint: GPT_LIVE_PATH })
  },

  /** 第一条消息：session.start。instructions 原样放进 session.instructions。 */
  startMessage({ profile, instructions, voice, eventId }) {
    const q = profile?.session?.quirks || {}
    const session = {
      model: profile.model,
      audio: { format: { type: 'audio/pcm', rate: profile.audio.inputRate } },
      delegation: { type: 'client' },
    }
    if (instructions) session.instructions = instructions
    if (voice) session.audio.output = { voice }
    if (SPEECH_EAGERNESS.includes(q.speechEagerness)) session.speech_eagerness = q.speechEagerness
    if (Number.isInteger(q.acknowledgementDelayMs) && q.acknowledgementDelayMs >= 0 && q.acknowledgementDelayMs <= 800) {
      session.delegation.acknowledgement_delay_ms = q.acknowledgementDelayMs
    }
    return { type: 'session.start', event_id: eventId, session }
  },

  parseStarted(msg) {
    return { sessionId: msg?.session?.id ?? null, expiresAt: Number.isFinite(msg?.session?.expires_at) ? msg.session.expires_at : null }
  },

  /** session.delegation.created → { id, target, offsetMs }（不带任务文字）。 */
  decodeDelegation(msg) {
    const d = msg?.delegation || {}
    return {
      id: typeof d.id === 'string' ? d.id : null,
      target: d.target ?? null,
      offsetMs: Number.isFinite(msg?.offset_ms) ? msg.offset_ms : null,
      taskId: null,
      summary: '',
      supplements: [],
    }
  },

  decodeError(msg) {
    const e = msg?.error || {}
    return {
      type: e.type ?? null,
      code: e.code ?? null,
      message: e.message ?? '',
      param: e.param ?? null,
      clientEventId: e.client_event_id ?? msg?.client_event_id ?? null,
    }
  },

  commentary({ delegationId, content, eventId }) {
    return { type: 'session.commentary.append', event_id: eventId, delegation_id: delegationId ?? null, content }
  },

  thinking({ delegationId, content, eventId }) {
    return { type: 'session.thinking.append', event_id: eventId, delegation_id: delegationId ?? null, content }
  },

  mute(muted, eventId) {
    return { type: muted ? 'session.input_audio.mute' : 'session.input_audio.unmute', event_id: eventId }
  },

  audio(base64) {
    return { type: 'session.input_audio.append', audio: base64 }
  },

  close(eventId) {
    return { type: 'session.close', event_id: eventId }
  },
})

export default gptLiveDialect
