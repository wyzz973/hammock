/** 文本编辑：一张白纸，一条格式栏。 */
(() => {
  const { h, ui } = Desk
  const app = Desk.app({
    key: 'textedit', id: 'com.apple.TextEdit', name: '文本编辑', en: 'TextEdit', aliases: ['文本', '记事本', '写字板', 'txt'], icon: DeskIcons.app.textedit, order: 14, dock: false, size: [600, 440], at: [330, 150],
    data: { docs: [], size: 14 },
    open(win, args) {
      const doc = win.doc = { name: args.file ?? '未命名', text: args.text ?? '', bold: false, size: app.data.size }
      app.data.docs.push(doc); win.title = doc.name
      const area = h('textarea', { class: 'te-text scroll', 'aria-label': '正文', value: doc.text, oninput: () => { doc.text = area.value; if (args.node) args.node.text = area.value } })
      const style = () => { area.style.fontSize = `${doc.size}px`; area.style.fontWeight = doc.bold ? '700' : '400'; app.data.size = doc.size }
      win.bump = (d) => { doc.size = Desk.clamp(doc.size + d, 9, 64); size.set(String(doc.size)); style() }
      const size = ui.popup({ label: '字号', options: ['10', '12', '14', '18', '24', '36', '48'], value: String(doc.size), change: (v) => { doc.size = Number(v); style() } })
      win.body.append(h('div', { class: 'te' }, h('div', { class: 'te-bar', 'data-drag': '' }, h('span', { class: 'win-title' }, doc.name)), h('div', { class: 'te-tools' }, ui.popup({ label: '字体', options: ['苹方', '宋体', '楷体'], value: '苹方', change: (v) => { area.style.fontFamily = { 苹方: 'PingFang SC', 宋体: 'Songti SC', 楷体: 'Kaiti SC' }[v] } }), size, ui.button('B', (e) => { doc.bold = !doc.bold; e.currentTarget.classList.toggle('on', doc.bold); style() }, { 'aria-label': '粗体', class: 'te-b' })), area))
      style(); area.focus()
      win.onclose = () => { app.data.docs = app.data.docs.filter((d) => d !== doc) }
    },
    menus: (win) => [{ title: '文件', items: [{ title: '新建', key: '⌘N', run: () => Desk.openWindow(app, {}) }, { title: '存储…', key: '⌘S', disabled: !win, run: () => save(win) }, '-', { title: '关闭', key: '⌘W', disabled: !win, run: () => win.close() }] },
      { title: '格式', items: [{ title: '放大', key: '⌘=', run: () => win?.bump(2) }, { title: '缩小', key: '⌘-', run: () => win?.bump(-2) }] }],
  })
  async function save(win) {
    const { button, value } = await Desk.alert({ win, title: '存储为', text: '位置：文稿', input: { label: '名称', value: win.doc.name }, buttons: ['取消', '存储'] })
    if (button !== '存储' || !value.trim()) return
    const docs = Desk.appBy('finder').data.root.kids[1]; const name = /\.\w+$/.test(value) ? value : `${value}.txt`; const old = docs.kids.find((k) => k.name === name)
    if (old) old.text = win.doc.text; else docs.kids.push({ name, kind: 'txt', size: 1, date: '2026-12-23', text: win.doc.text })
    Desk.appBy('finder').init(); win.doc.name = name; win.setTitle(name); Desk.note('text.save', { name })
  }
})()
