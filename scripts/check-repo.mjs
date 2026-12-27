#!/usr/bin/env node
/**
 * 提交之前看一遍仓库里有没有不该公开的东西、改名以前的旧名字。只说在哪个文件第几行、是什么，绝不把内容本身打印出来。
 *
 *   node scripts/check-repo.mjs [--skip 路径]…
 *
 * 看的是已经跟踪的文件和下一次 git add 会带进去的文件：
 *   密钥、邮箱、局域网地址、谁的家目录、超过 500 KB 又没写进放行名单（下面的 LARGE）的文件、Markdown 里断了的链接、
 *   旧名字（放行的在下面的 OLD_NAME_STAYS），还有没推上去的提交是不是都用 GitHub 的 noreply 邮箱。
 */
import { execFile } from 'node:child_process'
import { access, readFile, stat } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { dirname, resolve } from 'node:path'
import { promisify } from 'node:util'
import { scanText } from '../app/tools/check-bundle.mjs'
import { ROOT, isMain } from './lib/repo.mjs'

const run = promisify(execFile)
const git = async (root, ...args) => (await run('git', ['-C', root, ...args], { maxBuffer: 1 << 28 })).stdout

const LIMIT = 500_000
/** 超过 LIMIT 也放行的，一个文件一行，只写仓库里非有不可、又压不下来的。推上去以后就算删了，每个人克隆时还是要下载它。 */
const LARGE = []

