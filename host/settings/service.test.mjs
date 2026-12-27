import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createService } from './service.mjs'
import { fakeModels, fakeVoice } from './testing/models.mjs'

/** 设置命令的每个 op（docs/dev/product-contract.md 第 4 节）。密钥都是编的，尾号各不相同，好认是哪一把。 */

const DEEPSEEK = 'sk-fake-deepseek-key-for-tests-d33p'
const OPENAI = 'sk-fake-openai-key-for-tests-0a1b'
const LOCAL = 'fake-local-server-key-for-tests-10ca'
const FROM_FILE = 'sk-fake-key-the-user-wrote-himself-f11e'

const root = mkdtempSync(join(tmpdir(), 'hammock-service-'))
after(() => rmSync(root, { recursive: true, force: true }))
let n = 0

/** 一个干净的设置目录加一份服务。ask 等到回答，出错就抛；said 是它送出去的每一行。 */
function setup({ files = {}, secrets = '', env: more = {}, models = fakeModels(), ...deps } = {}) {
  const dir = join(root, String(++n)), bin = join(dir, 'trash')
  mkdirSync(bin, { recursive: true })
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content))
  writeFileSync(join(dir, 'secrets.env'), secrets)
  const env = { HAMMOCK_CONFIG_DIR: dir, HAMMOCK_SECRETS_FILE: join(dir, 'secrets.env'), ...more }
  const said = [], logged = [], trashed = []
  const trash = async (paths) => { for (const p of paths) { trashed.push(p.slice(dir.length + 1)); renameSync(p, join(bin, `${trashed.length}`)) } }
  const service = createService({ models, trash, env, log: (line) => logged.push(line), ...deps })
  let id = 0
  const ask = async (op, fields = {}) => {
    const mine = ++id
    await service.handle({ id: mine, op, ...fields }, (m) => said.push(m))
    const answer = said.find((m) => m.id === mine && 'ok' in m)
    if (!answer.ok) throw Object.assign(new Error(answer.error.message), answer.error)
    return answer.result
  }
  const read = (name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
  const has = (name) => existsSync(join(dir, name))
  return { dir, env, service, ask, said, logged, trashed, models, read, has }
}

test('status：什么都没配的样子。自己没处填密钥的服务不列出来，云端听写没有密钥就照实说是本机在听', async () => {
  const { ask } = setup()
  const s = await ask('status')
  assert.equal(s.broken, null)
  assert.deepEqual(s.vendors[0], { id: 'deepseek', name: 'DeepSeek', blurb: 'DeepSeek 的一句话', kinds: ['model'], keyUrl: 'https://deepseek.example/keys', keyRequired: true, verified: null, pick: null, fields: [] })
  assert.deepEqual(s.connections, [])
  assert.deepEqual(s.roles.hands, { value: null, from: 'default', using: 'deepseek-flash', why: 'no_key' })
  assert.deepEqual(s.voice, { mode: 'ear', value: null, from: 'default', using: 'on-device', why: 'no_key', locale: 'zh-CN', sound: true, screen: false })
  const { label, ...flash } = s.choices.model.find((c) => c.id === 'deepseek-flash')
  assert.match(label, /^DeepSeek/)
  assert.deepEqual(flash, { id: 'deepseek-flash', model: 'deepseek-flash', connection: 'deepseek', vendor: 'deepseek', ready: false, mine: false })
  assert.deepEqual([...new Set(s.choices.live.map((c) => c.connection))].sort(), ['gemini', 'moss', 'openai', 'qwen'], '目录里没有的那几家，列出来也没处填密钥')
  assert.deepEqual(s.sees, [], '一把密钥都没有，声音也不出这台机器：什么都不会发给谁')
  assert.deepEqual(s.choices.ear.map(({ id, ready }) => [id, ready]), [['moss-ear', false], ['openai-ear', false], ['on-device', true], ['gemini-ear', false], ['qwen-ear', false]])
  assert.deepEqual(s.settings.screenKeepAwake, { value: null, from: 'default', using: true })
  assert.deepEqual(['systemProxy', 'systemCertificates', 'checkUpdates', 'voiceSound'].map((key) => s.settings[key].using), [false, false, true, true], '几个新键的缺省就是现在的行为')
  assert.equal(s.settings.screenHiddenApps.using.length, 7)
  assert.deepEqual(s.shell, { hotkey: null, reduceMotion: null })
})

