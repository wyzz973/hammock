/**
 * 把改名以前的设置带过来（docs/dev/product-contract.md 第 3 节）：新目录里还没有设置、旧目录里有的时候，照原样拷一份。
 *
 * 原来那份一点都不动，连“上次打开”的时间也不动：自己去读一遍，系统就把它改了。所以不打开原来的，叫 cp 克隆一份，只碰克隆出来的，
 * 读不读得懂也在克隆出来的那份上看。
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, realpathSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { configPath, oldSettingsDir } from './paths.mjs'
import { STRICT, SettingsError, readJson } from './store.mjs'

/** 设置过没有，看的是这两份。 */
const MARKS = ['config.json', 'secrets.env']
/** 照这个先后一份份放到位：最后那份在了，就是都放好了。 */
const FILES = ['models.json', 'credentials.json', 'shell.json', ...MARKS]
/** 这几份坏了，新目录里就一样都存不进去：读不懂的不带。 */
const READ = ['config.json', 'models.json', 'credentials.json']
/** 有密钥的两份。 */
const KEYS = ['credentials.json', 'secrets.env']
/** 几份加起来也就几千字节。大成这样的，不是我们写的那一份。 */
const MOST = 1 << 20
/** 为什么没带，日志里的说法。 */
const WHY_LEFT = { broken: '读不懂', unreadable: '不是他自己的普通文件，或者太大' }

/** 先拷进新目录里的这样一个目录，都好了再一份份放到位。后六个字母是 mkdtemp 起的。 */
const DESK = '.import-', LEFT = /^\.import-[A-Za-z0-9]{6}$/

const at = (path) => lstatSync(path, { throwIfNoEntry: false })
const his = (it) => Boolean(it?.isFile()) && it.uid === process.getuid() && it.size <= MOST

/**
 * 一份旧设置最后落在哪儿。用 dotfiles 管设置的人，这儿放的是链接，跟着走到底。
 * same 认的是哪一个文件、什么时候改的：换成了别的、又改过，就对不上了。断了的链接、不是他自己的普通文件的、太大的，是 null。
 */
function settle(path) {
  try {
    const real = realpathSync(path), it = at(real)
    return his(it) ? { real, same: [it.dev, it.ino, it.size, it.mtimeMs, it.ctimeMs].join() } : null
  } catch { return null }
}

/** 从哪儿、往哪儿、哪几份该带。只看在不在，一份都不打开；带不带得了，动手的时候才知道。用不着带的是 null。 */
function plan(env) {
  const from = oldSettingsDir(env), to = dirname(configPath(env))
  try {
    if (!from || !statSync(from).isDirectory() || MARKS.some((name) => at(join(to, name))) || !MARKS.some((name) => at(join(from, name)))) return null
    return { from, to, names: FILES.filter((name) => at(join(from, name)) && !at(join(to, name))) }
  } catch { return null } // 没有旧目录，或者看不了
}

/** 有没有以前的设置。 */
export const hasOldSettings = (env = process.env) => plan(env) !== null

const run = (tool, ...args) => execFileSync(tool, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 10_000 })
/** cp 自己的话前面带着整个路径，只要最后说为什么的那半句。 */
const reason = (err) => err.stderr?.toString().trim().split(': ').at(-1) || err.code || err.message
/** 原来那份锁着的，克隆出来的也锁着：不解开，改不了也删不掉。 */
const unlock = (desk) => run('/usr/bin/chflags', '-R', 'nouchg,nouappnd', desk)
const clear = (desk) => { unlock(desk); rmSync(desk, { recursive: true }) }

const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = constants, O_EXLOCK = 0x20 // macOS 的，Node 没有给它名字
/** 占住一个目录，关掉才放开；程序怎么没的，系统都会替它放开。别人占着的、是个链接的、不是目录的，抛错。 */
const hold = (dir) => openSync(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_EXLOCK)

/**
 * 带到一半被强行结束、断了电的，新目录里会留下拷好的那几份，里面有密钥：清掉。正在带的占着它那个目录，不动。
 * @param {Object} env
 * @param {(text:string)=>void} log
 */
