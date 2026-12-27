import test from 'node:test'
import assert from 'node:assert/strict'
import { misheard, wordsOnScreen } from './homophones.mjs'

const view = {
  elements: [
    { id: 1, role: 'AXButton', label: '批量通过' }, { id: 2, role: 'AXButton', label: '导出' }, { id: 3, role: 'AXPopUpButton', label: '', value: '全部' },
    { id: 4, role: 'AXButton', label: '下一页' }, { id: 5, role: 'AXCheckBox', label: '选择 郭明' },
  ],
  texts: [{ text: '状态：' }, { text: '待审批' }, { text: '姓名' }, { text: '陈进' }, { text: '通过' }],
}
const pairs = (text, v = view) => misheard(text, v).map((p) => `${p.heard}→${p.screen}`)

test('写成同音字的指出来，照话里的先后', () => {
  assert.deepEqual(pairs('把状态筛选切到带审批'), ['带审批→待审批'])
  assert.deepEqual(pairs('勾选郭名，然后点倒出'), ['郭名→郭明', '倒出→导出'])
  assert.deepEqual(pairs('点下一也'), ['下一也→下一页'])
})

test('写对了的、界面上本来就有这个写法的，不指', () => {
  assert.deepEqual(pairs('把状态筛选切到待审批，点批量通过'), [])
  const both = { elements: [], texts: [{ text: '待审批' }, { text: '带审批' }] }
  assert.deepEqual(pairs('切到带审批', both), [])
})

test('长的先对：批量通过对上了，不再单说通过', () => {
  assert.deepEqual(pairs('点批两通过'), ['批两通过→批量通过'])
  assert.deepEqual(pairs('点批量同过'), ['批量同过→批量通过'])
})

test('前后鼻音不同的不算：可能是另一个人', () => {
  assert.deepEqual(pairs('勾选陈静'), [])
})

test('loose：前后鼻音、平翘舌不分的也指出来，注明只是像；像的不止一个就不说', () => {
  const people = (...names) => ({ elements: names.map((label) => ({ label })), texts: [] })
  const near = (text, view) => misheard(text, view, { loose: true })
  assert.deepEqual(near('都转给许明吧', people('许敏', '周凯')), [{ heard: '许明', screen: '许敏', near: true }])
  assert.deepEqual(near('都转给许明吧', people('许敏', '徐民')), [])
  assert.deepEqual(near('都转给许明吧', people('许敏', '许明')), [])
  assert.deepEqual(near('切到带审批，转给许明', people('待审批', '许敏')), [{ heard: '带审批', screen: '待审批' }, { heard: '许明', screen: '许敏', near: true }])
})

test('没有界面、没有话、界面上只有单个字：什么都没有', () => {
  assert.deepEqual(misheard('切到带审批', null), [])
  assert.deepEqual(misheard('', view), [])
  assert.deepEqual(pairs('点是', { elements: [{ label: '事' }], texts: [] }), [])
})

test('界面上的词按空格和标点拆开', () => {
  assert.ok(wordsOnScreen(view).has('郭明') && wordsOnScreen(view).has('状态'))
})
