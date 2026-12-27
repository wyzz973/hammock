/**
 * 测试工具：录制回放用的假 fetch、读样本。全部离线。
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { after } from 'node:test'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MODELS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
export const FIXTURES = join(MODELS_DIR, 'fixtures')
export const STREAMS = join(FIXTURES, 'streams')
export const HANDWRITTEN = join(FIXTURES, 'handwritten')

/** 可复现的伪随机数（切分块大小用）。 */
export function rng(seed = 1) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

/** 把文本切成随机大小的块，模拟网络分片（会切在 UTF-8 多字节字符中间）。 */
export function chunkBytes(text, seed = 7) {
  const bytes = new TextEncoder().encode(text)
  const rand = rng(seed)
  const out = []
  for (let i = 0; i < bytes.length;) {
    const n = 1 + Math.floor(rand() * 97)
    out.push(bytes.slice(i, i + n))
    i += n
  }
  return out
}

/**
 * 假 fetch：依次返回给定的响应文本（SSE 原文），记录收到的请求。
 * responses 的元素：string（HTTP 200 的 SSE）或 { status, text } 或 { hang: true }（永不结束的流）。
 */
export function fakeFetch(responses, { seed = 7 } = {}) {
  const queue = [...responses]
  const calls = []
  const fn = async (url, init) => {
    const body = JSON.parse(init.body)
    const call = { url, headers: init.headers, body, signal: init.signal, aborted: false }
    calls.push(call)
    init.signal?.addEventListener('abort', () => { call.aborted = true }, { once: true })
    const next = queue.shift()
    if (next === undefined) throw new Error('fakeFetch：没有更多录制的响应')
    const spec = typeof next === 'string' ? { status: 200, text: next } : next
    if (spec.status && spec.status !== 200) {
      return new Response(spec.text || '', { status: spec.status, headers: { 'content-type': 'application/json', ...spec.headers } })
    }
    const chunks = chunkBytes(spec.text || '', seed)
    let i = 0
    const stream = new ReadableStream({
      pull(controller) {
        if (init.signal?.aborted) { controller.error(new DOMException('aborted', 'AbortError')); return }
        if (i < chunks.length) { controller.enqueue(chunks[i++]); return }
        if (spec.hang) {
          return new Promise((resolve) => {
            init.signal?.addEventListener('abort', () => { controller.error(new DOMException('aborted', 'AbortError')); resolve() }, { once: true })
          })
        }
        controller.close()
      },
      cancel() { call.cancelled = true },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  fn.calls = calls
  return fn
}

export async function readText(path) {
  return readFile(path, 'utf8')
}

export async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

/** 四种协议都读得懂的一份回答：不认得的那几条，各家的连接器都会跳过。 */
export const reply = (text) => [
  { choices: [{ index: 0, delta: { content: text } }] },
  { type: 'response.output_text.delta', delta: text },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  { candidates: [{ content: { parts: [{ text }] } }] },
].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n'

/**
 * 走平常那条找密钥的路，又不碰本机的：设置目录指到临时目录，环境里真的密钥和地址从这个测试进程里去掉。跑完删掉目录。
 * @param {{secrets?:string, config?:Object, files?:Object<string,string>}} [o]   secrets.env、config.json 和别的文件里写什么
 * @returns {Promise<{dir:string, env:Object<string,string>}>}
 */
export async function isolate({ secrets, config, files = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-models-test-'))
  after(() => rm(dir, { recursive: true, force: true }))
  for (const name of Object.keys(process.env)) if (/_(?:API_KEY|KEY_[AB]|BASE_URL|API_ORIGIN|WORKSPACE_ID)$/.test(name)) delete process.env[name]
  const env = { HAMMOCK_CONFIG_DIR: dir, HAMMOCK_SECRETS_FILE: join(dir, 'secrets.env') }
  Object.assign(process.env, env)
  for (const [name, text] of Object.entries({ ...files, ...(secrets ? { 'secrets.env': secrets } : {}), ...(config ? { 'config.json': JSON.stringify(config) } : {}) })) await writeFile(join(dir, name), text)
  return { dir, env }
}

export const PROVIDER = { baseUrl: 'https://example.invalid/v1', apiKey: 'sk-test-0123456789abcdef' }
