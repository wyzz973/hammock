// Authentic DeepSeek Harness (DSH) Computer Use Desktop UI controller

const state = {
  view: 'chat', // 'chat' | 'settings'
  settings: null,
  models: [],
  permissions: null,
  sessions: [],
  activeSession: null,
  previewOpen: false,
  expandedIds: new Set(),
}

const $ = (id) => document.getElementById(id)

// SVG icons matching DSH ActionRow.tsx (cursor, keyboard, screenshot, window)
const ICONS = {
  cursor: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m4 4 7.07 17 2.51-7.39L21 11.07z"/></svg>`,
  keyboard: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 16h10"/></svg>`,
  screenshot: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/></svg>`,
  window: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>`,
  code: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
  chevron: `<svg class="action-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`,
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
  return data
}

let toastTimer = null
function showToast(text) {
  const el = $('toast')
  el.textContent = text
  el.classList.remove('hidden')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800)
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function renderMarkdown(text) {
  if (!text) return ''
  // Extract fenced code blocks first
  const blocks = []
  let safe = String(text).replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = blocks.length
    blocks.push(`<pre><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`)
    return `\u0000BLOCK_${idx}\u0000`
  })
  safe = escapeHtml(safe)
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>')
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  const paragraphs = safe.split(/\n{2,}/).map((p) => {
    if (p.includes('\u0000BLOCK_')) return p
    return `<p>${p.replace(/\n/g, '<br/>')}</p>`
  })
  let html = paragraphs.join('')
  blocks.forEach((b, i) => {
    html = html.replace(`\u0000BLOCK_${i}\u0000`, b)
  })
  return html
}

function setView(next) {
  state.view = next
  $('view-chat').classList.toggle('hidden', next !== 'chat')
  $('view-settings').classList.toggle('hidden', next !== 'settings')
  $('btn-nav-settings').classList.toggle('active', next === 'settings')
  if (next === 'settings') {
    void refreshPermissions()
  }
}

function renderAll() {
  renderSidebar()
  renderTopbar()
  renderMessages()
  renderComposerSlot()
  renderComposerState()
  renderPreview()
  renderSettings()
}

function renderSidebar() {
  const list = $('session-list')
  list.innerHTML = ''
  for (const s of state.sessions) {
    const el = document.createElement('div')
    el.className = `session-item${state.activeSession?.id === s.id && state.view === 'chat' ? ' active' : ''}`
    el.innerHTML = `
      ${s.running ? '<span class="status-dot running"></span>' : ''}
      <span class="session-item-title">${escapeHtml(s.title)}</span>
      <button class="session-item-del" title="删除会话" aria-label="删除会话">×</button>
    `
    el.addEventListener('click', (e) => {
      if (e.target.closest('.session-item-del')) return
      void selectSession(s.id)
    })
    el.querySelector('.session-item-del').addEventListener('click', async (e) => {
      e.stopPropagation()
      await api('DELETE', `/api/sessions/${s.id}`)
      state.sessions = state.sessions.filter((x) => x.id !== s.id)
      if (state.activeSession?.id === s.id) {
        if (state.sessions.length > 0) await selectSession(state.sessions[0].id)
        else await createNewSession()
      } else {
        renderSidebar()
      }
    })
    list.appendChild(el)
  }

  // Active apps in current session (exact DSH apps.section)
  const apps = state.activeSession?.activeApps || []
  const section = $('active-apps-section')
  const appsList = $('active-apps-list')
  section.classList.toggle('hidden', apps.length === 0)
  appsList.innerHTML = ''
  for (const app of apps) {
    const li = document.createElement('li')
    li.className = 'active-app-row'
    const labelMap = { active: '操作中', idle: '空闲', finished: '已结束' }
    const statusLabel = labelMap[app.status] || '空闲'
    li.innerHTML = `
      ${app.icon
        ? `<img class="active-app-icon" src="${app.icon}" alt="" />`
        : `<span class="active-app-fallback">${escapeHtml((app.name || '?')[0])}</span>`}
      <span class="active-app-name" title="${escapeHtml(app.identity || app.name)}">${escapeHtml(app.name)}</span>
      <span class="app-state-pill ${app.status || 'idle'}">${statusLabel}</span>
    `
    li.addEventListener('click', () => {
      state.previewOpen = true
      renderPreview()
      void capturePreview(app.identity)
    })
    appsList.appendChild(li)
  }

  // Permission dot
  const ns = state.permissions?.nativeStatus
  const ready = Boolean(ns?.accessibility && ns?.screenRecording)
  const dot = $('sidebar-perm-dot')
  dot.className = `status-dot ${ready ? 'ok' : 'warn'}`
  dot.title = ready ? '系统权限已就绪' : '需要授予辅助功能或屏幕录制权限'
}

