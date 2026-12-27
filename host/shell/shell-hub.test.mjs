import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ShellHub } from './shell-hub.mjs'
import { until } from '../actions/testing/fakes.mjs'

/** 假的原生外壳端口：记下发出去的消息，可以模拟外壳发来消息。 */
function fakePort() {
  return {
    sent: [],
    onMessage: null,
    started: false,
    start() { this.started = true },
    send(msg) { this.sent.push(msg); return true },
    emit(msg) { this.onMessage(msg) },
  }
}

/** opening：第几次建会话时怎么建（缺省是马上建好）。 */
function setup({ opening = async () => {} } = {}) {
  const port = fakePort()
  const logs = []
  const handled = []
  const quits = []
  let opened = 0
  const hub = new ShellHub({
    port, log: (line) => logs.push(line), onQuit: () => quits.push(handled.length),
    async openSession() {
      await opening(++opened)
      return { handle: (m) => handled.push(m), prepare() { handled.push({ type: '（提前准备）' }) } }
    },
  })
  return { port, hub, logs, handled, quits, types: () => handled.map((m) => m.type), opened: () => opened }
}

const settle = () => new Promise((r) => setTimeout(r, 10))
const intent = (text) => ({ type: 'intent', text, final: true, mode: 'act', source: 'text' })

test('召唤、说了话才去建会话，别的消息不建；hello 先记着，建好了先交给它；外壳重起后的窗口编号也告诉它', async () => {
  const { port, hub, logs, handled, types, opened } = setup()
  hub.start()
  assert.equal(port.started, true)
  port.emit({ type: 'hello', pid: 1, windowIds: ['9'] })
  port.emit({ type: 'resume' })
  await settle()
  assert.deepEqual([opened(), logs.length], [0, 1])
  port.emit({ type: 'summon' })
  await until(() => handled.length === 2)
  assert.deepEqual(types(), ['hello', 'summon'])
  port.emit(intent('点一下'))
  port.emit({ type: 'stop', source: 'button' })
  await until(() => handled.length === 4)
  assert.deepEqual(handled.at(-1), { type: 'stop', source: 'button' })
  port.emit({ type: 'hello', pid: 2, windowIds: ['10'] })
  assert.deepEqual(handled.at(-1).windowIds, ['10'])
  assert.equal(opened(), 1)
})

test('退出：会话没建、正在建、建不成都退得了；手上有事的先停手。藏起来、叫回来和会话无关，不交给它，也不为它建会话', async () => {
  const stuck = setup({ opening: () => new Promise(() => {}) })
  stuck.port.emit({ type: 'capsule', hidden: true })
  stuck.port.emit({ type: 'quit' })
  await settle()
  assert.deepEqual([stuck.quits, stuck.opened(), stuck.logs], [[0], 0, []])
  void stuck.hub.prepare()
  stuck.port.emit({ type: 'quit' })
  await settle()
  assert.deepEqual(stuck.quits, [0, 0])

  const { hub, port, types, quits } = setup()
  await hub.prepare()
  port.emit({ type: 'stop', source: 'button' })
  port.emit({ type: 'capsule', hidden: false })
  port.emit({ type: 'quit' })
  await settle()
  assert.deepEqual(types(), ['（提前准备）', 'stop'])
  assert.deepEqual(quits, [2], '停已经交给会话了')
})

test('会话要说的原样发给外壳；外壳那头抛错只记一条，不连累会话', () => {
  const { port, hub, logs } = setup()
  hub.send({ type: 'state', state: 'acting' })
  assert.deepEqual(port.sent, [{ type: 'state', state: 'acting' }])
  port.send = () => { throw new Error('管道断了') }
  hub.send({ type: 'step', title: '正在点击' })
  assert.match(logs.join(), /管道断了/)
})

test('提前准备：先把会话建好；建到一半来的话等着，按来的次序交给它', async () => {
  const { port, hub, types, handled, opened } = setup({ opening: settle })
  const first = hub.prepare()
  port.emit(intent('打开备忘录'))
  port.emit({ type: 'stop', source: 'voice' })
  await first
  await until(() => handled.length === 3)
  assert.deepEqual(types(), ['（提前准备）', 'intent', 'stop'])
  assert.equal(opened(), 1)
})

test('没建成：记一条；下一句话再建一遍，建好之前来的停不算数', async () => {
  const { port, hub, logs, types, opened } = setup({ opening: async (n) => { if (n === 1) throw new Error('设置读不出来') } })
  await hub.prepare()
  port.emit({ type: 'stop', source: 'button' })
  await settle()
  assert.match(logs[0], /设置读不出来/)
  assert.deepEqual([opened(), types()], [1, []])
  port.emit(intent('打开备忘录'))
  await until(() => types().length === 1)
  assert.equal(opened(), 2)
})
