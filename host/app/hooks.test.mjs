import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createHooks } from './hooks.mjs'

const NAME = 'HAMMOCK_JUDGE_MODULE'

test('认：载变量指到的那个文件；没写是 null；指错了说清楚是哪个', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-hooks-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'a.mjs'), 'export const it = 1')
  const on = (value) => createHooks(true, { [NAME]: value })
  assert.equal((await on(join(dir, 'a.mjs')).load(NAME)).it, 1)
  assert.equal(typeof (await on('host/app/hooks.mjs').load(NAME)).createHooks, 'function', '相对路径从仓库算')
  assert.equal(await createHooks(true, {}).load(NAME), null)
  assert.equal(await on('').load(NAME), null)
  await assert.rejects(on('host/nope.mjs').load(NAME), /找不到 host\/nope\.mjs/)
  assert.equal(on('fake').value(NAME), 'fake')
})

test('不认：写了什么都当没写，文件也不去看', async () => {
  const off = createHooks(false, { [NAME]: 'host/nope.mjs' })
  assert.equal(await off.load(NAME), null)
  assert.equal(off.value(NAME), '')
})

test('没登记的变量不能当钩子用', () => {
  assert.throws(() => createHooks(true, {}).value('HAMMOCK_VOICE_DEBUG'), /没有登记的钩子/)
})
