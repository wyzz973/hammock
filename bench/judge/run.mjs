#!/usr/bin/env node
/**
 * 量一句话的判定（host/models/judge.mjs）：是交代它做事，还是闲聊、和旁人说话。对每个档案把样例集
 * （host/models/fixtures/judge-utterances.json，190 句，两类各半）跑一遍，打印准确率、两类各自的错判、耗时的中位数和 90 分位、超时次数。
 * 真的调用模型，每句一次请求，要花钱。只发样例集里编的句子；密钥和地址不打印。
 *
 *   node bench/judge/run.mjs [档案…] [--timeout 1200] [--wait 4000] [--unsure chat|task]
 *                            [--limit N] [--kinds a,b] [--max-requests 200] [--gap 100] [--out 文件] [--verbose]
 *
 * 不给档案时跑 deepseek-flash、gpt-6.1-terra、grok-4.20-non-reasoning。结果打印到终端，--out 另存一份 JSON，放在仓库之外。
 * 耗时从调用算到得出结论（轨迹事件 voice.judge 里的 ms）。为了看到真实的耗时，每句最多等 --wait 毫秒；
 * 准确率和超时次数按 --timeout 折算（缺省和真用的时候一样）：超过它的算超时，结论按 chat。
 * 模型答“拿不准”（U）的句子单独列出，并分别给出按 task、按 chat 算的准确率。
 * 一个档案连续出错 3 次就跳过它剩下的句子；全程请求数到 --max-requests 就停。
 *
 * 量过的数记在 docs/dev/measurements.md（“判断是不是在叫它做事”）。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createUtteranceJudge, JUDGE_TIMEOUT_MS } from '../../host/models/judge.mjs'
import { loadProfile } from '../../host/models/profiles.mjs'
import { describeProvider } from '../../host/models/providers.mjs'

const FIXTURE = new URL('../../host/models/fixtures/judge-utterances.json', import.meta.url)
const DEFAULT_PROFILES = ['deepseek-flash', 'gpt-6.1-terra', 'grok-4.20-non-reasoning']

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    timeout: { type: 'string', default: String(JUDGE_TIMEOUT_MS) },
    wait: { type: 'string', default: '4000' },
    unsure: { type: 'string', default: 'chat' },
    limit: { type: 'string' },
    kinds: { type: 'string' },
    'max-requests': { type: 'string', default: '200' },
    gap: { type: 'string', default: '100' },
    out: { type: 'string' },
    verbose: { type: 'boolean', default: false },
  },
})

const timeout = Number(args.timeout)
const waitMs = Math.max(timeout, Number(args.wait))
const unsureAs = args.unsure === 'task' ? 'task' : 'chat'
const maxRequests = Number(args['max-requests'])
const gapMs = Math.max(Number(args.gap) || 0, 0)
const profiles = positionals.length ? positionals : DEFAULT_PROFILES

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pct = (a, b) => (b ? `${(100 * a / b).toFixed(1)}%` : '—')
/** 最近秩法的分位数。 */
function quantile(xs, q) {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))]
}
/** 地址也不打印（反代地址是私有的）。错误信息已经由连接器清洗过密钥。 */
const scrub = (s) => String(s).replace(/https?:\/\/\S+/g, '«url»').slice(0, 200)

/** 一句话在给定的超时和“拿不准”算法下的结论。 */
function verdictOf(row, { limit = timeout, unsure = unsureAs } = {}) {
  if (row.outcome === 'error' || row.outcome === 'timeout' || row.outcome === 'aborted' || !(row.ms <= limit)) return 'chat'
  if (row.answer === 'T') return 'task'
  if (row.answer === 'U') return unsure
  return 'chat'
}

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8'))
let items = fixture.utterances
if (args.kinds) {
  const kinds = new Set(args.kinds.split(',').map((s) => s.trim()))
  items = items.filter((u) => kinds.has(u.kind))
}
if (args.limit) items = items.slice(0, Math.max(1, Number(args.limit)))

const counts = (label) => items.filter((u) => u.label === label).length
console.log(`样例集 ${items.length} 句（task ${counts('task')} / chat ${counts('chat')}）；超时按 ${timeout}ms 折算（每句最多等 ${waitMs}ms 看真实耗时）；拿不准（U）按 ${unsureAs} 算`)

let requests = 0
const report = { date: new Date().toISOString(), timeout, wait: waitMs, unsure: unsureAs, profiles: [] }

