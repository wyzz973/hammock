import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bench } from './lib/testing.mjs'

/** scripts/fetch-node.sh 取锁定的那一版 Node。这是一个假的官网：curl 把事先打好的压缩包放到该放的地方。 */
function fakeNodejsOrg(t) {
  const b = bench(t), top = 'node-v1.2.3-darwin-arm64', dir = join(b.top, top)
  mkdirSync(join(dir, 'bin'), { recursive: true })
  for (const [file, body] of [['bin/node', '#!/bin/sh\necho fake\n'], ['LICENSE', 'license\n'], ['CHANGELOG.md', 'long\n']]) writeFileSync(join(dir, file), body, { mode: 0o755 })
  const archive = join(b.top, 'served.tar.xz')
  execFileSync('/usr/bin/tar', ['-cJf', archive, '-C', b.top, top])
  const lock = (sha256) => writeFileSync(b.path('packaging/node.lock'), `# 注释\nversion=1.2.3\nfile=${top}.tar.xz\nsha256=${sha256}\n`)
  lock(createHash('sha256').update(readFileSync(archive)).digest('hex'))
  b.stub('curl', `while (( $# )); do if [[ "$1" == --output ]]; then cp "${archive}" "$2"; fi; shift; done`)
  b.stub('codesign')
  return { ...b, lock, url: `https://nodejs.org/dist/v1.2.3/${top}.tar.xz`, dest: b.path('app/.build/node/1.2.3') }
}

test('取 Node：只连 nodejs.org，核对校验值和官网的签名，只留程序和许可；取过了不再取', async (t) => {
  const b = fakeNodejsOrg(t)
  const first = await b.run('scripts/fetch-node.sh')
  assert.equal(first.code, 0, first.stderr)
  assert.equal(first.stdout.trim(), b.dest)
  const [args] = first.called('curl')
  assert.equal(args.at(-1), b.url)
  assert.ok(args.includes('--fail') && args.includes('=https'))
  const [checked] = first.called('codesign')
  assert.ok(checked.includes('--verify') && checked.some((arg) => arg.includes('HX7739G8FX')))
  assert.deepEqual(readdirSync(b.dest).sort(), ['LICENSE', 'bin'])
  assert.deepEqual(readdirSync(join(b.dest, '..')), ['1.2.3'], '临时目录不留下')
  assert.deepEqual((await b.run('scripts/fetch-node.sh')).calls, [])
  assert.equal((await b.run('scripts/fetch-node.sh', ['--path'])).stdout.trim(), b.dest)
})

test('校验值或者签名对不上，一样都不留；--path 只问不取', async (t) => {
  const b = fakeNodejsOrg(t)
  const asked = await b.run('scripts/fetch-node.sh', ['--path'])
  assert.deepEqual([asked.code, asked.calls], [1, []])

  b.stub('codesign', 'exit 1')
  const unsigned = await b.run('scripts/fetch-node.sh')
  assert.equal(unsigned.code, 1)
  assert.match(unsigned.stderr, /不是 Node\.js 基金会签的/)

  b.lock('0'.repeat(64))
  const wrong = await b.run('scripts/fetch-node.sh')
  assert.equal(wrong.code, 1)
  assert.match(wrong.stderr, /校验值对不上/)
  assert.deepEqual(wrong.called('codesign'), [], '校验没过就不该解开它')
  assert.ok(!existsSync(b.dest))
  assert.deepEqual(readdirSync(join(b.dest, '..')), [])
})
