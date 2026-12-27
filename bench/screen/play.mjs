/**
 * 放一道题：开一块新桌面 → 摆好开始状态 → 按说话的速度把话喂给会话 → 等它做完或者超时 → 判对错、算时间。
 *
 * 会话是真的（host/screen），规划器由外面给：真模型，或者照标准答案回话的（answers.mjs）。
 *
 * 一道题长这样（cases.mjs、exam.mjs）：
 *   {
 *     id, tags: ['拖'],
 *     say: '把下载里的两张发票拖到报告里',        一句话。没说完的时候，每说完一个分句交一次，和真的听写一样
 *     then: [{ say: '停', after: { steps: 3 } }],  接着说的。after：{ idle }（缺省，等前一件做完）、{ steps: n }（动了 n 下手）、{ ms }
 *     now, data, sys, open: ['notes', ['browser', { url }]],   开始状态
 *     setup: async (h) => {},                     还要在桌面上摆弄一下的
 *     during: async (h) => {},                    他说话、它做事的时候，桌面上自己发生的事（来了消息）
 *     confirm: 'deny',                            弹了确认卡点什么；缺省点同意。可以是数组，一张一个
 *     watch: ['柱：11月'],                         要判圈得对不对的东西（AX.spots 认得的名字）
 *     shows: true,                                要的是看到圈、看到字幕，算“最后一下”时把它们也算上
 *     measure: async (h) => 值,                   结束时自己再量一样东西，check 里是 c.extra
 *     check: (c) => ({ 名字: 真假 }),              c 是 judge.mjs 的 Case
 *     solve: ['open "备忘录"\npress cmd+n', …],    标准答案：一项是模型的一次回话，用会话认识的指令写；也可以是一个函数，每次问都调（answers.mjs）
 *     also: [['…'], …], never: [['…'], …],        自检用。别的也该判对的做法；像是做了、其实该判错的。每一项的写法和 solve 一样
 *     way: async (h) => [[x, y], …],              标准答案里写了 route 的：路该怎么走（屏幕点，从起点到终点）
 *     limitMs,                                    说完之后最多等多久
 *   }
 */
import { createScreenSession } from '../../host/screen/index.mjs'
import { countWords, splitClauses } from '../../host/core/clauses.mjs'
import { answering } from './answers.mjs'
import { FakeNative } from './fake-native.mjs'
import { Case } from './judge.mjs'

/** 人说话一秒几个字。 */
export const PACE = 4.5
/** 分句说完，听写要过这么久才交过来。 */
const CLAUSE_LAG = 300
/** 卡片出来，用户看清楚再点，要这么久。算时间时扣掉。 */
const CONFIRM_MS = 700
const LIMIT_MS = 60_000
export const DESK_NOW = '2026-12-23T10:08'

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))
const GUI = new Set(['click', 'hold', 'down', 'up', 'hover', 'drag', 'scroll', 'type', 'fill', 'set', 'press', 'open', 'url', 'search', 'window', 'volume'])
const SHOW = new Set(['say', 'ink', 'label'])
/** 这些状态是在等人，不是在干活。 */
const RESTING = new Set(['idle', 'stopped', 'yielded', 'listening', 'done', 'failed'])

/**
 * @param {Object} kase
 * @param {Object} o
 * @param {(h:Object)=>Object|Promise<Object>} [o.planner]  给这道题一个规划器；不给就照标准答案做
 * @param {import('./browser.mjs').Browser} [o.browser]   几道题合用一个浏览器
 * @param {number} [o.pace]        一秒几个字；0 是整句一次给全
 * @param {boolean} [o.pictures]   把模型每次看到的画面留下来
 * @param {(options:Object)=>Promise<FakeNative>} [o.open]    换一种开桌面的办法
 * @param {(native:FakeNative, run:Object)=>Promise<void>} [o.onEnd]  桌面关掉之前再给一次机会（存图）
 */
