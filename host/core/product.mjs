import { readFileSync } from 'node:fs'

const product = JSON.parse(readFileSync(new URL('../../packaging/product.json', import.meta.url), 'utf8'))

/** 这个应用叫什么，给用户看的话里用。启动器起主机时会带上；从仓库里起的，用 packaging/product.json 里写的那个。 */
export const PRODUCT_NAME = process.env.HAMMOCK_PRODUCT_NAME || product.name

/** 启动器的包标识：它的窗口主机不看。改名以前的那个应用也算，同一台 Mac 上可能还装着、开着。 */
export const LAUNCHER_BUNDLE_IDS = [product.bundleIds.app, 'ai.skydive.app']
