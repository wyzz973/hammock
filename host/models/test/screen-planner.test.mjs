import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createScreenPlanner } from '../screen.mjs'
import { ModelError, failureOf, retryAfter, whyFailed } from '../connectors/base.mjs'
import { fakeFetch } from './helpers.mjs'

/** 接管整台电脑用的规划器：快的那个动手，看得准的那个想一想、找路。 */

const profile = (id, more = {}) => ({ id, label: id, vendor: 'x', provider: 'x', connector: 'openai-chat', model: id, capabilities: { vision: true, coordSpace: 'view-px', ...more }, tuning: { thinking: 'off' } })
const provider = { name: 'x', baseUrl: 'https://example.invalid/v1', apiKey: 'k' }
const sse = (text) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
const look = { seq: 1, at: 0, display: { id: 1, x: 0, y: 0, width: 100, height: 60 }, picture: { data: 'AAAA', width: 100, height: 60 }, front: null, controls: { elements: [], texts: [] } }
const now = { said: [{ text: '点一下' }], did: [], notes: [], look }

async function pair({ fast, slow, slowProfile = profile('slow') }, options) {
  const fetches = { fast: fakeFetch(fast ?? []), slow: fakeFetch(slow ?? []) }
  const careful = await createScreenPlanner('slow', { profile: slowProfile, provider, fetch: fetches.slow })
  return { fetches, planner: await createScreenPlanner('fast', { profile: profile('fast'), provider, fetch: fetches.fast, careful, ...options }) }
}
const lines = async (stream) => { const out = []; for await (const item of stream) if (item.type === 'command') out.push(item.command.line); return out }

test('平常问快的；要想一想的那几轮问看得准的', async () => {
  const { planner, fetches } = await pair({ fast: [sse('click 1,2')], slow: [sse('click 3,4')] })
  assert.deepEqual(await lines(planner.ask({ now })), ['click 1,2'])
  assert.deepEqual(await lines(planner.ask({ now, think: true })), ['click 3,4'])
  assert.deepEqual([fetches.fast.calls.length, fetches.slow.calls.length], [1, 1])
})

test('看得准的那个限流了：歇到它说的时候，歇着就不再等它，说得出是谁、为什么；要想一想的也直接问快的', async () => {
  const { planner, fetches } = await pair({ fast: [sse('click 1,2')], slow: [{ status: 503, text: '{"error":{"message":"Service temporarily unavailable"}}', headers: { 'retry-after': '300' } }] })
  const spot = () => planner.spot({ picture: look.picture, name: '齿轮', look: true })
  assert.equal(planner.dim, null)
  assert.equal(await spot(), null)
  assert.deepEqual(planner.dim, { who: 'slow', why: '服务异常' })
  assert.deepEqual([await spot(), await planner.along({ picture: look.picture, name: '线', from: {}, to: {} })], [null, null])
  assert.deepEqual(await lines(planner.ask({ now, think: true })), ['click 1,2'])
  assert.deepEqual([fetches.fast.calls.length, fetches.slow.calls.length], [1, 1])
})

test('看得准的那个：说图里没有，不算它不行；他停下来的，也不算', async () => {
  const { planner, fetches } = await pair({ slow: [sse('没有'), { text: '', hang: true }, sse('40,20')] })
  const spot = (signal) => planner.spot({ picture: look.picture, name: '齿轮', look: true, signal })
  assert.deepEqual(await spot(), { point: null })
  const stop = new AbortController(), asked = spot(stop.signal)
  setTimeout(() => stop.abort(), 20)
  assert.deepEqual([await asked, planner.dim], [null, null])
  assert.deepEqual(await spot(), { point: [40, 20] })
  assert.equal(fetches.slow.calls.length, 3)
})

test('隔多久再来：几秒、一个时刻都认；没写的、过了的、看不懂的不算', () => {
  const after = (v) => retryAfter(new Headers(v === null ? {} : { 'retry-after': v }), Date.parse('2026-12-25T04:00:00Z'))
  assert.deepEqual([after('300'), after('1.5'), after('Fri, 25 Dec 2026 04:01:00 GMT'), after(null), after('0'), after('Fri, 25 Dec 2026 03:00:00 GMT'), after('soon')], [300_000, 1500, 60_000, null, null, null, null])
})

