# 驱动里面怎么做：握手、停止、权限、屏幕流、整块屏

一问一答之外，驱动还会的几样，和它们在里面是怎么做的。下文的 helper 就是驱动。主机这边的客户端是 [host/native/native-helper.mjs](../host/native/native-helper.mjs)；怎么编、怎么测、怎么改协议在 [README.md](README.md)。

## 握手

`ready` 帧的 `features` 说这一份会哪几样：`["esc-stop", "permission-fresh", "screen", "screen-like", "screen-reflex", "screen-shapes", "screen-stream", "screen-text", "stop"]`。客户端看到对应的能力，才发停止帧、开屏幕流（见“屏幕流”）、用整块屏那一组（见文末“整块屏”）。

带着口令起的 helper（见下文“直接从应用包里起”），`hello` 还要多带一个 `token`；别的起法不带，带了反而不认。

## 直接从应用包里起

从仓库里起走 `--ensure-shared`：由系统单独起，权限记在 helper 自己名下。主机的环境里有 `HAMMOCK_DRIVER_IN_PLACE=1` 时不走这条，直接起包里的那一份（[host/native/in-place.mjs](../host/native/in-place.mjs)）。这样系统把它算在外层应用头上，录屏、控制电脑、听键盘查的都是外层应用，用户只要给一个应用授权。

- 参数多一个 `--token-fd 0`：起它的进程从标准输入给一行 64 位十六进制的口令，每次起都换。握手要带同样的 `token`，不对就报 `NATIVE_TOKEN` 断开。口令不进参数、环境、就绪记录和日志。
- 只收起它的那个进程连过来的：启动时记下父进程，每条连接用系统给的对端进程号（`LOCAL_PEERPID`）核对，不是就报 `NATIVE_PEER` 断开，口令对了也不收。口令要经过 `/tmp` 下的套接字送来，同一个用户的别的程序换掉套接字就能骗走，所以光有口令不够。
- 嵌在别的应用包里又没有口令的 `--serve` 不开，也报 `NATIVE_TOKEN`。它看屏幕用的是外层应用的授权，而谁都能用系统把它单独起来。自己编一个口令、自己起自己连的，这里拦不住，见 [packaging/README.md](../packaging/README.md) 的“已知的限制”。
- 同一份已经有一个开着时报 `NATIVE_RUNTIME_CONFLICT`，主机等那一个退干净再起，最多等 5 秒。
- 它不和主机一个进程组。启动器收拾卡住的主机时是整组强行结束，helper 要等连接断了，把按着的键松开再退。

## 权限状态

`permissionStatus` 除了两样权限给没给，还回一个 `control`，说的是能控制多少应用：`all`、`some`、`none`。`some` 是 macOS 27.3 起才有的：用户可以只挑几个应用给，这时 `accessibility` 也是 true。更早的系统给了就是 `all`。

录屏给没给，一个进程只问得到系统一次，之后一直是旧答案。请求带 `fresh: true`（能力 `permission-fresh`）时，helper 另起两个短命的自己去问，最多两秒；问不出来就回自己的答案。为什么要两个、各问什么，写在 `PermissionProbe.swift` 里。

权限在系统设置里叫什么跟着系统版本变，helper 不管，由主机给（[host/native/permissions.mjs](../host/native/permissions.mjs)）。

## 带外停止

客户端在同一个连接上写控制帧 `{"type":"stop","id":"…"}`，可选 `"scope":"all"`。helper 在**读线程**上处理它：不进主线程、不排队。

