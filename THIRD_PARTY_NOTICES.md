# 第三方声明

Hammock 以 [MIT 许可证](LICENSE)发布。下列部分来自其他项目，遵循各自的许可证。

| 来自 | 用在哪 | 许可证 |
|---|---|---|
| [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) | `driver/` 的原生代码拷贝自该项目并经过修改，`host/` 照其行为移植；`shell/Sources/HammockShell/Mechanics/WindowServer.swift` 改写自该项目 | MIT，[全文](driver/LICENSE.deepseek-harness) |
| [trycua/cua](https://github.com/trycua/cua) 的 Cua Driver | DeepSeek Harness 的驱动改写自该项目，涉及的文件记在 [`driver/upstream.json`](driver/upstream.json) | MIT，[全文](driver/LICENSE.cua-driver) |
| [MiG-NJU/MiniSkydive](https://github.com/MiG-NJU/MiniSkydive)，提交 `c12346cf39b342052f55b732d3e3d3926ea7d2c7` | 下面列出的六个文件，修改内容写在每个文件的开头 | Apache-2.0，[全文](shell/LICENSE.miniskydive) |
| [Lucide](https://lucide.dev) 图标 | 点击精度测试页的图标 `host/http/aim/assets/icon.svg` | ISC，[全文](driver/LICENSE.computer-use-icon) |

改编自 MiniSkydive 的文件：

- `shell/Sources/ShellCore/InkGeometry.swift`
- `shell/Sources/HammockShell/Mechanics/InkOverlays.swift`
- `driver/Sources/HammockDriver/Look/ScreenLookSource.swift`
- `driver/Sources/HammockDriver/Look/ScreenPicture.swift`
- `driver/Sources/HammockDriver/Act/ScreenHands.swift`
- `host/models/dialects/screen.mjs`

打包好的应用内含 Node.js，其许可证见“设置 › 关于”中的“开源许可”。
