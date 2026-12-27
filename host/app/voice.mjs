import { appendFileSync } from 'node:fs'
import { LAUNCHER_BUNDLE_IDS } from '../core/product.mjs'
import { DEFAULT_SETTINGS, usesJudge, voiceEarFrom, voiceEarlyFrom, voiceJudgeProfileFrom, voiceScreenFrom, voiceSoundFrom } from '../settings/choices.mjs'
import { createTracer } from '../lib/trace.mjs'

/** 语音前台用到的模块。hook：测试时换成哪个文件（./hooks.mjs）。 */
const MODULES = {
  front: { load: () => import('../voice/front.mjs') },
  voice: { hook: 'HAMMOCK_VOICE_MODULE', load: () => import('../voice/index.mjs') },
  audio: { hook: 'HAMMOCK_AUDIO_MODULE', load: () => import('../voice/audio-port.mjs') },
  // 下面两样会出声的档案才用得上
  screen: { hook: 'HAMMOCK_SCREEN_FEED_MODULE', load: () => import('../voice/screen-feed.mjs') },
  judge: { hook: 'HAMMOCK_JUDGE_MODULE', load: () => import('../models/judge.mjs') },
}

/**
 * 语音前台：包在外壳端口外面，对话的事都归它。接不上（档案没有、模块坏了）时是 null，说一声为什么，主机照常启动，只是没有对话。
 * 设置在启动时读一次，改了重启才生效。
 *
 * @param {Object} o
 * @param {Object} o.port        外壳端口
 * @param {string} o.profileId   语音档案
 * @param {Object} o.settings
 * @param {Object} o.hooks
 * @param {'live'|'muted'|'off'|null} [o.hidden]    起来时胶囊藏着：藏之前在不在听
 * @param {(text:string)=>boolean} o.localCommand   这一段本机直接认得出，不用先判定
 */
export async function createVoiceFront({ port, profileId, settings, hooks, hidden = null, localCommand }) {
  const load = async (name) => {
    const { hook, load } = MODULES[name]
    try {
      return { mod: (hook && await hooks.load(hook)) || await load(), why: null }
    } catch (err) {
      return { mod: null, why: `${(hook && hooks.value(hook)) || `语音的 ${name} 模块`} 载不进来：${err?.message || err}` }
    }
  }
  const [front, voice, audio] = await Promise.all(['front', 'voice', 'audio'].map(load))
  const missing = [
    typeof front.mod?.VoiceFront !== 'function' && (front.why ?? 'host/voice/front.mjs 没有导出 VoiceFront'),
    typeof voice.mod?.createVoiceSession !== 'function' && (voice.why ?? '语音模块没有导出 createVoiceSession'),
    typeof audio.mod?.AudioPort !== 'function' && (audio.why ?? '音频模块没有导出 AudioPort'),
  ].filter(Boolean)
  if (missing.length) {
    console.warn(`[host] 对话没接（语音档案 ${profileId}）：${missing.join('；')}`)
    return null
  }
  let profile = null
  let profiles = null
  if (typeof voice.mod.listVoiceProfiles === 'function') {
    try {
      // 自带的在前，用户自己接的在后
      profiles = [...await voice.mod.listVoiceProfiles(), ...(await voice.mod.listUserVoiceProfiles?.() ?? [])]
    } catch (err) {
      console.warn(`[host] 对话没接：读语音档案出错：${err?.message || err}`)
      return null
    }
    profile = profiles.find((p) => p?.id === profileId) ?? null
    if (!profile) {
      console.warn(`[host] 对话没接：没有这个语音档案：${profileId}（已有：${profiles.map((p) => p?.id).join('、') || '没有'}）`)
      return null
    }
  }

  const tracer = createTracer('voice')
  const onLog = (line) => console.warn('[voice]', line)
  // 只听不说的档案：它不看屏幕、不自己动手，也不用判定
  const listens = profile?.capabilities?.speaks === false
  const screenSettings = voiceScreenFrom(settings)
  screenSettings.pauseForApps.push(...LAUNCHER_BUNDLE_IDS) // 引导和设置窗口也不给它看
  const { ScreenFeed, judge } = listens ? {} : await speaking({ load, settings, profile, screenSettings, tracer })
  // 边听边做：用户还在说，已经说完的分句就交给会话。要有判定，档案的 dispatch 是 transcript
  const early = voiceEarlyFrom(settings) && profile?.dispatch === 'transcript' && Boolean(judge)
  const ear = voiceEarFrom(settings)
  // 接不上语音模型时由自带的听写顶上
  const standIn = !listens ? profiles?.find((p) => p.connector === 'on-device')?.id ?? null : null
  // voiceSound 是在设置里选实时对话的时候写下的。没有它的，是自己在配置里写好 voiceProfile 的人：长短都由语音模型说，念什么写什么，
  // 也不告诉它他说哪种话
  const chosen = settings.voiceSound !== undefined
  const debug = wireLog(process.env.HAMMOCK_VOICE_DEBUG)
  const made = new front.mod.VoiceFront({
    port,
    profileId,
    early,
    // 只听不说的档案全靠本机听写，不管边听边做开没开
    ear: early || listens || standIn ? ear : null,
    sound: voiceSoundFrom(settings),
    alongside: chosen,
    // 他没改过说哪种话的，就不跟语音模型说
    language: chosen && ear && ear.locale !== DEFAULT_SETTINGS.voiceLocale ? ear.locale : null,
    standIn,
    hidden,
    localCommand,
    createSession: debug ? (id, options = {}) => voice.mod.createVoiceSession(id, { ...options, debug }) : voice.mod.createVoiceSession,
    listProfiles: profiles && (async () => profiles),
    createAudio: () => new audio.mod.AudioPort({ tracer, onLog }),
    judge: judge ?? null,
    createScreenFeed: ScreenFeed ? () => testPattern(new ScreenFeed({ tracer, onLog })) : null,
    screen: screenSettings,
    tracer,
    log: onLog,
  })
  console.log(`[host] 对话：${profileId}（看屏幕 ${screenSettings.enabled && ScreenFeed ? '开' : '关'}${judge ? '，一句话的判定已接' : ''}${early ? '，边听边做' : ''}）`)
  return made
}

