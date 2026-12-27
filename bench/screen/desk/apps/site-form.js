/** 填一填：几张表单，同一套控件，三种样子。日期和下拉都是网页自己画的。提交之后改不了。 */
(() => {
  const { h, ui } = Desk
  const T = (key, label, place = '', must = true) => ({ type: 'text', key, label, place, must })
  const FORMS = {
    meetup: { look: 'round', title: '周末手作集市 摊位报名', note: '12 月 31 日截止，名额 40 个。填好提交后，工作人员会打电话确认。', agree: '我会自己带走垃圾', fields: [T('name', '姓名', '怎么称呼你'), T('phone', '手机号', '11 位'), T('mail', '邮箱', '接收确认信', false), { type: 'pick', key: 'slot', label: '场次', options: ['1 月 9 日 上午', '1 月 9 日 下午', '1 月 10 日 上午', '1 月 10 日 下午'], must: true }, { type: 'radio', key: 'size', label: '摊位大小', options: ['单桌', '双桌', '靠墙大位'], must: true }, { type: 'many', key: 'need', label: '需要什么', options: ['电源', '遮阳伞', '展示架', '收款牌'] }, { type: 'count', key: 'people', label: '几个人看摊', min: 1, max: 6, start: 1 }, { type: 'long', key: 'about', label: '卖什么', place: '用一两句话介绍你的东西', must: true }] },
    repair: { look: 'plain', title: '报修单', note: '紧急漏水、断电请直接打物业电话 8800。', agree: null, fields: [{ type: 'pick', key: 'building', label: '楼栋', options: ['1 号楼', '2 号楼', '3 号楼', '5 号楼', '6 号楼'], must: true }, T('room', '房间号', '例如 1203'), { type: 'radio', key: 'kind', label: '哪里坏了', options: ['水管', '电路', '门窗', '空调', '其他'], must: true }, { type: 'day', key: 'day', label: '上门日期', must: true }, { type: 'pick', key: 'time', label: '时间段', options: ['9–12 点', '12–15 点', '15–18 点', '18–20 点'], must: true }, T('name', '联系人'), T('phone', '电话'), { type: 'long', key: 'about', label: '说说情况', place: '什么时候开始的、有多严重', must: false }] },
    trip: { look: 'steps', title: '出差申请', note: '至少提前三天。', agree: '我了解差旅标准', fields: [T('name', '申请人'), { type: 'pick', key: 'team', label: '部门', options: ['设计', '产品', '研发', '市场', '客服'], must: true }, T('from', '出发城市'), T('to', '目的城市'), { type: 'day', key: 'start', label: '出发日期', must: true }, { type: 'day', key: 'end', label: '返回日期', must: true }, { type: 'radio', key: 'way', label: '交通', options: ['高铁', '飞机', '自驾'], must: true }, T('money', '预算', '元'), { type: 'long', key: 'about', label: '事由', place: '去做什么', must: true }] },
  }
  const site = Desk.site({ key: 'form', host: 'form.example', name: '填一填', fav: '📝', data: { values: { meetup: {}, repair: {}, trip: {} }, sent: [] }, index: Object.entries(FORMS).map(([k, f]) => ({ title: `${f.title} - 填一填`, path: `/${k}`, text: f.note, words: '表单 报名 申请 填表' })), render })
  const d = site.data
  const day = (s) => { const [y, m, dd] = s.split('-').map(Number); return new Date(y, m - 1, dd) }
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`

  /** 自己画的月历。 */
  function calendar(anchor, value, change) {
    const shown = value ? day(value) : Desk.today(); shown.setDate(1)
    const box = h('div', { class: 'fm-cal', role: 'dialog', 'aria-label': '选日期' })
    const cell = (x) => { const key = iso(x); return ui.button(String(x.getDate()), () => { change(key); shut() }, { 'aria-label': `${x.getMonth() + 1}月${x.getDate()}日`, class: `${x.getMonth() !== shown.getMonth() ? 'out' : ''} ${key === value ? 'on' : ''}`, disabled: x < Desk.today() }) }
    const turn = (by) => { shown.setMonth(shown.getMonth() + by); draw() }
    const draw = () => {
      const first = new Date(shown); first.setDate(1 - ((shown.getDay() + 6) % 7))
      box.replaceChildren(h('div', { class: 'fm-calhead' }, ui.button('‹', () => turn(-1), { 'aria-label': '上个月' }), h('b', {}, `${shown.getFullYear()} 年 ${shown.getMonth() + 1} 月`), ui.button('›', () => turn(1), { 'aria-label': '下个月' })), h('div', { class: 'fm-days' }, [...'一二三四五六日'].map((c) => h('i', {}, c)), Array.from({ length: 42 }, (_, i) => { const x = new Date(first); x.setDate(first.getDate() + i); return cell(x) })))
    }
    const away = (e) => { if (!anchor.contains(e.target)) shut() }
    const shut = () => { box.remove(); removeEventListener('mousedown', away, true) }
    addEventListener('mousedown', away, true); draw(); anchor.append(box)
  }

  const CONTROLS = {
    text: (f, v, put) => ui.field({ label: f.label, placeholder: f.place, value: v[f.key] ?? '', input: put }),
    long: (f, v, put) => h('textarea', { 'aria-label': f.label, placeholder: f.place, value: v[f.key] ?? '', oninput: (e) => put(e.target.value) }),
    radio: (f, v, put) => ui.radios(f.label, f.options, v[f.key], put),
    many: (f, v, put) => { v[f.key] ??= []; return h('div', { class: 'fm-many' }, f.options.map((o) => ui.check(o, v[f.key].includes(o), (on) => put(on ? [...v[f.key], o] : v[f.key].filter((x) => x !== o))))) },
    count: (f, v, put) => { v[f.key] ??= f.start; const n = h('b', {}, v[f.key]); const by = (k) => { put(Desk.clamp(v[f.key] + k, f.min, f.max)); n.textContent = v[f.key] }; return h('div', { class: 'fm-count' }, ui.button('−', () => by(-1), { 'aria-label': `${f.label} 减一` }), n, ui.button('+', () => by(1), { 'aria-label': `${f.label} 加一` })) },
    pick: (f, v, put) => ui.popup({ label: f.label, options: f.options, value: v[f.key] ?? '请选择', change: put, cls: 'fm-pick' }),
    day: (f, v, put) => {
      const text = h('span', {}, v[f.key] ?? '选一天'), wrap = h('div', { class: 'fm-daybox' })
      const open = h('button', { type: 'button', class: 'fm-pick', 'aria-label': f.label, 'aria-haspopup': 'dialog', 'data-value': v[f.key] ?? '' }, text, h('em', {}, '▦'))
      open.addEventListener('click', () => { const old = wrap.querySelector('.fm-cal'); if (old) return old.remove(); calendar(wrap, v[f.key], (x) => { put(x); text.textContent = x; open.dataset.value = x }) })
      wrap.append(open); return wrap
    },
  }

  function render(page) {
    const id = page.path.slice(1), form = FORMS[id]
    if (!form) { page.title('填一填'); page.root.append(h('div', { class: 'fm-home' }, h('h1', {}, '填一填'), Object.entries(FORMS).map(([k, f]) => page.a(`/${k}`, f.title)))); return }
    page.title(`${form.title} - 填一填`)
    const v = d.values[id], warns = {}
    if (page.done) { page.root.append(h('div', { class: `fm ${form.look} fm-done` }, h('div', { class: 'fm-tick' }, '✓'), h('h1', {}, '提交成功'), h('p', {}, '收到了，我们会尽快联系你。'))); return }
    const field = (f) => { const warn = warns[f.key] = h('small', { class: 'fm-warn' }); return h('div', { class: `fm-field t-${f.type}` }, h('label', {}, f.label, f.must ? h('i', {}, ' *') : null), CONTROLS[f.type](f, v, (x) => { v[f.key] = x; warn.textContent = '' }), warn) }
    const tip = h('small', { class: 'fm-warn' })
    const agree = form.agree ? ui.check(form.agree, false, (on) => { v.agree = on; tip.textContent = '' }) : null
    const submit = () => {
      let bad = 0
      for (const f of form.fields) { const x = v[f.key], miss = f.must && (x === undefined || x === '' || x?.length === 0), wrong = f.key === 'phone' && x && !/^1\d{10}$/.test(String(x).replace(/[\s-]/g, '')); warns[f.key].textContent = miss ? '这一项要填' : wrong ? '手机号是 11 位数字' : ''; if (miss || wrong) bad++ }
      if (form.agree && !v.agree) { tip.textContent = '要先勾上这一条'; bad++ }
      if (bad) { page.root.querySelector('.fm-warn:not(:empty)')?.scrollIntoView({ block: 'center' }); return }
      d.sent.push({ form: id, values: structuredClone(v) }); Desk.note('form.submit', { form: id }); page.done = true; page.redraw(); page.root.scrollTop = 0
    }
    page.root.append(h('div', { class: `fm ${form.look}` }, h('div', { class: 'fm-head' }, h('h1', {}, form.title), h('p', {}, form.note)), h('div', { class: 'fm-fields' }, form.fields.map(field)), agree, tip, h('div', { class: 'fm-foot' }, ui.button('清空', () => { for (const k of Object.keys(v)) delete v[k]; page.redraw() }, { class: 'fm-clear' }), ui.button('提交', submit, { class: 'fm-go' }))))
  }
})()
