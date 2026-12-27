# 本地可运行的 GUI 动作/定位模型及其运行时（截至 2026-12-20）

> 研究方法说明：只读调研。模型卡/论文/博客通过网页抓取阅读；运行时代码通过 `git clone --depth 1`（未下载权重、未运行任何代码）或 Hugging Face 原始文件读取。克隆位置：`/private/tmp/claude-501/s/098896122102/scratchpad/repos/<owner>__<repo>/`。
> 标注约定：**[厂商自报]** = 模型/产品作者自己报告的数字；**[第三方]** = 非该模型作者测得（注意部分"第三方"本身也是同赛道参与者）；**[代码]** = 我直接读源码得到的事实。
> 重要背景：Skydive（2026-12-14）之后一周内涌现大量"开源 Skydive"仓库与权重，很多只有 2–10 天历史，数字几乎全部是自报，成熟度低。

---

## 1. 身份：有哪些本地可跑的 GUI 动作/定位模型（机构、规模、许可、发布时间、获取方式、量化）

### Takeaway
候选池已明显分成两类：(a) **"慢速全能 agent"**（Mano-CUA-2.0-4B、Holo3.1/Holo4、Fara1.5、UI-TARS-1.5、GUI-Owl-1.5、UI-Venus-2）——每步生成思考+动作文本；(b) 2026-10 之后出现的 **"反射/运动（reflex / motor / System-1）模型"**（Dexter-1 0.8B、Open-Skydive-Reflex-4B、OpenSkydive-9B、Deixis、NightWatch-0.8B、d3-lite、LaplAI/gua）——专为高频、短输出或"只读 logits 不生成文本"设计。后者才是 2–5 Hz 内环的真正候选，但绝大多数只在 NVIDIA GPU 上验证过，许可以 Apache-2.0 为主（OpenSkydive-9B、UI-Venus-2 例外）。

### Cited Findings

