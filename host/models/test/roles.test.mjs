/**
 * 动手、细看、顶班各是谁，画面和声音发给谁。
 * TABLE 是定下来的样子，一行都不许为了让测试过去改：用户升级以后，发给谁不能变。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { listProfiles } from '../profiles.mjs'
import { resolveProvider } from '../providers.mjs'
import { chooseRoles, rolesNow, whoSees } from '../roles.mjs'
import { createScreenPlanner } from '../screen.mjs'
import { isolate, reply } from './helpers.mjs'

const FLASH = 'deepseek-flash', TERRA = 'gpt-6.1-terra', ASTRA2 = 'gpt-6.2-astra', ASTRA3 = 'gpt-6.3-astra', GROK = 'grok-4.7'
/** 都配了：DeepSeek 和反代的 OpenAI。 */
const BOTH = 'deepseek proxy-openai'

/** [设置里写的, 有哪几家的密钥, 动手, 细看, 顶班] */
const TABLE = [
  [{}, '', FLASH, null, null],
  [{}, 'deepseek', FLASH, null, null],
  [{}, 'proxy-openai', FLASH, TERRA, TERRA],
  [{}, BOTH, FLASH, TERRA, TERRA],
  [{}, 'deepseek proxy-xai', FLASH, null, null],
  [{}, 'openai', FLASH, null, null],
  [{}, 'deepseek openai', FLASH, null, null],
  ...['off', 'None', '0', 'FALSE'].map((careful) => [{ careful }, BOTH, FLASH, null, null]),
  [{ careful: 'off', standby: TERRA }, BOTH, FLASH, null, TERRA],
  [{ standby: 'off' }, BOTH, FLASH, TERRA, TERRA],
  [{ careful: ASTRA3 }, BOTH, FLASH, ASTRA3, ASTRA3],
  [{ careful: TERRA }, 'deepseek', FLASH, TERRA, TERRA], // 自己写明的，不看有没有密钥
  [{ careful: FLASH }, BOTH, FLASH, null, null],
  [{ careful: FLASH, standby: GROK }, BOTH, FLASH, null, GROK],
  [{ careful: 'no-such' }, BOTH, FLASH, null, null],
  [{ careful: 'no-such', standby: TERRA }, BOTH, FLASH, null, TERRA],
  [{ hands: TERRA }, BOTH, TERRA, null, FLASH],
  [{ hands: ` ${TERRA} ` }, BOTH, TERRA, null, FLASH],
  [{ hands: TERRA }, 'proxy-openai', TERRA, null, null],
  [{ hands: TERRA }, 'openai', TERRA, null, null],
  [{ hands: TERRA, standby: 'off' }, BOTH, TERRA, null, null],
  [{ hands: TERRA, standby: TERRA }, BOTH, TERRA, null, null],
  [{ hands: TERRA, careful: 'off' }, BOTH, TERRA, null, FLASH],
  [{ hands: TERRA, standby: 'no-such' }, BOTH, TERRA, null, null],
  [{ hands: ASTRA2 }, BOTH, ASTRA2, TERRA, TERRA],
  [{ hands: ASTRA2, careful: 'off' }, BOTH, ASTRA2, null, FLASH],
  [{ hands: ASTRA2, careful: ASTRA2 }, BOTH, ASTRA2, null, FLASH],
  [{ hands: GROK }, 'proxy-xai', GROK, null, null],
  [{ hands: GROK }, 'deepseek proxy-xai', GROK, null, FLASH],
  [{ hands: GROK }, 'deepseek proxy-xai proxy-openai', GROK, TERRA, TERRA],
  [{ hands: FLASH }, 'deepseek', FLASH, null, null],
  [{ hands: FLASH, standby: GROK }, 'deepseek', FLASH, null, GROK],
]

