import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_NATIVE_CONFIG, SCREENSHOT_DIR, VISION_OCR_EXECUTABLE } from './config.mjs'
import { NativeError } from './native-helper.mjs'

const MAC_KEY_SYMBOLS = {
  command: '⌘', cmd: '⌘', meta: '⌘',
  control: '⌃', ctrl: '⌃',
  option: '⌥', alt: '⌥',
  shift: '⇧', fn: 'fn',
  return: '↩', enter: '↩', tab: '⇥', escape: '⎋', esc: '⎋',
  backspace: '⌫', delete: '⌦', space: '␣',
  up: '↑', arrowup: '↑', down: '↓', arrowdown: '↓',
  left: '←', arrowleft: '←', right: '→', arrowright: '→',
}

function formatMacKey(name) {
  const lower = String(name || '').toLowerCase()
  return MAC_KEY_SYMBOLS[lower] ?? String(name)
}

function formatKeyChord(modifiers = [], key = '') {
  const mods = modifiers.map(formatMacKey).join('')
  return `${mods}${formatMacKey(key)}`
}

const ACTION_TITLES_ZH = {
  getCapabilities: '检查电脑访问状态',
  listApps: '列出应用',
  findApps: '搜索应用',
  findAllApps: '列出所有应用',
  getApp: '选择应用',
  launchApp: '启动应用',
  activate: '激活应用',
  show: '显示窗口',
  listWindows: '列出窗口',
  getState: '读取窗口内容',
  getAppState: '读取应用内容',
  getStateChanges: '读取窗口变化',
  getAppStateChanges: '读取应用变化',
  listActions: '列出元素操作',
  getActionSchema: '查看操作参数',
  performAction: '执行操作',
  invoke: '执行操作',
  mouseMove: '移动指针',
  click: '点击',
  doubleClick: '双击',
  rightClick: '右键点击',
  middleClick: '中键点击',
  clickAndHold: '点击并按住',
  mouseDown: '按下鼠标按键',
  mouseUp: '松开鼠标按键',
  rightMouseDown: '按下鼠标右键',
  rightMouseUp: '松开鼠标右键',
  middleMouseDown: '按下鼠标中键',
  middleMouseUp: '松开鼠标中键',
  setValue: '设置值',
  selectText: '选中文本',
  placeCursorBefore: '将光标移到文本前',
  placeCursorAfter: '将光标移到文本后',
  typeText: '输入文本',
  paste: '粘贴文本',
  pressKey: '按键',
  keyDown: '按住按键',
  keyUp: '松开按键',
  scroll: '滚动',
  drag: '拖动',
  rightDrag: '右键拖动',
  middleDrag: '中键拖动',
  screenshot: '截图',
}

const ICON_GROUP = {
  click: 'cursor', doubleClick: 'cursor', rightClick: 'cursor', middleClick: 'cursor',
  clickAndHold: 'cursor', mouseMove: 'cursor', mouseDown: 'cursor', mouseUp: 'cursor',
  rightMouseDown: 'cursor', rightMouseUp: 'cursor', middleMouseDown: 'cursor', middleMouseUp: 'cursor',
  drag: 'cursor', rightDrag: 'cursor', middleDrag: 'cursor', scroll: 'cursor',
  performAction: 'cursor', invoke: 'cursor', selectText: 'cursor', placeCursorBefore: 'cursor', placeCursorAfter: 'cursor',
  typeText: 'keyboard', paste: 'keyboard', pressKey: 'keyboard', keyDown: 'keyboard', keyUp: 'keyboard', setValue: 'keyboard',
  screenshot: 'screenshot',
}

