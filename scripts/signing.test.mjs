import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { brand, readPlist } from './lib/info-plist.mjs'
import { FAKE_CERT, FAKE_PASS, ROOT, bench } from './lib/testing.mjs'

const requirement = (id) => `=designated => identifier "${id}" and certificate leaf = H"${FAKE_CERT}"`
/** codesign 那一串参数里，某个参数后面跟着的值。 */
const after = (args, flag) => args[args.indexOf(flag) + 1]

test('包好的驱动：名片照 product.json 填好了，图标在，程序能执行', async (t) => {
  const b = bench(t, { copy: ['docs/ux/setup/icon.png'] })
  const helper = b.file('built/hammock-driver', 'not a real program', { exec: true })
  const app = join(b.top, 'Hammock Driver.app')
  const { code, stderr } = await b.run('scripts/stage-driver.sh', [], { HAMMOCK_NATIVE_BIN: helper, HAMMOCK_APP_DIR: app })
  assert.equal(code, 0, stderr)
  assert.deepEqual(readPlist(join(app, 'Contents/Info.plist')), brand('driver', readPlist(join(ROOT, 'packaging/driver/Info.plist'))))
  assert.equal(readFileSync(join(app, 'Contents/MacOS/hammock-driver'), 'utf8'), 'not a real program')
  assert.ok(statSync(join(app, 'Contents/MacOS/hammock-driver')).mode & 0o100)
  assert.ok(existsSync(join(app, 'Contents/Resources/AppIcon.icns')))
})

test('没有证书时，编屏幕流那份驱动的脚本要说清楚，不许悄悄换成临时签名', async (t) => {
  const b = bench(t)
  b.stub('security')
  b.stub('codesign')
  const { code, stderr, calls } = await b.run('scripts/build-screen-driver.sh')
  assert.equal(code, 1)
  assert.match(stderr, /scripts\/setup-signing\.sh/)
  assert.deepEqual(calls, [])
})

const AUDIO = ['audio/Support', 'audio/Package.swift']
/** 编音频进程要用到的几样：假的 swift 只管让产物在那儿，假的 launchctl 和 codesign 回真的会回的那几行。 */
function audio(b) {
  b.file('audio/.build/release/hammock-audio', '#!/bin/bash\n[[ "$1" == --identity-check ]] && echo "{}"\n', { exec: true })
  b.stub('swift', `[[ " $* " == *" --show-bin-path "* ]] && echo "${b.path('audio/.build/release')}"; exit 0`)
  b.stub('launchctl', 'printf \'"CFBundleIdentifier" = "io.github.wyzz973.hammock.audio";\\n"NSMicrophoneUsageDescription" = "x";\\n\'')
  b.stub('codesign', `case " $* " in
  *" -dvvv "*) echo "Identifier=io.github.wyzz973.hammock.audio" >&2; echo "Info.plist entries=10" >&2 ;;
  *" --entitlements - "*) echo "com.apple.security.device.audio-input" ;;
esac`)
  b.stub('security')
}
const signedWith = (called) => called('codesign').filter((args) => args.includes('--sign'))

test('编音频进程：临时签名，带强化运行时和录音那一项', async (t) => {
  const b = bench(t, { copy: AUDIO })
  audio(b)
  const { code, stdout, stderr, called } = await b.run('scripts/build-audio.sh')
  assert.equal(code, 0, stderr)
  assert.equal(stdout.trim().split('\n').at(-1), b.path('audio/.build/release/hammock-audio'))
  const [signed, ...more] = signedWith(called)
  assert.deepEqual(more, [])
  assert.equal(after(signed, '--sign'), '-')
  assert.equal(after(signed, '--identifier'), 'io.github.wyzz973.hammock.audio')
  assert.equal(after(signed, '--options'), 'runtime')
  assert.ok(signed.includes('--entitlements'))
  assert.equal(signed.at(-1), b.path('audio/.build/release/hammock-audio'))
})

test('装音频进程：有证书就用证书签，没有就保留临时签名', async (t) => {
  for (const withCertificate of [true, false]) {
    const b = bench(t, { copy: AUDIO })
    audio(b)
    if (withCertificate) b.certificate()
    const { code, stdout, stderr, called } = await b.run('scripts/install-audio.sh')
    assert.equal(code, 0, stderr)
    const dest = join(b.home, 'Library/Application Support/Hammock/hammock-audio')
    assert.ok(existsSync(dest))
    const signed = signedWith(called).at(-1)
    assert.ok(signed.at(-1).startsWith(`${dest}.new.`), '签的是临时文件，正在跑的旧版本不会被原地改写')
    assert.equal(after(signed, '--identifier'), 'io.github.wyzz973.hammock.audio')
    assert.equal(after(signed, '--options'), 'runtime')
    assert.ok(signed.includes('--entitlements'))
    assert.equal(after(signed, '--sign'), withCertificate ? FAKE_CERT : '-')
    if (withCertificate) assert.equal(after(signed, '--requirements'), requirement('io.github.wyzz973.hammock.audio'))
    assert.match(stdout, withCertificate ? /固定的证书/ : /临时签名/)
  }
})

