import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { LAUNCHER_BUNDLE_IDS } from '../core/product.mjs'
import { REPO, SCREEN_STUB, fakeModelServer, readLines, startHost, until } from './testing/host.mjs'

test('模型不收这个请求：接口的原话引着他说的话，日志里只写换成了谁和代号，卡上只写发生了什么、下一步做什么', async (t) => {
  const SAID = '给小明发消息说我晚点到'
  const dir = await mkdtemp(join(tmpdir(), 'hammock-refused-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const log = join(dir, 'shell.jsonl')
  const model = await fakeModelServer({ replies: Array(9).fill({ refuse: (body) => `cannot parse: ${body.includes(SAID) ? SAID : '?'}` }) })
  const h = await startHost({
    config: { base_url: model.url, api_key: 'not-a-key' },
    env: {
      FAKE_SHELL_LOG: log, HAMMOCK_VOICE_PROFILE: 'off',
      HAMMOCK_SCREEN_NATIVE_MODULE: SCREEN_STUB, HAMMOCK_PROXY_BASE_URL: model.url, HAMMOCK_PROXY_KEY_B: 'not-a-key-either',
      FAKE_SHELL_SEND: JSON.stringify([{ $delay: 100, type: 'intent', text: SAID, final: true, source: 'text' }]),
    },
  })
  try {
    const card = await until(async () => (await readLines(log)).find((m) => m.type === 'state' && m.pause))
    assert.deepEqual(card.pause, { reason: 'error', message: 'DeepSeek Flash 无法处理此请求。请更换模型' })
    assert.ok(model.requests.some((r) => JSON.stringify(r.body).includes(SAID)), '它确实收到了这句话')
    const [roles, ...rest] = h.output.split('\n').filter((l) => l.startsWith('[model]'))
    assert.match(roles, /^\[model\] 动手 .*（default），细看 .*（auto），顶班 .*（careful_covers）$/)
    assert.equal(rest.length, 1)
    assert.match(rest[0], /不行了，换 .*：bad_request HTTP_400$/)
    assert.ok(!h.output.includes(SAID), h.output)
  } finally { await h.close(); await model.close() }
})

test('驱动起不来：卡上不写英文原话和路径，日志里有代号', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-no-driver-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const log = join(dir, 'shell.jsonl')
  const h = await startHost({ env: {
    FAKE_SHELL_LOG: log, HAMMOCK_VOICE_PROFILE: 'off',
    HAMMOCK_SCREEN_PLANNER_MODULE: SCREEN_STUB, HAMMOCK_SCREEN_SCRIPT: '["done"]',
    FAKE_SHELL_SEND: JSON.stringify([{ $delay: 100, type: 'intent', text: '点一下保存', final: true, source: 'text' }]),
  } })
  try {
    const card = await until(async () => (await readLines(log)).find((m) => m.type === 'state' && m.pause))
    assert.deepEqual(card.pause, { reason: 'error', message: '控制组件未响应' })
    assert.ok(h.output.split('\n').includes('[host] 停下来了： NATIVE_STARTUP'), h.output)
  } finally { await h.close() }
})

/** 一块编出来的屏，最前面开着这个应用的窗口，里面有一行字和一个输入框。 */
async function screenWith(dir, front) {
  const file = join(dir, 'screen.mjs')
  await writeFile(file, `import { createNative as stub } from ${JSON.stringify(pathToFileURL(join(REPO, SCREEN_STUB)).href)}
    export function createNative() {
      const native = stub()
      Object.assign(native.front, ${JSON.stringify(front)})
      native.texts = [{ text: '密钥末四位 8888', bounds: [500, 300, 60, 16] }]
      return native
    }`)
  return file
}

test('引导、设置窗口不给模型看：里面的字不在请求里；它开在最前面时，“把音量调低”“打开计算器”照样做', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-own-window-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const typed = (text, $delay = 100) => ({ $delay, type: 'intent', text, final: true, source: 'text' })
  /** 起一份主机，把这几句依次说完。@returns 每次问模型时写的画面上有什么、发给驱动的、发给外壳的 */
  const tell = async (name, { front, config = {}, said, enough }) => {
    const [log, inputs] = [join(dir, `${name}-shell.jsonl`), join(dir, `${name}-native.jsonl`)]
    const model = await fakeModelServer({ replies: Array(9).fill({ text: 'say "这一页是设置"\ndone' }) })
    const h = await startHost({
      config: { base_url: model.url, api_key: 'not-a-key', ...config },
      env: {
        FAKE_SHELL_LOG: log, HAMMOCK_VOICE_PROFILE: 'off',
        HAMMOCK_SCREEN_NATIVE_MODULE: await screenWith(dir, front), HAMMOCK_SCREEN_NATIVE_LOG: inputs, FAKE_SHELL_SEND: JSON.stringify(said),
      },
    })
    try {
      const got = async () => ({ requests: model.requests.filter((r) => r.body).map((r) => r.body.messages.at(-1).content.map((c) => c.text ?? '').join('\n')), native: await readLines(inputs), shell: await readLines(log) })
      await until(async () => enough(await got()), { what: `${name}：几句都做完` })
      return await got()
    } finally { await h.close(); await model.close() }
  }
  const answered = ({ shell }) => shell.some((m) => m.type === 'caption')

  for (const [i, bundleId] of LAUNCHER_BUNDLE_IDS.entries()) {
    const ours = await tell(`own-${i}`, {
      front: { bundleId, name: '启动器', title: '连接' }, said: [typed('把音量调低'), typed('打开计算器', 800), typed('这一页讲了什么', 1200)], enough: answered,
    })
    assert.equal(ours.shell.filter((m) => m.type === 'done').length, 2)
    assert.ok(!ours.shell.some((m) => m.pause), '不会因为最前面是看不见的应用就停下来')
    assert.deepEqual(ours.native.filter((c) => ['systemVolume', 'openForward'].includes(c.method)), [{ method: 'systemVolume', step: -0.1 }, { method: 'openForward', app: '计算器' }])
    assert.equal(ours.requests.length, 1, '前两句本机就认得')
    assert.match(ours.requests[0], /最前面其实是“启动器”，它不许你看也不许你动/)
    for (const inside of ['8888', '连接', '保存']) assert.ok(!ours.requests[0].includes(inside), inside)
  }

  // 别的应用不受影响；他自己的名单原样都在，写成空的也不挡我们自己的
  const others = await tell('others', { front: { name: '示例' }, config: { screenHiddenApps: ['com.example.diary'] }, said: [typed('这一页讲了什么')], enough: answered })
  for (const inside of ['8888', '保存']) assert.ok(others.requests[0].includes(inside), inside)
  assert.ok(!others.requests[0].includes('不许你看'))
  const listed = (calls) => new Set(calls.filter((c) => ['lookScreen', 'frontElements'].includes(c.method)).map((c) => c.excludeBundleIds.join()))
  assert.deepEqual([...listed(others.native)], [['com.example.diary', ...LAUNCHER_BUNDLE_IDS].join()])
  const none = await tell('none', { front: { name: '示例' }, config: { screenHiddenApps: [] }, said: [typed('这一页讲了什么')], enough: answered })
  assert.deepEqual([...listed(none.native)], [LAUNCHER_BUNDLE_IDS.join()])
})
