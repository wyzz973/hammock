/**
 * 厂商目录（vendors.json）和拉模型列表（catalog.mjs）。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { listRemoteModels, listVendors } from '../catalog.mjs'
import { getConnector } from '../connectors/index.mjs'
import { PROFILES_DIR, loadProfile, waysOf } from '../profiles.mjs'
import { providerNames, vendorIdOf } from '../providers.mjs'
import { listVoiceProfiles } from '../../voice/index.mjs'
import { readdirSync } from 'node:fs'
import VENDORS from '../vendors.json' with { type: 'json' }
import { isolate } from './helpers.mjs'

await isolate()

const KEY = 'fake-key-for-catalog-tests-0001'
const profiles = await Promise.all(readdirSync(PROFILES_DIR).map((f) => loadProfile(f.replace('.json', ''))))
const ways = profiles.flatMap(waysOf)

/** 假的服务：address → [状态, 正文]，没写的地址回 404。 */
function service(answers) {
  const calls = []
  const fetch = async (url, { headers, signal }) => {
    signal.throwIfAborted()
    calls.push({ url, headers })
    const [status, body] = answers[url] ?? [404, 'not found']
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }
  return { fetch, calls }
}

/** 每一家能拿来做什么：model 看屏幕、动手，ear 听写，live 实时对话。一把密钥通用的只有一条，火山方舟和豆包语音的不通用，分开。 */
const KINDS = {
  deepseek: 'model', openai: 'model ear live', anthropic: 'model', gemini: 'model ear live', xai: 'model ear live', qwen: 'model ear live', ark: 'model', zhipu: 'model ear',
  moonshot: 'model', stepfun: 'model ear live', siliconflow: 'model ear', moss: 'ear live', doubao: 'ear live', groq: 'ear', mistral: 'ear', elevenlabs: 'ear', deepgram: 'ear',
  assemblyai: 'ear', minimax: 'ear', tencent: 'ear', openrouter: 'ear', compatible: 'model ear live',
}

test('给人看的有哪几家、按什么次序、能做什么；反代、同一家的另一个名字不在里面，地址和环境变量名也不给', () => {
  const vendors = listVendors()
  assert.deepEqual(vendors.map((v) => [v.id, v.kinds.join(' ')]), Object.entries(KINDS))
  assert.deepEqual(vendors[0], { id: 'deepseek', name: 'DeepSeek', blurb: '', kinds: ['model'], keyUrl: 'https://platform.deepseek.com/api_keys', keyRequired: true, verified: '2026-12-25', pick: 'deepseek-flash', fields: [] })
  assert.deepEqual(vendors.at(-1), { id: 'compatible', name: '自定义', blurb: '兼容 OpenAI 接口', kinds: ['model', 'ear', 'live'], keyUrl: null, keyRequired: false, verified: null, pick: null, fields: [] })
  assert.deepEqual(vendors.filter((v) => v.fields.length).map((v) => [v.id, v.fields.map((f) => [f.id, f.name, f.kinds])]), [['qwen', [['workspace', '业务空间 ID', ['ear', 'live']]]]])
})

test('目录写得对：编号不重，协议都有，地址都加密；推荐的档案真的有，也走得了这一家；要多填的几格，说得出怎么填、去哪儿看', () => {
  assert.equal(new Set(VENDORS.map((v) => v.id)).size, VENDORS.length)
  for (const v of VENDORS.filter((x) => !x.hidden)) {
    if (v.kinds.includes('model')) getConnector(v.connector)
    else assert.equal(v.connector, undefined, `${v.id} 不看屏幕，用不着写协议`)
    for (const url of [v.baseUrl, v.keyUrl, ...(v.fields ?? []).map((f) => f.url)]) assert.ok(url === null || new URL(url).protocol === 'https:', v.id)
    if (v.pick) assert.ok(ways.some((way) => way.id === v.pick && way.provider === v.id), v.id)
    for (const f of v.fields ?? []) assert.ok(f.name && f.hint && f.kinds.length && f.kinds.every((kind) => v.kinds.includes(kind)), v.id)
  }
  for (const v of VENDORS.filter((x) => x.as)) assert.ok(v.hidden && listVendors().some((shown) => shown.id === v.as && v.kinds.every((kind) => shown.kinds.includes(kind))), v.id)
  for (const way of ways) {
    const vendor = VENDORS.find((v) => v.id === way.provider)
    assert.ok(vendor, `${way.id} 走的 ${way.provider} 不在目录里`)
    getConnector(way.connector)
  }
})

