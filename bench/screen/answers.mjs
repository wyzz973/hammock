/**
 * 照标准答案回话的“模型”：每次问，拿下一份。用真的会话、真的动手、真的闸门，证明题目做得出来；也顺便量出“模型不花时间”时最快多快。
 *
 * 他还没说完的时候写 none（标准答案是照整句写的）。答案里有读不懂的行，当场报错：那是题目写坏了。
 */
import { parseCommand } from '../../host/models/dialects/screen.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PROFILE = { id: 'answers', capabilities: { coordSpace: 'view-px' } }

/**
 * @param {(string|Function)[]|Function} replies  一项是一次回话；函数 (h, req) => 指令，问到的时候才算。
 *   整个给一个函数也行：每次问都调它，看着眼前的样子决定做什么（打地鼠），直到它写 done
 * @param {Object} h     play.mjs 给的把手
 * @param {Object} [o]
 * @param {string} [o.rest]  答案用完了还来问，回什么
 * @param {(h:Object)=>Promise<number[][]>} [o.way]  答案里写了 route 的：这条路该怎么走，屏幕点，从起点到终点
 */
export function answering(replies, h, { rest = 'done "好了"', way = null } = {}) {
  const each = typeof replies === 'function' ? replies : null
  const left = each ? [] : [...replies]
  return {
    profile: PROFILE,
    async prepare() {},
    ...(way ? { route: async ({ from, to }) => {
      // 找路的人看到的是裁出来的一块图。两头在图上、在屏幕上的位置都知道，比例和偏移就有了
      const pts = await way(h), [p, q] = [pts[0], pts.at(-1)]
      const k = Math.hypot(to.at[0] - from.at[0], to.at[1] - from.at[1]) / Math.hypot(q[0] - p[0], q[1] - p[1])
      return { points: pts.map(([x, y]) => [from.at[0] + (x - p[0]) * k, from.at[1] + (y - p[1]) * k]), how: '照标准答案走' }
    } } : {}),
    async* ask(req) {
      const t0 = performance.now()
      const ms = () => Math.round(performance.now() - t0)
      await sleep(3)
      const waiting = req.now.said.length > 0 && !req.now.said.at(-1).final
      const next = waiting ? 'none' : each ?? (left.length ? left.shift() : rest)
      const text = typeof next === 'function' ? await next(h, req) : next
      yield { type: 'model', phase: 'first_token', ms: ms() }
      for (const line of text.split('\n')) {
        const got = parseCommand(line)
        if (!got) continue
        if (!got.verb) throw new Error(`标准答案里这一行不是指令：${line}${got.error ? `（${got.error}）` : ''}`)
        yield { type: 'command', command: got }
      }
      yield { type: 'model', phase: 'done', ms: ms(), text }
    },
  }
}

/** 什么都不做的“模型”：每道题都应该判它错。 */
export const idling = () => answering([], null, { rest: 'none' })
