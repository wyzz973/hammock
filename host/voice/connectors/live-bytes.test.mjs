/**
 * 自带的会说话的档案，连上以后头几条发出去的是什么：地址、请求头、配置、一段声音、一句“知道就好”、一句要它说的。
 * 一个字节都锁住，存在 testing/live-bytes.json。有意改的才去改它：
 *   HAMMOCK_LIVE_BYTES=write node --test host/voice/connectors/live-bytes.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import test, { after } from 'node:test'
import VENDORS from '../../models/vendors.json' with { type: 'json' }
import { createVoiceSession, listVoiceProfiles } from '../index.mjs'
import { startFakeFor } from './testing/live-vendors.mjs'

const FILE = new URL('./testing/live-bytes.json', import.meta.url)
const KEY = 'fake-key-for-tests'
/** 每一家的密钥都是假的；地址用目录里的，和真的用起来一样推出来。 */
const env = {
  HAMMOCK_SECRETS_FILE: '/dev/null', HAMMOCK_CONFIG_DIR: '/dev/null', DASHSCOPE_WORKSPACE_ID: 'ws-test',
  ...Object.fromEntries(VENDORS.flatMap((v) => v.env?.key ?? []).map((name) => [name, KEY])),
}

const fakes = []
after(() => Promise.all(fakes.map((f) => f.close())))
const settle = () => new Promise((r) => setTimeout(r, 40))

/** 每次不一样的编号换成固定的，别的原样。 */
const plain = (text) => text.replace(/"((?:event_)?id)":"[^"]*"/g, '"$1":"（编号）"')

/** 连上去，照样发几条。@returns {Promise<{url:string, headers:Object, sent:any[]}>} */
async function sentBy(profile) {
  const fake = await startFakeFor(profile, { apiKey: KEY })
  fakes.push(fake)
  const out = { sent: [] }
  /** 要往哪儿连、带什么请求头都照记；人只到本机的假服务器。 */
  class Recorder extends WebSocket {
    constructor(url, { headers, protocols }) {
      const { pathname, search } = new URL(url)
      super(new URL(pathname + search, fake.liveUrl), { headers, protocols })
      Object.assign(out, { url, headers })
    }

    send(data) {
      out.sent.push(typeof data === 'string' ? JSON.parse(plain(data)) : `二进制 ${data.length} 字节：${Buffer.from(data).subarray(0, 4).toString('hex')}…`)
      super.send(data)
    }
  }
  const session = await createVoiceSession(profile.id, { instructions: '你是语音前台。', env, WebSocket: Recorder })
  await settle()
  session.appendAudio(Buffer.from([1, 0, 2, 0]))
  session.note({ text: '用户打开了无边记。' })
  await settle()
  session.say({ text: '存好了，在桌面上。', verbatim: profile.capabilities.verbatim === true })
  await settle()
  await session.close()
  return out
}

/** 一条消息一行，好看出改了哪一条。 */
const written = (all) => `{\n${Object.entries(all).map(([id, { url, headers, sent }]) => [
  `  ${JSON.stringify(id)}: {`, `    "url": ${JSON.stringify(url)},`, `    "headers": ${JSON.stringify(headers)},`, '    "sent": [',
  sent.map((m) => `      ${JSON.stringify(m)}`).join(',\n'), '    ]', '  }',
].join('\n')).join(',\n')}\n}\n`

const known = process.env.HAMMOCK_LIVE_BYTES === 'write' ? null : JSON.parse(readFileSync(FILE, 'utf8'))
const profiles = (await listVoiceProfiles()).filter((p) => p.capabilities.speaks !== false)
const now = {}

for (const profile of profiles) {
  test(`${profile.id}：发出去的和记着的一模一样`, async () => {
    now[profile.id] = await sentBy(profile)
    // 先比字串：对象比不出次序
    if (known) assert.equal(written({ [profile.id]: now[profile.id] }), written({ [profile.id]: known[profile.id] }))
  })
}

test('记着的不多不少', () => {
  if (!known) writeFileSync(FILE, written(now))
  else assert.deepEqual(Object.keys(known), profiles.map((p) => p.id))
})