function getCurrentModelInfo() {
  const id = state.settings?.model || 'deepseek-flash'
  const match = (state.models || []).find((m) => m.id === id)
  return match || { id, name: id, supportsImage: !id.includes('v4-pro'), badge: null }
}

function renderTopbar() {
  const m = getCurrentModelInfo()
  $('chat-title').textContent = state.activeSession?.title || '新会话'
  $('model-badge').textContent = m.name || m.id
  $('composer-vision-tag').textContent = m.supportsImage ? '原生多模态' : '纯文本 · OCR'

  const ns = state.permissions?.nativeStatus
  const ready = Boolean(ns?.accessibility && ns?.screenRecording)
  $('perm-warning-pill').classList.toggle('hidden', ready || !state.permissions)
}

function renderActionRow(action, parentKey) {
  const rowKey = `${parentKey}:${action.id}`
  const isOpen = state.expandedIds.has(rowKey)
  const isRunning = action.status === 'running'
  const isErr = action.status === 'error'
  const isStopped = action.status === 'stopped'

  let summary = action.detail || ''
  if (isStopped) summary = '已停止'
  else if (isErr) summary = `失败：${String(action.error || '').split('\n')[0]}`
  else if (!summary && action.resultSummary) summary = action.resultSummary

  const argsStr = action.args && Object.keys(action.args).length > 0 ? JSON.stringify(action.args, null, 2) : ''
  const outStr = isErr ? (action.error || '') : (action.resultSummary || '')
  const expandable = Boolean(argsStr || outStr || action.screenshot)

  const div = document.createElement('div')
  div.className = `action-row${isOpen ? ' open' : ''}`
  div.dataset.state = action.status || 'ok'

  div.innerHTML = `
    <div class="action-header">
      ${expandable ? ICONS.chevron : '<span style="width:14px;flex:none"></span>'}
      <span class="action-icon">${ICONS[action.icon] || ICONS.window}</span>
      <span class="action-title">${escapeHtml(action.title || action.method)}</span>
      ${summary ? `<span class="action-sep"></span><span class="action-summary ${isRunning ? 'shimmer-text' : ''}" data-tone="${isErr ? 'error' : isStopped ? 'stopped' : ''}">${escapeHtml(summary)}</span>` : ''}
    </div>
  `

  if (expandable) {
    div.querySelector('.action-header').addEventListener('click', () => {
      if (state.expandedIds.has(rowKey)) state.expandedIds.delete(rowKey)
      else state.expandedIds.add(rowKey)
      renderMessages()
    })
  }

  if (isOpen && expandable) {
    if (action.screenshot && action.status === 'ok') {
      const gal = document.createElement('div')
      gal.className = 'inline-gallery'
      const img = document.createElement('img')
      img.className = 'inline-shot'
      img.src = action.screenshot.url
      img.alt = '窗口截图'
      img.addEventListener('click', () => openLightbox(action.screenshot.url, `${action.screenshot.appName || ''} · ${action.screenshot.width}×${action.screenshot.height}px`))
      gal.appendChild(img)
      div.appendChild(gal)
    } else {
      const body = document.createElement('div')
      body.className = 'io-body'
      body.innerHTML = `
        <div class="ioCard">
          ${argsStr ? `<div class="ioSection"><span class="ioLabel">输入</span><span class="ioText">${escapeHtml(argsStr)}</span></div>` : ''}
          ${argsStr && outStr ? `<span class="ioDivider"></span>` : ''}
          ${outStr ? `<div class="ioSection"><span class="ioLabel">输出</span><span class="ioText" data-error="${isErr}">${escapeHtml(outStr)}</span></div>` : ''}
        </div>
      `
      div.appendChild(body)
    }
  }
  return div
}

