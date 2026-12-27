/**
 * 测设置命令用的“模型那边”：档案、找密钥、角色规则用真的，厂商目录换成一份短的，联网的几样换成假的。
 * 每次测试各拿一份，asked 里记着它被问过什么。
 */
import { JUDGE_PROFILE } from '../../models/judge.mjs'
import { listProfiles } from '../../models/profiles.mjs'
import { resolveProvider, vendorIdOf } from '../../models/providers.mjs'
import { rolesNow, whoSees } from '../../models/roles.mjs'
import { listUserVoiceProfiles, listVoiceProfiles } from '../../voice/index.mjs'

const vendor = (id, name, kinds, keyRequired = true) => ({ id, name, blurb: `${name} 的一句话`, kinds, keyUrl: keyRequired ? `https://${id}.example/keys` : null, keyRequired, verified: null, pick: null, fields: [] })
export const VENDORS = [
  vendor('deepseek', 'DeepSeek', ['model']), vendor('openai', 'OpenAI', ['model', 'ear', 'live']), vendor('gemini', 'Gemini', ['model', 'live']),
  { ...vendor('qwen', '百炼', ['model', 'ear', 'live']), fields: [{ id: 'workspace', name: '业务空间 ID', hint: '以 llm- 或 ws- 开头', url: 'https://qwen.example/workspace', kinds: ['ear', 'live'] }] },
  vendor('moss', 'MOSS', ['ear', 'live']), vendor('compatible', '自定义', ['model', 'ear', 'live'], false),
]

export function fakeModels(over = {}) {
  const asked = []
  return {
    asked, JUDGE_PROFILE,
    listProfiles, resolveProvider, rolesNow, vendorIdOf, whoSees,
    listVoiceProfiles: () => listVoiceProfiles({ onWarning: () => {} }),
    listUserVoiceProfiles: ({ env }) => listUserVoiceProfiles({ env, onWarning: () => {} }),
    listVendors: () => VENDORS,
    async listRemoteModels(request) { asked.push(request); return [{ id: 'fake-vl', vision: true, extra: '多的不往外带' }, { id: 'fake-text' }] },
    async checkConnection({ onStep, ...request }) {
      asked.push(request)
      for (const step of ['connect', 'key', 'vision']) onStep({ step, ok: true })
      return { ok: true, code: null, ms: 640, vision: true, coordSpace: 'norm-1000', precise: false, capabilities: { vision: true, coordSpace: 'norm-1000' }, tuning: { thinking: 'off' }, probed: { firstTokenMs: 640 } }
    },
    ...over,
  }
}

/** 假的试听写、试对话（service.mjs 的 CheckVoice）：每一步都报好，听成 heard。asked 里记着带了什么过去。 */
export function fakeVoice(steps, answer = {}) {
  const asked = []
  const check = async ({ onStep, signal, ...request }) => {
    asked.push(request)
    for (const step of steps) onStep({ step, ok: true })
    return { ok: true, code: null, ms: 410, text: '打开日历', ...answer }
  }
  return Object.assign(check, { asked })
}
