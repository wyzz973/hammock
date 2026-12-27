import { appendFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * 轨迹记录：每个会话一份 JSONL，用来回答“时间花在哪”。
 * 文件写在仓库之外：~/.local/state/hammock/traces/<sessionId>.jsonl
 * 设置 HAMMOCK_TRACE=0 可以关闭；HAMMOCK_TRACE_DIR 可以改目录；HAMMOCK_TRACE_WORDS=0 时只留种类、数字和状态，
 * 用户说的话、屏幕上的字、应用名都不写（给用户用的应用这样开）。
 *
 * 两种记录：
 *   event(name, attrs)  瞬时事件，t 是写下的时刻。
 *   span(name, attrs)   一段计时，结束时写一条，t 是开始时刻，ms 是时长。
 *
 * 一个会话的事（host/screen/session.mjs，记在它自己那一份里）：
 *   screen.look    { ms, changed, controls, texts, after }        看一眼：花了多久、画面变了多少、认出几个控件几段字、是哪一步之后看的
 *   screen.round   { n, ms, firstTokenMs, commands, gui, words, final, think }   模型写了一轮
 *   screen.quick   { verbs, whole }                              没问模型，照着话直接动的手（host/screen/quick.mjs）
 *   screen.did     { verb, ok, ms, by?, changed?, sinceFinalMs? } 做完一步；sinceFinalMs 是离话说定过了多久
 *   screen.state   { state }              screen.trouble { code }                screen.circling { n }   原地打转第几回
 *   screen.dim     { why }  看得准的那个不用了    screen.stand_in { why }  换了顶班的来    screen.unready { code, error }    screen.system_dialog {}
 *   gate.confirm   { actionId, risk, decision, ms }              gate.ask { title, decision, ms }        确认卡等了多久、怎么答的
 * 原生外壳端口（host/shell/native-shell.mjs，记在 shell.jsonl 里）：
 *   shell.start    { pid, restarts }        shell.exit { code, signal, error? }     shell.restart { attempt }
 *   shell.resend   { types }                重启后补发的消息（最后一条 state、没清掉的 confirm）
 *   shell.degraded { restarts }             外壳反复退出，不再起它：主机跟着退出，等启动器重起
 *   shell.send     { type }                 shell.receive { type }                   shell.bad_message { type, bytes }
 * 说话的事（记在 voice.jsonl 里；不记任何音频和画面内容，用户的话和它的话的文字照记）：
 *   voice.* 见 host/voice/front.mjs 的开头，一句话的判定 voice.judge 见 host/models/judge.mjs，音频进程 audio.* 见 host/voice/audio-port.mjs，
 *   对话时看屏幕的画面流 screen.start [span]、screen.state、screen.stop 见 host/voice/screen-feed.mjs。
 *
 * 其他模块可以加自己的事件名，用 “模块.动作” 的形式。
 */

const ENABLED = process.env.HAMMOCK_TRACE !== '0'
const WORDS = process.env.HAMMOCK_TRACE_WORDS !== '0'
export const TRACE_DIR = process.env.HAMMOCK_TRACE_DIR || join(homedir(), '.local', 'state', 'hammock', 'traces')

let dirReady = null
const queues = new Map()

function ensureDir() {
  if (!dirReady) dirReady = mkdir(TRACE_DIR, { recursive: true, mode: 0o700 }).catch(() => {})
  return dirReady
}

/** 这些键下面装的是话：用户说的、屏幕上的、应用和窗口的名字、带着原文的报错。 */
const WORDY = new Set(['text', 'request', 'summary', 'title', 'app', 'name', 'label', 'value', 'line', 'goal', 'evidence', 'error', 'errors', 'message', 'step'])
/** 种类、编号、错误码长这样。别的字符串当成话。 */
const CODE = /^[\w.:/+-]{1,64}$/

/** 去掉话，只留种类、数字和状态。 */
export function withoutWords(attrs) {
  if (Array.isArray(attrs)) return attrs.filter((v) => typeof v !== 'string' || CODE.test(v)).map((v) => (v && typeof v === 'object' ? withoutWords(v) : v))
  return Object.fromEntries(Object.entries(attrs).filter(([k, v]) => !WORDY.has(k) && (typeof v !== 'string' || CODE.test(v))).map(([k, v]) => [k, v && typeof v === 'object' ? withoutWords(v) : v]))
}

function write(sessionId, { t, name, ...attrs }) {
  if (!ENABLED) return
  const file = join(TRACE_DIR, `${sessionId || 'no-session'}.jsonl`)
  const line = JSON.stringify({ t, name, ...(WORDS ? attrs : withoutWords(attrs)) }) + '\n'
  // 每个文件串行追加，保证行的顺序；写失败不影响主流程。
  const prev = queues.get(file) ?? ensureDir()
  const next = prev.then(() => appendFile(file, line, { mode: 0o600 })).catch(() => {})
  queues.set(file, next)
}

/** 创建绑定到某个会话的记录器。 */
export function createTracer(sessionId) {
  return {
    sessionId,
    /** 记一个瞬时事件。 */
    event(name, attrs = {}) {
      write(sessionId, { t: Date.now(), name, ...attrs })
    },
    /** 开始一段计时，返回结束函数；结束时写一条带 ms 的记录。 */
    span(name, attrs = {}) {
      const start = performance.now()
      const t = Date.now()
      let ended = false
      return (endAttrs = {}) => {
        if (ended) return 0
        ended = true
        const ms = Math.round((performance.now() - start) * 10) / 10
        write(sessionId, { t, name, ms, ...attrs, ...endAttrs })
        return ms
      }
    },
    /** 等所有已排队的写入落盘，测试和进程退出前用。 */
    async flush() {
      await Promise.all([...queues.values()])
    },
  }
}

/** 不记录任何东西的记录器，给不关心轨迹的调用方当默认值。 */
export const nullTracer = Object.freeze({
  sessionId: null,
  event() {},
  span() { return () => 0 },
  async flush() {},
})
