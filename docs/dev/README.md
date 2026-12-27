# 开发

给在这个仓库里写代码的人和代理看。先看[架构](../ARCHITECTURE.md)第 2 到 5 节，知道几个程序各管什么、谁能用谁，再回到这里。

| 想做什么 | 看哪里 |
|---|---|
| 从头编一份、跑测试 | 下面“编”“测” |
| 打包、签名、发版 | [packaging/README.md](../../packaging/README.md) |
| 在真的屏幕上试 | 下面“在真实桌面上测”。**动手之前先读完** |
| 改看屏幕、动手、听的规则 | [screen.md](screen.md)；动作怎么写在 [acts.md](acts.md) |
| 改设置、引导、启动器和主机之间的话 | [product-contract.md](product-contract.md) |
| 改界面 | [UX.md](../UX.md)；文案照 [writing.md](writing.md) |
| 看量过什么 | [measurements.md](measurements.md) |

## 要什么

- Apple 芯片的 Mac，macOS 26 以上，Xcode 26 以上。
- Node 24.5 以上。要打包的，用官网或 nvm 装的；Homebrew 的带不进应用。
- 跑驱动的测试要 `python3`。跑假桌面要 chrome-headless-shell：`npx playwright install chromium --only-shell`。没有它，那一组测试自己跳过。

别的都不用装：主机没有依赖，Swift 那几个包也没有。

## 仓库里有什么

| 目录 | 是什么 | 说明 |
|---|---|---|
| `app/` | 启动器：菜单栏图标，引导，设置，看着主机 | [app/README.md](../../app/README.md) |
| `host/` | 主机：听、看、问模型、动手、确认 | [host/README.md](../../host/README.md) |
| `shell/` | 外壳：胶囊、字幕、确认卡、屏幕上的画 | [shell/README.md](../../shell/README.md) |
| `audio/` | 音频进程：收音、本机听写、放声音 | [audio/README.md](../../audio/README.md) |
| `driver/` | 驱动：看整块屏、读控件、动键鼠 | [driver/README.md](../../driver/README.md) |
| `bench/` | 测量台：假桌面和题目、准头、听写 | [bench/README.md](../../bench/README.md) |
| `packaging/` | 名字和版本、权限声明、锁定的 Node | [packaging/README.md](../../packaging/README.md) |
| `scripts/` | 编、测、打包、发版、卸载。每个怎么用写在文件开头 | |
| `docs/` | 文档。`docs/ux/` 是设计稿，`docs/reports/` 是调研 | |

## 编

```bash
scripts/build-all.sh               # 启动器、驱动、外壳、音频进程，编在各自的包里
scripts/build-app.sh --trial       # 装成 dist/Hammock.app，自己用的那种
```

只重编一样：

```bash
scripts/build-driver.sh                                  # 驱动，放在 driver/bin/
scripts/build-audio.sh                                   # 音频进程
swift build -c release --package-path shell              # 外壳
```

- 签名会用到 `~/.hammock-keys/` 里自己建的证书。不想碰它和钥匙串，前面加 `HAMMOCK_SIGN_TIER=adhoc`。
- 主机不用编，改了重起就行。
- `scripts/build-all.sh --out 目录` 把四样编到别处，仓库里现成的一样不动。

## 测

```bash
scripts/test.sh                # 全跑一遍，头一次连编译八分钟左右
scripts/test.sh host tools     # 只跑这几组
scripts/test.sh --list         # 有哪几组
```

它们不联网、不花钱、不碰麦克风，也不在你的桌面上点东西。脚本自己把你的设置、密钥、轨迹隔开。

**只跑几份 Node 测试，自己先隔开。** 光写 `node --test …`，它会读你真的设置，还把假的记录写进你自己的轨迹里：

```bash
( W="$(mktemp -d)"; export HAMMOCK_CONFIG_DIR="$W/config" HAMMOCK_SECRETS_FILE="$W/none" HAMMOCK_TRACE_DIR="$W/traces"
  unset MOSS_API_KEY; node --test host/screen/match.test.mjs )
```

别的 README 里写的 `node --test …`，都放在这个括号里跑。

