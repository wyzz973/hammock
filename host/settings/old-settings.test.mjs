import assert from 'node:assert/strict'
import processes, { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs, { chmodSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createService } from './service.mjs'
import { fakeModels } from './testing/models.mjs'
import { cleanEnvironment } from './testing/today.mjs'

/** 把改名以前的设置带过来（docs/dev/product-contract.md 第 3 节）。家目录是临时的，密钥都是编的。 */

const KEYS = { config: 'fake-config-key-for-tests-c0f1', secrets: 'fake-secrets-key-for-tests-5ec2', typed: 'fake-typed-key-for-tests-7ed3' }
/** 旧目录里五份都有。写法照用户自己手写的来：缩进、换行、不认识的键，都要原样过来。 */
const ALL = {
  'config.json': `{ "api_key": "${KEYS.config}",\n   "voiceProfile": "on-device", "note": "自己记的" }`,
  'models.json': '{"version":1,"connections":{"c_1":{"vendor":"compatible","name":"家里那台","baseUrl":"http://localhost:1234/v1"}},"models":[]}',
  'credentials.json': `{"version":1,"keys":{"openai":{"key":"${KEYS.typed}"}}}`,
  'secrets.env': `# 自己写的\nMOSS_API_KEY=${KEYS.secrets}\n`,
  'shell.json': '{"hotkey":"cmd+shift+k"}',
}
const NAMES = Object.keys(ALL).sort()

cleanEnvironment()
const root = mkdtempSync(join(tmpdir(), 'hammock-old-settings-'))
after(() => { execFileSync('/usr/bin/chflags', ['-R', 'nouchg', root]); execFileSync('/bin/chmod', ['-R', 'u+rwx', root]); rmSync(root, { recursive: true, force: true }) })
let n = 0

const times = (path) => { const { atimeNs, mtimeNs, ctimeNs, birthtimeNs } = lstatSync(path, { bigint: true }); return { atimeNs, mtimeNs, ctimeNs, birthtimeNs } }
/** 一个目录里现在的样子：有哪些、每份的内容、权限和全部时间戳。先看时间再读，读会把“上次打开”改掉。 */
const lookAt = (dir) => {
  const names = existsSync(dir) ? readdirSync(dir).sort() : [], stamps = Object.fromEntries(names.map((name) => [name, times(join(dir, name))]))
  return { names, stamps, itself: existsSync(dir) && { ...times(dir), atimeNs: null }, modes: names.map((name) => (lstatSync(join(dir, name)).mode & 0o777).toString(8)) }
}
const text = (path) => readFileSync(path, 'utf8')

/** 时间都定成老的：谁读过一眼，“上次打开”就变了。链接改的是它自己的。 */
const age = (...paths) => { for (const path of paths) lutimesSync(path, new Date('2026-01-01'), new Date('2026-06-01')) }

/** 一个临时的家，旧目录、新目录里先放好东西；外加一份服务。 */
function setup({ old = {}, now = null, env = {} } = {}) {
  const home = join(root, String(++n)), from = join(home, '.config/skydive'), to = join(home, '.config/hammock')
  process.env.HOME = home
  const put = (dir, files) => { mkdirSync(dir, { recursive: true }); for (const [name, content] of Object.entries(files)) { writeFileSync(join(dir, name), content); age(join(dir, name)) } }
  put(from, old)
  if (now) put(to, now)
  const said = [], logged = [], service = createService({ models: fakeModels(), trash: async () => {}, env, log: (line) => logged.push(line) })
  const ask = async (op, fields = {}) => {
    const id = said.length + 1
    await service.handle({ id, op, ...fields }, (m) => said.push(m))
    const answer = said.at(-1)
    if (!answer.ok) throw Object.assign(new Error(answer.error.message), answer.error)
    return answer.result
  }
  return { home, from, to, ask, said, logged }
}

test('旧目录里有、新目录里还没有：问得出来；带过来五份一个字不差，文件 0600、目录 0700；回的是带过来以后的现状，不再问第二次', async () => {
  const { from, to, ask, said, logged } = setup({ old: { ...ALL, 'config.json.bak': '{}', '自己记的.txt': '别动' } })
  const before = lookAt(from), first = await ask('status')
  assert.equal(first.importable, true)
  assert.deepEqual(first.connections, [], '还没带过来的，不当作已经有了')
  assert.ok(!existsSync(to), '光是问一声，什么都不建')

  const { importable, connections, voice, shell, restart } = await ask('import')
  assert.deepEqual([importable, restart], [undefined, undefined])
  assert.deepEqual(connections.map((c) => [c.id, c.from]), [['deepseek', 'config.json'], ['openai', 'credentials'], ['moss', 'secrets.env'], ['c_1', null]], '三份里的密钥都找得到：放的地方就是主机去找的地方')
  assert.deepEqual([voice.using, voice.why, shell.hotkey], ['on-device', 'chosen', 'cmd+shift+k'])
  assert.deepEqual(readdirSync(to).sort(), [...NAMES, 'config.json.bak'].sort(), '只有这五份，和读到好的 config.json 时照规矩留的那份备份')
  for (const name of NAMES) assert.equal(text(join(to, name)), ALL[name], name)
  assert.deepEqual([...new Set(lookAt(to).modes)], ['600'])
  assert.equal(lstatSync(to).mode & 0o777, 0o700)

  assert.deepEqual(lookAt(from), before, '原来的一个字节、一个时间戳都没动')
  assert.equal((await ask('status')).importable, undefined)
  await assert.rejects(ask('import'), { code: 'bad_request' })
  for (const key of Object.values(KEYS)) assert.ok(![...said.map((m) => JSON.stringify(m)), ...logged].join('\n').includes(key))
  assert.deepEqual(logged, [])
})

test('问不问只看 config.json 和 secrets.env：旧的有一份就算有，新的有一份就不算；别的几份已经有的不覆盖', async () => {
  for (const mark of ['config.json', 'secrets.env']) {
    const one = setup({ old: { [mark]: ALL[mark] } })
    assert.equal((await one.ask('status')).importable, true, mark)
    await one.ask('import')
    assert.equal(text(join(one.to, mark)), ALL[mark])

    const mine = setup({ old: ALL, now: { [mark]: '' } })
    assert.equal((await mine.ask('status')).importable, undefined, mark)
    await assert.rejects(mine.ask('import'), { code: 'bad_request' })
    assert.deepEqual([readdirSync(mine.to), text(join(mine.to, mark))], [[mark], ''])
  }
  const { 'config.json': _, 'secrets.env': __, ...rest } = ALL
  for (const old of [rest, {}]) assert.equal((await setup({ old }).ask('status')).importable, undefined)

  const some = setup({ old: ALL, now: { 'shell.json': '{"hotkey":"cmd+j"}' } }), before = times(join(some.to, 'shell.json'))
  assert.equal((await some.ask('import')).shell.hotkey, 'cmd+j')
  assert.deepEqual({ ...times(join(some.to, 'shell.json')), atimeNs: null }, { ...before, atimeNs: null })
  assert.equal(text(join(some.to, 'credentials.json')), ALL['credentials.json'])
})

test('设置、密钥指到别处去了的，不提这回事', async () => {
  for (const name of ['HAMMOCK_CONFIG_DIR', 'HAMMOCK_SECRETS_FILE']) {
    const { home, to, ask } = setup({ old: ALL, env: { [name]: join(root, 'elsewhere') } })
    assert.equal((await ask('status')).importable, undefined, name)
    await assert.rejects(ask('import'), { code: 'bad_request' })
    assert.ok(!existsSync(to), home)
  }
})

test('用 dotfiles 管设置的：旧文件、旧目录是链接的，跟着走到底带过来，存成普通文件；链接和它落到的那份一点没动', async () => {
  /** 真的文件都在 dotfiles 里，换了名字。 */
  const dotfiles = (home) => {
    const dir = join(home, 'dotfiles'), real = (name) => join(dir, `skydive-${name}`)
    mkdirSync(dir)
    for (const name of NAMES) writeFileSync(real(name), ALL[name], { mode: 0o644 })
    return { dir, real }
  }
  const each = ({ home, from }) => { // 一份份链过去：有写全的，有照着这儿写的，有要走两步的
    const { dir, real } = dotfiles(home)
    for (const name of NAMES) symlinkSync(name === 'shell.json' ? `../../dotfiles/skydive-${name}` : real(name), join(from, name))
    renameSync(join(from, 'secrets.env'), join(dir, 'hop'))
    symlinkSync(join(dir, 'hop'), join(from, 'secrets.env'))
    return [dir]
  }
  const whole = ({ home, from }) => { // 整个目录链过去，里面还有一份是链接
    const { dir, real } = dotfiles(home), moved = join(home, 'moved')
    renameSync(from, moved)
    for (const name of NAMES) if (name === 'config.json') symlinkSync(real(name), join(moved, name)); else renameSync(real(name), join(moved, name))
    symlinkSync(moved, from)
    return [dir, moved]
  }
  for (const link of [each, whole]) {
    const it = setup(), { from, to, ask, logged } = it, places = [from, ...link(it)]
    for (const dir of places) age(...readdirSync(dir).map((name) => join(dir, name)))
    const before = places.map(lookAt)
    assert.equal((await ask('status')).importable, true)
    const { connections, left } = await ask('import')
    assert.deepEqual([connections.map((c) => c.id), left, logged], [['deepseek', 'openai', 'moss', 'c_1'], undefined, []])
    for (const name of NAMES) {
      const kept = lstatSync(join(to, name))
      assert.deepEqual([kept.isFile(), kept.mode & 0o777, text(join(to, name))], [true, 0o600, ALL[name]], name)
    }
    assert.deepEqual(places.map(lookAt), before, '原来的一个字节、一个时间戳都没动')
  }
})

test('只带他自己的普通文件：最后落到别处去的、别人的、太大的都不带；回应和日志里说得出是哪几份、为什么', async (t) => {
  const { home, from, to, ask, logged } = setup({ old: { 'secrets.env': ALL['secrets.env'], 'models.json': ' '.repeat((1 << 20) + 1) } })
  symlinkSync(join(home, 'nowhere'), join(from, 'credentials.json'))
  execFileSync('/usr/bin/mkfifo', [join(from, 'shell.json')])
  symlinkSync('/etc/hosts', join(from, 'config.json')) // 是普通文件，可是归系统的
  assert.equal((await ask('status')).importable, true)
  const { left } = await ask('import')
  assert.deepEqual(left, ['models.json', 'credentials.json', 'shell.json', 'config.json'].map((file) => ({ file, why: 'unreadable' })))
  assert.deepEqual([readdirSync(to), text(join(to, 'config.json')).includes('localhost')], [['config.json', 'config.json.bak', 'secrets.env'], false], '那份 config.json 是新写的，不是拷来的')
  assert.equal(logged.length, 1)
  for (const name of NAMES) assert.equal(logged[0].includes(name), name !== 'secrets.env', name)

  // 别的走不通的链接。一份都带不了的，也说得出来，新目录不留东西
  const loop = (path) => symlinkSync(path, path), big = join(home, 'big')
  writeFileSync(big, ' '.repeat((1 << 20) + 1))
  for (const put of [loop, ...['/dev/null', home, big].map((target) => (path) => symlinkSync(target, path))]) {
    const one = setup()
    put(join(one.from, 'config.json'))
    assert.equal((await one.ask('status')).importable, true)
    assert.deepEqual((await one.ask('import')).left, [{ file: 'config.json', why: 'unreadable' }])
    assert.ok(!existsSync(one.to))
  }

  const theirs = setup({ old: ALL }), me = process.getuid()
  t.mock.method(process, 'getuid', () => me + 1)
  assert.equal((await theirs.ask('import')).left.length, 5)
  assert.ok(!existsSync(theirs.to))
})

test('认定了哪一份才去拷：拷之前、拷好以后被换成别的，都不算带过来', async () => {
  const secret = join(root, 'not-his-settings')
  writeFileSync(secret, 'fake-something-else')
  /** cp 前后动一下手脚。 */
  const around = async (when, meddle, run) => {
    const real = processes.execFileSync
    let done = false
    const once = () => { if (!done) { done = true; meddle() } }
    processes.execFileSync = (tool, ...rest) => {
      if (tool !== '/bin/cp') return real(tool, ...rest)
      if (when === 'before') once()
      const answer = real(tool, ...rest)
      if (when === 'after') once()
      return answer
    }
    syncBuiltinESMExports()
    try { await run() } finally { processes.execFileSync = real; syncBuiltinESMExports() }
    assert.ok(done)
  }
  for (const when of ['before', 'after']) {
    for (const meddle of [
      (from) => { rmSync(join(from, 'config.json')); symlinkSync(secret, join(from, 'config.json')) }, // 链接改指别处
      (from, real) => { rmSync(real); symlinkSync(secret, real) }, // 落到的那份换成了链接
      (from, real) => writeFileSync(real, '{"voiceProfile":"moss-ear"}'), // 还是那份，写的变了
    ]) {
      const { home, from, to, ask, said } = setup({ old: { 'secrets.env': ALL['secrets.env'] } }), real = join(home, 'config.json')
      writeFileSync(real, ALL['config.json'])
      symlinkSync(real, join(from, 'config.json'))
      await around(when, () => meddle(from, real), () => assert.rejects(ask('import'), { code: 'not_saved' }))
      assert.ok(!existsSync(to), '一份都不留')
      assert.ok(!JSON.stringify(said).includes('fake-'))
    }
  }
})

test('带到一半没带成：哪一步坏了，都一份不留，原来的好好的；再来一次就成', async (t) => {
  /** 让 fs 里的这一样，叫到第几次时出错。 */
  const breaking = async (method, at, run) => {
    const real = fs[method]
    let calls = 0
    fs[method] = (...args) => { if (++calls === at) throw Object.assign(new Error('磁盘满了（测试）'), { code: 'ENOSPC' }); return real(...args) }
    syncBuiltinESMExports()
    try { await run() } finally { fs[method] = real; syncBuiltinESMExports() }
    return calls
  }
  for (const [method, at] of [['mkdtempSync', 1], ...[1, 5].map((i) => ['chmodSync', i]), ...[1, 2, 4, 5].map((i) => ['linkSync', i])]) {
    for (const now of [null, { 'shell.json': '{"hotkey":"cmd+j"}' }]) {
      if (now && at === 5) continue // 有一份不用带，只有四次
      const { from, to, ask, said, logged } = setup({ old: ALL, now }), before = lookAt(from)
      const calls = await breaking(method, at, () => assert.rejects(ask('import'), { code: 'not_saved', message: /ENOSPC/ }))
      assert.equal(calls, at, `${method} 第 ${at} 次`)
      assert.deepEqual([existsSync(to), readdirSync(now ? to : join(to, '..'))], [Boolean(now), now ? ['shell.json'] : ['skydive']], `${method} 第 ${at} 次`)
      assert.deepEqual(lookAt(from), before)
      assert.ok(!JSON.stringify([said, logged]).includes('fake-'))
      assert.equal((await ask('status')).importable, true)
      await ask('import')
      assert.equal(text(join(to, 'secrets.env')), ALL['secrets.env'])
    }
  }

  await t.test('旧的有一份读不出来', async () => {
    const { from, to, ask } = setup({ old: ALL })
    chmodSync(join(from, 'credentials.json'), 0)
    await assert.rejects(ask('import'), (err) => err.code === 'not_saved' && /Permission denied/.test(err.message) && !err.message.includes(from))
    assert.ok(!existsSync(to))
  })
  await t.test('从严的那份写不下去', async () => {
    const { to, ask } = setup({ old: { ...ALL, 'config.json': '{' } })
    await breaking('writeFileSync', 1, () => assert.rejects(ask('import'), { code: 'not_saved', message: /ENOSPC/ }))
    assert.ok(!existsSync(to))
  })
  await t.test('新目录写不进去', async () => {
    const { to, ask } = setup({ old: ALL, now: {} })
    chmodSync(to, 0o500)
    await assert.rejects(ask('import'), { code: 'not_saved', message: /^未能导入原设置（.+），未做任何更改$/ })
    assert.deepEqual(readdirSync(to), [])
  })
})

test('原来那份上了锁：照样带得过来，带过来的不锁；没带成的，也不留一份删不掉的', async () => {
  const lock = (dir) => execFileSync('/usr/bin/chflags', ['uchg', join(dir, 'config.json'), join(dir, 'secrets.env')])
  const good = setup({ old: ALL })
  lock(good.from)
  const before = lookAt(good.from)
  await good.ask('import')
  await good.ask('set', { patch: { voiceSound: false } })
  assert.equal(JSON.parse(text(join(good.to, 'config.json'))).voiceSound, false)
  assert.deepEqual(lookAt(good.from), before)

  const stuck = setup({ old: ALL })
  lock(stuck.from)
  chmodSync(join(stuck.from, 'models.json'), 0)
  await assert.rejects(stuck.ask('import'), { code: 'not_saved' })
  assert.ok(!existsSync(stuck.to))
})

test('旧的 config.json、models.json、credentials.json 解不开的：那一份不带，别的照带，回应里写明是哪一份、为什么', async () => {
  const wrong = { 'config.json': `{ "api_key": "${KEYS.config}", "voiceProfile": "moss-ear", }`, 'models.json': '[]', 'credentials.json': `{"version":1,"keys":{"openai":{"key":"${KEYS.typed}"}` }
  const names = Object.keys(wrong)
  for (const bad of [...names.map((name) => [name]), names]) {
    const { from, to, ask, said, logged } = setup({ old: { ...ALL, ...Object.fromEntries(bad.map((name) => [name, wrong[name]])) } }), before = lookAt(from)
    const { left, broken, connections, voice } = await ask('import')
    assert.deepEqual(left.map(({ file }) => file).sort(), [...bad].sort())
    assert.ok(left.every(({ why, ...rest }) => why === 'broken' && Object.keys(rest).length === 1), '只有名字和代号，没有内容')
    assert.equal(broken, null, '新目录里没有坏的，往下存得进去')
    assert.deepEqual(readdirSync(to).filter((name) => !name.endsWith('.bak')), NAMES.filter((name) => !bad.includes(name) || name === 'config.json'))
    const has = (id) => connections.some((c) => c.id === id && c.hasKey)
    assert.deepEqual([has('moss'), has('openai'), has('deepseek')], [true, !bad.includes('credentials.json'), !bad.includes('config.json')])
    assert.equal(voice.using, 'on-device', '不带的那份里选过什么，不算数')
    await ask('set', { patch: { voiceSound: false } })
    assert.deepEqual(lookAt(from), before)
    assert.equal(logged.length, 1)
    for (const name of NAMES) assert.equal(logged[0].includes(name), bad.includes(name))
    assert.ok(!JSON.stringify([said, logged]).includes('fake-'))
  }
})

test('config.json 没带来、密钥带来了：不知道他选过把声音发给谁，听写先用这台 Mac 的；云端的照样有，挑得了', async () => {
  const typed = { 'credentials.json': `{"version":1,"keys":{"moss":{"key":"${KEYS.typed}"}}}` }, written = { 'secrets.env': ALL['secrets.env'] }
  const ear = ({ voice, choices, sees }) => [voice.using, voice.from, choices.ear.find((c) => c.id === 'moss-ear').ready, sees.some(({ what }) => what === 'audio')]
  for (const keys of [typed, written]) {
    for (const put of [(path) => writeFileSync(path, '{ "voiceProfile": "moss-ear", }'), (path) => symlinkSync(root, path)]) { // 写坏了的，指到别处去的
      const { from, to, ask } = setup({ old: keys })
      put(join(from, 'config.json'))
      const now = await ask('import')
      assert.deepEqual([now.left.map(({ file }) => file), now.importable, now.broken], [['config.json'], undefined, null])
      assert.deepEqual(ear(now), ['on-device', 'config', true, false])
      const config = join(to, 'config.json')
      assert.deepEqual([JSON.parse(text(config)), lstatSync(config).mode & 0o777], [{ voiceProfile: 'on-device' }, 0o600])
      assert.deepEqual(ear(await ask('status')), ['on-device', 'config', true, false], '下次打开还是这样')
      await ask('set', { patch: { voiceProfile: 'moss-ear' } })
      assert.deepEqual(ear(await ask('status')), ['moss-ear', 'config', true, true])
    }
    // 好好带来的、本来就没有的，照旧：没挑过，就用缺省的那家
    for (const more of [{ 'config.json': '{"note":"自己记的"}' }, {}]) {
      const { to, ask } = setup({ old: { ...written, ...keys, ...more } })
      assert.deepEqual(ear(await ask('import')), ['moss-ear', 'default', true, true])
      assert.deepEqual(readdirSync(to).filter((name) => name === 'config.json'), Object.keys(more))
    }
  }
})

test('只有一份 config.json、又解不开：说得出来，新目录里什么都不留，还没有设置这回事没变', async () => {
  for (const content of ['{ "voiceSound": false, }', '', 'null']) {
    const { from, to, ask, logged } = setup({ old: { 'config.json': content } }), before = lookAt(from)
    const { left, importable, broken, connections } = await ask('import')
    assert.deepEqual([left, importable, broken, connections], [[{ file: 'config.json', why: 'broken' }], true, null, []])
    assert.deepEqual([existsSync(to), logged.length, lookAt(from)], [false, 1, before])
  }
})

/** 另起一个进程真的去带，叫到 fs 里这一样的第几次时停住，像是正带到一半。回那个进程。 */
async function stoppedAt(t, home, method, at) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs, { writeSync } from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    import { bringOldSettings } from ${JSON.stringify(import.meta.resolve('./old-settings.mjs'))}
    const real = fs.${method}
    let calls = 0
    fs.${method} = (...args) => {
      if (++calls === ${at}) { writeSync(1, 'here'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0) }
      return real(...args)
    }
    syncBuiltinESMExports()
    bringOldSettings({}, console.error)`], { env: { HOME: home, PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => assert.fail(`没有走到 ${method} 第 ${at} 次`))])
  return child
}
const desks = (dir) => readdirSync(dir).filter((name) => name.startsWith('.import-'))
const killed = (child) => { child.kill('SIGKILL'); return once(child, 'exit') }

test('带到一半被强行结束：正带着的不动；人没了，下一次问现状就清掉，没放完的整个退回去，再带一次就齐', async (t) => {
  const stops = [['chmodSync', 1, []], ['linkSync', 3, ['credentials.json', 'models.json']], ['linkSync', 4, ['config.json', 'credentials.json', 'models.json']]]
  for (const [method, at, placed] of stops) {
    const mine = { 'shell.json': '{"hotkey":"cmd+j"}' }
    const { home, from, to, ask, said, logged } = setup({ old: ALL, now: mine }), before = lookAt(from), child = await stoppedAt(t, home, method, at)
    // 正带着的时候问现状，读到放好了的 config.json，照规矩会留一份备份；正本没了，备份不会被当真
    const [desk] = desks(to), there = () => readdirSync(to).filter((name) => name !== 'config.json.bak').sort()
    assert.equal(readdirSync(join(to, desk)).length, 4, '四份都拷好了，里面有密钥')
    await ask('status')
    assert.deepEqual(there(), [desk, ...placed, 'shell.json'].sort(), '别的进程正带着，不能动它的')

    await killed(child)
    if (!placed.length) writeFileSync(join(to, 'models.json'), mine['models.json'] = '{"version":1}') // 趁还没再打开，他自己又放了一份
    const { importable, broken, connections } = await ask('status')
    assert.deepEqual([importable, broken, connections], [true, null, []], `${method} 第 ${at} 次`)
    assert.deepEqual(there(), Object.keys(mine).sort(), '只剩他自己的')
    await ask('import')
    for (const name of NAMES) assert.equal(text(join(to, name)), mine[name] ?? ALL[name], name)
    assert.deepEqual([desks(to), lookAt(from), logged], [[], before, []])
    assert.ok(!JSON.stringify(said).includes('fake-'))
  }
})

test('都放好了才被结束的：只清那一摊，带过来的一份不少，后来改过、删过哪份都一样', async (t) => {
  for (const since of [() => {}, (to) => { writeFileSync(join(to, 'new'), '{"voiceSound":false}'); renameSync(join(to, 'new'), join(to, 'config.json')) }, (to) => rmSync(join(to, 'shell.json'))]) {
    const { home, to, ask, logged } = setup({ old: ALL }), child = await stoppedAt(t, home, 'rmSync', 1)
    assert.equal(desks(to).length, 1)
    await killed(child)
    since(to)
    const kept = Object.fromEntries(readdirSync(to).filter((name) => !name.startsWith('.import-')).map((name) => [name, text(join(to, name))]))
    assert.ok(kept['credentials.json'] && kept['secrets.env'])
    assert.equal((await ask('status')).importable, undefined)
    assert.deepEqual([desks(to), logged], [[], []])
    for (const [name, content] of Object.entries(kept)) assert.equal(text(join(to, name)), content, name)
  }
})

test('只清自己留下的：名字、种类、主人有一样对不上的都不动；锁着的也清得掉；清不掉的说一声，现状照样问得出来', async (t) => {
  const { home, to, ask, logged } = setup({ now: {} }), left = (name) => { mkdirSync(join(to, name)); writeFileSync(join(to, name, 'credentials.json'), ALL['credentials.json']) }
  const others = ['.import-aB3dE', '.import-aB3dE99', '.import-aB3d-9', 'import-aB3dE9', '.import-notes!', '自己的']
  others.forEach(left)
  writeFileSync(join(to, '.import-aFile1'), 'x')
  mkdirSync(join(home, 'elsewhere'))
  writeFileSync(join(home, 'elsewhere', 'credentials.json'), 'x')
  symlinkSync(join(home, 'elsewhere'), join(to, '.import-aLink1'))
  const untouched = readdirSync(to)

  for (const op of ['status', 'import']) { // 没得带的，import 不成，可是照样清
    for (const name of ['.import-aB3dE9', '.import-000000']) left(name)
    execFileSync('/usr/bin/chflags', ['uchg', join(to, '.import-aB3dE9', 'credentials.json')])
    await ask(op).catch((err) => assert.equal(err.code, 'bad_request'))
    assert.deepEqual(readdirSync(to), untouched, op)
  }
  assert.equal(text(join(home, 'elsewhere', 'credentials.json')), 'x')

  left('.import-aB3dE9')
  const me = process.getuid(), theirs = t.mock.method(process, 'getuid', () => me + 1)
  await ask('status')
  theirs.mock.restore()
  assert.ok(desks(to).includes('.import-aB3dE9'), '别人的')

  assert.deepEqual(logged, [])
  chmodSync(to, 0o500)
  assert.ok((await ask('status')).roles)
  chmodSync(to, 0o700)
  assert.equal(logged.length, 1)
  assert.match(logged[0], /\.import-aB3dE9.*EACCES/)
  assert.ok(!logged[0].includes('fake-') && !logged[0].includes(to))

  left('.import-aB3dE8')
  await setup({ env: { HAMMOCK_CONFIG_DIR: to } }).ask('status')
  assert.ok(desks(to).includes('.import-aB3dE8'), '设置指到别处去了的，那儿没有导入这回事')
})

test('占不了目录的盘上，照样带得过来', async () => {
  const { to, ask } = setup({ old: ALL }), real = fs.openSync
  fs.openSync = (path, flags, ...rest) => { if (flags & 0x20) throw Object.assign(new Error('不支持（测试）'), { code: 'ENOTSUP' }); return real(path, flags, ...rest) }
  syncBuiltinESMExports()
  try { await ask('import') } finally { fs.openSync = real; syncBuiltinESMExports() }
  assert.equal(text(join(to, 'secrets.env')), ALL['secrets.env'])
  assert.deepEqual(desks(to), [])
})
