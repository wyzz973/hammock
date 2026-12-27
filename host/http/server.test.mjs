import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PRODUCT_NAME } from '../core/product.mjs'
import { createHttpServer } from './server.mjs'

/** 起在一个空闲端口上。路径照原样发：fetch 会先替你把“/../”理顺。 */
async function serve(t, options) {
  const server = createHttpServer(options)
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => { server.close(); server.closeAllConnections() })
  return (path) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path }, (res) => {
      let text = ''
      res.setEncoding('utf8').on('data', (d) => { text += d }).on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], text }))
    }).on('error', reject)
  })
}

const NOTHING = { status: 404, type: 'text/plain; charset=utf-8', text: '没有这一页' }

test('点击精度测试那一页用到的四个，照原样给；应用叫什么填进去', async (t) => {
  const get = await serve(t)
  for (const [path, type] of [['/aim.html', 'text/html; charset=utf-8'], ['/aim.css', 'text/css; charset=utf-8'], ['/aim.js', 'text/javascript; charset=utf-8'], ['/assets/icon.svg', 'image/svg+xml']]) {
    const file = (await readFile(join(import.meta.dirname, 'aim', path), 'utf8')).replace('name="hammock-product" content=""', `name="hammock-product" content="${PRODUCT_NAME}"`)
    assert.deepEqual(await get(path), { status: 200, type, text: file }, path)
  }
  const page = (await get('/aim.html?n=3')).text
  assert.ok(page.includes(`<meta name="hammock-product" content="${PRODUCT_NAME}" />`))
  // 它要的别的文件也都在
  for (const [, path] of page.matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.equal((await get(path)).status, 200, path)
})

test('别的一概没有：首页、接口、同一个目录里别的文件、往上走的路径；少了文件也是 404，服务不倒', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hammock-pages-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'pages/assets'), { recursive: true })
  for (const name of ['secret.txt', 'pages/secret.txt', 'pages/index.html']) await writeFile(join(root, name), '不该看到的')
  await writeFile(join(root, 'pages/aim.css'), 'css')
  const get = await serve(t, { dir: join(root, 'pages') })
  for (const path of ['/', '//', '/index.html', '/secret.txt', '/aim.css/', '/assets', '/assets/', '/..%2fsecret.txt', '/../secret.txt', '/%2e%2e/secret.txt', '/aim.css/../secret.txt',
    '/api/sessions', '/api/settings', '/api/events?token=guess', '/aim.html']) assert.deepEqual(await get(path), NOTHING, path)
  assert.equal((await get('/aim.css')).text, 'css')
})
