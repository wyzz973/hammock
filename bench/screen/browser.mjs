import { spawn } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'

/**
 * 无窗口浏览器：启动、连上、开页面。只给假桌面用（见 README.md）。
 *
 * - 用 Playwright 缓存里的 chrome-headless-shell：它没有窗口，也不进 Dock。**从不用用户的 Google Chrome**。
 * - 用 Node 自带的 WebSocket 说 CDP，没有依赖。
 * - 断网：域名一律解析不到，页面发出的请求全部拦下来；只有 https://desk.local/ 由我们自己从磁盘上回。
 * - 每个浏览器一个临时用户目录，退出时清掉。父进程没了它自己也会退（调试管道断开）。
 */

const PREFIX = 'hammock-desk-'
/** 还开着的浏览器。我们退出时来不及等，直接杀掉、删掉目录。 */
const live = new Set()
const killAll = () => { for (const b of live) b.killNow() }
/** 假桌面自己的地址。请求在出网之前就被我们接住，不走 DNS，也没有证书。 */
export const ORIGIN = 'https://desk.local'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' }

export class BrowserError extends Error {
  constructor(message) { super(message); this.name = 'BrowserError' }
}

/**
 * 找浏览器：先看 HAMMOCK_HEADLESS_BROWSER，再用 Playwright 缓存里版本最新的一份。
 * @returns {string} 可执行文件的路径
 */
