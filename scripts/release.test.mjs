import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { latest } from './lib/latest.mjs'
import { readProduct } from './lib/repo.mjs'
import { ROOT, bench } from './lib/testing.mjs'

const HOME_PAGE = 'https://github.com/example/hammock'

test('latest.json：应用查新版本要的都在；地址按 GitHub Releases 的规矩拼；没写仓库就是 null', (t) => {
  const b = bench(t), dmg = b.file('Hammock-9.9.9.dmg', 'image')
  const product = { ...readProduct(), version: '9.9.9', build: 12, repository: HOME_PAGE }
  assert.deepEqual(latest(dmg, { commit: 'abc', notes: '\n修了两个毛病\n', product }), {
    name: 'Hammock', version: '9.9.9', build: 12, minimumSystem: product.minimumSystem, architecture: 'arm64',
    page: `${HOME_PAGE}/releases/tag/v9.9.9`, download: `${HOME_PAGE}/releases/download/v9.9.9/Hammock-9.9.9.dmg`,
    sha256: createHash('sha256').update('image').digest('hex'), size: 5, commit: 'abc', notes: '修了两个毛病',
  })
  const unknown = latest(dmg, { commit: 'abc', product: { ...product, repository: '' } })
  assert.deepEqual([unknown.page, unknown.download], [null, null])
})

