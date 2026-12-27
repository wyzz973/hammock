/**
 * 设置文件怎么读、怎么写。设置目录里归我们写的几份（config.json、models.json、credentials.json）都走这里，规矩一样
 * （docs/dev/product-contract.md 第 3 节）：先写临时文件再改名；只动要改的键，别的原样留着；读不懂的不覆盖。
 */
import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { DEFAULT_SETTINGS } from './choices.mjs'
import { CONFIG_PATH } from './paths.mjs'

/** code 是约定第 4 节的代号。message 给人看，里面从不带文件内容：那里面有密钥。path 只有读不懂的时候有，是哪一份。 */
export class SettingsError extends Error {
  constructor(code, message, path = null) {
    super(message)
    this.name = 'SettingsError'
    this.code = code
    this.path = path
  }
}

const text = (path) => readFileSync(path, 'utf8')

function parse(json) {
  const data = JSON.parse(json)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('最外面不是一个对象')
  return data
}

/**
 * 读一份。没有这个文件不算坏。读不出、读不懂的先用备份；备份也没有，data 是空的，由用的人从严。
 * @returns {{data:Object, broken:null|'backup'|'defaults'}}   broken：坏了，现在用的是备份，还是什么都没有
 */
export function readJson(path) {
  try { return { data: parse(text(path)), broken: null } } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return { data: {}, broken: null }
  }
  try { return { data: parse(text(`${path}.bak`)), broken: 'backup' } } catch { return { data: {}, broken: 'defaults' } }
}

/** 整个换掉一份，中途断电、磁盘满，原来那份都还在。是个链接的，换它指到的那份。 */
function replace(path, content) {
  let target = path
  try { target = realpathSync(path) } catch {}
  const temp = `${target}.${randomUUID().slice(0, 8)}.tmp`
  try {
    const file = openSync(temp, 'wx', 0o600)
    try { writeFileSync(file, content); fsyncSync(file) } finally { closeSync(file) }
    renameSync(temp, target)
  } catch (err) {
    rmSync(temp, { force: true })
    throw err
  }
}

/**
 * 写一份，连同它的备份。备份和新写的一样，不是改之前那份：刚改成只在本机听写，手改文件又多打了一个逗号，退回改之前那份，
 * 声音就又发出去了；删掉的密钥也不该还留在备份里。
 */
export function writeJson(path, data) {
  const content = `${JSON.stringify(data, null, 2)}\n`
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    replace(`${path}.bak`, content)
    replace(path, content)
  } catch (err) {
    throw new SettingsError('not_saved', `无法写入 ${basename(path)}（${err?.code ?? err?.name}），原文件未更改`)
  }
}

const unreadable = (path) => new SettingsError('settings_broken', `${basename(path)} 已损坏，未保存更改，请先修复该文件`, path)

/**
 * 改一份：从读到写一口气做完，同一个进程里不会两边各改一半。
 * @param {(data:Object)=>Object} change   收到文件里的原样，返回新的；和原来一样就不写
 */
export function editJson(path, change) {
  const { data, broken } = readJson(path)
  if (broken) throw unreadable(path)
  const next = change(data)
  if (!isDeepStrictEqual(next, data)) writeJson(path, next)
  return next
}

/** 要动好几份的，动手之前先看：有一份读不懂，就一份都不动。 */
export function mustRead(paths) {
  for (const path of paths) if (readJson(path).broken) throw unreadable(path)
}

/**
 * 一件事要动好几份：有一步没做成，动过的都放回原样，再把错误交出去。
 * @template T
 * @param {string[]} paths
 * @param {() => T|Promise<T>} change
 * @returns {Promise<T>}
 */
export async function together(paths, change) {
  const files = paths.flatMap((path) => [path, `${path}.bak`])
  const now = (file) => { try { return readFileSync(file) } catch { return null } }
  const before = files.map(now)
  try { return await change() } catch (err) {
    for (const [i, file] of files.entries()) {
      const [was, is] = [before[i], now(file)]
      if (was ? is?.equals(was) : !is) continue
      try { if (was) replace(file, was); else rmSync(file) } catch { /* 这份放不回去，别的接着放 */ }
    }
    throw err
  }
}

/** config.json 坏了又没有备份：凡是决定“发给谁”的都从严，不知道他选过什么，就谁也不发。 */
export const STRICT = Object.freeze({ voiceProfile: 'on-device', screenCarefulProfile: 'off', screenStandbyProfile: 'off' })

/**
 * 手写、手改的 config.json 只有这一份：下次改坏了，要么什么都不剩，要么退回他改之前的样子，刚关掉的又发出去了。
 * 所以读到好的，备份和它对不上就照着换一份。原来的文件不动；备份存不成不要紧，下次读到再存。
 */
function backUp(path) {
  try {
    const content = text(path)
    parse(content)
    let kept = null
    try { kept = text(`${path}.bak`) } catch { /* 还没有备份 */ }
    if (kept !== content) replace(`${path}.bak`, content)
  } catch { /* 没有这个文件，或者这个目录写不了 */ }
}

/** 读 config.json 的原样：没补缺省值。@returns {{stored:Object, broken:null|'backup'|'defaults'}} */
export function readStored(path = CONFIG_PATH) {
  const { data, broken } = readJson(path)
  if (!broken) backUp(path)
  return { stored: broken === 'defaults' ? STRICT : data, broken }
}

let toldBroken = null
/** 坏了要说出来，可是每次用到设置都会来读一遍：同一种情况只说一次。 */
function tell(broken) {
  if (broken && broken !== toldBroken) {
    console.warn(`[settings] ${basename(CONFIG_PATH)} 读不懂，${broken === 'backup' ? '先用上一份好的（.bak）' : '也没有备份：声音只在本机听，不另外找模型看屏幕，其余用缺省值'}。改好它之前，设置存不进去`)
  }
  toldBroken = broken
}

/** 主机照着做事的那一份：文件里写的，没写的补上缺省值。 */
export async function loadConfig() {
  const { stored, broken } = readStored()
  tell(broken)
  return { ...DEFAULT_SETTINGS, ...stored }
}

/**
 * 粘来的密钥和网址，里面常带着看不见的字符；用中文输入法打的，会变成全角、破折号、句号。看着一样，就是连不上，谁也查不出来。
 * 只清这两样，别的文字不动。
 */
export function cleanPasted(value) {
  return String(value ?? '').normalize('NFKC').replace(/[\p{Cf}\p{Cc}\s]/gu, '').replace(/[\u2010-\u2015\u2212]/gu, '-').replace(/。/gu, '.')
}
