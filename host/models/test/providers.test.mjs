/**
 * 凭据解析测试：用临时文件，不读用户的真实配置。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveProvider, parseEnvFile, redactSecrets, knownSecrets, describeProvider, vendorIdOf, ProviderError } from '../providers.mjs'
import { isolate } from './helpers.mjs'

// 每个用例一个临时目录，全部跑完后删掉，不在系统临时目录里留东西。
const sandboxes = []
after(() => Promise.all(sandboxes.map((dir) => rm(dir, { recursive: true, force: true }))))

async function sandbox() {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-models-test-'))
  sandboxes.push(dir)
  const secrets = join(dir, 'secrets.env')
  await writeFile(secrets, '# 注释\nHAMMOCK_PROXY_BASE_URL=https://proxy.example/v1/\nexport HAMMOCK_PROXY_KEY_A="sk-aaaaaaaaaaaaaaaaaaaa"\nHAMMOCK_PROXY_KEY_B=sk-bbbbbbbbbbbbbbbbbbbb # 行尾注释\n')
  const cfgDir = join(dir, 'cfg')
  await mkdir(cfgDir)
  await writeFile(join(cfgDir, 'config.json'), JSON.stringify({ api_key: 'sk-dddddddddddddddddddd', base_url: 'https://api.deepseek.com/v1' }))
  return { dir, env: { HAMMOCK_SECRETS_FILE: secrets, HAMMOCK_CONFIG_DIR: cfgDir } }
}

test('解析 env 文件', () => {
  assert.deepEqual(parseEnvFile('A=1\n# x\nexport B="two words"\nC=3 # c\n bad line\n'), { A: '1', B: 'two words', C: '3' })
})

test('反代和 DeepSeek 的凭据', async () => {
  const { env } = await sandbox()
  const a = await resolveProvider('proxy-xai', { env })
  assert.equal(a.baseUrl, 'https://proxy.example/v1')
  assert.equal(a.apiKey, 'sk-aaaaaaaaaaaaaaaaaaaa')
  assert.equal(a.keySource, 'secrets.env:HAMMOCK_PROXY_KEY_A')
  const b = await resolveProvider('proxy-openai', { env })
  assert.equal(b.apiKey, 'sk-bbbbbbbbbbbbbbbbbbbb')
  const d = await resolveProvider('deepseek', { env })
  assert.equal(d.baseUrl, 'https://api.deepseek.com/v1')
  assert.equal(d.keySource, 'config.json:api_key')
  // 环境变量优先于文件
  const o = await resolveProvider('proxy-xai', { env: { ...env, HAMMOCK_PROXY_KEY_A: 'sk-envenvenvenvenvenv' } })
  assert.equal(o.apiKey, 'sk-envenvenvenvenvenv')
})

test('缺配置时报错，信息里不含任何密钥', async () => {
  const { env } = await sandbox()
  await assert.rejects(resolveProvider('anthropic', { env }), (e) => e instanceof ProviderError && /ANTHROPIC_API_KEY/.test(e.message))
  await assert.rejects(resolveProvider('nope', { env }), ProviderError)
  const d = await describeProvider('proxy-xai', { env })
  assert.deepEqual(Object.keys(d).sort(), ['baseUrl', 'hasKey', 'keySource', 'name'])
  assert.ok(!JSON.stringify(d).includes('sk-a'))
  const missing = await describeProvider('gemini', { env })
  assert.equal(missing.hasKey, false)
})

test('清洗密钥', async () => {
  const { env } = await sandbox()
  const secrets = await knownSecrets({ env })
  assert.equal(secrets.length, 3)
  const s = redactSecrets('key sk-aaaaaaaaaaaaaaaaaaaa and Bearer abcdefghijkl and "x-api-key": "zzzzzzzzzzzz" and AIzaSyA1234567890123456789012', secrets)
  assert.ok(!s.includes('sk-aaaa'))
  assert.ok(!s.includes('abcdefghijkl'))
  assert.ok(!s.includes('zzzzzzzzzzzz'))
  assert.ok(!s.includes('AIzaSy'))
})

/** 只看拿到了什么：[地址, 密钥, 从哪儿来的]；拿不到的是原因。 */
const got = (name, options) => resolveProvider(name, options).then(({ baseUrl, apiKey, keySource }) => [baseUrl, apiKey, keySource], (err) => err.reason)
/** 每个变量里放一把一眼看得出是哪儿来的假密钥。 */
const fake = (name, from) => `fake-${name.toLowerCase().replaceAll('_', '-')}-${from}`
const secretsFile = (names) => names.map((name) => `${name}=${fake(name, 'file')}\n`).join('')

