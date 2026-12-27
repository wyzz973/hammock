import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { VOICE_CONNECTORS } from './voice/index.mjs'

/** host/ 的结构：哪一层能用哪一层。只解析、不执行。 */
const ROOT = resolve(import.meta.dirname, '..')
const LAYERS = [ // [层, 哪些文件, 能用哪几层]；前面的先认，'*' 是都能用
  ['app', /^host\/(server\.mjs$|app\/)|^app\/host\//, '*'], // 装配：只有这一层认识所有部件
  ['http', /^host\/http\//, 'lib core settings'], // 本机网页：只有点击精度测试
  ['settings', /^host\/settings\//, 'lib core'], // 设置、密钥、连接
  ['lib', /^host\/lib\//, ''], // 轨迹
  ['native', /^host\/native\//, 'lib core settings'], // 和驱动说话、权限
  ['shell', /^host\/shell\//, 'lib core settings'], // 和胶囊说话
  ['actions', /^host\/actions\//, 'lib core'], // 照名字找目标、确认、短口令
  ['models', /^host\/models\//, 'lib core settings'], // 各家模型怎么接、怎么说
  ['screen', /^host\/screen\//, 'lib core settings models native actions'], // 看整块屏、一步一步做
  ['hearing', /^host\/voice\/hearing\//, 'lib core'], // 听到的字怎么拼、怎么写对
  ['connectors', /^host\/voice\/connectors\//, 'lib core settings models hearing'], // 各家听写、实时对话怎么接
  ['voice', /^host\/voice\//, 'lib core settings models native shell hearing connectors'], // 听写、实时对话
  ['core', /^host\/core\//, ''], // 约定和到处用的小东西
]
// 不进包的（和 scripts/build-app.sh 不带的是同一批）不管
const APART = /\.test\.mjs$|(^|\/)(test|testing|tools|fixtures)\/|(^|\/)(testing|cli)\.mjs$/
const list = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${dir}/${e.name}`) : [`${dir}/${e.name}`]))
const files = [...list('host'), ...list('app/host')].filter((f) => f.endsWith('.mjs') && !APART.test(f))
const PARSE = 'const vm=require("node:vm"),fs=require("node:fs");console.log(JSON.stringify(JSON.parse(process.argv[1]).map((f)=>[f,new vm.SourceTextModule(fs.readFileSync(f,"utf8"),{identifier:f}).moduleRequests.map((r)=>r.specifier)])))'
const parsed = JSON.parse(execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '-e', PARSE, JSON.stringify(files)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 24 }))
const uses = new Map(parsed.map(([f, specs]) => [f, specs.filter((s) => s.startsWith('.')).map((s) => posix.join(posix.dirname(f), s))]))
const layerOf = (f) => LAYERS.find(([, re]) => re.test(f)) ?? []

test('每个文件都有自己的层', () => assert.deepEqual(files.filter((f) => !layerOf(f)[0]), []))

test('没有越层的 import', () => {
  const over = []
  for (const [f, deps] of uses) for (const d of deps) {
    const [mine, , may] = layerOf(f), [its] = layerOf(d)
    if (mine !== its && may !== '*' && !may.split(' ').includes(its)) over.push(`${f} → ${d}`)
  }
  assert.deepEqual(over, [])
})

test('没有循环 import', () => {
  const state = new Map(), found = []
  const walk = (f, path) => {
    if (state.get(f) === 'done') return
    if (state.get(f) === 'open') { found.push([...path.slice(path.indexOf(f)), f].join(' → ')); return }
    state.set(f, 'open')
    for (const d of uses.get(f) ?? []) walk(d, [...path, f])
    state.set(f, 'done')
  }
  files.forEach((f) => walk(f, []))
  assert.deepEqual(found, [])
})

test('写成字符串的路径都指得到文件', () => { // check-bundle.mjs 只认 import 语句，动态拼的它看不见
  const lost = []
  for (const f of files) {
    const src = readFileSync(join(ROOT, f), 'utf8')
    const paths = [
      ...[...src.matchAll(/(['"`])((?:host|app)\/[\w./-]+)\1/g)].map((m) => m[2]),
      ...[...src.matchAll(/(?:new URL|\bimport)\('(\.{1,2}\/[^']*)'/g)].map((m) => posix.join(posix.dirname(f), m[1])),
    ]
    for (const p of paths) if (!existsSync(join(ROOT, p))) lost.push(`${f}: ${p}`)
  }
  assert.deepEqual(lost, [])
})

test('从入口走不到的，一个都不留', () => {
  // 用到才载的：写成 import('…') 的，和语音那边按名字拼出来的（host/voice/index.mjs 的 VOICE_CONNECTORS）
  const later = (f) => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/import\('(\.{1,2}\/[^']+\.mjs)'\)/g)].map((m) => posix.join(posix.dirname(f), m[1]))
  const byName = VOICE_CONNECTORS.map((name) => `host/voice/connectors/${name}.mjs`)
  const seen = new Set(), next = ['host/server.mjs', 'app/host/entry.mjs', 'app/host/settings.mjs']
  while (next.length) {
    const f = next.pop()
    if (seen.has(f)) continue
    seen.add(f)
    next.push(...(uses.get(f) ?? []), ...later(f), ...(f === 'host/voice/index.mjs' ? byName : []))
  }
  assert.deepEqual(files.filter((f) => !seen.has(f)), [])
})