await isolate() // 每家都没有密钥：下面给规划器的是假的凭据
const profiles = await listProfiles()
/** 能走反代的，有反代的密钥就从那儿走，和 listProfiles 一样。 */
const through = (keys) => profiles.map((p) => (keys.split(' ').includes(`proxy-${p.provider}`) ? { ...p, provider: `proxy-${p.provider}` } : p))
const choose = (choices, keys = '') => chooseRoles({ ...choices, profiles: through(keys), hasKey: (id) => keys.split(' ').includes(id) })
const who = (roles) => [roles.hands.using, roles.careful.using, roles.standby.using]

test('三个角色是谁，和规则搬家之前一样', () => {
  for (const [choices, keys, ...expected] of TABLE) assert.deepEqual(who(choose(choices, keys)), expected, `${JSON.stringify(choices)}，有 ${keys || '不出一把密钥'}`)
})

test('规划器照着办：细看的是它，动手的报没钱以后换的也是它', async () => {
  const look = { seq: 1, at: 0, display: { id: 1, x: 0, y: 0, width: 100, height: 60 }, picture: { data: 'AAAA', width: 100, height: 60 }, front: null, controls: { elements: [], texts: [] } }
  for (const [choices, keys, hands, careful, standby] of TABLE) {
    const roles = choose(choices, keys)
    const asked = []
    const fetch = async (url, { body }) => { asked.push(JSON.parse(body).model); return asked.length === 1 ? new Response('{"error":{"message":"Insufficient Balance"}}', { status: 402 }) : new Response(reply('none')) }
    const provider = { baseUrl: 'https://service.invalid/v1', apiKey: 'fake-key-for-tests' }
    const helper = async (id) => id && createScreenPlanner(id, { fetch, provider })
    const planner = await createScreenPlanner(roles.hands.using, { fetch, provider, careful: await helper(roles.careful.using), standby: await helper(roles.standby.using) })
    assert.deepEqual([planner.profile.id, planner.careful?.profile.id ?? null], [hands, careful], JSON.stringify(choices))
    const run = async () => { for await (const _ of planner.ask({ now: { said: [{ text: '点一下' }], did: [], notes: [], look } })) { /* 只看问了谁 */ } }
    if (standby) await run()
    else await assert.rejects(run(), { status: 402 })
    assert.deepEqual(asked.map((model) => profiles.find((p) => p.model === model).id), [hands, standby].filter(Boolean), JSON.stringify(choices))
  }
})

test('动手的档案没有：名字照样交出去，由规划器报；说得出是没有', async () => {
  assert.deepEqual(choose({ hands: 'no-such' }, BOTH).hands, { using: 'no-such', why: 'missing' })
  await assert.rejects(createScreenPlanner('no-such'), /没有这个能力档案：no-such/)
})

test('为什么是它、为什么没有', () => {
  const why = (choices, keys, role) => choose(choices, keys)[role].why
  assert.deepEqual(['hands', 'careful', 'standby'].map((role) => why({}, BOTH, role)), ['default', 'auto', 'careful_covers'])
  assert.deepEqual(['hands', 'careful', 'standby'].map((role) => why({}, 'deepseek', role)), ['default', 'no_key', 'same'])
  assert.deepEqual(['hands', 'careful', 'standby'].map((role) => why({ hands: TERRA }, BOTH, role)), ['chosen', 'not_needed', 'auto'], '动手的自己就看得准，用不着另外请')
  assert.equal(why({ careful: ASTRA3 }, BOTH, 'careful'), 'chosen')
  assert.equal(why({ careful: 'off' }, BOTH, 'careful'), 'off')
  assert.equal(why({ careful: FLASH }, BOTH, 'careful'), 'same')
  assert.equal(why({ careful: 'no-such' }, BOTH, 'careful'), 'missing')
  assert.equal(why({ hands: GROK }, 'proxy-xai', 'standby'), 'no_key')
})

