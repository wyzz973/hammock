/**
 * 档案能走好几家、没试过的、用户自己接的（profiles.mjs），和这会儿走哪一家、用哪把密钥（way.mjs、providers.mjs）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { THINKING_MODES } from '../../core/contract.mjs'
import { getConnector } from '../connectors/index.mjs'
import { SCREEN_LIMITS } from '../dialects/screen.mjs'
import { createUtteranceJudge } from '../judge.mjs'
import { listProfiles, listUserProfiles, loadProfile, profileFromUserModel, validateProfile, waysOf } from '../profiles.mjs'
import { describeProvider, knownSecrets, redactSecrets, resolveProvider } from '../providers.mjs'
import { rolesNow } from '../roles.mjs'
import { createScreenPlanner } from '../screen.mjs'
import { isolate, reply } from './helpers.mjs'

const PROXY = 'HAMMOCK_PROXY_BASE_URL=https://proxy.invalid/v1\nHAMMOCK_PROXY_KEY_A=fake-key-proxy-a\nHAMMOCK_PROXY_KEY_B=fake-key-proxy-b\n'
const keysFile = (keys) => JSON.stringify({ version: 1, keys: Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, { key }])) })
const LOCAL = { c_1: { vendor: 'compatible', name: '书房那台', baseUrl: 'http://127.0.0.1:9/v1' } }
const modelsFile = (models, connections = LOCAL) => JSON.stringify({ version: 1, connections, models: models.map((m) => ({ kind: 'model', capabilities: {}, tuning: {}, limits: {}, probed: {}, ...m })) })

const look = { seq: 1, at: 0, display: { id: 1, x: 0, y: 0, width: 100, height: 60 }, picture: { data: 'AAAA', width: 100, height: 60 }, front: null, controls: { elements: [], texts: [] } }
const now = { said: [{ text: '点一下' }], did: [], notes: [], look }

/** 假的服务：记下每次发到哪儿、带的什么，照给的状态依次回。 */
function service(...statuses) {
  const calls = []
  const fetch = async (url, { headers, body }) => {
    calls.push({ url, headers, body: JSON.parse(body) })
    const status = statuses.shift() ?? 200
    return new Response(status === 200 ? reply('none') : `{"error":{"message":"${status}"}}`, { status })
  }
  return { fetch, calls }
}
const ask = async (planner) => { for await (const _ of planner.ask({ now })) { /* 只看发了什么 */ } }

test('能走好几家的：配了反代就走反代，参数一样；只有官方密钥的走官方，不带多花钱的快档', async () => {
  const official = { url: 'https://api.openai.com/v1/responses', key: 'Bearer fake-key-openai-official', tier: undefined }
  const proxied = { url: 'https://proxy.invalid/v1/responses', key: 'Bearer fake-key-proxy-b', tier: 'fast' }
  for (const [secrets, expected] of [['OPENAI_API_KEY=fake-key-openai-official\n', official], [PROXY, proxied], [`${PROXY}OPENAI_API_KEY=fake-key-openai-official\n`, proxied]]) {
    await isolate({ secrets })
    const { fetch, calls } = service()
    await ask(await createScreenPlanner('gpt-6.1-terra', { fetch }))
    assert.deepEqual(calls.map(({ url, headers, body }) => ({ url, key: headers.Authorization, tier: body.service_tier })), [expected])
  }
})

test('一把密钥都没有：报的是它自己写的那一家缺什么；补上了，下一句就能用', async () => {
  const { dir } = await isolate()
  const { fetch, calls } = service()
  const planner = await createScreenPlanner('gpt-6.1-terra', { fetch })
  await assert.rejects(ask(planner), /provider proxy-openai 没有地址.*HAMMOCK_PROXY_BASE_URL/)
  await writeFile(join(dir, 'credentials.json'), keysFile({ openai: 'fake-key-openai-typed' }))
  await ask(planner)
  assert.deepEqual(calls.map((c) => c.headers.Authorization), ['Bearer fake-key-openai-typed'])
})

test('列出来的写着这会儿走哪一家：没配密钥的，是用户能自己去填的那一家', async () => {
  const at = async (secrets) => { await isolate({ secrets }); return Object.fromEntries((await listProfiles()).map((p) => [p.id, `${p.provider} ${p.tier}`])) }
  const bare = await at()
  assert.deepEqual([bare['gpt-6.1-terra'], bare['grok-4.7'], bare['deepseek-flash'], bare['claude-haiku-5-5']], ['openai untested', 'xai untested', 'deepseek runs', 'anthropic untested'])
  const proxied = await at(PROXY)
  assert.deepEqual([proxied['gpt-6.1-terra'], proxied['grok-4.7']], ['proxy-openai runs', 'proxy-xai runs'])
})

