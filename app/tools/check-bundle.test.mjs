import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { readProduct } from '../../scripts/lib/repo.mjs'
import { badName, checkContents, checkImports, checkInfo, checkLicenses, checkNode, checkSignatures, expectedSignatures, parseSignature, scanText, unknownVariables } from './check-bundle.mjs'

const who = { home: '/Users/zhang3', user: 'zhang3' }
const kinds = (text) => scanText(text, who).map((f) => `${f.line}:${f.kind}`)

async function tree(t, files) {
  const root = await mkdtemp(join(tmpdir(), 'hammock-check-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [name, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), body)
  }
  return root
}

// 假密钥拼出来，免得这个文件自己被别的扫描当成泄漏
const fake = 'abcdEFGH1234' + 'ijklMNOP5678' + 'qrst'

test('认得出密钥，而且从不把密钥本身写进结果', () => {
  const samples = {
    openai: `const k = 'sk-${fake}'`,
    google: `AIza${fake}${fake.slice(0, 9)}`,
    google2: 'AQ' + `.Ab8${fake}`,
    github: `ghp_${fake}${fake.slice(0, 12)}`,
    aws: 'AKIA' + 'ABCDEFGH12345678',
    pem: '-----BEGIN ' + 'PRIVATE KEY-----',
    jwt: 'eyJ' + 'hbGciOiJIUzI1NiJ9.eyJ' + `zdWIiOiIxMjM0In0.${fake}`,
    bearer: `Authorization: Bearer ${fake}`,
    assigned: `HAMMOCK_PROXY_KEY_A=${fake}`,
    json: `{"apiKey": "${fake}"}`,
  }
  for (const [name, text] of Object.entries(samples)) {
    const found = scanText(`第一行\n${text}\n`, who)
    assert.equal(found.length, 1, name)
    assert.equal(found[0].line, 2, name)
    assert.ok(!JSON.stringify(found).includes(fake.slice(0, 8)), name)
  }
})

test('平常的代码不误报', () => {
  assert.deepEqual(kinds(`const key = process.env.HAMMOCK_PROXY_KEY_A
headers.authorization = \`Bearer \${key}\`
{ apiKeyEnv: 'HAMMOCK_PROXY_KEY_A', token: null }
const token = randomBytes(24).toString('base64url')
/** key: 按键名，例如 cmd+shift+s */
const sha = '2d5b251fcda8400e97c62c497265669dade7a361'
打开 https://example.com/a@2x 或写信给 someone@example.com、someone@mail.example
背景图是 background@2x.png`), [])
})

test('认得出用户自己的信息', () => {
  assert.deepEqual(kinds('const dir = "/Users/zhang3/Desktop/x"'), ['1:用户目录的路径'])
  assert.deepEqual(kinds('// 由 zhang3 修改'), ['1:用户名'])
  // 拼出来的，免得这个文件自己被 scripts/check-repo.mjs 报出来
  assert.deepEqual(kinds('contact: zhang.san' + '@gmail.com'), ['1:邮箱'])
  assert.deepEqual(kinds('base_url = "http://192.168' + '.31.7:8080/v1"'), ['1:局域网地址'])
  assert.deepEqual(kinds('http://127.0.0.1:3951'), [])
})

test('不该进包的文件，看名字就拦下', () => {
  for (const name of ['host/a.test.mjs', 'host/core/testing/x.mjs', 'host/models/fixtures/a.json', 'host/models/tools/dump.mjs', 'host/models/test/helpers.mjs',
    'host/voice/front/testing.mjs', 'host/shot.png', 'a/voice.wav', 'a/clip.mov', 'a/trace.jsonl', 'a/hammock.log', '.env', 'a/secrets.env', 'a/config.json', 'a/x.pem', 'a/x.p12', 'a/x.keychain-db',
    'host/.DS_Store', '.git/HEAD', 'host/README.md']) assert.ok(badName(name), name)
  for (const name of ['host/app/main.mjs', 'host/voice/profiles/on-device.json', 'host/http/aim/assets/icon.svg', 'licenses/node.txt', 'app/host/entry.mjs', 'host/actions/gate.mjs',
    'AppIcon.icns', 'host/core/contest.mjs', 'host/models/fixture-names.mjs']) assert.equal(badName(name), null, name)
})

test('整个包扫一遍：文本和二进制都看，只报位置', async (t) => {
  const root = await tree(t, {
    'Resources/host/app/main.mjs': `export const a = 1\nconst k = 'sk-${fake}'\n`,
    'Resources/host/shot.png': 'x',
    'Helpers/hammock-shell': Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0]), Buffer.from('/Users/zhang3/src/Shell.swift'), Buffer.from([0])]),
    'Resources/ok.mjs': 'export const fine = true\n',
  })
  await symlink('/etc/hosts', join(root, 'Resources/link'))
  const problems = (await checkContents(root, who)).problems.sort()
  assert.deepEqual(problems, [
    'Helpers/hammock-shell：用户目录的路径',
    'Resources/host/app/main.mjs:2：像密钥（sk-…）',
    'Resources/host/shot.png：截图、图片不进包',
    'Resources/link：链接指到了包外面',
  ])
})

