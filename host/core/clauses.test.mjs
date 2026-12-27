import test from 'node:test'
import assert from 'node:assert/strict'
import { splitClauses, freshStart, offsetOfWords, countWords, hasCorrection, isHesitation } from './clauses.mjs'

const parts = (text, opts) => splitClauses(text, opts).clauses.map((c) => c.text)
const rest = (text, opts) => splitClauses(text, opts).rest.text

test('标点切分句，最后没说完的留在 rest', () => {
  const s = '把状态筛选切到待审批，勾选赵桂英和郭明，点批'
  assert.deepEqual(parts(s), ['把状态筛选切到待审批，', '勾选赵桂英和郭明，'])
  assert.equal(rest(s), '点批')
  assert.deepEqual(parts(s, { final: true }), ['把状态筛选切到待审批，', '勾选赵桂英和郭明，', '点批'])
  assert.equal(rest(s, { final: true }), '')
})

test('分句首尾相接，下标对得上原文', () => {
  const s = '打开备忘录。  新建一条，写上“明天开会”。好了'
  const { clauses, rest: r } = splitClauses(s)
  let at = 0
  for (const c of clauses) {
    assert.equal(c.start, at)
    assert.equal(s.slice(c.start, c.end), c.text)
    at = c.end
  }
  assert.equal(r.start, at)
  assert.equal(s.slice(r.start), r.text)
})

test('接续词之前也切；没有标点的转写照样能一段一段交', () => {
  const s = '把状态筛选切到待审批然后勾选赵桂英和郭明再点批量通过最后点导出'
  assert.deepEqual(parts(s, { final: true }), ['把状态筛选切到待审批', '然后勾选赵桂英和郭明', '再点批量通过', '最后点导出'])
  assert.deepEqual(parts('勾上赵桂英再勾郭明', { final: true }), ['勾上赵桂英', '再勾郭明'])
  assert.deepEqual(parts('往下滚一点再滚一点', { final: true }), ['往下滚一点', '再滚一点'])
  assert.deepEqual(parts('open the first one and then click delete', { final: true }), ['open the first one ', 'and then click delete'])
})

test('“再、最后”不是接续词的时候不切', () => {
  for (const s of ['把冯洋的金额再改成128.5', '不要再点了', '点最后一行', '滚到最后', '选最后那个', '先别再动', '跟他说再见', '点最后的那条'])
    assert.deepEqual(parts(s, { final: true }), [s], s)
})

test('顿号不切；数字里的逗号和小数点不切', () => {
  assert.deepEqual(parts('勾选赵桂英、郭明、冯洋，点通过', { final: true }), ['勾选赵桂英、郭明、冯洋，', '点通过'])
  assert.deepEqual(parts('把金额改成1,280，再点导出', { final: true }), ['把金额改成1,280，', '再点导出'])
  assert.deepEqual(parts('把金额改成128.5', { final: true }), ['把金额改成128.5'])
  // 数字后面的逗号刚出来、下一个字还没到：可能是千分位，先不切
  assert.deepEqual(parts('把金额改成1,'), [])
  assert.deepEqual(parts('Click Next. Then scroll down.', { final: true }), ['Click Next. ', 'Then scroll down.'])
})

test('只有标点的不单独成段', () => {
  assert.deepEqual(parts('点导出，，。', { final: true }), ['点导出，，。'])
  assert.deepEqual(parts('，。点导出。', { final: true }), ['，。点导出。'])
  assert.deepEqual(parts('', { final: true }), [])
  assert.deepEqual(parts('。', { final: true }), [])
})

test('新的部分：前面没变，从规划过的地方接着', () => {
  const planned = '把状态筛选切到待审批，'
  const s = '把状态筛选切到待审批，勾选赵桂英和郭明，点批'
  assert.equal(s.slice(freshStart(planned, s)), '勾选赵桂英和郭明，点批')
})

test('新的部分：只改了标点的不算改', () => {
  const planned = '把状态筛选切到待审批。勾选赵桂英，'
  const s = '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过。'
  assert.equal(s.slice(freshStart(planned, s)), '和郭明，点批量通过。')
  assert.equal(freshStart('点导出，', '点导出。'), '点导出。'.length)
})

