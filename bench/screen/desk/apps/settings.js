/** 系统设置：左边一栏分类，右边一张张灰底卡片。开关直接改 Desk.sys，别的记在自己的 data 里。 */
(() => {
  const { h, ui } = Desk
  const PANES = [['wifi', '无线局域网', '#2b8cf0', '⌁'], ['bluetooth', '蓝牙', '#2b8cf0', 'ᛒ'], ['notice', '通知', '#e5484d', '●'], ['sound', '声音', '#e5488b', '♪'], ['focus', '专注模式', '#6257d6', '☾'], ['look', '外观', '#3a3a3c', '◐'], ['display', '显示器', '#2b8cf0', '☀'], ['dock', '桌面与程序坞', '#3a3a3c', '▭'], ['battery', '电池', '#33a852', '▮'], ['keyboard', '键盘', '#8e8e93', '⌨'], ['mouse', '鼠标', '#8e8e93', '⬭'], ['access', '辅助功能', '#2b8cf0', '☺'], ['share', '通用', '#8e8e93', '⚙']]
  const app = Desk.app({
    key: 'settings', id: 'com.apple.systempreferences', name: '系统设置', en: 'System Settings', aliases: ['设置', '偏好设置', '系统偏好设置', '系统设定'], icon: DeskIcons.app.settings, order: 13, size: [760, 620], at: [380, 72], min: [640, 360],
    data: { pane: 'look', look: '浅色', accent: '蓝色', side: '中', dockSize: 50, dockHide: false, dockSpot: '下边', magnify: false, textSize: 50, nightShift: false, autoBright: true, alertSound: '玻璃', alertVolume: 60, muteAlerts: false, output: '内建扬声器', keyRepeat: 70, keyDelay: 40, tracking: 45, natural: true, lowPower: false, percent: true, contrast: false, reduceMotion: false, pointer: 20, notify: { 信息: true, 日历: true, 音乐: false, 任务表: true }, preview: '解锁时', name: '小满的 MacBook Pro', language: '简体中文', autoUpdate: true, network: '家里的网' },
    state: () => ({ ...app.data, sys: { ...Desk.sys } }),
    open(win, args) {
      const d = app.data
      if (args.pane) d.pane = args.pane
      const side = h('div', { class: 'se-list scroll' }), main = h('div', { class: 'se-main scroll' }), title = h('b', { class: 'win-title' })
      const set = (k, v) => { d[k] = v; Desk.note('setting', { [k]: v }) }
      const row = (label, control, hint) => h('div', { class: 'se-row' }, h('div', {}, h('span', {}, label), hint ? h('small', {}, hint) : null), control)
      const card = (...rows) => h('div', { class: 'se-card' }, rows)
      const flag = (label, k, hint) => row(label, ui.toggle(label, d[k], (v) => set(k, v)), hint)
      const sys = (label, k, hint) => row(label, ui.toggle(label, Desk.sys[k], (v) => { Desk.setSys({ [k]: v }); win.draw() }), hint)
      const pick = (label, k, options) => row(label, ui.popup({ label, options, value: d[k], change: (v) => set(k, v) }))
      const slide = (label, k, ends) => h('div', { class: 'se-slide' }, h('span', {}, label), ui.slider({ label, value: d[k], onInput: (v) => { d[k] = v }, onDone: (v) => set(k, v) }), ends ? h('p', {}, h('i', {}, ends[0]), h('i', {}, ends[1])) : null)
      const sysSlide = (label, k, ends) => h('div', { class: 'se-slide' }, h('span', {}, label), ui.slider({ label, value: Desk.sys[k], onInput: (v) => Desk.setSys({ [k]: v }) }), ends ? h('p', {}, h('i', {}, ends[0]), h('i', {}, ends[1])) : null)
      const PAGE = {
        wifi: () => [card(sys('无线局域网', 'wifi', Desk.sys.wifi ? `已连接到“${d.network}”` : '已关闭')), Desk.sys.wifi ? card(...['家里的网', '楼下咖啡', 'TP-3F-办公', 'iPhone 热点'].map((n) => row(n, d.network === n ? h('em', {}, '已连接') : ui.button('连接', () => { set('network', n); win.draw() }, { 'aria-label': `连接 ${n}` })))) : null],
        bluetooth: () => [card(sys('蓝牙', 'bluetooth')), Desk.sys.bluetooth ? card(...['小满的耳机', '键盘 K3', '客厅音箱'].map((n, i) => row(n, h('em', {}, i ? '未连接' : '已连接')))) : null],
        notice: () => [card(pick('显示预览', 'preview', ['始终', '解锁时', '从不'])), h('h4', {}, '应用程序通知'), card(...Object.keys(d.notify).map((n) => row(n, ui.toggle(`${n}通知`, d.notify[n], (v) => { d.notify[n] = v; Desk.note('setting', { notify: { [n]: v } }) }))))],
        sound: () => [h('h4', {}, '声音效果'), card(pick('提示音', 'alertSound', ['玻璃', '水滴', '木鱼', '铃铛']), slide('提示音音量', 'alertVolume'), flag('用户界面静音', 'muteAlerts')), h('h4', {}, '输出'), card(pick('输出设备', 'output', ['内建扬声器', '小满的耳机', '客厅音箱']), sysSlide('输出音量', 'volume'), sys('静音', 'muted'))],
        focus: () => [card(sys('勿扰模式', 'focus', '打开之后横幅不出声、不亮屏')), card(row('允许的联系人', h('em', {}, '妈妈')), row('自动开启', h('em', {}, '22:30 – 7:30')))],
        look: () => [card(h('div', { class: 'se-looks', role: 'radiogroup', 'aria-label': '外观' }, ['浅色', '深色', '自动'].map((v) => { const el = h('div', { role: 'radio', 'aria-label': v, 'aria-checked': String(d.look === v), class: `se-look k${v === '深色' ? 'd' : v === '自动' ? 'a' : 'l'}` }, h('i'), v); el.addEventListener('click', () => { set('look', v); Desk.setSys({ dark: v === '深色' }); win.draw() }); return el })), h('div', { class: 'se-row' }, '强调色', h('div', { class: 'se-dots', role: 'radiogroup', 'aria-label': '强调色' }, Object.entries({ 蓝色: '#1478ff', 紫色: '#9b51e0', 粉色: '#f25b9c', 红色: '#e5484d', 橙色: '#f08a24', 黄色: '#f2c028', 绿色: '#43a857', 石墨色: '#8e8e93' }).map(([n, c]) => { const el = h('div', { role: 'radio', 'aria-label': n, 'aria-checked': String(d.accent === n), style: { background: c } }); el.addEventListener('click', () => { set('accent', n); win.draw() }); return el })))), card(pick('边栏图标大小', 'side', ['小', '中', '大']))],
        display: () => [card(sysSlide('亮度', 'brightness', ['暗', '亮']), flag('自动调节亮度', 'autoBright'), flag('夜览', 'nightShift', '晚上让颜色偏暖')), card(slide('文字大小', 'textSize', ['小', '大']))],
        dock: () => [card(slide('程序坞大小', 'dockSize', ['小', '大']), flag('放大', 'magnify'), row('置于屏幕上的位置', ui.radios('置于屏幕上的位置', ['左边', '下边', '右边'], d.dockSpot, (v) => set('dockSpot', v))), flag('自动隐藏和显示程序坞', 'dockHide'))],
        battery: () => [card(row('电量', h('em', {}, '87%，还能用 9 小时')), flag('低电量模式', 'lowPower'), flag('在菜单栏显示百分比', 'percent'))],
        keyboard: () => [card(slide('按键重复', 'keyRepeat', ['慢', '快']), slide('重复前延迟', 'keyDelay', ['长', '短']))],
        mouse: () => [card(slide('跟踪速度', 'tracking', ['慢', '快']), flag('自然滚动', 'natural', '内容跟着手指走的方向移动'))],
        access: () => [h('h4', {}, '显示'), card(flag('增强对比度', 'contrast'), flag('减弱动态效果', 'reduceMotion'), slide('指针大小', 'pointer', ['正常', '大']))],
        share: () => [card(row('本机名称', ui.field({ label: '本机名称', value: d.name, cls: 'se-name', input: (v) => { d.name = v } })), pick('首选语言', 'language', ['简体中文', '繁體中文', 'English', '日本語']), flag('自动更新', 'autoUpdate'))],
      }
      /** 这一页里都有哪几项。 */
      const within = (k) => PAGE[k]().filter(Boolean).flatMap((c) => [...c.querySelectorAll('.se-row > div > span, .se-slide > span, .se-looks > [role=radio]')].map((x) => x.textContent))
      win.draw = () => {
        const q = find.value.trim()
        const item = ([k, , c, g], n, on) => h('div', { class: `se-item${on ? ' on' : ''}`, role: 'row', 'aria-label': n, 'aria-selected': String(on), onclick: () => { d.pane = k; main.scrollTop = 0; win.draw() } }, h('i', { style: { background: c } }, g), n)
        // 搜的字对得上一页的名字，或者那一页里的某一项
        side.replaceChildren(...PANES.flatMap((p) => [...(!q || p[1].includes(q) ? [item(p, p[1], p[0] === d.pane)] : []), ...(q ? within(p[0]).filter((n) => n !== p[1] && n.includes(q)).map((n) => item(p, n, false)) : [])]))
        title.textContent = PANES.find(([k]) => k === d.pane)[1]
        main.replaceChildren(...PAGE[d.pane]().filter(Boolean))
      }
      const find = ui.field({ label: '搜索', placeholder: '搜索', cls: 'se-find', input: () => win.draw() })
      win.body.append(h('div', { class: 'se-side' }, h('div', { class: 'se-top', 'data-drag': '' }), h('div', { class: 'se-findbox' }, find), side), h('div', { class: 'se-right' }, h('div', { class: 'se-bar', 'data-drag': '' }, title), main))
      win.draw()
      const again = () => { if (win.gone) return Desk.watchers.delete(again); if (!main.querySelector('.held')) win.draw() }
      Desk.watchers.add(again)
    },
    reopen(win, args) { if (args.pane) { app.data.pane = args.pane; win.draw() } },
  })
})()
