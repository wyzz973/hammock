import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { brand, readPlist } from './lib/info-plist.mjs'
import { wrongBuild } from './lib/macho.mjs'
import { readNodeLock, readProduct } from './lib/repo.mjs'
import { FAKE_CERT, ROOT, bench, standaloneNode, tinyPrograms } from './lib/testing.mjs'

// ───────── 名字、标识、版本 ─────────

test('产品的名字和标识一个都不能随手改：系统的授权记着它们', () => {
  const { name, bundleIds } = readProduct()
  assert.equal(name, 'Hammock')
  assert.deepEqual(bundleIds, { app: 'io.github.wyzz973.hammock', ...Object.fromEntries(['driver', 'shell', 'audio', 'node'].map((part) => [part, `io.github.wyzz973.hammock.${part}`])) })
})

test('shell 里读到的和 node 里读到的一样；问一个没有的键就停下', async (t) => {
  const b = bench(t)
  b.file('scripts/ask.sh', 'set -euo pipefail\nsource "$(dirname "$0")/lib/common.sh"\nfor key in "$@"; do product "$key"; done\n')
  const keys = ['name', 'version', 'build', 'minimumSystem', 'bundleIds.app', 'bundleIds.driver', 'bundleIds.audio'], product = readProduct()
  const asked = await b.run('scripts/ask.sh', keys)
  assert.deepEqual(asked.stdout.trim().split('\n'), keys.map((key) => String(key.split('.').reduce((o, k) => o[k], product))), asked.stderr)
  const { code, stdout, stderr } = await b.run('scripts/ask.sh', ['bundleIds.nothing'])
  assert.deepEqual([code, stdout], [1, ''])
  assert.match(stderr, /没有 bundleIds\.nothing/)
})

test('node.lock 写全了，文件名和版本对得上', () => {
  const { version, file, sha256 } = readNodeLock()
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.equal(file, `node-v${version}-darwin-arm64.tar.xz`)
  assert.match(sha256, /^[0-9a-f]{64}$/)
})

// ───────── Info.plist ─────────

test('包里的 Info.plist：源文件里写的一样不动，再填上 product.json 里的名字、标识、版本、最低系统', () => {
  const product = readProduct()
  const filled = { CFBundleName: 'Hammock', CFBundleDisplayName: 'Hammock', CFBundleShortVersionString: product.version, CFBundleVersion: String(product.build), LSMinimumSystemVersion: product.minimumSystem }
  for (const [part, file, more] of [['app', 'app/Support/Info.plist', { CFBundleExecutable: 'Hammock' }], ['driver', 'packaging/driver/Info.plist', {}]]) {
    const source = readPlist(join(ROOT, file)), added = { ...filled, ...more, CFBundleIdentifier: product.bundleIds[part] }
    assert.deepEqual(Object.keys(source).filter((key) => key in added), [], `${file} 里又写了一遍，两处早晚对不上`)
    assert.deepEqual(brand(part, source), { ...source, ...added }, part)
    assert.ok(source.NSAppleEventsUsageDescription, part)
  }
})

test('音频进程的名片是编译时嵌进去的，名字和标识写在它自己的文件里，得和 product.json 一样', () => {
  const plist = readPlist(join(ROOT, 'audio/Support/Info.plist')), product = readProduct()
  assert.deepEqual([plist.CFBundleIdentifier, plist.CFBundleName, plist.CFBundleDisplayName, plist.LSMinimumSystemVersion], [product.bundleIds.audio, product.name, product.name, product.minimumSystem])
})

test('强化运行时要的权限声明都是纯 ASCII，键值就是那几样', () => {
  const keys = (file) => { const text = readFileSync(join(ROOT, 'packaging/entitlements', file), 'utf8'); assert.doesNotMatch(text, /[^\x00-\x7f]/); return [...text.matchAll(/<key>(.+?)<\/key>/g)].map((m) => m[1]) }
  assert.deepEqual(keys('app.entitlements'), ['com.apple.security.automation.apple-events', 'com.apple.security.device.audio-input'])
  assert.deepEqual(keys('driver.entitlements'), ['com.apple.security.automation.apple-events'])
  assert.deepEqual(keys('node.entitlements'), ['com.apple.security.cs.allow-jit'])
})

