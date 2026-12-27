# moss-live：模思 MOSS-Live-1.1 的会话连接器

`moss-live.mjs` 把 MOSS-Live-1.1 的 WebSocket 实时接口包成接口约定里的 `VoiceSession`（`host/core/contract.mjs` 的“语音前台”一节）。档案是 `../profiles/moss-live.json`，假服务器是 `testing/fake-moss-live.mjs`，测试是 `moss-live.test.mjs`。连接器的映射关系写在 `moss-live.mjs` 的文件头，本文记的是**实测**：用真实连接测到了什么、和文档有什么出入、踩过哪些坑。

依据的文档（2026-12-22 读取）：场景指南 <https://platform.moss.cn/docs/scenarios/moss-live>、WebSocket 接口参考 <https://platform.moss.cn/docs/reference/moss-live>、模型页 <https://platform.moss.cn/docs/models/moss-live-1.1>、价格 <https://platform.moss.cn/pricing>。只做 WebSocket，不做 WebRTC（WebRTC 不能发屏幕画面，播放回执也要靠它的浏览器 SDK）。

## 怎么测的

- 2026-12-22，八次真实连接，**共 210.2 秒**（从 `session_attached` 到连接关闭；服务器回执里的计费时长加起来差不多，其中 19 秒是待机）。另有一次握手因为账户余额不足被拒（HTTP 402），没有建立连接。同日另外测了屏幕画面、“一步一步用同步工具操作”和背景消息的落法，时间不算在上面。
- 输入全是合成的录音（macOS `say -v Tingting -o 文件`，再转成 16 kHz PCM16 单声道），按实时节奏一帧 20 毫秒送，话说完继续送静音。没开麦克风，它的声音只存成文件，没有播放。
- 说的话都是编的（“帮我打开计算器，算一下十二乘以三十四等于多少。”“停。”“等一下，先别说了。”“嗯，对。”“你好，你能听到我说话吗？”“打开计算器，算一下一百加一百。”），没有发任何屏幕内容、文件内容和个人信息。
- 说明文字用语音前台的 `host/voice/front/instructions.mjs`（`VOICE_INSTRUCTIONS`）原样，函数用 `FRONT_TOOL_SPECS` 改名后的三个。
- 下文的时间，没特别说明的都是“从用户那句话说完（最后一帧有声音频送出）算起”。

| 次 | 做了什么 | 时长 |
|---|---|---|
| 1 | 函数调用全流程：交任务、立即了结、会话级 thinking、说“停”、instructions 播报 | 29.6 秒 |
| 2 | 插话、附和、一字不差的播报、另外两条静默通道、mic_state | 47.7 秒 |
| 3 | 待机与唤醒（idle 5 秒），client 回执 | 34.9 秒 |
| 4 | 委托通道 | 25.8 秒 |
| 5 | **经 `createVoiceSession('moss-live', …)` 的完整一遍（完成标准）** | 14.2 秒 |
| 6 | 抢答对比（normal 一句、eager 一句）、本机打断 response.cancel、server 回执下的 playback.stopped | 30.6 秒 |
| 7 | eager 下加一条更硬的规矩 | 11.8 秒 |
| 8 | 定稿的连接器再走一遍完整流程 | 15.6 秒 |

## 线上协议的要点（和文档对得上的不再重复）

