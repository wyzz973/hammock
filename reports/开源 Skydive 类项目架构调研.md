# 开源 Skydive 克隆把回合制伪装成实时

截至 2026 年 12 月 20 日，没有任何一个开源仓库拿出可信证据表明自己复现了 Skydive 的内核，也就是让同一个流式模型持续接收视频和音频、持续输出动作。读过源码的九个头部克隆全部是"按需单帧（或不超过 1 fps 的采样帧）+ 语音转文字 + 请求/响应式通用 VLM + 本地注入"，彼此的差别只在用什么手法把约一秒的模型首 token 时间藏起来，以及安全外壳做得多厚。厂商的官方参考形态和运行半年以上的 Live 会话项目几乎都不让实时模型自己出坐标，主流做法是"实时模型在前台对话、另一个模型在后台动手"。唯一一组同任务的"流式对回合制"对照来自 cua-driver 的 PR 自测：流式把每动作派发从约 1 s 压到 242 ms，通过率却从 13/14 掉到 6/14，单次成本约十倍。本地反射模型在 NVIDIA 工作站上已有 40–280 ms 的公开数字，在 Apple Silicon 上却没有任何人演示过每次决策低于 500 ms。对一套拷贝自 DeepSeek Harness 的 macOS 栈，这些证据意味着三件事：执行层和交互外壳的零件已经很充足，尤其是 cua-driver 一周内补齐的 live 执行面和 Freefall 的可单测外壳模块；"接一个通用 realtime API 就是 Skydive""让实时模型自己出坐标""靠客户端工程补出反射级延迟"这三条路线的现有证据一致为负；真实模型在真实 macOS 桌面上的"看到→点下"延迟、后台投递的可靠性、中文语音和本地模型在 Mac 上的表现则没有公开数据可抄，必须自己测。全文有一个前提：依据的都是静态读码和作者自报数字，没有一个项目被实际运行过。

## 250 多个仓库其实是五类东西，证据几乎全是静态读码

