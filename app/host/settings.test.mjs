import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/** 真的起设置命令走一遍，一行一个 JSON 进出，和启动器用它的办法一样。每件事做得对不对在 host/settings/service.test.mjs 里查。 */

const FAKE = 'sk-fake-key/for+process=tests-Zq7wXn31'
/** 不经过请求、本来就在文件和环境变量里的，一样不能露。 */
const ALREADY = { config: 'fake-config-Hq3vTz90-Lm5c', file: 'fake-secrets-Wd8kRy17-Pn2x', env: 'fake-environ-Jb6uGs42-Xe9a' }
const command = fileURLToPath(new URL('./settings.mjs', import.meta.url))

async function start(t, { files = {}, env = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-settings-command-'))
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content)
  const child = spawn(process.execPath, ['--no-warnings', command], {
    cwd: dir, stdio: 'pipe', env: { PATH: process.env.PATH, HOME: dir, HAMMOCK_CONFIG_DIR: dir, HAMMOCK_SECRETS_FILE: join(dir, 'secrets.env'), ...env },
  })
  t.after(async () => { child.kill('SIGKILL'); await rm(dir, { recursive: true, force: true }) })
  let out = '', err = '', wake = () => {}
  child.stdout.setEncoding('utf8').on('data', (d) => { out += d; wake() })
  child.stderr.setEncoding('utf8').on('data', (d) => { err += d; wake() })
  const lines = () => out.split('\n').slice(0, -1).map((l) => JSON.parse(l))
  const until = async (ok) => { for (;;) { const v = ok(); if (v) return v; await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`等不到。标准错误：${err}`)), 8000); wake = () => { clearTimeout(timer); resolve() } }) } }
  let last = 0
  const send = (text) => child.stdin.write(`${text}\n`)
  const ask = (op, fields = {}) => { const id = ++last; send(JSON.stringify({ id, op, ...fields })); return until(() => lines().find((m) => m.id === id && 'ok' in m)) }
  return { dir, child, ask, send, lines, until, text: () => out + err }
}

/** 密钥换个写法也算露出来：转义、网址编码、base64，还有它的一大截。 */
function assertHidden(text, key = FAKE) {
  const forms = [key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key), Buffer.from(key).toString('base64').slice(0, 32), Buffer.from(`Bearer ${key}`).toString('base64').slice(0, 32), [...key].reverse().join('')]
  for (let i = 0; i + 8 <= key.length; i++) forms.push(key.slice(i, i + 8))
  for (const form of forms) assert.ok(!text.includes(form), '输出里有密钥')
}

