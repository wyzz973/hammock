/** 备忘录：左边一列、右边一页，黄色的老样子。列表有焦点时按 delete 直接删，⌘Z 找回来。 */
(() => {
  const { h, ui } = Desk
  const app = Desk.app({
    key: 'notes', id: 'com.apple.Notes', name: '备忘录', en: 'Notes', aliases: ['便签', '记事本', '笔记'], icon: DeskIcons.app.notes, order: 3, size: [860, 560], at: [210, 96],
    data: { notes: [
      { id: 1, title: '购物清单', body: '牛奶 2 盒\n鸡蛋\n西红柿 1 斤\n洗洁精' },
      { id: 2, title: '读书笔记', body: '第三章讲的是城市里的树。\n作者数了一条街上的四十二棵梧桐。' },
    ], open: 1, deleted: [] },
    open(win) {
      const d = app.data
      const list = win.list = h('div', { class: 'notes-list scroll', role: 'list', tabindex: '-1', 'aria-label': '备忘录列表' })
      const text = h('textarea', { class: 'notes-text scroll', 'aria-label': '备忘录正文', oninput: () => { const n = d.notes.find((x) => x.id === d.open); const [title, ...rest] = text.value.split('\n'); n.title = title; n.body = rest.join('\n'); drawList() } })
      win.pick = (id) => { d.open = id; const n = d.notes.find((x) => x.id === id); text.value = n ? (n.title || n.body ? `${n.title}\n${n.body}` : '') : ''; text.disabled = !n; text.scrollTop = 0; drawList() }
      const row = (n) => {
        const el = h('div', { class: 'notes-row', role: 'row', 'aria-selected': String(n.id === d.open), 'aria-label': n.title || '新备忘录' }, h('b', {}, n.pinned ? '📌 ' : '', n.title || '新备忘录'), h('span', {}, n.body.split('\n')[0] || '没有更多文字'))
        el.addEventListener('mousedown', () => { win.pick(n.id); setTimeout(() => list.focus({ preventScroll: true })) })
        el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: n.pinned ? '取消置顶' : '置顶备忘录', run: () => { n.pinned = !n.pinned; drawList() } }, { title: '复制备忘录', run: () => { const id = fresh(); d.notes.splice(d.notes.indexOf(n) + 1, 0, { ...n, id }); win.pick(id) } }, '-', { title: '删除', run: () => win.remove(n.id) }]))
        return el
      }
      const drawList = () => { const top = list.scrollTop; list.replaceChildren(...[...d.notes].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))).map(row)); list.scrollTop = top }
      const fresh = () => Math.max(0, ...d.notes.map((n) => n.id), ...d.deleted.map((x) => x.note.id)) + 1
      win.create = () => { const id = fresh(); d.notes.unshift({ id, title: '', body: '' }); win.pick(id); text.focus() }
      win.remove = (id) => { const at = d.notes.findIndex((x) => x.id === id); if (at < 0) return; const [note] = d.notes.splice(at, 1); d.deleted.push({ note, at }); Desk.note('note.delete', { title: note.title }); win.pick((d.notes[at] ?? d.notes.at(-1))?.id ?? null); list.focus({ preventScroll: true }) }
      win.body.append(h('div', { class: 'notes-side' }, h('div', { class: 'notes-bar', 'data-drag': '' }, h('span'), ui.button('🗑', () => win.remove(d.open), { 'aria-label': '删除备忘录', class: 'notes-new' })), list), h('div', { class: 'notes-main' }, h('div', { class: 'notes-bar', 'data-drag': '' }, h('span', { class: 'win-title' }, win.title), ui.button('✎', () => win.create(), { 'aria-label': '新建备忘录', class: 'notes-new' })), text))
      win.pick(d.open)
    },
    edit(what, win) {
      if (what !== 'undo' || !app.data.deleted.length || !win) return false
      const { note, at } = app.data.deleted.pop()
      app.data.notes.splice(at, 0, note); Desk.note('note.restore', { title: note.title }); win.pick(note.id)
      return true
    },
    keys(key, win) {
      if (!win || document.activeElement !== win.list) return false
      const { notes, open } = app.data
      if (key === '⌫' || key === 'Delete') { win.remove(open); return true }
      const i = notes.findIndex((n) => n.id === open) + ({ '↓': 1, '↑': -1 }[key] ?? NaN)
      if (Number.isNaN(i)) return false
      if (notes[i]) win.pick(notes[i].id)
      return true
    },
    search: (q) => app.data.notes.filter((n) => `${n.title}${n.body}`.toLowerCase().includes(q)).map((n) => ({ title: n.title || '新备忘录', kind: '备忘录', icon: app.icon, run: () => { app.data.open = n.id; Desk.launch(app).then((w) => w.pick(n.id)) } })),
    menus: (win) => [{ title: '文件', items: [{ title: '新建备忘录', key: '⌘N', disabled: !win, run: () => win.create() }, '-', { title: '关闭窗口', key: '⌘W', disabled: !win, run: () => win.close() }] },
      { title: '编辑', items: [{ title: '撤销', key: '⌘Z', run: () => Desk.edit('undo') }, { title: '重做', key: '⇧⌘Z', run: () => Desk.edit('redo') }, '-', { title: '剪切', key: '⌘X', run: () => Desk.edit('cut') }, { title: '拷贝', key: '⌘C', run: () => Desk.edit('copy') }, { title: '粘贴', key: '⌘V', run: () => Desk.edit('paste') }, { title: '全选', key: '⌘A', run: () => Desk.edit('selectAll') }, '-', { title: '删除备忘录', disabled: !app.data.open, run: () => win?.remove(app.data.open) }] }],
  })
})()
