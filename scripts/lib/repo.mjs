/** 打包和检查的 Node 脚本公用的：仓库在哪儿、产品叫什么、应用里带哪一版 Node。shell 那边是 common.sh。 */
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(import.meta.dirname, '../..')

/** 这个文件是不是被直接运行的。不用 import.meta.main：24.2 以前没有它，脚本会一声不吭地什么都不做，还算成功。 */
export const isMain = (meta) => Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(meta.url)

/** 产品的名字、标识、版本，只写在 packaging/product.json。 */
export const readProduct = (file = resolve(ROOT, 'packaging/product.json')) => JSON.parse(readFileSync(file, 'utf8'))

/** packaging/node.lock：{ version, file, sha256 } */
export function readNodeLock(file = resolve(ROOT, 'packaging/node.lock')) {
  return Object.fromEntries([...readFileSync(file, 'utf8').matchAll(/^(\w+)=(\S+)$/gm)].map(([, key, value]) => [key, value]))
}
