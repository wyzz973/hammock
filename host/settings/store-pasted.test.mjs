import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanPasted } from './store.mjs'

test('粘来的密钥和网址：看不见的字符、换行、全角、破折号都清掉；本来就对的一个字不动', () => {
  const same = ['sk-abc--DEF_123.456', 'https://api.example.com/v1', 'http://127.0.0.1:8080/v1/', '']
  for (const s of same) assert.equal(cleanPasted(s), s)
  assert.equal(cleanPasted('\u200bsk-abc\ufeff\u2060 \n'), 'sk-abc')
  assert.equal(cleanPasted('sk-abc\u00a0'), 'sk-abc')
  assert.equal(cleanPasted('ｓｋ－ａｂｃ１２'), 'sk-abc12')
  assert.equal(cleanPasted('sk-abc——def'), 'sk-abc--def', '中文输入法把两个减号换成了破折号')
  assert.equal(cleanPasted('https：／／api。example。com／v1 '), 'https://api.example.com/v1')
  assert.equal(cleanPasted(undefined), '')
})
