#!/usr/bin/env node
/**
 * 按协议回应的假外壳进程（测原生外壳端口和 host 的接线用，不开窗口）：
 *   启动后先发 hello；
 *   FAKE_SHELL_ECHO 不是 0 时，每收到一条消息回一条 intent，text 是 "ack:<收到的 type>"，证明收到了（voice_level 太多，不回）；
 *   FAKE_SHELL_SEND 是一个 JSON 数组时，发完 hello 之后依次把里面的消息发出去（条目里的 $delay 是发之前等的毫秒数）；
 *   收到 { type: 'caption', text: 'crash' } 时以退出码 3 退出（模拟崩溃）；标准输入关掉就正常退出；
 *   FAKE_SHELL_LOG 指向一个文件时，把收到的每一行追加进去；
 *   收到 capsule（藏起来、叫回来）照真的外壳那样回一条 capsule，藏没藏由它说了算；
 *   FAKE_SHELL_ARGS 指向一个文件时，把起它时带的参数写进去，一次一行；
 *   FAKE_SHELL_CONFIRM 是 approve 或 deny 时，收到确认卡（confirm）就按它回 confirm_result（模拟用户点了按钮）；
 *   FAKE_SHELL_OPEN_SETTINGS 不是空的时候，第一次停在“还没有权限”那张卡上就发 open_settings（模拟用户点了“打开系统设置”）。
 *
 * 对话（语音前台，contract “外壳消息的增补”）：
 *   FAKE_SHELL_VOICE_START 不是空的时候，第一次收到 available 为 true 的 voice 消息就发 { type: 'voice', action: 'start' }
 *     （模拟用户点了麦克风钮）；值是 screen_off 时随后再发一条 screen_off
 */
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const log = process.env.FAKE_SHELL_LOG
if (process.env.FAKE_SHELL_ARGS) appendFileSync(process.env.FAKE_SHELL_ARGS, JSON.stringify(process.argv.slice(2)) + '\n')
const echo = process.env.FAKE_SHELL_ECHO !== '0'
const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
out({ type: 'hello', pid: process.pid, windowIds: ['901', 902] })
process.stderr.write('fake shell ready\n')
const script = process.env.FAKE_SHELL_SEND ? JSON.parse(process.env.FAKE_SHELL_SEND) : []
void (async () => {
  for (const { $delay = 0, ...msg } of script) {
    await new Promise((r) => setTimeout(r, $delay))
    out(msg)
  }
})()

const voiceStart = process.env.FAKE_SHELL_VOICE_START || ''
let voiceStarted = false
let openedSettings = false

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (log) appendFileSync(log, line + '\n')
  let msg
  try { msg = JSON.parse(line) } catch { process.stdout.write('not json\n'); return }
  if (msg.type === 'caption' && msg.text === 'crash') process.exit(3)
  if (msg.type === 'capsule') { out({ type: 'capsule', hidden: msg.hidden }); return }
  if (msg.type === 'confirm' && ['approve', 'deny'].includes(process.env.FAKE_SHELL_CONFIRM)) {
    setTimeout(() => out({ type: 'confirm_result', id: msg.id, decision: process.env.FAKE_SHELL_CONFIRM }), 30)
  }
  if (msg.type === 'state' && msg.pause?.reason === 'permission' && process.env.FAKE_SHELL_OPEN_SETTINGS && !openedSettings) {
    openedSettings = true
    setTimeout(() => out({ type: 'open_settings' }), 30)
  }
  if (msg.type === 'voice' && msg.available === true && voiceStart && !voiceStarted) {
    voiceStarted = true
    setTimeout(() => {
      out({ type: 'voice', action: 'start' })
      if (voiceStart === 'screen_off') out({ type: 'voice', action: 'screen_off' })
    }, 20)
  }
  if (echo && msg.type !== 'voice_level') out({ type: 'intent', text: `ack:${msg.type}`, final: true, mode: 'act', source: 'text' })
})
rl.on('close', () => process.exit(0))