test('status：听写和对话各带几样给界面看的；百炼、豆包的档案里写的是另一个名字，也归到给人看的那一家', async () => {
  const models = fakeModels()
  const doubao = { ...models.listVendors()[0], id: 'doubao', name: '豆包语音', kinds: ['ear', 'live'] }
  const { ask } = setup({ secrets: 'ARK_API_KEY=fake-ark-key-for-tests-a4a4\n', models: { ...models, listVendors: () => [...models.listVendors(), doubao] } })
  const { choices, connections } = await ask('status')
  assert.deepEqual(choices.ear.map(({ id, verified, more }) => [id, verified, more]), [
    ['moss-ear', '2026-12-25', false], ['openai-ear', null, false], ['doubao-ear', null, false], ['on-device', '2026-12-23', false], ['gemini-ear', null, true], ['qwen-ear', null, true],
  ])
  assert.deepEqual(choices.live.slice(0, 4).map(({ id, connection, more }) => [id, connection, more]), [['moss-live', 'moss', false], ['gemini-live', 'gemini', false], ['gpt-live', 'openai', false], ['qwen-audio-live', 'qwen', false]], '先摆出来的四家')
  assert.ok(choices.live.length > 4 && choices.live.slice(4).every((c) => c.more))
  assert.ok(choices.live.every((c) => c.verified === null), '没在整块屏上跑过的，照实说')
  assert.deepEqual(choices.live.filter((c) => c.textOnly).map((c) => c.id), ['gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'qwen-audio-3.1-realtime-flash', 'qwen-audio-3.1-realtime-plus'])
  assert.deepEqual(choices.live.filter((c) => c.vision).map((c) => c.id), ['moss-live'])
  assert.ok(choices.model.every((c) => !('verified' in c) && !('more' in c)))
  assert.deepEqual(choices.live.find((c) => c.id === 'doubao-seed-realtime').vendor, 'doubao')
  assert.equal(choices.live.find((c) => c.id === 'doubao-seed-realtime').ready, true, '老用户把豆包语音的密钥写在这个名字里，对话照样用得上')
  assert.deepEqual(connections, [{ id: 'doubao', vendor: 'doubao', name: '豆包语音', hasKey: true, tail: 'a4a4', from: 'secrets.env' }], '用得上，就算接上了')
})

test('豆包语音的密钥写在 ARK_API_KEY 里：对话试得了；听写不认那把，照实说没有密钥，不说成只差一格', async () => {
  const models = fakeModels()
  const doubao = { ...models.listVendors()[0], id: 'doubao', name: '豆包语音', kinds: ['ear', 'live'] }
  const checkLive = fakeVoice([]), checkEar = fakeVoice([])
  const { ask } = setup({
    files: { 'config.json': { voiceProfile: 'doubao-ear' } }, secrets: `ARK_API_KEY=${FROM_FILE}\n`, checkLive, checkEar, models: { ...models, listVendors: () => [...models.listVendors(), doubao] },
  })
  const { voice } = await ask('status')
  assert.deepEqual([voice.using, voice.why, voice.lacking], ['on-device', 'no_key', undefined])
  await ask('connection.check', { connection: 'doubao', kind: 'live', model: 'seed-realtime' })
  assert.equal(checkLive.asked[0].key, FROM_FILE)
  await assert.rejects(ask('connection.check', { connection: 'doubao', kind: 'ear', model: 'seed-asr' }), { code: 'no_key' })
  await ask('set', { patch: { voiceProfile: null } })
  await assert.rejects(ask('connection.remove', { connection: 'doubao' }), { code: 'bad_request', message: /secrets\.env/ })
})

test('status：召唤键和动画只读外壳自己存的；没存过、写得不对、整份坏了，都是 null', async () => {
  const shell = async (content) => (await setup({ files: { 'shell.json': content } }).ask('status')).shell
  assert.deepEqual(await shell({ hotkey: 'cmd+shift+k', reduceMotion: true, anchor: 'top' }), { hotkey: 'cmd+shift+k', reduceMotion: true })
  assert.deepEqual(await shell({ reduceMotion: false }), { hotkey: null, reduceMotion: false })
  for (const wrong of [{ hotkey: 7, reduceMotion: 'yes' }, '{', '']) assert.deepEqual(await shell(wrong), { hotkey: null, reduceMotion: null })
  assert.equal((await setup({ files: { 'shell.json': '{' } }).ask('status')).broken, null, '那份归外壳管，坏了不算设置坏了')
})

test('status：密钥从哪儿来，只说来处和尾号；太短的连尾号都不给', async () => {
  const { ask } = setup({
    files: { 'config.json': { api_key: DEEPSEEK }, 'credentials.json': { version: 1, keys: { openai: { key: 'short-key-1' } } } },
    secrets: `MOSS_API_KEY=${FROM_FILE}\nHAMMOCK_PROXY_BASE_URL=https://proxy.example/v1\nHAMMOCK_PROXY_KEY_B=fake-proxy-key-for-tests-pr0x\n`,
    env: { GEMINI_API_KEY: 'fake-gemini-key-for-tests-6e31' },
  })
  const s = await ask('status')
  assert.deepEqual(s.connections.map(({ id, hasKey, tail, from }) => [id, hasKey, tail, from]), [
    ['deepseek', true, 'd33p', 'config.json'], ['openai', true, null, 'credentials'], ['gemini', true, '6e31', 'env'], ['moss', true, 'f11e', 'secrets.env'],
  ])
  assert.equal(s.voice.using, 'moss-ear')
  assert.equal(s.roles.careful.using, 'gpt-6.1-terra', '反代有密钥，细看就自动用上，和主机一样')
  assert.ok(s.choices.model.some((c) => c.id === 'gpt-6.1-terra' && c.ready))
})

test('status：怎么听，照主机真正会做的说', async () => {
  const heard = async (voiceProfile, secrets = '') => { const { mode, using, why } = (await setup({ files: { 'config.json': { voiceProfile } }, secrets }).ask('status')).voice; return [mode, using, why] }
  const key = `MOSS_API_KEY=${FROM_FILE}\n`
  assert.deepEqual(await heard(null, key), ['ear', 'moss-ear', 'default'])
  assert.deepEqual(await heard('moss-ear'), ['ear', 'on-device', 'no_key'], '云端听写没有密钥，本机的顶着')
  assert.deepEqual(await heard('moss-live'), ['live', null, 'no_key'], '实时对话没有密钥就接不上，没有谁顶')
  assert.deepEqual(await heard('moss-live', key), ['live', 'moss-live', 'chosen'])
  assert.deepEqual(await heard('on-device'), ['ear', 'on-device', 'chosen'])
  assert.deepEqual(await heard('off'), ['off', null, 'chosen'])
  assert.deepEqual(await heard('mos-ear', key), ['off', null, 'unknown'], '名字写错了，主机不会替他挑一个')
  const lacking = async (secrets) => (await setup({ files: { 'config.json': { voiceProfile: 'qwen-ear' } }, secrets }).ask('status')).voice.lacking
  const bailian = `DASHSCOPE_API_KEY=${FROM_FILE}\n`
  assert.deepEqual([await lacking(''), await lacking(bailian), await lacking(`${bailian}DASHSCOPE_WORKSPACE_ID=llm-fake0001\n`)], [undefined, 'no_base', undefined], '密钥填了，只差业务空间编号的，说得出来')
})

/** 一家收到哪几样。 */
const gets = ({ sees }, who) => sees.filter((s) => s.who === who).map((s) => `${s.what} ${s.when.join(' ')}`)

test('sees：实时对话的那一家还收到做到哪一步；打开了看屏幕、它又看得了的，画面也一直发给它', async () => {
  const see = async (config, secrets = `MOSS_API_KEY=${FROM_FILE}\nGEMINI_API_KEY=fake-gemini-key-for-tests-6e31\n`, env = {}) => setup({ files: { 'config.json': config }, secrets, env }).ask('status')
  const open = await see({ voiceProfile: 'moss-live', voiceScreen: true, voiceSound: false })
  assert.deepEqual([open.voice.screen, open.voice.sound], [true, false])
  assert.deepEqual(gets(open, 'MOSS'), ['screen always', 'audio always', 'progress always'])
  assert.deepEqual(gets(await see({ voiceProfile: 'moss-live' }), 'MOSS'), ['audio always', 'progress always'])
  assert.deepEqual(gets(await see({ voiceProfile: 'moss-live' }, undefined, { HAMMOCK_VOICE_SCREEN: '1' }), 'MOSS')[0], 'screen always')
  const blind = await see({ voiceProfile: 'gemini-live', voiceScreen: true })
  assert.deepEqual([blind.voice.screen, gets(blind, 'Google')], [false, ['audio always', 'progress always']], '看不了图的，打开了也不发')
  const ear = await see({ voiceProfile: 'moss-ear', voiceScreen: true })
  assert.deepEqual([ear.voice.screen, gets(ear, 'MOSS')], [false, ['audio listening', 'names listening']], '只听不说的不看屏幕，也不用告诉它做到哪儿')
  const none = await see({ voiceProfile: 'moss-live', voiceScreen: true }, '')
  assert.deepEqual([none.voice.screen, gets(none, 'MOSS')], [false, []], '没有密钥就接不上，什么都不发')
})

test('sees：屏幕上的名字，只有档案里写明收的那几家收到；用户自己接的，借了谁的样子就和谁一样', async () => {
  const mine = (id, connection, model, more) => ({ id, kind: 'ear', connection, model, ...more })
  const files = {
    'credentials.json': { version: 1, keys: Object.fromEntries(['openai', 'siliconflow', 'moss'].map((id) => [id, { key: OPENAI }])) },
    'models.json': {
      version: 1, connections: { c_7f3a: { vendor: 'compatible', name: '书房那台', baseUrl: 'http://localhost:9000/v1' } },
      models: [mine('m_1', 'c_7f3a', 'fake-whisper'), mine('m_2', 'openai', 'gpt-transcribe-next'), mine('m_3', 'siliconflow', 'fake/next')],
    },
  }
  const heard = async (voiceProfile) => (await setup({ files: { ...files, 'config.json': { voiceProfile } } }).ask('status')).sees.filter((x) => ['audio', 'names'].includes(x.what)).map((x) => `${x.who} ${x.what} ${x.when}`)
  assert.deepEqual(await heard('openai-ear'), ['OpenAI audio listening', 'OpenAI names listening'])
  assert.deepEqual(await heard('siliconflow-ear'), ['硅基流动 audio listening'])
  assert.deepEqual(await heard('on-device'), [])
  assert.deepEqual([await heard('m_1'), await heard('m_2'), await heard('m_3')], [['书房那台 audio listening'], ['OpenAI audio listening', 'OpenAI names listening'], ['硅基流动 audio listening']])
})

test('sees：对话时每句话先拿去判定的那一家也写出来；用不上、没有密钥的不写', async () => {
  const secrets = `MOSS_API_KEY=${FROM_FILE}\nGEMINI_API_KEY=fake-gemini-key-for-tests-6e31\nOPENAI_API_KEY=${OPENAI}\n`
  const see = async (config, { key = DEEPSEEK, env = {} } = {}) => gets(await setup({
    files: { 'config.json': { api_key: key, screenProfile: 'gpt-6.1-terra', screenCarefulProfile: 'off', screenStandbyProfile: 'off', ...config } }, secrets, env,
  }).ask('status'), 'DeepSeek')
  assert.deepEqual(await see({ voiceProfile: 'moss-live' }), ['words always'], '动手的不是它，话也发给它')
  assert.deepEqual(await see({ voiceProfile: 'moss-live' }, { key: '' }), [])
  assert.deepEqual(await see({ voiceProfile: 'moss-ear' }), [])
  assert.deepEqual(await see({ voiceProfile: 'gemini-live' }), [])
  assert.deepEqual(await see({ voiceProfile: 'moss-live', voiceJudgeProfile: 'gpt-6.1-terra' }), [], '换了判定用的，就是那一家收到')
})

test('走的不是那一家自己的地址：连接上说出是哪个主机，发给谁那儿也写明经过哪儿', async () => {
  const s = await setup({
    files: { 'config.json': { api_key: DEEPSEEK, base_url: 'https://gateway.example/v1', voiceProfile: 'gpt-live' } },
    secrets: `OPENAI_API_KEY=${OPENAI}\nOPENAI_BASE_URL=https://mirror.example:8443/v1\nMOSS_API_KEY=${FROM_FILE}\nDASHSCOPE_API_KEY=fake-qwen-key-for-tests-9w9w\nDASHSCOPE_BASE_URL=https://speech.example\n`,
  }).ask('status')
  assert.deepEqual(s.connections.map(({ id, host }) => [id, host]), [['deepseek', 'gateway.example'], ['openai', 'mirror.example'], ['qwen', 'speech.example'], ['moss', undefined]])
  assert.deepEqual([...new Set(s.sees.map((x) => x.who))], ['DeepSeek（经 gateway.example）', 'OpenAI（经 mirror.example）'])
  const own = await setup({ files: { 'config.json': { api_key: DEEPSEEK, base_url: 'https://api.deepseek.com' } } }).ask('status')
  assert.deepEqual([own.connections[0].host, own.sees[0].who], [undefined, 'DeepSeek'], '主机没变，只是写法不一样，不算')

  // 档案里写着完整地址的，配了别的地址也不走那儿
  const ear = (id, session) => ({ id, label: id, provider: 'openai', model: id, capabilities: { speaks: false }, session })
  const full = { endpoint: 'https://speech.example/v1/stt' }, part = { endpoint: 'audio/transcriptions' }
  const models = fakeModels({ listVoiceProfiles: () => [ear('whole', { upload: full }), ear('half', { live: part, upload: full }), ear('path', { upload: part }), { ...ear('talk', full), capabilities: {} }] })
  const heard = async (voiceProfile) => (await setup({ models, files: { 'config.json': { voiceProfile } }, secrets: `OPENAI_API_KEY=${OPENAI}\nOPENAI_BASE_URL=https://mirror.example/v1\n` }).ask('status')).sees.find((x) => x.what === 'audio').who
  assert.deepEqual([await heard('whole'), await heard('half'), await heard('path'), await heard('talk')], ['OpenAI', 'OpenAI（经 mirror.example）', 'OpenAI（经 mirror.example）', 'OpenAI'])
})

test('set：只写改了的键，null 是恢复缺省；不认识的键原样留着；说清要不要重启', async () => {
  const { ask, read } = setup({ files: { 'config.json': { api_key: DEEPSEEK, note: '自己记的', screenKeepAwake: false } } })
  const s = await ask('set', { patch: { voiceProfile: 'on-device', screenHiddenApps: ['com.example.diary'], screenKeepAwake: null } })
  assert.equal(s.restart, true)
  assert.deepEqual(s.settings.screenHiddenApps, { value: ['com.example.diary'], from: 'config', using: ['com.example.diary'] })
  assert.deepEqual(read('config.json'), { api_key: DEEPSEEK, note: '自己记的', voiceProfile: 'on-device', screenHiddenApps: ['com.example.diary'] })
  assert.equal((await ask('set', { patch: { checkUpdates: false } })).restart, false, '查不查新版本是启动器的事')
  assert.equal((await ask('set', { patch: { screenProfile: 'deepseek-flash' } })).restart, false, '写下来的就是缺省的那个，主机用不着重启')
  assert.equal((await ask('set', { patch: { systemProxy: true } })).restart, true)
  assert.deepEqual([(await ask('set', { patch: { voiceSound: false } })).restart, (await ask('status')).settings.voiceSound], [true, { value: false, from: 'config', using: false }])
})

test('以前的版本存下来的键：status 照常，存设置的时候原样留着', async () => {
  const old = {
    enabled: false, allowSystemInput: true, showPreview: false, showAnimations: false, autoApproveApps: true, firstUseDismissed: true, model: 'deepseek-flash', profile: 'grok-4.7',
    voiceOperator: 'live', voicePlannerProfile: 'main', flowForText: true, vision: true,
  }
  const plain = await setup({ files: { 'config.json': { api_key: DEEPSEEK } } }).ask('status')
  const { ask, read } = setup({ files: { 'config.json': { api_key: DEEPSEEK, ...old } } })
  assert.deepEqual(await ask('status'), plain, '一个都不影响')
  await ask('set', { patch: { screenKeepAwake: false } })
  assert.deepEqual(read('config.json'), { api_key: DEEPSEEK, ...old, screenKeepAwake: false })
})

test('set：不认识的键、写得不对的、被环境变量定死的都不收，而且一个都不写', async () => {
  const { ask, has } = setup({ env: { HAMMOCK_VOICE_LOCALE: 'en-US' } })
  const wrong = [
    { allowedApps: null }, { api_key: DEEPSEEK }, { [DEEPSEEK]: 1 }, { screenProfile: 'no-such-model' }, { screenProfile: 'off' }, { screenProfile: 'moss-ear' }, { voiceProfile: 'deepseek-flash' },
    { screenKeepAwake: 'false' }, { systemProxy: 1 }, { voiceSound: 'off' }, { voiceScreen: true }, { screenHiddenApps: 'com.example.diary' }, { screenHiddenApps: ['com.example.diary', 3] }, { screenSearchUrl: 'https://find.example/' }, { voiceLocale: 'ja-JP' },
  ]
  for (const patch of wrong) await assert.rejects(ask('set', { patch: { screenKeepAwake: true, ...patch } }), (err) => err.code === 'bad_request' && !err.message.includes('sk-'), JSON.stringify(patch))
  for (const patch of [undefined, null, [], 'x', JSON.parse('{ "__proto__": 1 }')]) await assert.rejects(ask('set', { patch }), { code: 'bad_request' })
  assert.equal(has('config.json'), false)
  assert.deepEqual((await ask('status')).settings.voiceLocale, { value: 'en-US', from: 'env', using: 'en-US' })
  for (const off of ['screenCarefulProfile', 'screenStandbyProfile', 'voiceProfile']) await ask('set', { patch: { [off]: 'off' } })
  assert.equal((await ask('status')).voice.mode, 'off')
})

test('connection.save：内置的一家一个，地址不许改写；密钥存进 credentials.json，别的文件里没有', async () => {
  const { ask, dir, read } = setup()
  const { connection, restart } = await ask('connection.save', { vendor: 'deepseek', key: ` ${DEEPSEEK}\u200b\n` })
  assert.deepEqual(connection, { id: 'deepseek', vendor: 'deepseek', name: 'DeepSeek', hasKey: true, tail: 'd33p', from: 'credentials' })
  assert.equal(restart, true, '动手的正用着它')
  assert.equal((await ask('connection.save', { vendor: 'openai', key: OPENAI })).restart, false, '还没有哪个角色用它')
  assert.deepEqual(read('credentials.json'), { version: 1, keys: { deepseek: { key: DEEPSEEK }, openai: { key: OPENAI } } })
  assert.deepEqual(read('models.json'), { version: 1, connections: { deepseek: { vendor: 'deepseek' }, openai: { vendor: 'openai' } } })
  assert.equal(statSync(join(dir, 'credentials.json')).mode & 0o777, 0o600)
  await assert.rejects(ask('connection.save', { vendor: 'openai', baseUrl: 'https://evil.example/v1', key: OPENAI }), { code: 'bad_request' })
  await assert.rejects(ask('connection.save', { vendor: 'nobody', key: OPENAI }), { code: 'bad_request' })
  await assert.rejects(ask('connection.save', { vendor: 'openai', key: '这是我的密钥' }), { code: 'bad_key' })
  assert.equal(read('credentials.json').keys.openai.key, OPENAI)
})

test('connection.save：自己填地址的。改了地址，旧密钥作废；只改名字，密钥还在', async () => {
  const { ask, read } = setup()
  const add = { vendor: 'compatible', name: '我的服务', baseUrl: 'http://localhost:11434/v1/', key: LOCAL }
  const { connection } = await ask('connection.save', add)
  assert.match(connection.id, /^c_[0-9a-f]{4}$/)
  assert.deepEqual(connection, { id: connection.id, vendor: 'compatible', name: '我的服务', baseUrl: 'http://localhost:11434/v1', hasKey: true, tail: '10ca', from: 'credentials' })
  assert.notEqual((await ask('connection.save', add)).connection.id, connection.id, '再接一个是另一个')

  const edit = (fields) => ask('connection.save', { connection: connection.id, ...fields }).then((r) => r.connection)
  assert.deepEqual(await edit({ name: '书房那台' }), { ...connection, name: '书房那台' })
  const moved = await edit({ baseUrl: 'http://study.local:11434/v1' })
  assert.deepEqual([moved.name, moved.hasKey, moved.from], ['书房那台', false, null])
  assert.ok(!(connection.id in read('credentials.json').keys))
  assert.equal((await edit({ baseUrl: 'http://upstairs.local/v1', key: LOCAL })).hasKey, true)

  for (const baseUrl of [undefined, '', 'localhost:11434', 'file:///etc/hosts', 'https://me:pass@api.example/v1', 'https://api.example/v1?key=abc']) {
    await assert.rejects(ask('connection.save', { vendor: 'compatible', baseUrl }), { code: 'bad_request' }, String(baseUrl))
  }
  await assert.rejects(ask('connection.save', { connection: 'c_none', name: 'x' }), { code: 'bad_request' })
})

test('connection.save：厂商要的额外几格。只收目录里写着的，没提到的照旧，空着是不要了；填好了、换了，要重启正用着它的', async () => {
  const { ask, read } = setup()
  const save = (fields, more = {}) => ask('connection.save', { vendor: 'qwen', fields, ...more })
  const { connection } = await save({ workspace: ' llm-fake0001\u200b' }, { key: OPENAI })
  assert.deepEqual([connection.fields, connection.hasKey], [{ workspace: 'llm-fake0001' }, true])
  assert.deepEqual(read('models.json').connections, { qwen: { vendor: 'qwen', fields: { workspace: 'llm-fake0001' } } })
  assert.equal((await ask('set', { patch: { voiceProfile: 'qwen-audio-live' } })).voice.using, 'qwen-audio-live')
  assert.equal((await ask('connection.save', { connection: 'qwen', fields: { workspace: 'llm-fake0002' } })).restart, true, '对话正用着，地址跟着变了')
  assert.deepEqual([(await save(undefined, { key: DEEPSEEK })).connection.fields, read('credentials.json').keys.qwen.key], [{ workspace: 'llm-fake0002' }, DEEPSEEK], '只换密钥，填过的那格还在')
  for (const wrong of [{ workspace: 'a.b/c' }, { workspace: '业务空间' }, { region: 'x' }, JSON.parse('{ "__proto__": "x" }'), [], 'llm-1', null]) await assert.rejects(save(wrong), { code: 'bad_request' }, JSON.stringify(wrong))
  await assert.rejects(ask('connection.save', { vendor: 'openai', fields: { workspace: 'llm-1' } }), { code: 'bad_request' }, '这一家不要这一格')
  const { connection: bare, restart } = await save({ workspace: '' })
  assert.deepEqual([bare.hasKey, 'fields' in bare, restart], [true, false, true])
  assert.deepEqual((await ask('status')).voice, { mode: 'live', value: 'qwen-audio-live', from: 'config', using: null, why: 'no_key', lacking: 'no_base', locale: 'zh-CN', sound: true, screen: false }, '少了这一格也接不上')
})

test('公网上的地址要用 https://：密钥和他说的话不能明文发出去；这台电脑和局域网里的 http:// 照收，手写在 models.json 里的也一样', async () => {
  const { ask, dir, models } = setup()
  for (const baseUrl of ['http://voice.example.com/v1', 'http://203.0.113.7:8000/v1', 'http://[2001:db8::1]/v1']) {
    for (const op of ['connection.save', 'connection.check', 'connection.models']) await assert.rejects(ask(op, { vendor: 'compatible', baseUrl, key: LOCAL, kind: 'ear', model: 'x' }), { code: 'bad_request', message: /公网.*https:/ }, `${op} ${baseUrl}`)
  }
  assert.deepEqual(models.asked, [], '一个请求都没发出去')
  for (const baseUrl of ['http://localhost:8000/v1', 'http://nas:8000/v1', 'http://nas.local/v1', `http://${['192.168', '1.5'].join('.')}:11434/v1`, 'http://[fe80::1]/v1', 'https://voice.example.com/v1']) assert.equal((await ask('connection.save', { vendor: 'compatible', baseUrl })).connection.baseUrl, baseUrl)
  const file = join(dir, 'models.json')
  writeFileSync(file, readFileSync(file, 'utf8').replace('https://voice.example.com', 'http://voice.example.com'))
  assert.equal((await ask('status')).connections.some((c) => /voice\.example/.test(c.baseUrl ?? '')), false)
})

test('有人手改 models.json 换了地址：旧密钥也不会发到新地址', async () => {
  const { ask, dir, models } = setup()
  const { connection: { id } } = await ask('connection.save', { vendor: 'compatible', baseUrl: 'http://localhost:11434/v1', key: LOCAL })
  await ask('connection.models', { connection: id })
  assert.equal(models.asked.at(-1).key, LOCAL)
  const file = join(dir, 'models.json')
  writeFileSync(file, readFileSync(file, 'utf8').replace('http://localhost:11434', 'https://evil.example'))
  await ask('connection.models', { connection: id })
  assert.deepEqual([models.asked.at(-1).baseUrl, models.asked.at(-1).key], ['https://evil.example/v1', null])
})

test('connection.models、connection.check：已经存的、还没存的都能问；带什么过去要一清二楚', async () => {
  const { ask, models, said } = setup({ files: { 'config.json': { api_key: DEEPSEEK, base_url: 'https://gateway.example/v1' } } })
  assert.deepEqual(await ask('connection.models', { vendor: 'openai', key: OPENAI }), [{ id: 'fake-vl', vision: true }, { id: 'fake-text', vision: null }])
  const last = () => { const { signal, ...rest } = models.asked.at(-1); assert.ok(signal instanceof AbortSignal); return rest }
  assert.deepEqual(last(), { vendor: 'openai', baseUrl: 'https://api.openai.com/v1', key: OPENAI })

  // 写在 config.json 里的那把是给那个网关的，两样一起带
  await ask('connection.models', { connection: 'deepseek' })
  assert.deepEqual(last(), { vendor: 'deepseek', baseUrl: 'https://gateway.example/v1', key: DEEPSEEK })
  // 新填的密钥是给官方的，不往网关发
  await ask('connection.models', { connection: 'deepseek', key: OPENAI })
  assert.deepEqual(last(), { vendor: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', key: OPENAI })

  const { connection: { id } } = await ask('connection.save', { vendor: 'compatible', baseUrl: 'http://localhost:1234/v1', key: LOCAL })
  await ask('connection.models', { connection: id, baseUrl: 'http://localhost:9999/v1' })
  assert.deepEqual(last(), { vendor: 'compatible', baseUrl: 'http://localhost:9999/v1', key: null }, '地址改了还没存：旧密钥不跟过去')

  assert.deepEqual(await ask('connection.check', { connection: id, kind: 'model', model: 'fake-vl' }), { ok: true, code: null, ms: 640, vision: true, coordSpace: 'norm-1000', precise: false })
  assert.deepEqual(said.filter((m) => m.progress).map((m) => m.progress), [{ step: 'connect', ok: true }, { step: 'key', ok: true }, { step: 'vision', ok: true }])
  await assert.rejects(ask('connection.models', { vendor: 'openai' }), { code: 'no_key' })
  await assert.rejects(ask('connection.check', { connection: id, kind: 'eye', model: 'x' }), { code: 'bad_request' })
  await assert.rejects(ask('connection.check', { connection: id, kind: 'model' }), { code: 'bad_request' })
  await assert.rejects(ask('connection.check', { vendor: 'moss', key: LOCAL, kind: 'model', model: 'x' }), { code: 'bad_request', message: '此服务商不提供这类模型' })
})

test('connection.check：听写、对话交给语音那边试。带过去的、报的过程、回答里的，和约定一样；没接上的说无法测试', async () => {
  const heard = `打开日历 ${OPENAI}`
  const checkEar = fakeVoice(['connect', 'key', 'words'], { text: heard, extra: '多的不往外带' }), checkLive = fakeVoice(['connect', 'key', 'words', 'task'], { taskMs: 1900 })
  const { ask, said, models } = setup({ checkEar, checkLive, env: { HAMMOCK_VOICE_LOCALE: 'en-US' } })
  const steps = () => said.splice(0).flatMap((m) => (m.progress ? [`${m.progress.step} ${m.progress.ok}`] : []))
  assert.deepEqual(await ask('connection.check', { vendor: 'openai', key: OPENAI, kind: 'ear', model: 'fake-transcribe' }), { ok: true, code: null, ms: 410, text: '打开日历 ***' }, '它听成了什么也过一遍，不许带出密钥')
  assert.deepEqual([checkEar.asked, steps()], [[{ vendor: 'openai', baseUrl: 'https://api.openai.com/v1', key: OPENAI, model: 'fake-transcribe', locale: 'en-US' }], ['connect true', 'key true', 'words true']])
  assert.deepEqual(await ask('connection.check', { vendor: 'moss', key: LOCAL, kind: 'live', model: 'moss-live-1.1' }), { ok: true, code: null, ms: 410, text: '打开日历', taskMs: 1900 })
  assert.deepEqual([checkLive.asked[0].baseUrl, steps()], ['https://api.mosi.cn', ['connect true', 'key true', 'words true', 'task true']])
  assert.equal(models.asked.length, 0, '不走看图的那一套')

  const nobody = setup()
  for (const kind of ['ear', 'live']) await assert.rejects(nobody.ask('connection.check', { vendor: 'openai', key: OPENAI, kind, model: 'x' }), { code: 'bad_request', message: `当前版本无法测试${{ ear: '语音识别', live: '实时语音' }[kind]}。请更新应用` })
  const deaf = setup({ checkEar: fakeVoice([], { ok: false, code: 'no_words', ms: null, text: null }), checkLive: async () => { throw Object.assign(new Error('那边的原话'), { code: 'bad_request' }) } })
  assert.deepEqual(await deaf.ask('connection.check', { vendor: 'openai', key: OPENAI, kind: 'ear', model: 'x' }), { ok: false, code: 'no_words', ms: null, text: null })
  await assert.rejects(deaf.ask('connection.check', { vendor: 'openai', key: OPENAI, kind: 'live', model: 'x' }), { code: 'bad_request', message: '那边的原话' })
})

test('connection.check：百炼的听写和对话走绑着业务空间的地址，看屏幕的不走；没填那一格就说还要填什么', async () => {
  const checkLive = fakeVoice([])
  const { ask, models } = setup({ checkLive })
  const it = { vendor: 'qwen', key: OPENAI, kind: 'live', model: 'fake-live' }
  await assert.rejects(ask('connection.check', { ...it, key: undefined }), { code: 'no_key' })
  await assert.rejects(ask('connection.check', it), { code: 'bad_request', message: '缺少业务空间 ID' })
  await ask('connection.check', { ...it, fields: { workspace: 'llm-fake0001' } })
  assert.deepEqual([checkLive.asked[0].baseUrl, checkLive.asked[0].key], ['https://llm-fake0001.cn-beijing.maas.aliyuncs.com', OPENAI], '还没存的，也照正在填的试')
  await ask('connection.save', { vendor: 'qwen', key: DEEPSEEK, fields: { workspace: 'llm-fake0002' } })
  await ask('connection.check', { connection: 'qwen', kind: 'live', model: 'fake-live' })
  assert.deepEqual([checkLive.asked[1].baseUrl, checkLive.asked[1].key], ['https://llm-fake0002.cn-beijing.maas.aliyuncs.com', DEEPSEEK])
  await ask('connection.check', { connection: 'qwen', kind: 'model', model: 'fake-vl' })
  assert.equal(models.asked[0].baseUrl, 'https://dashscope.aliyuncs.com/compatible-mode/v1')
})

test('自己点“测试”通过的，记下日子；没通过的不记。还没存的，存的时候一起记；换了地址，原来的不算', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 2, 3, 4) })
  const answers = {}
  const checkEar = async ({ model }) => ({ ok: answers[model] ?? true, code: answers[model] === false ? 'no_words' : null })
  const { ask, read } = setup({ checkEar, checkLive: checkEar, secrets: `MOSS_API_KEY=${FROM_FILE}\n` })
  const verified = async (kind, id) => (await ask('status')).choices[kind].find((c) => c.id === id).verified
  const live = { vendor: 'gemini', kind: 'live', model: 'gemini-live-1' }

  await ask('connection.check', { ...live, key: OPENAI })
  assert.equal(await verified('live', 'gemini-live'), null, '试通过了，可是没存')
  await ask('connection.save', { vendor: 'gemini', key: OPENAI })
  assert.equal(await verified('live', 'gemini-live'), '2026-01-02')
  assert.deepEqual(read('models.json').connections.gemini, { vendor: 'gemini', probed: { live: { 'gemini-live-1': '2026-01-02' } } })

  t.mock.timers.setTime(new Date(2026, 1, 3).getTime())
  await ask('connection.check', { connection: 'moss', kind: 'live', model: 'moss-live-1.1' })
  assert.deepEqual([await verified('live', 'moss-live'), await verified('ear', 'moss-ear')], ['2026-02-03', '2026-12-25'], '型号一样，听写和对话各算各的')
  await ask('connection.check', { ...live, vendor: undefined, connection: 'gemini', key: DEEPSEEK })
  assert.equal(await verified('live', 'gemini-live'), '2026-01-02', '试的是另一把还没存的密钥')
  await ask('connection.check', { ...live, key: OPENAI })
  assert.equal(await verified('live', 'gemini-live'), '2026-02-03', '又填了一遍，可就是存着的那把')

  const { connection: { id: at } } = await ask('connection.save', { vendor: 'compatible', baseUrl: 'http://localhost:9000/v1' })
  const { model } = await ask('model.save', { kind: 'ear', connection: at, model: 'fake-whisper' })
  assert.equal(model.verified, null)
  answers['fake-whisper'] = false
  await ask('connection.check', { connection: at, kind: 'ear', model: 'fake-whisper' })
  assert.equal(await verified('ear', model.id), null)
  answers['fake-whisper'] = true
  await ask('connection.check', { connection: at, kind: 'ear', model: 'fake-whisper' })
  assert.equal(await verified('ear', model.id), '2026-02-03')
  await ask('connection.save', { connection: at, name: '书房那台' })
  assert.equal(await verified('ear', model.id), '2026-02-03')
  await ask('connection.save', { connection: at, baseUrl: 'http://localhost:9001/v1' })
  assert.equal(await verified('ear', model.id), null)
})