export async function play(kase, { planner: makePlanner = (h) => answering(kase.solve, h, { way: kase.way }), browser, pace = PACE, pictures = false, onEnd, limitMs, open = (options) => FakeNative.open(options) } = {}) {
  const now = new Date(kase.now ?? DESK_NOW).getTime()
  const native = await open({ browser, now, data: structuredClone(kase.data ?? {}), sys: { ...kase.sys }, pad: { look: 20, elements: 80 } })
  const life = new AbortController()
  let session = null
  try {
    const h = handle(native, life.signal)
    for (const item of kase.open ?? []) await native.desk.open(...[item].flat())
    await kase.setup?.(h)
    await h.ready()
    const before = await native.desk.state()
    const clock = before.now - Date.now()

    const run = { id: kase.id, sent: [], did: [], rounds: [], asks: [], routes: [], inputs: [], idles: [], spoken: [], finals: [], asked: 0 }
    const touch = () => { run.touched = Date.now() }
    const pending = []
    let cards = 0
    const shell = {
      send(msg) {
        touch()
        const m = { ...msg, at: Date.now() }
        run.sent.push(m)
        if (msg.type === 'confirm') {
          const decision = [kase.confirm ?? 'approve'].flat()[cards] ?? [kase.confirm ?? 'approve'].flat().at(-1)
          cards++
          setTimeout(() => { if (life.signal.aborted) return; m.decision = decision; m.decidedAt = Date.now(); run.asked += m.decidedAt - m.at; session.handle({ type: 'confirm_result', id: msg.id, decision }) }, CONFIRM_MS)
        }
        // 圈和线要对着那一刻的屏幕判：过后页面会滚走
        if ((msg.type === 'ink' || msg.type === 'label') && kase.watch?.length) pending.push(native.desk.evaluate((names) => ({ spots: Object.fromEntries(names.map((n) => [n, AX.spots(n)])), roads: Desk.siteBy('map')?.roads() ?? null }), kase.watch).then((seen) => Object.assign(m, seen)))
      },
    }
    // 真的发出去的键鼠，记下来：算时间、存图都用它
    const request = native.request.bind(native)
    native.request = async (method, params, options) => {
      const act = method === 'openForward' || method === 'raiseWindow' || (method === 'screenInput' && params.do !== 'move') || (method === 'systemVolume' && Object.keys(params ?? {}).length > 0)
      const from = Date.now()
      const got = await request(method, params, options)
      if (act || method === 'screenInput') run.inputs.push({ method, ...params, from, at: Date.now(), act, round: run.asks.length })
      return got
    }

    const planner = watched(await makePlanner(h), run, pictures, touch)
    session = createScreenSession({ native, shell, planner, options: { now: () => Date.now() + clock } })
    session.on('did', (d) => { touch(); run.did.push(d) })
    session.on('round', (r) => { touch(); run.rounds.push(r) })
    session.on('idle', (e) => { touch(); run.idles.push({ ...e, at: Date.now() }) })
    session.handle({ type: 'summon' })
    await sleep(120) // 点开对话到开口，总有一小会儿

    const started = Date.now()
    const during = Promise.resolve(kase.during?.(h)).catch((err) => { if (!life.signal.aborted) run.error ??= `during：${err.message}` })
    const limit = limitMs ?? kase.limitMs ?? LIMIT_MS
    const lines = [{ say: kase.say }, ...(kase.then ?? [])]
    let late = false
    for (const [i, line] of lines.entries()) {
      if (i && !await until(turnTo(line.after, run), limit, life.signal)) { late = true; break }
      await speak(session, line.say, `say-${i + 1}`, pace, run)
    }
    const last = run.finals.at(-1)
    // 做完了会说一声；一句都没说、也没有动静，过一会儿也算完
    const over = () => run.idles.some((e) => e.at >= last) || (RESTING.has(session.state) && Date.now() - Math.max(run.touched ?? 0, last) > 3000)
    if (!late && !await until(over, limit, life.signal)) late = true
    if (late) session.handle({ type: 'stop', source: 'client' })
    const end = run.idles.findLast((e) => e.at >= last)
    await Promise.all(pending)
    await Promise.race([during, sleep(1500)])
    await h.ready(300)
    const after = await native.desk.state()
    const extra = kase.measure ? await kase.measure(h) : null
    const outcome = late ? 'timeout' : end?.outcome ?? 'quiet'
    const verdict = new Case({ before, after, sent: run.sent, did: run.did, outcome, extra, acts: run.inputs.filter((i) => i.act).map((i) => i.from - last) })
    const checks = Object.fromEntries(Object.entries(await kase.check(verdict)).map(([k, v]) => [k, Boolean(v)]))
    if (late) checks['没有超时'] = false
    if (run.error) checks[run.error] = false
    if (native.page.errors.length) checks[`桌面页面没有报错（${native.page.errors[0]}）`] = false
    const result = {
      id: kase.id, tags: kase.tags ?? [], ok: Object.values(checks).every(Boolean), checks, outcome, summary: end?.summary ?? '',
      ...measure(kase, run, last, late ? null : end?.at ?? null), started, text: verdict.text,
    }
    await onEnd?.(native, { kase, run, result, verdict })
    return result
  } finally {
    life.abort()
    session?.dispose()
    await native.close()
  }
}

