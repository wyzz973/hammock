# audio：音频进程（hammock-audio）

收音、回声消除、放声音、本机听写，都在这个单独的小进程里：声音出了问题不会带倒屏幕上的胶囊，麦克风的授权也落在一个很少重编的小程序上。主机起它（`host/voice/audio-port.mjs`），标准输入输出一行一个 JSON，声音是 base64 的 PCM16 单声道小端。

- 消息的正式说明：`host/core/contract.mjs` 的“音频进程”一段。每种消息的例子、对约定的补充（`identity`、`permission`、`clipped`、`silent`、`speaking`、空的定稿）、照什么规矩做、量出来的数：[docs/dev/audio.md](../docs/dev/audio.md)。
- 没有第三方依赖。要 Swift 6 工具链和带 `SpeechAnalyzer` 的 SDK（Xcode 26 起）。

## 编和测

```sh
scripts/build-audio.sh          # 编 release、检查嵌进去的 Info.plist、临时签名，打印可执行文件的路径
scripts/test.sh audio           # 单元测试，加整进程测试（文件设备，不碰麦克风和扬声器）
```

- 用到真识别的几个测试，在没装中文听写模型的机器上自己跳过。
- 整进程测试自己在系统临时目录里另编一份（第一次约 6 秒，之后是增量）。要测别的可执行文件，设 `HAMMOCK_AUDIO_TEST_BINARY`。
- 新编出来的可执行文件第一次启动时系统要先检查一遍，约 0.6 秒，之后 0.1 秒以内。
- 真的麦克风和扬声器没有自动测试，要人守着，照 [docs/dev/audio.md 的清单](../docs/dev/audio.md#真机验证的清单)看。

## 文件设备

拿一段 WAV 当麦克风，放出来的声音写进文件，不碰真的设备：

```sh
hammock-audio --input-file in.wav --output-file out.wav --fast --device-rate 24000
```

- 输入：WAV（PCM16/24/32、Float32，多声道取平均）或裸 PCM16（`.pcm`、`.raw`，采样率 `--input-rate`）。没有输入文件（`--file-device`）就是一个收到的全是 0 的麦克风。
- 输出：PCM16 单声道 WAV，采样率 `--device-rate`，缺省 48000。
- 缺省按真实时间跑，`--fast` 尽快跑。
- `--simulate-aec` 假装有回声消除，`--simulate-mic granted|denied|restricted|ask-grant|ask-deny` 模拟授权，`--route` 是报告的声音出口（收到 SIGUSR1 时在扬声器和耳机之间切换）。
- `--stats` 退出前在标准错误写处理耗时和听写的统计。

## 本机听写

`start` 带了 `ear` 时，麦克风的每一帧同时交给系统自带的识别（macOS 26 起的 `SpeechAnalyzer`），听到的字用 `heard` 发给主机。声音不出这台机器，不需要“语音识别”的授权，也不自动下载模型。它在自己的任务里跑，再慢、再坏，收音和播放都不受影响。

- 停顿满 `endMs`（缺省 200 毫秒）算一段说完，再过 20 多毫秒定稿。
- 用的是 `SpeechTranscriber` 加 `.fastResults`。系统的三种识别都比过：162 句短口令按拼音整句全对，它 147，不加 `.fastResults` 152 但长句定稿慢，`DictationTranscriber` 141 而且会漏字。全部的数在 [docs/dev/audio.md](../docs/dev/audio.md#为什么这样选)。

## 授权和身份

- 从终端或别的应用启动的子进程，系统缺省把授权算在那个应用头上。所以它启动时以自己的名义重新执行一次，麦克风才记在 Hammock 名下。在应用包里要反过来，跟着启动器走：`HAMMOCK_AUDIO_INHERIT_IDENTITY=1`。
- **可执行文件在桌面、文稿、下载、iCloud 云盘、别的云盘或外接卷里时不重新执行。** 在那里以自己的名义启动，系统要先问能不能访问文件夹，没人答就一直卡着。
- 从仓库里用，先装到这些文件夹之外：`scripts/install-audio.sh` 编好、拷到 `~/Library/Application Support/Hammock/`、签名。主机用 `HAMMOCK_AUDIO_PATH` 找它，`scripts/try-hammock.sh` 会自动用装好的这一份。
- `scripts/build-audio.sh` 做的是临时签名：每重编一次，麦克风就要重新授权一次。`scripts/setup-signing.sh` 建一张固定的证书，`install-audio.sh` 会用它签，重编以后授权还在。
- 看它现在算谁的（只读，不弹窗、不开设备）：`hammock-audio --identity-check`。

## 里面怎么分

- `Sources/CAudioRT/`：实时线程上跑的那一小段 C，两个环形缓冲、两个 Core Audio 回调。
- `Sources/AudioCore/`：纯逻辑，全部能离线测。协议、采样率换算、播放排队、停顿判断、听写送什么。
- `Sources/HammockAudio/`：可执行文件。真设备、文件设备、系统识别的薄封装、三个线程怎么搭。
