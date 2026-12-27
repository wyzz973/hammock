import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PRODUCT_NAME } from '../core/product.mjs'
import * as helper from './native-helper.mjs'
import { askPermissions, missingPermission, permissionGuideParams, permissionNames, permissionPage, permissionSteps, PERMISSIONS, systemVersion } from './permissions.mjs'

test('权限在系统设置里叫什么，跟着系统版本走', () => {
  const names = (major, minor) => Object.values(permissionNames([major, minor]))
  for (const old of [[0, 0], [14, 0], [15, 6], [26, 0], [26, 9]]) assert.deepEqual(names(...old), ['辅助功能', '录屏与系统录音'])
  for (const now of [[27, 0], [27, 1], [27, 2]]) assert.deepEqual(names(...now), ['设备控制和数据访问', '录屏与系统录音'])
  for (const next of [[27, 3], [27, 10], [28, 0]]) assert.deepEqual(names(...next), ['系统与 App 保护覆盖', '录屏与系统录音'])
  assert.deepEqual(Object.keys(PERMISSIONS), ['accessibility', 'screenRecording'])
  assert.deepEqual(PERMISSIONS, permissionNames(systemVersion()))
})

test('系统版本从系统自己的文件里读，读不到当作老系统', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'system-version-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'SystemVersion.plist')
  const read = async (text) => { await writeFile(file, text); return systemVersion(file) }
  assert.deepEqual(await read('<dict>\n\t<key>ProductUserVisibleVersion</key>\n\t<string>1.2</string>\n\t<key>ProductVersion</key>\n\t<string>27.3.1</string>\n</dict>'), [27, 3])
  assert.deepEqual(await read('<key>ProductVersion</key><string>28</string>'), [28, 0])
  assert.deepEqual(await read('nothing'), [0, 0])
  assert.deepEqual(systemVersion(join(dir, 'missing')), [0, 0])
  if (process.platform !== 'darwin') return
  assert.deepEqual(systemVersion(), execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim().split('.').slice(0, 2).map(Number))
})

