/**
 * 测脚本用的小台子：把 scripts/ 和 packaging/ 拷到临时目录里跑，家目录也是临时的，
 * codesign、security 这些会碰到本机的工具换成只记账的假货。真的钥匙串、桌面、网络一样都碰不到。
 */
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { BUILT_FOR } from './macho.mjs'
import { ROOT } from './repo.mjs'

export { ROOT }

/** 看一眼就知道是假的证书和口令。 */
export const FAKE_CERT = 'FA4E'.repeat(10)
export const FAKE_PASS = 'fake-keychain-password'

const temp = (prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

// 所有假工具是同一个文件的不同名字：新的可执行文件头一次跑，系统要查一遍，每个都查会很慢
const shared = temp('hammock-stub-')
process.on('exit', shared.remove)
const STUB = join(shared.dir, 'stub')
writeFileSync(STUB, `#!/bin/bash
home="$(dirname "$(dirname "$0")")" name="\${0##*/}"
{ printf '%s\\037' "$name" "$@"; printf '\\036'; } >> "$home/calls"
[[ ! -f "$home/bodies/$name" ]] || source "$home/bodies/$name"
`)
chmodSync(STUB, 0o755)

/**
 * @param {import('node:test').TestContext} t
 * @param {{ copy?: string[] }} [options]   除了 scripts/ 和 packaging/，还要从仓库里拷哪些
 */
export function bench(t, { copy = [] } = {}) {
  const { dir: top, remove } = temp('hammock-scripts-')
  t.after(remove)
  const root = join(top, 'repo'), home = join(top, 'home'), bin = join(top, 'bin'), log = join(top, 'calls')
  for (const dir of [root, home, bin, join(top, 'bodies')]) mkdirSync(dir, { recursive: true })
  for (const path of ['scripts', 'packaging', ...copy]) {
    if (existsSync(join(ROOT, path))) cpSync(join(ROOT, path), join(root, path), { recursive: true, filter: (from) => !/\/\.build(\/|$)|\.test\.mjs$/.test(from) })
  }

  /** 假工具：记下参数，再跑 body（一小段 bash，不写就什么都不做）。 */
  function stub(name, body = '') {
    if (!existsSync(join(bin, name))) symlinkSync(STUB, join(bin, name))
    writeFileSync(join(top, 'bodies', name), `${body}\n`)
  }
  /** 拷出来的仓库里放一个文件。 */
  function file(path, body = '', { exec = false } = {}) {
    const full = resolve(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, body)
    if (exec) chmodSync(full, 0o755)
    return full
  }
  /** 家目录里放一张假证书，和 scripts/setup-signing.sh 留下的样子一样。 */
  function certificate({ pass = true } = {}) {
    const keys = join(home, '.hammock-keys')
    file(join(keys, 'signing.env'), `KEYCHAIN_PATH="${keys}/fake.keychain-db"\nCERT_SHA1="${FAKE_CERT}"\nCERT_CN="Fake Dev"\n`)
    if (pass) file(join(keys, 'keychain.pass'), `${FAKE_PASS}\n`)
    return { keychain: join(keys, 'fake.keychain-db') }
  }
  /** 跑一个脚本，等它结束。语言环境照平常终端里的来：bash 在这种环境下对变量名后面的中文很挑剔。 */
  function run(script, args = [], env = {}) {
    rmSync(log, { force: true })
    return new Promise((done, fail) => {
      const child = spawn('/bin/bash', [join(root, script), ...args], {
        cwd: root,
        env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home, TMPDIR: tmpdir(), LANG: 'zh_CN.UTF-8', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = '', stderr = ''
      child.stdout.on('data', (chunk) => { stdout += chunk })
      child.stderr.on('data', (chunk) => { stderr += chunk })
      child.on('error', fail)
      child.on('close', (code) => {
        const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\x1e').filter(Boolean).map((call) => call.split('\x1f').slice(0, -1)) : []
        done({ code, stdout, stderr, calls, called: (name) => calls.filter(([n]) => n === name).map(([, ...rest]) => rest) })
      })
    })
  }
  return { top, root, home, stub, file, certificate, run, path: (p) => join(root, p) }
}

/** 打包要用的四样程序的替身：真的 Mach-O，记着该有的最低系统和 SDK 版本，也像 swift 编的那样带着 Xcode 的库搜索路径，里面什么都不做。启动器会答 --plan。 */
export function tinyPrograms(dir, { audio, builtFor = {}, onboarding = true }) {
  mkdirSync(dir, { recursive: true })
  const plan = JSON.stringify({ missing: [], onboarding, arguments: ['node', '--no-warnings', 'entry.mjs'], environment: { HAMMOCK_PORT: '1' } })
  const names = { launcher: 'Hammock', driver: 'hammock-driver', shell: 'hammock-shell', audio: 'hammock-audio' }
  for (const [name, file] of Object.entries(names)) {
    const path = join(dir, file), { minos, sdk } = { ...BUILT_FOR[name], ...builtFor[name] }
    writeFileSync(`${path}.c`, `#include <stdio.h>\nint main(void) { puts(${JSON.stringify(name === 'launcher' ? plan : name)}); return 0; }\n`)
    if (name === 'audio') writeFileSync(`${path}.plist`, `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${audio}</string></dict></plist>`)
    execFileSync('xcrun', ['clang', '-target', 'arm64-apple-macos14.0', `${path}.c`, '-o', path, '-Wl,-rpath,/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/lib/swift-6.2/macosx', ...(name === 'audio' ? ['-sectcreate', '__TEXT', '__info_plist', `${path}.plist`] : [])])
    execFileSync('/usr/bin/vtool', ['-set-build-version', 'macos', minos, sdk === 'current' ? '26.0' : sdk, '-replace', '-output', path, path], { stdio: 'ignore' })
    execFileSync('codesign', ['--force', '--sign', '-', path], { stdio: 'ignore' })
  }
  return dir
}

/** 这个 Node 能不能单独拷进应用里（Homebrew 装的不行，它靠自己目录里的动态库）。 */
export const standaloneNode = () => !execFileSync('/usr/bin/otool', ['-L', realpathSync(process.execPath)], { encoding: 'utf8' }).split('\n').slice(1).some((line) => line.trim() && !/^\s+(\/usr\/lib\/|\/System\/)/.test(line))
