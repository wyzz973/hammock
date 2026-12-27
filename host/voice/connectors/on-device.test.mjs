/**
 * 协议族 on-device：本机听写变成 VoiceSession 的用户事件。不起进程、不开麦克风，时间用可控的时钟。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { earError } from '../front/errors.mjs'
import { createVoiceSession, describeVoiceCredentials, loadVoiceProfile, validateVoiceProfile } from '../index.mjs'
import { createFakeClock, fakeProfile } from '../testing/fake-session.mjs'
import { HALF_END_MS, LOST_MS, MAX_CHARS, NOISE_MS, OnDeviceSession, TURN_END_MS, connect, needsCredentials } from './on-device.mjs'

const PROFILE = fakeProfile({ id: 'on-device', connector: 'on-device', audio: { inputRate: 16000, outputRate: 24000 }, capabilities: { speaks: false } })

/** 一个开着的会话，事件写成一行一条：没定稿的字里用 | 标出到哪儿为止不会再变。 */
async function rig(options = {}) {
  const clock = createFakeClock(0)
  const session = await connect({ profile: PROFILE, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, ...options })
  const log = []
  const put = (line) => log.push([clock.now(), line])
  session.on('user_speech', (p) => put(p.phase === 'start' ? '开口' : '停口'))
  session.on('user_text', (p) => put(p.final ? `定稿${p.turnId} ${p.text}` : `听到${p.turnId} ${p.text.slice(0, p.stable)}|${p.text.slice(p.stable)}`))
  session.on('user_turn', (p) => put(`说完${p.turnId} ${p.text}${p.addressed ? '' : '（不是对它说的）'}`))
  session.on('clipped', () => put('没听全'))
  session.on('close', () => put('关了'))
  let n = 0
  return {
    clock, session, log,
    out: () => log.map(([, line]) => line),
    clear: () => { log.length = 0 },
    at: (ms) => clock.advance(ms - clock.now()),
    sound: (on) => session.speaking(on),
    /** 还没定稿的字。 */
    draft: (text) => session.heard({ n, text, final: false, silenceMs: 0 }),
    /** 停下，再过 22 毫秒定稿（量过的样子，见 audio/README.md）。 */
    async piece(text) {
      session.speaking(false)
      await clock.advance(22)
      session.heard({ n: n++, text, final: true, silenceMs: 222 })
    },
    skip: () => { n++ },
  }
}

test('一句话：第一次有字才算开口；没定稿的字也给；定稿后 0.6 秒没有声音就说完了', async () => {
  const t = await rig()
  t.sound(true)
  await t.at(400)
  assert.deepEqual(t.out(), [], '只有声音，还没有字')
  t.draft('点下一')
  t.draft('点下一页')
  t.draft('点下一页') // 一样的不重复
  await t.at(1000)
  await t.piece('点下一页。')
  await t.at(1022 + TURN_END_MS - 1)
  assert.deepEqual(t.out(), ['开口', '听到1 |点下一', '听到1 |点下一页', '听到1 点下一页，|'])
  await t.at(1022 + TURN_END_MS)
  assert.deepEqual(t.out().slice(4), ['停口', '定稿1 点下一页。', '说完1 点下一页。'])
  assert.equal(t.clock.pending(), 0)
})

test('停在半句上（“把音量调到”）：多半在想词，等久一点才算说完；一个字的和本机认得出的不算半句', async () => {
  const t = await rig()
  t.sound(true)
  await t.piece('把音量调到')
  await t.at(22 + TURN_END_MS + 50)
  assert.ok(!t.out().some((l) => l.startsWith('说完')))
  t.sound(true)
  await t.piece('三十')
  await t.at(t.clock.now() + TURN_END_MS)
  assert.equal(t.out().at(-1), '说完1 把音量调到三十。')
  t.sound(true)
  await t.piece('帮我找一把')
  await t.at(t.clock.now() + HALF_END_MS)
  assert.equal(t.out().at(-1), '说完2 帮我找一把。')
})