- 地址 `wss://api.mosi.cn/v1/realtime?model=moss-live-1.1`，握手带 `Authorization: Bearer <密钥>`。`session_attached` 里 `actual_model_id` 是快照 `moss-live-1.1-2026-12-03`。provider `moss` 的地址缺省 `https://api.mosi.cn`（不带 `/v1`），档案的 `session.endpoint` 写 `/v1/realtime`，所以 provider 地址带不带 `/v1` 都对。
- 同一账号最多同时 3 条连接，多了握手返回 429（`concurrency_limit_exceeded`），连接器退避 1、2、4 秒重试，总共不超过 8 秒。每次建连先预占 3 分钟语音活跃费用（¥0.75），**余额低于这个数握手直接 402**（`insufficient_credits`），连接器报 `VOICE_CONNECT`、`reason: 'billing'`。
- 两个方向的 JSON 都是 `{ action, … }`：客户端的字段和 `action` 平级，服务器的放在 `data` 里。
- `session.updated` / `media.configured` 的 `data.error` 非空时，**这一次的配置整个没生效**（连说明文字也没换），连接不断。连接器当成 `VOICE_PROTOCOL` 抛出，带上那句错误。
- 函数名 `delegate` 是保留字（带它的会话配置被拒），所以前台的三个函数在 MOSS 上叫 `computer_task`、`stop_task`、`end_conversation`（档案 `session.quirks.toolNames` 可改；写成 `delegate` 的连接器直接报 `VOICE_CONFIG`）。说明文字里写的是“调用 delegate”“调用 stop”，实测它照样调用 `computer_task` 和 `stop_task`，不用改说明。
- 上行 PCM16 固定 16 kHz；发过 `media.mode tagged-v1` 后每帧前面加 `0x00`。下行缺省 48 kHz，`media.configure` 配成 24 kHz；每段声音之前一条 `response.audio.context`（带 `duration_ms`），紧跟一个不带前缀的二进制帧，实测每块 100 毫秒（24 kHz 是 4800 字节）。
- 服务器发声音大约领先实时 2 秒：一句话开头约 2 秒的量一下子发完，之后按实时速度发（server 和 client 两种回执下都这样）。
- `output.transcript.updated` 是按播放进度一个字一个字涨的；`output.transcript.done` 和 `response.ended` 在“放完”的那一刻才到（server 回执下按服务器的实时时钟，client 回执下在我们回 `playback.completed` 之后约 60 毫秒）。`response.audio.done` 是“发完”，比放完早约 2 秒。所以 `agent_speech` stop（指生成完）比 `agent_text` 定稿早。
- 长度上限（文档）：会话说明 16000 字、`speech` 2000 字、`response.create` 的 `instructions` 4000 字、各种 append 2000 字、消息文本 8000 字（单条）。

## 要弄清的事：结论

### 它说话时用户插话

它在念一段长播报（`response.create` 的 `speech`），念到第 2.5 秒时送进“等一下，先别说了。”（以开口为 0）：

| 时间 | 事件 |
|---|---|
| +350 毫秒 | `input.speech.started` |
| +1184 毫秒 | `response.audio.stop`（`reason: 'barge-in'`） |
| +1185 毫秒 | `response.interrupted`，`text` 是用户实际听到的部分：“下面说一下今天的天气：上午晴，气” |
| +2400 毫秒 | `input.transcript.done`“等一下，先别说了。” |
| +2790 毫秒 | `input.completed`，`outcome: 'no_response'`（它没有接话） |

服务器在开口后约 1.2 秒自己叫停，不用客户端判断。叫停时服务器已经发了 5.5 秒的声音，而按实时速度只放了约 3.6 秒，它给的“听到的文字”和按实时速度推算的一致。连接器把 `response.audio.stop` 和 `response.interrupted` 合成一个 `interrupted`（每句只发一次），这一句的 `agent_text` 定稿用“听到的文字”，叫停之后才到的声音块丢掉。

用户只附和一声（播报中送进“嗯，对。”）：**它不停**，那句话 `input.completed` 是 `no_response`，播报照常念完。这和接口约定里“真全双工的模型，用户开口不清，只有收到 interrupted 才清”一致。

本机打断（`interrupt()` 发 `response.cancel { run_id }`）：60 毫秒后 `response.audio.stop`（`reason: 'client'`）、62 毫秒后 `response.interrupted`。上层自己打断的那句，连接器不再发 `interrupted`。

### 用户说“停”

有事在做时送进“停。”：转写定稿 +402 毫秒，`input.completed`（response）+658 毫秒，它说“好，停了。”（+1.4 秒出声），**调用了 `stop_task`，+2.2 秒到**。连接器收到就发 `stop` 并马上用 `function_call_output`（“已经停下了。”）了结这次调用、不请求回应——它已经自己应过了，之后 3 秒没有再说话。语音前台的“停”兜底按转写走，0.4 秒就能动手，比等函数调用快 1.8 秒。

