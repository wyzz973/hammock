#!/usr/bin/env node
/**
 * 真机核对：整块屏那一组方法（docs/dev/screen.md 第 2 节），一项一项来。
 *
 *   node driver/tools/screen-check.mjs                     只打印要做什么，不连驱动
 *   node driver/tools/screen-check.mjs --go                真的做。用户在场、屏幕解了锁再跑
 *   node driver/tools/screen-check.mjs --go --only look,front
 *   node driver/tools/screen-check.mjs --go --save <目录>   第一眼的图存下来（缺省不存：图里是用户的东西）
 *
 * 用 HAMMOCK_HELPER_PATH 指的驱动，没指就用 driver/bin/ 里的。
 * 只报条数、毫秒和对不对，不打印屏幕上的字。Ctrl-C 随时停，按着的键马上松开。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NativeHelperClient } from '../../host/native/native-helper.mjs'

const EDITOR = 'com.apple.TextEdit'
export const LINE = '你好，Hammock 在试打字：hello 123，下午三点见'
const WORDS = '下午三点'
const LOOKS = 20

const ms = (n) => `${n.toFixed(1)} 毫秒`
const spread = (times) => { const s = [...times].sort((a, b) => a - b); return `中位 ${ms(s[s.length >> 1])}、最慢 ${ms(s.at(-1))}` }
const near = (a, b, slack = 2) => Math.abs(a.x - b.x) <= slack && Math.abs(a.y - b.y) <= slack
function need(ok, message) { if (!ok) throw new Error(message) }

/** `asked`：会响、会动到正在放的东西，要用 --only 点名才做。 */
export const ITEMS = [
  {
    id: 'look',
    what: `看整块屏：第一眼，再带图、不带图各看 ${LOOKS} 次，量时间`,
    async run({ timed, save }) {
      const [first, opened] = await timed('lookScreen', {})
      need(first.image?.data, '回来的没有图')
      const { image, display } = first, looks = [], bare = []
      for (let i = 0; i < LOOKS; i++) {
        looks.push((await timed('lookScreen', {}))[1])
        bare.push((await timed('lookScreen', { image: false }))[1])
      }
      if (save) { await mkdir(save, { recursive: true }); await writeFile(join(save, 'look.jpg'), Buffer.from(image.data, 'base64')) }
      return `第一眼 ${ms(opened)}；屏 ${display.width}×${display.height}，${display.scale} 倍，图 ${image.width}×${image.height}、${Math.round(image.data.length * 0.75 / 1024)} KB；` +
        `之后带图${spread(looks)}，不带图${spread(bare)}；看得见 ${first.windows.length} 个窗口${save ? '；图存好了' : ''}`
    },
  },
  {
    id: 'front',
    what: '读最前面窗口的控件 5 次，再问一下鼠标底下是什么。只报条数、种类和时间',
    async run({ ask, timed }) {
      const times = []
      let got
      for (let i = 0; i < 5; i++) { const [reply, took] = await timed('frontElements', {}); got = reply; times.push(took) }
      const { cursor } = await ask('lookScreen', { image: false })
      const [under, took] = await timed('elementAt', { x: cursor.x, y: cursor.y })
      need(got.hidden || got.elements.length + got.texts.length > 0, '一条都没读到。最前面的应用可能不给控件，换访达、Safari 再试')
      return `${got.hidden ? '不许看的应用，没有读' : `${got.elements.length} 个控件、${got.texts.length} 段字`}${got.truncated ? '（没读全）' : ''}${got.loading ? '（网页还在加载）' : ''}，${spread(times)}；` +
        `鼠标底下是 ${under.element?.role ?? '认不出的东西'}，${ms(took)}`
    },
  },
  {
    id: 'mouse',
    what: '鼠标挪开 40 点，再挪回原处',
    async run({ ask }) {
      const home = await place(ask)
      const there = await ask('screenInput', { do: 'move', x: home.x + home.away * 40, y: home.y, durationMs: 200 })
      const seen = (await ask('lookScreen', { image: false })).cursor
      const back = await ask('screenInput', { do: 'move', x: home.x, y: home.y, durationMs: 200 })
      need(near(seen, { x: home.x + home.away * 40, y: home.y }), '鼠标没停在说好的地方（用户正好也在动的话，再跑一次）')
      need(near((await ask('lookScreen', { image: false })).cursor, home), '没有挪回原处（用户正好也在动的话，再跑一次）')
      return `挪过去用了 ${there.at - there.from} 毫秒，挪回来 ${back.at - back.from} 毫秒，停得准`
    },
  },
  {
    id: 'stop',
    what: '让鼠标慢慢挪，0.3 秒后叫停，看多久停住；再放回原处',
    async run({ client, ask, sleep }) {
      const home = await place(ask)
      const moving = ask('screenInput', { do: 'move', x: home.x + home.away * 200, y: home.y, durationMs: 3000 }).then(() => '走完了', (err) => err.code)
      await sleep(300)
      const stopped = await client.stop()
      const outcome = await moving
      await ask('screenInput', { do: 'move', x: home.x, y: home.y })
      need(outcome === 'NATIVE_STOPPED', `没停住：${outcome}`)
      return `${ms(stopped.roundTripMs)} 停住`
    },
  },
  {
    id: 'type',
    what: '打开文本编辑，新开一篇空白文稿，点一下、打一行中英混排的字，读回来对一遍，再找其中几个字在哪儿；然后删掉，换回原来的窗口。先切到拼音输入法再跑，才试得出它不碍事',
    async run({ ask, timed, sleep }) {
      const before = await ask('lookScreen', { image: false })
      const only = { onlyBundleIds: [EDITOR] }
      const press = (key, ...modifiers) => ask('screenInput', { do: 'key', key, modifiers, ...only })
      const [opened, tOpen] = await timed('openForward', { app: EDITOR, ...only })
      need(opened.front, '文本编辑没到最前面，没有打字')
      const old = (await ask('frontElements', {})).windowId
      await press('n', 'command')
      // 只往新开的、空的那一篇里打：别的都可能是用户的稿子。
      let paper = null
      for (let i = 0; i < 30 && !paper; i++) {
        await sleep(100)
        const got = await ask('frontElements', {})
        const area = got.elements.find((e) => e.role === 'AXTextArea')
        // 读不出来是 null，那不等于空的
        if (got.pid === opened.pid && got.windowId !== old && area?.value === '') paper = { windowId: got.windowId, area }
      }
      need(paper, '没等到一篇新的空白文稿，没有打字')

      const still = await ask('lookScreen', { image: false, quietMs: 200, timeoutMs: 2000 })
      const [x, y, w, h] = paper.area.bounds
      await ask('screenInput', { do: 'click', x: x + w / 2, y: y + Math.min(h / 2, 60), expect: { seq: still.seq }, ...only })
      const typed = await ask('screenInput', { do: 'type', text: LINE, ...only })
      const seen = await ask('lookScreen', { image: false, after: typed.from, quietMs: 120, timeoutMs: 2000, since: still.seq })
      need(seen.changed?.share > 0, '打完了，画面没变')
      const now = await ask('frontElements', {})
      need(now.windowId === paper.windowId, '打字的工夫别的窗口跑到了前面，后面的没做')
      const text = now.elements.find((e) => e.role === 'AXTextArea')?.value
      need(text === LINE, `打的是“${LINE}”，读回来是“${text}”`)
      const [found, tFound] = await timed('locateText', { text: WORDS, timeoutMs: 1500 })
      const [fx, fy, fw, fh] = found.rects[0] ?? []
      need(found.rects.length === 1 && fx >= x - 2 && fy >= y - 2 && fx + fw <= x + w + 2 && fy + fh <= y + h + 2, '没找到刚打的那几个字')

      // 全选和删除落在哪一篇上，就看那一刻谁在最前面：每一下之前都再认一次，不是这一篇就不碰。
      const mine = async () => need((await ask('frontElements', {})).windowId === paper.windowId, '最前面换了别的文稿，刚打的字没有删，留在那篇新文稿里')
      await mine()
      await press('a', 'command')
      await mine()
      await press('delete')
      const back = before.front?.windowId ? await ask('raiseWindow', { windowId: before.front.windowId }) : null
      return `打开 ${ms(tOpen)}（${opened.launched ? '刚启动' : '本来就开着'}），打字 ${typed.at - typed.from} 毫秒，从第一个字到画面停 ${Math.round(seen.at - typed.from)} 毫秒，读回来一字不差；` +
        `找字用${found.via === 'ax' ? '控件' : '认字'}，${ms(tFound)}；${back?.front ? '原来的窗口拿回来了' : '原来的窗口没拿回来'}。那篇空白文稿留着，自己关`
    },
  },
  {
    id: 'watch',
    what: '听 6 秒键鼠：先自己挪一下（不该算），再请用户动动鼠标、在桌面空白处点一下。只数次数，不知道按了哪个键',
    async run({ client, ask, sleep, say }) {
      const heard = {}
      const off = client.onEvent((e) => { if (e.event === 'user.input') heard[e.kind] = (heard[e.kind] ?? 0) + 1 })
      try {
        await ask('watchInput', { on: true })
        const home = await place(ask)
        await ask('screenInput', { do: 'move', x: home.x + home.away * 60, y: home.y, durationMs: 200 })
        await ask('screenInput', { do: 'move', x: home.x, y: home.y, durationMs: 200 })
        await sleep(200)
        need(!Object.keys(heard).length, '自己挪鼠标也被当成用户的了（用户正好在动的话，再跑一次）')
        say('  请动动鼠标，再在桌面空白处点一下（6 秒）')
        await sleep(6000)
      } finally { off(); await ask('watchInput', { on: false }).catch(() => {}) }
      need(heard.move && heard.click, `没听全：${JSON.stringify(heard)}`)
      return `听到 ${Object.entries(heard).map(([kind, n]) => `${kind} ${n} 次`).join('、')}`
    },
  },
  {
    id: 'volume',
    what: '读一下现在的音量，不改',
    async run({ timed }) {
      const [now, took] = await timed('systemVolume', {})
      return `音量 ${Math.round(now.volume * 100)}${now.muted ? '，静音着' : ''}，${ms(took)}`
    },
  },
  {
    id: 'sound',
    asked: true,
    what: '音量调低一格再调回来，播放键按两下（没在放东西时，可能会打开“音乐”）',
    async run({ ask, sleep }) {
      const before = await ask('systemVolume', {})
      const lower = await ask('systemVolume', { step: -1 / 16 })
      const back = await ask('systemVolume', { set: before.volume, muted: before.muted })
      need(before.volume === 0 || lower.volume < before.volume, '音量没降下去')
      need(Math.abs(back.volume - before.volume) < 0.03 && back.muted === before.muted, '音量没调回来')
      await ask('screenInput', { do: 'key', key: 'playpause' })
      await sleep(800)
      await ask('screenInput', { do: 'key', key: 'playpause' })
      return `音量 ${Math.round(before.volume * 100)} → ${Math.round(lower.volume * 100)} → ${Math.round(back.volume * 100)}；播放键按了两下，有没有停一下再接着放，请用户看`
    },
  },
]

