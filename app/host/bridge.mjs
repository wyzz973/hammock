/**
 * 启动器（菜单栏上的那个应用）和主机之间的那根线怎么送。说什么见 host/app/launcher.mjs。
 *
 *   标准输入  ← 启动器：一行一个 JSON。断了（启动器退了或者崩了）主机跟着退出，不留没人管的胶囊和麦克风
 *   标准输出  → 启动器：`@hammock ` 开头的行，别的行都是日志
 */
export const PREFIX = '@hammock '

/**
 * @param {Object} deps
 * @param {NodeJS.ReadableStream} deps.input
 * @param {(line:string)=>void} deps.write
 * @param {(why:string)=>void} deps.quit
 * @returns {import('../../host/app/launcher.mjs').Launcher}
 */
export function createBridge({ input, write, quit }) {
  const launcher = {
    onMessage: null,
    report: (event) => write(`${PREFIX}${JSON.stringify(event)}\n`),
  }

  function take(line) {
    let msg
    // 读不懂的不写原文，也不写 JSON.parse 的报错（它会引一段原文）：里面可能是替他说的话
    try { msg = JSON.parse(line) } catch { return console.warn('[app] 启动器来了一行读不懂的，丢掉了') }
    try { launcher.onMessage?.(msg) } catch (err) { console.warn('[app] 启动器来的话没处理成：', err?.message ?? err) }
  }

  let rest = ''
  input.setEncoding('utf8')
  input.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines) if (line.trim()) take(line)
  })
  input.on('end', () => quit('启动器没了'))
  input.on('error', () => quit('启动器没了'))
  return launcher
}