### speech 是不是一字不差、多久出声

是。三次：`response.created` 在发出后 50–60 毫秒，`response.audio.started` 约 110 毫秒，第一块声音约 210 毫秒。`output.transcript.done` 和原文一字不差，包括引号、文件名、阿拉伯数字和英文单位（“已经把“二零二六年预算.xlsx”发给张伟了，一共3页，大小是2.4MB。”）。注意：这个“转写”是服务器给的文字，不是对它声音的独立识别；声音里有没有念错，我们没法自动核对（只存了文件，没有播放）。

`instructions`（非 verbatim 的 say）：发出后约 70 毫秒 `response.created`、约 570 毫秒出声；它照意思说，去掉了【后台·说给用户】前缀，几乎是原话（“已经停下了，计算器停在刚打开的样子。”→“已经停下了，计算器就停在刚打开的样子。”）。

### 哪条通道确实不出声

| 通道 | 实测 |
|---|---|
| `session.thinking.append`（会话级，不带委托编号） | 不出声（4 秒内没有任何回应） |
| `session.thinking.append`（带委托编号，`status: in_progress`） | 不出声（3.5 秒） |
| `conversation.item.create`（user 消息）不跟 `response.create` | 不出声（4 秒） |
| `session.instructions.append` | 不出声（4 秒），但它占会话指令 16000 字的累计额度，满了报 `instructions_full`，不适合频繁用 |
| `session.commentary.append`（`in_progress`） | **会说**：“还在做：正在打开计算器。”→ 它马上说“计算器正在打开，稍等一下。” |

`note()` 用 `session.thinking.append`。有一个副作用：**会话在待机时，`thinking.append` 会把它唤醒**（`session.resumed`，`reason: 'client'`），之后按活跃计费；语音前台在做事时每一步都 note，所以做事期间基本不会待机。`setContext()` 用不跟 `response.create` 的 user 消息，同样不出声。

### 异步函数调用怎样了结才不重复应答

`computer_task` 到达后立刻回 `conversation.item.create { type: 'function_call_output', call_id, output }`，**不跟 `response.create`**：服务器回 `conversation.item.created`，之后 5 秒没有任何新的回应。它自己已经在调用的同时应过一声了（“好，这就去开计算器。正在开，算出来我告诉你。”）。如果再跟一个 `response.create { call_ids }`，它会把 output 当结果再说一遍。

这样了结之后，服务器那边的 120 秒执行时限也就不存在了；进展和结果都走 `say`（`response.create` 的 `speech` 或 `instructions`）。拒绝时才跟 `response.create { call_ids }`，让它把原因说出来（文档要求 call_ids 只能填已经收到 `conversation.item.created` 的，连接器等确认到了再发）。

### 同一句话的函数调用怎样对到 turn

文档里函数调用事件没有 turn。实测异步调用的 `task_id` 形如 `run-<uuid>.call_<hex>`，**前半截就是引出它的那次回应的 `run_id`**，而那个 `run_id` 在同一句话的 `input.completed` 里也有（`{ turn, outcome: 'response', run_id }`）。五次（三次 `computer_task`、一次 `stop_task`、一次 eager 下的 `computer_task`）都对得上。连接器按这个把 `delegate` 和 `tool_call` 的 `turnId` 填上；文档说 `task_id` 按不透明值处理，所以只当线索：对不上（格式变了、同步工具没有 `task_id`）就不填，让语音前台按文字相近去对。`response_id` 是另一个 run，对不上 turn。

eager 下一句话会被切成两个 turn，两个 `input.completed` 带同一个 `run_id`，这时 `turnId` 对到后一个。

### 待机和唤醒

