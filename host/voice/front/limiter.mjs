/**
 * 滑动窗口限速：任意 windowMs 毫秒里最多放行 max 次。外壳的 voice_level 用它限到每秒最多 30 条
 * （音频进程约每 33 毫秒报一次音量，时间稍有抖动；按固定间隔丢会丢掉将近一半，按窗口计数只丢超出的那几条）。
 */
export function createRateLimiter({ max = 30, windowMs = 1000, now = Date.now } = {}) {
  const stamps = []
  return {
    /** 这一次放不放行；放行时记一笔。 */
    take() {
      const t = now()
      while (stamps.length && t - stamps[0] >= windowMs) stamps.shift()
      if (stamps.length >= max) return false
      stamps.push(t)
      return true
    },
    reset() { stamps.length = 0 },
  }
}
