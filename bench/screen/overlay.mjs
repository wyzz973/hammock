/**
 * 把屏幕上的墨迹（外壳收到的 ink、label）和这一轮动过手的地方，换成能画到图上的线条和字（画的活在 eye.mjs 的 paint）。
 * 只给 --save 用：翻图的时候一眼看得出它圈了哪儿、点了哪儿。不追求和外壳画得一样好看。
 */

const INK = '#21A4EE'
const ACT = '#E8463C'

/** 外框往外放一点再圈。 */
const around = ({ x, y, w, h }, by) => ({ x: x - by, y: y - by, w: w + by * 2, h: h + by * 2 })

/**
 * @param {Object[]} inks  ink、label 消息，坐标是全局屏幕点
 * @param {number} k       图上的像素 ÷ 屏幕点
 */
export function inkLayers(inks, k) {
  const out = []
  const put = (x, y) => [x * k, y * k]
  for (const ink of inks) {
    if (ink.type === 'label') { out.push({ text: ink.text, at: put(ink.x + 8, ink.y - 34), color: INK }); continue }
    let corner
    if (ink.points) {
      const pts = ink.points.map((p) => put(p.x, p.y))
      out.push({ points: pts, color: INK, width: 5 })
      if (ink.shape === 'arrow') out.push({ points: head(pts.at(-2), pts.at(-1)), color: INK, width: 5 })
      corner = pts.at(-1)
    } else {
      const r = around(ink.rect, ink.shape === 'circle' ? 8 : ink.shape === 'box' ? 5 : 0)
      const [x, y] = put(r.x, r.y), w = r.w * k, h = r.h * k
      if (ink.shape === 'circle') out.push({ ellipse: [x + w / 2, y + h / 2, w / 2 * 1.08, h / 2 * 1.15], color: INK })
      else if (ink.shape === 'underline') out.push({ points: [[x, y + h + 3], [x + w, y + h + 3]], color: INK })
      else out.push({ points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], close: true, color: INK, ...(ink.shape === 'mark' ? { fill: '#FFE14D', alpha: 0.4, width: 0 } : {}) })
      corner = [x + w + 6, y - 14]
    }
    if (ink.text) out.push({ text: ink.text, at: corner, color: INK })
  }
  return out
}

/** 箭头的两撇。 */
function head([ax, ay], [bx, by]) {
  const a = Math.atan2(by - ay, bx - ax)
  return [[bx - 20 * Math.cos(a - 0.45), by - 20 * Math.sin(a - 0.45)], [bx, by], [bx - 20 * Math.cos(a + 0.45), by - 20 * Math.sin(a + 0.45)]]
}

/** 真的发出去的键鼠：点是一个圈，拖是一条线，照先后编号。inputs 是 screenInput 的参数。 */
export function actLayers(inputs, k) {
  const out = []
  const here = new Map() // 同一处写了几条：往下排，别叠在一起
  let n = 0
  let last = null
  for (const p of inputs) {
    if (p.do === 'move') { last = [p.x, p.y]; continue }
    n++
    if (p.do === 'drag') { out.push({ points: p.path.map(([x, y]) => [x * k, y * k]), color: ACT, width: 3, dash: [8, 6] }); last = p.path.at(-1) } else if (Number.isFinite(p.x)) last = [p.x, p.y]
    if (!last) continue
    const [x, y] = [last[0] * k, last[1] * k]
    if (p.do !== 'key' && p.do !== 'type') out.push({ ellipse: [x, y, 9, 9], color: ACT, width: 3 })
    const what = { click: p.button === 'right' ? '右键' : p.count > 1 ? '双击' : '点', drag: '拖', scroll: `滚 ${Math.round(p.dy || p.dx)}`, type: `打字 ${String(p.text).slice(0, 14)}`, key: [...(p.modifiers ?? []), p.key].join('+') }[p.do] ?? p.do
    const spot = `${Math.round(x / 20)},${Math.round(y / 20)}`, row = here.get(spot) ?? 0
    here.set(spot, row + 1)
    out.push({ text: `${n} ${what}`, at: [x + 12, y + 6 + row * 26], color: ACT, size: 13 })
  }
  return out
}
