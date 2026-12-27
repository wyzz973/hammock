import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { REPO, SCREEN_STUB, crashShell, readLines, startHost, until } from './testing/host.mjs'

/** start()、stop() 自己的规矩，和说给启动器听的那几样。屏幕是编出来的，模型照剧本回话。 */

const run = (code, env = {}, stdin = 'ignore') => startHost({
  args: ['--input-type=module', '-e', `import { start, stop } from './host/app/main.mjs'\n${code}`], stdin,
  env: {
    HAMMOCK_VOICE_PROFILE: 'off', HAMMOCK_SCREEN_NATIVE_MODULE: SCREEN_STUB, HAMMOCK_SCREEN_PLANNER_MODULE: SCREEN_STUB, HAMMOCK_SCREEN_SCRIPT: '["done \\"好了\\""]', ...env,
  },
})

test('听上端口才算起好，起着的不能再起；收完什么都不剩，进程自己就退了', async () => {
  const h = await run(`
    await start({ hooks: true })
    const { status } = await fetch('http://127.0.0.1:' + process.env.HAMMOCK_PORT + '/aim.html')
    console.log('准头测试', status)
    await start().catch((err) => console.log('再起：' + err.message))
    await Promise.all([stop(), stop()])
    console.log('收完了')
    await stop()`)
  try {
    await until(() => h.child.exitCode !== null, { ms: 8000, what: '进程自己退出' })
    assert.equal(h.child.exitCode, 0, h.output)
    for (const line of ['准头测试 200', '再起：主机已经起着了', '收完了']) assert.ok(h.output.split('\n').includes(line), h.output)
  } finally { await h.close() }
})

test('做一件事：开始了、没事了、做成了，都告诉启动器；说了什么、做了什么不说', async () => {
  const h = await run(`
    const launcher = { onMessage: null, report: (event) => console.log('@' + JSON.stringify(event)) }
    await start({ launcher, hooks: true })`, {
    HAMMOCK_SCREEN_SCRIPT: JSON.stringify(['click "保存"#1\ndone "存好了"', 'done "存好了"']),
    FAKE_SHELL_SEND: JSON.stringify([{ $delay: 100, type: 'intent', text: '点一下保存', final: true, source: 'text' }]),
  })
  try {
    const told = () => h.output.split('\n').filter((l) => l.startsWith('@')).map((l) => JSON.parse(l.slice(1)))
    await until(() => told().some((m) => m.type === 'done') && told().some((m) => m.busy === false))
    assert.deepEqual(told(), [
      { type: 'voice', available: false, state: 'off', muted: false, reason: 'disabled' },
      { type: 'activity', busy: true }, { type: 'activity', busy: false }, { type: 'done' },
    ])
  } finally { await h.close() }
})

test('启动器替他说一句，走的是打字的那条路：收不回来的照样先弹卡，再替他说“删除”也不算点头；说了什么不进日志', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-say-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const [log, inputs] = [join(dir, 'shell.jsonl'), join(dir, 'native.jsonl')]
  const h = await run(`
    const launcher = { onMessage: null, report: (event) => console.log('@' + JSON.stringify(event)) }
    await start({ launcher, hooks: true })
    process.stdin.setEncoding('utf8').on('data', (text) => launcher.onMessage({ type: 'say', text }))`, {
    FAKE_SHELL_LOG: log, HAMMOCK_SCREEN_NATIVE_LOG: inputs, HAMMOCK_SCREEN_SCRIPT: JSON.stringify(['click "删除"#2\ndone "删掉了"', 'done "删掉了"']),
  }, 'pipe')
  const shell = () => readLines(log)
  try {
    await until(async () => (await readLines(join(h.dir, 'traces/shell.jsonl'))).some((r) => r.name === 'shell.receive'), { what: '胶囊起来' })
    h.child.stdin.write('把昨天那条删除')
    await until(async () => (await shell()).some((m) => m.type === 'confirm'))
    h.child.stdin.write('删除')
    await until(() => h.output.includes('没有接：手上有事'))
    await delay(200)
    const got = await shell()
    assert.equal(got.filter((m) => m.type === 'confirm').length, 1)
    assert.ok(!got.some((m) => m.type === 'confirm_clear' || m.type === 'done'), '卡还开着')
    assert.deepEqual((await readLines(inputs)).filter((c) => c.method === 'screenInput' && c.do === 'click'), [])
    assert.ok(!h.output.includes('昨天'), h.output)
  } finally { await h.close() }
})

