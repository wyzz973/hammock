/**
 * delegating-live 的方言：阿里百炼 Qwen-Audio-3.1-Live 的 Client 模式（/api-ws/v1/live）。
 *
 * ⚠ 未经真实接口验证：手头没有百炼的密钥。按官方文档实现（2026-12-21 读取）：
 *   接入指南   https://help.aliyun.com/zh/model-studio/qwen-audio-live
 *   客户端事件 https://help.aliyun.com/zh/model-studio/qwen-audio-live-client-events
 *   服务端事件 https://help.aliyun.com/zh/model-studio/qwen-audio-live-server-events
 *   模型页     https://help.aliyun.com/zh/model-studio/qwen-audio-3-1-live
 *
 * 要点：
 *   - 地址只认绑定业务空间的域名：wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/live?model=qwen-audio-3.1-live，
 *     鉴权 Authorization: Bearer <北京地域的百炼密钥>。地址由 provider dashscope 的 baseUrl（业务空间域名）换成 wss 再接上路径。
 *     旧的 /api-ws/v1/realtime 路径“不再维护”。
 *   - 第一条消息是 session.update（event_id 必填），session.model 用前台模型 qwen-audio-4.0-realtime-preview
 *     （URL 里的 model 是 qwen-audio-3.1-live，两者不同，文档就是这么写的）；turn_detection { type: 'duplex' } 才是全双工；
 *     delegation { type: 'client' } 由应用自己做事。等 session.updated 之后才能发音频。
 *   - instructions 一旦给了就整个替换内置提示词（内置提示词里可能有怎样委托的写法），由语音前台写好传进来，这里不改。
 *   - 音频固定：上行 16 kHz、下行 24 kHz，PCM16 单声道小端，base64。没有语言字段。
 *   - 它自己的事件格式（不是 OpenAI Realtime 的）：委托 session.delegation.created 带 delegation_id、summary（任务摘要）、
 *     context、supplements（同一个任务的补充，复用同一个 delegation_id）；回灌三条通道都用 content 字段：
 *       session.thinking.append     更新进度，暂不播报（delegation_id 必填，且必须来自这条连接收到的委托）
 *       session.instruction.append  需要向用户追问的条件（注意回执是复数的 session.instructions.appended）
 *       session.commentary.append   要让前台模型播报的结果（delegation_id 回传任务结果时必填，其余可省）
 *     文档没写 content 的长度上限，这里和 GPT-Live 一样按 500 token 截断（档案的 quirks.appendMaxTokens 可改）。
 *   - 前台自己也能调函数：在 session.tools 里声明，结果用 session.item.create 回一条 function_call_output；同一个事件还能写普通消息。
 *     声明的样子、调用装在哪个事件里、普通消息会不会打断它或者引它开口，都是推断。
 *   - 没有“开始说话 / 停止说话 / 被打断”的事件，没有 item 编号；转写和声音片段都带会话时间轴上的 start_ms、end_ms。
 *   - 结束：session.close（event_id 必填）→ session.closed（reason：close_requested、expired、content、remote_hangup、connection_lost）。
 *   - 按会话时长计费，含静音和空闲；最多同时 5 条连接；文档说单次会话没有时长上限。
 */
import { FRONT_TOOL_SPECS, voiceError } from '../base.mjs'
import { dialOf, safeUrl } from '../socket.mjs'

/** 实时接口在业务空间域名下的路径。 */
const QWEN_LIVE_PATH = '/api-ws/v1/live'
/** session.update 里的前台模型（文档示例；双工对话必须用它）。 */
const QWEN_FOREGROUND_MODEL = 'qwen-audio-4.0-realtime-preview'