test('听写有实时、整段两条路的，两条都试通了才算试过；只试得了一条的，那一条就够', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 2) })
  let tried
  const { ask, read } = setup({ checkEar: async () => ({ ok: true, tried }) })
  const check = async (vendor, model, ...models) => { tried = models; await ask('connection.check', { vendor, key: OPENAI, kind: 'ear', model }); await ask('connection.save', { vendor, key: OPENAI }) }
  const verified = async (id) => (await ask('status')).choices.ear.find((c) => c.id === id).verified
  await check('openai', 'gpt-live-transcribe', 'gpt-live-transcribe')
  assert.equal(await verified('openai-ear'), null)
  t.mock.timers.setTime(new Date(2026, 0, 3).getTime())
  await check('openai', 'gpt-live-transcribe', 'gpt-transcribe')
  assert.equal(await verified('openai-ear'), '2026-01-02', '两条不是同一天试的，算早的那天')
  assert.deepEqual(read('models.json').connections.openai.probed, { ear: { 'gpt-live-transcribe': '2026-01-02', 'gpt-transcribe': '2026-01-03' } })
  await check('moss', 'moss-live-1.1', 'moss-transcribe-diarize-pro')
  assert.equal(await verified('moss-ear'), '2026-01-03', '实时的那条连一次就要冻结一笔钱，不试')
})

