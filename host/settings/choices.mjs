/** 每一项设置：缺省是什么，环境变量、配置文件、缺省三样怎么取。文件里有、这里没列的键，读的时候原样带着，没有人用。 */

export const DEFAULT_SETTINGS = {
  // 数组时只许操作名单里的应用（包标识），别的一律不放行、也不弹窗问。测量台用它把被测代理关在当前任务的样例应用里
  // （见 host/actions/app-allowlist.mjs）。只能直接写配置文件。
  allowedApps: null,
  // 对话用哪个语音档案（host/voice/profiles/*.json 的 id），也就是选哪只耳朵；null 时用 DEFAULT_EAR_PROFILE。
  // 'moss-ear' 是 MOSS 听写（你说话时的声音、和你说的读音像的屏幕名字会发给 MOSS；没有密钥、连不上时本机听写顶着，会说出来），
  // 'on-device' 只用本机听写（声音不出这台机器），'off' 是不听。
  // 它决定声音发给哪一家，所以只能在应用的设置窗口里改，或者直接写配置文件（环境变量 HAMMOCK_VOICE_PROFILE 优先）。
  voiceProfile: null,
  // 对话时把屏幕画面也给语音模型看（档案 capabilities.vision 为 'screen' 时才有用）。环境变量 HAMMOCK_VOICE_SCREEN 优先。
  // 打开后对话期间屏幕画面会持续发给语音服务，所以只能直接写配置文件。
  voiceScreen: false,
  // 这些应用（包标识）在最前面时屏幕画面暂停、不发新帧。null 时用缺省名单（常见的密码管理器和“钥匙串访问”）。
  voiceScreenPauseApps: null,
  // 一句话的判定（host/models/judge.mjs，抢跑用）借哪个规划模型档案；null 时用判定模块自己的缺省（实测够快的那个）。
  // 环境变量 HAMMOCK_JUDGE_PROFILE 优先。
  voiceJudgeProfile: null,
  // 边听边做：用户还在说，已经说完的分句就开始做。false 时等整句说完再做。环境变量 HAMMOCK_VOICE_EARLY 优先。
  voiceEarly: true,
  // 本机听写走在前面：系统自带的识别和语音模型同时听，动手用走得快的那份，对错以语音模型的为准。
  // 声音不出这台机器；只在边听边做开着、macOS 26 起、系统装了中文听写时有。环境变量 HAMMOCK_VOICE_EAR 优先。
  voiceEar: true,
  // 看屏幕、动手的模型档案（docs/dev/screen.md）。null 时用 DEFAULT_SCREEN_PROFILE。整块屏幕的画面和你说的话会发给它那一家。
  // 环境变量 HAMMOCK_SCREEN_PROFILE 优先。
  screenProfile: null,
  // 看得更准、也更慢的那个：卡住了要想一想、在地图上找路时用。null：配了反代的 OpenAI 密钥就用 DEFAULT_CAREFUL_PROFILE，
  // 没配就都用上面那个；'off'：不用。画面也会发给它那一家。环境变量 HAMMOCK_SCREEN_CAREFUL 优先。
  screenCarefulProfile: null,
  // 动手的和看得准的是同一个时，它用不了（没额度、连不上）由谁顶上。null：配了 DEFAULT_SCREEN_PROFILE 的密钥就用它；'off'：不换，停下来说一声。
  // 画面也会发给它那一家。环境变量 HAMMOCK_SCREEN_STANDBY 优先。
  screenStandbyProfile: null,
  // 这些应用（包标识）的窗口不进画面，模型看不见。null 时用缺省名单（常见的密码管理器和“钥匙串访问”）。
  screenHiddenApps: null,
  // 说“上网搜……”时打开的网址，%s 换成要搜的词；null 用必应。环境变量 HAMMOCK_SEARCH_URL 优先。
  screenSearchUrl: null,
  // 本机听写听哪种话（“zh-CN”“en-US”），系统里要装了那种语言的听写。环境变量 HAMMOCK_VOICE_LOCALE 优先。
  voiceLocale: 'zh-CN',
}

/** screenProfile 没写时用的：量过的几个里最快的（第一个字 0.35 到 0.6 秒），能看图。 */
export const DEFAULT_SCREEN_PROFILE = 'deepseek-flash'
/** screenCarefulProfile 没写、密钥又有时用的：在地图上找路 12 次全对，3 秒多一点。 */
export const DEFAULT_CAREFUL_PROFILE = 'gpt-6.1-terra'

/** voiceProfile 没写时用的耳朵。同一批录音，整句一字不差的，它 88%，只用本机听写 53%（host/voice/README.md 的“MOSS 听写”）。 */
export const DEFAULT_EAR_PROFILE = 'moss-ear'