function renderToolCallCard(tc) {
  const card = document.createElement('div')
  card.className = 'cua-program-card'

  const codeKey = `code:${tc.id}`
  const isCodeOpen = state.expandedIds.has(codeKey)
  const isRunning = tc.status === 'running'
  const isErr = tc.status === 'error'
  const isStopped = tc.status === 'stopped'

  const actionCount = (tc.actions || []).length
  const duration = tc.finishedAt ? `${((tc.finishedAt - tc.startedAt) / 1000).toFixed(1)}s` : ''
  let summary = isRunning
    ? (actionCount > 0 ? `正在执行第 ${actionCount} 步操作…` : '正在运行 TypeScript 程序…')
    : isStopped
      ? '已停止'
      : isErr
        ? `失败：${String(tc.error || '').split('\n')[0]}`
        : `${actionCount} 步操作${duration ? ` · ${duration}` : ''}`

  const headerRow = document.createElement('div')
  headerRow.className = `action-row${isCodeOpen ? ' open' : ''}`
  headerRow.dataset.state = tc.status
  headerRow.innerHTML = `
    <div class="action-header">
      ${ICONS.chevron}
      <span class="action-icon">${ICONS.code}</span>
      <span class="action-title">电脑操作程序</span>
      <span class="action-sep"></span>
      <span class="action-summary ${isRunning ? 'shimmer-text' : ''}" data-tone="${isErr ? 'error' : isStopped ? 'stopped' : ''}">${escapeHtml(summary)}</span>
    </div>
  `
  headerRow.querySelector('.action-header').addEventListener('click', () => {
    if (state.expandedIds.has(codeKey)) state.expandedIds.delete(codeKey)
    else state.expandedIds.add(codeKey)
    renderMessages()
  })
  card.appendChild(headerRow)

  // Live nested DSH ActionRows
  if (actionCount > 0) {
    const childWrap = document.createElement('div')
    childWrap.className = 'action-children'
    for (const act of tc.actions) {
      childWrap.appendChild(renderActionRow(act, tc.id))
    }
    card.appendChild(childWrap)
  }

  // Collapsible TypeScript Code + inspect() output
  if (isCodeOpen) {
    const body = document.createElement('div')
    body.className = 'io-body'
    const out = isErr ? tc.error : tc.output
    body.innerHTML = `
      <div class="ioCard">
        <div class="ioSection"><span class="ioLabel">代码</span><span class="ioText">${escapeHtml(tc.code)}</span></div>
        ${out ? `<span class="ioDivider"></span><div class="ioSection"><span class="ioLabel">输出</span><span class="ioText" data-error="${isErr}">${escapeHtml(out)}</span></div>` : ''}
      </div>
    `
    card.appendChild(body)
  }

  // Inline inspected screenshots
  if (Array.isArray(tc.images) && tc.images.length > 0) {
    const gal = document.createElement('div')
    gal.className = 'inline-gallery'
    for (const imgData of tc.images) {
      const img = document.createElement('img')
      img.className = 'inline-shot'
      img.src = imgData.url
      img.alt = '窗口截图'
      img.addEventListener('click', () => openLightbox(imgData.url, `${imgData.appName || ''} · ${imgData.width}×${imgData.height}px`))
      gal.appendChild(img)
    }
    card.appendChild(gal)
  }

  return card
}

function renderMessages({ autoScroll = false } = {}) {
  const container = $('messages-container')
  const msgs = state.activeSession?.messages || []
  container.innerHTML = ''

  if (msgs.length === 0) {
    const welcome = document.createElement('div')
    welcome.className = 'welcome-empty'
    welcome.innerHTML = `
      <img src="/assets/icon.svg" alt="" width="44" height="44" />
      <h2>DeepSeek Harness 自动电脑操作</h2>
      <p>原生 Swift 6 后台事件派发 + Metal 窗口边框与虚拟指针动画 + 持久化 TypeScript <code>cua_run_code</code> 引擎。告诉我你想完成的桌面任务即可开始。</p>
      <div class="quick-prompts">
        <button class="quick-prompt">列出我当前打开的应用和窗口</button>
        <button class="quick-prompt">打开计算器计算 1234 × 567</button>
        <button class="quick-prompt">在 Chrome 当前页面读取主要内容并总结给我</button>
      </div>
    `
    welcome.querySelectorAll('.quick-prompt').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('composer-input').value = btn.textContent
        void sendMessage()
      })
    })
    container.appendChild(welcome)
    return
  }

  for (const m of msgs) {
    if (m.role === 'user') {
      const wrap = document.createElement('div')
      wrap.className = 'msg-user-wrap'
      wrap.innerHTML = `<div class="msg-user">${escapeHtml(m.content)}</div>`
      container.appendChild(wrap)
    } else if (m.role === 'system_error') {
      const err = document.createElement('div')
      err.className = 'msg-error'
      err.textContent = m.content
      container.appendChild(err)
    } else if (m.role === 'assistant') {
      const wrap = document.createElement('div')
      wrap.className = 'msg-assistant'

      if (m.reasoning) {
        const det = document.createElement('details')
        det.className = 'reasoning-block'
        det.open = Boolean(m.streaming && !m.content)
        det.innerHTML = `<summary>思考过程</summary><div class="reasoning-text">${escapeHtml(m.reasoning)}</div>`
        wrap.appendChild(det)
      }

      if (m.content) {
        const prose = document.createElement('div')
        prose.className = 'assistant-prose'
        prose.innerHTML = renderMarkdown(m.content)
        wrap.appendChild(prose)
      }

      for (const tc of m.toolCalls || []) {
        wrap.appendChild(renderToolCallCard(tc))
      }

      if (m.streaming && !m.content && !m.reasoning && (!m.toolCalls || m.toolCalls.length === 0)) {
        const loading = document.createElement('div')
        loading.className = 'shimmer-text'
        loading.style.fontSize = '13px'
        loading.textContent = '思考中…'
        wrap.appendChild(loading)
      }

      container.appendChild(wrap)
    }
  }

  if (autoScroll) {
    const scroller = $('messages-scroll')
    scroller.scrollTop = scroller.scrollHeight
  }
}

