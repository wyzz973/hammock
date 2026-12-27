import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { LAYOUT, aliasRecord, dsStore, installerWindow } from './lib/ds-store.mjs'
import { ROOT, bench } from './lib/testing.mjs'

/** 把一页的 .DS_Store 读回来，顺便查文件里的空间：每一块不是在用就是空闲，不许重叠。这个读法对过访达自己写的几份。 */
function readBack(buffer) {
  const at = (offset) => offset + 4, u32 = (p) => buffer.readUInt32BE(p)
  assert.deepEqual([u32(0), buffer.toString('latin1', 4, 8), u32(8), u32(12), u32(16)], [1, 'Bud1', 2048, 2048, 2048])
  let p = at(2048)
  const count = u32(p), blocks = Array.from({ length: count }, (_, i) => u32(p + 8 + 4 * i)).map((a) => ({ offset: a & ~31, size: 2 ** (a & 31) }))
  p += 8 + 1024
  assert.equal(u32(p), 1)
  assert.equal(buffer.toString('latin1', p + 4, p + 9), '\x04DSDB')
  const directory = at(blocks[u32(p + 9)].offset)
  p += 13
  const free = Array.from({ length: 32 }, (_, n) => { const found = Array.from({ length: u32(p) }, (_, k) => ({ offset: u32(p + 4 + 4 * k), size: 2 ** n })); p += 4 + 4 * found.length; return found }).flat()
  let end = 32 // 文件头
  for (const { offset, size } of [...blocks, ...free].sort((a, b) => a.offset - b.offset)) { assert.equal(offset, end); end += size }

  const [node, levels, total, nodes, pageSize] = [0, 4, 8, 12, 16].map((o) => u32(directory + o))
  assert.deepEqual([levels, nodes, pageSize], [0, 1, 4096])
  let q = at(blocks[node].offset)
  assert.deepEqual([u32(q), u32(q + 4)], [0, total])
  q += 8
  return Array.from({ length: total }, () => {
    const length = u32(q), name = Buffer.from(buffer.subarray(q + 4, q + 4 + 2 * length)).swap16().toString('utf16le')
    q += 4 + 2 * length
    const code = buffer.toString('latin1', q, q + 4), kind = buffer.toString('latin1', q + 4, q + 8)
    q += 8
    const size = kind === 'blob' ? u32(q) : 4
    if (kind === 'blob') q += 4
    q += size
    return { name, code, data: buffer.subarray(q - size, q) }
  })
}
const plist = (data) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: data, encoding: 'utf8' }))

test('窗口的样子：没有工具栏和边栏，应用在左、“应用程序”在右；记录排好序，访达才找得到', () => {
  const records = readBack(installerWindow({ app: '吊床.app', alias: Buffer.from('alias'), bookmark: Buffer.from('bookmark') }))
  assert.deepEqual(records.map(({ name, code }) => `${name} ${code}`), ['. bwsp', '. icvp', '. pBBk', '. vSrn', '. vstl', '.background Iloc', '.VolumeIcon.icns Iloc', '吊床.app Iloc', '应用程序 Iloc'])
  const of = (name, code) => records.find((r) => r.name === name && r.code === code).data
  const window = plist(of('.', 'bwsp'))
  assert.equal(window.WindowBounds, `{{200, 160}, {${LAYOUT.width}, ${LAYOUT.height + 28}}}`)
  assert.deepEqual([window.ShowToolbar, window.ShowSidebar, window.ShowStatusBar], [false, false, false])
  assert.equal(of('.', 'vstl').toString(), 'icnv')
  const place = (name) => [of(name, 'Iloc').readUInt32BE(0), of(name, 'Iloc').readUInt32BE(4)]
  assert.deepEqual([place('吊床.app'), place('应用程序')], [LAYOUT.app, LAYOUT.applications])
  assert.ok(place('.background')[1] > LAYOUT.height, '开着“显示隐藏文件”的人也不该看见它叠在画面里')
  assert.throws(() => dsStore([['x', 'Iloc', ['blob', Buffer.alloc(5000)]]]), /放不下/)
})

test('背景图和图标的位置是两处写的，得是同一套数', () => {
  const swift = readFileSync(join(ROOT, 'scripts/lib/dmg-window.swift'), 'utf8')
  assert.match(swift, new RegExp(`CGSize\\(width: ${LAYOUT.width}, height: ${LAYOUT.height}\\)`))
  assert.equal(LAYOUT.app[1], LAYOUT.applications[1])
  assert.match(swift, new RegExp(`\\(y: ${LAYOUT.app[1]}\\.0, app: ${LAYOUT.app[0]}\\.0, applications: ${LAYOUT.applications[0]}\\.0\\)`))
})

