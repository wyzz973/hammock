# driver：驱动（hammock-driver）

看整块屏、读最前面窗口的控件、在屏幕上认字找字、动真的鼠标键盘、打开应用、查权限，都是它。它是一个单独签名的 Swift 程序，主机经 Unix 套接字找它，一行一个 JSON。

| 想知道 | 看 |
|---|---|
| 主机用的每个方法：参数、回复、规矩 | [docs/dev/screen.md](../docs/dev/screen.md) 第 2 节 |
| 握手、叫停、两次 Esc、从应用包里直接起、屏幕流、整块屏在驱动里怎么做的 | [LIVE.zh.md](LIVE.zh.md) |
| 全部方法的字段表 | `protocol.schema.json` |
| 主机这边的客户端 | `host/native/native-helper.mjs` |

## 编和测

```sh
scripts/build-driver.sh                    # 编、签名，放到 driver/bin/Hammock Driver.app。内容没变就不重签
scripts/test.sh driver                     # 离线的单元测试。没有桌面的机器上也能跑，要造键鼠事件的几条自己跳过
```

- 要 `python3`、Swift 6 工具链，没有第三方依赖。
- 签名会用 `~/.hammock-keys/` 里的证书，没有就做临时签名：能用，但每重编一次，两样权限都要重新给。`scripts/setup-signing.sh` 建一张。前面加 `HAMMOCK_SIGN_TIER=adhoc` 就不碰证书和钥匙串。
- 改正在用的那一份之前先想好：换一个目录编（`HAMMOCK_DRIVER_DIR=<目录>`），旧的那份不受影响。

不碰真屏幕，把整块屏那一组方法跑一遍、量时间：

```sh
swift build -c release --package-path driver --scratch-path <目录> -Xswiftc -DHAMMOCK_SCREEN_TEST_PATTERN
node driver/tests/screen_e2e.mjs <目录>/release/hammock-driver
```

画面是画出来的，键鼠事件只写进一个临时文件，不要任何权限。

真机核对：`node driver/tools/screen-check.mjs` 只打印要做什么，加 `--go` 才真的做。先读[在真实桌面上测](../docs/dev/README.md#在真实桌面上测)。

`driver/tests/` 里别的 `*_e2e.py` 查它怎么起、怎么退、权限算在谁名下。它们把驱动真的起起来，多数还经系统打开现造的应用；不要授权，不看屏，不动键鼠。每个查什么写在文件开头，`--helper` 换一份驱动来查。`nested_application_e2e.py` 会往 `~/Library/Application Support/Hammock/Driver/` 放一份，跑完删掉。

## 怎么起来的

| 从哪儿起 | 怎么起 | 权限记在谁名下 |
|---|---|---|
| 仓库 | `--ensure-shared`：由系统把它单独打开 | 驱动自己（`io.github.wyzz973.hammock.driver`） |
| 应用包 | 主机直接起包里的那份（`HAMMOCK_DRIVER_IN_PLACE=1`），给一次性的口令，还核对连过来的是不是起它的那个进程 | Hammock 这个应用 |

- 套接字和锁在 `/tmp/hammock-driver-<用户编号>/`：要是自己的、别人进不去的真目录（0700），不是就不起。按可执行文件的 SHA-256 认是哪一份，同一份只开一个；最后一条连接断了、收拾完就退。
- 测试用自己的目录，不和正在用的挤在一起：起驱动时给 `--runtime-directory`，主机的客户端给 `runtimeDirectory`（`host/native/native-helper.mjs`）。路径要短，放 `/tmp` 下：套接字的全路径最多 103 个字节。
- 用 `--ensure-shared` 起一份嵌在别的应用包里的，它先把自己拷到 `~/Library/Application Support/Hammock/Driver/<编号>/` 再打开。拷出去的每次都查哈希和签名，对不上就不起，报错里写着是哪个目录，删掉再试。
- 从仓库里起、想用别处的一份：`HAMMOCK_HELPER_PATH=<可执行文件>`。

## 源码在哪儿

都在 `Sources/HammockDriver/` 下：

| 目录 | 管什么 |
|---|---|
| `Service/` | 进程和连接：怎么起、握手、协议、一个请求从进来到回话 |
| `Stop/` | 叫停：带外停止、两次 Esc，和分得清人还是自己的那个记号 |
| `Permissions/` | 两样系统权限：给没给、带用户去给 |
| `Desktop/` | 桌面上有什么：屏、窗口、应用，打开和切到前面，音量；测试用的假桌面 |
| `Look/` | 看：整块屏的画面从哪来，变了哪儿、停没停 |
| `Eye/` | 只看像素的活：认字、找图形、照样子找。`tools/eye/` 单独编的就是这一个目录 |
| `Read/` | 读：最前面窗口的控件，屏幕上的字在哪儿 |
| `Act/` | 动：真的鼠标键盘，盯着点，用户自己动了没有 |
| `Stream/` | 给实时对话的屏幕流 |

收哪些方法、每个要什么字段，在 `Service/NativeProtocol.generated.swift`。整块屏的那一组走 `Service/ScreenLane.swift`，一条连接上可以同时有好几个在路上；权限的三个和屏幕流的三个走 `Service/RequestCoordinator.swift`，一次一个。

## 改协议

`protocol.schema.json` 和 `Sources/HammockDriver/Service/NativeProtocol.generated.swift` 里的字段表、枚举表一起手改，再核对两边逐项一致：

```sh
python3 driver/tests/test_swift.py --filter ProtocolSchemaTests
```

主机用的方法，`docs/dev/screen.md` 第 2 节也跟着改。

## 小工具

`tools/eye/`：拿一张 PNG 离线量认字、认图形、照样子找的准头，和驱动编的是同一份源码。说明在 [tools/eye/README.md](tools/eye/README.md)。

## 出处和许可

- 这个程序从 DeepSeek Harness 的 computer use 驱动改来，MIT，许可在 `LICENSE.deepseek-harness`。
- 其中五个文件改写自 Cua Driver（`trycua/cua`，标签 `cua-driver-rs-v0.28.0`，MIT），许可在 `LICENSE.cua-driver`。是哪几个、各改了什么、参考了谁但没有拷代码，一条一条写在 `upstream.json`。改写自上游的文件，改的时候 `upstream.json` 跟着改。
- 看屏的流、画面怎么比、键鼠的节奏（`Look/ScreenLookSource.swift` `Look/ScreenPicture.swift` `Act/ScreenHands.swift`）改编自 MiniSkydive（Apache-2.0，提交 c12346c），文件头写着改了什么，许可全文在 `shell/LICENSE.miniskydive`。
- `LICENSE.computer-use-icon` 说的是 `host/http/aim/assets/icon.svg` 里那个改自 Lucide 的图形。