**A. 反射 / 运动 / 决策类（新一代，最相关）**
- **Dexter-1 0.8B**（Steelman Labs）：0.8B 的 computer-use VLA，基座 `Hcompany/Holo-3.1-0.8B`（Qwen3.5-0.8B 架构），权重与代码均 Apache-2.0，发布于 2026-12-10；代码仓库含 server、client、MCP。**[厂商自报]** — [HF 模型卡](https://huggingface.co/SteelmanLabs/Dexter-1-0.8B)；[GitHub（313 stars，Apache-2.0，创建于 2026-12-10）](https://github.com/Steelman-Labs/dexter)
- **Open-Skydive-Reflex-4B v5.0**（个人作者 zachreichert2000）：基座 `Qwen/Qwen3-VL-4B-Instruct`，Apache-2.0，HF 仓库创建于 2026-12-20（v3 为 2026-12-19）；自带 `reflex/` 运行时代码；配套 GGUF（Q4_K_M 3.58 GiB、Q5_K_M 3.98 GiB，保留 BF16 视觉塔/mmproj）和 FP8（W8A8，6.34 GiB VRAM）版本。**[厂商自报]** — [HF 模型卡](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0)；[HF API 列表](https://huggingface.co/api/models?search=skydive&limit=30)
- **OpenSkydive-9B v0.2 (preview)**（Approximate Labs）：9.42B "Hybrid GDN/Attention VLM"，基座 `LumineResearch/Lumine2`，HF 仓库创建于 2026-12-18；**权重许可为 `other`（`research-preview-upstream-lumine2-ccby4-mit`），模型卡要求下游自行核实上游 Lumine2 许可**；GitHub 代码仓库为 Apache-2.0（创建于 2026-12-17，8 stars）。**[厂商自报]** — [HF 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)；[GitHub](https://github.com/approximatelabs/OpenSkydive)
- **LaplAI/gua**（v2）：macOS computer-use "决策模型"，基座 `Qwen/Qwen3.5-4B` + LoRA（rank 8，视觉塔冻结），Apache-2.0，HF 仓库创建于 2026-09-29、更新于 2026-10-06，MLX 权重 9.08 GB（BF16）；可选的 OmniParser v2 图标检测权重为 AGPL-3.0、不随仓库分发。**[厂商自报]** — [HF 模型卡](https://huggingface.co/LaplAI/gua)；[HF API](https://huggingface.co/api/models/LaplAI/gua)
- **NightWatch-0.8B**：0.8B "System-1 watcher"，基座 `vllm-sr/d3-lite`（Decision 3.0，0.85B，基于 Qwen3.5-0.8B），LoRA rank 16，Apache-2.0，2026-11-19 发布，代码/数据/权重全开。 — [HF 模型卡](https://huggingface.co/nullptr04/NightWatch-0.8B)；[GitHub（Apache-2.0）](https://github.com/SuJQ0722/NightWatch)
- **d3-lite**（vLLM Semantic Router 的 Decision 3.0）：0.85B（含 0.10B 视觉编码器）多模态"决策模型"，Apache-2.0，HF 创建于 2026-10-10；不生成文本，一次调用回答多个 Choice/Yes-No/Score 问题并给出每个选项概率。 — [HF 模型卡](https://huggingface.co/vllm-sr/d3-lite)
- **Deixis-0.8B / Deixis-4B**（Eschatia Labs，localdive 的"眼睛"）：GGUF 定位模型，Apache-2.0，HF 创建于 2026-12-08/09；同机构的 **Deem-4B** 决策模型（基座 `internlm/Intern-Decision-4B`，Apache-2.0，2026-10-01）。 — [HF API 搜索 deixis](https://huggingface.co/api/models?search=deixis&limit=6)；[HF API 搜索 Deem-4B](https://huggingface.co/api/models?search=Deem-4B&limit=6)
- OpenSkydive 同 GPU 榜单上还列出 `Swooplet-Omni-2B`、`LFM3-VL-2B-ComputerUse`、`Valen-Decision-1.5 0.8B`、`NorthCUA-Nano 9B` 等小模型；其中 Swooplet-Omni-2B 与 LFM3-VL-2B-ComputerUse 的 HF 仓库许可标签为 `other`，Valen-Decision-1.5 与 NorthCUA 为 Apache-2.0。 — [openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/)；[HF API 搜索](https://huggingface.co/api/models?search=Swooplet&limit=6)

**B. 全能 agent 类（任务清单中的候选）**
- **Mano-P / Mano-CUA**（明略科技 Mininglamp）：当前官方本地模型是 `Mano-CUA-2.0-4B`（fp16）与 `Mano-CUA-2.0-4B-MLX-8bit`，均 Apache-2.0，HF 创建于 2026-06-01；旧仓库 `Mininglamp-2718/Mano-P`（2026-04-26）已标记弃用。本地模型占用约 6.4 GB。**[厂商自报]** — [HF API（官方组织列表）](https://huggingface.co/api/models?author=Mininglamp-2718)；[Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)
- 任务清单中的 **`Mano-CUA-4B-Thinking-1.1`** 在 2026-12-20 的官方组织列表里已找不到，只剩第三方 GGUF 转换（`mradermacher/Mano-CUA-4B-Thinking-1.1-GGUF`，2026-06-03）；第三方托管页面仍把它描述为 Apache-2.0 的 4B GUI-VLA。 — [HF API 搜索 Mano-CUA](https://huggingface.co/api/models?search=Mano-CUA&limit=50)；[featherless 列表页](https://featherless.ai/models/Mininglamp-2718/Mano-CUA-4B-Thinking-1.1)
- **Cider**（Mininglamp 的 MLX 推理 SDK）与 **Mano-AFK**（建在 Mano-P 之上的应用）开源，文章称全栈 Apache 2.0；Mano-P README 另列 Mano-Skill v1.0.0 为 MIT。 — [dev.to 文章（5 月 6 日）](https://dev.to/mininglamp/full-stack-on-device-gui-agent-mano-p-model-cider-afk-all-open-source-1gaa)；[Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)
- **Holo3.1**（H Company，2026-06-02 发布）：0.8B / 4B / 9B / 35B-A3B 四档，基于 Qwen3.5 系列，Apache-2.0；**官方量化只给 35B-A3B**（FP8、NVFP4、Q4 GGUF），小尺寸的 GGUF 都是社区转换。 — [HF 博客](https://huggingface.co/blog/hcompany/holo31)；[Holo-3.1-4B 模型卡](https://huggingface.co/Hcompany/Holo-3.1-4B)
- **Holo4**（H Company，HF 仓库创建于 2026-09-24）：`Holo4-27B`、`Holo4-35B-A3B`（基座 Qwen3.6-35B-A3B MoE）、`Holotron4-30B-A3B`，权重 Apache-2.0，提供 BF16/FP8/NVFP4/Q4 GGUF——是 Holo3.1 的后继，但最小也是 27B，不是反射模型候选。 — [Holo4-35B-A3B 模型卡](https://huggingface.co/Hcompany/Holo4-35B-A3B)；[HF API（Hcompany）](https://huggingface.co/api/models?author=Hcompany&limit=100)
- **MLX 量化**：`mlx-community` 在 2026-11-24 上传了 Holo-3.1-0.8B（bf16/8bit/4bit/mxfp8）、Holo-3.1-4B（bf16/8bit/4bit）、Holo-3.1-35B-A3B、Holo4-27B、Holo4-35B-A3B 的 MLX 版本；Fara1.5-4B/9B/27B 的 MLX 4bit/8bit 版在 2026-07/08 上传；UI-TARS-1.5-7B 有 4/6/8bit MLX 版。 — [HF API（mlx-community Holo）](https://huggingface.co/api/models?author=mlx-community&search=Holo&limit=30)；[HF API（mlx-community Fara）](https://huggingface.co/api/models?author=mlx-community&search=Fara&limit=30)
- **Holo 的桌面运行时不是开源的**：`holo-desktop-cli` 是 Apache-2.0 的"薄客户端"，它在本机回环上启动 H Company **闭源的 `hai-agent-runtime` 二进制**；任务清单里的 **Surfer-H-CLI** 是 Holo1 时代的浏览器 agent（仓库描述为 "powered by Holo1"，最后更新 2026-10-19），我没有找到把 Surfer-H 与 Holo3.1 关联的来源。 — [holo-desktop-cli CHANGELOG（0.0.1 条目）](https://github.com/hcompai/holo-desktop-cli/blob/88281a311c1623dcdf30962c58a229fab564a963/CHANGELOG.md)；[surfer-h-cli](https://github.com/hcompai/surfer-h-cli)
- **Fara1.5**（Microsoft Research）：Fara-7B（2025-11，基于 Qwen2.5-VL-7B，MIT）的后继，4B / 9B / 27B 三档，基座 Qwen3.5，MIT；官方文章 2026-05-21 发布、2026-07-22 更新称权重已在 HF 公开；HF 上 Fara1.5-9B 创建于 2026-05-12，4B/27B 创建于 2026-07-17。推理 harness 在 `microsoft/fara`。 — [MSR 文章](https://www.microsoft.com/en-us/research/articles/fara1-5-computer-use-agent)；[HF API（microsoft Fara）](https://huggingface.co/api/models?author=microsoft&search=Fara&limit=50)；[fara README](https://github.com/microsoft/fara/blob/a675d6d61c41c47ae87bacefeab22caad18e3e84/README.md)
- **UI-TARS**：HF 上最新的开放权重仍是 `ByteDance-Seed/UI-TARS-1.5-7B`（2025-04-16，Apache-2.0）；UI-TARS-2 只有 2025-09 的技术报告，我没有找到其权重发布。 — [HF API（ByteDance-Seed）](https://huggingface.co/api/models?author=ByteDance-Seed&search=TARS&limit=50)；[UI-TARS-2 论文](https://arxiv.org/abs/2509.02544)
- **GUI-Owl-1.5 / Mobile-Agent-v3.5**（阿里 mPLUG，arXiv 2602.16855，2026-02）：2B / 4B / 8B / 32B，Instruct 与 Thinking 变体，MIT。 — [GUI-Owl-1.5-2B 模型卡](https://huggingface.co/mPLUG/GUI-Owl-1.5-2B-Instruct)；[论文](https://arxiv.org/abs/2602.16855)
- **UI-Venus-2-9B**（蚂蚁 inclusionAI，论文 arXiv 2609.00028）：基座 Qwen3.5-9B；**模型卡称权重许可"待最终确认"，且有意未沿用 Apache-2.0 声明**；社区有 MLX 4bit/6bit 转换。 — [HF 模型卡](https://huggingface.co/inclusionAI/UI-Venus-2-9B)；[MLX 4bit 社区版](https://huggingface.co/lethargicgeek/UI-Venus-2-9B-mlx-4bit)
- **OpenCUA-7B**（XLANG，2025-07-24，基座 Qwen2.5-VL-7B，MIT）与 **ShowUI-2B**（2024-11-16，基座 Qwen2-VL-2B，MIT）属于上一代，仍可本地运行（ShowUI-2B 有 mlx-community 转换）。 — [HF API OpenCUA-7B](https://huggingface.co/api/models/xlangai/OpenCUA-7B)；[HF API ShowUI-2B](https://huggingface.co/api/models/showlab/ShowUI-2B)
- **offstage.cloud 的三个 macOS MLX 模型**（HN 帖 "Why frontier models struggle on macOS GUI, and our 9B Apache-2.0 MLX model"）：作者自述 9.4B 混合 agent + 672 ms grounder（10.4 GB）、4.4B 本地 grounder（4.8 GB，"fits beside a 27B planner on 36 GB"）、8.8B 5K 专业应用模型（9.2 GB），硬件为 "a fleet of M5 Max Mac Studios"；该帖只有作者一条评论、1 分。**[厂商自报，未核实]** — [HN 帖](https://news.ycombinator.com/item?id=50830107)

### Inferences
- 2026 下半年的小模型几乎都建在 **Qwen3.5（0.8B/2B/4B/9B）或 Qwen3-VL-4B** 上，再经 Holo3.1-0.8B → Dexter-1 这样的二次微调链条；这意味着 MLX/llama.cpp 对 Qwen3.5/Qwen3-VL 架构的支持质量，直接决定这些模型在 Mac 上能否跑好。
- "许可干净 + 有 Mac 路径"的组合很少：Dexter-1（Apache-2.0，自带 MLX server）、Holo-3.1-0.8B/4B（Apache-2.0，有 mlx-community 量化）、Mano-CUA-2.0-4B（Apache-2.0，官方 MLX-8bit）、LaplAI/gua（Apache-2.0，MLX 原生）。OpenSkydive-9B 与 UI-Venus-2 的许可状态不适合直接商用。

### Gaps
- 没有核实 `Mano-CUA-4B-Thinking-1.1` 官方仓库为何消失（改名、下架或并入 2.0），只能确认 2026-12-20 时官方组织下不存在。
- 没有读到 offstage.cloud 的原始博文和模型仓库，其许可、模型名、基准均未核实。
- Swooplet-Omni-2B、LFM3-VL-2B-ComputerUse、NorthCUA、Valen-Decision、Deixis 的模型卡没有逐一阅读，只确认了 HF 元数据（日期/许可标签）和它们在 OpenSkydive 榜单上的数字。
- `LumineResearch/Lumine2`（OpenSkydive-9B 的基座）的许可与来源未核实。

---

## 2. 接口：输入、输出动作格式、坐标约定、是规划还是只定位

### Takeaway
接口形态有三种，延迟特性完全不同：(1) **生成式 agent**（截图+历史 → `<think>` + 动作文本，几十到几百 token）；(2) **短语法反射模型**（视频帧流 → 至多 ~24 token 的单个动作，含显式 `WAIT`）；(3) **无文本解码的读出型**（一次前向 → 动作头/分类头/选项概率）。坐标几乎统一为 0–1000（或 0–999）归一化；只有 gua/localdive 这类"候选元素打分"方案不直接回归坐标。

### Cited Findings

**生成式 agent**
- **Mano-CUA-2.0-4B**：输入为缩放到宽 1280 的截图 + 任务 + 动作历史文本；输出 `<think>…</think><action_desp>…</action_desp><action>click(start_box='<|box_start|>(x,y)<|box_end|>')</action>`；坐标归一化到 `[0,1000]`；动作空间含 open_app/open_url/click/doubleclick/triple_click/right_single/hover/type/hotkey/hotkey_click/scroll/drag/wait/finish/stop/call_user。纯视觉，不用 AX 树。 — [Mano-CUA-2.0-4B-MLX-8bit 模型卡](https://huggingface.co/Mininglamp-2718/Mano-CUA-2.0-4B-MLX-8bit)
- **Mano-AFK 的本地 agent** **[代码]**：`SCREENSHOT_WIDTH: 1280`、`HISTORY_IMAGE_COUNT: 1`（即每步送入"上一步截图 + 当前截图"两张图），历史以中文文本 "第N步：{desc}" 累加，`MAX_NEW_TOKENS: 2048`，提示词要求 `<think>` 用中文并写一个小计划；`[0,1000]` 坐标换算到屏幕像素。 — [`scripts/agents/local.py`](https://github.com/Mininglamp-AI/mano-afk/blob/588bf30a96717a5884a70d657c650cadd06aaf64/scripts/agents/local.py)；[`scripts/config.py`](https://github.com/Mininglamp-AI/mano-afk/blob/588bf30a96717a5884a70d657c650cadd06aaf64/scripts/config.py)
- **Holo3.1**：在 Holo3 的结构化 JSON 输出之外新增原生 function-calling；面向 Web/桌面/移动。 — [HF 博客](https://huggingface.co/blog/hcompany/holo31)
- **Fara1.5**：**仅浏览器**（Playwright）；输入为完整对话历史 + 最近 3 张浏览器截图；每步输出"思考 + 一个原子动作"（鼠标/键盘、web search、记忆/询问用户等上下文管理动作）；训练最常用分辨率 1440×900；不使用 DOM/AX 树。 — [MSR 文章](https://www.microsoft.com/en-us/research/articles/fara1-5-computer-use-agent)；[Fara1.5-4B 模型卡](https://huggingface.co/microsoft/Fara1.5-4B)
- **Fara1.5 harness** **[代码]**：`max_n_images: int = 3`、`viewport_width: 1440`、`viewport_height: 900`、`max_pixels: 12845056`、调用时 `temperature: 0`；README 要求上下文长度至少 15000 token。 — [`src/fara/agents/fara/fara15_agent.py`](https://github.com/microsoft/fara/blob/a675d6d61c41c47ae87bacefeab22caad18e3e84/src/fara/agents/fara/fara15_agent.py)；[README](https://github.com/microsoft/fara/blob/a675d6d61c41c47ae87bacefeab22caad18e3e84/README.md)
- **UI-TARS-desktop SDK** **[代码]**：最多保留 5 张图（`MAX_IMAGE_LENGTH = 5`），`IMAGE_FACTOR = 28`，UI-TARS-1.5 的像素上限 `MAX_PIXELS_V1_5 = 16384 * 28 * 28`；调用为 `stream: false`、`temperature = 0`，1.5 版 `max_tokens = 65535`。 — [`packages/ui-tars/shared/src/constants/vlm.ts`](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/shared/src/constants/vlm.ts)；[`packages/ui-tars/sdk/src/Model.ts`](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/sdk/src/Model.ts)
- **UI-Venus-2-9B**：通用 agent 任务建议 temperature 1.0 且开启 reasoning；GUI grounding 建议关闭 reasoning、temperature 0；CAPTCHA 模式下解析器支持"每轮多个动作"。 — [HF 模型卡](https://huggingface.co/inclusionAI/UI-Venus-2-9B)

**短语法反射模型（视频/多帧输入）**
- **Open-Skydive-Reflex-4B** **[代码]**：系统提示规定"watching a live screen stream…output EXACTLY ONE action"，动作语法为 `WAIT / CLICK(x,y) / DOUBLE_CLICK / RIGHT_CLICK / DRAG(x1,y1,x2,y2) / SCROLL(dy) / TYPE("text") / KEY / HOTKEY / DONE`，坐标为图像相对的整数 0..999；另有独立提示模式：zoom-crop 定位（可输出 `NOT_VISIBLE`）、安全定位（`NOT_VISIBLE / AMBIGUOUS / BLOCKED("reason")`）、两帧动作后校验（`VERIFIED / PENDING / NO_CHANGE / ALREADY_DONE / BLOCKED`）、接触点预测、数值读出 `VALUE(x)`。 — [`reflex/grammar.py`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/grammar.py)
- **Dexter-1 0.8B**：只接收一句短指令（如 `Click the "Apply" button`）；每步输入 = 指令 + 最新屏幕帧 + 200 ms 前的一帧 + 光标周围放大裁剪 + 最近 2 秒鼠标状态 + 4 个学习 token；一次前向后由分类头给出任务状态（进行中/完成/不可能），两个头分别给出目标位置与手势类型（move、hold、click、double click、right click、scroll up/down）。**只做指针操作**，定位为"LLM 规划器的 manipulator"。**[厂商自报]** — [HF 模型卡](https://huggingface.co/SteelmanLabs/Dexter-1-0.8B)
- Dexter-1 的局限 **[厂商自报]**：需要具体明确的指令、还不能可靠判断何时停止、"注意力跨度短"（最多约三步、单任务指令最佳），官方称其为 preview。 — [发布博文](https://steelmanlabs.com/blog/dexter-1-08b)
- **OpenSkydive-9B**：输入为实时视频；提供 `action_only` 与 `reasoning` 两种模式；能输出 `<|thought_start|>[ANNOTATE: box x1 y1 x2 y2 ...]<|thought_end|>` 屏幕标注；与外部规划器（DeepSeek-V4.1-Flash）和语音通道组成"三通道"栈。**[厂商自报]** — [HF 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)

**无文本解码的读出型**
- **LaplAI/gua** **[代码]**：不生成自由文本；每步问至多三个多选题（`action`：click/double-click/right-click/drag/type/press/shortcut/scroll/hover/wait/finish；`next_target`：作用于哪个编号元素；`grounding`：某描述对应哪个元素），从"一次共享前向"读出每个选项的概率，并用 `temperatures.json` 做温度校准。候选元素来自 macOS Vision 框架的文本行（`VNRecognizeTextRequest`，Accurate 级别）及可选的 OmniParser v2 图标检测；提示中元素写成 `[NN] at (cx, cy) "text"`，中心坐标 0–1000；历史只取最近 3 个动作；图像分辨率 `max_pixels = 786432`。 — [`inference/cua_decide.py`](https://huggingface.co/LaplAI/gua/blob/main/inference/cua_decide.py)
- gua 的局限 **[厂商自报]**：只支持 macOS 截图与英文 UI；v3 评测中约 30% 的元素步骤没有任何候选覆盖目标；很少预测 `type`，且**不预测键入文本、快捷键键位、拖拽终点**；模型卡自己指出在真机上"AX 树是比检测更好的候选来源"。 — [HF 模型卡](https://huggingface.co/LaplAI/gua)
- **localdive**（Eschatia Labs）：每个动作截屏并读取 OS accessibility tree；决策模型对"一小串带标签的动作"做一次前向打分，从第一个答案 token 的 logprobs 读概率（通过 Ollama，需 0.12.11+），低于置信阈值则询问用户；定位由 Deixis 或元素框完成。 — [localdive README](https://github.com/EschatiaLabs/localdive)
- **NightWatch-0.8B**：输入为"agent 状态与动作的文本描述 + 至多 4 张截图/裁剪"；对固定的 16 个通用问题（15 个是/否 + 1 个 8 选 `change_kind`）返回概率，由确定性规则转成三种干预：打断推理、作废待执行动作、屏幕稳定后唤醒 agent。 — [HF 模型卡](https://huggingface.co/nullptr04/NightWatch-0.8B)；[论文 HTML](https://arxiv.org/html/2611.28947)

### Inferences
- 对 2–5 Hz 内环，**输出 token 数是第一杠杆**：Mano/Fara/UI-TARS 这类每步要生成 `<think>` 的接口，即便预填充很快也被解码时间锁死在秒级；Reflex 的 ≤24 token 语法、Dexter 的动作头、gua/d3/NightWatch 的 logits 读出都是为此而生。
- 反射模型几乎都**不做规划**：Dexter 只吃"一句具体指令"，Reflex 吃"short goal"，gua 只选动作类型与目标元素。因此"云端规划器把任务拆成一句话级别的子指令 + 本地模型高频执行/校验/拒绝"是这些项目的共同架构假设。
- 显式的 `WAIT`、拒绝（`NOT_VISIBLE/AMBIGUOUS/BLOCKED`）、动作后校验（`VERIFIED/PENDING/NO_CHANGE`）是这代反射模型相对旧 grounding 模型的主要新能力，正好对应实时产品需要的"何时不动""点没点中"。

### Gaps
- Holo3.1 的具体动作 schema、坐标约定、历史图像张数没有在公开页面写明（运行时闭源）。
- OpenSkydive-9B 的输入帧数、分辨率、动作输出格式未在模型卡正文摘到；其仓库 `docs/PROTOCOL.md` 我没有读。
- Dexter-1 的输入分辨率与每帧图像 token 数未公开在博文/模型卡中（代码里以"compiled grid / capture sizes"处理，我没有逐行还原具体数值）。

---

## 3. 精度：基准数字（标注自报/第三方）

### Takeaway
小模型（≤9B）在 ScreenSpot-Pro 上的公开数字从 22% 到 73% 不等，**同一模型在不同来源下差距巨大**（如 Holo2-4B：聚合站 68.6% vs OpenSkydive 同 GPU 复测 38.2%），说明分辨率/harness 决定了大半结果；多步任务上，小模型自报 OSWorld-Verified 43–71%，但在别人的 harness 里往往只有 27–40%。相对云端/大模型（72–85%）的差距在多步任务上远大于单步定位。

### Cited Findings

**单步定位（ScreenSpot-Pro 等）**
- OpenSkydive 同 GPU 全量 ScreenSpot-Pro（1,581 题，1920px 输入，RTX PRO 6000）**[第三方复测，但测量方本身是参赛者]**：Holo4-27B bf16 57.50%；Reflex-4B v5.0 bf16 两阶段 57.24%、单阶段 41.49%；Holo-3.1-9B bf16 56.10%；Holo-3.1-4B Q4_K_M 50.28%；GUI-Owl-1.5-8B Q4_K_M 48.07%；Deixis-4B Q8_0 47.82%；Holo2-4B bf16 38.20%；Holo-3.1-0.8B Q8_0 35.48%；Swooplet-Omni-2B Q8_0 22.58%。 — [openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/)
- Reflex-4B v5.0 **[厂商自报]**：全量 ScreenSpot-Pro 单次定位（1920×1088）从基座 Qwen3-VL-4B 的 39.78% → v3 45.22% → v5.0 47.12%；加一次 768×768 原生像素放大裁剪后 56.67%（小图标 16.89% → 39.24%）；量化版只在 n=300 子集上测（Q4_K_M 53.33%，FP8 57.00%）。 — [HF 模型卡](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0)
- 聚合站 benchmarklist **[自报/导入，未验证]**：Holo2-4B 68.6、Qwen3.5-4B 60.3、UI-Venus-1.5-2B 57.7、Qwen3.5-2B 54.5、Qwen3.5-0.8B 46.5（均标注 "Imported 2026-05-06"）；榜首为 Claude Mythos Preview 系统卡的 93.0%（带工具）/ 79.3%（无工具），Claude Opus 4.8 为 89.5% / 82.4%；唯一标为 "Verified" 的 Holo-3.1 相关条目是 "Duvo Eye-1 (Holo-3.1-35B-A3B + LoRA)" 72.93%（2026-12-17）。该站多行来源标注看起来不一致（多个不同厂商模型引用同一篇博客），可靠性存疑。 — [benchmarklist ScreenSpot-Pro](https://benchmarklist.com/benchmarks/screenspot_pro/)
- 聚合站 llm-stats **[全部自报]**：榜首 GPT-6 Astra 0.927、Claude Opus 4.8 0.879；小模型 Qwen3 VL 4B Instruct 0.595、LFM3-VL-2B 0.555、Qwen3 VL 8B Instruct 0.546；页面写明 "28 models have been evaluated … with 0 verified results and 28 self-reported results"。注意这里 Qwen3-VL-4B-Instruct 的 0.595 与 Reflex 作者在 1920×1088 下实测的 39.78% 相差约 20 分。 — [llm-stats ScreenSpot-Pro](https://llm-stats.com/benchmarks/screenspot-pro)；与 [Reflex-4B 模型卡](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0) 的基座实测不一致
- UI-Venus-2-9B **[厂商自报]**：ScreenSpot-Pro 73.0、OSWorld-G-R 78.5、UI-Vision 53.2（27B：74.1 / 79.1 / 66.9）。 — [HF 模型卡](https://huggingface.co/inclusionAI/UI-Venus-2-9B)
- GUI-Owl-1.5 **[厂商自报]**：ScreenSpot-Pro 72.9%（基础配置）、带裁剪细化 80.3%。 — [论文 HTML](https://arxiv.org/html/2602.16855)
- OpenSkydive-9B v0.2 **[厂商自报]**：ScreenSpot-Pro 全量（2-Look）40.42%，比 v0.1 的 45.79% **下降 5.37 分**（作者称是为闭环能力做的取舍）；OSWorld-G Refined 稠密模式 37.94%/39.89%，2-Look Fovea 52.84%/54.96%。 — [HF 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)
- LaplAI/gua v2 **[厂商自报]**（macos-cua v3 评测，9,972 步）：`action` 0.537、`grounding` 0.524、`next_target` 0.323；未见过的应用（1,767 步）：0.602 / 0.628 / 0.357；温度校准后 ECE：action 0.060、grounding 0.173。 — [HF 模型卡](https://huggingface.co/LaplAI/gua)
- Fara1.5-9B 相对 Fara-7B：ScreenSpot-Pro +18.1、OSWorld-G Refined +8.9（只给了增量，没有绝对值）。**[厂商自报]** — [MSR 文章](https://www.microsoft.com/en-us/research/articles/fara1-5-computer-use-agent)

**多步任务**
- GUI-Owl-1.5 OSWorld-Verified **[厂商自报]**：2B 43.5、4B 48.2、8B-Instruct 52.3、8B-Thinking 52.9、32B-Instruct 56.5。 — [GUI-Owl-1.5-2B 模型卡](https://huggingface.co/mPLUG/GUI-Owl-1.5-2B-Instruct)
- UI-Venus-2 OSWorld-Verified **[厂商自报]**：9B 70.8、27B 80.5；同表对比 Qwen3.5-9B（基座）41.8、Qwen3.6-27B 62.0。 — [HF 模型卡](https://huggingface.co/inclusionAI/UI-Venus-2-9B)
- Holo4 **[厂商自报]**：Holo4-27B OSWorld 85.2%（$0.08/任务）、OSWorld 2.0 61.7%；Holo4-35B-A3B OSWorld 2.0 30.9%。 — [Holo4-35B-A3B 模型卡](https://huggingface.co/Hcompany/Holo4-35B-A3B)
- Holo3.1 **[厂商自报]**：AndroidWorld 35B-A3B 从 67% → 79.3%；4B/9B 从 58% → 72%（HF 博客）或 71%（官网页面）——两处数字不一致；FP8 与 NVFP4 的 OSWorld 得分比 BF16 低约 2 分（DGX Spark 图表：BF16 80.0%、FP8 77.8%、NVFP4 77.8%）。 — [HF 博客](https://huggingface.co/blog/hcompany/holo31)；与 [hcompany.ai/holo3.1](https://hcompany.ai/holo3.1) 的 71% 不一致
- Mano **[厂商自报]**：OSWorld 58.2% 是 Mano-CUA 1.1（文章称为 Mano-P 1.0-72B，即大模型）的成绩；README 的 FAQ 列 Claude Sonnet 4.6 为 72.1%。本地 4B 模型只有自建的 100 个 macOS 任务：Mano-CUA（云）83.0%、Mano-CUA-2.0-4B 56.0%、Mano-CUA-1.0-4B 47.0%、Qwen3-VL-Plus 39.0%。 — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)；[dev.to 文章](https://dev.to/mininglamp/full-stack-on-device-gui-agent-mano-p-model-cider-afk-all-open-source-1gaa)
- Mano 的量化精度代价 **[厂商自报]**：AFK CUA 基准（100 任务，MacBook Pro M5 16GB）W8A16 58.0%（平均 6.1 步）vs W8A8（Cider）54.0%（6.93 步）。 — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)
- Fara1.5（浏览器）**[厂商自报]**：WebVoyager / Online-Mind2Web：4B 80.8 / 57.3，9B 86.6 / 63.4，27B 88.6 / 72.3；对比 Fara-7B 73.5 / 34.1、GUI-Owl-1.5-8B 78.1 / 48.6、OpenAI Operator 87.0 / 58.3。 — [MSR 文章](https://www.microsoft.com/en-us/research/articles/fara1-5-computer-use-agent)
- OpenSkydive-9B v0.2 **[厂商自报]**：自封的 OSWorld Holdout-60（60 题子集，配外部规划器 DeepSeek-V4.1-Flash）同 harness 33.33%，"Frontier 3-Lane Stack" 40.00%；Live ComponentBench v1_96 76.04%（中位完成 5.46 s）；连续拖拽精确率 81.67%；目标不存在时不误点 98–100%。 — [HF 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)
- OpenSkydive 榜单上的 OSWorld 对照：OpenSkydive-9B v0.2 40.0%（125.4 ms/步）、UI-TARS-1.5 7B 27.4%（394.7 ms）、NorthCUA-Nano 9B 78.9%（2,150 ms）。 — [openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/)
- Dexter-1 **[厂商自报，且搭配前沿规划器]**：HardBench 92.1%（平均 120 s/任务）、ComponentBench 98.9%（平均 9.1 s/任务，人类基线 4.8 s），均为 "gpt-6.2-sol + Dexter-1" 在 Steelman 自家 harness 上的结果，成本未计 Dexter 的 GPU 时间。 — [HF 模型卡](https://huggingface.co/SteelmanLabs/Dexter-1-0.8B)
- Reflex-4B v5.0 的安全/校验指标 **[厂商自报]**：陷阱提示下误点率从 v3 的 91.54% 降到 1.54%（2/130）；两帧动作后校验准确率 89.3%（但 `PENDING` 只有 4/17）；滚动 KV 视频流上每分钟误动作 6.66–7.40 次（基座 Qwen3-VL-4B 约 101 次/分钟）；流式 gF1 仅 0.33–0.40。 — [HF 模型卡](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0)
- 独立实测（2026-12-17，RTX 5090，本地模型 `qwen3-vl:8b-instruct` via Ollama，4 个小桌面任务）**[第三方]**：DeskDive 完成 2/4（打字 4.1 s、开行号 2.5 s），Opensky 1/4，Freefall 0/4；作者结论 "none replaces Skydive yet"，失败"主要是模型"的问题。 — [tadadakcode 博文](https://tadadakcode.com/posts/open-source-skydive-alternatives/)

### Inferences
- 不同来源之间的落差（Holo2-4B：聚合站 68.6 → 同 GPU 复测 38.2%；Qwen3-VL-4B-Instruct：聚合站 0.595 → Reflex 作者实测 39.78%；Qwen3.5-0.8B 导入值 46.5 而其微调版 Holo-3.1-0.8B Q8 复测只有 35.48%）说明：**任何精度数字都必须在自己的分辨率、量化、提示格式下重测**，不能直接引用。落差的方向一致（复测更低），最可能的原因是输入分辨率上限与提示/解析格式不同，但我没有证据确认具体原因。
- 反射模型把"定位精度"换成了"闭环能力"（OpenSkydive-9B v0.2 主动接受 ScreenSpot-Pro −5.37 分换取拖拽/拒绝/闭环成功率）。对实时产品，单帧 ScreenSpot-Pro 不是好代理指标；误点率、拒绝召回、动作后校验准确率、流式每分钟误动作数更贴近真实体验。
- 相对云端 computer-use 模型的精度代价（多步任务）：公开数字里，≤9B 本地模型多在 27–52%（个别自报 70.8%），而云端/大模型参考点在 72%（Claude Sonnet 4.6，Mano README 引述）到 85%（Holo4-27B 自报）。因此本地小模型更适合做"执行/定位/校验"，而不是独立完成长任务。

### Gaps
- 没有找到任何**独立方**在 macOS 真实应用上对这些小模型做的系统评测（gua 的 macos-cua 是作者自建且标签为模型生成）。
- Holo3.1 各尺寸的 OSWorld-Verified / ScreenSpot-Pro 精确值只在图表里，文本抓取不到。
- OSWorld 2.x 上的小模型成绩基本缺失（只见到 Holo4 的自报）。
- Skydive 自身的精度基准不在本次范围内，未检索。

---

## 4. 时延：消费级硬件上的实测（tokens/s、TTFT、每动作延迟、图像 token 成本、谁做到了 <500 ms）

### Takeaway
**我没有找到任何公开证据表明有人在 Apple Silicon 上做到了每次决策 <500 ms。** Mac 上最好的公开数字是 Dexter-1 0.8B 的 MLX 路径"700 ms+ 往返"（厂商自述，且模型并非为此延迟训练）和 offstage 的"672 ms grounder"（M5 Max，作者自述未核实）；4B 级生成式 agent 在 Mac 上是 6–10 秒/步。<500 ms 乃至 40–160 ms 的数字全部来自 NVIDIA 工作站级 GPU（RTX PRO 6000 Blackwell、4090、L40S）或 AMD MI325X。

### Cited Findings

**Apple Silicon 上的数字**
- **Dexter-1 0.8B / MLX**："The MLX path produces 700ms+ of round-trip latency, which the model was not trained to deal with. Some gestures might fail and overall quality is not great."（在 4090 级 GPU 上约每 133 ms 出一次新预测）。**[厂商自报]** — [dexter README](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/README.md)；[HF 模型卡](https://huggingface.co/SteelmanLabs/Dexter-1-0.8B)
- **Mano-CUA-2.0-4B 真机**（100 个 macOS 任务，MacBook Pro M5 16GB）：**平均每步 7.9 s**（其云端模型 9.3 s，Qwen3-VL-Plus 10.2 s）；AFK 基准中每步约 3,389 个 prompt token（W8A16，预填充约 1,253 tok/s）或 3,104 token（W8A8，约 1,453 tok/s）。**[厂商自报]** — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)
- **Mano-CUA-4B on M5 Pro 64GB**（Cider，上下文 4,516 token）：W8A16 预填充 2.839 s、解码 80.1 tok/s；W8A8 预填充 2.519 s、解码 79.5 tok/s（预填充提速约 12.7%）。**[厂商自报]** — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)
- **Cider README 的 Qwen3-VL 端到端表（Apple M5 Pro）** **[厂商自报]**：Qwen3-VL-4B 在 1334/2393/3455 prompt token 下，预填充 FP16 1884/1815/1755 tok/s、W8A8 per-channel 2186/2028/1881 tok/s，解码 FP16 约 30–32 tok/s、W8A16 52–56 tok/s；Qwen3-VL-2B 预填充 FP16 3010/2868/2777 tok/s、W8A8 3242/2983/2796 tok/s，解码 W8A16 90–107 tok/s。 — [cider README](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/README.md)
- **Cider 仓库自带的一条本地轨迹记录**：7 步耗时 67.93 s（约 9.7 s/步），`agent_type: local`，每步都有较长的中文 `<think>`。 — [`session_data/result.json`](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/session_data/result.json)
- **社区基准（oMLX，2026-03-09，基础款 M4 10 核 GPU / 32 GB，Qwen3-VL-4B-Instruct 4-bit）** **[第三方，文本上下文]**：1k 上下文预填充 396.6 tok/s、生成 32.8 tok/s、TTFT 2,582 ms、峰值内存 3.6 GB；4k 上下文预填充 371.4 tok/s。 — [omlx.ai 基准页](https://omlx.ai/benchmarks/xwbhcddm)
- **vllm-mlx 论文（2026-01，M4 Max 128GB）** **[第三方/作者自测]**：Qwen3-VL-4B 单图冷启动 0.8 s（224²）/ 1.2 s（448²）/ 1.8 s（768²）/ 2.1 s（1024²），同一图缓存命中后 0.12–0.16 s；Qwen3-VL-8B 1024² 冷启动 21.7 s、缓存后 1.15 s / 0.78 s；消融：只缓存视觉 embedding 2.8 s、只缓存 KV 18.2 s、两者都缓存 1.15 s；视频输入下 Qwen3-VL-4B 2 帧 1.8 s，64 帧 18.2 s。缓存按"解码后像素的 SHA-256"命中，**只对完全相同的图像有效**。 — [arXiv 2601.19139](https://arxiv.org/html/2601.19139)
- **Holo3.1-35B-A3B Q4 GGUF on MacBook M4 Pro**：H Company 公布的"fast harness"速率为 5.5 model requests/min（对比 DGX Spark 上 NVFP4 的 18.1 requests/min），折合约 10.9 s/请求（该换算是评测文章做的，不是厂商数字）；评测指出 H Company 只公布了"exactly two machines"（MacBook M4 Pro 与 DGX Spark）的速度，没有其他 GPU 的数字，也没有给出 RAM 或推理后端。**[厂商自报，图表值]** — [hcompany.ai/holo3.1](https://hcompany.ai/holo3.1)；[chatforest（2026-06-15，11 月更新）](https://chatforest.com/builders-log/holo3-1-local-computer-use-android-quantized-builder-guide/)；[chatforest（2026-06-02）](https://chatforest.com/builders-log/holo-3-1-local-computer-use-agent-12gb-gpu-builder-guide/)
- 网上流传的"Holo3.1 140 ms/步"**不可信**：它出自某第三方文章（称 35B-A3B Q4 GGUF 在 RTX 4090 上 140 ms/步），不在 H Company 的发布文章里，也无独立佐证；chatforest 后来撤掉了自己早期版本里的"140ms per step on a 12GB GPU"说法，并指出该 checkpoint 更接近 24GB 级 GPU。 — [chatforest（2026-06-02）](https://chatforest.com/builders-log/holo-3-1-local-computer-use-agent-12gb-gpu-builder-guide/)；[chatforest 更正说明](https://chatforest.com/builders-log/holo3-1-local-computer-use-android-quantized-builder-guide/)
- **offstage "672ms grounder"**：作者在 HN 自述，硬件为 M5 Max Mac Studio，无第三方复现。**[厂商自报，未核实]** — [HN 帖](https://news.ycombinator.com/item?id=50830107)

**NVIDIA / AMD GPU 上的数字（作为可达上限的参考）**
- **OpenSkydive 同 GPU"静态点击速度"榜（19 个目标，720p，RTX PRO 6000 Blackwell Max-Q 96GB）** **[第三方复测，测量方是参赛者]**：Dexter-1 0.8B 39.6 ms step p50（18/19 命中）；Swooplet-Omni-2B 74.8 ms；Deixis-0.8B Q8_0 76.0 ms；Valen-Decision-1.5 0.8B 103.1 ms；LFM3-VL-2B-ComputerUse 125.8 ms；OpenSkydive-9B v0.1 160.3 ms；Holo-3.1 0.8B 230.1 ms；Holo-3.1 4B 321.9 ms；UI-TARS-1.5 7B 394.7 ms；NorthCUA-Nano 9B 704.4 ms。页面自己说明这些数字常**不含**屏幕捕获、规划与 OS 输入注入。 — [openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/)
- 同页 ScreenSpot-Pro（1920px 高分辨率输入）单步延迟：Holo-3.1-0.8B Q8_0 168.8 ms（1.9 GB VRAM）；Reflex-4B v5.0 bf16 单阶段 281.2 ms、两阶段 447.9 ms；Holo-3.1-4B Q4_K_M 423.1 ms（4.2 GB）；Holo-3.1-9B bf16 529.4 ms；GUI-Owl-1.5-8B Q4_K_M 775.0 ms；Holo4-27B bf16 1,407.2 ms（51.5 GB）。 — [openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/)
- **Open-Skydive-Reflex-4B v5.0** **[厂商自报，RTX PRO 6000]**：滚动 KV 流式每帧约 62 ms（增量 p50 61.8–62.1 ms；未微调基座 151–177 ms）；单次高分辨率定位 281 ms，加放大裁剪共约 450 ms；两帧校验 90 ms；GGUF Q4_K_M 在 1280×704 下 158.5 ms（其中解码 34.6 ms）。 — [HF 模型卡](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0)
- **OpenSkydive-9B v0.2** **[厂商自报，RTX PRO 6000 Blackwell Max-Q]**：稠密 `K=880` + `paged_fp8` KV cache，`action_only` 111.7 ms p50（8.95 Hz）、`reasoning` 129.6 ms p50（7.72 Hz）；稀疏路由 K=200 只省约 30 ms 却损失 21.5 分 OSWorld-G；官网宣传"5 Hz"。 — [HF 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)；[openskydive.ai](https://openskydive.ai/)
- **d3-lite（0.85B）** **[厂商自报，AMD Instinct MI325X]**：文本请求中位 13.6 ms；带一张 1.6 MP 图的单问题请求 64.0 ms；一张图 8 个问题 305 ms（批处理后 133 ms）；10 秒 1080p 视频 291 ms。 — [HF 模型卡](https://huggingface.co/vllm-sr/d3-lite)
- **NightWatch-0.8B**：一次"屏幕是否稳定"检查约 0.3 s（单张 NVIDIA L40S）；对照的 27B System-1 决策模型 D3-27B 每次调用 7.6 s。 — [论文 HTML](https://arxiv.org/html/2611.28947)
- **Holo3.1-35B-A3B on DGX Spark** **[厂商自报]**：平均步时从 6.8 s（FP8 基线）降到 3.3 s（NVFP4 + harness 优化）；测试设置为每请求 12k 输入 token + 1k 输出 token + 三张 1080p 图；NVFP4 吞吐为 FP8 的 1.41×、BF16 的 1.74×。 — [HF 博客](https://huggingface.co/blog/hcompany/holo31)；[hcompany.ai/holo3.1](https://hcompany.ai/holo3.1)
- **Chronotope 论文**：未做特殊处理的 Qwen3.8-27B 基线在 "Disappearing Notification" 任务上响应 5.3 s，错过 4 s 的截止时间；重启一次 27B 推理最多增加 6.1 s；而 Qwen3.5-0.8B 配 Chronotope 在 2 s 时间窗下达到 96% Live 成功率（Agent S3 为 0%）。硬件为单张 NVIDIA GB10，vLLM + TensorRT。 — [arXiv 2611.31522 HTML](https://arxiv.org/html/2611.31522)

**图像 token 成本**
- OpenSkydive-9B 的默认"稠密"模式是每帧 `K=880` 个视觉 token；Reflex-4B 流式模式把帧 letterbox 到 768×448，静态定位用 1920×1088，放大裁剪 768×768，llama.cpp 测试用 1280×704。 — [OpenSkydive-9B 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)；[`reflex/video_utils.py`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/video_utils.py)；[`reflex/server.py`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/server.py)
- Mano-AFK 每步约 3.1k–3.4k prompt token（两张宽 1280 的截图 + 文本历史）。 — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)
- AOI 论文称当前 CU agent 的基线观察频率是"每 3–5 秒一张截图"。 — [arXiv 2606.29472](https://arxiv.org/abs/2606.29472)

### Inferences
- **按 Cider 的 M5 Pro 预填充速度做估算（我的推算，非实测）**：假设 Qwen3-VL/Qwen3.5 每 32×32 像素一个视觉 token，则 768×448 ≈ 336 token、1280×704 ≈ 880 token（与 OpenSkydive 的 `K=880` 吻合）。若采用滚动 KV（每帧只预填充新帧），4B 模型在 M5 Pro 上 ~1,800–2,200 tok/s ⇒ 新帧预填充约 0.15–0.5 s，再加视觉塔与 ≤24 token 解码（约 50 tok/s ⇒ 0.2–0.5 s），**单次决策大致 0.4–1.0 s（1–2.5 Hz）**；2B 模型（~2,800–3,200 tok/s 预填充、~100 tok/s 解码）可望到 **0.25–0.5 s（2–4 Hz）**；0.8B 理论上更快，但 Dexter 的 MLX 实测是 700 ms+，说明 MLX 实现的固定开销（视觉塔、帧编解码、Python 往返）目前才是瓶颈。基础款 M4（oMLX：4B 4-bit 预填充 ~400 tok/s）则只有约 1 Hz 或更低。
- NVIDIA 上"<100 ms"与 Mac 上"700 ms+"之间约有一个数量级差距；Mac 的差距不能只靠量化弥补（Cider W8A8 只给 12–19% 预填充增益，且仅 M5+），需要靠**更小的模型 + 更少的视觉 token + 不生成文本 + KV 复用**叠加。
- 公开榜单的"step p50"普遍不含捕获/注入/规划时间；端到端"看到→点下"的真实延迟要另加 ScreenCaptureKit 帧间隔、JPEG 编解码、事件注入与 UI 响应时间。

### Gaps
- 没有任何来源给出 Holo-3.1-0.8B / 4B、Deixis、Reflex-4B、Fara1.5-4B 在 Apple Silicon（MLX 或 llama.cpp Metal）上的单步延迟实测——需要自己测。
- mlx-vlm 报告的 prompt tok/s 是否包含视觉塔耗时，各来源口径不一，我未核对实现。
- Dexter MLX 路径 700 ms+ 是在哪款芯片上测的没有说明（博文只说"designed to run on a Mac M1 laptop"）。
- 没有找到 r/LocalLLaMA 上对 Mano-P / Fara1.5 / Holo3.1 的 Mac 实测帖（检索无结果）。

---

## 5. 运行时工程（读代码）：帧捕获、跨帧 KV 复用、帧差/裁剪、动作分块、流式解码、内存

### Takeaway
"慢 agent"运行时（Mano-AFK、Fara、UI-TARS-desktop、Holo desktop）仍是经典的"截图→整段重新预填充→等完整回复→执行→固定等待"循环，**没有跨步 KV 复用、没有流式提前派发**，还内置 1–2 s 的动作后等待。真正为实时设计的工程手法集中在三个新仓库里：Open-Skydive-Reflex（滚动 KV + 像素差跳帧 + ≤24 token 贪心解码）、Dexter（ScreenCaptureKit 视频流 + 动作头 + 每次预测展开成 4 个 33 ms 鼠标状态）、LaplAI/gua（共享前缀 KV 快照/恢复 + 选项 logits 遍历）。

### Cited Findings

**"慢 agent"循环**
- **Mano-AFK 本地循环** **[代码]**：`predict()` 每步执行 截图（`mss`）→ 缩放到宽 1280 的 PNG → 重新拼完整提示（全部历史文本 + 最近 1 张历史图 + 当前图）→ `custom_generate(..., prefill_step_size=2048)` 一次性生成 → 解析 `<think>/<action_desp>/<action>`；调用时没有传入 `prompt_cache`，即**每步完整预填充**；每步打印 `[timing] screenshot / prompt / infer` 与解码 tok/s、峰值内存。 — [`scripts/agents/local.py`](https://github.com/Mininglamp-AI/mano-afk/blob/588bf30a96717a5884a70d657c650cadd06aaf64/scripts/agents/local.py)
- Mano-AFK 在动作之间有固定等待：`"ACTION_DELAY": 2`（秒），在 `task.py` 中 `time.sleep(AUTOMATION_CONFIG["ACTION_DELAY"])`；鼠标移动按 `MOUSE_MOVE_STEPS_PER_SEC: 30` 分步。 — [`scripts/config.py`](https://github.com/Mininglamp-AI/mano-afk/blob/588bf30a96717a5884a70d657c650cadd06aaf64/scripts/config.py)；[`scripts/task.py`](https://github.com/Mininglamp-AI/mano-afk/blob/588bf30a96717a5884a70d657c650cadd06aaf64/scripts/task.py)
- **Cider 的 VLM 服务** **[代码]**：(1) 推理时先 `set_mode("prefill")`（走 W8A8 INT8 TensorOps），首 token 回调后切 `set_mode("decode")`（用原始权重）；(2) 服务端按 `request_id` 维护 `RequestContext`（注释："多轮对话的图像特征缓存"），把**历史图像的视觉塔特征**（含 deepstack 特征）缓存起来、新图特征拼接其后，配置 `max_image_buffer_size: 2`、`ttl: 1800`；(3) 但 `custom_generate_step` 在 `prompt_cache is None` 时每次新建 KV cache——**缓存的是视觉特征，不是语言模型的 KV 前缀**；(4) 支持 SSE 流式返回并带 `prefill_time` / `decode_tps`。 — [`vlm_service/core_infer.py`](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/vlm_service/core_infer.py)；[`vlm_service/server.py`](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/vlm_service/server.py)；[`vlm_service/custom_qwen3vl.py`](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/vlm_service/custom_qwen3vl.py)
- Cider 的量化原理 **[厂商自报 + 代码结构]**：MLX 自带量化只量化权重（推理时反量化到 FP16 再做 FP16 GEMM）；Cider 用自定义 Metal kernel 实现真正的 W8A8 / W4A8（INT8 按 token 激活量化），并加了一个受 FlashInfer 启发的解码期 SDPA kernel（解码 +2–7%）；INT8 TensorOps 扩展**只在 Apple M5+ 上编译**，M4 及以下 `is_available()` 返回 False；并包含针对 `mlx_vlm 0.4.3` 的补丁（修复 Qwen3-VL 多图推理的 RoPE 位置与分块预填充问题）。 — [cider README](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/README.md)
- Mano 的视觉 token 剪枝 **[厂商自报]**：GSPruning 在 Qwen3VL-2B/4B 上保留 25.09% / 12.57% 的视觉 token，称吞吐提升 2–3×（Online-Mind2Web 上 12.57% 保留率时 SR 0.336）；我在 Cider 的 `vlm_service` 推理路径里没有 grep 到剪枝相关代码（关键词 prune/GSPrun 无命中）。 — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)；[`vlm_service/custom_qwen3vl.py`](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/vlm_service/custom_qwen3vl.py)
- **Holo desktop 运行时**：循环本体在闭源二进制里；CHANGELOG 披露的行为："desktop actions wait 1 s before the next one, screenshots are sent in full on every request (no `image_cache_miss` round-trip on the hosted API, multi-step runs work on llama.cpp)"；`--fast` "now only disables model reasoning"；一次只允许一个 agent 驱动桌面；双击 Esc 的 kill switch。 — [holo-desktop-cli CHANGELOG](https://github.com/hcompai/holo-desktop-cli/blob/88281a311c1623dcdf30962c58a229fab564a963/CHANGELOG.md)
- Holo `--local` 模式的数据流：`--local` 只是把 agent 循环放到本机运行，"Model calls go to H in every case, unless you run the model yourself"；自托管时用 `--model-url http://localhost:8000/v1 --model holo4-35b-a3b` 指向自己的 OpenAI 兼容服务器，此时发给 H 的只有 "agent lookup"。 — [Holo CLI 文档](https://hub.hcompany.ai/agents-api/cli)
- **Fara1.5 循环** **[代码]**：observe-think-act；每轮取截图→按 `max_n_images=3` 从历史中剔除旧截图→可按 token 预算再丢图（`_fit_images_to_budget`）→一次非流式调用→执行动作→`env.wait_for_load()`；客户端只是 OpenAI 兼容接口，文档示例用 `vllm serve`。 — [`src/fara/agents/fara/fara15_agent.py`](https://github.com/microsoft/fara/blob/a675d6d61c41c47ae87bacefeab22caad18e3e84/src/fara/agents/fara/fara15_agent.py)
- **UI-TARS-desktop SDK 循环** **[代码]**：`operator.screenshot()`（失败则 `sleep(1000)` 重试）→ 超过 5 张图就丢最旧的 → 图像按 `maxPixels` 缩放并以 PNG quality 60 编码 → `stream: false` 调用 → 可配置 `loopIntervalInMs`；对 Doubao 的 Responses API 路径支持 `previous_response_id`（服务端上下文延续）。仓库文档列出的 VLM Provider 只有 Hugging Face Endpoint 与火山引擎，**README/docs 中没有 Ollama/MLX/llama.cpp 本地模式的说明**（grep 无命中）。 — [`packages/ui-tars/sdk/src/GUIAgent.ts`](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/sdk/src/GUIAgent.ts)；[`packages/ui-tars/sdk/src/utils.ts`](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/packages/ui-tars/sdk/src/utils.ts)；[`docs/setting.md`](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d946d78d5ff92ad17b318eaafa18c178c/docs/setting.md)

**实时运行时**
- **Open-Skydive-Reflex：滚动 KV 流式引擎** **[代码]**：`ReflexStreamingEngine` 维护 `[system+goal] + 最近若干 (frame_i, action_i) 轮` 的 `DynamicCache`；新帧到来时**只对新图做图像预处理并只前向"增量 token"**（校验新 token 序列与缓存前缀完全一致后取 `delta_ids`，按原生 M-RoPE 计算增量位置）；轮数到 `max_turns=8` 时用最近 `keep_turns=4` 轮**整体重建** cache，使显存与延迟有界；解码是绕过 HF `generate` 的手写贪心循环，`max_new_tokens=24`；`wait_logit_bias` 可给 `WAIT` 首 token 加偏置来调节"动/不动"倾向；`correct_last_action()` 在 OS 实际执行结果与预测不符时改写历史并强制下一步重建 cache；附带 `verify_cache_parity()` 回归测试（模型卡自述 bf16 下 9/10 帧贪心动作完全一致）。 — [`reflex/streaming_engine.py`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/streaming_engine.py)
- **Reflex 服务端的帧处理** **[代码]**：WebSocket `/ws/stream` 接收 base64 JPEG 帧 → letterbox 到 `TARGET_W=768, TARGET_H=448` → **像素差跳帧门**（两帧缩到 192×112 灰度比较；若未变化、距上次处理 <0.50 s、且上一动作不是"主动动作"，则直接回 `WAIT`，不过模型）→ 否则在 GPU 锁内 `engine.step_stream()`；消息类型含 `kill`、`human_takeover`、`ack_execution`（把实际执行结果回写）；定位端点带高风险关键词闸门与窗口/帧哈希绑定（过期或错窗返回 `stale_or_wrong_window`）；校验端点默认 `wait_ms=350` 的宽限复查。 — [`reflex/server.py`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/server.py)；[`reflex/video_utils.py`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/video_utils.py)
- Reflex 的运行时是 **PyTorch/transformers + CUDA 专用**（依赖 `torch>=2.6`、`transformers>=5.0`，引擎内多处 `torch.cuda.synchronize`），没有 MLX 路径；GGUF 版面向 llama.cpp。其设计明确致谢 MIT Han Lab 的 StreamingVLM（滚动 KV 架构灵感）与 Dexter-1（"fast manipulator + LLM planner"设计灵感）。 — [`requirements.txt`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/requirements.txt)；[`CREDITS.md`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/CREDITS.md)
- **Dexter：视频流 + 动作分块** **[厂商自报 + 代码]**：客户端发送"帧流 + 鼠标状态流"，服务端出预测；服务端把每次预测展开成 **4 个鼠标状态、间隔 33 ms**，新预测约每 133 ms 一次；当"完成/不可能"概率达到 `model_settings.json` 的阈值时结束该步。macOS 适配器用 **ScreenCaptureKit `SCStream`**（`setMinimumFrameInterval_` 设帧率）捕获、Quartz `CGEventPost(kCGHIDEventTap, …)` 注入鼠标/键盘事件；帧以 JPEG 经 WebSocket 传给服务端；会话开始前需要一次与捕获分辨率一致的 warmup 帧；服务端记录每次模型调用的 round-trip 毫秒数并在断开时打印 median/p95/max；MLX 路径以 `mx.float16` 加载；服务端 15 分钟无使用自动退出。 — [HF 模型卡](https://huggingface.co/SteelmanLabs/Dexter-1-0.8B)；[`src/adapters/mac/dexter_adapter_mac/capture.py`](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/src/adapters/mac/dexter_adapter_mac/capture.py)；[`src/adapters/mac/dexter_adapter_mac/desktop.py`](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/src/adapters/mac/dexter_adapter_mac/desktop.py)；[`src/server/dexter_server/session.py`](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/src/server/dexter_server/session.py)；[`src/server/dexter_server/server.py`](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/src/server/dexter_server/server.py)
- Dexter 客户端的安全/协作语义（README）：用户移动鼠标时会话以 `UserTookControl` 结束；同一时间只有一个会话持有屏幕（`ScreenBusy`）；失败的指针步骤会"hold"住整个批次，后续步骤不会落到错误位置；`Wait(seconds, still_s=0.5)` 在屏幕变化后又静止 `still_s` 时提前结束；`session.pause()/resume()` 供用户打字或回答问题时暂停。 — [dexter README](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/README.md)
- **LaplAI/gua：共享前缀 + KV 快照/恢复** **[代码]**：把三个问题的提示各自 tokenize，求最长公共前缀（含图像与元素列表），对前缀只做一次前向（`skip_logits=True`）并 `_snapshot` cache 偏移；每个问题只前向其独有后缀，再沿各选项标签的 token 前缀树 `_walk`（每个不同 token 前缀一步、用 `_restore` 回滚 cache）累加对数概率，最后归一化成选项分布；`mx.set_cache_limit(2 * 1024**3)`。 — [`inference/cua_decide.py`](https://huggingface.co/LaplAI/gua/blob/main/inference/cua_decide.py)
- **NightWatch harness**：帧以 10 Hz 到达；480 px 灰度"像素门"在显著变化时触发评估，静止屏幕每 1.0 s 周期性探测；每次请求把视觉上下文（agent 上次观察、0.5 s 前的一帧、当前帧、变化区域裁剪，共四张图）编码一次并回答多个问题；阈值：打断 0.5、作废 0.8、"已稳定"唤醒 0.99；agent 侧"只需把 LLM 调用改成流式且可取消"。 — [论文 HTML](https://arxiv.org/html/2611.28947)；[NightWatch README](https://github.com/SuJQ0722/NightWatch/blob/60e47da9f00d6e4186fd9d6fb8348cd449d3c2dc/README.md)
- **OpenSkydive-9B 服务**：默认 `paged_fp8` KV cache；附带 6.25M 参数的 `HybridRetinaVisualRouter`（稀疏"注视"路由，默认关闭）与多 token 预测（`mtp.*`）张量；仓库里是对上游推理服务器的补丁 `server/patches/0001-openskydive-sash-motor.patch`。 — [HF 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)；[GitHub 文件树](https://github.com/approximatelabs/OpenSkydive)
- **Chronotope（论文）**：异步控制环——规划器计算"临时动作"期间继续接纳新观察；丢弃重复截图；提交前对待执行动作做 Keep / Update（只替换过期参数，如点击坐标，"late binding"）/ Re-decide（重启推理）；无需更新时开销约 4×10⁻⁵ s，更新一次动作中位 1.2×10⁻³ s。 — [arXiv 2611.31522 HTML](https://arxiv.org/html/2611.31522)

**内存占用**
- Mano 本地模型约 6.4 GB；16GB 机器上 W8A8 因同时保存原始与 INT8 权重，内存压力可能抵消预填充收益（文章建议模型之外再留 4GB+ 空闲内存）。**[厂商自报]** — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)；[dev.to 文章](https://dev.to/mininglamp/full-stack-on-device-gui-agent-mano-p-model-cider-afk-all-open-source-1gaa)
- OpenSkydive 榜单的 VRAM：Holo-3.1-0.8B Q8_0 1.9 GB；Holo-3.1-4B Q4_K_M 4.2 GB；Reflex-4B Q4_K_M 5.7 GB / bf16 8.9 GB；Holo-3.1-9B Q4_K_M 6.7 GB / bf16 18.1 GB。 — [openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/)
- d3-lite 单请求 AutoModel 峰值 5.7 GiB（批处理引擎模式 16 GiB 级，含至多 2 GiB 图像特征缓存）。 — [HF 模型卡](https://huggingface.co/vllm-sr/d3-lite)

### Inferences
- **跨帧 KV 复用只有两种真实做法**：(a) Reflex 的"追加式滚动 KV"（帧作为新的 user turn 追加，定期重建）；(b) gua 的"同一帧多问题共享前缀"。vllm-mlx 那种"同一张图哈希命中"的缓存对实时屏幕流基本无用（屏幕帧几乎不会逐像素相同）；Cider 的视觉特征缓存只省视觉塔、不省 LLM 预填充。
- **没有任何一个开源运行时做了"流式解码 + 提前派发动作"**（边解码边执行）：慢 agent 全是等完整回复；反射模型则把输出压到 ≤24 token 或直接用动作头，使"提前派发"变得没必要。与之互补的是 Chronotope 的"late binding"与 NightWatch 的"作废/打断"——先出临时动作，提交前再用最新帧修正参数。
- **动作分块**目前只有 Dexter（1 次预测 → 4 个 33 ms 鼠标状态）与 OpenSkydive-9B 的 MTP 张量；文本式 agent 都是一步一动作（UI-Venus-2 的 CAPTCHA 模式是例外）。
- 帧差门控是通用且便宜的手段（Reflex 192×112 灰度、NightWatch 480 px 灰度 + 1 s 周期探测、Dexter 的 `still_s`）；它同时解决"静止屏幕不浪费算力"和"屏幕稳定后立即行动（替代固定 sleep）"两件事——后者直接针对 Mano-AFK 的 2 s 与 Holo 的 1 s 固定等待。
- Holo/Mano/UI-TARS 运行时里的固定 1–2 s 动作后等待意味着：即便换上再快的模型，这些 harness 本身就把节奏上限压在 ≤1 Hz；实时产品需要自己写循环。

### Gaps
- 没有阅读 `hcompai/surfer-h-cli`（Holo1 时代浏览器 agent）的循环代码；也没有读 `hcompai/hai-agents-python` SDK，无法确认其中是否有可复用的本地循环逻辑（CHANGELOG 明确称运行时为闭源二进制）。
- OpenSkydive 的服务端补丁针对哪个上游（vLLM / SGLang / 其他）、"SASH"具体指什么，我没有读补丁内容。
- Dexter 的 `dexter_mlx`（自写 MLX backbone，含 `gated_delta.py`）为何慢到 700 ms+（视觉塔？未编译？JPEG 往返？）没有从代码中定位。
- Reflex 引擎在 llama.cpp（GGUF）下是否还能保持"增量追加帧"的滚动 KV 语义，模型卡未说明（其 158.5 ms 数字看起来是单帧请求）。

---

## 6. 在 Mac 上的实际可行性：最低硬件、安装路径、已知问题

### Takeaway
今天能在 Mac 上"装上就跑"的只有 Mano（brew + MLX，面向 M4/M5）、Dexter（uv + 自带 MLX server）、gua（mlx-vlm）、localdive（Ollama）以及 mlx-community 的 Holo/Fara/UI-TARS 量化权重；最接近 Skydive 形态的 OpenSkydive-9B 与 Reflex-4B **都不支持在 Apple Silicon 上运行模型**，Mac 只能当远程 GPU 的客户端。

### Cited Findings
- **Mano**：安装 `brew tap Mininglamp-AI/tap && brew install mano-cua`，随后 `mano-cua check / install-sdk / install-model`，`mano-cua run "..." --local`（独立的 Python 3.13 venv）；README 写本地模式需要 "Mac mini or MacBook with M4 chip and 32GB+ RAM"（或其 USB4 算力棒），但其基准是在 MacBook Pro M5 16GB 上跑的，HF 模型卡又写 "Apple Silicon (M1+)"——三处要求不一致；需要屏幕录制与辅助功能权限；Windows/Linux 为 Beta。 — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)；[Mano-CUA-2.0-4B-MLX-8bit 模型卡](https://huggingface.co/Mininglamp-2718/Mano-CUA-2.0-4B-MLX-8bit)
- **Cider 的硬件门槛**：W8A8/W4A8 的 INT8 TensorOps 只在 Apple M5+ 编译；M4 及以下退化为纯 Python 包（`convert_model()` 变成告警空操作），即 M4 上只是普通 MLX 推理。 — [cider README](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/README.md)
- **Dexter**：macOS 上通过 `uv` 安装插件；本地服务 `uv run dexter-server serve --host 127.0.0.1 --port 8765 --device mlx`；需要屏幕录制与辅助功能权限；官方原话是 MLX 路径"enough to try"但质量不佳。 — [dexter README](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/README.md)
- **LaplAI/gua**：`pip install "mlx-vlm>=0.7,<0.8" pyobjc-framework-vision pyobjc-framework-quartz`，然后 `python inference/cua_decide.py --model … --image screen.png --task …`；提示格式由训练固定，必须用该脚本；训练本身在一台 Apple Silicon Mac 上完成（约 110 小时，峰值 182 GB）。 — [HF 模型卡](https://huggingface.co/LaplAI/gua)
- **localdive**：需要 Ollama 0.12.11+（决策器读取首 token logprobs）；模型档位：`tiny`（CPU、8 GB：`qwen3.5:2b` + `deixis-0.8b:q4_k_m`）、`balanced`（16 GB：`qwen3.5:4b` + `deixis-4b:q4_k_m`）、`max`（24 GB GPU 或 32 GB Apple Silicon：`qwen3.5:27b` + `deixis-4b`）。 — [localdive README](https://github.com/EschatiaLabs/localdive)
- **OpenSkydive（Approximate Labs）在 Mac 上**："Running the model itself on Apple Silicon is not supported yet"——Mac 只作为远程 motor 的桌面客户端（通过 `ssh -N -L 19891:…` 转发到 Linux GPU 机器）；App 代码里写明全精度权重 19 GB、需要约 18 GB 空闲 VRAM 的 NVIDIA GPU、"on-device (Apple Silicon) build of this model has not been released yet"。 — [`docs/MACOS.md`](https://github.com/approximatelabs/OpenSkydive/blob/main/docs/MACOS.md)；[`macos/Sources/SkydiveCore/Hardware.swift`](https://github.com/approximatelabs/OpenSkydive/blob/main/macos/Sources/SkydiveCore/Hardware.swift)
- OpenSkydive 文档提醒的 macOS 坑：缺少"屏幕与系统音频录制"权限时，macOS 会**静默只返回壁纸和菜单栏**（模型看到空桌面）；权限属于启动它的 App（终端/SSH 服务），授权后需重启该 App。 — [`docs/MACOS.md`](https://github.com/approximatelabs/OpenSkydive/blob/main/docs/MACOS.md)
- **Holo**：macOS（Apple Silicon）有托管运行时安装包；需要屏幕录制、辅助功能、输入监控三项权限；自托管模型通过 OpenAI 兼容端点接入；模型卡给出的官方服务方式是 vLLM / SGLang / Docker Model Runner，llama.cpp/Ollama/LM Studio 指向社区量化，未提 MLX。 — [holo-desktop-cli README](https://github.com/hcompai/holo-desktop-cli/blob/88281a311c1623dcdf30962c58a229fab564a963/README.md)；[Holo-3.1-4B 模型卡](https://huggingface.co/Hcompany/Holo-3.1-4B)
- **Fara1.5**：官方只测过 A6000/A100/H100/B200 这类数据中心 GPU 的 bf16 部署（"On-device viable. 4B parameters means it runs on a single A100/H100/B200"），上一代 Fara-7B 才有 LM Studio / Ollama 的 GGUF；harness 在 Windows 上建议 WSL2。 — [Fara1.5-4B 模型卡](https://huggingface.co/microsoft/Fara1.5-4B)；[fara README](https://github.com/microsoft/fara/blob/a675d6d61c41c47ae87bacefeab22caad18e3e84/README.md)
- **UI-Venus-2-9B**：模型卡把 vLLM 配置标为"intended configuration, not live-validated"。 — [HF 模型卡](https://huggingface.co/inclusionAI/UI-Venus-2-9B)
- Dexter 的 Wayland 路径只能键入可打印 ASCII；Windows on ARM 不支持（屏幕捕获包没有 ARM64 构建）——与 Mac 无关，但说明这些新运行时的平台覆盖很不均匀。 — [dexter README](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/README.md)

### Inferences
- 对 Mac 产品而言，现成可直接嵌入的"运行时零件"是：Dexter 的 macOS 适配器写法（ScreenCaptureKit 流 + CGEvent 注入 + 用户接管检测）、gua 的 Vision OCR 候选 + logits 读出、Reflex 的滚动 KV 逻辑（需从 PyTorch/CUDA 移植到 MLX）。没有一个仓库能整体拿来就达到 2–5 Hz。
- MLX 对 Qwen3-VL 多图/位置编码的支持仍有坑（Cider 需要给 mlx_vlm 打补丁；gua 的脚本里也要手动重置 `_position_ids/_rope_deltas`），自研滚动 KV 时这是主要工程风险点。
- 16 GB Mac 上同时跑"反射模型 + 语音 + 用户自己的应用"内存会很紧；Mano 自己的建议（32GB+）和 localdive 的档位划分都暗示 **32 GB 是比较现实的舒适线**，16 GB 只适合 ≤2B 的反射模型。

### Gaps
- 没有 llama.cpp（Metal）跑 Holo-3.1 / Deixis / Reflex GGUF 在 Mac 上的任何公开延迟数字。
- H Company 文档中的 "Local inference / Local runtime" 子页面没有读到，不清楚官方对 Mac 自托管的硬件建议。
- 没有核实 mlx-community 的 Holo-3.1 / Fara1.5 MLX 转换是否功能正常（如坐标输出、function calling 模板）。

---

## 7. 研究前沿：流式/视频条件 GUI 策略、异步"快-慢"agent（2026）

### Takeaway
2026 年下半年学术界已明确把"时间"当成 GUI agent 的一等问题：**"何时感知/何时提交"与"选对动作"同等重要**。代表工作是 NightWatch（0.8B System-1 守望者）、Chronotope（提交前修正待执行动作）、AOI（把帧间关键帧叙述成文本）；而真正端到端的"视频输入 → 鼠标动作"策略主要出现在开源社区（Dexter-1、OpenSkydive-9B、Reflex-4B）而非论文里。

### Cited Findings
- **NightWatch**（arXiv 2611.28947，2026-11-21）：指出 VLM 推理延迟 + 动态界面造成"感知-动作鸿沟"，执行时观察往往已过期；用 0.8B System-1 模型流式监视界面。OSWorld-Verified（100 任务）上配 MiMo-V2.6-Flash：成功率 66.3% → 68.0%，非推理耗时 197.4 s → 132.7 s（−33%），浪费时间占比 16.3% → 7.7%（−53%）；配 Qwen3.8-27B：非推理耗时 −41%。DynaCU-Bench：39.5% → 44.2%。0.8B 守望者优于同题库的 27B 决策模型（44.2% vs 32.7%）。作者承认的局限：只改变"何时感知"，不加快推理；适用于"界面变化慢于 agent 推理"的场景。 — [arXiv 摘要](https://arxiv.org/abs/2611.28947)；[论文 HTML](https://arxiv.org/html/2611.28947)
- **Chronotope / "One Step, Four Clocks"**（arXiv 2611.31522，2026-11-23）：用 EODA 四个事件（环境变化、观察可用、决策提交、动作送达）刻画"动作在不同阶段失效"；ChronotopeGym 在 Paused / Replay / Live 三种模式下测试：Moving Balloon 任务上，仅"更新待执行点击的坐标"就把成功率从 0% 提到 100%（响应时间不变）；对 27B 模型，相对 Agent S3 中位端到端延迟降低 85.5%（6.9×），在 8 s 截止时间下 100% vs 0%；token 消耗最多降 87.5%。作者承认更新机制是任务特定的。论文给出的代码链接 `github.com/hadronresearch/chronotope` 在 2026-12-20 通过 GitHub API 查询返回 404（不存在或尚未公开），因此其运行时代码未能阅读。 — [arXiv 摘要](https://arxiv.org/abs/2611.31522)；[论文 HTML](https://arxiv.org/html/2611.31522)
- **AOI — Agent-Computer Observation Interfaces**（arXiv 2606.29472，2026-06-28）：模型无关的感知层（步间关键帧捕获、音量门控的音频转写、把捕获帧叙述成持久文本）；在 DynaCU-Bench（100 个动态浏览器任务 + 50 个静态对照）上，7B 到前沿规模的 CU 模型零重训练获得约 +17 到 +48 个百分点；发现"把帧叙述成文本"比"选哪些关键帧"更重要，且在 Gemini 3 Flash 上关键帧流因"图像 token 稀释"反而退步。 — [arXiv 摘要](https://arxiv.org/abs/2606.29472)
- **StreamingVLM**（MIT Han Lab，arXiv 2510.09608，ICLR 2026）：对无限视频流保持紧凑 KV cache（保留 attention sink、一小窗最近视觉 token、较长窗最近文本 token），训练时用重叠短片段的全注意力模拟该推理模式；单张 H100 上稳定实时 8 FPS；代码在 `mit-han-lab/streaming-vlm`。它是通用视频理解而非 GUI 控制，但被 Reflex 作者列为滚动 KV 架构的灵感来源。 — [arXiv 摘要](https://arxiv.org/abs/2510.09608)；[Reflex CREDITS](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/CREDITS.md)
- **VideoCUA / CUA-Suite**（ServiceNow，arXiv 2603.24440，MIT）：Reflex 作者称其为主要训练语料——带毫秒级动作的实时桌面视频，9,487 个任务、87 个应用。 — [Reflex CREDITS](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/CREDITS.md)
- **相邻领域的"快-慢"双系统**：检索"GUI + reflex/planner + action chunking"没有找到直接对应的论文，最接近的是实时 3D 游戏的 JoyTwin（慢速规划器 + 快速反应执行器，异步执行，慢环约 0.2 Hz）以及机器人 VLA 的 Fast-in-Slow（带 action chunking，4090 上 117.7 Hz 控制频率）和异步 fast-slow VLA（arXiv 2512.20188，指出以往双系统仍是锁步同步）。 — [JoyTwin](https://arxiv.org/html/2612.07498)；[Fast-in-Slow](https://arxiv.org/pdf/2506.01953)；[异步 Fast-Slow VLA](https://arxiv.org/pdf/2512.20188)
- **社区里的端到端视频→动作策略**：Dexter-1（约 5 Hz 感知帧、133 ms 一次预测、动作头输出）、OpenSkydive-9B（9 Hz action_only、与异步"slow brain"和语音组成三通道）、Reflex-4B（62 ms/帧滚动 KV + 主机侧监督）。 — [Dexter 发布博文](https://steelmanlabs.com/blog/dexter-1-08b)；[OpenSkydive-9B 模型卡](https://huggingface.co/approximatelabs/OpenSkydive-9B-preview)；[Reflex-4B 模型卡](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0)
- "决策模型（System-1）"作为一个独立品类已有生态：Decision 3.0（d3-lite 等）、Intern-Decision、Valen-Decision、Deem——共同点是"给定输入与若干类型化问题，一次调用返回每个选项的校准概率，不生成文本"。 — [d3-lite 模型卡](https://huggingface.co/vllm-sr/d3-lite)；[localdive README](https://github.com/EschatiaLabs/localdive)

### Inferences
- 学术结论与社区工程在同一点上收敛：**小而快的 System-1 模型不必"会做任务"，只需回答少量时间敏感问题**（屏幕稳定了吗？目标还在吗？弹窗出现了吗？点中了吗？），就能显著减少等待与陈旧动作——这比"让小模型独立完成任务"现实得多，也更适合 Mac 的算力。
- Chronotope 的"late binding"提示了一个低成本设计：规划器（云端）给出"操作 + 目标描述"，本地在提交前用最新帧重新绑定坐标；这样本地模型只做定位/校验，容错于云端延迟。
- 论文侧的延迟结论多在 27B 级模型 + 数据中心 GPU 上得出；"0.8B 级模型在 2 s 窗口内 96% 成功"（Chronotope 的 Qwen3.5-0.8B 数据点）是少有的、与本地反射策略直接相关的证据，但任务是合成的。

### Gaps
- 没有找到在 **Apple Silicon** 上评测流式 GUI 策略的论文。
- 搜索结果里出现但未阅读的线索：*InnerZoom*（arXiv 2606.30084，"One Forward Beats Two"）、*PixelOne*（arXiv 2611.30235，单次前向 GUI 定位）、Microsoft *Mage-VL*（Reflex 作者称其为"codec-native streaming"）、*MOSS-VL-Realtime*——可能与"单次前向高精度定位/原生视频流输入"相关，值得后续跟进。
- NightWatch/Chronotope 的结果尚无独立复现；DynaCU-Bench 与 ChronotopeGym 都是作者自建基准。

---

## 8. 综合判断：本地反射策略在当前 Mac 上做到 2–5 Hz 现实吗？

### Takeaway
**今天（2026-12-20）没有任何公开证据表明 Mac 上的本地 GUI 模型能稳定达到 2–5 Hz；已公开的最好水平约 1.4 Hz（Dexter-1 0.8B MLX，700 ms+，质量受损）。** 但达到 2–3 Hz 所需的工程要素都已在开源代码中各自出现（NVIDIA 上 40–280 ms/步已被多方演示），瓶颈是"没人把它们在 MLX 上拼起来并验证"。合理定位是：本地小模型做 **高频的"等待/稳定/校验/拒绝/重定位"**，而不是替代云端模型做决策。

### Cited Findings
- Mac 上已公开的最快"看→动"数字：Dexter-1 0.8B MLX 700 ms+ 往返，官方称模型未针对该延迟训练、部分手势会失败。 — [dexter README](https://github.com/Steelman-Labs/dexter/blob/12c36012eb2ea81563d4bdb9543193995ed29bfb/README.md)
- 同一模型在 RTX PRO 6000 上 39.6 ms step p50（他人复测）、厂商称 4090 级约 133 ms 一次预测——Mac 与 NVIDIA 之间约 5–18 倍差距。 — [openskydive.ai/benchmarks](https://openskydive.ai/benchmarks/)；[Dexter HF 模型卡](https://huggingface.co/SteelmanLabs/Dexter-1-0.8B)
- 4B 生成式 agent 在 Mac 上的真实步时：Mano-CUA-2.0-4B 7.9 s/步（M5 16GB）。 — [Mano-P README](https://raw.githubusercontent.com/Mininglamp-AI/Mano-P/main/README.md)
- M5 Pro 上 Qwen3-VL-4B 的预填充约 1,750–2,190 tok/s、Qwen3-VL-2B 约 2,780–3,240 tok/s（厂商自报）；基础款 M4 上 Qwen3-VL-4B 4-bit 预填充约 370–400 tok/s（社区基准）。 — [cider README](https://github.com/Mininglamp-AI/cider/blob/4d91fcee9439f7aea17ae6e965271d9536c604a0/README.md)；[omlx.ai](https://omlx.ai/benchmarks/xwbhcddm)
- 滚动 KV 把每帧成本降到"只预填充新帧"在开源代码中已有可读实现，并在 NVIDIA 上自报 62 ms/帧（768×448）。 — [`reflex/streaming_engine.py`](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0/blob/main/reflex/streaming_engine.py)；[Reflex-4B 模型卡](https://huggingface.co/zachreichert2000/Open-Skydive-Reflex-4B-v5.0)
- 最接近 Skydive 形态的开源"实时 motor"模型明确不支持 Apple Silicon 本地推理。 — [OpenSkydive `docs/MACOS.md`](https://github.com/approximatelabs/OpenSkydive/blob/main/docs/MACOS.md)
- 独立测试者对"开源 Skydive 替代品 + 免费本地模型"的结论是"none replaces Skydive yet"，失败主要归因于模型。 — [tadadakcode 博文](https://tadadakcode.com/posts/open-source-skydive-alternatives/)
- 0.8B 守望者在不改动主 agent 的情况下把非推理耗时降 33–41%、浪费时间减半（论文结果）。 — [NightWatch 论文 HTML](https://arxiv.org/html/2611.28947)
- "待执行动作在提交前用最新观察更新坐标"可把动态目标任务成功率从 0% 提到 100%（合成任务，论文结果）。 — [Chronotope 论文 HTML](https://arxiv.org/html/2611.31522)

### Inferences

**(1) 现实性判断**
- **高端 Mac（M5 Pro/Max，≥32 GB）上 2–3 Hz：有希望但未被证明**；需要同时满足：模型 ≤2B（或 4B + 低分辨率）、每帧 ≤~340–880 视觉 token、滚动 KV（只预填充新帧）、输出 ≤~10–24 token 或直接读 logits/动作头、帧差门控跳过静止帧。按第 4 节的推算，4B 约 1–2.5 Hz，2B 约 2–4 Hz。**5 Hz 在当前 Mac 上应视为不现实的设计目标**（除非是 0.8B 读出型模型且 MLX 实现被深度优化）。
- **基础款 M4 / 16 GB：约 ≤1 Hz**，只适合做"屏幕稳定/点击校验"这类低频 System-1 检查。
- 因此架构上不应让本地模型处在"每次点击都必须经过"的关键路径上去追 Skydive 的点击频率；更稳妥的是**事件驱动**：帧差门触发 → 本地模型回答"稳定了吗/目标还在吗/点中了吗/该等吗"→ 规划器给出的动作在提交前做本地 late-binding 重定位。

**(2) 最佳候选（按用途）**
- **指针执行器（最像"反射"）**：Dexter-1 0.8B——唯一同时具备 Apache-2.0、视频输入、动作头输出、动作分块、自带 MLX server 与 macOS ScreenCaptureKit 客户端的项目；缺点：仅鼠标、每条指令 ≤3 步、Mac 上 700 ms+ 且质量下降、preview 级、发布仅 10 天。
- **定位/校验骨干**：Holo-3.1-0.8B / 4B（Apache-2.0，已有 mlx-community 量化；NVIDIA 复测 0.8B Q8 168.8 ms / 35.5%，4B Q4 423.1 ms / 50.3% ScreenSpot-Pro）——适合自己套滚动 KV 与短语法；Mac 延迟未知需自测。
- **运行时蓝本**：Open-Skydive-Reflex-4B 的 `reflex/`（滚动 KV、WAIT 偏置、拒绝/校验模式、帧差门、执行回执、高风险闸门）——设计最完整，但 PyTorch/CUDA 专用、个人作者、发布仅 1–2 天、训练数据以 Linux/Windows 为主，需移植到 MLX 并在 macOS 数据上重测。
- **最省算力的决策形态**：gua / localdive / d3 / NightWatch 的"候选 + logits 读出"——在 Mac 上最可能达到高频（无解码、可批量多问题、带校准置信度可设阈值），且可用 AX 树代替 OCR/检测做候选；缺点是精度低（gua 约 0.52–0.54）、覆盖不到的元素直接失败（约 30%）、不产生文本/坐标参数。
- **Mac 原生完整 agent（非反射）**：Mano-CUA-2.0-4B + Cider——文档与 Mac 支持最好，但 7.9 s/步，只能当本地"慢规划器/离线兜底"，且 W8A8 加速仅限 M5+。

**(3) 相对云端 computer-use 模型的精度代价**
- 单步定位：小模型 35–57%（同 GPU 复测的 ScreenSpot-Pro）对前沿云端模型系统卡/自报的约 79–93%（聚合站数字，口径不同，仅作量级参考）；借助"两阶段放大裁剪"可把 4B 拉到约 57%，代价是延迟增加约六成（281 → 450 ms，NVIDIA 上）。
- 多步任务：≤9B 开源模型在他人 harness 中约 27–40%（OSWorld 系），自报 43–71%；云端/大模型参考点 72–85%。结论：**本地小模型不能独立承担规划**，其价值在于把云端规划器的每个子动作执行得更快、更稳、可拒绝。

**(4) 主要风险**
- **证据质量**：几乎所有延迟/精度数字为厂商自报；仅有的"同 GPU 复测"来自同赛道参与者；多个关键仓库只有 1–10 天历史。
- **Mac 性能未被验证**：<500 ms 在 Apple Silicon 上无人演示；MLX 对 Qwen3.5/Qwen3-VL 多图与位置编码有已知坑；热降频、与用户应用争抢统一内存的影响无公开数据。
- **陈旧动作**：本地延迟 0.5–1 s 仍可能慢于界面变化；需要 late-binding / 作废机制与"动作后校验"，否则更快的循环只会更快地点错。
- **训练分布**：Reflex（Linux/Windows 语料）、OpenSkydive-9B（Ubuntu 实机）对 macOS 的泛化未验证；gua 是少数 macOS 专训模型但只支持英文 UI；Dexter 未针对 700 ms 延迟训练。
- **许可**：OpenSkydive-9B 权重为 `other`（上游 Lumine2 待核实）；UI-Venus-2 权重许可待定；OmniParser 图标检测权重为 AGPL-3.0；Swooplet/LFM3-VL-2B-ComputerUse 为 `other`。
- **能力边界**：反射模型普遍不做键盘输入/文本生成（Dexter 仅鼠标；gua 不预测键入内容与拖拽终点），产品仍需规划器提供文本与快捷键。
- **硬件碎片化**：Cider 的 INT8 加速仅 M5+；Mano 建议 32GB+；16 GB 机器只能跑 ≤2B。

**(5) 落地前必须自测的指标（由上述缺口导出）**
- 目标机型（至少 M4 16GB、M4 Pro/M5 Pro 32GB+）上：单帧冷预填充、滚动 KV 增量预填充、视觉塔耗时、首 token 时间、≤24 token 动作的端到端"帧到达→事件注入"延迟（p50/p95）。
- 在 macOS 真实应用上：误点率、拒绝召回、动作后校验准确率、每分钟误动作数——而不是只看 ScreenSpot-Pro。

### Gaps
- 缺少任何人（厂商或第三方）在 Apple Silicon 上对"滚动 KV + 低分辨率帧 + 短输出"组合的实测；第 4/8 节的 Hz 估算是基于 M5 Pro 预填充速度的推算，可能被视觉塔耗时、MLX 实现开销或内存带宽显著拉低。
- Skydive 自身的延迟/精度细节不在本笔记范围内，未与本地方案做同口径对比。
- 未评估 Core ML / ANE 路径（Cider 仓库有 `experimental/libane_bridge_v6.m`，未阅读）是否能为 0.8B–2B 模型带来不同量级的延迟。
- 未调查 Apple 自带的端侧模型（localdive 的同名竞品提到 "Apple Intelligence" 作为本地选项）是否可用于 GUI 决策。