- 只设 `idle_timeout_s`、不设 `wake_policy` 时，会话**一开始是活跃的**，没有动静约 `idle_timeout_s` 秒后发 `session.paused`（`reason: 'idle_timeout'`，`wake_policy: { type: 'speech' }`）。文档说首次交互前设了 `wake_policy` 会直接以待机启动——连接器不设它，免得刚接通就待机。
- 待机期间照常送音频（语音唤醒要听得见）。在待机中开口：`input.speech.started`（开口后 0.34 秒）和转写都照常，**首字不丢**；`session.resumed`（`reason: 'speech'`）和 `response.created`、`input.completed` 同时到（话说完 0.69 秒），出声 1.1 秒——和活跃时一样快。也就是说待机不影响应答速度。
- `response.create` 会唤醒（`reason: 'client'`），出声约 0.1 秒；`thinking.append` 也会唤醒（见上）。
- 一次 35 秒的连接里待机 19 秒，回执的 `standby_audio_duration_ms` 记了这 19 秒（按两成计费，¥0.05/分钟）。
- 档案 `session.standby.idleSeconds` 缺省 20（5–60，0 关闭）。待机和恢复对上层没有区别，不往上报。

### 说明文字怎样写能压住它抢答结果

| 接话积极度 | 说明文字 | 那句话 | 它说的 | 交出去了吗 |
|---|---|---|---|---|
| eager | 早先探测脚本里的一版 | 十二乘三十四 | “好，计算器这就开。十二乘三十四等于四百零八。” | 6.5 秒后才交 |
| normal | 同上 | 十二乘三十四 | “好，这就开计算器算一下。” | 3.1 秒 |
| normal | 语音前台的 `VOICE_INSTRUCTIONS` | 十二乘三十四（两次） | “好，这就去开计算器。正在开，算出来我告诉你。”“好，这就去办。” | 3.6、2.5 秒 |
| normal | 同上 | 一百加一百 | “好，这就去办。” | 2.4 秒 |
| eager | 同上 | 十二乘三十四 | **“十二乘三十四等于四百零八。计算器那边已经在弄了，好了跟你说。”** | **14 秒内没交** |
| eager | 同上，末尾加第 11 条（见下） | 十二乘三十四 | “好，这就去办。” | 2.5 秒 |

结论：抢答主要是 eager 引起的，normal 下四次都没抢答；所以档案固定用 normal（`session.quirks.scenario`）。eager 还会在句中停顿处把一句话切成两个 turn。如果语音前台想再保险一点，第 11 条这样写在 eager 下也压住了（只试了一次）：

> 11. 要电脑去算、去查、去打开的事，哪怕你自己知道答案（比如算术），也只交给后台、只应一声，绝对不要把答案说出来；答案只能从【后台·说给用户】的消息里来。

说明文字由语音前台写，连接器不改，这条只是建议。样本都很小。

### 回放回执：server 还是 client

缺省用 `playback: 'server'`（档案 `session.quirks.playback`），理由：

1. 上层（语音前台）只在被打断时才告诉连接器放到了哪儿，平时的播放进度连接器拿不到。用 client 回执，连接器也只能按收到的时长模拟播放进度去逐段回执——和服务器在 server 模式下自己按实时速度推算是一回事，多一套计时器、多出错的机会，没换来更准的信息。
2. 实测 server 模式下插话的判断照常（1.2 秒叫停），服务器给的“用户听到的文字”和按实时速度推算的一致；本地播放器只比服务器的时钟晚几十毫秒。
3. 不用担心回执回错。早先一次探测按“收到每块之后过它的时长”回执（实际上是并行地回，进度报快了），那次的应声被服务器以 `reason: 'server'` 收尾；server 模式下没有这类风险。

代价：本机打断时服务器以为用户多听到了一点点（领先的那几十毫秒），`playback.stopped` 在 server 模式下会被忽略（实测发了不报错，也没有任何回执）。client 回执也实现了、测过（`playback.chunk.completed` 逐段、`playback.completed`、`playback.stopped` 先补齐放完的块再报队首块放了多少；真实连接下 `output.transcript.done` 和 `response.ended` 跟着我们的 `playback.completed` 走），想要服务器确切知道用户听到哪儿时可以切过去，但档案的 `capabilities.truncate` 要同时改成 true（现在是 false：server 模式下不用报放到哪儿）。

