import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { REPO, SCREEN_STUB, crashShell, readLines, startHost, until } from '../../host/app/testing/host.mjs'

/** 从应用包的入口起真的主机：外壳是假的，驱动、音频进程都指到不存在的文件，不碰桌面、不开麦克风、不问模型。 */

const start = (env = {}, entry = 'app/host/entry.mjs') => startHost({ args: [entry], stdin: 'pipe', env: { HAMMOCK_VOICE_PROFILE: 'off', ...env } })
/** 说给启动器听的。 */
const told = (h) => h.output.split('\n').filter((l) => l.startsWith('@hammock ')).map((l) => JSON.parse(l.slice('@hammock '.length)))

test('就绪那一行一个字都不能改，启动器认的是它；网页只有准头测试用的四个文件，没有接口', async () => {
  const h = await start()
  try {
    assert.ok(h.output.split('\n').includes(`[hammock-host] listening on http://127.0.0.1:${h.port}`), h.output)
    for (const path of ['/aim.html', '/aim.css', '/aim.js', '/assets/icon.svg']) assert.equal((await h.raw(path)).status, 200, path)
    for (const path of ['/', '/index.html', '/%2e%2e/host/server.mjs', '/api/sessions', '/api/bootstrap']) assert.deepEqual(await h.raw(path), { status: 404, text: '没有这一页' }, path)
  } finally { await h.close() }
})

test('换模块的环境变量一律不认；同样的变量，从仓库里起的认', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-swap-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'swapped.mjs')
  await writeFile(file, `console.log('换上了'); export * from ${JSON.stringify(pathToFileURL(join(REPO, SCREEN_STUB)).href)}\n`)
  const swap = Object.fromEntries(['VOICE', 'AUDIO', 'SCREEN_FEED', 'JUDGE', 'SCREEN_NATIVE', 'SCREEN_PLANNER'].map((n) => [`HAMMOCK_${n}_MODULE`, file]))
  const env = { ...swap, HAMMOCK_SCREEN_SCRIPT: '[]', HAMMOCK_VOICE_PROFILE: 'on-device' }

  const packaged = await start(env)
  try {
    await until(() => told(packaged).some((m) => m.state === 'ended') && packaged.output.includes('还没准备好'), { what: '对话和驱动都用真的试过一遍' })
    assert.doesNotMatch(packaged.output, /换上了/)
  } finally { await packaged.close() }
  const repo = await start(env, 'host/server.mjs')
  try { await until(() => repo.output.includes('换上了')) } finally { await repo.close() }
})

test('对话断了，带上前台给的代号；他自己选了不听的，说清楚不是故障', async () => {
  const broken = await start({ HAMMOCK_VOICE_PROFILE: 'on-device' })
  try {
    const last = await until(() => told(broken).find((m) => m.type === 'voice' && m.state === 'ended'))
    assert.deepEqual(last, { type: 'voice', available: true, state: 'ended', muted: false, reason: 'error', code: 'audio' })
  } finally { await broken.close() }
  const off = await start()
  try {
    await until(() => told(off).length)
    assert.deepEqual(told(off), [{ type: 'voice', available: false, state: 'off', muted: false, reason: 'disabled' }])
  } finally { await off.close() }
})

test('手上有事、没事了，变一次报一次；点了“打开设置”报去哪一页', async () => {
  const h = await start({ FAKE_SHELL_SEND: JSON.stringify([{ $delay: 100, type: 'intent', text: '点一下保存', final: true, source: 'text' }, { type: 'open', page: 'voice' }]) })
  try {
    // 没有驱动，看不了屏幕：开始做、停下来
    await until(() => told(h).some((m) => m.busy === false) && told(h).some((m) => m.type === 'open'))
    assert.deepEqual(told(h).filter((m) => m.type === 'activity'), [{ type: 'activity', busy: true }, { type: 'activity', busy: false }])
    assert.deepEqual(told(h).filter((m) => m.type === 'open'), [{ type: 'open', page: 'voice' }])
  } finally { await h.close() }
})

test('启动器没了：主机按自己的步骤收，外壳也走', async () => {
  const h = await start()
  try {
    const { pid } = await until(async () => (await readLines(join(h.dir, 'traces/shell.jsonl'))).find((r) => r.name === 'shell.start'))
    h.child.stdin.end()
    assert.deepEqual(await h.exited, { code: 0, signal: null })
    assert.match(h.output, /启动器没了，主机跟着退出/)
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  } finally { await h.close() }
})

test('外壳反复退出：主机以非 0 退出，启动器才会重起一份', async () => {
  const h = await start()
  try {
    await crashShell(h)
    await crashShell(h)
    assert.deepEqual(await h.exited, { code: 1, signal: null })
  } finally { await h.close() }
})
