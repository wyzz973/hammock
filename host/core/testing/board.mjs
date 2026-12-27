/**
 * 测试用的看板：水果铺的送货板。一列一个进度，卡片上名字是按钮（点了看详情）、右上角一个“⋯”，下面三行字；最后一列可以折着。
 * 弹出来的菜单盖在旁边的卡片上，详情从右边拉出来，和真的看板一样。
 *
 *   board({ columns, menu, more, detail, x0, pitch }) → { view, at }
 *     columns  [[标题, [{ name, by, price, day, hand, tag }] | null], …]，null 是折着的
 *     menu     在哪一张卡片上弹出了菜单：{ on: '老孙/苹果', items: ['移到 ›', …], sub: ['待装箱', …] }
 *     detail   右边拉出来的详情：{ title, fields: [['哪天送', 'AXPopUpButton', '周六'], …] }
 *   at['老孙/苹果'] = { name, more } 是那两个按钮的编号；at['展开 送走了']、at['移到 ›']、at['哪天送'] 也有
 */
export const COLUMNS = [
  ['待装箱', [
    { name: '苹果', by: '老孙', price: '¥86', day: '周六送', hand: '还没定' },
    { name: '梨', by: '小吴', price: '¥40', day: '周日送', hand: '还没定' },
    { name: '香蕉', by: '小吴', price: '¥120', day: '周六送', hand: '阿宝' },
  ]],
  ['等纸箱', [
    { name: '白菜', by: '何婶', price: '¥55', day: '周五送', hand: '阿宝' },
    { name: '土豆', by: '老孙', price: '¥30', day: '周六送', hand: '阿宝' },
  ]],
  ['装好了', [
    { name: '苹果', by: '何婶', price: '¥95', day: '周五送', hand: '还没定', tag: '打过电话' },
    { name: '西瓜', by: '小吴', price: '¥210', day: '周日送', hand: '阿宝' },
    { name: '冬瓜', by: '老孙', price: '¥25', day: '周六送', hand: '阿宝' },
  ]],
  ['送走了', null],
]
export const MENU = ['移到 ›', '交给 ›', '标成加急', '打电话说一声', '作废']

export function board({ columns = COLUMNS, menu = null, more = '⋯', detail = null, x0 = 24, pitch = 210, extra = [] } = {}) {
  const elements = [], texts = [], at = {}
  let id = 1
  const add = (role, label, bounds, rest = {}) => { elements.push({ id: String(id), role, ...(label ? { label } : {}), bounds, actions: ['AXPress'], enabled: true, ...rest }); return String(id++) }
  const word = (text, x, y, w = 80) => texts.push({ text, bounds: [x, y, w, 16] })
  add('AXButton', '新开一单', [x0, 10, 80, 26])
  word('今天 周四', x0 + 300, 15)
  const spots = {}
  columns.forEach(([title, cards], k) => {
    const x = x0 + k * pitch
    word(title, x, 60, 60)
    word(`${cards?.length ?? 4} 单`, x + 70, 60, 40)
    if (!cards) at[`展开 ${title}`] = add('AXButton', '展开', [x + 120, 56, 48, 22])
    ;(cards ?? []).forEach((c, i) => {
      const y = 96 + i * 110
      const own = { name: add('AXButton', c.name, [x + 8, y + 8, 100, 22]) }
      if (more) own.more = add('AXButton', more, [x + 160, y + 8, 24, 22])
      word(c.by, x + 8, y + 36, 60)
      word(c.price, x + 100, y + 36, 60)
      word(c.day, x + 8, y + 58, 70)
      word(c.hand, x + 100, y + 58, 60)
      if (c.tag) word(c.tag, x + 8, y + 80, 70)
      at[`${c.by}/${c.name}`] = own
      spots[`${c.by}/${c.name}`] = [x + 160, y + 30]
    })
  })
  if (menu) {
    const [x, y] = spots[menu.on]
    menu.items.forEach((label, i) => { at[label] = add('AXMenuItem', label, [x, y + i * 26, 130, 26]) })
    ;(menu.sub ?? []).forEach((label, i) => { at[`${label} ›`] = add('AXMenuItem', label, [x + 132, y + i * 26, 100, 26]) })
  }
  if (detail) {
    const x = x0 + columns.length * pitch + 30
    word(detail.title, x, 60, 110)
    at.关上 = add('AXButton', '关上', [x + 200, 56, 48, 22])
    detail.fields.forEach(([label, role, value], i) => { word(label, x, 100 + i * 40, 60); at[label] = add(role, label, [x + 80, 96 + i * 40, 160, 24], { value }) })
  }
  for (const [role, label, bounds, rest] of extra) at[label] = add(role, label, bounds, rest)
  return { view: { id: 'v1', target: { appHandle: 'app', appName: '送货板', title: '送货板' }, elements, texts, windows: [], windowSize: { width: 1400, height: 800 } }, at }
}