function renderComposerSlot() {
  const slot = $('composer-slot')
  slot.innerHTML = ''

  // Priority 1: Pending Approval Cards (ApplicationApproval / SystemInputApproval)
  const approvals = state.activeSession?.pendingApprovals || []
  if (approvals.length > 0) {
    const req = approvals[0]
    const card = document.createElement('section')
    card.className = 'approval-card'

    if (req.kind === 'app') {
      const app = req.app || {}
      card.innerHTML = `
        <div class="approval-header">
          ${app.icon
            ? `<img src="${app.icon}" alt="" width="28" height="28" style="border-radius:6px;object-fit:contain" />`
            : `<img src="/assets/icon.svg" alt="" width="28" height="28" />`}
          <h3 class="approval-title">允许智能体访问「${escapeHtml(app.name || '应用')}」？</h3>
          <button type="button" class="risk-link" id="btn-open-risk">风险提示</button>
        </div>
        <div class="approval-body">
          <p>允许后，智能体可以读取此应用的界面内容并在后台执行操作。${app.identity ? `<br/><span style="font-size:12px;color:var(--dsw-alias-label-tertiary)">${escapeHtml(app.identity)}</span>` : ''}</p>
        </div>
        <div class="card-action-row">
          <button class="btn btn-ghost btn-sm" data-decision="deny_always">始终拒绝</button>
          <button class="btn btn-outline btn-sm" data-decision="deny_once">拒绝</button>
          <button class="btn btn-outline btn-sm" data-decision="allow_once">本次允许</button>
          <button class="btn btn-primary btn-sm" data-decision="allow_always">始终允许</button>
        </div>
      `
      card.querySelector('#btn-open-risk').addEventListener('click', () => $('risk-modal').classList.remove('hidden'))
    } else {
      card.innerHTML = `
        <div class="approval-header">
          <img src="/assets/icon.svg" alt="" width="28" height="28" />
          <h3 class="approval-title">允许智能体在本会话使用系统鼠标和键盘？</h3>
        </div>
        <div class="approval-body">
          <p>智能体请求通过系统级输入执行 <code>${escapeHtml(req.method || 'input')}</code>。这可能会暂时移动你的指针或切换前台窗口；授权仅在当前会话有效。</p>
        </div>
        <div class="card-action-row">
          <button class="btn btn-outline btn-sm" data-decision="deny_once">拒绝</button>
          <button class="btn btn-primary btn-sm" data-decision="allow_once">本会话允许</button>
        </div>
      `
    }

    card.querySelectorAll('[data-decision]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const decision = btn.dataset.decision
        await api('POST', `/api/approvals/${req.id}`, { decision })
      })
    })
    slot.appendChild(card)
    return
  }

  // Priority 2: DSH FirstUseNotice (exact copy & layout from FirstUseNotice.tsx)
  if (state.settings && !state.settings.firstUseDismissed) {
    const ns = state.permissions?.nativeStatus
    const needPerms = !(ns?.accessibility && ns?.screenRecording)
    const card = document.createElement('section')
    card.className = 'first-use-card'
    card.innerHTML = `
      <div class="first-use-header">
        <img src="/assets/icon.svg" alt="" width="28" height="28" />
        <h3 class="first-use-title">新功能：自动电脑操作</h3>
      </div>
      <div class="first-use-body">
        <p>DeepSeek Harness 现在可以协助你操作桌面应用。</p>
        ${needPerms ? '<p>自动电脑操作需要「辅助功能」和「屏幕录制」权限，请先前往插件设置完成授权。</p>' : ''}
        <ul class="first-use-list">
          <li class="first-use-item">
            <div class="first-use-item-content">
              <span class="first-use-item-label">按应用授权</span>
              <span>智能体访问任何应用前，都会先征得你的同意。</span>
            </div>
          </li>
          <li class="first-use-item">
            <div class="first-use-item-content">
              <span class="first-use-item-label">优先后台运行</span>
              <span>操作会尽量在后台完成，除非你允许，否则不会接管你的鼠标和键盘。</span>
            </div>
          </li>
          <li class="first-use-item">
            <div class="first-use-item-content">
              <span class="first-use-item-label">随时停止</span>
              <span>在对话中点击停止即可终止所有操作。</span>
            </div>
          </li>
        </ul>
        <p>在「插件 → 自动电脑操作」中，你可以随时开启或关闭此功能，并配置应用权限和偏好设置。</p>
      </div>
      <div class="card-action-row">
        <button id="btn-first-use-settings" class="btn ${needPerms ? 'btn-primary' : 'btn-outline'} btn-sm">插件设置</button>
        <button id="btn-first-use-ack" class="btn ${needPerms ? 'btn-outline' : 'btn-primary'} btn-sm">知道了</button>
      </div>
    `
    card.querySelector('#btn-first-use-settings').addEventListener('click', async () => {
      await updateSettings({ firstUseDismissed: true })
      setView('settings')
    })
    card.querySelector('#btn-first-use-ack').addEventListener('click', async () => {
      await updateSettings({ firstUseDismissed: true })
    })
    slot.appendChild(card)
  }
}