/** voiceScreenPauseApps 没写时用的名单。 */
export const DEFAULT_VOICE_SCREEN_PAUSE_APPS = Object.freeze([
  'com.apple.keychainaccess', // 钥匙串访问
  'com.apple.Passwords', // 密码（macOS 15 起）
  'com.1password.1password', // 1Password 8
  'com.agilebits.onepassword7', // 1Password 7
  'com.bitwarden.desktop', // Bitwarden
  'org.keepassxc.keepassxc', // KeePassXC
  'com.lastpass.LastPass', // LastPass
])

/** 对话用的语音档案：环境变量 HAMMOCK_VOICE_PROFILE 优先，其次设置里的 voiceProfile，都没有时用 DEFAULT_EAR_PROFILE（打开就听，不出声）。写 'off' 是不要。 */
export function voiceProfileFrom(settings, env = process.env) {
  const fromEnv = typeof env.HAMMOCK_VOICE_PROFILE === 'string' ? env.HAMMOCK_VOICE_PROFILE.trim() : ''
  const v = fromEnv || (typeof settings?.voiceProfile === 'string' ? settings.voiceProfile.trim() : '')
  if (v === 'off') return null
  return v || DEFAULT_EAR_PROFILE
}

/**
 * 看得更准的那个模型的档案名；不用是 null。主机照 host/models/roles.mjs 挑（还要看两边搭不搭），这个只给测量台用。
 * @param {{hasKey?:boolean}} [o]   DEFAULT_CAREFUL_PROFILE 那一家的密钥有没有
 */
export function screenCarefulFrom(settings, env = process.env, { hasKey = false } = {}) {
  const v = String(env.HAMMOCK_SCREEN_CAREFUL?.trim() || (typeof settings?.screenCarefulProfile === 'string' ? settings.screenCarefulProfile.trim() : ''))
  if (/^(?:off|none|0|false)$/i.test(v)) return null
  return v || (hasKey ? DEFAULT_CAREFUL_PROFILE : null)
}

/** 不进画面的应用。 */
export function screenHiddenAppsFrom(settings) {
  return Array.isArray(settings?.screenHiddenApps)
    ? settings.screenHiddenApps.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
    : [...DEFAULT_VOICE_SCREEN_PAUSE_APPS]
}

/** 干活、盯着的时候让屏幕一直亮着：缺省要；HAMMOCK_KEEP_AWAKE=0 或者设置里的 screenKeepAwake 写 false，就照常锁屏。 */
export function screenKeepAwakeFrom(settings, env = process.env) {
  const fromEnv = env.HAMMOCK_KEEP_AWAKE?.trim()
  return fromEnv ? fromEnv !== '0' : settings?.screenKeepAwake !== false
}

/** 上网搜用的网址；没写、写得不对的是 null，用 host/screen/hands.mjs 的缺省。 */
export function screenSearchUrlFrom(settings, env = process.env) {
  return searchUrl(String(env.HAMMOCK_SEARCH_URL?.trim() || settings?.screenSearchUrl || ''))
}

