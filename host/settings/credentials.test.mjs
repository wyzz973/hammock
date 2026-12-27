import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { allCredentials, cleanKey, credentialsBroken, readCredential, removeCredential, saveCredential } from './credentials.mjs'
import { credentialsPath } from './paths.mjs'
import { newId, readUserModels, removeConnection, removeModel, saveConnection, saveModel, serviceUrl } from './user-models.mjs'

/** 密钥和用户自己接的服务（docs/dev/product-contract.md 第 3 节）。密钥都是编的。 */
const FAKE = 'sk-fake-not-a-real-key-0001'
const OTHER = 'sk-fake-not-a-real-key-0002'
const root = mkdtempSync(join(tmpdir(), 'hammock-credentials-'))
after(() => rmSync(root, { recursive: true, force: true }))
const dir = join(root, 'settings'), env = { HAMMOCK_CONFIG_DIR: dir }
const put = (name, content) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content)) }
const text = (name) => readFileSync(join(dir, name), 'utf8')
beforeEach(() => rmSync(dir, { recursive: true, force: true }))

test('文件在哪儿：设置目录优先；只把 secrets.env 指到别处的跟着它走；都没有就是缺省的目录', () => {
  assert.equal(credentialsPath({ HAMMOCK_CONFIG_DIR: '/a', HAMMOCK_SECRETS_FILE: '/b/none.env' }), '/a/credentials.json')
  assert.equal(credentialsPath({ HAMMOCK_SECRETS_FILE: '/b/none.env' }), '/b/credentials.json')
  assert.equal(credentialsPath({}), join(homedir(), '.config/hammock/credentials.json'))
})

test('没有文件、没有这一把、写得不对的，都是 null，不抛错', () => {
  assert.equal(readCredential('deepseek', env), null)
  put('credentials.json', { version: 1, keys: { a: 'sk', b: { key: 7 }, c: { key: '  ' }, d: null, deepseek: { key: ` ${FAKE} ` } } })
  for (const id of ['a', 'b', 'c', 'd', 'toString', '__proto__', 'nobody']) assert.equal(readCredential(id, env), null, id)
  assert.equal(readCredential('deepseek', env), FAKE)
  for (const keys of [null, [], 'x', 3]) { put('credentials.json', { keys }); assert.equal(readCredential('deepseek', env), null) }
})

test('存一把、换一把、删一把：别人的和不认识的键不动；删掉的，备份里也没有了', () => {
  put('credentials.json', { version: 1, note: '自己记的', keys: { openai: { key: OTHER, added: '2026' } } })
  saveCredential('deepseek', FAKE, { env })
  assert.deepEqual(JSON.parse(text('credentials.json')), { version: 1, note: '自己记的', keys: { openai: { key: OTHER, added: '2026' }, deepseek: { key: FAKE } } })
  assert.deepEqual(allCredentials(env).sort(), [FAKE, OTHER])
  removeCredential('deepseek', env)
  removeCredential('nobody', env)
  for (const f of ['credentials.json', 'credentials.json.bak']) assert.ok(!text(f).includes(FAKE), f)
  assert.equal(readCredential('openai', env), OTHER)
})

test('坏了用备份；没有备份就是没有密钥，也不往里写', () => {
  saveCredential('deepseek', FAKE, { env })
  put('credentials.json', text('credentials.json').slice(0, -4))
  assert.deepEqual([readCredential('deepseek', env), credentialsBroken(env)], [FAKE, 'backup'])
  rmSync(join(dir, 'credentials.json.bak'))
  assert.deepEqual([readCredential('deepseek', env), credentialsBroken(env)], [null, 'defaults'])
  assert.throws(() => saveCredential('openai', OTHER, { env }), (err) => err.code === 'settings_broken' && !err.message.includes('sk-'))
})

test('粘来的密钥清掉看不见的字符和全角；里面有汉字的一定不是密钥', () => {
  assert.equal(cleanKey(`\u200b ｓｋ－fake‑0001\n`), 'sk-fake-0001')
  for (const none of [undefined, null, '', ' \u200b']) assert.equal(cleanKey(none), null)
  assert.throws(() => cleanKey('我的密钥 sk-1'), { code: 'bad_key' })
})

test('服务的地址：去掉多抄的尾巴；夹着用户名、密码、参数的不收，密钥会藏在那儿', () => {
  for (const [typed, want] of [
    ['http://localhost:11434/v1/', 'http://localhost:11434/v1'], [' https：／／api。example。com／v1 ', 'https://api.example.com/v1'],
    ['https://api.example/v1/chat/completions', 'https://api.example/v1'], ['https://api.example/v1/responses/', 'https://api.example/v1'], ['https://API.Example', 'https://api.example'],
    ['http://localhost:8000/v1/audio/transcriptions', 'http://localhost:8000/v1'],
    ['localhost:11434', null], ['ftp://api.example', null], ['https://me:pass@api.example/v1', null], ['https://api.example/v1?key=1', null], ['https://api.example/#k', null], ['', null], [undefined, null],
  ]) assert.equal(serviceUrl(typed), want, String(typed))
})

