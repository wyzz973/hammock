import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeShellMessage } from './shell-port.mjs'

test('外壳 → 主机：消息按 contract 校验并规整（窗口编号是字符串），多出来的字段不要', () => {
  assert.deepEqual(normalizeShellMessage({ type: 'hello', pid: 9, windowIds: [3, '4', 'x'] }), { type: 'hello', pid: 9, windowIds: ['3', '4'] })
  assert.deepEqual(normalizeShellMessage({ type: 'intent', text: ' 你好 ' }), { type: 'intent', text: '你好', final: true, source: 'text', mode: 'act' })
  assert.deepEqual(normalizeShellMessage({ type: 'intent', text: 'x', final: false, source: 'voice', mode: 'guide' }), { type: 'intent', text: 'x', final: false, source: 'voice', mode: 'guide' })
  assert.deepEqual(normalizeShellMessage({ type: 'confirm_result', id: 'c_1', decision: 'approve' }), { type: 'confirm_result', id: 'c_1', decision: 'approve' })
  assert.deepEqual(normalizeShellMessage({ type: 'stop' }), { type: 'stop', source: 'button' })
  for (const type of ['summon', 'cancel', 'dismiss', 'resume']) assert.deepEqual(normalizeShellMessage({ type }), { type })
  // 打开哪一页由会话自己记着的那一项定，外壳说了不算
  assert.deepEqual(normalizeShellMessage({ type: 'open_settings', permission: 'camera' }), { type: 'open_settings' })
  assert.deepEqual(normalizeShellMessage({ type: 'open', page: 'model', junk: 1 }), { type: 'open', page: 'model' })
  assert.deepEqual(normalizeShellMessage({ type: 'open', junk: 1 }), { type: 'open' }, '菜单里的“设置…”不指定哪一页')
  for (const page of [null, '', 'nowhere', '../etc']) assert.throws(() => normalizeShellMessage({ type: 'open', page }), /设置窗口里没有这一页/)
  assert.deepEqual(normalizeShellMessage({ type: 'quit', junk: 1 }), { type: 'quit' })
  for (const hidden of [true, false]) assert.deepEqual(normalizeShellMessage({ type: 'capsule', hidden, junk: 1 }), { type: 'capsule', hidden })
  for (const hidden of [undefined, null, 1, 'yes']) assert.throws(() => normalizeShellMessage({ type: 'capsule', hidden }), /capsule 需要 hidden/)
  assert.throws(() => normalizeShellMessage({ type: 'nope' }), /未知的外壳消息类型/)
  assert.throws(() => normalizeShellMessage({ type: 'intent', text: '  ' }), /intent 需要 text/)
  assert.throws(() => normalizeShellMessage({ type: 'confirm_result', id: 'c', decision: 'maybe' }), /decision/)
})
