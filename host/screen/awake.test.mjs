import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { createAwake } from './awake.mjs'

/** 假的 caffeinate：只记下怎么起的、放没放开。 */
function setup() {
  const started = []
  const run = (tool, args) => {
    const child = Object.assign(new EventEmitter(), { tool, args: args.join(' '), killed: false, unref() {}, kill() { child.killed = true } })
    started.push(child)
    return child
  }
  return { started, awake: createAwake({ run, pid: 77, lingerMs: 20 }) }
}

test('开始做事：先算他在用电脑，再一直亮着；做着做着又报一次，不重复起', () => {
  const { started, awake } = setup()
  awake(true)
  awake(true)
  assert.deepEqual(started.map((c) => `${c.tool} ${c.args}`), ['/usr/bin/caffeinate -u -t 2', '/usr/bin/caffeinate -d -i -w 77'])
})

test('做完了过一小会儿放开；这一小会儿里又有事，就接着亮着', async () => {
  const { started, awake } = setup()
  awake(true)
  awake(false)
  awake(true)
  await pause(40)
  assert.equal(started.length, 2)
  assert.equal(started[1].killed, false)
  awake(false)
  await pause(40)
  assert.equal(started[1].killed, true)
  awake(true)
  assert.equal(started.length, 4)
})

test('起不来、自己退了：不报错，下一件事再起一次', () => {
  const { started, awake } = setup()
  awake(true)
  started[1].emit('error', new Error('没有这个文件'))
  awake(true)
  assert.equal(started.length, 4)
  started[3].emit('exit', 0)
  awake(true)
  assert.equal(started.length, 6)
})

test('没起过，说放开：什么都不做', () => {
  const { started, awake } = setup()
  awake(false)
  assert.deepEqual(started, [])
})
