import { stripTypeScriptTypes } from 'node:module'
import { inspect as utilInspect } from 'node:util'
import vm from 'node:vm'

/**
 * Rewrite top-level `const` / `let` declarations (depth 0 only) to `var` and collect
 * top-level declared binding names (including destructuring patterns) so they persist
 * across `cua_run_code` calls in the same session, even when `return` or `throw` runs.
 */
export function preparePersistentProgram(jsCode) {
  const src = jsCode
  const len = src.length
  let i = 0
  let braceDepth = 0
  let parenDepth = 0
  let bracketDepth = 0
  const out = []
  const declared = new Set()

  const isIdentStart = (ch) => /[A-Za-z_$]/.test(ch)
  const isIdentPart = (ch) => /[A-Za-z0-9_$]/.test(ch)

  function skipWsAndComments() {
    while (i < len) {
      const ch = src[i]
      if (/\s/.test(ch)) { out.push(ch); i++; continue }
      if (ch === '/' && src[i + 1] === '/') {
        const start = i
        while (i < len && src[i] !== '\n') i++
        out.push(src.slice(start, i))
        continue
      }
      if (ch === '/' && src[i + 1] === '*') {
        const start = i
        i += 2
        while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++
        i = Math.min(len, i + 2)
        out.push(src.slice(start, i))
        continue
      }
      break
    }
  }

  function peekIdent(pos) {
    let p = pos
    while (p < len && /\s/.test(src[p])) p++
    if (p >= len || !isIdentStart(src[p])) return null
    const start = p
    while (p < len && isIdentPart(src[p])) p++
    return { name: src.slice(start, p), start, end: p }
  }

  function collectBindingNames(startPos) {
    let p = startPos
    const skipWs = () => {
      while (p < len) {
        if (/\s/.test(src[p])) { p++; continue }
        if (src[p] === '/' && src[p + 1] === '/') { while (p < len && src[p] !== '\n') p++; continue }
        if (src[p] === '/' && src[p + 1] === '*') { p += 2; while (p < len && !(src[p] === '*' && src[p + 1] === '/')) p++; p = Math.min(len, p + 2); continue }
        break
      }
    }
    const skipDefaultExpr = () => {
      let bd = 0, pd = 0, kd = 0
      while (p < len) {
        const c = src[p]
        if (c === '"' || c === "'" || c === '`') {
          const q = c; p++
          while (p < len && src[p] !== q) { if (src[p] === '\\') p++; p++ }
          p++; continue
        }
        if (c === '{') bd++
        else if (c === '}') { if (bd === 0) break; bd-- }
        else if (c === '(') pd++
        else if (c === ')') { if (pd === 0) break; pd-- }
        else if (c === '[') kd++
        else if (c === ']') { if (kd === 0) break; kd-- }
        else if (bd === 0 && pd === 0 && kd === 0 && (c === ',' || c === ';' || c === '\n')) break
        p++
      }
    }
    const parsePattern = () => {
      skipWs()
      if (p >= len) return
      if (src[p] === '{') {
        p++
        while (p < len) {
          skipWs()
          if (src[p] === '}') { p++; break }
          if (src[p] === '.' && src.slice(p, p + 3) === '...') {
            p += 3
            parsePattern()
          } else {
            // key or shorthand ident
            let keyName = null
            if (isIdentStart(src[p])) {
              const s = p
              while (p < len && isIdentPart(src[p])) p++
              keyName = src.slice(s, p)
            } else if (src[p] === '"' || src[p] === "'") {
              const q = src[p++]; while (p < len && src[p] !== q) { if (src[p] === '\\') p++; p++ } p++
            } else if (src[p] === '[') {
              p++; let d = 1; while (p < len && d > 0) { if (src[p] === '[') d++; else if (src[p] === ']') d--; p++ }
            }
            skipWs()
            if (src[p] === ':') {
              p++
              parsePattern()
            } else if (keyName) {
              declared.add(keyName)
            }
            skipWs()
            if (src[p] === '=') { p++; skipDefaultExpr() }
          }
          skipWs()
          if (src[p] === ',') p++
        }
      } else if (src[p] === '[') {
        p++
        while (p < len) {
          skipWs()
          if (src[p] === ']') { p++; break }
          if (src[p] === ',') { p++; continue }
          if (src[p] === '.' && src.slice(p, p + 3) === '...') p += 3
          parsePattern()
          skipWs()
          if (src[p] === '=') { p++; skipDefaultExpr() }
          skipWs()
          if (src[p] === ',') p++
        }
      } else if (isIdentStart(src[p])) {
        const s = p
        while (p < len && isIdentPart(src[p])) p++
        declared.add(src.slice(s, p))
      }
    }

    // Parse comma-separated declarator list until ';' or newline at depth 0
    while (p < len) {
      parsePattern()
      skipWs()
      if (src[p] === '=') {
        p++
        let bd = 0, pd = 0, kd = 0
        while (p < len) {
          const c = src[p]
          if (c === '"' || c === "'" || c === '`') {
            const q = c; p++
            while (p < len && src[p] !== q) { if (src[p] === '\\') p++; p++ }
            p++; continue
          }
          if (c === '{') bd++
          else if (c === '}') bd = Math.max(0, bd - 1)
          else if (c === '(') pd++
          else if (c === ')') pd = Math.max(0, pd - 1)
          else if (c === '[') kd++
          else if (c === ']') kd = Math.max(0, kd - 1)
          else if (bd === 0 && pd === 0 && kd === 0 && (c === ',' || c === ';')) break
          p++
        }
      }
      skipWs()
      if (src[p] === ',') { p++; continue }
      break
    }
  }

  let prevNonWs = ';'

  while (i < len) {
    const ch = src[i]

    // Comments
    if (ch === '/' && src[i + 1] === '/') {
      const start = i
      while (i < len && src[i] !== '\n') i++
      out.push(src.slice(start, i))
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      const start = i
      i += 2
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++
      i = Math.min(len, i + 2)
      out.push(src.slice(start, i))
      continue
    }

    // Strings & template literals
    if (ch === '"' || ch === "'") {
      const start = i
      const q = ch
      i++
      while (i < len && src[i] !== q) {
        if (src[i] === '\\') i++
        i++
      }
      i = Math.min(len, i + 1)
      out.push(src.slice(start, i))
      prevNonWs = q
      continue
    }
    if (ch === '`') {
      const start = i
      i++
      let td = 0
      while (i < len) {
        if (src[i] === '\\') { i += 2; continue }
        if (src[i] === '`' && td === 0) { i++; break }
        if (src[i] === '$' && src[i + 1] === '{') { td++; i += 2; continue }
        if (src[i] === '}' && td > 0) { td--; i++; continue }
        i++
      }
      out.push(src.slice(start, i))
      prevNonWs = '`'
      continue
    }

    // Depth tracking
    if (ch === '{') { braceDepth++; out.push(ch); i++; prevNonWs = ch; continue }
    if (ch === '}') { braceDepth = Math.max(0, braceDepth - 1); out.push(ch); i++; prevNonWs = ch; continue }
    if (ch === '(') { parenDepth++; out.push(ch); i++; prevNonWs = ch; continue }
    if (ch === ')') { parenDepth = Math.max(0, parenDepth - 1); out.push(ch); i++; prevNonWs = ch; continue }
    if (ch === '[') { bracketDepth++; out.push(ch); i++; prevNonWs = ch; continue }
    if (ch === ']') { bracketDepth = Math.max(0, bracketDepth - 1); out.push(ch); i++; prevNonWs = ch; continue }

    // Identifiers / keywords
    if (isIdentStart(ch)) {
      const start = i
      while (i < len && isIdentPart(src[i])) i++
      const word = src.slice(start, i)
      const atTop = braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && prevNonWs !== '.'

      if (atTop && (word === 'const' || word === 'let' || word === 'var')) {
        // Rewrite const/let -> var so `finally` can persist them even on `return` or `throw`!
        out.push('var')
        collectBindingNames(i)
        prevNonWs = word
        continue
      }
      if (atTop && (word === 'function' || word === 'class')) {
        out.push(word)
        const next = peekIdent(i)
        if (next && next.name !== '(' && next.name !== '{') {
          declared.add(next.name)
        }
        prevNonWs = word
        continue
      }
      out.push(word)
      prevNonWs = word
      continue
    }

    out.push(ch)
    if (!/\s/.test(ch)) prevNonWs = ch
    i++
  }

  return {
    transformed: out.join(''),
    declared: [...declared],
  }
}

