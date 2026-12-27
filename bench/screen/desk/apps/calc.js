/** 计算器。 */
(() => {
  const { h } = Desk
  const KEYS = ['清除', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '=']
  const app = Desk.app({
    key: 'calc', id: 'com.apple.calculator', name: '计算器', en: 'Calculator', aliases: ['算一下', '计算机'], icon: DeskIcons.app.calc, order: 15, dock: false, size: [258, 400], at: [1010, 150], min: [258, 400],
    data: { shown: '0', left: null, op: null, fresh: true, done: [] },
    open(win) {
      const out = h('div', { class: 'ca-out', role: 'textbox', 'aria-label': '结果' })
      win.body.append(h('div', { class: 'ca' }, h('div', { class: 'ca-top', 'data-drag': '' }), out, h('div', { class: 'ca-keys' }, KEYS.map((k) => h('button', { 'aria-label': { '÷': '除', '×': '乘', '−': '减', '+': '加', '=': '等于', '.': '小数点' }[k] ?? k, class: `${'÷×−+='.includes(k) ? 'op' : ''} ${k === '0' ? 'wide' : ''}`, onclick: () => press(k) }, k === '清除' ? 'AC' : k)))))
      win.draw = () => { out.textContent = app.data.shown }; win.draw()
    },
    state: () => ({ shown: app.data.shown, done: app.data.done }),
    keys(key) { const k = { '↩': '=', '⇧+': '+', '⇧=': '+', '-': '−', '*': '×', '⇧*': '×', '/': '÷', Esc: '清除', '⌫': '清除' }[key] ?? key; if (!KEYS.includes(k)) return false; press(k); return true },
    edit(what) { if (what !== 'copy') return false; Desk.clipboard = app.data.shown; Desk.note('copy', { text: app.data.shown }); return true },
  })
  const work = (a, op, b) => Number(({ '+': a + b, '−': a - b, '×': a * b, '÷': a / b }[op]).toPrecision(12))
  function press(k) {
    const d = app.data, v = Number(d.shown)
    if (/^[\d.]$/.test(k)) { d.shown = d.fresh || d.shown === '0' ? (k === '.' ? '0.' : k) : k === '.' && d.shown.includes('.') ? d.shown : d.shown + k; d.fresh = false } else if (k === '清除') Object.assign(d, { shown: '0', left: null, op: null, fresh: true }); else if (k === '±') d.shown = String(-v); else if (k === '%') d.shown = String(v / 100); else {
      if (d.op && !d.fresh) { const r = work(d.left, d.op, v); if (k === '=') d.done.push(`${d.left}${d.op}${v}=${r}`); d.shown = String(r) }
      d.left = Number(d.shown); d.op = k === '=' ? null : k; d.fresh = true
    }
    for (const w of app.wins) w.draw()
  }
})()