function renderComposerState() {
  const running = Boolean(state.activeSession?.running)
  $('btn-stop').classList.toggle('hidden', !running)
  $('btn-send').disabled = running
}

function renderPreview() {
  const show = state.previewOpen && state.settings?.showPreview !== false
  $('preview-drawer').classList.toggle('hidden', !show)
  if (!show) return
  const preview = state.activeSession?.latestPreview
  const stage = $('preview-stage')
  if (!preview) {
    $('preview-app-name').textContent = '实时窗口预览'
    stage.innerHTML = '<div class="preview-empty">智能体操作应用窗口后，这里会实时显示窗口画面</div>'
    $('preview-meta').textContent = ''
    return
  }
  $('preview-app-name').textContent = preview.appName ? `预览 · ${preview.appName}` : '实时窗口预览'
  stage.innerHTML = ''
  const img = document.createElement('img')
  img.src = preview.url
  img.alt = '实时窗口预览'
  img.addEventListener('click', () => openLightbox(preview.url, `${preview.appName || ''} · ${preview.width}×${preview.height}px`))
  stage.appendChild(img)
  const timeStr = new Date(preview.capturedAt).toLocaleTimeString('zh-CN')
  $('preview-meta').textContent = `窗口 #${preview.windowId} · ${preview.width}×${preview.height}px · 更新于 ${timeStr}`
}

function renderSettings() {
  const cfg = state.settings
  if (!cfg) return
  $('toggle-enabled').checked = cfg.enabled !== false
  $('toggle-preview').checked = cfg.showPreview !== false
  $('toggle-animations').checked = cfg.showAnimations !== false
  $('toggle-system-input').checked = Boolean(cfg.allowSystemInput)
  $('toggle-auto-approve').checked = Boolean(cfg.autoApproveApps)
  $('cfg-base-url').value = cfg.base_url || ''
  $('cfg-model').value = cfg.model || 'deepseek-flash'
  $('api-key-status').textContent = cfg.hasApiKey ? `已配置 ${cfg.apiKeyMasked}` : '未配置'
  $('api-key-status').style.color = cfg.hasApiKey ? 'var(--dsw-alias-state-ok-primary)' : 'var(--dsw-alias-state-error-primary)'

  // Live remote model chips from /v1/models
  const modelList = $('remote-model-list')
  modelList.innerHTML = ''
  for (const m of state.models || []) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `model-chip${cfg.model === m.id ? ' selected' : ''}`
    btn.innerHTML = `
      <span>${escapeHtml(m.name || m.id)}</span>
      ${m.badge ? `<span class="model-chip-tag">${escapeHtml(m.badge)}</span>` : ''}
      <span class="model-chip-tag">${m.supportsImage ? '多模态' : '纯文本'}</span>
    `
    btn.addEventListener('click', () => {
      $('cfg-model').value = m.id
      void updateSettings({ model: m.id }).then(() => showToast(`已切换到 ${m.name || m.id}`))
    })
    modelList.appendChild(btn)
  }

  // Permission rows (exact DSH PermissionPanel.tsx)
  const perms = state.permissions
  const errBox = $('perm-error-box')
  const permCard = $('perm-card')
  if (!perms) return

  if (perms.error) {
    errBox.classList.remove('hidden')
    $('perm-error-title').textContent = `无法检查系统权限：${perms.error}`
  } else {
    errBox.classList.add('hidden')
  }

  const ns = perms.nativeStatus
  const app = ns?.launchApplication
  const badgeHtml = app
    ? `<span class="applicationBadge">${app.icon ? `<img src="${app.icon}" width="18" height="18" alt=""/>` : ''}<span>${escapeHtml(app.name)}</span></span>`
    : '<span class="applicationBadge"><span>Skydive.app</span></span>'

  const rows = [
    {
      key: 'accessibility',
      title: '辅助功能',
      desc: `允许 ${badgeHtml} 读取界面内容，并执行点击和键盘输入。`,
      granted: ns ? Boolean(ns.accessibility) : null,
    },
    {
      key: 'screenRecording',
      title: '屏幕录制',
      desc: `允许 ${badgeHtml} 截取所选应用窗口的画面。`,
      granted: ns ? Boolean(ns.screenRecording) : null,
    },
  ]

  permCard.innerHTML = ''
  for (const r of rows) {
    const row = document.createElement('div')
    row.className = 'permission'
    const btnClass = r.granted === false ? 'btn btn-primary btn-sm permissionAction' : `btn btn-outline btn-sm permissionAction${r.granted ? ' granted' : ''}`
    const btnText = r.granted === false ? '申请权限' : r.granted === true ? '✓ 已允许 ⚙' : '未确认 ⚙'
    row.innerHTML = `
      <div>
        <strong>${r.title}</strong>
        <p>${r.desc}</p>
      </div>
      <button class="${btnClass}">${btnText}</button>
    `
    row.querySelector('button').addEventListener('click', async () => {
      try {
        if (r.granted === false) {
          await api('POST', '/api/permissions/request', { permission: r.key })
          showToast('请按系统设置底部的引导完成授权')
        } else {
          await api('POST', '/api/permissions/open-settings', { permission: r.key })
          showToast('已打开系统设置')
        }
      } catch (err) {
        showToast(`操作失败：${err.message}`)
      }
    })
    permCard.appendChild(row)
  }

  // Saved app permissions (exact DSH allowedApps / blockedApps + 再次询问)
  const savedCard = $('saved-apps-card')
  const saved = perms.savedApps || []
  const allowed = saved.filter((a) => a.decision === 'allow')
  const blocked = saved.filter((a) => a.decision === 'deny')
  if (allowed.length === 0 && blocked.length === 0) {
    savedCard.innerHTML = '<p class="emptyState">暂无已保存的应用权限。</p>'
  } else {
    savedCard.innerHTML = ''
    const renderGroup = (title, items) => {
      if (items.length === 0) return
      const sec = document.createElement('section')
      sec.className = 'group'
      sec.innerHTML = `<h4>${title}</h4><ul class="apps"></ul>`
      const ul = sec.querySelector('ul')
      for (const a of items) {
        const li = document.createElement('li')
        li.innerHTML = `
          <div class="application" title="${escapeHtml(a.identity || '')}">
            ${a.icon ? `<img src="${a.icon}" alt=""/>` : `<span class="active-app-fallback" style="width:30px;height:30px;font-size:13px">${escapeHtml((a.name || '?')[0])}</span>`}
            <strong>${escapeHtml(a.name)}</strong>
          </div>
          <button class="btn btn-outline btn-sm">再次询问</button>
        `
        li.querySelector('button').addEventListener('click', async () => {
          const updated = await api('POST', '/api/permissions/apps/revoke', { identity: a.identity })
          state.permissions = updated
          showToast('已移除已保存的权限，后续请求将再次询问')
          renderSettings()
        })
        ul.appendChild(li)
      }
      savedCard.appendChild(sec)
    }
    renderGroup('始终允许', allowed)
    renderGroup('始终拒绝', blocked)
  }
}

