#!/usr/bin/env node
/**
 * 把 scene.html 和设置页的样张导成 README 用的图。要 img2webp、cwebp（brew install webp）。
 *
 *   node docs/ux/readme/render.mjs [--frames 只出几帧来看的目录]
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Browser } from '../../../bench/screen/browser.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)), W = 1200, H = 720, SECONDS = 8, FPS = 20, SCENES = ['draw', 'confirm', 'models', 'privacy']
const look = process.argv.includes('--frames') ? process.argv[process.argv.indexOf('--frames') + 1] : null
const work = await mkdtemp(join(tmpdir(), 'hammock-readme-'))
const browser = await Browser.launch({ width: W, height: H, scale: 1 })
try {
  const open = async (scene) => {
    const page = await browser.newPage({ root: dirname(HERE), path: `/readme/scene.html?scene=${scene}` })
    await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    await page.evaluate(async () => { const i = new Image(); i.src = '../setup/设置.jpg'; await i.decode() }) // 底图读完再拍
    if (page.errors.length) throw new Error(page.errors.join('\n'))
    return page
  }
  const shoot = async (page) => (await page.send('Page.captureScreenshot', { format: 'png' })).data
  const demo = await open('demo')
  const frame = async (t) => { await demo.evaluate((x) => { at(x) }, t); return shoot(demo) }
  if (look) {
    await mkdir(look, { recursive: true })
    for (const t of [0, 1.5, 2.6, 3.2, 4.2, 4.8, 6, 7.5]) await writeFile(join(look, `demo-${t}.png`), await frame(t), 'base64')
    for (const scene of SCENES) await writeFile(join(look, `${scene}.png`), await shoot(await open(scene)), 'base64')
  } else {
    // 一样的画面并成一帧，停着的那几段不占地方
    const frames = []
    for (let i = 0; i < SECONDS * FPS; i++) {
      const data = await frame(i / FPS), last = frames.at(-1)
      if (last?.data === data) last.ms += 1000 / FPS
      else frames.push({ data, ms: 1000 / FPS })
    }
    const args = ['-loop', '0', '-lossy', '-q', '72', '-m', '6']
    for (const [i, { data, ms }] of frames.entries()) {
      const file = join(work, `${String(i).padStart(4, '0')}.png`)
      await writeFile(file, data, 'base64')
      args.push('-d', String(ms), file)
    }
    execFileSync('img2webp', [...args, '-o', join(HERE, 'demo.webp')], { stdio: 'ignore' })
    for (const scene of SCENES) {
      const file = join(work, `${scene}.png`)
      await writeFile(file, await shoot(await open(scene)), 'base64')
      execFileSync('cwebp', ['-quiet', '-q', '86', file, '-o', join(HERE, `${scene}.webp`)])
    }
  }
} finally {
  await browser.close()
  await rm(work, { recursive: true, force: true })
}