/** 会出声的档案另外要的两样。都是有就用、没有就说一声。 */
async function speaking({ load, settings, profile, screenSettings, tracer }) {
  const [screen, judge] = await Promise.all(['screen', 'judge'].map(load))
  const ScreenFeed = typeof screen.mod?.ScreenFeed === 'function' ? screen.mod.ScreenFeed : null
  if (screenSettings.enabled && !ScreenFeed) console.warn(`[host] 设置打开了看屏幕，但 ${screen.why ?? '没有 ScreenFeed'}，这次不看屏幕`)
  const parts = { ScreenFeed, judge: null }
  // 一句话的判定（只看文字）：档案的 dispatch 为 'transcript' 时用来抢跑。只建一次、一直复用。不用规划模型的档案（走反代的 gpt
  // 判一句要 1.3 秒，一句也赶不上）：缺省交给判定模块用它实测够快的那个（deepseek-flash），voiceJudgeProfile / HAMMOCK_JUDGE_PROFILE
  // 可以换。建的时候就解析凭据，缺了在启动时报出来，这次不用它。timeoutMs 和语音前台等它的上限一致（contract：1200 毫秒）
  if (!usesJudge(profile)) return parts
  if (typeof judge.mod?.createUtteranceJudge !== 'function') {
    console.warn(`[host] 想用一句话的判定，但 ${judge.why ?? '判定模块没有导出 createUtteranceJudge'}，这次不用它`)
    return parts
  }
  try {
    parts.judge = await judge.mod.createUtteranceJudge(voiceJudgeProfileFrom(settings), { tracer, timeoutMs: 1200, onWarning: (text) => console.warn('[voice]', text) })
    // 进程第一次建加密连接要读系统的证书，会占住主线程 0.1 到 1.7 秒（量过）：启动时就做掉，别等到用户开口
    parts.judge.prepare?.()
  } catch (err) {
    console.warn(`[host] 一句话的判定建不起来，这次不用它（不抢跑）：${err?.message || err}`)
  }
  return parts
}

/**
 * 调试：HAMMOCK_VOICE_DEBUG 指向一个文件时，把和语音服务之间的每条消息（音频只记字节数）连同时刻追加进去。
 * 里面有你说的话和界面元素的文字，所以缺省不开，只用来查时序问题；文件自己负责删。
 */
function wireLog(file) {
  if (!file) return null
  return (direction, message) => { try { appendFileSync(file, `${JSON.stringify({ t: Date.now(), dir: direction, ...message })}\n`) } catch {} }
}

/** 调试：HAMMOCK_SCREEN_SOURCE=test-pattern 让驱动出合成的测试图案、不采集屏幕（端到端用；只有调试构建的驱动认）。 */
function testPattern(feed) {
  const source = process.env.HAMMOCK_SCREEN_SOURCE
  if (source) {
    const start = feed.start.bind(feed)
    feed.start = (options = {}) => start({ ...options, source })
  }
  return feed
}
