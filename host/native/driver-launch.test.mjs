// 驱动怎么起，两条路：经系统单独起（--ensure-shared），参数、握手的每个字节都钉在这里；直接从包里起的，另有规矩。
// 用脚本冒充驱动，不碰真的驱动和桌面。
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { NativeHelperClient } from './native-helper.mjs'
import { endAll, running } from './testing/processes.mjs'

const RUNTIME = await mkdtemp('/tmp/hammock-test-')
after(() => rm(RUNTIME, { recursive: true, force: true }))

/**
 * 一个可执行的脚本，内容每次都不同（驱动按内容的校验和认）。
 * 收尾只登记这一步，要先关的放进 closing。分开登记的，先登记的先跑：还有人往目录里写就去删，删不掉，后面的也不跑了，测试停在那儿不结束。
 */
async function executable(t, name, body) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'driver-launch-')))
  const path = join(dir, name), closing = []
  t.after(async () => {
    for (const close of closing) await close()
    await endAll(path)
    await rm(dir, { recursive: true, force: true })
  })
  await writeFile(path, body.replace('UNIQUE', randomUUID()))
  await chmod(path, 0o755)
  return { dir, path, closing, key: createHash('sha256').update(await readFile(path)).digest('hex') }
}

// ───── 经系统单独起 ─────

const HELLO = (key) => `{"type":"hello","protocol":1,"runtimeKey":"${key}","config":{"maxRequestBytes":1048576,"maxResponseBytes":33554432,`
  + '"axTimeoutMs":3000,"timeoutMs":30000,"graceMs":3000}}\n'

test('缺省：用 --ensure-shared 起，参数、环境、工作目录和握手的每个字节', async (t) => {
  const helper = await executable(t, 'helper.sh', `#!/bin/sh
# UNIQUE
printf '%s\\n' "$@" > "$0.args"
pwd > "$0.cwd"
env > "$0.env"
if read line; then echo "$line"; else echo closed; fi > "$0.stdin"
exit 0
`)
  const sockets = []
  let hello = ''
  const server = createServer((socket) => {
    sockets.push(socket)
    socket.setEncoding('utf8').on('data', (chunk) => {
      const greeted = hello.endsWith('\n')
      if (greeted) {
        const { id } = JSON.parse(chunk)
        return socket.write(JSON.stringify({ id, result: { ok: true } }) + '\n')
      }
      hello += chunk
      if (hello.endsWith('\n')) socket.write(JSON.stringify({ type: 'ready', protocol: 1, runtimeKey: helper.key }) + '\n')
    }).on('error', () => {})
  })
  const socketPath = join(RUNTIME, `${helper.key}.sock`)
  await new Promise((resolve, reject) => server.once('error', reject).listen(socketPath, resolve))
  process.env.HAMMOCK_TEST_MARK = 'inherited'
  const client = new NativeHelperClient({ helperPath: helper.path, cwd: helper.dir, runtimeDirectory: RUNTIME })
  helper.closing.push(async () => {
    delete process.env.HAMMOCK_TEST_MARK
    client.close()
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => server.close(resolve))
  })
  assert.deepEqual(await client.request('permissionStatus', {}), { ok: true })
  const said = (kind) => readFile(`${helper.path}.${kind}`, 'utf8')
  assert.equal(await said('args'), ['--ensure-shared', '--runtime-key', helper.key, '--runtime-directory', RUNTIME, '--startup-timeout-ms', '15000', ''].join('\n'))
  assert.equal(await said('cwd'), `${helper.dir}\n`)
  assert.match(await said('env'), /^HAMMOCK_TEST_MARK=inherited$/m)
  assert.equal(await said('stdin'), 'closed\n')
  assert.equal(hello, HELLO(helper.key))
})

test('缺省：起不来时报它自己说的错；连不上就再起，最多五次', async (t) => {
  const attempt = async (body) => {
    const helper = await executable(t, 'helper.sh', `#!/bin/sh\n# UNIQUE\necho x >> "$0.runs"\n${body}\n`)
    const client = new NativeHelperClient({ helperPath: helper.path, cwd: helper.dir, runtimeDirectory: RUNTIME })
    const err = await client.request('permissionStatus', {}).then(() => null, (e) => e)
    client.close()
    return { code: err?.code, message: err?.rawMessage, runs: (await readFile(`${helper.path}.runs`, 'utf8')).length / 2 }
  }
  assert.deepEqual(await attempt(`echo '{"type":"error","code":"NATIVE_RUNTIME_CONFLICT","message":"busy"}'; exit 1`), { code: 'NATIVE_RUNTIME_CONFLICT', message: 'busy', runs: 1 })
  assert.deepEqual(await attempt('echo broken >&2; exit 3'), { code: 'NATIVE_STARTUP', message: 'Native launcher failed (exit 3, signal null): broken', runs: 1 })
  assert.deepEqual(await attempt('exit 0'), { code: 'NATIVE_CONNECT', message: 'Failed to connect to shared hammock-driver socket after retries', runs: 5 })
})

