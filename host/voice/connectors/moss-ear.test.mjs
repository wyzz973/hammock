/**
 * MOSS 听写（档案 moss-ear）：三只耳朵怎么拼成一句话。两条 MOSS 的路都是假的，时间用可控的时钟；真的收发见 moss-ear/*.test.mjs。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVoiceSession, describeVoiceCredentials, loadVoiceProfile } from '../index.mjs'
import { createFakeClock, fakeProfile } from '../testing/fake-session.mjs'
import { voiceError } from './base.mjs'
import { needsCredentials } from './cloud-ear.mjs'
import { TIMING } from './cloud-ear/session.mjs'
import { TURN_END_MS } from './on-device.mjs'
import { FakeLiveEar } from './testing/fake-live-ear.mjs'
import { MossEarSession } from './testing/moss-ear.mjs'

const PROFILE = fakeProfile({ id: 'moss-ear', provider: 'moss', connector: 'cloud-ear', audio: { inputRate: 16000, outputRate: 24000 }, capabilities: { speaks: false } })
const OPEN_MS = 500

/** 一个开着的会话，事件写成一行一条：没定稿的字里用 | 标出到哪儿为止不会再变。 */
function rig({ credentials = { apiKey: 'k', baseUrl: 'http://127.0.0.1' }, ...options } = {}) {
  const clock = createFakeClock(1_000_000)
  const t0 = clock.now()
  const [lives, asks, log] = [[], [], []]
  const t = {
    clock, lives, asks, log,
    /** 下几次连接、转写抛什么错。 */
    refuse: { open: null, ask: null },
    openMs: OPEN_MS,
    get live() { return lives.at(-1) },
    out: () => log.map(([, line]) => line),
    clear: () => { log.length = 0 },
    at: () => clock.now() - t0,
  }
  const session = t.session = new MossEarSession({
    profile: PROFILE, credentials, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, ...options,
    open: ({ signal }) => new Promise((resolve, reject) => {
      const live = new FakeLiveEar()
      lives.push(live)
      signal.addEventListener('abort', () => { live.aborted = true; reject(voiceError('VOICE_CONNECT', '取消了', { aborted: true })) })
      clock.setTimeout(() => (t.refuse.open ? reject(t.refuse.open) : resolve(live)), t.openMs)
    }),
    ask: ({ pcm, names, signal }) => new Promise((resolve, reject) => {
      const one = { frames: pcm.length / 640, names, aborted: false, says: (text) => { resolve({ text, seconds: pcm.length / 32000 }); return clock.flush() }, fails: (err) => { reject(err); return clock.flush() } }
      signal.addEventListener('abort', () => { one.aborted = true; reject(signal.reason) })
      asks.push(one)
      if (t.refuse.ask) reject(t.refuse.ask)
    }),
  })
  const put = (line) => log.push([t.at(), line])
  session.on('user_speech', (p) => put(p.phase === 'start' ? '开口' : '停口'))
  session.on('user_text', (p) => put(p.final ? `定稿${p.turnId} ${p.text}` : `听到${p.turnId} ${p.text.slice(0, p.stable)}|${p.text.slice(p.stable)}`))
  session.on('user_turn', (p) => put(`说完${p.turnId} ${p.text}`))
  session.on('clipped', () => put('没听全'))
  session.on('source', (p) => put(`来源 ${p.source}${p.why ? ` ${p.why}` : ''}`))
  session.on('error', (p) => put(`出错 ${p.code}${p.fatal ? '（要命的）' : ''}`))
  session.on('close', () => put('关了'))
  t.ears = []
  t.usage = []
  session.on('ear', (p) => t.ears.push(p))
  session.on('usage', (p) => t.usage.push(p))
  let frame = 0
  let n = 0
  /** 过去这么久，麦克风一直在送。 */
  t.pass = async (ms) => { for (let i = 0; i < ms; i += 20) { const pcm = Buffer.alloc(640); pcm.writeUInt16LE(++frame, 0); session.appendAudio(pcm); await clock.advance(20) } }
  t.frame = () => frame
  t.sound = (on) => session.speaking(on)
  t.draft = (text) => session.heard({ n, text, final: false })
  /** 停下（音频进程等满 0.2 秒才说），本机定稿这一段。 */
  t.piece = async (text) => { await t.pass(200); session.speaking(false); await t.pass(20); session.heard({ n: n++, text, final: true }) }
  t.skip = () => { n++ }
  /** 说一段：开口，过一会儿本机有字，停下，本机定稿。 */
  t.say = async (text, ms = 1000) => {
    session.speaking(true)
    await t.pass(Math.min(600, ms))
    t.draft(text.replace(/[。？]$/, ''))
    await t.pass(ms - 600)
    await t.piece(text)
  }
  /** 从本机定稿到算说完。 */
  t.rest = () => t.pass(TURN_END_MS)
  return t
}
const finals = (t) => t.out().filter((l) => /^(?:定稿|说完|来源|没听全)/.test(l))