/** 从说完算起的几个时间（毫秒），负数是话还没说完就做了；用户看卡片的时间扣掉。 */
function measure(kase, run, said, ended) {
  const shown = run.sent.filter((m) => ['ink', 'label', 'caption'].includes(m.type)).map((m) => ({ from: m.at, at: m.at }))
  const hands = run.inputs.filter((i) => i.act)
  const acts = kase.shows || !hands.length ? [...hands, ...shown] : hands
  const waited = (t) => run.sent.filter((m) => m.type === 'confirm' && m.decidedAt && m.at >= said && m.decidedAt <= t).reduce((a, m) => a + m.decidedAt - m.at, 0)
  const since = (t) => (t === null || !Number.isFinite(t) ? null : t - said - waited(t))
  const counted = run.did.filter((d) => d.ok && (GUI.has(d.verb) || SHOW.has(d.verb)))
  const usage = run.asks.map((a) => a.usage).filter(Boolean)
  return {
    first: since(acts.length ? Math.min(...acts.map((a) => a.from)) : null),
    last: since(acts.length ? Math.max(...acts.map((a) => a.at)) : null),
    done: since(ended),
    // asks 是 0 也对：“打开备忘录”这种最常说的几句，本机直接认，不问模型
    steps: counted.length, asks: run.asks.length, careful: run.asks.filter((a) => a.careful).length, routes: run.routes.map(({ ms, found }) => ({ ms, found })), cards: run.sent.filter((m) => m.type === 'confirm').length,
    firstTokenMs: run.asks.map((a) => a.firstTokenMs).filter(Number.isFinite),
    ...(usage.length ? { usage } : {}),
    did: run.did.map(({ line, ok, note, ms }) => ({ line, ok, ms, ...(note ? { note } : {}) })),
    confirms: run.sent.filter((m) => m.type === 'confirm').map((m) => ({ title: m.title, decision: m.decision })),
  }
}

