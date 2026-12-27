/**
 * 起真的主机进程、但不碰桌面、不问真模型时用（两个测试钩子都指到这里，见 host/app/hooks.mjs）：
 *   HAMMOCK_SCREEN_NATIVE_MODULE   → createNative()：编出来的一块屏
 *   HAMMOCK_SCREEN_PLANNER_MODULE  → createPlanner()：照 HAMMOCK_SCREEN_SCRIPT（JSON 数组，一项是一次回话）回话
 */
import { appendFileSync } from 'node:fs'
import { StubNative, scripted } from './stub.mjs'

export function createNative() {
  const native = new StubNative()
  const log = process.env.HAMMOCK_SCREEN_NATIVE_LOG
  const request = native.request.bind(native), stop = native.stop.bind(native)
  const note = (entry) => { if (log) appendFileSync(log, `${JSON.stringify(entry)}\n`) }
  native.request = (method, params, o) => { note({ method, ...params }); return request(method, params, o) }
  native.stop = () => { note({ method: 'stop' }); return stop() }
  return native
}

export const createPlanner = () => scripted(...JSON.parse(process.env.HAMMOCK_SCREEN_SCRIPT))
