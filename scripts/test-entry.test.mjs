import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bench } from './lib/testing.mjs'

/** scripts/test.sh 自己：node、swift、python3 都是假的，只看它叫了谁、给了什么环境。开头问 Node 是哪一版的那一次不算。 */
function entry(t) {
  const b = bench(t)
  const node = (body, version = '24.5.0') => b.stub('node', `[[ "$1" != -p ]] || { echo ${version}; exit; }\n${body}`)
  node(`env | grep -E '^(HAMMOCK_|SKYDIVE_|[A-Z]+_API_KEY)' > "$home/env"; echo 'ℹ tests 3'; echo 'ℹ pass 2'; echo 'ℹ fail 0'; echo 'ℹ skipped 1'`)
  b.stub('swift', 'echo "✔ Test run with 7 tests in 2 suites passed after 0.1 seconds."')
  b.stub('python3')
  for (const [path, body] of [
    ['bench/ear/ear.test.mjs', ''], ['bench/test/run.test.mjs', ''], ['bench/test/nine-app.test.mjs', "import '../e2e/apps/nine/cases.mjs'\n"], ['bench/test/heard.test.mjs', "import '../e2e/speech-exam/x.json'\n"],
    ['bench/screen/test/desk.test.mjs', ''], ['bench/screen/test/cases.test.mjs', "import '../exam.mjs'\n"], ['bench/e2e/some.test.mjs', ''],
    ['app/tools/bundle.test.mjs', ''], ['driver/tools/check.test.mjs', ''], ['scripts/lib/deep.test.mjs', ''], ['app/host/entry.test.mjs', ''], ['host/models/test/deep.test.mjs', ''], ['host/models/test/helpers.mjs', ''],
    ['app/Tests/CoreTests/a.swift', ''], ['app/Tests/UITests/a.swift', ''], ['shell/Tests/ShellTests/a.swift', ''], ['audio/Tests/AudioTests/a.swift', ''],
  ]) b.file(path, body)
  const run = async (...args) => { const done = await b.run(...args); return { ...done, calls: done.calls.filter(([, first]) => first !== '-p') } }
  return { ...b, node, run }
}

test('只跑点到的几组；引用到考题的、考题目录里的都不碰', async (t) => {
  const b = entry(t)
  const { code, stdout, stderr, calls } = await b.run('scripts/test.sh', ['bench', 'shell-core'])
  assert.equal(code, 0, stderr)
  assert.deepEqual(calls, [['node', '--test', 'bench/ear/ear.test.mjs', 'bench/test/run.test.mjs'], ['swift', 'test', '--package-path', 'shell', '--filter', 'ShellCoreTests']])
  assert.match(stdout, /过 +bench .*3 条，过 2，没过 0，跳过 1/)
  assert.match(stdout, /过 +shell-core .* 7 条/)
})