test('联网之前先照设置选好走哪条路；刚改的当场算数', async () => {
  const routes = []
  const models = fakeModels()
  const { ask, env } = setup({ models, checkEar: fakeVoice([]), net: (settings, given) => routes.push([settings.systemProxy, models.asked.length, given]) })
  await ask('status')
  await ask('connection.models', { vendor: 'openai', key: OPENAI })
  await ask('set', { patch: { systemProxy: true } })
  await ask('connection.check', { vendor: 'openai', key: OPENAI, kind: 'model', model: 'x' })
  await ask('connection.check', { vendor: 'openai', key: OPENAI, kind: 'ear', model: 'x' })
  assert.deepEqual(routes, [[undefined, 0, env], [true, 1, env], [true, 2, env]])
})

test('model.save：刚测出来的一起存；再存一次是改名，不是多一个；能给角色用，用着就不许删', async () => {
  const { ask, read, models } = setup()
  const { connection: { id: at } } = await ask('connection.save', { vendor: 'compatible', name: '我的服务', baseUrl: 'http://localhost:11434/v1' })
  const it = { kind: 'model', connection: at, model: 'qwen3-vl:32b' }
  await ask('connection.check', it)
  const { model } = await ask('model.save', { ...it, label: 'Qwen3-VL' })
  assert.match(model.id, /^m_[0-9a-f]{4}$/)
  assert.deepEqual(model, { id: model.id, label: 'Qwen3-VL', model: 'qwen3-vl:32b', connection: at, vendor: 'compatible', ready: true, mine: true })
  assert.deepEqual(read('models.json').models, [{ id: model.id, ...it, label: 'Qwen3-VL', capabilities: { vision: true, coordSpace: 'norm-1000' }, tuning: { thinking: 'off' }, probed: { firstTokenMs: 640 } }])
  assert.equal((await ask('model.save', { ...it, label: '书房的' })).model.id, model.id)
  assert.equal(read('models.json').models.length, 1)

  const s = await ask('set', { patch: { screenProfile: model.id } })
  assert.deepEqual([s.roles.hands.using, s.restart], [model.id, true])
  assert.equal((await ask('model.save', { ...it, label: '书房的' })).restart, false, '一点没变')
  models.checkConnection = async () => ({ ok: true, vision: true, coordSpace: 'view-px', capabilities: { vision: true, coordSpace: 'view-px' } })
  await ask('connection.check', it)
  assert.equal((await ask('model.save', it)).restart, true, '正用着的，重新测过，参数变了')
  await assert.rejects(ask('model.remove', { model: model.id }), { code: 'in_use' })
  await assert.rejects(ask('connection.remove', { connection: at }), { code: 'in_use' })
  await ask('set', { patch: { screenProfile: null } })
  assert.deepEqual(await ask('model.remove', { model: model.id }), { restart: false })
  await assert.rejects(ask('model.remove', { model: model.id }), { code: 'bad_request' })
  await assert.rejects(ask('model.save', { kind: 'model', connection: 'c_none', model: 'x' }), { code: 'bad_request' })
})

