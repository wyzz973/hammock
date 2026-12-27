/**
 * 停在半路的那张卡上写什么：发生了什么，下一步做什么。什么时候停、什么时候自己先再试一次，由会话定（session.mjs 的 #trouble）。
 * 写法照 docs/dev/writing.md：第一个句号之前是标题。按钮（继续、打开设置、打开系统设置）已经说清下一步的，就只有标题。
 */
import { PRODUCT_NAME } from '../core/product.mjs'
import { failureOf, whyFailed } from '../models/connectors/base.mjs'
import { PERMISSIONS, permissionSteps } from '../native/permissions.mjs'

/** 档案的名字念给他听时，不要后面的括号：“DeepSeek Flash（直连）”。 */
export const callIt = (label) => String(label).replace(/（[^）]*）$/, '')
/**
 * 模型出错时的下一步，键是 failureOf 的代号：[写什么, 要改的在设置窗口的哪一页, 卡上有“打开设置”时写什么]。
 * 第三样不写就和第一样相同；null 是按钮已经说清楚了。不在表里的（繁忙、超时）点“继续”就是重试，也不用写。
 */
const REMEDY = {
  no_key: ['请添加密钥', 'model', null],
  bad_key: ['请更换密钥', 'model', null],
  no_access: ['请更换模型或密钥', 'model'],
  no_money: ['请充值后继续'],
  offline: ['请检查网络', 'model', '请检查网络，或打开“使用系统代理”'],
  certificate: ['请更换网络', 'model', '请打开“信任系统证书”'],
  region: ['请更换服务商', 'model'],
  no_model: ['请更换模型', 'model'],
  no_vision: ['请更换模型', 'model'],
  too_long: ['请更换模型', 'model'],
  bad_request: ['请更换模型', 'model'],
  refused: ['请换个说法'],
}

const lines = (...parts) => parts.filter(Boolean).join('。')

/**
 * 这一项权限不行时的卡。授权以后会自己接着做，用不着写。
 * @param {string} permission
 * @param {string} [state]   见 askPermissions
 */
export function permissionCard(permission, state = 'missing') {
  const name = PERMISSIONS[permission]
  if (state === 'stale') return { reason: 'error', message: lines(`“${name}”权限尚未生效`, `请重新打开 ${PRODUCT_NAME}`) }
  if (state === 'partly') return { reason: 'permission', permission, message: lines(`“${name}”仅授权了部分应用`, '请移除后重新添加，选择“绕过系统保护”') }
  return { reason: 'permission', permission, message: lines(`需要“${name}”权限`, permissionSteps(permission)) }
}

/**
 * 别的错的卡。都有“继续”，除非带着 open：去设置窗口的那一页改好才能接着做。
 * @param {Error} err
 * @param {{settingsWindow?:boolean}} [o]   settingsWindow：有我们自己的设置窗口可开
 */
export function troubleCard(err, { settingsWindow = false } = {}) {
  if (err?.code === 'SESSION_LOCKED') return { reason: 'error', message: '已暂停：屏幕已锁定' }
  // 隐藏的应用开着，画面里又去不掉它：宁可不看
  if (err?.code === 'CAPTURE_FAILED') return { reason: 'error', message: lines('无法读取屏幕', '请退出隐藏的应用后继续') }
  const why = whyFailed(err)
  if (why && err.who) {
    const [then, page, inSettings = then] = REMEDY[failureOf(err)] ?? []
    const open = Boolean(page && settingsWindow)
    return { reason: 'error', message: lines(`${callIt(err.who)} ${why}`, open ? inSettings : then), ...(open ? { open: page } : {}) }
  }
  // 说不清是哪一种的：接口的原话是一串英文，不给他看
  if (err?.name === 'ModelError') return { reason: 'error', message: '模型未响应' }
  // 驱动和系统说的是英文，也不给他看；自己写的错是中文，说得清哪儿不对
  const raw = String(err?.message ?? err)
  if (err?.name === 'NativeError') return { reason: 'error', message: '控制组件未响应' }
  return { reason: 'error', message: /\p{Script=Han}/u.test(raw) ? `出现错误：${raw.slice(0, 80)}` : '出现错误' }
}
