import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_TERMS, MAX_TERM_CHARS, addNames, apart, closestNames, respell, tidyNames, tooCommon } from './names.mjs'

test('屏幕上的文字拆成名字：标题按分隔拆开，去重，太短、太长、念不出来的不要', () => {
  assert.deepEqual(tidyNames(['季度复盘 — 已编辑', '收件箱 | 邮件', '邮件', '✓ 归档…', 'Hero  Section', 'foo-bar.txt']), ['季度复盘', '已编辑', '收件箱', '邮件', '归档', 'Hero Section', 'foo-bar.txt'])
  assert.deepEqual(tidyNames(['12:30', '…', '好', 'x', '128.5', '', null, undefined, '长'.repeat(MAX_TERM_CHARS + 1)]), [])
  assert.deepEqual(tidyNames(['Q3', 'A1', '第3页', 'Ｑ４']), ['Q3', 'A1', '第3页', 'Q4'])
  assert.deepEqual(tidyNames(null), [])
})

test('又看到一批：新的在前，不重复，老的挤掉', () => {
  assert.deepEqual(addNames(['归档', '收件箱'], ['邮件', '归档']), ['邮件', '归档', '收件箱'])
  const many = addNames(['最早的'], Array.from({ length: 1000 }, (_, i) => `文件 ${i}`))
  assert.equal(many.length, 800)
  assert.ok(!many.includes('最早的'))
  assert.deepEqual(addNames(['归档'], null), ['归档'])
})

test('按读音挑：写成同音字的、听走样的英文名都挑得出来，不相干的不给', () => {
  const names = ['地图', '日历', '沈砚秋', '陆知遥', '无边记', 'Figma', 'Xcode', 'Keynote', '批量通过', '归档']
  assert.deepEqual(closestNames(names, '把沈艳秋的那封邮件转发给陆之遥').slice(0, 2).sort(), ['沈砚秋', '陆知遥'].sort())
  assert.equal(closestNames(names, '用 Xcote打开这个项目')[0], 'Xcode')
  assert.equal(closestNames(names, '把 ficmally那个复制一份')[0], 'Figma')
  assert.equal(closestNames(names, '打开无边际')[0], '无边记')
  assert.deepEqual(closestNames(names, '好'), [])
  assert.deepEqual(closestNames(names, ''), [])
})

test('最多给二十个，像的在前', () => {
  const names = Array.from({ length: 60 }, (_, i) => `周牧${String.fromCodePoint(0x4e00 + i * 11)}`)
  const got = closestNames([...names, '周牧野'], '把周牧也那一行的状态改掉')
  assert.equal(got.length, MAX_TERMS)
  assert.ok(got.slice(0, 3).includes('周牧野'))
})

test('换成屏幕上的写法：同音的三个字以上才换，拆开的字母合起来', () => {
  assert.equal(respell('把沈艳秋的那封邮件转发给陆之遥。', ['沈砚秋', '陆知遥']), '把沈砚秋的那封邮件转发给陆知遥。')
  assert.equal(respell('把 Q 三的 G M V 那一列排一下', ['Q3', 'GMV']), '把 Q3的 GMV 那一列排一下')
  assert.equal(respell('复制 hero section', ['Hero Section']), '复制 Hero Section')
  assert.equal(respell('打开 Safaris', ['Safari']), '打开 Safaris')
})

test('两个汉字的名字：同音的常用词太多，另一份听写正好也这么写了才换', () => {
  assert.equal(respell('放大一点', ['访达']), '放大一点')
  assert.equal(respell('放大一点', ['访达'], '放大一点。'), '放大一点')
  assert.equal(respell('打开放大', ['访达'], '打开访达。'), '打开访达')
  assert.equal(respell('打开放大', ['访达', '放大'], '打开访达。'), '打开放大')
  assert.deepEqual(['访达', '无边记', 'Q3', 'GMV'].map(tooCommon), [true, false, false, false])
})

test('另一份听写正好写着屏幕上的名字，这一份同一处只差一点点：照屏幕上的写', () => {
  const names = ['待审批', '仲夏咖啡馆', '无边记']
  assert.equal(respell('勾选在审批里面的那条', names, '搜选待审批里面的那条'), '勾选待审批里面的那条')
  assert.equal(respell('勾选在审批里面的那条', names, '搜选在审批里面的那条'), '勾选在审批里面的那条', '两份都这么写，就是这么说的')
  assert.equal(respell('打开备忘录', names, '打开无边记'), '打开备忘录', '差得远的不换')
  assert.equal(respell('勾选待审批，在审批里面的', names, '勾选待审批'), '勾选待审批，在审批里面的', '已经写对了')
  assert.equal(respell('勾选已审批里面的', ['待审批', '已审批'], '勾选待审批里面的'), '勾选已审批里面的', '听到的也是屏幕上的名字')
})

test('换的时候不叠着换；听到的正好也是屏幕上的一个名字就不动', () => {
  assert.equal(respell('打开无边际', ['编辑', '边记本', '无边记']), '打开无边记')
  assert.equal(respell('发给顾云洲', ['顾云舟', '顾云洲']), '发给顾云洲')
  assert.equal(respell('把周目野和沈艳秋都勾上', ['沈砚秋', '周牧野']), '把周牧野和沈砚秋都勾上')
})

test('两份听写差多远：同音、数字写法不同都不算', () => {
  assert.equal(apart('把周牧野改成一百二十八点五。', '把周目也改成 128.5'), 0)
  assert.equal(apart('', ''), 0)
  assert.equal(apart('退出', ''), 1)
  assert.ok(apart('贵出', '退出') > 0)
  assert.ok(apart('在 Safari 里搜索', '在沙发里搜索') < 0.4)
  assert.ok(apart('Ew.', '停') > 0.6)
})