test('启动器的那张表和这张一样', () => {
  const swift = readFileSync(new URL('../../app/Sources/AppCore/PermissionNames.swift', import.meta.url), 'utf8')
  const changed = 'PermissionNames.swift 换了写法，这条测试认不出来了，要跟着改'
  const control = /case \.control:([\s\S]*?)return/.exec(swift)?.[1], screen = /case \.screenRecording:[^"]*"([^"]+)"/.exec(swift)?.[1]
  assert.ok(control && screen, changed)
  const bounds = [...control.matchAll(/version < \((\d+), (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])])
  const names = [...control.matchAll(/"([^"]+)"/g)].map((m) => m[1])
  assert.equal(names.length, bounds.length + 1, changed)
  // 收不收拖动：录屏一直收，“控制电脑”从某个版本起不收
  const until = /case \.control:[\s\S]*?takesDrops: version < \((\d+), (\d+)\)/.exec(swift)?.slice(1).map(Number)
  assert.ok(until && /case \.screenRecording:[^\n]*takesDrops: true/.test(swift), changed)
  assert.deepEqual([until[1] > 0 ? [until[0], until[1] - 1] : [until[0] - 1, 99], until, [999, 0]].map((v) => permissionPage('accessibility', v).takesDrops), [true, false, false])
  for (const version of [[0, 0], until, [999, 0]]) assert.equal(permissionPage('screenRecording', version).takesDrops, true)
  // 名字从老到新排，每个版本界线上前后各看一眼
  bounds.forEach(([major, minor], i) => {
    const before = minor > 0 ? [major, minor - 1] : [major - 1, 99]
    assert.deepEqual([permissionNames(before).accessibility, permissionNames([major, minor]).accessibility], [names[i], names[i + 1]])
  })
  assert.equal(permissionNames([0, 0]).accessibility, names[0])
  assert.equal(permissionNames([999, 0]).accessibility, names.at(-1))
  for (const version of [[0, 0], [27, 0], [999, 0]]) assert.equal(permissionNames(version).screenRecording, screen)
})

/** answers：新起的进程怎么答；own：干活的那个驱动自己怎么答，一项一次，用完了就和 answers 一样。 */
function driver({ inPlace, answers, own = [] }) {
  const asked = []
  return {
    asked, config: { inPlace },
    request: async (method, params) => { asked.push({ method, ...params }); return params.fresh ? answers : own.shift() ?? answers },
    restart: async () => { asked.push('restart') },
  }
}

test('问权限：驱动不是从包里起的，就问一句 {}，回什么算什么', async () => {
  const native = driver({ inPlace: false, answers: { accessibility: true, screenRecording: false, control: 'some' } })
  assert.deepEqual(await askPermissions(native), { accessibility: 'given', screenRecording: 'missing' })
  assert.deepEqual(native.asked, [{ method: 'permissionStatus' }])
  assert.deepEqual(await askPermissions({ request: async () => null }), { accessibility: undefined, screenRecording: undefined })
})

test('问权限：直接起的带 fresh；新的说给了、干活的自己还说没有，换一个驱动；换了还没有的说清楚', async () => {
  const fresh = { method: 'permissionStatus', fresh: true }, own = { method: 'permissionStatus' }
  const both = { accessibility: true, screenRecording: true, control: 'all' }, old = { ...both, screenRecording: false }
  const cases = [
    [{ answers: both }, { accessibility: 'given', screenRecording: 'given' }, [fresh, own]],
    [{ answers: old }, { accessibility: 'given', screenRecording: 'missing' }, [fresh, own]],
    [{ answers: both, own: [old] }, { accessibility: 'given', screenRecording: 'given' }, [fresh, own, 'restart', own]],
    [{ answers: both, own: [old, old] }, { accessibility: 'given', screenRecording: 'stale' }, [fresh, own, 'restart', own]],
    [{ answers: { ...both, control: 'some' } }, { accessibility: 'partly', screenRecording: 'given' }, [fresh, own]],
    [{ answers: { accessibility: false, screenRecording: false, control: 'none' } }, { accessibility: 'missing', screenRecording: 'missing' }, [fresh, own]],
  ]
  for (const [given, want, asked] of cases) {
    const native = driver({ inPlace: true, ...given })
    assert.deepEqual(await askPermissions(native), want)
    assert.deepEqual(native.asked, asked)
  }
})

test('缺权限的卡上：收拖动的那几页旁边有引导，不多写；27.3 起“控制电脑”那一页要自己点加号，写清怎么点', () => {
  for (const system of [[26, 0], [27, 0], [27, 2]]) assert.equal(permissionSteps('accessibility', system), null)
  for (const system of [[27, 3], [28, 0]]) assert.equal(permissionSteps('accessibility', system), `点按“+”选择 ${PRODUCT_NAME}，再选“绕过系统保护”`)
  assert.equal(permissionSteps('screenRecording', [27, 3]), null)
})

test('带用户去给权限的参数：两种请求各要哪些字段', () => {
  for (const permission of ['accessibility', 'screenRecording']) {
    const name = PERMISSIONS[permission]
    const settingsMessage = `请手动打开系统设置 > 隐私与安全性 > ${name}`
    assert.deepEqual(permissionGuideParams('openPermissionSettings', permission), { permission, settingsMessage })
    const { unavailableMessage, ...rest } = permissionGuideParams('requestPermission', permission)
    assert.deepEqual(rest, {
      permission, settingsMessage, pollIntervalMs: 1000, backLabel: '返回', finderLabel: '在访达中显示',
      instruction: '将 {application} 拖入列表',
    })
    assert.ok(unavailableMessage && !unavailableMessage.includes('插件'))
  }
  assert.equal(helper.permissionGuideParams, permissionGuideParams)
})

test('认得出缺的是哪一项：先看 details，再看说明里有没有提到辅助功能，都没有就是录屏', () => {
  const denied = (message, details) => Object.assign(new helper.NativeError('PERMISSION_DENIED', message), details && { details })
  assert.equal(missingPermission(denied('x', { permission: 'accessibility' })), 'accessibility')
  assert.equal(missingPermission(denied('Accessibility is required', { permission: 'screenRecording' })), 'screenRecording')
  assert.equal(missingPermission(denied('Accessibility permission is required')), 'accessibility')
  assert.equal(missingPermission(denied('用户拒绝了应用程序、窗口、显示器捕捉的 TCC')), 'screenRecording')
  assert.equal(missingPermission(denied('x', { permission: 'constructor' })), 'screenRecording')
  assert.equal(missingPermission(Object.assign(new Error('needs accessibility'), { code: 'PERMISSION_DENIED' })), 'accessibility')
  assert.equal(missingPermission(Object.assign(new Error(''), { code: 'PERMISSION_DENIED' })), 'screenRecording')
  for (const other of [new helper.NativeError('STALE_APP', 'Accessibility'), new Error('x'), null, undefined]) assert.equal(missingPermission(other), null)
})
