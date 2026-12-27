/**
 * 把 packaging/product.json 里的名字、标识、版本写进一份 Info.plist。
 *
 *   node scripts/lib/info-plist.mjs <app|driver> <源文件> <写到哪儿>
 *
 * 音频进程的那份（audio/Support/Info.plist）是编译时嵌进去的，不从这里过：名字和标识直接写在源文件里，package.test.mjs 对着 product.json 查。
 */
import { execFileSync } from 'node:child_process'
import { isMain, readProduct } from './repo.mjs'

export const brand = (part, plist, product = readProduct()) => ({
  ...plist, CFBundleIdentifier: product.bundleIds[part], CFBundleName: product.name, CFBundleDisplayName: product.name,
  CFBundleShortVersionString: product.version, CFBundleVersion: String(product.build), LSMinimumSystemVersion: product.minimumSystem,
  ...(part === 'app' && { CFBundleExecutable: product.name }),
})

export const readPlist = (file) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }))
export const writePlist = (file, value) => execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', file, '-'], { input: JSON.stringify(value) })

if (isMain(import.meta)) {
  const [part, from, to] = process.argv.slice(2)
  writePlist(to, brand(part, readPlist(from)))
}
