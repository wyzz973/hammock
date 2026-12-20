import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(__dirname, '..')
export const HELPER_APP_PATH = resolve(REPO_ROOT, 'dsh-native/bin/Skydive.app')
export const HELPER_EXECUTABLE = resolve(HELPER_APP_PATH, 'Contents/MacOS/dsh-cua-native')
export const ANIMATOR_EXECUTABLE = resolve(REPO_ROOT, 'dsh-native/bin/animator/dsh-cua-animator')
export const VISION_OCR_EXECUTABLE = resolve(REPO_ROOT, 'dsh-native/bin/skydive-vision-ocr')
export const SCREENSHOT_DIR = resolve(REPO_ROOT, 'dsh-native/screenshots')
export const UI_DIR = resolve(REPO_ROOT, 'ui')

export const CONFIG_DIR = join(homedir(), '.config', 'skydive')
export const CONFIG_PATH = join(CONFIG_DIR, 'config.json')
export const APP_PERMISSIONS_PATH = join(CONFIG_DIR, 'app-permissions.json')

export const DEFAULT_NATIVE_CONFIG = {
  helperPath: HELPER_EXECUTABLE,
  cwd: REPO_ROOT,
  timeoutMs: 30_000,
  connectTimeoutMs: 15_000,
  screenshotTimeoutMs: 8_000,
  axTimeoutMs: 3_000,
  maxAppMatches: 20,
  maxClipboardBytes: 32 * 1024 * 1024,
  pasteReadTimeoutMs: 1_000,
  maxRequestBytes: 1024 * 1024,
  maxResponseBytes: 32 * 1024 * 1024,
  dragDurationMs: 400,
  dragSteps: 20,
  maxClickHoldMs: 5_000,
  textEventIntervalMs: 0.25,
  graceMs: 3_000,
  maxElements: 5_000,
  maxDepth: 50,
  recentActivityWindowMs: 30_000,
  permissionPollIntervalMs: 1_000,
  inputGap: {
    show: { quietForMs: 500, maxWaitMs: 2_000, events: 'keyboard' },
    activate: { quietForMs: 1_000, maxWaitMs: 4_000, events: 'keyboard' },
    useSystemInput: { quietForMs: 500, maxWaitMs: 1_000, events: 'all' },
  },
}

export const DEFAULT_SETTINGS = {
  api_key: '',
  base_url: 'https://api.deepseek.com/v1',
  model: 'deepseek-flash',
  enabled: true,
  allowSystemInput: false,
  showPreview: true,
  showAnimations: true,
  autoApproveApps: false,
  firstUseDismissed: false,
}

async function ensureConfigDir() {
  if (!existsSync(CONFIG_DIR)) {
    await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 })
  }
}

export async function loadConfig() {
  let stored = {}
  try {
    const raw = await readFile(CONFIG_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') stored = parsed
  } catch {
    // Missing or unreadable config uses defaults + env fallback.
  }
  const merged = { ...DEFAULT_SETTINGS, ...stored }
  // Clean up legacy field if present
  delete merged.vision
  if (!merged.api_key && process.env.DEEPSEEK_API_KEY) {
    merged.api_key = process.env.DEEPSEEK_API_KEY
  }
  if (process.env.DEEPSEEK_BASE_URL && !stored.base_url) {
    merged.base_url = process.env.DEEPSEEK_BASE_URL
  }
  return merged
}

export async function saveConfig(patch) {
  const current = await loadConfig()
  const next = { ...current, ...patch }
  delete next.vision
  await ensureConfigDir()
  await writeFile(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
  try { await chmod(CONFIG_PATH, 0o600) } catch {}
  return next
}

export function sanitizeConfigForClient(cfg) {
  const key = cfg.api_key || ''
  const masked = key.length > 10 ? `${key.slice(0, 6)}••••${key.slice(-4)}` : key ? '••••' : ''
  return {
    base_url: cfg.base_url,
    model: cfg.model,
    hasApiKey: Boolean(key),
    apiKeyMasked: masked,
    enabled: cfg.enabled !== false,
    allowSystemInput: Boolean(cfg.allowSystemInput),
    showPreview: cfg.showPreview !== false,
    showAnimations: cfg.showAnimations !== false,
    autoApproveApps: Boolean(cfg.autoApproveApps),
    firstUseDismissed: Boolean(cfg.firstUseDismissed),
  }
}

/**
 * Fetch live remote model catalog from ${base_url}/models (exact DSH model discovery).
 */
export async function fetchRemoteModels(cfg) {
  if (!cfg.api_key || !cfg.base_url) return []
  const url = `${cfg.base_url.replace(/\/+$/, '')}/models`
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${cfg.api_key}` },
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return []
    const json = await res.json()
    const rows = Array.isArray(json?.data) ? json.data : []
    return rows.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      inputModalities: Array.isArray(m.input_modalities) ? m.input_modalities : ['text', 'image'],
      supportsImage: Array.isArray(m.input_modalities) ? m.input_modalities.includes('image') : true,
      contextWindow: m.context_window ?? null,
      maxOutputTokens: m.max_output_tokens ?? null,
      badge: m.client_metadata?.['deepseek-harness']?.badge?.text ?? null,
    }))
  } catch {
    return []
  }
}

export async function loadAppPermissions() {
  try {
    const raw = await readFile(APP_PERMISSIONS_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {
    // Default empty map
  }
  return {}
}

export async function saveAppPermissions(map) {
  await ensureConfigDir()
  await writeFile(APP_PERMISSIONS_PATH, JSON.stringify(map, null, 2) + '\n', { mode: 0o600 })
  try { await chmod(APP_PERMISSIONS_PATH, 0o600) } catch {}
  return map
}
