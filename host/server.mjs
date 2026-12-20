import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { extname, join, resolve } from 'node:path'
import { runAgentTurn } from './agent.mjs'
import { DshAnimator } from './animator.mjs'
import {
  ANIMATOR_EXECUTABLE,
  SCREENSHOT_DIR,
  UI_DIR,
  fetchRemoteModels,
  loadAppPermissions,
  loadConfig,
  sanitizeConfigForClient,
  saveAppPermissions,
  saveConfig,
} from './config.mjs'
import { createCuaSessionApi } from './cua-api.mjs'
import { NativeHelperClient, permissionGuideParams } from './native-helper.mjs'
import { CuaSandbox } from './sandbox.mjs'

const PORT = Number(process.env.SKYDIVE_PORT || 3947)
const HOST = '127.0.0.1'

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
}

// Shared UI native helper connection (permissions, icons, live preview capture)
const uiNative = new NativeHelperClient()
const animator = new DshAnimator(ANIMATOR_EXECUTABLE, {
  onDiagnostic: (msg) => console.warn('[dsh-cua-animator]', msg),
})

// Cached remote model catalog from ${base_url}/models
let cachedModels = []
async function getModels(cfg, { force = false } = {}) {
  if (!force && cachedModels.length > 0) return cachedModels
  const list = await fetchRemoteModels(cfg)
  if (list.length > 0) cachedModels = list
  return cachedModels
}
function resolveSupportsImage(modelId, models) {
  const match = models.find((m) => m.id === modelId)
  if (match) return Boolean(match.supportsImage)
  // Default to native multimodal image support unless explicitly text-only
  return !String(modelId || '').includes('v4-pro')
}

// SSE subscribers
const sseClients = new Set()
function broadcast(event, data) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of sseClients) {
    try { res.write(frame) } catch { sseClients.delete(res) }
  }
}

// Sessions & approvals
const sessions = new Map()
const pendingApprovals = new Map()

function createSession(title = '新会话') {
  const id = randomUUID()
  const nativeClient = new NativeHelperClient()
  const session = {
    id,
    title,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    running: false,
    messages: [],
    llmHistory: [],
    activeApps: new Map(), // identity -> { identity, name, icon, status, lastWindowId, appHandle }
    latestPreview: null,
    currentToolCall: null,
    abortController: null,
    sessionAllowedApps: new Set(),
    sessionDeniedApps: new Set(),
    sessionSystemInputDecision: null, // null | 'allow' | 'deny'
    nativeClient,
    cuaRuntime: null,
    sandbox: null,
  }

  const cuaRuntime = createCuaSessionApi({
    sessionId: id,
    client: nativeClient,
    animator,
    getSettings: loadConfig,
    getSignal: () => session.abortController?.signal ?? new AbortController().signal,
    ensureAppApproved: (appCandidate) => requestAppApproval(session, appCandidate),
    ensureSystemInputApproved: (method, params) => requestSystemInputApproval(session, method, params),
    onActionStart: (action) => {
      if (session.currentToolCall) {
        session.currentToolCall.actions.push({ ...action, status: 'running' })
      }
      broadcast('action:start', {
        sessionId: id,
        toolCallId: session.currentToolCall?.id ?? null,
        action: { ...action, status: 'running' },
      })
    },
    onActionEnd: (action) => {
      if (session.currentToolCall) {
        const idx = session.currentToolCall.actions.findIndex((a) => a.id === action.id)
        if (idx >= 0) session.currentToolCall.actions[idx] = { ...session.currentToolCall.actions[idx], ...action }
      }
      broadcast('action:end', {
        sessionId: id,
        toolCallId: session.currentToolCall?.id ?? null,
        action,
      })
    },
    onAppActivity: (meta, status, windowId) => {
      const key = meta.identity || meta.name
      const prev = session.activeApps.get(key)
      const entry = {
        identity: key,
        name: meta.name,
        icon: meta.icon || prev?.icon || null,
        appHandle: meta.appHandle,
        lastWindowId: windowId || prev?.lastWindowId || null,
        status,
        updatedAt: Date.now(),
      }
      session.activeApps.set(key, entry)
      broadcast('apps:update', {
        sessionId: id,
        activeApps: [...session.activeApps.values()],
      })
    },
    onScreenshot: (shot) => {
      session.latestPreview = {
        url: shot.url,
        width: shot.width,
        height: shot.height,
        windowId: shot.windowId,
        appName: shot.appName,
        capturedAt: Date.now(),
      }
      broadcast('preview:update', {
        sessionId: id,
        preview: session.latestPreview,
      })
    },
  })

  session.cuaRuntime = cuaRuntime
  session.sandbox = new CuaSandbox(cuaRuntime.api)
  sessions.set(id, session)
  return session
}

