import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { cleanEnvironment } from './testing/today.mjs'

/** 设置文件的读写规矩（docs/dev/product-contract.md 第 3 节）。密钥都是编的。 */

const FAKE = 'sk-fake-not-a-real-key-0001'
const root = mkdtempSync(join(tmpdir(), 'hammock-store-'))
after(() => rmSync(root, { recursive: true, force: true }))
cleanEnvironment()
const dir = join(root, 'settings')
process.env.HAMMOCK_CONFIG_DIR = dir
const { SettingsError, editJson, loadConfig, mustRead, readJson, readStored, together, writeJson } = await import('./store.mjs')
const file = join(dir, 'config.json')
const put = (content) => { mkdirSync(dir, { recursive: true }); writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content)) }
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
/** 改几个键，和设置窗口存的时候一样写。 */
const save = (patch) => editJson(file, (data) => ({ ...data, ...patch }))
const mode = (path) => statSync(path).mode & 0o777
const withEnv = async (env, fn) => { Object.assign(process.env, env); try { return await fn() } finally { for (const k of Object.keys(env)) delete process.env[k] } }
beforeEach(() => rmSync(dir, { recursive: true, force: true }))

test('环境变量里的密钥、地址和所有缺省值都不写进文件，只写改了的那一项', async () => {
  const env = { DEEPSEEK_API_KEY: FAKE, DEEPSEEK_BASE_URL: 'https://env.example/v1' }
  assert.deepEqual(await withEnv(env, () => save({ voiceSound: false })), { voiceSound: false })
  assert.deepEqual(saved(), { voiceSound: false })
  assert.ok(!readFileSync(`${file}.bak`, 'utf8').includes(FAKE))
})

test('不认识的键、以前的版本才有的键原样留着；什么都没改就不碰文件', async () => {
  const mine = {
    note: '自己记的一句', later: { a: [1, 2] }, vision: true, enabled: false, profile: 'grok-4.7', autoApproveApps: true, voiceOperator: 'live', voicePlannerProfile: 'main',
    flowForText: true, voiceProfile: 'on-device',
  }
  put(mine)
  const { voiceProfile, ...rest } = await loadConfig()
  assert.equal(voiceProfile, 'on-device')
  for (const [key, value] of Object.entries(mine)) if (key !== 'voiceProfile') assert.deepEqual(rest[key], value, key)
  save({ voiceProfile: 'moss-ear' })
  assert.deepEqual(saved(), { ...mine, voiceProfile: 'moss-ear' })
  const was = statSync(file).mtimeMs
  save({ voiceProfile: 'moss-ear' })
  assert.equal(statSync(file).mtimeMs, was)
})

test('新建的目录 0700、文件 0600，不留临时文件；原来权限松的，写完也收紧', async () => {
  save({ voiceSound: false })
  assert.equal(mode(dir), 0o700)
  for (const f of [file, `${file}.bak`]) assert.equal(mode(f), 0o600)
  assert.deepEqual(readdirSync(dir).sort(), ['config.json', 'config.json.bak'])
  chmodSync(file, 0o644)
  save({ voiceSound: true })
  assert.equal(mode(file), 0o600)
})

test('坏了：不覆盖、不往里写，说清楚是哪一份，但不把里面的内容说出去', async () => {
  const broken = `{ "api_key": "${FAKE}", "voiceProfile": "on-device", }`
  put(broken)
  assert.throws(() => save({ voiceSound: false }), (err) => err instanceof SettingsError && err.code === 'settings_broken' && /config\.json/.test(err.message) && !err.message.includes('sk-'))
  assert.equal(readFileSync(file, 'utf8'), broken)
  assert.ok(!existsSync(`${file}.bak`))
})

test('坏了先用备份。备份是最后存的那份：刚改成只在本机听写就把文件改坏，声音也不会又发出去', async () => {
  put({ voiceProfile: 'moss-ear', screenHiddenApps: ['com.example.diary'] })
  editJson(file, (d) => ({ ...d, voiceProfile: 'on-device' }))
  writeFileSync(file, readFileSync(file, 'utf8').replace('{', '{,'))
  assert.equal(readStored().broken, 'backup')
  const now = await loadConfig()
  assert.equal(now.voiceProfile, 'on-device')
  assert.deepEqual(now.screenHiddenApps, ['com.example.diary'])
})

test('坏了又没有备份：决定“发给谁”的从严，别的用缺省；没有这个文件不算坏', async () => {
  assert.equal(readStored().broken, null)
  assert.equal((await loadConfig()).voiceProfile, null)
  for (const bad of ['', '{', '[]', 'null', '"on-device"']) {
    put(bad)
    const { voiceProfile, screenCarefulProfile, screenStandbyProfile, screenProfile } = await loadConfig()
    assert.deepEqual([voiceProfile, screenCarefulProfile, screenStandbyProfile, screenProfile], ['on-device', 'off', 'off', null], bad)
  }
})

test('读不出来（没有权限）和写坏了一样对待', async () => {
  put({ voiceProfile: 'moss-ear' })
  chmodSync(file, 0)
  assert.equal((await loadConfig()).voiceProfile, 'on-device')
  chmodSync(file, 0o600)
})

