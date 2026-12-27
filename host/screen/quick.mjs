/**
 * 几句最常说的，本机自己就认得出来，不用等模型（它要半秒到一秒）：打开应用、点一个看得见的按钮、勾选、往下滚、撤销、返回、调音量、切歌。
 *
 * 听话用的是 host/actions/short-commands.mjs 那一套：整段都对得上、界面上只有一个叫这个名字的才算。
 * 拿不准一律交给模型：认错比慢一点糟得多。认出来的变成和模型写的一样的指令，走同一道闸门、同一双手。
 */
import { hasCorrection, splitClauses } from '../core/clauses.mjs'
import { readNumber } from '../core/numbers.mjs'
import { parseShortCommand, resolveShortCommand } from '../actions/short-commands.mjs'
import { findByName, viewOf } from './aim.mjs'

const BROWSERS = new Set([
  'com.apple.Safari', 'com.apple.SafariTechnologyPreview', 'com.google.Chrome', 'com.google.Chrome.canary', 'org.chromium.Chromium', 'org.mozilla.firefox',
  'com.microsoft.edgemac', 'company.thebrowser.Browser', 'company.thebrowser.dia', 'com.brave.Browser', 'com.operasoftware.Opera', 'com.vivaldi.Vivaldi',
])
const HEAD = /^(?:[\s,，、]|请|麻烦(?:你|您)?|帮我|给我|先|再|然后|接着|那就|嗯|呃|好的?|please\s)*/i
const TAIL = /(?:[\s,，。.!！、]|吧|一下)+$/
/** 打开的多半不是应用：某个文件、某一页、说了“的”“里”的。应用有没有、叫什么，驱动自己会对，对不上再问模型。 */
const NOT_APP = /[的里这那第和跟把给]|(?:文件夹?|链接|窗口|标签页?|网页|网站|页面|菜单|开关)$/
const OPEN = /^(?:打开|启动|切换?到|切回到?|open\s|launch\s|switch to\s)\s*(.{2,20})$/i
const IN_BROWSER = [
  [/^(?:返回|后退|退回去|回去|返回上一页|回到?上一页|退回上一页|go back)$/i, '['],
  [/^(?:前进|go forward)$/i, ']'],
  [/^(?:刷新|重新加载)(?:页面|网页|这一页)?$/, 'r'],
  [/^新(?:建|开)(?:一?个)?(?:标签页?|页面)$/, 't'],
]
/** “音量调到三十”“把声音调到百分之五十”。 */
const VOLUME_TO = /^(?:把)?(?:电脑的?|系统的?)?(?:音量|声音)(?:调|开|改|设)?(?:到|成|为)?(?:百分之)?([\d.]+|[零一二两三四五六七八九十百]+)(?:%|％)?$/
const VOLUME = [
  [/^(?:把)?(?:音量|声音)(?:再)?(?:调|开|放|弄)?(?:大|高)(?:一?点儿?|一些)?$|^(?:再)?大声(?:一?点儿?|一些)?$|^volume up$/i, 'up'],
  [/^(?:把)?(?:音量|声音)(?:再)?(?:调|开|放|弄)?(?:小|低)(?:一?点儿?|一些)?$|^(?:再)?小声(?:一?点儿?|一些)?$|^volume down$/i, 'down'],
  [/^(?:取消|解除|关掉|关闭)静音$|^unmute$/i, 'unmute'],
  [/^(?:打开|开启|调成|设成)?静音$|^(?:把)?声音关(?:掉|了|上)?$|^mute$/i, 'mute'],
]
const MEDIA = [
  [/^(?:暂停|停止)(?:播放|音乐|放歌|视频|歌)$|^(?:继续|开始)(?:播放|放歌)$|^(?:pause|resume) (?:the )?(?:music|video|song)$/i, 'playpause'],
  [/^(?:放|切到?|播放?)?下一[首曲]歌?$|^切歌$|^换(?:一)?首(?:歌)?$|^next (?:song|track)$/i, 'next'],
  [/^(?:放|切到?|播放?)?上一[首曲]歌?$|^previous (?:song|track)$/i, 'previous'],
]
const WIPE = /^(?:把)?(?:你?画的|圈|线|标注|标记)?(?:都|全)?(?:擦掉|清掉|擦了|清除|去掉)(?:标注|标记|画的)?$/

