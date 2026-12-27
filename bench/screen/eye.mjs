/**
 * 看图的活：解开 JPEG、缩小、比两张、裁一块、把墨迹画到图上。Node 自己不会解图片，又不许装依赖，
 * 就在同一个无窗口浏览器里另开一页专门干这个（和假桌面那一页各跑各的进程，互不拖累）。
 *
 * 每一帧在这一页里留两样：长边 96 格的灰度格子（比有没有动），和一份缩到一半的原图（挑小图、比落点周围）。
 */

/** 灰度格子的长边。和驱动约定的一样。 */
export const GRID = 96

/** 在“看图页”里跑的脚本。 */
const SCRIPT = `(() => {
  const kept = new Map() // 编号 → { half: 缩到一半的画布, w, h（原图像素） }
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const decode = (b64) => createImageBitmap(new Blob([bytes(b64)], { type: 'image/jpeg' }))
  const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; return [c, g] }
  const encode = async (c, quality) => { const buf = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s) }
  const fit = (w, h, max) => { const k = Math.min(1, max / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))] }
  window.Eye = {
    /** 收下一帧，返回灰度格子（一格一个字节，base64）。 */
    async add(seq, b64, gw, gh) {
      const img = await decode(b64)
      const [half, hg] = canvas(Math.round(img.width / 2), Math.round(img.height / 2))
      hg.drawImage(img, 0, 0, half.width, half.height)
      const [grid, gg] = canvas(gw, gh)
      gg.drawImage(half, 0, 0, gw, gh)
      kept.set(seq, { half, w: img.width, h: img.height })
      img.close()
      const px = gg.getImageData(0, 0, gw, gh).data
      let s = ''
      for (let i = 0; i < px.length; i += 4) s += String.fromCharCode((px[i] * 77 + px[i + 1] * 151 + px[i + 2] * 28) >> 8)
      return { grid: btoa(s), width: img.width || kept.get(seq).w, height: kept.get(seq).h }
    },
    drop(seqs) { for (const s of seqs) kept.delete(s) },
    /** 留着的那一帧缩成小图。 */
    async small(seq, max, quality) {
      const f = kept.get(seq); if (!f) return null
      const [w, h] = fit(f.w, f.h, max)
      const [c, g] = canvas(w, h); g.drawImage(f.half, 0, 0, w, h)
      return { data: await encode(c, quality), width: w, height: h }
    },
    /** 一张图按别的大小、质量重编。 */
    async resize(b64, max, quality) {
      const img = await decode(b64); const [w, h] = fit(img.width, img.height, max)
      const [c, g] = canvas(w, h); g.drawImage(img, 0, 0, w, h); img.close()
      return { data: await encode(c, quality), width: w, height: h }
    },
    /** 把几块地方涂掉（不进画面的窗口）。rects 是像素。 */
    async hide(b64, rects, quality) {
      const img = await decode(b64); const [c, g] = canvas(img.width, img.height); g.drawImage(img, 0, 0); img.close()
      g.fillStyle = '#7f8c99'; for (const [x, y, w, h] of rects) g.fillRect(x, y, w, h)
      return { data: await encode(c, quality), width: c.width, height: c.height }
    },
    /**
     * 两帧在 (x, y) 周围 r 以内差多少：0 一样，1 全变了。数的是明显不同的像素占几成。
     * 容许整体亮度变一点（悬停时整行变灰），容许错开 2 个像素；masks 里的地方（两帧各自的指针）不算。
     * x、y、r、masks 都按原图的像素给。
     */
    differ(a, b, x, y, r, masks) {
      const A = kept.get(a), B = kept.get(b); if (!A || !B || A.w !== B.w || A.h !== B.h) return null
      const x0 = Math.max(0, Math.floor((x - r) / 2)), y0 = Math.max(0, Math.floor((y - r) / 2))
      const x1 = Math.min(A.half.width, Math.ceil((x + r) / 2)), y1 = Math.min(A.half.height, Math.ceil((y + r) / 2))
      const w = x1 - x0, h = y1 - y0; if (w < 3 || h < 3) return 0
      const pa = A.half.getContext('2d').getImageData(x0, y0, w, h).data, pb = B.half.getContext('2d').getImageData(x0, y0, w, h).data
      const off = new Uint8Array(w * h)
      for (const [mx, my, mw, mh] of masks) for (let j = Math.max(0, Math.floor(my / 2) - y0); j < Math.min(h, Math.ceil((my + mh) / 2) - y0); j++) for (let i = Math.max(0, Math.floor(mx / 2) - x0); i < Math.min(w, Math.ceil((mx + mw) / 2) - x0); i++) off[j * w + i] = 1
      const mean = (p) => { const s = [0, 0, 0]; let n = 0; for (let i = 0; i < w * h; i++) if (!off[i]) { s[0] += p[i * 4]; s[1] += p[i * 4 + 1]; s[2] += p[i * 4 + 2]; n++ } return s.map((v) => v / Math.max(1, n)) }
      const ma = mean(pa), mb = mean(pb)
      const lift = ma.map((v, k) => Math.max(-24, Math.min(24, mb[k] - v)))   // 整体亮了、暗了一点，先补平
      let best = 1
      for (const dy of [0, -1, 1]) for (const dx of [0, -1, 1]) {
        let bad = 0, n = 0
        for (let j = Math.max(0, -dy); j < Math.min(h, h - dy); j++) for (let i = Math.max(0, -dx); i < Math.min(w, w - dx); i++) {
          const p = j * w + i, q = (j + dy) * w + i + dx; if (off[p] || off[q]) continue
          n++
          if (Math.max(Math.abs(pa[p * 4] + lift[0] - pb[q * 4]), Math.abs(pa[p * 4 + 1] + lift[1] - pb[q * 4 + 1]), Math.abs(pa[p * 4 + 2] + lift[2] - pb[q * 4 + 2])) > 34) bad++
        }
        if (n) best = Math.min(best, bad / n)
      }
      return best
    },
    /** 把墨迹、标签、动作画到图上。layers 见 overlay.mjs，坐标是图上的像素。 */
    async paint(b64, layers, quality) {
      const img = await decode(b64); const [c, g] = canvas(img.width, img.height); g.drawImage(img, 0, 0); img.close()
      for (const L of layers) {
        g.save(); g.lineCap = 'round'; g.lineJoin = 'round'
        if (L.points) { g.strokeStyle = L.color; g.lineWidth = L.width ?? 5; g.globalAlpha = L.alpha ?? 1; if (L.dash) g.setLineDash(L.dash); g.beginPath(); L.points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); if (L.close) g.closePath(); if (L.fill) { g.fillStyle = L.fill; g.fill() } if (L.width !== 0) g.stroke() }
        if (L.ellipse) { const [x, y, rx, ry] = L.ellipse; g.strokeStyle = L.color; g.lineWidth = L.width ?? 5; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.stroke() }
        if (L.text) { g.font = '600 ' + (L.size ?? 15) + 'px -apple-system, PingFang SC'; const pad = 9, w = g.measureText(L.text).width + pad * 2, hh = (L.size ?? 15) + 13; const x = Math.max(2, Math.min(c.width - w - 2, L.at[0])), y = Math.max(2, Math.min(c.height - hh - 2, L.at[1])); g.fillStyle = L.back ?? '#ffffffee'; g.beginPath(); g.roundRect(x, y, w, hh, hh / 2); g.fill(); g.strokeStyle = L.color ?? '#21A4EE'; g.lineWidth = 1.5; g.stroke(); g.fillStyle = L.ink ?? '#14202b'; g.textBaseline = 'middle'; g.fillText(L.text, x + pad, y + hh / 2 + 1) }
        g.restore()
      }
      return encode(c, quality)
    },
  }
})()`

