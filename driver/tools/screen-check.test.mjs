/** 核对用的脚本自己也要对：真机时间很贵，不能到了用户面前才发现脚本写错了。全是假的驱动，什么都不碰。 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { check, ITEMS, LINE } from './screen-check.mjs'

const script = fileURLToPath(new URL('./screen-check.mjs', import.meta.url))
const pick = (...ids) => ids.map((id) => ITEMS.find((item) => item.id === id))

/** 一台假电脑：有用户的一个窗口，和一个文本编辑。 */
function desk({ blank = '', gets = (text) => text, moves = true, denied = false } = {}) {
  const calls = [], listeners = new Set()
  let cursor = { x: 700, y: 400 }, front = { pid: 7, bundleId: 'com.example.bank', windowId: '10', title: '我的存款' }, papers = 0, text = blank, halt = null, volume = 0.5
  const area = () => ({ id: '1', role: 'AXTextArea', label: null, value: text, bounds: [100, 100, 600, 400] })
  const replies = {
    lookScreen: (p) => ({
      seq: calls.length, at: 2000, fresh: true, quiet: true, cursor, front, windows: [front], display: { id: 1, x: 0, y: 0, width: 1440, height: 900, scale: 2 },
      image: p.image === false ? null : { data: Buffer.from('图').toString('base64'), width: 1600, height: 1000, mime: 'image/jpeg' }, changed: p.since ? { share: 0.01, box: [100, 100, 50, 20] } : null, trail: [],
    }),
    frontElements: () => (front.pid === 7
      ? { pid: 7, windowId: '10', title: '我的存款', elements: [{ id: '1', role: 'AXButton', label: '转账', value: null, bounds: [0, 0, 10, 10] }], texts: [{ text: '余额 100', bounds: [0, 0, 10, 10] }], truncated: false }
      : { pid: 8, windowId: `paper-${papers}`, title: '未命名', elements: papers ? [area()] : [], texts: [], truncated: false }),
    elementAt: () => ({ element: { role: 'AXButton', label: '转账' }, pid: 7 }),
    openForward: () => { front = { pid: 8, bundleId: 'com.apple.TextEdit', windowId: 'paper-0', title: '' }; return { pid: 8, bundleId: 'com.apple.TextEdit', launched: true, front: true } },
    raiseWindow: (p) => { front = { pid: 7, bundleId: 'com.example.bank', windowId: p.windowId, title: '我的存款' }; return { ok: true, front: true } },
    locateText: () => ({ rects: text.includes('下午三点') ? [[300, 100, 60, 18]] : [], via: 'ax', tookMs: 3 }),
    watchInput: (p) => { if (p.on) setTimeout(() => { for (const kind of ['move', 'click']) for (const fn of listeners) fn({ type: 'event', event: 'user.input', kind, at: 1 }) }, 30); return { on: p.on } },
    systemVolume: (p) => { volume = p.set ?? volume + (p.step ?? 0); return { volume, muted: false } },
    async screenInput(p) {
      if (p.do === 'move' && p.durationMs > 1000) await new Promise((_, no) => { halt = () => no(Object.assign(new Error('停'), { code: 'NATIVE_STOPPED' })) })
      if (p.do === 'move' && moves) cursor = { x: p.x, y: p.y }
      if (p.do === 'key' && p.key === 'n') { papers++; front = { ...front, windowId: `paper-${papers}` } }
      if (p.do === 'key' && p.key === 'delete') text = ''
      if (p.do === 'type') text += gets(p.text)
      return { ok: true, from: 1000, at: 1200, cursor }
    },
  }
  return {
    calls,
    onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    stop: async () => { halt?.(); return { roundTripMs: 12 } },
    async request(method, params) {
      calls.push({ method, ...params })
      if (denied) throw Object.assign(new Error('x'), { code: 'PERMISSION_DENIED', details: { permission: 'accessibility' } })
      return replies[method](params)
    },
  }
}

async function run(client, items, sleep = () => new Promise((r) => setTimeout(r, 0))) {
  const lines = []
  const failed = await check(client, items, { say: (line) => lines.push(line), sleep })
  return { failed, lines }
}

test('不带 --go 只说要做什么，不连驱动', async () => {
  const out = await new Promise((ok, no) => execFile(process.execPath, [script], { env: { ...process.env, HAMMOCK_HELPER_PATH: '/没有这个文件' } }, (err, stdout) => (err ? no(err) : ok(stdout))))
  assert.match(out, /什么都没做/)
  for (const item of ITEMS) assert.ok(out.includes(item.what), item.id)
})

test('一切正常时每一项都过，说的话里没有屏幕上的字', async () => {
  const client = desk()
  // 听键鼠那一项：自己挪的时候不能有动静，等用户的那几秒里才有
  const { failed, lines } = await run(client, ITEMS, (n) => new Promise((r) => setTimeout(r, n > 1000 ? 60 : 0)))
  assert.equal(failed, 0, lines.join('\n'))
  assert.equal(lines.filter((line) => line.startsWith('✔')).length, ITEMS.length)
  assert.doesNotMatch(lines.join('\n'), /存款|余额|转账|银行/)
  const typed = client.calls.filter((c) => c.do === 'type')
  assert.deepEqual(typed.map((c) => [c.text, c.onlyBundleIds]), [[LINE, ['com.apple.TextEdit']]])
  // 往键盘上发的，除了媒体键，都只许落在文本编辑里
  for (const c of client.calls) if (c.do === 'key' && c.key !== 'playpause') assert.deepEqual(c.onlyBundleIds, ['com.apple.TextEdit'])
  assert.equal(client.calls.filter((c) => c.method === 'watchInput').at(-1).on, false)
})

test('等不到空白文稿就一个字都不打', async () => {
  for (const blank of ['用户的稿子', null]) {
    const client = desk({ blank })
    const { failed, lines } = await run(client, pick('type'))
    assert.equal(failed, 1)
    assert.match(lines[0], /没有打字/)
    assert.deepEqual(client.calls.filter((c) => c.do).map((c) => c.key), ['n'])
  }
})

test('打进去的字不对、鼠标没动、没权限，都说得出来；一项不过，接着做下一项', async () => {
  const wrong = await run(desk({ gets: (text) => text.replace('hello', 'he llo') }), pick('type'))
  assert.match(wrong.lines[0], /✘ type：打的是/)
  const stuck = await run(desk({ moves: false }), pick('mouse', 'volume'))
  assert.deepEqual(stuck.lines.map((line) => line[0]), ['✘', '✔'])
  const denied = await run(desk({ denied: true }), pick('look'))
  assert.match(denied.lines[0], /没有权限（accessibility）/)
})