Skydive 发布后六天内，GitHub 上出现了 250 多个自称替代品的仓库。一份社区索引到 12 月 18 日收录了 255 个，认为其中 28 个算认真做的，并自己声明表中特性摘自各项目 README、未经独立测试，毫秒级的头条数字都是开发者自报 ([awesome-skydive-alternatives](https://github.com/manuelpaulo/awesome-skydive-alternatives/blob/b5a4d2d7870819df5e7d991cd65ed4de0f12b967/README.md))。这批仓库不是一类东西，按"它实际是什么"划分，本次调研读过源码的对象落在五类里。

| 类别 | 代表 | 它实际是什么 |
|---|---|---|
| 模型无关克隆 | Freefall、Opensky、DeskDive、Steelman open-skydive、MiniSkydive、Doppio、divemakeup、localdive、wr-web/openskydive | 截图或采样帧 + 通用 VLM + 本地注入，外面包一层实时感外壳 |
| 持久 Live 会话 agent | Qwen-Live-Harness、N.E.K.O、Sutando、Mark-LVIII、TipTour、Luozi、open-sky、elreco/opendive 等 24 个 | 一条 realtime 多模态会话加桌面控制，有直出、委派、分工定位三种接法 |
| 成熟驱动层与框架 | trycua/cua 的 `cua-driver`、DeepSeek Harness、Peekaboo、agent-desktop；Agent S、UI-TARS-desktop、UFO、OmniTool | 不带模型的驱动层，或自带循环的截图 agent |
| 本地动作/反射模型 | Dexter-1 0.8B、Open-Skydive-Reflex-4B、OpenSkydive-9B、LaplAI/gua、NightWatch、Mano-CUA、Holo3.1 | 可本地运行的 GUI 定位/动作模型及其运行时 |
| 非官方客户端与协议拆解 | 三个仓库 | 连接的是 OpenAI 的真实后端，不是克隆；本报告只把其中的设计描述当未验证参照 |

星数在这里不是质量信号。Freefall 创建五天就有约 3.5 万星，真实性未核实；架构上最有新意的两个克隆（Steelman open-skydive 192 星、wr-web/openskydive 36 星）星数都很低；Opensky 的 README 自述整个应用由编码代理写成 ([opensky README](https://github.com/saadkamal/opensky/blob/0d42ee6d0b41cad54bbfb1a7a4355b182ec35b6d/README.md))。能找到的第三方实测只有两篇，结论都偏负面：一篇在无 GPU 的 Ubuntu 上测 Opensky 0.8.0，本地 Qwen3-VL 4B 回答"屏幕上有什么"用了 **52.6 s**，托管模型完成一个桌面任务用了 24.3 s ([Computing for Geeks](https://computingforgeeks.com/opensky-skydive-alternative-linux/))；另一篇在 RTX 5090 上用本地 `qwen3-vl:8b-instruct` 跑四个小任务，DeskDive 完成 2/4、Opensky 1/4、Freefall 0/4，作者认为目前没有一个能替代 Skydive，失败主要出在模型 ([tadadakcode](https://tadadakcode.com/posts/open-source-skydive-alternatives/))。

本报告对每条事实标注证据等级。**【代码】**指调研者在固定 commit 的源码里读到并追到调用点；**【未接线】**指代码存在但主路径不调用；**【自述】**指只见于 README、文档、PR 描述、代码注释或作者自测数字；**【官方文档】**指模型厂商或 Apple 的文档；**【第三方】**指逆向笔记、媒体、论坛或他人复测，本次调研未加验证。有一条限制适用于全文：所有仓库都是浅克隆后只读分析，没有构建或运行任何一个；模型 id 只是仓库里的配置字符串，端点是否可用未验证。

### 一份未经验证的设计参照：第三方拆解里的 Skydive

OpenAI 没有公开 Skydive 的技术文档。三个互相独立的仓库对官方客户端做了拆解，描述大体一致，细节已有出入（例如时间戳单位），协议版本也在变化。本报告只把它当作衡量"克隆离原版多远"的设计参照，不采信为事实，也不记录任何接入方式。

按这些笔记的说法【第三方】，会话是一条持久的实时媒体连接，承载一路硬件编码的屏幕视频（系统光标被合成进画面，帧率上限约 30 fps）、一路麦克风音频和一条有序事件通道，模型输出的坐标就是编码后视频帧的像素。动作不是 function call，而是事件通道上的增量命令批：每条命令经历 `begin → delta → ready`（或 `cancelled`），并带着"模型当时看到的是哪一帧"的采集时间戳，客户端只执行 `ready` 的命令，再带本地时间戳回报结果。指针是先 move 到位再 click 的两段式，光标速度有 deliberate（2600 pt/s）、balanced（5200 pt/s）和瞬移三档。本地检测到用户输入后暂停或取消待执行命令、释放按住的键并回报。服务端下发安全评估的开始与结论，以及带毫秒倒计时和坐标的交互式确认。屏幕标注是一组矢量图元加自由墨迹，标签文字可以 token 级流式预览。没有语音输出，回答靠屏幕墨迹和标签 ([jarvis-arc LINUX_HARNESS_SPEC](https://github.com/TKasperczyk/jarvis-arc/blob/aa401c3f7e03dc167535915535098af1165e81fa/skydive-research/LINUX_HARNESS_SPEC.md))。同一来源的实连测量称，打字指令约 145 ms 被接受，随后的动作批在约 **380–700 ms** 内到达，纯语音时动作可以在说完前约 60 ms 到达 ([jarvis-arc README](https://github.com/TKasperczyk/jarvis-arc/blob/aa401c3f7e03dc167535915535098af1165e81fa/skydive-research/README.md))。

媒体的二手报道补充了可见行为【第三方】：光标速度分 Deliberate / Balanced / Fast 三档，默认召唤键是 Control+Space，移动鼠标即拿回控制，一秒内按两次 Esc 停止，发送消息或永久删除前会暂停几秒供检查；OpenAI 帮助文档的说法更保守，移动鼠标可以暂停，但部分动作可能继续 ([DataCamp](https://www.datacamp.com/blog/openai-skydive))。两家媒体对界面形态的描述并不一致，一家说屏幕顶部的小窗，另一家说蓝色悬浮 orb ([MacStories](https://www.macstories.net/stories/openais-skydive-redefines-computer-use-again/))。调研没有取到 OpenAI 的一手公告或帮助文档，Skydive 自身的速度与精度数字因此不在本报告引用之列。

## 五类实现里，连续视频几乎从不进规划模型

### 模型无关克隆：按需单帧加流式 DSL，把约一秒的 TTFT 藏起来

九个深读过的克隆结论一致：规划模型看到的是按需截取的单帧（个别附几帧运动序列）或不超过 1 fps 的采样帧，语音先转成文字，模型是请求/响应式的通用 VLM，动作在本地注入。下表各格除另注外均为【代码】。

| 仓库 | 规划模型看到的画面 | 会话与动作格式 | 未写完就执行 | 注入 | 语音 | 接管与确认 |
|---|---|---|---|---|---|---|
| Freefall | 每回合 1 帧 + AX 元素表 | 每回合无状态 HTTP 流；行 DSL，像素坐标 | 是 | Drive 模式走 HID 真光标；Background 模式先 AX 再 `postToPid` | app 按住说话；CLI 连续语音可在 partial 上开工 | 0.25 s 内 3 个移动事件即打断，Esc×2；三层安全门 |
| Opensky | 每步 1 帧 | HTTP 或 WS；单工具 `desktop`，`steps[1..8]`，0–1000 归一化 | 否（分支【未接线】） | `AXPress`，或借真光标约 45 ms 再还原 | 本地 whisper.cpp；全仓没有音频播放代码 | mac/Windows 上移动鼠标不暂停；规则为主的风险判定加沙箱审批窗 |
| DeskDive | 回合开始和每个动作后各 1 帧 | HTTP 或手动回合 WS；18 个 function tool，[0,1] 归一化 | 否（明确拒绝） | HID 真光标 | 能量 VAD + HTTP STT，无 TTS | 位移超过 6 px 或任意按键即暂停；确认只认物理点击 |
| Steelman open-skydive | 规划器每次 1 帧；Dexter-1 看帧流 | 无状态 Responses 流；带 `id` 的流式 JSON | 是 | 经 Dexter 走 HID | 本地 MLX STT，句末标点即派发；无 TTS | 动鼠标即以 error 结束任务；危险与否由规划模型自判 |
| MiniSkydive | 1 帧 + 最多 5 帧运动序列 | append-only HTTP 流；行 DSL，像素坐标 | 是 | HID 真光标 | Silero VAD → SenseVoice，无 TTS | 无鼠标接管；安全事件是硬编码桩【未接线】 |
| Doppio | 每步 1 帧（单窗口）+ AX 控件表 | 无状态 Responses；严格 JSON，0..1 分数坐标 | 否（明确拒绝） | `postToPid` / AX | ASR 常开加 TTS，开口即撤销 | 含 `mouseMoved` 的全局监听；只有购买和管理员操作需确认 |
| divemakeup | 每回合 1 帧 | 手动回合 WS；只有 `annotate_screen` 一个工具 | 不执行动作 | 无 | 说完才截图作答 | 执行引擎跑不起来【未接线】 |
| localdive | 每步 1 帧 + AX 树 | 本地 Ollama；单 token 选择题读 logprobs | 否 | HID / `postToPid` | 有 TTS 和自研回声消除 | 位移超过 24 px 暂停，静止 1.5 s 自动恢复 |
| wr-web/openskydive | 1–2 帧，65,536 像素预算 | 本地 vLLM SSE；约 12 token 的 compact DSL | 是 | 真实输入 | 上行 PCM16，全双工只在 harness 层 | 笔记未覆盖 |

依据：Freefall [loop.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/brain/loop.py#L1799)、[prompt.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/brain/prompt.py#L46-L77)、[EventPoster.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/EventPoster.swift#L79-L84)；Opensky [commands.js](https://github.com/saadkamal/opensky/blob/0d42ee6d0b41cad54bbfb1a7a4355b182ec35b6d/app/commands.js)、[pointer.js](https://github.com/saadkamal/opensky/blob/0d42ee6d0b41cad54bbfb1a7a4355b182ec35b6d/app/pointer.js)、[realtime.js](https://github.com/saadkamal/opensky/blob/0d42ee6d0b41cad54bbfb1a7a4355b182ec35b6d/app/realtime.js#L307-L313)；DeskDive [tools.rs](https://github.com/lymvista/DeskDive/blob/2eeee76a34509ca97c34a87158bb8f0b4b9989c5/src/models/brain/tools.rs#L1-L2)、[gate.rs](https://github.com/lymvista/DeskDive/blob/2eeee76a34509ca97c34a87158bb8f0b4b9989c5/src/control/gate.rs)；Steelman [reply.py](https://github.com/Steelman-Labs/open-skydive/blob/62e4c2442c878ee4d99da22e854316488d9fe279/src/open_skydive/agent/reply.py#L348)、[desktop.py](https://github.com/Steelman-Labs/open-skydive/blob/62e4c2442c878ee4d99da22e854316488d9fe279/src/open_skydive/desktop.py)；MiniSkydive [runtime.py](https://github.com/MiG-NJU/MiniSkydive/blob/bb6633032946c41d4046dee34d44bb2cc6c9d611/src/skydive_agent/agent/runtime.py)、[skydive_session.py](https://github.com/MiG-NJU/MiniSkydive/blob/bb6633032946c41d4046dee34d44bb2cc6c9d611/src/skydive_agent/api/skydive_session.py#L434-L441)；Doppio [interaction-plan.md](https://github.com/bigai-nlco/Doppio/blob/88d894023dcded21b4271c979ef6f83a56ec902f/docs/interaction-plan.md)、[Input.swift](https://github.com/bigai-nlco/Doppio/blob/88d894023dcded21b4271c979ef6f83a56ec902f/mac/Sources/Doppio/Input.swift#L28-L33)；divemakeup [types.go](https://github.com/web-casa/divemakeup/blob/27115d3e47d96ee082936923b735609f742e0a9c/internal/engine/realtime/types.go)、[orchestrator.go](https://github.com/web-casa/divemakeup/blob/27115d3e47d96ee082936923b735609f742e0a9c/internal/launcher/orchestrator.go)；localdive [ollama.py](https://github.com/EschatiaLabs/localdive/blob/972af72863fda0d96f738e387d9a469840881a6e/src/localdive/providers/ollama.py#L131-L148)、[takeover.py](https://github.com/EschatiaLabs/localdive/blob/972af72863fda0d96f738e387d9a469840881a6e/src/localdive/safety/takeover.py)；wr-web [LATENCY_AND_TIERS.md](https://github.com/wr-web/openskydive/blob/51c78263926071d129cff6830b8ebd96d8b6fdf0/docs/LATENCY_AND_TIERS.md)。

**感知。** 采集管线可以很快，进到规划模型的却只有一帧。Freefall 的 `SCStream` 配成 `maxFPS = 4`、长边 1280、JPEG 0.7，用 256×160 的亮度网格做变化门、1 s 心跳，每帧之后再补发对应的 AX 元素表；`SCStream` 在静止屏幕上会停止回调，所以它还加了一个用 `SCScreenshotManager` 补拍的看门狗 ([Capture.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/Capture.swift#L36-L41)、[FrameGate.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/FrameGate.swift))。但规划器每回合只取最新一帧，历史以文本进上下文。MiniSkydive 把发射压到约 4.5 fps，只在屏幕运动时附最多 5 帧序列 ([ScreenCaptureEngine.swift](https://github.com/MiG-NJU/MiniSkydive/blob/bb6633032946c41d4046dee34d44bb2cc6c9d611/app/Sources/MiniSkydiveKit/Capture/ScreenCaptureEngine.swift#L171-L175))。DeskDive 只在回合开始和每个动作后截图，realtime 路径限速到每秒一帧，注释写明单独一帧环境画面不会触发响应 ([interactive.rs](https://github.com/lymvista/DeskDive/blob/2eeee76a34509ca97c34a87158bb8f0b4b9989c5/src/models/exchange/interactive.rs#L427-L433))。

**模型与会话。** 主路径都是每回合无状态的 HTTP 流，上下文只留最新一张图，其余用文本表达。接了通用 realtime API 的三个项目（Opensky、DeskDive、divemakeup）都主动把它降级成手动回合，为的是保证"动作对应的是哪一帧"；DeskDive 把 OpenAI Realtime 配成 `server_vad, create_response:false, interrupt_response:false` ([wire/realtime.rs](https://github.com/lymvista/DeskDive/blob/2eeee76a34509ca97c34a87158bb8f0b4b9989c5/src/models/wire/realtime.rs#L71-L79))。Freefall 的 Live 预览模式是这批仓库里形态最像 Skydive 的：一条持久会话同时收麦克风和帧，模型通过 `act` / `find` / `check` / `say` / `draw` / `task` 六个工具行动，目标写成 `@"描述"`，由 Resolver 先查 AX 树再退到 grounding 模型 ([live/agent.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/agent.py#L1-L128))。它的帧率受提供商限制，Gemini Live 是 `max_fps = 1.0`，OpenAI Realtime 是 0.5，因为后者没有视频输入、每帧只能当一条图片条目，旧图还要删掉只留两张 ([live/openai.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/live/openai.py#L1-L53))。README 自己承认真实模型下的结果还在测、OpenAI Realtime 后端没有对线上 API 跑过【自述】 ([README](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/README.md))。

**动作输出与执行。** 这里分成两个阵营。Freefall 和 MiniSkydive 让模型写纯文本行 DSL，流里每凑齐一行就入队执行；Steelman 从未写完的 JSON 里提取已闭合的动作对象立即派发。Freefall 的折中值得注意：安全评估与模型继续输出并发进行，被拒的行之后的行全部跳过，因为后面的行是假设它成功才写的 ([loop.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/brain/loop.py#L1814-L1925))。DeskDive 和 Doppio 在代码和设计文档里明确拒绝这样做，只执行完整的 function call 或完整 JSON，理由是安全审查要看到完整动作。Opensky 写了"首个完整调用提前开跑"的分支，但主程序对所有 client 都传了 `bind`，守卫条件因此恒成立，这条分支永不触发【未接线】。注入方式上，多数克隆直接驱动真实系统光标；不动真光标的只有三种做法，AX 动作、`postToPid`（Freefall Background、Doppio），以及 Opensky 的"借真光标约 45 ms 再移回原位"。

**节拍与延迟。** 所有克隆里"看到→点击"的下界都是一次完整的模型首 token 时间，工程手法只是把它藏起来。藏法有六种：零模型的本地正则口令（Freefall、Opensky、DeskDive 都有）；流式执行；Steelman 的 lookahead（队列只剩一步时就假设成功、发起下一次规划）加两路并发规划和按 `id` 编辑排队中的动作 ([plan.py](https://github.com/Steelman-Labs/open-skydive/blob/62e4c2442c878ee4d99da22e854316488d9fe279/src/open_skydive/agent/plan.py))；MiniSkydive 的 append-only 上下文加空闲时 `max_tokens=1` 预热前缀缓存 ([memory.py](https://github.com/MiG-NJU/MiniSkydive/blob/bb6633032946c41d4046dee34d44bb2cc6c9d611/src/skydive_agent/context/memory.py))；把高频闭环下沉给 0.8B 的运动模型或纯代码（Steelman 的 Dexter-1、Rikinshah787 的颜色反射循环）；以及用"变化帧"而不是固定 sleep 来判断动作生效（Freefall 的 `_settle` 上限 1.5 s）。头条数字则普遍量的是本地环节。Opensky 的 266 ms 测的是"scroll down"命中本地正则的零模型路径，Gemini Live 路径说完到首个动作是 1.16–1.31 s，真实 Linux 桌面中位 **3.47 s**【自述】 ([latency.md](https://github.com/saadkamal/opensky/blob/0d42ee6d0b41cad54bbfb1a7a4355b182ec35b6d/docs/latency.md))。DeskDive 宣传的不到 6 ms 抓屏量的是连续 20 次原始抓屏的墙钟，不含编码、上传和推理 ([bench.rs](https://github.com/lymvista/DeskDive/blob/2eeee76a34509ca97c34a87158bb8f0b4b9989c5/src/bench.rs))。Freefall 的口径最诚实：基准全部离线、用替身模型（TTFT 1200 ms），得到松键到首个动作确认 p50 为 1194 ms（按元素）和 1660 ms（像素点击），真实模型的 fixture 任务中位 3.4–4.3 s【自述】 ([BENCHMARKS.md](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/BENCHMARKS.md))。唯一自训端到端小模型的 wr-web 在 RTX 5060 Ti 上做到约 225 ms/步，代价是图像压到 65,536 像素，另一数据集上只有 2/32【自述】。

**语音。** 没有一个克隆让语音直接进规划模型。Freefall 的 app 是按住说话，松键后才转写，只在 CLI 的连续语音里每 1 s 转写一次 partial，判定模型给出的概率达到 0.7 就先开工 ([voice.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/audio/voice.py#L1-L6))。Steelman 每 300 ms 整段重解码，只提交连续两次一致的前缀，稳定词里出现句末标点就立刻派发一条指令 ([transcription.py](https://github.com/Steelman-Labs/open-skydive/blob/62e4c2442c878ee4d99da22e854316488d9fe279/src/open_skydive/voice/transcription.py))。Opensky、DeskDive、Doppio 的做法相反，用户一开口就取消当前任务。多数克隆不出声：Opensky 全仓没有音频播放代码，Steelman 和 MiniSkydive 只出字幕。这与第三方笔记里"原版没有语音输出"的描述一致，做 TTS 的 Doppio 和 localdive 反而要额外处理回声和打断。

**覆盖层与标注。** Freefall 用两层 `.screenSaver` 级的透明 `NSPanel`，`ignoresMouseEvents`、`sharingType = .none`，一层放伴随光标，一层放绘图，标注和 click/type 走同一条行式指令流 ([Overlay.swift](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallClient/UI/Overlay.swift#L9-L24))。MiniSkydive 用 Metal 墨迹画布，并且会在回传给模型的帧上重画墨迹和红色十字落点，让模型自校准点击偏差。divemakeup 值得看的只有一处：标注坐标用 `observation_id` 找回当时发出的那一帧再投影，屏幕变了就不画 ([frame_registry.go](https://github.com/web-casa/divemakeup/blob/27115d3e47d96ee082936923b735609f742e0a9c/internal/engine/realtime/frame_registry.go))。Steelman 既没有屏幕标注，也没有代理光标覆盖层。

**接管与安全。** 外围做法高度一致：给自己注入的事件打标，用 listen-only 的 `CGEventTap` 观察全局输入，Esc 两次急停，风险确认以规则打底。Freefall 的安全门是三层：硬拒规则、必确认规则（删除或发送快捷键、含换行的文本、名字像发送/支付/凭证的控件）、判定模型的五档风险打分 ([gate.py](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/src/freefall/safety/gate.py#L1-L37))。差的那一端同样值得记住。MiniSkydive 的安全事件是硬编码的放行桩【未接线】，用户还在说话时允许投机执行的动词白名单里包含 `click` 和 `double_click`，慢模型还带一个默认开启的 `run_bash` ([runtime.py](https://github.com/MiG-NJU/MiniSkydive/blob/bb6633032946c41d4046dee34d44bb2cc6c9d611/src/skydive_agent/agent/runtime.py#L44-L46))。Steelman 把是否危险完全交给规划模型自判。DeskDive 在默认坐标模式下点"发送/删除"按钮时没有标签可查，规则挡不住。Doppio 对发送和删除不做确认 ([safety.md](https://github.com/bigai-nlco/Doppio/blob/88d894023dcded21b4271c979ef6f83a56ec902f/docs/safety.md))。所有防提示注入的手段都是一句 prompt 加结构性约束，没有任何评测。

### 持久 Live 会话 agent：长期项目几乎都不让实时模型自己出坐标

确实持有一条持久 realtime 会话并能控制桌面的开源实现至少有 24 个，按"谁来动手"分三种接法：委派 11 个，直出坐标 7 个，直出加可选 grounder 2 个，分工定位 4 个（分类含主观判断，换口径会有 ±2 的出入）。

| 接法 | 含义 | 代表 | 证据给出的结论 |
|---|---|---|---|
| 直出 | Live 模型自己发 click/type 并给坐标 | Mark-LVIII、opensky、Valen open-skydive、live-screen-agent、reflex、skydive-lite | 只在目标可见、一步可达时成立；能跑起来的都在 harness 层补了帧与动作的绑定 |
| 委派 | Live 模型只对话、路由、播报，另一个模型跑自己的感知→动作循环 | Qwen-Live-Harness、N.E.K.O、Sutando、Luozi v2、open-sky、elreco/opendive、OpenSpaceDive | 官方参考实现的形态；固有成本是幻觉完成、播报仲裁、取消转向和交接延迟 |
| 分工定位 | Live 模型说点什么，AX 树或 grounding 模型决定点哪里 | Freefall Live、TipTour、Luozi v1 | AX 路径约 30 ms，grounding 模型这一跳约 1.2–1.5 s |

**感知。** "连续视频"在实践里基本是不超过 1 fps 的 JPEG。Gemini Live 文档规定视频帧最高每秒一帧，不开压缩时音视频会话只有 2 分钟【官方文档】 ([Live API capabilities](https://aistudio.google.com/docs/live-api/capabilities)、[Session management](https://aistudio.google.com/docs/live-api/session-management))；Qwen 文档建议每秒一张图【官方文档】 ([Qwen-Omni-Realtime](https://www.alibabacloud.com/help/en/model-studio/realtime))。成熟项目的默认值甚至不是推流：Qwen 官方 harness 默认 `on-demand`，所谓 Live Feed 是 `setInterval` 重复截图，默认 `DEFAULT_VISUAL_FPS = 1` ([config.ts](https://github.com/QwenLM/Qwen-Live-Harness/blob/b2d17b8706b226ff7792683ecd8f050f18f9752e/packages/qwen-live-harness/src/config.ts#L150-L155))；Sutando 的屏幕默认不推流，按需才以最高 1 fps 送入 ([vision-tools.ts](https://github.com/sonichi/sutando/blob/a6f308805dd4b6fd12782e755d232c643bac160a/src/vision-tools.ts#L49-L57))。真正发视频轨的只有三处：一个 0 星仓库 reflex（Qwen WebRTC，5 fps H.264，模型直出坐标，无任何效果数据），以及用 OpenAI 公开的 `gpt-live-1.2` 的 open-sky（默认 4 fps 且默认关闭）和 elreco/opendive（采集 24 fps）【代码】 ([useOpenSkyVoice.ts](https://github.com/nickvasilescu/open-sky/blob/ecf3fb17f428bd84a6b234c019c7ab7eea722c38/src/hooks/useOpenSkyVoice.ts#L902-L941)、[live-offer.js](https://github.com/elreco/opendive/blob/e906001c747a635c430ae7d325a230c026ed6c64/app/live-offer.js#L1-L75))。后两者的 Live 模型都不动手。

**模型与会话。** 几乎全是 WebSocket。会话续命有三种做法并存：依赖厂商的压缩与 resumption；自己热切换到带文本摘要的新会话（Qwen 官方 harness 在输入 token 超过 196,608 的九成时另开一条连接、空闲时切换，媒体从不进摘要，断线恢复时也绝不重放工具调用）；或者干脆不恢复 ([context-compaction.ts](https://github.com/QwenLM/Qwen-Live-Harness/blob/b2d17b8706b226ff7792683ecd8f050f18f9752e/packages/qwen-live-harness/src/realtime/context-compaction.ts)、[recovering-session.ts](https://github.com/QwenLM/Qwen-Live-Harness/blob/b2d17b8706b226ff7792683ecd8f050f18f9752e/packages/qwen-live-harness/src/realtime/recovering-session.ts#L22))。因为会话会被换掉，N.E.K.O 把任务记录放在 Live 会话之外的 SQLite 账本里，每条新会话再取一份简报 ([reply_turn.py](https://github.com/Project-N-E-K-O/N.E.K.O/blob/cede250b610aab221ee2261d4cb0b07add3a1666/main_logic/core/reply_turn.py#L634-L697))。

**动作输出与执行。** Qwen 官方 harness 的 Live 模型工具表里没有任何 click、type、key、scroll，凡是文件、命令、网页交互和长任务一律走 `handoff` 交给后台 harness，system prompt 禁止在没有回执时声称完成【代码】 ([definitions.ts](https://github.com/QwenLM/Qwen-Live-Harness/blob/b2d17b8706b226ff7792683ecd8f050f18f9752e/packages/qwen-live-harness/src/tools/definitions.ts#L70-L593)、[instructions.ts](https://github.com/QwenLM/Qwen-Live-Harness/blob/b2d17b8706b226ff7792683ecd8f050f18f9752e/packages/qwen-live-harness/src/realtime/instructions.ts#L60-L78))。N.E.K.O 的 Live 模型只有句子级的 `dispatch_task` / `query_tasks`，worker 是另一个模型拿着单一的 `computer` 工具跑自己的循环，每个动作后等 0.6 s 回一张新截图，`cancel_event` 在每次输入前检查 ([desktop.py](https://github.com/Project-N-E-K-O/N.E.K.O/blob/cede250b610aab221ee2261d4cb0b07add3a1666/nekopower/builtin/desktop.py#L15-L73))。与本项目直接相关的是，N.E.K.O 的 worker 运行时 harness 自述移植自 dsh，其桌面工具提示词引用 dsh 的 `packages/experimental/computer-use-cua-driver-native/` ([nekopower-rewrite.md](https://github.com/Project-N-E-K-O/N.E.K.O/blob/cede250b610aab221ee2261d4cb0b07add3a1666/docs/design/nekopower-rewrite.md#L10-L13)、[prompts_nekopower_builtin.py](https://github.com/Project-N-E-K-O/N.E.K.O/blob/cede250b610aab221ee2261d4cb0b07add3a1666/config/prompts/prompts_nekopower_builtin.py#L499))。Sutando 走中间路线，把亚秒级、可逆、语义寻址的小动作（`press_key`、`switch_app`、`scroll`、`click_control(name)`）留在 Live 模型内联，其余写成任务文件交给核心 agent；连"要不要追问"的路由判定也挪给了一个文本模型，因为作者改了四版 prompt，语音模型一次都没停下来问过 ([work-request-check.ts](https://github.com/sonichi/sutando/blob/a6f308805dd4b6fd12782e755d232c643bac160a/src/work-request-check.ts#L7-L9))。两份 `gpt-live-1.2` 代码都用 Client Delegation：委派事件只带元数据不带任务文本，应用要自己从转写片段拼出 prompt，再交给一个自己截图的 worker ([delegationState.ts](https://github.com/nickvasilescu/open-sky/blob/ecf3fb17f428bd84a6b234c019c7ab7eea722c38/src/lib/delegationState.ts))。

长期项目里只有 Mark-LVIII 走直出：Live 模型给的像素坐标直送 `pyautogui.click`，工具调用还阻塞接收循环。它的 issue 里是典型的幻觉完成，而作者为闭源的多步插件准备的基础设施是 AX/UIA 树加 OCR，并在代码里写下原则："A click lands on an ELEMENT, not on a coordinate a model made up" ([core/screenact.py](https://github.com/FatihMakes/Mark-LVIII/blob/87ae1c6c50acbbee19020fe646b0f04512a70635/core/screenact.py#L4-L18))。

"Live 会话里模型出的坐标不能直接信"有三份独立证据指向同一方向。Luozi v1 做了对照实验：离线调用同一模型 12/12 命中、误差 0.4–4.4 px，放进在线 realtime 会话加完整工具后，三次任务的自报坐标偏出几十到两百多个归一化单位，放开执行后点中别的控件、像素差校验通过、任务被记为成功，真实状态却没有变化【自述】 ([FASTPATH_EXPERIMENTS.md](https://github.com/Zmmion/luozi/blob/7ea4a5de65a9d6c82a62e23161a9238d8f657241/docs/FASTPATH_EXPERIMENTS.md#L5-L71))。icode-dive 的成组评测里 Gemini 4 Live 是 35/48，"滚动后再点击"0/3，歧义指令 0/9，模型还口头叙述了并未发生的操作【自述】 ([icode-dive 评测](https://github.com/icodehq/icode-dive/blob/e743e27c2af8699b0fb1a344ac2647d88778aa2d/docs/evaluation/results/2026-12-18-gemini-live.md#L15-L60))。Sutando 把指点交给一个关闭思考的非 Live 视觉模型后才落到 1–3 px，注释里记录另一个模型偏了 108 px ([browser-tools.ts](https://github.com/sonichi/sutando/blob/a6f308805dd4b6fd12782e755d232c643bac160a/src/browser-tools.ts#L588-L594))。这三份都是作者自测、样本很小，也没有人给出严格归因。Luozi 作者两天后推倒重写，复盘是瓶颈不在模型大小，而在于把实时语音模型当成了视觉点击控制器；v2 里 Live 模型零工具、只当耳朵，三项任务合计用时从 189.6 s 降到 28.4 s【自述，作者注明不是严格 A/B】 ([luozi-v2 ARCHITECTURE.md](https://github.com/Zmmion/luozi-v2/blob/bb03629c4a7addff265a7ba4ec20834420a30b9f/ARCHITECTURE.md#L1-L16)、[EVALUATION.md](https://github.com/Zmmion/luozi-v2/blob/bb03629c4a7addff265a7ba4ec20834420a30b9f/EVALUATION.md#L155-L167))。

**节拍与延迟。** 委派的延迟取决于 worker 选型和交接跳数，而不是委派这个形态本身。Sutando 内联语义动作的中位是 0.25–0.81 s，委派给 CLI 编码 agent 的"任务写入→结果返回"中位是 **35.6 s**【自述，PR 日志】 ([PR #7382](https://github.com/sonichi/sutando/pull/7382))。OpenSpaceDive 让转写直送一个快视觉循环、不经语音模型转调工具，设计文档自报单步约 0.5 s【自述】 ([DESIGN.md](https://github.com/xuhao1/OpenSpaceDive/blob/13c4b691de5fd463cea9bbfc8610f642ee61aa42/docs/DESIGN.md))。Luozi v1 的分工定位从说完到点击要 3.3–3.9 s，其中 grounding 一跳就占 1.2–1.5 s，降分辨率也不提速【自述】 ([LATENCY_OPTIMIZATION.md](https://github.com/Zmmion/luozi/blob/7ea4a5de65a9d6c82a62e23161a9238d8f657241/docs/LATENCY_OPTIMIZATION.md))。

**语音。** 全双工语音是 Live 会话真正不可替代的贡献，icode-dive 自报打断在语音起始后 67–227 ms 停止播报。但很多实现主动关掉了它：Luozi v1 在执行工具期间不转发麦克风，因为服务端 VAD 会开新回合并使在途的 function call 失效 ([engine.py](https://github.com/Zmmion/luozi/blob/7ea4a5de65a9d6c82a62e23161a9238d8f657241/engine.py#L694-L701))；Mark-LVIII 说话时不上传麦克风；Qwen 官方 harness 用 `semantic_vad` 但设 `create_response:false`，由自己的 daemon 仲裁何时回应。只说不做是 realtime 模型的通病，Luozi 记录它所用的 realtime API 不支持强制工具调用，为此加了一个离线的强制工具规划器兜底 ([FORCED_FALLBACK_PLANNER.md](https://github.com/Zmmion/luozi/blob/7ea4a5de65a9d6c82a62e23161a9238d8f657241/docs/FORCED_FALLBACK_PLANNER.md))。

**覆盖层与标注。** 这一类的浮层基本只做状态、字幕和指点，例如 Sutando 在穿透窗口里飞一个贝塞尔指针。Luozi 的悬浮窗没有排除出截屏，回退规划器曾把它的红色停止按钮当成点击目标。

**接管与安全。** 这一类读到的实现全部使用真实系统光标或前台输入，没有发现后台虚拟光标。跨接法的头号故障是幻觉完成：N.E.K.O 的任务刚被受理就被说成做完了 ([#3717](https://github.com/Project-N-E-K-O/N.E.K.O/issues/3717))，Sutando 的语音声称下了订单却没有任何工具调用 ([#4499](https://github.com/sonichi/sutando/issues/4499))，Mark-LVIII 说已关闭的应用还开着 ([#90](https://github.com/FatihMakes/Mark-LVIII/issues/90))。各家对策相同，把证据作为数据回灌并禁止无证据宣称成功；Sutando 甚至要校验模型那一轮话里是否真的出现了结果中的数字 ([live-agent-runtime.ts](https://github.com/sonichi/sutando/blob/a6f308805dd4b6fd12782e755d232c643bac160a/src/live-agent-runtime.ts#L164-L178))。委派形态下打断和转向普遍是弱项：Sutando 已开始的任务不能中途停，elreco/opendive 的文档承认打断无法撤销已经落到应用里的动作 ([live-video.js](https://github.com/elreco/opendive/blob/e906001c747a635c430ae7d325a230c026ed6c64/app/live-video.js#L100-L146))。

厂商文档站在同一边。OpenAI 把 GPT-Live 的公开 API 直接设计成前台对话加后台委派，并写明两种委派模式的后端都收不到 Live 视频轨，模型会对视频采样和缩放、可能读错小字，打断口语对话也不会取消后台工作【官方文档】 ([Delegation and tools in GPT-Live](https://developers.openai.com/api/docs/guides/live-delegation.md)、[Voice over WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live))。Google 的 Live 工具支持表里只有搜索和 function calling，全页没有 computer use【官方文档】 ([Tool use with Live API](https://aistudio.google.com/docs/live-api/tools.md.txt))。Qwen 团队自己的参考实现就是委派式 harness。三家里没有任何一份官方样例把 Live 视频和电脑控制接在一起。

### 成熟驱动层：只有 cua-driver 在一周内补齐了实时执行面

仍在高频迭代、对本课题最有参考价值的是三个驱动层项目：trycua/cua 的 Rust `cua-driver`（12 月 14 至 20 日发了 20 个版本）、vercel-labs/agent-desktop 和 openclaw/Peekaboo ([cua-driver CHANGELOG](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/CHANGELOG.md))。传统的截图循环框架要么已归档（UI-TARS-desktop），要么停更两个月（UFO），要么主线变成了托管别家 harness 的桌面壳（Agent S）。行业重心已经从框架自带 agent 循环转到"驱动层加自带 harness"：cua 弃用了自己的 Python agent SDK ([cua agent README](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/python/agent/README.md))，agent-desktop 明说循环在调用方、驱动里没有模型 ([agent-desktop README](https://github.com/vercel-labs/agent-desktop/blob/433a9ca3624e44ebdd56827e9b5017fb19803a32/README.md))。DeepSeek Harness 的 macOS helper 在血统上改编自 cua-driver 的部分行为 ([cua-macos/native/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/native/README.md))。今天并存的循环有四种。

| 循环 | 使用者 | 每动作的模型调用 | 输入方式 | 代码或文档里的时间下限 |
|---|---|---|---|---|
| 截图-睡眠循环 | Agent S3、UI-TARS-desktop、OmniTool、UFO | 1 到 3 次 | 全局 HID（pyautogui / nut-js） | 固定 sleep 1–2.7 s 再加模型延迟 |
| 快照/ref 工具调用循环 | agent-desktop、Peekaboo、cua 旧工具面、DSH 原生 `cua` 工具 | 约 1 次 | AX 动作 + PID 定向事件，默认后台 | cua 0.73.7 在 macOS 上一次 click 0.6–1.2 s |
| 程序化/批量循环 | DSH `cua_run_code`、cua `run_script` 与 `computer`（最多 12 个动作） | 1 次摊到 N 个动作 | 同上 | cua 四次点击的批 81.6 ms |
| 连续观察 + 流式模型 | cua `experimental-realtime` 加 Gemini Live 桥（原型） | 持续会话 | 同上，仍串行执行 | 派发 242 ms/动作，反应 p50 612 ms |

**感知。** 成熟项目里没有一个把连续视频帧喂给模型当默认路径，主流是每步一次 AX 树加可选的单窗口截图。连续观察被拆成两条互不相干的管线，给人看的高帧率像素流和给模型看的离散 view。DSH 的 `app-cast` 是前者，默认 15 fps，文档写明预览帧不消耗模型 token ([app-cast README](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/app-cast/README.md))。cua 新的 live 引擎是唯一把窗口级连续观察做给模型的：原生重绘事件只当唤醒信号，捕获按需进行，`MIN_PERIOD = 80ms`，SHA-256 去重，内存里只留 4 帧【代码】 ([live/camera.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/camera.rs))。DSH 这边，模型必须显式调用 `getAccessibilityTree()`，`showDiff` 可以只返回增量；截图要经过 attachment store 的准入与尺寸校验才进模型，调研者判断这条为可回放历史设计的路径对实时循环来说每帧成本过重 ([cua-macos README](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md))。

**决策与动作输出。** 降延迟的主流手段是一次模型调用产出一段程序或一批动作。DSH 的 `cua_run_code` 在每个 Agent 独立的持久 Node 环境里跑 TypeScript ([cua README](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua/README.md))；cua 的 `run_script` 用内嵌 QuickJS，live `computer` 的一个 `Turn` 最多 12 个动作 ([live/program.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/program.rs))。成熟项目普遍把完整、已校验的动作批当作最小执行单元：Peekaboo 要等工具参数拼完整才派发，cua 的 RFC 明确写部分模型输出不能触发输入，并点名拿两个 Freefall 实现作对照 ([RFC 9645](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/rfcs/9645-live-window-observation.md))。流式提前执行是 Skydive 克隆才有的做法。

**执行。** 不抢用户鼠标和焦点已经是驱动层的默认契约，手段是 AX 动作优先加 PID 或窗口定向事件。DSH 有四级打扰度，从完全后台到系统输入，并自己承认后台输入依赖私有 SkyLight 符号，系统更新可能让它失效 ([cua-macos README](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use/cua-macos/README.md))。后台能力的真实水平有基准可查：Cua Driver Bench 由 cua 设计任务、Scale AI 跑 macOS 与 Linux，macOS 上"完整后台通过"cua-driver 是 **23/40（58%）**，agent-desktop 8/40，browser-use 的 macos-harness 1/40；共同短板是后台 hover 无法在不移动真实指针的情况下实现，macOS 后台 drag 在 cua-driver 上 0/5，弹出菜单会在用户窗口上闪约 50 ms【自述，部分由第三方执行】 ([cua-driver-bench](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md))。

**节拍与延迟。** 截图循环型框架每步有 1–3 秒的硬编码 sleep。Agent S3 执行前后各睡 1 s，启用反思时每个动作三次模型调用 ([cli_app.py](https://github.com/simular-ai/Agent-S/blob/20a80fc5f3988750668ab8689e30086eef879a7e/gui_agents/s3/cli_app.py))；OmniTool 至少 2.7 s ([computer.py](https://github.com/microsoft/OmniParser/blob/a25511420c0785b4d1b92c0809aabf29cbb01285/omnitool/gradio/tools/computer.py))。驱动型项目的时间过去主要花在动作后等窗口变化和光标动画等到位上，cua 在三个 PR 里把它们基本清零：`move_cursor` 中位从 760 ms 到 2 ms，四次点击的批从 3,981 ms 到 1,176 ms，换成事件驱动核心后到 81.6 ms【自述，均为 Linux 合成环境】 ([PR #9746](https://github.com/trycua/cua/pull/9746)、[PR #9785](https://github.com/trycua/cua/pull/9785)、[PR #9838](https://github.com/trycua/cua/pull/9838))。macOS 上没有同口径数字，只有一份社区 issue 的自测：0.73.7 的一次 click 含动作后观察约 0.6–1.2 s，warm 截图中位约 133–138 ms，窗口计划缓存 2 s 过期还会带来周期性的约 500 ms 截图停顿 ([issue #9712](https://github.com/trycua/cua/issues/9712))。

**实时化。** 在检查过的成熟项目里，只有 cua 对实时 computer-use 做出了成体系的回应。Skydive 发布次日它开出 RFC 和一个 12,750 行的 PR，五天内合入 live 窗口观察引擎、打包的 `computer` 工具、非阻塞光标、双通道传输（Stop 带外，p99 约 1 ms）、事件驱动的 `DesktopState` 和 `FocusLease`；帧推送和结构性中断通知留在 `experimental-realtime` 特性后面 ([PR #9647](https://github.com/trycua/cua/pull/9647)、[PR #9829](https://github.com/trycua/cua/pull/9829))。它刻意不把模型放进驱动，并用自己的数据说明原因：同一组 14 对任务上，回合制的 Terra 通过 **13/14**、平均 17.61 s、每次约 $0.006；流式的 Gemini 4 Live 通过 **6/14**、平均 7.88 s、每动作派发 242 ms、每次约 $0.061，剩余失败被归为模型侧的幻觉和误点而非驱动瓶颈【自述，14 对任务，仅 Linux X11】。它的指南给出的定位是，低思考的流式会话在直接的指针和拖拽任务上反应更快，回合制视觉模型在多步有状态界面上得分更高，且受益于提示缓存 ([realtime-agent.mdx](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/docs/content/docs/cua-driver/guides/realtime-agent.mdx))。DSH 官方到 12 月 17 日没有任何实时计划的公开痕迹，只有一条社区功能请求，指出官方语音输入只是把整段转写放进草稿 ([discussion #15935](https://github.com/deepseek-ai/deepseek-harness/discussions/15935))。

**语音、覆盖层、接管。** 成熟项目里没有流式语音，也没有模型在屏幕上画注释的实现；Peekaboo 反而移除了不可用的实时语音入口 ([Peekaboo spec](https://github.com/openclaw/Peekaboo/blob/fe9e779220d3fff3846211c426888eca52d738db/docs/spec.md))。覆盖层光标是标配，真正稀缺的是接管检测与让出，cua 有成体系的做法：会让窗口闪动的后台动作要先等用户空闲（`IDLE_THRESHOLD = 3 s`、`POINTER_THRESHOLD = 500 ms`，超时返回可重试的 `user_busy`），并利用了一个性质，发给 pid 的事件不改变 HID 系统状态，所以读系统 HID 空闲时间就能区分人和 agent ([user_activity.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver-core/src/user_activity.rs))。DSH 的外部输入监控则自述可能被 PID 定向的后台输入和纯 AX 自动化绕过。

### 本地反射模型：NVIDIA 上 40–280 ms，Mac 上最好 700 ms 以上

本地可跑的 GUI 模型已经分成两类。一类是每步生成思考加动作文本的慢速全能 agent（Mano-CUA-2.0-4B、Holo3.1、Fara1.5、UI-TARS-1.5），另一类是 2026 年 10 月之后出现的反射、运动或决策模型（Dexter-1 0.8B、Open-Skydive-Reflex-4B、OpenSkydive-9B、LaplAI/gua、NightWatch-0.8B），专为高频、短输出或只读 logits 设计。

**感知与输出。** 反射模型吃帧流而不是单张截图，输出压到极短。Dexter-1 每步输入一句指令、最新帧、200 ms 前的一帧、光标周围的放大裁剪和最近 2 秒的鼠标状态，由动作头直接给出目标位置和手势，只做指针操作【自述】 ([Dexter-1 模型卡](https://huggingface.co/SteelmanLabs/Dexter-1-0.8B))。Reflex-4B 的语法限定每次只输出一个不超过 24 token 的动作，含显式的 `WAIT`，另有拒绝（`NOT_VISIBLE / AMBIGUOUS / BLOCKED`）和两帧动作后校验模式【代码】 ([reflex/grammar.py](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/grammar.py))。gua 不生成文本，对来自 macOS Vision OCR 的候选元素做多选题，从一次共享前向读出各选项概率 ([cua_decide.py](https://huggingface.co/LaplAI/gua/blob/main/inference/cua_decide.py))。这些模型几乎都不做规划，共同的架构假设是云端规划器把任务拆成一句话级的子指令，本地模型高频执行、校验或拒绝。

**节拍与延迟。** 真正为实时设计的工程手法集中在三处。Reflex 的滚动 KV 引擎只对新帧做增量前向、定期重建缓存，并用 192×112 灰度的像素差跳过静止帧，自报每帧约 62 ms【代码 + 自述，仅 PyTorch/CUDA】 ([streaming_engine.py](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/streaming_engine.py))。Dexter 把每次预测展开成 4 个间隔 33 ms 的鼠标状态，macOS 适配器用 `SCStream` 采集、`CGEventPost(kCGHIDEventTap)` 注入。gua 用共享前缀的 KV 快照与恢复。慢 agent 的运行时则仍是整段重新预填充、等完整回复、再固定等待：Mano-AFK 的 `ACTION_DELAY` 是 2 秒 ([config.py](https://github.com/Mininglamp-AI/mano-afk/blob/588bf30a96717a5884a70d657c650cadd06aaf64/scripts/config.py))，Holo 的桌面运行时每个动作后等 1 秒 ([holo-desktop-cli CHANGELOG](https://github.com/hcompai/holo-desktop-cli/blob/88281a311c1623dcdf30962c58a229fab564a963/CHANGELOG.md))，这些 harness 本身就把节奏压在每秒一步以下。

硬件差距是这一类的核心事实。低于 500 ms 乃至 40–160 ms 的数字全部来自 NVIDIA 工作站级 GPU：一份同 GPU 榜单上 Dexter-1 的 step p50 是 39.6 ms，Holo-3.1 0.8B 是 230.1 ms，榜单自己说明数字常常不含屏幕捕获、规划和输入注入，而且测量方本身是参赛者【第三方】 ([openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/))。在 Apple Silicon 上，公开的最好水平是 Dexter-1 MLX 路径的往返 **700 ms 以上**，官方说明模型不是为这个延迟训练的、部分手势会失败【自述】 ([dexter README](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/README.md))。4B 级生成式 agent 在 Mac 上更慢，Mano-CUA-2.0-4B 在 MacBook Pro M5 16GB 上平均每步 **7.9 s**【自述】 ([Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md))。形态最接近 Skydive 的 OpenSkydive-9B 明确不支持在 Apple Silicon 上跑模型，Mac 只能当远程 GPU 的客户端 ([docs/MACOS.md](https://github.com/approximatelabs/OpenSkydive/blob/main/docs/MACOS.md))。调研者按 M5 Pro 的预填充速度推算，4B 模型配滚动 KV 大约能到 1–2.5 Hz、2B 模型 2–4 Hz，但这只是推算，没有任何实测支持。

精度数字同样不能直接引用。同一个模型在不同来源下差距巨大，Holo2-4B 在聚合站上是 68.6%，同 GPU 复测只有 38.2%，各来源的落差方向一致，复测总是更低，最可能的原因是输入分辨率和提示格式不同，但没有证据确认 ([benchmarklist](https://benchmarklist.com/benchmarks/screenspot_pro/)、[openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/))。多步任务上，不超过 9B 的本地模型在别人的 harness 里只有约 27–40%，结论是它们不能独立承担规划。

**接管与安全。** Dexter 客户端在用户移动鼠标时以 `UserTookControl` 结束会话，同一时间只允许一个会话持有屏幕。Reflex 的服务端带高风险关键词闸门和窗口/帧哈希绑定，过期或错窗会被拒 ([reflex/server.py](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/server.py))。语音和屏幕标注基本不在这一类的范围内。

学术侧给出的方向与社区工程一致：小而快的模型不必会做任务，只需回答少量时间敏感的问题。NightWatch 用 0.8B 的守望者流式监视界面，在不改主 agent 的前提下把非推理耗时降了 33%【论文自报】 ([NightWatch](https://arxiv.org/html/2611.28947))；Chronotope 在提交前用最新观察更新待执行点击的坐标，在一个合成的移动目标任务上把成功率从 0% 提到 100%，其代码仓库在调研时返回 404 ([Chronotope](https://arxiv.org/html/2611.31522))。

### 把所有延迟数字放在一起：没有一个是真实模型在真实桌面上的"看到→点击"

| 对象 | 数值 | 条件 | 等级 |
|---|---|---|---|
| Skydive（参照） | 动作批约 0.38–0.7 s 到达 | 打字指令后的实连观察 | 【第三方】 |
| cua 流式原型 | 派发 242 ms/动作，反应 p50 612 ms，6/14 通过 | Gemini 4 Live 加桥接原型，Linux X11 | 【自述】 |
| cua 回合制 live | 派发 1,024 ms/动作，13/14 通过 | Terra，同一组任务 | 【自述】 |
| cua 驱动侧 | 四次点击的批 81.6 ms | 事件驱动核心，Linux GTK 合成环境 | 【自述】 |
| cua 0.73.7（macOS） | click 0.6–1.2 s，warm 截图约 135 ms | 社区 issue 自测 | 【自述】 |
| Freefall | 首个动作确认 p50 1,194 / 1,660 ms | 替身模型的离线基准 | 【自述】 |
| Opensky | 说完到首个动作 1.16–1.31 s；真实桌面中位 3.47 s | Gemini Live，合成图 / Linux | 【自述】 |
| Sutando | 内联语义动作 0.25–0.81 s；委派 35.6 s | PR 日志统计的中位数 | 【自述】 |
| Luozi v1 | 说完到点击 3.3–3.9 s | Qwen realtime 加 API grounder，单次测量 | 【自述】 |
| wr-web | 约 225 ms/步，17/24 | 自训 3B，RTX 5060 Ti，虚拟桌面 | 【自述】 |
| Dexter-1 0.8B | NVIDIA 上 step p50 39.6 ms；MLX 上 700 ms 以上 | 他人同 GPU 复测 / 厂商说明 | 【第三方】/【自述】 |
| Mano-CUA-2.0-4B | 7.9 s/步 | MacBook Pro M5 16GB | 【自述】 |

这些数字口径不一，不能横比，但形状很清楚。没有任何项目给出真实模型、真实桌面下"看到新信息→点击"的延迟分布。亚秒数字要么来自零模型的本地路径，要么在 NVIDIA 或合成环境里测得，要么用了替身模型，要么是 Sutando 内联按键这类不需要看屏幕的语义小动作。

## 外围做法高度趋同，分歧集中在七个设计点

趋同的是外围，而且趋同到可以当清单用。至少三个独立实现撞上了同样的做法：帧发送用变化门控加心跳而不是定时全量截图；历史里只留最新一张图，其余用文本表达；"scroll down"这类口令走零模型的本地正则；给自己注入的事件写 `eventSourceUserData` 标签，再用 listen-only 的事件 tap 区分人和代理；Esc 两次急停，窗口 0.35–1.0 s 不等，Freefall 的 `KillSwitch` 取 1.0 s，与二手报道里 Skydive 的说法一致 ([Safety.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Safety.swift#L79-L154))；风险确认以规则打底，模型只能加严不能放宽，并用"被按下控件自身的名字是否是风险词"兜底，因为判定模型对同一次按压的打分每次都不一样 ([gate.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/safety/gate.py#L1-L52))；大模型规划、小模型判定或定位的双脑结构（Freefall、Doppio、Steelman、DeskDive 都是）。

最重要的一条共识是动作与它所依据的那一帧绑定，过期即拒。Opensky 把截图与动作一次性绑定并在点击前复核像素块，DeskDive 用 `generation_id / scene_revision / observation_id` 信封，Valen 在每帧页脚烧入帧 ID 要求模型抄回，cua 的 view 单次有效，agent-desktop 的 ref 绑定快照，第三方笔记里原版的采集时间戳也是同一思路。这条不变量解释了为什么通用 realtime API 上的"持续视频流"没有被真正利用：动作依据的仍是某一张确定的帧，流只是让会话保持热着。

覆盖层也有两条收敛的工程结论。第一，把自己的覆盖层排除出采集，而不是隐藏再截。但只靠 `sharingType = .none` 不够：有开发者报告 macOS 15.4 以后这类窗口仍被 ScreenCaptureKit 捕获，Apple 工程师的回复是目前没有阻止截屏的公开 API ([Apple Developer Forums](https://developer.apple.com/forums/thread/792152))，所以 Freefall、clicky、cua 都另有按窗口号或应用显式过滤的 `SCContentFilter` 路径 ([Capture.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/Capture.swift#L417-L430))。第二，实时场景下动画不阻塞输入。Freefall 从一开始就让光标与动作并行飞行，并在安全判定开始时预飞到目标；cua 的 README 仍写着点击等光标到达，现行 macOS 代码的注释却写明输入派发从不等待视觉到达，等待函数只留在测试里 ([overlay.rs](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs#L745-L789))。DSH 的 `prepare` 握手是反过来的，指针类输入最多等 2 秒 ([DSH 架构笔记](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/.agents/notes/archived/architecture/2026-12-09-cua-animations-animator-process.md))。

分歧集中在七处，它们才是架构上真正要做的选择。

| 分歧点 | 一端 | 另一端 | 证据的倾向 |
|---|---|---|---|
| 模型没写完就执行 | Freefall、MiniSkydive、Steelman 流式派发 | DeskDive、Doppio、Peekaboo、cua 只执行完整已校验的批 | 流式换来 0.5–1 s，代价是安全审查看不到完整上下文；Freefall 的并发评估加拒后全跳是目前唯一认真的折中 |
| 坐标由谁出 | 规划器直接出像素或归一化坐标 | 规划器只出语义描述，AX 树优先、grounding 模型兜底 | Live 会话里的自报坐标有三份负面证据；语义寻址还能让标注跟随窗口移动 |
| 谁来动手 | 实时模型直出动作 | 实时模型只做前台，独立 worker 动手 | 官方 API 形态和多数长期项目都在后者；后者要预算防幻觉完成和播报仲裁的工程量 |
| 话没说完就动手 | MiniSkydive 在 partial 上投机点击；Steelman 等句末标点；Freefall CLI 问判定模型 | Opensky、DeskDive、Doppio 一开口就取消当前任务 | 没有效果数据；投机执行必须限定在可逆动作上 |
| 鼠标一动怎么办 | 暂停并自动恢复（localdive）；暂停等人（DeskDive、Freefall Drive） | 直接终止（Steelman）；不理会（Opensky、Freefall Background、MiniSkydive） | 取决于是否驱动真实光标；暂停后如何与规划器状态对账，没有完整方案可抄 |
| 确认的默认值 | Freefall 必须批准，60 s 超时即拒 | benson 对发消息和开链接用 3 s 倒计时后自动继续 | 后者更接近二手报道里原版"暂停几秒供检查"的形态；Freefall 有过度确认的 issue |
| 光标窗口放哪 | 每屏一个 `.screenSaver` 级全屏层（Freefall、clicky、Peekaboo） | 贴在目标窗口正上方（cua-driver、open-computer-use、DSH） | 后者才能表达"agent 在后台窗口操作"；两者可并存，指针贴窗、HUD 与标注全屏 |

"后台虚拟光标"在几份调研里的说法表面上互相矛盾，其实是范围不同。Live 会话 agent 和多数克隆都驱动真实光标；不抢光标的投递只存在于驱动层（cua-driver、DSH、Peekaboo、agent-desktop）和少数克隆的局部路径（Freefall Background、Doppio 的 `postToPid`、Opensky 的借光标）。没有一种是通用的，Freefall 在动作无效时给模型的反馈里专门提示后台模式下 Return 可能不会提交表单。README 的夸大也有固定模式，值得在读任何新仓库时先排除：把本地环节的毫秒数当头条，把有 WebSocket 说成实时或全双工，把有单测但零调用点的模块列进功能表。

## 对 DSH 派生栈：零件充足，速度不在客户端

先给这套栈定位。Swift helper 加写 TypeScript 的 `cua_run_code` 属于程序化/批量循环那一档，驱动血统是 cua-driver 一个旧快照的 Swift 改写，贴目标窗口的 `NSPanel` 覆盖层属于"后台虚拟光标"的正确窗口策略 ([WindowFeedback.swift](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/packages/computer-use/cua-animations/native/macos/WindowFeedback.swift))。它与 Skydive 形态之间隔着三样东西：驱动侧的连续观察与帧通道，带外的 Stop 与接管，一个流式的视觉动作模型。前两样开源里有可抄的实现，第三样没有。

证据对"速度从哪来"的回答很一致。cua 的数据显示去掉盲等之后驱动不再是瓶颈，单动作可以到十几毫秒；把工具面压成两个工具并改用批量执行，墙钟只下降 8.7%–36.8%；只有换成低思考的流式模型，每动作派发才从约 1 s 降到 0.24 s，而准确率同时腰斩。所以要追 Skydive 的量级，差距主要在模型侧，客户端工程能做的是把剩下的延迟藏好、把不该有的等待清零。这是基于开源对照数据的推断，原版的内部架构没有一手资料可以核实。

### 可借的零件按层分布，驱动层与外壳层最厚

| 需要的能力 | 首选参考 | 借什么 | 注意 |
|---|---|---|---|
| 连续窗口观察 | cua `live/camera.rs`（MIT） | 重绘事件只当唤醒、80 ms 限频、去重、4 帧环，天然给出"画面是否稳定"的信号 | 上游一天多版，RFC 仍在评审 |
| 守卫批执行 | cua `live/program.rs` | 单次有效 view、最多 12 个动作、逐步守卫，回执与新 view 同包返回 | 模型被挡在原始修饰键和桌面坐标之外 |
| 带外 Stop 与帧通道 | cua PR #9829、`experimental-realtime` | 控制流与像素流分道，帧推送与结构性中断通知 | 实验特性，默认构建不带 |
| 让出与空闲门控 | cua `user_activity.rs`、`FocusLease` | PID 定向路线下用 HID 空闲时间区分人和 agent | 数值阈值需在本机重测 |
| 接管仲裁与急停 | Freefall `InputArbiter`、`KillSwitch`、`releaseAll` | 纯逻辑、可单测；停止时先把按住的鼠标键拖回按下点再松开，进程退出时也释放 | 需补 Karabiner 类重映射器的去抖 |
| 光标运动 | `cua-cursor-motion`、Freefall `Flight.swift` | 规划与渲染分离，Fitts 定律时序，速度档位 | 现行实现都不让输入等动画 |
| 标注层 | Freefall draw DSL 与 `DrawOverlay.swift` | 与动作同流的行式指令，像素、0–1000 网格、元素引用三种坐标，只讲解不操作的 Guide 模式 | 不为索要密码的文字画标注等安全规则要一并带走 |
| 覆盖层排除 | cua `capture_exclusion.rs`、Freefall 的 `SCContentFilter` | 只在给 agent 截图那一刻排除，并如实报告是否排除成功 | 不能只靠 `sharingType` |
| 确认 | benson `SafetyGate.swift`、Freefall `BuddyModel.swift` | 分级确认与 3 s 自动继续；防 agent 自己点掉确认的四道防线 | 没有任何仓库实现按住确认 |
| 语音 | sherpa-onnx、Apple `SpeechAnalyzer`、Freefall `voice.py`、benson 的 VPIO | 中文用 SenseVoice-Small 或流式 zipformer；partial 加一次小模型判定"意图是否完整"；外放时的回声消除 | Parakeet v3 不含中文；被调研仓库无一使用 WhisperKit |
| 权限与引导 | Freefall `InputReadiness.swift`、cua 内置的 PermissionFlow | 每次请求时检查就绪，用真实帧证明录屏授权生效；拖拽式引导面板带中文本地化 | macOS 27.3 的权限拆分见下文 |
| 前后台分工 | N.E.K.O | Live 前台、移植自 dsh 的 harness 作 worker、任务账本、句子级派发 | 它的 issue 列表就是这条路的踩坑清单 |
| 测量与回归 | cua 的 `timeline`、Cua Driver Bench | 每步起止与窗口变化时间；后台不打扰的 8 项判据 | 任务由 cua 设计 |

依据：[camera.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/camera.rs)、[program.rs](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/libs/cua-driver/rust/crates/cua-driver/src/live/program.rs)、[EventPlan.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/EventPlan.swift#L193-L212)、[cua-cursor-motion README](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cua-cursor-motion/README.md)、[draw.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/draw.py#L1-L33)、[capture_exclusion.rs](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cursor-overlay/src/capture_exclusion.rs#L4-L60)、[SafetyGate.swift](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Security/SafetyGate.swift#L5-L47)、[BuddyModel.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/BuddyModel.swift#L161-L212)、[catalog.js](https://github.com/Mars-CRM-Agent/OpenSkydive/blob/04c7fa704b/src/voice/catalog.js#L41-L72)、[InputReadiness.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/InputReadiness.swift#L21-L55)、[PermissionFlow](https://github.com/trycua/cua/blob/555661a29b/apps/cua-spaces-macos/Vendor/PermissionFlow/README.md)。

DSH 自己还有三块没接进模型循环的积木可以直接用：`getAccessibilityTree({ showDiff: true })` 的 AX 增量，`app-cast` 的 15 fps 预览与 overlay 插槽，以及输入前的 `cua/operation-prepare` 钩子。DSH 文档还列了两个把上游 Cua Driver 当 provider 挂载的实验适配包，这意味着在现有架构内对齐到上游的 live 执行面有现成接缝，不必继续手改 Swift helper ([computer-use.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/subsystems/computer-use.md))。这条路线是根据文档和接缝的存在做出的判断，没有人实际接过。`cua_run_code` 不必丢弃，它适合已知流程的长批处理；实时前台需要的是另一条更细粒度的通道，cua 自己也是 `run_script` 与 `computer` 并存。

循环层能借的是手法而不是代码：Freefall 的流式行 DSL 加并发安全评估，Steelman 的 lookahead 和按 id 编辑排队动作，MiniSkydive 的 append-only 上下文与前缀缓存预热，Sutando 把可逆的语义小动作留在快路径，Chronotope 式的提交前重新绑定坐标。本地模型层能借的最少，合理的用法是事件驱动地回答"稳定了吗、目标还在吗、点中了吗"，而不是放在每次点击的关键路径上。

### 四条路线的证据一致为负，第五条无人证明

**接一个通用 realtime API 就得到 Skydive。** 这条路线证据最多、方向最一致。帧率被提供商压在每秒一帧以内，OpenAI Realtime 没有视频输入，Gemini 的音视频会话不开压缩只有两分钟；三个接入它的克隆都主动降级成手动回合；Live 会话里的自报坐标有三份负面证据；唯一的同任务对照是 6/14 对 13/14，成本约十倍。OpenAI 自己的公开 Live API 也把开发者推向委派，而且后端拿不到视频轨。

**让实时语音模型当视觉点击控制器。** Luozi 是唯一做透并留档的，两天后推倒重写。长期项目里没有一个靠它拿出可信的成功数据，幻觉完成和只说不做在三种接法里都是头号故障。

**靠客户端工程补出反射级延迟。** 所有克隆的下界都是一次模型首 token 时间，流式执行、lookahead、缓存预热换来的是 0.5–1 s 的体感，不是数量级。把本地毫秒数当目标会把工程精力引到不是瓶颈的地方。

**截图-睡眠循环加全局 HID。** 每步的固定等待在代码里写死，没有"画面已稳定"的信号就只能睡，而且必然与用户抢输入设备。Mano-AFK 和 Holo 的本地运行时有同样的固定等待，换再快的模型也无济于事。

**在当前的 Mac 上让本地模型以 5 Hz 站在关键路径上。** 没有任何人在 Apple Silicon 上演示过低于 500 ms 的决策；最像 Skydive 的两个反射模型不支持 Mac 本地推理；MLX 对 Qwen3-VL 多图和位置编码还有已知的坑，Cider 的 INT8 加速只在 M5 以上可用。这条路线更准确的状态是"无人证明"，调研者的推算认为高端机上 2–3 Hz 有希望。

另有三件事不算被否定，但在实时场景下明显不利，都与本栈现状直接相关。其一是输入等光标动画：DSH 的 `prepare` 握手让指针输入最多等 2 秒，而 cua 修复前光是等光标滑到位就占了每次点击约 760 ms。其二是以 `cua_run_code` 的粒度做实时前台，一段程序执行期间模型是全盲的，DSH helper 内部又是单请求队列加单截图槽。其三是指望后台模式覆盖全部动作，最好的驱动在 macOS 上也只有 58% 的完整后台通过率，hover、drag 和弹出菜单恰好是"像人一样操作"最常用的三类。

### 十项事实没有公开答案，只能在自己的栈上实测

| 待测项 | 为什么没有现成答案 |
|---|---|
| 本栈单动作的时间分解（`prepare` 等待、动作后观察、warm 截图、SCK 缓存过期的周期性停顿） | cua 的前后对比全在 Linux 合成环境；macOS 只有一份 0.73.7 的社区自测；DSH 没有公开的延迟数字 |
| 选定规划模型在真实 macOS 桌面上的 TTFT、首行时间和"看到→点下"分布 | 没有任何项目给出真实模型加真实桌面的分布，Freefall 用的是替身模型 |
| 后台投递（AX、`postToPid`、SkyLight 私有符号）在目标应用上的成功率，尤其是 hover、drag、弹出菜单和 Return 提交 | 基准用的是几十个版本前的驱动，DSH 自带的 helper 不在基准里；DSH 文档已记录个别应用里后台输入失效 |
| 后台模式下的接管判定 | HID 空闲时间法只在 cua 的代码里见到；DSH 自述其输入监控可能被后台输入绕过 |
| `sharingType = .none` 在 macOS 26/27 上对 ScreenCaptureKit 是否仍然生效 | 论坛报告与 cua 的代码注释从相反方向描述了不确定性，没有人做过本机实验 |
| macOS 27.3 新权限模型下 `CGEventTap`、`CGEvent.post`、AX 调用各归哪一项，仅授权部分应用时如何失败 | Apple 的公告只说拆成了两项并鼓励按应用授权，未说明 API 归属 |
| 中文流式识别在 Mac 上的延迟与准确率，以及中文输入法组合态下合成输入的行为 | 没有可靠基准；没有任何项目专门处理输入法的 marked text |
| 本地小模型在目标机型上的增量预填充、首 token 和端到端延迟，以及误点率、拒绝召回、动作后校验准确率 | Apple Silicon 上只有 Dexter 的一句厂商说明；精度数字在不同 harness 下相差二三十个百分点 |
| 让模型看到自己的标注是更准还是更乱 | Freefall 默认让模型看到，cua 在截图时排除，没有任何量化评测 |
| 确认策略在真实恶意页面下的效果，以及证据回灌能把幻觉完成压到多低 | 所有防注入手段都是一句 prompt 加结构约束，无人评测 |

依据：[cua issue #9712](https://github.com/trycua/cua/issues/9712)、[cua-driver-bench](https://github.com/trycua/cua/blob/555661a29bfeb732a967bea2265e2865ce74e9a4/blog/cua-driver-bench.md)、[Apple Developer Forums](https://developer.apple.com/forums/thread/792152)、[Apple Developer News](https://developer.apple.com/news?id=oqng0zjk)、[dexter README](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/README.md)。

有两个与中文用户直接相关的坑已经有明确结论，不必再测。默认的 Control+Space 与 macOS 切换输入源的快捷键冲突，装了多个输入源的用户必然撞上，Freefall 为此在代码里读系统快捷键表并自动回退 ([Shortcuts.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Shortcuts.swift#L152-L168))。只靠事件标签判断接管也不够，Karabiner-Elements 这类重映射器会在前台应用切换时发出不带标签的 `flagsChanged`，让任务自停 ([freefall issue #371](https://github.com/walidboulanouar/freefall/issues/371))。

## 结论

这次调研改变的认识是，"做一个 Skydive"其实是三个可以分开的问题，而开源世界只解决了其中两个。驱动不盲等的问题已被 cua 在一周内解决，交互外壳的问题被 Freefall 等克隆用可单测的模块铺了一遍，流式视觉动作模型的问题没有人解决，也不是客户端工程能解决的。因此架构上最稳妥的形状不是押注某一个模型，而是把所有认真做的驱动共有的不变量（动作绑定单次有效的 view、批内守卫、Stop 带外）搬进更短的时间尺度，让规划模型成为一个可替换的插槽：今天插快的回合制视觉模型加小批流式派发，明天有了合格的流式动作模型再换，外壳和驱动都不用动。同理，语音前台无论用本地识别还是 Live 会话，都只该输出意图而不输出坐标。

超过原版的机会和证据最薄的区域恰好重合。按二手报道和第三方笔记推断，原版驱动的是前台的真实指针，用户一动鼠标就让出；这套栈继承的贴窗覆盖层加 PID 定向投递走的是不抢光标的路线，开源里还没有任何实现把"后台"和"实时节拍"合在一起，也就没有任何数据说明它在高频下是否可靠。在讨论整体架构之前，先搭一个能输出每步起止时间和打扰判据的测量台，把上面那张表里的前四项测出来，得到的数字会比现有任何一份 README 都更能决定这个产品该长成什么样。
