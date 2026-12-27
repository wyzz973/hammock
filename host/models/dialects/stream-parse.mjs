/**
 * 流着读一行一行的指令：按行切，引号里换了行的合成一条，看出它在原地打转。
 */

/** 逐行切分：push 文本片段，返回本次完整的行；end() 返回最后不带换行的那一行。 */
export function createLineSplitter() {
  let buf = ''
  return {
    push(delta) {
      buf += delta
      const lines = []
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        lines.push(buf.slice(0, i).replace(/\r$/, ''))
        buf = buf.slice(i + 1)
      }
      return lines
    },
    end() {
      const rest = buf
      buf = ''
      return rest.trim() ? [rest] : []
    },
    /** 还没等到换行的那一截（看它有多长、是不是在重复）。 */
    get pending() { return buf },
  }
}

/** 正文最多收这么多行：再多就是没关上引号，前面的照一行一行的算。 */
const MAX_TEXT_LINES = 200

/** 一行里没关上的引号从哪儿开始；都关上了是 -1。开头的引号前面是空格；夹在字中间的（5" 的屏幕）不算。 */
function openQuote(line) {
  let at = -1, close = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (at < 0) { if ((c === '"' || c === '“') && /\s/.test(line[i - 1] ?? ' ')) { at = i; close = c === '"' ? '"' : '”' } } else if (close === '"' && c === '\\') i++
    else if (c === close) at = -1
  }
  return at
}

/**
 * 一条指令里的文字可以有好几行：set "正文" "周凯：⏎⏎假期是……⏎⏎谢谢"。模型常常直接换行，不写成 \n。按行切的话，正文只剩头一行，
 * 后面几行当成了要念的话，再点发送，发出去的就是半封信（deepseek-flash，2026-12-23）。
 * 引号没关上就接着收，收到一行以引号结尾的为止，合成一行交出去，里面的换行写成 \n。
 * push(行) 返回这时候能交出去的几行；end() 返回剩下的。
 * holds：哪些行会带一段文字。next：哪样的行是另一条指令，前一行是忘了关引号，不是正文还没完。
 */
export function createTextJoiner({ holds, next }) {
  let held = null // { head: 引号前面的, close, lines }
  /** 正文原样是几行字，里面可能已经有 \n、\" 这样的写法。 */
  const whole = () => {
    const raw = held.lines.join('\n')
    let text = raw
    if (held.close === '"') try { text = JSON.parse(`"${raw.replace(/\\[\s\S]|["\n\r\t]/g, (m) => (m.length > 1 ? m : { '"': '\\"', '\n': '\\n', '\r': '', '\t': '\\t' }[m]))}"`) } catch {}
    const line = `${held.head}${JSON.stringify(text)}`
    held = null
    return line
  }
  /** 没有合成的，照原来一行一行的交出去。 */
  const apart = () => { const [first, ...rest] = held.lines; const lines = [`${held.head}${held.close === '"' ? '"' : '“'}${first}`, ...rest]; held = null; return lines }
  return {
    push(line) {
      if (!held) {
        const at = holds.test(line) ? openQuote(line) : -1
        if (at < 0) return [line]
        held = { head: line.slice(0, at), close: line[at] === '"' ? '"' : '”', lines: [line.slice(at + 1)] }
        return []
      }
      if (next.test(line)) return [...apart(), ...this.push(line)]
      const body = line.replace(/[\s`]+$/, '')
      // 以引号结尾、又不是正文里成对的（他说的是"好"）：到这儿收完
      const quotes = (body.replace(/\\./g, '').match(held.close === '"' ? /"/g : /[“”]/g) ?? []).length
      if (body.endsWith(held.close) && !body.endsWith('\\"') && quotes % 2 === 1) { held.lines.push(body.slice(0, -1)); return [whole()] }
      held.lines.push(line)
      return held.lines.length > MAX_TEXT_LINES ? apart() : []
    },
    end() {
      while (held?.lines.length > 1 && !held.lines.at(-1).trim()) held.lines.pop()
      return held ? (held.lines.length > 1 ? [whole()] : apart()) : []
    },
  }
}

/**
 * 一段文字的结尾是不是在原地打转：最后 span 个字符是同一小段（不超过 maxUnit 个字符）的反复。
 * 是就返回那一小段，不是返回 null。模型陷进重复输出时用它尽早发现（2026-12-21 真机：grok-4.20 在 done 的摘要里
 * 写“408 408 408 …”停不下来，一轮卡了 165 秒）。
 */
export function repeatingTail(text, { span = 200, maxUnit = 40 } = {}) {
  const s = String(text ?? '')
  if (s.length < span) return null
  const tail = s.slice(-span)
  for (let p = 1; p <= maxUnit; p++) {
    let same = true
    for (let i = p; i < span; i++) {
      if (tail[i] !== tail[i - p]) { same = false; break }
    }
    if (same) return tail.slice(0, p)
  }
  return null
}
