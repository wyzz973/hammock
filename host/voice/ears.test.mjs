/** 听写各家：档案和厂商目录对得上；厂商叫什么只写在这两处，前台和主机的代码里不许再出现。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { vendorIdOf } from '../models/providers.mjs'
import VENDORS from '../models/vendors.json' with { type: 'json' }
import { voiceError } from './connectors/base.mjs'
import { dialOf } from './connectors/socket.mjs'
import { OPEN, wiring } from './connectors/cloud-ear.mjs'
import { DIALECTS } from './connectors/cloud-ear/commit.mjs'
import { LIVE } from './connectors/cloud-ear/profile.mjs'
import { requestOf } from './connectors/cloud-ear/upload.mjs'
import { urlOf } from './connectors/fill.mjs'
import { troubleText } from './front/errors.mjs'
import { createVoiceSession, listVoiceProfiles, resolveVoiceCredentials } from './index.mjs'

const all = (await listVoiceProfiles()).filter((p) => p.capabilities.speaks === false)
const ears = all.filter((p) => p.id !== 'on-device')
const vendorOf = (id) => VENDORS.find((v) => v.id === id)

test('每份云端听写的档案，字幕里的名字就是目录里的名字；目录里写着能听的，都有档案', () => {
  for (const p of ears) {
    const vendor = vendorOf(vendorIdOf(p.provider))
    assert.equal(p.session.name, vendor?.name, p.id)
    assert.ok(vendor.kinds.includes('ear'), p.id)
  }
  const able = VENDORS.filter((v) => !v.hidden && v.kinds.includes('ear') && v.id !== 'compatible').map((v) => v.id)
  assert.deepEqual(able.filter((id) => !ears.some((p) => vendorIdOf(p.provider) === id)), [])
})

test('选单里先摆出来的几家排好了次序，别的收在“更多”里；写着试过的，只有用真密钥跑通过的', () => {
  const first = all.filter((p) => p.place).sort((a, b) => a.place - b.place)
  assert.deepEqual(first.map((p) => [p.place, p.id]), [[1, 'moss-ear'], [2, 'openai-ear'], [3, 'doubao-ear'], [4, 'siliconflow-ear'], [5, 'on-device']])
  assert.deepEqual(all.filter((p) => p.verified || p.tier !== 'untested').map((p) => [p.id, p.verified]), [['moss-ear', '2026-12-25'], ['on-device', '2026-12-23']])
})

test('登记着的几族、每族的几种说法，和真的代码对得上', () => {
  assert.deepEqual(Object.keys(OPEN), Object.keys(LIVE))
  assert.deepEqual(Object.keys(DIALECTS), LIVE.commit)
})

test('哪一家怎么连的代码坏了，只用本机听写的照样起得来', () => {
  const code = `import { registerHooks } from 'node:module'
    registerHooks({ load: (url, about, next) => (/cloud-ear\\/commit|moss-ear\\/live/.test(url) ? { format: 'module', source: '坏了 (', shortCircuit: true } : next(url, about)) })
    const { createVoiceSession, loadVoiceConnector } = await import(${JSON.stringify(new URL('./index.mjs', import.meta.url).href)})
    await (await createVoiceSession('on-device')).close()
    console.log(await loadVoiceConnector('cloud-ear').then(() => '没坏', (e) => e.name))`
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).trim(), 'SyntaxError')
})

test('没有密钥、有密钥还差地址，说的不一样', async () => {
  const env = { HAMMOCK_SECRETS_FILE: '/nowhere/secrets.env', HAMMOCK_CONFIG_DIR: '/nowhere' }
  for (const [id, more, want] of [['openai-ear', {}, 'no_key'], ['qwen-ear', {}, 'no_key'], ['qwen-ear', { DASHSCOPE_API_KEY: 'fake-key-for-tests' }, 'no_base']]) {
    const session = await createVoiceSession(id, { env: { ...env, ...more } })
    assert.deepEqual(await new Promise((ok) => session.on('source', ok)), { source: 'local', why: want }, id)
    await session.close()
  }
})

test('云端的用不了，字幕上照实说是为什么：证书不认、那边坏了，都不说成连不上', () => {
  const say = (id, more) => {
    const profile = ears.find((p) => p.id === id)
    return troubleText(wiring({ profile, credentials: { apiKey: 'k', baseUrl: 'http://127.0.0.1' } }).whyOf(voiceError('VOICE_CONNECT', 'x', more)), profile)
  }
  const untrusted = { cause: Object.assign(new Error('x'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }) }
  assert.deepEqual([untrusted, { status: 503 }, { status: 402 }, { status: 404 }, { status: 429 }, { status: 400 }, {}].map((more) => say('groq-ear', more)), [
    'Groq 证书不受信任', 'Groq 服务异常', 'Groq 额度已用尽', 'Groq 模型不可用', 'Groq 繁忙', '无法连接 Groq', '无法连接 Groq',
  ].map((what) => `${what}，已切换到本机识别`))
  // MOSS 只分得出没钱、密钥不对，别的一概算连不上，下一句照试
  assert.deepEqual([untrusted, { status: 503 }, { status: 402 }].map((more) => say('moss-ear', more)), ['无法连接 MOSS，已切换到本机识别', '无法连接 MOSS，已切换到本机识别', 'MOSS 额度已用尽，已切换到本机识别'])
})

/** 照文档写的，一家一行：去哪儿、另外带什么头、正文里有什么。♪ 是声音。 */
const REQUESTS = `
moss          https://api.mosi.cn/v1/audio/transcriptions | Authorization: Bearer KEY | model=moss-transcribe-diarize-pro stream=true response_format=verbose_json keyterms=["周牧野","Slack"] file=♪
openai        https://api.openai.com/v1/audio/transcriptions | Authorization: Bearer KEY | model=gpt-transcribe response_format=json languages[]=zh keywords[]=周牧野 keywords[]=Slack file=♪
siliconflow   https://api.siliconflow.cn/v1/audio/transcriptions | Authorization: Bearer KEY | model=FunAudioLLM/SenseVoiceSmall file=♪
groq          https://api.groq.com/openai/v1/audio/transcriptions | Authorization: Bearer KEY | model=whisper-large-v3-turbo response_format=json language=zh file=♪
mistral       https://api.mistral.ai/v1/audio/transcriptions | Authorization: Bearer KEY | model=voxtral-mini-transcribe-3 language=zh context_bias=周牧野 context_bias=Slack file=♪
xai-voice     https://api.grok.com/v1/stt | Authorization: Bearer KEY | model=grok-voice-transcribe-2.0 language=zh keyterm=周牧野 keyterm=Slack file=♪
elevenlabs    https://api.elevenlabs.io/v1/speech-to-text | xi-api-key: KEY | model_id=scribe_v3 language_code=zh tag_audio_events=false keyterms=周牧野 keyterms=Slack file=♪
deepgram      https://api.deepgram.com/v1/listen?model=nova-3&language=zh&smart_format=true&mip_opt_out=true&redact_usage=true&keyterm=周牧野&keyterm=Slack | Authorization: Token KEY | ♪
assemblyai    https://sync.assemblyai.com/v1/transcribe | Authorization: KEY, X-AAI-Model: universal-3-6-pro | config={"language_codes":["zh"],"keyterms_prompt":["周牧野","Slack"]} audio=♪
gemini        https://generativelanguage.googleapis.com/v1beta/interactions | x-goog-api-key: KEY | {"model":"gemini-transcribe-1","store":false,"input":[{"type":"audio","data":"♪","mime_type":"audio/wav"}],"generation_config":{"transcription_config":{"language_codes":["cmn-Hans-CN"],"custom_vocabulary":["周牧野","Slack"]}}}
zhipu         https://open.bigmodel.cn/api/paas/v4/audio/transcriptions | Authorization: Bearer KEY | model=glm-asr-2512 file=♪
stepfun       https://api.stepfun.com/v1/audio/asr/sse | Authorization: Bearer KEY | {"audio":{"data":"♪","input":{"transcription":{"model":"stepaudio-3-asr","language":"zh","hotwords":["周牧野","Slack"]},"format":{"type":"wav"}}}}
minimax       https://api.minimax.cn/v1/speech_to_text | Authorization: Bearer KEY, language: zh | model=asr-1.0 response_format=json file=♪
tencent       https://tokenhub.tencentmaas.com/v1/tenlai/asrproxy/hy/sentence_recognition | Authorization: Bearer KEY | {"model":"hy-asr-3.0","source_type":1,"data":"♪","data_len":684,"voice_encode_format":"wav"}
dashscope     https://llm-x.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation | Authorization: Bearer KEY | {"model":"qwen-audio-3.1-asr-flash","input":{"messages":[{"role":"user","content":[{"type":"input_audio","input_audio":{"data":"data:audio/wav;base64,♪"}}]}]},"parameters":{"format":"wav","sample_rate":"16000","language_hints":["zh"],"vocabulary":{"周牧野":4,"Slack":4}}}
openrouter    https://openrouter.ai/api/v1/audio/transcriptions | Authorization: Bearer KEY | model=openai/whisper-large-v3 language=zh file=♪
`.trim().split('\n').map((line) => line.replace(/ +/, ' ')).sort()