// 主机里有一处只在演示时才临时加载的假驱动，它本来就不进包，不算缺
test('包里的代码引用了没装进来的文件，要报出来', async (t) => {
  const root = await tree(t, {
    'host/main.mjs': "import a from './a.mjs'\nimport { b } from './sub/b.mjs'\nimport fs from 'node:fs'\nconst c = await import('./gone.mjs')\nexport * from './sub/also-gone.mjs'\nif (demo) await import('./testing/fakes.mjs')\n",
    'host/a.mjs': "// import './comment.mjs' 只是注释\nexport default 1\n",
    'host/sub/b.mjs': "import '../a.mjs'\nimport left from 'left-pad'\nexport const b = 1\n",
  })
  assert.deepEqual((await checkImports(root)).sort(), [
    'host/main.mjs：引用的 ./gone.mjs 不在包里',
    'host/main.mjs：引用的 ./sub/also-gone.mjs 不在包里',
    'host/sub/b.mjs：引用了外部依赖 left-pad（主机不用 npm 包）',
  ])
})

test('写成字符串、用到时才拼出来加载的文件，也得在包里', async (t) => {
  const root = await tree(t, {
    'app/host/entry.mjs': "const load = (path) => import(new URL('../../' + path, import.meta.url))\nawait load('host/app/main.mjs')\nawait load('host/gone.mjs')\nconst dev = 'host/voice/cli.mjs' // 名字不好\n",
    'host/app/main.mjs': "const kinds = ['audio/pcm', 'app/json', 'host/voice/testing/fake.mjs']\nconst page = resolve(ROOT, 'host/http/aim/aim.html')\n",
    'host/http/aim/aim.html': '<!doctype html>',
  })
  assert.deepEqual((await checkImports(root)).sort(), ['app/host/entry.mjs：要用的 host/gone.mjs 不在包里', 'app/host/entry.mjs：要用的 host/voice/cli.mjs 不在包里'])
})

test('五份许可一份都不能少，空的也不行', async (t) => {
  const names = ['deepseek-harness', 'cua-driver', 'icon', 'miniskydive', 'node']
  const root = await tree(t, Object.fromEntries(names.map((name) => [`${name}.txt`, name === 'icon' ? '' : 'text'])))
  assert.deepEqual(await checkLicenses(root), ['缺许可 licenses/icon.txt'])
  assert.equal((await checkLicenses(join(root, 'nowhere'))).length, 5)
})

// 少一个接口、少一个导出，光看文件看不出来，要等用户打开应用，主机起一次退一次
test('用包里的 Node 把主机的模块真的载一遍：坏在哪个文件哪一行说得出来，同一处只说一次；两个入口不碰', async (t) => {
  const root = await tree(t, {
    'host/core/net.mjs': "export const a = 1\nexport const b = RegExp.notYet('a.b')\n",
    'host/a.mjs': "import './core/net.mjs'\n",
    'host/fine.mjs': "console.log('载入时随手打的一行')\nsetInterval(() => {}, 1000)\n",
    'host/link.mjs': "import { gone } from './fine.mjs'\n",
    'host/zz.mjs': 'process.exit(3)\n',
    ...Object.fromEntries(['app/host/entry.mjs', 'app/host/settings.mjs'].map((entry) => [entry, 'process.exit(9)\n'])),
  })
  const { version, problems } = await checkNode(process.execPath, ['--no-warnings'], root)
  assert.equal(version, process.versions.node)
  const said = problems.map((line) => line.replace(`Node ${version} 载不进主机：`, ''))
  assert.deepEqual(said, [
    'host/core/net.mjs:2：TypeError: RegExp.notYet is not a function',
    "host/link.mjs:1：SyntaxError: The requested module './fine.mjs' does not provide an export named 'gone'",
    'host/zz.mjs：载入的时候就把进程退了',
  ])
  assert.match((await checkNode(process.execPath, ['--no-such-flag'], root)).problems.join(), /跑不起来：.*bad option: --no-such-flag/)
})

