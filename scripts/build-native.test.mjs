import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { readProduct } from './lib/repo.mjs'
import { FAKE_CERT, FAKE_PASS, bench, tinyPrograms } from './lib/testing.mjs'

/** 编译换成“把事先备好的程序拷过去”，其余（包成应用、签名、核对版本）照真的脚本来，签名是假的。 */
function sources(t) {
  const b = bench(t, { copy: ['audio/Support', 'docs/ux/setup/icon.png'] })
  for (const file of ['app/Package.swift', 'shell/Package.swift', 'audio/Package.swift', 'driver/Package.swift']) b.file(file, '// 假的\n')
  const ready = tinyPrograms(join(b.top, 'ready'), { audio: 'x' })
  b.stub('xcrun', 'echo /the/current.sdk')
  b.stub('swift', `while (( $# )); do case "$1" in --product) product="$2" ;; --scratch-path) scratch="$2" ;; --package-path) package="$2" ;; esac; shift; done
mkdir -p "$scratch/release" && cp "${ready}/$product" "$scratch/release/$product"
if [[ "$product" == hammock-audio ]]; then cp "$package/Support/Info.plist" "$scratch/release/$product.plist"; fi
echo "Build complete!"`)
  // 嵌进去的名片就是编译时用的那一份
  b.stub('launchctl', `plutil -p "\${@: -1}.plist" | sed 's/ => / = /; s/$/;/'`)
  b.stub('security')
  b.stub('codesign', `target="\${@: -1}"
case " $* " in
  *" --verify "*) [[ ! -d "$target" || -e "$target/signed" ]]; exit ;;
  *" --sign "*) if [[ -d "$target" ]]; then touch "$target/signed"; fi ;;
  *" -dvvv "*) echo "Identifier=$(plutil -extract CFBundleIdentifier raw -o - "$target.plist")" >&2; echo "Info.plist entries=10" >&2 ;;
  *" --entitlements - "*) echo "com.apple.security.device.audio-input" ;;
esac`)
  const built = (called) => Object.fromEntries(called('swift').map((args) => [args[args.indexOf('--product') + 1], args]))
  return { ...b, ready, built }
}

test('一条命令编齐四样，各在各的位置；只有启动器写明当前的 SDK', async (t) => {
  const s = sources(t)
  const { code, stdout, stderr, called } = await s.run('scripts/build-all.sh')
  assert.equal(code, 0, stderr)
  const args = s.built(called), scratch = (product) => args[product][args[product].indexOf('--scratch-path') + 1]
  assert.deepEqual(Object.keys(args).sort(), ['Hammock', 'hammock-audio', 'hammock-driver', 'hammock-shell'])
  assert.deepEqual([scratch('Hammock'), scratch('hammock-shell'), scratch('hammock-audio'), scratch('hammock-driver')], [s.path('app/.build'), s.path('shell/.build'), s.path('audio/.build'), s.path('driver/bin/build')], '打包和试用的脚本缺省就从这几处拿')
  assert.ok(existsSync(s.path('driver/bin/Hammock Driver.app/Contents/MacOS/hammock-driver')))
  for (const [product, list] of Object.entries(args)) assert.equal(list.includes('-isysroot') && list.includes('/the/current.sdk'), product === 'Hammock', product)
  assert.match(stdout, /四样都编好了/)
})

test('编出来的 SDK 版本和约定的不一样：说是哪一样，以失败告终', async (t) => {
  const s = sources(t)
  copyFileSync(join(tinyPrograms(join(s.top, 'wrong'), { audio: 'x', builtFor: { shell: { sdk: '26.0' } } }), 'hammock-shell'), join(s.ready, 'hammock-shell'))
  const { code, stdout, stderr } = await s.run('scripts/build-all.sh', ['--out', join(s.top, 'out')])
  assert.equal(code, 1)
  assert.match(stderr, /hammock-shell：记着的 SDK 版本是 26\.0，应该是 14\.0/)
  assert.doesNotMatch(stdout, /四样都编好了/)
})

test('放到别处：仓库里现成的一样不动', async (t) => {
  const s = sources(t), out = join(s.top, 'out')
  const { code, stderr } = await s.run('scripts/build-all.sh', ['--out', out])
  assert.equal(code, 0, stderr)
  for (const file of ['Hammock', 'hammock-driver', 'hammock-shell', 'hammock-audio']) assert.ok(existsSync(join(out, file)), file)
  for (const path of ['app/.build', 'shell/.build', 'audio/.build', 'driver/bin']) assert.ok(!existsSync(s.path(path)), path)
})

test('CI 里有告警就算没编过：四样都带着；平时不带', async (t) => {
  const s = sources(t)
  const strict = async (env) => { const { called } = await s.run('scripts/build-all.sh', [], env); return Object.entries(s.built(called)).filter(([, args]) => args.includes('-warnings-as-errors')).map(([product]) => product).sort() }
  assert.deepEqual(await strict({}), [])
  assert.deepEqual(await strict({ HAMMOCK_WARNINGS_AS_ERRORS: '1' }), ['Hammock', 'hammock-audio', 'hammock-driver', 'hammock-shell'])
})

test('给驱动签名：标识、证书、签名要求缺一样，重编以后系统就认不出它；两份驱动一个签法', async (t) => {
  const s = sources(t), { keychain } = s.certificate()
  for (const [script, dir] of [['scripts/build-driver.sh', 'driver/bin'], ['scripts/build-screen-driver.sh', 'driver/bin/test-pattern']]) {
    const { code, stderr, called } = await s.run(script)
    assert.equal(code, 0, stderr)
    assert.deepEqual(called('security'), [['unlock-keychain', '-p', FAKE_PASS, keychain]])
    const calls = called('codesign'), at = calls.findIndex((args) => args.includes('--sign')), signed = calls[at]
    const after = (flag) => signed[signed.indexOf(flag) + 1]
    assert.equal(signed.at(-1), s.path(`${dir}/Hammock Driver.app`))
    assert.equal(after('--sign'), FAKE_CERT)
    assert.equal(after('--keychain'), keychain)
    assert.equal(after('--requirements'), `=designated => identifier "io.github.wyzz973.hammock.driver" and certificate leaf = H"${FAKE_CERT}"`)
    assert.ok(!signed.includes('--options'), '进了应用包才带强化运行时')
    assert.ok(calls[at + 1].includes('--verify'))
  }
})

test('驱动没有变就不重签：每签一次系统就当成另一份，会再问一次能不能看屏幕', async (t) => {
  const s = sources(t)
  s.certificate()
  const signs = ({ called }) => called('codesign').filter((args) => args.includes('--sign')).map((args) => [args[args.indexOf('--identifier') + 1], args[args.indexOf('--sign') + 1]])
  const first = await s.run('scripts/build-driver.sh')
  assert.equal(first.code, 0, first.stderr)
  assert.deepEqual(signs(first), [['io.github.wyzz973.hammock.driver', FAKE_CERT]])
  const again = await s.run('scripts/build-driver.sh')
  assert.deepEqual([again.code, signs(again)], [0, []])
  assert.match(again.stdout, /没有变/)
  appendFileSync(join(s.ready, 'hammock-driver'), 'changed')
  assert.equal(signs(await s.run('scripts/build-driver.sh')).length, 1)
  s.file('packaging/product.json', JSON.stringify({ ...readProduct(), version: '9.9.9' }))
  assert.equal(signs(await s.run('scripts/build-driver.sh')).length, 1, '名片里的版本变了也算变')
})
