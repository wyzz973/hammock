import { FakeNative } from './fake-native.mjs'

/**
 * 让主机把假桌面当驱动用，整条链（主机、外壳端口、会话、模型）一起跑：
 *
 *   HAMMOCK_SCREEN_NATIVE_MODULE=bench/screen/native-module.mjs HAMMOCK_SCREEN_DESK='{"open":["notes"]}' node host/server.mjs
 *
 * HAMMOCK_SCREEN_DESK 是 JSON，可以不给：
 *   data   各应用的开始状态，如 {"notes":{"notes":[…],"open":1}}
 *   sys    系统开关，如 {"volume":20}
 *   now    假桌面的钟：毫秒或者 "2026-12-23T10:08"。不给就用真的钟，和主机写进提示词的时刻一致
 *   open   开始就摆在桌面上的，照先后：应用的 key，或者 ["browser", {"url":"https://shop.example/"}]
 *   pad    让看一眼、读控件至少花多少毫秒，缺省和真机差不多
 */
export async function createNative() {
  const text = process.env.HAMMOCK_SCREEN_DESK?.trim()
  let desk
  try { desk = text ? JSON.parse(text) : {} } catch (err) { throw new Error(`HAMMOCK_SCREEN_DESK 不是 JSON：${err.message}`) }
  const { open = [], now = Date.now(), ...options } = desk
  const native = await FakeNative.open({ pad: { look: 20, elements: 80 }, ...options, now: typeof now === 'string' ? new Date(now).getTime() : now })
  for (const item of open) await native.desk.open(...[item].flat())
  return native
}
