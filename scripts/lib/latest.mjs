/**
 * 发版时和安装映像一起放上去的 latest.json：应用每天看一眼它，知道有没有新版本。
 *
 *   node scripts/lib/latest.mjs <安装映像> <提交号> [更新说明的文件]
 *
 * 应用只比 build，它每发一版加一；比 version 会在“1.10 和 1.9 哪个新”上出错。
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { isMain, readProduct } from './repo.mjs'

/** 发布页和下载地址按 GitHub Releases 的规矩拼。没写仓库在哪儿时是 null：试打的那份不需要。 */
export function latest(dmg, { commit, notes = '', product = readProduct() }) {
  const image = readFileSync(dmg), { name, version, build, minimumSystem, repository } = product
  return {
    name, version, build, minimumSystem, architecture: 'arm64',
    page: repository ? `${repository}/releases/tag/v${version}` : null,
    download: repository ? `${repository}/releases/download/v${version}/${basename(dmg)}` : null,
    sha256: createHash('sha256').update(image).digest('hex'), size: image.length,
    commit, notes: notes.trim(),
  }
}

if (isMain(import.meta)) {
  const [dmg, commit, notes] = process.argv.slice(2)
  console.log(JSON.stringify(latest(dmg, { commit, notes: notes ? readFileSync(notes, 'utf8') : '' }), null, 2))
}