1. **栅栏**：连接上的每一帧按到达顺序编号。序号小于停止帧的请求一律作废——在途请求的任务被取消，它的每一次取消检查都抛出 `NATIVE_STOPPED`；排在后面、序号更小的请求轮到时直接以 `NATIVE_STOPPED` 回复，不执行。停止帧之后到达的请求照常执行。
2. **等在途输入收尾**（上限 250 毫秒）：正在发输入的操作（点击、拖拽、滚动、按键组合、打字）各自发完配对的松开事件。被停止的拖拽先拖回按下点，再在按下点松开。
3. **松开还按着的鼠标键**（`do: 'down'` 按下、还没 `up` 的）：后按的先松，每个都先拖回按下点再松开。键盘的键由按它的那次动作自己松，在第 2 步里。
4. 回一个 `{"type":"stopped","id":…,"cancelled":[…],"released":[…],"inputQuiet":…,"timing":{"fenceMs","inputQuietMs","releasedMs","ackMs"}}`。在途请求自己的错误回复随后到达。

`scope: "all"` 停止这个 helper 的所有连接，其他连接各收到一个 `{"type":"event","event":"stop","source":"client",…}`。外壳这类不持有动作连接的进程用它。

## 两次 Esc 急停

helper 的只监听事件监视器检测一秒内两次**物理** Esc 按下（事件源状态是 HID 系统或没有事件源进程，不带 helper 标签，不是自动重复），立即对所有连接执行上面的停止，并向所有连接推送 `{"type":"event","event":"stop","source":"esc","cancelled":[…],"released":[…],"timing":{…,"eventToFenceMs","eventToReleasedMs"}}`。

事件监视器只在有操作在途时启用（`watchInput` 开着也算），空闲 1.5 秒后停用；停用时既不拦截也不看任何按键。启用时它是只监听的，只看按键按下，只读判定需要的字段（键码、自动重复、事件源进程、事件源状态、用户数据），不记录按键内容。

## 区分人和 helper

helper 发出的每个输入事件都带标签：`kCGEventSourceUserData` = `0x48414D4D4F434B31`（ASCII “HAMMOCK1”）。helper 的事件源在创建时就带上它，发出前再补打一次（`SystemInputEvents.swift`）。判定是 helper 的事件：带这个标签，或事件源进程就是 helper 自己。外壳等其他进程用同一个常量识别驱动发出的事件。

## 验证

```bash
scripts/test.sh driver host                                  # 单元测试，和主机这边的客户端
python3 driver/tests/in_place_identity_e2e.py --helper <编出来的 hammock-driver>   # 从别的应用包里直接起，算在外层应用头上。不要授权，不弹询问
```

## 屏幕流

语音前台让能看屏幕共享的语音模型看见用户的屏幕。画面由 helper 采集和编码（只有它持有屏幕录制权限）；主机的 [host/voice/screen-feed.mjs](../host/voice/screen-feed.mjs)（`ScreenFeed`）自己连一条连接去要，转给语音模型。握手的 `features` 里有 `screen-stream`。

| 方法 | 参数 | 说明 |
|---|---|---|
| `startScreenStream` | `fps`（1–30）、`maxLongSide`（64–4096）、`bitrateKbps`（50–20000）、`keyframeIntervalMs`（200–60000）；可选 `display`（`main`/`cursor`/显示器编号，缺省 `main`）、`windowId`（只采这一个窗口，不能和 `display` 同时给）、`excludeWindowIds`、`pauseForBundleIds`、`source`（`screen`/`test-pattern`，缺省 `screen`） | 回复 `{ streamId, width, height, fps, codec: 'h264', bitrateKbps, keyframeIntervalMs, source, state, reason? }`，真实采集另有 `display`、`excludedWindowIds`、`excludedPids` |
| `stopScreenStream` | `streamId` | `{ stopped, stats? }`：采到、发出、关键帧、补帧、字节、被替换的帧、暂停期间的帧、编码耗时（avg/p50/p95/max） |
| `requestScreenKeyframe` | `streamId` | `{ requested }`。下一帧出关键帧；画面不变时马上用最近一帧出一个 |

推送帧（`type` 为 `event`）：