test('看得准的那个出了错：还是快的来答', async () => {
  const { planner, fetches } = await pair({ fast: [sse('click 1,2')], slow: [{ status: 401, text: '{"error":{"message":"no"}}' }] })
  assert.deepEqual(await lines(planner.ask({ now, think: true })), ['click 1,2'])
  assert.equal(fetches.slow.calls.length, 1)
})

const broke = { status: 402, text: '{"error":{"message":"Insufficient Balance"}}' }
const items = async (stream) => { const out = []; for await (const item of stream) out.push(item); return out }

test('快的那个没钱了：看得准的顶上，说清是谁换谁、为什么；接下来直接问它，不再去碰壁', async () => {
  const { planner, fetches } = await pair({ fast: [broke], slow: [sse('click 3,4'), sse('click 5,6')] })
  const got = await items(planner.ask({ now }))
  assert.deepEqual(got.find((x) => x.phase === 'stand_in'), { type: 'model', phase: 'stand_in', from: 'fast', to: 'slow', why: '额度已用尽' })
  assert.deepEqual(got.filter((x) => x.type === 'command').map((x) => x.command.line), ['click 3,4'])
  assert.deepEqual(await lines(planner.ask({ now })), ['click 5,6'])
  assert.deepEqual([fetches.fast.calls.length, fetches.slow.calls.length], [1, 2])
})

test('顶上的那个也不行：回头再试快的；都不行，报的是平常用的那个', async () => {
  const { planner } = await pair({ fast: [broke, sse('click 1,2'), broke], slow: [sse('click 3,4'), { status: 500, text: '{}' }, { status: 500, text: '{}' }] })
  await lines(planner.ask({ now }))
  assert.deepEqual(await lines(planner.ask({ now })), ['click 1,2'])
  await assert.rejects(lines(planner.ask({ now })), (err) => err.who === 'fast' && whyFailed(err) === '额度已用尽')
  const alone = await createScreenPlanner('fast', { profile: profile('fast'), provider, fetch: fakeFetch([broke]) })
  await assert.rejects(lines(alone.ask({ now })), (err) => err.who === 'fast' && err.status === 402)
})

const said = (status, message, headers) => ({ status, text: JSON.stringify({ error: { message } }), headers })

test('没钱、密钥不对、不让用的一时半会儿好不了：歇十分钟再去找它；别的歇二十秒', async (t) => {
  let clock = 1000
  t.mock.method(performance, 'now', () => clock)
  for (const [out, restS] of [
    [broke, 600], [said(401, ''), 600], [said(500, ''), 20], [said(429, 'slow down'), 20], [said(400, 'Unknown parameter: foo'), 20],
    // 403 不管正文说的是什么，都是一口回绝
    [said(403, ''), 600], [said(403, 'Country, region, or territory not supported'), 600], [said(403, 'Your organization must be verified.'), 600], [said(403, 'used all available credits'), 600],
    [said(403, 'model_not_found'), 600], [said(403, 'content_policy_violation'), 600],
    // 别的状态码报的同一件事
    [said(400, 'User location is not supported for the API use.'), 600], [said(400, 'API key not valid.'), 600], [said(404, ''), 600], [said(400, 'This model does not support image inputs'), 600], [said(502, 'Upstream: Insufficient Balance'), 600],
    // 它自己说了的听它的
    [said(403, '', { 'retry-after': '30' }), 30],
  ]) {
    const { planner } = await pair({ fast: [out, sse('click 1,2')], slow: [sse('click 3,4'), sse('click 5,6')] })
    await lines(planner.ask({ now }))
    clock += restS * 1000 - 1000
    assert.deepEqual(await lines(planner.ask({ now })), ['click 5,6'], `${out.status} ${out.text}：还歇着`)
    clock += 2000
    assert.deepEqual(await lines(planner.ask({ now })), ['click 1,2'], `${out.status} ${out.text}：歇够了`)
  }
})

