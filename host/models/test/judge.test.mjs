/**
 * 一句话判定（judge.mjs）的单元测试：假的 fetch，不连网，不读本机的凭据。
 * 覆盖两种结论、流式首个字母就下结论、读不懂的输出、超时、出错、中止信号、轨迹事件、边听边做的两种问法
 * （partial、context），以及样例集的形状。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createUtteranceJudge, readAnswer, judgeInstructions, JUDGE_INSTRUCTIONS, JUDGE_TIMEOUT_MS, JUDGE_PROFILE } from '../judge.mjs'
import { fakeFetch, readJson, FIXTURES, PROVIDER } from './helpers.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** chat/completions 的流：每个字符串是一个 content 增量；end 为 false 时不发结束块（配合 hang 用）。 */
function chatSse(deltas, { end = true, reasoning = [] } = {}) {
  const lines = []
  for (const r of reasoning) lines.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { reasoning_content: r } }] })}\n\n`)
  for (const d of deltas) lines.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: d } }] })}\n\n`)
  if (end) {
    lines.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 150, completion_tokens: 1 } })}\n\n`)
    lines.push('data: [DONE]\n\n')
  }
  return lines.join('')
}

/** Responses 接口的流。 */
function responsesSse(deltas) {
  const ev = (type, body) => `event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`
  return [
    ev('response.created', { response: { id: 'resp_1' } }),
    ev('response.output_item.added', { output_index: 0, item: { type: 'message', id: 'msg_1', role: 'assistant', content: [] } }),
    ...deltas.map((d) => ev('response.output_text.delta', { output_index: 0, delta: d })),
    ev('response.output_item.done', { output_index: 0, item: { type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: deltas.join('') }] } }),
    ev('response.completed', { response: { id: 'resp_1', output: [], usage: { input_tokens: 150, output_tokens: 1 } } }),
  ].join('')
}

function captureTracer() {
  const events = []
  return { events, event(name, attrs) { events.push({ name, ...attrs }) } }
}

/** 响应头永远不来的 fetch（直到被中止）。 */
function pendingFetch() {
  const calls = []
  const fn = (url, init) => new Promise((_, reject) => {
    const call = { url, body: JSON.parse(init.body), aborted: false }
    calls.push(call)
    init.signal?.addEventListener('abort', () => { call.aborted = true; reject(new DOMException('aborted', 'AbortError')) }, { once: true })
  })
  fn.calls = calls
  return fn
}

async function makeJudge(fetch, options = {}, profileId = 'deepseek-flash') {
  const tracer = captureTracer()
  const judge = await createUtteranceJudge(profileId, { provider: PROVIDER, fetch, tracer, ...options })
  return { judge, tracer }
}

test('读回答：第一个字母或数字决定，跳过包装，全角归一', () => {
  assert.equal(readAnswer(''), null)
  assert.equal(readAnswer('  \n'), null)
  assert.equal(readAnswer('**'), null, '还没读到字母')
  assert.equal(readAnswer('T'), 'T')
  assert.equal(readAnswer('**T**'), 'T')
  assert.equal(readAnswer(' "c"'), 'C')
  assert.equal(readAnswer('Task'), 'T')
  assert.equal(readAnswer('Ｔ'), 'T', '全角字母')
  assert.equal(readAnswer('u'), 'U')
  assert.equal(readAnswer('好的'), 'other')
  assert.equal(readAnswer('A: T'), 'other', '只看第一个字母')
})

test('两种结论：T 是 task，C 是 chat；请求里只有这句话和固定的说明', async () => {
  const fetch = fakeFetch([chatSse(['T']), chatSse(['C'])])
  const { judge, tracer } = await makeJudge(fetch)
  assert.equal(judge.profile.id, 'deepseek-flash')
  assert.equal(judge.timeoutMs, JUDGE_TIMEOUT_MS)
  assert.equal(await judge('帮我打开 Safari'), 'task')
  assert.equal(await judge('三百二十乘以十五等于多少'), 'chat')

  const body = fetch.calls[0].body
  assert.ok(fetch.calls[0].url.endsWith('/chat/completions'))
  assert.deepEqual(body.messages, [
    { role: 'system', content: JUDGE_INSTRUCTIONS },
    { role: 'user', content: '用户说：「帮我打开 Safari」' },
  ], '只有固定的说明和这句话，没有屏幕内容')
  assert.equal(body.tools, undefined)
  assert.deepEqual(body.thinking, { type: 'disabled' }, '思考能关就关')
  assert.ok(body.max_tokens > 0 && body.max_tokens <= 8, `输出限制到几个 token：${body.max_tokens}`)
  assert.equal(body.stream, true)
  assert.equal(fetch.calls[1].body.messages[0].content, JUDGE_INSTRUCTIONS, '说明每次都一样（利于前缀缓存）')

  assert.equal(tracer.events.length, 2, '每次判定一条轨迹事件')
  const [a, b] = tracer.events
  assert.equal(a.name, 'voice.judge')
  assert.equal(a.profile, 'deepseek-flash')
  assert.equal(a.verdict, 'task')
  assert.equal(a.timedOut, false)
  assert.equal(a.outcome, 'ok')
  assert.equal(a.answer, 'T')
  assert.ok(Number.isFinite(a.ms) && a.ms >= 0)
  assert.equal(b.verdict, 'chat')
  assert.ok(!JSON.stringify(tracer.events).includes('Safari'), '轨迹里不记这句话的文字')
})

test('流式：拿到第一个字母就下结论并断开，不等流结束', async () => {
  // 流在 T 之后就停住不动：要是等流结束，就只能等到超时
  const fetch = fakeFetch([{ text: chatSse(['T'], { end: false }), hang: true }])
  const { judge, tracer } = await makeJudge(fetch, { timeoutMs: 3000 })
  const t0 = performance.now()
  assert.equal(await judge('把这个窗口最小化'), 'task')
  assert.ok(performance.now() - t0 < 1000, '没有等到超时')
  assert.equal(tracer.events[0].timedOut, false)
  assert.equal(tracer.events[0].outcome, 'ok')
  await wait(10)
  assert.equal(fetch.calls[0].aborted, true, '下结论之后断开了连接')
})

test('流式：字母前面的空白和包装分几块到达也读得出来', async () => {
  const fetch = fakeFetch([chatSse(['\n', '*', '*', 'C', '**'])])
  const { judge } = await makeJudge(fetch)
  assert.equal(await judge('嗯嗯'), 'chat')
})

test('Responses 接口：思考关成 none，输出上限按接口要求不小于 16', async () => {
  const fetch = fakeFetch([responsesSse(['C'])])
  const { judge, tracer } = await makeJudge(fetch, {}, 'gpt-6.1-terra')
  assert.equal(await judge('今天星期几'), 'chat')
  const body = fetch.calls[0].body
  assert.ok(fetch.calls[0].url.endsWith('/responses'))
  assert.deepEqual(body.reasoning, { effort: 'none' })
  assert.equal(body.max_output_tokens, 16)
  assert.deepEqual(body.input, [{ role: 'system', content: JUDGE_INSTRUCTIONS }, { role: 'user', content: [{ type: 'input_text', text: '用户说：「今天星期几」' }] }])
  assert.equal(tracer.events[0].answer, 'C')
})

test('思考档位：没有思考的不发参数，关不掉的用档案里的最低档', async () => {
  const f1 = fakeFetch([chatSse(['T'])])
  const { judge: grok } = await makeJudge(f1, {}, 'grok-4.20-non-reasoning')
  assert.equal(await grok('打开蓝牙'), 'task')
  assert.equal(f1.calls[0].body.reasoning_effort, undefined)
  assert.equal(f1.calls[0].body.thinking, undefined)
  const f2 = fakeFetch([chatSse(['T'])])
  const { judge: always } = await makeJudge(f2, {}, 'grok-4.7')
  assert.equal(await always('打开蓝牙'), 'task')
  assert.equal(f2.calls[0].body.reasoning_effort, 'low')
})

test('拿不准（U）：按 unsure 选项算，缺省算 chat', async () => {
  const fetch = fakeFetch([chatSse(['U']), chatSse(['U'])])
  const { judge, tracer } = await makeJudge(fetch)
  assert.equal(await judge('这个字太小了'), 'chat')
  assert.equal(tracer.events[0].outcome, 'unsure')
  const { judge: eager } = await makeJudge(fetch, { unsure: 'task' })
  assert.equal(await eager('这个字太小了'), 'task')
})

test('读不懂的输出一律算 chat：别的字、只有思考、空回答', async () => {
  const fetch = fakeFetch([chatSse(['好的，', '我来']), chatSse([], { reasoning: ['让我想想'] }), chatSse([])])
  const { judge, tracer } = await makeJudge(fetch)
  assert.equal(await judge('帮我打开 Safari'), 'chat')
  assert.equal(await judge('帮我打开 Safari'), 'chat')
  assert.equal(await judge('帮我打开 Safari'), 'chat')
  assert.deepEqual(tracer.events.map((e) => [e.outcome, e.answer ?? null]), [['unreadable', 'other'], ['unreadable', null], ['unreadable', null]])
})

test('超时：响应头不来、或者流开着却没有字，到点返回 chat 并断开', async () => {
  const pending = pendingFetch()
  const { judge, tracer } = await makeJudge(pending, { timeoutMs: 40 })
  const t0 = performance.now()
  assert.equal(await judge('把 Wi-Fi 关了'), 'chat')
  const ms = performance.now() - t0
  assert.ok(ms >= 35 && ms < 1000, `按时返回：${Math.round(ms)}ms`)
  assert.deepEqual([tracer.events[0].outcome, tracer.events[0].timedOut, tracer.events[0].verdict], ['timeout', true, 'chat'])
  await wait(5)
  assert.equal(pending.calls[0].aborted, true)

  const silent = fakeFetch([{ text: '', hang: true }])
  const { judge: j2, tracer: t2 } = await makeJudge(silent, { timeoutMs: 40 })
  assert.equal(await j2('把 Wi-Fi 关了'), 'chat')
  assert.equal(t2.events[0].timedOut, true)
  await wait(5)
  assert.equal(silent.calls[0].aborted, true)
})

test('出错一律算 chat，不抛错：HTTP 错误、流里的错误、连不上', async () => {
  const warnings = []
  const fetch = fakeFetch([
    { status: 429, text: `{"error":{"message":"rate limited for ${PROVIDER.apiKey}"}}` },
    'data: {"error":{"message":"upstream failed"}}\n\n',
  ])
  const { judge, tracer } = await makeJudge(fetch, { onWarning: (w) => warnings.push(w) })
  assert.equal(await judge('帮我打开 Safari'), 'chat')
  assert.equal(await judge('帮我打开 Safari'), 'chat')
  const offline = async () => { throw new TypeError('fetch failed') }
  const { judge: j2, tracer: t2 } = await makeJudge(offline)
  assert.equal(await j2('帮我打开 Safari'), 'chat')
  assert.deepEqual(tracer.events.map((e) => [e.outcome, e.error]), [['error', 'HTTP_429'], ['error', 'STREAM_ERROR']])
  assert.deepEqual([t2.events[0].outcome, t2.events[0].error, t2.events[0].timedOut], ['error', 'NETWORK', false])
  assert.deepEqual(warnings, ['判定出错：busy HTTP_429', '判定出错：STREAM_ERROR'], '只有代号，没有接口的原话，也就没有密钥')
})

test('中止信号：等回答时中止立刻返回 chat 并断开；已经中止的不发请求', async () => {
  const fetch = fakeFetch([{ text: '', hang: true }])
  const { judge, tracer } = await makeJudge(fetch, { timeoutMs: 5000 })
  const controller = new AbortController()
  const pending = judge('把这封邮件转发给财务', { signal: controller.signal, turnId: 't_7' })
  await wait(20)
  const t0 = performance.now()
  controller.abort()
  assert.equal(await pending, 'chat')
  assert.ok(performance.now() - t0 < 200, '不等超时')
  assert.deepEqual([tracer.events[0].outcome, tracer.events[0].timedOut, tracer.events[0].turnId], ['aborted', false, 't_7'])
  await wait(5)
  assert.equal(fetch.calls[0].aborted, true)

  const none = fakeFetch([])
  const { judge: j2, tracer: t2 } = await makeJudge(none)
  assert.equal(await j2('帮我打开 Safari', { signal: AbortSignal.abort() }), 'chat')
  assert.equal(none.calls.length, 0)
  assert.equal(t2.events[0].outcome, 'aborted')
})

test('没有文字不发请求；坏掉的轨迹记录器也不让判定抛错', async () => {
  const none = fakeFetch([chatSse(['T'])])
  const { judge, tracer } = await makeJudge(none)
  assert.equal(await judge('   '), 'chat')
  assert.equal(await judge(undefined), 'chat')
  assert.equal(none.calls.length, 0)
  assert.deepEqual(tracer.events.map((e) => e.outcome), ['empty', 'empty'])
  const broken = await createUtteranceJudge('deepseek-flash', { provider: PROVIDER, fetch: none, tracer: { event() { throw new Error('disk full') } } })
  assert.equal(await broken('帮我打开 Safari'), 'task')
})

test('奇怪的参数也不抛错：第二个参数是 null、signal 不是 AbortSignal、说明回调自己抛错', async () => {
  const fetch = fakeFetch([chatSse(['T']), chatSse(['C']), { status: 500, text: 'boom' }])
  const { judge, tracer } = await makeJudge(fetch, { onWarning() { throw new Error('logger down') } })
  assert.equal(await judge('帮我打开 Safari', null), 'task')
  assert.equal(await judge('讲个笑话吧', { signal: {} }), 'chat')
  const t0 = performance.now()
  assert.equal(await judge('帮我打开 Safari'), 'chat')
  assert.ok(performance.now() - t0 < JUDGE_TIMEOUT_MS / 2, '出错立刻返回，不等到超时')
  assert.deepEqual(tracer.events.map((e) => e.outcome), ['ok', 'ok', 'error'])
})

test('档案不存在时创建就报错；不给档案时用 JUDGE_PROFILE', async () => {
  await assert.rejects(createUtteranceJudge('no-such-profile', { provider: PROVIDER, fetch: fakeFetch([]) }), /没有这个能力档案/)
  const judge = await createUtteranceJudge(undefined, { provider: PROVIDER, fetch: fakeFetch([]) })
  assert.equal(judge.profile.id, JUDGE_PROFILE)
})

test('只要最可能的那个字母：带上档案里 flowBody 的字段（deepseek-flash 是 temperature 0）；档案没写就什么都不多带', async () => {
  const fetch = fakeFetch([chatSse(['T']), chatSse(['T'])])
  const { judge } = await makeJudge(fetch)
  await judge('打开备忘录。')
  assert.equal(fetch.calls[0].body.temperature, 0)

  const raw = await readJson(join(FIXTURES, '..', 'profiles', 'deepseek-flash.json'))
  const { flowBody, ...tuning } = raw.tuning
  assert.deepEqual(flowBody, { temperature: 0 })
  const plain = await makeJudge(fetch, { profile: { ...raw, tuning } })
  await plain.judge('打开备忘录。')
  assert.ok(!('temperature' in fetch.calls[1].body))
})

test('partial：用户还在说。说明换一份，“没说完的半句”不再算 C，轨迹里记一笔', async () => {
  const fetch = fakeFetch([chatSse(['T'])])
  const { judge, tracer } = await makeJudge(fetch)
  assert.equal(await judge('把状态筛选切到待审批，', { partial: true, turnId: 't_1' }), 'task')
  const [system, user] = fetch.calls[0].body.messages
  assert.equal(system.content, judgeInstructions({ partial: true }))
  assert.ok(!system.content.includes('没说完的半句'))
  assert.match(system.content, /用户还在说话/)
  assert.match(system.content, /后面还没说完不要紧/)
  assert.deepEqual(user, { role: 'user', content: '用户说：「把状态筛选切到待审批，」' })
  const { ms, ...event } = tracer.events[0]
  assert.deepEqual(event, { name: 'voice.judge', profile: 'deepseek-flash', verdict: 'task', timedOut: false, outcome: 'ok', answer: 'T', turnId: 't_1', partial: true })
})

test('context：上一句和“正在做”写在这句话前面，说明里讲清楚接着说的也是 T；轨迹里不记上一句', async () => {
  const fetch = fakeFetch([chatSse(['T']), chatSse(['T']), chatSse(['C']), chatSse(['T'])])
  const { judge, tracer } = await makeJudge(fetch)
  assert.equal(await judge('再把李四也勾上', { context: { previous: '勾选  赵桂英。\n' } }), 'task')
  assert.equal(await judge('好了不用了', { context: { previous: '往下翻', busy: true } }), 'task')
  assert.equal(await judge('谢谢', { context: { busy: true } }), 'chat')
  assert.equal(await judge('不对，是郭明，', { partial: true, context: { previous: '勾选赵桂英。', busy: true } }), 'task')

  const sent = fetch.calls.map((c) => c.body.messages)
  assert.equal(sent[0][0].content, judgeInstructions({ followUp: true }))
  assert.match(sent[0][0].content, /接着前面那件事说的/)
  assert.ok(sent[0][0].content.includes('没说完的半句'), '说完了的一句，半句照旧算 C')
  assert.equal(sent[0][1].content, '他前面交代的：「勾选 赵桂英。」（已经交给电脑）\n用户说：「再把李四也勾上」')
  assert.equal(sent[1][1].content, '他前面交代的：「往下翻」（电脑正在做）\n用户说：「好了不用了」')
  assert.equal(sent[2][1].content, '电脑正在做他前面交代的事。\n用户说：「谢谢」')
  assert.equal(sent[3][0].content, judgeInstructions({ partial: true, followUp: true }))
  assert.ok(!sent[3][0].content.includes('没说完的半句') && sent[3][0].content.includes('接着前面那件事说的'))
  assert.deepEqual(tracer.events.map((e) => [e.partial ?? false, e.context ?? false]), [[false, true], [false, true], [false, true], [true, true]])
  assert.ok(!/赵桂英|往下翻/.test(JSON.stringify(tracer.events)))
})

test('没有 partial、context 里什么都没有：请求和平常一个字不差', async () => {
  const cases = [undefined, null, { partial: false }, { partial: 'yes' }, { context: null }, { context: {} }, { context: { previous: '  ', busy: false } }, { context: { previous: 42, busy: 1 } }, { context: '勾选赵桂英' }]
  const fetch = fakeFetch(cases.map(() => chatSse(['C'])))
  const { judge, tracer } = await makeJudge(fetch)
  for (const opts of cases) await judge('嗯，挺好', opts)
  for (const [i, call] of fetch.calls.entries()) assert.deepEqual(call.body, fetch.calls[0].body, `第 ${i + 1} 种`)
  assert.deepEqual(fetch.calls[0].body.messages, [{ role: 'system', content: JUDGE_INSTRUCTIONS }, { role: 'user', content: '用户说：「嗯，挺好」' }])
  assert.equal(judgeInstructions(), JUDGE_INSTRUCTIONS)
  assert.ok(tracer.events.every((e) => !('partial' in e) && !('context' in e)))
})

test('很长的上一句只取开头一段；测量用的自定义说明照样管用', async () => {
  const fetch = fakeFetch([chatSse(['T'])])
  const { judge } = await makeJudge(fetch, { instructions: '自己的说明' })
  await judge('不对', { partial: true, context: { previous: '长'.repeat(900) } })
  const [system, user] = fetch.calls[0].body.messages
  assert.equal(system.content, '自己的说明')
  assert.equal(user.content.match(/长+/)[0].length, 200)
})

test('边听边做的样例集：两边都有，标注齐全，不重复', async () => {
  const j = await readJson(join(FIXTURES, 'judge-flow.json'))
  for (const [group, min] of [['partial', 12], ['context', 12], ['both', 4]]) {
    assert.ok(j[group].length >= min, `${group} 只有 ${j[group].length} 句`)
    assert.ok(j[group].some((u) => u.label === 'task') && j[group].some((u) => u.label === 'chat'), group)
    for (const u of j[group]) {
      assert.ok(u.label === 'task' || u.label === 'chat', u.text)
      assert.equal(u.partial === true, group !== 'context', u.text)
      assert.equal(Boolean(u.context?.previous), group !== 'partial', u.text)
      assert.ok(!/\d{5,}|@|https?:/.test(`${u.text}${u.context?.previous ?? ''}`), `不含像个人信息的东西：${u.text}`)
    }
    assert.equal(new Set(j[group].map((u) => u.text)).size, j[group].length, `${group} 有重复的`)
  }
})

test('样例集：至少 60 句，task 和 chat 各半，标注齐全，不重复，不含像个人信息的东西', async () => {
  const set = await readJson(join(FIXTURES, 'judge-utterances.json'))
  const items = set.utterances
  assert.ok(Array.isArray(items) && items.length >= 60, `句数 ${items?.length}`)
  const task = items.filter((u) => u.label === 'task').length
  const chat = items.filter((u) => u.label === 'chat').length
  assert.equal(task + chat, items.length, '只有 task 和 chat 两种标注')
  assert.equal(task, chat, '两类各半')
  assert.equal(new Set(items.map((u) => u.text)).size, items.length, '没有重复的句子')
  for (const u of items) {
    assert.ok(typeof u.text === 'string' && u.text.trim(), '每句都有文字')
    assert.ok(set._kinds[u.kind], `类别 ${u.kind} 有说明`)
    assert.ok(set._kinds[u.kind].startsWith(`${u.label}：`), `“${u.text}”的类别 ${u.kind} 和标注 ${u.label} 对得上`)
    assert.ok(!/\d{6,}|@|https?:/.test(u.text), `“${u.text}”不像个人信息`)
  }
  for (const kind of ['math', 'time-weather', 'partial', 'backchannel', 'aside', 'screen']) {
    assert.ok(items.some((u) => u.kind === kind), `有容易错的一类：${kind}`)
  }
})