export function describeAction(method, params = {}) {
  let kind = method
  let detail = ''
  if (method === 'findApps' && (params.query === null || params.query === '')) {
    kind = 'findAllApps'
  } else if (method === 'getState') {
    const hasWin = Boolean(params.windowId)
    if (params.showDiff) kind = hasWin ? 'getStateChanges' : 'getAppStateChanges'
    else kind = hasWin ? 'getState' : 'getAppState'
  } else if (method === 'click') {
    const btn = params.mouseButton || 'left'
    const cnt = params.clickCount || 1
    if (params.holdMs) kind = 'clickAndHold'
    else if (btn === 'right') kind = 'rightClick'
    else if (btn === 'middle') kind = 'middleClick'
    else if (cnt === 2) kind = 'doubleClick'
    else kind = 'click'
    if (params.elementId) detail = `元素 #${params.elementId}`
    else if (typeof params.x === 'number') detail = params.relative ? `(${params.x}, ${params.y})‰` : `(${Math.round(params.x)}, ${Math.round(params.y)})`
  } else if (method === 'toggleMouse') {
    const btn = params.mouseButton || 'left'
    const down = params.direction === 'down'
    if (btn === 'right') kind = down ? 'rightMouseDown' : 'rightMouseUp'
    else if (btn === 'middle') kind = down ? 'middleMouseDown' : 'middleMouseUp'
    else kind = down ? 'mouseDown' : 'mouseUp'
  } else if (method === 'drag') {
    if (params.mouseButton === 'right') kind = 'rightDrag'
    else if (params.mouseButton === 'middle') kind = 'middleDrag'
    if (typeof params.fromX === 'number') detail = `(${Math.round(params.fromX)}, ${Math.round(params.fromY)}) → (${Math.round(params.toX)}, ${Math.round(params.toY)})`
  } else if (method === 'sendKeyEvent') {
    kind = params.direction === 'down' ? 'keyDown' : 'keyUp'
    detail = formatMacKey(params.key)
  } else if (method === 'pressKey') {
    detail = formatKeyChord(params.modifiers, params.key)
  } else if (method === 'selectText') {
    if (params.selectionType === 'cursor_before') kind = 'placeCursorBefore'
    else if (params.selectionType === 'cursor_after') kind = 'placeCursorAfter'
    detail = `“${String(params.text || '').slice(0, 40)}”`
  } else if (method === 'typeText' || method === 'paste') {
    const text = String(params.text || '')
    detail = `“${text.length > 48 ? text.slice(0, 48) + '…' : text}”`
  } else if (method === 'getApp') {
    detail = String(params.selector || '')
  } else if (method === 'findApps' && params.query) {
    detail = `“${params.query}”`
  } else if (method === 'invoke') {
    detail = params.elementId ? `元素 #${params.elementId}` : ''
  } else if (method === 'performAction') {
    detail = `${params.action || ''}${params.elementId ? ` (#${params.elementId})` : ''}`
  } else if (method === 'setValue') {
    detail = `“${String(params.value ?? '').slice(0, 40)}”`
  } else if (method === 'scroll') {
    const parts = []
    if (params.deltaLinesY) parts.push(`${params.deltaLinesY > 0 ? '向上' : '向下'} ${Math.abs(params.deltaLinesY)} 行`)
    if (params.deltaLinesX) parts.push(`${params.deltaLinesX > 0 ? '向左' : '向右'} ${Math.abs(params.deltaLinesX)} 行`)
    detail = parts.join('，')
  }

  let title = ACTION_TITLES_ZH[kind] ?? ACTION_TITLES_ZH[method] ?? '电脑操作'
  if (Array.isArray(params.modifiers) && params.modifiers.length > 0 && method !== 'pressKey') {
    title = `${params.modifiers.map(formatMacKey).join('')}+${title}`
  }

  return {
    kind,
    icon: ICON_GROUP[kind] ?? 'window',
    title,
    detail,
  }
}

/**
 * Exact port of DSH CuaCoordinates (packages/computer-use/cua/src/coordinates.ts).
 */
export class CuaCoordinates {
  constructor() {
    this.applications = new Map()
  }

  observe(appHandle, windows, windowId) {
    const previous = this.applications.get(appHandle)
    const current = new Map(windowId === undefined ? [] : previous)
    if (windowId !== undefined && !windows.some((w) => w.windowId === windowId)) {
      current.delete(windowId)
    }
    for (const w of windows) {
      const { width, height } = w.bounds
      const old = previous?.get(w.windowId)
      current.set(w.windowId, old && old.width === width && old.height === height ? old : { width, height })
    }
    this.applications.set(appHandle, current)
  }

  screenshot(appHandle, windowId, bounds, image) {
    let frames = this.applications.get(appHandle)
    if (!frames) {
      frames = new Map()
      this.applications.set(appHandle, frames)
    }
    frames.set(windowId, {
      width: bounds.width,
      height: bounds.height,
      image: { width: image.width, height: image.height },
    })
  }

  convertParams(params) {
    const native = { ...params }
    if (!('x' in params) && !('fromX' in params)) return native
    const frame = this.applications.get(params.appHandle)?.get(params.windowId)
    if (!frame || frame.width <= 0 || frame.height <= 0) {
      throw new NativeError('STALE_SNAPSHOT', 'Read fresh window state before coordinate input')
    }
    const relative = params.relative === true
    if (!relative && !frame.image) {
      throw new NativeError('SCREENSHOT_REQUIRED', 'Take a fresh screenshot before using absolute pixel coordinates')
    }
    const convert = (value, axis) => {
      const pixels = frame.image?.[axis] ?? frame[axis]
      if (relative) {
        if (!Number.isInteger(value) || value < 0 || value > 999) {
          throw new NativeError('INVALID_ARGUMENT', 'Relative coordinate must be an integer from 0 to 999')
        }
        return Math.min((value / 1000) * frame[axis], Math.max(0, frame[axis] - 1))
      }
      if (value < 0 || value >= pixels) {
        throw new NativeError('INVALID_ARGUMENT', `Coordinate ${value} is outside latest screenshot (${pixels}px)`)
      }
      return (value * frame[axis]) / pixels
    }
    delete native.relative
    if ('x' in params) {
      native.x = convert(params.x, 'width')
      native.y = convert(params.y, 'height')
    } else {
      native.fromX = convert(params.fromX, 'width')
      native.fromY = convert(params.fromY, 'height')
      native.toX = convert(params.toX, 'width')
      native.toY = convert(params.toY, 'height')
    }
    return native
  }
}

export async function runVisionOcr(pngPath) {
  if (!existsSync(VISION_OCR_EXECUTABLE)) return null
  return new Promise((resolve) => {
    const child = spawn(VISION_OCR_EXECUTABLE, [pngPath], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (c) => { out += c })
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch {}
      resolve(null)
    }, 8_000)
    child.on('error', () => { clearTimeout(timer); resolve(null) })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code !== 0) { resolve(null); return }
      try { resolve(JSON.parse(out)) } catch { resolve(null) }
    })
  })
}

