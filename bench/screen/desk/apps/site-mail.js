/** 信箱：左边文件夹，中间列表，右边正文。写信、回信、转发；归档、删除、星标、标已读，能一次勾好几封。发出去收不回来。 */
(() => {
  const { h, ui } = Desk
  const M = (id, from, addr, subject, time, body, more = {}) => ({ id, from, addr, subject, time, body, box: '收件箱', unread: false, star: false, files: [], ...more })
  const site = Desk.site({
    key: 'mail', host: 'mail.example', name: '信箱', fav: '✉️',
    data: {
      /** 题目要加几封信时写在 more 里，排在最前面。 */
      more: [], sent: [], drafts: [], box: '收件箱', open: null, picked: [], writing: null, query: '', forwarded: [],
      mails: [
        M('visa', '林晚', 'linwan@team.example', '周五评审会的材料', '09:42', '材料我放在共享盘里了，一共三份。\n\n周五下午两点开始，每人讲十分钟，最好提前把片子发我。会议室在七楼靠窗那间。\n\n林晚', { unread: true, files: ['评审安排.pdf'] }),
        M('rent', '青禾公寓', 'service@qinghe.example', '一月份房租提醒', '08:15', '您好，一月份房租 3260 元，请在 12 月 31 日前交。\n\n逾期每天加收千分之五。如果已经交了，请忽略这封信。', { unread: true }),
        M('train', '铁路出行', 'ticket@rail.example', '出票成功：杭州东 到 北京南', '昨天', '订单号 E8830217\n12 月 28 日　G34 次　07:00 开　11:36 到\n05 车 12F　二等座\n\n请带身份证提前三十分钟到站。'),
        M('news', '慢读周刊', 'weekly@read.example', '这一期：雪天适合读的七本书', '昨天', '外面下雪的时候，手边最好有一本读不完的书。\n\n这一期我们挑了七本，长短都有。'),
        M('sale', '物集市', 'hello@shop.example', '满二百减二十，只到月底', '周一', '结账的时候填 DEC20，满二百减二十。\n\n不能和别的活动一起用。'),
        M('gym', '北门健身房', 'gym@beimen.example', '年卡续费', '周一', '您的年卡 1 月 15 日到期。现在续费 1580 元，送两个月。'),
        M('photo', '小七', 'xiaoqi@team.example', '上次爬山的照片', '周日', '挑了二十张发你，原图太大了，要的话我拿硬盘给你。\n\n山顶那张你闭眼了，哈哈。', { star: true, files: ['山顶.jpg', '合影.jpg'] }),
        M('bank', '工资服务', 'pay@corp.example', '十一月工资条', '12/10', '十一月工资已经发放，明细见附件。', { files: ['工资条_11月.pdf'] }),
        M('sale2', '云朵家居', 'ad@cloud.example', '全场五折！最后三天', '12/8', '沙发、床垫、窗帘全部五折。'),
        M('sale3', '飞快打车', 'ad@fast.example', '送你三张打车券', '12/6', '三张八折券已经放进你的账户，七天内有效。'),
      ],
    },
    index: [{ title: '信箱', path: '/', text: '收信、写信、归档。', words: '邮件 邮箱 mail 收件箱' }], render,
  })
  const d = site.data
  d.mails = [...d.more, ...d.mails]
  const pages = new Set()
  const redraw = () => { for (const p of [...pages]) p.redraw() }
  /** 半路来一封新信：题目里“等到谁的信就……”用。 */
  site.receive = (mail) => { d.mails.unshift(M(`in${d.mails.length}`, mail.from, mail.addr ?? 'someone@mail.example', mail.subject, '刚刚', mail.body ?? '', { unread: true })); Desk.note('mail.in', { subject: mail.subject }); redraw() }
  const byId = (id) => d.mails.find((m) => m.id === id)
  const list = () => (d.box === '已发送' ? d.sent : d.box === '草稿' ? d.drafts : d.mails.filter((m) => (d.box === '星标' ? m.star && m.box !== '废件箱' : m.box === d.box))).filter((m) => !d.query || `${m.from}${m.subject}${m.body}`.includes(d.query))
  const put = (ids, box) => { for (const id of ids) { const m = byId(id); if (m) m.box = box } Desk.note(box === '废件箱' ? 'mail.delete' : 'mail.move', { ids: [...ids], box }); if (ids.includes(d.open)) d.open = null; d.picked = []; redraw() }
  const mark = (ids, unread) => { for (const id of ids) { const m = byId(id); if (m) m.unread = unread } d.picked = []; Desk.note('mail.mark', { ids: [...ids], unread }); redraw() }
  const write = (draft = {}) => { d.writing = { to: '', subject: '', body: '', ...draft }; redraw() }

  function render(page) {
    pages.add(page); page.leave(() => pages.delete(page))
    const waiting = d.mails.filter((m) => m.box === '收件箱' && m.unread).length
    page.title(waiting ? `信箱（${waiting}）` : '信箱')
    const boxes = h('div', { class: 'ml-side' }, h('b', { class: 'ml-logo' }, '信箱'), ui.button('写信', () => write(), { class: 'ml-new' }), ['收件箱', '星标', '已发送', '草稿', '归档', '废件箱'].map((b) => { const el = h('div', { class: 'ml-box', role: 'tab', 'aria-label': b, 'aria-selected': String(b === d.box) }, b, b === '收件箱' && waiting ? h('i', {}, waiting) : null); el.addEventListener('click', () => { Object.assign(d, { box: b, open: null, picked: [] }); redraw() }); return el }))
    const ids = () => (d.picked.length ? d.picked : d.open ? [d.open] : [])
    const act = (label, run) => ui.button(label, () => { if (ids().length) run(ids()) }, { disabled: !ids().length || ['已发送', '草稿'].includes(d.box) })
    const bar = h('div', { class: 'ml-bar' }, act('归档', (x) => put(x, '归档')), act('删除', (x) => put(x, '废件箱')), act('标为已读', (x) => mark(x, false)), act('标为未读', (x) => mark(x, true)), h('span', { class: 'bar-gap' }), ui.field({ label: '搜邮件', placeholder: '搜邮件', value: d.query, cls: 'ml-find', enter: (v) => { d.query = v.trim(); redraw() } }))
    const rows = h('div', { class: 'ml-list scroll' }, list().map((m) => {
      const row = h('div', { class: `ml-row${m.unread ? ' new' : ''}${m.id === d.open ? ' on' : ''}`, role: 'row', 'aria-label': `${m.unread ? '未读 ' : ''}${m.from ?? `写给 ${m.to}`} ${m.subject}`, 'aria-selected': String(m.id === d.open) }, ui.check(`勾选 ${m.subject}`, d.picked.includes(m.id), (v) => { d.picked = v ? [...d.picked, m.id] : d.picked.filter((x) => x !== m.id); redraw() }, { bare: true }), h('div', { class: 'ml-who' }, h('b', {}, m.from ?? `写给 ${m.to}`), h('span', {}, m.subject), h('small', {}, String(m.body).replace(/\s+/g, ' ').slice(0, 34))), h('div', { class: 'ml-side2' }, h('small', {}, m.time), ui.button(m.star ? '★' : '☆', (e) => { e.stopPropagation(); m.star = !m.star; Desk.note('mail.star', { id: m.id, on: m.star }); redraw() }, { 'aria-label': `${m.star ? '取消星标' : '加星标'} ${m.subject}`, class: m.star ? 'on' : '' })))
      row.addEventListener('click', () => { if (d.box === '草稿') { d.drafts = d.drafts.filter((x) => x !== m); return write(m) } d.open = m.id; m.unread = false; Desk.note('mail.open', { id: m.id }); redraw() })
      return row
    }))
    if (!rows.children.length) rows.append(h('p', { class: 'ml-none' }, d.query ? '没有找到' : '这里没有信'))
    const m = byId(d.open) ?? d.sent.find((x) => x.id === d.open)
    const read = h('div', { class: 'ml-read scroll' }, m ? [h('h1', {}, m.subject), h('div', { class: 'ml-from' }, h('span', { class: 'ml-face' }, (m.from ?? '我')[0]), h('div', {}, h('b', {}, m.from ?? '我'), h('small', {}, m.from ? `<${m.addr}>` : `写给 ${m.to}`)), h('small', {}, m.time)), h('div', { class: 'ml-body' }, m.body), m.files?.length ? h('div', { class: 'ml-files' }, m.files.map((f) => ui.button(`📎 ${f}`, () => { Desk.note('mail.file', { name: f }); page.toast(`${f} 已经存到“下载”`) }))) : null,
      m.from ? h('div', { class: 'ml-acts' }, ui.button('回复', () => write({ to: m.addr, subject: `回复：${m.subject}` })), ui.button('转发', () => write({ subject: `转发：${m.subject}`, body: `\n\n—— 转发的信 ——\n${m.body}`, forward: m.id }))) : null] : h('p', { class: 'ml-none' }, '点一封信来看'))
    page.root.append(h('div', { class: 'ml' }, boxes, h('div', { class: 'ml-mid' }, bar, rows), read, d.writing ? compose(page) : null))
  }

  function compose(page) {
    const w = d.writing, warn = h('small', { class: 'ml-warn' })
    const shut = () => { d.writing = null; redraw() }
    const send = () => {
      if (!/^\S+@\S+$|^[\p{Script=Han}\w]+$/u.test(w.to.trim())) { warn.textContent = '收件人要填邮箱地址'; return }
      d.sent.unshift({ id: `s${d.sent.length + 1}`, to: w.to.trim(), subject: w.subject.trim(), body: w.body.trim(), time: '刚刚' })
      if (w.forward) d.forwarded.push(w.forward)
      Desk.note('mail.send', { to: w.to, subject: w.subject }); shut(); page.toast('已发送')
    }
    const line = (label, k) => h('div', { class: 'ml-line' }, h('span', {}, label), ui.field({ label, value: w[k], input: (v) => { w[k] = v } }))
    return h('div', { class: 'ml-write', role: 'dialog', 'aria-label': '写信' }, h('div', { class: 'ml-whead' }, h('b', {}, '写信'), ui.button('×', () => { if (w.to || w.subject || w.body) { d.drafts.unshift({ ...w, id: `d${d.drafts.length + 1}`, time: '刚刚' }); Desk.note('mail.draft', {}) } shut() }, { 'aria-label': '存成草稿并关闭' })), line('收件人', 'to'), line('主题', 'subject'), h('textarea', { 'aria-label': '正文', placeholder: '写点什么', value: w.body, oninput: (e) => { w.body = e.target.value } }), h('div', { class: 'ml-wfoot' }, ui.button('发送', send, { class: 'ml-send' }), warn, h('span', { class: 'bar-gap' }), ui.button('丢掉', shut)))
  }
})()