export function clearLeftovers(env, log) {
  if (!oldSettingsDir(env)) return
  const to = dirname(configPath(env))
  let left = []
  try { left = readdirSync(to).filter((name) => LEFT.test(name)) } catch { /* 还没有这个目录 */ }
  for (const name of left) {
    const desk = join(to, name)
    let held
    try { held = hold(desk) } catch { continue }
    try {
      if (fstatSync(held).uid !== process.getuid()) continue
      // 没放完的，放好的几份也收回来：剩下半份，config.json 又在，就不会再问他了。只收和这儿是同一个文件的，他自己的不碰
      const copies = FILES.filter((file) => at(join(desk, file)))
      const whole = !copies.length || at(join(to, copies.at(-1)))
      if (!whole) for (const file of copies) if (at(join(to, file))?.ino === at(join(desk, file)).ino) rmSync(join(to, file))
      clear(desk)
    } catch (err) {
      log(`上次没带完的旧设置还留着一份，在 ${name}，清不掉（${reason(err)}）`)
    } finally { closeSync(held) }
  }
}

/**
 * 带过来。新目录里已经有的不覆盖。带不了的、读不懂的那几份不带，别的照带；拷到一半出了错，就一份都不留。
 * config.json 没带成、密钥带来了的，新的那份里只写一样：听写用这台 Mac 的。
 * @param {Object} env
 * @param {(text:string)=>void} log
 * @returns {{file:string, why:'broken'|'unreadable'}[]}   没带过来的：broken 读不懂，unreadable 不是他自己的普通文件，或者太大
 */
export function bringOldSettings(env, log) {
  const { from, to, names } = plan(env) ?? {}
  if (!names) throw new SettingsError('bad_request', '没有可导入的设置')
  const found = Object.fromEntries(names.map((name) => [name, settle(join(from, name))]))
  const why = Object.fromEntries(names.filter((name) => !found[name]).map((name) => [name, 'unreadable']))
  const coming = () => names.filter((name) => !why[name])
  const undo = []
  const back = () => { for (const step of undo.reverse()) try { step() } catch { /* 这一步退不回去，别的接着退 */ } }
  let held
  if (coming().length) try {
    if (mkdirSync(to, { recursive: true, mode: 0o700 })) undo.push(() => rmdirSync(to))
    const desk = mkdtempSync(join(to, DESK)), copy = (name) => join(desk, name)
    undo.push(() => clear(desk))
    try { held = hold(desk) } catch { /* 有的盘占不了：照样带 */ }
    for (const name of coming()) run('/bin/cp', '-cP', found[name].real, copy(name))
    unlock(desk)
    for (const name of coming()) {
      // 刚才认定了，拷的时候可能又换成了别的：拷来的就不知道是什么了
      if (settle(join(from, name))?.same !== found[name].same || !his(at(copy(name)))) throw new Error('拷的时候被换掉了')
      chmodSync(copy(name), 0o600)
    }
    for (const name of coming()) if (READ.includes(name) && readJson(copy(name)).broken) { rmSync(copy(name)); why[name] = 'broken' }
    // 有了密钥，没挑过的听写就用云端的那家。他挑过什么跟着 config.json 丢了，说不定正是声音不出去：和读坏了一样从严
    if (why['config.json'] && KEYS.some((name) => coming().includes(name))) writeFileSync(copy('config.json'), `${JSON.stringify({ voiceProfile: STRICT.voiceProfile }, null, 2)}\n`, { mode: 0o600 })
    for (const name of FILES.filter((it) => at(copy(it)))) {
      const place = join(to, name)
      linkSync(copy(name), place) // 位置上已经有东西的，放不上去
      undo.push(() => rmSync(place))
    }
    if (coming().length) rmSync(desk, { recursive: true })
    else back()
  } catch (err) {
    back()
    throw new SettingsError('not_saved', `未能导入原设置（${reason(err)}），未做任何更改`)
  } finally { if (held !== undefined) closeSync(held) }
  const left = names.filter((name) => why[name]).map((file) => ({ file, why: why[file] }))
  if (left.length) log(`旧设置里有几份没带过来：${left.map((it) => `${it.file}（${WHY_LEFT[it.why]}）`).join('、')}`)
  return left
}