// ───────── 记进程序的最低系统和 SDK 版本 ─────────

test('程序里记着的最低系统、SDK 版本不是约定的，说得出是哪一样；启动器要的是当前的 SDK', async (t) => {
  const b = bench(t)
  const good = tinyPrograms(join(b.top, 'good'), { audio: 'x' })
  for (const [name, file] of [['launcher', 'Hammock'], ['driver', 'hammock-driver'], ['shell', 'hammock-shell'], ['audio', 'hammock-audio']]) assert.deepEqual(await wrongBuild(name, join(good, file)), [], name)
  const bad = tinyPrograms(join(b.top, 'bad'), { audio: 'x', builtFor: { launcher: { sdk: '15.0' }, shell: { sdk: '26.0' }, driver: { minos: '15.0' } } })
  assert.match((await wrongBuild('launcher', join(bad, 'Hammock'))).join(), /SDK 版本是 15\.0，应该是当前的/)
  assert.match((await wrongBuild('shell', join(bad, 'hammock-shell'))).join(), /SDK 版本是 26\.0，应该是 14\.0/)
  assert.match((await wrongBuild('driver', join(bad, 'hammock-driver'))).join(), /最低系统是 15\.0，应该是 14\.0/)
})

// ───────── 从头到尾打一份 ─────────

/** 一个很小的仓库：主机只有几行，程序是替身，其余照真的来。真的 Node 会被拷进去。 */
function smallRepo(t) {
  const b = bench(t, { copy: ['app/tools', 'app/Support', 'audio/Support', 'driver/LICENSE.cua-driver', 'driver/LICENSE.computer-use-icon', 'driver/LICENSE.deepseek-harness', 'shell/LICENSE.miniskydive', 'docs/ux/setup/icon.png'] })
  b.stub('security', 'echo "碰了钥匙串" >&2; exit 99')
  b.file('host/app/main.mjs', "import { port } from '../config.mjs'\nexport const page = 'host/http/aim/aim.html'\nconsole.log(port)\n")
  b.file('host/config.mjs', 'export const port = process.env.HAMMOCK_PORT\n')
  for (const junk of ['host/server.mjs', 'host/server.test.mjs', 'host/models/tools/dump.mjs', 'host/core/testing/fakes.mjs', 'host/models/fixtures/a.json', 'host/README.md', 'host/voice/tools/cli.mjs', 'app/host/entry.test.mjs', 'host/http/aim/.DS_Store']) b.file(junk, '// 不该进包\n')
  b.file('app/host/entry.mjs', "await import('../../host/app/main.mjs')\n")
  b.file('host/http/aim/aim.html', '<!doctype html>\n')
  const native = tinyPrograms(join(b.top, 'native'), { audio: readProduct().bundleIds.audio })
  const build = (args = [], env = {}) => b.run('scripts/build-app.sh', ['--native', native, '--out', join(b.top, 'out'), ...args], { HAMMOCK_NODE: process.execPath, ...env })
  return { ...b, native, build, app: join(b.top, 'out', 'Hammock.app') }
}
const signature = (path) => execFileSync('/bin/bash', ['-c', 'codesign -dvv "$0" 2>&1', path], { encoding: 'utf8' })
const loadCommands = (path) => execFileSync('/usr/bin/otool', ['-l', path], { encoding: 'utf8' })
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort()
const skip = !standaloneNode() && '这个 Node 靠别处的动态库，不能单独拷进应用'