const SAYS_FAKE = /fake|test|dummy|example|sample|placeholder|redacted|not-?a?-?real|x{6}|0{6}|123456|abcdef/i
/** 真的密钥是一串乱码。写着 fake，或者拆开全是单词的，看得出不是真的。 */
export const looksFake = (token) => SAYS_FAKE.test(token) || token.split(/[-_./:\s"'`=]+/).filter(Boolean).every((part) => /^(?:[a-z]+|[A-Z]+|[A-Z][a-z]+|\d{1,4})$/.test(part))

const NOBODY = new Set(['someone', 'other', 'example', 'zhang3', 'me', 'you', 'name', 'user', 'username', 'test', 'Shared'])

/** 一份文本里不该公开的：[{ line, kind }]。 */
export function scanSource(text, who = {}) {
  const found = scanText(text, { ...who, fine: looksFake })
  text.split('\n').forEach((line, i) => {
    if ([...line.matchAll(/\/Users\/([A-Za-z0-9._-]+)/g)].some(([, name]) => !NOBODY.has(name)) && !found.some((f) => f.line === i + 1)) found.push({ line: i + 1, kind: '某个人的家目录' })
  })
  return found.sort((a, b) => a.line - b.line)
}

/** Markdown 里指到仓库里别的文件的链接：[{ line, target }]。代码块里的不算。 */
export function localLinks(text) {
  const links = []
  let fenced = false
  text.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return }
    if (fenced) return
    const plain = line.replace(/`[^`]*`/g, '')
    for (const [, a, b] of plain.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|(?:src|href)="([^"]+)"/g)) {
      const target = (a ?? b).replace(/[#?].*$/, '')
      if (target && !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(target)) links.push({ line: i + 1, target: decodeURI(target) })
    }
  })
  return links
}

/** 这个应用原来叫 Skydive，驱动原来在 dsh-native/ 下，程序叫 dsh-cua-native。 */
const OLD_NAME = /skydive|dsh-native|dsh-cua-native/i
/** 别人的项目和它们的文件，名字里也有这个词。 */
const OTHERS = /(?:mini|open)-?skydive\w*|SkydiveMetalInk|OpenAI Skydive/gi
/** 旧名字只许留在这些地方：[哪些文件, 许留什么, 为什么留]。新写的代码用不着它，添一行就要有一句站得住的理由。 */
const OLD_NAME_STAYS = [
  [/^docs\/(articles|reports|research_notes)\//, /.+/g, '写的是 OpenAI 的 Skydive 和开源的同类'],
  [/^(README(\.en)?|docs\/ARCHITECTURE|docs\/UX)\.md$/, /Skydive(?![\w.])/g, '拿 OpenAI 的 Skydive 作比'],
  [/^docs\/dev\/product-contract\.md$/, /.+/g, '写着旧名字怎么退场、哪几样留着'],
  [/^\.gitignore$/, /^dsh-native\/.+/g, '改名以前的应用还在用硬盘上的这几个目录，不许变成要提交的'],
  [/^scripts\/uninstall(\.test\.mjs|\.sh)$/, /.+/g, '认得出改名以前的应用，才卸得掉它'],
  [/^packaging\/README\.md$/, /--skydive/g, '同上，说的是那个参数'],
  [/^(app\/Sources\/AppCore\/Product|app\/Tests\/AppCoreTests\/SmallPartsTests)\.swift$/, /"Skydive"|ai\.skydive\.app|Support\/Skydive\/app\.lock/g, '不许和改名以前的应用一起开着'],
  [/^host\/core\/product(\.test)?\.mjs$/, /ai\.skydive\.app/g, '改名以前的应用，它的窗口也不给模型看'],
  [/^(host\/models\/(vendors\.json|test\/providers\.test\.mjs)|bench\/screen\/run\.mjs)$/, /SKYDIVE_PROXY_(KEY_|BASE_URL)/g, '用户自己写在 secrets.env 里的，照样认'],
  [/^(host\/settings\/(paths|old-settings\.test)\.mjs|app\/host\/settings\.test\.mjs|app\/Tests\/AppCoreTests\/WholeApp\.swift)$/, /skydive/g, '改名以前的设置目录，引导里问一句要不要带过来'],
  [/^scripts\/test(-entry\.test\.mjs|\.sh)$/, /SKYDIVE(?=[)_])/g, '跑测试之前，用户环境里旧名字的也要清掉'],
  [/^shell\/Sources\/HammockShell\/Mechanics\/WindowServer\.swift$/, /dsh-native\/cua-animations\/macos\/WindowFeedback\.swift/g, '改写自 DeepSeek Harness 的文件，出处照抄'],
  [/^scripts\/check-repo(\.test)?\.mjs$/, /.+/g, '就是这条规矩自己'],
]
/** 一份文件里不该再有的旧名字在第几行，路径里带着的算第 0 行。 */
export function oldNames(file, text) {
  const fine = [OTHERS, ...OLD_NAME_STAYS.filter(([files]) => files.test(file)).map(([, stays]) => stays)]
  return [file, ...text.split('\n')].flatMap((line, i) => (OLD_NAME.test(fine.reduce((rest, stays) => rest.replace(stays, ''), line)) ? [i] : []))
}

const noreply = (email) => /@users\.noreply\.github\.com$|^noreply@github\.com$/.test(email)

export async function checkRepo(root = ROOT, { skip = [], large = LARGE, who = { home: homedir(), user: process.env.CI ? undefined : userInfo().username } } = {}) {
  const problems = [], warnings = []
  const listed = (await git(root, 'ls-files', '-co', '--exclude-standard', '-z')).split('\0')
  const files = [...new Set(listed)].filter((file) => file && !skip.some((prefix) => file === prefix || file.startsWith(`${prefix.replace(/\/$/, '')}/`))).sort()
  for (const file of files) {
    const path = resolve(root, file), info = await stat(path).catch(() => null)
    if (!info?.isFile()) continue // 删掉了还没提交的
    if (info.size > LIMIT && !large.includes(file)) problems.push(`${file}：${Math.round(info.size / 1000)} KB。超过 ${LIMIT / 1000} KB 的先压小；非这么大不可，就写进 scripts/check-repo.mjs 的 LARGE`)
    const bytes = await readFile(path), binary = bytes.subarray(0, 8192).includes(0)
    const text = bytes.toString(binary ? 'latin1' : 'utf8')
    // 图片这类文件压缩过的内容里会碰巧拼出像邮箱的字节，只认密钥和路径
    const found = binary ? scanText(text, { home: who.home, fine: looksFake }).filter((f) => !['邮箱', '局域网地址'].includes(f.kind)) : scanSource(text, who)
    // 许可证里的邮箱是作者自己写上去的
    for (const { line, kind } of found) if (!(kind === '邮箱' && /(^|\/)LICENSE[^/]*$/.test(file))) problems.push(`${file}${binary ? '' : `:${line}`}：${kind}`)
    for (const line of oldNames(file, binary ? '' : text)) problems.push(`${file}${line ? `:${line}` : ''}：改名以前的旧名字`)
    if (/\.md$/i.test(file)) {
      for (const { line, target } of localLinks(text)) {
        const to = target.startsWith('/') ? resolve(root, `.${target}`) : resolve(dirname(path), target)
        if (!(await access(to).then(() => true, () => false))) problems.push(`${file}:${line}：链接指到的 ${target} 不存在`)
      }
    }
  }

  const upstream = (await git(root, 'rev-parse', '--verify', '--quiet', 'origin/main').catch(() => '')).trim()
  if (upstream) {
    const commits = (await git(root, 'log', '--format=%h %ae %ce', 'origin/main..HEAD')).trim().split('\n').filter(Boolean)
    for (const [hash, ...emails] of commits.map((line) => line.split(' '))) if (!emails.every(noreply)) problems.push(`提交 ${hash}：用的不是 GitHub 的 noreply 邮箱，推上去就公开了`)
  }
  const mine = (await git(root, 'config', 'user.email').catch(() => '')).trim()
  if (mine && !noreply(mine)) warnings.push('这个仓库下一次提交会用的邮箱不是 GitHub 的 noreply 地址')
  return { problems, warnings, files: files.length }
}

if (isMain(import.meta)) {
  const args = process.argv.slice(2), skip = args.flatMap((arg, i) => (args[i - 1] === '--skip' ? [arg] : []))
  const { problems, warnings, files } = await checkRepo(ROOT, { skip })
  for (const line of warnings) console.log(`注意：${line}`)
  for (const line of problems) console.log(`✗ ${line}`)
  console.log(`看了 ${files} 个文件：${problems.length ? `${problems.length} 处要处理` : '没有不该公开的东西，也没有旧名字'}`)
  process.exit(problems.length ? 1 : 0)
}