function openLightbox(src, caption) {
  $('lightbox-img').src = src
  $('lightbox-caption').textContent = caption || ''
  $('lightbox').classList.remove('hidden')
}

async function updateSettings(patch) {
  const res = await api('PATCH', '/api/settings', patch)
  state.settings = res.settings
  if (Array.isArray(res.models)) state.models = res.models
  renderAll()
}

async function refreshPermissions() {
  try {
    state.permissions = await api('GET', '/api/permissions')
    renderSidebar()
    renderTopbar()
    renderSettings()
    renderComposerSlot()
  } catch {}
}

async function selectSession(id) {
  const res = await api('GET', `/api/sessions/${id}`)
  state.activeSession = res.session
  setView('chat')
  renderAll()
  renderMessages({ autoScroll: true })
}

async function createNewSession() {
  const res = await api('POST', '/api/sessions', { title: '新会话' })
  state.activeSession = res.session
  if (!state.sessions.some((s) => s.id === res.session.id)) {
    state.sessions.unshift(res.session)
  }
  setView('chat')
  renderAll()
  $('composer-input').focus()
}

async function sendMessage() {
  const input = $('composer-input')
  const text = input.value.trim()
  if (!text || !state.activeSession || state.activeSession.running) return
  input.value = ''
  autoResizeInput()
  try {
    await api('POST', `/api/sessions/${state.activeSession.id}/message`, { text })
  } catch (err) {
    showToast(err.message)
  }
}

async function stopSession() {
  if (!state.activeSession) return
  try {
    await api('POST', `/api/sessions/${state.activeSession.id}/stop`)
    showToast('已停止自动操作')
  } catch (err) {
    showToast(err.message)
  }
}

async function capturePreview(identity) {
  if (!state.activeSession) return
  try {
    const res = await api('POST', '/api/preview/capture', { sessionId: state.activeSession.id, identity })
    state.activeSession.latestPreview = res.preview
    renderPreview()
  } catch (err) {
    showToast(`刷新预览失败：${err.message}`)
  }
}