test('驱动文件不在：报的也是驱动的错，不是光秃秃的一句系统英文', async () => {
  const client = new NativeHelperClient({ helperPath: join(tmpdir(), 'no-such-driver'), cwd: tmpdir() })
  await assert.rejects(client.request('permissionStatus', {}), (err) => err.name === 'NativeError' && err.code === 'NATIVE_STARTUP' && err.cause.code === 'ENOENT')
  client.close()
})

// ───── 直接从包里起 ─────

/**
 * 冒充驱动：读口令、报就绪、核对握手里的口令，最后一条连接断了、或者请它走（SIGTERM）就收尾（在 .bye 里记一笔）、退出。每次起来都在 .log 里记一笔。
 * `plan` 是头几次起来时各干什么：conflict（上一个还没退干净）、refuse（别的错）、silent（一直不就绪）、die（就绪了就退）、
 * linger（收尾收到一半停住，有了 .go 才走）；用完了就正常开。叫它 --ensure-shared 的当场回一个错：那条路它不会。
 *
 * 不要给它定几秒之内起来：新写出来的程序头一次跑，系统要先查一遍，平常半秒，机器忙的时候量到过三秒多。
 */
const driver = (t, plan = []) => executable(t, 'driver.mjs', `#!${process.execPath}
// UNIQUE
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
const [self, args] = [process.argv[1], process.argv.slice(2)]
const option = (name) => args[args.indexOf(name) + 1]
let stdin = ''
for await (const chunk of process.stdin.setEncoding('utf8')) stdin += chunk
appendFileSync(self + '.log', JSON.stringify({ pid: process.pid, args, env: process.env, cwd: process.cwd(), stdin }) + '\\n')
const turn = ${JSON.stringify(plan)}[readFileSync(self + '.log', 'utf8').trim().split('\\n').length - 1]
const fail = (code, message) => { console.log(JSON.stringify({ type: 'error', code, message })); process.exit(1) }
if (args[0] === '--ensure-shared') fail('ASKED_THE_SYSTEM', 'not here')
if (turn === 'conflict') fail('NATIVE_RUNTIME_CONFLICT', 'Another helper version is using this executable path')
if (turn === 'refuse') fail('NATIVE_IO', 'no room')
if (turn === 'silent') await new Promise(() => setInterval(() => {}, 1000))
const key = option('--runtime-key'), path = option('--runtime-directory') + '/' + key + '.sock'
rmSync(path, { force: true })
let clients = 0
const leave = async () => {
  rmSync(path, { force: true })
  appendFileSync(self + '.bye', 'x')
  while (turn === 'linger' && !existsSync(self + '.go')) await new Promise((ok) => setTimeout(ok, 10))
  process.exit(0)
}
process.on('SIGTERM', () => setTimeout(leave, 100)) // 收尾要一会儿
const server = createServer((socket) => {
  clients += 1
  let buffer = '', greeted = false
  socket.setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk
    for (let end; (end = buffer.indexOf('\\n')) >= 0; buffer = buffer.slice(end + 1)) {
      const frame = JSON.parse(buffer.slice(0, end))
      if (greeted) { socket.write(JSON.stringify({ id: frame.id, result: { pid: process.pid } }) + '\\n'); continue }
      greeted = true
      const known = frame.token + '\\n' === stdin
      socket.write(JSON.stringify(known ? { type: 'ready', protocol: 1, runtimeKey: key } : { type: 'error', code: 'NATIVE_TOKEN', message: 'who' }) + '\\n')
    }
  }).on('error', () => {}).on('close', () => { if (--clients === 0) leave() })
}).listen(path, () => {
  console.log(JSON.stringify({ type: 'ready', protocol: 1, runtimeKey: key, pid: process.pid }))
  if (turn === 'die') { rmSync(path, { force: true }); process.exit(0) }
})
`)

