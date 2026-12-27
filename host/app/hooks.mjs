import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { REPO_ROOT } from '../settings/paths.mjs'

/**
 * 换模块的钩子：下面这些环境变量指到的文件会当成主机的一部分跑起来，测试和测量台靠它们换上假的语音、假的屏幕、照脚本说话的模型。
 * 只有从仓库起（host/server.mjs）才认。应用包里（app/host/entry.mjs）一律不认：主机连着能看屏幕、动键鼠的驱动，
 * 设一个变量就能换掉它的一块，等于把这些权限也交了出去。
 */
const HOOKS = new Set([
  'HAMMOCK_VOICE_MODULE',        // 换掉 host/voice/index.mjs        createVoiceSession、listVoiceProfiles
  'HAMMOCK_AUDIO_MODULE',        // 换掉 host/voice/audio-port.mjs   AudioPort
  'HAMMOCK_SCREEN_FEED_MODULE',  // 换掉 host/voice/screen-feed.mjs  ScreenFeed
  'HAMMOCK_JUDGE_MODULE',        // 换掉 host/models/judge.mjs       createUtteranceJudge
  'HAMMOCK_SCREEN_NATIVE_MODULE',  // createNative()，不起驱动、不碰桌面
  'HAMMOCK_SCREEN_PLANNER_MODULE', // createPlanner()，不问真的模型
])

/** @param {boolean} on   认不认 */
export function createHooks(on, env = process.env) {
  /** 这个变量写的什么；没写、不认时是空字符串。 */
  const value = (name) => {
    if (!HOOKS.has(name)) throw new Error(`没有登记的钩子：${name}`)
    return (on && env[name]) || ''
  }
  return {
    value,
    /** 变量指到的那个模块；没写、不认时是 null。相对路径从启动主机的目录算，那儿没有就从仓库算。 */
    async load(name) {
      const file = value(name)
      if (!file) return null
      const found = [resolve(file), resolve(REPO_ROOT, file)].find(existsSync)
      if (!found) throw new Error(`找不到 ${file}`)
      return import(pathToFileURL(found).href)
    },
  }
}
