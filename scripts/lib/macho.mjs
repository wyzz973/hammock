/**
 * 编出来的程序里记着“最低系统”和“用哪一版 SDK 编的”。系统看后者决定给它新样子还是老样子、走新行为还是老行为。
 *
 *   node scripts/lib/macho.mjs launcher=<文件> driver=<文件> …     不是约定的值就说清楚，以 1 退出
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isMain } from './repo.mjs'

const run = promisify(execFile)

/**
 * 驱动、外壳、音频是在这些值下面调好、量过的，变了行为可能跟着悄悄变，所以钉死。
 * 只有启动器用当前的 SDK：设置和引导是标准窗口，用旧的会是老系统的样子。
 */
export const BUILT_FOR = {
  launcher: { minos: '15.0', sdk: 'current' },
  driver: { minos: '14.0', sdk: '14.0' },
  shell: { minos: '14.0', sdk: '14.0' },
  audio: { minos: '15.0', sdk: '15.0' },
}

/** { minos, sdk, archs } */
export async function buildVersion(path) {
  const [{ stdout: build }, { stdout: archs }] = await Promise.all([run('/usr/bin/vtool', ['-show-build', path]), run('/usr/bin/lipo', ['-archs', path])])
  return { minos: build.match(/minos (\S+)/)?.[1] ?? null, sdk: build.match(/sdk (\S+)/)?.[1] ?? null, archs: archs.trim() }
}

/** 和约定对不上的地方，一条一句；都对是 []。 */
export async function wrongBuild(name, path) {
  const want = BUILT_FOR[name], got = await buildVersion(path)
  return [
    got.archs !== 'arm64' && `架构是 ${got.archs}，应该只有 arm64`,
    got.minos !== want.minos && `记着的最低系统是 ${got.minos}，应该是 ${want.minos}`,
    want.sdk === 'current'
      ? !(parseInt(got.sdk, 10) >= 26) && `记着的 SDK 版本是 ${got.sdk}，应该是当前的（26 以上）：窗口会是老系统的样子`
      : got.sdk !== want.sdk && `记着的 SDK 版本是 ${got.sdk}，应该是 ${want.sdk}：样子和行为可能跟着变`,
  ].filter(Boolean)
}

if (isMain(import.meta)) {
  let bad = 0
  for (const arg of process.argv.slice(2)) {
    const [name, path] = [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
    for (const line of await wrongBuild(name, path)) { bad++; console.error(`${path}：${line}`) }
  }
  process.exit(bad ? 1 : 0)
}