- **改了做得成不成的**（循环、提示词、找落点），再到假桌面上跑题：[bench/screen/README.md](../../bench/screen/README.md)。要密钥，花钱。
- **考题不看、不跑、不拿来调。** 留作验收的是哪几份，写在 [bench/README.md](../../bench/README.md#只用来考的不许拿来调)。搜 `bench/` 之前先把它们排除掉。
- **CI** 每一组都跑，只有外壳跑不沾窗口的那一半（`shell-core`）；编那四样时有一条告警就算没过。见 `.github/workflows/ci.yml`。自己先看一眼：`HAMMOCK_WARNINGS_AS_ERRORS=1 scripts/build-all.sh --out 目录`。

## 写代码的规矩

- 主机零依赖：只用 Node 自带的模块，测试用 `node --test`。Swift 用 Swift Testing。
- 模块之间交换的数据只有一处定义：[`host/core/contract.mjs`](../../host/core/contract.mjs)；驱动的方法在 [screen.md](screen.md) 第 2 节；设置和启动器的在 [product-contract.md](product-contract.md)。觉得不够用，先提出来，不要自己加字段。
- 架构文档第 4 节的六条不变量，不能为了省事绕过。
- `host/` 里谁能用谁，由 `host/structure.test.mjs` 守着。
- 注释和提交说明用中文，标识符用英文。注释只写代码自己说不出来的。
- 新代码要有测试。能离线测的，不要靠网络和真实桌面。
- 测试里起了进程的，收尾只登记一步：先停、等它退出，再删目录。`t.after` 是先登记的先跑，前一步抛了错后面的就不跑了，整组测试会停在那儿。要等的是一件事（退了、写出来了），就等那件事，不要等几毫秒。现写出来的程序头一次跑，系统要先查一遍，平常半秒，忙的时候几秒，别给它定死时间。
- 从别的开源项目拷一段过来，留着对方的许可声明，在文件开头写明出处和改了什么，[第三方声明](../../THIRD_PARTY_NOTICES.md)也加上。
- 几个人在同一份工作区里一起改时：只改说好归你的文件；不要 `git commit`、`stash`、`checkout`、`reset`、`clean`，不要切分支。只读的 `status`、`diff`、`log` 随便用。

### 向模型发请求

- 用 `host/models/connectors/http.mjs` 的 `httpFetch`，用法和 `fetch` 一样。**不要用 Node 自带的 `fetch`**：它走 HTTP/2，请求刚发出去就掐掉时，Node 26 的主线程会卡死在发送循环里，定时器全停，内存一直涨（实测，六个进程卡死五个）。现象是整个进程没反应、连超时都不触发；`sample <pid> 1` 能看到主线程停在 `Http2Session::SendPendingData`。
- 环境里有 `NODE_USE_SYSTEM_CA` 时，进程第一次建加密连接要读系统钥匙串，占住主线程 0.1 到 1.7 秒。测时间的脚本先发一次不计入的请求。
- 调用要节制：探测和录制用最小的请求。

### 密钥

- 都在仓库之外的 `~/.config/hammock/` 里：设置窗口里填的在 `credentials.json`，手写的在 `secrets.env`。先用谁、每一家的变量叫什么，见 [product-contract.md](product-contract.md) 第 3 节和 `host/models/vendors.json` 的 `env`。
- 要在终端里用：`set -a; . ~/.config/hammock/secrets.env; set +a`。
- **绝不**把密钥写进仓库里的任何文件、测试样本、日志或报告。录接口的回应做样本时，先确认里面没有密钥和请求头。测试里的假密钥，要一眼看得出是假的。
- 这个仓库是公开的。提交之前跑 `node scripts/check-repo.mjs`：密钥、邮箱、家目录、断了的链接、旧名字，都查。

## 在真实桌面上测

这台机器是用户正在用的电脑。能在假桌面上做的，都在假桌面上做。

- 凡是会在桌面上开窗口、动鼠标键盘的命令，都用 `scripts/desktop-lock.sh <命令>` 包一层：同一时间只有一个在动，免得互相干扰。屏幕要解着锁。
- 只动自己开的窗口（准头面板、测试现造的应用），以及“计算器”和“文本编辑”里新建的空白文档。
- **不要**碰浏览器、邮件、聊天软件、访达里的真实文件、系统设置，也不要发送、删除或支付任何东西。
- **不要**动用户的真鼠标，不要抢前台焦点。真要动真的鼠标键盘、看整块屏，先和用户约好时间。
- 跑完把自己启动的应用关掉。只结束自己启动的进程。
- 用户自己的主机在 3947 端口，**不要碰它**。各用各的端口：测量台 3952，主机 3951，驱动 3953，外壳 3954。
- 正在被测量的那份驱动不能换：同时在改的编到旁边的目录（`HAMMOCK_DRIVER_DIR`），量完了再换过来。
- 临时设置用 `HAMMOCK_CONFIG_DIR` 指到临时目录，跑完就删，不要改用户的 `~/.config/hammock/`。
- 哪一步要用户在系统设置里授权才能继续，就停下来，写明要授权什么。

**让真的模型动真的桌面，一定要写应用名单。** 模型会认错应用：头一次整套真机测量时什么应用都放行，一个模型把窗口标题里的词当成应用名，打开了用户正在用的另一个应用，读了它的界面（没有点，也没有打字，可是那几眼的截图随请求发给了模型）。所以：

- 设置里的 `allowedApps` 写成数组（`host/actions/app-allowlist.mjs`），就只动得了名单里的；空的，什么都不许动。
- 新写的真机脚本照这个做，不要再“什么都放行”。

**测量进行中：**

- **不要改被测的代码**（`host/`、`bench/`）：中途的改动会混进后面的步骤。等跑完再改；期间只读、写新的测试、写文档。
- 普通应用（`.regular`）不在前台时，它的警告框（`NSAlert`）不会真的显示出来：`isVisible` 是 true，屏幕上没有。自己写的样例应用给警告框窗口加上 `.nonactivatingPanel`，在后台也显示。
- 普通应用（`.regular`）如果在“应用启动完成”的回调之外显示窗口，而启动它的那一方正在前台，会被系统切成活动应用，抢走用户的焦点。样例应用要在 `applicationDidFinishLaunching` 里显示窗口。

### 自己上手试

平时用打好的应用：`scripts/build-app.sh --trial`，双击 `dist/Hammock.app`。不想打包，就从仓库里直接起一套：

```bash
scripts/try-hammock.sh                  # 用设置里选的模型
scripts/try-hammock.sh gpt-6.1-terra    # 这一次换一个模型档案
```

它用 `driver/bin/` 里的驱动、原生外壳、听写，接真的模型。打开就在听；打字按 ⌃⇧ 空格；说“停”、连按两次 Esc、自己点一下或者按一下键都停手；Ctrl-C 退出。端口是 3951。设置和密钥跟应用用同一份（`~/.config/hammock/`），在设置窗口里填过的密钥这里也认；想另用一套，用 `HAMMOCK_CONFIG_DIR` 指到别的目录。

**这是给用户自己试的**：它看整块屏、动真的鼠标键盘，哪个应用都能动。测试和测量不许这样跑。

## 调试

### 换掉一部分

从仓库里起主机（`node host/server.mjs`）认这些环境变量。改了要重起。

| 变量 | 作用 | 缺省 |
|---|---|---|
| `HAMMOCK_PORT` | 端口 | 3947 |
| `HAMMOCK_CONFIG_DIR`、`HAMMOCK_SECRETS_FILE` | 设置目录、手写密钥的文件 | `~/.config/hammock/` |
| `HAMMOCK_HELPER_PATH` | 驱动。两份驱动的套接字按文件内容分开，可以同时跑 | `driver/bin/` 里的 |
| `HAMMOCK_SHELL_PATH`、`HAMMOCK_SHELL_ARGS` | 外壳，和给它的参数，比如 `--no-hotkey --verbose` | `shell/.build/release/hammock-shell` |
| `HAMMOCK_AUDIO_PATH` | 音频进程 | `audio/.build/release/hammock-audio` |
| `HAMMOCK_TRACE_DIR`、`HAMMOCK_TRACE=0` | 轨迹放哪；不记 | `~/.local/state/hammock/traces` |
| `HAMMOCK_MODEL_DUMP_DIR` | 每次发给模型的、模型写回来的，各存一份 JSON。图片只记长度，文字先洗掉密钥。里面有任务原话和界面上的字，只放自己的临时目录，不要提交 | 不存 |
| `HAMMOCK_JUDGE_PROFILE` | 换一个模型来判断“这句是不是叫它做事” | deepseek-flash |

用哪个模型、谁来听这些设置也有对应的变量（`HAMMOCK_SCREEN_PROFILE`、`HAMMOCK_VOICE_PROFILE`……），在 [product-contract.md](product-contract.md) 第 5 节。

把主机的一块换成假的，有六个钩子（`HAMMOCK_VOICE_MODULE`、`HAMMOCK_AUDIO_MODULE`、`HAMMOCK_SCREEN_FEED_MODULE`、`HAMMOCK_JUDGE_MODULE`、`HAMMOCK_SCREEN_NATIVE_MODULE`、`HAMMOCK_SCREEN_PLANNER_MODULE`），都登记在 `host/app/hooks.mjs`。只有从仓库里起才认，应用包里一律不认。

### 用假的跑一整套

不出声、不开麦克风、不看屏幕、不连网。真的主机进程，外壳、声音、屏幕、模型都是假的：说一句“把它弄到最上面”，它点一下“置顶”。

```bash
W="$(mktemp -d)"
HAMMOCK_PORT=3951 HAMMOCK_CONFIG_DIR="$W/config" HAMMOCK_SECRETS_FILE="$W/none" HAMMOCK_TRACE_DIR="$W/traces" \
HAMMOCK_SHELL_PATH="$PWD/host/shell/testing/fake-shell.mjs" FAKE_SHELL_ECHO=0 FAKE_SHELL_VOICE_START=1 \
HAMMOCK_SCREEN_NATIVE_MODULE=host/screen/testing/stub-module.mjs HAMMOCK_SCREEN_PLANNER_MODULE=host/screen/testing/stub-module.mjs \
HAMMOCK_SCREEN_SCRIPT='["click \"置顶\"#4\ndone \"点好了\"", "done \"点好了\""]' \
HAMMOCK_VOICE_PROFILE=fake-voice HAMMOCK_VOICE_MODULE=host/voice/testing/fake-session.mjs HAMMOCK_AUDIO_MODULE=host/voice/testing/fake-audio-port.mjs \
FAKE_VOICE_SCRIPT='[{"$delay":200,"event":"user_text","text":"把它弄到最上面","final":true},{"event":"delegate","id":"c1","request":"把它弄到最上面"}]' \
node host/server.mjs
```

Ctrl-C 退出，经过在 `$W/traces/` 里。每一样假的东西能怎么摆布，写在它自己的文件开头：`host/shell/testing/fake-shell.mjs`、`host/voice/testing/`、`host/screen/testing/`。

### 看轨迹

每个会话一份 JSONL，外壳的在 `shell.jsonl`，听说的在 `voice.jsonl`，记哪几种写在 `host/lib/trace.mjs`、`host/voice/front.mjs` 开头。没有声音，没有画面；从仓库里起的会记用户说的话，应用包里起的不记（`HAMMOCK_TRACE_WORDS=0`）。

### 把屏幕给实时对话的模型看

缺省不给，在 `config.json` 里写 `"voiceScreen": true` 才给（或者 `HAMMOCK_VOICE_SCREEN=1`），现在只有 MOSS Live 做得到。打开以后，对话期间整块屏会**一直**发给那一家。隐私的四条不许松：

1. 只在对话开着、胶囊上看得见“在看屏幕”的时候发。胶囊上随时能关，对话一结束就停。
2. 外壳自己的窗口不进画面（用外壳 `hello` 报的窗口编号排除；窗口变了，画面源跟着重开）。
3. 正在输密码（系统的安全输入状态）时不发新帧。
4. `voiceScreenPauseApps` 里的应用在最前面时不发新帧，缺省是常见的密码管理器和“钥匙串访问”。

暂停期间一帧也不发，外壳显示 `paused`。画面不落盘，不进轨迹和日志，轨迹只记开、关、暂停和帧数、字节数。

### 单独能跑的几样

| 命令 | 碰桌面 | 花钱 | 做什么 |
|---|---|---|---|
| `scripts/desktop-lock.sh node host/shell/tools/real-shell-check.mjs` | 开外壳窗口 | | 真外壳的消息往返：等 hello，按约定发一串消息，看它有没有报“看不懂主机的一行”，关标准输入看它退出。不动任何应用 |
| `scripts/desktop-lock.sh node driver/tools/screen-check.mjs --go` | 动真鼠标 | | 真的屏幕上过一遍驱动。不带 `--go` 只打印要做什么 |
| `node bench/judge/run.mjs [档案] [--verbose]` | | 要 | 量判定：一段话是交代它做事、改口、停下，还是和旁人说话、闲聊。190 句 |
| `node host/voice/tools/cli.mjs list` | | | 列语音档案，写坏的把原因列在最后 |
| `node bench/e2e/record-speech.mjs [录音名…]` | | 要 | 重新录转写的时序：合成的话送给 MOSS Live 真连接，存成 `bench/e2e/speech/<名>.json`。不开麦克风、不出声。不写录音名，就录 `SPEECHES`（`bench/e2e/synth.mjs`）里还没录过的。加 `--ear` 是另一件事：同样的声音喂给本机听写，时序补进已有的录音，不连网、不花钱 |

## 交付的时候写清楚

1. 做了什么，按文件列。
2. 怎么验的：跑了哪些命令，结果是什么。没过的测试原样贴出来。
3. 没做完的、没验的、被什么挡住了。
4. 要别人配合的。
5. 量到的数，和量的条件。
