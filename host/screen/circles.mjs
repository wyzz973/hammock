/**
 * 绕没绕圈子：去过别的画面，又回到老地方，又要做一样的一步；或者一个框里填了甲、换成乙，又要填回甲。
 * 要的东西不存在时，它会换着词一直搜。还有一种：说做完了，看了一眼又照原样再来一遍，多半是看图写的位置没看准。
 *
 * 这里只认。认出来了不做、让它先想一想、还绕就停下来，是会话的事（session.mjs 的 #circling）。
 * 一件事里走过的每一步都记在 task.trail 里：{ place, verb, target, text, line, before?, found? }，后两样是搜索框的，填这个词之前、之后画面上写着什么。
 */
import { signsOf } from './eyes.mjs'
import { plain } from './match.mjs'
import { heardIn, isSearch } from './risk.mjs'

/** 这是哪个画面：窗口、控件、看得见的字都一样，就是又回到了老地方。读不到控件的说不准，是 null。 */
export const placeOf = (look) => (look.controls.elements.length ? [look.front?.windowId, look.front?.title, signsOf(look), ...look.controls.texts.map((t) => t.text)].join('\n') : null)

/** 模型给的两个位置差不多是同一处（像素；千分比的更近）。 */
const near = (a, b) => Boolean(a && b) && Math.hypot(a[0] - b[0], a[1] - b[1]) < 30

/** 真的往前走了一步：东西搬过去了，字写进去了。搜索框里换着词试的、又写一遍一样的，不算。 */
export function strides({ verb, text, key, modifiers, target }, look, words) {
  if (verb === 'drag' || verb === 'up') return true
  if (verb === 'press') return modifiers.includes('command') && (key === 'v' || key === 'x')
  if (verb !== 'type' && verb !== 'fill') return false
  const focused = look.controls.elements.find((e) => e.focused)
  const into = verb === 'fill' ? target : focused && { id: focused.id, name: focused.label }
  if (words.has(text) || (into && isSearch(into, look))) return false
  words.add(text)
  return true
}

/** 说的是不是同一个框。框里有了字，它会拿里面的字当名字，所以编号、位置对得上也算。 */
const sameSpot = (a, b) => Boolean(a && b) && ((a.name && a.name === b.name) || (a.id !== undefined && a.id === b.id) || near(a.point, b.point))

/** 画面上写着的每一样，从上往下。同一类里好几处都写着的（每行一个“加入购物车”）是动作，不是内容，不要。 */
function writtenOn({ controls }) {
  const once = (list) => {
    const all = list.filter((x) => x.bounds).map((x) => ({ text: clip(x.label || x.text || x.value), at: x.bounds }))
    return all.filter(({ text }) => plain(text).length > 1 && all.filter((o) => o.text === text).length === 1)
  }
  return [...new Set([...once(controls.elements), ...once(controls.texts)].sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]).map((x) => x.text))]
}
const clip = (s) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > 24 ? `${t.slice(0, 23)}…` : t }

/** 他又说了话，新说的里面提到的（“还是改回甲”），再做一次不是绕圈子。点过哪儿的都不算了。 */
export function retrace(heard, task) {
  const fresh = heard.map(({ text, told }) => { let i = 0; while (i < text.length && text[i] === told?.text[i]) i++; return text.slice(i) }).join(' ')
  afresh(task, (x) => !heardIn(x.text, fresh))
}

/** 去过哪儿、点过什么都不算了，只留下框里填过什么。 */
export function afresh(task, keep = () => true) {
  task.trail = (task.trail ?? []).filter((x) => x.verb === 'fill' && keep(x)).map((x) => ({ ...x, place: null }))
}

/**
 * 这一步是不是又绕回来了。顺便把它记下来。
 * @param {import('../models/dialects/screen.mjs').Command} command
 * @param {import('./eyes.mjs').Look} look
 * @param {{trail?:Object[], claimed?:string[]|null}} task   claimed：上一轮写了哪几行就说做完了
 * @returns {{again:boolean, note:string|null}}   note：告诉它的一句。没绕，可是换着词搜了好几遍的，也有
 */
export function circling(command, look, task) {
  const { verb, target, text, line } = command
  const place = placeOf(look)
  const trail = task.trail ??= []
  const boxed = verb === 'fill' ? trail.filter((x) => x.verb === 'fill' && sameSpot(x.target, target)) : []
  const back = boxed.some((x, i) => x.text === text && boxed.slice(i).some((y) => y.text !== text))
  const i = place ? trail.findIndex((x) => x.place === place && x.line === line) : -1
  const missed = Boolean(target?.point && task.claimed?.includes(line))
  if (missed) task.claimed = null
  const again = back || missed || (i >= 0 && trail.slice(i).some((x) => x.place !== place))
  // 上一个词搜到了什么，现在画面上看得见；换了词就看不见了，它也不记得。留着，好说“最接近的是哪个”
  const search = verb === 'fill' && [...boxed.map((x) => x.target), target].some((x) => isSearch(x, look))
  const written = search ? writtenOn(look) : []
  const prev = boxed.at(-1)
  if (search && prev?.before) prev.found ??= written.filter((t) => !prev.before.has(t)).slice(0, 5)
  const found = [...new Set(boxed.flatMap((x) => x.found ?? []))]
  trail.push({ place, verb, target, text, line, ...(search ? { before: prev?.before ?? new Set(written) } : {}) })
  if (again) return { again, note: missed ? '上一轮就是照这样做的，没做成，这次没有做。多半是位置没看准：看仔细它到底在哪儿，或者换个办法' : `${back ? '这个框里填过这几个字，换了别的又要填回来' : '在一模一样的画面上做过这一步，绕了一圈又回来了'}，这次没有做。换一条完全不同的路；要的东西就是没有的话，直接告诉他没有、最接近的是什么${found.length ? `。前面搜到过：${found.slice(0, 8).join('、')}` : ''}` }
  // 换着词搜了几遍了：趁早告诉它，不要一直换下去
  const words = [...new Set([...boxed.map((x) => x.text), text].filter(Boolean))]
  const got = (word) => { const all = boxed.findLast((x) => x.text === word)?.found; return all?.length ? `（搜到过：${all.join('、')}）` : '' }
  return { again, note: words.length > 1 && search ? `这个框里搜过：${words.map((w) => `“${w}”${got(w)}`).join('、')}。${words.length > 2 ? '不要再换词了：有合适的就用，没有就直接告诉他没有、最接近的是什么。' : ''}` : null }
}
