# host/voice：听和说

两种用法，都接在语音前台（`front.mjs`）上，换一家只换档案：

- **听写**：打开就听，不出声。什么时候算一句、说完没有、喊“停”，永远听本机的；交给会话的字可以用云端的。
- **实时对话**：点一下才开始，能听能说。它只管听清楚、把事情交出去、把结果说出来；看屏幕和动手是基础模型的事。

一家的接口由会话连接器包成 `VoiceSession`（`host/core/contract.mjs` 的“语音前台”一节），前台不知道背后是哪一家。这里写：文件怎么分，加一家要做什么，量出来的数。别的在这几处：

- 规则：[docs/dev/screen.md](../../docs/dev/screen.md) 第 4 节，和[约定第 8 节](../../docs/dev/product-contract.md)。
- 一句话怎么一段一段地交、两份听写怎么拼、停嘴和停手怎么分：`front/clause-dispatch.mjs`、`hearing/ear.mjs`、`host/core/stop-phrases.mjs` 的文件头。
- 每个文件自己的做法、改的时候要当心什么：它的文件头。

## 文件

| 文件 | 是什么 |
|---|---|
| `index.mjs` | 入口：列档案、载档案、建会话；用户自己接的（`listUserVoiceProfiles`）；“测试”“测试连接”（`checkEar`、`checkLive`） |
| `profiles/*.json` | 自带的档案，一个型号一份 |
| `connectors/<协议族>.mjs` | 一种协议一个，按档案的 `connector` 载。听写有 `cloud-ear`（云端的都是它）和 `on-device`；对话有 `openai-realtime`、`delegating-live`、`gemini-live`、`doubao-realtime`、`moss-live` |
| `connectors/base.mjs`、`connectors/socket.mjs`、`connectors/fill.mjs`、`connectors/wav.mjs` | 共用的：事件、计时、交给模型的三个函数、出的错归成代号；WebSocket 客户端；档案里的空格子怎么填；WAV |
| `connectors/cloud-ear/` | 云端听写：`session.mjs` 把三只耳朵拼成一句，`upload.mjs` 整段转写，`commit.mjs` 是实时的一族（另一族是 `connectors/moss-ear/live.mjs`），`profile.mjs` 查档案写得对不对 |
| `connectors/cloud-ear/profile.mjs`、`connectors/user-live.mjs` | 用户自己接的听写、对话（`models.json` 里的一条），补全成和自带的一样的档案 |
| `front.mjs`、`front/` | 语音前台，和从里面拆出来的规则 |
| `hearing/`、`overhear.mjs` | 听到的字怎么写对：两份听写拼成一份（`ear.mjs`），照着屏幕写名字（`names.mjs`；名字由 `overhear.mjs` 从会话看到的屏幕上收），繁体换简体（`simplified.mjs`） |
| `ear-check.mjs`、`talk-check.mjs`、`check.mjs`、`sample.mjs` | “测试”“测试连接”：现合成一句话送过去，看听不听得出、会不会把事交出来 |
| `audio-port.mjs`、`screen-feed.mjs` | 和音频进程、屏幕画面源之间 |
| `tools/cli.mjs` | 命令行：`list`、`probe` |
| `testing/`、`connectors/testing/`、`front/testing.mjs` | 测试用的：假会话、假音频端口、假画面源、各家的假服务器 |

对话的五族协议：

| 连接器 | 特点 | 谁在用 |
|---|---|---|
| `delegating-live` | 边听边说，自带“交给自己的后端”和把结果说回去的通道，没有函数调用 | 千问 Live、GPT-Live |
| `openai-realtime` | 靠有没有声音切换谁在说，把事情交出来用函数调用 | GPT Realtime、Grok Voice、千问 Realtime、阶跃 StepAudio |
| `gemini-live` | 自己的协议。函数调用不挡着说话，说回去时可以指定打断、等空了再说、不出声 | Gemini Live |
| `doubao-realtime` | 像 OpenAI，有出入；声音要按真实时间的快慢送 | 豆包实时对话 |
| `moss-live` | 边听边说，函数调用和交出去的通道都有；能一字不差地念给它的话；能看屏幕 | MOSS Live |

