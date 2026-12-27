# shell：外壳（hammock-shell）

你在屏幕上看得到的都是它：胶囊和它的菜单、气泡、确认卡、跟着真鼠标的光、画在屏幕上的圈和标签、屏幕边缘的流光。它是一个不抢焦点的配件应用，从标准输入读主机的消息，往标准输出写你的操作，一行一个 JSON。它从不动键鼠。

- 样子和数值：[docs/UX.md](../docs/UX.md)，动态原型是 `docs/ux/v4/index.html`。
- 每种消息的例子、收到以后怎么做、菜单、隐藏、按键、掉了怎么办：[docs/dev/shell.md](../docs/dev/shell.md)。

## 编和测

```sh
swift build -c release --package-path shell    # 产物：shell/.build/release/hammock-shell
scripts/test.sh shell                          # 全部测试。会建窗口，但都放在屏幕外面，不抢键盘
scripts/test.sh shell-core                     # 只测不沾窗口的那一半
```

要 Swift 6 工具链，没有第三方依赖。外壳自己最低能跑在 macOS 14 上，原生玻璃要 26，低版本换成浅色模糊材质。

## 单独跑

| 命令 | 用途 | 开窗口 |
| --- | --- | --- |
| `hammock-shell` | 正常运行，由主机起 | 是 |
| `hammock-shell --snapshot <目录>` | 把全部状态画成 2 倍 PNG，锁屏也能跑。加 `--dark` 背后垫深色的桌面，加 `--screen-only` 只画屏幕上的那几组：圈画、真鼠标的光、小胶囊、整屏全貌。玻璃是模拟的，真的什么样要上屏看；系统菜单画不出来 | 否 |
| `hammock-shell --demo [--stage] [--capture <目录>] [--slow <倍数>] [--loop]` | 按脚本走一遍全部状态。`--stage` 在后面铺一块自己的背景，`--capture` 在关键时刻截图 | 是 |
| `hammock-shell --replay <文件>` | 回放一个 JSONL 脚本，格式见 `Sources/ShellCore/Script.swift` | 是 |
| `hammock-shell --measure-summon <次数>` | 量按下快捷键到第一帧上屏的时间 | 是 |

别的选项见 `hammock-shell --help`。改外观先看 `--snapshot`；会开窗口的几样在真实桌面上跑，要用 `scripts/desktop-lock.sh` 包一层，并把 `HAMMOCK_CONFIG_DIR` 指到临时目录（[规矩](../docs/dev/README.md#在真实桌面上测)）。

## 里面怎么分

- `Sources/ShellCore/`：纯逻辑，不依赖 AppKit。消息（`Messages.swift`），状态怎么变（`ShellModel.swift`：事件进、副作用出；对话的那一半在 `ShellConversation.swift`，事件和副作用有哪些在 `ShellTypes.swift`），要画什么（`Scene.swift`），菜单里有哪几项（`CapsuleMenu.swift`），你说的那一行（`VoiceLine.swift`、`TalkText.swift`），文案（`Copy.swift`），外观的数值（`GlassStyle.swift`、`Theme.swift`）；屏幕上的墨、标签、光和让路（`Ink*.swift`、`GlowTrack.swift`、`CapsuleDodge.swift`）。
- `Sources/HammockShell/Mechanics/`：和外观无关的机制。面板、焦点交还、不让外壳被激活、快捷键、系统菜单（`NativeMenu.swift`）、换屏和隐藏时的淡入淡出（`BarStage.swift`）、读屏播报。
- `Sources/HammockShell/Render/`：怎么画。换外观的唯一入口是 `RenderInterfaces.swift` 里的 `Appearance`，现在用的在 `Glass/`：胶囊是 `GlassBar*.swift`（布局、画笔、图层，和逐帧怎么动），你说的那一行是 `TalkLine.swift`，墨和标签是 `Ink*.swift`，真鼠标的光是 `GlowCanvas.swift`，别的画法在 `GlassPaint.swift`、`GlassOverlays.swift`。
- `Sources/HammockShell/Snapshot/`、`Demo/`：快照、演示、回放、召唤计时。

## 改自别人的代码

- `Mechanics/WindowServer.swift` 里读窗口服务器私有接口的部分，改写自 DeepSeek Harness 的 `WindowFeedback.swift`（MIT，声明保留在文件里）。
- 墨的轻重、落笔的快慢和样条（`ShellCore/InkGeometry.swift`），每块屏一块面板的做法（`Mechanics/InkOverlays.swift`），改编自 MiniSkydive（Apache-2.0，提交 c12346c）的 `SkydiveMetalInk.swift` 和 `OverlayCoordinator.swift`，有改动。许可全文在 `LICENSE.miniskydive`。