test('没有密钥的说实话：选了谁照样写着是谁，好说清缺的是哪一家的', () => {
  const all = (choices, keys) => Object.values(choose(choices, keys)).map(({ using, why }) => `${using} ${why}`)
  assert.deepEqual(all({}, ''), [`${FLASH} no_key`, 'null no_key', 'null no_key'])
  assert.deepEqual(all({ hands: TERRA }, 'deepseek'), [`${TERRA} no_key`, 'null not_needed', `${FLASH} auto`])
  assert.deepEqual(all({ careful: TERRA }, 'deepseek'), [`${FLASH} default`, `${TERRA} no_key`, `${TERRA} no_key`], '细看的那个没有密钥，也顶不了班')
  assert.deepEqual(all({ standby: GROK }, 'deepseek'), [`${FLASH} default`, 'null no_key', `${GROK} no_key`])
  assert.deepEqual(all({ careful: TERRA, standby: GROK }, 'deepseek openai'), [`${FLASH} default`, `${TERRA} chosen`, `${TERRA} careful_covers`], '官方的那把，自己选了就用得上')
})

test('写位置的办法不一样的搭不起来，看不了图的不能用，都说得出原因', () => {
  // 设置页给的用户的模型只有存下来的那几样，没补全过
  const mine = [
    { id: 'm_far', provider: 'c_1', capabilities: { coordSpace: 'norm-1000' } }, { id: 'm_near', provider: 'c_1', capabilities: {} },
    { id: 'm_blind', provider: 'c_1', capabilities: { vision: false } }, { id: 'm_google', provider: 'gemini', capabilities: {} },
  ]
  const choose = (choices) => chooseRoles({ ...choices, profiles: [...profiles, ...mine], hasKey: () => true })
  assert.deepEqual(choose({ careful: 'm_far' }).careful, { using: null, why: 'other_space' })
  assert.deepEqual(choose({ careful: 'm_google' }).careful, { using: null, why: 'other_space' }, '没写的，照那一家的习惯')
  assert.deepEqual(choose({ careful: 'm_near' }).careful, { using: 'm_near', why: 'chosen' })
  assert.deepEqual(choose({ careful: 'm_blind' }).careful, { using: null, why: 'no_vision' })
  assert.deepEqual(choose({ hands: 'm_blind' }).hands, { using: 'm_blind', why: 'no_vision' })
  assert.deepEqual(who(choose({ hands: 'm_far' })), ['m_far', null, null], '自动的那两个也一样不混用')
  assert.deepEqual(choose({ hands: 'm_far', careful: 'm_google' }).careful, { using: 'm_google', why: 'chosen' })
})

const asChoices = (list) => list.map((p) => ({ id: p.id, label: p.label, connection: p.provider }))
const EARS = [{ id: 'moss-ear', label: 'MOSS 听写', connection: 'moss' }, { id: 'on-device', label: '本机听写', connection: 'on-device' }, { id: 'gemini-live', label: 'Gemini Live', connection: 'gemini' }, { id: 'moss-live', label: 'MOSS-Live', connection: 'moss' }]
const sees = (roles, voice, more = {}) => whoSees(roles, { voice, choices: [...asChoices(profiles.map((p) => (p.id.startsWith('gpt') ? { ...p, provider: 'proxy-openai' } : p))), ...EARS], ...more })

test('什么发给谁：每一步都看的、偶尔看一眼的分开说', () => {
  const ear = { mode: 'ear', using: 'on-device' }
  assert.deepEqual(sees(choose({}, 'deepseek'), ear), [{ who: 'DeepSeek', what: 'screen', when: ['always'] }, { who: 'DeepSeek', what: 'words', when: ['always'] }])
  assert.deepEqual(sees(choose({}, BOTH), ear), [
    { who: 'DeepSeek', what: 'screen', when: ['always'] },
    { who: 'OpenAI（代理）', what: 'screen', when: ['icons', 'routes', 'stuck', 'hands_down'] },
    { who: 'DeepSeek', what: 'words', when: ['always'] },
    { who: 'OpenAI（代理）', what: 'words', when: ['icons', 'stuck', 'hands_down'] },
  ])
  assert.deepEqual(sees(choose({ hands: TERRA }, BOTH), ear).filter((x) => x.what === 'screen'), [{ who: 'OpenAI（代理）', what: 'screen', when: ['always'] }, { who: 'DeepSeek', what: 'screen', when: ['hands_down'] }], '顶班的平常看不到')
  assert.equal(sees(choose({ hands: ASTRA2 }, BOTH), ear).length, 2, '两个角色是同一家的，只说一次')
})

