import assert from 'node:assert/strict'
import { test } from 'node:test'
import { permissionGuideParams } from '../native/permissions.mjs'
import { createPermissions } from './permissions.mjs'

test('带他去给权限：那一页收拖动就带一张引导，不收的只打开那一页', async () => {
  const asked = []
  const client = { request: async (method, params) => { asked.push([method, params]) } }
  const guided = async (system) => {
    asked.length = 0
    const { guide } = createPermissions(client, system)
    for (const permission of ['accessibility', 'screenRecording']) await guide(permission)
    return asked.map(([method, params]) => { assert.deepEqual(params, permissionGuideParams(method, params.permission)); return `${method} ${params.permission}` })
  }
  assert.deepEqual(await guided([27, 2]), ['requestPermission accessibility', 'requestPermission screenRecording'])
  assert.deepEqual(await guided([27, 3]), ['openPermissionSettings accessibility', 'requestPermission screenRecording'])
})
