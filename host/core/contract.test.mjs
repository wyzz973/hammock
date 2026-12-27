import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { FROM_SHELL_TYPES, TO_SHELL_TYPES } from '../shell/shell-port.mjs'

test('外壳消息：contract 注释里列出的类型和外壳端口认的类型一致', async () => {
  const src = await readFile(new URL('./contract.mjs', import.meta.url), 'utf8')
  const types = (text) => [...text.matchAll(/\{ type: '(\w+)'/g)].map((m) => m[1])
  // 外壳的消息写在两处：“外壳”一节，以及“语音前台”一节末尾的“外壳消息的增补”。
  // 两处之间是音频进程、屏幕画面源这些别的通道的消息，不能算进来。
  const base = src.slice(src.indexOf('主机和外壳（shell/ 的 hammock-shell）之间的消息'), src.indexOf('// ───────────────────────── 语音前台'))
  const extra = src.slice(src.indexOf('外壳消息的增补'))
  assert.ok(base.length > 0 && extra.length > 0, '找不到外壳消息的两段说明')
  const [toBase, fromBase] = base.split('外壳 → 主机：')
  const [toExtra, fromExtra] = extra.split('外壳 → 主机：')
  assert.deepEqual([...types(toBase), ...types(toExtra)].sort(), [...TO_SHELL_TYPES].sort())
  assert.deepEqual([...types(fromBase), ...types(fromExtra)].sort(), [...FROM_SHELL_TYPES].sort())
})