// ───────────── 什么时候连、什么时候送 ─────────────

test('没人说话：一帧都不送，也不连；敲一下键盘不够长', async () => {
  const t = rig()
  await t.pass(3000)
  t.sound(true)
  await t.pass(220)
  t.sound(false)
  await t.pass(5000)
  assert.equal(t.lives.length, 0)
  assert.deepEqual(t.out(), [])
})

test('响了一阵、没有字：先连上但一帧都不送，看清楚不是说话就断开；之后五分钟内不再抢先连', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(1000)
  t.sound(false)
  await t.pass(1400)
  assert.equal(t.lives.length, 1)
  assert.equal(t.live.closed, false)
  await t.pass(200)
  assert.equal(t.live.closed, true)
  assert.deepEqual(t.live.frames, [])
  t.sound(true)
  await t.pass(5000)
  assert.equal(t.lives.length, 1)
  t.draft('打开') // 真有字了照样连
  assert.equal(t.lives.length, 2)
  // 过了五分钟，又可以抢先连
  const later = rig()
  later.sound(true); await later.pass(1000); later.sound(false); await later.pass(TIMING.noiseMs); await later.clock.advance(TIMING.deafMs)
  later.sound(true); await later.pass(300)
  assert.equal(later.lives.length, 2)
})

test('一直响着、一直没有字（放着音乐）：四秒就断开', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(TIMING.humMs - 100)
  assert.equal(t.live.closed, false)
  await t.pass(200)
  assert.equal(t.live.closed, true)
  assert.deepEqual(t.live.frames, [])
})

test('听出字来：从一秒半之前补起，一帧不落、一帧不重，一直送到说完', async () => {
  const t = rig()
  await t.pass(3000)
  t.sound(true)
  await t.pass(800)
  assert.deepEqual(t.live.frames, [])
  t.draft('打开')
  const first = t.frame() - TIMING.ringMs / 20 + 1
  await t.pass(600)
  t.live.starts()
  t.live.hears('1', '打开')
  await t.piece('打开日历。')
  await t.pass(400)
  t.live.settles('1', '打开日历。')
  await t.pass(200)
  assert.equal(finals(t).at(-1), '说完1 打开日历。')
  const last = t.frame()
  assert.deepEqual(t.live.frames.filter(Boolean), Array.from({ length: last - first + 1 }, (_, i) => first + i))
  const sent = t.live.frames.length
  await t.pass(1000)
  assert.equal(t.live.frames.length, sent, '说完了就不送了')
})

test('说全了的一段停住：马上补 0.6 秒安静，逼它定稿，说到一半就交出去；没说全的不逼', async () => {
  const t = rig()
  const hushes = () => t.live.frames.filter((f, i, all) => f === 0 && all[i - 1] !== 0).length
  t.sound(true)
  await t.pass(700)
  t.draft('打开无边际')
  await t.pass(200)
  await t.piece('打开无边际，')
  t.live.starts()
  assert.equal(t.live.frames.filter((f) => f === 0).length, 30)
  t.sound(true)
  await t.pass(150)
  t.live.settles('1', '打开无边记，') // 他已经接着说了
  assert.equal(t.out().at(-1), '听到1 打开无边记，|')
  t.draft('把')
  await t.pass(200)
  await t.piece('把')
  await t.pass(300)
  assert.equal(hushes(), 1, '停在“把”上：多半在想词')
  t.sound(true)
  t.live.starts()
  await t.pass(900)
  t.draft('圣诞树删掉')
  await t.pass(200)
  await t.piece('圣诞树删掉。')
  assert.equal(hushes(), 2)
  t.live.settles('2', '把圣诞树删掉。')
  await t.rest()
  assert.equal(hushes(), 2, '补过了，说完时不再补')
  assert.equal(finals(t).at(-1), '说完1 打开无边记，把圣诞树删掉。')
})

test('逼它定稿之后，它没定稿的字从头再报一遍：不当成又说了一遍；真正多出来的才要', async () => {
  const t = rig()
  await t.say('把状态筛选切到待审批，', 2000)
  t.live.starts()
  t.live.settles('1', '把状态筛选切到待审批。')
  t.sound(true)
  t.live.starts()
  await t.pass(600)
  t.draft('勾选周牧野和')
  const seen = (text) => { t.live.hears('2', text); return t.out().at(-1) }
  assert.equal(seen('把状态筛'), '听到1 把状态筛选切到待审批，|勾选周牧野和')
  assert.equal(seen('把状态筛选切到待审批'), '听到1 把状态筛选切到待审批，|勾选周牧野和')
  assert.equal(seen('把状态筛选切到待审批，勾选周目'), '听到1 把状态筛选切到待审批，|勾选周目野和')
  assert.equal(seen('勾选周牧野'), '听到1 把状态筛选切到待审批，|勾选周牧野和')
})