test('音频进程不许装进受保护的文件夹', async (t) => {
  const b = bench(t, { copy: AUDIO })
  audio(b)
  const { code, stderr, calls } = await b.run('scripts/install-audio.sh', [], { HAMMOCK_AUDIO_DEST: join(b.home, 'Desktop/hammock-audio') })
  assert.equal(code, 2)
  assert.match(stderr, /受保护的文件夹/)
  assert.deepEqual(calls, [])
})

// ───────── 签名的三档 ─────────

test('签名分三档，只有一处：每一档给 codesign 的参数', async (t) => {
  const b = bench(t)
  b.stub('codesign')
  b.stub('security')
  b.file('scripts/sign-one.sh', 'set -euo pipefail\nsource "$(dirname "$0")/lib/common.sh"\nsource "$ROOT/scripts/lib/signing.sh"\nsigning_setup\nsign_code test.id /tmp/x --options runtime\n')
  const sign = async (env) => { const r = await b.run('scripts/sign-one.sh', [], env); assert.equal(r.code, 0, r.stderr); return r }

  assert.deepEqual((await sign()).calls, [['codesign', '--force', '--sign', '-', '--identifier', 'test.id', '--options', 'runtime', '/tmp/x']])
  assert.deepEqual((await sign({ HAMMOCK_SIGN_IDENTITY: 'Developer ID Application: Nobody (AAAAAAAAAA)' })).calls, [
    ['codesign', '--force', '--timestamp', '--sign', 'Developer ID Application: Nobody (AAAAAAAAAA)', '--identifier', 'test.id', '--options', 'runtime', '/tmp/x'],
  ])
  const { keychain } = b.certificate()
  assert.deepEqual((await sign()).calls, [
    ['security', 'unlock-keychain', '-p', FAKE_PASS, keychain],
    ['codesign', '--force', '--keychain', keychain, '--sign', FAKE_CERT, '--identifier', 'test.id', '--requirements', requirement('test.id'), '--options', 'runtime', '/tmp/x'],
  ])
  // 指定了临时签，有证书也不碰钥匙串
  assert.deepEqual((await sign({ HAMMOCK_SIGN_TIER: 'adhoc' })).called('security'), [])
  // 口令没有存在旁边，让 security 自己问
  unlinkSync(join(b.home, '.hammock-keys/keychain.pass'))
  assert.deepEqual((await sign()).called('security'), [['unlock-keychain', keychain]])
})

test('建证书：口令由人来定，不出现在命令行里，也不留在硬盘上；已经有了就什么都不做，也不许悄悄盖掉', async (t) => {
  const b = bench(t)
  b.stub('security', 'if [[ "$1" == create-keychain ]]; then touch "${@: -1}"; fi')
  const { code, stderr, stdout, calls } = await b.run('scripts/setup-signing.sh')
  assert.equal(code, 0, stderr)
  const keys = join(b.home, '.hammock-keys'), keychain = join(keys, 'hammock.keychain-db')
  assert.deepEqual(calls.map((call) => call[1]), ['create-keychain', 'set-keychain-settings', 'import', 'set-key-partition-list'])
  assert.deepEqual(calls[0], ['security', 'create-keychain', keychain])
  assert.deepEqual(calls[3], ['security', 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', keychain])
  assert.match(readFileSync(join(keys, 'signing.env'), 'utf8'), new RegExp(`^KEYCHAIN_PATH="${keychain}"\nCERT_SHA1="[0-9A-F]{40}"\nCERT_CN="Hammock"\n$`))
  assert.equal(statSync(join(keys, 'signing.env')).mode & 0o777, 0o600)
  assert.ok(!existsSync(join(keys, 'keychain.pass')))
  assert.match(stdout, /备份/)
  const again = await b.run('scripts/setup-signing.sh')
  assert.deepEqual([again.code, again.calls], [0, []])
  unlinkSync(join(keys, 'signing.env'))
  const broken = await b.run('scripts/setup-signing.sh')
  assert.deepEqual([broken.code, broken.calls], [1, []])
})

// ───────── 每个脚本都要守的 ─────────

const scripts = execFileSync('/usr/bin/find', ['scripts', '-name', '*.sh'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n')

test('脚本都过得了语法检查，都能直接执行', () => {
  assert.ok(scripts.length > 8)
  for (const path of scripts) {
    execFileSync('/bin/bash', ['-n', path], { cwd: ROOT })
    if (!path.startsWith('scripts/lib/')) assert.ok(statSync(join(ROOT, path)).mode & 0o100, `${path} 没有执行权限`)
  }
})

// 系统自带的 bash 3.2 会把紧跟着的中文当成变量名的一部分，报“没有这个变量”就退出，本来要说的话一句都出不来
test('变量后面紧跟着中文时要写成 ${名字}；脚本里没有谁的家目录', () => {
  for (const path of scripts) {
    readFileSync(join(ROOT, path), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*#/.test(line)) return
      assert.doesNotMatch(line, /(?<!\\)\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7f]/, `${path}:${i + 1}`)
      assert.doesNotMatch(line, /\/Users\//, `${path}:${i + 1}`)
    })
  }
})
