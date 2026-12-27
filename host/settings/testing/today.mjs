/**
 * 固定现状：同一批样例设置，读出来是什么、每一项取成什么。样例里有几份带着以前的版本才有的键：没有人用了，读的时候照样容得下，原样带着。
 * today.json 是标准答案，不是拿现在的代码跑出来的；host/settings/today.test.mjs 拿现在的跑一遍，逐项比。有意改了规矩才改它。
 * 里面的密钥、地址都是编的。
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, resolve, sep } from 'node:path'

const FAKE = 'sk-fake-not-a-real-key-0001'

/** 名字 → 文件里写的内容。字符串原样写进去，null 是没有这个文件。 */
export const SAMPLES = {
  '没有文件': null,
  '空的': {},
  '只有密钥': { api_key: FAKE },
  '旧版存过的全部键': {
    api_key: FAKE, base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', enabled: true, allowSystemInput: false, showPreview: false,
    showAnimations: true, autoApproveApps: false, allowedApps: null, firstUseDismissed: true, profile: '', voiceProfile: null, voiceOperator: 'planner',
    voiceScreen: false, voiceScreenPauseApps: null, voiceJudgeProfile: null, voicePlannerProfile: null, voiceEarly: true, voiceEar: true, flowForText: false,
    screenProfile: null, screenCarefulProfile: null, screenStandbyProfile: null, screenHiddenApps: null, screenSearchUrl: null, voiceLocale: 'zh-CN',
  },
  '试用脚本写的': { enabled: true, allowSystemInput: false, autoApproveApps: false, firstUseDismissed: true, screenProfile: 'deepseek-flash' },
  '测量台写的': {
    api_key: FAKE, base_url: 'https://proxy.example/v1', model: 'gpt-6.1-terra', profile: 'gpt-6.1-terra', enabled: true, allowSystemInput: false,
    showPreview: true, showAnimations: false, autoApproveApps: false, allowedApps: [], firstUseDismissed: true,
  },
  '带不认识的键': { screenProfile: 'gpt-6.2-astra', note: '自己记的一句', later: { a: [1, 2] }, api_key: FAKE },
  '类型写错': {
    api_key: 12345, base_url: ['https://a.example/v1'], model: null, enabled: 'false', showPreview: 0, allowedApps: 'Mail', screenHiddenApps: 'com.example.vault',
    screenKeepAwake: 'false', screenProfile: {}, screenCarefulProfile: 3, screenStandbyProfile: true, screenSearchUrl: 7, voiceProfile: 7, voiceLocale: 5,
    voiceEar: 'no', voiceEarly: 0, voiceOperator: [], voiceScreen: 'yes', voiceScreenPauseApps: {}, voiceJudgeProfile: 1, voicePlannerProfile: false, flowForText: 1,
  },
  '旧字段': { vision: true, api_key: FAKE, model: 'deepseek-flash' },
  '手写的几项': {
    voiceProfile: 'on-device', screenCarefulProfile: 'off', screenHiddenApps: ['com.example.diary', ' com.example.vault ', 3, ''], voiceLocale: 'en-US',
    screenSearchUrl: 'https://find.example/s?q=%s', screenKeepAwake: false, allowedApps: ['com.apple.TextEdit'],
  },
  '换了动手的': { screenProfile: ' gpt-6.2-astra ', voiceProfile: 'moss-live', base_url: 'https://gateway.example/v1' },
  '旧版才有的几项': {
    profile: 'grok-4.7', voiceOperator: 'live', voiceScreen: true, voiceScreenPauseApps: [], voiceJudgeProfile: 'deepseek-flash', voicePlannerProfile: 'main',
    voiceEarly: false, voiceEar: false, flowForText: true, autoApproveApps: true, allowSystemInput: true, enabled: false,
  },
  '空白和不用': {
    api_key: '', base_url: '', screenProfile: ' ', screenCarefulProfile: 'OFF', screenStandbyProfile: 'none', voiceProfile: ' off ', voiceLocale: '',
    screenHiddenApps: [], screenSearchUrl: 'https://find.example/', voicePlannerProfile: ' ',
  },
  '坏的：多一个逗号': '{ "voiceProfile": "on-device", "screenCarefulProfile": "off", "allowedApps": [], }\n',
  '坏的：空文件': '',
  '坏的：写到一半': '{\n  "api_key": "sk-fake-not-a',
}

/** 环境里已经有的：每一项怎么取值只看 HAMMOCK_*。 */
const CHOICE_ENVS = {
  '干净': {},
  '全定死': {
    HAMMOCK_VOICE_PROFILE: ' on-device ', HAMMOCK_SCREEN_PROFILE: 'grok-4.7', HAMMOCK_SCREEN_CAREFUL: 'none', HAMMOCK_SCREEN_STANDBY: 'gpt-6.3-astra', HAMMOCK_KEEP_AWAKE: '0',
    HAMMOCK_SEARCH_URL: 'https://env.example/?q=%s', HAMMOCK_JUDGE_PROFILE: 'deepseek-flash', HAMMOCK_VOICE_EARLY: 'off', HAMMOCK_VOICE_EAR: '1',
    HAMMOCK_VOICE_LOCALE: 'ja-JP', HAMMOCK_VOICE_SCREEN: 'yes',
  },
  '都是空白': {
    HAMMOCK_VOICE_PROFILE: ' ', HAMMOCK_SCREEN_PROFILE: '', HAMMOCK_SCREEN_CAREFUL: ' ', HAMMOCK_SCREEN_STANDBY: '', HAMMOCK_KEEP_AWAKE: ' ', HAMMOCK_SEARCH_URL: '',
    HAMMOCK_JUDGE_PROFILE: ' ', HAMMOCK_VOICE_EARLY: 'maybe', HAMMOCK_VOICE_EAR: '', HAMMOCK_VOICE_LOCALE: ' ', HAMMOCK_VOICE_SCREEN: '',
  },
}

