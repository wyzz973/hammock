# host：主机

真正干活的那个程序：听到的话变成要做的事，看屏幕，问模型，一步一步动手，该确认的拦下来。Node 24.5 以上，零依赖，不用编。

## 两个入口

| 入口 | 谁用 | 不一样在哪 |
|---|---|---|
| `host/server.mjs` | 从仓库里起：`scripts/try-hammock.sh`、测试、测量台 | 认换模块的环境变量（`host/app/hooks.mjs`），能换上假的语音、假的屏幕、照脚本说话的模型 |
| `app/host/entry.mjs` | 应用包里，启动器起它 | 那些变量一律不认；启动器一走，它也退 |

两个最后都走到 `host/app/main.mjs`：读设置，起外壳、音频进程、驱动，把它们接起来。

设置命令 `app/host/settings.mjs` 是另外一个小进程，主机没起来也能用，逻辑在 `host/settings/`。

## 从哪儿看起

| 想知道 | 看 |
|---|---|
| 分几层、谁能用谁、每个目录管什么 | [架构文档第 5 节](../docs/ARCHITECTURE.md)。`host/structure.test.mjs` 守着 |
| 一句话怎么变成鼠标动一下 | [架构文档第 3 节](../docs/ARCHITECTURE.md)，代码从 `host/screen/session.mjs` 看起 |
| 模块之间交换什么数据 | `host/core/contract.mjs`。改之前先读它 |
| 看屏幕、动手、提示词、规则 | [docs/dev/screen.md](../docs/dev/screen.md)；每一种动作在 `host/core/acts.mjs` |
| 哪些事要先问、怎么拦 | `host/actions/gate.mjs` |
| 换一家模型 | [架构文档第 7.5 节](../docs/ARCHITECTURE.md)，`host/models/` |
| 换一家听写、实时对话 | [voice/README.md](voice/README.md) |
| 有哪些设置、环境变量 | [约定第 5 节](../docs/dev/product-contract.md)，`host/settings/choices.mjs` |
| 一次任务的时间花在哪 | 轨迹 `~/.local/state/hammock/traces/`，事件名在 `host/lib/trace.mjs` 的开头 |

测试：`scripts/test.sh host`。只跑几份的隔离写法，和用假的外壳、假的屏幕跑一整套，都在[开发文档](../docs/dev/README.md)里。
