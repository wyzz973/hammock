/**
 * 安装映像的窗口长什么样：窗口多大、图标摆哪儿、背景是哪张图，访达都记在卷里的 .DS_Store。
 * 这里照它的格式直接写一份，不去打开一个访达窗口摆：那样要占着桌面，没有桌面的机器上也做不了。
 *
 *   node scripts/lib/ds-store.mjs <挂载的位置> <应用的文件名> <背景图的书签>      写 <挂载的位置>/.DS_Store
 *   node scripts/lib/ds-store.mjs --alias <卷里的文件>                            只打印指向它的别名
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { isMain } from './repo.mjs'

/** 窗口和图标的位置（点，左上角是原点）。背景图也照这个画，见 dmg-window.swift。 */
export const LAYOUT = { width: 660, height: 420, icon: 128, app: [165, 176], applications: [495, 176] }

const utf16 = (text) => Buffer.from(text, 'utf16le').swap16()
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b }
const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b }
const padded = (buffer, size) => Buffer.concat([buffer, Buffer.alloc(size - buffer.length)])

// ───────── 别名 ─────────

const macSeconds = (date) => Math.floor(date.getTime() / 1000) + 2082844800 // 从 1904 年算起
const pascal = (text, size) => { const b = Buffer.from(text, 'utf8').subarray(0, size - 1); return padded(Buffer.concat([Buffer.from([b.length]), b]), size) }

/**
 * 指向卷里一个文件的别名（AliasRecord 第 2 版）。只写名字、编号和日期：
 * 系统自己做的别名和书签会带上映像文件在打包那台电脑上的完整路径，里面有用户名。
 */
export function aliasRecord({ volume, parent, file }) {
  const tagged = [
    [0, Buffer.from(parent.name, 'utf8')],
    [1, u32(parent.id)],
    [14, Buffer.concat([u16(file.name.length), utf16(file.name)])],
    [15, Buffer.concat([u16(volume.name.length), utf16(volume.name)])],
    [18, Buffer.from(file.path, 'utf8')], // 从卷的顶层算起，以 / 开头
    [19, Buffer.from(volume.path, 'utf8')],
  ].map(([tag, data]) => Buffer.concat([u16(tag), u16(data.length), data, Buffer.alloc(data.length % 2)]))
  const body = Buffer.concat([
    u16(2), u16(0),
    pascal(volume.name, 28), u32(macSeconds(volume.created)), Buffer.from('H+'), u16(5),
    u32(parent.id), pascal(file.name, 64), u32(file.id, macSeconds(file.created)), Buffer.alloc(8),
    u16(0xffff), u16(0xffff), u32(0), u16(0), Buffer.alloc(10),
    ...tagged, u16(0xffff), u16(0),
  ])
  return Buffer.concat([Buffer.alloc(4), u16(body.length + 6), body])
}

/** 卷里一个文件的别名，卷要正挂着。 */
export function aliasOf(path, mount) {
  const at = (p) => { const s = statSync(p); return { id: s.ino, created: s.birthtime } }
  return aliasRecord({
    volume: { name: basename(mount), path: mount, created: at(mount).created },
    parent: { name: basename(dirname(path)), id: at(dirname(path)).id },
    file: { name: basename(path), path: '/' + relative(mount, path), ...at(path) },
  })
}

// ───────── .DS_Store ─────────

const blob = (data) => ['blob', Buffer.concat([u32(data.length), data])]
const long = (n) => ['long', u32(n)]
const type = (code) => ['type', Buffer.from(code)]
const position = ([x, y]) => blob(u32(x, y, 0xffffffff, 0xffff0000))

/**
 * 一份只有一页的 .DS_Store。records 是 [文件名, 四个字母的代号, [类型, 内容]]。
 * 文件里的空间按 2 的幂分块：开头 32 字节是文件头，32 起是总目录，2048 起是分块表，4096 起是那一页记录。
 */
