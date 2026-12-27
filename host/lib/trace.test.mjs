import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { withoutWords } from './trace.mjs'

/** 轨迹里不写话（HAMMOCK_TRACE_WORDS=0，给用户用的应用这样开）。 */

test('只留种类、数字和状态：他说的话、应用名、带原文的报错都去掉', () => {
  assert.deepEqual(withoutWords({
    ms: 12, ok: true, code: 'LOOK_CHANGED', verb: 'click', state: 'acting', changed: null, usage: { input: 9000, cached: 8800 },
    text: 'hello', request: '把房租记下来', app: 'Notes', message: 'x', reason: '他改口了', errors: ['读不懂：click'], types: ['state', '写着字的'], deep: { title: '周报', n: 1 },
  }), {
    ms: 12, ok: true, code: 'LOOK_CHANGED', verb: 'click', state: 'acting', changed: null, usage: { input: 9000, cached: 8800 }, types: ['state'], deep: { n: 1 },
  })
})

test('写进文件的也是去掉过的；缺省照记', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-trace-'))
  const url = new URL('./trace.mjs', import.meta.url).href
  const write = (env, id) => execFileSync(process.execPath, ['-e', `import(${JSON.stringify(url)}).then(async ({ createTracer }) => { const t = createTracer(${JSON.stringify(id)}); t.event('voice.text', { role: 'user', text: '记下房租' }); t.span('native.call', { method: 'lookScreen' })({ ok: true }); await t.flush() })`], { env: { ...process.env, HAMMOCK_TRACE: '1', HAMMOCK_TRACE_DIR: dir, ...env } })
  try {
    write({ HAMMOCK_TRACE_WORDS: '0' }, 'quiet')
    write({ HAMMOCK_TRACE_WORDS: '' }, 'full')
    const quiet = await readFile(join(dir, 'quiet.jsonl'), 'utf8')
    assert.ok(!quiet.includes('房租'))
    const [said, call] = quiet.trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual([said.name, said.role, 'text' in said], ['voice.text', 'user', false])
    assert.deepEqual([call.name, call.method, call.ok, typeof call.ms], ['native.call', 'lookScreen', true, 'number'])
    assert.ok((await readFile(join(dir, 'full.jsonl'), 'utf8')).includes('记下房租'))
  } finally { await rm(dir, { recursive: true, force: true }) }
})
