/**
 * 同一个请求最多发两份，谁先开口用谁。
 *
 * 服务器偶尔收下了请求，却好几秒一个字都不写（deepseek-flash 平常 0.3 秒就开始写，300 轮里有一两次停 4 秒以上）。
 * 干等到超时再重来，排着的步骤要多等四五秒。第一份 afterMs 之内没有开口，就再发一份一样的：先写出字的那份接着用，另一份马上掐掉。
 * 只管开口之前。写出来的步骤可能已经做了，写到一半换一份就对不上了，那种情况照旧按卡住处理。
 *
 * @param {(signal:AbortSignal) => AsyncIterable<Object>} open   发一份请求，返回连接器的事件流
 * @param {Object} options
 * @param {number} options.afterMs                      等多久才发第二份
 * @param {(ev:Object) => boolean} options.speaks       这个事件算不算开口了（文字、思考、工具调用）
 * @param {AbortSignal} [options.signal]                中止时两份都断开
 * @param {() => void} [options.onSecond]               发第二份的那一刻
 * @param {(second:boolean) => void} [options.onChosen] 定下来用哪一份的那一刻；second 为 true 是后发的那份
 * @returns {AsyncGenerator<Object>}   选中的那一份从头到尾的事件，一个不少
 */
export async function* hedged(open, { afterMs, speaks, signal, onSecond, onChosen }) {
  const lanes = []
  const pull = (lane) => lane.events.next().then((r) => ({ lane, over: r.done === true, event: r.value }), (error) => ({ lane, error }))
  const launch = () => {
    const ctl = new AbortController()
    const lane = { ctl, second: lanes.length > 0, held: [], events: open(signal ? AbortSignal.any([signal, ctl.signal]) : ctl.signal)[Symbol.asyncIterator]() }
    lane.next = pull(lane)
    lanes.push(lane)
  }
  const drop = (lane) => {
    lane.ctl.abort()
    void Promise.resolve(lane.events.return?.()).catch(() => {})
  }
  let timer = null
  let late = new Promise((resolve) => { timer = setTimeout(resolve, afterMs, 'late') })
  let chosen = null
  try {
    launch()
    while (!chosen) {
      const got = await Promise.race([...lanes.map((l) => l.next), ...(late ? [late] : [])])
      if (got === 'late') {
        late = null
        onSecond?.()
        launch()
        continue
      }
      const { lane, error, over, event } = got
      if (error) {
        // 这一份断了：还有另一份就指望它，没有就照原来的报出去（重试由会话来）
        lanes.splice(lanes.indexOf(lane), 1)
        if (!lanes.length) throw error
        continue
      }
      if (!over) lane.held.push(event)
      if (over || event.type === 'done' || speaks(event)) chosen = { lane, over }
      else lane.next = pull(lane)
    }
    clearTimeout(timer)
    for (const lane of lanes) if (lane !== chosen.lane) drop(lane)
    onChosen?.(chosen.lane.second)
    yield* chosen.lane.held
    while (!chosen.over) {
      const { done, value } = await chosen.lane.events.next()
      if (done) return
      yield value
    }
  } finally {
    clearTimeout(timer)
    // 选中的那份是听够了，让它自己收尾，连接留得下来；没选出来就结束的（外面叫停）都掐掉
    if (chosen) await chosen.lane.events.return?.()
    for (const lane of lanes) drop(lane)
  }
}