test('从头走一遍：看、接一家、列模型、测试、存、换、拿掉；一把密钥放进去，全部输出里一处都没有', async (t) => {
  // 上游列得出模型，做事就不肯，每次都把收到的密钥原样写在回答里
  const got = []
  const upstream = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8').on('data', (d) => { body += d }).on('end', () => {
      const key = req.headers.authorization
      got.push([req.url, key])
      const status = req.url.endsWith('/models') ? 200 : body.includes('fake-odd') ? 400 : 401
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: `Something odd with ${key}` }, key, data: [{ id: 'fake-vl', owned_by: key }, { id: 'fake-odd' }] }))
    })
  }).listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => upstream.close())
  const baseUrl = `http://127.0.0.1:${upstream.address().port}/v1`

  const s = await start(t, {
    files: { 'config.json': JSON.stringify({ note: '自己记的', api_key: ALREADY.config }), 'secrets.env': `MOSS_API_KEY=${ALREADY.file}\n` }, env: { OPENAI_API_KEY: ALREADY.env },
  })
  const first = (await s.ask('status')).result
  assert.deepEqual(first.connections.map(({ id, tail, from }) => [id, tail, from]), [['deepseek', 'Lm5c', 'config.json'], ['openai', 'Xe9a', 'env'], ['moss', 'Pn2x', 'secrets.env']])
  assert.equal(first.voice.using, 'moss-ear')
  const { result: { connection } } = await s.ask('connection.save', { vendor: 'compatible', name: '行\u2028分隔符', baseUrl, key: FAKE })
  assert.deepEqual([connection.name, connection.hasKey, connection.tail], ['行\u2028分隔符', true, FAKE.slice(-4)])
  const listed = [{ id: 'fake-vl', vision: null }, { id: 'fake-odd', vision: null }]
  assert.deepEqual((await s.ask('connection.models', { connection: connection.id })).result, listed)
  assert.deepEqual((await s.ask('connection.models', { vendor: 'compatible', baseUrl, key: FAKE })).result, listed)
  const checked = await s.ask('connection.check', { connection: connection.id, kind: 'model', model: 'fake-vl' })
  assert.deepEqual([checked.result.ok, checked.result.code], [false, 'bad_key'])
  assert.deepEqual(s.lines().filter((m) => m.progress).map((m) => m.progress), [{ step: 'connect', ok: true }, { step: 'key', ok: false }])
  const odd = await s.ask('connection.check', { connection: connection.id, kind: 'model', model: 'fake-odd' })
  assert.equal(odd.error.code, 'bad_request')
  assert.match(odd.error.message, /Something odd/, '说不清的，把那边的原话带回来，但不带密钥')
  assert.ok(got.length >= 5 && got.every(([, key]) => key === `Bearer ${FAKE}`), '密钥真的发给上游了，不是压根没用上')
  const { result: { model } } = await s.ask('model.save', { kind: 'model', connection: connection.id, model: 'fake-vl', label: '试一下' })
  assert.equal((await s.ask('set', { patch: { screenProfile: model.id } })).result.roles.hands.using, model.id)
  assert.equal((await s.ask('connection.remove', { connection: connection.id })).error.code, 'in_use')
  await s.ask('set', { patch: { [FAKE]: FAKE, screenProfile: FAKE } })
  await s.ask(FAKE)
  s.send(`{"id":99,"op":"connection.save","key":"${FAKE}`) // 一行没写完
  s.send(JSON.stringify([FAKE]))
  await s.until(() => s.lines().filter((m) => m.id === null).length === 2)
  await s.ask('set', { patch: { screenProfile: null } })
  assert.equal((await s.ask('connection.remove', { connection: connection.id })).ok, true)

  for (const key of [FAKE, ...Object.values(ALREADY)]) assertHidden(s.text(), key)
  assert.deepEqual(JSON.parse(await readFile(join(s.dir, 'config.json'), 'utf8')), { note: '自己记的', api_key: ALREADY.config })
  for (const name of await readdir(s.dir)) if (/json/.test(name)) assertHidden(await readFile(join(s.dir, name), 'utf8'))
})

test('先算一遍再存：真的进程里也一样，目录里一个字节都没动，输出里没有密钥', async (t) => {
  const s = await start(t, { files: { 'config.json': JSON.stringify({ note: '自己记的' }) } })
  const files = async () => Object.fromEntries(await Promise.all((await readdir(s.dir)).sort().map(async (name) => [name, await readFile(join(s.dir, name), 'utf8')])))
  const before = await files()
  const { result, ...rest } = await s.ask('connection.save', { vendor: 'deepseek', key: FAKE, dry: true })
  assert.deepEqual([rest, Object.keys(result), result.status.connections.map((c) => [c.id, c.tail]), result.status.sees.map((x) => x.who)], [{ id: 1, ok: true }, ['status'], [['deepseek', FAKE.slice(-4)]], ['DeepSeek', 'DeepSeek']])
  assert.equal((await s.ask('set', { patch: { screenKeepAwake: false }, dry: true })).result.status.settings.screenKeepAwake.using, false)
  assert.deepEqual(await files(), before)
  assertHidden(s.text())
})

