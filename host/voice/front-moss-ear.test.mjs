/**
 * 只听不说的语音前台接上 MOSS 听写（档案 moss-ear）：真的前台和连接器，假的 MOSS、音频端口、外壳，可控的时钟。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { voiceError } from './connectors/base.mjs'
import { connect } from './connectors/cloud-ear.mjs'
import { FakeLiveEar } from './connectors/testing/fake-live-ear.mjs'
import { listenFront } from './front/testing.mjs'
import { withoutWords } from '../lib/trace.mjs'
import { loadVoiceProfile } from './index.mjs'

/** 用 MOSS 的人看到的六句，一个字都不许变。 */
const CAPTIONS = {
  no_key: '缺少 MOSS 密钥，已切换到本机识别',
  auth: 'MOSS 密钥无效，已切换到本机识别',
  billing: 'MOSS 额度已用尽，已切换到本机识别',
  unreachable: '无法连接 MOSS，已切换到本机识别',
  slow: 'MOSS 响应超时，已切换到本机识别',
}
const BACK = '已切换回 MOSS'

async function rig({ credentials = { apiKey: 'k', baseUrl: 'http://127.0.0.1' }, ...rest } = {}) {
  const profile = await loadVoiceProfile('moss-ear')
  const lives = []
  const asked = []
  const languages = []
  const t = await listenFront({
    profileId: 'moss-ear', profile, ...rest,
    createSession: (id, options) => {
      languages.push(options.language)
      return connect({
        profile, credentials, now: t0now, ...options,
        open: async () => { if (t.offline) throw t.why; lives.push(new FakeLiveEar()); return lives.at(-1) },
        ask: async () => { if (t.offline) throw t.why; asked.push(1); return t.silent ? new Promise(() => {}) : { text: t.second ?? '', seconds: 1 } },
      })
    },
  })
  function t0now() { return t?.clock.now() ?? 1_000_000 }
  const captions = () => t.shown('caption').map((m) => m.text)
  Object.defineProperty(t, 'live', { get: () => lives.at(-1) })
  return Object.assign(t, { lives, asked, languages, captions, offline: false, why: new Error('连不上'), silent: false })
}
const wait = (t, ms) => t.clock.advance(ms)
/** 本机听到一段，停下 0.22 秒后定稿；MOSS 再过 0.4 秒定稿。 */
async function say(t, local, moss = local, turn = String(++say.n)) {
  await t.sound(true)
  await wait(t, 600)
  await t.draft(local.replace(/[。？]$/, ''))
  await wait(t, 400)
  t.live?.starts()
  await t.piece(local)
  await wait(t, 380)
  t.live?.settles(turn, moss)
  await wait(t, 0)
}
say.n = 0

test('交给会话的字是 MOSS 的：本机的只先显示，一个都不交；说完 0.8 秒交整句', async () => {
  const t = await rig()
  await say(t, '把周目也那一行删掉。', '把周牧野那一行删掉。')
  await wait(t, 1000)
  assert.deepEqual(t.timed(), [[600, '召唤'], [1402, '未完[1] 把周牧野那一行删掉，'], [1622, '整句[1] 把周牧野那一行删掉。']])
  assert.deepEqual(t.shown('voice_text').map((m) => [m.text, m.final]), [
    ['把周目也那一行删掉', false], ['把周目也那一行删掉，', false], ['把周牧野那一行删掉，', false], ['把周牧野那一行删掉。', true],
  ])
  assert.deepEqual(t.tracer.of('voice.hearing').map((e) => [e.via, e.text]), [['live', { local: '把周目也那一行删掉。', live: '把周牧野那一行删掉，' }]])
  assert.deepEqual(Object.keys(withoutWords(t.tracer.of('voice.hearing')[0])).filter((k) => !['via', 'ms', 'turnId', 'name', 't'].includes(k)), [], '轨迹不记话的时候，听到的字一个不留')
  assert.deepEqual(t.captions(), [])
  assert.deepEqual(t.languages, ['zh-CN'])
})

test('hint：什么时候给都行，开始听之前给的也算；重开之后还记得', async () => {
  const t = await rig({ open: false })
  t.front.hint(['沈砚秋', '季度复盘 — 已编辑'])
  await t.hello()
  await t.front.startListening()
  await t.clock.flush()
  await say(t, '把沈艳秋删掉。')
  assert.deepEqual(t.live.names, [['沈砚秋']])
  await wait(t, 1000)
  t.front.hint(['陆知遥'])
  await say(t, '转发给陆之遥。')
  assert.ok(t.live.names.at(-1).includes('陆知遥'))
  await wait(t, 1000)
  t.audio.exit()
  await wait(t, 3000)
  assert.equal(t.front.state, 'live')
  t.clear()
  await say(t, '把沈艳秋删掉。')
  assert.ok(t.live.names.at(-1).includes('沈砚秋'))
  await wait(t, 1000)
  assert.match(t.out().at(-1), /^整句.* 把沈砚秋删掉。$/)
})

