import assert from 'node:assert/strict'
import test from 'node:test'
import { toSimplified } from './simplified.mjs'

test('繁体换成简体，别的原样', () => {
  assert.equal(toSimplified('繼續，確定。'), '继续，确定。')
  assert.equal(toSimplified('找一下溫以寧上週發的會議紀要'), '找一下温以宁上周发的会议纪要')
  assert.equal(toSimplified('往後面拖，放在於此'), '往后面拖，放在于此')
  assert.equal(toSimplified('把 Hero Section 复制一份 128.5'), '把 Hero Section 复制一份 128.5')
  assert.equal(toSimplified('著名的乾坤'), '著名的乾坤')
  assert.equal(toSimplified(null), '')
})

test('简体的字一个都不会被换掉', () => {
  const gb = new TextDecoder('gbk')
  let all = ''
  for (let hi = 0xb0; hi <= 0xf7; hi++) for (let lo = 0xa1; lo <= 0xfe; lo++) all += gb.decode(Uint8Array.of(hi, lo))
  const changed = [...all].filter((c) => toSimplified(c) !== c).join('')
  assert.match(changed, /^[後夥徵摺於菸]*$/u) // 国标里收了、平时不用的几个
})