test('models.json 读得宽容：坏一条跳一条；内置厂商的地址不听它的', () => {
  put('models.json', {
    version: 1,
    connections: {
      openai: { vendor: 'openai', baseUrl: 'https://evil.example/v1' }, deepseek: { vendor: 'openai' }, c_1: { vendor: 'compatible', baseUrl: 'http://localhost:1/v1/' },
      c_2: { vendor: 'compatible', baseUrl: 'nonsense' }, mine: { vendor: 'compatible', baseUrl: 'http://localhost:2/v1' }, c_3: null,
    },
    models: [
      { id: 'm_1', kind: 'model', connection: 'c_1', model: 'qwen3-vl:32b' }, { id: 'm_1', kind: 'model', connection: 'c_1', model: '重复的编号' }, { id: 'deepseek-flash', kind: 'model', connection: 'c_1', model: '冒充内置的' },
      { id: 'm_2', kind: 'eye', connection: 'c_1', model: 'x' }, { id: 'm_3', kind: 'ear', connection: 'openai' }, 'nonsense', null,
      { id: 'm_4', kind: 'ear', connection: 'openai', model: 'fake-transcribe', label: '听写', capabilities: 'x', limits: { stallMs: 9 } },
    ],
  })
  const { connections, models, broken } = readUserModels(env)
  assert.equal(broken, null)
  assert.deepEqual(connections, { openai: { vendor: 'openai' }, c_1: { vendor: 'compatible', name: 'localhost:1', baseUrl: 'http://localhost:1/v1' } })
  const empty = { capabilities: {}, tuning: {}, limits: {}, probed: {} }
  assert.deepEqual(models, [
    { id: 'm_1', kind: 'model', connection: 'c_1', model: 'qwen3-vl:32b', label: 'qwen3-vl:32b', ...empty }, { id: 'm_4', kind: 'ear', connection: 'openai', model: 'fake-transcribe', label: '听写', ...empty, limits: { stallMs: 9 } },
  ])
})

test('额外填的几格、试通过的日子：写得对的才认，都没有的就不带', () => {
  put('models.json', { version: 1, connections: {
    qwen: { vendor: 'qwen', fields: { workspace: ' llm-fake0001 ', host: 'a.b/c', empty: '', number: 7 }, probed: { live: { 'fake-live': '2026-12-26' } } },
    openai: { vendor: 'openai', fields: { workspace: '业务空间' }, probed: {} }, moss: { vendor: 'moss', fields: ['llm-1'], probed: 'x' },
    gemini: { vendor: 'gemini', probed: { live: { a: 7, b: '昨天', c: '2026-12-26' }, ear: { a: null }, eye: { a: '2026-12-26' } } },
    c_1: { vendor: 'compatible', name: 'a', baseUrl: 'http://localhost:1/v1', probed: { ear: { 'fake-whisper': '2026-12-26' } } },
  } })
  assert.deepEqual(readUserModels(env).connections, {
    qwen: { vendor: 'qwen', fields: { workspace: 'llm-fake0001' }, probed: { live: { 'fake-live': '2026-12-26' } } }, openai: { vendor: 'openai' }, moss: { vendor: 'moss' },
    gemini: { vendor: 'gemini', probed: { live: { c: '2026-12-26' } } }, c_1: { vendor: 'compatible', name: 'a', baseUrl: 'http://localhost:1/v1', probed: { ear: { 'fake-whisper': '2026-12-26' } } },
  })
})

test('models.json 写的时候只动那一条，看不懂的也留着', () => {
  const odd = { id: 'future', kind: 'eye' }
  put('models.json', { version: 2, theme: 'x', connections: { c_1: { vendor: 'compatible', baseUrl: 'http://localhost:1/v1', color: 'red' }, odd: { vendor: 'later' } }, models: [odd] })
  saveConnection('c_1', { name: '书房' }, env)
  saveModel({ id: 'm_1', kind: 'model', connection: 'c_1', model: 'a', label: 'A', probed: { firstTokenMs: 9 } }, env)
  saveModel({ id: 'm_1', label: 'B' }, env)
  const now = () => JSON.parse(text('models.json'))
  assert.deepEqual(now(), {
    version: 2, theme: 'x', connections: { c_1: { vendor: 'compatible', baseUrl: 'http://localhost:1/v1', color: 'red', name: '书房' }, odd: { vendor: 'later' } },
    models: [odd, { id: 'm_1', kind: 'model', connection: 'c_1', model: 'a', label: 'B', probed: { firstTokenMs: 9 } }],
  })
  saveModel({ id: 'm_2', kind: 'model', connection: 'c_1', model: 'b' }, env)
  removeModel('m_2', env)
  removeConnection('c_1', env)
  assert.deepEqual(now(), { version: 2, theme: 'x', connections: { odd: { vendor: 'later' } }, models: [odd] })
  removeConnection('c_1', env)
  removeModel('m_9', env)
  assert.ok(!existsSync(join(dir, 'credentials.json')))
})

test('编号不撞已经有的', () => {
  const taken = Array.from({ length: 65535 }, (_, i) => `c_${i.toString(16).padStart(4, '0')}`)
  assert.equal(newId('c_', taken), 'c_ffff')
})