async function requestAppApproval(session, appCandidate) {
  const settings = await loadConfig()
  if (settings.autoApproveApps) return true

  const key = appCandidate.identity || appCandidate.name
  if (session.sessionAllowedApps.has(key)) return true
  if (session.sessionDeniedApps.has(key)) return false

  const saved = await loadAppPermissions()
  if (saved[key]?.decision === 'allow') return true
  if (saved[key]?.decision === 'deny') return false

  const approvalId = randomUUID()
  const signal = session.abortController?.signal
  const deferred = Promise.withResolvers()

  const record = {
    id: approvalId,
    sessionId: session.id,
    kind: 'app',
    app: {
      name: appCandidate.name,
      identity: key,
      bundleId: appCandidate.bundleId,
      iconPath: appCandidate.iconPath,
      icon: appCandidate.icon,
    },
    createdAt: Date.now(),
    resolve: deferred.resolve,
  }
  pendingApprovals.set(approvalId, record)
  broadcast('approval:request', {
    id: record.id,
    sessionId: record.sessionId,
    kind: record.kind,
    app: record.app,
    createdAt: record.createdAt,
  })

  const onAbort = () => {
    if (pendingApprovals.delete(approvalId)) {
      broadcast('approval:resolved', { id: approvalId, sessionId: session.id, decision: 'cancelled' })
      deferred.resolve('cancelled')
    }
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  const decision = await deferred.promise
  signal?.removeEventListener('abort', onAbort)

  if (decision === 'allow_always') {
    const map = await loadAppPermissions()
    map[key] = {
      identity: key,
      name: appCandidate.name,
      iconPath: appCandidate.iconPath || (key.startsWith('/') ? key : null),
      decision: 'allow',
      updatedAt: Date.now(),
    }
    await saveAppPermissions(map)
    session.sessionAllowedApps.add(key)
    broadcast('permissions:changed', {})
    return true
  }
  if (decision === 'allow_once') {
    session.sessionAllowedApps.add(key)
    return true
  }
  if (decision === 'deny_always') {
    const map = await loadAppPermissions()
    map[key] = {
      identity: key,
      name: appCandidate.name,
      iconPath: appCandidate.iconPath || (key.startsWith('/') ? key : null),
      decision: 'deny',
      updatedAt: Date.now(),
    }
    await saveAppPermissions(map)
    session.sessionDeniedApps.add(key)
    broadcast('permissions:changed', {})
    return false
  }
  if (decision === 'deny_once') {
    session.sessionDeniedApps.add(key)
    return false
  }
  return false
}

async function requestSystemInputApproval(session, method) {
  if (session.sessionSystemInputDecision === 'allow') return true
  if (session.sessionSystemInputDecision === 'deny') return false

  const approvalId = randomUUID()
  const signal = session.abortController?.signal
  const deferred = Promise.withResolvers()

  const record = {
    id: approvalId,
    sessionId: session.id,
    kind: 'system_input',
    method,
    createdAt: Date.now(),
    resolve: deferred.resolve,
  }
  pendingApprovals.set(approvalId, record)
  broadcast('approval:request', {
    id: record.id,
    sessionId: record.sessionId,
    kind: record.kind,
    method: record.method,
    createdAt: record.createdAt,
  })

  const onAbort = () => {
    if (pendingApprovals.delete(approvalId)) {
      broadcast('approval:resolved', { id: approvalId, sessionId: session.id, decision: 'cancelled' })
      deferred.resolve('cancelled')
    }
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  const decision = await deferred.promise
  signal?.removeEventListener('abort', onAbort)

  if (decision === 'allow_once' || decision === 'allow_always') {
    session.sessionSystemInputDecision = 'allow'
    return true
  }
  if (decision === 'deny_once' || decision === 'deny_always') {
    session.sessionSystemInputDecision = 'deny'
    return false
  }
  return false
}

function serializeSessionSummary(s) {
  return {
    id: s.id,
    title: s.title,
    running: s.running,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messageCount: s.messages.length,
    activeApps: [...s.activeApps.values()],
  }
}

function serializeSessionFull(s) {
  return {
    ...serializeSessionSummary(s),
    messages: s.messages,
    latestPreview: s.latestPreview,
    pendingApprovals: [...pendingApprovals.values()]
      .filter((a) => a.sessionId === s.id)
      .map(({ resolve: _r, ...rest }) => rest),
  }
}

async function fetchPermissionSnapshot() {
  let nativeStatus = null
  let error = null
  try {
    nativeStatus = await uiNative.request('permissionStatus', {}, { timeoutMs: 10_000 })
  } catch (err) {
    error = err?.message || String(err)
  }

  const savedMap = await loadAppPermissions()
  const savedApps = Object.values(savedMap).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  const iconPaths = savedApps.map((a) => a.iconPath).filter((p) => typeof p === 'string' && p.startsWith('/'))
  let iconMap = {}
  if (iconPaths.length > 0 && !error) {
    try {
      const icons = await uiNative.request('applicationIcons', { paths: iconPaths }, { timeoutMs: 5_000 })
      if (icons && typeof icons === 'object') iconMap = icons
    } catch {}
  }

  return {
    nativeStatus,
    error,
    savedApps: savedApps.map((a) => ({
      ...a,
      icon: (a.iconPath && iconMap[a.iconPath]) || null,
    })),
  }
}

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > 2 * 1024 * 1024) throw new Error('Request body too large')
    chunks.push(chunk)
  }
  if (total === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

async function handleApi(req, res, url) {
  const path = url.pathname
  const method = req.method

  if (method === 'GET' && path === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    res.write('event: connected\ndata: {}\n\n')
    sseClients.add(res)
    const keepalive = setInterval(() => {
      try { res.write(': ping\n\n') } catch {}
    }, 20_000)
    req.on('close', () => {
      clearInterval(keepalive)
      sseClients.delete(res)
    })
    return
  }

  if (method === 'GET' && path === '/api/bootstrap') {
    const cfg = await loadConfig()
    await animator.setReducedMotion(!cfg.showAnimations)
    if (sessions.size === 0) createSession('新会话')
    const [permissions, models] = await Promise.all([fetchPermissionSnapshot(), getModels(cfg)])
    const list = [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    sendJson(res, 200, {
      settings: sanitizeConfigForClient(cfg),
      models,
      permissions,
      sessions: list.map(serializeSessionSummary),
      activeSession: serializeSessionFull(list[0]),
      animatorAvailable: animator.available,
    })
    return
  }

  if (method === 'GET' && path === '/api/models') {
    const cfg = await loadConfig()
    const force = url.searchParams.get('refresh') === '1'
    const models = await getModels(cfg, { force })
    sendJson(res, 200, { models })
    return
  }

  if (method === 'GET' && path === '/api/permissions') {
    sendJson(res, 200, await fetchPermissionSnapshot())
    return
  }

  if (method === 'POST' && path === '/api/permissions/request') {
    const { permission } = await readJsonBody(req)
    if (!['accessibility', 'screenRecording'].includes(permission)) {
      sendJson(res, 400, { error: 'Invalid permission' })
      return
    }
    const params = permissionGuideParams('requestPermission', permission)
    const result = await uiNative.request('requestPermission', params, { timeoutMs: 15_000 })
    sendJson(res, 200, { ok: true, result })
    return
  }

  if (method === 'POST' && path === '/api/permissions/open-settings') {
    const { permission } = await readJsonBody(req)
    if (!['accessibility', 'screenRecording'].includes(permission)) {
      sendJson(res, 400, { error: 'Invalid permission' })
      return
    }
    const params = permissionGuideParams('openPermissionSettings', permission)
    const result = await uiNative.request('openPermissionSettings', params, { timeoutMs: 10_000 })
    sendJson(res, 200, { ok: true, result })
    return
  }

  if (method === 'POST' && path === '/api/permissions/apps/revoke') {
    const { identity } = await readJsonBody(req)
    const map = await loadAppPermissions()
    if (identity && map[identity]) {
      delete map[identity]
      await saveAppPermissions(map)
    }
    for (const s of sessions.values()) {
      s.sessionAllowedApps.delete(identity)
      s.sessionDeniedApps.delete(identity)
    }
    broadcast('permissions:changed', {})
    sendJson(res, 200, { ok: true, ...(await fetchPermissionSnapshot()) })
    return
  }

  if (method === 'PATCH' && path === '/api/settings') {
    const body = await readJsonBody(req)
    const allowed = {}
    for (const k of [
      'api_key', 'base_url', 'model', 'enabled',
      'allowSystemInput', 'showPreview', 'showAnimations', 'autoApproveApps', 'firstUseDismissed',
    ]) {
      if (body[k] !== undefined) allowed[k] = body[k]
    }
    const next = await saveConfig(allowed)
    await animator.setReducedMotion(!next.showAnimations)
    const models = (allowed.api_key || allowed.base_url) ? await getModels(next, { force: true }) : cachedModels
    const sanitized = sanitizeConfigForClient(next)
    broadcast('settings:updated', { settings: sanitized, models })
    sendJson(res, 200, { settings: sanitized, models })
    return
  }

  if (method === 'GET' && path === '/api/sessions') {
    const list = [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    sendJson(res, 200, { sessions: list.map(serializeSessionSummary) })
    return
  }

  if (method === 'POST' && path === '/api/sessions') {
    const body = await readJsonBody(req)
    const session = createSession(body.title || '新会话')
    const full = serializeSessionFull(session)
    broadcast('session:created', serializeSessionSummary(session))
    sendJson(res, 200, { session: full })
    return
  }

  const sessionMatch = path.match(/^\/api\/sessions\/([^/]+)$/)
  if (sessionMatch) {
    const session = sessions.get(sessionMatch[1])
    if (!session) { sendJson(res, 404, { error: 'Session not found' }); return }
    if (method === 'GET') {
      sendJson(res, 200, { session: serializeSessionFull(session) })
      return
    }
    if (method === 'DELETE') {
      session.abortController?.abort()
      session.nativeClient.close()
      void animator.clear(session.id)
      sessions.delete(session.id)
      broadcast('session:deleted', { sessionId: session.id })
      sendJson(res, 200, { ok: true })
      return
    }
  }

  const msgMatch = path.match(/^\/api\/sessions\/([^/]+)\/message$/)
  if (method === 'POST' && msgMatch) {
    const session = sessions.get(msgMatch[1])
    if (!session) { sendJson(res, 404, { error: 'Session not found' }); return }
    if (session.running) { sendJson(res, 409, { error: 'Session is already running' }); return }
    const { text } = await readJsonBody(req)
    if (!text || !String(text).trim()) { sendJson(res, 400, { error: 'Empty message' }); return }

    const settings = await loadConfig()
    const models = await getModels(settings)
    const supportsImage = resolveSupportsImage(settings.model, models)
    session.running = true
    session.abortController = new AbortController()
    broadcast('session:state', { sessionId: session.id, running: true })

    // Run turn asynchronously so POST returns immediately while SSE streams live progress!
    void (async () => {
      try {
        await runAgentTurn({
          session,
          userText: String(text).trim(),
          settings,
          supportsImage,
          animator,
          signal: session.abortController.signal,
          emit: broadcast,
        })
      } catch (err) {
        if (!session.abortController?.signal.aborted) {
          const errMsg = {
            id: randomUUID(),
            role: 'system_error',
            content: err?.message || String(err),
            createdAt: Date.now(),
          }
          session.messages.push(errMsg)
          broadcast('message:add', { sessionId: session.id, message: errMsg })
        }
      } finally {
        session.running = false
        session.abortController = null
        broadcast('session:state', { sessionId: session.id, running: false })
      }
    })()

    sendJson(res, 202, { ok: true })
    return
  }

  const stopMatch = path.match(/^\/api\/sessions\/([^/]+)\/stop$/)
  if (method === 'POST' && stopMatch) {
    const session = sessions.get(stopMatch[1])
    if (!session) { sendJson(res, 404, { error: 'Session not found' }); return }
    session.abortController?.abort()
    void session.nativeClient.releaseHeldInputs()
    void animator.clear(session.id)
    sendJson(res, 200, { ok: true })
    return
  }

  const approvalMatch = path.match(/^\/api\/approvals\/([^/]+)$/)
  if (method === 'POST' && approvalMatch) {
    const record = pendingApprovals.get(approvalMatch[1])
    if (!record) { sendJson(res, 404, { error: 'Approval not found or already resolved' }); return }
    const { decision } = await readJsonBody(req)
    if (!['allow_once', 'allow_always', 'deny_once', 'deny_always'].includes(decision)) {
      sendJson(res, 400, { error: 'Invalid decision' })
      return
    }
    pendingApprovals.delete(record.id)
    broadcast('approval:resolved', { id: record.id, sessionId: record.sessionId, decision })
    record.resolve(decision)
    sendJson(res, 200, { ok: true })
    return
  }

  if (method === 'POST' && path === '/api/preview/capture') {
    const { sessionId, identity } = await readJsonBody(req)
    const session = sessions.get(sessionId)
    if (!session) { sendJson(res, 404, { error: 'Session not found' }); return }
    const appEntry = identity ? session.activeApps.get(identity) : [...session.activeApps.values()][0]
    if (!appEntry?.appHandle) { sendJson(res, 404, { error: 'No active app to preview' }); return }
    try {
      let winId = appEntry.lastWindowId
      if (!winId) {
        const wins = await session.nativeClient.request('listWindows', { appHandle: appEntry.appHandle }, { timeoutMs: 5_000 })
        winId = wins?.[0]?.windowId
      }
      if (!winId) { sendJson(res, 404, { error: 'No visible window found' }); return }
      const shot = await session.nativeClient.request('screenshot', { appHandle: appEntry.appHandle, windowId: winId }, { timeoutMs: 8_000 })
      const preview = {
        url: `data:image/png;base64,${shot.data}`,
        width: shot.pixelWidth,
        height: shot.pixelHeight,
        windowId: String(shot.windowId ?? winId),
        appName: appEntry.name,
        capturedAt: Date.now(),
      }
      session.latestPreview = preview
      sendJson(res, 200, { preview })
    } catch (err) {
      sendJson(res, 500, { error: err?.message || String(err) })
    }
    return
  }

  sendJson(res, 404, { error: 'Not found' })
}

async function handleStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname)

  if (pathname.startsWith('/api/screenshots/')) {
    const file = pathname.slice('/api/screenshots/'.length)
    if (!/^[a-f0-9-]+\.png$/i.test(file)) {
      res.writeHead(400)
      res.end('Bad filename')
      return
    }
    const full = resolve(SCREENSHOT_DIR, file)
    if (!existsSync(full)) {
      res.writeHead(404)
      res.end('Not found')
      return
    }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' })
    createReadStream(full).pipe(res)
    return
  }

  if (pathname === '/' || pathname === '') pathname = '/index.html'
  const full = resolve(UI_DIR, '.' + pathname)
  if (!full.startsWith(UI_DIR) || !existsSync(full)) {
    const fallback = join(UI_DIR, 'index.html')
    if (existsSync(fallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(await readFile(fallback))
      return
    }
    res.writeHead(404)
    res.end('Not found')
    return
  }

  const ext = extname(full)
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  })
  res.end(await readFile(full))
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)
    if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/screenshots/')) {
      await handleApi(req, res, url)
    } else {
      await handleStatic(req, res, url)
    }
  } catch (err) {
    console.error('[host] error:', err)
    if (!res.headersSent) {
      sendJson(res, 500, { error: err?.message || String(err) })
    }
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[skydive-dsh-host] listening on http://${HOST}:${PORT}`)
})

async function shutdown() {
  for (const s of sessions.values()) {
    s.abortController?.abort()
    s.nativeClient.close()
  }
  uiNative.close()
  await animator.dispose()
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
