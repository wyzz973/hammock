/**
 * 一句话的判定：用户刚说完的这句话，是不是要在电脑上做事（contract “VoiceFront 的行为”里的“抢跑”）。
 *
 *   const judge = await createUtteranceJudge(profileId, options?)
 *   const verdict = await judge(text, { signal?, turnId?, partial?, context? })      → 'task' | 'chat'
 *
 * 档案的 dispatch 为 'transcript' 时，语音前台在一句话的转写定稿后先问它：'task' 就立刻把这句话交给会话，
 * 不等语音模型自己交（实测要 3 到 6 秒）。所以它必须快：借能力档案里的一个规划模型发一次很短的请求，
 * 思考能关就关，输出限制到几个 token，流式拿到第一个字母就下结论并断开。
 * 断开不会丢掉连接：剩下的几个字节在后台读完，下一句还用同一条（connectors/http.mjs）。judge.prepare() 先把连接连好，用户刚开口时叫一声。
 * 判定用哪个档案由调用方定，不给时用 JUDGE_PROFILE（deepseek-flash：2026-12-23 实测 190 句两遍，各对 188 句，
 * 没有把闲聊判成做事的，中位数 0.18 到 0.23 秒，最慢 0.86 秒；别的档案慢得多，数字见 docs/dev/measurements.md）。
 * 改了说明或者换了档案，用 bench/judge/run.mjs 重新量。
 *
 * 边听边做时（host/voice/front/clause-dispatch.mjs）多两种问法，可以一起用。说明只改有关的几处；都不给时，请求和平常一个字不差。
 * 实测：“还没说完”60 次全对，“接着上一句”另用 20 句各 8 次全对；中位数 0.3 秒左右，和平常的问法一样快。
 *   partial   用户还在说，text 是已经说完的部分。平常“没说完的半句”算 C，这时不算：已经听得出一件要做的事就是 T。
 *   context   { previous?, busy? }：一分钟内交出去的上一句、手上正有事在做。“再把李四也勾上”“不对，是郭明”“好了不用了”
 *             单看像闲聊，接着上一句就是要做事。两样都没有时等于没给。
 *
 * 只发这句话的文字（给了 context.previous 时还有上一句）和固定的说明，不发任何屏幕内容、应用名、窗口标题。
 * 判定函数从不抛错：模型输出读不懂、接口出错、超时（缺省 1.2 秒）、被中止，一律返回 'chat'（等语音模型自己交）。
 * 档案不存在、凭据没配时 createUtteranceJudge 本身抛错，启动时就能发现。
 *
 * 模型只答一个字母：T 要在电脑上做事，C 不用，U 拿不准。U 算哪一边由 options.unsure 决定，
 * 缺省算 chat：错判成 task 会拿用户随口的一句话真的去动电脑，错判成 chat 只是晚几秒、语音模型照样会交。
 *
 * 每次判定记一条轨迹事件（不记这句话的文字）：
 *   voice.judge  { profile, ms, verdict, timedOut, outcome, answer?, error?, turnId?, partial?, context? }
 *     ms       从调用到得出结论的毫秒数
 *     outcome  'ok' 读到 T 或 C；'unsure' 读到 U；'unreadable' 读不懂；'timeout'；'error'；'aborted' 调用方中止；
 *              'empty' 没有文字，没发请求
 *     answer   模型答的字母：'T'|'C'|'U'|'other'（读到了字，但不是这三个）
 *     error    出错时的错误码（例如 HTTP_429、NETWORK），不记错误信息
 *     partial、context   为 true：用的是哪一种问法。平常的问法没有这两项
 */
import { failureOf, isAbortError } from './connectors/base.mjs'
import { connectAhead } from './connectors/http.mjs'
import { loadProfile } from './profiles.mjs'
import { createWay } from './way.mjs'

/** 不指定档案时用的档案：量过的三个里最快的，别的赶不上（docs/dev/measurements.md）。 */
export const JUDGE_PROFILE = 'deepseek-flash'

