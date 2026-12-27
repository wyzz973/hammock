/** 任务表：一张密密的表。勾选是“选中”，状态另有一列；点表头排序，上面能筛、能搜，选了几行就冒出批量操作条。 */
(() => {
  const { h, ui } = Desk
  const NAMES = ['首页改版走查', '整理用户反馈', '写十二月小结', '核对供应商账单', '更新价目表', '拍新品照片', '修登录页报错', '回访流失客户', '准备年会节目', '订年会场地', '翻译产品手册', '清点仓库', '给展会印物料', '改运费说明', '做节前海报', '搬旧服务器', '续域名', '换前台绿植', '招一个实习生', '录教程视频', '调整客服排班', '合并重复订单', '写隐私说明', '整理照片素材', '测新版结账', '联系印刷厂', '更新常见问题', '发元旦通知', '盘点礼品', '给老客户寄贺卡', '检查灭火器', '补录十一月发票', '画楼层指引', '改英文邮件模板', '统计加班时长', '归档旧合同']
  const WHO = ['许敏', '周凯', '陈晨', '林芳', '高远'], STATE = ['未开始', '进行中', '已完成', '搁置'], LEVEL = ['高', '中', '低']
  const rows = NAMES.map((name, i) => ({ id: i + 1, name, who: WHO[(i * 7 + 2) % 5], state: STATE[(i * 5 + (i >> 2)) % 4], level: LEVEL[(i * 11 + (i >> 1)) % 3], due: `12-${String(24 + ((i * 13) % 8)).padStart(2, '0')}`, cost: ((i * 37) % 23) * 80 + 60 }))
  const app = Desk.app({
    key: 'tasks', id: 'cn.desk.tasksheet', name: '任务表', en: 'Task Sheet', aliases: ['待办', '待办表', '待办事项', '任务', '表格', '任务表格'], icon: DeskIcons.app.tasks, order: 6, size: [980, 640], at: [250, 70], min: [700, 360],
    data: { rows, picked: [], state: '全部', who: '全部', query: '', sort: null, removed: [], exported: 0 },
    state: () => ({ ...app.data, shown: view().map((r) => r.name), pickedNames: app.data.rows.filter((r) => app.data.picked.includes(r.id)).map((r) => r.name) }),
    open(win) {
      const d = app.data
      const body = h('div', { class: 'tk-body scroll' }), bulk = h('div', { class: 'tk-bulk' }), heads = h('div', { class: 'tk-row tk-head' }), count = h('span', { class: 'tk-count' })
      const COLS = [['name', '任务'], ['who', '负责人'], ['state', '状态'], ['level', '优先级'], ['due', '截止'], ['cost', '预算']]
      const edit = (cell, r, k) => { const input = h('input', { type: 'text', class: 'tk-edit', value: String(r[k]), 'aria-label': `${r.name} 的${COLS.find((c) => c[0] === k)[1]}` }); let over = false; const done = (keep) => { if (over) return; over = true; if (keep) { const v = input.value.trim(); const from = r[k]; r[k] = k === 'cost' ? Number(v.replace(/[^\d.]/g, '')) || 0 : v || r[k]; if (from !== r[k]) Desk.note('task.edit', { id: r.id, field: k, from, to: r[k] }) } win.draw() }; input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false) }); input.addEventListener('blur', () => done(true)); cell.replaceChildren(input); input.focus(); input.select() }
      const choose = (e, options, now, run) => { const r = e.currentTarget.getBoundingClientRect(); Desk.menu(options.map((o) => ({ title: o, checked: o === now, run: () => run(o) })), { x: r.left, y: r.bottom + 2, minWidth: 120 }) }
      const set = (r, k, v) => { const from = r[k]; r[k] = v; if (from !== v) Desk.note('task.edit', { id: r.id, field: k, from, to: v }); win.draw() }
      const line = (r) => {
        const on = d.picked.includes(r.id)
        const name = h('div', { class: 'c-name' }, r.name), cost = h('div', { class: 'c-cost' }, `¥${r.cost.toLocaleString()}`)
        const el = h('div', { class: `tk-row${on ? ' on' : ''}${r.state === '已完成' ? ' done' : ''}`, role: 'row', 'aria-label': r.name, 'aria-selected': String(on) }, h('div', { class: 'c-pick' }, ui.check(`选中 ${r.name}`, on, (v) => { d.picked = v ? [...d.picked, r.id] : d.picked.filter((x) => x !== r.id); win.draw() }, { bare: true })), name,
          h('div', { class: 'c-who' }, ui.button(r.who, (e) => choose(e, WHO, r.who, (v) => set(r, 'who', v)), { class: 'tk-cell', 'aria-label': `负责人 ${r.who}` })), h('div', { class: 'c-state' }, ui.button(r.state, (e) => choose(e, STATE, r.state, (v) => set(r, 'state', v)), { class: `tk-chip s${STATE.indexOf(r.state)}`, 'aria-label': `状态 ${r.state}` })), h('div', { class: 'c-level' }, ui.button(r.level, (e) => choose(e, LEVEL, r.level, (v) => set(r, 'level', v)), { class: `tk-cell l${LEVEL.indexOf(r.level)}`, 'aria-label': `优先级 ${r.level}` })), h('div', { class: 'c-due' }, r.due), cost)
        name.addEventListener('dblclick', () => edit(name, r, 'name')); cost.addEventListener('dblclick', () => edit(cost, r, 'cost'))
        el.addEventListener('contextmenu', (e) => Desk.context(e, [{ title: '编辑名称', run: () => edit(name, r, 'name') }, { title: '改状态', items: STATE.map((s) => ({ title: s, checked: s === r.state, run: () => set(r, 'state', s) })) }, { title: '复制一行', run: () => { const c = { ...r, id: Math.max(...d.rows.map((x) => x.id)) + 1, name: `${r.name} 副本` }; d.rows.splice(d.rows.indexOf(r) + 1, 0, c); Desk.note('task.copy', { id: r.id }); win.draw() } }, '-', { title: '删除这一行', danger: true, run: () => remove([r.id]) }]))
        return el
      }
      const remove = async (ids) => { const { button } = await Desk.alert({ win, title: `删除 ${ids.length} 行？`, text: '删掉的行不能找回。', buttons: ['取消', '删除'], danger: '删除' }); if (button !== '删除') return; d.removed.push(...d.rows.filter((r) => ids.includes(r.id)).map((r) => r.name)); d.rows = d.rows.filter((r) => !ids.includes(r.id)); d.picked = d.picked.filter((x) => !ids.includes(x)); Desk.note('task.delete', { ids }); win.draw() }
      win.draw = () => {
        const list = view(), top = body.scrollTop
        const every = list.length > 0 && list.every((r) => d.picked.includes(r.id)), some = list.some((r) => d.picked.includes(r.id))
        const tick = ui.check('全选', every, (v) => { const ids = list.map((r) => r.id); d.picked = v ? [...new Set([...d.picked, ...ids])] : d.picked.filter((x) => !ids.includes(x)); win.draw() }, { bare: true }); if (some && !every) tick.setAttribute('aria-checked', 'mixed')
        heads.replaceChildren(h('div', { class: 'c-pick' }, tick), ...COLS.map(([k, t]) => h('div', { class: `c-${k}`, role: 'columnheader', 'aria-label': t, onclick: () => { d.sort = d.sort?.[0] === k ? (d.sort[1] > 0 ? [k, -1] : null) : [k, 1]; Desk.note('task.sort', { sort: d.sort }); win.draw() } }, t, d.sort?.[0] === k ? (d.sort[1] > 0 ? ' ▲' : ' ▼') : '')))
        body.replaceChildren(...list.map(line)); body.scrollTop = top
        count.textContent = `${list.length} 行，共 ${d.rows.length} 行`
        bulk.classList.toggle('show', d.picked.length > 0)
        bulk.replaceChildren(h('b', {}, `已选 ${d.picked.length} 行`), ui.button('标为已完成', () => { for (const r of d.rows) if (d.picked.includes(r.id)) r.state = '已完成'; Desk.note('task.done', { ids: [...d.picked] }); d.picked = []; win.draw() }), ui.button('指派给…', (e) => choose(e, WHO, null, (v) => { for (const r of d.rows) if (d.picked.includes(r.id)) r.who = v; Desk.note('task.assign', { ids: [...d.picked], who: v }); d.picked = []; win.draw() })), ui.button('删除', () => remove([...d.picked]), { class: 'warn' }), ui.button('取消选择', () => { d.picked = []; win.draw() }))
      }
      const add = () => { const r = { id: Math.max(0, ...d.rows.map((x) => x.id)) + 1, name: '新任务', who: WHO[0], state: '未开始', level: '中', due: '12-31', cost: 0 }; d.rows.unshift(r); Desk.note('task.add', {}); body.scrollTop = 0; win.draw(); edit(body.querySelector('.c-name'), r, 'name') }
      win.body.append(h('div', { class: 'tk' }, h('div', { class: 'tk-top', 'data-drag': '' }, h('b', { class: 'win-title' }, '十二月任务'), h('span', { class: 'bar-gap' }), ui.button('＋ 新任务', add, { class: 'tk-add' }), ui.button('导出', () => { d.exported++; Desk.note('task.export', { shown: view().length }); Desk.notify({ app: 'tasks', title: '导出完成', body: `${view().length} 行已存到“下载”` }) }, { class: 'tk-out' })),
        h('div', { class: 'tk-tools' }, h('span', {}, '状态'), ui.popup({ label: '按状态筛选', options: ['全部', ...STATE], value: d.state, change: (v) => { d.state = v; win.draw() } }), h('span', {}, '负责人'), ui.popup({ label: '按负责人筛选', options: ['全部', ...WHO], value: d.who, change: (v) => { d.who = v; win.draw() } }), ui.field({ label: '搜任务', placeholder: '搜任务…', cls: 'tk-find', value: d.query, input: (v) => { d.query = v.trim(); win.draw() } }), count), heads, body, bulk))
      win.draw()
    },
  })
  const view = () => { const d = app.data; const list = d.rows.filter((r) => (d.state === '全部' || r.state === d.state) && (d.who === '全部' || r.who === d.who) && (!d.query || r.name.includes(d.query))); if (d.sort) { const [k, dir] = d.sort; const rank = { state: STATE, level: LEVEL }[k]; list.sort((a, b) => dir * (rank ? rank.indexOf(a[k]) - rank.indexOf(b[k]) : typeof a[k] === 'number' ? a[k] - b[k] : String(a[k]).localeCompare(String(b[k]), 'zh'))) } return list }
})()