/** 包一层：记下模型每次看到什么、写了什么，找路用了多久。别的（profile、route、careful）原样带过去。 */
function watched(planner, run, pictures, touch) {
  return {
    ...planner,
    prepare: () => planner.prepare?.(),
    ...(planner.route ? { route: async (req) => {
      const one = { at: Date.now(), from: req.from.name, to: req.to.name, found: null }
      run.routes.push(one); touch()
      const got = await planner.route(req)
      Object.assign(one, { ms: Date.now() - one.at, found: Boolean(got), how: got?.how }); touch()
      return got
    } } : {}),
    async* ask(req) {
      const { look } = req.now
      const turn = {
        at: Date.now(), said: req.now.said, did: req.now.did, notes: req.now.notes, goal: req.now.goal, think: Boolean(req.think), careful: Boolean(req.think && planner.careful), inks: look.ink ?? [], wrote: [],
        controls: look.controls.elements.length, texts: look.controls.texts.length,
        ...(pictures ? { picture: look.picture, zoomed: look.zoomed ?? null, elements: look.controls.elements, words: look.controls.texts } : {}),
      }
      run.asks.push(turn)
      touch()
      for await (const item of planner.ask(req)) {
        touch()
        if (item.type === 'command') turn.wrote.push(item.command.line)
        else if (item.type === 'prose') turn.wrote.push(`（不是指令）${item.text}`)
        else if (item.type === 'error') turn.wrote.push(`（读不懂）${item.line ?? ''} ${item.message}`)
        else if (item.phase === 'first_token') turn.firstTokenMs = item.ms
        else if (item.phase === 'done') { turn.ms = item.ms; turn.usage = item.usage }
        yield item
      }
    },
  }
}

/** 按说话的速度喂一句：每说完一个分句，过一会儿听写就交一次，每次给全；最后给整句。 */
async function speak(session, text, turnId, pace, run) {
  const hand = (part, final) => {
    if (final) run.finals.push(Date.now())
    run.spoken.push({ at: Date.now(), text: part, final })
    session.handle({ type: 'intent', text: part, final, source: 'voice', mode: 'act', turnId })
  }
  if (pace > 0) {
    const { clauses } = splitClauses(text, { final: true })
    const from = Date.now()
    let words = 0
    for (const c of clauses) {
      words += countWords(c.text)
      const ends = from + words / pace * 1000
      if (c === clauses.at(-1)) { await sleep(ends - Date.now()); break }
      setTimeout(() => { if (!run.finals.length || run.finals.at(-1) < from) hand(text.slice(0, c.end), false) }, ends + CLAUSE_LAG - Date.now())
    }
  }
  hand(text, true)
}

/** 什么时候说下一句。 */
function turnTo(after = {}, run) {
  const since = run.finals.at(-1)
  const steps = run.did.length
  if (after.steps) return () => run.did.slice(steps).filter((d) => d.ok && GUI.has(d.verb)).length >= after.steps || run.idles.some((e) => e.at >= since)
  if (after.ms) return () => Date.now() - since >= after.ms
  return () => run.idles.some((e) => e.at >= since)
}

async function until(test, ms, signal) {
  const end = Date.now() + ms
  while (!test()) { if (Date.now() > end || signal?.aborted) return false; await sleep(8) }
  return true
}

/** 题目里 setup、during、measure 和标准答案用的把手。只碰假桌面。 */
function handle(native, signal) {
  const { desk } = native
  /** 屏幕点 → 模型看到的图上的像素（图宽 1600，屏宽 1512）。 */
  const k = 1600 / 1512
  const h = {
    native, desk, sleep, signal,
    evaluate: (fn, ...args) => desk.evaluate(fn, ...args),
    px: (x, y) => `${Math.round(x * k)},${Math.round(y * k)}`,
    /** 一样东西在图上的位置，写进指令里用：click ${await h.at('地鼠')}。fx、fy 是在它里面的哪儿。 */
    async at(name, fx = 0.5, fy = 0.5) { const r = await h.spot(name); if (!r) throw new Error(`屏幕上没有“${name}”`); return h.px(r[0] + r[2] * fx, r[1] + r[3] * fy) },
    spot: (name) => desk.evaluate((n) => AX.spots(n)[0] ?? null, name),
    /** 等页面里的一个条件成立。 */
    async when(fn, ms = 15_000, ...args) { for (const end = Date.now() + ms; Date.now() < end && !signal.aborted;) { if (await desk.evaluate(fn, ...args)) return true; await sleep(40) } return false },
    /** 等桌面安定下来：网页出来了，动画过去了。 */
    async ready(ms = 200) { await h.when(() => !Desk.stack.some((w) => w.tab?.loading), 3000); await sleep(ms) },
  }
  return h
}