/** 一个小仓库：编译、打包、做映像、跑测试这几步都换成假的，只看 release.sh 自己把它们怎么串起来。 */
function repository(t, { committed = true } = {}) {
  const b = bench(t)
  const git = (...args) => execFileSync('git', ['-C', b.root, '-c', 'user.name=nobody', '-c', 'user.email=nobody@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const product = JSON.parse(readFileSync(b.path('packaging/product.json'), 'utf8'))
  b.file('packaging/product.json', JSON.stringify({ ...product, repository: HOME_PAGE }))
  b.file('.gitignore', 'dist/\napp/.build/\n')
  const say = 'echo "$(basename "$0") $* 在 $(cd "$(dirname "$0")/.." && pwd)" >> "$HOME/steps"\n'
  b.file('scripts/test.sh', say, { exec: true })
  b.file('scripts/build-all.sh', `${say}mkdir -p "$2/build/app/out/Products/Release/Hammock.dSYM"\n`, { exec: true })
  b.file('scripts/build-app.sh', say, { exec: true })
  b.file('scripts/build-dmg.sh', `${say}echo image > "$2/Hammock-${product.version}.dmg"\n`, { exec: true })
  for (const tool of ['gh', 'curl', 'security', 'codesign']) b.stub(tool)
  git('init', '-q')
  git('add', '-A')
  if (committed) git('commit', '-q', '-m', 'x')
  /** 发版前要有的两样：取来的 Node、签名用的证书。 */
  const prepare = () => {
    b.file(`app/.build/node/${readFileSync(b.path('packaging/node.lock'), 'utf8').match(/^version=(.*)$/m)[1]}/bin/node`, `#!/bin/bash\nexec "${process.execPath}" "$@"\n`, { exec: true })
    b.certificate({ pass: false })
  }
  const steps = () => (existsSync(join(b.home, 'steps')) ? readFileSync(join(b.home, 'steps'), 'utf8').trim().split('\n') : [])
  return { ...b, git, prepare, steps, version: product.version, out: b.path(`dist/release/${product.version}`) }
}

test('正式的一份：从提交过的代码打，先跑测试；停在产物做好了，不上传、不打标签、不推送', async (t) => {
  const r = repository(t)
  r.prepare()
  const { code, stdout, stderr, calls } = await r.run('scripts/release.sh')
  assert.equal(code, 0, stderr)
  const [repo, ...rest] = r.steps()
  assert.equal(repo, `test.sh repo 在 ${r.root}`, '取出来的那一份不是 git 仓库，查仓库的那一组只能在这里跑')
  assert.deepEqual(rest.map((line) => line.split(' ')[0]), ['test.sh', 'build-all.sh', 'build-app.sh', 'build-dmg.sh'])
  assert.ok(rest.every((line) => !line.endsWith(`在 ${r.root}`)), '别的都在取出来的那一份里做，不在工作区里')
  const dmg = `Hammock-${r.version}.dmg`
  assert.deepEqual(readdirSync(r.out).sort(), [dmg, 'SHA256SUMS', 'dSYM', 'latest.json'].sort())
  const json = JSON.parse(readFileSync(join(r.out, 'latest.json'), 'utf8'))
  assert.deepEqual([json.version, json.commit, json.download], [r.version, r.git('rev-parse', 'HEAD'), `${HOME_PAGE}/releases/download/v${r.version}/${dmg}`])
  assert.equal(execFileSync('/usr/bin/shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: r.out, encoding: 'utf8' }), `${dmg}: OK\nlatest.json: OK\n`)
  assert.deepEqual(readdirSync(join(r.out, 'dSYM')), ['Hammock.dSYM'])
  assert.deepEqual(calls.filter(([name]) => ['gh', 'curl'].includes(name)), [])
  assert.equal(r.git('tag', '-l'), '')
  assert.match(stdout, /没有上传，也没有打标签/)
  assert.match(stdout, /说明照 packaging\/release-notes\.md 写.*“完成”.*别点“移到废纸篓”.*“仍要打开”/)

  const again = await r.run('scripts/release.sh')
  assert.equal(again.code, 1)
  assert.match(again.stderr, /已经在了/)
})

// 安装映像的窗口一关，那三步就看不见了。人是从发布页下载的，也可能先看到 README
test('第一次打开怎么过，README 开头和发布说明的底稿都写着；也都说了更新要先退出', () => {
  for (const file of ['README.md', 'packaging/release-notes.md']) {
    const text = readFileSync(join(ROOT, file), 'utf8')
    for (const words of ['点“完成”', '别点“移到废纸篓”', '“系统设置 › 隐私与安全性”', '最下面', '点“仍要打开”', '选“退出 Hammock”']) assert.ok(text.includes(words), `${file} 里没有：${words}`)
  }
})

test('条件不齐：缺的一次说完，一步都不开始', async (t) => {
  const r = repository(t)
  r.file('packaging/product.json', JSON.stringify({ ...JSON.parse(readFileSync(r.path('packaging/product.json'), 'utf8')), repository: '' }))
  const { code, stderr } = await r.run('scripts/release.sh')
  assert.equal(code, 1)
  for (const want of [/工作区要干净/, /scripts\/fetch-node\.sh/, /scripts\/setup-signing\.sh/, /repository/]) assert.match(stderr, want)
  assert.deepEqual(r.steps(), [])
})

test('同一个版本不发两次', async (t) => {
  const r = repository(t)
  r.prepare()
  r.git('tag', `v${r.version}`)
  const { code, stderr } = await r.run('scripts/release.sh')
  assert.equal(code, 1)
  assert.match(stderr, /已经发过了/)
})

test('试打的一份：用工作区现在的样子，不要证书和锁定的 Node，名字里看得出是试打的', async (t) => {
  const r = repository(t)
  r.file('新加的.txt', '还没提交')
  writeFileSync(r.path('scripts/test.sh'), 'exit 1\n')
  const { code, stdout, stderr } = await r.run('scripts/release.sh', ['--trial', '--out', join(r.top, 'out')])
  assert.equal(code, 0, stderr)
  assert.deepEqual(r.steps().map((line) => line.split(' ')[0]), ['build-all.sh', 'build-app.sh', 'build-dmg.sh'])
  assert.match(r.steps()[1], /--trial/)
  assert.ok(existsSync(join(r.top, 'out', `Hammock-${r.version}-trial.dmg`)))
  assert.match(stdout, /不要给别人/)
})
