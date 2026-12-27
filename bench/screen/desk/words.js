/**
 * 在屏幕上找几个字占的地方，对应驱动的 locateText；整块屏上都写着什么、一点附近有什么图形，对应 screenText 和 shapesAt。
 *
 * 读得到控件的地方量 DOM（输入框里的字用一个看不见的镜像量），算 'ax'；
 * 画布应用读不到控件，但真机上能靠认字找到：标了 data-blind 的 DOM 照样量，<canvas> 查它自己记下的 texts，都算 'ocr'。
 */
(() => {
  /** 画布的画笔：写过的字自己记下来。每次重画之前调一下 fresh()。 */
  Desk.pen = (canvas) => {
    const g = canvas.getContext('2d')
    canvas.texts = []; canvas.marks = {}
    const write = g.fillText.bind(g)
    g.fresh = () => { canvas.texts = []; canvas.marks = {} }
    /** 记下画的是什么、占哪儿：判“圈对了没有”时用，会话看不见。 */
    g.mark = (name, x, y, w, h) => { const t = g.getTransform(), a = t.transformPoint(new DOMPoint(x, y)), b = t.transformPoint(new DOMPoint(x + w, y + h)); canvas.marks[name] = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) } }
    g.fillText = (text, x, y, ...rest) => {
      write(text, x, y, ...rest)
      const m = g.measureText(text), t = g.getTransform()
      const xs = [x - m.actualBoundingBoxLeft, x + m.actualBoundingBoxRight], ys = [y - m.actualBoundingBoxAscent, y + m.actualBoundingBoxDescent]
      const corners = xs.flatMap((px) => ys.map((py) => t.transformPoint(new DOMPoint(px, py))))
      const left = Math.min(...corners.map((p) => p.x)), top = Math.min(...corners.map((p) => p.y))
      canvas.texts.push({ text: String(text), x: left, y: top, w: Math.max(...corners.map((p) => p.x)) - left, h: Math.max(...corners.map((p) => p.y)) - top })
    }
    return g
  }

  const BREAK = null
  const plainChars = (s, keepAll) => [...s.normalize('NFKC').toLowerCase()].filter((c) => (keepAll ? /\S/u : /[\p{L}\p{N}]/u).test(c))
  const cut = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y } }
  const box = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height })
  const away = (r, x, y) => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h))

  /** 按先后收集看得见的字：一段文字节点、一个输入框、画布上的一条。换了一块就断开。 */
  function collect(el, clip, blind, out) {
    if (el.nodeType !== 1 || el.id === 'pointer') return
    const s = getComputedStyle(el)
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return
    const hidden = blind || el.hasAttribute('data-blind') || Boolean(Desk.stack.find((w) => w.id === el.dataset?.win)?.app.blind)
    const r = box(el.getBoundingClientRect())
    if (el.tagName === 'CANVAS') { const k = r.w / el.width; for (const t of el.texts ?? []) out.push(BREAK, { text: t.text, rect: { x: r.x + t.x * k, y: r.y + t.y * k, w: t.w * k, h: t.h * k }, clip: cut(r, clip), blind: true }, BREAK); return }
    const inner = s.overflowX !== 'visible' || s.overflowY !== 'visible' ? cut(r, clip) : clip
    if (inner.w < 2 || inner.h < 2) return
    if (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'password', 'range'].includes(el.type))) { out.push(BREAK, { text: el.value || el.placeholder || '', field: el, clip: cut(r, inner), blind: hidden }, BREAK); return }
    const block = s.display !== 'inline' && s.display !== 'contents'
    if (block || el.tagName === 'BR') out.push(BREAK)
    for (const kid of el.childNodes) { if (kid.nodeType === 3) { if (kid.data.trim()) out.push({ text: kid.data, node: kid, clip: inner, blind: hidden }) } else collect(kid, inner, hidden, out) }
    if (block) out.push(BREAK)
  }

  /** 输入框里第 a 到第 b 个字占的地方：照样子摆一个看不见的，量完就扔。 */
  function inField(el, a, b) {
    const s = getComputedStyle(el), r = el.getBoundingClientRect(), many = el.tagName === 'TEXTAREA'
    const px = (k) => parseFloat(s[k]) || 0
    const m = document.createElement('div')
    Object.assign(m.style, { position: 'absolute', left: '0', top: '0', visibility: 'hidden', boxSizing: 'content-box', whiteSpace: many ? 'pre-wrap' : 'pre', overflowWrap: 'break-word', font: s.font, letterSpacing: s.letterSpacing, lineHeight: s.lineHeight, textAlign: s.textAlign, width: `${el.clientWidth - px('paddingLeft') - px('paddingRight')}px` })
    m.textContent = `${el.value || el.placeholder}​`
    document.body.append(m)
    const range = document.createRange(); range.setStart(m.firstChild, a); range.setEnd(m.firstChild, b)
    const from = m.getBoundingClientRect(), left = r.left + px('borderLeftWidth') + px('paddingLeft') - el.scrollLeft
    const top = many ? r.top + px('borderTopWidth') + px('paddingTop') - el.scrollTop : r.top + (r.height - from.height) / 2
    const rects = [...range.getClientRects()].map((q) => ({ x: q.left - from.left + left, y: q.top - from.top + top, w: q.width, h: q.height }))
    m.remove()
    return rects
  }

  /** 画布上的一条字里第 a 到第 b 个：按字宽摊，汉字算一个宽，别的算大半个。 */
  function inDrawn({ text, rect }, a, b) {
    const wide = (s) => [...s].reduce((n, c) => n + (/[⺀-鿿＀-￯]/.test(c) ? 1 : 0.56), 0)
    const all = wide(text) || 1
    return [{ x: rect.x + rect.w * wide(text.slice(0, a)) / all, y: rect.y, w: rect.w * wide(text.slice(a, b)) / all, h: rect.h }]
  }

  /** 一行里挨着的几块并成一块。 */
  function lines(rects) {
    const out = []
    for (const r of rects.filter((q) => q.w >= 1 && q.h >= 2).sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2 || a.x - b.x)) {
      const l = out.at(-1)
      if (l && Math.abs(l.y + l.h / 2 - r.y - r.h / 2) < Math.min(l.h, r.h) / 2 && r.x - l.x - l.w < l.h) { const x = Math.min(l.x, r.x), y = Math.min(l.y, r.y); Object.assign(l, { w: Math.max(l.x + l.w, r.x + r.w) - x, h: Math.max(l.y + l.h, r.y + r.h) - y, x, y }) } else out.push({ ...r })
    }
    return out
  }

  /** 登记过名字的东西在屏幕上哪儿：DOM 上写 data-mark，画布里用 g.mark()。只给判题用。 */
  AX.mark = (name) => {
    const live = (el) => el.offsetParent !== null || el.getClientRects().length > 0
    const el = [...document.querySelectorAll(`[data-mark="${CSS.escape(name)}"]`)].find(live)
    if (el) return [box(el.getBoundingClientRect())].map((q) => [q.x, q.y, q.w, q.h].map(Math.round))[0]
    for (const c of document.querySelectorAll('canvas')) { const m = c.marks?.[name]; if (!m || !live(c)) continue; const r = c.getBoundingClientRect(), k = r.width / c.width; return [r.left + m.x * k, r.top + m.y * k, m.w * k, m.h * k].map(Math.round) }
    return null
  }
  AX.marks = () => [...new Set([...[...document.querySelectorAll('[data-mark]')].map((el) => el.dataset.mark), ...[...document.querySelectorAll('canvas')].flatMap((c) => Object.keys(c.marks ?? {}))])]

  /** 登记过名字的一整行里单拿出来也算指着这一行的几段字：最前面那段（标题）；一共只有两段的，后面那段（金额）也算。 */
  const wordsIn = (name) => {
    const el = [...document.querySelectorAll(`[data-mark="${CSS.escape(name)}"]`)].find((x) => x.getClientRects().length > 0)
    let found = []
    if (el) {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n; (n = walk.nextNode());) { if (!n.data.trim()) continue; const r = document.createRange(); r.selectNodeContents(n); const q = r.getBoundingClientRect(); if (q.width && q.height) found.push([q.x, q.y, q.width, q.height]) }
    } else {
      const c = [...document.querySelectorAll('canvas')].find((x) => x.marks?.[name] && x.getClientRects().length > 0), m = c?.marks[name]
      if (!m) return []
      const r = c.getBoundingClientRect(), k = r.width / c.width
      found = c.texts.filter((t) => { const x = t.x + t.w / 2, y = t.y + t.h / 2; return x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h }).map((t) => [r.left + t.x * k, r.top + t.y * k, t.w * k, t.h * k])
    }
    found.sort((a, b) => a[0] - b[0])
    return found.slice(0, found.length === 2 ? 2 : 1).map((q) => q.map(Math.round))
  }

  /** 一个名字可能指的几块地方：登记过的、它里面的标题和金额、写在它外面的名字（地图上图标底下那几个字）、写着这几个字的、控件标题就是它的。圈到哪一块都算圈对，判题用。 */
  AX.spots = (name) => {
    const out = [], mark = AX.mark(name), beside = AX.mark(`${name}（名字）`)
    if (mark) out.push(mark, ...wordsIn(name))
    if (beside) out.push(beside)
    const { rects } = AX.locate(name)
    if (rects.length) { const x = Math.min(...rects.map((r) => r[0])), y = Math.min(...rects.map((r) => r[1])); out.push([x, y, Math.max(...rects.map((r) => r[0] + r[2])) - x, Math.max(...rects.map((r) => r[1] + r[3])) - y]) }
    for (const e of AX.elements({ maxElements: 500, maxTexts: 0 }).elements) if (e.label === name) out.push(e.bounds)
    // 桌面图标、程序坞、菜单栏、通知不在最前面的窗口里，清单里没有，也要找得到
    for (const el of document.querySelectorAll(['#desktop', '#dock', '#menubar', '#notices'].map((r) => `${r} [aria-label], ${r} [role], ${r} button`).join())) if ((el.getAttribute('aria-label') ?? el.textContent).trim() === name) { const r = el.getBoundingClientRect(); if (r.width && r.height) out.push([r.left, r.top, r.width, r.height]) }
    return out
  }

  const LAYERS = '.win, #popups > *, #notices > *, #dock, #menubar, #desktop'
  /** 这一点最上面是哪一层。 */
  const topmost = (x, y) => document.elementsFromPoint(x, y).find((el) => !el.closest('#pointer'))?.closest(LAYERS) ?? null
  const shutOut = (root, kept) => kept.includes(Desk.stack.find((w) => w.id === root.dataset?.win)?.app.bundleId)

  /** 整块屏上看得见的字，一行一条。和真的认字一样不管是谁的：画布里的、后面窗口露出来的都有。kept：不许看的应用。 */
  AX.read = (kept = []) => {
    if (Desk.sys.locked) return []
    const out = [], whole = { x: 0, y: 0, w: Desk.W, h: Desk.H }
    const add = (text, q, clip, root) => { const r = cut(q, clip); if (text.trim() && r.w >= 3 && r.h >= 5 && topmost(r.x + r.w / 2, r.y + r.h / 2) === root) out.push({ text: text.trim(), bounds: [r.x, r.y, r.w, r.h].map(Math.round) }) }
    for (const root of document.querySelectorAll('#popups > *, #notices > *, #dock, #menubar, #desktop, .win:not(.minimized)')) {
      if (shutOut(root, kept)) continue
      const found = []
      collect(root, whole, false, found)
      for (const seg of found.filter(Boolean)) {
        if (seg.rect) { add(seg.text, seg.rect, seg.clip, root); continue }
        if (seg.field) { let from = 0; for (const line of seg.text.split('\n')) { if (line.trim()) for (const q of lines(inField(seg.field, from, from + line.length)).slice(0, 1)) add(line, q, seg.clip, root); from += line.length + 1 } continue }
        // 一个字一个字地量，排在一行的并起来
        const range = document.createRange()
        let row = null
        for (let i = 0; i < seg.text.length; i++) {
          range.setStart(seg.node, i); range.setEnd(seg.node, i + 1)
          const r = range.getClientRects()[0]
          if (!r) continue
          if (row && Math.abs(row.y - r.top) < 3) { row.w = r.right - row.x; row.text += seg.text[i] } else { if (row) add(row.text, row, seg.clip, root); row = { x: r.left, y: r.top, w: r.width, h: r.height, text: seg.text[i] } }
        }
        if (row) add(row.text, row, seg.clip, root)
      }
    }
    return out
  }

  /** 一点附近没有字的小图形，从近到远：图标、勾选框，画布里登记过的。 */
  AX.glyphs = (x, y, radius) => {
    const root = topmost(x, y), found = []
    if (!root || Desk.sys.locked) return []
    const add = (r) => { const distance = away(r, x, y); if (r.w >= 4 && r.h >= 4 && Math.max(r.w, r.h) <= 90 && distance <= radius && topmost(r.x + r.w / 2, r.y + r.h / 2) === root) found.push({ kind: 'glyph', bounds: [r.x, r.y, r.w, r.h].map(Math.round), distance: Math.round(distance * 10) / 10 }) }
    for (const el of root.querySelectorAll('svg, img, input[type=checkbox], input[type=radio], [role=checkbox], [role=switch], [role=radio]')) if (!el.textContent.trim() && !el.parentElement.closest('svg')) add(box(el.getBoundingClientRect()))
    for (const c of root.querySelectorAll('canvas')) { const r = c.getBoundingClientRect(), k = r.width / c.width; for (const m of Object.values(c.marks ?? {})) add({ x: r.left + m.x * k, y: r.top + m.y * k, w: m.w * k, h: m.h * k }) }
    return found.sort((a, b) => a.distance - b.distance)
  }

  /** @returns {{ rects: number[][], via: 'ax'|'ocr'|null }} */
  AX.locate = (text, x = null, y = null, radius = 180) => {
    let want = plainChars(String(text ?? ''), false).join('')
    const symbols = !want
    if (symbols) want = plainChars(String(text ?? ''), true).join('')
    // 头尾原样写着的标点，原文里真挨着的一起算上，和驱动一样
    const [, lead, tail] = symbols ? [null, '', ''] : /^([^\p{L}\p{N}]*).*?([^\p{L}\p{N}]*)$/su.exec(String(text))
    const alike = (a, b) => a !== undefined && b !== undefined && a.normalize('NFKC') === b.normalize('NFKC')
    const edged = (parts) => {
      const a = parts[0], b = parts.at(-1)
      for (let i = 0; alike(b.seg.text[b.b], tail[i]); i++) b.b++
      for (let i = lead.length - 1; alike(a.seg.text[a.a - 1], lead[i]); i--) a.a--
      return parts
    }
    const none = { rects: [], via: null }
    if (!want || Desk.sys.locked) return none
    const point = x !== null && y !== null
    const layer = (el) => el?.closest('.win, #popups > *, #notices > *, #dock, #menubar, #desktop')
    const top = (px, py) => layer(document.elementsFromPoint(px, py).find((el) => !el.closest('#pointer')))
    const front = Desk.onDesktop ? null : Desk.front()?.el
    const roots = [...new Set([point ? top(x, y) : null, ...document.querySelectorAll('#popups > *'), front, ...(point ? document.querySelectorAll('#notices > *, #dock, #menubar, #desktop, .win:not(.minimized)') : [])])].filter(Boolean)
    const hits = []
    for (const root of roots) {
      const found = []
      collect(root, { x: 0, y: 0, w: Desk.W, h: Desk.H }, false, found)
      // 先一块一块地找；整句跨了好几段的，再连起来找一遍
      for (const whole of [false, true]) {
        const before = hits.length
        for (const run of whole ? [found.filter(Boolean)] : found.reduce((runs, s) => { if (s === BREAK) runs.push([]); else runs.at(-1).push(s); return runs }, [[]])) {
          const chars = []
          for (const seg of run) for (let i = 0; i < seg.text.length;) { const c = String.fromCodePoint(seg.text.codePointAt(i)); for (const p of plainChars(c, symbols)) chars.push({ p, seg, a: i, b: i + c.length }); i += c.length }
          const line = chars.map((c) => c.p).join('')
          if (line.length !== chars.length) continue // 有占两位的怪字，位置对不上
          for (let i = line.indexOf(want); i >= 0; i = line.indexOf(want, i + 1)) {
            const took = chars.slice(i, i + want.length), parts = []
            for (const c of took) { const l = parts.at(-1); if (l?.seg === c.seg) l.b = c.b; else parts.push({ ...c }) }
            const rects = lines(edged(parts).flatMap(({ seg, a, b }) => {
              let list
              if (seg.node) { const range = document.createRange(); range.setStart(seg.node, a); range.setEnd(seg.node, b); list = [...range.getClientRects()].map(box) } else list = seg.field ? inField(seg.field, a, b) : inDrawn(seg, a, b)
              return list.map((q) => cut(q, seg.clip))
            })).filter((q) => top(q.x + q.w / 2, q.y + q.h / 2) === root) // 被别的窗口盖住的不算
            if (rects.length) hits.push({ rects, via: took.some((c) => c.seg.blind) ? 'ocr' : 'ax', far: point ? Math.min(...rects.map((q) => away(q, x, y))) : hits.length })
          }
        }
        if (hits.length > before) break
      }
    }
    const near = hits.filter((q) => !point || q.far <= radius)
    const best = (via) => near.filter((q) => q.via === via).sort((a, b) => a.far - b.far)[0]
    const hit = best('ax') ?? best('ocr')
    return hit ? { rects: hit.rects.map((q) => [q.x, q.y, q.w, q.h].map(Math.round)), via: hit.via } : none
  }
})()