test('新的部分：前面的字被改了，从那个分句的开头算起', () => {
  const planned = '把状态筛选切到待审批，勾选赵贵英和郭明，'
  const s = '把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过'
  assert.equal(s.slice(freshStart(planned, s)), '勾选赵桂英和郭明，点批量通过')
  assert.equal(freshStart('', s), 0)
})

test('新的部分：数字接着长、小数点变了，都算改了那个分句', () => {
  const s = '点通过，把金额改成128.5，'
  assert.equal(s.slice(freshStart('点通过，把金额改成128，', s)), '把金额改成128.5，')
  assert.equal(s.slice(freshStart('点通过，把金额改成12，', s)), '把金额改成128.5，')
  assert.equal('把金额改成128.5，'.slice(freshStart('把金额改成1285，', '把金额改成128.5，')), '把金额改成128.5，')
})

test('字数和原文下标互相换算，标点跟着前一个字走', () => {
  const s = '勾选“赵桂英”，点通过'
  assert.equal(countWords(s), 8)
  assert.equal(s.slice(0, offsetOfWords(s, 5)), '勾选“赵桂英”，')
  assert.equal(offsetOfWords(s, 0), 0)
  assert.equal(offsetOfWords(s, 99), s.length)
})

test('改口的词', () => {
  for (const s of ['不对，是郭明', '不是赵桂英', '等等先别点', '算了不导出了', '应该是二月', '还是选全部吧', '先不要点', 'no, the other one', "don't export"])
    assert.equal(hasCorrection(s), true, s)
  for (const s of ['点导出', '分别勾上赵桂英和郭明', '看看是不是待审批', '把级别改成三级', '点别的地方', 'click next', '备注里写上识别码'])
    assert.equal(hasCorrection(s), false, s)
})

test('要改口的苗头：只认一段开头的', () => {
  for (const s of ['等等', '，不对', '嗯不对是郭明', '点批量通过，等一下', '算了', 'wait', '点导出。先别'])
    assert.equal(isHesitation(s), true, s)
  for (const s of ['看看对不对', '点批量通', '等等级调整', '把状态', '', '是不是这个'])
    assert.equal(isHesitation(s), false, s)
})

test('没有“不对”的改口也认：一段话上来就是“换成……”，或者“我说的是……”；“把……改成……”是吩咐，不算', () => {
  for (const t of ['勾选赵桂英，换成郭明', '就说周四，改成周五', '那就换成郭明', '我说的是郭明', '勾选赵桂英，我是说郭明', '勾选赵桂英 换成郭明', '把 Title 勾上，改成 Name']) assert.equal(hasCorrection(t), true, t)
  // 空格只是夹着英文
  for (const t of ['把 Title 改成 abc', '把冯洋的 Title 改成 abc，点保存', '将 Q4 换成 Q3']) assert.equal(hasCorrection(t), false, t)
  for (const t of ['把状态筛选改成待审批', '再把冯洋的金额改成128.5', '把分类换成水果，勾上苹果', '点批量通过']) assert.equal(hasCorrection(t), false, t)
})

test('只有改口的词或口头语的一段，和后面那段合在一起', () => {
  const texts = (t, final) => splitClauses(t, { final }).clauses.map((c) => c.text)
  const rest = (t) => splitClauses(t).rest.text
  assert.deepEqual(texts('勾选赵桂英，不对，是郭明，再点导出，'), ['勾选赵桂英，', '不对，是郭明，', '再点导出，'])
  assert.deepEqual(texts('勾选赵桂英，点批量通过，算了，点驳回，'), ['勾选赵桂英，', '点批量通过，', '算了，点驳回，'])
  assert.deepEqual(texts('嗯，那个，把状态改成待审批，'), ['嗯，那个，把状态改成待审批，'])
  assert.deepEqual(texts('好，点下一页。', true), ['好，点下一页。'])
  assert.deepEqual(texts('no, wait, click the second one, then export, '), ['no, wait, click the second one, ', 'then export, '])
  // 后面还没说完：留着
  assert.deepEqual(texts('勾选赵桂英，不对，'), ['勾选赵桂英，'])
  assert.equal(rest('勾选赵桂英，不对，'), '不对，')
  assert.equal(rest('勾选赵桂英，不对，应该是勾选'), '不对，应该是勾选')
  assert.deepEqual(texts('不对，'), [])
  // 说完了没有下文：自己成一段
  assert.deepEqual(texts('勾选赵桂英，算了。', true), ['勾选赵桂英，', '算了。'])
  assert.deepEqual(texts('点批量通过，不对，等等。', true), ['点批量通过，', '不对，等等。'])
  assert.deepEqual(texts('好的。', true), ['好的。'])
  // 里面有这些字、但说的是别的事：照常
  assert.deepEqual(texts('点对，点不对，'), ['点对，', '点不对，'])
  assert.deepEqual(texts('停，改成郭明，'), ['停，', '改成郭明，'])
})

