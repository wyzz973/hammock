# 成熟开源桌面 computer-use 框架/驱动：perceive→decide→act 循环架构与实时化进展（截至 2026-12-20）

> 说明
> - 取证方式：对每个仓库做 `git clone --depth 1` 后只读源码（未运行、未构建任何代码），并用 GitHub API 读取 PR / issue / discussion。star 数与日期均为 2026-12-20 通过 GitHub API 读到的值。
> - 标注约定：**【代码】** = 我在源码里亲自读到（给出文件路径）；**【文档】** = 只在 README / docs / changelog 里看到；**【PR 自述】** = PR / issue 作者自己报告的测量值，未经第三方复核。
> - 源码链接均为固定 commit 的 permalink（克隆时的 HEAD）。
> - 关于 OpenAI Skydive 本身的数字（17x–26x、~2 min vs ~11 min）来自任务背景，本笔记未做独立核实。
> - 最终入选 6 个主项目 + 3 个次要项目；Open Interpreter / 01 / browser-use 主仓被排除，原因见第 1 节。

---

## 1. 身份：哪些项目还活着、成熟度如何（Identity）

### Takeaway
仍在高频迭代、且对 Skydive 类产品最有参考价值的只有三个「驱动层」项目：**trycua/cua 的 Rust `cua-driver`**（一天多个版本）、**vercel-labs/agent-desktop**、**openclaw/Peekaboo**；传统「截图循环型 agent 框架」要么已归档（UI-TARS-desktop）、要么停更两个月（UFO）、要么主线转成了托管别家 harness 的桌面壳（Agent S）。Open Interpreter 已经变成 Codex 分叉的编码 agent，不再是桌面 computer-use 运行时。

### Cited Findings

**主项目**

| 项目 | Stars | 最近 push | License | 主语言 | 平台 | 状态 |
|---|---|---|---|---|---|---|
| trycua/cua（`libs/cua-driver/rust`） | 36,474 | 2026-12-20 | MIT（driver）；Spaces app 为 FSL-1.1-MIT | Rust | macOS / Windows / Linux(X11, 部分 Wayland) | 极活跃，`cua-driver-rs` 0.80.1（2026-12-20） |
| deepseek-ai/deepseek-harness（`packages/computer-use`） | 297,783 | 2026-12-17 | MIT | TypeScript + Swift/.NET helper | macOS / Windows | 活跃；issues 关闭，仅 discussions |
| openclaw/Peekaboo（原 steipete/Peekaboo，API 已重定向） | 5,645 | 2026-12-19 | MIT | Swift | 仅 macOS 15+ | 活跃，4.9.12（2026-12-13） |
| vercel-labs/agent-desktop | 29,318 | 2026-12-20 | Apache-2.0 | Rust | macOS / Windows / Linux | 活跃，1.4.1（2026-12-09），创建于 2026-02-19 |
| simular-ai/Agent-S | 13,260 | 2026-12-19 | Apache-2.0 | Swift（桌面壳）+ Python（`gui_agents`） | macOS / Windows / Linux | 活跃，但近期提交集中在桌面壳 v0.3.x |
| bytedance/UI-TARS-desktop | 39,603 | 2026-10-09 | Apache-2.0 | TypeScript | macOS / Windows | **已归档（archived=true）**，末版 v0.3.1（2026-10-08） |