test('别名里只有卷里的位置', () => {
  const at = new Date('2026-01-02T03:04:05Z')
  const record = aliasRecord({ volume: { name: 'Hammock', path: '/Volumes/Hammock', created: at }, parent: { name: '.background', id: 19 }, file: { name: 'background.tiff', path: '/.background/background.tiff', id: 20, created: at } })
  assert.equal(record.readUInt16BE(4), record.length, '里面记着自己有多长')
  assert.equal(record.length % 2, 0)
  assert.equal(record.readUInt32BE(38), Date.UTC(2026, 0, 2, 3, 4, 5) / 1000 + 2082844800)
})

/** 一个什么都不做的小应用。 */
function tinyApp(dir, name) {
  const app = join(dir, `${name}.app`)
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
  mkdirSync(join(app, 'Contents/Resources'))
  writeFileSync(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.dmg</string><key>CFBundleName</key><string>${name}</string><key>CFBundleExecutable</key><string>x</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.2.3</string></dict></plist>`)
  cpSync('/usr/bin/true', join(app, 'Contents/MacOS/x'))
  execFileSync(join(ROOT, 'scripts/build-icon.sh'), [join(app, 'Contents/Resources/AppIcon.icns')])
  execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' })
  return app
}

test('没有苹果发的证书：窗口最下面一行写明被拦下来去哪儿放行；有证书的不写', async (t) => {
  const b = bench(t), app = tinyApp(b.top, `HammockTest${process.pid}`)
  b.stub('xcrun', 'exit 7') // 只看要它画什么
  const note = async () => (await b.run('scripts/build-dmg.sh', [app, join(b.top, 'out')])).called('xcrun')[0].at(-2)
  const said = await note()
  for (const words of ['首次打开', '“系统设置 › 隐私与安全性”', '“仍要打开”']) assert.ok(said.includes(words), words)
  assert.ok(!said.includes('\n') && said.length < 45, '只有一行')
  b.stub('codesign', 'echo "Authority=Developer ID Application: Nobody (AAAAAAAAAA)"')
  assert.equal(await note(), '')
})

test('同名的卷已经挂着（多半是上一次下载的那份）：说清楚，不往它里面写，也不替用户推出', async (t) => {
  const b = bench(t), [mounted] = readdirSync('/Volumes')
  for (const tool of ['hdiutil', 'diskutil', 'xcrun']) b.stub(tool)
  const { code, stderr, calls } = await b.run('scripts/build-dmg.sh', [tinyApp(b.top, mounted), join(b.top, 'out')])
  assert.equal(code, 1)
  assert.ok(stderr.includes(`已经挂着一个 /Volumes/${mounted}`), stderr)
  assert.deepEqual(calls, [])
})

test('从头做一份映像：挂起来能找到背景图，应用的签名没坏，里面没有这台电脑的路径，做完都推出了', async (t) => {
  const b = bench(t), name = `HammockTest${process.pid}`, app = tinyApp(b.top, name)
  const { code, stdout, stderr } = await b.run('scripts/build-dmg.sh', [app, join(b.top, 'out')])
  assert.equal(code, 0, stdout + stderr)
  const dmg = join(b.top, 'out', `${name}-1.2.3.dmg`), look = join(b.top, 'look')
  assert.ok(!existsSync(`/Volumes/${name}`), '用完要推出')

  mkdirSync(look)
  execFileSync('hdiutil', ['attach', dmg, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', look], { stdio: 'ignore' })
  try {
    assert.equal(readlinkSync(join(look, '应用程序')), '/Applications')
    execFileSync('codesign', ['--verify', '--strict', '--deep', join(look, `${name}.app`)])
    const store = readFileSync(join(look, '.DS_Store')), records = readBack(store)
    assert.ok(records.some((r) => r.name === `${name}.app` && r.code === 'Iloc'))
    for (const mine of [homedir(), b.top, process.env.TMPDIR].filter(Boolean)) assert.ok(!store.includes(mine) && !store.includes(Buffer.from(mine, 'utf16le').swap16()), '里面带出了这台电脑上的路径')
    assert.match(execFileSync('/usr/bin/xattr', ['-px', 'com.apple.FinderInfo', look], { encoding: 'utf8' }).replace(/\s/g, ''), /^0{16}04/, '卷图标')
  } finally {
    // 刚挂上的卷，系统会占着它看几秒；不推出，临时目录也清不掉
    for (let tries = 1; ; tries++) {
      try { execFileSync('diskutil', ['eject', look], { stdio: 'ignore' }); break } catch (err) { if (tries === 10) throw err }
      await sleep(1000)
    }
  }
})
