/** 信息：左边会话列表，右边气泡。发出去的记在 state().sent 里。 */
(() => {
  const { h, ui } = Desk
  const COLORS = ['#ef7d57', '#5b8def', '#46b08c', '#b678d8', '#e0a72e', '#e0607e', '#4aa3b8']
  const app = Desk.app({
    key: 'chat', id: 'com.apple.MobileSMS', name: '信息', en: 'Messages', aliases: ['聊天', '消息', '短信', '微信', 'iMessage'], icon: DeskIcons.app.chat, order: 4, size: [820, 580], at: [360, 84], min: [560, 360],
    data: { open: '林芳', sent: [], deleted: [], chats: [
      { name: '林芳', unread: 0, messages: [{ who: 'them', text: '周六去看展你去吗', t: '昨天 20:14' }, { who: 'me', text: '去，几点', t: '昨天 20:20' }, { who: 'them', text: '两点门口见，票我买好了', t: '昨天 20:21' }] },
      { name: '陈晨', unread: 2, messages: [{ who: 'me', text: '海报改好了吗', t: '09:12' }, { who: 'them', text: '改好了，放共享盘了', t: '09:40' }, { who: 'them', text: '你看下第二版的配色行不行', t: '09:41' }] },
      { name: '项目小组', unread: 5, group: true, messages: [{ who: 'them', from: '周凯', text: '客户那边把会挪到周四下午三点了', t: '09:02' }, { who: 'them', from: '许敏', text: '收到，我改一下日程', t: '09:05' }, { who: 'them', from: '周凯', text: '会议室还是三楼的银杏厅', t: '09:06' }] },
      { name: '妈妈', unread: 0, messages: [{ who: 'them', text: '元旦回来吃饭不', t: '周日' }, { who: 'me', text: '回，三十一号晚上到', t: '周日' }] },
      { name: '房东王姐', unread: 0, messages: [{ who: 'them', text: '下个月房租记得 1 号前转', t: '12月18日' }] },
      { name: '快递', unread: 1, messages: [{ who: 'them', text: '您的包裹已放到 3 号柜，取件码 582-917', t: '08:31' }] },
    ] },
    badge: () => app.data.chats.reduce((a, c) => a + (c.muted ? 0 : c.unread), 0),
    open(win) {
      const d = app.data
      const list = h('div', { class: 'ch-list scroll' }), flow = h('div', { class: 'ch-flow scroll' }), who = h('span', { class: 'ch-who win-title' })
      const input = h('textarea', { class: 'ch-input', rows: 1, 'aria-label': '信息', placeholder: '信息', onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }, oninput: () => { cur().draft = input.value } })
      const cur = () => d.chats.find((c) => c.name === d.open)
      const send = () => { const text = input.value.trim(); if (!text) return; const c = cur(); c.messages.push({ who: 'me', text, t: '刚刚' }); c.draft = ''; d.sent.push({ to: c.name, text }); Desk.note('chat.send', { to: c.name, text }); input.value = ''; win.draw(); app.onSend?.(c, text) }
      const avatar = (c) => h('i', { class: 'ch-face', style: { background: COLORS[Desk.hash(c.name) % COLORS.length] } }, c.name.slice(0, 1))
      const find = ui.field({ label: '搜索联系人', placeholder: '搜索', cls: 'ch-find', input: () => win.draw() })
      win.pick = (name) => { d.open = name; cur().unread = 0; input.value = cur().draft ?? ''; win.draw(); Desk.renderDock() }
      win.draw = () => {
        const q = find.value.trim()
        list.replaceChildren(...[...d.chats].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))).filter((c) => !q || c.name.includes(q) || c.messages.some((m) => m.text.includes(q))).map((c) => {
          const last = c.messages.at(-1)
          const el = h('div', { class: `ch-row${c.name === d.open ? ' on' : ''}`, role: 'row', 'aria-label': `${c.name}${c.unread ? `，${c.unread} 条未读` : ''}`, 'aria-selected': String(c.name === d.open), onclick: () => win.pick(c.name) }, avatar(c), h('div', { class: 'ch-mid' }, h('b', {}, c.pinned ? '📌 ' : '', c.name), h('span', {}, c.draft ? `[草稿] ${c.draft}` : last ? `${last.from ? `${last.from}：` : ''}${last.text}` : '')), h('div', { class: 'ch-end' }, h('small', {}, last?.t ?? ''), c.unread ? h('em', { class: c.muted ? 'quiet' : '' }, c.unread) : null))
          el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: c.pinned ? '取消置顶' : '置顶', run: () => { c.pinned = !c.pinned; win.draw() } }, { title: c.muted ? '显示提醒' : '隐藏提醒', run: () => { c.muted = !c.muted; win.draw(); Desk.renderDock() } }, { title: '标为未读', run: () => { c.unread = 1; win.draw(); Desk.renderDock() } }, '-', { title: '删除对话…', danger: true, run: async () => { const { button } = await Desk.alert({ win, title: `要删除和“${c.name}”的对话吗？`, text: '删除后不能恢复。', buttons: ['取消', '删除'], danger: '删除' }); if (button === '删除') { d.chats = d.chats.filter((x) => x !== c); d.deleted.push(c.name); Desk.note('chat.delete', { name: c.name }); if (d.open === c.name) d.open = d.chats[0]?.name; win.draw() } } }]))
          return el
        }))
        const c = cur(); if (!c) { flow.replaceChildren(); who.textContent = ''; return }
        who.textContent = c.name
        flow.replaceChildren(...c.messages.map((m, i) => {
          const el = h('div', { class: `ch-msg ${m.who}` }, m.t && m.t !== c.messages[i - 1]?.t ? h('small', {}, m.t) : null, m.from ? h('u', {}, m.from) : null, h('p', {}, m.text))
          el.querySelector('p').addEventListener('contextmenu', (e) => Desk.context(e, [{ title: '拷贝', run: () => { Desk.clipboard = m.text; Desk.note('copy', { text: m.text }) } }, { title: '回应', items: ['❤️', '👍', '😂'].map((x) => ({ title: x, run: () => { m.react = x; win.draw() } })) }, '-', { title: '删除…', danger: true, run: () => { c.messages = c.messages.filter((x) => x !== m); Desk.note('chat.deleteMessage', { text: m.text }); win.draw() } }]))
          if (m.react) el.querySelector('p').append(h('sup', {}, m.react))
          return el
        }))
        flow.scrollTop = flow.scrollHeight
      }
      win.body.append(h('div', { class: 'ch-left' }, h('div', { class: 'ch-top', 'data-drag': '' }), h('div', { class: 'ch-findbox' }, find), list), h('div', { class: 'ch-main' }, h('div', { class: 'ch-bar', 'data-drag': '' }, h('span', { class: 'ch-to' }, '收件人：'), who), flow, h('div', { class: 'ch-write' }, input, ui.button('发送', send, { class: 'ch-send' }))))
      win.pick(d.open)
    },
    /** 有人发来一条。 */
    receive(name, text, from) { let c = app.data.chats.find((x) => x.name === name); if (!c) app.data.chats.unshift(c = { name, unread: 0, messages: [] }); c.messages.push({ who: 'them', text, t: '刚刚', ...(from ? { from } : {}) }); const seen = Desk.front()?.app === app && app.data.open === name; if (!seen) c.unread++; for (const w of app.wins) w.draw(); Desk.renderDock(); if (!seen) Desk.notify({ app: 'chat', title: name, body: text, run: () => { app.data.open = name } }) },
    reopen: (win) => win.pick(app.data.open),
  })
})()