function parseJson(text) {
  if (typeof text !== 'string' || !text) return null
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

function str(v) {
  return typeof v === 'string' ? v.trim() : ''
}

export const qwenDialect = Object.freeze({
  name: 'qwen',
  label: 'Qwen-Audio-Live',
  /** 回灌文字的上限（token）。文档没写，自定。 */
  appendMaxTokens: 500,
  /** thinking.append 必须带这条连接上的委托编号。 */
  thinkingNeedsDelegation: true,
  /** 委托事件自带任务摘要，不用从转写里拼。 */
  requestFromTranscript: false,
  /** 会话配置被接受的事件。 */
  startedType: 'session.updated',
  /** 前台的三个函数里，交事情的那个走自带的委托，不声明。 */
  tools: FRONT_TOOL_SPECS.filter(({ name }) => name !== 'delegate').map((t) => ({ type: 'function', ...t })),

  checkAudio({ inputRate, outputRate } = {}) {
    if (inputRate !== 16000 || outputRate !== 24000) {
      return `Qwen-Audio-Live 的音频固定为上行 16000、下行 24000（档案写的是 ${inputRate}/${outputRate}）`
    }
    return null
  },

  /** 连到哪儿（参数见 ../socket.mjs 的 dialOf）。查询串 model 是必须的。 */
  dial({ profile, credentials, url }) {
    const dial = dialOf({ profile, credentials, url }, { endpoint: QWEN_LIVE_PATH, query: { model: '$model' } })
    const host = new URL(dial.url).hostname
    // 通用域名（dashscope.aliyuncs.com）连不上 Live：文档说只支持业务空间域名
    if (!url && /(^|\.)aliyuncs\.com$/i.test(host) && !/\.maas\.aliyuncs\.com$/i.test(host)) {
      throw voiceError('VOICE_CONFIG',
        `Qwen-Audio-Live 只认绑定业务空间的域名（形如 https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com），现在的地址是 ${safeUrl(dial.url)}：`
        + '请设置 DASHSCOPE_WORKSPACE_ID，或把 DASHSCOPE_BASE_URL 设成业务空间域名；密钥要用北京地域的。',
        { reason: 'endpoint' })
    }
    return dial
  },

  /** 第一条消息：session.update。instructions 原样放进 session.instructions。 */
  startMessage({ profile, instructions, voice, tools, eventId }) {
    const q = profile?.session?.quirks || {}
    const session = {
      model: q.foregroundModel || QWEN_FOREGROUND_MODEL,
      modalities: ['text', 'audio'],
      turn_detection: { type: 'duplex' },
      input_audio_format: 'pcm',
      output_audio_format: 'pcm',
      delegation: { type: 'client' },
    }
    if (tools.length) session.tools = tools
    if (instructions) session.instructions = instructions
    if (voice) session.voice = voice
    return { type: 'session.update', event_id: eventId, session }
  },

  parseStarted(msg) {
    return { sessionId: msg?.session?.id ?? null }
  },

  /**
   * session.delegation.created → { id, offsetMs, taskId, summary, supplements }。
   * summary 依次取：顶层 summary、context.summary、兼容字段 arguments（JSON 字符串）里的 summary。
   */
  decodeDelegation(msg) {
    const args = parseJson(msg?.arguments)
    const summary = str(msg?.summary) || str(msg?.context?.summary) || str(args?.summary)
    const supplements = Array.isArray(msg?.supplements)
      ? msg.supplements.map((s) => str(s?.summary) || str(s?.context?.summary)).filter(Boolean)
      : []
    return {
      id: typeof msg?.delegation_id === 'string' ? msg.delegation_id : null,
      offsetMs: Number.isFinite(msg?.offset_ms) ? msg.offset_ms : null,
      taskId: typeof msg?.task_id === 'string' ? msg.task_id : null,
      summary,
      supplements,
    }
  },

  /**
   * 它调了声明过的函数 → { id, name }，别的消息是 null。文档只说调用是一条 function_call 的条目，没查到装在哪个事件里，
   * 所以不挑事件名：消息本身、消息里的条目、response.event 里包着的那条，哪个像就是哪个。
   */
  decodeCall(msg) {
    const call = [msg, msg.item, msg.event?.item].find((x) => typeof x?.call_id === 'string' && typeof x.name === 'string')
    return call ? { id: call.call_id, name: call.name } : null
  },

  callOutput({ id, output, eventId }) {
    return { type: 'session.item.create', event_id: eventId, item: { type: 'function_call_output', call_id: id, output: JSON.stringify(output) } }
  },

  /** 写一条普通消息，只让它知道。 */
  message({ content, eventId }) {
    return { type: 'session.item.create', event_id: eventId, item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: content }] } }
  },

  decodeError(msg) {
    const e = msg?.error || {}
    return {
      type: e.type ?? null,
      code: e.code ?? null,
      message: e.message ?? '',
      clientEventId: e.event_id ?? msg?.client_event_id ?? null,
    }
  },

  commentary({ delegationId, content, eventId }) {
    const m = { type: 'session.commentary.append', event_id: eventId }
    if (delegationId) m.delegation_id = delegationId
    m.content = content
    return m
  },

  thinking({ delegationId, content, eventId }) {
    return { type: 'session.thinking.append', event_id: eventId, delegation_id: delegationId, content }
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

export default qwenDialect
