import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 假桌面的网页。脚本和样式都在这个目录里；apps/ 里有什么就装什么，次序照文件名，程序坞的次序照各应用自己写的 order。 */
export const DESK_ROOT = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '')

const ARROW = 'M2 2 L2 21.5 L6.6 17.2 L9.8 24.6 L13.2 23.1 L10.1 15.9 L16.4 15.4 Z'
const BEAM = 'M-3 -8 Q0 -8 0 -5.5 Q0 -8 3 -8 M0 -5.5 L0 5.5 M-3 8 Q0 8 0 5.5 Q0 8 3 8'
const HAND = 'M3.4 1.2 c-1.3 0-2 .9-2 2 V12 l-1-1.1 c-.9-1-2.3-1-3-.2 -.7.8-.5 1.8.2 2.8 l3.6 5.2 c1 1.4 2.4 2.2 4.2 2.2 h2.4 c3 0 4.8-2 4.8-4.8 V11 c0-1-.7-1.7-1.6-1.7 -.4 0-.8.1-1 .4 -.2-.8-.8-1.3-1.6-1.3 -.5 0-.9.2-1.2.5 -.2-.7-.8-1.1-1.5-1.1 -.4 0-.7.1-1 .3 V3.2 c0-1.1-.9-2-2-2 z'

export function deskPage() {
  const list = (ext) => readdirSync(join(DESK_ROOT, 'apps')).filter((f) => f.endsWith(ext)).sort()
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>假桌面</title>
<link rel="stylesheet" href="/desk.css">
${list('.css').map((f) => `<link rel="stylesheet" href="/apps/${f}">`).join('\n')}
</head>
<body>
<div id="desktop"></div>
<div id="windows"></div>
<div id="dock" role="toolbar" aria-label="程序坞"></div>
<div id="menubar" role="menubar" aria-label="菜单栏"></div>
<div id="popups"></div>
<div id="notices"></div>
<div id="pointer"><svg width="22" height="30" viewBox="0 0 22 30"><path class="p-arrow" d="${ARROW}" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><path class="p-beam" d="${BEAM}" fill="none" stroke="#111" stroke-width="1.3"/><path class="p-hand" d="${HAND}" fill="#fff" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/></svg></div>
<script src="/icons.js"></script>
<script src="/kernel.js"></script>
<script src="/ax.js"></script>
<script src="/words.js"></script>
${list('.js').map((f) => `<script src="/apps/${f}"></script>`).join('\n')}
<script>Desk.start()</script>
</body>
</html>`
}