function autoResizeInput() {
  const el = $('composer-input')
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`
}

function connectSse() {
  const es = new EventSource('/api/events')

  es.addEventListener('session:created', (e) => {
    const s = JSON.parse(e.data)
    if (!state.sessions.some((x) => x.id === s.id)) {
      state.sessions.unshift(s)
      renderSidebar()
    }
  })

  es.addEventListener('session:deleted', (e) => {
    const { sessionId } = JSON.parse(e.data)
    state.sessions = state.sessions.filter((x) => x.id !== sessionId)
    renderSidebar()
  })

  es.addEventListener('session:state', (e) => {
    const { sessionId, running } = JSON.parse(e.data)
    const sum = state.sessions.find((s) => s.id === sessionId)
    if (sum) sum.running = running
    if (state.activeSession?.id === sessionId) {
      state.activeSession.running = running
      renderComposerState()
    }
    renderSidebar()
  })

  es.addEventListener('message:add', (e) => {
    const { sessionId, message, title } = JSON.parse(e.data)
    if (title) {
      const sum = state.sessions.find((s) => s.id === sessionId)
      if (sum) sum.title = title
      if (state.activeSession?.id === sessionId) state.activeSession.title = title
    }
    if (state.activeSession?.id === sessionId) {
      if (!state.activeSession.messages.some((m) => m.id === message.id)) {
        state.activeSession.messages.push(message)
      }
      renderTopbar()
      renderSidebar()
      renderMessages({ autoScroll: true })
    }
  })

  es.addEventListener('message:delta', (e) => {
    const { sessionId, messageId, field, delta } = JSON.parse(e.data)
    if (state.activeSession?.id !== sessionId) return
    const msg = state.activeSession.messages.find((m) => m.id === messageId)
    if (!msg) return
    msg[field] = (msg[field] || '') + delta
    renderMessages({ autoScroll: true })
  })

  es.addEventListener('message:done', (e) => {
    const { sessionId, messageId } = JSON.parse(e.data)
    if (state.activeSession?.id !== sessionId) return
    const msg = state.activeSession.messages.find((m) => m.id === messageId)
    if (msg) msg.streaming = false
    renderMessages({ autoScroll: true })
  })

  es.addEventListener('tool:start', (e) => {
    const { sessionId, messageId, toolCall } = JSON.parse(e.data)
    if (state.activeSession?.id !== sessionId) return
    const msg = state.activeSession.messages.find((m) => m.id === messageId)
    if (!msg) return
    msg.toolCalls = msg.toolCalls || []
    msg.toolCalls.push(toolCall)
    renderMessages({ autoScroll: true })
  })

  es.addEventListener('tool:end', (e) => {
    const { sessionId, messageId, toolCallId, status, output, images, error, finishedAt } = JSON.parse(e.data)
    if (state.activeSession?.id !== sessionId) return
    const msg = state.activeSession.messages.find((m) => m.id === messageId)
    const tc = msg?.toolCalls?.find((t) => t.id === toolCallId)
    if (!tc) return
    Object.assign(tc, { status, output, images, error, finishedAt })
    renderMessages({ autoScroll: true })
  })

  es.addEventListener('action:start', (e) => {
    const { sessionId, toolCallId, action } = JSON.parse(e.data)
    if (state.activeSession?.id !== sessionId) return
    for (let i = state.activeSession.messages.length - 1; i >= 0; i--) {
      const tc = state.activeSession.messages[i].toolCalls?.find((t) => t.id === toolCallId)
      if (tc) {
        tc.actions = tc.actions || []
        tc.actions.push(action)
        renderMessages({ autoScroll: true })
        break
      }
    }
  })

  es.addEventListener('action:end', (e) => {
    const { sessionId, toolCallId, action } = JSON.parse(e.data)
    if (state.activeSession?.id !== sessionId) return
    for (let i = state.activeSession.messages.length - 1; i >= 0; i--) {
      const tc = state.activeSession.messages[i].toolCalls?.find((t) => t.id === toolCallId)
      if (tc) {
        const idx = (tc.actions || []).findIndex((a) => a.id === action.id)
        if (idx >= 0) tc.actions[idx] = { ...tc.actions[idx], ...action }
        renderMessages({ autoScroll: true })
        break
      }
    }
  })

  es.addEventListener('apps:update', (e) => {
    const { sessionId, activeApps } = JSON.parse(e.data)
    if (state.activeSession?.id === sessionId) {
      state.activeSession.activeApps = activeApps
      renderSidebar()
    }
  })

  es.addEventListener('preview:update', (e) => {
    const { sessionId, preview } = JSON.parse(e.data)
    if (state.activeSession?.id === sessionId) {
      state.activeSession.latestPreview = preview
      if (state.settings?.showPreview !== false) state.previewOpen = true
      renderPreview()
    }
  })

  es.addEventListener('approval:request', (e) => {
    const req = JSON.parse(e.data)
    if (state.activeSession?.id === req.sessionId) {
      state.activeSession.pendingApprovals = state.activeSession.pendingApprovals || []
      state.activeSession.pendingApprovals.push(req)
      renderComposerSlot()
    }
  })

  es.addEventListener('approval:resolved', (e) => {
    const { id, sessionId } = JSON.parse(e.data)
    if (state.activeSession?.id === sessionId) {
      state.activeSession.pendingApprovals = (state.activeSession.pendingApprovals || []).filter((a) => a.id !== id)
      renderComposerSlot()
    }
  })

  es.addEventListener('permissions:changed', () => {
    void refreshPermissions()
  })

  es.addEventListener('settings:updated', (e) => {
    const payload = JSON.parse(e.data)
    if (payload.settings) {
      state.settings = payload.settings
      if (Array.isArray(payload.models)) state.models = payload.models
    } else {
      state.settings = payload
    }
    renderAll()
  })
}

function bindEvents() {
  $('btn-new-session').addEventListener('click', () => void createNewSession())
  $('btn-nav-settings').addEventListener('click', () => setView(state.view === 'settings' ? 'chat' : 'settings'))
  $('btn-open-settings-top').addEventListener('click', () => setView('settings'))
  $('perm-warning-pill').addEventListener('click', () => setView('settings'))
  $('btn-back-chat').addEventListener('click', () => setView('chat'))
  $('btn-refresh-perms').addEventListener('click', () => void refreshPermissions())
  $('btn-perm-retry').addEventListener('click', () => void refreshPermissions())

  $('btn-toggle-preview').addEventListener('click', () => {
    state.previewOpen = !state.previewOpen
    renderPreview()
  })
  $('btn-close-preview').addEventListener('click', () => {
    state.previewOpen = false
    renderPreview()
  })
  $('btn-refresh-preview').addEventListener('click', () => void capturePreview())

  const input = $('composer-input')
  input.addEventListener('input', autoResizeInput)
  input.addEventListener('keydown', (e) => {
    // Guard Chinese Pinyin IME composition strictly!
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      void sendMessage()
    }
  })
  $('btn-send').addEventListener('click', () => void sendMessage())
  $('btn-stop').addEventListener('click', () => void stopSession())

  // Preference switches
  $('toggle-enabled').addEventListener('change', (e) => void updateSettings({ enabled: e.target.checked }))
  $('toggle-preview').addEventListener('change', (e) => void updateSettings({ showPreview: e.target.checked }))
  $('toggle-animations').addEventListener('change', (e) => void updateSettings({ showAnimations: e.target.checked }))
  $('toggle-system-input').addEventListener('change', (e) => void updateSettings({ allowSystemInput: e.target.checked }))
  $('toggle-auto-approve').addEventListener('change', (e) => void updateSettings({ autoApproveApps: e.target.checked }))

  $('btn-refresh-models').addEventListener('click', async () => {
    try {
      const res = await api('GET', '/api/models?refresh=1')
      state.models = res.models || []
      renderAll()
      showToast(`已刷新 ${state.models.length} 个可用模型`)
    } catch (err) {
      showToast(`拉取模型列表失败：${err.message}`)
    }
  })

  $('btn-save-api').addEventListener('click', async () => {
    const patch = {
      base_url: $('cfg-base-url').value.trim() || 'https://api.deepseek.com/v1',
      model: $('cfg-model').value.trim() || 'deepseek-flash',
    }
    const key = $('cfg-api-key').value.trim()
    if (key) patch.api_key = key
    try {
      await updateSettings(patch)
      $('cfg-api-key').value = ''
      showToast('配置已保存到 ~/.config/skydive/config.json')
    } catch (err) {
      showToast(`保存失败：${err.message}`)
    }
  })

  // Modals & Lightbox
  $('btn-close-risk').addEventListener('click', () => $('risk-modal').classList.add('hidden'))
  $('btn-ok-risk').addEventListener('click', () => $('risk-modal').classList.add('hidden'))
  $('risk-modal').addEventListener('click', (e) => {
    if (e.target === $('risk-modal')) $('risk-modal').classList.add('hidden')
  })
  $('lightbox').addEventListener('click', () => $('lightbox').classList.add('hidden'))

  // Refresh macOS TCC permission status whenever user switches back from System Settings
  window.addEventListener('focus', () => {
    if (state.view === 'settings' || !(state.permissions?.nativeStatus?.accessibility && state.permissions?.nativeStatus?.screenRecording)) {
      void refreshPermissions()
    }
  })
}

async function init() {
  bindEvents()
  connectSse()
  const boot = await api('GET', '/api/bootstrap')
  state.settings = boot.settings
  state.models = boot.models || []
  state.permissions = boot.permissions
  state.sessions = boot.sessions || []
  state.activeSession = boot.activeSession
  renderAll()
  $('composer-input').focus()
}

void init()
