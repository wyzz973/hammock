import { HELPER_EXECUTABLE, REPO_ROOT } from './paths.mjs'

/** 和驱动说话用的内部参数。不是用户的设置，不进配置文件。 */
export const DEFAULT_NATIVE_CONFIG = {
  helperPath: HELPER_EXECUTABLE,
  cwd: REPO_ROOT,
  timeoutMs: 30_000,
  connectTimeoutMs: 15_000,
  axTimeoutMs: 3_000,
  maxRequestBytes: 1024 * 1024,
  maxResponseBytes: 32 * 1024 * 1024,
  graceMs: 3_000,
  permissionPollIntervalMs: 1_000,
}