test('老用户的密钥照原来的变量名、原来的次序找得到：环境变量，然后 secrets.env；同一家有两个名字的，前面的优先', async () => {
  const BASES = {
    'proxy-xai': ['HAMMOCK_PROXY_KEY_A'], 'proxy-openai': ['HAMMOCK_PROXY_KEY_B'], openai: ['OPENAI_API_KEY', 'https://api.openai.com/v1', 'OPENAI_BASE_URL'],
    anthropic: ['ANTHROPIC_API_KEY', 'https://api.anthropic.com', 'ANTHROPIC_BASE_URL'], gemini: ['GEMINI_API_KEY', 'https://generativelanguage.googleapis.com/v1beta', 'GEMINI_BASE_URL'],
    xai: ['XAI_API_KEY', 'https://api.x.ai/v1', 'XAI_BASE_URL'], stepfun: ['STEPFUN_API_KEY', 'https://api.stepfun.com/v1', 'STEPFUN_BASE_URL'], moss: ['MOSS_API_KEY', 'https://api.mosi.cn', 'MOSS_API_ORIGIN'],
  }
  for (const [name, [key, official, base = 'HAMMOCK_PROXY_BASE_URL']] of Object.entries(BASES)) {
    const { env } = await isolate({ secrets: `${secretsFile([key])}${official ? '' : `${base}=https://proxy.invalid/v1/\n`}` })
    const at = official ?? 'https://proxy.invalid/v1'
    assert.deepEqual(await got(name, { env }), [at, fake(key, 'file'), `secrets.env:${key}`])
    assert.deepEqual(await got(name, { env: { ...env, [key]: fake(key, 'env'), [base]: 'https://mirror.invalid/v1//' } }), ['https://mirror.invalid/v1', fake(key, 'env'), `env:${key}`])
    assert.equal(await got(name, { env: { ...env, HAMMOCK_SECRETS_FILE: '/nonexistent' } }), official ? 'no_key' : 'no_base')
  }
  const { env } = await isolate({ secrets: secretsFile(['GOOGLE_API_KEY', 'ARK_API_KEY']) })
  assert.deepEqual((await got('gemini', { env })).slice(1), [fake('GOOGLE_API_KEY', 'file'), 'secrets.env:GOOGLE_API_KEY'])
  assert.deepEqual((await got('gemini', { env: { ...env, GEMINI_API_KEY: fake('GEMINI_API_KEY', 'env') } })).slice(1), [fake('GEMINI_API_KEY', 'env'), 'env:GEMINI_API_KEY'])
  assert.deepEqual((await got('volcengine', { env })).slice(1), [fake('ARK_API_KEY', 'file'), 'secrets.env:ARK_API_KEY'], '豆包的对话，老用户的密钥就写在这个名字里')
  assert.deepEqual((await got('volcengine', { env: { ...env, DOUBAO_SPEECH_API_KEY: fake('DOUBAO_SPEECH_API_KEY', 'env') } })).slice(1), [fake('DOUBAO_SPEECH_API_KEY', 'env'), 'env:DOUBAO_SPEECH_API_KEY'])
})

test('反代的三个变量，改名以前的名字照样认：写在哪儿都行，新旧都有就用新的；清洗日志时两个名字里的都算密钥', async () => {
  const old = 'SKYDIVE_PROXY_BASE_URL=https://old.invalid/v1/\nSKYDIVE_PROXY_KEY_A=fake-old-a\nSKYDIVE_PROXY_KEY_B=fake-old-b\n'
  const { env } = await isolate({ secrets: old }), nowhere = { ...env, HAMMOCK_SECRETS_FILE: '/nonexistent' }
  for (const [name, letter] of [['proxy-xai', 'A'], ['proxy-openai', 'B']]) {
    const oldKey = `SKYDIVE_PROXY_KEY_${letter}`, newKey = `HAMMOCK_PROXY_KEY_${letter}`, value = `fake-old-${letter.toLowerCase()}`
    assert.deepEqual(await got(name, { env }), ['https://old.invalid/v1', value, `secrets.env:${oldKey}`])
    assert.deepEqual(await got(name, { env: { ...nowhere, SKYDIVE_PROXY_BASE_URL: 'https://old.invalid/v1', [oldKey]: value } }), ['https://old.invalid/v1', value, `env:${oldKey}`])
    const both = await isolate({ secrets: `${old}HAMMOCK_PROXY_BASE_URL=https://new.invalid/v1\n${newKey}=fake-new\n` })
    assert.deepEqual(await got(name, both), ['https://new.invalid/v1', 'fake-new', `secrets.env:${newKey}`])
    assert.deepEqual(await got(name, { env: { ...both.env, [oldKey]: 'fake-older', SKYDIVE_PROXY_BASE_URL: 'https://older.invalid/v1' } }), ['https://new.invalid/v1', 'fake-new', `secrets.env:${newKey}`], '新名字在前，不管写在哪儿')
  }
  assert.deepEqual((await knownSecrets({ env })).sort(), ['fake-old-a', 'fake-old-b'])
})

test('火山方舟和豆包语音是两把密钥：看屏幕的不拿豆包语音的去用，听写的也不拿方舟的', async () => {
  const { env } = await isolate({ secrets: secretsFile(['ARK_API_KEY']) })
  assert.deepEqual(await got('ark', { env }), ['https://ark.cn-beijing.volces.com/api/v3', fake('ARK_API_KEY', 'file'), 'secrets.env:ARK_API_KEY'])
  assert.deepEqual([await got('doubao', { env, kind: 'ear' }), await got('doubao', { env })], ['no_key', 'no_key'])
  const typed = await isolate({ files: { 'credentials.json': JSON.stringify({ version: 1, keys: { doubao: { key: 'fake-doubao-typed' }, ark: { key: 'fake-ark-typed' } } }) } })
  for (const [name, key] of [['ark', 'fake-ark-typed'], ['doubao', 'fake-doubao-typed'], ['volcengine', 'fake-doubao-typed']]) assert.equal((await got(name, typed))[1], key, name)
})

test('百炼的听写和对话要绑着业务空间的地址，看屏幕的不用。老用户写在 secrets.env 里的照旧', async () => {
  const key = fake('DASHSCOPE_API_KEY', 'file'), from = 'secrets.env:DASHSCOPE_API_KEY'
  const { env } = await isolate({ secrets: secretsFile(['DASHSCOPE_API_KEY']) })
  assert.deepEqual(await got('qwen', { env }), ['https://dashscope.aliyuncs.com/compatible-mode/v1', key, from])
  await assert.rejects(resolveProvider('dashscope', { env }), (err) => err.reason === 'no_base' && /DASHSCOPE_WORKSPACE_ID/.test(err.message))
  const bound = { ...env, DASHSCOPE_WORKSPACE_ID: 'llm-fake0001' }
  assert.deepEqual(await got('dashscope', { env: bound }), ['https://llm-fake0001.cn-beijing.maas.aliyuncs.com', key, from])
  for (const kind of ['ear', 'live']) assert.deepEqual(await got('qwen', { env: bound, kind }), await got('dashscope', { env: bound }), '给人看的名字和档案里的名字，找到的是同一处')
  assert.deepEqual((await got('dashscope', { env: { ...bound, DASHSCOPE_BASE_URL: 'https://speech.invalid/' } }))[0], 'https://speech.invalid', '直接给地址的优先')
  await assert.rejects(resolveProvider('dashscope', { env: { ...env, DASHSCOPE_WORKSPACE_ID: 'a.b/c' } }), /格式不对/)
})

test('设置里填的百炼密钥，三种用法都有；业务空间也在设置里填，没填的看 secrets.env 里有没有，都没有就照老样子找', async () => {
  const files = (fields) => ({
    'credentials.json': JSON.stringify({ version: 1, keys: { qwen: { key: 'fake-qwen-typed' } } }), 'models.json': JSON.stringify({ version: 1, connections: { qwen: { vendor: 'qwen', ...(fields ? { fields } : {}) } }, models: [] }),
  })
  const filled = await isolate({ files: files({ workspace: 'llm-fake0002' }), secrets: `${secretsFile(['DASHSCOPE_API_KEY'])}DASHSCOPE_WORKSPACE_ID=llm-fake0001\nDASHSCOPE_BASE_URL=https://speech.invalid\n` })
  assert.deepEqual(await got('dashscope', filled), ['https://llm-fake0002.cn-beijing.maas.aliyuncs.com', 'fake-qwen-typed', 'credentials.json'], '别处写的地址是给别处那把密钥的，不混')
  assert.deepEqual(await got('qwen', filled), ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'fake-qwen-typed', 'credentials.json'])
  const half = await isolate({ files: files(), secrets: 'DASHSCOPE_WORKSPACE_ID=llm-fake0001\n' })
  assert.deepEqual(await got('dashscope', half), ['https://llm-fake0001.cn-beijing.maas.aliyuncs.com', 'fake-qwen-typed', 'credentials.json'])
  const old = await isolate({ files: files(), secrets: `${secretsFile(['DASHSCOPE_API_KEY'])}DASHSCOPE_BASE_URL=https://speech.invalid\n` })
  assert.deepEqual(await got('dashscope', old), ['https://speech.invalid', fake('DASHSCOPE_API_KEY', 'file'), 'secrets.env:DASHSCOPE_API_KEY'], '以前能用的，只为看屏幕另填了一把也还能用')
  assert.equal(await got('dashscope', await isolate({ files: files() })), 'no_base')
  const space = await isolate({ files: { 'models.json': files({ workspace: 'llm-fake0002' })['models.json'] }, secrets: secretsFile(['DASHSCOPE_API_KEY']) })
  assert.deepEqual(await got('dashscope', space), ['https://llm-fake0002.cn-beijing.maas.aliyuncs.com', fake('DASHSCOPE_API_KEY', 'file'), 'secrets.env:DASHSCOPE_API_KEY'], '密钥是老的，只在设置里补了业务空间')
})

test('正在填、还没存的：排在存着的前面，配官方地址；少一格的说得出是没有地址', async () => {
  const it = await isolate({ secrets: `${secretsFile(['OPENAI_API_KEY', 'DASHSCOPE_API_KEY'])}OPENAI_BASE_URL=https://mirror.invalid/v1\n`, files: { 'credentials.json': JSON.stringify({ version: 1, keys: { qwen: { key: 'fake-qwen-saved' } } }) } })
  assert.deepEqual((await got('openai', { ...it, given: { key: 'fake-openai-typing' } })).slice(0, 2), ['https://api.openai.com/v1', 'fake-openai-typing'])
  assert.deepEqual((await got('openai', { ...it, given: { key: null, fields: {} } })).slice(0, 2), ['https://mirror.invalid/v1', fake('OPENAI_API_KEY', 'file')])
  const live = (given) => got('qwen', { ...it, kind: 'live', given })
  assert.deepEqual((await live({ key: 'fake-qwen-typing', fields: { workspace: 'llm-fake0003' } })).slice(0, 2), ['https://llm-fake0003.cn-beijing.maas.aliyuncs.com', 'fake-qwen-typing'])
  assert.deepEqual((await live({ fields: { workspace: 'llm-fake0003' } })).slice(0, 2), ['https://llm-fake0003.cn-beijing.maas.aliyuncs.com', 'fake-qwen-saved'])
  assert.equal(await live({ key: 'fake-qwen-typing' }), 'no_base')
})

test('地址不是目录里那一家的，说出是哪个主机；是它自己的、反代的不说', async () => {
  const host = async (name, options) => (await resolveProvider(name, options)).host
  const { env } = await isolate({
    secrets: `${secretsFile(['OPENAI_API_KEY', 'DASHSCOPE_API_KEY', 'HAMMOCK_PROXY_KEY_B'])}HAMMOCK_PROXY_BASE_URL=https://proxy.invalid/v1\n`, config: { api_key: 'fake-deepseek', base_url: 'https://gateway.invalid:8443/v1' },
  })
  assert.deepEqual([await host('deepseek', { env }), await host('openai', { env }), await host('proxy-openai', { env })], ['gateway.invalid', undefined, undefined])
  assert.equal(await host('openai', { env: { ...env, OPENAI_BASE_URL: 'https://mirror.invalid/v1' } }), 'mirror.invalid')
  assert.equal(await host('openai', { env: { ...env, OPENAI_BASE_URL: 'https://API.openai.com' } }), undefined, '还是那个主机，只是写法不一样')
  assert.equal(await host('dashscope', { env: { ...env, DASHSCOPE_WORKSPACE_ID: 'llm-fake0001' } }), undefined)
  assert.equal(await host('dashscope', { env: { ...env, DASHSCOPE_BASE_URL: 'https://speech.invalid' } }), 'speech.invalid')
})

test('档案里写的名字归到给人看的那一家；自己接的、不认识的原样', () => {
  assert.deepEqual(['dashscope', 'volcengine', 'openai', 'proxy-openai', 'on-device', 'c_7f3a'].map(vendorIdOf), ['qwen', 'doubao', 'openai', 'proxy-openai', 'on-device', 'c_7f3a'])
})

test('config.json 手改坏了：密钥从备份里来，和别的设置一样；没有备份就是没有', async () => {
  const good = JSON.stringify({ api_key: 'fake-deepseek-backup', base_url: 'https://api.deepseek.com/v1' })
  const kept = await isolate({ files: { 'config.json': '{ "api_key": ', 'config.json.bak': good } })
  assert.deepEqual(await got('deepseek', kept), ['https://api.deepseek.com/v1', 'fake-deepseek-backup', 'config.json:api_key'])
  assert.ok((await knownSecrets(kept)).includes('fake-deepseek-backup'), '日志里也要抹得掉')
  assert.equal(await got('deepseek', await isolate({ files: { 'config.json': '{ "api_key": ' } })), 'no_key')
})

test('清洗用的密钥一把不少：每一家每个变量名，环境里的、文件里的、设置里填的', async () => {
  const names = ['MOSS_API_KEY', 'STEPFUN_API_KEY', 'DASHSCOPE_API_KEY', 'ARK_API_KEY', 'DOUBAO_SPEECH_API_KEY', 'GROQ_API_KEY', 'MISTRAL_API_KEY', 'ELEVENLABS_API_KEY', 'DEEPGRAM_API_KEY', 'ASSEMBLYAI_API_KEY', 'MINIMAX_API_KEY', 'TENCENT_TOKENHUB_API_KEY', 'OPENROUTER_API_KEY']
  const { env } = await isolate({ secrets: secretsFile(names), files: { 'credentials.json': JSON.stringify({ version: 1, keys: { groq: { key: 'fake-groq-typed' } } }) } })
  const all = await knownSecrets({ env: { ...env, ...Object.fromEntries(names.map((name) => [name, fake(name, 'env')])) } })
  for (const key of ['fake-groq-typed', ...names.flatMap((name) => [fake(name, 'file'), fake(name, 'env')])]) assert.ok(all.includes(key), `${key} 要抹得掉`)
})