- 以上 star / pushed_at / license / archived 字段来自 GitHub REST API `repos/<owner>/<repo>`（2026-12-20 查询）— [trycua/cua](https://github.com/trycua/cua)、[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)、[openclaw/Peekaboo](https://github.com/openclaw/Peekaboo)、[vercel-labs/agent-desktop](https://github.com/vercel-labs/agent-desktop)、[simular-ai/Agent-S](https://github.com/simular-ai/Agent-S)、[bytedance/UI-TARS-desktop](https://github.com/bytedance/UI-TARS-desktop)
- cua-driver 在 2026-12-14 至 12-20 的 7 天内从 0.76.0 发到 0.80.1，共 20 个版本【文档】— [cua-driver CHANGELOG](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/CHANGELOG.md)
- cua 仓库里旧的 Python `cua-agent`（`ComputerAgent` 截图循环 SDK）已标记 **Deprecated**，官方建议「把你自己的 coding agent 通过 MCP 接到 Cua Driver」；`omni` extra 已移除【文档】— [libs/python/agent/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/python/agent/README.md)
- cua README 现在的定位是「Cua Driver gives any agent open-source GUI and browser automation over CLI and MCP」，并写明「Bring your own agent and model」【文档】— [cua README](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/README.md)
- DSH 的 macOS helper 明确写着「adapts selected MIT-licensed Cua Driver behavior」，`THIRD_PARTY_NOTICES.md` 列有 `@trycua/cua-driver`（MIT）【代码/文档】— [cua-macos/native/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/native/README.md)、[THIRD_PARTY_NOTICES.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/THIRD_PARTY_NOTICES.md)
- DSH 另有两个实验包可以直接挂上游 Cua Driver：`computer-use-cua-driver-mcp`（已安装的 `cua-driver` 走 MCP）和 `computer-use-cua-driver-native`【文档】— [docs/subsystems/computer-use.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/computer-use.md)
- Agent S 的 README 更新日志在 2026-11-24 至 11-27 列出的全是桌面应用版本（v0.3.3–v0.3.8，下载链接已到 v0.3.21），其中 v0.3.4 「bundled DeepSeek Harness」；`This Mac` 模式由 Claude Code 或 DeepSeek 驱动【文档】— [Agent-S README](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/README.md)、[app/README.md](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/app/README.md)

**次要项目**

- microsoft/UFO（UFO² 桌面 AgentOS / UFO³ Galaxy）：10,238 stars，MIT，Python，仅 Windows；最近 push 2026-10-30，main 最后提交 2026-10-14 — [microsoft/UFO](https://github.com/microsoft/UFO)
- microsoft/OmniParser（含 `omnitool/`）：25,692 stars，仓库 license CC-BY-4.0，最近 push 2026-11-25（文档类合并）— [microsoft/OmniParser](https://github.com/microsoft/OmniParser)
- iFurySt/open-computer-use：3,309 stars，MIT，Swift，2026-04-17 创建，最近 push 2026-12-13；自述「inspired by OpenAI's Codex Computer Use… non-intrusive CUA can be built on top of Accessibility」，以 MCP 形式提供 — [open-computer-use README](https://github.com/iFurySt/open-computer-use/blob/9cd68cdb86abdf65b547783f0c4255f154ea5d45/README.md)

**排除项及原因**

- openinterpreter/openinterpreter（69,101 stars）现在的描述是「A coding agent for open models…」，仓库是带 `FORK_DELTA.md` 的 OpenAI Codex 分叉（Rust），不再是桌面 computer-use 运行时 — [FORK_DELTA.md](https://github.com/openinterpreter/openinterpreter/blob/60fe0c1209337e5b38000907ee2ea8139923c303/FORK_DELTA.md)
- openinterpreter/01 最后 push 为 2024-11-01，已停更两年 — [openinterpreter/01](https://github.com/openinterpreter/01)
- browser-use 主仓现在定位「Stealth browser infrastructure」；桌面能力在独立的小仓库 `browser-use/macos-harness`（1,035 stars）、`windows-harness`（87 stars）、`ui-harness`（116 stars，2026-12-08 创建，Go，「Chrome and native apps over MCP」）里（GitHub 搜索 API 结果）— [browser-use/macos-harness](https://github.com/browser-use/macos-harness)、[browser-use/ui-harness](https://github.com/browser-use/ui-harness)
- microsoft/magentic-ui 描述为「works across the browser and local file system」、microsoft/fara 为模型仓库，均不属于桌面驱动范围 — [microsoft/magentic-ui](https://github.com/microsoft/magentic-ui)、[microsoft/fara](https://github.com/microsoft/fara)

### Inferences
- 行业重心已经从「框架自带 agent 循环」转到「驱动层 + 自带 harness」：cua 弃用了自己的 agent SDK，agent-desktop 明说「The loop lives in your agent; agent-desktop has no model inside」，Agent S 的桌面壳直接托管 Claude Code / DSH。要做 Skydive 类产品，能借的主要是驱动层，循环得自己写。
- 你手上的 DSH computer-use 栈在血统上是 cua-driver 的一个旧快照的 Swift 改写；上游这一周已经把驱动层往「实时」方向大改（见第 6 节），两者差距在快速拉大。

### Gaps
- GitHub topic `computer-use` 列表里大量 2026-12-14 之后创建的「Skydive 开源替代」仓库（freefall、opensky、DeskDive 等）按任务要求未纳入。
- `amontlabs/lcu`（「Codex computer use, decoupled from the app」，2,651 stars）未读源码。
- browser-use 的三个 harness 小仓库未读源码，只有 Cua Driver Bench 里的第三方对比数据（见第 4 节）。

---

## 2. 感知：截图、连续捕获、AX 树（Perception）

### Takeaway
成熟项目里**没有任何一个把连续视频帧直接喂给模型当默认路径**；主流是「每步一次 AX 树 + 可选单窗口截图」。真正做了「窗口级连续观察」的只有 cua-driver 新的 live 引擎（事件唤醒 + 80 ms 最小周期 + 去重 + 4 帧环），以及两个**只给人看、不进模型**的预览流：DSH `app-cast`（15 fps）和 Peekaboo `capture live`（自适应 fps 的录制工具）。

### Cited Findings

**trycua/cua（cua-driver）**
- 传统观察：`get_window_state(pid, window_id)` 一次返回 AX 树 + 该窗口截图；`get_desktop_state` 才是全屏；树里每个元素带 `element_token`【文档】— [how-cua-driver-works.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/concepts/how-cua-driver-works.mdx)
- live `computer` 的一次 view：截图 `max_image_dimension: 1024`、`tree_format: "both"`、`max_elements` 取默认上限【代码】— [live/program.rs `Turn::observation`](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/program.rs)
- AX 上下文压缩到 `LIMIT = 8_000` 字符；树超过 2,000 字符时先输出一个「Tabs / Headings」大纲（保留原始行号）、压缩缩进、去掉重复的动作目录；大纲里跳过 `is_password` 元素【代码】— [live/context.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/context.rs)
- 文档写明 live 「requests up to 250 accessible elements and returns up to 8,000 characters」，并支持 `{"query":"Total|Amount"}`（只返回匹配行）与 `{"image_only":true}`（跳过 AX 遍历）【文档】— [examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)
- 连续窗口观察的参数：`FALLBACK = 160ms`（采样兜底周期）、`MIN_PERIOD = 80ms`（原生 repaint 事件合并后的最小读取间隔）、`HEARTBEAT = 3s`、`IDLE = 300s`（无新 actor view 5 分钟后结束捕获）、`HISTORY = 4`（内存里只留 4 帧互不相同的连续帧），帧用 SHA-256 去重；注释原文「The event watch only wakes capture, and capture runs only on demand」【代码】— [live/camera.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/camera.rs)
- 单帧上限 `MAX_FRAME_BYTES = 3 * 1024 * 1024`【代码】— [live/mod.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/mod.rs)
- 各平台的 repaint 源：macOS 窗口级 ScreenCaptureKit、Windows 的 Windows Graphics Capture、X11 的 XDamage + XComposite；Wayland 只能采样【文档】— [RFC 9645 文档（docs/rfcs/9645-live-window-observation.md）](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/9645-live-window-observation.md)
- 非 AX 场景有可选的「perception extension」把同一张截图解析成带标签区域（OCR / SoM 类）【文档】— [how-cua-driver-works.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/concepts/how-cua-driver-works.mdx)
- 2026-11-03 加入的 `fast_path`（默认 `off`）：对缓存的目标做「act-time guard」而不是每次动作前重新做全量快照；`on` 模式下每个动作结果带一个小 delta、默认只重读树不截图【代码】— [fast_path/mod.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/fast_path/mod.rs)

**deepseek-ai/deepseek-harness**
- 模型必须显式调用 `getAccessibilityTree()` 才能拿到元素 ID；`getAccessibilityTree({ showDiff: true })` 返回相对上次可比观察的**增量**（`~` 更新行、`+` 插入、`>` 移动子树）【文档】— [cua-macos/README.md「Accessibility tree」](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md)
- 默认 AX 限额：共享层 `maxElements` 默认 2000、`maxDepth` 默认 25；macOS provider 默认 5000 / 50，硬上限 100,000 / 512【代码】— [cua/src/config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/src/config.ts)、[cua-macos/src/index.ts](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/src/index.ts)、[cua-macos/src/ax-limits.ts](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/src/ax-limits.ts)
- 截图只在显式的 window 对象上可用（单窗口），要经过 attachment store 的「image admission」并校验尺寸后才进模型内容；需要模型路由声明支持图像输入【代码】— [cua/src/index.ts（`screenshotStore` 及 `method === 'screenshot'` 分支）](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/src/index.ts)
- `app-cast`：给**用户界面**看的浮动预览，默认 `frameRate: 15`；macOS 上 ScreenCaptureKit 把窗口缩放到预览像素尺寸、Metal blit 到共享纹理；Windows 用 WGC + D3D11。明确写着「The preview adds no tools or images to model context」「Preview frames consume no model tokens」【文档】— [app-cast/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/app-cast/README.md)

**openclaw/Peekaboo**
- 核心循环是 `peekaboo see`：返回带不透明元素 ID 的结构化 UI map（+ 可选截图/标注），「observe the current screen, choose an element from the result, and act on it」【文档】— [Peekaboo README](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/README.md)
- `capture live`：对屏幕/窗口/区域连续采样，变化时用 `--active-fps`（0.5–15），静止时用 `--idle-fps`（0.1–5），`--threshold` 为触发保存的变化百分比，另有 `--heartbeat`、`--highlight-changes`、最长 180 s、默认最多 800 帧；产物是文件（帧 + contact sheet + metadata.json），不是给 agent 循环的流【文档】— [docs/commands/capture.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/commands/capture.md)
- 捕获后端可选 ScreenCaptureKit（`SCScreenshotManager`）或 CoreGraphics，默认 `auto` 先走 classic；文档记录了「第二个进程的 SCK 截图请求会挂起」的问题并为此做了进程级 owner lease【文档】— [docs/engine.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/engine.md)
- agent 模式默认在每个模型回合前注入「desktop context」（前台应用/窗口、光标位置、运行中的应用名、剪贴板预览）【文档】— [docs/commands/agent.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/commands/agent.md)

**vercel-labs/agent-desktop**
- 明确「without screenshots or pixel matching」：读 AX 树返回 JSON，每个可操作元素一个 ref（`@<snapshot_id>:e8`），ref 绑定到产生它的快照；稠密应用先 `snapshot --skeleton` 再 `--root <ref>` 下钻【文档】— [agent-desktop README](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/README.md)

**simular-ai/Agent-S（S3）**
- 每步 `pyautogui.screenshot()` 全屏截图并 LANCZOS 缩放后编码 PNG【代码】— [gui_agents/s3/cli_app.py `run_agent`](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/cli_app.py)
- 坐标由独立的 grounding 模型从自然语言描述生成（`generate_coords`）；文本级定位用 `pytesseract` OCR 出词级框再让 LLM 选词【代码】— [gui_agents/s3/agents/grounding.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/agents/grounding.py)

**bytedance/UI-TARS-desktop**
- 每轮 `operator.screenshot()`；历史中最多保留 `MAX_IMAGE_LENGTH = 5` 张图；坐标因子 `DEFAULT_FACTOR = 1000`【代码】— [sdk/src/GUIAgent.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/sdk/src/GUIAgent.ts)、[shared/src/constants/vlm.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/shared/src/constants/vlm.ts)

**microsoft/UFO、OmniTool**
- UFO 默认 `CONTROL_BACKEND: ["uia"]`（可选 `omniparser`），`INCLUDE_LAST_SCREENSHOT: True`【代码】— [config/ufo/system.yaml](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml)
- OmniTool 每步先调 OmniParser 服务拿 `som_image_base64` + `parsed_content_list` + `screen_info`，再调 LLM；默认只保留最近 2 张图（`only_n_most_recent_images = 2`）【代码】— [omnitool/gradio/loop.py](https://github.com/microsoft/OmniParser/blob/a25511420c0785b4d1b92c0809aabf29cbb01285/omnitool/gradio/loop.py)

### Inferences
- 「连续观察」在成熟项目里被拆成了两条互不相干的管线：**给人看的高帧率像素流**（DSH app-cast、cua 的 `cua://live/preview`、Peekaboo capture）与**给模型看的离散 view**。Skydive 的核心差异恰恰是把第一条管线接到模型输入上；开源里只有 cua 的 `experimental-realtime` 做了这个桥（见第 6 节）。
- cua 的做法值得直接照搬的一点：**原生事件只当唤醒信号，捕获按需进行、去重、限频（80 ms）、只留 4 帧**。这比「固定 N fps 推帧」便宜得多，也天然给出「画面是否稳定」的信号。
- DSH 的截图路径（attachment store → admission → 尺寸校验 → 持久引用）是为「可回放的会话历史」设计的，每帧成本对实时循环来说过重。

### Gaps
- 未实测各项目的单次 AX 读取/截图耗时；cua 的 warm 截图中位数 ~133–138 ms 只来自一份社区 issue 的自测（见第 5 节）。
- Peekaboo `see` 的元素数量上限、树序列化格式未在代码中逐项核对。
- UFO 的 UIA 控件列表如何序列化、是否做 diff 未读源码。

---

## 3. 决策：模型、循环形状、历史裁剪、缓存（Decision）

### Takeaway
循环形状已经分化为四种：①每动作一次（甚至三次）模型调用；②工具调用型 harness 循环（驱动无模型）；③**一次模型调用产出一段程序或一批动作**（DSH `cua_run_code` / PTC、cua `run_script` / `run_steps` / `computer` ≤12 动作、UFO speculative multi-action）；④双向流式模型 + 驱动推帧（仅 cua 的实验特性）。第③类是目前成熟项目里降低延迟的主流手段，第④类只有一个带基准数字的原型。

### Cited Findings

**③ 程序化 / 批量**
- DSH：`cua_run_code` 「runs TypeScript as scoped REPL statements in a separate persistent Node environment for each Agent」，全局 `cua` 对象常驻，应用/窗口对象跨调用保留；用 `inspect(...values)` 选择哪些文本/截图回到模型；PTC 预设则在 `run_code` 里通过 `tools.cua` 调用【文档】— [cua/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md)
- DSH 的 token / 缓存说明：「Results append to history. Retaining objects does not rewrite previous messages; changing the mounted tools or guidance can change the request prefix」；`computer-use` skill 正文每次加载约 18,076 字符（≈4,519 tokens）【文档】— [cua/README.md「Model Experience」](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md)
- DSH 的 `cua-mcp` profile 把 `cua_get_api_reference` / `cua_run_code` / `cua_reset` 作为 MCP 服务给 Codex、Claude Code 等外部 harness 用，「The profile runs no model turn」【文档】— [docs/subsystems/computer-use.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/computer-use.md)
- cua `run_script`：模型写 **JavaScript**，在内嵌 **QuickJS** 引擎里运行，无文件系统/网络/进程访问，唯一出口是 `cua` API，每次调用都走与直接调用相同的 `ToolRegistry` 入口（session、policy、capability manifest、审批逐次生效）；有墙钟、调用次数、堆、栈限制【代码】— [script_tool.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/script_tool.rs)
- cua live `computer`：一个 `Turn` 含 `view`、`actions`、`query`、`image_only`、`replay`、`stop`、`wait_ms`（≤3000）、`wait_for`；`ensure!(turn.actions.len() <= 12, "at most 12 actions")`【代码】— [live/program.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/program.rs)
- cua 在第二个单步动作后会主动「nudge to batch」，给出现成的 `run_steps` 调用【文档】— [CHANGELOG #6921](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/CHANGELOG.md)
- cua 把工具面从「每回合 ~30–66 个工具 schema」压成 `apps` + `computer` 两个工具；PR 自报在配对多回合任务上估算成本下降 56.0%–75.7%、墙钟下降 8.7%–36.8%【PR 自述】— [PR #9647](https://github.com/trycua/cua/pull/9647)
- UFO²：「Speculative Multi‑Action – Bundles several predicted steps into one LLM call, validated live—up to 51 % fewer queries」；但配置里 `ACTION_SEQUENCE: False`（默认关闭）【文档 + 代码】— [ufo/README.md](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/ufo/README.md)、[config/ufo/system.yaml](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml)

**② 驱动无模型，循环在 harness**
- agent-desktop：「The loop lives in your agent; agent-desktop has no model inside. It ships as a CLI and a C library」，另有 `batch` 与 MCP 入口【文档 + 代码目录】— [README](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/README.md)、[src/batch](https://github.com/vercel-labs/agent-desktop/tree/433a9ca3624e44ebdd56827e9b5017fb19803a32/src/batch)、[src/mcp](https://github.com/vercel-labs/agent-desktop/tree/433a9ca3624e44ebdd56827e9b5017fb19803a32/src/mcp)
- Peekaboo 自带 agent：`--max-steps` 上限 1…100（默认 100），「One turn may contain multiple tool calls」；兼容 provider 的流会先把工具参数分片拼完整，「Complete batches are delivered at a successful terminal; incomplete or malformed arguments fail before dispatch」— 即**不在模型输出未完成时提前执行**【文档】— [docs/commands/agent.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/commands/agent.md)
- Peekaboo 的 agent 循环实现位于 `PeekabooAgentService+LoopLifecycle.swift` / `+StreamProcessing.swift`【代码路径，未逐行阅读】— [PeekabooAgentRuntime/Agent](https://github.com/openclaw/Peekaboo/tree/fe9e779220d3fff3846211c426888eca52d738db/Core/PeekabooCore/Sources/PeekabooAgentRuntime/Agent)

**① 每动作一次或多次模型调用**
- Agent S3 每步：`_generate_reflection`（反思 agent）→ `call_llm_formatted`（生成 agent 出计划代码）→ `create_pyautogui_code` 执行计划代码时再调 grounding 模型取坐标；即启用反思时**每个动作 3 次模型调用**【代码】— [gui_agents/s3/agents/worker.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/agents/worker.py)
- Agent S3 历史裁剪：对 anthropic/openai/gemini 保留全部文本、只保留最近 `max_trajectory_length`（默认 8）张图，做法是从旧消息里 `del` 掉图片；其他引擎直接丢弃整轮【代码】— [worker.py `flush_messages`](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/agents/worker.py)、[agent_s.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/agents/agent_s.py)
- UI-TARS-desktop：`while (true)` 循环，每轮截图 → `model.invoke` → 解析 → `operator.execute`，`MAX_LOOP_COUNT = 100`【代码】— [sdk/src/GUIAgent.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/sdk/src/GUIAgent.ts)
- UFO：HostAgent 分解任务 → 每个应用一个 AppAgent 跑 ReAct 循环；`MAX_STEP: 50`【文档 + 代码】— [ufo/README.md](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/ufo/README.md)、[config/ufo/system.yaml](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml)

**④ 流式模型**
- cua 的实时指南给出两种 harness 模式：Pattern 1「Fast turn-based vision model」（每批 2–6 个动作摊薄 TTFT，前缀可缓存）；Pattern 2「Bidirectional streaming live model」（以 Gemini Live API `BidiGenerateContent` + `proactiveVideo` 为例），并要求「Never overlap native input… execute each `computer` call serially against the latest `view`」【文档】— [realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx)
- 同一指南的结论：「Low-thinking live sessions react faster than turn-based models on direct pointer/drag tasks, while turn-based vision models currently score higher on multi-step stateful UI and benefit from high prompt-cache hit rates」【文档】— [realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx)

### Inferences
- Agent S3 / UI-TARS 这类「删旧图」的滑动窗口会改写历史前缀，等于每步都让 prompt cache 失效；DSH 与 cua 的「只追加」设计才与缓存兼容。实时循环里若每 200–500 ms 就要一次模型决策，缓存命中与否直接决定成本是否可承受。
- 在 DSH 的文档和 `docs/subsystems` 里我没有搜到「模型输出尚未结束就开始执行工具」的机制；Peekaboo 明确不这么做；cua 的 RFC 也明确「A partial model response cannot trigger input」。也就是说**成熟项目普遍把「完整、已校验的动作批」作为最小执行单元**，流式提前执行是 Skydive 克隆仓库才有的做法（RFC 9645 里点名引用了两个 Freefall 实现作对照）。
- `cua_run_code`（Node 持久 REPL + TypeScript）与 cua `run_script`（QuickJS + JS）是同一思路的两种实现；后者沙箱更紧、启动更轻，但都是「模型在一段程序执行期间是盲的」。

### Gaps
- DSH host 侧会话主循环（`packages/core` / `packages/session`）是否支持并行工具调用、流式工具参数等细节未逐文件核对，只做了关键词检索。
- 各项目实际使用的默认模型及其延迟未统一比较；Peekaboo 文档列的模型名（gpt-5.6、claude-fable-5 等）与 cua PR 里的 Terra / Sonnet 5.5 / Gemini 4 Live 均为各自文档原文。

---

## 4. 执行：工具 schema、坐标系、输入注入、是否抢光标（Action）

### Takeaway
「不抢用户鼠标和焦点」已经是驱动层的默认契约（cua-driver、DSH、Peekaboo、agent-desktop 默认后台；open-computer-use 自述为 non-intrusive，未核对代码），实现手段是 AX 动作优先 + PID/窗口定向事件；而截图循环型框架（Agent S3、UI-TARS-desktop、OmniTool）仍然用全局 HID（pyautogui / nut-js），与用户共用一台机器时必然打架。后台能力的真实水平有第三方基准可查：macOS 上 cua-driver 58% 完整后台通过，最弱的不到 5%。

### Cited Findings

**动作阶梯与投递方式**
- cua-driver 的「action ladder」：1) 元素 + 后台（macOS `AXPerformAction` / Windows UIA Invoke / Linux AT-SPI，唯一能自验证的一档）；2) 像素 + 后台；3) 浏览器页面走 CDP；4) 仅对该动作前台重试。每个结果带 `effect`（`confirmed` / `unverifiable` / `suspected_noop` / `partial` / `refused`）和 `escalation` 建议【文档】— [how-cua-driver-works.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/concepts/how-cua-driver-works.mdx)
- cua 各平台后台机制：macOS「Scoped CoreGraphics and SkyLight events; ScreenCaptureKit per window」；Windows 向目标 HWND 发窗口消息；X11 窗口寻址输入；Wayland 无通用后台原始输入，直接返回结构化 `background_unavailable`【文档】— [how-cua-driver-works.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/concepts/how-cua-driver-works.mdx)
- DSH 的四级打扰度：Level 4 完全后台 → Level 3 后台还原窗口（`window.show()`）→ Level 2 前台激活（`app.activate()`）→ Level 1 系统输入（`useSystemInput: true`，用户可在设置里禁用）；优先 `invoke(id)`【文档】— [cua-macos/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md)
- DSH 自己承认的限制：「Background input depends on private SkyLight symbols; macOS updates can make them unavailable」；已观察到 Blender 里 Unicode 文本不出现、AppKit 里后台 Command+A 不全选【文档】— [cua-macos/README.md「Known Limitations」](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md)
- Peekaboo `BackgroundInputDriver`：「Keyboard input is delivered as pid-routed CGEvents. Single left clicks prefer accessibility actions. Pixel right- and double-clicks use a PID/window-routed event sequence… they never use the desktop-global event tap」，并通过 `dlsym` 取私有符号 `SLEventPostToPid`【代码】— [BackgroundInputDriver.swift](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/Core/PeekabooAutomationKit/Sources/PeekabooAutomationKit/Services/UI/BackgroundInputDriver.swift)
- agent-desktop：「Headless by default. Ref actions use the accessibility API without moving the pointer or taking focus」，`--headed` 才允许物理输入；macOS 键盘与窗口内点击落在 `CGEventPostToPid`【文档 + 代码】— [README](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/README.md)、[crates/macos/src/system/key_dispatch.rs](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/crates/macos/src/system/key_dispatch.rs)、[crates/macos/src/actions/window_click.rs](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/crates/macos/src/actions/window_click.rs)
- Agent S3：动作被编译成 `pyautogui.click / write / hotkey / dragTo` 字符串再 `exec`，全局 HID【代码】— [grounding.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/agents/grounding.py)、[cli_app.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/cli_app.py)
- UI-TARS-desktop 的 `NutjsOperator`：`mouse.config.mouseSpeed = 3600`，真实移动鼠标；文本经剪贴板粘贴后恢复原剪贴板【代码】— [operators/nut-js/src/index.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/operators/nut-js/src/index.ts)

**工具 schema 与坐标**
- cua live 动作词表：`click`（行号 / 控件名 / `[x,y]`）、`double_click`、`right_click`、`set`、`type`、`insert`、`shortcut`（仅 `find` / `select_all` / `save` / `undo` 四个）、`menu`（1–16 级路径）、`key`（14 个导航键白名单，注释「Keep the model out of raw modifiers and desktop-wide hotkeys」）、`hover`、`drag`、`scroll`、`expect`【代码 + 文档】— [live/program.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/program.rs)、[examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)
- cua live 的坐标是「当前窗口截图内的像素」；含坐标的计划在第一次输入前要求一张新鲜的 display-only 截图与动作图像匹配；模型不能提供桌面坐标、不能改投递方式【文档】— [RFC 9645 文档](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/9645-live-window-observation.md)
- DSH：坐标默认是最近一次返回截图的像素；`relative: true` 接受 0–999 整数；窗口 resize 后旧坐标被 `WINDOW_CHANGED` 拒绝；动作只返回 `dispatched` 布尔值（「Actions report dispatch evidence, not verified completion」）【文档】— [cua/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md)
- agent-desktop：ref 属于其快照，UI 变化后动作返回 `STALE_REF` / `AMBIGUOUS_TARGET`；投递结果区分 `delivered_verified` 与 `delivered_unverified`【文档】— [README](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/README.md)、[CHANGELOG 1.4.1](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/CHANGELOG.md)

**多应用 / 并行**
- cua：`--pid` 把 `computer` 锁到单进程；不带则用 `apps({"select":PID})` 切换，切换即作废当前 view；每个连接一个 actor，第二个并发计划返回 `-32000`【文档】— [examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)
- DSH：「One registered provider does not reserve a desktop for a Session. Callers coordinate complete observe, act, and verify workflows across Sessions」；helper 内部是单请求队列、单截图槽【文档】— [docs/subsystems/computer-use.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/computer-use.md)、[cua-macos/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md)

**后台能力的第三方基准（Cua Driver Bench，2026-11-06 发布，Scale AI 在 AgentEnv 上跑 macOS/Linux）**
- 统一用 Claude Sonnet 5.5、360 秒、45 回合；「完整后台通过」= 任务完成 + 只用 GUI + 用户未被打扰（8 项判据）【文档】— [blog/cua-driver-bench.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md)
- macOS 完整后台通过：cua-driver 0.38.0 23/40（58%，Scale 跑）；Codex Computer Use 13/40（33%，Cua 自跑）；agent-desktop 1.2.0 8/40（20%，Scale 跑）；browser-use macos-harness 1/40（3%，Scale 跑）【文档】— [blog/cua-driver-bench.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md)
- 打扰用户的比例（已完成任务中）：cua-driver 2/25、Codex Computer Use 11/24、agent-desktop 13/21、browser-use 31/32【文档】— [blog/cua-driver-bench.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md)
- 全平台共同短板：**后台 hover 无法在不移动真实指针的情况下实现**；macOS 后台 drag 在 cua-driver 上 0/5；弹出菜单会在用户窗口上闪 ~50 ms【文档】— [blog/cua-driver-bench.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md)

### Inferences
- 该基准由 cua 自己设计任务（文中已披露利益关系），但 macOS/Linux 的数字是 Scale AI 跑的并公开了逐次数据，可信度高于一般自测。它说明「后台不打扰」远未解决：最好的驱动在 macOS 上也有 42% 的后台任务不能完整通过。
- 对 Skydive 类产品而言，hover / drag / 弹出菜单这三类恰好是「实时、像人一样操作」最常用的交互，它们在后台模式下的缺口意味着：要么接受前台接管（Skydive 的「用户一动鼠标就让出」暗示它走的是前台路线），要么限定后台模式的动作集。
- cua live 把模型挡在「原始修饰键 / 全局热键 / 桌面坐标 / 投递方式」之外，是为实时场景做的安全收窄；DSH 的 `cua` API 则更开放（`pressKey` 可带任意修饰键、可 `useSystemInput`）。

### Gaps
- Windows 数字全部是 Cua 自跑，未经第三方复核。
- 基准用的是 cua-driver 0.38.0 / agent-desktop 1.2.0，距今各自又发了数十个版本，当前水平未知。
- DSH 自带的 Swift helper 没有出现在该基准里，无法与上游 cua-driver 直接比较后台通过率。

---

## 5. 时间去哪了：固定 sleep、settle 等待、已公布的延迟数字（Timing）

### Takeaway
截图循环型框架每步有 1–3 秒的**硬编码 sleep** 再叠加 1–3 次模型调用；驱动型项目的单动作耗时过去主要花在「动作后等待窗口变化」和「光标动画等到位」上（cua 0.73.7 的一次 click 0.6–1.2 s）。cua 在 12-18 至 12-20 的三个 PR 里把这些等待基本清零：`move_cursor` 760 ms→2 ms、4 次点击的批 3,981 ms→1,176 ms，再到事件驱动核心后的 81.6 ms（均为 PR 自述、Linux 合成环境）。

### Cited Findings

**截图循环型：硬编码等待**
- Agent S3 `run_agent`：执行前 `time.sleep(1.0)`、执行后 `time.sleep(1.0)`；agent 请求 wait 时 `time.sleep(5)`；循环上限 15 步【代码】— [cli_app.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/cli_app.py)
- Agent S3 动作内部还有 sleep：scroll 前 `time.sleep(0.5)`、打开应用序列里 0.5 + 1.0 + 0.5 s、drag `duration=1.`【代码】— [grounding.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/agents/grounding.py)
- OmniTool：`_screenshot_delay = 2.0`、每次发往 VM 的动作后 `time.sleep(0.7)`、`TYPING_DELAY_MS = 12`；每步在 UI 里打印「LLM: x s, OmniParser: y s」两段耗时【代码】— [omnitool/gradio/tools/computer.py](https://github.com/microsoft/OmniParser/blob/a25511420c0785b4d1b92c0809aabf29cbb01285/omnitool/gradio/tools/computer.py)、[omnitool/gradio/agent/vlm_agent.py](https://github.com/microsoft/OmniParser/blob/a25511420c0785b4d1b92c0809aabf29cbb01285/omnitool/gradio/agent/vlm_agent.py)
- UFO：`SLEEP_TIME: 1`（「sleep time between each step to wait for the window to be ready」），在 `ufo/module/basic.py` 每步后 `time.sleep(ufo_config.system.sleep_time)`；`RECTANGLE_TIME: 1`【代码】— [config/ufo/system.yaml](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml)、[ufo/module/basic.py](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/ufo/module/basic.py)
- UI-TARS-desktop：动作内 `sleep(100)` 若干、`wait` 动作 `sleep(5000)`、截图失败后 `sleep(1000)` 重试、可配置 `loopIntervalInMs`【代码】— [operators/nut-js/src/index.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/operators/nut-js/src/index.ts)、[sdk/src/GUIAgent.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/sdk/src/GUIAgent.ts)

**cua-driver：等待策略（代码）**
- 动作后窗口变化观察的默认上限：`DEFAULT_WINDOW_CHANGE_TIMEOUT` macOS 1000 ms、其他 800 ms，可用 `CUA_DRIVER_WINDOW_CHANGE_TIMEOUT_MS` 覆盖；注释说明「Native notifications replaced timed reads」【代码】— [window_observation.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/window_observation.rs)
- 批内中间步骤：`BATCH_GLIDE_WAIT = Duration::ZERO`（光标动画不再阻塞输入）、`BATCH_REPORT_WINDOW = 65 ms`；`CUA_DRIVER_BATCH_PACING=full` 可恢复完整等待【代码】— [step_pacing.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/step_pacing.rs)
- 文档给出的同步报告窗口：直接调用与批的最后一步 Linux X11 前台 800 ms、macOS 300 ms；中间步骤与 live 会话 Linux X11 100 ms、macOS 可分离工具 100 ms 或 0 ms，其余观察转为 detached【文档】— [how-cua-driver-works.mdx「Unified pacing and observation」](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/concepts/how-cua-driver-works.mdx)
- 更早的相关优化：「return quiet actions after 300 ms instead of the full 1 s window watch (#4915)」「replace fixed settles with read-backs and name shared pacing values (#7032)」；0.80.1（2026-12-20）「a macOS desktop click waits for the warped cursor to read at the target, not a fixed 40 ms」【文档】— [CHANGELOG](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/CHANGELOG.md)
- 其他节拍常量：`DEFAULT_CLICK_GAP = 28 ms`、WebKit settle 上限 800 ms、按键默认间隔 8 ms；live 启动 settle 序列 `[20, 40, 80, 160]` ms【代码】— [input_pacing.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/input_pacing.rs)、[key_pacing.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/key_pacing.rs)、[live/mod.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/mod.rs)
- live 程序的截止：12 个动作之间检查 10 秒 deadline；`expect` 最多等 1.5 s；`wait_for` 默认 1,500 ms、上限 3,000 ms【文档】— [examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)

**cua-driver：PR 自述的前后对比（均为隔离 Xvfb + Openbox + GTK3 的 Linux X11 环境，未见 macOS 同口径数字）**
- 光标非阻塞（PR #9746，2026-12-18 合并）：`move_cursor` 中位数 760.0 ms→2.0 ms；直接 `click` 1,057.5 ms→289.4 ms；6 次点击的 `run_steps` 6,142 ms→1,751 ms；「The remaining ~289 ms/click is the post-action window-change observation wait, not cursor motion」— [PR #9746](https://github.com/trycua/cua/pull/9746)
- 统一动作后观察（PR #9785，2026-12-19）：live `computer` 4 键批 2,951.6→699.4 ms（4.22×）；4 次点击批 3,980.7→1,176.2 ms（3.38×）；`run_steps` 4 步 3,389.6→1,288.8 ms；单次直接 `click` 865.6→870.0 ms（保持不变）— [PR #9785](https://github.com/trycua/cua/pull/9785)
- 事件驱动 `DesktopState` 核心（PR #9838，2026-12-20）：Linux GTK 套件上 active click 13.8 ms（warm）/ 16.7 ms（cold）；4 次点击 active 81.6 ms、后台 80.5 ms；净减少 52 处 Rust `sleep(` 调用；正确率 136/136（0.77.1 为 109/136）— [PR #9838](https://github.com/trycua/cua/pull/9838)
- 双通道传输（PR #9829，2026-12-19）：60 fps 混合负载下 `Stop` p99 2.12→1.02 ms、帧交接中位数 2.60→1.50 ms、堆分配 254 MiB/s→1.9–2.3 MiB/s、CPU 24.7%→16.1%（单核）— [PR #9829](https://github.com/trycua/cua/pull/9829)
- 社区 issue 在 cua-driver 0.73.7（macOS arm64）上的自测：一次 `click` 含默认动作后观察约 0.6–1.2 s；warm 截图中位数 ~133–138 ms；因 `WINDOW_PLAN_CACHE_TTL` 为 2 s、过期后要重新 `SCShareableContent::get`，会周期性出现 ~500 ms 的截图停顿（最长 ~694–772 ms）【issue 作者自述】— [issue #9712](https://github.com/trycua/cua/issues/9712)

**DSH**
- 默认超时：单次原生操作 `timeoutMs` 30,000、`connectTimeoutMs` 5,000、`screenshotTimeoutMs` 5,000、`axTimeoutMs` 3,000；应用授权审批 `approvalTimeoutMs` 默认 30,000【代码 + 文档】— [cua/src/config.ts](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/src/config.ts)、[cua/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md)

**其他**
- agent-desktop 12-16 的提交里有「perf(macos): poll renderer readiness instead of fixed 2s sleep (#971)」「perf(macos): reduce per-node AX IPCs across tree walks and live reads (#991)」；1.4.1 的 echo-paced typing 会回读字段并报告 `p50_echo_ms`【提交标题 + 文档】— [agent-desktop commits](https://github.com/vercel-labs/agent-desktop/commits/main)、[CHANGELOG 1.4.1](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/CHANGELOG.md)
- Peekaboo 记录的 macOS 27 细节：Go to Folder sheet 在 Cmd+Shift+G 后约 350 ms 才挂上，原先 ~300 ms 的单次检查会间歇失败，改为最多等 3 秒【文档】— [Peekaboo CHANGELOG 4.9.11](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/CHANGELOG.md)

**已公布的基准分数（带日期）**
- Agent S3：OSWorld 72.60%（2025-12-15，自称首次超过人类水平）；此前 2025-10-02 为 69.9%【文档】— [Agent-S README](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/README.md)
- Simular 的生产 agent Sai：OSWorld 2.0 73%（2026-08-28）【文档】— [Agent-S README](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/README.md)
- Agent S4 + Qwen3.8-27B：OSWorld V2 21.3%（2026-10-20；README 强调 V2 为严格二元评分）【文档】— [Agent-S README](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/README.md)
- cua PR #9647 的 BenchLab 对比（非 OSWorld）：Linux X11 前台 Sonnet 5.5 35 对任务 34/35→35/35、墙钟中位数 −35.7%、估算 USD −75.7%；macOS SCK 前台 14 对 10/14→14/14、404.4 s→342.8 s（−15.2%）【PR 自述】— [PR #9647](https://github.com/trycua/cua/pull/9647)

### Inferences
- 把代码里的 sleep 加总：Agent S3 每个动作至少 2 s 固定等待 + 3 次模型调用；OmniTool 至少 2.7 s + OmniParser 解析 + LLM；UFO 至少 1 s + LLM。这类架构的单步下限是「几秒」，与 Skydive 宣称的反射级速度差一个数量级以上，而且瓶颈是结构性的（没有「画面已稳定」的信号，只能睡）。
- cua 的数据显示驱动侧本身可以做到单动作 ~14–20 ms（事件驱动后），批内每动作 ~20 ms。也就是说**一旦去掉盲等，驱动不再是瓶颈，剩下的全是模型延迟和「截图→模型」这段**。
- 「光标动画阻塞输入」是一个容易被忽略的大头：cua 修复前光是等光标滑到位就占了每次点击 ~760 ms。DSH 的 `cua/operation-prepare` 钩子「helper waits for the listeners only before pointer input」（见第 7 节）有同样的风险，值得在你的栈里实测。
- macOS 上 SCK 的窗口计划缓存 2 s TTL 引起的 ~500 ms 周期性停顿，是做实时循环时会直接撞上的坑（如果沿用了同样的截图路径）。

### Gaps
- 没有任何成熟项目公布「see→click」端到端延迟的 OSWorld 口径数字可与 OpenAI 的 17x–26x / ~2 min 直接对比。
- cua 这几组 PR 数字都来自 Linux 合成环境；macOS 上的同口径前后对比未找到。
- DSH 没有公开的 computer-use 延迟或 OSWorld 数字（`BENCHMARK.md` 中未检索到 OSWorld / computer use 相关内容）。
- UI-TARS-desktop、UFO² 未找到带日期的延迟数据；OmniParser 的每帧解析延迟未在仓库 README 中检索到。

---

## 6. 实时化动作：2026-10 以来谁做了什么（Real-time moves）

### Takeaway
在我检查的成熟项目里，**只有 trycua/cua 对实时 computer-use 做出了成体系的工程回应**：Skydive 发布次日（2026-12-15）开出 RFC 9645 和 12,750 行的 PR #9647，五天内合入了 live 窗口观察引擎、打包的 `computer` 工具、非阻塞光标、统一观察节拍、双通道 + 共享内存帧环传输、事件驱动 `DesktopState`，并发布了《Build a real-time desktop agent》指南。DSH 官方没有任何实时/流式计划的公开痕迹，只有社区功能请求和一个第三方语音插件；其余项目只有零散性能优化或毫无动作。

### Cited Findings

**trycua/cua —— 时间线**
- 2026-11-03（Skydive 之前）：`fast_path`「act on cached targets with act-time guards」，默认关闭 — [PR #6332 条目，CHANGELOG](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/CHANGELOG.md)
- 2026-09-16 创建、2026-11-12 更新、状态 accepted（Skydive 之前）：RFC 3903「Passive native observations without action handles」——`get_window_state` 在 `elements` 旁增加只读的 `observations`（静态文本、只读值，没有 `element_index` / `element_token`，任何动作工具都不接受），供 `verify_state` 校验显示类状态 — [docs/rfcs/3903-passive-observations.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/3903-passive-observations.md)
- 2026-12-15：RFC「Opt-in live window observations for turn-based Cua Driver clients」——目标是「Reduce turns per correct task… support cancellation and human intervention」，非目标包括「No model dependency, microphone access, desktop-wide default capture, persistent recording」 — [issue #9645](https://github.com/trycua/cua/issues/9645)
- RFC 文档的设计要点：host 选定进程（PID grant 覆盖该应用可见窗口及未来对话框，同时只观察一个窗口）；viewer 只跟像素，拿不到输入令牌；actor 得到**单次有效的 view**；「Stop takes priority」；并明确与两个 Freefall 实现对比：「Here the unit of work is a validated program bound to one view. A partial model response cannot trigger input. Consuming the view prevents replay」 — [RFC 9645 文档](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/9645-live-window-observation.md)
- 2026-12-18（0.77.0）：PR #9647 合入，+12,750/−654、153 个文件。默认构建即带 live 引擎和打包 MCP 面（`apps` + `computer`，按策略再加 `browser`、`recording`）；`--legacy-mcp` 保留全量旧工具；只有「帧推送 / 结构性中断 / 1 ms 光标」留在 Cargo feature `experimental-realtime` 后面 — [PR #9647](https://github.com/trycua/cua/pull/9647)
- `experimental-realtime` 的具体接口：在 `resources/subscribe` 上带 `"_meta":{"ai.cua/push":true}` 后，驱动把每个预览帧作为 `notifications/cua/frame` 推送，并在被观察窗口结构变化或流结束时发 `notifications/cua/interrupt`；推送期间 agent 光标 overlay 隐藏且 1 ms 内移动；默认构建会以 `-32602` 拒绝【代码 + 文档】— [live/preview.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/preview.rs)、[live/transport/media.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/transport/media.rs)、[examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)
- PR #9647 里用流式模型做的实测（14 对 Linux X11 BenchLab 前台任务；「simplified Rust push adapter」+「140-line prototype bridge」）【PR 自述】— [PR #9647](https://github.com/trycua/cua/pull/9647)：

  | Arm | 全通过 | 平均墙钟 | Dispatch / Action | Actions / Min | 估算 USD / Trial |
  |---|---|---|---|---|---|
  | Terra · `main`（标准工具） | 12/14 | 20.95 s | 975 ms | 14.9 | $0.00588 |
  | Terra · `live`（回合制） | 13/14 | 17.61 s | 1024 ms | 19.5 | $0.00584 |
  | Gemini 4 Live v1 · MINIMAL | 4/14 | 21.03 s | 356 ms | 23.6 | $0.06307 |
  | Gemini 4 Live v2 · MINIMAL | 6/14 | 7.88 s | 242 ms | 71.8 | $0.06066 |
  | Gemini 4 Live v2 · LOW | 5/14 | 14.77 s | 245 ms | 22.9 | $0.02599 |

- 同一 PR 的适配器遥测：孤立点击 RTT 88.6 ms（v1 为 676 ms，快 7.6×）；反应时间 p50 612 ms / p90 1,129 ms；「blinking-caret lockout」拒绝 0/130（v1 为 66/138）；166/166 张 JPEG 在工具回执之前送达；「Remaining misses are model-side hallucinations/misclicks rather than driver or bridge bottlenecks」【PR 自述】— [PR #9647](https://github.com/trycua/cua/pull/9647)
- 2026-12-18：PR #9746 非阻塞、按交互节奏自适应的光标（连续 `MoveTo` 从空中位姿重定向，到达时长向实测节奏压缩，下限 60 ms）— [PR #9746](https://github.com/trycua/cua/pull/9746)
- 2026-12-19（0.77.1）：PR #9785 统一批处理与 live 的动作后观察，并新增指南 `realtime-agent.mdx`（文件首次提交即该 PR）— [PR #9785](https://github.com/trycua/cua/pull/9785)、[realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx)
- 2026-12-19（0.79.0）：PR #9829 双通道本地传输——Lane 1 有序 JSON 控制流（`Stop` 带外、不会被像素传输堵住），Lane 2 固定 8 槽、每槽 8 MiB 的无锁 seqlock 共享内存帧环（Linux sealed memfd / macOS POSIX shm / Windows 受保护 mapping），生产者丢最旧帧不阻塞 — [PR #9829](https://github.com/trycua/cua/pull/9829)
- 2026-12-20（0.80.0）：PR #9838 事件驱动 `DesktopState` + 跨 OS `FocusLease`（macOS 由 NSWorkspace / AXObserver 喂事件），「immediately yields on foreign activation, modal interruption, or cancellation」，移除约 3,690 行轮询与盲等 — [PR #9838](https://github.com/trycua/cua/pull/9838)
- 这一系列改动都附带 TLA+ 模型（`live_session.tla` 336,026 状态、`live_select.tla`、`live_stream.tla`、`observation.tla`、`daemon_lanes.tla`、`desktop_state.tla` 等）并用 TLC 检查【PR 自述；模型文件存在于仓库】— [crates/cua-driver/models](https://github.com/trycua/cua/tree/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/models)
- 社区侧：2026-12-17 的 RFC issue 明确以「Skydive-style low-latency loop」为动机，要求允许在动作进行中并发读一次 `get_window_state`；它指出 0.73.7 的 stdio 循环「read one JSON-RPC line and await the full response before reading the next line」，原型里观察结果可比 click 响应早到 143.2–301.1 ms — [issue #9712](https://github.com/trycua/cua/issues/9712)

**deepseek-ai/deepseek-harness**
- 全仓库源码与文档中没有任何 `skydive` 字样（`grep -ril skydive` 无结果，2026-12-17 的 commit）— [deepseek-harness @ 9e7a095](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b)
- 社区功能请求（2026-12-17，Ideas 分类，0 回复，作者非成员）：《功能请求：Skydive 式低延迟语音电脑控制》，指出「官方语音输入目前只是把语音转成可编辑文字放进对话草稿，还需要手动发送」，建议目标「停止说话到首次界面变化 ≤ 1 秒」 — [discussion #15935](https://github.com/deepseek-ai/deepseek-harness/discussions/15935)
- 第三方插件（2026-12-19，Show Your Plugins，标注非官方）：`aizhuyu/deep-dive`——在 composer 上加语音条，复用 `remote.speech.transcribe` 与 `remote.session.prompt` / `cancel` 和现有 Computer Use 工具，「adds no new host service, model tool, or audio store」 — [discussion #16076](https://github.com/deepseek-ai/deepseek-harness/discussions/16076)
- DSH 的语音输入子系统是整段转写：`SpeechProvider.transcribe()` 接收「one complete `SpeechInput`」，浏览器发送完整的 base64 PCM16 WAV，结果插入草稿而非直接提交【文档】— [docs/subsystems/voice-input.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/voice-input.md)

**其他项目**
- Peekaboo：GitHub 搜索 `skydive` 0 条；12-17 / 12-19 有两个 watch 模式的 CPU 优化 PR（#1246、#1248），12-20 有一个未合并的「background-only mode」PR #1250 — [PR #1248](https://github.com/openclaw/Peekaboo/pull/1248)、[PR #1250](https://github.com/openclaw/Peekaboo/pull/1250)
- Peekaboo 反而**移除**了实时语音：`docs/spec.md` 写「the non-functional `--realtime` flag was removed」「The removed realtime-voice surface is not part of the shipped app architecture」；底层库 Tachikoma 仍在修 realtime 线格式【文档】— [docs/spec.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/spec.md)、[CHANGELOG](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/CHANGELOG.md)
- agent-desktop：`skydive` 0 条；12-16 集中合入一批性能提交（见第 5 节），12-20 新增 `cursor-overlay enable --rest-ms`（#963）；没有 live / 视频 / 语音模式 — [agent-desktop commits](https://github.com/vercel-labs/agent-desktop/commits/main)
- Agent-S、UI-TARS-desktop（已归档）、UFO、OmniParser、magentic-ui、open-interpreter：在 2026-10-01 之后的 issue/PR 中搜索 `skydive` 与 `realtime OR real-time video` 均无相关结果（GitHub 搜索 API，2026-12-20）— [Agent-S issues](https://github.com/simular-ai/Agent-S/issues)、[UFO issues](https://github.com/microsoft/UFO/issues)

### Inferences
- cua 的回应路线很清楚，而且是**刻意不做「模型在循环里」**：驱动只负责「连续观察 + 有保护的批执行 + 可随时 Stop」，模型连接和语音留给 harness。它用自己的数据论证了一个立场——流式模型把 dispatch/action 从 ~1 s 压到 ~0.24 s、动作频率提到 ~72/min，但 14 个任务只过 6 个（回合制 13 个），单次成本约 10 倍。这是目前开源世界里唯一一组「实时 vs 回合制」的同任务对照数据，样本很小（14 对、仅 Linux X11、作者自测），只能当方向性证据。
- 上述对照给 Skydive 类产品的架构暗示：**速度的来源是「低思考的流式模型 + 驱动不盲等」，代价是准确率**。cua 选择的折中是「快的回合制模型 + 每批 2–6 个动作 + 驱动在批内实时守卫」，它拿到了更高通过率和更低成本，但墙钟只快 9%–37%，远不到 17x。
- DSH 官方到 12-17 为止没有公开动作；鉴于 DSH 已有 app-cast（实时预览）、cua-animations（overlay）、voice-input（整段转写）三块积木，但三者都不进模型循环，社区请求 #15935 描述的落差是准确的。
- Peekaboo 移除实时语音入口这件事说明：在没有「看得见屏幕的流式模型」之前，单做语音实时并不能带来可用的体验。

### Gaps
- cua 的 RFC 9645 仍是 open / `status: review`，「SDK session and default distribution remain open decisions」；`experimental-realtime` 是否会进默认构建未知。
- PR #9647 里那个 140 行的 Gemini Live 桥接原型，我在 `libs/cua-driver` 下按文件名（bridge / gemini / realtime）和 `examples/turn-based/*.py` 内容检索均未找到，应视为未随仓库发布；`realtime-agent.mdx` 只给了 Pattern 1 的最小 Python harness 示例。
- 未检查各项目的官方博客 / X / Discord（只看了仓库内文档、changelog、issue、PR、discussion），可能漏掉仓库外的路线图表态。
- DSH 是否有未公开分支在做实时模式无法得知（只看了默认分支 `master`）。

---

## 7. 交互外壳：overlay 光标、HUD、语音、接管检测、停止、确认与权限（Interaction shell）

### Takeaway
overlay 光标和「操作中窗口」的视觉标记已经是标配（cua、DSH、Peekaboo、agent-desktop 都有）；真正稀缺的是**用户接管检测与让出**——cua 有成体系的实现（`user_activity` 空闲门控 + `FocusLease` 遇外部激活立即让出 + 带外 `Stop`），DSH 有输入监控和审批超时，其余项目基本只有「Ctrl+C / Esc」。屏幕标注（Skydive 式在屏幕上画注释）和语音打断在成熟项目里都没有现成实现。

### Cited Findings

**overlay 光标 / HUD**
- cua：独立 crate `cursor-overlay`（主题、徽标、`capture_exclusion`、`z_order`、`pose_stream`）+ `cua-cursor-motion`（轨迹/缓动，与 web 包 `@trycua/cursor-motion` 共享）【代码】— [cursor-overlay/src/lib.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cursor-overlay/src/lib.rs)
- Cua Driver Bench 的打扰判据里，驱动自己的 overlay 窗口（如 agent 光标）「are logged but not counted」【文档】— [blog/cua-driver-bench.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md)
- cua 的 viewer 协议：同一连接上订阅 MCP 资源 `cua://live/preview`，收到 `notifications/resources/updated` 再 `resources/read`；资源带 `window` / `sequence` / `repaints` / `age_ms` / `display_only`；示例 `supervise.py` 是一个本地 Tk 监督窗口（显示最新预览、每步回执、Stop / Esc）【文档】— [examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)
- cua 的每次调用结果带逐步 `timeline`（`start_ms` / `end_ms` / `ok`、`window_change_ms`）和可选的 `notifications/progress`【文档】— [examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)
- DSH `cua-animations`：独立原生进程「animator」在被操作窗口上画可点穿的钴蓝边框，并显示指针动作目标；可随 reduced motion 降级或整体关闭【文档 + 代码文件】— [cua-animations/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-animations/README.md)、[native/macos/BorderLighting.swift](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-animations/native/macos/BorderLighting.swift)
- DSH `app-cast` 提供 overlay 插槽：host 插件用 `ctx.appCastOverlays.register({ key, watch })` 发布数据，客户端在 `app-cast.overlay` 槽里渲染组件，「Overlays stack in registration order above the video, scale with the preview and ignore pointer input」【文档】— [app-cast/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/app-cast/README.md)
- DSH 事件钩子：`cua/operation-submit`（每个原生请求）与 `cua/operation-prepare`（通过 helper 检查后、发输入前；「The helper waits for the listeners only before pointer input」；`typeText` / `paste` 的文本会到达所有监听者）【文档】— [docs/subsystems/computer-use.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/computer-use.md)
- Peekaboo Visualizer：内置于 Peekaboo.app，CLI/MCP 通过分布式通知 `boo.peekaboo.visualizer.event` + 共享 JSON 信封驱动动画；「Targeted background input never emits cursor or input-HUD overlays」（后台输入刻意不显示）【文档】— [docs/visualizer.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/visualizer.md)
- agent-desktop：会话清单可开启 `cursor_overlay`；Linux 有 X11 打字插入符 overlay【文档】— [CONCEPTS.md](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/CONCEPTS.md)、[CHANGELOG 1.4.1](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/CHANGELOG.md)

**接管检测 / 让出 / 停止**
- cua `user_activity`：会让窗口闪一下的后台动作要先等用户空闲——`IDLE_THRESHOLD = 3 s`（无按键/按钮/滚动）、`POINTER_THRESHOLD = 500 ms`（指针静止）、`SETTLE = 150 ms`（动作前再读一次）、`WAIT_BOUND = 8 s`；超时返回可重试的 `user_busy`，不发送任何输入；注释说明 macOS 上「events posted to a pid do not move the HID system state」，因此驱动自己发的事件不会被误判为用户活动【代码】— [user_activity.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/user_activity.rs)
- cua `FocusLease`：「enforces wall-clock and idle handback caps, and immediately yields on foreign activation, modal interruption, or cancellation」；测试里出现 2,002 ms 墙钟上限、251 ms 空闲归还【PR 自述】— [PR #9838](https://github.com/trycua/cua/pull/9838)
- cua Stop 语义：`computer({"stop": true})` 丢弃计划中剩余动作、关闭 watch、清空预览；运行中显式 stop 结束会话并以 `-32800` 返回被中断调用、部分结果放 `error.data`；已交给 OS 的输入无法撤回【文档】— [realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx)、[examples/turn-based/README.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/examples/turn-based/README.md)
- cua 的批内守卫：每个动作前复核进程身份（防 PID 复用）、窗口成员与几何；出现模态框、窗口开/关、目标移动或缩放就停掉剩余计划；「the dialog never inherits the click intended for its parent」【文档】— [RFC 9645 文档](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/9645-live-window-observation.md)
- DSH：外部输入监控「covers session-stream input; PID-directed background input and AX-only automation may bypass it」，需要 Input Monitoring 或 Accessibility 权限；监控不可用不阻塞操作【文档】— [cua-macos/README.md「Known Limitations」](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md)
- Agent S3：Ctrl+C 暂停、再按一次退出（调试用）【代码】— [cli_app.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/cli_app.py)

**确认与权限**
- cua：host 在启动时授予 `Grant { pid, foreground }`，「Only the host chooses delivery」；`bounded` 模式用 capability manifest（越界返回 `bounded_resource_outside_manifest`）；指南要求购买、凭据输入、发消息、破坏性删除必须显式确认【代码 + 文档】— [live/mod.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/mod.rs)、[realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx)
- DSH：按「会话 × 应用身份」的授权，`cua.getApp` 触发用户同意；审批卡片带倒计时（默认 30 s 到期返回 `APP_ACCESS_TIMED_OUT`，不缓存拒绝）；子 agent 共享根会话的决定；系统输入可被用户整体禁用【文档】— [cua/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md)
- Peekaboo：每个新 agent 会话默认 background-only；`--allow-foreground` 只能由人给出并作为「不可变上限」保存，之后每次 resume 都要重新带 flag；编辑会话 JSON 不能越权【文档】— [docs/commands/agent.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/commands/agent.md)
- UFO：`SAFE_GUARD: True`【代码】— [config/ufo/system.yaml](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml)

**语音**
- Peekaboo：`--audio` / `--audio-file` 是「先转写再跑 agent」；TachikomaAudio 支持 OpenAI / Groq / Deepgram / ElevenLabs【文档】— [docs/audio.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/audio.md)
- DSH：本地 SenseVoice 或 DeepSeek 云端 ASR（`/v1/tools/asr`），整段录音转写后插入草稿【文档】— [docs/subsystems/voice-input.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/voice-input.md)
- cua：RFC 9645 把麦克风与桌面音频明确列为范围外 — [RFC 9645 文档](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/9645-live-window-observation.md)

### Inferences
- 「用户一碰鼠标就让出」在 PID 定向后台路线下有一个漂亮的性质：驱动自己发的事件不进 HID 系统状态，所以读系统 HID 空闲时间就能干净地区分人和 agent（cua 的 `user_activity` 正是利用这一点）。反过来，一旦走前台/系统输入路线，就必须像 `FocusLease` 那样用「外部激活」事件来判定接管。你的栈继承了 PID 定向路线，可以直接用前一种。
- DSH 的 `cua/operation-prepare` 钩子 + app-cast overlay 插槽，结构上已经足够承载「先在屏幕/预览上画出将要点哪里，再点」的 Skydive 式标注；缺的是把标注画到真实屏幕（而非预览浮窗）以及由模型流式产出标注的通道。
- cua 的 `timeline`（每步 start/end、window_change_ms）是做延迟归因和回归测试的现成格式，值得在自己的协议里照抄。

### Gaps
- 没有在任何成熟项目里找到「模型在屏幕上画注释 / 高亮 / 箭头」这一 Skydive 特性的对应实现。
- 没有找到全局停止热键的统一约定（cua 只在 `supervise.py` 示例里用 Esc；DSH 的停止入口未在本次阅读范围内确认）。
- DSH「recent activity / input gap」在 Swift helper 里的具体阈值未读（任务说明该部分已知，未展开）。

---

## 8. 对 Skydive 类产品：哪些能直接借，哪些结构上不兼容（Reusable vs incompatible）

### Takeaway
最值得借的是 cua-driver 这一周新增的整套「live 执行层」（MIT）：窗口级事件唤醒捕获、单次有效 view + ≤12 动作的守卫批、带外 Stop + 共享内存帧环、非阻塞自适应光标、事件驱动的桌面状态与焦点租约；DSH 自己的 app-cast / cua-animations / `operation-prepare` 钩子适合做外壳。结构上不兼容的主要是三样：固定 sleep + 全局 HID 的截图循环、串行的请求-响应工具传输、以及「模型写完一整段程序再执行、执行期间模型全盲」的 `cua_run_code` 粒度。

### Cited Findings

**可复用组件（按来源）**

| 组件 | 来源 | 为什么适合实时循环 | 依据 |
|---|---|---|---|
| 窗口连续观察（SCK / WGC / XDamage 事件唤醒，80 ms 限频，SHA-256 去重，4 帧环，5 分钟空闲回收） | cua `live/camera.rs`、`platform-macos/src/capture/live.rs` | 提供「画面何时变了 / 是否稳定」的信号，替代 sleep | [camera.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/camera.rs) |
| 打包的 `computer` 工具：单次有效 `view` + ≤12 个动作 + 逐步守卫 + 回执与下一 view 同包返回 | cua `live/program.rs`、`live/mod.rs` | 一次往返完成「执行一批 + 拿到新画面」；view 不可重放 | [program.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/program.rs) |
| 帧推送与结构性中断通知（`notifications/cua/frame` / `notifications/cua/interrupt`） | cua `live/preview.rs`、`live/transport/media.rs`（feature `experimental-realtime`） | 把驱动接到双向流式模型会话的现成接口 | [media.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/transport/media.rs) |
| 双通道传输：有序控制流（Stop 带外）+ 8×8 MiB 共享内存帧环 | cua PR #9829 | Stop p99 ~1 ms，不被像素传输堵塞；帧零拷贝交接 | [PR #9829](https://github.com/trycua/cua/pull/9829) |
| 非阻塞、节奏自适应的 agent 光标（空中重定向、下限 60 ms） | cua `cua-cursor-motion` + `cursor-overlay`（另有 TS 包 `libs/typescript/cursor-motion`） | 动画不再占用输入时间 | [PR #9746](https://github.com/trycua/cua/pull/9746) |
| 事件驱动 `DesktopState` / `DesktopWatch` / `FocusLease` | cua `cua-driver-core/src/desktop_state` | 用 NSWorkspace / AXObserver 事件取代轮询与盲等；遇外部激活立即让出 | [PR #9838](https://github.com/trycua/cua/pull/9838) |
| 用户空闲门控（3 s / 500 ms / 150 ms / 8 s，`user_busy`） | cua `user_activity.rs` | 现成的「不打断用户」策略与阈值 | [user_activity.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/user_activity.rs) |
| AX 上下文压缩（8,000 字符、tabs/headings 大纲、`query` 投影、`image_only`） | cua `live/context.rs` | 每回合输入小且稳定，利于缓存与低延迟 | [context.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/context.rs) |
| AX 树增量（`showDiff`） | DSH `cua` / `cua-macos` | 回合间只传变化 | [cua-macos/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md) |
| 15 fps 窗口预览（SCK→Metal 共享纹理）+ overlay 插槽 | DSH `app-cast` | 现成的「用户看得见 agent 在干什么」管线，零模型 token | [app-cast/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/app-cast/README.md) |
| 窗口边框 + 指针目标动画；`cua/operation-prepare` 输入前钩子 | DSH `cua-animations`、`cua` | 输入前同步视觉反馈与接管检查的挂点 | [docs/subsystems/computer-use.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/computer-use.md) |
| 自适应帧差采样器（idle/active fps、变化阈值、变化框） | Peekaboo `WatchCaptureSession*`、`WatchFrameDiffer.swift` | 纯 Swift 的「运动检测 + 降帧」实现，可用于决定何时把帧送模型 | [Services/Capture](https://github.com/openclaw/Peekaboo/tree/fe9e779220d3fff3846211c426888eca52d738db/Core/PeekabooAutomationKit/Sources/PeekabooAutomationKit/Services/Capture) |
| 快照绑定的 ref、`delivered_verified/unverified`、echo-paced typing、C 库形态 | agent-desktop | 投递结果语义清晰；可进程内调用避免 CLI/MCP 往返 | [README](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/README.md)、[CHANGELOG](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/CHANGELOG.md) |
| 后台不打扰基准（10 个公开任务、8 项打扰判据、检查器与 runner） | cua `libs/cua-driver-bench` | 现成的回归与对标工具 | [blog/cua-driver-bench.md](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md) |

- DSH 已有把上游 Cua Driver 当 provider 挂载的实验适配包（MCP 与 native 两种），即在 DSH 架构内换用上游驱动有现成接缝【文档】— [docs/subsystems/computer-use.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/computer-use.md)
- cua 提供进程内 SDK（`CuaDriver.create()`）与「signed desktop app that serves an external agent」两种嵌入形态；macOS 上权限归属 `CuaDriver.app` 守护进程【文档】— [how-cua-driver-works.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/concepts/how-cua-driver-works.mdx)

**结构性不兼容点**
- 固定 sleep + 全局 HID 的循环：Agent S3（每动作 ≥2 s sleep、pyautogui）、OmniTool（`_screenshot_delay = 2.0` + 0.7 s）、UFO（`SLEEP_TIME: 1`）、UI-TARS-desktop（nut-js 真实移动鼠标）——没有稳定信号、无法与用户共用输入设备 — [cli_app.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/cli_app.py)、[computer.py](https://github.com/microsoft/OmniParser/blob/a25511420c0785b4d1b92c0809aabf29cbb01285/omnitool/gradio/tools/computer.py)、[system.yaml](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml)
- 串行的请求-响应传输：cua 0.73.7 的 stdio 循环在读下一行之前等待上一个响应完成，导致动作进行中无法观察（这正是 cua 用双通道传输重做的原因）— [issue #9712](https://github.com/trycua/cua/issues/9712)
- DSH `cua_run_code` 的粒度：状态只在内存、与 PTC 状态分离；「Persistent variables do not reserve an application across a sequence of operations」「continuous interaction uses no cross-call ownership」；元素 ID 属于最近一次快照，任何窗口的新读取都会替换它 — [cua/README.md「Known Limitations」](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md)
- DSH helper 的排队模型：单请求队列、单截图槽，「Capture RPCs that never return occupy the single capture slot」 — [cua-macos/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md)
- DSH 动作只报告「已投递」不报告「已生效」，需要模型再读一次状态来验证 — [cua-macos/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md)
- cua 自己列出的 live 限制：光标闪烁和动画会让像素守卫「conservatively refuse input」；采样与有限历史会漏掉瞬态；「No observer can rule out a race between checking a target and delivering input」 — [RFC 9645 文档](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/9645-live-window-observation.md)

### Inferences
- 对你当前的栈，最省力的路线可能不是继续改 DSH 的 Swift helper，而是**把执行层换成（或对齐到）上游 Rust cua-driver 的 live 面**：DSH 已有适配接缝，上游是 MIT，且这一周的改动正好覆盖了实时循环需要的全部驱动侧能力。风险是上游正处于一天多版的剧烈变动期，RFC 尚未定稿。
- `cua_run_code` 并非要丢掉：它适合「已知流程的长批处理」（Skydive 也会需要的后台任务模式）；但实时前台模式需要另一条更细粒度的通道（view + 小批动作 + 可中断），二者可以并存，cua 自己也是 `run_script` 与 `computer` 并存。
- 不论走哪条路，「单次有效 view / 快照绑定 ref + 批内守卫 + Stop 带外」这组不变量是所有认真做的驱动（cua、agent-desktop、DSH、Peekaboo）的共同选择，应当保留；它们与实时性并不冲突，冲突的只是「每步都要完整重读」的实现方式。
- 成熟项目里没有现成的「语音流入 + 屏幕标注 + 流式视觉模型」上层；这一层只能自建或参考 Skydive 克隆仓库（由其他调研者覆盖）。

### Gaps
- 未实际把上游 cua-driver live 面接进 DSH 做验证，上述「最省力路线」是基于文档与接缝存在性的判断，不是实测结论。
- cua live 在 macOS 上的后台通过率、延迟尚无与 Linux 同口径的公开数字（PR #9647 表里 macOS 只有 14 对前台 / 10 对后台的通过率与墙钟）。
- cua Spaces app 是 FSL-1.1-MIT 而非 MIT；本笔记涉及的 driver 相关 crate 文件头均为 `SPDX-License-Identifier: MIT`，但未对每个依赖的许可证逐一核对。

---

## 9. 跨项目综合：现存的四种循环架构及其延迟上限（Cross-project synthesis）

### Takeaway
今天开源桌面 computer-use 里并存四种循环：**A 截图-睡眠循环**（每动作数秒）、**B 快照/ref 工具调用循环**（每动作 = 一次模型回合 + 0.3–1.2 s 驱动等待）、**C 程序化/批量循环**（一次模型回合摊到多个动作，驱动侧可降到每动作几十毫秒）、**D 连续观察 + 流式模型**（开源里唯一有数字的原型是 ~242 ms/动作，但准确率明显下降）。成熟项目的主力在 B 和 C；D 只有 cua 的一个实验特性。

### Cited Findings

| 架构 | 使用者 | 每动作的模型调用 | 观察方式 | 输入方式 | 代码/文档里的时间下限 |
|---|---|---|---|---|---|
| **A. 截图-睡眠循环** | Agent S3、UI-TARS-desktop、OmniTool、UFO（默认配置） | 1（UI-TARS、UFO）到 3（S3：反思 + 生成 + grounding） | 每步全屏截图（+OCR / SoM / UIA 列表） | 全局 HID（pyautogui / nut-js） | S3：≥2 s 固定 sleep；OmniTool：≥2.7 s；UFO：≥1 s —— 再加模型延迟 |
| **B. 快照/ref 工具调用循环** | agent-desktop、Peekaboo、open-computer-use、cua 旧工具面、DSH 原生 `cua` 工具 | 约 1 次/动作（可并行工具调用） | AX 树快照（+可选单窗口截图），ref/ID 绑定快照 | AX 动作 + PID 定向事件，默认后台 | cua 0.73.7：click 0.6–1.2 s（含动作后观察）；warm 截图 ~135 ms |
| **C. 程序化 / 批量** | DSH `cua_run_code` / PTC、cua `run_script`（QuickJS）/ `run_steps` / `computer`（≤12 动作）、UFO speculative multi-action（可选） | 1 次 / N 个动作 | 批前一次观察，批内由驱动守卫 | 同 B | cua：4 次点击的批 1,176 ms（12-19）→ 81.6 ms（12-20，事件驱动核心） |
| **D. 连续观察 + 流式模型** | cua `experimental-realtime` + Gemini Live 桥（原型） | 持续会话，按帧流式出函数调用 | 驱动推帧（`notifications/cua/frame`）+ 结构性中断 | 同 B，仍串行执行 | dispatch/action 242 ms；反应 p50 612 ms；71.8 动作/分钟 |

- A 行依据：[Agent S3 worker.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/agents/worker.py)、[Agent S3 cli_app.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/cli_app.py)、[UI-TARS GUIAgent.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/sdk/src/GUIAgent.ts)、[OmniTool computer.py](https://github.com/microsoft/OmniParser/blob/a25511420c0785b4d1b92c0809aabf29cbb01285/omnitool/gradio/tools/computer.py)、[UFO system.yaml](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/config/ufo/system.yaml)
- B 行依据：[agent-desktop README](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/README.md)、[Peekaboo docs/commands/agent.md](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/commands/agent.md)、[open-computer-use README](https://github.com/iFurySt/open-computer-use/blob/9cd68cdb86abdf65b547783f0c4255f154ea5d45/README.md)、[cua issue #9712（0.73.7 自测）](https://github.com/trycua/cua/issues/9712)
- C 行依据：[DSH cua/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md)、[cua script_tool.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/script_tool.rs)、[cua PR #9785](https://github.com/trycua/cua/pull/9785)、[cua PR #9838](https://github.com/trycua/cua/pull/9838)、[UFO README](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/ufo/README.md)
- D 行依据：[cua PR #9647「Realtime Evaluation」](https://github.com/trycua/cua/pull/9647)、[realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx)
- 同一组 14 对任务上 C 与 D 的直接对照：回合制 `live`（Terra）13/14 通过、平均 17.61 s、$0.00584/次；流式（Gemini 4 Live v2 MINIMAL）6/14 通过、平均 7.88 s、$0.06066/次【PR 自述】— [cua PR #9647](https://github.com/trycua/cua/pull/9647)
- cua 官方对两种模式的定位：流式「react faster… on direct pointer/drag tasks」，回合制「score higher on multi-step stateful UI and benefit from high prompt-cache hit rates」【文档】— [realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx)

### Inferences
- **延迟上限的来源各不相同**：A 的上限由固定 sleep 和多次模型调用决定，无法靠换模型解决；B 的上限是「每动作一次完整模型回合」（TTFT + 输出），驱动等待次之；C 把模型回合摊薄，上限变成「批有多长、批内守卫多快」，但批越长模型盲的时间越长；D 的上限接近模型的流式反应时间（cua 原型里 p50 ~0.6 s），驱动已不是瓶颈（单次点击 RTT ~89 ms）。
- OpenAI 宣称的 17x–26x 无法用 B→C 的改进解释（cua 实测 C 相对 B 的墙钟改善只有 9%–37%）；只有 D 这一类（持续看视频、低思考、流式出动作）在量级上对得上——cua 原型里 dispatch/action 从 975 ms 到 242 ms 是 ~4×，动作频率 14.9→71.8/min 是 ~4.8×，而且这还是通用 Live 模型 + 140 行桥接的结果。要达到 Skydive 的量级，差距主要在**模型侧**（为 GUI 操作训练的流式视觉-动作模型），而不是驱动侧。
- 一个务实的混合架构在这些项目里已经有雏形：用 D 的「持续观察 + 可中断」外壳，但决策仍以「小批、已校验、绑定单次 view」的方式下发（cua 的 Pattern 2 就是这么要求的：流式模型也必须串行执行 `computer` 调用并等更新后的 view）。这等于把 C 的安全不变量搬进 D 的时间尺度。
- 对你的产品：DSH 栈目前在 C（`cua_run_code`）；往 Skydive 靠，需要新增的是 D 的三件东西——驱动侧的连续观察与帧通道、带外 Stop/接管、以及一个流式视觉模型会话——其中前两件开源里已有可抄的实现（cua），第三件开源成熟项目里没有。

### Gaps
- D 类只有一个数据点（cua PR 自述，14 对任务，Linux X11，特定 Live 模型），没有独立复现，也没有 macOS 数据；不能据此断言流式路线的准确率上限。
- 没有任何成熟项目在 OSWorld 2.1 上报告「每任务耗时」，无法与 OpenAI 的 ~2 min vs ~11 min 做同口径比较。
- 「Skydive 的速度主要来自模型侧」是基于上述开源对照数据的推断；Skydive 的内部架构未公开核实，本笔记没有其一手技术资料。
- 表中 B 行把 DSH 原生 `cua` 工具归入 B、`cua_run_code` 归入 C，是按文档描述的调用方式分类，未做运行时验证。