test('打一份：东西齐，测试和开发小工具不进包，不碰钥匙串；每样都有强化运行时，Node 只留跑 JavaScript 的权限', { skip }, async (t) => {
  const r = smallRepo(t)
  const { code, stdout, stderr, called } = await r.build(['--trial'])
  assert.equal(code, 0, stdout + stderr)
  assert.deepEqual(called('security'), [])
  assert.deepEqual(files(join(r.app, 'Contents')).filter((f) => !f.includes('_CodeSignature')), [
    'Helpers/Hammock Driver.app/Contents/Info.plist', 'Helpers/Hammock Driver.app/Contents/MacOS/hammock-driver', 'Helpers/Hammock Driver.app/Contents/Resources/AppIcon.icns',
    'Helpers/hammock-audio', 'Helpers/hammock-shell', 'Helpers/node', 'Info.plist', 'MacOS/Hammock', 'Resources/AppIcon.icns', 'Resources/app/host/entry.mjs',
    'Resources/host/app/main.mjs', 'Resources/host/config.mjs', 'Resources/host/http/aim/aim.html',
    ...['cua-driver', 'deepseek-harness', 'icon', 'miniskydive', 'node'].map((name) => `Resources/licenses/${name}.txt`),
    'Resources/packaging/product.json',
  ])
  assert.deepEqual(readFileSync(join(r.app, 'Contents/Resources/packaging/product.json')), readFileSync(join(ROOT, 'packaging/product.json')))
  const { bundleIds: id } = readProduct()
  for (const [path, identifier] of [['', id.app], ['Contents/Helpers/Hammock Driver.app', id.driver], ['Contents/Helpers/hammock-shell', id.shell], ['Contents/Helpers/hammock-audio', id.audio], ['Contents/Helpers/node', id.node]]) {
    const text = signature(join(r.app, path))
    assert.ok(text.includes(`Identifier=${identifier}\n`), path)
    assert.match(text, /flags=0x10002\(adhoc,runtime\)/, path)
  }
  assert.match(execFileSync('codesign', ['-d', '--entitlements', '-', '--xml', join(r.app, 'Contents/Helpers/node')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), /<dict><key>com\.apple\.security\.cs\.allow-jit<\/key><true\/><\/dict>/)
  for (const path of ['MacOS/Hammock', 'Helpers/Hammock Driver.app/Contents/MacOS/hammock-driver', 'Helpers/hammock-shell', 'Helpers/hammock-audio']) assert.doesNotMatch(loadCommands(join(r.app, 'Contents', path)), /xctoolchain/, `${path} 还会到 Xcode 的目录里找库`)
  assert.match(stdout, /应用程序/)
})

test('没有证书、Node 不是锁定的那一版，都不许悄悄打出来', { skip }, async (t) => {
  const r = smallRepo(t)
  writeFileSync(r.path('packaging/node.lock'), `version=${process.versions.node}\nfile=x\nsha256=x\n`)
  const noCertificate = await r.build()
  assert.equal(noCertificate.code, 1)
  assert.match(noCertificate.stderr, /scripts\/setup-signing\.sh/)
  writeFileSync(r.path('packaging/node.lock'), 'version=1.2.3\nfile=x\nsha256=x\n')
  const wrongNode = await r.build(['--adhoc'])
  assert.equal(wrongNode.code, 1)
  assert.match(wrongNode.stderr, /锁定的那一版 Node（1\.2\.3）/)
  assert.ok(!existsSync(r.app))
})

test('没有引导的：自己用的放行，给别人的不行；没有图标的哪种都不行', { skip }, async (t) => {
  const r = smallRepo(t)
  tinyPrograms(r.native, { audio: readProduct().bundleIds.audio, onboarding: false })
  const trial = await r.build(['--trial'])
  assert.equal(trial.code, 0, trial.stdout + trial.stderr)
  assert.match(trial.stdout, /注意：没有引导窗口/)
  assert.match((await r.build(['--check'])).stdout, /✗ 没有引导窗口/)
  rmSync(join(r.app, 'Contents/Resources/AppIcon.icns'))
  const plain = await r.build(['--trial', '--check'])
  assert.equal(plain.code, 1)
  assert.match(plain.stdout, /✗ 缺图标 Contents\/Resources\/AppIcon\.icns/)
  // 签好以后又动过，签名对不上了：有没有引导要问启动器，这时候不许跑它
  assert.match(plain.stdout, /✗ 签名对不上[\s\S]*✗ 签名没过，启动器和 Node 都没有跑/)
  assert.doesNotMatch(plain.stdout, /没有引导窗口/)
})

test('Node 太旧，主机载不进来：打包时就停下，说清楚要哪一版', async (t) => {
  const r = smallRepo(t)
  // 24.4 载得进来，可是没有 tls.setDefaultCACertificates：要等用户打开“信任系统里的证书”才坏
  const old = r.file('old/bin/node', `#!/bin/bash\nif [[ "$*" == "-p process.versions.node" ]]; then echo 24.4.1; exit; fi\nexec "${process.execPath}" "$@"\n`, { exec: true })
  r.file('old/LICENSE', 'x')
  const { code, stderr } = await r.build(['--trial'], { HAMMOCK_NODE: old })
  assert.equal(code, 1)
  assert.match(stderr, /现在的是 24\.4\.1.*要 24\.5 以上/)
})

test('应用正开着就不换掉它，路径里有括号也认得出来', async (t) => {
  const r = smallRepo(t), out = join(r.top, '打好的 (1)')
  const running = spawn('/bin/sleep', ['60'], { argv0: join(out, 'Hammock.app/Contents/MacOS/Hammock'), stdio: 'ignore' })
  t.after(() => running.kill())
  const { code, stderr } = await r.build(['--trial', '--out', out])
  assert.equal(code, 1)
  assert.match(stderr, /Hammock\.app 正开着/)
})

test('缺的东西一次说完；缺一份许可就停；打坏了不换掉原来那份', { skip }, async (t) => {
  const r = smallRepo(t)
  assert.equal((await r.build(['--trial'])).code, 0)
  const before = readFileSync(join(r.app, 'Contents/_CodeSignature/CodeResources'))

  rmSync(join(r.native, 'hammock-shell'))
  rmSync(join(r.native, 'hammock-audio'))
  const missing = await r.build(['--trial'])
  assert.equal(missing.code, 1)
  assert.match(missing.stderr, /外壳（[\s\S]*音频进程（/)

  tinyPrograms(r.native, { audio: readProduct().bundleIds.audio, builtFor: { shell: { sdk: '26.0' } } })
  const wrongSdk = await r.build(['--trial'])
  assert.equal(wrongSdk.code, 1)
  assert.match(wrongSdk.stdout, /hammock-shell：记着的 SDK 版本是 26\.0/)
  assert.match(wrongSdk.stderr, /没有换掉旧的/)

  tinyPrograms(r.native, { audio: 'test.not-ours' })
  assert.match((await r.build(['--trial'])).stdout, /hammock-audio：里面嵌的名片对不上/)

  tinyPrograms(r.native, { audio: readProduct().bundleIds.audio })
  const config = readFileSync(r.path('host/config.mjs'), 'utf8')
  r.file('host/config.mjs', `${config}RegExp.notYet('a.b')\n`)
  const wontLoad = await r.build(['--trial'])
  assert.equal(wontLoad.code, 1)
  assert.match(wontLoad.stdout, /载不进主机：host\/config\.mjs:2：TypeError/)

  r.file('host/config.mjs', config)
  rmSync(r.path('shell/LICENSE.miniskydive'))
  assert.notEqual((await r.build(['--trial'])).code, 0)
  assert.deepEqual(readFileSync(join(r.app, 'Contents/_CodeSignature/CodeResources')), before)
})

test('有证书时每样都用它签，从里到外，应用自己放最后', { skip }, async (t) => {
  const r = smallRepo(t)
  r.certificate()
  r.stub('security')
  r.stub('codesign')
  const { bundleIds: id } = readProduct(), { called, stdout, stderr } = await r.build(['--trial']) // 假的签名过不了最后的检查，这里只看签了哪些
  const signed = called('codesign').filter((args) => args.includes('--sign')).map((args) => [args[args.indexOf('--identifier') + 1], args[args.indexOf('--sign') + 1], args[args.indexOf('--options') + 1]])
  assert.deepEqual(signed, [id.driver, id.shell, id.audio, id.node, id.app].map((one) => [one, FAKE_CERT, 'runtime']), stderr)
  assert.match(stdout, /签名没过，启动器和 Node 都没有跑/, '去过符号又没重签的程序，一跑就在这台电脑上留一份崩溃记录')
})