**这句话是不是叫它做事**，先问一个只看文字的小判定（`host/models/judge.mjs`，最多等 1.2 秒），只在会说话、档案的 `dispatch` 是 `transcript` 时用（现在只有 MOSS Live）。两处：边听边做时，本机认不出来的第一段先问它；关掉边听边做时，整句定稿以后问它，是就不等模型自己交。用哪个档案由 `voiceJudgeProfile` 定。不要用走反代的，判一句要 1 秒多。密钥没有，启动时报一声，这次不用它。

主机起来时打印一行 `[host] 对话：<档案>（看屏幕 …）`，用的是谁看这里。

## 档案

字段见 contract 的 `VoiceProfile`。写坏的一份只跳过这一份，`node host/voice/tools/cli.mjs list` 把原因列在最后。

- 下划线开头的是依据，加载时剥掉。`_evidence` 写文档地址和看的日子、价钱、上限、已知的坑，哪些是推断。
- `tier` 是没用真密钥跑过的 `untested`、跑通过的 `runs`。`verified` 是我们用真密钥在整块屏上跑通的日子，没有就是 null，界面不标，实测情况写在 README 的“支持的服务商”。
- `place` 是在选单里先摆出来、排第几，不写的收在“更多”里。先摆哪几家由约定定（`docs/dev/product-contract.md` 第 8 节）。
- 密钥写成空格子 `$key`，别的空格子见 `connectors/fill.mjs`。`endpoint` 不带斜杠开头的接在这一家的地址后面，`/` 开头的接在主机后面。

## 加一家

两种都先做这两样：

1. **目录** `host/models/vendors.json`：已经有这一家的，`kinds` 加上 `ear` 或者 `live`；没有的加一条，`verified` 写 null。同一家、密钥不通用的才分成两条。声音或文字会留在那边、又关不掉的，`blurb` 里写一句，界面原样显示它。`host/models/test/catalog.test.mjs` 的 `KINDS` 跟着改。
2. **档案** `profiles/<编号>.json`：找最像的一份抄。`provider` 写目录里的编号，`label` 是给人看的名字，`tier` 写 `untested`，`verified` 写 null，不写 `place`。

代码里不按厂商写分支，也不出现哪一家的名字：差别都写在档案里。

### 加一家听写

1. 照 `groq-ear.json`（只有整段的，最短）或者 `openai-ear.json`（实时、整段都有）抄。`session` 里的格子怎么写，见 `connectors/cloud-ear.mjs`、`connectors/cloud-ear/upload.mjs` 的文件头。
   - `session.name` 和目录里的 `name` 一字不差，字幕用它称呼这一家。
   - 文档写明收热词的才写 `terms`，写了就会把屏幕上的名字发给它。没有的不写，也不塞进 `prompt`：有的模型会原样念出来，等于凭空多一条口令。
   - 能叫它不留存的就叫它不留存。连上就先冻结一笔钱的，写 `session.live.holdsMoney: true`，测试时不走那条。
   - 通用的认不出来的错误代号，写在 `session.errors`。
   - `_evidence.perHour` 写一小时多少钱，考它的时候照这个估价。
