/** 主机要用到的位置：仓库（或者应用包）里的，和用户的设置目录。 */
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
/** 驱动。应用包里由启动器用 HAMMOCK_HELPER_PATH 指过去；从仓库里起的缺省用 scripts/build-driver.sh 编的那一份，也可以拿它换成别处的。 */
export const HELPER_EXECUTABLE = process.env.HAMMOCK_HELPER_PATH || resolve(REPO_ROOT, 'driver/bin/Hammock Driver.app/Contents/MacOS/hammock-driver')

/** 设置目录。测试和测量台可以用 HAMMOCK_CONFIG_DIR 指向一份临时配置，不碰用户的真实配置。 */
const settingsDir = (env = process.env) => env.HAMMOCK_CONFIG_DIR || join(homedir(), '.config', 'hammock')
export const configPath = (env = process.env) => join(settingsDir(env), 'config.json')
/** 外壳自己存的：召唤键、动画、胶囊的位置。这边只读。 */
export const shellPath = (env = process.env) => join(settingsDir(env), 'shell.json')
/** 用户自己接的服务和模型。 */
export const modelsPath = (env = process.env) => join(settingsDir(env), 'models.json')
/** 设置里填的密钥。没设 HAMMOCK_CONFIG_DIR、只把 HAMMOCK_SECRETS_FILE 指到别处的，跟着它走：测试靠它和本机隔开。 */
export const credentialsPath = (env = process.env) =>
  join(!env.HAMMOCK_CONFIG_DIR && env.HAMMOCK_SECRETS_FILE ? dirname(env.HAMMOCK_SECRETS_FILE) : settingsDir(env), 'credentials.json')

/** 改名以前的设置目录，只用来把那时候的设置带过来（old-settings.mjs）。设置、密钥指到别处去了的，和家目录里的两不相干，是 null。 */
export const oldSettingsDir = (env = process.env) => (env.HAMMOCK_CONFIG_DIR || env.HAMMOCK_SECRETS_FILE ? null : join(homedir(), '.config', 'skydive'))

export const CONFIG_PATH = configPath()
