import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasAppAllowlist } from './app-allowlist.mjs'

test('有没有名单：allowedApps 是数组才算有，空数组也算（什么都不许碰）', () => {
  assert.equal(hasAppAllowlist({ allowedApps: [] }), true)
  assert.equal(hasAppAllowlist({ allowedApps: ['A'] }), true)
  assert.equal(hasAppAllowlist({ allowedApps: null }), false)
  assert.equal(hasAppAllowlist({}), false)
  assert.equal(hasAppAllowlist({ allowedApps: 'A' }), false)
  assert.equal(hasAppAllowlist(null), false)
})