### 委托通道还是函数调用

用函数调用（`attach_session` 带 `delegation: { type: 'none' }`），不用委托通道。两种都用真实连接比过：同一句“帮我打开计算器……”：函数调用 2.4–3.6 秒到（五次），委托 5.0、6.6 秒到（两次），委托明显更慢；应一声的速度两种一样（约 1.1 秒）。委托的 `objective` 是它整理过的一句（“在用户电脑上打开计算器，计算 12 乘以 34，并把结果告诉用户”），`owner_turn_id` 对得上用户的 turn。委托模式下 `in_progress` 的 commentary 会被说出来，`completed` 的 0.5 秒后说出结果（“算好了，12乘34等于408。”）。委托模式下停和结束仍然用函数。

### 异步函数调用之后，那句应声有时被服务器收尾

完整的那一遍里（第 5、8 次都是），`computer_task` 到达 1.1–1.2 秒后，它那句应声“好，这就去办。”收到了 `response.audio.stop` + `response.interrupted`（`reason: 'server'`），而这句的声音当时早已放完（听到的文字是完整的一句）。第 1 次没有这样（那次它在调用之后还接着说了一句）。连接器照样发 `interrupted`，上层清掉的只是已经放完的声音，没有影响。

## 回应要排队（2026-12-22 用真实连接测的，不在上面那八次里）

- 回了函数结果（`function_call_output` 加 `response.create { call_ids }`）之后，还停在调用上等结果的那次回应接着走完（约 0.7 秒 `response.ended`），服务器不为 `call_ids` 另开一次回应。
- **回了结果之后立刻发 `instructions`（不等 `response.ended`）不行：那一条石沉大海，之后再也没有动静。** 这和文档说的“`interrupt: false` 时排队等当前播报结束”不一致。等 `response.ended` 之后再发就好。

连接器据此排队（假服务器演了“叠上去会丢”）：自己发起的回应（`say` 的 `speech` / `instructions`）一律先看有没有回应正在进行（`response.created` 之后、`response.ended` / `response.interrupted` 之前，或者我们发了 `response.create` 还没等到 `response.created`，或者还有函数结果的续答没发出去）。有就排队，等它结束再一条一条发；最多等 15 秒（`queueMaxWaitMs`），之后照发。函数结果的续答（`call_ids`）本身不排队，那是文档规定的流程；同一批里接连回来的几个结果合并成一次 `call_ids`（还有要回应、没确认写入的结果就先不发，都确认了在下一轮事件循环一起发）。

## 屏幕画面怎么接

这次只在连接器里留了接口（`connect` 的 `video` 选项、`session.video`、`setVideo`、`appendVideo`，帧头用假服务器测了字节），语音前台还没接画面源。

接口参考里视频部分的要点：

