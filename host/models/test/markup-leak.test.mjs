/**
 * 模型把自己的工具调用标记当成文字吐出来时（host/models/dialects/common.mjs 的 createMarkupFilter）：
 * 标记不当话念给用户，也不猜成动作，报一条读不懂。整条流怎么读见 dialect-screen.test.mjs。
 * DSML 那一段是 2026-12-21 实测 deepseek-flash 的原样输出。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMarkupFilter } from '../dialects/common.mjs'

const DSML_LEAK = [
  '<｜｜DSML｜｜ calls>',
  '<｜｜DSML｜｜ invoke name="observe">[[60,262,460,64]]</｜｜DSML｜｜ parameter>',
  '</｜｜DSML｜｜ invoke>',
  '</｜｜DSML｜｜ calls>',
].join('\n')
const LEAK_ERROR = '把工具调用标记写成了文字（<｜｜DSML｜｜ calls>），没有执行'

/** 一行一行喂完：剩下的文字，和（有标记时）那一条说明。 */
function split(text) {
  const filter = createMarkupFilter()
  const kept = text.split('\n').map((line) => filter.feed(line)).filter((line) => line.trim())
  return { text: kept.join('\n').trim(), error: filter.takeError() }
}

test('识别漏成文字的工具调用标记：整段去掉，只报一次', () => {
  assert.deepEqual(split(DSML_LEAK), { text: '', error: LEAK_ERROR })
  // 标记前面的话留下，块结束之后的话也留下
  assert.equal(split(`我再看一眼。<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="click">\n#5\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>\n好了`).text, '我再看一眼。\n好了')

  const f = createMarkupFilter()
  assert.equal(f.takeError(), null, '没有标记时不报错')
  assert.equal(f.feed('<function_calls>'), '')
  assert.equal(f.inside, true)
  assert.equal(f.feed('click #5'), '', '夹在块中间、长得像指令的行也去掉')
  assert.equal(f.feed('</function_calls>'), '')
  assert.equal(f.inside, false)
  assert.equal(f.feed('click #5'), 'click #5', '块结束之后的行原样返回')
  assert.equal(f.takeError(), '把工具调用标记写成了文字（<function_calls>），没有执行')
  assert.equal(f.takeError(), null, '只报一次')
})

test('识别漏成文字的工具调用标记：一行写完的、没有外层包裹的、其它厂商的写法', () => {
  const one = createMarkupFilter()
  assert.equal(one.feed('<tool_call>{"name":"click","arguments":{"target":"#5"}}</tool_call>'), '')
  assert.equal(one.inside, false, '开头和结尾在同一行，后面的行不受影响')
  // 没有外层包裹的 invoke，参数值跨行
  assert.equal(split('<invoke name="type">\n<parameter name="text">hello\nworld</parameter>\n</invoke>\nok').text, 'ok')
  for (const s of [
    '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>click',
    '<|python_tag|>{"name":"click"}',
    '[TOOL_CALLS] [{"name":"click"}]',
    '<|tool_calls_section_begin|>',
    '<｜DSML｜function_calls>',
    '<|DSML|invoke name="x">',
    '</｜｜DSML｜｜ invoke>',
  ]) assert.ok(split(s).error, s)
})

test('普通的话不会被当成标记', () => {
  for (const s of ['x < 5 and y > 3', '<b>bold</b> text', '计数是 1 <— 已经变了', 'I will call the tool now', 'use the invoke button', '列表里有 [TOOL_CALLS] 这个词']) {
    assert.deepEqual(split(s), { text: s, error: null }, s)
  }
})

test('推理标签里的内容不念，也不算格式错误（实测 deepseek-flash：单独一行 <analysis>）', () => {
  assert.deepEqual(split('<analysis>\nThe list is at the bottom.\nclick #5\n</analysis>\n好了'), { text: '好了', error: null })
  // 一行写完的
  assert.deepEqual(split('<think>先点按钮</think>好的'), { text: '好的', error: null })
  assert.deepEqual(split('<analysis>'), { text: '', error: null })
})
