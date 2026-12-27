/**
 * 每个方法收哪些参数、多大算数。和真驱动一样严（NativeProtocol.generated.swift、ScreenInput.swift、ScreenLooks.swift、ScreenElements.swift）：
 * 多给一项、给错一样都报错。会话写错的参数在假桌面上就该露出来，不要等到真机。
 */
import { NativeError } from '../../host/native/native-helper.mjs'
import { keyEvent, modifierBits } from './keys.mjs'

/** 键盘最上面那排：不进有焦点的输入框，整台电脑收。 */
export const MEDIA_KEYS = new Set(['playpause', 'next', 'previous', 'volumeup', 'volumedown', 'mute', 'brightnessup', 'brightnessdown'])
export const isMedia = (p) => p.do === 'key' && MEDIA_KEYS.has(String(p.key).toLowerCase())

const text = (v) => typeof v === 'string'
const flag = (v) => typeof v === 'boolean'
const number = (lo = -Infinity, hi = Infinity) => (v) => typeof v === 'number' && v >= lo && v <= hi
const whole = (lo, hi) => (v) => Number.isInteger(v) && v >= lo && v <= hi
const one = (...list) => (v) => list.includes(v)
const any = (...oks) => (v) => oks.some((ok) => ok(v))
const every = (ok, min = 0, max = Infinity) => (v) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(ok)
const object = (fields, ...need) => (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && need.every((k) => k in v) && Object.entries(v).every(([k, x]) => fields[k]?.(x) === true)

const ids = every((v) => text(v) && v !== '')
const picture = { maxLongSide: whole(16, 8192), quality: (v) => number(0, 1)(v) && v > 0 }
const region = (v) => every(number(), 4, 4)(v) && v[2] > 0 && v[3] > 0
/** 照着谁找：看过的那一张里的一块，或者学过的一个样子的编号。 */
const sample = any(object({ seq: whole(0, 2 ** 53), rect: region }, 'seq', 'rect'), object({ id: (v) => text(v) && v !== '' }, 'id'))

export const FIELDS = {
  permissionStatus: { fresh: flag },
  lookScreen: {
    display: any(one('front', 'cursor', 'main'), whole(1, 2 ** 32 - 1)), image: any(one(true, false, null), object({ ...picture, region: any(one(null), region) })),
    after: number(), quietMs: number(0, 60_000), timeoutMs: number(0, 60_000), since: whole(0, 2 ** 31 - 1), trail: any(one(false, null), object({ ...picture, max: whole(1, 5) })),
    excludeWindowIds: every((v) => /^[1-9]\d*$/.test(String(v)), 0, 256), excludeBundleIds: ids, text: flag,
  },
  stopScreen: {},
  frontElements: { maxElements: whole(1, 2000), maxTexts: whole(0, 2000), timeoutMs: number(20, 10_000), excludeBundleIds: ids },
  elementAt: { x: number(), y: number(), timeoutMs: number(10, 5000) },
  locateText: { text: (v) => text(v) && v.trim() !== '' && v.length <= 2000, x: number(), y: number(), radius: number(8, 2000), timeoutMs: number(10, 10_000) },
  screenText: { display: any(one('front', 'cursor', 'main'), whole(1, 2 ** 32 - 1)), region, timeoutMs: number(0, 5000) },
  shapesAt: { x: number(), y: number(), radius: number(8, 200), timeoutMs: number(10, 5000) },
  findLike: { sample, region, near: every(number(), 2, 2), radius: number(1, 10_000), max: whole(1, 200), timeoutMs: number(20, 5000) },
  reflex: {
    sample, act: object({ button: one('left', 'right', 'middle'), count: whole(1, 3), modifiers: every(one('alt', 'command', 'control', 'ctrl', 'fn', 'option', 'shift', 'win')), holdMs: number(0, 10_000) }),
    region, windowId: (v) => /^[1-9]\d*$/.test(String(v)), same: whole(1, 99), max: whole(1, 1000), idleMs: number(50, 60_000), totalMs: number(100, 60_000), gapMs: number(0, 10_000), onlyBundleIds: every(text),
  },
  screenInput: {
    do: one('move', 'click', 'down', 'up', 'drag', 'scroll', 'key', 'type'), x: number(), y: number(), button: one('left', 'right', 'middle'), count: whole(1, 3),
    modifiers: every(one('alt', 'command', 'control', 'ctrl', 'fn', 'option', 'shift', 'win')), path: every(every(number(), 2, 2), 2, 512), durationMs: number(0, 10_000), holdMs: number(0, 10_000), cornerMs: number(0, 1000),
    dx: number(-50_000, 50_000), dy: number(-50_000, 50_000), key: text, text: (v) => text(v) && v !== '', onlyBundleIds: every(text),
    expect: any(one(null), (v) => object({ seq: whole(-(2 ** 53), 2 ** 53), x: number(), y: number(), radius: number(2, 400), tolerance: number(0, 1) }, 'seq')(v) && paired(v)),
  },
  openForward: { app: text, url: (v) => text(v) && /^\s*https?:\/\/[^\s/]/i.test(v), onlyBundleIds: ids },
  raiseWindow: { windowId: (v) => text(v) && /^\d+$/.test(v) && Number(v) > 0 },
  systemVolume: { set: number(0, 1), step: number(-1, 1), muted: flag },
  watchInput: { on: flag },
}
const NEED = { elementAt: ['x', 'y'], shapesAt: ['x', 'y'], findLike: ['sample'], reflex: ['sample'], locateText: ['text'], screenInput: ['do'], raiseWindow: ['windowId'], watchInput: ['on'] }

/** x、y 要给就一起给。 */
const paired = (p) => ('x' in p) === ('y' in p)

/** 要几样一起看的规矩。@returns {string|null} 哪里不对 */
const RULES = {
  locateText: (p) => (paired(p) ? null : 'x and y must be given together'),
  findLike: (p) => ('radius' in p && !('near' in p) ? 'radius needs near' : null),
  openForward: (p) => ('app' in p || 'url' in p ? null : 'openForward needs app or url'),
  systemVolume: (p) => ('set' in p && 'step' in p ? 'set and step cannot be given together' : null),
  screenInput: (p) => {
    if (!paired(p)) return 'x and y must be given together'
    if (p.do === 'drag' && !p.path) return 'drag needs a path of at least two points'
    if (p.do === 'scroll' && !Math.round(p.dx ?? 0) && !Math.round(p.dy ?? 0)) return 'scroll needs dx or dy'
    if (p.do === 'type' && !p.text) return 'type needs text'
    if (p.do === 'key' && isMedia(p)) return p.modifiers?.length ? 'Media keys take no modifiers' : null
    try { p.do === 'key' ? keyEvent(p.key, p.modifiers) : modifierBits(p.modifiers) } catch (err) { return err.message }
    return null
  },
}

/** 查一遍，还回线上那个样子的参数：没给值的键在线上就不见了。 */
export function checked(method, params) {
  const fields = FIELDS[method]
  if (!fields) throw new NativeError('UNSUPPORTED', `Unsupported native operation: ${method}`)
  const p = JSON.parse(JSON.stringify(params ?? {}))
  const refuse = (why) => { throw new NativeError('INVALID_ARGUMENT', `${method}: ${why}`) }
  for (const [key, value] of Object.entries(p)) {
    if (!Object.hasOwn(fields, key)) refuse(`unknown parameter ${key}`)
    if (!fields[key](value)) refuse(`bad ${key}: ${JSON.stringify(value).slice(0, 80)}`)
  }
  for (const key of NEED[method] ?? []) if (!(key in p)) refuse(`${key} is required`)
  const why = RULES[method]?.(p)
  if (why) refuse(why)
  return p
}
