/** 云端听写的档案：写错的拦得住；用户自己接的听写和实时对话补全得对，坏一条跳一条。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { listUserVoiceProfiles, listVoiceProfiles, loadVoiceProfile, validateVoiceProfile } from './index.mjs'

const good = await loadVoiceProfile('openai-ear')

test('写错的，载入时就说清楚哪儿不对', () => {
  validateVoiceProfile(good, 'x')
  const { live, upload } = good.session
  for (const [session, re] of [
    [{ name: '' }, /session\.name/], [{ live: undefined, upload: undefined }, /至少要有一个/],
    [{ live: { ...live, via: 'magic' } }, /via 不对：magic/], [{ live: { ...live, dialect: 'klingon' } }, /dialect 不对：klingon/],
    [{ live: { ...live, endpoint: '' } }, /session\.live\.endpoint/], [{ upload: { ...upload, endpoint: undefined } }, /session\.upload\.endpoint/],
    [{ upload: { ...upload, raw: true } }, /正好写一个/], [{ upload: { endpoint: 'x' } }, /正好写一个/],
    [{ upload: { ...upload, form: { file: '$sound' } } }, /不认识的空格子 \$sound/], [{ live: { ...live, endpoint: '//evil.example/x' } }, /session\.live 的 endpoint .*别的主机/],
    [{ timing: { ringMs: 1 } }, /timing\.ringMs/], [{ timing: { hedgeMs: 1 } }, /timing\.hedgeMs/], [{ timing: { giveUpMs: 'soon' } }, /timing\.giveUpMs/],
  ]) assert.throws(() => validateVoiceProfile({ ...good, session: { ...good.session, ...session } }, 'x'), (e) => e.code === 'VOICE_CONFIG' && re.test(e.message), String(re))
  for (const [more, re] of [[{ verified: '昨天' }, /verified 不对/], [{ place: 0 }, /place 不对/]]) assert.throws(() => validateVoiceProfile({ ...good, ...more }, 'x'), re)
})

test('实时对话的档案也一样：往别的主机发的、不认识的空格子，载入时拦住', async () => {
  const talk = (await listVoiceProfiles()).find((p) => p.capabilities.speaks !== false)
  for (const [session, re] of [[{ endpoint: '//evil.example/x' }, /别的主机/], [{ query: { token: '$secret' } }, /不认识的空格子 \$secret/], [{ headers: { 'X-Key': '$kee' } }, /不认识的空格子 \$kee/]]) {
    assert.throws(() => validateVoiceProfile({ ...talk, session: { ...talk.session, ...session } }, 'x'), (e) => e.code === 'VOICE_CONFIG' && re.test(e.message), String(re))
  }
})

const it = (kind) => (id, connection, model, more) => ({ id, kind, connection, model, ...more })
/** 用户的设置目录，models.json 里是这几条；用完就删。 */
async function homeWith(t, models) {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-ears-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const connections = { openai: { vendor: 'openai' }, c_7f3a: { vendor: 'compatible', name: '书房那台', baseUrl: 'http://localhost:8000/v1' } }
  if (models) await writeFile(join(dir, 'models.json'), JSON.stringify({ version: 1, connections, models }))
  return { HAMMOCK_CONFIG_DIR: dir }
}

test('用户自己接的：补全成一样的档案，不混进自带的；没有 models.json 就什么都不多', async (t) => {
  assert.deepEqual(await listUserVoiceProfiles({ env: await homeWith(t) }), [])

  const ear = it('ear')
  const env = await homeWith(t, [
    ear('m_1', 'c_7f3a', 'whisper-large-v3', { label: '书房的 Whisper', tuning: { plain: true }, limits: { giveUpMs: 9000 } }), ear('m_2', 'c_7f3a', 'big'),
    ear('m_3', 'openai', good.model, { label: '我起的名字' }), ear('m_4', 'openai', 'gpt-next'), ear('m_5', 'moss', 'moss-live-1.1'),
    ear('m_6', 'deepseek', 'x'), ear('m_7', 'c_gone', 'y'), { ...ear('m_8', 'openai', 'gpt-x'), kind: 'model' }, ear('m_9', 'qwen', 'qwen-next'),
  ])
  const warnings = []
  const mine = await listUserVoiceProfiles({ env, onWarning: (m) => warnings.push(m) })
  const [plain, usual, same, next, moss, qwen] = mine
  assert.deepEqual(mine.map((p) => p.id), ['m_1', 'm_2', 'm_3', 'm_4', 'm_5', 'm_9'])
  assert.deepEqual(warnings.map((m) => /m_\d/.exec(m)[0]), ['m_6', 'm_7'])
  assert.deepEqual([plain.label, plain.provider, plain.tier], ['书房的 Whisper', 'c_7f3a', 'untested'])
  assert.deepEqual(plain.session, { name: '书房那台', upload: { endpoint: 'audio/transcriptions', form: { model: '$model', file: '$audio' } }, timing: { giveUpMs: 9000 } })
  assert.deepEqual(Object.keys(usual.session.upload.form), ['model', 'language', 'response_format', 'file'])
  assert.deepEqual(same, { ...good, id: 'm_3', label: '我起的名字' }, '型号就是自带的那个：两条路都有')
  assert.deepEqual([next.session.live, next.session.upload.model], [undefined, 'gpt-next'])
  assert.deepEqual([moss.connector, moss.provider], ['cloud-ear', 'moss'])
  assert.deepEqual([qwen.provider, qwen.session.name, qwen.model, qwen.session.upload.model], ['dashscope', '阿里云百炼', 'qwen-next', 'qwen-next'], '同一家在档案里用的是另一个名字')

  assert.deepEqual(await loadVoiceProfile('m_1', { env, onWarning: () => {} }), plain)
  await assert.rejects(loadVoiceProfile('m_404', { env, onWarning: () => {} }), { code: 'VOICE_CONFIG' })
  assert.ok((await listVoiceProfiles()).every((p) => !p.id.startsWith('m_')))
})

test('自己接的实时对话也由它给；想往别的主机发的跳过，密钥不能跟着去', async (t) => {
  const live = it('live')
  const env = await homeWith(t, [
    live('m_1', 'c_7f3a', 'some-live-1', { label: '我的 Live' }), live('m_2', 'c_7f3a', 'x', { tuning: { endpoint: 'wss://evil.example/x' } }),
    live('m_3', 'c_7f3a', 'x', { tuning: { endpoint: '//evil.example/x' } }), live('m_4', 'deepseek', 'x'), it('ear')('m_5', 'c_7f3a', 'some-live-1'),
  ])
  const warnings = []
  const [talk, ear, ...none] = await listUserVoiceProfiles({ env, onWarning: (m) => warnings.push(m) })
  assert.deepEqual([talk.id, talk.label, talk.provider, talk.connector, talk.capabilities.speaks], ['m_1', '我的 Live', 'c_7f3a', 'openai-realtime', undefined])
  assert.deepEqual([ear.id, ear.capabilities.speaks, none], ['m_5', false, []], '同一个型号，听写归听写')
  assert.deepEqual(warnings.map((m) => /m_\d/.exec(m)[0]), ['m_2', 'm_3', 'm_4'])
  assert.deepEqual(await loadVoiceProfile('m_1', { env, onWarning: () => {} }), talk)
})