test('他只是问，答完了也告诉启动器“好了”；外壳照旧收不到“做完了”；不是叫它做事的不报', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-answer-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const log = join(dir, 'shell.jsonl')
  const h = await run(`
    const launcher = { onMessage: null, report: (event) => console.log('@' + JSON.stringify(event)) }
    await start({ launcher, hooks: true })`, {
    FAKE_SHELL_LOG: log, HAMMOCK_SCREEN_SCRIPT: JSON.stringify(['none', 'none', 'say "这一页是周报"\ndone', 'none']),
    FAKE_SHELL_SEND: JSON.stringify([{ $delay: 100, type: 'intent', text: '哎呀好累', final: true, source: 'text' }, { $delay: 600, type: 'intent', text: '这一页讲了什么', final: true, source: 'text' }]),
  })
  try {
    const told = () => h.output.split('\n').filter((l) => l.startsWith('@')).map((l) => JSON.parse(l.slice(1)).type)
    await until(async () => (await readLines(log)).some((m) => m.type === 'caption') && told().includes('done'))
    await delay(200)
    assert.deepEqual(told(), ['voice', 'activity', 'activity', 'activity', 'activity', 'done'])
    const got = await readLines(log)
    assert.deepEqual(got.filter((m) => m.type === 'caption').map((m) => m.text), ['这一页是周报'])
    assert.ok(!got.some((m) => m.type === 'done'))
  } finally { await h.close() }
})

/** 带着启动器起主机：报给它的写成 @ 开头的行，标准输入里一行是启动器的一条消息。 */
const WITH_LAUNCHER = `
  const launcher = { onMessage: null, report: (event) => console.log('@' + JSON.stringify(event)) }
  await start({ launcher, hooks: true })
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => { const lines = (rest + d).split('\\n'); rest = lines.pop(); for (const l of lines) launcher.onMessage(JSON.parse(l)) })`
const reported = (h) => h.output.split('\n').filter((l) => l.startsWith('@')).map((l) => JSON.parse(l.slice(1)))