test('hint：没有在听、别的档案，给了也不出错', async () => {
  const t = await listenFront()
  t.front.hint(['无边记'])
  t.front.hint(null)
  await t.piece('打开无边际。')
  await t.at(2000)
  assert.equal(t.out().at(-1), '整句[1] 打开无边记。', '本机听写也照着写')
})

test('用不了 MOSS：顶上本机的，上一条字幕说明白；接上了再说一声', async () => {
  const t = await rig()
  t.offline = true
  await say(t, '打开日历。')
  await wait(t, 1000)
  assert.deepEqual(t.captions(), [CAPTIONS.unreachable])
  assert.equal(t.out().at(-1), '整句[1] 打开日历。')
  await say(t, '新建一个。')
  await wait(t, 1000)
  assert.equal(t.captions().length, 1, '还是本机的，不重复说')
  assert.equal(t.front.state, 'live', '对话一直开着')
  t.offline = false
  await say(t, '保存一下。')
  await wait(t, 1000)
  assert.deepEqual(t.captions(), [CAPTIONS.unreachable, BACK])
  assert.deepEqual(t.tracer.of('voice.source').map((e) => [e.source, e.why]), [['local', 'unreachable'], ['moss', undefined]])
})

test('音频进程重启之后还是老样子：不再说一遍；这时 MOSS 好了，照样说一声换回来了', async () => {
  const t = await rig()
  t.offline = true
  await say(t, '打开日历。')
  await wait(t, 1000)
  t.audio.exit()
  await wait(t, 3000)
  await say(t, '新建一个。')
  await wait(t, 1000)
  assert.deepEqual(t.captions().filter((x) => /MOSS/.test(x)), [CAPTIONS.unreachable])
  t.offline = false
  t.audio.exit()
  await wait(t, 3000)
  await say(t, '保存一下。')
  await wait(t, 1000)
  assert.deepEqual(t.captions().filter((x) => /MOSS/.test(x)), [CAPTIONS.unreachable, BACK])
})

test('没有密钥：一开始听就说；照本机听写的规矩一段一段地交', async () => {
  const t = await rig({ credentials: null, open: false })
  await t.hello()
  await t.front.startListening()
  await t.clock.flush()
  assert.deepEqual([t.tracer.of('voice.source').map((e) => e.why), t.captions()], [['no_key'], [CAPTIONS.no_key]])
  await t.piece('打开日历')
  assert.equal(t.out().at(-1), '未完[1] 打开日历，')
})

test('密钥不对、余额不足、一直没回音：各说各的', async () => {
  for (const [why, how] of [
    ['auth', { offline: true, why: voiceError('VOICE_AUTH', '不认', { status: 403 }) }],
    ['billing', { offline: true, why: voiceError('VOICE_CONNECT', '没钱', { status: 402 }) }],
    ['slow', { silent: true }],
  ]) {
    const t = Object.assign(await rig(), how)
    await t.sound(true)
    await wait(t, 600)
    await t.draft('打开日历')
    t.live?.starts()
    await t.piece('打开日历。')
    await wait(t, 6000)
    assert.deepEqual([t.tracer.of('voice.source').map((e) => e.why), t.captions()], [[why], [CAPTIONS[why]]])
  }
})

// ───────────── 喊停 ─────────────

test('手上有事时喊“停”：本机听到就停，不等 MOSS', async () => {
  const t = await rig()
  t.state('acting')
  await t.sound(true)
  await wait(t, 500)
  await t.draft('停')
  await t.piece('停。')
  assert.deepEqual(t.out().filter((l) => l !== '召唤'), ['停手[1]', '停'])
  t.live.starts()
  await wait(t, 300)
  t.live.settles('1', 'Ew.')
  await wait(t, 3000)
  assert.deepEqual(t.out().filter((l) => l !== '召唤'), ['停手[1]', '停'], 'MOSS 写成了别的，也不当成新的一件事')
})

test('手上有事时整句是“听一下”：就是“停一下”；定稿了也不当成新的一件事。没有事时照原样交', async () => {
  const busy = await rig()
  busy.state('acting')
  await say(busy, '听一下。')
  busy.state('idle') // 停下来了
  await wait(busy, 3000)
  assert.deepEqual(busy.out().filter((l) => l !== '召唤'), ['停'])
  assert.deepEqual(busy.shown('voice_text').at(-1).text, '停一下。')

  const free = await rig()
  await say(free, '听一下。')
  await wait(free, 3000)
  assert.equal(free.out().at(-1), '整句[1] 听一下。')
})

test('手上有事时，“听一下”夹在别的话里不算停', async () => {
  const t = await rig()
  t.state('acting')
  await say(t, '放这首歌听一下。')
  await wait(t, 1000)
  assert.equal(t.out().at(-1), '整句[1] 放这首歌听一下。')
})
