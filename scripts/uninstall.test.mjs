import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { ROOT, bench } from './lib/testing.mjs'

/** 一台装过它、装过它改名以前的那个、又装着别家同名应用的电脑。假的 trash 只记账，什么都不移。 */
function computer(t) {
  const b = bench(t), applications = join(b.top, 'Applications')
  b.stub('trash')
  b.stub('tccutil')
  b.stub('codesign', 'echo "Identifier=$(cat "${@: -1}/signed-as")" >&2')
  const put = (path, body = 'x') => { const full = path.startsWith('/') ? path : join(b.home, path); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, body); return full }
  const app = (dir, id) => { put(join(dir, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`); return dir }
  mkdirSync(applications)
  const env = { HAMMOCK_APPLICATIONS: applications, HAMMOCK_TRASH: join(b.top, 'bin/trash') }
  const run = (...args) => b.run('scripts/uninstall.sh', args, env)
  b.file('scripts/answer.sh', 'answer="$1"; shift; echo "$answer" | "$(dirname "$0")/uninstall.sh" "$@"\n')
  /** 问的时候答 answer。 */
  const answering = (answer, ...args) => b.run('scripts/answer.sh', [answer, ...args], env)
  return { ...b, applications, put, app, run, answering }
}

/** 新旧两个应用留下的东西是一个样子，只是名字、标识、驱动拷到哪儿不同。 */
const NEW = { name: 'Hammock', low: 'hammock', app: 'io.github.wyzz973.hammock', driver: 'io.github.wyzz973.hammock.driver', drivers: 'Library/Application Support/Hammock/Driver' }
const OLD = { name: 'Skydive', low: 'skydive', app: 'ai.skydive.app', driver: 'ai.skydive.rs', drivers: 'Library/Application Support/DeepSeek Harness/Computer Use' }

function used(t) {
  const c = computer(t)
  const left = ({ name, low, app, driver, drivers }) => ({
    ours: [
      c.app(join(c.applications, `${name}.app`), app), c.app(join(c.home, `Applications/${name} 2.app`), app),
      ...['app.lock', 'first-run.json', `${low}-audio`].map((file) => c.put(`Library/Application Support/${name}/${file}`)),
      dirname(c.put(`Library/Caches/${name}/screenshots/1.jpg`)), ...[`${low}.log`, `${low}.1.log`, `${low}.3.log`].map((file) => c.put(`Library/Logs/${name}/${file}`)),
      dirname(c.put(`.local/state/${low}/traces/a.jsonl`)), dirname(dirname(c.put(`${drivers}/aaaa/${name} Driver.app/signed-as`, driver))), c.put(`${drivers}/aaaa.lock`, ''),
      c.put(`Library/Preferences/${app}.plist`),
    ],
    settings: ['config.json', 'config.json.bak', 'models.json', 'credentials.json', 'credentials.json.bak', 'credentials.json.bak.0a1b2c3d.tmp', 'shell.json', 'app-permissions.json'].map((file) => c.put(`.config/${low}/${file}`)),
    theirs: [
      c.app(join(c.applications, `${name} 官方.app`), `com.example.${low}`), c.put(`Library/Application Support/${name}/别人的.db`),
      c.put(`${drivers}/bbbb/Other.app/signed-as`, 'com.example.harness'), c.put(`${drivers}/bbbb.lock`, ''),
      c.put(`.${low}-keys/signing.env`), c.put(`.config/${low}-trial/config.json`), c.put(`.config/${low}/secrets.env`), c.put(`.config/${low}/自己记的.txt`),
    ],
  })
  const old = left(OLD), now = left(NEW)
  // 带旧设置带到一半断了电留下的，只有新的那个会有；名字对不上、不是目录、是链接的，都不是它留的
  now.settings.push(dirname(c.put('.config/hammock/.import-aB3dE9/credentials.json')))
  symlinkSync(dirname(c.put('别处的/credentials.json')), join(c.home, '.config/hammock/.import-aLink1'))
  now.theirs.push(join(c.home, '.config/hammock/.import-aLink1'), c.put('.config/hammock/.import-aFile1'), dirname(c.put('.config/hammock/.import-notes/credentials.json')))
  old.theirs.push(dirname(c.put('.config/skydive/.import-aB3dE9/credentials.json')))
  return { ...c, ...now, old, everything: () => [old, now].flatMap((one) => Object.values(one).flat()) }
}
const listed = (c, stdout) => stdout.split('\n').filter((line) => /^  [~/]/.test(line)).map((line) => line.trim().replace(/^~/, c.home)).sort()

test('缺省只列出来，什么都不动；别家同名的应用、别人的东西、签名用的证书、改名以前的那个应用都不在单子上', async (t) => {
  const c = used(t)
  const { code, stdout, stderr, called } = await c.run()
  assert.equal(code, 0, stderr)
  assert.deepEqual([called('trash'), called('tccutil')], [[], []])
  assert.deepEqual(listed(c, stdout), [...c.ours].sort())
  assert.doesNotMatch(stdout, /skydive/i)
  assert.match(stdout, /留着不动：~\/\.config\/hammock/)
  for (const id of [NEW.app, NEW.driver]) assert.ok(stdout.includes(`tccutil reset All ${id}\n`), id)
})

test('--move 只把单子上的移到废纸篓；设置和密钥要另外说才动，而且只动应用自己写的那几份', async (t) => {
  const c = used(t)
  const { code, stderr, called } = await c.run('--move')
  assert.equal(code, 0, stderr)
  assert.deepEqual(called('trash').map((args) => args.at(-1)).sort(), [...c.ours].sort())
  assert.ok(called('trash').every((args) => args[0] === '-s'), '移不动要停下，不能当作移好了')
  assert.deepEqual(called('tccutil'), [])
  const all = await c.run('--move', '--settings')
  assert.deepEqual(all.called('trash').map((args) => args.at(-1)).sort(), [...c.ours, ...c.settings].sort())
  assert.match(all.stdout, /留着不动：~\/\.config\/hammock\/secrets\.env/)
  assert.ok(existsSync(join(c.home, 'Library/Application Support/Hammock')), '里面还有别人的东西，目录留着')
})

test('改名以前的那个应用：写明 --skydive 才管，那时不碰 Hammock 的；先列清单，再问一次，点了头才移', async (t) => {
  const c = used(t)
  const look = await c.run('--skydive')
  assert.equal(look.code, 0, look.stderr)
  assert.deepEqual([listed(c, look.stdout), look.called('trash')], [[...c.old.ours].sort(), []])
  assert.match(look.stdout, /scripts\/uninstall\.sh --skydive --move/)
  assert.match(look.stdout, /留着不动：~\/\.config\/skydive/)
  for (const id of [OLD.app, OLD.driver, 'dev.skydive.audio']) assert.ok(look.stdout.includes(`tccutil reset All ${id}\n`), id)
  assert.doesNotMatch(look.stdout, /tccutil reset All io\.github/)

  for (const answer of ['', 'n', 'yes?']) {
    const no = await c.answering(answer, '--skydive', '--move')
    assert.deepEqual([no.code, no.called('trash')], [0, []], answer)
    assert.match(no.stdout, /会移到废纸篓的：[\s\S]*什么都没动/)
  }
  const yes = await c.answering('y', '--skydive', '--move')
  assert.deepEqual(yes.called('trash').map((args) => args.at(-1)).sort(), [...c.old.ours].sort())
  const all = await c.answering('y', '--skydive', '--move', '--settings')
  assert.deepEqual(all.called('trash').map((args) => args.at(-1)).sort(), [...c.old.ours, ...c.old.settings].sort())
  for (const path of c.everything()) assert.ok(existsSync(path), path)
})

test('应用多写了一个文件，卸载也得认得它：名字从写它们的代码里取', async (t) => {
  const c = computer(t), named = (path, re) => [...readFileSync(join(ROOT, path), 'utf8').matchAll(re)].map(([, name]) => name)
  const written = [
    ...named('app/Sources/AppCore/HostLaunch.swift', /support\(\w+\)\.appendingPathComponent\("([^"]+)"\)/g).map((name) => `Library/Application Support/Hammock/${name}`),
    ...named('host/settings/paths.mjs', /'([\w-]+\.json)'/g).map((name) => `.config/hammock/${name}`),
    ...named('shell/Sources/HammockShell/Persistence.swift', /appendingPathComponent\("([\w-]+\.json)"\)/g).map((name) => `.config/hammock/${name}`),
  ]
  const folders = named('host/settings/old-settings.mjs', /DESK = '([^']+)'/g).map((name) => `.config/hammock/${name}aB3dE9`)
  assert.ok(written.length >= 8 && folders.length === 1, [...written, ...folders].join()) // 哪边换了写法，这里就取不到了
  written.forEach((path) => c.put(path))
  folders.forEach((path) => c.put(join(path, 'credentials.json')))
  written.push(...folders)
  const { stdout } = await c.run('--settings')
  assert.deepEqual(written.filter((path) => !stdout.includes(`  ~/${path}\n`)), [])
})

test('有一样移不动就停下，说清楚停在哪儿；应用正开着就一样都不动', async (t) => {
  const c = used(t)
  c.stub('trash', '[[ "${@: -1}" != *Hammock/app.lock ]]')
  const stuck = await c.run('--move')
  assert.equal(stuck.code, 1)
  assert.match(stuck.stderr, /没能移走 .*Hammock\/app\.lock/)
  assert.ok(stuck.called('trash').length < c.ours.length)

  // 访达给重名的起的名字里有括号。真的起一个程序，只是报的路径在这个应用里
  const again = c.app(join(c.applications, '吊床 (1).app'), NEW.app)
  const running = spawn('/bin/sleep', ['60'], { argv0: join(again, 'Contents/MacOS/Hammock'), stdio: 'ignore' })
  t.after(() => running.kill())
  const open = await c.run('--move')
  assert.equal(open.code, 1)
  assert.match(open.stderr, /吊床 \(1\)\.app 正开着/)
  assert.deepEqual(open.called('trash'), [])
})

test('移东西用系统自带的那个 trash，不用 PATH 里碰巧同名的', () => {
  assert.match(readFileSync(join(ROOT, 'scripts/uninstall.sh'), 'utf8'), /"\$\{HAMMOCK_TRASH:-\/usr\/bin\/trash\}" -s "\$path"/)
  assert.ok(existsSync('/usr/bin/trash'))
})

test('没装过的电脑上跑，也不出错', async (t) => {
  const c = computer(t)
  const { code, stdout } = await c.run('--move')
  assert.equal(code, 0)
  assert.match(stdout, /没有找到/)
})