/** 这个进程里先把会串进来的变量去掉。 */
export function cleanEnvironment() {
  for (const name of Object.keys(process.env)) if (/^(?:HAMMOCK|DEEPSEEK)_/.test(name)) delete process.env[name]
}

async function withEnv(env, fn) {
  Object.assign(process.env, env)
  try { return await fn() } finally { for (const name of Object.keys(env)) delete process.env[name] }
}

/** 只往临时目录里写：忘了指设置目录，落到的就是这台电脑上真的那份设置，一写就盖掉了。 */
export function put(path, content) {
  if (!resolve(path).startsWith(resolve(tmpdir()) + sep)) throw new Error('样例只能写进临时目录，这里不是')
  mkdirSync(dirname(path), { recursive: true })
  rmSync(`${path}.bak`, { force: true }) // 上一份样例留下的备份不算这一份的
  if (content === null) rmSync(path, { force: true })
  else writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content))
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** 只留和缺省不一样的几项，好看出每份样例到底改了什么；缺省值自己另外整份存着。 */
function delta(settings, defaults) {
  const missing = Object.keys(defaults).filter((k) => !(k in settings))
  return { ...Object.fromEntries(Object.entries(settings).filter(([k, v]) => !(k in defaults) || !same(v, defaults[k]))), ...(missing.length ? { '少了': missing } : {}) }
}

/** 每一项取成什么。screenCareful 是两种：没有密钥、有密钥。 */
function choices(c, settings, env) {
  const list = (v) => (same(v, c.DEFAULT_VOICE_SCREEN_PAUSE_APPS) ? '缺省名单' : v)
  const screen = c.voiceScreenFrom(settings, env)
  return {
    voiceProfile: c.voiceProfileFrom(settings, env),
    screenProfile: c.choiceOf('screenProfile', settings, env).value ?? c.DEFAULT_SCREEN_PROFILE,
    screenCareful: [c.screenCarefulFrom(settings, env), c.screenCarefulFrom(settings, env, { hasKey: true })],
    screenHiddenApps: list(c.screenHiddenAppsFrom(settings)),
    screenKeepAwake: c.screenKeepAwakeFrom(settings, env),
    screenSearchUrl: c.screenSearchUrlFrom(settings, env),
    voiceJudgeProfile: c.voiceJudgeProfileFrom(settings, env) ?? null,
    voiceEarly: c.voiceEarlyFrom(settings, env),
    voiceEar: c.voiceEarFrom(settings, env),
    voiceScreen: [screen.enabled, list(screen.pauseForApps)],
  }
}

/** 载入时就定死的位置，另外比（atLoad）。 */
const PLACES = { REPO_ROOT: 1, HELPER_EXECUTABLE: 1, CONFIG_PATH: 1 }

/** 家目录和仓库的位置每台机器不一样，换成记号。 */
const portable = (value, root) => JSON.parse(JSON.stringify(value).replaceAll(root, '〈仓库〉').replaceAll(homedir(), '〈家〉'))

/** 位置在载入时就定了：每一种环境各载入一次。@param {(n:number)=>Promise<Object>} load   每次给一份新的模块 */
export async function atLoad(load) {
  const places = {}
  for (const [n, [name, env]] of [['没写', {}], ['都写了', { HAMMOCK_CONFIG_DIR: '/tmp/fake-config', HAMMOCK_HELPER_PATH: '/tmp/fake-helper' }]].entries()) {
    const m = await withEnv(env, () => load(n))
    places[name] = portable({ REPO_ROOT: m.REPO_ROOT, HELPER_EXECUTABLE: m.HELPER_EXECUTABLE, CONFIG_PATH: m.CONFIG_PATH }, m.REPO_ROOT)
  }
  return { '位置': places }
}

/** @param {Object} c   paths、native、choices、store 几份导出的 */
export async function today(c) {
  const fixed = Object.fromEntries(Object.entries(c).filter(([k, v]) => /^[A-Z_]+$/.test(k) && typeof v !== 'function' && !(k in PLACES) && k !== 'SETTABLE'))
  const out = { '定死的值': portable(fixed, c.REPO_ROOT), '样例': {} }
  for (const [name, content] of Object.entries(SAMPLES)) {
    put(c.CONFIG_PATH, content)
    const settings = await c.loadConfig()
    out['样例'][name] = {
      '读出来': delta(settings, c.DEFAULT_SETTINGS),
      '取成': Object.fromEntries(Object.entries(CHOICE_ENVS).map(([at, env]) => [at, choices(c, settings, env)])),
    }
  }
  return JSON.parse(JSON.stringify(out))
}

/** 每份样例的每一格写成一行，改了哪儿一眼看得出。 */
export function print(value, depth = 0) {
  if (depth >= 4 || typeof value !== 'object' || value === null || Array.isArray(value)) return JSON.stringify(value)
  const pad = ' '.repeat(depth + 1)
  const rows = Object.entries(value).map(([k, v]) => `${pad}${JSON.stringify(k)}: ${print(v, depth + 1)}`)
  return rows.length ? `{\n${rows.join(',\n')}\n${' '.repeat(depth)}}` : '{}'
}
