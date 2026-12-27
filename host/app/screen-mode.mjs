import { hasAppAllowlist } from '../actions/app-allowlist.mjs'
import { LAUNCHER_BUNDLE_IDS } from '../core/product.mjs'
import { rolesNow } from '../models/roles.mjs'
import { createScreenPlanner } from '../models/screen.mjs'
import { createAwake } from '../screen/awake.mjs'
import { createScreenSession } from '../screen/index.mjs'
import { screenHiddenAppsFrom, screenKeepAwakeFrom, screenSearchUrlFrom } from '../settings/choices.mjs'
import { loadConfig } from '../settings/store.mjs'
import { installedApps, overhear } from '../voice/overhear.mjs'

/** 照现在的设置建规划器：谁动手、谁细看、谁顶班。用了谁、为什么没用上谁，都写进日志。 */
async function plannerNow() {
  const { hands, careful, standby } = await rolesNow(await loadConfig())
  const say = ({ using, why }) => `${using ?? '没有'}（${why}）`
  console.log(`[model] 动手 ${say(hands)}，细看 ${say(careful)}，顶班 ${say(standby)}`)
  return createScreenPlanner(hands.using, { careful: careful.using, standby: standby.using, onWarning: (text) => console.warn('[model]', text) })
}

/**
 * 接管整台电脑（docs/dev/screen.md）：会话背后做事的那一套，第一次用到才建，建好了接上外壳。
 * @param {Object} o
 * @param {Object} o.session   ./session.mjs 的
 * @param {()=>import('../shell/shell-hub.mjs').ShellHub} o.hub
 * @param {()=>Object|null} o.front   语音前台
 * @param {boolean} o.settingsWindow  有没有我们自己的设置窗口可开：从应用包里起的才有
 * @param {()=>void} [o.onAnswered]    他只是问，答完了（没动手，外壳那边不出“做完了”）
 */
export function createScreenMode({ session, hub, hooks, permissions, front, settingsWindow, onAnswered = () => {} }) {
  const SCRIPTED = 'HAMMOCK_SCREEN_PLANNER_MODULE'

  /** 建好了给 ShellHub，只建一次；没建成的抛出来，下回再建。 */
  async function open() {
    const swapped = await hooks.load('HAMMOCK_SCREEN_NATIVE_MODULE')
    const native = swapped ? await swapped.createNative() : session.nativeClient
    const settings = await loadConfig()
    const awake = !swapped && screenKeepAwakeFrom(settings) ? createAwake() : null
    const screen = createScreenSession({
      // 屏幕上看得见的名字、装着的应用，听写要照着写
      native: front() ? overhear(native, (names) => front().hint(names), { apps: swapped ? [] : installedApps() }) : native,
      shell: hub(),
      tracer: session.tracer,
      planner: hooks.value(SCRIPTED) ? async () => (await hooks.load(SCRIPTED)).createPlanner() : plannerNow,
      options: {
        // 他自己藏的，加上我们自己的引导和设置窗口：那上面有连接、服务地址、同意按钮
        excludeBundleIds: [...new Set([...screenHiddenAppsFrom(settings), ...LAUNCHER_BUNDLE_IDS])],
        searchUrl: screenSearchUrlFrom(settings),
        // 有应用名单时只许动名单里的。驱动只认包标识；名单里一个包标识都没有，就什么都不许动
        onlyBundleIds: hasAppAllowlist(settings) ? [...settings.allowedApps.filter((app) => /^[\w-]+(?:\.[\w-]+)+$/.test(app)), 'none.allowed'] : null,
        openSettings: swapped ? null : permissions.guide,
        settingsWindow,
        onRunning: (running) => {
          awake?.(running)
          session.setRunning(running)
        },
      },
    })
    screen.on('unready', ({ error }) => console.warn('[host] 还没准备好：', error?.message || error))
    screen.on('trouble', ({ error }) => console.warn('[host] 停下来了：', error?.code ?? error))
    screen.on('idle', ({ outcome }) => { if (outcome === 'answered') onAnswered() })
    session.screen = screen
    return screen
  }

  return { open }
}