test('MOSS 的字和本机的接在一个名字中间：照样写对', async () => {
  const t = rig()
  t.session.hint(['沈砚秋'])
  t.sound(true)
  await t.pass(1200)
  t.live.starts()
  t.draft('把沈艳秋删掉')
  t.live.hears('1', '把沈艳')
  assert.equal(t.out().at(-1), '听到1 |把沈砚秋删掉')
})

test('接在一个时刻中间：不留下半截数字', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(1200)
  t.live.starts()
  t.draft('写明天上午 10:00去拿快递')
  t.live.hears('1', '写明天上午十')
  assert.equal(t.out().at(-1), '听到1 |写明天上午十去拿快递')
})

test('没连上的时候一两个字的：去问的时候带着本机听到的', async () => {
  const t = rig()
  t.refuse.open = voiceError('VOICE_CONNECT', '连不上')
  t.sound(true)
  await t.pass(700)
  await t.piece('退出。') // 停下之后才听出来
  assert.deepEqual(t.asks.map((a) => a.names), [['退出']])
})

test('他还在说，MOSS 说定的那一段和本机听的对不上：先不交', async () => {
  const t = rig()
  await t.say('退出，')
  t.live.starts()
  t.sound(true)
  await t.pass(100)
  t.live.settles('1', '贵出，')
  assert.equal(t.out().at(-1), '听到1 |贵出，')
  await t.pass(700)
  t.draft('打开日历')
  await t.piece('打开日历。')
  t.live.starts()
  t.live.settles('2', '打开日历。')
  await t.pass(300)
  assert.deepEqual(t.asks.map((a) => a.aborted), [true])
  await t.rest()
  assert.equal(finals(t).at(-1), '说完1 贵出，打开日历。')
})

test('说完五秒没有下一句就断开，报计了多久的费；五秒之内接着说，还是这条连接', async () => {
  const t = rig()
  for (const [i, text] of ['打开日历。', '新建一个。'].entries()) {
    await t.say(text)
    t.live.starts()
    await t.pass(400)
    t.live.settles(String(i + 1), text)
    await t.pass(3000)
  }
  assert.equal(t.lives.length, 1)
  assert.equal(t.live.closed, false)
  await t.pass(TIMING.lingerMs)
  assert.equal(t.live.closed, true)
  assert.deepEqual(t.usage, [{ final: true, via: 'live', seconds: 3, standby: 1 }])
})

test('一小时里连得太久：改走整段转写，不再连', async () => {
  const t = rig({ timing: { liveMsPerHour: 5000 } })
  await t.say('打开日历。')
  t.live.starts()
  t.live.settles('1', '打开日历。')
  await t.pass(8000)
  await t.say('打开日历。')
  assert.equal(t.lives.length, 1)
  await t.asks[0].says('打开日历。')
  await t.rest()
  assert.equal(finals(t).at(-1), '说完2 打开日历。')
  assert.ok(!t.out().some((l) => l.startsWith('来源')))
})

test('旁边一直有人说话，连接一直没有机会断：到了一小时的上限，说完这句就断', async () => {
  const t = rig({ timing: { liveMsPerHour: 20_000 } })
  for (let i = 1; i <= 12; i++) {
    await t.say('打开日历。', 1000)
    if (!t.live.closed) {
      t.live.starts()
      t.live.settles(String(i), '打开日历。')
    }
    await t.pass(1500)
    t.asks.at(-1)?.says('打开日历。')
  }
  assert.equal(t.lives.length, 1)
  assert.equal(t.live.closed, true)
  assert.ok(t.asks.length >= 2, '之后的走整段转写')
  assert.ok(t.ears.every((e) => e.via === 'live' || e.via === 'upload'))
})

// ───────────── 平常的一句 ─────────────

test('平常的一句：先显示本机的字，一个都不算数；交出去的是 MOSS 的，不多等', async () => {
  const t = rig()
  await t.say('把周目也那一行删掉。')
  t.live.starts()
  t.live.hears('1', '把周牧')
  await t.pass(400)
  t.live.settles('1', '把周牧野那一行删掉。')
  await t.clock.flush()
  assert.deepEqual(t.out(), [
    '开口',
    '听到1 |把周目也那一行删掉',
    '听到1 |把周目也那一行删掉，',
    '听到1 |把周牧也那一行删掉，',
    '听到1 把周牧野那一行删掉，|',
  ])
  t.clear()
  await t.pass(180)
  assert.deepEqual(t.out(), [])
  await t.pass(20)
  assert.deepEqual(t.out(), ['停口', '定稿1 把周牧野那一行删掉。', '说完1 把周牧野那一行删掉。'])
  assert.deepEqual(t.ears, [{ turnId: '1', via: 'live', ms: 620, local: '把周目也那一行删掉。', live: '把周牧野那一行删掉，' }])
  assert.equal(t.asks.length, 0)
})

