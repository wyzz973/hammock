import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Round } from './round.mjs'

const life = () => new AbortController()

test('一样一样取；取得比写得快就等着，写完了是 null', async () => {
  const gate = Promise.withResolvers()
  const r = new Round({ signal: life().signal, final: true }).read((async function* () { yield 1; await gate.promise; yield 2 })())
  assert.equal(await r.next(), 1)
  const waiting = r.next()
  gate.resolve()
  assert.equal(await waiting, 2)
  assert.equal(await r.next(), null)
  assert.equal(r.dropped, false)
})

test('他又开口了：没取走的不要了，模型那边也停', async () => {
  let stopped = false
  const r = new Round({ signal: life().signal, final: false })
  r.signal.addEventListener('abort', () => { stopped = true })
  r.read((async function* () { yield 1; yield 2; await new Promise(() => {}) })())
  assert.equal(await r.next(), 1)
  r.drop()
  assert.equal(await r.next(), null)
  assert.deepEqual([r.dropped, stopped, await r.untilFinal()], [true, true, false])
})

test('他说完了，还是那句话：压着的接着做', async () => {
  const r = new Round({ signal: life().signal, final: false, key: '打开备忘录' })
  const held = r.untilFinal()
  r.finish()
  assert.equal(await held, true)
})

test('整件事停了，等着的都醒过来；正常收尾不算被打断', async () => {
  const l = life()
  const r = new Round({ signal: l.signal, final: false })
  const [next, held] = [r.next(), r.untilFinal()]
  l.abort()
  assert.deepEqual([await next, await held, r.dropped], [null, false, true])
  const done = new Round({ signal: life().signal, final: true })
  done.close()
  assert.deepEqual([done.dropped, done.signal.aborted], [false, true])
})

test('模型出的错，在轮到它的时候抛', async () => {
  const r = new Round({ signal: life().signal, final: true }).read((async function* () { yield 1; throw new Error('断了') })())
  assert.equal(await r.next(), 1)
  await assert.rejects(r.next(), /断了/)
})
