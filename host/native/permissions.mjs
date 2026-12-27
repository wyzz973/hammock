// 看屏幕、动键鼠要的两项系统权限：在系统设置里叫什么，缺的是哪一项，怎么带用户去给。
import { readFileSync } from 'node:fs'
import { PRODUCT_NAME } from '../core/product.mjs'
import { DEFAULT_NATIVE_CONFIG } from '../settings/native.mjs'

/**
 * 系统设置里那一页跟着系统版本变：[从哪个版本起, 叫什么, 收不收拖进列表的应用]，新的在前。
 * 启动器那边也要用，有同样的一张表（app/Sources/AppCore/PermissionNames.swift），由 permissions.test.mjs 比着。
 */
const PAGES = {
  accessibility: [[[27, 3], '系统与 App 保护覆盖', false], [[27, 0], '设备控制和数据访问', true], [[0, 0], '辅助功能', true]],
  screenRecording: [[[0, 0], '录屏与系统录音', true]],
}

/** 系统版本，[主, 次]。读不到当作老系统。 */
export function systemVersion(file = '/System/Library/CoreServices/SystemVersion.plist') {
  try {
    const version = /<key>ProductVersion<\/key>\s*<string>([\d.]+)<\/string>/.exec(readFileSync(file, 'utf8'))[1]
    const [major, minor = 0] = version.split('.').map(Number)
    return [major, minor]
  } catch { return [0, 0] }
}

/** 这一版系统上的那一页。 */
export function permissionPage(permission, [major, minor] = systemVersion()) {
  const [, name, takesDrops] = PAGES[permission].find(([[from, since]]) => major > from || (major === from && minor >= since))
  return { name, takesDrops }
}

export function permissionNames(system) {
  return Object.fromEntries(Object.keys(PAGES).map((permission) => [permission, permissionPage(permission, system).name]))
}

/** 这台电脑上叫什么。给用户看的话都用它。 */
export const PERMISSIONS = Object.freeze(permissionNames(systemVersion()))

/** 到了那一页怎么授权，一句。收拖动的那几页旁边有一张引导（permissionGuideParams），不用写，是 null；不收的那一页上原来没有这个应用，不写就找不着。 */
export function permissionSteps(permission, system) {
  return permissionPage(permission, system).takesDrops ? null : `点按“+”选择 ${PRODUCT_NAME}，再选“绕过系统保护”`
}

/**
 * 缺的是哪一项（PERMISSIONS 的键）；不是因为缺权限就是 null。
 * 驱动两项都报 PERMISSION_DENIED，是哪一项写在 details 或者说明里。截图失败时说明是系统自己的话，跟着系统语言走，看不出来；
 * 走到截图就只差录屏了，所以没有提到 accessibility 的都算它。
 */
export function missingPermission(err) {
  if (err?.code !== 'PERMISSION_DENIED') return null
  const named = err.details?.permission
  if (Object.hasOwn(PERMISSIONS, named ?? '')) return named
  return /accessibility/i.test(err.rawMessage || err.message || '') ? 'accessibility' : 'screenRecording'
}

/**
 * 两项权限现在怎么样：
 *   given    给了
 *   missing  没给
 *   partly   只给了几个应用（macOS 27.3 起“控制电脑”可以只给几个）
 *   stale    给了，可换了新的驱动也还不认：要重新打开整个应用
 *
 * 直接起的驱动才分得出后两种。录屏那一项每个进程只问系统一次，之后一直是旧答案，所以请它另起一个短命的进程去问（fresh）；
 * 新的说给了、干活的这个自己还说没有，就换一个新的。别的起法只问一句。
 *
 * @param {import('./native-helper.mjs').NativeHelperClient} native
 * @returns {Promise<Record<string, 'given'|'missing'|'partly'|'stale'|undefined>>}   键和 PERMISSIONS 一样；驱动没说的是 undefined
 */
export async function askPermissions(native) {
  const ask = async (params) => (await native.request('permissionStatus', params)) ?? {}
  const { inPlace } = native.config ?? {}
  const now = await ask(inPlace ? { fresh: true } : {})
  const state = Object.fromEntries(Object.keys(PERMISSIONS).map((p) => [p, now[p] === true ? 'given' : now[p] === false ? 'missing' : undefined]))
  if (!inPlace) return state
  if (now.control === 'some') state.accessibility = 'partly'
  const unaware = async () => { const own = await ask({}); return Object.keys(state).filter((p) => now[p] === true && own[p] === false) }
  if ((await unaware()).length) {
    await native.restart()
    for (const p of await unaware()) state[p] = 'stale'
  }
  return state
}

/** 驱动的 requestPermission、openPermissionSettings 要的参数：面板上和打不开时写什么。{application} 由驱动自己填。 */
export function permissionGuideParams(method, permission) {
  const name = PERMISSIONS[permission] ?? permission
  const settingsMessage = `请手动打开系统设置 > 隐私与安全性 > ${name}`
  if (method === 'openPermissionSettings') return { permission, settingsMessage }
  return {
    permission,
    settingsMessage,
    pollIntervalMs: DEFAULT_NATIVE_CONFIG.permissionPollIntervalMs,
    instruction: '将 {application} 拖入列表',
    backLabel: '返回',
    finderLabel: '在访达中显示',
    unavailableMessage: `找不到要授权的应用，请重新打开 ${PRODUCT_NAME}`,
  }
}
