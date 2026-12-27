import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http, { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 起一个真的主机进程给测试用。端口随机；设置、密钥文件、轨迹、家目录都指到临时目录，外壳是假的，驱动、音频进程缺省指到不存在的文件：
 * 这台机器自己的设置、密钥、驱动、麦克风一样都碰不到。模型的地址缺省是连不上的本机端口，忘了给也不会真的发出去。
 */
export const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const FAKE_SHELL = join(REPO, 'host/shell/testing/fake-shell.mjs')
export const SCREEN_STUB = 'host/screen/testing/stub-module.mjs'

const freePort = () => new Promise((resolve, reject) => {
  const srv = createServer()
  srv.once('error', reject)
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)) })
})

export async function until(check, { ms = 10_000, what = String(check) } = {}) {
  for (const end = Date.now() + ms; ;) {
    const got = await check()
    if (got) return got
    if (Date.now() > end) throw new Error(`等不到：${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

export const readLines = async (file) => { try { return (await readFile(file, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }

/** 让主机现在的外壳进程崩掉（等它起来再动手）；一份主机里第几次叫，崩的就是第几个。 */
const crashed = new WeakMap()
export async function crashShell(h) {
  const nth = crashed.get(h) ?? 0
  crashed.set(h, nth + 1)
  const { pid } = await until(async () => (await readLines(join(h.dir, 'traces/shell.jsonl'))).filter((r) => r.name === 'shell.start')[nth], { what: `第 ${nth + 1} 个外壳起来` })
  process.kill(pid, 'SIGKILL')
}

/** 测试半路失败、没走到 close 的，不能拖着测试进程不退，也不能留在后台。 */
const alive = new Set()
process.once('exit', () => { for (const child of alive) child.kill('SIGKILL') })

/**
 * @param {Object} [o]
 * @param {string[]} [o.args]      起哪个入口；缺省 host/server.mjs
 * @param {Object|null} [o.config] 写进 config.json 的；null 是没有这个文件
 * @param {Object} [o.env]         加在隔离用的那几个变量上面
 */
export async function startHost({ args = ['host/server.mjs'], config = {}, env = {}, stdin = 'ignore', ready = /listening on/ } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-host-'))
  if (config) await writeFile(join(dir, 'config.json'), JSON.stringify({ base_url: 'http://127.0.0.1:9/v1', ...config }))
  const port = await freePort()
  const { PATH, USER, LOGNAME, LANG, TMPDIR } = process.env
  const child = spawn(process.execPath, args, {
    cwd: REPO, stdio: [stdin, 'pipe', 'pipe'],
    env: {
      PATH, USER, LOGNAME, LANG, TMPDIR, HOME: dir,
      HAMMOCK_PORT: String(port), HAMMOCK_CONFIG_DIR: dir, HAMMOCK_SECRETS_FILE: join(dir, 'no-secrets.env'),
      HAMMOCK_TRACE_DIR: join(dir, 'traces'), HAMMOCK_HELPER_PATH: join(dir, 'no-driver'), HAMMOCK_AUDIO_PATH: join(dir, 'no-audio'),
      HAMMOCK_SHELL_PATH: FAKE_SHELL, FAKE_SHELL_ECHO: '0', ...env,
    },
  })
  child.unref()
  alive.add(child)
  let left = null
  child.once('exit', (code, signal) => { alive.delete(child); left = { code, signal } })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) { stream.setEncoding('utf8').on('data', (d) => { output += d }); stream.unref() }
  const h = {
    dir, port, child,
    get output() { return output },
    /** 等它退出：{ code, signal }。该退不退的就报错，不陪它一直等。 */
    get exited() { return until(() => left, { ms: 15_000, what: '主机退出' }) },
    /** 路径照原样发，不替它化简：fetch 会把“/../”这些先理顺。 */
    raw: (path) => new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path }, (res) => {
        let text = ''
        res.setEncoding('utf8').on('data', (d) => { text += d }).on('end', () => resolve({ status: res.statusCode, text }))
      }).on('error', reject)
    }),
    async stop(signal = 'SIGTERM') {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal)
      return h.exited
    },
    async close() {
      await h.stop()
      await rm(dir, { recursive: true, force: true })
    },
  }
  try {
    await until(() => ready.test(output) || left)
    if (left) throw new Error(`主机没起来就退出了：${JSON.stringify(left)}`)
  } catch (err) {
    await h.close()
    throw new Error(`${err.message}\n${output.slice(-2000)}`)
  }
  return h
}

/**
 * 本机的假模型服务（OpenAI 兼容）。replies：一项是一次 /chat/completions 的回话，{ text }；{ refuse } 是用 400 拒绝，拿收到的正文给出
 * 报错的话。收到的请求记在 requests 里。
 */
export async function fakeModelServer({ replies = [] } = {}) {
  const requests = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ path: req.url, body: body ? JSON.parse(body) : null })
    const reply = replies.shift()
    if (!reply) return res.writeHead(500).end('没有准备回话')
    if (reply.refuse) return res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: reply.refuse(body) } }))
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`)
    send({ content: reply.text })
    send({}, 'stop')
    res.end('data: [DONE]\n\n')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`, requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }),
  }
}
