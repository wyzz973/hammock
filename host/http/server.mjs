import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { extname, join } from 'node:path'
import { PRODUCT_NAME } from '../core/product.mjs'

const DIR = join(import.meta.dirname, 'aim')
/** 点击精度测试那一页用到的四个。它不调任何接口，只要知道应用叫什么。 */
const PAGES = new Set(['/aim.html', '/aim.css', '/aim.js', '/assets/icon.svg'])
const MIME_TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' }
const PRODUCT_META = '<meta name="hammock-product" content="" />'

/** 本机的网页服务：只有点击精度测试那一页。没有接口，也不给别的文件。 */
export function createHttpServer({ dir = DIR } = {}) {
  return http.createServer(async (req, res) => {
    const [path] = req.url.split('?')
    let body = PAGES.has(path) ? await readFile(join(dir, path)).catch(() => null) : null
    if (!body) return res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('没有这一页')
    if (path === '/aim.html') body = String(body).replace(PRODUCT_META, `<meta name="hammock-product" content="${PRODUCT_NAME}" />`)
    res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(path)], 'Cache-Control': 'no-cache' }).end(body)
  })
}