/** 滚一下是最前面那个窗口的六成高；“一点”是一小截；说了几行就是几行。 */
function scrolled(lines, look) {
  const size = Math.abs(lines)
  if (size > 60) return null // 一直滚到头：看着画面滚
  const { scale = 1 } = { scale: look.picture ? look.picture.width / look.display.width : 1 }
  const points = size === 10 ? Math.round((look.front?.height ?? look.display.height) * 0.6) : size === 3 ? 160 : size * 20
  return Math.round(points * scale)
}

/** 一段话。@returns {{commands:Object[], switches?:boolean}|null} */
function one(said, look, view, inks) {
  const text = String(said).normalize('NFKC').replace(HEAD, '').replace(TAIL, '').trim()
  const app = OPEN.exec(text)?.[1].replace(/^["“「『]|["”」』]$/g, '').trim()
  // 界面上正好有个叫这个名字的：说的是它还是应用，本机分不清
  if (app) return NOT_APP.test(app) || findByName(app, look) ? null : { commands: [{ verb: 'open', app, line: `open "${app}"` }], switches: true }
  const level = VOLUME_TO.exec(text)
  const to = level ? Number(readNumber(level[1]) ?? NaN) : VOLUME.find(([re]) => re.test(text))?.[1]
  if (typeof to === 'string' || (typeof to === 'number' && to >= 0 && to <= 100)) return { commands: [{ verb: 'volume', to, line: `volume ${to}` }] }
  if (inks && WIPE.test(text)) return { commands: [{ verb: 'clear', line: 'clear' }] }

  const got = resolveShortCommand(parseShortCommand(said), view)
  if (got) {
    const commands = []
    let lines = 0
    for (const { kind, target, args } of got) {
      const el = target ? view.elements.find((e) => e.id === target.element) : null
      if (kind === 'key') commands.push({ verb: 'press', key: args.key, modifiers: args.modifiers, times: 1, line: `press ${[...args.modifiers.map((m) => (m === 'command' ? 'cmd' : m)), args.key].join('+')}` })
      else if (kind === 'scroll') lines += args.dy
      else if (!el || el.enabled === false || !el.bounds) return null
      else if (kind === 'click' || (kind === 'set_value' && typeof el.checked === 'boolean' && el.checked !== (args.value === 'on'))) {
        const name = String(el.label || el.value || '').slice(0, 40)
        commands.push({ verb: 'click', target: { id: el.id, ...(name ? { name } : {}) }, button: 'left', count: 1, line: `click ${name ? `"${name}"` : ''}#${el.id}` })
      } else return null
    }
    if (lines) {
      const dy = scrolled(lines, look)
      if (!dy) return null
      commands.push({ verb: 'scroll', dx: 0, dy: Math.sign(lines) * dy, line: `scroll ${lines > 0 ? 'down' : 'up'} ${dy}` })
    }
    return commands.length ? { commands, switches: commands.some((c) => c.verb === 'click') } : null
  }
  const media = MEDIA.find(([re]) => re.test(text))?.[1]
  if (media) return { commands: [{ verb: 'press', key: media, modifiers: [], times: 1, line: `press ${media}` }] }
  const key = BROWSERS.has(look.front?.bundleId) ? IN_BROWSER.find(([re]) => re.test(text))?.[1] : null
  return key ? { commands: [{ verb: 'press', key, modifiers: ['command'], times: 1, line: `press cmd+${key}` }], switches: true } : null
}

/**
 * @param {string} text   他到现在为止说的整句
 * @param {import('./eyes.mjs').Look} look
 * @param {{inks?:number}} [o]   屏幕上画着几样
 * @returns {{commands:Object[], whole:boolean}|null}   whole：整句都在这儿了；false：只认出前面几段，剩下的交给模型
 */
export function quick(text, look, { inks = 0 } = {}) {
  const { clauses } = splitClauses(text, { final: true })
  if (clauses.slice(1).some((c) => hasCorrection(c.text))) return null // “点保存，不对，点置顶”
  const view = viewOf(look)
  const commands = []
  for (const [i, clause] of clauses.entries()) {
    const got = one(clause.text, look, view, inks)
    if (!got) return commands.length ? { commands, whole: false } : null
    commands.push(...got.commands)
    // 做了会换画面的，后面说的要看着新的画面才对得上
    if (got.switches && i < clauses.length - 1) return { commands, whole: false }
  }
  return commands.length ? { commands, whole: true } : null
}
