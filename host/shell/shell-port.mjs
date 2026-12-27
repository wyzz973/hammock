import { SETTINGS_PAGES } from '../core/contract.mjs'

/**
 * 主机和外壳（shell/ 的 hammock-shell）之间说的话（contract “外壳”一段）：一行一个 JSON，怎么送在 ./native-shell.mjs。
 *
 * voice、voice_level、voice_text、voice_intent 和外壳发来的 voice 是 contract “外壳消息的增补”：外壳和语音前台
 * （host/voice/front.mjs）之间的对话消息。ink、label、ink_clear 画在整块屏幕上。
 * prefs 是设置窗口改的，由启动器递过来（host/app/launcher.mjs）。capsule 是藏起来、叫回来：外壳说了算，主机只是转告。
 */
export const TO_SHELL_TYPES = Object.freeze(['state', 'caption', 'step', 'pointer', 'confirm', 'confirm_clear', 'done', 'fail',
  'ink', 'label', 'ink_clear', 'prefs', 'capsule',
  'voice', 'voice_level', 'voice_text', 'voice_intent'])
export const FROM_SHELL_TYPES = Object.freeze(['hello', 'summon', 'intent', 'retract', 'hold', 'confirm_result', 'resume', 'stop', 'cancel', 'dismiss',
  'open_settings', 'open', 'capsule', 'quit', 'voice'])

/** 用户的一句话不算数的原因（retract）。 */
export const RETRACT_REASONS = Object.freeze(['chat', 'aside', 'dropped'])

/** 外壳 voice 消息的 action。 */
export const VOICE_ACTIONS = Object.freeze(['start', 'stop', 'mute', 'unmute', 'screen_on', 'screen_off', 'quiet_on', 'quiet_off'])

const str = (v) => (v === undefined || v === null || v === '' ? null : String(v))

/**
 * 校验外壳发来的消息，返回规整后的副本；不合格时抛出带说明的错误。窗口编号一律换成字符串。
 */
export function normalizeShellMessage(raw) {
  if (!raw || typeof raw !== 'object') throw new TypeError('外壳消息必须是对象')
  const type = raw.type
  if (!FROM_SHELL_TYPES.includes(type)) throw new TypeError(`未知的外壳消息类型：${type}`)
  switch (type) {
    case 'hello': {
      const ids = Array.isArray(raw.windowIds) ? raw.windowIds.map(str).filter((id) => id && /^\d+$/.test(id)) : []
      return { type, pid: Number.isInteger(raw.pid) ? raw.pid : null, windowIds: ids }
    }
    case 'intent': {
      const text = String(raw.text ?? '').trim()
      if (!text) throw new TypeError('intent 需要 text')
      return {
        type, text,
        final: raw.final !== false,
        source: raw.source === 'voice' ? 'voice' : 'text',
        mode: raw.mode === 'guide' ? 'guide' : 'act',
        // 边听边做：用户这句话的编号，没说完的和定稿的用同一个
        ...(str(raw.turnId) ? { turnId: str(raw.turnId) } : {}),
        // 同一句话的另一份听写，只有语音前台会带
        ...(raw.source === 'voice' && typeof raw.heard === 'string' && raw.heard.trim() ? { heard: raw.heard.trim().slice(0, 600) } : {}),
      }
    }
    case 'retract': {
      if (!str(raw.turnId)) throw new TypeError('retract 需要 turnId')
      return { type, turnId: str(raw.turnId), reason: RETRACT_REASONS.includes(raw.reason) ? raw.reason : 'chat' }
    }
    case 'hold': {
      if (!str(raw.turnId)) throw new TypeError('hold 需要 turnId')
      return { type, turnId: str(raw.turnId) }
    }
    case 'confirm_result': {
      if (typeof raw.id !== 'string' || !raw.id) throw new TypeError('confirm_result 需要 id')
      if (raw.decision !== 'approve' && raw.decision !== 'deny') throw new TypeError('decision 只能是 approve 或 deny')
      return { type, id: raw.id, decision: raw.decision }
    }
    case 'stop':
      return { type, source: ['esc', 'button', 'voice'].includes(raw.source) ? raw.source : 'button' }
    case 'open': {
      if (raw.page === undefined) return { type } // 菜单里的“设置…”：上次看的那一页
      if (!SETTINGS_PAGES.includes(raw.page)) throw new TypeError(`设置窗口里没有这一页：${raw.page}`)
      return { type, page: raw.page }
    }
    case 'capsule': {
      if (typeof raw.hidden !== 'boolean') throw new TypeError('capsule 需要 hidden')
      return { type, hidden: raw.hidden }
    }
    case 'voice': {
      if (!VOICE_ACTIONS.includes(raw.action)) throw new TypeError(`voice 的 action 只能是 ${VOICE_ACTIONS.join('、')}`)
      return { type, action: raw.action }
    }
    default:
      return { type }
  }
}
