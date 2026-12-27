/**
 * 同一套准头测试，在真的屏幕上：真驱动、真鼠标键盘、真模型，点的是一个只装着测试面板的窗口（window/main.swift），别的应用一概不碰。
 *
 *   scripts/desktop-lock.sh node bench/aim/real.mjs --go [--mode click] [--count 12] [--seed 7] [--limit 60] [--json 文件]
 *
 * 会动真的鼠标，整块屏的画面会发给模型（窗口铺满了，露在外面的只有菜单栏和程序坞）。所以不写 --go 不跑，要先得到这台电脑主人的同意。
 * 动一下鼠标、连按两次 Esc 都会停。
 */
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { DEFAULT_SCREEN_PROFILE } from '../../host/settings/choices.mjs'
import { createScreenPlanner } from '../../host/models/screen.mjs'
import { NativeHelperClient } from '../../host/native/native-helper.mjs'
import { createScreenSession } from '../../host/screen/index.mjs'
import { ASK } from './run.mjs'

const REPO = fileURLToPath(new URL('../../', import.meta.url))
const ID = 'io.github.wyzz973.hammock.aim-window'
const NAME = 'Hammock 准头测试窗'

/** 编好、打成一个应用：驱动按应用编号放行，光有可执行文件认不出是谁。 */
async function buildWindow(dir) {
  const app = join(dir, `${NAME}.app`), bin = join(app, 'Contents/MacOS/panel')
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true })
  await writeFile(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${ID}</string><key>CFBundleName</key><string>${NAME}</string><key>CFBundleExecutable</key><string>panel</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/></dict></plist>`)
  const { status, stderr } = spawnSync('xcrun', ['swiftc', '-O', '-swift-version', '5', '-o', bin, join(REPO, 'bench/aim/window/main.swift')], { encoding: 'utf8' })
  if (status) throw new Error(`窗口没编过：${stderr.slice(0, 600)}`)
  return bin
}

/** 开着的那个窗口：说一句，等它回一句。 */
class PanelWindow {
  #child; #waits = []
  static async open(bin) {
    const w = new PanelWindow()
    w.#child = spawn(bin, [join(REPO, 'host/http/aim')], { stdio: ['pipe', 'pipe', 'ignore'] })
    createInterface({ input: w.#child.stdout }).on('line', (l) => { let got; try { got = JSON.parse(l) } catch { return } for (const x of w.#waits.filter((x) => x.key in got)) { x.ok(got[x.key]); w.#waits = w.#waits.filter((y) => y !== x) } })
    await w.#hear('ready')
    return w
  }

  #hear(key, ms = 10_000) { return new Promise((ok, no) => { this.#waits.push({ key, ok }); setTimeout(() => no(new Error(`窗口没有回话（${key}）`)), ms).unref() }) }
  #tell(what) { this.#child.stdin.write(`${JSON.stringify(what)}\n`) }
  start(options) { const heard = this.#hear('started'); this.#tell({ start: options }); return heard }
  summary() { const heard = this.#hear('summary'); this.#tell({ ask: 'summary' }); return heard }
  async close() { if (this.#child.exitCode !== null) return; const gone = once(this.#child, 'exit'); this.#tell({ quit: true }); await Promise.race([gone, new Promise((r) => setTimeout(r, 2000))]); if (this.#child.exitCode === null) this.#child.kill() }
}

const { values: o } = parseArgs({ options: {
  go: { type: 'boolean', default: false }, mode: { type: 'string', default: 'click' }, count: { type: 'string', default: '12' }, seed: { type: 'string', default: '7' }, limit: { type: 'string', default: '60' },
  profile: { type: 'string', default: DEFAULT_SCREEN_PROFILE }, careful: { type: 'string', default: 'gpt-6.1-terra' }, json: { type: 'string' },
  helper: { type: 'string', default: join(REPO, 'driver/bin/Hammock Driver.app/Contents/MacOS/hammock-driver') },
} })
if (!o.go) { console.error('这会动真的鼠标，还会把整块屏的画面发给模型。先问过这台电脑的主人，再加上 --go。'); process.exit(2) }

const dir = await mkdtemp(join(tmpdir(), 'hammock-aim-'))
const native = new NativeHelperClient({ helperPath: o.helper })
let window = null, session = null
try {
  const [bin] = await Promise.all([buildWindow(dir), native.ensureConnected()])
  window = await PanelWindow.open(bin)
  await native.request('openForward', { app: ID, onlyBundleIds: [ID] })
  const planner = await createScreenPlanner(o.profile, { careful: o.careful === 'off' ? null : o.careful })
  session = createScreenSession({ native, shell: { send() {} }, planner, options: { onlyBundleIds: [ID], confirmTimeoutMs: 3000 } })
  const did = []; let ended = null
  session.on('did', (d) => did.push(d))
  const idle = new Promise((ok) => session.on('idle', (e) => { ended = e; ok() }))
  await window.start({ mode: o.mode, count: Number(o.count), seed: Number(o.seed), who: 'hammock' })
  session.handle({ type: 'summon' })
  session.handle({ type: 'intent', text: ASK[o.mode] ?? ASK.all, final: true })
  await Promise.race([idle, new Promise((r) => setTimeout(r, Number(o.limit) * 1000))])
  const { results, last, now, running } = await window.summary(), s = last ?? now
  console.log(`真屏幕，${o.profile}：${results.length}/${o.count} 题${running ? '（没做完）' : ''}，一次就中 ${s?.first ?? 0}，平均差 ${s?.off ?? '—'} 像素，每分钟 ${s?.perMinute ?? '—'} 下，收尾：${ended?.outcome ?? '到点了'}`)
  if (process.env.VERBOSE) for (const d of did) console.log('   ·', d.line, d.ok ? '' : '✗', d.by ?? '', d.note ?? '', `${d.ms} 毫秒`)
  if (o.json) await writeFile(o.json, JSON.stringify({ results, summary: s, did, ended }, null, 1))
} finally {
  session?.dispose()
  await window?.close()
  await native.close?.()
  await rm(dir, { recursive: true, force: true })
}