test('看得准的那个：用不了的才歇，说得出原因；只是这一次问得不合适的不算，下一回照样请它', async () => {
  const twice = async (out) => {
    const { planner, fetches } = await pair({ slow: [out, sse('40,20')] })
    const spot = () => planner.spot({ picture: look.picture, name: '齿轮', look: true })
    return [await spot(), planner.dim?.why ?? null, (await spot())?.point ?? null, fetches.slow.calls.length]
  }
  for (const [out, why] of [
    [said(403, 'Country, region, or territory not supported'), '不支持当前地区'], [said(403, 'Your organization must be verified.'), '密钥无权使用此模型'], [said(403, 'Incorrect API key provided'), '密钥无效'],
    [said(404, ''), '模型不存在'], [said(429, 'Too many tokens, please wait before trying again.'), '繁忙'],
  ]) assert.deepEqual(await twice(out), [null, why, null, 1], out.text)
  for (const out of [said(400, 'image size is not supported'), said(400, 'content_filter'), said(413, '')]) assert.deepEqual(await twice(out), [null, null, [40, 20], 2], out.text)
})

test('动手的和看得准的是同一个：用不了就由顶班的来，说得出它写位置没有那么准；歇够了再回去找原来那个', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let clock = 1000
  t.mock.method(performance, 'now', () => clock)
  const sharp = profile('sharp'), out = { status: 503, text: '{"error":{"message":"no accounts"}}', headers: { 'retry-after': '300' } }
  sharp.tuning.precise = true
  const fetches = { sharp: fakeFetch([sse('click 1,2'), out, sse('click 7,8')]), relief: fakeFetch([sse('click 3,4'), sse('click 5,6')]) }
  const standby = await createScreenPlanner('relief', { profile: profile('relief'), provider, fetch: fetches.relief })
  const planner = await createScreenPlanner('sharp', { profile: sharp, provider, fetch: fetches.sharp, careful: 'sharp', standby })
  assert.deepEqual([planner.careful, planner.spot, planner.precise], [null, null, true])
  assert.deepEqual([await lines(planner.ask({ now })), planner.precise], [['click 1,2'], true])
  const got = await items(planner.ask({ now, think: true }))
  assert.deepEqual(got.find((x) => x.phase === 'stand_in'), { type: 'model', phase: 'stand_in', from: 'sharp', to: 'relief', why: '服务异常', blur: true })
  assert.deepEqual([got.filter((x) => x.type === 'command').map((x) => x.command.line), planner.precise, planner.dim], [['click 3,4'], false, null])
  clock += 299_000 // 它说五分钟后再来
  assert.deepEqual(await lines(planner.ask({ now })), ['click 5,6'])
  clock += 2000
  assert.deepEqual([await lines(planner.ask({ now })), planner.precise], [['click 7,8'], true])
  assert.deepEqual([fetches.sharp.calls.length, fetches.relief.calls.length], [3, 2])
})

test('有看得准的那个就由它顶，用不着另外的顶班的', async () => {
  const relief = fakeFetch([sse('click 9,9')])
  const careful = await createScreenPlanner('slow', { profile: profile('slow'), provider, fetch: fakeFetch([sse('click 3,4')]) })
  const standby = await createScreenPlanner('relief', { profile: profile('relief'), provider, fetch: relief })
  const planner = await createScreenPlanner('fast', { profile: profile('fast'), provider, fetch: fakeFetch([broke]), careful, standby })
  assert.deepEqual([await lines(planner.ask({ now })), relief.calls.length], [['click 3,4'], 0])
})