test('写不进去：说一声，原来的文件一个字不动，不留临时文件', async () => {
  put({ voiceSound: true })
  chmodSync(dir, 0o500)
  try {
    assert.throws(() => save({ voiceSound: false }), (err) => err.code === 'not_saved' && /^无法写入 config\.json（\w+），原文件未更改$/.test(err.message))
  } finally { chmodSync(dir, 0o700) }
  assert.deepEqual(saved(), { voiceSound: true })
  // 备份那一步失败（那儿碰巧是个目录）也一样：先写备份再换正本，正本没动过
  mkdirSync(`${file}.bak`)
  assert.throws(() => save({ voiceSound: false }), { code: 'not_saved' })
  assert.deepEqual(saved(), { voiceSound: true })
  assert.deepEqual(readdirSync(dir).sort(), ['config.json', 'config.json.bak'])
})

test('手写的文件：读到好的就留一份备份，原文件一个字不动；之后改坏了，他藏起来的应用还在名单里', async () => {
  const mine = '{ "voiceProfile": "on-device",\n\n    "screenHiddenApps": ["com.example.diary"] }'
  put(mine)
  const was = statSync(file)
  await loadConfig()
  assert.deepEqual([readFileSync(file, 'utf8'), statSync(file).mtimeMs, statSync(file).ino], [mine, was.mtimeMs, was.ino])
  assert.deepEqual([readFileSync(`${file}.bak`, 'utf8'), mode(`${file}.bak`)], [mine, 0o600])
  put('{ "screenHiddenApps": [')
  assert.deepEqual([(await loadConfig()).screenHiddenApps, readStored().broken], [['com.example.diary'], 'backup'])
  assert.equal(readFileSync(`${file}.bak`, 'utf8'), mine, '坏的不会盖掉好的备份')
})

test('手改过一次，备份也跟着换：不然再改坏时退回的是改之前那份，刚关掉的又发出去了，删掉的密钥也还在', async () => {
  put({ voiceProfile: 'moss-ear', api_key: FAKE })
  await loadConfig()
  put({ voiceProfile: 'on-device' })
  await loadConfig()
  put('{ "voiceProfile": ')
  const { voiceProfile, api_key: key } = await loadConfig()
  assert.deepEqual([voiceProfile, key], ['on-device', undefined])
  assert.ok(!readFileSync(`${file}.bak`, 'utf8').includes(FAKE))
})

test('备份留不成：不出声，照常读；没有设置文件的，不会凭空多出备份', async () => {
  await loadConfig()
  assert.ok(!existsSync(dir))
  put({ enabled: false })
  chmodSync(dir, 0o500)
  try { assert.equal((await loadConfig()).enabled, false) } finally { chmodSync(dir, 0o700) }
  assert.deepEqual(readdirSync(dir), ['config.json'])
})

test('要动好几份的：有一步没成，动过的、新添的、移走的都放回原样；有一份读不懂就先不动手', async () => {
  const [one, two, three] = ['one', 'two', 'three'].map((name) => join(dir, `${name}.json`))
  put({})
  writeFileSync(one, Buffer.from([0x7b, 0xff, 0xfe])) // 坏的也要一个字节不差地放回去
  writeJson(two, { a: 1 })
  const now = () => Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name)).toString('hex')]))
  const before = now(), boom = new Error('做到一半')
  await assert.rejects(together([one, two, three], async () => {
    rmSync(one)
    writeJson(two, { a: 2 })
    writeJson(three, {})
    await null
    throw boom
  }), (err) => err === boom)
  assert.deepEqual(now(), before)
  assert.equal(await together([two], () => { writeJson(two, { a: 3 }); return '好' }), '好')
  assert.deepEqual(readJson(two).data, { a: 3 })
  mustRead([two, three])
  assert.throws(() => mustRead([two, one]), (err) => err.code === 'settings_broken' && /one\.json/.test(err.message))
})

test('写到一半被杀留下的临时文件不影响读；设置文件是个链接的，改的是它指到的那份', async () => {
  put({ voiceEarly: false })
  writeFileSync(join(dir, 'config.json.0badc0de.tmp'), '{ "voiceEa')
  assert.equal((await loadConfig()).voiceEarly, false)

  const real = join(root, 'dotfiles-config.json')
  writeFileSync(real, '{"voiceEarly":false}')
  rmSync(file)
  symlinkSync(real, file)
  save({ voiceEarly: true })
  assert.equal(readlinkSync(file), real)
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), { voiceEarly: true })
})

test('坏了要说出来，同一种情况只说一次', async (t) => {
  await loadConfig() // 读一次好的：前面的测试说过没有，不算在这儿
  const said = t.mock.method(console, 'warn', () => {})
  put('{')
  await loadConfig()
  await loadConfig()
  assert.equal(said.mock.callCount(), 1)
  assert.match(said.mock.calls[0].arguments[0], /config\.json 读不懂.*声音只在本机听/)
  writeJson(file, {})
  await loadConfig()
  assert.equal(said.mock.callCount(), 1)
  assert.deepEqual(readJson(file), { data: {}, broken: null })
})
