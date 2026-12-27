import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

test('应用叫什么：启动器带了就用它的，没带用 packaging/product.json 里写的', async (t) => {
  const before = process.env.HAMMOCK_PRODUCT_NAME
  t.after(() => { if (before === undefined) delete process.env.HAMMOCK_PRODUCT_NAME; else process.env.HAMMOCK_PRODUCT_NAME = before })
  process.env.HAMMOCK_PRODUCT_NAME = '别的名字'
  assert.equal((await import('./product.mjs?given')).PRODUCT_NAME, '别的名字')
  const { name } = JSON.parse(await readFile(new URL('../../packaging/product.json', import.meta.url), 'utf8'))
  for (const value of [undefined, '']) {
    if (value === undefined) delete process.env.HAMMOCK_PRODUCT_NAME; else process.env.HAMMOCK_PRODUCT_NAME = value
    assert.equal((await import(`./product.mjs?${value}`)).PRODUCT_NAME, name)
  }
})

test('启动器的包标识：packaging/product.json 里写的那个，加上改名以前的那个应用', async () => {
  const { bundleIds } = JSON.parse(await readFile(new URL('../../packaging/product.json', import.meta.url), 'utf8'))
  assert.deepEqual((await import('./product.mjs')).LAUNCHER_BUNDLE_IDS, [bundleIds.app, 'ai.skydive.app'])
})