- 只有 WebSocket 能发画面。要先发 `media.mode tagged-v1`（连接器一直发），再在 `media.configure` 里带 `video.stream.codecs`（按优先顺序，`vp9`、`vp8`、`h264`），服务器选第一个双方都支持的。`media.configured.data.video.stream.codec` 有值才算协商成功，否则不发视频、语音照常。
- 协商参数：`video.stream` 的 `fps`（1–30）、`bitrate_kbps`（16–4000）、`keyframe_interval_ms`（1000–60000）、`max_long_side`（128–1920）是**上传**视频的；外层的 `max_long_side`（缺省 512）、`jpeg_quality`（缺省 0.75）、`interval_ms`（200–5000，缺省 1000）是服务器**抽帧给模型看**的尺寸和间隔。都不能超过所选预设（standard / low）的上限，**以回执为准配编码器**。
- 开关：协商成功后发 `{ action: 'video.state', source: 'screen', enabled: true }`（摄像头是 `camera`，两路独立）；协商前发的开启指令不生效。关闭发 `enabled: false`。**计费看开关，不看有没有帧**：任一路开着就按视听活跃计费（¥0.40/分钟，语音是 ¥0.25），关掉最后一路才回到语音价。重连后两路都缺省关，要重新协商、重新打开，第一帧必须是关键帧（连接器打开之后会丢掉关键帧之前的帧）。
- 帧格式：每条二进制消息 = 10 字节头 + 编码数据。头：1 字节类型（`0x06` 屏幕、`0x05` 摄像头）、8 字节无符号小端的采集时刻（**单位是 16 kHz 的麦克风采样数**，和上行音频同一条时间轴，1 秒 = 16000；`appendVideo` 的 `captureMs` 乘 16）、1 字节标志（第 0 位关键帧、第 1 位后面还有分片、第 2 位接续上一分片）。VP8/VP9 发编码帧；H.264 用 Annex B，关键帧带 SPS/PPS，不要 B 帧；不要 Base64、不要 MP4/WebM 封装。分片时同一帧用同一个采集时刻，中间可以穿插音频。
- 屏幕的声音：`video.state` 对 `screen` 可以带 `audio: true`，然后用 `0x07` 帧上传（1 字节类型 + 8 字节采样计数 + 16 kHz PCM16 或 Opus 包表）。
- `video.stream_focus { source: 'camera'|'screen'|'auto' }` 选主要看哪一路。
- 待机：`wake_policy: speech_and_vision` 时待机中继续低频看画面，命中视觉规则也能唤醒（要持续上传画面）；`speech` 时待机期间可以暂停上传视频。
- 弱网时先降帧率和码率，还积压就暂停视频，优先保证语音。
- 发静态图片也行：`conversation.item.create` 的 user 消息，`content` 用 `input_text` / `input_image` 片段的数组，图片是 JPEG、PNG 或 GIF 的 base64 data URL，最多 4 张、每张解码后不超过 8 MiB；不跟 `response.create` 就不出声（模型页写着“图片不支持”，而接口参考写着消息里可以带图片，两处不一致，没实测）。

2026-12-22 用真实连接测到的：

1. 视频流可用。`media.configure` 带 `video: { stream: { codecs: ['h264'], fps: 5, bitrate_kbps: 2500, keyframe_interval_ms: 2000, max_long_side: 1920 }, max_long_side: 960, jpeg_quality: 0.85, interval_ms: 1000 }`，回执的 `data.video` 是 `{ interval_ms, jpeg_quality, max_long_side, stream: { codec: 'h264', fps: 5, bitrate_kbps: 1200, keyframe_interval_ms: 2000, max_long_side: 960 } }`——上传的长边和码率被压到 standard 预设的上限（960、1200）。之后发 `video.state`（screen，true；**没有应答事件**），再发二进制帧：`0x06`、8 字节小端采集时刻（16 kHz 采样数）、1 字节标志，后面是一整帧 Annex B 的 H.264（带 AUD，关键帧带 SPS/PPS，没有 B 帧）。一帧 7 万字节整发没有问题。
2. 它确实看得见：给一张编造的报销单画面（长边 960），用语音问窗口标题、合计金额、备注小字里的审批人，三样都答对；话说完约 1.6 秒开始回答。开着视频时 `session.closed` 的用量全部记在 `video_duration_ms` 上。

接口约定里定的隐私规则（只在对话开着并且胶囊上显示“在看屏幕”时发；外壳自己的窗口不进画面；系统处于安全输入状态时不发新帧；设置里列出的应用在最前面时不发；画面不落盘）由语音前台和画面源负责，连接器只负责打包和开关。

## 完成标准那一遍（经 createVoiceSession，2026-12-22）

送进“帮我打开计算器，算一下十二乘以三十四等于多少。”→ `user_text` / `user_turn` / `delegate` → `resolve` → `say` 一句结果（verbatim）→ 它的声音和文字 → 关闭并拿到用量。`createVoiceSession` 从调用到返回 502 毫秒（握手加三条配置回执）。编号都换成了占位符：