test('不带参数全跑；没有浏览器就说一声跳过，不当作没过', async (t) => {
  const b = entry(t)
  b.node(`[[ "$*" != *findBrowser* ]] || exit 1; echo 'ℹ tests 1'; echo 'ℹ pass 1'; echo 'ℹ fail 0'; echo 'ℹ skipped 0'`)
  execFileSync('git', ['init', '-q', b.root])
  const { code, stdout, stderr, called } = await b.run('scripts/test.sh')
  assert.equal(code, 0, stderr)
  assert.match(stdout, /跳过：没有 chrome-headless-shell/)
  assert.deepEqual(called('swift').map((args) => [args[2], args[4]]), [['app', '^CoreTests\\.'], ['app', '^UITests\\.'], ['shell', '^ShellTests\\.'], ['audio', '^AudioTests\\.']], '一个包里的几份分开跑')
  assert.match(stdout, /过 +app .* 14 条/, '几份的数加起来')
  assert.deepEqual(called('python3'), [['driver/tests/test_swift.py']])
  assert.ok(called('node').some((args) => args[0] === 'scripts/check-repo.mjs'))
  assert.ok(!called('node').flat().some((arg) => /screen\/test\//.test(arg)))
})

test('取出来的一份代码不是 git 仓库：查仓库的那一组跳过，不当作没过（发版时别的组都在这样的一份里跑）', async (t) => {
  const b = entry(t)
  const { code, stdout, calls } = await b.run('scripts/test.sh', ['repo', 'tools'])
  assert.equal(code, 0)
  assert.match(stdout, /过 +repo .*跳过：这里不是 git 仓库/)
  assert.deepEqual(calls, [['node', '--test', 'app/tools/bundle.test.mjs', 'driver/tools/check.test.mjs', 'scripts/lib/deep.test.mjs']])
})

test('测试文件一个个列给 Node：给目录，Node 24 不认；一个都没找到算没过，不能让它自己去把整个仓库的（连考题那边的）都找出来跑', async (t) => {
  const b = entry(t)
  const { code, calls } = await b.run('scripts/test.sh', ['host'])
  assert.deepEqual([code, calls], [0, [['node', '--test', 'app/host/entry.test.mjs', 'host/models/test/deep.test.mjs']]])
  for (const path of ['app/host/entry.test.mjs', 'host/models/test/deep.test.mjs']) rmSync(b.path(path))
  const none = await b.run('scripts/test.sh', ['host'])
  assert.deepEqual([none.code, none.calls], [1, []])
  assert.match(none.stdout, /没过 +host/)
})

test('Node 太旧：当场说清楚要哪一版，一组都不跑；从仓库里起一套也一样，不等主机报一句看不懂的错', async (t) => {
  const b = entry(t)
  b.node('', '23.10.0')
  for (const script of ['scripts/test.sh', 'scripts/try-hammock.sh']) {
    const { code, stderr, calls } = await b.run(script)
    assert.deepEqual([code, calls], [1, []], script)
    assert.match(stderr, /太旧（23\.10\.0）.*要 24\.5 以上/, script)
  }
  assert.deepEqual(readdirSync(b.home), [])
})

test('你自己的密钥和开关进不去：测试读不到密钥，也不会被打开去动真的桌面；它写的记录也不落在你的目录和仓库里', async (t) => {
  const b = entry(t)
  await b.run('scripts/test.sh', ['host'], { MOSS_API_KEY: 'fake-key-for-tests', SKYDIVE_PROXY_KEY_A: 'fake-key-for-tests', HAMMOCK_DESKTOP_TEST: '1', HAMMOCK_PORT: '1', HAMMOCK_CONFIG_DIR: '/somewhere', HAMMOCK_HEADLESS_BROWSER: '/browser', HAMMOCK_TEST_SLACK: '4' })
  const env = Object.fromEntries(readFileSync(join(b.top, 'env'), 'utf8').trim().split('\n').map((line) => line.split('=')))
  const { HAMMOCK_HEADLESS_BROWSER: browser, HAMMOCK_TEST_SLACK: slack, ...places } = env
  assert.deepEqual([browser, slack], ['/browser', '4'], '只有这两样照样带进去')
  assert.deepEqual(Object.keys(places).sort(), ['HAMMOCK_CONFIG_DIR', 'HAMMOCK_SECRETS_FILE', 'HAMMOCK_TRACE_DIR'])
  for (const path of Object.values(places)) assert.ok(path !== '/somewhere' && !path.startsWith(b.top) && !existsSync(path), path)
})

test('有一组没过：后面的照样跑完，最后报出来，以 1 退出；写错组名什么都不跑', async (t) => {
  const b = entry(t)
  b.stub('swift', '[[ "$5" != *CoreTests* ]]')
  const { code, stdout, called } = await b.run('scripts/test.sh', ['app', 'audio', 'tools'])
  assert.equal(code, 1)
  assert.equal(called('swift').length, 3, '同一个包里的另一份也照样跑')
  assert.match(stdout, /没过 +app/)
  assert.match(stdout, /没过的：app\n/)
  const typo = await b.run('scripts/test.sh', ['host', 'hosts'])
  assert.equal(typo.code, 1)
  assert.match(typo.stderr, /没有这一组：hosts/)
  assert.deepEqual(typo.calls, [])
})