- `screen.frame { streamId, seq, keyframe, captureMs, data }`：`data` 是 base64 的一整帧；`captureMs` 是画面采到的时刻（墙上时钟毫秒，和 Node 的 `Date.now()` 同源），补发的帧记补发的时刻。
- `screen.state { streamId, state, reason?, t }`：`paused`（`reason` 为 `secure_input` 或 `app`）、`live`、`ended`（`reason` 为 `capture_failed`、`permission_revoked`、`encoder_failed`、`disconnected`）。开始时的状态在回复里，不另推。

**格式**（照经过真实连接验证的那份码流出）：H.264 Annex B，四字节起始码；每帧以 AUD 开头（关键帧 `09 10`，其余 `09 30`），关键帧在 AUD 之后带 SPS、PPS；Constrained Baseline，VideoToolbox 实时模式、不重排帧（没有 B 帧，一个参考帧）。VideoToolbox 出的 SPS 不带 VUI，helper 补上：时间信息（`fps`，场率记法）、BT.709 颜色描述（视频范围）、`bitstream_restriction`（`max_num_reorder_frames` 为 0，免得解码器按级别猜一个缓冲深度、攒几帧再出图）。平均码率 `bitrateKbps`，任意 1 秒不超过它的 1.5 倍；关键帧按 `keyframeIntervalMs`，以送进编码器的时刻计，容半个帧间隔的抖动（5 帧每秒、2 秒间隔时每 10 帧一个）。

**规则**

- 采集：ScreenCaptureKit 的流，系统直接按输出尺寸（长边不超过 `maxLongSide`，等比，宽高取偶数）和帧率出 NV12，画面里有用户真实的鼠标指针。`excludeWindowIds` 里的窗口，连同它们所在进程的其他窗口（包括之后新建的气泡、标注面板），都不进画面；外壳重启（换了进程）之后要重新开流。
- 画面没变时系统不出帧：每秒至少补发一帧（重新编码上一帧，通常是几百字节的 P 帧）。
- 隐私暂停：系统处于安全输入状态（`IsSecureEventInputEnabled`，正在输密码），或者 `pauseForBundleIds` 里的应用在最前面（直接读窗口服务器的前台进程）时，不发新帧，也不补帧。每一帧送去编码之前都查一次，另有每 100 毫秒一次的检查。暂停期间（以及恢复被发现之前）采到的画面不在恢复的瞬间发出：恢复后的第一帧是恢复之后采到的新画面，而且是关键帧；一直没有新画面时，等补帧时间（1 秒）到了才把最后一帧作为关键帧发出，那时它就是屏幕此刻的样子。
- 背压：上一帧还没写进套接字时不编码新帧，只留最新采到的一帧，写完再编码它。被替换的帧从来没有编码过，所以码流是连着的。写不进去（连接断了）时这路流结束。
- 流属于发起它的连接，连接断了就停；每条连接最多一路，整个 helper 最多四路。这三个方法不动鼠标键盘，也不算在途操作（不会为它们启用输入事件监视器）。
- 没有屏幕录制权限时 `startScreenStream` 报 `PERMISSION_DENIED`（带 `permission: "screenRecording"`）；查权限用 `CGPreflightScreenCaptureAccess`，之前不调用任何 ScreenCaptureKit 接口，所以不会弹授权。
- 帧不进日志，画面不落盘。
- `source: 'test-pattern'` 是合成的测试图案（彩条、一行帧号、一个移动的方块，假装来自 2560×1600 的显示器），不碰屏幕；只编进调试构建和 `scripts/build-screen-driver.sh` 的开发构建，发布构建报 `UNSUPPORTED`。除了画面从哪来，后面的编码、转格式、补帧、暂停、事件和真实采集完全一样。

**构建和验证**