test('说得长的：MOSS 说完一个分句就交一个，没说到的先接上本机的', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(800)
  t.draft('打开备忘录新建一条写')
  t.live.starts()
  t.live.hears('1', '打开备忘录，新建')
  t.live.hears('1', '打开备忘录，新建一条，写明')
  assert.deepEqual(t.out().slice(1), ['听到1 |打开备忘录新建一条写', '听到1 打开备忘录，|新建一条写', '听到1 打开备忘录，新建一条，|写明'])
})

test('停在半中间又接着说：两轮接成一句，它在停顿处写的句号去掉', async () => {
  const t = rig()
  await t.say('把冯洋的金额')
  t.live.starts()
  t.live.settles('1', '把冯洋的金额。')
  await t.pass(400) // 不到半句的 1.2 秒
  assert.equal(t.out().at(-1), '听到1 把冯洋的金额|')
  await t.say('改成 128.5。')
  t.live.starts()
  t.live.hears('2', '改成')
  assert.equal(t.out().at(-1), '听到1 把冯洋的金额|改成 128.5，')
  t.live.settles('2', '改成 128.5。')
  await t.rest()
  assert.deepEqual(finals(t), ['定稿1 把冯洋的金额改成 128.5。', '说完1 把冯洋的金额改成 128.5。'])
})

test('在问的留着问号；繁体换成简体，用台湾、香港普通话的不换', async () => {
  for (const [language, want] of [['zh-CN', '会议纪要在哪？'], ['zh-TW', '會議紀要在哪？']]) {
    const t = rig({ language })
    await t.say('会议纪要在哪？')
    t.live.starts()
    t.live.settles('1', '會議紀要在哪？')
    await t.rest()
    assert.equal(finals(t).at(-1), `说完1 ${want}`)
  }
})

// ───────────── 名字 ─────────────

test('名字：只把读音像的告诉它，变了才再说一遍；定稿里剩下的同音字也换回来', async () => {
  const t = rig()
  t.session.hint(['沈砚秋', '下载', '陆知遥', ...Array.from({ length: 200 }, (_, i) => `归档 ${i}`)])
  await t.say('把沈艳秋的那封邮件转发给陆之遥。', 2000)
  const told = t.live.names.at(-1)
  assert.deepEqual(told.slice(0, 2).sort(), ['沈砚秋', '陆知遥'].sort())
  assert.ok(!told.includes('下载'))
  assert.ok(t.live.names.every((names) => names.length <= 20))
  const times = t.live.names.length
  t.live.starts()
  t.live.settles('1', '把沈艳秋的那封邮件转发给陆之遥。')
  assert.equal(t.live.names.length, times)
  await t.rest()
  assert.equal(finals(t).at(-1), '说完1 把沈砚秋的那封邮件转发给陆知遥。')
})

test('两个汉字的名字不告诉实时的，它见着同音就换；本机也听成了这个名字才换回来', async () => {
  const t = rig()
  t.session.hint(['宝存', '访达'])
  await t.say('点保存。')
  t.live.starts()
  t.live.settles('1', '点保存。')
  await t.rest()
  assert.equal(finals(t).at(-1), '说完1 点保存。')
  await t.say('打开访达。')
  t.live.starts()
  t.live.settles('2', '打开放大。')
  await t.rest()
  assert.equal(finals(t).at(-1), '说完2 打开访达。')
  assert.deepEqual(t.live.names, [])
})

test('说着说着屏幕变了：新看到的名字当句就用上', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(800)
  t.draft('打开无边际')
  await t.pass(400)
  assert.deepEqual(t.live.names, [])
  t.session.hint(['无边记'])
  assert.deepEqual(t.live.names, [['无边记']])
})

// ───────────── 没把握的，再问一遍 ─────────────

test('一两个字的口令，和本机听的差一个音：先不交，问一遍整段转写，把本机听到的也给它对照', async () => {
  const t = rig()
  await t.say('退出。')
  t.live.starts()
  t.live.settles('1', '贵出。')
  await t.rest()
  assert.deepEqual(t.out().at(-2), '听到1 |贵出，')
  assert.deepEqual(finals(t), [])
  assert.deepEqual(t.asks[0].names, ['退出'])
  await t.asks[0].says('退出')
  assert.deepEqual(finals(t), ['定稿1 退出。', '说完1 退出。'])
  assert.equal(t.ears[0].via, 'upload')
  assert.equal(t.live.closed, false, '它那边听完了，连接留着')
})