test('自带的听写和实时对话，要密钥的每一份都有处填：那一家给人看，也写着做得了这一种', async () => {
  for (const { id, provider, capabilities } of (await listVoiceProfiles({ onWarning: () => {} })).filter((p) => p.provider !== 'on-device')) {
    assert.ok(providerNames().includes(provider), `${id} 走的 ${provider} 不在目录里`)
    const kinds = listVendors().find((v) => v.id === vendorIdOf(provider))?.kinds ?? []
    assert.ok(kinds.includes(capabilities.speaks === false ? 'ear' : 'live'), id)
  }
})

test('各家的模型列表：地址、带密钥的办法、能不能看图写在哪儿，都不一样', async () => {
  const cases = [
    ['deepseek', 'https://api.deepseek.com/v1/models', { data: [{ id: 'a', input_modalities: ['text', 'image'] }, { id: 'b', input_modalities: ['text'] }] }, 'Authorization'],
    ['openai', 'https://api.openai.com/v1/models', { data: [{ id: 'a' }] }, 'Authorization'],
    ['anthropic', 'https://api.anthropic.com/v1/models?limit=1000', { data: [{ id: 'a', capabilities: { image_input: { supported: true } } }, { id: 'b', capabilities: { image_input: { supported: false } } }] }, 'x-api-key'],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { models: [{ name: 'models/a', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] }, 'x-goog-api-key'],
    ['xai', 'https://api.x.ai/v1/language-models', { models: [{ id: 'a', input_modalities: ['text', 'image'] }] }, 'Authorization'],
    ['moonshot', 'https://api.moonshot.cn/v1/models', { data: [{ id: 'a', supports_image_in: true }, { id: 'b', supports_image_in: false }] }, 'Authorization'],
  ]
  const expected = {
    deepseek: [{ id: 'a', vision: true }, { id: 'b', vision: false }], openai: [{ id: 'a', vision: null }], anthropic: [{ id: 'a', vision: true }, { id: 'b', vision: false }],
    gemini: [{ id: 'a', vision: null }], xai: [{ id: 'a', vision: true }], moonshot: [{ id: 'a', vision: true }, { id: 'b', vision: false }],
  }
  for (const [vendor, url, body, header] of cases) {
    const { fetch, calls } = service({ [url]: [200, body] })
    assert.deepEqual(await listRemoteModels({ vendor, key: KEY, fetch }), expected[vendor], vendor)
    assert.equal(calls[0].headers[header], header === 'Authorization' ? `Bearer ${KEY}` : KEY, vendor)
  }
})

test('自己填的地址：没有密钥就不带；内置厂商配了别的地址的，照那个地址去', async () => {
  const open = service({ 'https://hub.invalid/api/v1/models': [200, { data: [{ id: 'a', architecture: { input_modalities: ['text', 'image'] } }] }] })
  assert.deepEqual(await listRemoteModels({ vendor: 'compatible', baseUrl: 'https://hub.invalid/api/v1/', fetch: open.fetch }), [{ id: 'a', vision: true }])
  assert.deepEqual(open.calls[0].headers, {})
  const other = service({ 'https://mirror.invalid/v1/models': [200, { data: [] }] })
  assert.deepEqual(await listRemoteModels({ vendor: 'openai', baseUrl: 'https://mirror.invalid/v1', key: KEY, fetch: other.fetch }), [])
})