export function findBrowser({ env = process.env, cache = join(homedir(), 'Library/Caches/ms-playwright') } = {}) {
  const given = env.HAMMOCK_HEADLESS_BROWSER
  if (given) {
    if (/Google Chrome(?! for Testing)|\/Applications\//.test(given)) throw new BrowserError('HAMMOCK_HEADLESS_BROWSER 指着用户装的浏览器：不用它。请指向 chrome-headless-shell')
    if (!existsSync(given)) throw new BrowserError(`HAMMOCK_HEADLESS_BROWSER 指的文件不在：${given}`)
    return given
  }
  const list = (dir) => { try { return readdirSync(dir) } catch { return [] } }
  const builds = list(cache).map((name) => ({ name, revision: Number(/^chromium_headless_shell-(\d+)$/.exec(name)?.[1]) })).filter((b) => b.revision).sort((a, b) => b.revision - a.revision)
  for (const { name } of builds) {
    for (const sub of list(join(cache, name))) {
      for (const file of ['chrome-headless-shell', 'headless_shell']) {
        const path = join(cache, name, sub, file)
        if (existsSync(path)) return path
      }
    }
  }
  throw new BrowserError(`没有找到 chrome-headless-shell（找过 ${cache}）。装一份：npx playwright install chromium --only-shell，或者用 HAMMOCK_HEADLESS_BROWSER 指路`)
}

/** 上一次被硬杀时留下的临时目录：目录名里有进程号，那个进程已经不在了才删。只认我们自己的前缀。 */
export function sweepStale(root = tmpdir()) {
  let swept = 0
  let names = []
  try { names = readdirSync(root) } catch {}
  for (const name of names) {
    const pid = Number(new RegExp(`^${PREFIX}(\\d+)-`).exec(name)?.[1])
    if (!pid || pid === process.pid) continue
    try { process.kill(pid, 0); continue } catch (err) { if (err.code !== 'ESRCH') continue }
    try { rmSync(join(root, name), { recursive: true, force: true }); swept++ } catch {}
  }
  return swept
}

/** 一条 CDP 连接。会话用 sessionId 分开，事件按会话派给各自的页面。 */
class Connection {
  #ws; #id = 0; #waits = new Map(); #listeners = new Map(); #closed = null

  static async open(url) {
    const c = new Connection()
    const ws = new WebSocket(url)
    c.#ws = ws
    ws.onmessage = (event) => c.#receive(event.data)
    ws.onclose = () => c.#end(new BrowserError('浏览器的连接断了'))
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new BrowserError(`连不上浏览器：${url}`)) })
    return c
  }

  #receive(data) {
    const msg = JSON.parse(data)
    if (msg.id) {
      const wait = this.#waits.get(msg.id)
      this.#waits.delete(msg.id)
      if (!wait) return
      if (msg.error) wait.no(Object.assign(new BrowserError(`${wait.method}：${msg.error.message}`), { cdp: msg.error }))
      else wait.ok(msg.result)
      return
    }
    for (const fn of this.#listeners.get(msg.sessionId ?? '') ?? []) fn(msg.method, msg.params)
  }

  #end(err) {
    if (this.#closed) return
    this.#closed = err
    for (const { no } of this.#waits.values()) no(err)
    this.#waits.clear()
  }

  send(method, params = {}, sessionId) {
    if (this.#closed) return Promise.reject(this.#closed)
    return new Promise((ok, no) => {
      const id = ++this.#id
      this.#waits.set(id, { ok, no, method })
      this.#ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
    })
  }

  listen(sessionId, fn) {
    const key = sessionId ?? ''
    if (!this.#listeners.has(key)) this.#listeners.set(key, new Set())
    this.#listeners.get(key).add(fn)
    return () => this.#listeners.get(key)?.delete(fn)
  }

  close() { this.#end(new BrowserError('浏览器已经关了')); try { this.#ws.close() } catch {} }
}

/** 一个页面。send 发 CDP 命令，on 听事件，evaluate 在页面里跑一个函数。 */
export class Page {
  #conn; #off; #handlers = new Map()
  /** 页面里没接住的错误，测试拿它判断桌面页有没有坏。 */
  errors = []
  /** 被拦下来的外部请求。 */
  blocked = []

  constructor(conn, targetId, sessionId) {
    this.#conn = conn; this.targetId = targetId; this.sessionId = sessionId
    this.#off = conn.listen(sessionId, (method, params) => { for (const fn of this.#handlers.get(method) ?? []) fn(params) })
  }

  send(method, params) { return this.#conn.send(method, params, this.sessionId) }

  on(method, fn) {
    if (!this.#handlers.has(method)) this.#handlers.set(method, new Set())
    this.#handlers.get(method).add(fn)
    return () => this.#handlers.get(method)?.delete(fn)
  }

  /** 在页面里跑 fn(...args)，等它的 Promise，结果按值拿回来。fn 不能用外面的变量。 */
  async evaluate(fn, ...args) {
    const expression = typeof fn === 'function' ? `(${fn})(...${JSON.stringify(args)})` : String(fn)
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (exceptionDetails) throw new BrowserError(`页面里出错：${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }

  async close() { this.#off(); await this.#conn.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {}) }
}

export class Browser {
  #child; #conn; #dir; #closing = null

  /**
   * @param {object} [options]
   * @param {number} [options.width] 屏幕点
   * @param {number} [options.height]
   * @param {number} [options.scale] 每个点几个像素。1.0582 时 1512 点宽的屏正好出 1600 像素宽的图
   * @param {string} [options.executable]
   */
  static async launch({ width = 1512, height = 982, scale = 1, executable = findBrowser(), args = [] } = {}) {
    sweepStale()
    const b = new Browser()
    b.#dir = await mkdtemp(join(tmpdir(), `${PREFIX}${process.pid}-`))
    b.width = width; b.height = height; b.scale = scale
    const child = spawn(executable, [
      '--remote-debugging-port=0', '--remote-debugging-pipe', // 端口用来说话；管道是生命线：我们没了，管道一断它就退
      `--user-data-dir=${b.#dir}`, `--window-size=${width},${height}`, `--force-device-scale-factor=${scale}`,
      '--host-resolver-rules=MAP * ~NOTFOUND', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-domain-reliability', '--disable-default-apps',
      '--mute-audio', '--hide-scrollbars', '--force-color-profile=srgb', '--lang=zh-CN', '--autoplay-policy=no-user-gesture-required',
      // 几块桌面同时跑时，谁都不许因为“在后台”被放慢
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=PaintHolding,Translate',
      ...args, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
    b.#child = child
    for (const fd of [3, 4]) child.stdio[fd].on('error', () => {})
    if (!live.size) process.on('exit', killAll)
    live.add(b)
    let log = ''
    try {
      const url = await new Promise((ok, no) => {
        const timer = setTimeout(() => no(new BrowserError(`浏览器 15 秒还没起来：${log.slice(-400)}`)), 15_000)
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (d) => { if (log.length < 20_000) log += d; const m = /DevTools listening on (ws:\S+)/.exec(log); if (m) { clearTimeout(timer); ok(m[1]) } })
        child.once('error', (err) => { clearTimeout(timer); no(new BrowserError(`浏览器起不来：${err.message}`)) })
        child.once('exit', (code, signal) => { clearTimeout(timer); no(new BrowserError(`浏览器自己退了（${code ?? signal}）：${log.slice(-400)}`)) })
      })
      b.#conn = await Connection.open(url)
    } catch (err) { await b.close(); throw err }
    return b
  }

  killNow() { try { this.#child?.kill('SIGKILL') } catch {} try { rmSync(this.#dir, { recursive: true, force: true }) } catch {} }

  get pid() { return this.#child?.pid }

  /**
   * 开一个页面。root 是磁盘上的目录，从 https://desk.local/ 读得到；别的地址一律拦掉。
   * @param {{ path?: string, root?: string, virtual?: Record<string, { type: string, body: string }>, init?: string }} [options]
   *   path 打开哪一页；virtual 是不在磁盘上、现写的文件；init 是页面自己的脚本之前先跑的一段
   */
  async newPage({ path = null, root = null, virtual = {}, init = null } = {}) {
    const { targetId } = await this.#conn.send('Target.createTarget', { url: 'about:blank', width: this.width, height: this.height })
    const { sessionId } = await this.#conn.send('Target.attachToTarget', { targetId, flatten: true })
    const page = new Page(this.#conn, targetId, sessionId)
    page.on('Runtime.exceptionThrown', ({ exceptionDetails: d }) => page.errors.push(d.exception?.description ?? d.text))
    page.on('Fetch.requestPaused', (p) => { this.#serve(page, p, { root, virtual }).catch(() => {}) })
    await Promise.all([page.send('Page.enable'), page.send('Runtime.enable'), page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })])
    if (init) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: init })
    if (path) {
      const loaded = new Promise((ok) => { const off = page.on('Page.loadEventFired', () => { off(); ok() }) })
      const { errorText } = await page.send('Page.navigate', { url: `${ORIGIN}${path}` })
      if (errorText) throw new BrowserError(`页面打不开：${path}（${errorText}）`)
      await loaded
    }
    return page
  }

  async #serve(page, { requestId, request }, { root, virtual }) {
    const url = new URL(request.url)
    if (url.origin !== ORIGIN) {
      page.blocked.push(request.url)
      return page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
    }
    const path = normalize(decodeURIComponent(url.pathname))
    let body = virtual[path] ? Buffer.from(virtual[path].body) : null
    const type = virtual[path]?.type ?? TYPES[extname(path)] ?? 'application/octet-stream'
    if (!body && root && !path.split(sep).includes('..')) { try { body = await readFile(join(root, path)) } catch {} }
    if (!body) return page.send('Fetch.fulfillRequest', { requestId, responseCode: 404, body: '' })
    return page.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: type }, { name: 'cache-control', value: 'no-store' }], body: body.toString('base64') })
  }

  close() {
    this.#closing ??= (async () => {
      this.#conn?.close()
      const child = this.#child
      if (child && child.exitCode === null && child.signalCode === null) {
        const gone = new Promise((ok) => child.once('exit', ok))
        child.kill('SIGKILL') // 临时目录反正要删，不用等它收拾
        await gone
      }
      // 它的几个子进程可能还在写目录，删不掉就再试
      await rm(this.#dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
      live.delete(this)
      if (!live.size) process.removeListener('exit', killAll)
    })()
    return this.#closing
  }
}