test('写到一半断的不换人：写出来的可能已经做了', async () => {
  const cut = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'click 1,2\nclick 3' } }] })}\n\n`)); setTimeout(() => c.error(new Error('断了')), 5) } }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  const slow = fakeFetch([sse('click 9,9')])
  const careful = await createScreenPlanner('slow', { profile: profile('slow'), provider, fetch: slow })
  const planner = await createScreenPlanner('fast', { profile: profile('fast'), provider, fetch: cut, careful })
  await assert.rejects(lines(planner.ask({ now })))
  assert.equal(slow.calls.length, 0)
})

test('谁不行了、换了谁，说给日志的只有代号：接口的原话里可能引着他说的话', async () => {
  const quote = JSON.stringify({ error: { code: 'x', message: 'cannot parse: 给小明发消息说我晚点到' } })
  const offline = async () => { throw new TypeError('给小明发消息说我晚点到') }
  for (const [fetch, codes] of [
    [fakeFetch([{ status: 400, text: quote }]), 'bad_request HTTP_400'], [fakeFetch([{ status: 503, text: quote }]), 'down HTTP_503'], [fakeFetch([`data: ${quote}\n\n`]), 'STREAM_ERROR'], [offline, 'offline NETWORK'],
  ]) {
    const warned = []
    const one = (id, options) => createScreenPlanner(id, { profile: profile(id), provider, ...options })
    await lines((await one('fast', { fetch, careful: await one('slow', { fetch: fakeFetch([sse('click 3,4')]) }), onWarning: (w) => warned.push(w) })).ask({ now }))
    assert.deepEqual(warned, [`fast 不行了，换 slow：${codes}`])
  }
  const warned = []
  const { planner } = await pair({ slow: [broke] }, { onWarning: (w) => warned.push(w) })
  assert.equal(await planner.spot({ picture: look.picture, name: '齿轮', look: true }), null)
  assert.deepEqual(warned, ['slow 不行了，先不请它看：no_money HTTP_402'])
})

test('为什么不行：几个字给人看；同一个状态码，正文说的是什么就说什么；5xx 都是那边的毛病，不细分', () => {
  const why = (status, message = '', code = null) => whyFailed(new ModelError(message, { status, code }))
  assert.equal(why(402), '额度已用尽')
  assert.equal(why(429, '{"error":{"code":"insufficient_quota"}}'), '额度已用尽')
  assert.equal(why(429, 'Too many requests'), '繁忙')
  const throttled = new ModelError('Too many tokens, please wait before trying again.', { status: 429 })
  assert.deepEqual([failureOf(throttled), whyFailed(throttled)], ['busy', '繁忙'], '说的是每分钟的量，不是一次读不下')
  assert.equal(why(401), '密钥无效')
  assert.equal(why(403), '密钥无权使用此模型')
  assert.equal(why(403, 'Country, region, or territory not supported'), '不支持当前地区')
  assert.equal(why(403, 'monthly spending limit'), '额度已用尽')
  assert.equal(why(403, 'Incorrect API key provided'), '密钥无效')
  assert.deepEqual([why(500), why(503), why(504), why(529)], Array(4).fill('服务异常'))
  assert.equal(why(null, '连接模型接口失败：fetch failed', 'NETWORK'), '无法连接')
  assert.equal(why(400, 'bad image'), '无法处理此请求')
  assert.equal(why(null, '模型接口在流中报错：something odd', 'STREAM_ERROR'), null)
})

test('找路交给看得准的；出错、没有看得准的，都是 null', async () => {
  const picture = { data: 'AAAA', width: 100, height: 60 }
  const req = { picture, from: { name: '甲', at: [1, 2] }, to: { name: '乙', at: [50, 40] } }
  const { planner } = await pair({ slow: [sse('路线 1,2 50,2 50,40\n说明 往东走'), { status: 500, text: '{}' }] })
  assert.deepEqual(await planner.route(req), { points: [[1, 2], [50, 2], [50, 40]], how: '往东走' })
  assert.equal(await planner.route(req), null)
  const alone = await createScreenPlanner('fast', { profile: profile('fast'), provider, fetch: fakeFetch([]) })
  assert.equal(await alone.route(req), null)
  assert.equal(alone.careful, null)
})

test('两个模型读写位置的约定不一样：不混用', async () => {
  const { planner, fetches } = await pair({ fast: [sse('click 1,2')], slow: [], slowProfile: profile('slow', { coordSpace: 'norm-1000' }) })
  assert.equal(planner.careful, null)
  assert.deepEqual(await lines(planner.ask({ now, think: true })), ['click 1,2'])
  assert.equal(fetches.slow.calls.length, 0)
})

test('搭不起来的说一声是谁、为什么', async () => {
  const warned = []
  const careful = await createScreenPlanner('slow', { profile: profile('slow', { coordSpace: 'norm-1000' }), provider, fetch: fakeFetch([]) })
  await createScreenPlanner('fast', { profile: profile('fast'), provider, fetch: fakeFetch([]), careful, onWarning: (w) => warned.push(w) })
  assert.deepEqual(warned, ['看得更准的那个模型没有用上：slow 写位置的办法和 fast 不一样'])
})

test('等多久听档案的，调用方给的再盖一层', async () => {
  const silent = (_, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }) }) // 和真的一样，断开时抛信号给的原因
  const make = (limits, options) => createScreenPlanner('one', { profile: { ...profile('one'), limits }, provider, fetch: silent, ...options })
  const quick = { firstEventMs: 60, stallMs: 60, spotMs: 40, routeMs: 40 }
  const t0 = performance.now()
  for (const one of [await make(quick), await make({ firstEventMs: 60_000, stallMs: 60_000 }, { limits: quick })]) await assert.rejects(lines(one.ask({ now })), { code: 'TIMEOUT' })
  for (const what of ['spot', 'route', 'along']) {
    const planner = await createScreenPlanner('fast', { profile: profile('fast'), provider, fetch: silent, careful: await make(quick) })
    assert.equal(await planner[what]({ picture: look.picture, name: '齿轮', from: { at: [1, 2] }, to: { at: [3, 4] } }), null)
    assert.deepEqual(planner.dim, { who: 'one', why: '响应超时' })
  }
  assert.ok(performance.now() - t0 < 3000)
})

test('关不掉思考的，输出另外给它留；没写的一个字不多', async () => {
  const budgets = async (tuning) => {
    const fetch = fakeFetch([sse('none'), sse('1,2'), sse('路线 没有'), sse('路线 没有')])
    const one = { ...profile('one'), tuning: { thinking: 'low', precise: true, ...tuning } }
    const planner = await createScreenPlanner('one', { profile: one, provider, fetch })
    await lines(planner.ask({ now }))
    const at = { picture: look.picture, name: '线', from: { at: [1, 2] }, to: { at: [3, 4] } }
    await planner.find(at)
    await planner.route(at)
    await planner.along(at)
    return fetch.calls.map((c) => c.body.max_tokens)
  }
  assert.deepEqual([await budgets({}), await budgets({ thinkTokens: 2000 })], [[4000, 60, 600, 600], [6000, 2060, 2600, 2600]])
})

test('单独问位置，也按它写位置的办法问、按它的办法读回来：图上的像素对得上', async () => {
  const picture = { data: 'AAAA', width: 1600, height: 1000 }
  for (const [coordSpace, spot, route, unit] of [
    ['view-px', '800,250', '路线 160,100 800,250', '（这张图上的像素）'], ['norm-1000', '500,250', '路线 100,100 500,250', '（横竖都按 0 到 1000 算）'], ['norm-1', '0.5,0.25', '路线 0.1,0.1 0.5,0.25', '（横竖都是 0 到 1 的小数）'],
  ]) {
    const fetch = fakeFetch([sse(spot), sse(route), sse(route)])
    const one = await createScreenPlanner('one', { profile: { ...profile('one', { coordSpace }), tuning: { thinking: 'off', precise: true } }, provider, fetch })
    const ends = { picture, name: '虚线', from: { name: '甲', at: [160, 100] }, to: { name: '乙', at: [800, 250] } }
    assert.deepEqual(await one.find({ picture, name: '齿轮', look: true, not: [[160, 100]] }), { point: [800, 250] }, coordSpace)
    assert.deepEqual([(await one.route(ends)).points, (await one.along(ends)).points], [[[160, 100], [800, 250]], [[160, 100], [800, 250]]], coordSpace)
    const from = route.split(' ')[1]
    for (const { body } of fetch.calls) {
      assert.ok(body.messages[0].content.includes(unit), coordSpace)
      const { text } = body.messages[1].content.find((p) => p.type === 'text')
      assert.ok(text.includes(from) && text.includes('1600×1000') === (coordSpace === 'view-px'), text)
    }
  }
})
