/**
 * 编排器（session.mjs）接各种各样的后端：只有整段的、只有实时的、两样都有的。随机的剧本查规矩；照实听的那一场查一个字不多、一个字不少，
 * 多久交出去，坏过一次多久回来。没有 flush、靠补安静的那一种就是 MOSS，另有 parity.test.mjs 和 ../moss-ear.test.mjs 管。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeClock, fakeProfile } from '../../testing/fake-session.mjs'
import { FlushEar, play, random, scriptOf } from '../testing/ear-script.mjs'
import { FakeLiveEar } from '../testing/fake-live-ear.mjs'
import { plain, talk } from '../testing/truthful-ear.mjs'
import { CloudEarSession } from './session.mjs'

const MANY = Number(process.env.HAMMOCK_EAR_SCRIPTS) || 8
const profile = fakeProfile({ id: 'acme-ear', provider: 'acme', connector: 'cloud-ear', audio: { inputRate: 16000, outputRate: 24000 }, capabilities: { speaks: false } })
const range = (from, n) => Array.from({ length: n }, (_, i) => from + i)

// ───────────── 规矩 ─────────────

const KINDS = {
  只有整段: { live: false, early: true },
  '只有整段，说到一半不交': { live: false },
  '只有整段，最多收 3 秒': { live: false, early: true, longestS: 3 },
  只有实时: { upload: false, Live: FlushEar },
  '只有实时，没有 flush': { upload: false },
  两样都有: { Live: FlushEar },
  '两样都有，少补开头': { Live: FlushEar, timing: { leadMs: 300 } },
}

for (const [name, kind] of Object.entries(KINDS)) {
  test(`${name}：随机的剧本，规矩都守住`, async () => {
    for (const seed of range(20_001, MANY)) {
      const script = scriptOf(seed)
      const { events, lives, asks, timers } = await play(CloudEarSession, script, { profile, ...kind })
      const of = (type) => events.filter((e) => e.type === type)
      const finals = of('user_text').filter((e) => e.final).map((e) => e.turnId)
      const last = script.things.findLast(([what]) => ['say', 'sound', 'mute'].includes(what))
      const talking = last?.[0] === 'sound' && last[1] // 剧本停在他还在出声
      const at = `第 ${seed} 个剧本`
      assert.equal(new Set(finals).size, finals.length, `${at}：一句只定稿一次`)
      if (!talking) assert.deepEqual([...new Set(of('user_text').map((e) => e.turnId))].filter((id) => !finals.includes(id)), [], `${at}：每句都有着落`)
      const order = of('ear').map((e) => Number(e.turnId))
      assert.deepEqual(order, order.toSorted((a, b) => a - b), `${at}：先说的先交`)
      assert.equal(timers, 0, `${at}：关了就没有计时器了`)
      assert.ok(lives.every((l) => l.shut && !l.late), `${at}：连接都关了，关了的没有再收声音`)
      assert.ok(asks.every((a) => a.done && a.seconds <= (kind.longestS ?? Infinity)), `${at}：请求都收了尾，没有超过它收的长度`)
      if (kind.live === false) assert.ok(!lives.length && of('ear').every((e) => e.live === undefined), `${at}：没有实时就不去连，也不记 live`)
      if (kind.upload === false) assert.equal(asks.length, 0, `${at}：没有整段就不去问`)
    }
  })
}

// ───────────── 照实听 ─────────────

const CHARS = [...'山水风云花草木石鸟鱼马牛猫狗门窗桌椅灯书笔纸墨米面茶糖盐油酒红黄蓝绿白黑春夏秋冬东南西北']
const WRONG = { 山: '衫', 云: '匀', 花: '哗', 木: '目', 石: '时', 马: '码', 灯: '登', 书: '输', 笔: '比', 门: '们' }

for (const [name, has] of [['只有整段', 'upload'], ['只有实时', 'live'], ['两样都有', 'live upload']]) {
  test(`${name}：说了什么就交什么，早交的那截和说的一样`, async () => {
    let ahead = 0
    for (const seed of range(1, MANY)) {
      const r = random(seed)
      const between = (a, b) => a + Math.floor(r() * (b - a))
      const pick = (list) => list[between(0, list.length)]
      const phrase = (_, i, all) => range(0, between(1, 9)).map(() => pick(CHARS)).join('') + (i === all.length - 1 ? '。' : pick(['，', '，', '']))
      const sentences = range(0, 6).map(() => range(0, between(1, 5)).map(phrase))
      const { got } = await talk(CloudEarSession, sentences, {
        profile, early: true, r, mishear: (c) => (r() < 0.25 && WRONG[c]) || c, pauseMs: between(300, 640), restMs: between(1100, 4200),
        ...(has.includes('live') ? { liveMs: () => between(50, 900), openMs: between(100, 900) } : {}), ...(has.includes('upload') ? { uploadMs: () => between(200, 2500) } : {}),
      })
      assert.equal(got.map((g) => plain(g.text)).join(''), sentences.flat().map(plain).join(''), `第 ${seed} 场`)
      for (const { text, early } of got) for (const e of early) assert.ok(plain(text).startsWith(plain(e.text)), `第 ${seed} 场：早交了“${e.text}”，最后是“${text}”`)
      ahead += got.filter((g) => g.early.length).length
    }
    assert.ok(ahead > MANY, '说到一半就有字交出去')
  })
}

test('多久交出去：算说完是停下 0.82 秒，云端赶在这之前的不多等；整段的从停满 0.2 秒就开始问', async () => {
  const ms = async (o) => (await talk(CloudEarSession, [['把周牧野那行删掉。']], { profile, early: true, ...o })).got.map((g) => `${g.via} ${g.ms}`)[0]
  for (const [uploadMs, want] of [[300, 'upload 820'], [600, 'upload 820'], [1000, 'upload 1200'], [2100, 'upload 2300'], [6000, 'local 5320']]) assert.equal(await ms({ uploadMs }), want, `整段 ${uploadMs}`)
  for (const [liveMs, want] of [[300, 'live 820'], [600, 'live 820'], [900, 'live 1120'], [6000, 'local 5320']]) assert.equal(await ms({ liveMs }), want, `实时 ${liveMs}`)
})

test('只有整段的，说到一半也交：停一下问一次，回来就交，不用多问', async () => {
  const sentence = [['打开设置里的键盘，', '把语音那一行，', '改成北京时间。']]
  const early = await talk(CloudEarSession, sentence, { profile, early: true, uploadMs: 600 })
  const late = await talk(CloudEarSession, sentence, { profile, uploadMs: 600 })
  assert.deepEqual(early.got[0].early.map((e) => plain(e.text)), ['打开设置里的键盘', '打开设置里的键盘把语音那一行', '打开设置里的键盘把语音那一行改成北京时间'])
  assert.deepEqual(late.got[0].early, [])
  assert.deepEqual([early.asked, early.got[0].ms], [late.asked, late.got[0].ms], '问的次数、传的声音、整句多久交都一样')
})

// ───────────── 坏过一次，多久回来 ─────────────

const TWELVE = Array(12).fill(['打开日历。'])
const viaOf = async (o) => (await talk(CloudEarSession, TWELVE, { profile, early: true, restMs: 7200, ...o })).got.map((g) => g.via)

test('一下子就回了错的：下一句照样问，好了马上回来', async () => {
  assert.deepEqual(await viaOf({ uploadMs: (i) => (i === 0 ? { status: 500 } : 600) }), ['local', ...Array(11).fill('upload')])
  assert.deepEqual(await viaOf({ liveMs: (i) => (i === 0 ? { status: 500 } : 300) }), ['local', ...Array(11).fill('live')])
})

test('白等过一场的：歇 30 秒再试，他一直说话也不往后推', async () => {
  assert.deepEqual(await viaOf({ uploadMs: (i) => (i === 0 ? null : 600) }), [...Array(5).fill('local'), ...Array(7).fill('upload')])
  const { got } = await talk(CloudEarSession, TWELVE, { profile, early: true, restMs: 7200, uploadMs: null })
  assert.deepEqual(got.map((g) => g.ms), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => (i % 5 === 0 ? 5320 : 820)), '一直没有回音的：五句里白等一句')
})

test('一句太长、用了本机的：不是云端坏了，下一句照旧只交它的', async () => {
  const { got, sources } = await talk(CloudEarSession, [['把周牧野那一行的状态改成已经处理完毕。'], ['打开日历，', '保存。']], { profile, uploadMs: 600, longestS: 3 })
  assert.deepEqual([got.map((g) => g.via), sources], [['local', 'upload'], ['long', 'acme']])
  assert.deepEqual(got[1].early, [])
})

test('实时的没完没了地报字，不管是一轮还是一轮又一轮：谁也说不了那么多，不听它的了，这一句改问整段的', async () => {
  for (const flood of [(live, i) => live.hears('t', '山水风云'.repeat(i)), (live, i) => live.settles(`t${i}`, '山水风云')]) {
    const clock = createFakeClock(1_000_000)
    const live = new FakeLiveEar()
    const session = new CloudEarSession({
      profile, credentials: { apiKey: 'k' }, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      open: async () => live, ask: async () => ({ text: '打开日历。', seconds: 1 }),
    })
    let shown = 0
    const turns = [], errors = []
    session.on('user_text', () => { shown++ })
    session.on('user_turn', ({ text }) => turns.push(text))
    session.on('error', ({ message }) => errors.push(message))
    const pass = async (ms) => { for (let i = 0; i < ms / 20; i++) { session.appendAudio(Buffer.alloc(640)); await clock.advance(20) } }
    session.speaking(true)
    await pass(600)
    session.heard({ n: 0, text: '打开日历', final: false })
    for (let i = 1; i <= 1000; i++) flood(live, i)
    assert.ok(live.closed)
    assert.ok(shown < 80, `显示了 ${shown} 次`)
    session.speaking(false)
    session.heard({ n: 0, text: '打开日历。', final: true })
    await pass(1000)
    assert.deepEqual([turns, errors.length], [['打开日历。'], 1])
    await session.close()
  }
})
