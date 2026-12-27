/**
 * 接管整台电脑的会话的入口（docs/dev/screen.md）。
 *
 *   const session = createScreenSession({ native, shell, profileId: 'deepseek-flash', carefulProfileId: 'gpt-6.1-terra', tracer, options })
 *   session.handle({ type: 'intent', text: '打开备忘录', final: true })
 *   session.on('idle', ({ outcome, summary }) => …)
 */
import { DEFAULT_SCREEN_PROFILE } from '../settings/choices.mjs'
import { createScreenPlanner } from '../models/screen.mjs'
import { ScreenSession } from './session.mjs'

export { ScreenSession } from './session.mjs'

/**
 * profileId 动手的模型，carefulProfileId 看得更准的那个（想一想、在地图上找路；可以没有），standbyProfileId 没有它时谁来顶班。
 * 都可以是现取的函数。
 */
export function createScreenSession({ native, shell, planner = null, profileId = DEFAULT_SCREEN_PROFILE, carefulProfileId = null, standbyProfileId = null, tracer = null, options = {} }) {
  const now = (v) => (typeof v === 'function' ? v() : v)
  return new ScreenSession({
    native, shell, tracer, options,
    planner: planner ?? (async () => createScreenPlanner(await now(profileId), { careful: await now(carefulProfileId), standby: await now(standbyProfileId), ...options.plannerOptions })),
  })
}
