# Skydive

在 macOS 上做实时 computer use：你说话或打字，它在你眼前的桌面上操作应用，默认不占用你的真实鼠标，并且不绑定模型厂商。目标是达到并超过 OpenAI Skydive 这一类产品的体验。

![整体架构](docs/diagrams/architecture-overview.svg)

## 现在的状态

**目标架构还没有实现。** 上图和 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 描述的是设计稿。

**现在能运行的**是一套拷贝自 DeepSeek Harness（下称 DSH）的回合制 computer use：

- 一个聊天窗口，你输入任务，模型写一段 TypeScript 程序去操作应用，执行完看结果再写下一段。
- 默认在后台操作目标应用：读无障碍树、把点击和按键只发给目标窗口，不移动你的鼠标、不抢焦点。
- 目标窗口上有虚拟光标和发光边框，示意它正在操作哪里。
- 模型用 DeepSeek 的 `deepseek-flash`，走 OpenAI 兼容接口。

从现状到目标要改什么，见架构文档第 9 节。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 目标架构：四个部件、六条不变量、一个节拍怎么走、现有代码的去向 |
| [reports/开源 Skydive 类项目架构调研.md](reports/开源%20Skydive%20类项目架构调研.md) | 开源同类项目是怎么做的，哪些零件可借、哪些路线已被证伪 |
| [research_notes/](research_notes) | 上面那份报告的五份原始调研笔记 |

## 目录

| 路径 | 是什么 |
|---|---|
| `host/` | Node 写的本机服务：模型调用循环、执行模型写的程序、应用授权、本机 HTTP 接口 |
| `ui/` | 聊天与设置界面，由 `host/` 提供 |
| `dsh-native/cua-macos/` | Swift 写的原生 helper：读无障碍树、截图、输入派发。持有系统权限的就是它 |
| `dsh-native/cua-animations/` | 虚拟光标和窗口边框的动画进程 |
| `dsh-native/desktop-shell/` | 包住聊天界面的桌面窗口 |
| `dsh-native/vision-ocr/` | 给不支持图像的模型用的本机文字识别小工具 |
| `dsh-native/bin/` | 上面几样构建好的产物，运行时用的是这里的文件。不进版本库 |
| `scripts/` | 构建、签名、启动脚本 |
| `docs/` | 架构文档和图 |

## 运行

需要 macOS 14 或更新、Xcode 命令行工具，以及较新的 Node（代码用到了 `node:module` 的 `stripTypeScriptTypes`，开发时用的是 v26）。新检出的仓库先完成下面“重新构建”一节。

```bash
./scripts/start-dsh.sh
```

这个脚本会启动本机服务（默认 `127.0.0.1:3947`）并打开桌面窗口。之后：

1. 在设置页填入 DeepSeek 的 API Key，或者启动前设置环境变量 `DEEPSEEK_API_KEY`。
2. 按设置页的引导，给 helper 授予“辅助功能”和“屏幕录制”两项系统权限。
3. 回到对话页输入任务。它第一次操作某个应用时会先问你是否允许。

设置保存在 `~/.config/skydive/`。

| 环境变量 | 作用 | 默认值 |
|---|---|---|
| `DEEPSEEK_API_KEY` | 模型接口的密钥 | 无 |
| `DEEPSEEK_BASE_URL` | 模型接口地址 | `https://api.deepseek.com/v1` |
| `SKYDIVE_PORT` | 本机服务端口 | `3947` |
| `SKYDIVE_NODE` | Node 可执行文件的路径 | 脚本里写死的路径，找不到时用 `PATH` 里的 `node` |
| `SKYDIVE_REPO_ROOT` | 桌面窗口用来找到本仓库的路径 | 桌面壳源码里写死的路径 |

**换一台机器前要注意：** `scripts/start-dsh.sh` 和 `dsh-native/desktop-shell/main.swift` 里有写死的本机绝对路径，需要改掉或用上表的环境变量覆盖。

## 重新构建

`dsh-native/bin/` 是构建产物，不进版本库。新检出的仓库要先按下面的步骤全部构建一遍，之后只有改了原生代码才需要重新构建。

**原生 helper**

```bash
swift build -c release --package-path dsh-native/cua-macos --build-path dsh-native/.build-macos
```

```bash
./scripts/stage-dsh-app.sh
```

```bash
./scripts/sign-dsh-app.sh
```

第一次签名前先运行一次 `./scripts/setup-signing.sh`，它会在 `~/.skydive-keys/` 生成一张本机专用的签名证书。helper 始终用这张证书签名，这样重新构建后通常不需要重新授予系统权限。

**动画进程**

```bash
swift build -c release --package-path dsh-native/cua-animations --build-path dsh-native/.build-animations
```

目前没有把产物放到位的脚本，需要手动做两件事：

- 把 `dsh-native/.build-animations/release/dsh-cua-animator` 复制到 `dsh-native/bin/animator/`。
- 把 `window-border/Border.metal` 里的 `#include "BorderColor.h"` 替换成 `BorderColor.h` 的内容，存为 `dsh-native/bin/animator/WindowBorder.metal`。

**桌面窗口**

```bash
./scripts/build-desktop-shell.sh
```

**文字识别小工具**

```bash
xcrun swiftc -O dsh-native/vision-ocr/main.swift -o dsh-native/bin/skydive-vision-ocr
```

## 已知问题

- **本机接口没有鉴权。** 本机服务没有校验请求来源，而它能操控电脑。只在自己的机器上开发使用，不要暴露端口。
- **执行模型写的程序没有真正隔离。** 现在用的是 `node:vm`，它不是安全边界，而屏幕上的内容可能诱导模型。
- **没有高危动作确认。** 发送、删除、支付之前不会停下来问你。
- **没有急停快捷键。** 只能点界面上的停止按钮。
- **界面和提示词里还是 DeepSeek Harness 的名字。**
- **测试还没有在本仓库的目录布局下验证过。** `dsh-native/cua-macos/tests/` 里有从 DSH 带过来的单元测试和需要系统权限的端到端测试。

## 来源与许可

- `host/` 和 `ui/` 按 DSH 的行为移植而来，`dsh-native/` 下的原生代码拷贝自 DSH。DSH 的主仓库是 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)，以 MIT 许可发布，许可声明在 `dsh-native/LICENSE.deepseek-harness`。
- DSH 的原生 helper 改写自 [trycua/cua](https://github.com/trycua/cua) 的 Cua Driver（MIT），许可声明在 `dsh-native/cua-macos/LICENSE.cua-driver`，改写了哪些文件记录在 `dsh-native/cua-macos/upstream.json`。
- 应用图标改自 Lucide 的图标（ISC），声明在 `dsh-native/cua-macos/LICENSE.computer-use-icon`。

**本仓库自己还没有 `LICENSE` 文件。** 自有部分以什么许可发布尚未决定。