test('做到一半点了退出：先停手，没点头的不做。有启动器的只告诉它，由它来收；没有启动器的自己收尾退出', async (t) => {
  for (const launcher of [true, false]) {
    const dir = await mkdtemp(join(tmpdir(), 'hammock-quit-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const [log, inputs] = [join(dir, 'shell.jsonl'), join(dir, 'native.jsonl')]
    const h = await run(launcher ? WITH_LAUNCHER : 'await start({ hooks: true })', {
      FAKE_SHELL_LOG: log, HAMMOCK_SCREEN_NATIVE_LOG: inputs, HAMMOCK_SCREEN_SCRIPT: JSON.stringify(['click "删除"#2\ndone "删掉了"', 'done "删掉了"']),
      FAKE_SHELL_SEND: JSON.stringify([
        { $delay: 100, type: 'intent', text: '把昨天那条删除', final: true, source: 'text' },
        { $delay: 1500, type: 'stop', source: 'button' }, { type: 'quit' },
      ]),
    }, 'pipe')
    try {
      await until(async () => (await readLines(log)).some((m) => m.type === 'confirm'))
      if (launcher) {
        await until(() => reported(h).some((m) => m.type === 'quit'))
        await delay(300)
        assert.equal(h.child.exitCode, null, '等启动器来收，自己不走')
        assert.deepEqual(reported(h).filter((m) => m.type === 'quit'), [{ type: 'quit' }])
      } else {
        assert.deepEqual(await h.exited, { code: 0, signal: null })
      }
      const did = (await readLines(inputs)).map((m) => (m.method === 'screenInput' ? m.do : m.method))
      assert.ok(did.includes('stop'), '驱动也叫停了')
      assert.ok(!did.includes('click'), '确认卡还没点头')
      assert.ok((await readLines(log)).some((m) => m.type === 'confirm_clear'), '卡收走了')
    } finally { await h.close() }
  }
})

test('外壳带什么参数起：没有启动器就没有设置窗口；胶囊藏着的时候主机没了，重起的接着藏', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-args-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cases = [
    ['await start({ hooks: true })', {}, ['--no-settings']],
    ['await start({ hooks: true })', { HAMMOCK_CAPSULE_HIDDEN: 'live', HAMMOCK_SHELL_ARGS: '--verbose' }, ['--verbose', '--no-settings']],
    [WITH_LAUNCHER, {}, []],
    [WITH_LAUNCHER, { HAMMOCK_CAPSULE_HIDDEN: 'muted' }, ['--hidden']],
    [WITH_LAUNCHER, { HAMMOCK_CAPSULE_HIDDEN: '1' }, []],
  ]
  for (const [i, [code, env, args]] of cases.entries()) {
    const file = join(dir, `args-${i}`)
    const h = await run(code, { ...env, FAKE_SHELL_ARGS: file }, 'pipe')
    try {
      const [got] = await until(async () => { const lines = await readLines(file); return lines.length && lines })
      assert.deepEqual(got, args)
    } finally { await h.close() }
  }
})

test('藏起来，音频进程就真的退了；藏着的时候主机没了，重起的不开麦克风；叫回来照藏之前的样子听', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-hide-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const [audio, helper] = [join(dir, 'audio.jsonl'), join(dir, 'hammock-audio')]
  await writeFile(helper, `#!/bin/sh\nexec '${process.execPath}' '${join(REPO, 'host/voice/testing/fake-audio-helper.mjs')}'\n`, { mode: 0o755 })
  const env = { HAMMOCK_VOICE_PROFILE: 'on-device', HAMMOCK_AUDIO_PATH: helper, FAKE_AUDIO_LOG: audio }
  const mics = async () => (await readLines(audio)).filter((m) => m.type === 'start').length
  const last = (h, type) => reported(h).findLast((m) => m.type === type)
  const tell = (h, msg) => h.child.stdin.write(`${JSON.stringify(msg)}\n`)

  const h = await run(WITH_LAUNCHER, env, 'pipe')
  try {
    await until(() => last(h, 'voice')?.state === 'live')
    tell(h, { type: 'voice', action: 'mute' })
    await until(() => last(h, 'voice')?.muted === true)
    const children = () => execFileSync('/usr/bin/pgrep', ['-P', String(h.child.pid)], { encoding: 'utf8' }).trim().split('\n').length
    const running = children()
    tell(h, { type: 'capsule', hidden: true })
    await until(() => last(h, 'voice')?.state === 'ended')
    assert.deepEqual(last(h, 'capsule'), { type: 'capsule', hidden: true, listening: 'muted' })
    assert.equal(children(), running - 1, '报“结束了”的时候，音频进程已经不在了')
    tell(h, { type: 'capsule', hidden: false })
    await until(() => last(h, 'voice')?.state === 'live')
    assert.equal(last(h, 'voice').muted, true)
    assert.equal(await mics(), 2)
  } finally { await h.close() }

  const again = await run(WITH_LAUNCHER, { ...env, HAMMOCK_CAPSULE_HIDDEN: 'live' }, 'pipe')
  try {
    await until(() => last(again, 'voice'))
    await delay(500)
    assert.equal(last(again, 'voice').state, 'off')
    assert.equal(await mics(), 2, '藏着起来的不听')
    tell(again, { type: 'capsule', hidden: false })
    await until(() => last(again, 'voice')?.state === 'live')
    assert.equal(last(again, 'voice').muted, false)
  } finally { await again.close() }
})

test('外壳反复退出：手上的停下、收完尾，以 1 退出', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hammock-gone-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const log = join(dir, 'native.jsonl')
  const asked = async (method) => (await readLines(log)).some((r) => r.method === method)
  const h = await run('await start({ hooks: true })', {
    HAMMOCK_SCREEN_NATIVE_LOG: log, FAKE_SHELL_SEND: JSON.stringify([{ $delay: 100, type: 'intent', text: '看一眼', final: true, source: 'text' }]),
  })
  try {
    await until(() => asked('lookScreen'))
    await crashShell(h)
    assert.equal(await asked('stopScreen'), false, '崩一次的，外壳自己重起')
    await crashShell(h)
    assert.deepEqual(await h.exited, { code: 1, signal: null })
    assert.ok(await asked('stopScreen'), '会话停下了，画面不再采')
    assert.match(h.output, /外壳反复退出，主机跟着退出/)
  } finally { await h.close() }
})