test('一两个字的：本机一听完就先问着。实时的对得上就作废；对不上的，回得早就不用多等', async () => {
  const t = rig()
  await t.say('停。')
  assert.equal(t.asks.length, 1)
  t.live.starts()
  t.live.settles('1', '停。')
  await t.rest()
  assert.equal(finals(t).at(-1), '说完1 停。')
  assert.equal(t.asks[0].aborted, true)
  assert.equal(t.ears[0].via, 'live')

  await t.say('退出。')
  const asked = t.asks.at(-1)
  t.live.starts()
  t.live.settles('2', '贵出。')
  await asked.says('退出。')
  await t.rest()
  assert.equal(finals(t).at(-1), '说完2 退出。', '算说完了就交，不多等')
  assert.equal(t.asks.length, 2)
})

test('一两个字之后接着说：先问的那次作废，不当成整句', async () => {
  const t = rig()
  await t.say('打开。', 600)
  const [first] = t.asks
  await t.pass(200)
  t.sound(true)
  assert.equal(first.aborted, true)
  await t.pass(600)
  t.draft('季度复盘终稿')
  await t.pass(400)
  await t.piece('季度复盘终稿。')
  assert.equal(t.asks.length, 1, '长句不先问')
  t.live.starts()
  t.live.settles('1', '打开季度复盘终稿。')
  await t.rest()
  assert.equal(finals(t).at(-1), '说完1 打开季度复盘终稿。')
})

test('长句对不上：实时的一定稿就去问，不等算说完', async () => {
  const t = rig()
  await t.say('把周牧野那一行删掉。', 2000)
  assert.equal(t.asks.length, 0)
  await t.pass(300)
  t.live.starts()
  t.live.settles('1', '八点半开会。')
  assert.equal(t.asks.length, 1)
  await t.rest()
  assert.deepEqual(finals(t), [])
  await t.asks[0].says('把周牧野那一行删掉。')
  assert.equal(finals(t).at(-1), '说完1 把周牧野那一行删掉。')
})

test('前一句还没着落，后一句一两个字的照样先问着，按先后交', async () => {
  const t = rig()
  await t.say('退出。')
  t.live.starts()
  t.live.settles('1', '贵出。')
  await t.rest()
  await t.say('保存。')
  assert.equal(t.asks.length, 2)
  assert.deepEqual(t.asks[1].names, ['保存'])
  await t.rest()
  await t.asks[1].says('保存。')
  assert.deepEqual(finals(t), [])
  await t.asks[0].says('退出。')
  t.live.starts()
  t.live.settles('2', '保存。')
  await t.pass(400)
  assert.deepEqual(finals(t), ['定稿1 退出。', '说完1 退出。', '定稿2 保存。', '说完2 保存。'])
})

test('两份 MOSS 不一样：用听起来和本机更像的那份', async () => {
  const t = rig()
  await t.say('退出。')
  t.live.starts()
  t.live.settles('1', '贵出。')
  await t.rest()
  await t.asks[0].says('Before')
  assert.equal(finals(t).at(-1), '说完1 贵出。')
})

test('长的句子差几个字不问，差得远才问', async () => {
  const t = rig()
  await t.say('反应 Scode 的字号调大一点。', 1600)
  t.live.starts()
  t.live.settles('1', '把 VS Code 的字号调大一点。')
  await t.rest()
  assert.equal(finals(t).at(-1), '说完1 把 VS Code 的字号调大一点。')
  assert.equal(t.asks.length, 0)
  await t.say('打开设置里的键盘。', 1600)
  t.live.starts()
  t.live.settles('2', '谢谢大家。')
  await t.rest()
  assert.equal(t.asks.length, 1)
})

test('实时的迟迟不定稿：同时去问整段转写，谁先到用谁的', async () => {
  const slow = rig()
  await slow.say('打开日历。')
  slow.live.starts()
  await slow.rest()
  assert.equal(slow.asks.length, 0)
  await slow.pass(TIMING.hedgeMs)
  assert.equal(slow.asks.length, 1)
  assert.deepEqual(finals(slow), [])
  await slow.asks[0].says('打开日历')
  assert.equal(finals(slow).at(-1), '说完1 打开日历。')
  assert.equal(slow.live.closed, true, '它还没说完的一轮，不能算到下一句头上')

  const late = rig()
  await late.say('打开日历。')
  late.live.starts()
  await late.pass(TURN_END_MS + TIMING.hedgeMs + 200)
  late.live.settles('1', '打开日历。')
  await late.clock.flush()
  assert.equal(finals(late).at(-1), '说完1 打开日历。')
  assert.equal(late.asks[0].aborted, true)
  assert.equal(late.live.closed, false)
})