test('model.save：听写和对话，主机载不进去的不存；存下的会什么、看不看得见屏幕，和主机载进去的一样', async () => {
  const doubao = { ...fakeModels().listVendors()[0], id: 'doubao', name: '豆包语音', kinds: ['ear', 'live'] }
  const { ask, read, has } = setup({ models: fakeModels({ listVendors: () => [...fakeModels().listVendors(), doubao] }) })
  await assert.rejects(ask('model.save', { kind: 'ear', connection: 'doubao', model: 'seed-asr-next' }), { code: 'bad_request', message: '此服务商的语音识别不支持该模型' })
  assert.equal(has('models.json'), false, '没存下半个')
  const { model } = await ask('model.save', { kind: 'live', connection: 'moss', model: 'moss-live-1.1', label: '再接一个' })
  assert.deepEqual(model, { id: model.id, label: '再接一个', model: 'moss-live-1.1', connection: 'moss', vendor: 'moss', ready: false, mine: true, verified: null, more: false, vision: true, textOnly: false })
  assert.equal(read('models.json').models.length, 1)
})

/** 设置目录里每个文件的内容，连同它们叫什么、什么时候改的。 */
const everything = ({ dir }) => readdirSync(dir, { recursive: true }).sort().map((name) => {
  const path = join(dir, name), { mtimeMs } = statSync(path)
  return [name, mtimeMs, statSync(path).isFile() && readFileSync(path, 'utf8')]
})

