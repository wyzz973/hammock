#!/usr/bin/env node
/**
 * 用真的 hammock-shell 跑一遍不需要桌面的往返：经 NativeShellPort 启动外壳，等 hello，
 * 按 contract 发一串消息（state、step、pointer、caption、confirm、confirm_clear、done、fail、ink、label、ink_clear），
 * 看外壳有没有在标准错误上报“看不懂”，最后关掉标准输入看它会不会自己退出。
 *
 *   scripts/desktop-lock.sh node host/shell/tools/real-shell-check.mjs [--shell <路径>] [--keep-ms 1500] [--json]
 *
 * 外壳会开自己的面板窗口（不抢焦点），所以要包 desktop-lock。用 --no-hotkey 启动，不注册全局快捷键；
 * 设置目录用临时目录（HAMMOCK_CONFIG_DIR），不碰你的 shell.json。不派发任何输入。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_SHELL_PATH, NativeShellPort } from '../native-shell.mjs'

const { values: args } = parseArgs({ options: { shell: { type: 'string' }, 'keep-ms': { type: 'string', default: '1500' }, json: { type: 'boolean', default: false } } })
const shellPath = args.shell || process.env.HAMMOCK_SHELL_PATH || DEFAULT_SHELL_PATH
const configDir = await mkdtemp(join(tmpdir(), 'hammock-real-shell-'))
const received = []
const logs = []
const t0 = performance.now()
let helloMs = null
const port = new NativeShellPort({
  shellPath,
  args: ['--no-hotkey', '--quiet-announcements', '--verbose'],
  env: { ...process.env, HAMMOCK_CONFIG_DIR: configDir },
  maxRestarts: 0,
  onMessage: (m) => {
    received.push(m)
    if (m.type === 'hello' && helloMs === null) helloMs = Math.round(performance.now() - t0)
  },
  onLog: (line) => logs.push(line),
})
port.start()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const deadline = Date.now() + 8000
while (helloMs === null && Date.now() < deadline && !port.degraded) await wait(25)

/** 按 contract 发的一串消息：一件事从聆听到做完，再加做不到和画在屏幕上的。 */
export const SAMPLE_MESSAGES = [
  { type: 'state', state: 'listening', display: 1 },
  { type: 'state', state: 'planning', display: 1 },
  { type: 'state', state: 'acting', display: 1 },
  { type: 'step', title: '正在点击“加一”' },
  { type: 'pointer', x: 330, y: 236, kind: 'click', ms: 200, rect: { x: 230, y: 220, w: 200, h: 32 } },
  { type: 'caption', text: '我来点一下', final: true },
  { type: 'confirm', id: 'c_1', title: '要发送“周报”吗？', reason: '发送后无法撤回。', facts: [{ label: '收件人', value: 'a@b.com' }], primary: '发送', secondary: '取消', timeoutMs: 30000 },
  { type: 'confirm_clear', id: 'c_1' },
  { type: 'state', state: 'idle', display: 1 },
  { type: 'done', summary: '点好了' },
  { type: 'fail', message: '模型未响应，请重试' },
  { type: 'ink', id: 'n_1', shape: 'circle', rect: { x: 230, y: 220, w: 200, h: 32 }, text: '点这里', ttlMs: 0 },
  { type: 'label', id: 'n_2', x: 330, y: 320, text: '这是数字', ttlMs: 0 },
  { type: 'ink_clear' },
]

const sent = []
if (helloMs !== null) {
  for (const m of SAMPLE_MESSAGES) {
    sent.push(m.type)
    port.send(m)
    await wait(60)
  }
  await wait(Number(args['keep-ms']) || 1500)
}
const aliveBeforeClose = port.alive
const tClose = performance.now()
await port.stop({ timeoutMs: 3000 })
const exitMs = Math.round(performance.now() - tClose)
await rm(configDir, { recursive: true, force: true })

const complaints = logs.filter((l) => /看不懂|未知|缺少|不合法|无效|invalid|error|错误/i.test(l))
const hello = received.find((m) => m.type === 'hello')
const result = {
  shellPath,
  hello: helloMs !== null ? { ms: helloMs, pid: hello?.pid ?? null, windowIds: hello?.windowIds ?? [] } : null,
  sent,
  receivedTypes: received.map((m) => m.type),
  aliveBeforeClose,
  exitedAfterStdinCloseMs: exitMs,
  degraded: port.degraded,
  complaints,
  stderrTail: logs.slice(-15),
}
if (args.json) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(`外壳：${shellPath}`)
  console.log(result.hello ? `hello：${result.hello.ms} ms，pid ${result.hello.pid}，窗口 ${JSON.stringify(result.hello.windowIds)}` : 'hello：没有收到（8 秒内）')
  console.log(`发出 ${sent.length} 条：${sent.join(' ')}`)
  console.log(`收到：${result.receivedTypes.join(' ') || '（无）'}`)
  console.log(`关标准输入前还在跑：${aliveBeforeClose}；关掉后 ${exitMs} ms 内结束`)
  console.log(complaints.length ? `外壳在标准错误上的抱怨（${complaints.length} 条）：\n  ${complaints.slice(0, 20).join('\n  ')}` : '外壳没有在标准错误上抱怨看不懂的消息')
  console.log(`标准错误最后几行：\n  ${result.stderrTail.join('\n  ')}`)
}
process.exit(result.hello ? 0 : 1)
