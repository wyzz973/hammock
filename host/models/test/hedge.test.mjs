/**
 * 发出去的请求迟迟不开口：再发一份，谁先开口用谁（connectors/hedge.mjs）。全部离线，用很短的真实时间。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { hedged } from '../connectors/hedge.mjs'
import { createScreenPlanner } from '../screen.mjs'
import { PROVIDER, fakeFetch } from './helpers.mjs'

const speaks = (ev) => ev.type === 'text'

/** 每一份请求照剧本来：[毫秒, 事件]，事件是 Error 就断开；剧本走完还没有 done 就一直挂着。 */
function server(...scripts) {
  const sent = []
  const open = (signal) => {
    const script = scripts[sent.length]
    const one = { aborted: false }
    sent.push(one)
    signal.addEventListener('abort', () => { one.aborted = true }, { once: true })
    return (async function* () {
      for (const [ms, ev] of script) {
        await sleep(ms, undefined, { signal })
        if (ev instanceof Error) throw ev
        yield ev
        if (ev.type === 'done') return
      }
      await sleep(60_000, undefined, { signal })
    })()
  }
  return { open, sent }
}
const text = (delta) => ({ type: 'text', delta })
const OPEN = { type: 'open', status: 200 }
const DONE = { type: 'done', finishReason: 'stop' }
async function run(scripts, options = {}) {
  const s = server(...scripts)
  const chosen = []
  const got = []
  let error = null
  try {
    for await (const ev of hedged(s.open, { afterMs: 30, speaks, onChosen: (second) => chosen.push(second), ...options })) got.push(ev)
  } catch (err) { error = err }
  return { got, error, chosen, sent: s.sent }
}

test('第一份很快就开口：只发一份，事件一个不少、次序不变', async () => {
  const r = await run([[[1, OPEN], [1, text('a')], [320, text('b')], [1, DONE]]], { afterMs: 250 })
  assert.deepEqual(r.got, [OPEN, text('a'), text('b'), DONE])
  assert.deepEqual([r.sent.length, r.chosen], [1, [false]], '开口之后停得再久也不发第二份')
})

test('第一份收下了却不开口：再发一份，用后发的，先发的掐掉；只连上不算开口', async () => {
  const r = await run([[[1, OPEN]], [[1, OPEN], [5, text('b')], [1, DONE]]])
  assert.deepEqual(r.got, [OPEN, text('b'), DONE])
  assert.deepEqual(r.chosen, [true])
  assert.deepEqual(r.sent.map((s) => s.aborted), [true, true])
})

test('发了第二份之后第一份先开口：用第一份', async () => {
  const r = await run([[[1, OPEN], [45, text('a')], [1, DONE]], [[1, OPEN], [500, text('b')], [1, DONE]]])
  assert.deepEqual(r.got, [OPEN, text('a'), DONE])
  assert.deepEqual([r.sent.length, r.chosen], [2, [false]])
  assert.equal(r.sent[1].aborted, true)
})

test('一份断了还有另一份；两份都断了、或者还没发第二份就断了，照原来的报', async () => {
  const saved = await run([[[1, OPEN], [40, new Error('先断的')]], [[20, text('b')], [1, DONE]]])
  assert.deepEqual([saved.got, saved.error], [[text('b'), DONE], null])
  const both = await run([[[40, new Error('先断的')]], [[20, new Error('后断的')]]])
  assert.equal(both.error.message, '后断的')
  const early = await run([[[1, new Error('没发出去')]]], { afterMs: 5000 }) // 机器再忙也轮不到第二份
  assert.deepEqual([early.error.message, early.sent.length], ['没发出去', 1])
})

test('外面叫停、或者不再往下读：两份都断开，不留着', async () => {
  const ctl = new AbortController()
  setTimeout(() => ctl.abort(), 50)
  const stopped = await run([[[1, OPEN]], [[1, OPEN]]], { signal: ctl.signal })
  assert.equal(stopped.error.name, 'AbortError')
  assert.deepEqual(stopped.sent.map((s) => s.aborted), [true, true])

  const s = server([[1, text('a')], [1, text('b')], [1, DONE]])
  for await (const ev of hedged(s.open, { afterMs: 30, speaks })) { if (ev.type === 'text') break }
  await sleep(5)
  assert.equal(s.sent[0].aborted, true)
})

const sse = (t) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: t } }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`

test('规划器：按档案的 flowHedgeMs 再发一份一样的；没写这一项的、要想一想的，都只发一份', async () => {
  const look = { seq: 1, at: 0, display: { id: 1, x: 0, y: 0, width: 100, height: 60 }, picture: { data: 'AAAA', width: 100, height: 60 }, front: null, controls: { elements: [], texts: [] } }
  const now = { said: [{ text: '点一下按钮' }], did: [], notes: [], look }
  const profile = { id: 't', label: 't', vendor: 'x', provider: 'x', connector: 'openai-chat', model: 'm', capabilities: { vision: true, coordSpace: 'view-px' }, tuning: { thinking: 'off', flowHedgeMs: 30 } }
  const make = (fetch, options) => createScreenPlanner('t', { profile, provider: PROVIDER, fetch, ...options })
  const collect = async (planner, req) => { const items = []; for await (const item of planner.ask({ now, ...req })) items.push(item); return items }

  const fetch = fakeFetch([{ hang: true }, sse('click #1\ndone "好了"\n')])
  const items = await collect(await make(fetch))
  assert.deepEqual(items.filter((i) => i.type === 'command').map((i) => i.command.verb), ['click', 'done'])
  assert.equal(items.find((i) => i.phase === 'first_token').resent, true)
  assert.equal(fetch.calls.length, 2)
  assert.deepEqual(fetch.calls[0].body, fetch.calls[1].body)
  assert.equal(fetch.calls[0].aborted, true)

  const slow = fakeFetch([{ hang: true }])
  await assert.rejects(collect(await make(slow, { tuning: { flowHedgeMs: 0 }, limits: { firstEventMs: 60, stallMs: 60 } })), { code: 'TIMEOUT' })
  assert.equal(slow.calls.length, 1)

  const thinking = fakeFetch([{ hang: true }])
  await assert.rejects(collect(await make(thinking, { limits: { firstEventMs: 90, stallMs: 90 } }), { think: true }), { code: 'TIMEOUT' })
  assert.equal(thinking.calls.length, 1)
})