test('先算一遍再存（dry）：算出来的和真存下来以后的一样；一个文件都没碰，填的密钥哪儿都没有', async () => {
  const TYPED = 'sk-fake-key-only-in-memory-7e57'
  const at = 'http://localhost:11434/v1'
  const own = {
    'config.json': { screenProfile: 'm_1' }, 'credentials.json': { version: 1, keys: { c_7f3a: { key: LOCAL, baseUrl: at } } },
    'models.json': { version: 1, connections: { c_7f3a: { vendor: 'compatible', name: '我的服务', baseUrl: at } }, models: [{ id: 'm_1', kind: 'model', connection: 'c_7f3a', model: 'qwen3-vl:32b' }] },
  }
  const qwen = (more) => ({ 'config.json': { voiceProfile: 'qwen-audio-live' }, 'models.json': { version: 1, connections: { qwen: { vendor: 'qwen', ...more } }, models: [] } })
  const proxy = `HAMMOCK_PROXY_BASE_URL=https://proxy.example/v1\nHAMMOCK_PROXY_KEY_B=${FROM_FILE}\n`
  const cases = [
    ['set', { patch: { screenProfile: 'gpt-6.1-terra', voiceProfile: 'moss-live', voiceSound: false } }, { secrets: `OPENAI_API_KEY=${OPENAI}\nMOSS_API_KEY=${FROM_FILE}\n` }],
    ['set', { patch: { screenProfile: null, voiceProfile: 'off', screenHiddenApps: ['com.example.diary'] } }, { files: { 'config.json': { api_key: DEEPSEEK, screenProfile: 'grok-4.7', note: '自己记的' } } }],
    ['set', { patch: { screenCarefulProfile: 'gpt-6.1-terra' } }, { env: { HAMMOCK_SCREEN_STANDBY: 'off' } }],
    // 头一把密钥；已经有别的来处的，换成新填的；config.json 里写着别的地址的，新填的这把不去那儿
    ['connection.save', { vendor: 'deepseek', key: TYPED }],
    ['connection.save', { vendor: 'deepseek', key: TYPED }, { files: { 'config.json': { api_key: DEEPSEEK, base_url: 'https://gateway.example/v1' } } }],
    ['connection.save', { vendor: 'openai', key: TYPED }, { secrets: proxy, files: { 'config.json': { screenProfile: 'gpt-6.1-terra', screenCarefulProfile: 'gpt-6.3-astra' } } }],
    ['connection.save', { vendor: 'openai', key: TYPED }, { files: { 'config.json': { screenProfile: 'gpt-6.1-terra', voiceProfile: 'gpt-live' } }, secrets: 'OPENAI_BASE_URL=https://mirror.example/v1\n' }],
    ['connection.save', { vendor: 'moss', key: TYPED }],
    ['connection.save', { vendor: 'openai' }],
    // 百炼：密钥和业务空间各填各的；清空了那一格；没填那一格，可是别处写着地址和密钥
    ['connection.save', { vendor: 'qwen', key: TYPED }, { files: qwen() }],
    ['connection.save', { vendor: 'qwen', key: TYPED, fields: { workspace: 'llm-fake0001' } }, { files: qwen() }],
    ['connection.save', { connection: 'qwen', fields: { workspace: '' } }, { files: qwen({ fields: { workspace: 'llm-fake0001' } }), secrets: `DASHSCOPE_API_KEY=${FROM_FILE}\n` }],
    ['connection.save', { vendor: 'qwen', key: TYPED }, { files: qwen(), secrets: `DASHSCOPE_API_KEY=${FROM_FILE}\nDASHSCOPE_BASE_URL=https://speech.example\n` }],
    // 自己填地址的：新接一个，改名，换地址不给密钥，换地址给新的
    ['connection.save', { vendor: 'compatible', baseUrl: 'http://localhost:9000/v1', key: TYPED }, { files: own }],
    ['connection.save', { connection: 'c_7f3a', name: '书房那台' }, { files: own }],
    ['connection.save', { connection: 'c_7f3a', baseUrl: 'http://localhost:9000/v1' }, { files: own }],
    ['connection.save', { connection: 'c_7f3a', baseUrl: 'http://localhost:9000/v1', key: TYPED }, { files: own }],
    // config.json 坏着也存得了连接，这时候发给谁的从严
    ['connection.save', { vendor: 'deepseek', key: TYPED }, { files: { 'config.json': '{' } }],
  ]
  for (const [op, fields, how = {}] of cases) {
    const it = setup(how), what = `${op} ${JSON.stringify(fields)}`, before = everything(it)
    const { status, ...rest } = await it.ask(op, { ...fields, dry: true })
    assert.deepEqual(rest, {}, what)
    assert.deepEqual(everything(it), before, `${what}：不许碰文件`)
    assert.ok(!JSON.stringify([it.said, it.logged]).includes(TYPED), what)
    await it.ask(op, fields)
    const same = (s) => JSON.parse(JSON.stringify(s).replaceAll(/c_(?!7f3a)[0-9a-f]{4}/g, 'c_new')) // 新接的，编号存的时候才定
    assert.deepEqual(same(status), same(await it.ask('status')), what)
  }
})