const starts = async (helper) => (await readFile(`${helper.path}.log`, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
const gone = (pid) => { try { process.kill(pid, 0); return false } catch { return true } }
const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await delay(25); assert.ok(check()) }
/** 它看见连接都断了，开始收尾。只是关了我们这一头还不算：新的连接要是先到，它手上就还有一条，接着用，不退。 */
const leaving = (helper) => until(() => existsSync(`${helper.path}.bye`))
const connect = (helper, config = {}) => {
  const client = new NativeHelperClient({ helperPath: helper.path, runtimeDirectory: RUNTIME, inPlace: true, ...config })
  helper.closing.push(() => client.close())
  return client
}

test('直接起：驱动自己开着，口令只走管道，握手带着它', async (t) => {
  const helper = await driver(t)
  process.env.HAMMOCK_TEST_SECRET = 'not-a-real-key'
  t.after(() => { delete process.env.HAMMOCK_TEST_SECRET })
  const client = connect(helper)
  const { pid } = await client.request('permissionStatus', {})
  const [start, ...more] = await starts(helper)
  assert.equal(more.length, 0)
  assert.equal(start.pid, pid)
  assert.deepEqual(start.args, ['--serve', '--runtime-key', helper.key, '--runtime-directory', RUNTIME, '--startup-timeout-ms', '15000', '--token-fd', '0'])
  assert.match(start.stdin, /^[0-9a-f]{64}\n$/)
  assert.equal(start.cwd, '/')
  // 主机的环境里有密钥和一堆开关。经系统单独起的一样也拿不到，这样起的也不许拿到
  const given = Object.keys(start.env)
  assert.deepEqual(given.filter((name) => !['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', '__CF_USER_TEXT_ENCODING'].includes(name)), [])
  assert.equal(start.env.HOME, process.env.HOME)
  assert.ok(!JSON.stringify([start.args, start.env]).includes(start.stdin.trim()))
  client.close()
  await until(() => gone(pid))
})

test('直接起：一个主机里几条连接共用一个驱动；都断开以后它就退，再要用时起新的，口令也换', async (t) => {
  const helper = await driver(t)
  const clients = [connect(helper), connect(helper), connect(helper)]
  const pids = await Promise.all(clients.map((client) => client.request('permissionStatus', {}).then((r) => r.pid)))
  assert.equal(new Set(pids).size, 1)
  assert.equal((await starts(helper)).length, 1)
  for (const client of clients) client.close()
  await leaving(helper)
  const again = (await connect(helper).request('permissionStatus', {})).pid
  const log = await starts(helper)
  assert.deepEqual(log.map((start) => start.pid), [pids[0], again])
  assert.notEqual(again, pids[0])
  assert.notEqual(log[1].stdin, log[0].stdin)
})

test('直接起：前一个还在收尾的时候又要用，等它走干净再起新的', async (t) => {
  const helper = await driver(t, ['linger'])
  const before = connect(helper)
  const { pid } = await before.request('permissionStatus', {})
  before.close()
  await leaving(helper)
  const next = connect(helper).request('permissionStatus', {})
  assert.equal(await Promise.race([next, delay(200, '等着')]), '等着')
  assert.equal((await starts(helper)).length, 1)
  await writeFile(`${helper.path}.go`, '')
  assert.notEqual((await next).pid, pid)
  assert.ok(gone(pid))
  assert.equal((await starts(helper)).length, 2)
})

test('直接起：驱动没了（崩了、被结束），下一个请求起新的', async (t) => {
  const helper = await driver(t)
  const client = connect(helper)
  const { pid } = await client.request('permissionStatus', {})
  process.kill(pid, 'SIGKILL')
  await until(() => !client.socket)
  assert.notEqual((await client.request('permissionStatus', {})).pid, pid)
  assert.equal((await starts(helper)).length, 2)
})

test('直接起：换一个新的驱动，等旧的收完尾走干净；别的连接自己接上新的那个', async (t) => {
  const helper = await driver(t)
  const [one, other] = [connect(helper), connect(helper)]
  const { pid } = await one.request('permissionStatus', {})
  await other.request('permissionStatus', {})
  await one.restart()
  assert.ok(gone(pid))
  assert.equal(await readFile(`${helper.path}.bye`, 'utf8'), 'x')
  const [mine, theirs] = await Promise.all([one, other].map((client) => client.request('permissionStatus', {}).then((r) => r.pid)))
  assert.equal(mine, theirs)
  assert.notEqual(mine, pid)
  assert.equal((await starts(helper)).length, 2)
})

test('不归我们管的驱动、还没起过的，换不了也不用换', async (t) => {
  const helper = await driver(t)
  const never = connect(helper)
  await never.restart()
  assert.equal((await starts(helper)).length, 0)
  const { pid } = await never.request('permissionStatus', {})
  // 同一个驱动，换一条“经系统单独起”的连接去叫：什么都不做
  const old = new NativeHelperClient({ helperPath: helper.path, inPlace: false })
  old.readyInfo = never.readyInfo
  await old.restart()
  assert.equal((await never.request('permissionStatus', {})).pid, pid)
})

test('直接起：刚报完就绪就退了的，再起一个', async (t) => {
  const helper = await driver(t, ['die'])
  const { pid } = await connect(helper).request('permissionStatus', {})
  assert.deepEqual((await starts(helper)).map((start) => start.pid === pid), [false, true])
})

test('直接起：撞上旧驱动没退干净时等一等再试，等太久才报', async (t) => {
  const helper = await driver(t, ['conflict', 'conflict', 'conflict'])
  await connect(helper, { conflictWaitMs: 60_000 }).request('permissionStatus', {})
  assert.equal((await starts(helper)).length, 4)

  const stuck = await driver(t, Array(1000).fill('conflict'))
  const began = performance.now()
  await assert.rejects(connect(stuck, { conflictWaitMs: 700 }).request('permissionStatus', {}),
    { code: 'NATIVE_RUNTIME_CONFLICT', rawMessage: 'Another helper version is using this executable path' })
  assert.ok(performance.now() - began >= 700)
})

test('直接起：别的错当场报，不重试；报过以后下一次照样能起', async (t) => {
  const helper = await driver(t, ['refuse'])
  const client = connect(helper)
  await assert.rejects(client.request('permissionStatus', {}), { code: 'NATIVE_IO', rawMessage: 'no room' })
  assert.equal((await starts(helper)).length, 1)
  await client.request('permissionStatus', {})
  assert.equal((await starts(helper)).length, 2)
})

test('直接起：一直不就绪的到点收掉', async (t) => {
  const helper = await driver(t, ['silent'])
  await assert.rejects(connect(helper, { connectTimeoutMs: 1000 }).request('permissionStatus', {}), { code: 'NATIVE_CONNECT_TIMEOUT' })
  // 到点的时候它可能还没跑到记 .log 那一句，所以按命令行找
  await until(() => !running(helper.path))
})

test('环境里有 HAMMOCK_DRIVER_IN_PLACE=1 才直接起；开着的驱动不拖住主机，该退就退', async (t) => {
  const helper = await driver(t)
  const run = (value) => {
    const script = `import { NativeHelperClient } from ${JSON.stringify(new URL('./native-helper.mjs', import.meta.url).href)}
const client = new NativeHelperClient({ helperPath: ${JSON.stringify(helper.path)}, runtimeDirectory: '${RUNTIME}' })
console.log(await client.request('permissionStatus', {}).then((r) => r.pid, (e) => e.code))
client.close()`
    return promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, HAMMOCK_DRIVER_IN_PLACE: value }, timeout: 20_000 })
  }
  const { stdout } = await run('1')
  assert.equal((await starts(helper)).length, 1)
  assert.equal(Number(stdout), (await starts(helper))[0].pid)
  await until(() => gone(Number(stdout)))
  // 别的值都是经系统单独起
  assert.equal((await run('true')).stdout, 'ASKED_THE_SYSTEM\n')
  assert.equal((await starts(helper)).at(-1).args[0], '--ensure-shared')
})

test('直接起：主机那一组被强行结束时，驱动还能自己收尾', async (t) => {
  const helper = await driver(t)
  const script = `import { NativeHelperClient } from ${JSON.stringify(new URL('./native-helper.mjs', import.meta.url).href)}
const client = new NativeHelperClient({ helperPath: ${JSON.stringify(helper.path)}, runtimeDirectory: '${RUNTIME}', inPlace: true })
console.log((await client.request('permissionStatus', {})).pid)
setInterval(() => {}, 1000)`
  // 主机卡住退不掉时，启动器就是这样结束它的：整组 SIGKILL
  const host = spawn(process.execPath, ['--input-type=module', '-e', script], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] })
  const pid = Number(await new Promise((resolve) => host.stdout.setEncoding('utf8').once('data', resolve)))
  assert.ok(!existsSync(`${helper.path}.bye`))
  process.kill(-host.pid, 'SIGKILL')
  await until(() => gone(pid))
  assert.ok(existsSync(`${helper.path}.bye`), '没来得及收尾')
})