/** 鼠标现在在哪儿，往哪边挪不会碰到屏幕边。 */
async function place(ask) {
  const { cursor, display } = await ask('lookScreen', { image: false, display: 'cursor' })
  return { ...cursor, away: cursor.x + 220 < display.x + display.width ? 1 : -1 }
}

/**
 * 一项一项做，哪一项不行就说哪一项，接着做下一项。
 * @returns {Promise<number>} 几项没过
 */
export async function check(client, items, { say = console.log, save = null, sleep = (n) => new Promise((r) => setTimeout(r, n)), signal } = {}) {
  const ask = (method, params) => client.request(method, params, { signal, timeoutMs: (params.timeoutMs ?? 0) + 8000 })
  const timed = async (method, params) => { const t = performance.now(); const reply = await ask(method, params); return [reply, performance.now() - t] }
  let failed = 0
  for (const item of items) {
    if (signal?.aborted) break
    try { say(`✔ ${item.id}：${await item.run({ client, ask, timed, sleep, say, save })}`) } catch (err) {
      failed++
      say(`✘ ${item.id}：${err.code === 'PERMISSION_DENIED' ? `没有权限（${err.details?.permission ?? '录屏或辅助功能'}）` : err.rawMessage ? `${err.code} ${err.rawMessage}` : err.message}`)
    }
  }
  return failed
}

