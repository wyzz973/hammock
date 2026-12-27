import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/** 真的主机进程 + 假外壳进程 + 编出来的屏幕：接管整台电脑这条路从头到尾接没接上。不碰桌面，不问模型。 */
const REPO = fileURLToPath(new URL('../..', import.meta.url))
const STUB = 'host/screen/testing/stub-module.mjs'

const freePort = () => new Promise((resolve, reject) => {
  const srv = createServer()
  srv.once('error', reject)
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)) })
})
const lines = async (file) => { try { return (await readFile(file, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }
async function until(check, ms = 10_000) {
  for (const end = Date.now() + ms; !await check();) {
    if (Date.now() > end) throw new Error(`等不到：${check}`)
    await new Promise((r) => setTimeout(r, 30))
  }
}

async function host({ script, send, config = {}, env = {} }) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-screen-'))
  const [log, inputs] = [join(dir, 'shell.jsonl'), join(dir, 'native.jsonl')]
  await writeFile(join(dir, 'config.json'), JSON.stringify({ enabled: true, firstUseDismissed: true, voiceProfile: 'off', ...config }))
  const port = await freePort()
  const child = spawn(process.execPath, [join(REPO, 'host/server.mjs')], {
    cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      HAMMOCK_PORT: String(port), HAMMOCK_CONFIG_DIR: dir, HAMMOCK_TRACE_DIR: join(dir, 'traces'), HAMMOCK_VOICE_PROFILE: '',
      HAMMOCK_SHELL_PATH: join(REPO, 'host/shell/testing/fake-shell.mjs'), FAKE_SHELL_LOG: log, FAKE_SHELL_ECHO: '0', FAKE_SHELL_SEND: JSON.stringify(send),
      HAMMOCK_SCREEN_NATIVE_MODULE: STUB, HAMMOCK_SCREEN_PLANNER_MODULE: STUB, HAMMOCK_SCREEN_SCRIPT: JSON.stringify(script), HAMMOCK_SCREEN_NATIVE_LOG: inputs, ...env,
    },
  })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { output += d })
  return {
    shell: () => lines(log), native: () => lines(inputs),
    async close() {
      child.kill('SIGTERM')
      await new Promise((r) => { if (child.exitCode !== null) r(); else child.once('exit', r) })
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test('外壳来一句话：看整块屏，动真键鼠，画和字幕发给外壳，外壳的窗口不进画面', async () => {
  const h = await host({
    script: ['circle "标题"#3 "在这儿"\nclick "保存"#1\ndone "存好了"', 'done "存好了"'],
    send: [{ $delay: 200, type: 'intent', text: '标题在哪儿，再点一下保存', final: true, source: 'text' }],
  })
  try {
    await until(async () => (await h.shell()).some((m) => m.type === 'done'))
    const got = await h.shell()
    assert.deepEqual(got.find((m) => m.type === 'ink'), { type: 'ink', id: 'ink1', shape: 'circle', rect: { x: 100, y: 200, w: 300, h: 24 }, text: '在这儿', ttlMs: 0 })
    assert.equal(got.find((m) => m.type === 'pointer').kind, 'click')
    assert.equal(got.find((m) => m.type === 'done').summary, '存好了')
    const calls = await h.native()
    assert.deepEqual(calls.filter((c) => c.method === 'screenInput').map((c) => c.do), ['move', 'click'])
    const look = calls.find((c) => c.method === 'lookScreen')
    assert.deepEqual(look.excludeWindowIds, [901, 902])
    assert.ok(look.excludeBundleIds.includes('com.apple.keychainaccess'))
  } finally { await h.close() }
})

test('有应用名单时，每一下键鼠都带着它；一个包标识都没写就什么都动不了', async () => {
  const h = await host({
    script: ['click "保存"#1\ndone', 'done'], config: { allowedApps: ['示例', 'com.example.app'] },
    send: [{ $delay: 200, type: 'intent', text: '保存', final: true, source: 'text' }],
  })
  try {
    await until(async () => (await h.native()).some((c) => c.do === 'click'))
    for (const c of (await h.native()).filter((x) => x.method === 'screenInput')) assert.deepEqual(c.onlyBundleIds, ['com.example.app', 'none.allowed'])
  } finally { await h.close() }
})