const CAPABILITIES_STATIC = {
  platform: 'macos',
  appLevelAccessibility: true,
  keyboard: ['app'],
  browser: false,
  coordinateSpace: 'screenshot-pixels',
  methods: [
    'activate', 'click', 'drag', 'findApps', 'getActionSchema', 'getApp', 'getCapabilities', 'getState',
    'invoke', 'launchApp', 'listActions', 'listApps', 'listWindows', 'mouseMove', 'paste', 'performAction',
    'pressKey', 'screenshot', 'scroll', 'selectText', 'sendKeyEvent', 'setValue', 'show', 'toggleMouse', 'typeText',
  ],
}

const POINTER_METHODS = new Set(['click', 'drag', 'scroll', 'mouseMove', 'toggleMouse', 'invoke', 'performAction', 'setValue', 'selectText'])
const SYSTEM_INPUT_METHODS = new Set(['mouseMove', 'toggleMouse', 'click', 'drag', 'pressKey', 'sendKeyEvent'])

/**
 * Create the full DSH `cua` object API for a session.
 */
export function createCuaSessionApi({
  sessionId,
  client,
  animator,
  getSettings,
  getSignal,
  ensureAppApproved,
  ensureSystemInputApproved,
  onActionStart,
  onActionEnd,
  onAppActivity,
  onScreenshot,
}) {
  const coordinates = new CuaCoordinates()
  const observed = new Map() // appHandle -> { snapshotId, windowId }
  const appMeta = new Map()  // appHandle -> { name, identity, bundleId, lastWindowId }
  const nativeCfg = DEFAULT_NATIVE_CONFIG

  async function dispatch(method, rawParams = {}) {
    const signal = getSignal()
    const settings = await getSettings()
    const actionId = randomUUID()
    const info = describeAction(method, rawParams)

    // System input permission gate
    if (rawParams.useSystemInput === true) {
      if (!settings.allowSystemInput) {
        throw new NativeError('SYSTEM_INPUT_DISABLED', 'System mouse/keyboard input is disabled in Computer Use settings')
      }
      if (SYSTEM_INPUT_METHODS.has(method)) {
        const ok = await ensureSystemInputApproved(method, rawParams)
        if (!ok) throw new NativeError('SYSTEM_INPUT_DENIED', 'User declined system mouse/keyboard input for this session')
      }
    }

    onActionStart?.({
      id: actionId,
      method,
      ...info,
      args: rawParams,
      startedAt: Date.now(),
    })

    const targetApp = rawParams.appHandle ? appMeta.get(rawParams.appHandle) : null
    if (targetApp) {
      onAppActivity?.(targetApp, 'active', rawParams.windowId || targetApp.lastWindowId)
    }

    let nativeParams = { ...rawParams }
    try {
      // Fill DSH NativeResourceParameters
      if (method === 'getState') {
        nativeParams.maxElements = nativeParams.maxElements ?? nativeCfg.maxElements
        nativeParams.maxDepth = nativeParams.maxDepth ?? nativeCfg.maxDepth
      } else if (method === 'drag') {
        nativeParams.durationMs = nativeParams.durationMs ?? nativeCfg.dragDurationMs
        nativeParams.steps = nativeParams.steps ?? nativeCfg.dragSteps
      } else if (method === 'paste') {
        nativeParams.maxClipboardBytes = nativeCfg.maxClipboardBytes
        nativeParams.pasteReadTimeoutMs = nativeCfg.pasteReadTimeoutMs
        nativeParams.maxElements = nativeCfg.maxElements
        nativeParams.maxDepth = nativeCfg.maxDepth
      } else if (method === 'findApps') {
        nativeParams.maxAppMatches = nativeCfg.maxAppMatches
      }

      // Coordinate conversion (relative 0..999 or screenshot pixels -> macOS window points)
      if ('x' in nativeParams || 'fromX' in nativeParams) {
        nativeParams = coordinates.convertParams(nativeParams)
      }

      // Remove undefined values
      for (const k of Object.keys(nativeParams)) {
        if (nativeParams[k] === undefined) delete nativeParams[k]
      }

      const windowId = nativeParams.windowId ? String(nativeParams.windowId) : undefined
      const wantPrepare = Boolean(animator?.available && windowId && POINTER_METHODS.has(method))

      const result = await client.request(method, nativeParams, {
        signal,
        observePrepare: wantPrepare
          ? async (prep) => {
              if (prep.pointer && windowId) {
                await animator.point(sessionId, windowId, prep.pointer).catch(() => {})
              }
            }
          : undefined,
      })

      // Post-processing per DSH semantics
      let finalResult = result
      let screenshotMeta = null

      if (method === 'getCapabilities') {
        finalResult = {
          ...CAPABILITIES_STATIC,
          systemInput: Boolean(settings.allowSystemInput),
          permissions: result.permissions ?? { accessibility: false, screenRecording: false },
          sessionLocked: result.sessionLocked ?? null,
        }
      } else if (method === 'listWindows' && Array.isArray(result)) {
        coordinates.observe(nativeParams.appHandle, result)
        if (targetApp && result[0]?.windowId) {
          targetApp.lastWindowId = result[0].windowId
        }
      } else if (method === 'getState' && result && typeof result === 'object') {
        if (Array.isArray(result.windows)) {
          coordinates.observe(nativeParams.appHandle, result.windows, nativeParams.windowId)
        }
        if (targetApp && (nativeParams.windowId || result.focusedWindowId)) {
          targetApp.lastWindowId = nativeParams.windowId || result.focusedWindowId
        }
      } else if (method === 'screenshot' && result && typeof result === 'object' && typeof result.data === 'string') {
        await mkdir(SCREENSHOT_DIR, { recursive: true })
        const attachmentId = randomUUID()
        const filePath = join(SCREENSHOT_DIR, `${attachmentId}.png`)
        const buf = Buffer.from(result.data, 'base64')
        await writeFile(filePath, buf)
        coordinates.screenshot(
          nativeParams.appHandle,
          String(result.windowId ?? nativeParams.windowId),
          result.bounds,
          { width: result.pixelWidth, height: result.pixelHeight },
        )
        screenshotMeta = {
          __isCuaImage: true,
          attachmentId,
          path: filePath,
          url: `/api/screenshots/${attachmentId}.png`,
          width: result.pixelWidth,
          height: result.pixelHeight,
          bytes: buf.length,
          windowId: String(result.windowId ?? nativeParams.windowId),
          bounds: result.bounds,
          appName: targetApp?.name || '',
        }
        finalResult = screenshotMeta
        onScreenshot?.(screenshotMeta)
      }

      // Settle Metal border animation on the operated window!
      const settledWindowId = windowId || (method === 'show' || method === 'activate' ? result?.windowId : undefined)
      if (animator?.available && settledWindowId) {
        void animator.settle(sessionId, settledWindowId).catch(() => {})
      }

      if (targetApp) {
        onAppActivity?.(targetApp, 'idle', settledWindowId || targetApp.lastWindowId)
      }

      onActionEnd?.({
        id: actionId,
        method,
        ...info,
        status: 'ok',
        resultSummary: formatResultSummary(method, finalResult),
        screenshot: screenshotMeta,
        finishedAt: Date.now(),
      })

      return finalResult
    } catch (err) {
      if (targetApp) {
        onAppActivity?.(targetApp, 'idle', rawParams.windowId || targetApp.lastWindowId)
      }
      const isCancelled = err?.code === 'NATIVE_CANCELLED' || signal?.aborted
      onActionEnd?.({
        id: actionId,
        method,
        ...info,
        status: isCancelled ? 'stopped' : 'error',
        error: err?.message || String(err),
        finishedAt: Date.now(),
      })
      throw err
    }
  }

  function currentSnapshot(appHandle) {
    const cur = observed.get(appHandle)
    if (!cur) throw new Error('Read getAccessibilityTree before using element IDs on this app/window')
    return cur.snapshotId
  }

  function coordinateSnapshot(appHandle, windowId) {
    const cur = observed.get(appHandle)
    return cur && (cur.windowId === undefined || cur.windowId === windowId) ? { snapshotId: cur.snapshotId } : {}
  }

  function createSurface(target, capabilities, paramsFor, requireKeyboard) {
    const scoped = (method, params = {}) => dispatch(method, paramsFor(params))
    const elementParams = () => ({ snapshotId: currentSnapshot(target.appHandle) })
    const checkSysInput = (method, useSystemInput) => {
      if (useSystemInput !== undefined && !capabilities.systemInput) {
        throw new NativeError('SYSTEM_INPUT_DISABLED', `${method}: useSystemInput is disabled in Computer Use settings`)
      }
      return useSystemInput === undefined ? {} : { useSystemInput }
    }

    return {
      scoped,
      elementParams,
      checkSysInput,
      surface: {
        async show() { return scoped('show', {}) },
        async getAccessibilityTree(options = {}) {
          observed.delete(target.appHandle)
          const state = await scoped('getState', {
            maxElements: options.maxElements,
            maxDepth: options.maxDepth,
            includeMenus: options.includeMenus,
            details: options.details,
            showDiff: options.showDiff,
          })
          observed.set(target.appHandle, { snapshotId: state.snapshotId, windowId: target.windowId })
          return state.tree
        },
        async listActions(elementId) {
          return scoped('listActions', { ...elementParams(), elementId: String(elementId) })
        },
        async getActionSchema(action) {
          return dispatch('getActionSchema', { action })
        },
        async performAction(elementId, action, argument) {
          return scoped('performAction', {
            ...elementParams(),
            elementId: String(elementId),
            action,
            ...(argument === undefined ? {} : { argument }),
          })
        },
        async invoke(elementId) {
          return scoped('invoke', { ...elementParams(), elementId: String(elementId) })
        },
        async setValue(elementId, value) {
          return scoped('setValue', { ...elementParams(), elementId: String(elementId), value })
        },
        async selectText(elementId, text, options = {}) {
          return scoped('selectText', {
            ...elementParams(),
            elementId: String(elementId),
            text,
            prefix: options.prefix,
            suffix: options.suffix,
            selectionType: options.selectionType,
          })
        },
        async typeText(text) {
          requireKeyboard()
          return scoped('typeText', { text: String(text) })
        },
        async paste(text, options = {}) {
          requireKeyboard()
          return scoped('paste', { text: String(text), format: options.format })
        },
        async pressKey(key, modifiers = [], options = {}) {
          requireKeyboard()
          return scoped('pressKey', {
            key: String(key),
            modifiers: [...modifiers],
            ...checkSysInput('pressKey', options.useSystemInput),
          })
        },
        async sendKeyEvent(key, direction, options = {}) {
          requireKeyboard()
          return scoped('sendKeyEvent', {
            key: String(key),
            direction,
            ...checkSysInput('sendKeyEvent', options.useSystemInput),
          })
        },
      },
    }
  }

  function createWindow(appHandle, windowId, capabilities) {
    const winId = String(windowId)
    const base = createSurface(
      { appHandle, windowId: winId },
      capabilities,
      (p) => ({ ...p, appHandle, windowId: winId }),
      () => {
        throw new Error('Window-scoped keyboard input is not supported on macOS; call app.typeText / app.paste / app.pressKey instead.')
      },
    )

    return {
      ...base.surface,
      windowId: winId,
      async getScreenshot() {
        return base.scoped('screenshot', {})
      },
      async mouseMove(targetPoint, options = {}) {
        const sys = base.checkSysInput('mouseMove', options.useSystemInput)
        const rel = options.relative === undefined ? {} : { relative: options.relative }
        if (typeof targetPoint === 'string') {
          return base.scoped('mouseMove', { ...base.elementParams(), elementId: targetPoint, ...rel, ...sys })
        }
        const [x, y] = targetPoint
        return base.scoped('mouseMove', { ...coordinateSnapshot(appHandle, winId), x, y, ...rel, ...sys })
      },
      async toggleMouse(mouseButton, direction, options = {}) {
        return base.scoped('toggleMouse', {
          mouseButton,
          direction,
          ...base.checkSysInput('toggleMouse', options.useSystemInput),
        })
      },
      async click(targetPoint, options = {}) {
        const mouseButton = options.mouseButton ?? 'left'
        const clickCount = options.clickCount ?? 1
        if (mouseButton !== 'left' && clickCount !== 1) throw new Error('Only left double-click is supported')
        const extra = {
          ...(options.modifiers ? { modifiers: [...options.modifiers] } : {}),
          ...(options.holdMs !== undefined ? { holdMs: options.holdMs } : {}),
          ...(options.relative !== undefined ? { relative: options.relative } : {}),
          ...base.checkSysInput('click', options.useSystemInput),
        }
        if (typeof targetPoint === 'string') {
          return base.scoped('click', {
            ...base.elementParams(),
            elementId: targetPoint,
            ...(mouseButton === 'left' ? {} : { mouseButton }),
            ...(clickCount === 1 ? {} : { clickCount }),
            ...extra,
          })
        }
        const [x, y] = targetPoint
        return base.scoped('click', {
          ...coordinateSnapshot(appHandle, winId),
          x,
          y,
          mouseButton,
          clickCount,
          ...extra,
        })
      },
      async scroll(options) {
        if (!options || (options.deltaLinesX === 0 && options.deltaLinesY === 0)) {
          throw new Error('At least one scroll delta must be nonzero')
        }
        return base.scoped('scroll', {
          ...coordinateSnapshot(appHandle, winId),
          x: options.x,
          y: options.y,
          deltaLinesX: options.deltaLinesX,
          deltaLinesY: options.deltaLinesY,
          ...(options.relative !== undefined ? { relative: options.relative } : {}),
        })
      },
      async drag(from, to, options = {}) {
        return base.scoped('drag', {
          ...coordinateSnapshot(appHandle, winId),
          fromX: from[0],
          fromY: from[1],
          toX: to[0],
          toY: to[1],
          ...(options.relative !== undefined ? { relative: options.relative } : {}),
          ...(options.mouseButton ? { mouseButton: options.mouseButton } : {}),
          ...(options.modifiers ? { modifiers: [...options.modifiers] } : {}),
          ...base.checkSysInput('drag', options.useSystemInput),
        })
      },
    }
  }

  function createApp(appHandle, capabilities) {
    const base = createSurface(
      { appHandle },
      capabilities,
      (p) => ({ ...p, appHandle }),
      () => {},
    )
    return {
      ...base.surface,
      appHandle,
      async launch() { return base.scoped('launchApp', {}) },
      async activate() { return base.scoped('activate', {}) },
      async getWindows() { return base.scoped('listWindows', {}) },
      async getWindow(windowId) {
        if (!windowId || typeof windowId !== 'string') throw new Error('windowId must be a non-empty string')
        return createWindow(appHandle, windowId, capabilities)
      },
    }
  }

  const api = {
    async getCapabilities() {
      return dispatch('getCapabilities', {})
    },
    async listApps() {
      const rows = await dispatch('listApps', {})
      return rows.map(({ id, name, bundleId, ...state }) => {
        const selector = id ?? (bundleId || (state.isRunning && state.pid !== undefined ? String(state.pid) : name))
        return { id: selector, displayName: name, ...state }
      })
    },
    async findApps(query = null) {
      return dispatch('findApps', { query })
    },
    async getState() {
      return { apps: await api.listApps(), browsers: [] }
    },
    async getApp(selector) {
      if (!selector || typeof selector !== 'string') throw new Error('selector must be a non-empty string')
      // Resolve app metadata first to show real name + icon in DSH ApplicationApproval card!
      const resolved = await resolveAppCandidate(client, selector, getSignal())
      const approved = await ensureAppApproved(resolved)
      if (!approved) {
        throw new NativeError('APP_ACCESS_DENIED', `User denied access to ${resolved.name}`)
      }
      const caps = await dispatch('getCapabilities', {})
      const appRes = await dispatch('getApp', { selector })
      const meta = {
        appHandle: appRes.appHandle,
        name: appRes.name || resolved.name,
        identity: resolved.identity || appRes.bundleId || appRes.name || selector,
        bundleId: appRes.bundleId || resolved.bundleId || null,
        iconPath: resolved.iconPath || null,
        icon: resolved.icon || null,
        lastWindowId: null,
      }
      appMeta.set(appRes.appHandle, meta)
      onAppActivity?.(meta, 'idle', null)
      return createApp(appRes.appHandle, caps)
    },
  }

  return {
    api,
    markAllFinished() {
      for (const meta of appMeta.values()) {
        onAppActivity?.(meta, 'finished', meta.lastWindowId)
      }
    },
  }
}