test('把改名以前的设置带过来：真的进程里，三份里的密钥都接得上，输出里一处都没有，原来那份一个字没动', async (t) => {
  const s = await start(t, { env: { HAMMOCK_CONFIG_DIR: undefined, HAMMOCK_SECRETS_FILE: undefined } }) // 指到别处去了的不提这回事，家目录本来就是临时的
  const old = join(s.dir, '.config/skydive')
  const files = { 'config.json': JSON.stringify({ api_key: ALREADY.config }), 'credentials.json': JSON.stringify({ version: 1, keys: { openai: { key: FAKE } } }), 'secrets.env': `MOSS_API_KEY=${ALREADY.file}\n` }
  await mkdir(old, { recursive: true })
  for (const [name, content] of Object.entries(files)) await writeFile(join(old, name), content)
  const { result: before } = await s.ask('status')
  assert.deepEqual([before.importable, before.connections], [true, []])
  const { result: now } = await s.ask('import')
  assert.deepEqual(now.connections.map(({ id, tail, from }) => [id, tail, from]), [['deepseek', 'Lm5c', 'config.json'], ['openai', FAKE.slice(-4), 'credentials'], ['moss', 'Pn2x', 'secrets.env']])
  assert.deepEqual([now.importable, now.voice.using], [undefined, 'moss-ear'])
  assert.equal((await s.ask('import')).error.code, 'bad_request')
  for (const [name, content] of Object.entries(files)) assert.equal(await readFile(join(old, name), 'utf8'), content)
  for (const key of [FAKE, ALREADY.config, ALREADY.file]) assertHidden(s.text(), key)
})

test('这台 Mac 自带的听写也接上了“试一下”：没有声音组件，说得出是它没起来', async (t) => {
  const s = await start(t, { env: { HAMMOCK_AUDIO_PATH: '/nowhere/hammock-audio' } })
  const { error } = await s.ask('connection.check', { connection: 'on-device', kind: 'ear' })
  assert.equal(error.code, 'bad_request')
  assert.match(error.message, /^(?:语音组件未启动|无法合成测试语音)。请重试$/)
})

test('标准输入断了就退：手上的先答完；联网的等不到也不赖着', async (t) => {
  const silent = createServer(() => {}).listen(0, '127.0.0.1') // 收了请求，一声不吭
  await once(silent, 'listening')
  t.after(() => { silent.closeAllConnections(); silent.close() })
  const s = await start(t)
  await s.ask('status')
  s.send(JSON.stringify({ id: 50, op: 'connection.models', vendor: 'compatible', baseUrl: `http://127.0.0.1:${silent.address().port}/v1` }))
  s.send(JSON.stringify({ id: 51, op: 'set', patch: { screenKeepAwake: false } }))
  await new Promise((r) => setTimeout(r, 150))
  const from = performance.now()
  s.child.stdin.end()
  const [code] = await once(s.child, 'exit')
  assert.equal(code, 0)
  assert.ok(performance.now() - from < 1500, '启动器两秒后会强行结束它')
  assert.equal(s.lines().find((m) => m.id === 50).error.code, 'cancelled')
  assert.equal(s.lines().find((m) => m.id === 51).ok, true)
  assert.equal(JSON.parse(await readFile(join(s.dir, 'config.json'), 'utf8')).screenKeepAwake, false)
})

test('打开“走系统代理”以后，试一下就从那个代理走；本机的不走', async (t) => {
  // 两边都记下收到的请求行：不加密的请求交给代理时，写的是整个网址。这个域名不存在，只有代理接得上
  const listen = async (asked) => {
    const server = createServer((req, res) => { asked.push(req.url); res.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[{"id":"fake-vl"}]}') }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => { server.closeAllConnections(); server.close() })
    return `http://127.0.0.1:${server.address().port}`
  }
  const near = [], proxied = []
  const [here, proxy] = [await listen(near), await listen(proxied)]
  // 自己填的地址，公网上的只收 https://：不加密的只能从环境变量里来
  const s = await start(t, { env: { HAMMOCK_SYSTEM_PROXY: proxy, OPENAI_BASE_URL: 'http://service.invalid/v1', OPENAI_API_KEY: FAKE } })
  const list = async (baseUrl) => (await s.ask('connection.models', baseUrl ? { vendor: 'compatible', baseUrl, key: FAKE } : { vendor: 'openai' })).result
  const fake = [{ id: 'fake-vl', vision: null }]
  assert.deepEqual(await list(`${here}/v1`), fake)
  assert.equal((await s.ask('set', { patch: { systemProxy: true } })).result.settings.systemProxy.using, true)
  assert.deepEqual(await list(null), fake, '刚打开的，当场就算数')
  assert.deepEqual(await list(`${here}/v1`), fake)
  assert.deepEqual([proxied, near], [['http://service.invalid/v1/models'], ['/v1/models', '/v1/models']])
  assertHidden(s.text())
})