2. 整段的，在 `ears.test.mjs` 的 `REQUESTS` 里加一行：发去哪儿、带什么头、有哪几格。照文档写，不要照跑出来的抄。
3. 实时的说法和现有的两种都对不上：是“说一声就定稿”的，在 `connectors/cloud-ear/commit.mjs` 的 `DIALECTS` 加一种；不是的，照 `connectors/moss-ear/live.mjs` 另写一族，登记在 `connectors/cloud-ear.mjs` 的 `OPEN`。两种都要把名字写进 `connectors/cloud-ear/profile.mjs` 的 `LIVE`。
4. 跑（[先隔开设置](#测试)）`node --test host/voice/ears.test.mjs 'host/voice/connectors/cloud-ear/*.test.mjs' host/models/test/catalog.test.mjs`。

### 加一家实时对话

1. 先试能不能只加档案。事件名和 OpenAI Realtime 像的，`connector` 写 `openai-realtime`，照 `stepaudio-3-realtime.json` 抄。
   - `session.dialect` 是同一族里的哪种说法，不写就看 `vendor`；有哪几种，见各连接器的文件头。只差几处的写在 `session.quirks`，能写什么见 `connectors/openai-realtime.mjs` 的 `VENDORS`。
   - 地址、请求头、查询串不一样的，写 `session.endpoint`、`headers`、`query`。通用的认不出来的错误代号，写在 `session.errors`，和听写一样。
   - `capabilities` 照实写，拿不准的写不会：说错了会，就会拿它去做它做不到的事。
   - `dispatch` 不写。用真密钥量过它交得慢、转写又准，才写 `transcript`。
2. 协议全新的才写连接器（见下一节），名字写进 `index.mjs` 的 `VOICE_CONNECTORS`，假服务器登记在 `connectors/testing/live-vendors.mjs`。
3. 头几条发出去的是什么，一字一字记在 `connectors/testing/live-bytes.json`。用 `HAMMOCK_LIVE_BYTES=write node --test host/voice/connectors/live-bytes.test.mjs` 重写一遍：新的一段和文档逐条对，别家的一个字都不该动。`connectors/live-profiles.test.mjs` 里的份数加一。
4. 跑（[先隔开设置](#测试)）`node --test 'host/voice/connectors/**/*.test.mjs' host/voice/talk-screen.test.mjs host/voice/talk-check.test.mjs host/models/test/catalog.test.mjs`。

写不进文字消息的做不了：结果没法告诉它。百炼的 `qwen3.8-omni-flash-realtime` 就是这样，`conversation.item.create` 只收函数结果，所以没有做档案。

### 有了密钥以后

- 设置的“语音”页点“测试”，两种都能测：送一句现合成的“打开日历”，不碰麦克风，不出声，交出来的事不做。
- 对话：`node host/voice/tools/cli.mjs probe <编号> --say "你好"`，或者 `--wav 问题.wav --out 回答.wav`。报错的第一行说清是密钥、网络、型号还是协议；加 `--raw` 看原始消息。
- 听写：`node bench/ear/run.mjs --ear <编号>`，要花钱，跑之前会先估价。
- 真连上、说得通了，`tier` 才改成 `runs`；在整块屏上跑通了，`verified` 才写上那天。确认过的写进 `_evidence`。

## 写一个连接器

要导出什么、收什么参数，见 `connectors/base.mjs` 的文件头。在别处看不出来的几条：

- **函数名不要写死。** MOSS 把 `delegate` 当保留字，整份配置都不收。用 `frontTools(rename)` 声明，收到调用时用 `fromWire(name)` 换回来。
- **前缀不要加两层。** 前台给 `say`、`note` 的文字已经带着“【后台·说给用户】”“【后台·仅供了解】”。只能照念的厂商，念之前把它去掉。
- **`await openSocket()` 之后马上挂监听器。** 握手后先到的消息会存着，第一个监听器挂上以后，下一轮事件循环补发：那时没人听的那一类就丢了。
- **`connect()` 还没返回就会出事件的，先留着**，用 `EarlyEmitter`：那时候还没人听。
- **`error` 带上 `reason`**：`limit` 是到了单次会话的上限，前台看到它就悄悄换一条连接。

## 量出来的数

都是合成的普通话存成 WAV 当麦克风，按真实时间过真的音频进程，没有开麦克风，没有用真人量过。毫秒。

**验证到了哪一步。** 用真密钥跑通过的只有 MOSS 一家，听写和对话都是。对话在真连接上还试过：没听全的半句不算数，掐掉它抢先说的应声，掐掉以后不再补交，说“再见”一定结束。还没验过的：别的厂商（连接器只对照文档和假服务器）；真人说话、嘈杂的地方；外放时的回声消除，和放到了哪一毫秒；把真实的屏幕发过去（只发过编造的画面）；采样率不一致时重开麦克风；到会话上限之前换一条连接的时机。

### 只听不说

2026-12-23，档案 `on-device`，20 句“打开系统设置”“把窗口关掉”这样的短句，真的本机听写和前台，外壳是假的：

| | 中位 | 九成 | 最长 |
|---|---|---|---|
| 开口 → 屏幕上有第一个字 | 772 | 790 | 791 |
| 说完 → 交出这一段（`final: false`） | 198 | 204 | 206 |
| 说完 → 交出整句（`final: true`） | 800 | 805 | 807 |

16 句一字不差，4 句写了同音或读音相近的字（“勾选第三行”写成“高选第三行”，“调大”写成“吊打”）。系统的听写约每 0.96 秒才出一批字，所以字幕是一跳一跳地跟。它一次只认一种话：中文里夹的英文，常见的词认得出（PDF、Slack），名字常写错（Safari 写成 Sifari，GitHub 写成 Githive），整句英文认不出来。

### MOSS 听写

档案 `moss-ear`，缺省用它。设置里 `voiceProfile` 写 `on-device`（或者环境变量 `HAMMOCK_VOICE_PROFILE=on-device`）只用本机。没有密钥、余额不足、连不上的时候，也是交本机的字，字幕说一声。

声音什么时候送过去，云端的几家都一样：本机真听出了字才送，从这句话的开头补起，送到说完为止；关门、敲键盘、咳嗽都不送。代价是本机一个字也没听出来的那句就丢了：机器音垫着底噪的 4 句里有 1 句，自然的声音 48 条里没有。

2026-12-25 量的，跑法在 `bench/ear/`。自然的两种声音（Tingting、Meijia，两种语速，三分之一的句子垫了底噪），32 句加 16 条一两个字的口令：

| | 只用本机 | MOSS（缺省这样用） | 只走整段转写 |
|---|---|---|---|
| 字对 | 92.5% | 98.8% | 99.3% |
| 屏幕上的名字一字不差 | 86% | 94% | 100% |
| 整句一字不差 | 53% | 88% | 91% |
| 一两个字的口令，整条对 | 16/16 | 16/16 | 16/16 |
| 开口 → 第一段字交给会话（中位 / 九成 / 最慢） | 1096 / 2919 / 3471 | 1462 / 3765 / 6168 | 4830 / 9786 / 14541 |
| 说完 → 整句的字都交了 | 214 / 221 / 286 | 540 / 732 / 3388 | 2726 / 3082 / 3388 |
| 一两个字的，说完 → 整句的字都交了 | 207 / 226 / 227 | 665 / 2535 / 2888 | 2466 / 2537 / 2643 |

一两个字的里，有两条“退出”实时的写成了“贵出”，都是整段转写救回来的，所以九成那么慢。老式的机器音（Reed、Flo，14 句）三家都听不好：字对本机 40%、MOSS 75%。钱：实时的有人说话 ¥0.25 一分钟，估计一条口令 2 到 4 分；一小时最多连 20 分钟（¥5），超了改走整段转写（¥2 一小时）。

### 边听边做

对话模型的转写比人说话晚一两秒，所以同时开本机听写，先听到的先交（`hearing/ear.mjs`）。同一段十几秒的话，每一段第一次交给会话的时刻：

| 说到哪儿 | 只有转写 | 加上本机听写 |
|---|---|---|
| 把状态筛选切到待审批， | 4926 | 2861 |
| 勾选赵桂英和郭明， | 7747 | 4708 |
| 点批量通过， | 8265 | 6132 |
| 再把冯阳的金额改成一百二十八点五， | 11487（定稿） | 9601 |
| 最后点导出。 | 11487（定稿） | 11040 |

MOSS-Live 的实测在 `connectors/moss-live.README.md`。

## 测试

```sh
( W="$(mktemp -d)"; export HAMMOCK_CONFIG_DIR="$W/config" HAMMOCK_SECRETS_FILE="$W/none" HAMMOCK_TRACE_DIR="$W/traces"
  unset MOSS_API_KEY; node --test 'host/voice/**/*.test.mjs' )
```

光写 `node --test` 会读你真的设置，还往你自己的轨迹里写假记录，所以要这样隔开。全部对着本机的假服务器跑，用系统分配的临时端口，不连网，不读用户的配置。编好了 `audio/` 的，`audio-port.test.mjs` 里有四条会起真的音频进程，声音从文件进，不开麦克风；没编的跳过。

- 听写怎么拼成一句：`connectors/moss-ear.test.mjs` 一条规矩一个，`connectors/cloud-ear/session.test.mjs` 用随机的剧本，`connectors/cloud-ear/parity.test.mjs` 看 MOSS 的行为和存下来的一模一样（有意改了才重存，怎么存写在文件头）。
- 发出去的字节：`ears.test.mjs`、`connectors/moss-ear/bytes.test.mjs`、`connectors/live-bytes.test.mjs`。
- 从一句话走到手做了什么：`listen-screen.test.mjs`、`talk-screen.test.mjs`。真的主机进程：`front-server.test.mjs`；从设置里接一家开始的：`settings-chain.test.mjs`。