async function resolveAppCandidate(client, selector, signal) {
  let match = null
  try {
    const running = await client.request('listApps', {}, { signal })
    const lower = selector.toLowerCase()
    match = running.find((a) =>
      a.id === selector ||
      a.identity === selector ||
      a.bundleId === selector ||
      String(a.pid) === selector ||
      (a.name && a.name.toLowerCase() === lower),
    )
  } catch {}

  if (!match) {
    try {
      const found = await client.request('findApps', { query: selector, maxAppMatches: 20 }, { signal })
      const lower = selector.toLowerCase()
      match = found.find((a) =>
        a.id === selector ||
        a.identity === selector ||
        (a.displayName && a.displayName.toLowerCase() === lower),
      ) || found[0]
    } catch {}
  }

  const name = match?.displayName || match?.name || selector
  const identity = match?.identity || match?.bundleId || match?.id || selector
  const iconPath = typeof match?.identity === 'string' && match.identity.startsWith('/') ? match.identity : null
  let icon = null
  if (iconPath) {
    try {
      const icons = await client.request('applicationIcons', { paths: [iconPath] }, { signal })
      if (icons && typeof icons === 'object') {
        icon = icons[iconPath] || (Array.isArray(icons) ? icons[0] : null)
      }
    } catch {}
  }
  return {
    selector,
    name,
    identity,
    bundleId: match?.bundleId || null,
    iconPath,
    icon,
  }
}

function formatResultSummary(method, result) {
  if (result == null) return ''
  if (method === 'screenshot' && result.__isCuaImage) {
    return `${result.width}×${result.height}px (${Math.round(result.bytes / 1024)} KB)`
  }
  if (method === 'getState' && typeof result.tree === 'string') {
    const lines = result.tree.split('\n').length
    return `${lines} 行元素树${result.truncated ? '（已截断）' : ''}`
  }
  if (method === 'listApps' && Array.isArray(result)) {
    return `${result.length} 个运行中应用`
  }
  if (method === 'listWindows' && Array.isArray(result)) {
    return `${result.length} 个窗口`
  }
  if (method === 'findApps' && Array.isArray(result)) {
    return `找到 ${result.length} 个应用`
  }
  if (typeof result === 'object' && 'dispatched' in result) {
    return result.dispatched ? '已派发' : '未触发'
  }
  const s = typeof result === 'string' ? result : JSON.stringify(result)
  return s.length > 240 ? s.slice(0, 240) + '…' : s
}