test('一句话里停一下：说全了的一段后面有逗号，没说全的直接接着；下一句换编号', async () => {
  const t = await rig()
  t.sound(true)
  await t.piece('勾选赵桂英')
  await t.at(300)
  t.sound(true)
  t.draft('把冯洋的金额')
  await t.at(900)
  await t.piece('把冯洋的金额')
  await t.at(1200)
  t.sound(true)
  t.draft('改成')
  await t.at(1500)
  await t.piece('改成 128.5')
  await t.at(3000)
  t.sound(true)
  await t.piece('点导出')
  await t.at(5000)
  assert.deepEqual(t.out(), [
    '开口', '听到1 勾选赵桂英，|', '听到1 勾选赵桂英，|把冯洋的金额', '听到1 勾选赵桂英，把冯洋的金额|', '听到1 勾选赵桂英，把冯洋的金额|改成',
    '听到1 勾选赵桂英，把冯洋的金额改成 128.5，|', '停口', '定稿1 勾选赵桂英，把冯洋的金额改成 128.5。', '说完1 勾选赵桂英，把冯洋的金额改成 128.5。',
    '开口', '听到2 点导出，|', '停口', '定稿2 点导出。', '说完2 点导出。',
  ])
})

test('本机认得出的，按字面像没说完也算说全了', async () => {
  const t = await rig({ knows: (x) => x === '全选' })
  await t.piece('全选')
  assert.deepEqual(t.out(), ['开口', '听到1 全选，|'])
})

test('只有声音没有字（关门、咳嗽）：什么都不报，也不留计时器', async () => {
  const t = await rig()
  t.sound(true)
  await t.at(300)
  t.sound(false)
  await t.at(5000)
  assert.deepEqual(t.out(), [])
  assert.equal(t.clock.pending(), 0)
})

test('定稿之后又有声音：接着等他说；一直没有字就当杂音，不再等', async () => {
  const t = await rig()
  await t.piece('勾选郭明')
  await t.at(500)
  t.sound(true) // 0.6 秒之内又开口了
  await t.at(1100)
  t.draft('点批量通过')
  await t.at(1800)
  assert.equal(t.out().some((x) => x.startsWith('说完')), false)
  await t.piece('点批量通过')
  await t.at(2000)
  t.sound(true) // 吸尘器
  await t.at(2000 + NOISE_MS)
  assert.equal(t.out().at(-1), '说完1 勾选郭明，点批量通过。')
})

test('定稿之后咚的一声：从它停下重新数 0.6 秒', async () => {
  const t = await rig()
  await t.piece('点导出')
  await t.at(300)
  t.sound(true)
  await t.at(500)
  t.sound(false)
  await t.at(500 + TURN_END_MS - 1)
  assert.deepEqual(t.out(), ['开口', '听到1 点导出，|'])
  await t.at(500 + TURN_END_MS)
  assert.equal(t.out().at(-1), '说完1 点导出。')
})

test('先给了字、最后什么也不是：这句收回（定稿是空的，不算说完）；前面有说好的，只收回这几个字', async () => {
  const t = await rig()
  t.sound(true)
  t.draft('嗯')
  await t.piece('')
  assert.deepEqual(t.out(), ['开口', '听到1 |嗯', '停口', '定稿1 '])
  assert.equal(t.clock.pending(), 0)
  t.clear()
  await t.piece('点导出')
  t.sound(true)
  t.draft('嗯')
  await t.piece('')
  await t.at(5000)
  assert.deepEqual(t.out(), ['开口', '听到2 点导出，|', '听到2 点导出，|嗯', '听到2 点导出，|', '停口', '定稿2 点导出。', '说完2 点导出。'])
})

test('没定稿的字一直没有下文（听写坏了重开）：不能当真，只留说好的', async () => {
  const t = await rig()
  await t.piece('勾选郭明')
  t.sound(true)
  t.draft('点批量')
  await t.at(1000)
  t.sound(false)
  await t.at(1000 + LOST_MS)
  assert.equal(t.out().at(-1), '说完1 勾选郭明。')
  t.clear()
  t.sound(true)
  t.draft('点导出')
  t.sound(false)
  await t.at(20_000)
  assert.deepEqual(t.out(), ['开口', '听到2 |点导出', '停口', '定稿2 '])
})