test('整段的每一家：发去哪儿、带哪几格，和文档写的一样', () => {
  const rows = ears.filter((p) => p.session.upload).map((p) => {
    const at = vendorOf(p.provider)
    const { url, headers: { 'Content-Type': _, Accept, ...headers }, body } = requestOf({ spec: p.session.upload, profile: p, credentials: { apiKey: 'KEY', baseUrl: at.baseUrl ?? at.workspaceUrl.replace('{id}', 'llm-x') }, locale: 'zh-CN', pcm: Buffer.alloc(640), names: ['周牧野', 'Slack'] })
    const form = [...body.toString('latin1').matchAll(/name="([^"]+)"(?:; filename="[^"]+")?\r\n(?:Content-Type: [^\r]+\r\n)?\r\n([\s\S]*?)\r\n(?=------pcm16)/g)]
      .map(([, name, v]) => `${name}=${v.startsWith('RIFF') ? '♪' : Buffer.from(v, 'latin1')}`).join(' ')
    const said = form || (body.subarray(0, 4).toString() === 'RIFF' ? '♪' : body.toString().replace(/UklG[\w+/=]+/, '♪'))
    return `${p.provider} ${decodeURI(url)} | ${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join(', ')} | ${said}`
  })
  assert.deepEqual(rows.sort(), REQUESTS)
})