test('载模块的时候什么都不许做：读不到包外面的文件，写不了，起不了别的程序，也连不上网', async (t) => {
  const outside = await tree(t, { 'config.json': '{}' })
  let calls = 0
  const server = createServer((_, res) => { calls++; res.end() })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  const root = await tree(t, {
    'host/calls.mjs': `await fetch('http://127.0.0.1:${server.address().port}/')\n`,
    'host/listens.mjs': "import { createServer } from 'node:http'\ncreateServer().listen(0, '127.0.0.1')\n",
    'host/reads.mjs': `import { readFileSync } from 'node:fs'\nreadFileSync('${outside}/config.json')\n`,
    'host/spawns.mjs': `import { execFileSync } from 'node:child_process'\nexecFileSync('/usr/bin/touch', ['${outside}/spawned'])\n`,
    'host/writes.mjs': `import { writeFileSync } from 'node:fs'\nwriteFileSync('${outside}/written', 'x')\n`,
  })
  const { version, problems } = await checkNode(process.execPath, [], root)
  assert.deepEqual(problems.map((line) => line.replace(`Node ${version} 载不进主机：`, '')), [
    'host/calls.mjs：载入的时候就要联网', 'host/listens.mjs:2：载入的时候就要联网', `host/reads.mjs:2：载入的时候就要读 ${outside}/config.json`,
    'host/spawns.mjs:2：载入的时候就要起 /usr/bin/touch', `host/writes.mjs:2：载入的时候就要写 ${outside}/written`,
  ])
  assert.deepEqual([calls, existsSync(join(outside, 'spawned')), existsSync(join(outside, 'written'))], [0, false, false])
})

test('名片：必须从包里直接起驱动，名字、版本、最低系统和 product.json 一致，用途说明一句不少', () => {
  const product = readProduct()
  const plist = {
    CFBundleIdentifier: product.bundleIds.app, CFBundleExecutable: product.name, CFBundleName: product.name, CFBundleDisplayName: product.name,
    CFBundleShortVersionString: product.version, CFBundleVersion: String(product.build), LSUIElement: true, LSMinimumSystemVersion: product.minimumSystem,
    NSMicrophoneUsageDescription: '听', NSSpeechRecognitionUsageDescription: '写', NSAppleEventsUsageDescription: '开窗口', DriverInPlace: true,
  }
  const wrong = (change) => checkInfo({ ...plist, ...change }, product).join('；')
  assert.equal(wrong({}), '')
  assert.match(wrong({ DriverInPlace: undefined }), /DriverInPlace 没有写，应该是 true/)
  assert.match(wrong({ CFBundleShortVersionString: '0.0.1' }), /CFBundleShortVersionString 是 0\.0\.1，应该是/)
  assert.match(wrong({ CFBundleVersion: '999' }), /CFBundleVersion 是 999/)
  assert.match(wrong({ LSMinimumSystemVersion: '15.0' }), /LSMinimumSystemVersion 是 15\.0/)
  for (const key of ['NSAppleEventsUsageDescription', 'NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription']) assert.match(wrong({ [key]: undefined }), new RegExp(`缺 ${key}`))
  assert.match(wrong({ CFBundleName: 'Pond' }), /CFBundleName 是 Pond，应该是 Hammock/)
})

test('该是什么样的签名：每样都有强化运行时，标识各是各的，Node 也自己签', () => {
  const product = readProduct(), signed = expectedSignatures(product)
  assert.deepEqual([signed.length, signed.every((one) => one.runtime), signed.flatMap((one) => one.entitlements).includes('com.apple.security.get-task-allow')], [5, true, false])
  assert.deepEqual(signed.map((one) => one.identifier).sort(), Object.values(product.bundleIds).sort())
})