```
时间（话说完为 0） 方向 事件
  -6204ms ▷ attach_session {session_id: null, delegation: {type: none}}
  -6114ms ◀ session_attached {actual_model_id: moss-live-1.1-2026-12-03, delegation: none, memory_scope: session, session_id: <s>}
  -6113ms ▷ session.update {instructions: <语音前台的说明原样>, tools: [computer_task, stop_task, end_conversation], scenario: {preset: normal}, idle_timeout_s: 20}
  -6052ms ◀ session.updated {error: "", tools: [computer_task, end_conversation, stop_task]}
  -6052ms ▷ media.mode {binary_protocol: tagged-v1}
  -6052ms ▷ media.configure {input_audio: pcm16 16000, output_audio: pcm16 24000, playback: server}
  -5991ms ◀ media.configured {error: "", output_audio: pcm16 24000, playback: server, …}
  -5991ms ▷ mic_state {enabled: true}
  -5039ms ◀ input.speech.started                                    → user_speech start
   +303ms ◀ input.speech.stopped                                    → user_speech stop
   +396ms ◀ input.transcript.done {text: 帮我打开计算器，算一下十二乘以三十四等于多少。, turn: 1}   → user_text final
   +724ms ◀ response.created {kind: speech, run_id: <run1>, turn_id: 1}
   +724ms ◀ input.completed {outcome: response, run_id: <run1>, turn: 1}     → user_turn {turnId: 1, addressed: true}
  +1082ms ◀ response.audio.started {run_id: <run1>}                 → agent_speech start（随后 agent_audio）
  +2468ms ◀ response.function_call_arguments.done {name: computer_task, arguments: {"mode":"act","request":"帮我打开计算器，算一下十二乘以三十四等于多少。"},
                execution_mode: async_effect, call_id: <c>, task_id: <run1>.call_…, revision: 1}
                                                                    → delegate {id: <c>, mode: act, turnId: 1}
  +2469ms ▷ conversation.item.create {function_call_output, call_id: <c>, output: 收到，已经交出去了。…}   ← resolve(accepted)，不跟 response.create
  +2529ms ◀ conversation.item.created {call_id: <c>}
  +3606ms ◀ response.audio.stop {reason: server, run_id: <run1>}
  +3606ms ◀ response.interrupted {reason: server, run_id: <run1>, text: 好，这就去办。}   → interrupted、agent_speech stop、agent_text final
  +4967ms ▷ response.create {event_id: <say>, response: {speech: 计算器显示 408。, interrupt: false}}   ← say(verbatim)
  +5026ms ◀ response.created {client_event_id: <say>, run_id: <run2>, turn_id: 2}
  +5078ms ◀ response.audio.started {run_id: <run2>}                 → agent_speech start（111 毫秒）
  +5176ms   第一块声音                                               → agent_audio
  +5364ms ◀ response.audio.done {run_id: <run2>}                    → agent_speech stop
  +7171ms ◀ output.transcript.done {run_id: <run2>, text: 计算器显示 408。}   → agent_text final（一字不差）
  +7173ms ◀ response.ended {run_id: <run2>, status: completed}
  +7971ms ▷ session.close
  +8043ms ◀ session.closed {usage: {total_duration_ms: 14150, audio_duration_ms: 14150, video_duration_ms: 0, standby_*: 0, web_search_count: 0}}
                                                                    → usage {final: true, seconds: 14.15, …}，然后 close {code: 1000}
（response.audio.context 共 34 条，每条后面一个 100 毫秒的二进制块）
```

不想让它回应这一句（2026-12-23，同一个会话里连着三句）：`response.created` 一到就发 `response.cancel {run_id}`，60 毫秒后 `response.ended {status: aborted}`，
一点声音都没有，也不再调函数；紧接着的 `response.create {speech}` 照常念，下一句闲聊照常回答。它自己要回应的 `response.created` 没有 `client_event_id`，
连接器据此发 `agent_reply { turnId, itemId }`。