export function dsStore(records) {
  const key = ([name, code]) => name.toLowerCase() + '\0' + code
  const page = Buffer.concat([
    u32(0, records.length),
    ...[...records].sort((a, b) => (key(a) < key(b) ? -1 : 1)).map(([name, code, [kind, data]]) => Buffer.concat([u32(name.length), utf16(name), Buffer.from(code + kind), data])),
  ])
  if (page.length > 4096) throw new Error(`.DS_Store 一页放不下（${page.length} 字节）`)
  const free = Array.from({ length: 32 }, (_, n) => (n < 6 || n === 11 || n === 12 || n === 31 ? u32(0) : u32(1, 2 ** n)))
  const blocks = Buffer.concat([
    u32(3, 0), padded(u32(2048 | 11, 32 | 5, 4096 | 12), 1024),
    u32(1), Buffer.from([4]), Buffer.from('DSDB'), u32(1), ...free,
  ])
  const header = Buffer.concat([Buffer.from('Bud1'), u32(2048, 2048, 2048), Buffer.alloc(16)])
  const directory = u32(2, 0, records.length, 1, 4096)
  return Buffer.concat([u32(1), padded(Buffer.concat([padded(header, 32), directory]), 2048), padded(blocks, 2048), padded(page, 4096)])
}

const binaryPlist = (value) => {
  // 数字要写成小数，访达才认；JSON 里分不出 1 和 1.0，所以先写成文字的再转
  const xml = (v) => typeof v === 'number' ? `<real>${v}</real>` : typeof v === 'boolean' ? `<${v}/>` : Buffer.isBuffer(v) ? `<data>${v.toString('base64')}</data>`
    : v?.integer !== undefined ? `<integer>${v.integer}</integer>` : `<string>${v}</string>`
  const text = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${Object.entries(value).map(([k, v]) => `<key>${k}</key>${xml(v)}`).join('')}</dict></plist>`
  return execFileSync('/usr/bin/plutil', ['-convert', 'binary1', '-o', '-', '-'], { input: text })
}

/** 安装映像那个窗口的 .DS_Store：没有工具栏和边栏，应用在左、“应用程序”在右，底下垫着背景图。 */
export function installerWindow({ app, alias, bookmark }) {
  const { width, height, icon } = LAYOUT
  const window = {
    WindowBounds: `{{200, 160}, {${width}, ${height + 28}}}`, // 28 是标题栏
    ShowToolbar: false, ShowSidebar: false, ContainerShowSidebar: false, ShowStatusBar: false, ShowPathbar: false, ShowTabView: false, PreviewPaneVisibility: false,
  }
  const icons = {
    viewOptionsVersion: { integer: 1 }, backgroundType: { integer: 2 }, backgroundImageAlias: alias,
    backgroundColorRed: 1, backgroundColorGreen: 1, backgroundColorBlue: 1,
    iconSize: icon, textSize: 13, arrangeBy: 'none', gridSpacing: 100, gridOffsetX: 0, gridOffsetY: 0, scrollPositionX: 0, scrollPositionY: 0,
    labelOnBottom: true, showIconPreview: true, showItemInfo: false,
  }
  return dsStore([
    ['.', 'bwsp', blob(binaryPlist(window))], ['.', 'icvp', blob(binaryPlist(icons))], ['.', 'pBBk', blob(bookmark)],
    ['.', 'vSrn', long(1)], ['.', 'vstl', type('icnv')],
    [app, 'Iloc', position(LAYOUT.app)], ['应用程序', 'Iloc', position(LAYOUT.applications)],
    // 开着“显示隐藏文件”的人也不该看见它们叠在画面里
    ['.background', 'Iloc', position([LAYOUT.app[0], height + 240])], ['.VolumeIcon.icns', 'Iloc', position([LAYOUT.applications[0], height + 240])],
  ])
}

if (isMain(import.meta)) {
  const args = process.argv.slice(2)
  const mountOf = (path) => execFileSync('/bin/df', ['-P', path], { encoding: 'utf8' }).trim().split('\n')[1].match(/%\s+(\/.*)$/)[1]
  if (args[0] === '--alias') process.stdout.write(aliasOf(resolve(args[1]), mountOf(args[1])))
  else {
    const [mount, app, bookmark] = args
    const picture = join(mount, '.background/background.tiff')
    writeFileSync(join(mount, '.DS_Store'), installerWindow({ app, alias: aliasOf(picture, mount), bookmark: readFileSync(bookmark) }))
  }
}
