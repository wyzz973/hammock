import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { atLoad, cleanEnvironment, today } from './testing/today.mjs'

/** 设置读出来的、每一项取成的，都要和标准答案（testing/today.json）一样：旧文件里多出来的键照旧带着，不报错。 */
const before = JSON.parse(await readFile(new URL('./testing/today.json', import.meta.url), 'utf8'))
const dir = await mkdtemp(join(tmpdir(), 'hammock-config-today-'))
after(() => rm(dir, { recursive: true, force: true }))
cleanEnvironment()

const places = await atLoad((n) => import(`./paths.mjs?n=${n}`))
process.env.HAMMOCK_CONFIG_DIR = dir
const all = Object.assign({}, ...(await Promise.all(['paths', 'native', 'choices', 'store'].map((f) => import(`./${f}.mjs`)))))
const now = { ...places, ...(await today(all)) }

for (const part of ['位置', '定死的值']) test(`和标准答案一样：${part}`, () => assert.deepEqual(now[part], before[part]))
for (const [name, want] of Object.entries(before['样例'])) {
  if (!name.startsWith('坏的')) test(`和标准答案一样：${name}`, () => assert.deepEqual(now['样例'][name], want))
}

/** 文件坏了、又没有备份时，决定“发给谁”的三项从严，别的照旧用缺省值。 */
for (const [name, want] of Object.entries(before['样例']).filter(([name]) => name.startsWith('坏的'))) {
  test(`${name}：只有“发给谁”的从严`, () => {
    const strict = structuredClone(want)
    Object.assign(strict['读出来'], { voiceProfile: 'on-device', screenCarefulProfile: 'off', screenStandbyProfile: 'off' })
    // 环境变量定死的照旧听环境变量的
    for (const [at, got] of Object.entries(strict['取成'])) if (at !== '全定死') Object.assign(got, { voiceProfile: 'on-device', screenCareful: [null, null] })
    assert.deepEqual(now['样例'][name], strict)
  })
}