```bash
scripts/build-screen-driver.sh                                   # → driver/bin/test-pattern/Hammock Driver.app（签名和 driver/bin/ 里平时用的那份一样）
python3 driver/tests/test_swift.py --filter ScreenStream   # 码流格式、节奏、隐私暂停、真实编码器、整条链路（都用合成画面）
node --test host/voice/screen-feed.test.mjs                      # ScreenFeed 配假 helper
HAMMOCK_SCREEN_E2E=1 node --test host/voice/screen-feed.test.mjs # 加上：编好的 helper + 合成图案 → ScreenFeed → ffprobe 核对（不采集屏幕）
```

后两条放在[开发文档](../docs/dev/README.md#测)那个隔开设置和轨迹的括号里跑。

### 真实采集的真机验证（要有人在场）

真实采集这一段（`ScreenStreamSources.swift` 的 `ScreenCaptureSource`）还没有在真机上跑过，自动测试用的都是合成画面。验证时看：

1. 先确认 `driver/bin/test-pattern/` 里的 helper 有屏幕录制权限（标识和证书同 `driver/bin/` 里平时用的那份，应该沿用已有的授权）；没有时 `startScreenStream` 必须直接报 `PERMISSION_DENIED`，不弹任何系统对话框。
2. 录 10 秒（`display: 'cursor'`，带上外壳 hello 报告的窗口），拼成 `.h264` 用 ffprobe 看：960 宽、高度和显示器比例一致、能解码、没有 B 帧、帧率 10/1（5 帧每秒）。文件看完就删，不提交。
3. 画面里有真实的鼠标指针；只移动鼠标、别的不动时也有新帧（指针跟着动）。
4. 外壳的胶囊、气泡都不在画面里，包括开流之后才出现的气泡。
5. 静止的屏幕每秒一帧（`stopScreenStream` 的 `stats.repeats` 在涨），对方的解码器不断流。
6. 点进一个密码框（安全输入）：收到 `paused`/`secure_input`，之后没有新帧；离开密码框：收到 `live`，下一帧是关键帧，且不是密码框还在时采到的画面。
7. 把 `pauseForBundleIds` 里的应用切到最前面：`paused`/`app`；切走：`live`。
8. 显示器拔掉或者合盖、切换桌面空间、进出全屏应用时：流继续或者明确地 `ended`，helper 不崩。
9. 码率：静止屏幕和滚动网页各看一下 `stats.bytes`，平均不超过 `bitrateKbps`；`stats.encodeMs` 和 helper 的 CPU 占用和合成画面相近。
10. 系统可能隔一段时间问一次是否继续允许录屏（这是系统的行为，不是 helper 弹的），记下出现的时机。

## 整块屏

能力 `screen`。接管整台电脑时用的一组方法：看整块屏、动真的鼠标键盘、读最前面那个窗口、打开应用。参数和回复的约定在 [docs/dev/screen.md](../docs/dev/screen.md) 第 2 节，这里只写驱动里是怎么做的。

`lookScreen`、`stopScreen`、`frontElements`、`elementAt`、`locateText`、`screenInput`、`openForward`、`raiseWindow`、`systemVolume`、`watchInput` 走自己的通道（`ScreenLane.swift`）：不排队，不经过主线程，一条连接上可以同时有好几个在路上（上限 48 个）。只有 `screenInput` 之间排队，所有连接共用一条，按到的先后做。取消帧、带外停止、两次 Esc、断线都会马上叫醒正在等的，按着的键先松开，走到一半的拖动先回到按下的地方。

- **看**（`ScreenLooks.swift`、`ScreenLookFeed.swift`、`ScreenLookTrack.swift`）。每块屏一条常驻的 ScreenCaptureKit 流，按原始像素采，每秒最多 15 帧，画面没变系统就不给帧。第一次看才开，60 秒没人看、看的连接都断了、`stopScreen` 就停。鼠标指针不进画面。外壳按 `excludeWindowIds` 认出它的进程，整个排除。不该看的应用，开流时在运行的就排除；每来一帧再查一遍窗口，有后来才冒出来的就不要这一帧，换一条流。实在排除不掉就报 `CAPTURE_FAILED`，不照给；窗口自己声明了不许采的除外，系统会替它挡住。
- **比**（`ScreenPicture.swift`）。留在内存里的是长边 960 的缩小画面，按长边 96 格数变了的格子；一闪一闪的光标单独认出来不算。最近 24 张，外加交出去过的 8 张。不落盘。
- **动**（`ScreenInput.swift`、`ScreenHands.swift`）。事件发到系统最前头（`cghidEventTap`），都带我们自己的标记。修饰键真的按下去。按哪个键看当前的键盘布局（`KeyboardLayout.swift`）：法语键盘上的 ⌘A 按的是那边标着 A 的键；布局上打不出来的字符，用美式键盘的位置。打字按“看起来是一个字”切成段直接打进去，不经过输入法；有英文时先换到普通键盘布局，打完换回来。动手之前依次核对：锁屏、权限、密码框、用户是不是按着鼠标键、应用名单、落点还是不是那个样子。媒体键走另一种事件，由系统自己收，不受应用名单和 `expect` 管。
- **读**（`ScreenElements.swift` 判断、`ScreenAX.swift` 去问）。每个节点只问一次；看不见的整枝不进去；很长的一串先二分找到露出来的那一段；原生表格一行一次取回。到时间就把读到的先交出去，应用卡住了也最多等 `timeoutMs` 再加十几毫秒。Chrome、Electron 要先替它打开无障碍，打开后的第一次读不全，标 `truncated`。
- **几个字在哪儿**（`ScreenText.swift`、`ScreenTextMatch.swift`、`ScreenTextReader.swift`）。先问控件（`AXBoundsForRange`），80 毫秒没有答案就同时开始在画面里认字（Vision，accurate，简体中文和英文，不做语言改正）。认字在自己的队列上，一次一块。五个字以上容一个错，数字和“上下、第几”这类字不容错。每个新编的驱动头一回认字，系统要准备十几秒，所以第一次 `lookScreen` 之后在后台先认一遍自己画的字。
- **打开应用**（`ScreenApps.swift` 认名字和等、`ScreenAppWorld.swift` 去开）。名字从应用包里读，中文名、英文名、bundle id 都认；认不准就不开，回几个像的。窗口都最小化了还原一个，一个窗口都没有就像点程序坞图标那样让它开一个。
- **用户自己动了**（`ScreenInputWatch.swift`）。只听的事件监视，`watchInput` 开着时才有；没有权限报 `PERMISSION_DENIED`，不弹询问。开着的时候两次 Esc 急停也一直开着。
- **音量**（`ScreenVolume.swift`）。直接问声音系统，不要权限。

不进画面的应用（`excludeBundleIds`，密码管理器）不止画面里没有：它在最前面时 `front` 不给标题，`frontElements`、`elementAt` 不给控件，都带 `hidden: true`；`locateText` 也不问它的控件。认的是上一次 `lookScreen` 给的名单；驱动刚起来、还没看过第一眼时那份是空的，所以 `frontElements` 自己也收 `excludeBundleIds`。

**不碰用户屏幕的验证。** 调试构建，或者加了 `-Xswiftc -DHAMMOCK_SCREEN_TEST_PATTERN` 的发布构建，用环境变量 `HAMMOCK_SCREEN_SYNTHETIC=<记事件的文件>` 起 `--serve`，整组方法就换成一块画出来的假桌面（`ScreenSynthetic.swift`）：假窗口、按得动的假按钮，键鼠事件只写进那个文件，不发给系统。没有这个环境变量时它什么都不做，不加那个编译参数的发布构建里根本没有它。`node driver/tests/screen_e2e.mjs <二进制>` 用它把整组方法跑一遍、量时间；没编进假桌面就不跑。套接字和锁在它自己的临时目录里，碰不着正在用的驱动。

**真机核对。** [tools/screen-check.mjs](tools/screen-check.mjs) 一项一项核对真的录屏、键鼠、控件和应用；不带 `--go` 只打印要做什么。
