import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StubNative } from '../screen/testing/stub.mjs'
import { installedApps, overhear } from './overhear.mjs'

const settled = () => new Promise((r) => setTimeout(r, 5))

test('会话看一眼：窗口标题、应用名、控件的名字、认出来的字给听写；输入框里的内容不给；结果原样给会话', async () => {
  const raw = new StubNative()
  raw.lines = [{ text: '季度复盘', bounds: [0, 0, 10, 10] }]
  const hints = []
  const native = overhear(raw, (names) => hints.push(names))
  const look = await native.request('lookScreen', { image: false })
  assert.equal(look.front.title, '第一页')
  const front = await native.request('frontElements', { maxElements: 250 })
  assert.equal(front.elements.length, 4)
  await native.request('screenText', {})
  await settled()
  assert.deepEqual(hints, [['第一页', '示例', '第一页', '示例', '新闻', '浏览器'], ['第一页', '保存', '删除', '标题', '置顶', '昨天修改'], ['季度复盘']])
  assert.ok(!hints.flat().includes('周报'))
  assert.deepEqual(raw.calls.map((c) => c.method), ['lookScreen', 'frontElements', 'screenText'], '不多问')
})

test('看到的一样就不重复给；变了再给', async () => {
  const raw = new StubNative()
  const hints = []
  const native = overhear(raw, (names) => hints.push(names))
  for (let i = 0; i < 5; i++) await native.request('lookScreen', {})
  await settled()
  assert.equal(hints.length, 1)
  raw.front.title = '第二页'
  await native.request('lookScreen', {})
  await settled()
  assert.equal(hints.length, 2)
})

test('打过的字、打开过的应用也算；装着的应用每次都跟在后面', async () => {
  const hints = []
  const native = overhear(new StubNative(), (names) => hints.push(names), { apps: Promise.resolve(['无边记', 'Freeform']) })
  await settled()
  await native.request('screenInput', { do: 'type', text: '陆知遥' })
  await native.request('screenInput', { do: 'click', x: 1, y: 1 })
  await native.request('openForward', { app: '日历' })
  assert.deepEqual(hints, [['无边记', 'Freeform'], ['陆知遥', '无边记', 'Freeform'], ['日历', '无边记', 'Freeform']])
})

test('驱动出错：照样抛给会话，听写这边不出声；别的方法和字段原样，私有字段也认得', async () => {
  class Client {
    #n = 0
    features = ['screen']
    async request() { throw new Error('坏了') }
    count() { return ++this.#n }
    get total() { return this.#n }
  }
  const native = overhear(new Client(), () => { throw new Error('不该叫到') }, { apps: Promise.reject(new Error('问不到')) })
  await assert.rejects(native.request('lookScreen', {}), /坏了/)
  assert.equal(native.count(), 1)
  assert.equal(native.total, 1)
  assert.deepEqual(native.features, ['screen'])
  await settled()
})

test('装着的应用：显示的名字和文件名都要；应用里面套着的、别处的不要；问不到是空的', async () => {
  const out = [
    '/System/Applications/Freeform.app   kMDItemDisplayName = 无边记',
    '/Applications/Xcode.app   kMDItemDisplayName = Xcode.app',
    '/Applications/Xcode.app/Contents/Applications/Instruments.app   kMDItemDisplayName = Instruments',
    '/Users/someone/Applications/小工具.app   kMDItemDisplayName = (null)',
    '/System/Library/CoreServices/Finder.app   kMDItemDisplayName = 访达',
    '/System/Library/CoreServices/Dock.app   kMDItemDisplayName = 程序坞',
    '/Users/someone/Desktop/build/Test.app   kMDItemDisplayName = Test', '',
  ].join('\n')
  assert.deepEqual(await installedApps({ run: (file, args, o, done) => done(null, out) }), ['无边记', 'Freeform', 'Xcode', '小工具', '访达', 'Finder'])
  assert.deepEqual(await installedApps({ run: (file, args, o, done) => done(new Error('没有这个命令')) }), [])
})