function options(args) {
  const picked = { go: false, only: null, save: null }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--go') picked.go = true
    else if (args[i] === '--only' && args[i + 1]) picked.only = args[++i].split(',')
    else if (args[i] === '--save' && args[i + 1]) picked.save = args[++i]
    else throw new Error(`不认得 ${args[i]}；只有 --go、--only、--save`)
  }
  const unknown = picked.only?.filter((id) => !ITEMS.some((item) => item.id === id)) ?? []
  if (unknown.length) throw new Error(`没有这一项：${unknown.join('、')}。有的是 ${ITEMS.map((item) => item.id).join('、')}`)
  return { ...picked, items: ITEMS.filter((item) => (picked.only ? picked.only.includes(item.id) : !item.asked)) }
}

async function main() {
  const { go, items, save } = options(process.argv.slice(2))
  const helperPath = process.env.HAMMOCK_HELPER_PATH || fileURLToPath(new URL('../bin/Hammock Driver.app/Contents/MacOS/hammock-driver', import.meta.url))
  if (!go) {
    console.log(`驱动：${helperPath}\n要做这几项：`)
    for (const item of items) console.log(`  ${item.id.padEnd(7)}${item.what}`)
    for (const item of ITEMS) if (item.asked && !items.includes(item)) console.log(`  （${item.id}：${item.what}。要点名才做：--only ${item.id}）`)
    console.log('没有 --go，什么都没做。')
    return
  }
  const client = new NativeHelperClient({ helperPath }), abort = new AbortController()
  process.once('SIGINT', () => { abort.abort(); void client.stop().catch(() => {}).finally(() => { client.close(); process.exit(130) }) })
  try {
    await client.ensureConnected()
    need(client.supports('screen'), '这个驱动没有整块屏那一组方法')
    const failed = await check(client, items, { save, signal: abort.signal })
    console.log(failed ? `${failed} 项没过` : '全过')
    process.exitCode = failed ? 1 : 0
  } finally { client.close() }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((err) => { console.error(err.message); process.exitCode = 2 })