/** 一句话的判定用的档案：环境变量 HAMMOCK_JUDGE_PROFILE 优先，其次 voiceJudgeProfile；都没有是 undefined（用判定模块的缺省）。 */
export function voiceJudgeProfileFrom(settings, env = process.env) {
  const fromEnv = typeof env.HAMMOCK_JUDGE_PROFILE === 'string' ? env.HAMMOCK_JUDGE_PROFILE.trim() : ''
  if (fromEnv) return fromEnv
  const v = settings?.voiceJudgeProfile
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

/** 开关类的环境变量：1/true/on/yes 开，0/false/off/no 关，别的（包括没设）是 null。 */
function switchFrom(raw) {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return ['1', 'true', 'on', 'yes'].includes(v) ? true : ['0', 'false', 'off', 'no'].includes(v) ? false : null
}

/** 边听边做开不开：环境变量 HAMMOCK_VOICE_EARLY 优先，其次 voiceEarly；缺省开。 */
export function voiceEarlyFrom(settings, env = process.env) {
  return switchFrom(env.HAMMOCK_VOICE_EARLY) ?? settings?.voiceEarly !== false
}

/** 停顿这么久，本机听写就让这一段定稿（契约“音频进程”的 ear.endMs）。 */
export const VOICE_EAR_END_MS = 200

/** 本机听写开不开：环境变量 HAMMOCK_VOICE_EAR 优先，其次 voiceEar；缺省开。开时返回 AudioPort 的 ear 选项，关时是 null。 */
export function voiceEarFrom(settings, env = process.env) {
  const on = switchFrom(env.HAMMOCK_VOICE_EAR) ?? settings?.voiceEar !== false
  const locale = localeName(String(env.HAMMOCK_VOICE_LOCALE?.trim() || settings?.voiceLocale || ''))
  return on ? { locale: locale ?? DEFAULT_SETTINGS.voiceLocale, endMs: VOICE_EAR_END_MS } : null
}

/**
 * 和这份语音档案说话时，每句话要不要先拿去判定一下（host/models/judge.mjs）：说的话会因此多发给一家。
 * 主机接不接它、隐私页写不写那一家，都看这一处。
 * @param {Object} [profile]   语音档案
 */
export const usesJudge = (profile) => profile?.capabilities?.speaks !== false && profile?.dispatch === 'transcript'

/** 实时对话说不说出声：没写就出声。不出声的，话都写在屏幕上。 */
export const voiceSoundFrom = (settings) => settings?.voiceSound !== false

/**
 * 对话时给语音模型看屏幕的设置：enabled 由环境变量 HAMMOCK_VOICE_SCREEN（1/true/on 开，0/false/off 关）优先，
 * 其次设置里的 voiceScreen；pauseForApps 是 voiceScreenPauseApps（没写时用缺省名单）。
 */
export function voiceScreenFrom(settings, env = process.env) {
  const enabled = switchFrom(env.HAMMOCK_VOICE_SCREEN) ?? settings?.voiceScreen === true
  const pauseForApps = Array.isArray(settings?.voiceScreenPauseApps)
    ? settings.voiceScreenPauseApps.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
    : [...DEFAULT_VOICE_SCREEN_PAUSE_APPS]
  return { enabled, pauseForApps }
}

// ───────── 设置窗口能改的键（docs/dev/product-contract.md 第 5 节） ─────────

// 写得对的原样给回来（去掉首尾空白），没写、写得不对是 null
const word = (v) => (typeof v === 'string' && v.trim()) || null
const wordOrOff = (v) => (/^(?:off|none|0|false)$/i.test(word(v) ?? '') ? 'off' : word(v))
const flag = (v) => (typeof v === 'boolean' ? v : null)
const like = (pattern) => (v) => (pattern.test(word(v) ?? '') ? word(v) : null)
const searchUrl = like(/^https?:\/\/[^\s/]+\S*%s/)
const localeName = like(/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/)

/**
 * env：哪个环境变量能把它定死；read：文件里、设置窗口里写的是什么；readEnv：环境变量里的写法不一样时另给；
 * using：实际用的是什么（用哪个模型、哪只耳朵不在这儿，谁给谁顶班归 host/models/roles.mjs）；launcher：只有启动器自己看，改了不用重启主机。
 */
export const SETTABLE = Object.freeze({
  screenProfile: { env: 'HAMMOCK_SCREEN_PROFILE', read: word },
  screenCarefulProfile: { env: 'HAMMOCK_SCREEN_CAREFUL', read: wordOrOff },
  screenStandbyProfile: { env: 'HAMMOCK_SCREEN_STANDBY', read: wordOrOff },
  voiceProfile: { env: 'HAMMOCK_VOICE_PROFILE', read: word },
  voiceLocale: { env: 'HAMMOCK_VOICE_LOCALE', read: localeName, using: (settings, env) => voiceEarFrom(settings, env)?.locale ?? DEFAULT_SETTINGS.voiceLocale },
  screenHiddenApps: { read: (v) => (Array.isArray(v) ? screenHiddenAppsFrom({ screenHiddenApps: v }) : null), using: screenHiddenAppsFrom },
  screenSearchUrl: { env: 'HAMMOCK_SEARCH_URL', read: searchUrl, using: screenSearchUrlFrom },
  screenKeepAwake: { env: 'HAMMOCK_KEEP_AWAKE', read: flag, readEnv: (v) => v.trim() !== '0', using: screenKeepAwakeFrom },
  voiceSound: { read: flag, using: voiceSoundFrom },
  /** 连模型服务时走系统设置里的代理。这一项和下一项都由 host/core/net.mjs 照办，启动器只管把系统设置的代理带过来。 */
  systemProxy: { read: flag, using: (settings) => settings?.systemProxy === true },
  /** 除了 Node 自带的根证书，也认这台 Mac 信任的（公司网络、会解密流量的代理）。 */
  systemCertificates: { read: flag, using: (settings) => settings?.systemCertificates === true },
  checkUpdates: { read: flag, using: (settings) => settings?.checkUpdates !== false, launcher: true },
})

/**
 * 这一项现在写的是什么、是谁定的。
 * @param {Object} stored   配置文件里的原样，没有补过缺省值
 * @returns {{value:any, from:'env'|'config'|'default'}}   from 是 env 时，改文件不管用
 */
export function choiceOf(key, stored, env = process.env) {
  const { env: name, read, readEnv = read } = SETTABLE[key]
  if (name && env[name]?.trim()) return { value: readEnv(env[name]), from: 'env' }
  const value = read(stored?.[key])
  return { value, from: value === null ? 'default' : 'config' }
}
