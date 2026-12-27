import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ACTS, actsText } from './acts.mjs'
import { parseCommand, screenRules } from '../models/dialects/screen.mjs'
import { Hands } from '../screen/hands.mjs'
import { Ink } from '../screen/ink.mjs'

const all = ACTS.flatMap(({ acts }) => acts)
/** 照着“怎么写”填一个真的写法出来。 */
const example = (write) => write.split('|')[0].includes(' ') || !write.includes('|')
  ? fill(write)
  : fill(`${write.split('|')[0]} ${write.split(' ').slice(1).join(' ')}`)
const fill = (write) => write
  .replace(/^(\S+)/, (w) => w.split('|')[0])
  .replace('<up|down|left|right>', 'down').replace('<0 到 100|up|down|mute|unmute>', '40')
  .replace(/<目标>/g, '"保存" 812,440').replace(/<毫秒>/g, '600').replace(/<像素>/g, '500').replace(/<键>/g, 'space').replace(/<值>/g, 'on')
  .replace(/<名字>（<凭什么>）、……/, '甲（最便宜）').replace(/\s*\[几下\]/, ' 2').replace(/\s*\["<标签>"\]/, ' "标签"').replace(/[[\]]/g, '')
  .replace(/x,y/g, () => `${100 + (n += 17)},${200 + n}`).replace(/"<[^">]*>"/g, '"字"')
let n = 0

test('每一种动作：照标准写出来，读成的就是它，手里也真有这一样', () => {
  for (const act of all) {
    const line = example(act.write), command = parseCommand(line)
    assert.equal(command?.verb, act.verb, `${line} 读成了 ${JSON.stringify(command)}`)
    for (const [key, value] of Object.entries(act.as ?? {})) assert.equal(command[key], value, `${line} 的 ${key}`)
    if (!['pick', 'done', 'none'].includes(act.verb)) assert.equal([Hands, Ink].filter((c) => typeof c.prototype[`_${act.verb}`] === 'function').length, 1, `手里要有、而且只有一个 _${act.verb}`)
  }
})

test('写成别的叫法也认，认成的和标准写法一样', () => {
  for (const act of all) for (const word of act.words ?? []) {
    const line = example(act.write), other = line.replace(/^\S+/, word)
    const { line: _, ...want } = parseCommand(line), { line: __, ...got } = parseCommand(other)
    assert.deepEqual(got, want, `${other} 和 ${line} 读得不一样`)
  }
})

test('一个词只属于一种动作（同一个动作可以有两种写法；hold 又能按住一样东西、又能按住一个键）', () => {
  const seen = new Map()
  for (const act of all) for (const word of [...act.write.split(' ')[0].split('|'), ...(act.words ?? [])]) {
    if (seen.has(word) && word !== 'hold') assert.equal(seen.get(word), act.verb, `${word} 写了两遍`)
    seen.set(word, act.verb)
  }
})

test('鼠标的动作前面都能加按住的键；键盘的不能', () => {
  for (const act of ACTS[0].acts.filter((a) => a.held)) assert.deepEqual(parseCommand(`cmd+shift+${example(act.write)}`).modifiers, ['command', 'shift'], act.write)
  assert.notDeepEqual(parseCommand('cmd+type "字"')?.modifiers, ['command'])
})

test('一样的接着点：后面跟任一种点法，按着键的也行；没写怎么点就是点一下；打字、拖动不行', () => {
  const chase = (rest) => { const { verb, act, target, error } = parseCommand(`chase ${rest}`); return error ? 'bad' : [verb, act.verb, act.count, act.button, act.modifiers, target.name] }
  assert.deepEqual(chase('click [亮着的灯] 812,440'), ['chase', 'click', 1, 'left', undefined, '亮着的灯'])
  assert.deepEqual(chase('[亮着的灯] 812,440'), ['chase', 'click', 1, 'left', undefined, '亮着的灯'])
  assert.deepEqual(chase('double_click [亮着的灯] 812,440'), ['chase', 'click', 2, 'left', undefined, '亮着的灯'])
  assert.deepEqual(chase('shift+click [亮着的灯] 812,440'), ['chase', 'click', 1, 'left', ['shift'], '亮着的灯'])
  assert.equal(parseCommand('chase hold [亮着的灯] 812,440 900').act.ms, 900)
  for (const no of ['type "字"', 'drag "甲" to "乙"', '']) assert.equal(chase(no), 'bad', no)
})

test('给模型看的说明里，标准里的每一种都在', () => {
  const rules = screenRules()
  assert.ok(rules.includes(actsText()))
  for (const act of all) assert.ok(rules.includes(act.write), act.write)
})

test('文档照着这张表写的：一种都不少', () => {
  const doc = readFileSync(new URL('../../docs/dev/acts.md', import.meta.url), 'utf8')
  for (const act of all) assert.ok(doc.includes(`\`${act.write.replaceAll('|', '\\|')}\``) || doc.includes(`\`${act.write}\``), `docs/dev/acts.md 里没有 ${act.write}`)
})