function formatInspectedValue(val) {
  if (typeof val === 'string') return val
  if (val && typeof val === 'object' && val.__isCuaImage) {
    return `[Screenshot ${val.width}x${val.height}px windowId=${val.windowId} attachmentId=${val.attachmentId}]`
  }
  return utilInspect(val, { depth: 5, maxArrayLength: 100, maxStringLength: 16_000, compact: false })
}

/**
 * Persistent TypeScript sandbox per session for DSH `cua_run_code`.
 */
export class CuaSandbox {
  constructor(cuaApi) {
    this.inspected = []
    this.logs = []
    this.images = []
    this.signal = null

    const sandboxGlobals = {
      cua: cuaApi,
      inspect: (...values) => {
        for (const val of values) {
          if (val && typeof val === 'object' && val.__isCuaImage) {
            this.images.push(val)
            this.inspected.push(val)
          } else {
            this.inspected.push(formatInspectedValue(val))
          }
        }
      },
      sleep: (ms) => new Promise((resolve, reject) => {
        const clamped = Math.max(0, Math.min(Number(ms) || 0, 60_000))
        const sig = this.signal
        if (sig?.aborted) { reject(new Error('NATIVE_CANCELLED: sleep cancelled')); return }
        const onAbort = () => { clearTimeout(t); reject(new Error('NATIVE_CANCELLED: sleep cancelled')) }
        const t = setTimeout(() => {
          sig?.removeEventListener('abort', onAbort)
          resolve()
        }, clamped)
        sig?.addEventListener('abort', onAbort, { once: true })
      }),
      console: {
        log: (...args) => this.logs.push(args.map(formatInspectedValue).join(' ')),
        info: (...args) => this.logs.push(args.map(formatInspectedValue).join(' ')),
        warn: (...args) => this.logs.push('[warn] ' + args.map(formatInspectedValue).join(' ')),
        error: (...args) => this.logs.push('[error] ' + args.map(formatInspectedValue).join(' ')),
      },
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
      Buffer,
      AbortController,
      structuredClone,
    }
    this.context = vm.createContext(sandboxGlobals)
  }

  async run(tsCode, { signal } = {}) {
    this.inspected = []
    this.logs = []
    this.images = []
    this.signal = signal ?? null

    let jsCode
    try {
      jsCode = stripTypeScriptTypes(tsCode, { mode: 'strip' })
    } catch (err) {
      throw new Error(`TypeScript syntax error: ${err.message}`)
    }

    const { transformed, declared } = preparePersistentProgram(jsCode)
    const persistLines = declared
      .map((name) => `if (typeof ${name} !== 'undefined') globalThis[${JSON.stringify(name)}] = ${name};`)
      .join('\n')

    const wrapped = `(async () => {\n  try {\n${transformed}\n  } finally {\n${persistLines}\n  }\n})()`

    let returnValue
    try {
      const script = new vm.Script(wrapped, { filename: 'cua_run_code.ts' })
      returnValue = await script.runInContext(this.context)
    } finally {
      this.signal = null
    }

    return {
      inspected: [...this.inspected],
      logs: [...this.logs],
      images: [...this.images],
      returnValue,
    }
  }
}