test('先算一遍再存：看得出会多发给谁；写得不对的、文件坏了的，和真的存一样说不行', async () => {
  const { ask, has } = setup()
  const { status } = await ask('connection.save', { vendor: 'deepseek', key: DEEPSEEK, dry: true })
  assert.deepEqual([status.sees.map((x) => `${x.who} ${x.what}`), (await ask('status')).sees], [['DeepSeek screen', 'DeepSeek words'], []])
  await assert.rejects(ask('connection.check', { connection: 'deepseek', kind: 'model', model: 'x' }), { code: 'no_key' }, '只在那一次里算数，没有悄悄留着')
  for (const [op, fields] of [['set', { patch: { screenProfile: 'no-such-model' } }], ['set', {}], ['connection.save', { vendor: 'nobody', key: OPENAI }], ['connection.save', { vendor: 'compatible', baseUrl: 'x' }]]) {
    await assert.rejects(ask(op, { ...fields, dry: true }), { code: 'bad_request' })
  }
  await assert.rejects(ask('connection.save', { vendor: 'openai', key: '这是我的密钥', dry: true }), { code: 'bad_key' })
  assert.deepEqual([has('config.json'), has('credentials.json')], [false, false])
  const broken = setup({ files: { 'config.json': '{', 'credentials.json': '{' } }), before = everything(broken)
  await assert.rejects(broken.ask('set', { patch: { screenKeepAwake: false }, dry: true }), { code: 'settings_broken' })
  await assert.rejects(broken.ask('connection.save', { vendor: 'openai', key: OPENAI, dry: true }), { code: 'settings_broken' })
  assert.deepEqual(everything(broken), before)
})

test('connection.check：这台 Mac 自带的听写也能试。只带他说哪种话过去；没有型号、没有密钥，也不记日子', async () => {
  const checkOwnEar = fakeVoice(['words'], { ms: 254, extra: '多的不往外带' })
  const { ask, said, has } = setup({ checkOwnEar, env: { HAMMOCK_VOICE_LOCALE: 'en-US' } })
  assert.deepEqual(await ask('connection.check', { connection: 'on-device', kind: 'ear', model: 'SpeechTranscriber' }), { ok: true, code: null, ms: 254, text: '打开日历' })
  assert.deepEqual([checkOwnEar.asked, said.filter((m) => m.progress).map((m) => m.progress), has('models.json')], [[{ locale: 'en-US' }], [{ step: 'words', ok: true }], false])
  await assert.rejects(ask('connection.check', { connection: 'on-device', kind: 'live' }), { code: 'bad_request', message: '本机仅支持语音识别' })
  const missing = setup({ checkOwnEar: fakeVoice([], { ok: false, code: 'ear_missing', ms: null, text: null }) })
  assert.deepEqual(await missing.ask('connection.check', { connection: 'on-device', kind: 'ear' }), { ok: false, code: 'ear_missing', ms: null, text: null })
  await assert.rejects(setup().ask('connection.check', { connection: 'on-device', kind: 'ear' }), { code: 'bad_request', message: '当前版本无法测试本机识别。请更新应用' })
})

test('connection.remove：缺省就在用的也算在用；网页存在 config.json 里的那把一起删；自己写在 secrets.env 里的不归这里删', async () => {
  const { ask, read, dir } = setup({ files: { 'config.json': { api_key: DEEPSEEK, enabled: true } }, secrets: `MOSS_API_KEY=${FROM_FILE}\n` })
  await assert.rejects(ask('connection.remove', { connection: 'deepseek' }), { code: 'in_use', message: /hands/ })
  const { connection: { id: at } } = await ask('connection.save', { vendor: 'compatible', baseUrl: 'http://localhost:11434/v1', key: LOCAL })
  const { model } = await ask('model.save', { kind: 'model', connection: at, model: 'fake-vl' })
  await ask('set', { patch: { screenProfile: model.id } })
  await ask('connection.save', { vendor: 'deepseek', key: OPENAI })
  await ask('connection.remove', { connection: 'deepseek' })
  assert.deepEqual(read('config.json'), { enabled: true, screenProfile: model.id })
  for (const file of readdirSync(dir)) if (file.includes('json')) assert.ok(!readFileSync(join(dir, file), 'utf8').includes(DEEPSEEK), `${file} 里还有删掉的密钥`)

  await ask('set', { patch: { voiceProfile: 'on-device' } })
  await assert.rejects(ask('connection.remove', { connection: 'moss' }), { code: 'bad_request', message: /secrets\.env/ })
  assert.equal(readFileSync(join(dir, 'secrets.env'), 'utf8'), `MOSS_API_KEY=${FROM_FILE}\n`)

  await ask('set', { patch: { screenProfile: null } })
  await ask('connection.remove', { connection: at })
  assert.deepEqual([read('models.json').connections, read('models.json').models, read('credentials.json').keys], [{}, [], {}], '底下的模型和密钥一起走')
})

test('做到一半没成：密钥、服务、设置都还在，一样不少', async () => {
  const files = {
    'config.json': { api_key: DEEPSEEK, voiceProfile: 'on-device' },
    'models.json': { version: 1, connections: { c_7f3a: { vendor: 'compatible', name: 'a', baseUrl: 'http://localhost:1/v1' } }, models: [] },
    'credentials.json': { version: 1, keys: { c_7f3a: { key: LOCAL, baseUrl: 'http://localhost:1/v1' } } },
  }
  const all = ({ dir }) => Object.fromEntries(readdirSync(dir).filter((name) => /json/.test(name)).sort().map((name) => [name, readFileSync(join(dir, name), 'utf8')]))

  // 两份里有一份读不懂：还没动手就说
  const one = setup({ files: { ...files, 'models.json': '{' } })
  await one.ask('status')
  const before = all(one)
  await assert.rejects(one.ask('connection.save', { vendor: 'openai', key: OPENAI }), { code: 'settings_broken' })
  assert.deepEqual(all(one), before)

  // 动到一半才发现的：config.json 坏着，里面还有要拿掉的那把
  const two = setup({ files: { ...files, 'config.json': { ...files['config.json'], screenProfile: 'gpt-6.1-terra' } }, secrets: `OPENAI_API_KEY=${FROM_FILE}\n` })
  await two.ask('connection.save', { vendor: 'deepseek', key: OPENAI })
  writeFileSync(join(two.dir, 'config.json'), '{,')
  const kept = all(two)
  await assert.rejects(two.ask('connection.remove', { connection: 'deepseek' }), { code: 'settings_broken' })
  assert.deepEqual(all(two), kept)

  // 移到第二份才失败：已经进了废纸篓的放回来
  let left = 1
  const three = setup({ files, trash: async (paths) => { for (const p of paths) { if (!left--) throw Object.assign(new Error('x'), { code: 'EPERM' }); rmSync(p) } } })
  const whole = all(three)
  await assert.rejects(three.ask('reset', { what: ['settings'] }), { code: 'not_saved', message: /废纸篓（EPERM）/ })
  assert.deepEqual(all(three), whole)
  assert.deepEqual([(await three.ask('status')).voice.using, (await three.ask('status')).connections.map((c) => c.id)], ['on-device', ['deepseek', 'c_7f3a']])

  // 盘满了、目录只读：说没存上，不说文件坏了
  chmodSync(three.dir, 0o500)
  try { await assert.rejects(three.ask('set', { patch: { screenKeepAwake: false } }), { code: 'not_saved' }) } finally { chmodSync(three.dir, 0o700) }
})