for (const profileId of profiles) {
  if (requests >= maxRequests) { console.log(`\n请求数到了上限 ${maxRequests}，${profileId} 不跑了`); break }
  const profile = await loadProfile(profileId)
  const cred = await describeProvider(profile.provider)
  console.log(`\n── ${profileId}（${profile.connector}，模型 ${profile.model}，凭据 ${profile.provider}${cred.hasKey ? `：${cred.keySource}` : '：未配置'}）`)
  if (!cred.hasKey) { console.log('   没有凭据，跳过'); continue }

  let last = null
  const warnings = []
  const judge = await createUtteranceJudge(profileId, {
    timeoutMs: waitMs,
    tracer: { event(name, attrs) { if (name === 'voice.judge') last = attrs } },
    onWarning: (w) => warnings.push(scrub(w)),
  })

  const rows = []
  let streak = 0
  for (const u of items) {
    if (requests >= maxRequests) { console.log(`   请求数到了上限 ${maxRequests}，剩下的不跑了`); break }
    requests++
    last = null
    await judge(u.text)
    const row = { text: u.text, label: u.label, kind: u.kind, answer: last?.answer ?? null, outcome: last?.outcome ?? 'missing', ms: last?.ms ?? null, ...(last?.error ? { error: last.error } : {}) }
    rows.push(row)
    if (args.verbose) {
      const v = verdictOf(row)
      console.log(`   ${v === u.label ? '  ' : '✗ '}${u.label}→${v}  ${String(row.answer ?? '-').padEnd(5)} ${String(row.ms).padStart(5)}ms  ${row.outcome}${row.error ? ` ${row.error}` : ''}  ${u.text}`)
    }
    streak = row.outcome === 'error' ? streak + 1 : 0
    if (streak >= 3) { console.log(`   连续出错 3 次（${row.error}），跳过剩下的句子`); break }
    if (gapMs) await sleep(gapMs)
  }

  const n = rows.length
  const correct = (opts) => rows.filter((r) => verdictOf(r, opts) === r.label).length
  const answered = rows.filter((r) => ['ok', 'unsure', 'unreadable'].includes(r.outcome))
  const msList = answered.map((r) => r.ms)
  const slow = rows.filter((r) => r.outcome === 'timeout' || !(r.ms <= timeout)).length
  const errors = rows.filter((r) => r.outcome === 'error')
  const wrong = rows.filter((r) => verdictOf(r) !== r.label)
  const taskAsChat = wrong.filter((r) => r.label === 'task')
  const chatAsTask = wrong.filter((r) => r.label === 'chat')
  const unsure = rows.filter((r) => r.answer === 'U')
  const unreadable = rows.filter((r) => r.outcome === 'unreadable')
  const summary = {
    profile: profileId, n,
    correct: correct(), correctNoTimeout: correct({ limit: Infinity }),
    correctUnsureTask: correct({ unsure: 'task' }), correctUnsureChat: correct({ unsure: 'chat' }),
    taskAsChat: taskAsChat.length, chatAsTask: chatAsTask.length, unsure: unsure.length, unreadable: unreadable.length,
    medianMs: quantile(msList, 0.5), p90Ms: quantile(msList, 0.9), maxMs: quantile(msList, 1),
    overTimeout: slow, errors: errors.length, errorCodes: [...new Set(errors.map((r) => r.error))],
  }
  report.profiles.push({ ...summary, rows, warnings: warnings.slice(0, 3) })

  const line = (r) => `${r.text}（${r.kind}，答 ${r.answer ?? '-'}，${r.ms}ms${r.outcome === 'ok' || r.outcome === 'unsure' ? '' : `，${r.outcome}`}）`
  console.log(`   准确率 ${summary.correct}/${n}（${pct(summary.correct, n)}）；不计超时 ${summary.correctNoTimeout}/${n}；U 按 task ${summary.correctUnsureTask}/${n}，U 按 chat ${summary.correctUnsureChat}/${n}`)
  console.log(`   task 错判成 chat ${taskAsChat.length} 句${taskAsChat.length ? '：' : ''}${taskAsChat.map(line).join('；')}`)
  console.log(`   chat 错判成 task ${chatAsTask.length} 句${chatAsTask.length ? '：' : ''}${chatAsTask.map(line).join('；')}`)
  if (unsure.length) console.log(`   拿不准（U）${unsure.length} 句：${unsure.map((r) => `${r.text}（标 ${r.label}）`).join('；')}`)
  if (unreadable.length) console.log(`   读不懂 ${unreadable.length} 句：${unreadable.map((r) => r.text).join('；')}`)
  console.log(`   耗时 中位数 ${summary.medianMs}ms，90 分位 ${summary.p90Ms}ms，最长 ${summary.maxMs}ms；超过 ${timeout}ms ${slow} 次；出错 ${errors.length} 次${errors.length ? `（${summary.errorCodes.join('、')}）` : ''}`)
  if (warnings.length) console.log(`   第一条出错说明：${warnings[0]}`)
}

// 汇总
const rowsOut = report.profiles
if (rowsOut.length) {
  console.log(`\n档案                       准确率(${timeout}ms)     不计超时  U按task  U按chat  task→chat  chat→task  U   中位数  90分位  超时  出错`)
  for (const s of rowsOut) {
    console.log(`${s.profile.padEnd(26)} ${`${s.correct}/${s.n} ${pct(s.correct, s.n)}`.padEnd(17)} ${`${s.correctNoTimeout}/${s.n}`.padEnd(9)} ${`${s.correctUnsureTask}/${s.n}`.padEnd(8)} ${`${s.correctUnsureChat}/${s.n}`.padEnd(8)} ${String(s.taskAsChat).padEnd(10)} ${String(s.chatAsTask).padEnd(10)} ${String(s.unsure).padEnd(3)} ${`${s.medianMs}ms`.padEnd(7)} ${`${s.p90Ms}ms`.padEnd(7)} ${String(s.overTimeout).padEnd(5)} ${s.errors}`)
  }
  // 各档案合起来，哪几类句子错得最多
  const byKind = new Map()
  for (const s of rowsOut) for (const r of s.rows) if (verdictOf(r) !== r.label) byKind.set(r.kind, (byKind.get(r.kind) || 0) + 1)
  const top = [...byKind.entries()].sort((a, b) => b[1] - a[1])
  if (top.length) console.log(`\n错判按类别（各档案合计）：${top.map(([k, c]) => `${k} ${c}`).join('，')}`)
}
console.log(`\n真实请求 ${requests} 次`)
if (args.out) {
  await writeFile(resolve(args.out), JSON.stringify(report, null, 1))
  console.log(`结果另存到 ${resolve(args.out)}`)
}