/**
 * 等模型回答的上限，超过按 'chat' 处理。2026-12-23 的 380 次里没有一次超过，最慢 857 毫秒；
 * 按 'chat' 就要等语音模型自己交过来（实测 2.3 秒以上），所以宁可多等一会儿。
 */
export const JUDGE_TIMEOUT_MS = 1200

/**
 * 给模型的说明。尽量短：每个字都在首 token 之前。
 * 问法很要紧：只问“是不是要在电脑上做事”，用户问屏幕上的东西（“他的电话是多少”“弄好了没有”）时它常当成常识或闲聊。
 * 用 50 句这样的问题比过，每句 4 到 5 次，最后 16 句是改完之后才出的：那样问对 125/216，这样问 210/216；
 * 该算闲聊的 50 句两种都几乎没有错判成要做事的（3 次和 0 次）。
 */
const ON_SCREEN = '或者答案在他的屏幕上、你凭自己不可能知道（“这是什么”“谁还没回”“他的电话是多少”“这家几点关门”“一共几样”“弄好了没有”）；或者要念、翻译、解释屏幕上的一段'
const NOT_FOR_IT = (half) => `你凭自己就能答的常识和计算、问时间天气、闲聊、附和（“嗯”“好的”）、${half}、先叫了一个人、是说给他听的话（“小王，你把文件发我”）、对上一句回答的评价（“不错”“谢谢”）、“停”“等一下”`
export const JUDGE_INSTRUCTIONS = [
  '你替语音助手判断：用户刚说的这句话，要不要用到他的电脑。他正对着电脑屏幕说话。',
  `T：要在电脑上做事（打开、点击、输入、发送、查找、整理、设置……）；${ON_SCREEN}。`,
  `C：${NOT_FOR_IT('没说完的半句（“打开那个那个”）')}。`,
  '拿不准时输出 U。',
  '只输出一个字母：T、C 或 U。',
].join('\n')

/**
 * 给模型的说明，按问法选。平常的就是 JUDGE_INSTRUCTIONS；另外三种只改和“没说完”“接着上一句”有关的几处。
 * @param {{ partial?: boolean, followUp?: boolean }} [how]
 */
export function judgeInstructions({ partial = false, followUp = false } = {}) {
  if (!partial && !followUp) return JUDGE_INSTRUCTIONS
  return [
    `你替语音助手判断：${partial ? '用户还在说话，这是他已经说完的部分，里面是不是已经有要用到他的电脑的事' : '用户刚说的这句话，要不要用到他的电脑'}。他正对着电脑屏幕说话。${followUp ? '他前面交代的一件事，电脑已经在做或者刚做完。' : ''}`,
    `T：要在电脑上做事（打开、点击、输入、勾选、发送、查找、整理、设置……）；${ON_SCREEN}。${partial ? '后面还没说完不要紧，已经说完的里面有就算。' : ''}`,
    // “叫它别做了”放最前面：放在最后时，“好了不用了”“算了我自己来”几乎每次都被当成附和（139/160，现在 160/160）
    followUp ? 'T 也包括接着前面那件事说的：叫它别做了（“好了不用了”“我自己来吧”“先别发”）、再加一个（“再把李四也勾上”“第二个也要”）、改口（“不对，是郭明”“换成蓝色的”）。' : null,
    `C：${NOT_FOR_IT(partial ? '只开了个头、还听不出要做什么（“我跟你说”“帮我把那个”）' : '没说完的半句（“打开那个那个”）')}。`,
    '拿不准时输出 U。',
    '只输出一个字母：T、C 或 U。',
  ].filter(Boolean).join('\n')
}

/** 发给模型的那一行：把这句话当成要判断的对象，而不是对它说的话（“讲个笑话吧”不该真的讲）。 */
export function utteranceLine(text) {
  return `用户说：「${text}」`
}

/** 有上文时，写在那一行前面的一行。 */
function contextLine({ previous, busy }) {
  if (previous) return `他前面交代的：「${previous}」${busy ? '（电脑正在做）' : '（已经交给电脑）'}`
  return '电脑正在做他前面交代的事。'
}

