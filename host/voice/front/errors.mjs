/**
 * 对话结束时报给外壳的错误（contract 外壳 voice 消息的 error：{ code, message }），和切换到本机识别时给用户看的那句字幕。
 * 都是固定说法，不带厂商返回的原文（原文只进主机日志和轨迹，连接器已经清洗过密钥）。写法照 docs/dev/writing.md。
 */
import { vendorIdOf } from '../../models/providers.mjs'
import VENDORS from '../../models/vendors.json' with { type: 'json' }
import { failureCode, troubleOf } from '../connectors/base.mjs'

/** 和外壳卡片上的标题是同一句（shell/Sources/ShellCore/Copy.swift 的 voiceFailure）：外壳认代号，这里的给认不出代号的地方用。 */
export const VOICE_END_ERRORS = Object.freeze({
  mic_denied: '麦克风未授权',
  mic_unavailable: '未找到可用的麦克风',
  no_key: '语音服务缺少密钥',
  bad_key: '语音服务的密钥无效',
  no_money: '语音服务的额度已用尽',
  region: '语音服务不支持当前地区',
  no_access: '密钥无权使用此语音模型',
  no_model: '语音模型不存在',
  busy: '语音服务繁忙',
  offline: '无法连接语音服务',
  certificate: '语音服务的证书不受信任',
  down: '语音服务异常',
  connect: '无法连接语音服务',
  dropped: '语音连接已断开',
  audio: '无法使用麦克风',
  ear_missing: '未安装语音组件',
  ear_unsupported: '本机识别不可用',
})

export function endError(code) {
  return { code, message: VOICE_END_ERRORS[code] ?? VOICE_END_ERRORS.connect }
}

/** 音频进程报的麦克风状态（mic 不是 'ok'）→ 结束原因。 */
export function micError(status) {
  return endError(status?.mic === 'denied' ? 'mic_denied' : 'mic_unavailable')
}

/**
 * 本机听写用不了。为什么，音频进程说得清楚（detail，都在 audio/Sources/HammockAudio/ 里），照它分；原话只进日志。
 * 没装听写模型的装上就行；这台电脑、这种话用不了的，装了也没用。
 */
export function earError(detail) {
  return endError(/没有装/.test(detail) ? 'ear_missing' : /不支持|格式不是|要 macOS/.test(detail) ? 'ear_unsupported' : 'audio')
}

/** createVoiceSession 抛的错 → 结束原因。own 是档案的 session.errors。 */
export function connectError(err, own) {
  const code = failureCode(err, own)
  return endError(Object.hasOwn(VOICE_END_ERRORS, code) ? code : 'connect')
}

/** 填了密钥、还差的那一格叫什么：百炼是业务空间 ID。 */
const lackOf = ({ provider }) => VENDORS.find((v) => v.id === vendorIdOf(provider))?.fields?.[0]?.name ?? '地址'

/** 那一家怎么了，听写和实时对话都照这张表。long、capped 只有听写会报，dropped 只有实时对话会报。x 是那一家。 */
const TROUBLES = {
  no_key: (x) => `缺少${x}密钥`,
  no_base: (x, profile) => `${x}缺少${lackOf(profile)}`,
  auth: (x) => `${x}密钥无效`,
  billing: (x) => `${x}额度已用尽`,
  region: (x) => `${x}不支持当前地区`,
  model: (x) => `${x}模型不可用`,
  busy: (x) => `${x}繁忙`,
  unreachable: (x) => `无法连接${x}`,
  slow: (x) => `${x}响应超时`,
  long: () => '语音过长',
  capped: (x) => `${x}已达每小时用量上限`,
  certificate: (x) => `${x}证书不受信任`,
  down: (x) => `${x}服务异常`,
  dropped: (x) => `${x}连接已断开`,
}

/** 名字以字母、数字开头结尾的，和旁边的汉字隔一个空格。 */
const spaced = (name) => `${/^[!-~]/.test(name) ? ' ' : ''}${name}${/[!-~]$/.test(name) ? ' ' : ''}`
const nameOf = ({ session, label }) => spaced(session?.name ?? label)
const tidy = (text) => text.trim().replace(' ，', '，')
/**
 * 云端的听写、实时对话用不了，换成了本机的。换了就说，不能悄悄换：它不如云端的准。
 * why 是上面的一种，或者一个代号（对话的结束原因）。
 */
export const troubleText = (why, profile) => tidy(`${(TROUBLES[why] ?? TROUBLES[troubleOf(why)])(nameOf(profile), profile)}，已切换到本机识别`)
export const earBackText = (profile) => tidy(`已切换回${nameOf(profile)}`)

/** 给日志和轨迹看的一行错误说明（截断，不展开 cause）。 */
export function describeError(err) {
  const code = err?.code ? `${err.code}：` : ''
  return `${code}${String(err?.message ?? err ?? '未知错误')}`.slice(0, 300)
}