test('他停一下又接着说：问到一半的作废，最后按整句问', async () => {
  const t = rig()
  t.refuse.open = voiceError('VOICE_CONNECT', '连不上')
  await t.say('打开日历。')
  assert.equal(t.asks.length, 1)
  await t.pass(300)
  await t.say('新建一个日程。')
  assert.equal(t.asks[0].aborted, true)
  assert.equal(t.asks.length, 2)
  assert.ok(t.asks[1].frames > t.asks[0].frames)
  await t.rest()
  await t.asks[1].says('打开日历，新建一个日程。')
  assert.deepEqual(finals(t), ['定稿1 打开日历，新建一个日程。', '说完1 打开日历，新建一个日程。'])
})

// ───────────── 用不了的时候 ─────────────

test('实时的连不上：他一停下就去问整段转写，还是 MOSS 的字，不用说什么', async () => {
  const t = rig()
  t.refuse.open = voiceError('VOICE_CONNECT', '连不上')
  await t.say('打开日历。')
  assert.equal(t.asks.length, 1)
  await t.rest()
  assert.deepEqual(finals(t), [])
  await t.asks[0].says('打开日历')
  assert.deepEqual(finals(t), ['定稿1 打开日历。', '说完1 打开日历。'])
  assert.ok(t.out().includes('出错 VOICE_CONNECT'))
})

test('没有实时的、说得很久：不每停一下都把整句重传一遍，说完了再问', async () => {
  const t = rig()
  t.refuse.open = voiceError('VOICE_CONNECT', '连不上')
  await t.say('把第一行的金额改成三百。', 6000)
  assert.equal(t.asks.length, 1)
  t.sound(true)
  await t.pass(1000)
  t.draft('再把第二行')
  await t.pass(5000)
  await t.piece('再把第二行删掉。')
  assert.equal(t.asks.length, 1)
  await t.rest()
  assert.equal(t.asks.length, 2)
  await t.asks[1].says('把第一行的金额改成三百，再把第二行删掉。')
  assert.equal(finals(t).at(-1), '说完1 把第一行的金额改成三百，再把第二行删掉。')
})

test('两条路都不行：用本机的，说出来；马上就报错的不算白等，下一句照样试，一通就换回来', async () => {
  const t = rig()
  t.refuse.open = voiceError('VOICE_CONNECT', '连不上')
  t.refuse.ask = voiceError('VOICE_CONNECT', '连不上')
  await t.say('打开日历。')
  await t.rest()
  assert.deepEqual(finals(t), ['来源 local unreachable', '定稿1 打开日历。', '说完1 打开日历。'])
  assert.equal(t.ears[0].via, 'local')
  t.clear()
  await t.pass(2000)
  await t.say('新建一个日程。')
  await t.rest()
  assert.deepEqual(finals(t), ['定稿2 新建一个日程。', '说完2 新建一个日程。'], '还是本机的，不重复说')
  assert.equal(t.asks.length, 2, '照样问，不多等')
  t.refuse.open = null
  t.clear()
  await t.pass(2000)
  await t.say('保存。')
  t.live.starts()
  await t.pass(400)
  t.live.settles('1', '保存。')
  await t.pass(200)
  assert.deepEqual(finals(t), ['来源 moss', '定稿3 保存。', '说完3 保存。'])
})

test('一问就报错的：下一句起，本机听到的边说边交，问还是照问；云端好了，整句用它的', async () => {
  const t = rig()
  t.refuse.open = t.refuse.ask = voiceError('VOICE_CONNECT', '回了 500', { status: 500 })
  const given = () => t.out().flatMap((line) => /^听到\d+ ([^|]+)\|/.exec(line)?.[1] ?? [])
  const speak = async () => { await t.say('打开日历，'); await t.say('新建一个日程。') }
  await speak()
  await t.rest()
  assert.deepEqual(given(), [], '头一句还不知道它坏了')
  t.clear()
  await t.pass(2000)
  await speak()
  assert.deepEqual([...new Set(given())], ['打开日历，', '打开日历，新建一个日程，'])
  await t.rest()
  assert.deepEqual(finals(t), ['定稿2 打开日历，新建一个日程。', '说完2 打开日历，新建一个日程。'])
  t.refuse.ask = null
  t.clear()
  await t.pass(2000)
  await speak()
  await t.asks.at(-1).says('打开日历，新建一个日程')
  await t.rest()
  assert.deepEqual(finals(t), ['来源 moss', '定稿3 打开日历，新建一个日程。', '说完3 打开日历，新建一个日程。'])
  t.clear()
  await t.pass(2000)
  await speak()
  assert.deepEqual(given(), [], '好了以后又只交它的')
})

