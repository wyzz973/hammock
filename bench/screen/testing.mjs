/** 测试合用的：一个测试文件一个浏览器，一条测试一块新桌面。 */
import { after, before } from 'node:test'
import { Browser } from './browser.mjs'
import { FakeNative } from './fake-native.mjs'

/** 假桌面的钟从这一刻走起：周三。 */
export const NOW = new Date('2026-12-23T10:08').getTime()
export const pause = (ms) => new Promise((r) => setTimeout(r, ms))

/** 在测试文件顶上叫一次，拿回开桌面的函数：desk(t, ['notes', ['browser', { url }]], FakeNative 的选项)。测完自己关。 */
export function desks() {
  let browser
  before(async () => { browser = await Browser.launch({ width: 1512, height: 982, scale: 1600 / 1512 }) })
  after(async () => { await browser.close() })
  return async (t, open = [], options = {}) => {
    const native = await FakeNative.open({ browser, now: NOW, ...options })
    t.after(() => native.close())
    for (const item of open) await native.desk.open(...[item].flat())
    await pause(open.length ? 420 : 120)
    return native
  }
}

export const controls = async (native) => (await native.request('frontElements', { maxElements: 400 })).elements
export const called = async (native, label, role) => (await controls(native)).find((e) => e.label === label && (!role || e.role === role))
export const middle = ([x, y, w, h]) => ({ x: x + w / 2, y: y + h / 2 })
/** 照名字点一下控件，等它反应一下。 */
export async function click(native, label, { role, ...how } = {}) {
  const e = await called(native, label, role)
  if (!e) throw new Error(`没有叫“${label}”的控件：${(await controls(native)).map((x) => x.label).join('、').slice(0, 400)}`)
  const done = await native.request('screenInput', { do: 'click', ...middle(e.bounds), ...how })
  await pause(60)
  return done
}
export const press = (native, key, modifiers = []) => native.request('screenInput', { do: 'key', key, modifiers })
export const type = (native, text) => native.request('screenInput', { do: 'type', text })
/** 等到桌面的状态合要求；等不到也把最后的样子交回去，让断言说话。 */
export async function until(native, ok, ms = 3000) {
  for (const end = Date.now() + ms; ;) { const s = await native.desk.state(); if (ok(s) || Date.now() > end) return s; await pause(30) }
}