test('备选那条路：参数盖在原来的上面，写 null 的去掉；没试过的等久一些，试过的照旧', () => {
  const own = { id: 'x', provider: 'a', tier: 'runs', tuning: { thinking: 'low', extraBody: { fast: true } } }
  assert.deepEqual(waysOf({ ...own, alternatives: [{ provider: 'b', tuning: { extraBody: null, thinkTokens: 9 } }, { provider: 'c', tier: 'untested', model: 'y' }] }), [
    own,
    { ...own, provider: 'b', tuning: { thinking: 'low', extraBody: null, thinkTokens: 9 } },
    { ...own, provider: 'c', tier: 'untested', model: 'y', tuning: own.tuning, limits: { firstEventMs: 20_000, stallMs: 20_000, roundMs: 120_000, spotMs: 20_000, routeMs: 30_000 } },
  ])
  assert.equal(waysOf({ ...own, tier: 'untested', limits: { stallMs: 1 } })[0].limits.stallMs, 1, '自己写了的听它的')
})

test('试过的那六份等多久，一毫秒都没变', async () => {
  for (const id of ['deepseek-flash', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.3-astra', 'grok-4.20-non-reasoning', 'grok-4.7']) assert.equal(waysOf(await loadProfile(id))[0].limits, undefined, id)
  assert.deepEqual(SCREEN_LIMITS, { firstEventMs: 8000, stallMs: 5000, roundMs: 60_000, maxChars: 16_000, spotMs: 8000, routeMs: 12_000 })
})

test('内置的能力档案：要用的几份都在，连接器都有，思考的写法都认识；依据说明不带出来', async () => {
  const list = await listProfiles()
  const byId = Object.fromEntries(list.map((p) => [p.id, p]))
  for (const id of ['gpt-6.1-terra', 'gpt-6.3-astra', 'grok-4.20-non-reasoning', 'grok-4.7', 'deepseek-flash']) assert.ok(byId[id], `缺少档案 ${id}`)
  for (const p of list) {
    assert.ok(THINKING_MODES.includes(p.capabilities.thinking), p.id)
    assert.ok(Object.keys(p).every((k) => !k.startsWith('_')), `${p.id} 暴露了内部字段`)
    assert.ok(getConnector(p.connector), p.id)
  }
  assert.deepEqual(['deepseek-flash', 'grok-4.20-non-reasoning', 'gpt-6.3-astra'].map((id) => byId[id].capabilities.thinking), ['switchable', 'none', 'always'])
  assert.equal((await loadProfile('deepseek-flash')).capabilities.vision, true)
  await assert.rejects(loadProfile('nope'), /没有这个能力档案/)
})

test('档案写错了就报是哪一份、错在哪儿', async () => {
  const good = await loadProfile('gpt-6.1-terra')
  const wrong = (more) => () => validateProfile({ ...good, ...more }, 'x.json')
  assert.throws(wrong({ alternatives: [{ tuning: {} }] }), /x\.json.*alternatives.*provider/)
  assert.throws(wrong({ alternatives: [{ provider: 'openai', capabilities: { coordSpace: 'norm-1' } }] }), /不能写 capabilities/)
  assert.throws(wrong({ alternatives: [{ provider: 'openai', tier: 'great' }] }), /tier 不对/)
  assert.throws(wrong({ limits: { stallMs: 0 } }), /limits\.stallMs 不对/)
  assert.throws(wrong({ capabilities: { ...good.capabilities, thinking: undefined } }), /capabilities 缺少 thinking/)
  const dir = await mkdtemp(join(tmpdir(), 'hammock-profiles-'))
  try {
    await writeFile(join(dir, 'x.json'), JSON.stringify({ ...good, capabilities: { ...good.capabilities, thinking: 'sometimes' } }))
    await assert.rejects(listProfiles({ dir }), /x\.json.*thinking 不对/)
  } finally { await rm(dir, { recursive: true, force: true }) }
  assert.doesNotThrow(wrong({ tier: 'untested', limits: { stallMs: 9000 } }))
})

test('密钥被拒了：不自己重发；下一次重新去取，他换过的那把就用上了。别的错不重取', async () => {
  const { dir } = await isolate({ files: { 'credentials.json': keysFile({ openai: 'fake-key-openai-old' }) } })
  for (const [status, second] of [[401, 'fake-key-openai-new'], [403, 'fake-key-openai-new'], [402, 'fake-key-openai-old'], [500, 'fake-key-openai-old']]) {
    await writeFile(join(dir, 'credentials.json'), keysFile({ openai: 'fake-key-openai-old' }))
    const { fetch, calls } = service(status)
    const planner = await createScreenPlanner('gpt-6.1-terra', { fetch })
    await assert.rejects(ask(planner), { status })
    await writeFile(join(dir, 'credentials.json'), keysFile({ openai: 'fake-key-openai-new' }))
    await ask(planner)
    assert.deepEqual(calls.map((c) => c.headers.Authorization), ['Bearer fake-key-openai-old', `Bearer ${second}`], String(status))
  }
})

test('一句话的判定也一样：缺密钥建的时候就说；被拒了，下一句重新取', async () => {
  const { dir } = await isolate()
  await assert.rejects(createUtteranceJudge('deepseek-flash'), /provider deepseek 没有密钥/)
  await writeFile(join(dir, 'credentials.json'), keysFile({ deepseek: 'fake-key-deepseek-old' }))
  const { fetch, calls } = service(401)
  const judge = await createUtteranceJudge('deepseek-flash', { fetch })
  await judge('打开备忘录')
  await writeFile(join(dir, 'credentials.json'), keysFile({ deepseek: 'fake-key-deepseek-new' }))
  await judge('打开备忘录')
  assert.deepEqual(calls.map((c) => c.headers.Authorization), ['Bearer fake-key-deepseek-old', 'Bearer fake-key-deepseek-new'])
})

test('设置里填的密钥排在最前面，配官方的地址用：别处写的地址是给别处那把密钥的，不混', async () => {
  await isolate({
    secrets: 'OPENAI_API_KEY=fake-key-openai-file\nOPENAI_BASE_URL=https://mirror.invalid/v1\nDASHSCOPE_API_KEY=fake-key-bailian-file\n',
    config: { api_key: 'fake-key-deepseek-config', base_url: 'https://mirror.invalid/v1' },
    files: { 'credentials.json': keysFile({ openai: 'fake-key-openai-typed', deepseek: 'fake-key-deepseek-typed', 'proxy-openai': 'fake-key-proxy-typed' }) },
  })
  const got = async (name) => { const { baseUrl, apiKey, keySource } = await resolveProvider(name); return [baseUrl, apiKey, keySource] }
  assert.deepEqual(await got('openai'), ['https://api.openai.com/v1', 'fake-key-openai-typed', 'credentials.json'])
  assert.deepEqual(await got('deepseek'), ['https://api.deepseek.com/v1', 'fake-key-deepseek-typed', 'credentials.json'])
  assert.deepEqual(await got('qwen'), ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'fake-key-bailian-file', 'secrets.env:DASHSCOPE_API_KEY'])
  await assert.rejects(got('proxy-openai'), /没有地址/, '反代的地址只写在 secrets.env 里，设置里填不了')
  const all = await knownSecrets()
  for (const key of ['fake-key-openai-typed', 'fake-key-deepseek-typed', 'fake-key-openai-file', 'fake-key-deepseek-config']) assert.ok(all.includes(key), `${key} 要抹得掉`)
})

test('用户自己接的服务：地址从 models.json 来，密钥可以没有，没有就一个字都不带', async () => {
  const files = { 'models.json': modelsFile([{ id: 'm_1', connection: 'c_1', model: 'some-vl', label: '看图的' }]) }
  const { dir } = await isolate({ files })
  assert.deepEqual(await resolveProvider('c_1'), { name: 'c_1', baseUrl: 'http://127.0.0.1:9/v1', apiKey: null, keySource: 'none' })
  assert.equal((await describeProvider('c_1')).hasKey, false)
  await assert.rejects(resolveProvider('c_gone'), /未知的 provider：c_gone/)
  const { fetch, calls } = service()
  await ask(await createScreenPlanner('m_1', { fetch }))
  await writeFile(join(dir, 'credentials.json'), keysFile({ c_1: 'fake-key-study-room' }))
  await ask(await createScreenPlanner('m_1', { fetch }))
  assert.deepEqual(calls.map(({ url, headers, body }) => [url, headers.Authorization, body.model]), [
    ['http://127.0.0.1:9/v1/chat/completions', undefined, 'some-vl'], ['http://127.0.0.1:9/v1/chat/completions', 'Bearer fake-key-study-room', 'some-vl'],
  ])
})

test('用户自己的模型补成档案：同一家有现成的照现成的，没有的照那一家的习惯；测出来的盖在上面', () => {
  const make = (connection, model, more = {}, vendor = connection) => profileFromUserModel({ id: 'm_1', connection, model, ...more }, { vendor })
  const flash = make('deepseek', 'deepseek-flash')
  assert.deepEqual([flash.id, flash.label, flash.tier, flash.limits], ['m_1', 'deepseek-flash', 'runs', {}], '是跑过的那个，就不用另外放宽')
  const kimi = make('moonshot', 'kimi-k3')
  assert.deepEqual([kimi.connector, kimi.vendor, kimi.tuning.thinking, kimi.tuning.thinkTokens, kimi.capabilities.thinking, kimi.tier], ['openai-chat', 'moonshot', 'low', 2000, 'always', 'untested'])
  assert.equal(make('gemini', 'gemini-9').capabilities.coordSpace, 'norm-1000')
  assert.equal(make('openai', 'gpt-6.1-terra').tuning.extraBody, null, '有好几家的，取这一家那条路的')
  const mine = make('c_1', 'some-vl', { label: '看图的', capabilities: { coordSpace: 'norm-1000', thinking: 'none' }, tuning: { thinking: 'default', precise: true }, limits: { stallMs: 1234 } }, 'compatible')
  assert.deepEqual([mine.label, mine.provider, mine.capabilities.coordSpace, mine.tuning, mine.limits.stallMs, mine.limits.firstEventMs], ['看图的', 'c_1', 'norm-1000', { thinking: 'default', precise: true }, 1234, 60_000])
  assert.equal(make('c_1', 'x', {}, 'proxy-openai'), null)
  assert.equal(make('moss', 'x'), null, '只管听写、对话的那几家，看不了屏幕')
  assert.equal(profileFromUserModel({ id: 'm_1', connection: 'c_gone', model: 'x' }), null)
})

test('models.json 里写坏的一条不耽误别的，多写了不认识的键也照用；连接没了的、听写的不算基础模型', async () => {
  const files = { 'models.json': modelsFile([
    { id: 'm_ok', connection: 'c_1', model: 'a', label: '好的', capabilities: { cache: 'none' }, tuning: { imageDetail: 'high' } }, { id: 'm_bad', connection: 'c_1', model: 'b', label: '坏的', capabilities: { coordSpace: 'miles' } },
    { id: 'm_gone', connection: 'c_9', model: 'c', label: '没了' }, { id: 'm_ear', kind: 'ear', connection: 'c_1', model: 'd', label: '听写' },
  ]) }
  await isolate({ files })
  assert.deepEqual(listUserProfiles().map((p) => p.id), ['m_ok'])
  assert.equal((await loadProfile('m_ok')).label, '好的')
  await assert.rejects(loadProfile('m_bad'), /m_bad（models\.json）.*coordSpace/)
  for (const id of ['m_gone', 'm_ear', 'm_none']) await assert.rejects(loadProfile(id), new RegExp(`没有这个能力档案：${id}`))
})

test('设置、环境变量、密钥、自己接的模型合在一起：三个角色是谁', async () => {
  const using = async (settings, env = {}) => Object.values(await rolesNow(settings, { ...process.env, ...env })).map((r) => r.using)
  await isolate({ secrets: PROXY, config: { api_key: 'fake-key-deepseek' }, files: { 'models.json': modelsFile([{ id: 'm_1', connection: 'c_1', model: 'a', label: '自己的' }]) } })
  assert.deepEqual(await using({}), ['deepseek-flash', 'gpt-6.1-terra', 'gpt-6.1-terra'])
  assert.deepEqual(await using({ screenCarefulProfile: 'off' }), ['deepseek-flash', null, null], '写了不用，和没写是两回事')
  assert.deepEqual(await using({ screenProfile: 'm_1' }), ['m_1', 'gpt-6.1-terra', 'gpt-6.1-terra'])
  assert.deepEqual(await using({ screenProfile: 'gpt-6.1-terra' }, { HAMMOCK_SCREEN_PROFILE: 'grok-4.7', HAMMOCK_SCREEN_CAREFUL: 'off' }), ['grok-4.7', null, 'deepseek-flash'], '环境变量优先')
  await isolate({ files: { 'credentials.json': keysFile({ openai: 'fake-key-openai-typed', deepseek: 'fake-key-deepseek' }) } })
  assert.deepEqual(await using({}), ['deepseek-flash', null, null], '官方的密钥不会让画面自动多发一家')
})

test('credentials.json 读不懂、不在了：当没有，接着按原来的次序找', async () => {
  const { dir } = await isolate({ secrets: 'OPENAI_API_KEY=fake-key-openai-file\n', files: { 'credentials.json': '{ 坏的' } })
  assert.equal((await resolveProvider('openai')).keySource, 'secrets.env:OPENAI_API_KEY')
  await rm(join(dir, 'credentials.json'))
  assert.equal((await resolveProvider('openai')).keySource, 'secrets.env:OPENAI_API_KEY')
})

test('谷歌新发的那种密钥，日志里也抹得掉', () => {
  assert.equal(redactSecrets('key=AQ.fake_fake_fake_fake_fake_00'), 'key=«redacted»')
})