test('中间漏听了一段（编号跳了）：漏的可能正好是“不要”，这句作废，请他再说一遍；停够了再从头听', async () => {
  const t = await rig()
  await t.piece('勾选郭明')
  t.skip()
  await t.at(400)
  t.sound(true)
  await t.piece('点批量通过')
  await t.at(700)
  await t.piece('点导出')
  await t.at(5000)
  assert.deepEqual(t.out(), ['开口', '听到1 勾选郭明，|', '停口', '定稿1 ', '没听全'])
  t.clear()
  t.skip() // 没在说话的时候跳号：不碍事
  await t.piece('点导出')
  await t.at(9000)
  assert.equal(t.out().at(-1), '说完2 点导出。')
})

test('静音：说好了的马上算说完（说完“点下一页”就静音是正常用法），说到一半的作废；静音着什么都不听', async () => {
  const t = await rig()
  await t.piece('点下一页')
  t.sound(true) // 点静音钮的那一声
  t.session.setMuted(true)
  assert.deepEqual(t.out().slice(2), ['停口', '定稿1 点下一页。', '说完1 点下一页。'])
  t.clear()
  t.session.heard({ n: 7, text: '不该听到', final: true, silenceMs: 222 })
  t.session.setMuted(false)
  t.skip()
  t.sound(true)
  t.draft('点批量')
  t.session.setMuted(true)
  assert.deepEqual(t.out(), ['开口', '听到2 |点批量', '停口', '定稿2 '])
  assert.equal(t.clock.pending(), 0)
})

test('句尾的标点：问句留问号，整句英文用英文的，数字后面照样是句号；单独一个“婷”是“停”', async () => {
  const t = await rig()
  const final = async (text) => { t.clear(); await t.piece(text); await t.clock.advance(TURN_END_MS); return t.out().at(-1).replace(/^说完\d+ /, '') }
  assert.equal(await final('这个能删吗？'), '这个能删吗？')
  assert.equal(await final('Open the calendar.'), 'Open the calendar.')
  assert.equal(await final('What is this?'), 'What is this?')
  assert.equal(await final('改成 128.5'), '改成 128.5。')
  assert.equal(await final('打开 Safari'), '打开 Safari。')
  assert.equal(await final('婷。'), '停。')
})

test('一直说个不停（旁边放着播客）：太长了就从一段说完的地方断开', async () => {
  const t = await rig()
  for (let i = 0; i < 100 && !t.out().some((x) => x.startsWith('说完')); i++) await t.piece('今天下午我们聊一聊这件事情')
  const { length } = t.out().find((x) => x.startsWith('说完')).replace(/^说完1 /, '')
  assert.ok(length >= MAX_CHARS && length < MAX_CHARS + 20, `${length}`)
  await t.piece('点导出')
  assert.equal(t.out().at(-1), '听到2 点导出，|')
})

test('没有 speaking 的旧音频进程：有新的字就接着等', async () => {
  const t = await rig()
  t.session.heard({ n: 0, text: '勾选郭明', final: true, silenceMs: 222 })
  await t.at(500)
  t.session.heard({ n: 1, text: '点批量', final: false, silenceMs: 0 })
  await t.at(1500)
  t.session.heard({ n: 1, text: '点批量通过', final: true, silenceMs: 222 })
  await t.at(1500 + TURN_END_MS)
  assert.equal(t.out().at(-1), '说完1 勾选郭明，点批量通过。')
})

test('不出声、没有工具、没有画面：say 说不出去（好让前台走字幕），别的什么也不做', async () => {
  const t = await rig()
  await assert.rejects(t.session.say({ text: '做完了' }), /不出声/)
  await t.session.note({ text: '第三步' })
  t.session.interrupt({ playedMs: 3 })
  t.session.resolve('x', { status: 'accepted' })
  t.session.appendAudio(Buffer.alloc(640))
  t.session.setVideo({ source: 'screen', enabled: true })
  t.session.appendVideo({ source: 'screen', data: Buffer.alloc(3), keyframe: true, captureMs: 0 })
  assert.equal(t.session.video, null)
  assert.deepEqual(t.session.audio, { inputRate: 16000, outputRate: 24000 })
  assert.equal(t.session.profile, PROFILE)
  assert.equal(typeof t.session.toolResult, 'undefined')
  assert.equal(needsCredentials, false)
  assert.deepEqual(t.out(), [])
})

