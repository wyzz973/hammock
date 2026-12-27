/**
 * 测试用的界面：水果铺的货架表，比窗口长，滚得动。表头、翻页钉在滚动区域外面，滚出去的那几行正好和它们叠着。
 *   shelf({ rows, seen, at, inside })  → { view, area, id(名字, 列) }
 *     rows    [[名字, 产地, 单价, 状态], …]，缺省 12 行
 *     seen    一屏看得见几行；at 现在看得见的头一行是第几行（从 0 数起）
 *     inside  表头跟着一起滚（在滚动区域里面）
 *     bar     滚动区域下面那一条上的按钮
 */
const FRUITS = ['苹果', '香梨', '甜橙', '葡萄', '樱桃', '荔枝', '芒果', '西瓜', '柚子', '石榴', '枇杷', '山竹']
const FROM = ['山东', '新疆', '江西']
const STATE = ['在售', '缺货', '在售', '待上架']
export const ROWS = FRUITS.map((name, i) => [name, FROM[i % 3], `${(i * 7) % 12 + 3}.00`, STATE[i % 4]])
const HEAD = ['名字', '产地', '单价', '状态']
const X = [90, 200, 310, 420]
const PITCH = 28

export function shelf({ rows = ROWS, seen = 5, at = 0, inside = false, bar = ['上一页', '下一页'] } = {}) {
  const area = [40, inside ? 80 : 110, 560, seen * PITCH + (inside ? 30 : 0)]
  const top = 110 - at * PITCH
  const elements = [{ id: '1', role: 'AXWindow', label: '货架', value: null, bounds: [0, 0, 640, 480], actions: [], enabled: true },
    { id: '2', role: 'AXScrollArea', label: null, value: null, bounds: area, actions: [], enabled: true }]
  const texts = [{ text: '今日货架', bounds: [40, 30, 120, 20], role: 'AXStaticText' }]
  const mark = (b) => { const y = b[1] + b[3] / 2; return y < area[1] || y > area[1] + area[3] ? { scrolledOutOf: area } : {} }
  const ids = new Map()
  const el = (role, label, bounds, more = {}) => { const id = String(elements.length + 1); elements.push({ id, role, label, value: null, bounds, actions: ['AXPress'], enabled: true, ...more }); return id }
  HEAD.forEach((text, k) => { const bounds = [X[k], 84 - (inside ? at * PITCH : 0), 90, 20]; texts.push({ text, bounds, role: 'AXStaticText', ...(inside ? mark(bounds) : {}) }) })
  rows.forEach(([name, from, price, state], i) => {
    const y = top + i * PITCH
    const own = (k, w = 90) => [X[k], y + 4, w, 20]
    ids.set(`${name}/勾`, el('AXCheckBox', null, [50, y + 4, 20, 20], { value: '0', checked: false, ...mark([50, y + 4, 20, 20]) }))
    for (const [k, text] of [[0, name], [1, from], [2, price], [3, state]]) texts.push({ text, bounds: own(k), role: 'AXStaticText', ...mark(own(k)) })
    ids.set(`${name}/下架`, el('AXButton', '下架', [530, y + 4, 50, 20], mark([530, y + 4, 50, 20])))
  })
  bar.forEach((label, k) => ids.set(label, el('AXButton', label, [60 + k * 130, area[1] + area[3] + 8, 110, 24])))
  const view = { id: 'v_1', seq: 1, capturedAt: 0, windowSize: { width: 640, height: 480 }, image: null, elements, texts, windows: [], elementsText: '', truncated: false, focusedElementId: null,
    target: { appHandle: 'a', appName: '水果铺', bundleId: null, windowId: '9', title: '货架' } }
  return { view, area, id: (name, column) => ids.get(column ? `${name}/${column}` : name) }
}