test('换了地址的（反代），听写和实时对话都跟着去那儿：那把密钥不能发到官方的主机上', async () => {
  const nowhere = { HAMMOCK_SECRETS_FILE: '/nowhere/secrets.env', HAMMOCK_CONFIG_DIR: '/nowhere' }
  const profiles = (await listVoiceProfiles()).filter((p) => p.provider !== 'on-device')
  let moved = 0
  for (const p of profiles) {
    const own = vendorOf(p.provider), { key, base } = { ...vendorOf(own.as), ...own }.env
    if (!base) continue
    const { baseUrl } = await resolveVoiceCredentials(p, { env: { ...nowhere, [key[0]]: 'fake-key-for-tests', [base]: 'https://mirror.invalid/v1' } })
    const { live, upload, endpoint } = p.session
    for (const way of [live, upload, { endpoint }].filter((x) => x?.endpoint)) assert.equal(new URL(urlOf(way, baseUrl)).host, 'mirror.invalid', p.id)
    moved++
  }
  assert.ok(moved > 10)
  const grok = profiles.find((p) => p.id === 'grok-voice-3')
  const credentials = await resolveVoiceCredentials(grok, { env: { ...nowhere, XAI_API_KEY: 'fake-key-for-tests' } })
  assert.equal(dialOf({ profile: grok, credentials }, { endpoint: 'realtime', query: { model: '$model' } }).url, 'wss://api.grok.com/v1/realtime?model=grok-voice-3.0', '没换的照旧')
})

test('前台和主机的代码里没有写死哪一家', () => {
  const names = VENDORS.map((v) => v.name).filter((name) => name && name !== '自定义')
  const files = ['front.mjs', ...['front/', '../app/'].flatMap((dir) => readdirSync(new URL(dir, import.meta.url)).map((f) => dir + f))]
  for (const file of files.filter((f) => /(?<!\.test|testing)\.mjs$/.test(f))) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
    assert.deepEqual(names.filter((name) => code.includes(name)), [], file)
  }
})
