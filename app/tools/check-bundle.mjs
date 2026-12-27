/**
 * 打好的应用里东西齐不齐、签名对不对、有没有不该有的内容。只读，不启动应用。
 *
 *   node app/tools/check-bundle.mjs [--trial] dist/Hammock.app
 *
 * --trial 是打来自己用的：没有引导、带的 Node 不是锁定的那一版也放行。
 * 有问题就逐条列出来、以 1 退出。像密钥的内容只说在哪个文件第几行，绝不把内容本身打印出来。
 */
import { execFile } from 'node:child_process'
import { access, lstat, open, readFile, readdir, readlink, realpath, stat } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { wrongBuild } from '../../scripts/lib/macho.mjs'
import { isMain, readNodeLock, readProduct } from '../../scripts/lib/repo.mjs'

const run = promisify(execFile)
const exists = (path) => access(path).then(() => true, () => false)

// ───────── 不该有的内容 ─────────

const SECRETS = [
  ['像密钥（sk-…）', /\b(?:sk|pk|rk|xai|gsk)-[A-Za-z0-9_-]{16,}/],
  ['像谷歌的密钥', /\b(?:AIza[A-Za-z0-9_-]{30,}|AQ\.[A-Za-z0-9_-]{20,})/], // 后一种是新发的
  ['像 GitHub 的令牌', /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/],
  ['像 AWS 的密钥', /\bAKIA[A-Z0-9]{16}\b/],
  ['私钥', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['像 JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{8,}\./],
  ['带着令牌的请求头', /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{20,}/],
  // 等号或冒号右边直接写着一长串、又有数字又有字母的：多半是真填进去的
  ['像填好的密钥', /(?:key|token|secret|passwd|password)[A-Za-z0-9_]*["']?\s*[=:]\s*["'`]?(?=[A-Za-z0-9_+/-]*\d)(?=[A-Za-z0-9_+/-]*[A-Za-z])[A-Za-z0-9_+/-]{24,}/i],
]
const LAN = /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g
// 专门留给举例的域名，GitHub 给人遮邮箱用的那个；@2x.png 是图片的名字，@sip. 是电话会话的地址
const FINE_EMAIL = /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|b\.com|example|test|invalid|users\.noreply\.github\.com)$|@[23]x\.|@sip\./i

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const every = (re) => new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)

/**
 * 一段文本里不该有的东西：[{ line, kind }]。每行最多报一条。结果里不带内容。
 * who 里没有的那一项就不查；fine 用来放过认得出是假的密钥。
 */
export function scanText(text, { home, user, fine = () => false } = {}) {
  const rules = [
    ...SECRETS.map(([kind, re]) => [kind, every(re), fine]),
    home && ['用户目录的路径', new RegExp(escape(home) + '(?![A-Za-z0-9_-])', 'g')],
    user && ['用户名', new RegExp(`(?<![A-Za-z0-9])${escape(user)}(?![A-Za-z0-9])`, 'g')],
    ['局域网地址', every(LAN)],
    ['邮箱', EMAIL, (found) => FINE_EMAIL.test(found)],
  ].filter(Boolean)
  const found = []
  text.split('\n').forEach((line, i) => {
    const hit = rules.find(([, re, ok = () => false]) => (line.match(re) ?? []).some((match) => !ok(match)))
    if (hit) found.push({ line: i + 1, kind: hit[0] })
  })
  return found
}

const NAMES = [
  [/(^|\/)\.DS_Store$|(^|\/)\.git(\/|$)|(^|\/)\.claude(\/|$)/, '开发目录里的杂物'],
  [/\.test\.m?js$|(^|\/)(testing|test|tests|fixtures|tools)\/|(^|\/)testing\.m?js$/, '测试和测试数据不进包'],
  [/\.(png|jpe?g|heic|gif|webp|tiff?|bmp)$/i, '截图、图片不进包'],
  [/\.(wav|m4a|mp3|caf|aiff?|flac|ogg|opus|pcm|mov|mp4|webm)$/i, '录音、录像不进包'],
  [/\.(jsonl|log|har|sse)$/i, '轨迹、日志不进包'],
  [/(^|\/)\.env|\.env$|(^|\/)secrets?[^/]*$|(^|\/)config\.json$|\.(pem|key|p12|pfx|cer|keychain|keychain-db)$/i, '设置、密钥文件不进包'],
  [/\.md$/i, '开发文档不进包'],
]

/** 光看名字就不该进包的文件：返回原因，没问题是 null。 */
export const badName = (path) => NAMES.find(([re]) => re.test(path))?.[1] ?? null

async function* walk(root, dir = root) {
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(root, path)
    else yield { path, rel: relative(root, path) }
  }
}

/**
 * 把一个目录整个扫一遍。skip 里的文件不看内容（Node：它自带一堆加密库的示例文字）；
 * 许可文本里的邮箱是作者的，不算。
 */
export async function checkContents(root, who, { skip = [] } = {}) {
  const problems = []
  let files = 0
  const top = await realpath(root)
  for await (const { path, rel } of walk(root)) {
    files++
    if ((await lstat(path)).isSymbolicLink()) {
      if (!resolve(dirname(path), await readlink(path)).startsWith(root + '/') && !(await realpath(path).catch(() => '')).startsWith(top + '/')) problems.push(`${rel}：链接指到了包外面`)
      continue
    }
    const why = badName(rel)
    if (why) { problems.push(`${rel}：${why}`); continue }
    if (skip.includes(rel) || /(^|\/)_CodeSignature\//.test(rel)) continue
    const bytes = await readFile(path)
    const binary = bytes.subarray(0, 8192).includes(0)
    // 二进制按单字节读，里面夹着的路径、密钥一样认得出来
    let found = scanText(bytes.toString(binary ? 'latin1' : 'utf8'), who)
    if (/(^|\/)licenses\//.test(rel)) found = found.filter((f) => f.kind !== '邮箱')
    // 证书和压缩过的内容里会碰巧拼出像邮箱、像地址的字节，二进制里只认路径和密钥
    if (binary) found = found.filter((f) => !['邮箱', '用户名', '局域网地址'].includes(f.kind))
    if (binary) for (const kind of new Set(found.map((f) => f.kind))) problems.push(`${rel}：${kind}`)
    else for (const f of found) problems.push(`${rel}:${f.line}：${f.kind}`)
  }
  return { problems, files }
}

// ───────── 齐不齐 ─────────

/**
 * 包里的代码引用到的文件都得在包里，写成字符串、用到时才拼出来加载的也算。主机没有 npm 依赖，出现外部包就是拷错了。
 * 用到时才临时加载的测试工具（例如演示用的假驱动）本来就不进包，不算缺。
 */
export async function checkImports(root) {
  const problems = []
  for await (const { path, rel } of walk(root)) {
    if (!/\.m?js$/.test(rel)) continue
    const code = (await readFile(path, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    for (const [, given] of code.matchAll(/['"`]((?:host|app|packaging)\/[\w./-]+\.(?:m?js|json|html|css))['"`]/g)) {
      if (!badName(given) && !(await exists(resolve(root, given)))) problems.push(`${rel}：要用的 ${given} 不在包里`)
    }
    for (const [, a, b] of code.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+(?:[^'"`;()]*?\sfrom\s+)?['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g)) {
      const spec = a ?? b
      if (spec.startsWith('node:')) continue
      if (!spec.startsWith('.')) problems.push(`${rel}：引用了外部依赖 ${spec}（主机不用 npm 包）`)
      else if (!(b && badName(spec)) && !(await exists(resolve(dirname(path), spec)))) problems.push(`${rel}：引用的 ${spec} 不在包里`)
    }
  }
  return [...new Set(problems)]
}

// 系统自己的变量，没有谁“认”它们
const SYSTEM = /^(?:HOME|USER|LOGNAME|PATH|SHELL|TMPDIR|LANG|LC_\w+|__CF_USER_TEXT_ENCODING)$/

/** 启动器给主机的变量里，包里没有任何一处代码认得的那些。不看名字怎么开头：改名时漏了一边，正是名字对不上。 */
export async function unknownVariables(root, names) {
  const left = new Set(names.filter((n) => !SYSTEM.test(n)))
  for await (const { path, rel } of walk(root)) {
    if (!left.size) break
    // 启动器自己当然认得；Node 太大也不会认得
    if (/^Contents\/MacOS\/[^/]+$|(^|\/)Helpers\/node$/.test(rel) || !/\.m?js$|(^|\/)(MacOS|Helpers)\/[^./]+$/.test(rel)) continue
    const text = (await readFile(path)).toString('latin1')
    for (const name of [...left]) if (new RegExp(`${name}(?![A-Z0-9_])`).test(text)) left.delete(name)
  }
  return [...left]
}

const LICENSES = ['deepseek-harness', 'cua-driver', 'icon', 'miniskydive', 'node']

/** 别人的代码和图进了包，许可就得跟着走。缺的列出来。 */
export async function checkLicenses(dir) {
  const problems = []
  for (const name of LICENSES) if (!(await stat(join(dir, `${name}.txt`)).catch(() => null))?.size) problems.push(`缺许可 licenses/${name}.txt`)
  return problems
}

// ───────── 名片：Info.plist ─────────

const WHY = {
  DriverInPlace: '没有它，驱动会拷到别处再起，权限记在另一个名字下',
  NSMicrophoneUsageDescription: '少了用途说明，系统不是不问，而是直接把要麦克风的进程杀掉',
  NSSpeechRecognitionUsageDescription: '少了用途说明，系统会直接把进程杀掉',
  NSAppleEventsUsageDescription: '少了用途说明，让没有窗口的应用重新开一个窗口会悄悄失败',
}

/** 名字、标识、版本和 product.json 对不对得上，该有的键有没有。 */
export function checkInfo(plist, product) {
  const problems = []
  const want = {
    CFBundleIdentifier: product.bundleIds.app, CFBundleExecutable: product.name, CFBundleName: product.name, CFBundleDisplayName: product.name,
    CFBundleShortVersionString: product.version, CFBundleVersion: String(product.build), LSMinimumSystemVersion: product.minimumSystem,
    LSUIElement: true, DriverInPlace: true,
  }
  const because = (key) => (WHY[key] ? `（${WHY[key]}）` : '')
  for (const [key, value] of Object.entries(want)) {
    if (plist[key] !== value) problems.push(`Info.plist 的 ${key} ${plist[key] === undefined ? '没有写' : `是 ${plist[key]}`}，应该是 ${value}${because(key)}`)
  }
  for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription', 'NSAppleEventsUsageDescription']) {
    if (!plist[key]) problems.push(`Info.plist 缺 ${key}${because(key)}`)
  }
  return problems
}

// ───────── 签名 ─────────

const AUDIO_INPUT = 'com.apple.security.device.audio-input'
const APPLE_EVENTS = 'com.apple.security.automation.apple-events'
const JIT = 'com.apple.security.cs.allow-jit'
const DEBUGGABLE = 'com.apple.security.get-task-allow'

const DRIVER = 'Contents/Helpers/Hammock Driver.app'
const SHELL = 'Contents/Helpers/hammock-shell'
const AUDIO = 'Contents/Helpers/hammock-audio'
const NODE = 'Contents/Helpers/node'

/** 自己签的那几样（相对应用包的位置）各该是什么样。权限声明要正好是这些，不多也不少。 */
export const expectedSignatures = ({ bundleIds: id }) => [
  { path: '', identifier: id.app, runtime: true, entitlements: [APPLE_EVENTS, AUDIO_INPUT] },
  { path: DRIVER, identifier: id.driver, runtime: true, entitlements: [APPLE_EVENTS] },
  { path: SHELL, identifier: id.shell, runtime: true, entitlements: [] },
  { path: AUDIO, identifier: id.audio, runtime: true, entitlements: [AUDIO_INPUT] },
  { path: NODE, identifier: id.node, runtime: true, entitlements: [JIT] },
]

/** codesign 打印的那几段里，我们关心的。signer 是系统拿来认人的那一样：自签证书的指纹，或者 Developer ID 的团队号。 */
export function parseSignature(details, requirement, entitlements) {
  const adhoc = /^Signature=adhoc$/m.test(details)
  return {
    identifier: details.match(/^Identifier=(.+)$/m)?.[1] ?? null,
    runtime: /flags=0x[0-9a-f]+\([^)]*\bruntime\b/.test(details),
    signer: adhoc ? 'adhoc' : requirement.match(/certificate leaf = H"([0-9a-f]{40})"/)?.[1] ?? requirement.match(/certificate leaf\[subject\.OU\] = "?([A-Z0-9]{10})"?/)?.[1] ?? null,
    entitlements: [...entitlements.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]),
    plainAscii: !/[^\x00-\x7f]/.test(entitlements),
  }
}

async function signature(path) {
  const { stderr: details } = await run('codesign', ['-d', '--verbose=4', path])
  const requirement = await run('codesign', ['-d', '-r-', path])
  const { stdout: entitlements } = await run('codesign', ['-d', '--entitlements', '-', '--xml', path]).catch(() => ({ stdout: '' }))
  return parseSignature(details, requirement.stdout + requirement.stderr, entitlements)
}

/**
 * @param {string} app
 * @param {{ path:string, identifier:string, runtime?:boolean, entitlements?:string[] }[]} expected
 */
export async function checkSignatures(app, expected) {
  const problems = [], warnings = [], signers = new Map(), own = basename(app)
  try {
    await run('codesign', ['--verify', '--strict', '--deep', app])
  } catch (err) {
    problems.push(`签名对不上：${String(err.stderr ?? err.message).replaceAll(app, own).trim().split('\n').slice(0, 3).join('；')}`)
  }
  for (const want of expected) {
    const name = want.path || own
    const got = await signature(join(app, want.path)).catch(() => null)
    if (!got) { problems.push(`${name}：没有签名`); continue }
    const allowed = want.entitlements ?? []
    const wrong = [
      got.identifier !== want.identifier && `标识是 ${got.identifier}，应该是 ${want.identifier}`,
      want.runtime && !got.runtime && '没有强化运行时',
      ...allowed.filter((key) => !got.entitlements.includes(key)).map((key) => `没有 ${key} 这一项`),
      ...got.entitlements.filter((key) => !allowed.includes(key)).map((key) => `多了 ${key} 这一项${key === DEBUGGABLE ? '（别的程序能附着上来，读走内存里的密钥）' : ''}`),
      !got.plainAscii && '权限声明里有中文，系统要求它是纯 ASCII',
      // 系统按“标识 + 证书”认人。这一句不是我们写的那种，重编之后就认不出来了
      !got.signer && '签名要求里没有写证书，重编之后系统会当成新程序',
    ].filter(Boolean)
    if (wrong.length) problems.push(`${name}：${wrong.join('；')}`)
    signers.set(name, got.signer)
  }
  const adhoc = [...signers].filter(([, v]) => v === 'adhoc').map(([k]) => k)
  if (adhoc.length) warnings.push(`临时签名（${adhoc.join('、')}）：能用，但每重编一次系统就当成新程序，权限要重新给。先跑 scripts/setup-signing.sh 再打包`)
  if (new Set(signers.values()).size > 1) problems.push(`几样东西不是同一张证书签的：${[...signers].map(([k, v]) => `${k}=${String(v).slice(0, 8)}`).join('，')}`)
  return { problems, warnings }
}

/** 包里能跑的程序都得在清单上：混进来一个没列的，它的签名和权限就没人查。 */
async function strayPrograms(app, known) {
  const stray = []
  for await (const { path, rel } of walk(app)) {
    if (known.includes(rel) || (await lstat(path)).isSymbolicLink()) continue
    const file = await open(path)
    const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0).finally(() => file.close())
    if (['cffaedfe', 'cafebabe', 'cafebabf'].includes(buffer.toString('hex'))) stray.push(`${rel}：多出来的程序`)
  }
  return stray
}

// ───────── 包里的 Node ─────────

/** 一载入就跑起来的那两个入口。别的一个不落地载：只顺着入口找会漏，有的是用到时才拼出名字来载。 */
const ENTRIES = ['app/host/entry.mjs', 'app/host/settings.mjs']

/** 用包里的 Node 和启动器会给的参数，把主机的模块真的载一遍（load-host.mjs）。只许它读包里的文件：不起主机，不读用户的设置。 */
export async function checkNode(node, flags, resources) {
  const root = await realpath(resources), loader = join(import.meta.dirname, 'load-host.mjs'), modules = []
  for await (const { path, rel } of walk(root)) if (/^(?:app\/)?host\/.*\.mjs$/.test(rel) && !ENTRIES.includes(rel)) modules.push(path)
  try {
    const { stdout } = await run(node, [...flags, '--permission', `--allow-fs-read=${root}`, `--allow-fs-read=${loader}`, loader, ...modules], { env: {}, timeout: 60_000 })
    const { version, problems } = JSON.parse(stdout.split('\n').at(-1))
    return { version, problems: problems.map((line) => `Node ${version} 载不进主机：${line.replaceAll(`${root}/`, '')}`) }
  } catch (err) {
    const said = String(err.stderr || err.message)
    return { version: null, problems: [`${NODE}：跑不起来：${(said.match(/^.*(?:Error|Fatal|bad option).*$/m)?.[0] ?? said).trim().slice(0, 200)}`] }
  }
}

// ───────── 整个应用 ─────────

const CONSEQUENCE = {
  HAMMOCK_DRIVER_IN_PLACE: '：驱动会照老样子拷到别处再起，权限记在它自己名下',
}
const plistOf = async (path) => JSON.parse((await run('plutil', ['-convert', 'json', '-o', '-', path])).stdout)

export async function checkApp(app, { who = { home: homedir(), user: userInfo().username }, trial = false } = {}) {
  const problems = [], warnings = []
  const plist = await plistOf(join(app, 'Contents/Info.plist'))
  // 主机读的是包里的这一份，名片也得和它对得上
  const packed = join(app, 'Contents/Resources/packaging/product.json')
  const product = readProduct((await exists(packed)) ? packed : undefined)
  problems.push(...checkInfo(plist, product))

  const signed = await checkSignatures(app, expectedSignatures(product))
  problems.push(...signed.problems)
  warnings.push(...signed.warnings)

  // 这几样要把包里的程序跑起来才知道。签名对不上的一跑就被系统杀掉，还在这台电脑上留一份崩溃记录，所以签名过了才跑
  const launcher = `Contents/MacOS/${plist.CFBundleExecutable}`
  let plan = {}
  if (signed.problems.length) problems.push('签名没过，启动器和 Node 都没有跑：东西齐不齐、主机载不载得进来，签好了再查')
  else {
    // 位置只写在启动器一处，这里问它自己：这个参数只打印打算，不起任何东西
    plan = JSON.parse(await run(join(app, launcher), ['--plan']).then((r) => r.stdout, (err) => err.stdout || 'null')) ?? { broken: true }
    if (plan.broken) problems.push(`${launcher}：跑不起来`)
    for (const path of plan.missing ?? []) problems.push(`缺 ${relative(app, path).startsWith('..') ? path : relative(app, path)}`)
    if (!plan.broken && !plan.onboarding) (trial ? warnings : problems).push('没有引导窗口：别人第一次打开，没有地方填密钥、给权限')
    const node = await checkNode(join(app, NODE), (plan.arguments ?? []).slice(1, -1), join(app, 'Contents/Resources')), locked = readNodeLock().version
    problems.push(...node.problems)
    if (node.version && node.version !== locked) (trial ? warnings : problems).push(`带的是 Node ${node.version}，packaging/node.lock 锁的是 ${locked}`)
  }

  const icon = `Contents/Resources/${plist.CFBundleIconFile}.icns`
  if (!(await stat(join(app, icon)).catch(() => null))?.size) problems.push(`缺图标 ${icon}：访达、引导和“关于”里都会是一张白纸`)
  problems.push(...(await checkImports(join(app, 'Contents/Resources'))))
  problems.push(...(await checkLicenses(join(app, 'Contents/Resources/licenses'))))
  for (const name of await unknownVariables(app, Object.keys(plan.environment ?? {}))) problems.push(`启动器给了 ${name}，包里没有代码认它${CONSEQUENCE[name] ?? ''}`)
  const contents = await checkContents(app, who, { skip: [NODE] })
  problems.push(...contents.problems)

  const programs = { launcher, driver: `${DRIVER}/Contents/MacOS/hammock-driver`, shell: SHELL, audio: AUDIO }
  problems.push(...(await strayPrograms(app, [...Object.values(programs), NODE])))
  for (const [name, path] of Object.entries(programs)) {
    if (await exists(join(app, path))) for (const line of await wrongBuild(name, join(app, path))) problems.push(`${path}：${line}`)
  }

  const driver = await plistOf(join(app, DRIVER, 'Contents/Info.plist')).catch(() => ({}))
  for (const [key, value] of [['CFBundleName', product.name], ['CFBundleShortVersionString', product.version], ['CFBundleVersion', String(product.build)], ['LSMinimumSystemVersion', product.minimumSystem]]) {
    if (driver[key] !== value) problems.push(`${DRIVER} 的 ${key} 是 ${driver[key]}，应该是 ${value}`)
  }
  // 音频进程的名片是编译时嵌进去的：拿旧的一份来打，系统问麦克风时会报出旧名字
  const embedded = (await run('launchctl', ['plist', '__TEXT,__info_plist', join(app, AUDIO)]).catch(() => ({ stdout: '' }))).stdout
  if (!embedded.includes(`"CFBundleIdentifier" = "${product.bundleIds.audio}"`)) problems.push(`${AUDIO}：里面嵌的名片对不上，重新编一次（scripts/build-audio.sh）`)
  return { problems, warnings, files: contents.files }
}

if (isMain(import.meta)) {
  const args = process.argv.slice(2), trial = args.includes('--trial')
  const app = resolve(args.find((arg) => !arg.startsWith('--')) ?? 'dist/Hammock.app')
  if (!(await exists(join(app, 'Contents/Info.plist')))) {
    console.error(`没有 ${app}。先跑 scripts/build-app.sh`)
    process.exit(2)
  }
  const { problems, warnings, files } = await checkApp(app, { trial })
  for (const line of warnings) console.log(`注意：${line}`)
  for (const line of problems) console.log(`✗ ${line}`)
  console.log(`查了 ${files} 个文件：${problems.length ? `${problems.length} 个问题` : '齐全，签名对，没有不该有的内容'}`)
  process.exit(problems.length ? 1 : 0)
}