test('合在一起之后，段还是首尾相接，新的部分也接得上', () => {
  const before = '勾选赵桂英，不对，'
  const after = '勾选赵桂英，不对，是郭明，'
  const { clauses, rest } = splitClauses(after)
  assert.equal(clauses.map((c) => c.text).join('') + rest.text, after)
  clauses.forEach((c, i) => assert.equal(c.start, i ? clauses[i - 1].end : 0))
  const said = before.slice(0, splitClauses(before).rest.start)
  assert.equal(after.slice(freshStart(said, after)), '不对，是郭明，')
})

test('改口只说了一半就停了一下，和后面那段合在一起', () => {
  const texts = (t, final) => splitClauses(t, { final }).clauses.map((c) => c.text)
  const joined = ['不对，是，郭明，', '不对，应该是，郭明，', '说错了，应该，是郭明，', '不对，换成，王磊，', '换成，王磊，', '我说的是，郭明，', '不对，是郭明和，王磊，', '不对，是那个，郭明，', '不对，勾选，郭明，',
    '不是赵桂英，是郭明，', '不对，不是赵桂英，是郭明，', '不是导出，是批量驳回，', '不对，把冯洋的金额，改成九十八，', '不对，应该把冯洋的金额，改成九十八，', '这个，不对，是，嗯，郭明，']
  for (const t of joined) assert.deepEqual(texts(`点导出，${t}再勾选陈晨，`), ['点导出，', t, '再勾选陈晨，'], t)
  // 说全了的照样分开：后面是另一件事
  for (const t of ['不对，是郭明，', '不对，是蓝色的，', '不对，是三点，', '不对，高，', '不对，5，', '不对，九十八，', '应该是郭明，', '不是吧，', '不要赵桂英了，', '不错，', '那个人，', '看看对不对，']) {
    assert.deepEqual(texts(`${t}勾选陈晨，`), [t, '勾选陈晨，'], t)
  }
  // 后面还没说：留着，不交；说完了又没有下文，才单独成一段
  assert.equal(splitClauses('点导出，不是赵桂英，').rest.text, '不是赵桂英，')
  assert.deepEqual(texts('点导出，不是赵桂英。', true), ['点导出，', '不是赵桂英。'])
})

test('明确的改口，一定也算“有改口的词”：漏认的话，后面等着的按钮在定稿那一刻就点了', () => {
  const ways = ['不对，是郭明', '不对，应该是勾选郭明，最后点导出。', '不是，是冯洋', 'wait no, the second one', '不是赵桂英，是郭明', '哦不，郭明', '噢不，两百', '不不，是郭明', '换成郭明', '我说的是郭明', '说错了，是下午', '应该是郭明', '赵桂英不要了', '不要赵桂英了', '搞错了，点驳回', '改主意了，点驳回']
  for (const t of ways) assert.equal(hasCorrection(t), true, t)
  for (const t of ['哦不', '哦不，郭', '不不不', '嗯，哦不，是']) assert.equal(isHesitation(t), true, t)
  for (const t of ['哦不错', '哦，不过先点导出', '点导出']) assert.deepEqual([hasCorrection(t), isHesitation(t)], [false, false], t)
})