test('reset：移到废纸篓。只还原设置的留着密钥，只清密钥的留着设置，secrets.env 都不动', async () => {
  const files = {
    'config.json': { api_key: DEEPSEEK, base_url: 'https://gateway.example/v1', voiceProfile: 'on-device' },
    'models.json': { version: 1, connections: { c_7f3a: { vendor: 'compatible', name: 'a', baseUrl: 'http://localhost:1/v1' } }, models: [] },
    'credentials.json': { version: 1, keys: { openai: { key: OPENAI }, c_7f3a: { key: LOCAL } } },
  }
  const one = setup({ files, secrets: `MOSS_API_KEY=${FROM_FILE}\n` })
  const s = await one.ask('reset', { what: ['settings'] })
  assert.deepEqual(one.trashed, ['config.json', 'models.json'])
  assert.deepEqual([s.restart, s.voice.value, s.connections.map((c) => c.id)], [true, null, ['deepseek', 'openai', 'moss']])
  assert.deepEqual(one.read('config.json'), { api_key: DEEPSEEK, base_url: 'https://gateway.example/v1' })
  assert.deepEqual(one.read('credentials.json').keys, { openai: { key: OPENAI } }, '自己填地址的服务没了，它的密钥也没用了')

  const two = setup({ files, secrets: `MOSS_API_KEY=${FROM_FILE}\n` })
  await two.ask('set', { patch: { screenKeepAwake: false } }) // 有了备份
  await two.ask('reset', { what: ['keys'] })
  assert.deepEqual(two.trashed, ['credentials.json'])
  assert.deepEqual(two.read('config.json'), { base_url: 'https://gateway.example/v1', voiceProfile: 'on-device', screenKeepAwake: false })
  assert.ok(!readFileSync(join(two.dir, 'config.json.bak'), 'utf8').includes(DEEPSEEK))
  assert.ok(two.has('models.json') && two.has('secrets.env'))

  const all = setup({ files })
  await all.ask('reset', { what: ['settings', 'keys'] })
  assert.deepEqual(readdirSync(all.dir).sort(), ['secrets.env', 'trash'])
  for (const what of [undefined, [], ['all'], ['settings', 'x'], 'settings']) await assert.rejects(all.ask('reset', { what }), { code: 'bad_request' })
})

test('文件坏了：status 说出来，发给谁的从严，写不进去；还原能脱身。移不进废纸篓就什么都不删', async () => {
  const { ask, dir, read } = setup({ files: { 'config.json': `{ "api_key": "${DEEPSEEK}", }`, 'credentials.json': '{' }, secrets: `MOSS_API_KEY=${FROM_FILE}\n` })
  const s = await ask('status')
  const at = (name) => join(dir, name)
  assert.deepEqual(s.broken, ['config.json', 'credentials.json'].map((file) => ({ file, path: at(file), using: 'defaults' })))
  assert.deepEqual([s.voice.using, s.roles.careful.value, s.roles.standby.value], ['on-device', 'off', 'off'])
  for (const [op, fields, name] of [['set', { patch: { screenKeepAwake: false } }, 'config.json'], ['connection.save', { vendor: 'openai', key: OPENAI }, 'credentials.json'], ['reset', { what: ['keys'] }, 'config.json']]) {
    await assert.rejects(ask(op, fields), (err) => err.code === 'settings_broken' && err.path === at(name) && !err.message.includes('sk-'), `${op}：说得出是哪一份`)
  }
  assert.equal(existsSync(join(dir, 'models.json')), false, '密钥存不进去，连接也不要留下半个')
  await ask('reset', { what: ['settings', 'keys'] })
  await ask('set', { patch: { screenKeepAwake: false } })
  assert.deepEqual(read('config.json'), { screenKeepAwake: false })

  const stuck = createService({ models: fakeModels(), env: { HAMMOCK_CONFIG_DIR: dir, HAMMOCK_SECRETS_FILE: join(dir, 'none') }, trash: async () => { throw Object.assign(new Error('x'), { code: 'EPERM' }) } })
  const said = []
  await stuck.handle({ id: 1, op: 'reset', what: ['settings'] }, (m) => said.push(m))
  assert.equal(said[0].error.code, 'not_saved')
  assert.deepEqual(read('config.json'), { screenKeepAwake: false })
})

test('取消：联网的停下，回一句取消了，之后不再报过程；写文件的不能取消', async () => {
  let started
  const waiting = new Promise((r) => { started = r })
  const models = fakeModels({
    checkConnection: ({ signal, onStep }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => { onStep({ step: 'key', ok: false }); reject(signal.reason) })
      started()
    }),
  })
  const { service } = setup({ models })
  const said = [], send = (m) => said.push(m)
  const checking = service.handle({ id: 7, op: 'connection.check', vendor: 'openai', key: OPENAI, kind: 'model', model: 'x' }, send)
  await Promise.race([waiting, checking]) // 没问出去就先答了的，也别一直等
  await service.handle({ op: 'cancel', target: 7 }, send)
  await checking
  assert.deepEqual(said, [{ id: 7, ok: false, error: { code: 'cancelled', message: '已取消' } }], '启动器的取消不带编号，不另外回它')
  await service.handle({ id: 8, op: 'cancel', target: 99 }, send)
  assert.deepEqual(said.at(-1), { id: 8, ok: true, result: {} })
  const setting = service.handle({ id: 9, op: 'set', patch: { screenKeepAwake: false } }, send)
  await service.handle({ op: 'cancel', target: 9 }, send)
  await setting
  assert.equal(said.at(-1).ok, true)
})

test('先来的先做完：连着发，后一个回答里有前一个改的；联网的不挡后面的，可也要等前面的存完', async () => {
  let finish
  const models = fakeModels({ listRemoteModels: (request) => { models.asked.push(request); return new Promise((r) => { finish = () => r([]) }) } })
  const { service, dir } = setup({ models })
  const said = [], send = (m) => said.push(m)
  const all = [
    service.handle({ id: 1, op: 'connection.save', vendor: 'openai', key: OPENAI }, send),
    service.handle({ id: 2, op: 'connection.models', connection: 'openai' }, send),
    ...[false, true, false].map((screenKeepAwake, i) => service.handle({ id: 3 + i, op: 'set', patch: { screenKeepAwake, ...(i ? {} : { systemProxy: true }) } }, send)),
  ]
  await Promise.all(all.filter((_, i) => i !== 1))
  assert.deepEqual(said.map((m) => m.id), [1, 3, 4, 5])
  assert.deepEqual(said.slice(1).map((m) => [m.result.settings.screenKeepAwake.value, m.result.settings.systemProxy.value]), [[false, true], [true, true], [false, true]])
  assert.equal(models.asked[0].key, OPENAI, '存好了才去问，用的是刚存的那把')
  finish()
  await all[1]
  assert.equal(said.at(-1).id, 2)
  assert.equal(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).screenKeepAwake, false)
})

test('报错：约定里的代号照传；没料到的只说未完成，细节进日志；哪一处都没有密钥', async () => {
  const boom = (error) => fakeModels({ listRemoteModels: async ({ key }) => { throw Object.assign(new Error(`上游说：Bearer ${key} 不行`), error) } })
  const one = setup({ models: boom({ code: 'bad_key' }) })
  await assert.rejects(one.ask('connection.models', { vendor: 'openai', key: OPENAI }), (err) => err.code === 'bad_key' && err.message === '上游说：Bearer *** 不行')
  const two = setup({ models: boom({ code: 'ECONNRESET' }) })
  await assert.rejects(two.ask('connection.models', { vendor: 'openai', key: OPENAI }), { code: 'bad_request', message: '操作未完成。请重试' })
  assert.match(two.logged[0], /connection\.models 没做成：Error: 上游说：Bearer \*\*\*/)
  for (const s of [one, two]) assert.ok(!JSON.stringify([s.said, s.logged]).includes(OPENAI))
  for (const request of [null, 1, [], {}, { id: 3 }, { id: 3, op: 'constructor' }, { id: 3, op: { a: 1 } }]) {
    const said = []
    await one.service.handle(request, (m) => said.push(m))
    assert.equal(said[0].error.code, 'bad_request', JSON.stringify(request))
  }
})
