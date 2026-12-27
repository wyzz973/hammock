/**
 * 设置命令的逻辑（docs/dev/product-contract.md 第 4 节）：收一个请求，给一个回答。标准输入输出在 app/host/settings.mjs。
 *
 * 密钥只进不出：结果里只有“有没有”、末 4 位和从哪儿来。报错和日志里可能有上游的原话，送出去之前把见过的密钥都抹掉。
 */
import { existsSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { SETTABLE, choiceOf } from './choices.mjs'
import { cleanKey, credentialsBroken, removeCredential, saveCredential } from './credentials.mjs'
import { bringOldSettings, clearLeftovers } from './old-settings.mjs'
import { configPath, credentialsPath, modelsPath } from './paths.mjs'
import { ON_DEVICE, look } from './status.mjs'
import { SettingsError, cleanPasted, editJson, mustRead, readJson, readStored, together, writeJson } from './store.mjs'
import { FIELD, KINDS, newId, readUserModels, removeConnection, removeModel, saveConnection, saveModel, inTheOpen, serviceUrl } from './user-models.mjs'

/** 约定里的代号。 */
const CODES = new Set([
  'no_key', 'bad_key', 'no_money', 'region', 'no_access', 'no_model', 'too_long', 'no_vision', 'no_words', 'no_task', 'offline', 'certificate', 'slow', 'busy', 'down', 'refused',
  'settings_broken', 'not_saved', 'in_use', 'cancelled', 'bad_request',
])
const SPOKEN = { ear: '语音识别', live: '实时语音' }
/** message 界面照着显示：句号前面是发生了什么，后面是下一步；没写下一步的，界面接“修改后重试”。 */
const bad = (message) => new SettingsError('bad_request', message)
const text = (v) => (typeof v === 'string' && v.trim()) || null
/** 今天是哪天，照这台电脑的时区，写成 2026-01-02 这样。 */
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-') }

/**
 * 试一家听写、一家实时对话（host/voice/ 里的）。真的送一句话过去：听写的听出了字，对话的把事交了出来，才算过；交出来的事不去做。
 * @callback CheckVoice
 * @param {Object} o
 * @param {string} o.vendor     目录里给人看的编号，不是档案里的 provider（百炼是 qwen）：host/models/providers.mjs 的 vendorIdOf(profile.provider) 对得上
 * @param {string} o.baseUrl    这一家听写、对话的地址，业务空间已经拼好
 * @param {string|null} o.key   自己填地址的可以没有
 * @param {string} o.model
 * @param {string} o.locale     用户说哪种话
 * @param {AbortSignal} o.signal   叫停时抛 signal.reason
 * @param {(e:{step:'connect'|'key'|'words'|'task', ok:boolean})=>void} o.onStep   task 只有对话有
 * @returns {Promise<{ok:boolean, code:string|null, ms:number|null, text:string|null, taskMs?:number|null, tried?:string[], capabilities?:Object, tuning?:Object, limits?:Object, probed?:Object}>}
 *   text 是它听成了什么；taskMs 只有对话有，多久把事交出来；tried 是真的试通了哪几个型号，听写有两条路的是两个，没写就是要试的那一个。
 *   后四样是试出来要记住的，存模型时原样写进 models.json 那一条。
 *   说得清哪儿不行的 ok 是 false、code 是约定的代号；说不清的抛 code 是 bad_request 的错，message 是那边的原话
 */

/**
 * @param {Object} deps
 * @param {Object} deps.models   host/models/ 和 host/voice/ 给的（见 status.mjs），另加 listRemoteModels、checkConnection
 * @param {CheckVoice} [deps.checkEar]    没给的，试听写回 bad_request
 * @param {CheckVoice} [deps.checkLive]
 * @param {CheckVoice} [deps.checkOwnEar]   试这台 Mac 自带的听写。只带 locale、signal、onStep，过程只有 words；code 另有两样：ear_missing 没装、ear_unsupported 用不了
 * @param {(settings:Object, env:Object)=>void} [deps.net]   联网之前照设置选好走哪条路（host/core/net.mjs）
 * @param {(paths:string[])=>Promise<void>} deps.trash   移到废纸篓；有一个没移成就抛错
 * @param {(text:string)=>void} [deps.log]   没料到的错误，记日志用
 */
export function createService({ models, checkEar, checkLive, checkOwnEar, net = () => {}, trash, env = process.env, log = () => {} }) {
  const running = new Map() // 请求编号 → AbortController
  const seen = new Set() // 见过的密钥
  const probes = new Map() // 哪个地址的哪个模型 → 最近一次测出来的，存模型时一起存
  const passed = new Map() // 哪个地址 → 试通过的听写和对话、哪天试的；试的时候连接多半还没存，存的时候一起记上

  const hide = (message) => [...seen].sort((a, b) => b.length - a.length).reduce((s, key) => s.replaceAll(key, '***'), String(message))
  const remember = (...keys) => { for (const key of keys) if (key?.length >= 8) seen.add(key) }

  /** 现在是什么样，顺便记下都有哪些密钥。给了 would 的，是那样改了以后会是什么样，见 look。 */
  async function now(would) {
    const state = await look(models, env, would)
    remember(...state.secrets)
    return state
  }

  /** 只算不写：plan 看着现在的，说要改成什么样，回改了以后的 status。一个文件都不碰，密钥只在内存里。 */
  const preview = async (plan) => ({ status: (await now(plan(await now({})))).status })

  /** 主机用得着的都在这儿：前后一比，就知道要不要重启它。 */
  function inUse({ status: { roles, voice, settings }, judge, all, mine }) {
    const at = (id) => { const { key, baseUrl } = all.find((c) => c.id === id) ?? {}; return [id, mine.models.find((m) => m.id === id), key, baseUrl] }
    return [
      ...[...Object.values(roles), voice, { using: judge }].map(({ using }) => at(using)), voice.mode, voice.locale,
      ...Object.keys(settings).filter((key) => !SETTABLE[key].launcher).map((key) => settings[key].using),
    ]
  }

  /** 改一下，回 answer 给的和“主机要不要重启”。 */
  async function changing(change, answer) {
    const before = await now()
    const got = await change(before)
    const after = await now()
    return { ...answer(after, got), restart: !isDeepStrictEqual(inUse(before), inUse(after)) }
  }

  const connectionIn = (status, id) => status.connections.find((c) => c.id === id)

  async function set({ patch, dry }) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw bad('patch 要是一个对象')
    /** 看一遍写得对不对，回怎么改 config.json 的原样。 */
    const plan = ({ all }) => {
      const [screens, voices] = [all.filter((c) => c.kind === 'model'), all.filter((c) => c.kind !== 'model')]
      const known = { screenProfile: screens, screenCarefulProfile: screens, screenStandbyProfile: screens, voiceProfile: voices }
      const next = Object.entries(patch).map(([key, raw]) => {
        if (!Object.hasOwn(SETTABLE, key)) throw bad('patch 里有不能在这里改的键')
        const rule = SETTABLE[key]
        if (choiceOf(key, {}, env).from === 'env') throw bad(`${key} 由环境变量 ${rule.env} 指定。请修改该环境变量`)
        const value = raw === null ? null : rule.read(raw)
        const fits = !known[key] || known[key].some((c) => c.id === value) || (value === 'off' && key !== 'screenProfile')
        // 不进画面的应用，有一个写错了也不能悄悄少掉它
        if (raw !== null && (value === null || !fits || (Array.isArray(raw) && value.length !== raw.length))) throw bad(`${key} 的值无效`)
        return [key, value]
      })
      return (stored) => {
        const out = { ...stored }
        for (const [key, value] of next) if (value === null) delete out[key]; else out[key] = value
        return out
      }
    }
    const file = configPath(env)
    if (dry) return preview((state) => { const change = plan(state); mustRead([file]); return { stored: change(readJson(file).data) } })
    return changing((state) => { editJson(file, plan(state)) }, ({ status }) => status)
  }

  /** 厂商要的额外几格：只收目录里写着的，空着的是不要了，没提到的照旧。 */
  function fill(vendor, old = {}, given = {}) {
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw bad('fields 要是一个对象')
    const next = { ...old }
    for (const [id, raw] of Object.entries(given)) {
      const field = vendor.fields?.find((f) => f.id === id), value = cleanPasted(raw)
      if (!field) throw bad('此服务商没有这个字段')
      if (value && !FIELD.test(value)) throw bad(`${field.name} 只能包含字母、数字和连字符`)
      if (value) next[id] = value
      else delete next[id]
    }
    return next
  }

  /** 填的是哪家、哪个地址。自己填地址的才有 baseUrl：内置厂商的地址用目录里的，不许在这里改写。 */
  function place({ status, mine }, { vendor: id, baseUrl, fields }) {
    const vendor = status.vendors.find((v) => v.id === id)
    if (!vendor) throw bad('没有此服务商')
    const at = { vendor: id, fields: fill(vendor, mine.connections[id]?.fields, fields) }
    if (id !== 'compatible') {
      if (text(baseUrl)) throw bad('此服务商的地址不能更改。请添加自定义服务商')
      return at
    }
    const typed = serviceUrl(baseUrl)
    if (!typed) {
      const url = URL.parse(cleanPasted(baseUrl)), web = /^https?:$/.test(url?.protocol)
      throw bad(!web ? '地址应以 http:// 或 https:// 开头' : inTheOpen(url) ? '公网地址应以 https:// 开头' : '地址不能包含用户名、密码和参数')
    }
    return { ...at, baseUrl: typed }
  }

  /** 已经存着的那个连接；自己填地址的，能换名字和地址。 */
  function saved(state, { connection: id, baseUrl, fields }) {
    const old = connectionIn(state.status, id) ?? state.status.vendors.filter((v) => v.id === id && id !== 'compatible').map((v) => ({ id, vendor: id }))[0]
    if (!old) throw bad('找不到此服务商')
    return { old, ...place(state, { vendor: old.vendor, baseUrl: old.vendor === 'compatible' ? text(baseUrl) ?? old.baseUrl : baseUrl, fields }) }
  }
  const pointedAt = (state, request) => (request.connection === undefined ? place(state, request) : saved(state, request))

  const addressOf = ({ vendor, baseUrl }) => (vendor === 'compatible' ? baseUrl : vendor)
  /** 这个地址上试通过的：连接上记着的（换了地址的不算），加上刚试的。没有是空的。 */
  function passedAt(at, id) {
    const old = readUserModels(env).connections[id]
    const days = [old && addressOf(old) === addressOf(at) ? old.probed : null, passed.get(addressOf(at))].flatMap((d) => Object.entries(d ?? {}))
    return days.reduce((sum, [kind, tried]) => ({ ...sum, [kind]: { ...sum[kind], ...tried } }), {})
  }

  /** 这个连接会存成什么样：真的存、只算不写，用的是同一份（look 的 would.connection）。 */
  function connectionFrom(state, request, key) {
    const at = pointedAt(state, request), { old = null, vendor, baseUrl, fields } = at
    mustRead([modelsPath(env), credentialsPath(env)])
    const id = vendor !== 'compatible' ? vendor : old?.id ?? newId('c_', Object.keys(state.mine.connections))
    const { fields: had = {}, probed: tried = {} } = state.mine.connections[id] ?? {}, probed = passedAt(at, id)
    const entry = {
      vendor, ...(baseUrl ? { name: text(request.name) ?? old?.name ?? new URL(baseUrl).host, baseUrl } : {}),
      ...(isDeepStrictEqual(fields, had) ? {} : { fields }), ...(isDeepStrictEqual(probed, tried) ? {} : { probed }),
    }
    return { id, entry, key, moved: Boolean(old) && old.baseUrl !== baseUrl }
  }

  function saveConnectionOp({ dry, ...request }) {
    const typed = cleanKey(request.key)
    remember(typed)
    if (dry) return preview((state) => ({ connection: connectionFrom(state, request, typed) }))
    return changing((state) => {
      const { id, entry, key, moved } = connectionFrom(state, request, typed)
      return together([modelsPath(env), credentialsPath(env)], () => {
        saveConnection(id, entry, env)
        if (key) saveCredential(id, key, { baseUrl: entry.baseUrl, env })
        else if (moved) removeCredential(id, env) // 换了地址又没给新密钥：旧的不能跟过去
        return id
      })
    }, ({ status }, id) => ({ connection: connectionIn(status, id) }))
  }

  /** 拿掉这些模型以后，还指着它们的角色。自动选上的细看、顶班不算：没有了它自己会换。 */
  function pointing({ status: { roles: { hands, careful, standby }, voice } }, ids) {
    const held = { hands: hands.using, careful: careful.value, standby: standby.value, voice: voice.value }
    return Object.keys(held).filter((role) => ids.includes(held[role]))
  }
  const refuseInUse = (roles) => { if (roles.length) throw new SettingsError('in_use', `正在使用（${roles.join('、')}），请先选择其他模型`) }

  function removeConnectionOp({ connection: id }) {
    return changing(async (state) => {
      const old = connectionIn(state.status, id)
      if (!old) throw bad('找不到此服务商')
      refuseInUse(pointing(state, state.all.filter((c) => c.connection === id).map((c) => c.id)))
      if (['secrets.env', 'env'].includes(old.from)) throw bad(old.from === 'env' ? '密钥来自环境变量。请在环境变量中删除' : '密钥来自 secrets.env。请在该文件中删除')
      const files = [modelsPath(env), credentialsPath(env)]
      mustRead(files)
      await together([...files, configPath(env)], async () => {
        removeCredential(id, env)
        removeConnection(id, env)
        // DeepSeek 的密钥也可能写在 config.json 里：再找一遍，还在那儿的一起拿掉，不然删完它又冒出来
        const left = await models.resolveProvider(id, { env }).catch(() => null)
        if (left?.keySource.startsWith('config.json')) editJson(configPath(env), ({ api_key: gone, ...rest }) => rest)
      })
      passed.delete(addressOf(old))
    }, () => ({}))
  }

  /**
   * 要去问的是哪儿、用哪把密钥：存着的，或者正在填、还没存的。和真的用起来是同一个函数找的，试得通就用得通。
   * 换了地址，旧密钥不跟过去。
   */
  async function target(state, request, kind = 'model') {
    const typed = cleanKey(request.key)
    remember(typed)
    const { old = null, vendor, baseUrl, fields } = pointedAt(state, request)
    const kept = state.keyAt(old?.id ?? vendor).key
    if (vendor === 'compatible') return { vendor, baseUrl, key: typed ?? (old?.baseUrl === baseUrl ? kept : null) }
    try {
      const found = await models.resolveProvider(vendor, { env, kind, given: { key: typed, fields } })
      return { vendor, baseUrl: found.baseUrl, key: found.apiKey }
    } catch (err) {
      if (err.reason === 'no_key' || (!typed && !kept)) throw new SettingsError('no_key', '未填写 API 密钥')
      if (err.reason !== 'no_base') throw err
      throw bad(`缺少${state.status.vendors.find((v) => v.id === vendor).fields.filter((f) => f.kinds.includes(kind)).map((f) => f.name).join('、')}`)
    }
  }
  /** 设置里刚打开的“走系统代理”，这里当场就照着走：试一下和真的连，是同一条路。 */
  const online = () => net(readStored(configPath(env)).stored, env)

  async function listModels(request, { signal }) {
    const at = await target(await now(), request)
    online()
    const rows = await models.listRemoteModels({ ...at, signal })
    return rows.filter(({ id }) => text(id)).map(({ id, vision }) => ({ id: hide(id), vision: vision ?? null }))
  }

  const probeId = (at, kind, model) => JSON.stringify([addressOf(at), kind, model])
  const whichModel = ({ kind, model }) => {
    if (!KINDS.includes(kind)) throw bad(`kind 只能是 ${KINDS.join('、')}`)
    if (!text(model)) throw bad('未选择模型')
    return { kind, model: text(model) }
  }
  const mustOffer = ({ status }, vendor, kind) => { if (!status.vendors.find((v) => v.id === vendor).kinds.includes(kind)) throw bad('此服务商不提供这类模型') }

  async function check(request, { signal, say }) {
    const onStep = ({ step, ok }) => say({ progress: { step, ok } })
    if ((request.connection ?? request.vendor) === ON_DEVICE) return checkOwn(request, { signal, onStep })
    const { kind, model } = whichModel(request)
    const state = await now()
    const at = await target(state, request, kind)
    mustOffer(state, at.vendor, kind)
    const run = { model: models.checkConnection, ear: checkEar, live: checkLive }[kind]
    if (!run) throw bad(`当前版本无法测试${SPOKEN[kind]}。请更新应用`)
    online()
    const found = await run({ ...at, model, signal, onStep, ...(kind === 'model' ? {} : { locale: state.status.voice.locale }) })
    if (found.ok) probes.set(probeId(at, kind, model), found)
    const { ok, code = null, ms = null, vision = null, coordSpace = null, precise = null, text: heard = null, taskMs = null } = found
    if (kind === 'model') return { ok, code, ms, vision, coordSpace, precise }
    if (ok) await passedToday(state.status, request, at, kind, found.tried ?? [model])
    return { ok, code, ms, text: heard && hide(heard), ...(kind === 'live' ? { taskMs } : {}) }
  }

  /** 这台 Mac 自带的听写：没有密钥，不连网，也没有哪个型号可挑。 */
  async function checkOwn({ kind }, { signal, onStep }) {
    if (kind !== 'ear') throw bad('本机仅支持语音识别')
    if (!checkOwnEar) throw bad('当前版本无法测试本机识别。请更新应用')
    const { ok, code = null, ms = null, text: heard = null } = await checkOwnEar({ locale: (await now()).status.voice.locale, signal, onStep })
    return { ok, code, ms, text: heard && hide(heard) }
  }

  /** 听写、对话试通过了，记下日子。试的就是存着的那个地址、那把密钥，当场写进去；正在填、还没存的，存的时候一起写。 */
  async function passedToday(status, { connection, vendor }, at, kind, tried) {
    const days = passed.get(addressOf(at)), kept = connectionIn(status, connection ?? vendor)
    passed.set(addressOf(at), { ...days, [kind]: { ...days?.[kind], ...Object.fromEntries(tried.map((model) => [model, today()])) } })
    const used = kept && await models.resolveProvider(kept.id, { env, kind }).catch(() => null)
    if (!used || used.baseUrl !== at.baseUrl || used.apiKey !== at.key) return
    try { saveConnection(kept.id, { vendor: at.vendor, probed: passedAt(at, kept.id) }, env) } catch (err) { log(`试通过的日子没记下来：${err.message}`) }
  }

  function saveModelOp(request) {
    const { kind, model } = whichModel(request)
    return changing((state) => {
      const { mine } = state, at = saved(state, { connection: request.connection })
      mustOffer(state, at.vendor, kind)
      const old = mine.models.find((m) => m.kind === kind && m.connection === request.connection && m.model === model)
      const id = old?.id ?? newId('m_', mine.models.map((m) => m.id))
      const { capabilities, tuning, limits, probed } = probes.get(probeId(at, kind, model)) ?? {}
      const measured = Object.fromEntries(Object.entries({ capabilities, tuning, limits, probed }).filter(([, v]) => v))
      return together([modelsPath(env)], async () => {
        saveModel({ id, kind, connection: request.connection, model, label: text(request.label) ?? old?.label ?? model, ...measured }, env)
        // 补不成档案的，主机载不进去：那一家只有实时的听写，又没有现成的这个型号
        if (kind !== 'model' && !(await models.listUserVoiceProfiles({ env })).some((p) => p.id === id)) throw bad(`此服务商的${SPOKEN[kind]}不支持该模型`)
        return id
      })
    }, ({ status }, id) => ({ model: Object.values(status.choices).flat().find((c) => c.id === id) }))
  }

  function removeModelOp({ model: id }) {
    return changing((state) => {
      if (!state.mine.models.some((m) => m.id === id)) throw bad('找不到此模型')
      refuseInUse(pointing(state, [id]))
      removeModel(id, env)
    }, () => ({}))
  }

  /** 还原。原来的几份移到废纸篓；secrets.env 是用户自己写的，不动。 */
  async function reset({ what }) {
    if (!Array.isArray(what) || !what.length || what.some((w) => !['settings', 'keys'].includes(w))) throw bad('what 只能有 settings 和 keys，至少一样')
    const [settings, keys] = [what.includes('settings'), what.includes('keys')]
    // DeepSeek 的密钥也可能写在 config.json 里：只还原设置时要留下它（连着它的地址），只清密钥时要拿掉它
    const { data: { api_key: key, base_url: keyAddress, ...rest }, broken } = readJson(configPath(env))
    if (!settings && broken) throw new SettingsError('settings_broken', 'config.json 已损坏，其中可能含有密钥，请同时还原设置', configPath(env))

    const files = [...(settings ? [configPath(env), modelsPath(env)] : []), ...(keys ? [credentialsPath(env)] : [])].flatMap((f) => [f, `${f}.bak`]).filter((f) => existsSync(f))
    // 移到一半失败的，已经移走的照原样放回来：不然要留的密钥没了，选过的“只在本机听”也变回缺省
    await together([configPath(env), modelsPath(env), credentialsPath(env)], async () => {
      if (files.length) await trash(files).catch((err) => { throw new SettingsError('not_saved', `无法移到废纸篓（${err?.code ?? err?.name}），未做任何更改`) })
      if (settings && !keys) {
        if (key) writeJson(configPath(env), { api_key: key, ...(keyAddress ? { base_url: keyAddress } : {}) })
        // 自己填地址的服务没有了，它们的密钥留着也没处用
        if (!credentialsBroken(env)) editJson(credentialsPath(env), (d) => (d.keys ? { ...d, keys: Object.fromEntries(Object.entries(d.keys).filter(([id]) => !id.startsWith('c_'))) } : d))
      }
      if (keys && !settings && existsSync(configPath(env))) writeJson(configPath(env), { ...rest, ...(keyAddress ? { base_url: keyAddress } : {}) }) // 备份里的也一起换掉
    })
    return { ...(await now()).status, restart: true }
  }

  async function statusOp() {
    clearLeftovers(env, log)
    return (await now()).status
  }

  /** 把改名以前的设置带过来。有几份没带成的，left 里是哪几份、为什么。 */
  async function importOp() {
    clearLeftovers(env, log)
    const left = bringOldSettings(env, log)
    return { ...(await now()).status, ...(left.length ? { left } : {}) }
  }

  const ops = {
    status: statusOp,
    set,
    'connection.save': saveConnectionOp,
    'connection.remove': removeConnectionOp,
    'connection.models': listModels,
    'connection.check': check,
    'model.save': saveModelOp,
    'model.remove': removeModelOp,
    reset,
    import: importOp,
  }
  /** 要联网、会等很久的，才能取消；别的一下就做完，取消了反而说不清做没做。 */
  const slow = ['connection.models', 'connection.check']

  let turn = Promise.resolve()
  /** 先来的先做：连着点两下，后一个回答里要有前一个改的。联网的轮到了就放行，不挡后面的。 */
  function inTurn(op, run) {
    const mine = turn.then(run)
    if (!slow.includes(op)) turn = mine.catch(() => {})
    return mine
  }

  /**
   * 处理一个请求。回答和过程都从 send 出去，从不抛错。
   * @param {any} request
   * @param {(message:Object)=>void} send
   */
  async function handle(request, send) {
    const readable = request && typeof request === 'object' && !Array.isArray(request)
    const { id = null, op, ...rest } = readable ? request : {}
    if (op === 'cancel') {
      running.get(rest.target)?.abort()
      if (id !== null) send({ id, ok: true, result: {} }) // 启动器取消时不带编号，也不等回答
      return
    }
    const controller = new AbortController(), { signal } = controller
    if (slow.includes(op)) running.set(id, controller)
    try {
      if (!readable) throw bad('这一行不是一个 JSON 对象')
      if (typeof op !== 'string' || !Object.hasOwn(ops, op)) throw bad('没有这个 op')
      const result = await inTurn(op, () => {
        signal.throwIfAborted()
        return ops[op](rest, { signal, say: (part) => { if (!signal.aborted) send({ id, ...part }) } })
      })
      send({ id, ok: true, result })
    } catch (err) {
      const known = CODES.has(err?.code)
      if (!known && !signal.aborted) log(hide(`${op} 没做成：${err?.stack ?? err}`))
      const [code, message] = signal.aborted ? ['cancelled', '已取消'] : known ? [err.code, hide(err.message)] : ['bad_request', '操作未完成。请重试']
      send({ id, ok: false, error: { code, message, ...(code === 'settings_broken' ? { path: err.path } : {}) } })
    } finally {
      if (running.get(id) === controller) running.delete(id)
    }
  }

  /** 不再收了：联网的停下。 */
  const close = () => { for (const controller of running.values()) controller.abort() }

  return { handle, close }
}