/** 这句话最多发这么多个字（说出来的一句话很少这么长；再长只会拖慢首 token）。 */
const MAX_CHARS = 500
/** 上一句只用来听懂这一句，更短一些。 */
const MAX_PREVIOUS_CHARS = 200

/** 输出上限。Responses 接口要求 max_output_tokens 不小于 16（OpenAI 接口参考）；别的接口给几个就够。 */
const MAX_OUTPUT_TOKENS = { 'openai-responses': 16 }
const DEFAULT_MAX_OUTPUT_TOKENS = 4

const NOOP_TRACER = Object.freeze({ event() {} })

/**
 * 从模型输出的开头读出它的回答：第一个字母或数字。
 * 跳过空白、引号、星号、括号这类包装（“**T**”“"C"”都读得出来），全角字母先归一。
 * @returns {'T'|'C'|'U'|'other'|null}  null：还没读到任何字母或数字
 */
export function readAnswer(text) {
  const m = /[\p{L}\p{N}]/u.exec(String(text ?? '').normalize('NFKC'))
  if (!m) return null
  const ch = m[0].toUpperCase()
  return ch === 'T' || ch === 'C' || ch === 'U' ? ch : 'other'
}

/** 思考档位：能关就关；关不掉的用档案里调好的最低档；没有思考的什么都不发。 */
function pickThinking(profile) {
  const mode = profile.capabilities?.thinking
  if (mode === 'switchable') return 'off'
  if (mode === 'always') {
    const tuned = profile.tuning?.thinking
    return tuned && tuned !== 'off' && tuned !== 'default' ? tuned : 'low'
  }
  return 'default'
}

function clip(text, max = MAX_CHARS) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** 调用方给的 context：两样都没有时返回 null，按平常的问法问。 */
function readContext(context) {
  if (!context || typeof context !== 'object') return null
  const previous = typeof context.previous === 'string' ? clip(context.previous, MAX_PREVIOUS_CHARS) : ''
  const busy = context.busy === true
  return previous || busy ? { previous, busy } : null
}

/**
 * 创建一个判定函数。
 *
 * @param {string} [profileId]            能力档案（host/models/profiles/）；不给时用 JUDGE_PROFILE
 * @param {Object} [options]
 * @param {{event:(name:string, attrs:Object)=>void}} [options.tracer]   轨迹记录器（host/lib/trace.mjs 的 createTracer）
 * @param {number} [options.timeoutMs]    等模型回答的上限，缺省 JUDGE_TIMEOUT_MS
 * @param {'task'|'chat'} [options.unsure]   模型答“拿不准”时算哪一边，缺省 'chat'
 * @param {string} [options.instructions] 换一段说明（测量用；给了之后 partial、context 也用这一段）
 * @param {number} [options.maxOutputTokens]  覆盖输出上限
 * @param {string} [options.thinking]     覆盖思考档位
 * @param {typeof fetch} [options.fetch]  测试时注入假的 fetch
 * @param {{baseUrl:string, apiKey:string}} [options.provider]   直接给凭据（测试用），不读本机配置
 * @param {Object} [options.profile]      直接给档案对象（测试用），不读 profiles/
 * @param {(w:string)=>void} [options.onWarning]   出错时说一句，只有代号：接口的原话里可能引着他说的话
 * @returns {Promise<((text:string, opts?:{signal?:AbortSignal, turnId?:string, partial?:boolean, context?:{previous?:string, busy?:boolean}}) => Promise<'task'|'chat'>) & {profile:Object, timeoutMs:number, prepare:() => void}>}
 */