test('连着，却一直没有字：最多等四秒半，用本机的，说是太慢', async () => {
  const t = rig()
  await t.say('打开日历。')
  t.live.starts()
  await t.pass(TURN_END_MS + TIMING.giveUpMs - 100)
  assert.deepEqual(finals(t), [])
  await t.pass(200)
  assert.deepEqual(finals(t), ['来源 local slow', '定稿1 打开日历。', '说完1 打开日历。'])
  assert.equal(t.asks[0].aborted, true)
})

test('没有密钥：一直用本机的，一开始就说出来，照 on-device 的规矩边说边交；什么都不往外送', async () => {
  const t = rig({ credentials: null })
  t.session.hint(['无边记'])
  await t.clock.flush()
  assert.deepEqual(t.out(), ['来源 local no_key'])
  await t.say('打开无边际，')
  assert.equal(t.out().at(-1), '听到1 打开无边记，|')
  await t.rest()
  assert.deepEqual(finals(t).slice(1), ['定稿1 打开无边记。', '说完1 打开无边记。'])
  assert.deepEqual([t.lives.length, t.asks.length], [0, 0])
})

test('密钥不对、余额不足：五分钟之内不再试', async () => {
  for (const [err, why] of [[voiceError('VOICE_AUTH', '401', { status: 401 }), 'auth'], [voiceError('VOICE_CONNECT', '402', { status: 402 }), 'billing']]) {
    const t = rig()
    t.refuse.open = err
    await t.say('打开日历。')
    await t.rest()
    assert.equal(finals(t)[0], `来源 local ${why}`)
    assert.equal(t.asks.length, 0)
    await t.pass(3000)
    await t.say('打开日历。')
    assert.equal(t.lives.length, 1)
    await t.clock.advance(TIMING.refusedMs)
    await t.say('打开日历。')
    assert.equal(t.lives.length, 2)
  }
})

test('说到一半断了：交出去的不收回，这句按整句问；下一句重新连', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(800)
  t.draft('打开备忘录新建一条')
  t.live.starts()
  t.live.hears('1', '打开备忘录，新建')
  t.live.emit('gone', voiceError('VOICE_CONNECT', '断了'))
  await t.pass(400)
  t.draft('打开备忘录新建一条写买菜')
  assert.equal(t.out().at(-1), '听到1 打开备忘录，|新建一条写买菜')
  await t.piece('打开备忘录新建一条写买菜。')
  assert.equal(t.lives.length, 1)
  await t.rest()
  await t.asks[0].says('打开备忘录，新建一条，写买菜。')
  assert.equal(finals(t).at(-1), '说完1 打开备忘录，新建一条，写买菜。')
  await t.pass(1000)
  await t.say('保存。')
  assert.equal(t.lives.length, 2)
})

test('两条路都说没有话：不作数，请他再说一遍，不拿本机的顶', async () => {
  const t = rig()
  await t.say('比如。')
  await t.rest()
  assert.equal(t.asks.length, 1)
  await t.asks[0].says('')
  assert.deepEqual(finals(t), ['定稿1 ', '没听全'])
})

test('声音还堵在路上：它没在听，不等于听完了', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(800)
  let through
  t.live.stuck = new Promise((r) => { through = r })
  t.draft('打开日历')
  await t.piece('打开日历。')
  await t.pass(TURN_END_MS + 200)
  assert.equal(t.asks.length, 0)
  through()
  await t.pass(100)
  t.live.starts()
  t.live.settles('1', '打开日历。')
  await t.pass(300)
  assert.equal(finals(t).at(-1), '说完1 打开日历。')
  assert.equal(t.asks.length, 0)
})

// ───────────── 喊停 ─────────────

test('本机听到整句就一声“停”，MOSS 写成了别的：还是停；它听到的长得多，就用它的', async () => {
  for (const [live, second, want] of [['Ew.', '嗯', '停。'], ['停止共享。', '停止共享', '停止共享。']]) {
    const t = rig()
    await t.say('停。', 700)
    t.live.starts()
    t.live.settles('1', live)
    await t.rest()
    await t.asks[0].says(second)
    assert.equal(finals(t).at(-1), `说完1 ${want}`)
  }
})

test('没定稿的“停”报两遍：前台第二次看到就当真', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(500)
  t.draft('停')
  await t.piece('停。')
  assert.deepEqual(t.out(), ['开口', '听到1 |停', '听到1 |停，'])
})

// ───────────── 连着说、静音、收回 ─────────────