test('没有密钥、用不了的那一家不算收到：什么都没配，就谁也没有；动手的没有密钥，只有顶班的看得到', () => {
  const ear = { mode: 'ear', using: 'on-device' }
  const got = (choices, keys) => sees(choose(choices, keys), ear).map(({ who, what, when }) => `${who} ${what} ${when.join(' ')}`)
  assert.deepEqual(got({}, ''), [])
  assert.deepEqual(got({ careful: TERRA, standby: GROK }, 'deepseek'), ['DeepSeek screen always', 'DeepSeek words always'])
  assert.deepEqual(got({ hands: TERRA }, 'deepseek'), ['DeepSeek screen hands_down', 'DeepSeek words hands_down'])
  assert.deepEqual(got({ hands: 'no-such' }, BOTH), [], '没有这个档案，规划器建不起来，顶班的也轮不到')
  const blind = { hands: { using: FLASH, why: 'no_vision' }, careful: { using: TERRA, why: 'chosen' }, standby: { using: TERRA, why: 'careful_covers' } }
  assert.deepEqual(sees(blind, ear), [])
})

test('声音发给谁：本机听写不出这台电脑；听写是说话的时候发，实时对话一直发', () => {
  const heard = (voice) => sees(choose({}, 'deepseek'), voice).filter((x) => x.what === 'audio')
  assert.deepEqual(heard({ mode: 'ear', using: 'on-device' }), [])
  assert.deepEqual(heard({ mode: 'off', using: null }), [])
  assert.deepEqual(heard({ mode: 'ear', using: 'moss-ear' }), [{ who: 'MOSS', what: 'audio', when: ['listening'] }])
  assert.deepEqual(heard({ mode: 'live', using: 'gemini-live' }), [{ who: 'Google', what: 'audio', when: ['always'] }])
})

test('对话的时候也给它看屏幕的，画面也算它一份', () => {
  const seen = (screen) => sees(choose({}, 'deepseek'), { mode: 'live', using: 'moss-live', screen }).filter((x) => x.what === 'screen').map((x) => [x.who, x.when])
  assert.deepEqual(seen(true), [['DeepSeek', ['always']], ['MOSS', ['always']]])
  assert.deepEqual(seen(false), [['DeepSeek', ['always']]])
})

test('做到哪一步写成的字：只发给实时对话的那一家，听写的不发', () => {
  const told = (voice) => sees(choose({}, 'deepseek'), voice).filter((x) => x.what === 'progress')
  assert.deepEqual(told({ mode: 'live', using: 'gemini-live' }), [{ who: 'Google', what: 'progress', when: ['always'] }])
  for (const voice of [{ mode: 'ear', using: 'moss-ear' }, { mode: 'off', using: null }, { mode: 'live', using: null }]) assert.deepEqual(told(voice), [])
})

test('每句话先拿去判定的那一家也收到你说的话；本来就一直收的，不说两遍', () => {
  const live = { mode: 'live', using: 'moss-live' }
  const words = (roles, judge) => sees(roles, live, { judge }).filter((x) => x.what === 'words').map((x) => [x.who, x.when])
  assert.deepEqual(words(choose({ hands: TERRA, careful: 'off', standby: 'off' }, BOTH), FLASH), [['OpenAI（代理）', ['always']], ['DeepSeek', ['always']]])
  assert.deepEqual(words(choose({ hands: TERRA }, BOTH), FLASH), [['OpenAI（代理）', ['always']], ['DeepSeek', ['always']]], '平常只顶班的，说的话每句都到它那儿')
  assert.deepEqual(words(choose({}, 'deepseek'), FLASH), [['DeepSeek', ['always']]])
  assert.deepEqual(words(choose({}, 'deepseek'), null), [['DeepSeek', ['always']]])
})

