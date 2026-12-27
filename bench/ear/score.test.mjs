import assert from 'node:assert/strict'
import test from 'node:test'
import { hasName, summarize, wordErrors } from './score.mjs'

test('标点、大小写、数字写法不算错', () => {
  for (const [said, heard] of [
    ['把音量调到五十，算了，调到三十吧。', '把音量调到50算了调到 30吧'],
    ['挑早上九点以后的', '挑早上 9:00以后的'],
    ['用 Xcode 打开 Lighthouse', '用xcode打开LIGHTHOUSE。'],
    ['点第三个。', '点第3个'],
    ['金额改成一百二十八点五', '金额改成 128.5'],
  ]) assert.equal(wordErrors(said, heard).wrong, 0, `${said} / ${heard}`)
})

test('同音字按字算错、按读音不算错；漏字两样都算', () => {
  assert.deepEqual(wordErrors('切到待审批', '切道带审批'), { wrong: 2, off: 0, of: 5 })
  assert.deepEqual(wordErrors('点确定', '确定'), { wrong: 1, off: 1, of: 3 })
  assert.deepEqual(wordErrors('退出', ''), { wrong: 2, off: 2, of: 2 })
})

test('名字要一个字不差', () => {
  assert.equal(hasName('打开 VSCode', 'VS Code'), true)
  assert.equal(hasName('打开无边际', '无边记'), false)
})

test('汇总', () => {
  const s = summarize([
    { line: { kind: 'short', say: '退出。' }, text: '退出' },
    { line: { kind: 'short', say: '撤销。' }, text: '车销' },
    { line: { kind: 'names', say: '打开无边记。', names: ['无边记'] }, text: '打开无边际' },
  ])
  assert.equal(s.words, 7 / 9)
  assert.equal(s.names, 0)
  assert.equal(s.short, 1 / 2)
  assert.equal(s.whole, 1 / 3)
})