export async function createUtteranceJudge(profileId, options = {}) {
  const raw = options.profile || await loadProfile(profileId || JUDGE_PROFILE)
  for (const k of ['id', 'vendor', 'provider', 'connector', 'model']) {
    if (!raw[k]) throw new Error(`判定用的档案缺少字段 ${k}`)
  }
  const profile = { id: raw.id, label: raw.label, vendor: raw.vendor, provider: raw.provider, connector: raw.connector, model: raw.model }
  const wayNow = createWay(raw, { provider: options.provider, fetch: options.fetch, onWarning: warn })
  // 凭据在创建时就解析：缺了立刻报错，也省得第一句话去读文件
  await wayNow()

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : JUDGE_TIMEOUT_MS
  const unsure = options.unsure === 'task' ? 'task' : 'chat'
  const tracer = options.tracer || NOOP_TRACER
  const fixed = typeof options.instructions === 'string' && options.instructions ? options.instructions : null
  const thinking = options.thinking || pickThinking(raw)
  const maxOutputTokens = options.maxOutputTokens || MAX_OUTPUT_TOKENS[raw.connector] || DEFAULT_MAX_OUTPUT_TOKENS

  // 记录器和说明的回调出了错也不能让判定抛错
  function record(attrs) {
    try { tracer.event('voice.judge', { profile: profile.id, ...attrs }) } catch {}
  }
  function warn(message) {
    try { options.onWarning?.(message) } catch {}
  }

  async function judge(text, opts) {
    const t0 = performance.now()
    const { signal: given, turnId, partial: stillSpeaking, context } = opts && typeof opts === 'object' ? opts : {}
    const signal = given && typeof given.addEventListener === 'function' ? given : null
    const said = clip(text)
    const partial = stillSpeaking === true
    const before = readContext(context)
    const ids = { ...(turnId !== undefined && turnId !== null ? { turnId } : {}), ...(partial ? { partial } : {}), ...(before ? { context: true } : {}) }
    if (!said || signal?.aborted) {
      record({ ms: 0, verdict: 'chat', timedOut: false, outcome: said ? 'aborted' : 'empty', ...ids })
      return 'chat'
    }

    const req = (profile) => ({
      model: profile.model,
      system: fixed ?? judgeInstructions({ partial, followUp: before !== null }),
      messages: [{ role: 'user', content: [{ type: 'text', text: before ? `${contextLine(before)}\n${utteranceLine(said)}` : utteranceLine(said) }] }],
      thinking,
      maxOutputTokens,
      // 只要最可能的那个字母，不要抽签（deepseek-flash 的 temperature 0）：拿不准的句子不该这一遍要做、下一遍不要
      ...(profile.tuning?.flowBody ? { extraBody: profile.tuning.flowBody } : {}),
    })
    const controller = new AbortController()

    return new Promise((resolve) => {
      let settled = false
      const onAbort = () => { settle('chat', { outcome: 'aborted' }); controller.abort() }
      const timer = setTimeout(() => { settle('chat', { outcome: 'timeout', timedOut: true }); controller.abort() }, timeoutMs)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })

      function settle(verdict, attrs) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        record({ ms: Math.round(performance.now() - t0), verdict, timedOut: false, ...attrs, ...ids })
        resolve(verdict)
      }

      ;(async () => {
        let buf = ''
        try {
          const way = await wayNow()
          for await (const ev of way.stream(req(way.profile), controller.signal)) {
            if (settled) break // 等的时候已经超时，或者被中止了
            if (ev.type !== 'text') continue
            buf += ev.delta ?? ''
            const answer = readAnswer(buf)
            if (!answer) continue
            if (answer === 'T') settle('task', { outcome: 'ok', answer })
            else if (answer === 'C') settle('chat', { outcome: 'ok', answer })
            else if (answer === 'U') settle(unsure, { outcome: 'unsure', answer })
            else settle('chat', { outcome: 'unreadable', answer })
            break
          }
          // 流结束了还没读到字母（空回答、只有思考）
          settle('chat', { outcome: 'unreadable' })
        } catch (err) {
          if (!settled) {
            const aborted = controller.signal.aborted || isAbortError(err)
            const error = String(err?.code || err?.name || 'ERROR')
            settle('chat', aborted ? { outcome: 'aborted' } : { outcome: 'error', error })
            if (!aborted) warn(`判定出错：${[failureOf(err), error].filter(Boolean).join(' ')}`)
          }
        } finally {
          if (!controller.signal.aborted) controller.abort()
        }
      })()
    })
  }

  return Object.assign(judge, { profile, timeoutMs, prepare: () => void wayNow().then((way) => connectAhead(way.provider.baseUrl), () => {}) })
}