test('三档签名都认得：自签看证书指纹，苹果发的看团队，临时签单独说', () => {
  const details = (rest) => `Executable=/x\nIdentifier=test.x\nCodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+7 location=embedded\n${rest}`
  const own = parseSignature(details('Signature size=1\nTeamIdentifier=not set'), `designated => identifier "test.x" and certificate leaf = H"${'ab'.repeat(20)}"`, '')
  assert.deepEqual([own.identifier, own.runtime, own.signer, own.entitlements], ['test.x', true, 'ab'.repeat(20), []])
  const apple = parseSignature(details('Authority=Developer ID Application: Nobody (AAAAAAAAAA)\nTeamIdentifier=AAAAAAAAAA'),
    'designated => identifier "test.x" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = AAAAAAAAAA', '')
  assert.equal(apple.signer, 'AAAAAAAAAA')
  assert.equal(parseSignature(details('Signature=adhoc'), '# designated => cdhash H"00"', '').signer, 'adhoc')
  // 用别的证书签的、要求里又没写认谁：重编之后系统就认不出来了
  assert.equal(parseSignature(details('Signature size=1'), 'designated => identifier "test.x"', '').signer, null)
  assert.equal(parseSignature(details(''), '', '<dict><!-- 中文 --><key>a.b</key><true/></dict>').plainAscii, false)
})

// 启动器说“轨迹里不记说了什么”，主机要是不认，就照记不误。两边是分开写的，打包时对一遍
test('启动器给的变量，包里没有一处认得的，要报出来', async (t) => {
  const root = await tree(t, {
    'Resources/host/lib/trace.mjs': 'export const port = process.env.HAMMOCK_PORT\nexport const x = process.env.HAMMOCK_TRACE_WORDS_OLD\n',
    'Helpers/hammock-audio': Buffer.concat([Buffer.from([0xcf, 0xfa, 0, 0]), Buffer.from('HAMMOCK_AUDIO_INHERIT_IDENTITY'), Buffer.from([0])]),
  })
  assert.deepEqual(await unknownVariables(root, ['HAMMOCK_PORT', 'HAMMOCK_TRACE_WORDS', 'HAMMOCK_AUDIO_INHERIT_IDENTITY', 'HOME', 'LC_ALL']), ['HAMMOCK_TRACE_WORDS'])
  // 改名漏了一边：启动器还给着别的开头的名字，也得报
  assert.deepEqual(await unknownVariables(root, ['HAMMOCK_PORT', 'POND_PORT']), ['POND_PORT'])
})

test('签名之后动过包里的东西，查得出来', async (t) => {
  const root = await tree(t, {
    'X.app/Contents/Info.plist': '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.x</string><key>CFBundleExecutable</key><string>x</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',
    'X.app/Contents/Resources/a.txt': 'a',
  })
  const app = join(root, 'X.app'), exe = join(app, 'Contents/MacOS/x')
  await mkdir(dirname(exe), { recursive: true })
  await cp('/usr/bin/true', exe)
  await chmod(exe, 0o755)
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'test.x', app], { stdio: 'ignore' })
  const expected = [{ path: '', identifier: 'test.x' }]
  const good = await checkSignatures(app, expected)
  assert.deepEqual(good.problems, [])
  assert.equal(good.warnings.length, 1, '临时签名：能用，但每次重编都要重新给权限，要提醒')
  assert.match((await checkSignatures(app, [{ path: '', identifier: 'test.y' }])).problems.join(), /标识是 test\.x，应该是 test\.y/)
  assert.match((await checkSignatures(app, [{ path: '', identifier: 'test.x', runtime: true, entitlements: ['com.apple.security.device.audio-input'] }])).problems.join(), /没有强化运行时.*没有 com\.apple\.security\.device\.audio-input/)
  await writeFile(join(app, 'Contents/Resources/a.txt'), 'changed')
  assert.match((await checkSignatures(app, expected)).problems.join(), /签名对不上/)

  // 权限声明要正好是那几样：多一个让别的程序附着上来的，密钥就能从内存里读走
  const loose = join(root, 'loose.entitlements')
  await writeFile(loose, '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>com.apple.security.get-task-allow</key><true/></dict></plist>')
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'test.x', '--entitlements', loose, app], { stdio: 'ignore' })
  assert.match((await checkSignatures(app, expected)).problems.join(), /多了 com\.apple\.security\.get-task-allow 这一项（别的程序能附着上来/)
})