test('关掉：说到一半的不算数，之后不再有事件和计时器', async () => {
  const t = await rig()
  await t.piece('点导出')
  await t.session.close('shell')
  await t.session.close()
  t.session.heard({ n: 9, text: '点删除', final: true })
  t.sound(true)
  await t.at(9000)
  assert.deepEqual(t.out(), ['开口', '听到1 点导出，|', '关了'])
  assert.equal(t.clock.pending(), 0)
})

test('连接的时候就被取消：VOICE_CONNECT，aborted', async () => {
  const ctl = new AbortController()
  ctl.abort()
  await assert.rejects(connect({ profile: PROFILE, signal: ctl.signal }), (e) => e.code === 'VOICE_CONNECT' && e.aborted === true)
})

// ───────────────────────── 档案 ─────────────────────────

/** 一碰和密钥有关的环境变量就抛错。 */
const noSecrets = () => new Proxy({}, { get(_, key) { throw new Error(`读了环境变量 ${String(key)}`) } })

test('档案 on-device：不出声、没有工具、没有画面；建会话不读密钥、不连网', async () => {
  const profile = await loadVoiceProfile('on-device')
  assert.deepEqual(profile.capabilities, {
    fullDuplex: false, delegation: 'tool', truncate: false, serverAec: false, speaks: false, vision: 'none',
  })
  assert.equal(profile.audio.inputRate, 16000)
  assert.equal(profile.dispatch, undefined, "写了 'transcript'，主机会去建一句话的判定，白连一次模型服务")
  assert.equal(profile.session?.maxMinutes, undefined, '没有时长上限')
  assert.equal(profile.session?.idleCloseSeconds, undefined, '不因为安静结束')
  const session = await createVoiceSession('on-device', { env: noSecrets(), WebSocket: class { constructor() { throw new Error('连网了') } }, knows: (x) => x === '全选' })
  assert.ok(session instanceof OnDeviceSession)
  const texts = []
  session.on('user_text', (p) => texts.push(p.text))
  session.heard({ n: 0, text: '全选', final: true })
  assert.deepEqual(texts, ['全选，'], 'knows 交到了连接器手里')
  await session.close()
})

test('describeVoiceCredentials：不用密钥的写明 needed: false，也不去读', async () => {
  const profile = await loadVoiceProfile('on-device')
  assert.deepEqual(await describeVoiceCredentials(profile, { env: noSecrets() }), { name: 'on-device', baseUrl: null, hasKey: false, needed: false })
})

test('档案校验：capabilities.speaks 只能是 true 或 false，不写就是出声的', async () => {
  const raw = await loadVoiceProfile('on-device')
  validateVoiceProfile(raw)
  const { speaks, ...others } = raw.capabilities
  validateVoiceProfile({ ...raw, capabilities: others })
  assert.throws(() => validateVoiceProfile({ ...raw, capabilities: { ...others, speaks: 'no' } }), /speaks/)
})

test('本机听写开不了：音频进程说得出的每一句原因，都分得清是没装还是装了也没用', () => {
  const said = ['SpeechRecognizer', 'Runtime'].flatMap((name) => [...readFileSync(new URL(`../../../audio/Sources/HammockAudio/${name}.swift`, import.meta.url), 'utf8').matchAll(/EarUnavailable\("([^"]+)"\)/g)].map((m) => m[1]))
  assert.deepEqual(said.map((reason) => [earError(reason).code, reason]), [
    ['ear_unsupported', '这台机器不支持系统的本机听写'],
    ['ear_unsupported', '系统的本机听写不支持 \\(id)'],
    ['ear_missing', '系统里没有装 \\(name) 的听写模型（不会自动下载）'],
    ['ear_unsupported', '系统听写要的声音格式不是 16 kHz 单声道 PCM16'],
    ['ear_unsupported', '本机听写要 macOS 26 或更新的系统'],
  ])
  assert.deepEqual(['听写打不开：x', '15 秒还没打开', undefined].map((reason) => earError(reason).code), ['audio', 'audio', 'audio'])
})