test('拉不到：给约定的代号，话里没有密钥', async () => {
  const url = 'https://api.openai.com/v1/models'
  const failing = async (status, body) => listRemoteModels({ vendor: 'openai', key: KEY, fetch: service({ [url]: [status, body] }).fetch }).then(() => null, (err) => err)
  for (const [status, message, code] of [
    [401, `Incorrect API key provided: ${KEY}`, 'bad_key'], [403, 'Country, region, or territory not supported', 'region'], [429, 'You exceeded your current quota', 'busy'],
    [402, 'Insufficient Balance', 'no_money'], [500, 'oops', 'down'], [404, 'nope', 'bad_request'], [200, 'not a list', 'bad_request'],
  ]) {
    const err = await failing(status, { error: { message } })
    assert.equal(err?.code, code, message)
    assert.ok(!`${err.message}${err.stack}`.includes(KEY))
  }
  const broken = await listRemoteModels({ vendor: 'openai', key: KEY, fetch: async () => { throw new Error(`header ${KEY} is not allowed`) } }).catch((err) => err)
  assert.ok(broken.code === 'bad_request' && !`${broken.message}${broken.stack}`.includes(KEY))
  await assert.rejects(listRemoteModels({ vendor: 'compatible', fetch: service({}).fetch }), { code: 'bad_request', message: '未填写地址' })
})

test('地址少写了 /v1 的，试过能通才这么说；自己写了版本的、别家的地址不去猜', async () => {
  const list = [200, { data: [{ id: 'a' }] }]
  const ask = (baseUrl, answers, vendor = 'compatible') => { const server = service(answers); return listRemoteModels({ vendor, baseUrl, fetch: server.fetch }).then(() => null, (err) => ({ err, asked: server.calls.map((c) => c.url) })) }
  // 没有这个地址的，有的回 404，有的照样回 200、正文里说一句
  for (const missing of [[404, '404 page not found'], [200, { error: 'Unexpected endpoint or method. (GET /models)' }]]) {
    const { err } = await ask('http://127.0.0.1:9', { 'http://127.0.0.1:9/models': missing, 'http://127.0.0.1:9/v1/models': list })
    assert.deepEqual([err.code, err.message, err.baseUrl], ['bad_request', '地址缺少 /v1，应为 http://127.0.0.1:9/v1', 'http://127.0.0.1:9/v1'])
  }
  assert.equal((await ask('http://127.0.0.1:9', {})).err.message, '此地址未提供模型列表')
  assert.deepEqual((await ask('http://127.0.0.1:9/api/v3', {})).asked, ['http://127.0.0.1:9/api/v3/models'])
  assert.deepEqual((await ask('https://mirror.invalid', {}, 'openai')).asked, ['https://mirror.invalid/models'])
})

test('走真的连接：本机起一个服务拉得到；没人听的端口是连不上；叫停就停', async () => {
  const server = http.createServer((req, res) => { if (req.url === '/v1/models') res.end('{"data":[{"id":"a"}]}') /* 别的地址一直不回 */ })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  after(() => { server.closeAllConnections(); server.close() })
  const at = `http://127.0.0.1:${server.address().port}`
  assert.deepEqual(await listRemoteModels({ vendor: 'compatible', baseUrl: `${at}/v1` }), [{ id: 'a', vision: null }])
  const stop = new AbortController(), reason = new Error('不拉了')
  setTimeout(() => stop.abort(reason), 30)
  await assert.rejects(listRemoteModels({ vendor: 'compatible', baseUrl: `${at}/slow`, signal: stop.signal }), (err) => err === reason)
  const closed = http.createServer()
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve))
  const { port } = closed.address()
  await new Promise((resolve) => closed.close(resolve))
  await assert.rejects(listRemoteModels({ vendor: 'compatible', baseUrl: `http://127.0.0.1:${port}/v1` }), { code: 'offline' })
})
