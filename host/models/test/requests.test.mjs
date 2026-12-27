/**
 * 内置档案发出去的请求一个字都不许变：每份档案、每种请求，连地址和请求头一起，和 fixtures/requests.json 比。
 * 密钥和地址走平常那条路（环境变量、secrets.env、config.json），所以选哪一家也一起比了。
 *
 * 有意改了请求的，先看清差别，再更新存下来的那份：
 *   node --test --test-update-snapshots host/models/test/requests.test.mjs
 */
import test from 'node:test'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { createUtteranceJudge } from '../judge.mjs'
import { createScreenPlanner } from '../screen.mjs'
import { FIXTURES, fakeFetch, isolate, reply } from './helpers.mjs'

process.env.TZ = 'Asia/Shanghai' // 请求里写着几点几分

const BUILT_IN = ['deepseek-flash', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.3-astra', 'grok-4.20-non-reasoning', 'grok-4.7']

// 假密钥就写成自己的名字：快照里看得出用的是哪一把
await isolate({
  secrets: 'HAMMOCK_PROXY_BASE_URL=https://proxy.invalid/v1\nHAMMOCK_PROXY_KEY_A=fake-key-proxy-a\nHAMMOCK_PROXY_KEY_B=fake-key-proxy-b\n',
  config: { api_key: 'fake-key-deepseek', base_url: 'https://api.deepseek.com/v1' },
})

const picture = { data: 'cGljdHVyZQ==', width: 1600, height: 1000, mime: 'image/jpeg' }
const display = { id: 1, x: 0, y: 0, width: 1440, height: 900 }
const front = { windowId: '11', name: '备忘录', title: '购物清单', bundleId: 'com.apple.Notes', x: 100, y: 80, width: 900, height: 640, displayId: 1 }
const look = {
  seq: 7, at: Date.parse('2026-12-25T07:30:00Z'), display, displays: [display, { id: 2, x: 1440, y: 0, width: 1920, height: 1080 }], picture, front,
  cursor: { x: 700, y: 450 }, quiet: false, changed: { parts: [[144, 90, 40, 20]], share: 0.001 },
  windows: [front, { windowId: '12', name: '邮件', title: '收件箱', displayId: 2 }],
  controls: {
    elements: [
      { id: '3', role: 'AXCheckBox', label: '牛奶', checked: false, bounds: [120, 200, 20, 20] },
      { id: '4', role: 'AXTextField', label: '标题', value: '购物清单', focused: true, bounds: [120, 120, 400, 30] },
      { id: '5', role: 'AXSlider', label: '字号', value: 18, min: 9, max: 36, bounds: [600, 120, 120, 20] },
    ],
    texts: [{ text: '明天下午去买', bounds: [150, 200, 120, 20] }],
  },
  trail: [{ at: Date.parse('2026-12-25T07:29:59.600Z'), data: 'dHJhaWw=', mime: 'image/jpeg' }],
  zoomed: { data: 'em9vbWVk', mime: 'image/png' },
}
const turns = [
  { seen: { said: [{ text: '打开备忘录' }], did: [], notes: [], look }, wrote: 'open "备忘录"' },
  { seen: { said: [{ text: '把牛柰勾上' }], did: [{ line: 'open "备忘录"', ok: true }], notes: ['他点了一下鼠标'], look }, wrote: 'click [勾选框] in "牛奶" 144,233' },
]
const now = { goal: '把牛奶勾上，字号调大一点', said: [{ text: '再把标题改成周末清单', again: true }], did: [{ line: 'click [勾选框] in "牛奶" 144,233', ok: false, note: '没有反应' }], notes: [], look }

/** 动手、想一想、找路、描线、找东西，和一句话的判定。 */
async function send(id, fetch) {
  const planner = await createScreenPlanner(id, { fetch })
  for await (const _ of planner.ask({ turns, now })) { /* 只看发了什么 */ }
  for await (const _ of planner.ask({ turns, now, think: true })) { /* 同上 */ }
  await planner.trace({ picture, from: { name: '南门', at: [120.4, 800] }, to: { name: '地铁站', at: [900, 90.6] } })
  await planner.follow({ picture, name: '蓝色虚线', from: { name: '起点', at: [10, 20] }, to: { name: '终点' } })
  await planner.find({ picture, name: '齿轮图标', look: true, beside: '字号', said: '把字号调大一点', not: [[610.2, 120]], grip: true })
  await (await createUtteranceJudge(id, { fetch }))('打开计算器', { partial: true })
  return ['ask', 'think', 'trace', 'follow', 'find', 'judge']
}

/** 长的提示词好几份档案共用，只存一遍，用散列指过去。每次都变的会话编号换成全零。 */
function shorten(value, texts) {
  return JSON.parse(JSON.stringify(value), (_, v) => {
    if (typeof v !== 'string') return v
    const text = v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, '00000000-0000-0000-0000-000000000000')
    if (text.length <= 300) return text
    const name = `text:${createHash('sha256').update(text).digest('hex').slice(0, 12)}`
    texts[name] = text.split('\n')
    return name
  })
}

test('内置档案发出去的请求：地址、请求头、请求体和存下来的一字不差', async (t) => {
  const texts = {}
  const requests = {}
  for (const id of BUILT_IN) {
    const fetch = fakeFetch(Array(8).fill(reply('none')))
    const names = await send(id, fetch)
    requests[id] = Object.fromEntries(names.map((name, i) => { const { url, headers, body } = fetch.calls[i]; return [name, shorten({ url, headers, body }, texts)] }))
  }
  t.assert.fileSnapshot({ requests, texts }, join(FIXTURES, 'requests.json'))
})
