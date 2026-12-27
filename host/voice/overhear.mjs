/**
 * 听写要照着写的名字从哪儿来：会话每看一眼屏幕，这里顺手把看得见的名字给听写（VoiceFront 的 hint）。
 *
 *   overhear(native, hint, { apps })   包在原生驱动外面，会话照常用它，不用知道有这回事；看一眼的结果原样给会话，不等、不改、不多问
 *   installedApps()                    装着哪些应用：屏幕上看不见，却最常说
 *
 * 取的是窗口标题、应用名、控件的名字、整块屏上认出来的字，和会话打过的字、打开过的应用。输入框里现在的内容不取：那可能是他正在写的私事。
 * 不进画面的应用，驱动本来就不给标题、不给控件。
 */
import { execFile } from 'node:child_process'

/** 看到的。 */
const SEEN = {
  lookScreen: ({ front, windows }) => [front, ...(windows ?? [])].flatMap((w) => [w?.title, w?.name]),
  frontElements: ({ title, elements, texts }) => [title, ...(elements ?? []).map((e) => e.label), ...(texts ?? []).map((t) => t.text)],
  screenText: ({ lines }) => (lines ?? []).map((l) => l.text),
}
/** 用过的。 */
const USED = {
  openForward: ({ app }) => [app],
  screenInput: ({ do: what, text }) => (what === 'type' ? [text] : []),
}

/**
 * @param {{ request: Function }} native
 * @param {(names: string[]) => void} hint
 * @param {{ apps?: string[]|Promise<string[]> }} [o]
 * @returns 用法和 native 一样
 */
export function overhear(native, hint, { apps: installed = [] } = {}) {
  let apps = []
  const last = new Map()
  const tell = (method, names) => {
    const some = names.filter((n) => typeof n === 'string' && n)
    const key = some.join('\n')
    if (!some.length || last.get(method) === key) return // 等画面变的时候一秒看几十次，看到的都一样
    last.set(method, key)
    hint([...some, ...apps]) // 装着的应用跟在后面：看过的多了也挤不掉
  }
  const request = (method, params, options) => {
    if (USED[method]) tell(method, USED[method](params ?? {}))
    const asked = native.request(method, params, options)
    if (SEEN[method]) void asked.then((got) => tell(method, SEEN[method](got ?? {}))).catch(() => {})
    return asked
  }
  void Promise.resolve(installed).then((names) => { apps = names; if (apps.length) hint(apps) }).catch(() => {})
  return new Proxy(native, {
    get(target, key) {
      if (key === 'request') return request
      const value = Reflect.get(target, key, target) // 它有私有字段，方法只认原来的 this
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

const APPLICATIONS = /^(?:(?:\/System)?|\/Users\/[^/]+)\/Applications\/|^\/System\/Library\/CoreServices\/Finder\.app$/

/**
 * 显示的名字和文件名都要：“无边记”“Freeform”两种都有人说。问聚焦的索引，约 0.1 秒；驱动的 findApps 只给没有本地化的名字。
 * 问不到是空的，不抛错。
 * @returns {Promise<string[]>}
 */
export function installedApps({ run = execFile } = {}) {
  return new Promise((resolve) => {
    run('/usr/bin/mdfind', ['-attr', 'kMDItemDisplayName', 'kMDItemContentType == "com.apple.application-bundle"'], { maxBuffer: 8 << 20, timeout: 5000 }, (err, out) => {
      const names = new Set()
      for (const line of err ? [] : String(out).split('\n')) {
        const [, path, shown] = /^(\/.+?\.app)\s+kMDItemDisplayName = (.+)$/.exec(line) ?? []
        if (!path || path.includes('.app/') || !APPLICATIONS.test(path)) continue // 应用里面还会套着应用
        if (shown !== '(null)') names.add(shown.replace(/\.app$/, ''))
        names.add(path.slice(path.lastIndexOf('/') + 1, -4))
      }
      resolve([...names])
    })
  })
}
