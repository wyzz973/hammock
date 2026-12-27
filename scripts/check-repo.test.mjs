import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { checkRepo, localLinks, looksFake, oldNames, scanSource } from './check-repo.mjs'

// 拼出来的，免得这个文件自己被报出来
const REAL_LOOKING = 'sk-' + 'Q7wLx92mVb4Tz8RkP3nYc6Jd'
const kinds = (text) => scanSource(text, {}).map((f) => `${f.line}:${f.kind}`)

test('一眼看得出是假的密钥放过去，像真的就报，而且不把内容带出来', () => {
  for (const fake of ['sk-fake-for-tests-0001', 'sk-test-abcdefabcdef', 'sk-from-the-config-file', 'AKIAEXAMPLEEXAMPLE12', 'apiKey: "live-key-in-this-test-1"']) assert.ok(looksFake(fake), fake)
  for (const real of [REAL_LOOKING, 'sk-' + '3f9ac1d27be84560a1b2c3d4e5f60718', 'AIza' + 'SyD3k9XqLmN0pRsTuVwXyZ12345abcdE'.slice(0, 31).replace('12345', '59137')]) assert.ok(!looksFake(real), '像真的')
  assert.deepEqual(kinds(`const a = 'sk-fake-for-tests-0001'\nconst b = '${REAL_LOOKING}'`), ['2:像密钥（sk-…）'])
  assert.ok(!JSON.stringify(scanSource(REAL_LOOKING, {})).includes(REAL_LOOKING.slice(3, 9)))
})

test('不管是谁的家目录都报；举例用的名字不算', () => {
  const path = (name) => '/Users/' + `${name}/Desktop`
  assert.deepEqual(kinds(`a = "${path('someone')}"\nb = "${path('li' + 'si')}"`), ['2:某个人的家目录'])
  assert.deepEqual(scanSource(`x ${path('li' + 'si')}`, { home: '/Users/' + 'lisi' }).map((f) => f.kind), ['用户目录的路径'], '同一处只报一次')
})

test('Markdown 里的链接：只看指到仓库里的，代码块和行内代码不算', () => {
  assert.deepEqual(localLinks('看 [一](a.md#x) 和 [二](https://example.com) [三](#here)\n```\n[四](no.md)\n```\n`[五](no.md)` ![图](<b%20c.png>)\n<img src="d.png">\n[邮件](mailto:a@example.com)'),
    [{ line: 1, target: 'a.md' }, { line: 5, target: 'b c.png' }, { line: 6, target: 'd.png' }])
})

test('改名以前的旧名字：只许留在写明理由的那几处，别的地方一露头就报；别人的项目不算', () => {
  const text = "import 'x' // 改编自 MiniSkydive 的 SkydiveMetalInk.swift\nprocess.env.SKYDIVE_PORT\n~/.config/skydive/\nai.skydive.app\n和 OpenAI Skydive 比\n比 Skydive 快\ndist/Skydive.app\ndsh-native/bin\n"
  assert.deepEqual(oldNames('host/new.mjs', text), [2, 3, 4, 6, 7, 8])
  assert.deepEqual(oldNames('README.md', text), [2, 3, 4, 7, 8], '拿来作比的可以，别的不行')
  assert.deepEqual(oldNames('host/core/product.mjs', text), [2, 3, 6, 7, 8])
  assert.deepEqual(oldNames('docs/articles/openai-skydive-teardown/a.md', text), [])
  assert.deepEqual(oldNames('shell/LICENSE.miniskydive', ''), [])
  assert.deepEqual(oldNames('scripts/try-skydive.sh', '#!/bin/sh\n'), [0], '文件叫旧名字也算')
  assert.deepEqual(oldNames('host/models/vendors.json', '"SKYDIVE_PROXY_KEY_A", "SKYDIVE_PROXY_BASE_URL"\n"SKYDIVE_CONFIG_DIR"'), [2])
})

test('整个仓库看一遍：没跟踪的也看，忽略了的不看；没推的提交要用 noreply 邮箱', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hammock-repo-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (path, body) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), body) }
  const git = (email, ...args) => execFileSync('git', ['-C', root, '-c', 'user.name=nobody', '-c', `user.email=${email}`, '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
  put('.gitignore', 'local/\n')
  put('README.md', '看 [文档](docs/a.md) 和 [没了的](docs/gone.md)\n')
  put('docs/a.md', '回 [上面](../README.md)\n')
  git('1+nobody@users.noreply.github.com', 'init', '-q')
  git('1+nobody@users.noreply.github.com', 'add', '-A')
  git('1+nobody@users.noreply.github.com', 'commit', '-qm', 'x')
  git('x@example.com', 'update-ref', 'refs/remotes/origin/main', 'HEAD')

  put('big.bin', Buffer.alloc(500_001))
  put('docs/allowed.bin', Buffer.alloc(500_001))
  put('key.mjs', `export const key = '${REAL_LOOKING}'\n`)
  put('old/skydive.sh', '#!/bin/sh\necho "$SKYDIVE_PORT"\n')
  put('photo.bin', Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(REAL_LOOKING)]))
  put('local/key.mjs', `export const key = '${REAL_LOOKING}'\n`)
  put('exam/secret.mjs', `export const key = '${REAL_LOOKING}'\n`)
  git('private@example.com', 'commit', '-qm', 'y', '--allow-empty')

  const { problems } = await checkRepo(root, { skip: ['exam'], large: ['docs/allowed.bin'], who: {} })
  assert.deepEqual(problems.map((line) => line.replace(/提交 \w+/, '提交')), [
    'README.md:1：链接指到的 docs/gone.md 不存在', 'big.bin：500 KB。超过 500 KB 的先压小；非这么大不可，就写进 scripts/check-repo.mjs 的 LARGE', 'key.mjs:1：像密钥（sk-…）',
    'old/skydive.sh：改名以前的旧名字', 'old/skydive.sh:2：改名以前的旧名字', 'photo.bin：像密钥（sk-…）',
    '提交：用的不是 GitHub 的 noreply 邮箱，推上去就公开了',
  ])
  assert.ok(!problems.join().includes('private@'))
})
