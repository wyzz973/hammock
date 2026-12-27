/** 每份会说话的档案接的是哪种协议，就起哪一种的假服务器。只监听本机，不碰网络。 */
import { startFakeDoubao } from './fake-doubao-realtime.mjs'
import { startFakeGeminiLive } from './fake-gemini-live.mjs'
import { startFakeGptLive } from './fake-gpt-live.mjs'
import { startFakeMossLive } from './fake-moss-live.mjs'
import { startFakeRealtime } from './fake-openai-realtime.mjs'
import { startFakeQwenLive } from './fake-qwen-live.mjs'

const STARTS = {
  'openai-realtime': startFakeRealtime,
  'gemini-live': startFakeGeminiLive,
  'doubao-realtime': startFakeDoubao,
  'moss-live': startFakeMossLive,
  'delegating-live': ({ dialect, ...options }) => (dialect === 'qwen' ? startFakeQwenLive(options) : startFakeGptLive(options)),
}

/** 同一种协议里是哪家的说法。 */
const dialectOf = ({ vendor, session }) => session.dialect ?? vendor

/**
 * @param {Object} profile   会说话的语音档案
 * @param {Object} [options]   交给那种假服务器的：apiKey、rejectHandshake……
 * @returns {Promise<Object>}   那种假服务器，地址都在 liveUrl
 */
export async function startFakeFor(profile, options = {}) {
  const fake = await STARTS[profile.connector]({ dialect: dialectOf(profile), ...options })
  fake.liveUrl ??= fake.url
  return fake
}

/** 它自己说的一句有多长。够连接器认出“它开口了”就行，长了测试要陪着等。 */
const SPOKEN_MS = 60

/**
 * 同一场对话，每种协议各有各的演法。server 是假服务器那头的会话（nextSession() 给的）。
 * 返回一个函数，一次演一轮，照各家真的先后发，几样都可以没有：
 *   said   他说了一句        hands  模型把这件事交出来        says  模型自己说了一句
 *   tells  我们叫它说的，它说了出来。豆包的假服务器收到就念，这里不用再演
 */
export function player(profile, server) {
  const act = (request) => ({ name: 'delegate', args: { request, mode: 'act' } })
  let at = 0 // 会话时间轴走到哪儿了（带时间轴的协议才用）
  const PLAYS = {
    'openai-realtime': ({ said, hands, says }) => {
      if (said) server.userTurn({ pieces: [said] })
      if (hands || says) server.respond({ text: says ?? '', audioMs: says ? SPOKEN_MS : 0, call: hands && act(hands) })
    },
    'doubao-realtime': ({ said, hands, says }) => {
      if (said) server.userSays({ pieces: [said] })
      if (hands) server.calls([act(hands)])
      if (says) server.respond({ text: says, audioMs: SPOKEN_MS })
    },
    'gemini-live': ({ said, hands, says }) => {
      if (said) server.userSays(said, { pieces: 1 })
      if (hands) server.toolCall([act(hands)])
      if (says) server.agentSays(says, { ms: SPOKEN_MS, pieces: 1 })
      else { server.voiceActivity('ACTIVITY_END'); server.turnComplete() } // 它没开口，这一轮也算完了
    },
    'delegating-live': ({ said, hands, says }) => {
      at += 3000
      if (said) server.userSays(said, { startMs: at, ms: 600, pieces: 1 })
      if (hands) server.delegate({ summary: hands, offsetMs: at + 700 }) // GPT-Live 不带文字：连接器拿他的原话拼
      if (says) server.agentSays(says, { startMs: at + 900, ms: SPOKEN_MS, pieces: 1 })
    },
    'moss-live': ({ said, hands, says }) => {
      const { turn, runId } = said ? server.userTurn({ text: said }) : { runId: server.activeRun()?.id }
      if (hands) server.functionCall({ name: 'computer_task', args: act(hands).args, runId })
      if (says) server.reply({ runId, text: says, ms: SPOKEN_MS, chunkMs: SPOKEN_MS })
      else if (said) server.send('response.ended', { item_id: `item-${turn}`, run_id: runId, status: 'completed', turn_id: turn })
    },
  }
  const play = PLAYS[profile.connector]
  return async ({ tells, ...turn }) => {
    if (!tells) return play(turn)
    if (profile.connector === 'doubao-realtime') return undefined
    // MOSS 是先收到请求、开了一次回应再说：我们的请求可能还在路上
    while (profile.connector === 'moss-live' && !server.activeRun()) await new Promise((r) => setTimeout(r, 5))
    return play({ ...turn, says: tells })
  }
}