叫停之后它的历史里只剩用户那一句，没有回答（2026-12-23，同样六句话：两句要做的事、一句闲聊、一句提问、道谢、道别；前两种各跑一遍，第三种两遍，再换四句话跑一遍）：

| 叫停之后 | 前面的事又交一遍 | 接着的闲聊 |
|---|---|---|
| 什么都不写 | 是，两句各一遍 | 没有回答 |
| `session.thinking.append`“……已经在办了：不用再交，也不用提” | 没有 | 只回了“好。” |
| `conversation.item.create` 一条 `role: 'assistant'` 的“好。” | 没有 | 0.3 到 0.8 秒开口，正常接话 |

所以有 `answered({ text })`：写一条助手消息，不跟 `response.create`，不出声。

`response.ended { status: 'aborted' }` 也可能不是我们叫停的：“没别的事了，再见。”五次里有三次，`response.created` 之后 0.1 到 0.2 秒服务器自己撤了，之后再没有动静，
也没有调 `end_conversation`。连接器这时再发一次 `agent_reply`，带 `withdrawn: true`，由语音前台替它道别、结束。

这一遍的 `delegate` 在话说完 2.5 秒到，而 `user_turn`（带 addressed）在 0.72 秒就到了——这就是档案 `dispatch: 'transcript'`（抢跑）的依据。

## 坑

- `input.completed` 会单独来一条没有 `turn` 的 `{ outcome: 'no_response' }`（没有有效转写的那段声音），要忽略，不发 `user_turn`。
- `input.transcript.revised` 会改已经定稿的用户文字。接口约定说 `user_text` 定稿后不再变，连接器只在还没发 `user_turn` 时用上修订后的文字，之后的修订丢掉。
- 一个回应可以同时回应几句用户的话（eager 下切开的两句，`input.completed` 带同一个 `run_id`）。
- 文档里 `session.thinking.append` 等的 `delegation_id` 写“未启用 client 时仅支持会话级上下文”，实测不带它在 none 模式下照常收下。
- `mic_state` 没有回执；`video.state` 也没有回执（实测）。
- 握手 402 说明余额不足，不是密钥错；每次建连预占 ¥0.75，余额只剩几毛时就连不上了（实测撞上过一次）。
- 回了函数结果之后立刻叠一条 `response.create`（`instructions`）会石沉大海（实测），和文档的排队说法不一致；连接器自己发起的回应一律排队。
- `session.closed` 之后服务器自己断开；60 分钟上限到了服务器主动结束（连接器报 `error`，`reason: 'limit'`；这条只对照了文档，没有实测）。

## 只当耳朵用时另外量到的（2026-12-25，档案 moss-ear）

- `session.persona.aliases` 不只是“助手别名”：定稿的同一刻，它拿这些名字按读音改同音字，紧跟着 `input.transcript.done` 来一条 `input.transcript.revised`（“打开无边际”→“打开无边记”）。要读音声调全同；一次给 135 个几乎不管用。名字写在 `instructions`、`persona.prompt`、`scenario`、对话里都没有用。
- 没定稿的 `input.transcript.updated` 比说话晚 1.3 到 2.2 秒；要听到半秒以上的安静才定稿。声音可以比真实时间快十几倍地送，补一段安静能让它提早定稿；这之后的 `updated` 会从这句话的开头重新报起。
- `pong` 可能比 `input.speech.started` 早到约 20 毫秒；一口气补过去的两段，第二段的 `started` 会早于第一段的 `done`。
- `response.created` 一到就发 `response.cancel`，约 60 毫秒收完，声音一个字节都不下来。

## 没有用真实连接验证过的

`response.function_call.cancel_requested`（被模型取消、被新版本替代或超时）、`session.closing` 和 60 分钟上限的收尾、`change_voice`、`wake_policy`、`reply_language`、`say` 排队等当前回应结束这一做法在真实对话里的效果（为了避开“叠上去会丢”加的，假服务器测过）。函数调用和 `turn` 的对应关系靠 `task_id` 的格式，文档没有承诺。