test('前一句还没有着落就说了下一句：声音先攒着，字照样显示；前一句迟到的修正不算到后一句头上', async () => {
  const t = rig()
  await t.say('退出。')
  t.live.starts()
  t.live.settles('1', '贵出。')
  await t.rest()
  const sent = t.live.frames.length
  await t.pass(300)
  await t.say('打开日历。')
  assert.equal(t.live.frames.length, sent)
  assert.equal(t.out().at(-1), '听到2 |打开日历，')
  await t.asks[0].says('退出')
  assert.equal(finals(t).at(-1), '说完1 退出。')
  assert.ok(t.live.frames.length > sent)
  assert.ok(t.live.frames.slice(sent).filter(Boolean).every((n, i, all) => i === 0 || n === all[i - 1] + 1))
  t.live.settles('1', '推出。')
  t.live.starts()
  t.live.settles('2', '打开日历。')
  await t.rest()
  assert.deepEqual(finals(t).slice(-2), ['定稿2 打开日历。', '说完2 打开日历。'])
})

test('说完就静音：补一段安静，等它定稿，然后马上断开；静音时的声音不留', async () => {
  const t = rig()
  await t.say('点下一页。')
  t.session.setMuted(true)
  assert.deepEqual(t.live.frames.slice(-30), Array(30).fill(0))
  const sent = t.live.frames.length
  t.sound(true)
  await t.pass(300)
  assert.equal(t.live.frames.length, sent)
  t.live.starts()
  t.live.settles('1', '点下一页。')
  await t.clock.flush()
  assert.equal(finals(t).at(-1), '说完1 点下一页。')
  assert.equal(t.live.closed, true)
  t.session.setMuted(false)
  const before = t.frame()
  t.sound(true)
  await t.pass(800)
  t.draft('打开')
  assert.equal(t.live.frames[0], before + 1, '静音之前和静音时的声音一帧都没有')
})

test('说到一半静音：不作数，不等也不问；没人说话时静音，马上断开', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(800)
  t.draft('把冯洋的')
  t.session.setMuted(true)
  assert.deepEqual(finals(t), ['定稿1 '])
  assert.equal(t.live.closed, true)
  assert.equal(t.asks.length, 0)

  const idle = rig()
  idle.sound(true)
  await idle.pass(1000)
  idle.session.setMuted(true)
  assert.equal(idle.live.closed, true)
})

test('本机收回了先给的字、中间漏听了一段：不作数', async () => {
  const t = rig()
  t.sound(true)
  await t.pass(800)
  t.draft('嗯')
  await t.piece('')
  assert.deepEqual(finals(t), ['定稿1 '])
  await t.pass(500)
  await t.say('把冯洋的金额')
  t.skip()
  t.sound(true)
  await t.pass(700)
  t.draft('改成一百')
  assert.deepEqual(finals(t).slice(1), ['定稿2 ', '没听全'])
})

test('关掉：在等的都作废，不再出声', async () => {
  const t = rig()
  await t.say('退出。')
  t.live.starts()
  t.live.settles('1', '贵出。')
  await t.rest()
  t.clear()
  await t.session.close('user')
  assert.equal(t.asks[0].aborted, true)
  assert.equal(t.live.closed, true)
  await t.pass(10_000)
  assert.deepEqual(t.out(), ['关了'])
  assert.equal(t.clock.pending(), 0)
})

// ───────────── 档案和凭据 ─────────────

test('档案 moss-ear：只听不说；密钥可有可无，别的毛病照样报', async () => {
  const profile = await loadVoiceProfile('moss-ear')
  assert.equal(profile.capabilities.speaks, false)
  assert.equal(profile.connector, 'cloud-ear')
  assert.equal(profile.audio.inputRate, 16000)
  assert.equal(needsCredentials, 'optional')
  const env = { HAMMOCK_SECRETS_FILE: '/nonexistent/secrets.env', HAMMOCK_CONFIG_DIR: '/nonexistent' }
  assert.equal((await describeVoiceCredentials(profile, { env })).hasKey, false)
  const session = await createVoiceSession('moss-ear', { env })
  const why = await new Promise((resolve) => session.on('source', resolve))
  assert.deepEqual(why, { source: 'local', why: 'no_key' })
  await session.close()
  await assert.rejects(createVoiceSession('moss-ear', { env, signal: AbortSignal.abort() }), { code: 'VOICE_CONNECT', aborted: true })
})

test('两条路都没通过一次：歇 30 秒，他接连说话也不往后推，好了就回来', async () => {
  const t = rig()
  t.refuse.open = voiceError('VOICE_CONNECT', '连不上')
  await t.say('打开日历。')
  await t.pass(TURN_END_MS + TIMING.giveUpMs)
  for (let i = 0; i < 3; i++) {
    await t.pass(8000)
    await t.say('保存。')
    await t.rest()
  }
  assert.equal(t.asks.length, 1, '歇着的时候不问')
  await t.pass(8000)
  await t.say('打开日历。')
  await t.asks.at(-1).says('打开日历。')
  await t.rest()
  assert.deepEqual(t.ears.map((e) => e.via), ['local', 'local', 'local', 'local', 'upload'])
})