test('走的不是那一家自己的地址：写明经过哪个主机，和直接发给那一家的分开说', () => {
  const choices = [{ id: 'a', label: 'A', connection: 'openai', host: 'mirror.example' }, { id: 'b', label: 'B', connection: 'openai' }, { id: 'c', label: 'C', connection: 'c_1', host: undefined }]
  const roles = { hands: { using: 'a' }, careful: { using: 'b' }, standby: { using: 'c' } }
  assert.deepEqual(whoSees(roles, { choices, connections: [{ id: 'c_1', name: '书房那台' }] }).filter((x) => x.what === 'screen').map((x) => x.who), ['OpenAI（经 mirror.example）', 'OpenAI', '书房那台'])
})

test('自己接的服务用他起的名字；没给连接的，退回模型的名字', () => {
  const mine = { id: 'm_1', label: 'Qwen3-VL', connection: 'c_7f3a' }
  const roles = { hands: { using: 'm_1' }, careful: { using: null }, standby: { using: null } }
  const [named, bare] = [[{ id: 'c_7f3a', name: '书房那台' }], []].map((connections) => whoSees(roles, { choices: [mine], connections })[0].who)
  assert.deepEqual([named, bare], ['书房那台', 'Qwen3-VL'])
})

test('设置里写的是谁就是谁，环境变量写了的盖过它；空白的环境变量不算，写不用的是不用', async () => {
  await isolate({ files: { 'credentials.json': JSON.stringify({ version: 1, keys: { deepseek: { key: 'fake-key-deepseek-typed' } } }) } })
  const now = async (settings, env = {}) => who(await rolesNow(settings, { ...process.env, ...env }))
  const other = { screenProfile: ` ${ASTRA2} ` }
  assert.deepEqual(await now({}), [FLASH, null, null])
  assert.deepEqual(await now(other), [ASTRA2, null, FLASH], '换成了别的模型、缺省那个又有密钥，由它顶上')
  assert.deepEqual(await now(other, { HAMMOCK_SCREEN_PROFILE: TERRA }), [TERRA, null, FLASH])
  assert.deepEqual(await now(other, { HAMMOCK_SCREEN_PROFILE: ' ' }), [ASTRA2, null, FLASH])
  assert.deepEqual(await now({ ...other, screenStandbyProfile: 'off' }), [ASTRA2, null, null])
  assert.deepEqual(await now({ ...other, screenStandbyProfile: GROK }), [ASTRA2, null, GROK])
  assert.deepEqual(await now({ ...other, screenStandbyProfile: GROK }, { HAMMOCK_SCREEN_STANDBY: 'none' }), [ASTRA2, null, null])
  assert.deepEqual(await now({ ...other, screenCarefulProfile: TERRA }, { HAMMOCK_SCREEN_CAREFUL: 'none' }), [ASTRA2, null, FLASH])
})

test('照这台机器现在的样子算，每一家的密钥真的去找过：自己填地址的不填也行；还没存的那把也能先算进去', async () => {
  const mine = { id: 'm_1', kind: 'model', connection: 'c_1', model: 'a', label: '自己的', capabilities: {}, tuning: {}, limits: {}, probed: {} }
  await isolate({ files: {
    'credentials.json': JSON.stringify({ version: 1, keys: { openai: { key: 'fake-key-openai-typed' } } }),
    'models.json': JSON.stringify({ version: 1, connections: { c_1: { vendor: 'compatible', name: '书房那台', baseUrl: 'http://127.0.0.1:9/v1' } }, models: [mine] }),
  } })
  const why = async (settings, resolve) => Object.values(await rolesNow(settings, process.env, resolve)).map((r) => r.why)
  assert.deepEqual(await why({}), ['no_key', 'no_key', 'no_key'])
  assert.deepEqual(await why({ screenCarefulProfile: TERRA, screenProfile: GROK }), ['no_key', 'chosen', 'careful_covers'])
  assert.deepEqual(await why({ screenProfile: 'm_1' }), ['chosen', 'no_key', 'no_key'])
  const typed = (name, o) => resolveProvider(name, { ...o, given: name === 'deepseek' ? { key: 'fake-key-not-saved' } : {} })
  assert.deepEqual(await why({}, typed), ['default', 'no_key', 'same'])
})