/** 看图页在 Node 这头的把手。 */
export class Eye {
  #page
  static async open(browser) {
    const eye = new Eye()
    eye.#page = await browser.newPage({ path: '/eye.html', virtual: { '/eye.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>eye</title>' } }, init: SCRIPT })
    return eye
  }

  close() { return this.#page?.close() }
  #call(name, args) { return this.#page.evaluate(`Eye.${name}(${args.map((a) => JSON.stringify(a)).join(',')})`) }

  async add(seq, b64, gw, gh) { const r = await this.#call('add', [seq, b64, gw, gh]); return { ...r, grid: Buffer.from(r.grid, 'base64') } }
  drop(seqs) { return this.#call('drop', [seqs]) }
  small(seq, max, quality) { return this.#call('small', [seq, max, quality]) }
  resize(b64, max, quality) { return this.#call('resize', [b64, max, quality]) }
  hide(b64, rects, quality) { return this.#call('hide', [b64, rects, quality]) }
  differ(a, b, x, y, r, masks = []) { return this.#call('differ', [a, b, x, y, r, masks]) }
  paint(b64, layers, quality = 0.8) { return this.#call('paint', [b64, layers, quality]) }
}

/** JPEG 的宽高，从文件头里读（不解图）。 */
export function jpegSize(b64) {
  const buf = Buffer.from(b64.slice(0, 4096), 'base64')
  for (let i = 2; i + 9 < buf.length;) {
    if (buf[i] !== 0xff) return null
    const marker = buf[i + 1]
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
    i += 2 + buf.readUInt16BE(i + 2)
  }
  return null
}

/**
 * 两张灰度格子比一比。
 * @param {Buffer} a @param {Buffer} b 一样大的格子
 * @param {{ cols: number, rows: number, skip?: Set<number>, threshold?: number }} o skip 是不看的格子（指针压着的）
 * @returns {{ share: number, cells: number, box: [number, number, number, number] | null, parts: [number, number, number, number][] }}
 *   box 按格子给：[列, 行, 几列, 几行]。parts：变了的分成几处，隔着一格以内的算一处，大的在前，最多 6 处
 */
export function diffGrids(a, b, { cols, rows, skip = new Set(), threshold = 5 }) {
  let cells = 0, x0 = cols, y0 = rows, x1 = -1, y1 = -1
  const on = new Set()
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = y * cols + x
    if (Math.abs(a[i] - b[i]) < threshold || skip.has(i)) continue
    cells++; on.add(i)
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
  }
  const parts = []
  for (const from of [...on]) {
    if (!on.delete(from)) continue
    let [l, t, r, d] = [from % cols, Math.floor(from / cols), from % cols, Math.floor(from / cols)]
    for (const todo = [from]; todo.length;) {
      const i = todo.pop(), x = i % cols, y = Math.floor(i / cols)
      l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); d = Math.max(d, y)
      for (let v = Math.max(0, y - 2); v <= Math.min(rows - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(cols - 1, x + 2); u++) if (on.delete(v * cols + u)) todo.push(v * cols + u)
    }
    parts.push([l, t, r - l + 1, d - t + 1])
  }
  return { share: cells / (cols * rows), cells, box: cells ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : null, parts: parts.sort((p, q) => q[2] * q[3] - p[2] * p[3]).slice(0, 6) }
}
