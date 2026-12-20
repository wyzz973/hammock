# 交互外壳（Interaction Shell）：开源实现源码调研

> 调研日期 2026-12-20。方法：对下列仓库做 `git clone --depth 1` 后直接读源码（未运行、未构建）。链接均为固定到 commit 的 GitHub permalink。
> 标注约定：**【代码】**= 在源码中核实（给出路径/行号）；**【README/注释声明】**= 只见于 README、文档或代码注释，未见实测；**【二手报道】**= 媒体/博客。
> star、创建日期、许可证来自 2026-12-20 的 GitHub API。Skydive 发布（12-14）后一周内出现的仓库 star 数增长极快（如 Freefall 创建 5 天 34,950 star），真实性未核实，只作参考。
> 仓库清单与元数据表见最后一节「综合」。

---

## 1. Agent 光标 / 指针覆盖层：窗口怎么配、动画怎么做、怎么和真实动作同步

### Takeaway
开源界有两种截然不同的窗口策略：**「全屏置顶层」**（每块屏一个 `.screenSaver` 级透明 click-through 面板，Freefall / clicky / Peekaboo / opendive）和 **「贴在目标窗口正上方」**（面板 level 设成目标窗口的 layer，再 `order(.above, relativeTo: 目标窗口号)`，cua-driver / open-computer-use / DeepSeek Harness）。后者才是「后台虚拟光标」的正确做法。动画与真实输入的同步也分三派：DSH 让输入**等**光标到位（≤2 s），Freefall 与 cua-driver 明确选择**不等**。

### Cited Findings

**A. 全屏置顶层方案**

- 【代码】Freefall `OverlayPanel`：`NSPanel`，`styleMask: [.borderless, .nonactivatingPanel]`，`level = .screenSaver`，`isOpaque = false`，`backgroundColor = .clear`，`hasShadow = false`，`ignoresMouseEvents = true`，`hidesOnDeactivate = false`，`becomesKeyOnlyIfNeeded = true`，`collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]`，`sharingType = .none`；`canBecomeKey = true`（为了确认 pill 上的 Esc），`canBecomeMain = false`。— [Overlay.swift L9-L33](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Overlay.swift#L9-L33)
- 【代码】Freefall 多显示器：`rebuild()` 对 `NSScreen.screens` 每块屏建一个面板，用 `CGDisplayBounds(id)` 的原点把 Quartz 全局坐标（左上原点）换成屏内坐标；监听 `NSApplication.didChangeScreenParametersNotification` 重建。— [Overlay.swift L240-L285](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Overlay.swift#L240-L285)
- 【代码】Freefall「只在需要时才接收点击」：60 Hz 的 `step()` 里，只有真实指针落在 pill 矩形内时才把 `ignoresMouseEvents` 置为 false，其余时间整层穿透；同时把「此刻会吃点击的矩形」发布到 `OwnWindows`，执行器据此判断 agent 的点击会不会打到自家窗口。— [Overlay.swift L287-L301](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Overlay.swift#L287-L301)；[OwnWindows.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/OwnWindows.swift)
- 【代码】Freefall 光标飞行：二次 Bézier，控制点取中点沿「朝屏幕上方」的法线抬升 `arcLift(d) = min(d*0.22, 110)`；时长 `min(max(d/900, 0.55), 1.2) / speed.factor`，速度三档 slow 0.65 / normal 1 / fast 1.6；`easeInOutCubic`；沿切线倾斜（上限 40°）；飞行中放大 `1 + 0.12·sin(πu)`；12 个拖尾采样、间隔 0.022 s；点击涟漪 0.6 s。— [Flight.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Flight.swift)；[Theme.swift L92-L111](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Theme.swift#L92-L111)；设置项「Pointer speed」见 [SettingsView.swift L105](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallApp/SettingsView.swift#L105)
- 【代码】Freefall 同步策略：注释原文 "It flies alongside the action: the action never waits for it to land."；另在安全判定开始（`safetyStarted`）时就 `preview(to:)` 把光标先飞到目标，让用户在决定落地前看到将要操作的位置，被拒/超时则 `cancelPreview()`。— [ClientSession.swift L34-L36](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/ClientSession.swift#L34-L36)；[ClientSession.swift L993-L1001](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/ClientSession.swift#L993-L1001)
- 【代码】clicky `OverlayWindow`：`NSWindow`（非 NSPanel），`.borderless`，`level = .screenSaver`，`ignoresMouseEvents = true`，`collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary]`，`hidesOnDeactivate = false`，`canBecomeKey/Main = false`，每块屏一个；**没有**设置 `sharingType`。— [OverlayWindow.swift L14-L53](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/OverlayWindow.swift#L14-L53)
- 【代码】clicky 飞行：60 fps `Timer` 逐帧驱动二次 Bézier，时长 `min(max(distance/800, 0.6), 1.4)` s，弧高 `min(distance*0.2, 80)`，smoothstep `3t²-2t³`，按切线旋转三角形，飞行中放大到约 1.3×；平时用 `.spring(response: 0.2, dampingFraction: 0.6)` 跟随鼠标。— [OverlayWindow.swift L495-L568](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/OverlayWindow.swift#L495-L568)
- 【代码】Peekaboo `AnimationOverlayManager.makeOverlayWindow`：每个动画一个临时 `.borderless` `NSWindow`，`level = .screenSaver`，`ignoresMouseEvents = true`，`canHide = false`（注释：宿主隐藏启动时覆盖层不得把 app 取消隐藏），0.3 s 淡出后移除；视图层有 `AgentCursorView`、`ClickAnimationView`、`ElementHighlightView`、`InputHUDView` 等。— [AnimationOverlayManager.swift L106-L122](https://github.com/openclaw/Peekaboo/blob/fe9e779220/Core/PeekabooVisualizer/Sources/PeekabooVisualizer/Renderer/AnimationOverlayManager.swift#L106-L122)
- 【代码】UI-TARS-desktop（Electron）`ScreenMarker`：`BrowserWindow` 设 `transparent: true`、`alwaysOnTop: true`、`focusable: false`、`type: 'panel'`、`setIgnoreMouseEvents(true)`，画的是全屏蓝色边缘渐变，不是光标；运行时对主窗口 `setContentProtection(true)`。— [ScreenMarker.ts](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d94/apps/ui-tars/src/main/window/ScreenMarker.ts)；[window/index.ts L59-L85](https://github.com/bytedance/UI-TARS-desktop/blob/3ac2cb8d94/apps/ui-tars/src/main/window/index.ts#L59-L85)

**B. 贴目标窗口方案（后台虚拟光标）**

- 【代码】cua-driver（Rust + objc2）：每块显示器一个 `NSWindow`（`styleMask: 0` borderless），`setIgnoresMouseEvents: true`，`setLevel: 0`（**普通窗口层**），`setCollectionBehavior: (1 | 1<<8 | 1<<4 | 1<<6)`（即 canJoinAllSpaces | fullScreenAuxiliary | stationary | ignoresCycle），`setHidesOnDeactivate: false`；Z 序靠 `orderWindow: NSWindowAbove(1) relativeTo: target_wid` 动态钉在目标窗口之上，渲染循环里重钉。注释说明放在普通层是为了让它出现在 `CGWindowList` layer=0 结果里。— [platform-macos/src/cursor/overlay.rs L971-L1013](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs#L971-L1013)；[同文件 L1638-L1668](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs#L1638-L1668)
- 【代码】cua-driver 故意把 `setSharingType` 设为 **1（readOnly）而不是 none**：注释称 "so ScreenCaptureKit includes browser-session cursors in Cua Driver recordings. Tahoe can otherwise show the overlay live while omitting it from an in-process display recording."；对「给 agent 看的截图」则在截图那一刻单独排除（见第 2 节）。— [overlay.rs L999-L1004](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs#L999-L1004)
- 【代码】cua-driver 渲染管线：tokio/MCP 在后台线程，AppKit 在主线程，经全局 channel 通信；GCD 后台线程约 60 fps 把动画状态画进 `tiny_skia::Pixmap` → `CGImage` → 主队列 `CALayer.setContents`；坐标统一用「屏幕点、左上原点」，按显示器切 tile。macOS 运动常量 `peakSpeed=900, springK=400, overshoot=0.8`。— [overlay.rs L4-L33](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs#L4-L33)
- 【README/文档声明】cua 把运动规划独立成库 `cua-cursor-motion`：一次性按 120 Hz 采样规划整条轨迹，任意帧率按时间回放；六种风格（`signature_arc` 默认、`spring_settle`、`magnetic`、`comet_swoop`、`adaptive`、`classic` = Dubins 滑行 + 到达弹簧）；时序模式含 `fitts`（`150 + 120·log2(D/W + 1)` ms，夹在 300–1000 ms，W 为目标较短边）、`steady`（默认，每次移动至少 600 ms）、`relaxed` 450 ms、`calm` 750 ms、`deliberate`（`400 + 120·log2(D/W+1)`，450–1300 ms）、`fixed`；`arrival_t` 是针尖首次到达目标的时刻。同一套「golden 轨迹」还移植成 web 包 `@trycua/cursor-motion`。— [cua-cursor-motion/README.md](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cua-cursor-motion/README.md)
- 【代码 vs README 冲突】README 写 "Cua Driver clicks then [at arrival_t]"，但当前 macOS 代码注释写明 "Cursor motion never stalls an interaction"、"input dispatch never waits on visual arrival"，等待到达的函数只保留在 `#[cfg(test)]` 下。即**现行实现不等光标到位**。— [README](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cua-cursor-motion/README.md)；与之矛盾的 [overlay.rs L745-L789](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs#L745-L789)
- 【代码注释】cua-driver 光标生命周期契约：会话结束立即隐藏；空闲超时后淡出、下次动作再出现；每个会话各有一个光标、互不影响；只有 agent 输入才画 agent 光标，人类经可信宿主转发的输入用私有参数 `_input_origin` 标成 human 而不画（公开调用方的保留参数在入口被剥掉，agent 不能冒充人类来隐藏光标）。— [agent_cursor.rs L4-L40](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cua-driver-core/src/agent_cursor.rs#L4-L40)
- 【文档声明】cua 光标外观：会话色箭头 + 白描边 + 同色柔光；静止时直立，移动时针尖沿路径（`cursor.rotate`）；4 秒周期的「漂浮」（左右约 3.3 pt、上下约 3.9 pt、倾斜 2.5°），在每次点击/拖拽/滚动/输入聚焦前缓动归零以保证热点精确，约半秒后恢复；多会话用调色板区分。— [docs/cursor-themes.md](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/docs/cursor-themes.md)
- 【代码】open-computer-use `SoftwareCursorOverlay`：`CursorPanel`，`[.borderless, .nonactivatingPanel]`，初始 `level = .normal`，`ignoresMouseEvents = true`，`collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]`，`animationBehavior = .none`；`configureOrdering` 把 `panel.level` 设成目标窗口的 layer，再 `panel.order(.above, relativeTo: Int(targetWindow.windowID))`，目标窗口不在时退回 `orderFront(nil)`；连续动作时有「自适应节拍」加速（`burstTempoFloor` 默认 0.15）。只有创建了 `NSApplication` 的进程才画光标（一次性 CLI 调用不画）。— [SoftwareCursorOverlay.swift L445-L512](https://github.com/iFurySt/open-computer-use/blob/9cd68cdb86/packages/OpenComputerUseKit/Sources/OpenComputerUseKit/SoftwareCursorOverlay.swift#L445-L512)
- 【代码】DeepSeek Harness `cua-animations`（即本项目现有实现的来源）：`NSPanel [.borderless, .nonactivatingPanel]`，`ignoresMouseEvents = true`，`sharingType = .none`；level 取目标窗口的 `kCGWindowLayer`，`panel.order(.above, relativeTo: Int(window))`；用 `CADisplayLink` 跟随窗口；边框与指针画在同一个覆盖窗口里。— [WindowFeedback.swift L19-L47, L242-L247](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/packages/computer-use/cua-animations/native/macos/WindowFeedback.swift)
- 【设计文档】DSH 的同步协议：helper 在校验并解析出落点后发一帧 `prepare`（带指针位置），**只有指针类输入等待**，最多 2 秒（或请求截止前 1 秒减去点击/拖拽本身耗时，取早者）；按键、释放、读取不等。等待期间请求**离开桌面队列**，等待后重新过一遍准入（队列位置、用户输入间隙、全部校验），窗口在等待期间移动/缩放则以 `WINDOW_CHANGED` 失败且不发任何输入。animator 是独立进程，只读系统窗口列表并绘制，**不需要任何权限**；边框 60 s、指针 30 s 过期，淡出 1 s。— [2026-12-09-cua-animations-animator-process.md](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/.agents/notes/archived/architecture/2026-12-09-cua-animations-animator-process.md)

**C. Windows 对应物（简记）**

- 【代码】cua-driver Windows 覆盖层用 `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`，且只在 agent 截图期间临时打开、等 DWM 合成一帧后再截。— [platform-windows/src/overlay.rs L1768-L1825](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-windows/src/overlay.rs#L1768-L1825)

### Inferences
- 本项目已有的「per-window click-through NSPanel + `sharingType = .none`」与 DSH 一致，属于 B 方案；要达到 Skydive「可调光标速度」只需在运动规划上加速度档位（Freefall 的 0.65/1/1.6 因子或 cua 的 timing 模式都可直接借鉴）。
- Skydive 是实时产品，「输入等动画」会直接吃掉端到端延迟。cua-driver 从「等到达」改成「永不阻塞」、Freefall 一开始就不等，说明实时场景下的主流选择是**动画与输入并行**，用「预飞」（Freefall 在安全判定开始时就飞过去）来弥补可见性；DSH 的「等 ≤2 s」更适合非实时、强调可审计的场景。
- cua-driver 把运动规划（纯函数、120 Hz 采样、golden 测试）与渲染（平台适配器）分离，是最值得照搬的工程结构；Fitts 定律时序让短距离/大目标更快，比固定时长自然。
- 全屏 `.screenSaver` 层会盖住所有窗口，无法表达「agent 在后台窗口操作」；B 方案的光标会被前台窗口遮住，这正是后台 computer use 想要的视觉语义。两者可并存：指针用 B，orb/HUD/标注用 A。

### Gaps
- OpenAI Skydive 自身的光标窗口配置无法得知（闭源）；二手报道只说光标速度有 Deliberate / Balanced / Fast 三档。— [DataCamp](https://www.datacamp.com/blog/openai-skydive)
- 未实测各方案在 macOS 27 全屏 Space、Stage Manager、Mission Control 下的表现；上述 `collectionBehavior` 组合只是代码所写，没有找到项目方的兼容性测试记录。
- Peekaboo `AgentCursorView` 的运动曲线、cua-driver 的空闲超时具体数值没有逐行读。

---

## 2. 模型驱动的屏幕标注：输出格式、坐标约定、截图回灌问题、「教我点哪里」模式

### Takeaway
最完整的参考是 Freefall 的「draw 行」DSL：标注和 click/type 走**同一条行式指令流**，坐标支持截图像素、0–1000 归一化网格和 `#N` 无障碍元素引用三种，标注能跟随窗口/元素移动，并有独立的「只讲解不操作」Guide 模式。截图回灌有两种对立但都有道理的处理：Freefall 默认**让模型看到自己的画**（指针/HUD 则排除），cua-driver 让覆盖层对外部录屏可见、只在给 agent 截图那一刻排除。

### Cited Findings

**输出格式与坐标**

- 【代码】Freefall draw DSL（Swift 与 Python 双实现互为镜像）：动词 `box/highlight, circle, ellipse, line, arrow, stroke, step, label, card, text, pen, marker, erase, clear, answer`；别名 `rect→box, oval→ellipse, polyline→stroke, highlighter→marker, badge→step, callout→card`；选项 `@id`（同 id 覆盖、`erase @id` 删除）、`color=NAME|#RRGGBB[AA]`、`keep`、`icon=SF Symbol`、`width=N`、`speed=N|slow|normal|fast`、`straight`。— [Draw.swift L1-L33](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Draw.swift#L1-L33)；[draw.py L1-L33](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/draw.py#L1-L33)
- 【代码】Freefall 坐标三选一：① 截图像素（"Coordinates are screenshot pixels like every other line"）；② 0–1000 网格（提示词常量 `GRID_NOTE = "coordinates are on a 0-1000 grid over the attached screenshot: 0 0 is top-left, 1000 1000 bottom-right"`，`space == "norm1000"` 时启用）；③ `#N` = 本轮无障碍元素表里的第 N 个元素，"the client draws on the element's frame, read again when it draws, and the drawing follows it"。— [draw.py L27-L32](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/draw.py#L27-L32)；[prompt.py L149](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/brain/prompt.py#L149)
- 【代码】Freefall 实时语音模型的 `draw(lines)` 工具不让模型写像素，而是写 `circle @"target" 30`、`step 1 @"target" "Type here"`，`@"target"` 是对可见元素的短描述，由 Resolver（AX 树 → grounding 模型）解析成坐标；提示词明写 "Never write pixel coordinates"。— [live/agent.py L37-L57](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/live/agent.py#L37-L57)
- 【代码】Freefall 限额：同屏最多 24 个标注、`keep` 的最多 8 个；未 keep 的 6.0 s 后淡出；label/text ≤120 字符、card ≤600、answer ≤4000；stroke 2–48 点、ink ≤64 段；线宽 ≤24 pt；ink 速度 50–4000 pt/s（预设 slow 300 / normal 700 / fast 1600）。— [Draw.swift L72-L84](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Draw.swift#L72-L84)
- 【代码】Freefall 标注层的安全规则：文字若在向用户索要密码/验证码（正则 `_ASKS_SECRET`）则拒画（注释："a drawing that did could pass for a system prompt"）；card/answer 里的 Markdown 链接降为纯文本（"nothing on the overlay opens a page in one click"）；拒用 `apple.logo` 图标；颜色 alpha 不得低于 `0x40`；密码框上不画（错误码 `draw_secure_field`）。— [draw.py L104-L132](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/draw.py#L104-L132)；[ClientSession.swift L1118-L1156](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/ClientSession.swift#L1118-L1156)
- 【代码】Freefall `DrawPanel`：每块显示器一个，level 为 `screenSaver - 1`（比指针层低一级），同样的 click-through 与 `collectionBehavior`；只有指针落在某个标注上时才接收鼠标（悬停出现关闭按钮）；`FirstClickHostingView.acceptsFirstMouse = true`；每 0.125 s 追踪一次被标注的窗口/元素位置。— [DrawOverlay.swift L200-L330](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/DrawOverlay.swift#L200-L330)
- 【代码】clicky 的指向协议：让模型在回复**末尾**追加 `[POINT:x,y:label]` 或 `[POINT:none]`，多屏时 `[POINT:x,y:label:screenN]`；坐标是截图像素（截图标注了像素尺寸，原点左上）；解析正则 `\[POINT:(?:none|(\d+)\s*,\s*(\d+)(?::([^\]:\s][^\]:]*?))?(?::screen(\d+))?)\]\s*$`；该标签在朗读与历史记录中被剥掉。— [CompanionManager.swift L560-L580, L782-L800](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/CompanionManager.swift#L560-L580)
- 【代码】clicky 坐标换算：截图像素 → 按 `displayWidth/screenshotWidth` 缩放到显示器点 → `appKitY = displayHeight - y` 翻转 → 加 `displayFrame.origin` 得全局坐标；先把坐标 clamp 到截图范围；截图最长边固定 1280 px。— [CompanionManager.swift L636-L672](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/CompanionManager.swift#L636-L672)；[CompanionScreenCaptureUtility.swift L81-L94](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/CompanionScreenCaptureUtility.swift#L81-L94)
- 【代码】MiniSkydive 也用行式动词：`pen X1 Y1 X2 Y2 ... [color=...] [width=N] [ttl=MS]`、`marker`、`label`、`caption`、`circle`、`clear`，并把模型常写的同义词归一（`draw/line/polyline/curve→pen`，`highlight→marker`，`annotate→label`，`subtitle→caption`）；渲染用 Metal（`SkydiveMetalInk.swift`）。— [actions/parser.py L18-L33](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/src/skydive_agent/actions/parser.py#L18-L33)；[agent/prompts.py L31](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/src/skydive_agent/agent/prompts.py#L31)

**截图回灌（覆盖层对用户可见、对模型不可见）**

- 【代码】Freefall 分层处理：指针/pill 层 `sharingType = .none`，且截图过滤器再按窗口号显式排除一次（属性注释 "Window numbers to exclude from capture by id (belt and braces)"）；标注层默认 `visibleToModel = true`（"Frames sent to the model include the drawings (default on)"），设置里有 "Let the model see its drawings" 开关，切换时同时改 `sharingType`（`.readOnly`/`.none`）并更新过滤器。过滤器实现：`SCContentFilter(display:excludingApplications:[自身] exceptingWindows:[标注窗口])` 或 `SCContentFilter(display:excludingWindows:)`。— [Capture.swift L417-L430](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/Capture.swift#L417-L430)；[DrawOverlay.swift L255-L296](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/DrawOverlay.swift#L255-L296)；[Overlay.swift L258-L269](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Overlay.swift#L258-L269)
- 【代码】Freefall 截图流 `showsCursor = true`（系统真实指针进帧）。— [Capture.swift L203-L214](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/Capture.swift#L203-L214)
- 【代码注释】cua-driver `capture_exclusion` 模块的语义：排除只作用于「Driver 自己给 agent 的截图」，外部录屏与 Driver 的录制功能继续能看到光标，"no adapter may exclude the overlay from capture permanently"；同一时刻只允许一次排除（全局互斥），每次排除后恰好恢复一次（即使截图失败或 panic）；结果必须如实报告 `excluded / not_excluded(reason)`；还有「残留检查」——若截图里仍有覆盖层像素，用覆盖层下方最后看到的桌面像素修补（`Repaired`）或报告 `Residual`。理由："after a click the cursor rests on the target, so a capture would bake the arrow and the pill over the very label the agent is trying to read."— [capture_exclusion.rs L4-L60](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cursor-overlay/src/capture_exclusion.rs#L4-L60)
- 【代码】clicky 没用 `sharingType`，而是截图时按 bundle identifier 找出自家所有窗口，用 `SCContentFilter(display:excludingWindows: ownAppWindows)` 排除。— [CompanionScreenCaptureUtility.swift L42-L81](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/CompanionScreenCaptureUtility.swift#L42-L81)
- 【代码】MiniSkydive 的画布、字幕、工具栏面板默认 `sharingType = .readOnly`（进截图），由 `OverlayCoordinator` 统一切换模式。— [OverlayCoordinator.swift L77-L78, L189-L191](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/app/Sources/MiniSkydiveKit/Overlay/OverlayCoordinator.swift#L77-L78)
- 【Apple 论坛】有开发者报告 macOS 15.4+ 上 `NSWindowSharingNone` 的窗口仍被 ScreenCaptureKit 捕获；Apple DTS 工程师的被采纳回复是 "At this time there are no public APIs for preventing screen capture."，未确认也未解释该行为变化。— [Apple Developer Forums #792152](https://developer.apple.com/forums/thread/792152)
- 【代码注释】cua-driver 的注释从反方向描述了同类不确定性：macOS Tahoe 上覆盖层可能「屏幕上可见但进程内显示器录制里缺失」，所以它显式设 `sharingType = readOnly`。— [overlay.rs L999-L1004](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs#L999-L1004)

**「教我 / 指给我看」模式**

- 【代码】Freefall 有第四种输入模式 `guide`："Explain, point and draw; never act. The executor refuses every acting command in this mode (Command.isGuideSafe) and posts no OS event."；Guide 模式下的墨迹与指向停留 6 秒后淡出（`guideInkSeconds = 6.0`）。— [Protocol.swift L98-L105](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Protocol.swift#L98-L105)；[BuddyModel.swift L90-L91](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/BuddyModel.swift#L90-L91)
- 【代码】clicky 整个产品就是「只指不点」：光标飞到目标、弹出气泡、再飞回；提示词要求 "err on the side of pointing rather than not pointing"。— [CompanionManager.swift L560-L566](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/CompanionManager.swift#L560-L566)
- 【代码】benson 的事件 tap 里有一条「非阻塞地观察用户真实点击」的分支，供 Interactive Guide Mode 判断用户是否按指引点了（`onUserClickObserved`）；其安全风险结构体还带 `targetRect`，用于在执行前把目标框高亮（"Visual Pre-Flight Spotlight"）。— [InputInjector.swift L660-L668](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Hands/InputInjector.swift#L660-L668)；[SafetyGate.swift L5-L13](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Security/SafetyGate.swift#L5-L13)
- 【二手报道】Skydive 在「引导而非操作」时在屏幕上放指针、图画和注释，可用屏幕文字回复并改颜色，用户可让它清除或点角上的 X 关闭。— [DataCamp](https://www.datacamp.com/blog/openai-skydive)；演示中在 Photo Booth 画面上叠分数与说明、叠菜谱。— [MacStories](https://www.macstories.net/stories/openais-skydive-redefines-computer-use-again/)

### Inferences
- 「行式 DSL + 与动作同流」比 JSON tool call 更适合实时：模型边生成边可执行/可渲染，且解析器容错（别名、逗号/空格分隔）。Freefall 与 MiniSkydive 独立收敛到同一形态，可信度高。
- 元素引用（`#N` 或 `@"描述"`）比裸坐标稳：标注能随窗口滚动/移动而跟随，也避免模型坐标漂移；但需要 AX 表或 grounding 模型兜底。
- 是否让模型看到自己的标注没有唯一答案：让模型看到才能自我纠错（画歪了能改），但指针/HUD/确认条必须排除，否则会遮住目标文字、甚至让确认内容泄进模型上下文（Freefall 在代码里专门处理了 pill 进帧的情形）。
- `sharingType = .none` 在新系统上是否仍对 ScreenCaptureKit 生效存在相互矛盾的证据；Freefall、clicky、cua 都另有「按窗口号/应用显式过滤」的路径，说明**不能只依赖 `sharingType`**。本项目现状只靠 `sharingType = .none`，应补一条 `SCContentFilter` 排除。

### Gaps
- 没有找到任何开源项目对「模型看到自己的标注后是否更准/更乱」做的量化评测。
- `sharingType = .none` 在 macOS 26/27 上对 ScreenCaptureKit 的实际行为未做本机实验，仅有论坛报告与代码注释两类间接证据。
- Valen-Team/open-skydive（README 自称支持 "Steer and annotate"）克隆未完成，未读其标注实现。

---

## 3. 悬浮 HUD / orb / 命令栏：不抢焦点的面板、全局热键、状态显示

### Takeaway
通用配方是：app 设为 `.accessory`，状态用 `[.borderless, .nonactivatingPanel]` 面板显示，全局「召唤」热键用 Carbon `RegisterEventHotKey`（不需要任何权限、能拿到按下和抬起），而「单个修饰键按住说话」必须用 listen-only `CGEventTap`。没有项目把 orb 做成独立的固定悬浮球——Freefall 把状态 pill 挂在 agent 光标下面，benson 用顶部 pill/刘海栏。

### Cited Findings

- 【代码】Freefall 入口 `app.setActivationPolicy(.accessory)`（无 Dock 图标、不成为前台 app）。— [main.swift L538-L546](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallApp/main.swift#L538-L546)
- 【代码】Freefall 状态机 `BuddyState`：`idle, listening, thinking, working, waiting, paused, error, done`，由 brain 发来的标签字符串（"Listening" / "Thinking" / "Working" / "Paused" / "Waiting for you"）映射。— [Theme.swift L120-L132](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Theme.swift#L120-L132)
- 【代码】Freefall 把 HUD 画在光标覆盖层里：buddy（带麦克风电平）、语音气泡（264×140，靠屏幕右缘时翻到左侧）、pill（居中于 buddy 下方 22 pt）；气泡有 `say`（agent 说的）与 `transcript`（用户语音转写）两种样式；错误文案限 40 字符且不在词中间截断。— [Overlay.swift L60-L120](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Overlay.swift#L60-L120)；[BuddyModel.swift L112-L116](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/BuddyModel.swift#L112-L116)
- 【代码】Freefall 命令框（打字入口）是另一个面板：`NSPanel`，`styleMask = [.titled, .closable, .fullSizeContentView]`、标题栏透明，`level = .floating`，`hidesOnDeactivate = false`，`collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]`，出现在**鼠标所在屏**并在 resize 时 clamp 进 `visibleFrame`。— [main.swift L236-L262](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallApp/main.swift#L236-L262)
- 【代码】Freefall 全局热键：Carbon `InstallEventHandler` 同时订阅 `kEventHotKeyPressed` 与 `kEventHotKeyReleased`（一个热键即可做 push-to-talk），`RegisterEventHotKey(keyCode, modifiers, EventHotKeyID(signature: 0x46464C4C, id:), GetApplicationEventTarget(), 0, &ref)`；`registered = (status == noErr)`，用来发现「别的 app 已注册同一组合」。— [main.swift L493-L530](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallApp/main.swift#L493-L530)
- 【代码】Freefall 默认键位及其理由：按住说话 ⌃Space；打开命令框 ⇧⌘Space，注释说明 "Not ⌃⇧Space (the talk shortcut where macOS holds ⌃Space for input sources), not ⌃⌥ (the VoiceOver keys), and none of macOS's own Space shortcuts"。— [Shortcuts.swift L57-L62](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Shortcuts.swift#L57-L62)
- 【代码】Freefall 会**主动探测 ⌃Space 是否被 macOS 输入法切换占用**：读系统的 symbolic hot keys 里「切换输入源」的快捷键，并数 `com.apple.HIToolbox` 的 `AppleEnabledInputSources` 中的键盘布局/输入法个数（表情面板、长按重音不算）；当键盘源 > 1 且该系统快捷键等于 ⌃Space 时（`holds(...)`），从未自选过快捷键的用户默认改用 ⌃⇧Space（`fallbackTalk`）。— [Shortcuts.swift L152-L168](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Shortcuts.swift#L152-L168)
- 【二手报道】Skydive 默认启动快捷键同样是 Control + Space，该文建议换成别处没用到的组合；面板是屏幕顶部居中的小窗；⌘D 在语音与打字间切换。— [DataCamp](https://www.datacamp.com/blog/openai-skydive)；MacStories 则描述为 "a blue orb floating on-screen"。— [MacStories](https://www.macstories.net/stories/openais-skydive-redefines-computer-use-again/)
- 【代码】clicky 的 push-to-talk 用 listen-only `CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly)` 监听 `flagsChanged/keyDown/keyUp`，因为快捷键是纯修饰键组合（ctrl + option）；回调里处理 `tapDisabledByTimeout/tapDisabledByUserInput` 重新启用；`start()` 幂等（注释：权限轮询每几秒调一次，重启 tap 会在按住时把状态清掉）。— [GlobalPushToTalkShortcutMonitor.swift L30-L130](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/GlobalPushToTalkShortcutMonitor.swift#L30-L130)
- 【代码】clicky 菜单栏面板 `[.borderless, .nonactivatingPanel]`、`level = .floating`、`[.canJoinAllSpaces, .fullScreenAuxiliary]`，用 `NSEvent.addGlobalMonitorForEvents` 实现点外部关闭；回复气泡面板 `level = .statusBar`、click-through。— [MenuBarPanelManager.swift L157-L169, L209](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/MenuBarPanelManager.swift#L157-L169)；[CompanionResponseOverlay.swift L82-L93](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/CompanionResponseOverlay.swift#L82-L93)
- 【代码】benson 状态 pill：`[.borderless, .nonactivatingPanel]`，`level = statusBar + 1`，`collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]`，`hidesOnDeactivate = false`；`sharingType` 随「Stealth on Screen Share」开关在 `.none/.readOnly` 间切换，**打字时强制 `.none`**；`canBecomeKey` 只在需要键盘输入时为 true。— [StatusPillController.swift L1054-L1065, L391-L397, L22](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/UI/StatusPillController.swift#L1054-L1065)
- 【README 声明】benson 的 pill 只显示它在做什么（如 "Opening YouTube"），"never shows your words"。— [benson README](https://github.com/kenveroworks/benson/blob/7db3641638/README.md)
- 【代码】benson 命令栏热键走 Carbon `RegisterEventHotKey`；push-to-talk 走事件 tap 的 `flagsChanged` 边沿检测，可选右 Option / 右 Cmd+Option / Fn。— [InputInjector.swift L439, L668-L700](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Hands/InputInjector.swift#L668-L700)
- 【代码】Mars-CRM-Agent/OpenSkydive 的「语音键」：单个修饰键，**轻点**打开命令栏并开始听、再点结束并发送，**按住**则说到松开为止；用 listen-only **HID** 级 tap（`.cghidEventTap`），注释说这样能在 macOS 处理 Fn/🌐 之前看到它；拿不到 tap 时退回 `NSEvent` 全局监视器；默认左 Control（"every keyboard sends it, while many external keyboards keep Fn to themselves"）。— [VoiceKey.swift L1-L20, L115](https://github.com/Mars-CRM-Agent/OpenSkydive/blob/04c7fa704b/app/Sources/OpenSkydive/VoiceKey.swift#L1-L20)
- 【代码注释】localdive（Python/PyObjC）用 ctypes 直接调 Carbon 热键："Shortcuts on macOS: the hot keys of Carbon. They need no permission."— [hotkeys/macos.py L1](https://github.com/EschatiaLabs/localdive/blob/972af72863/src/localdive/hotkeys/macos.py#L1)
- 【代码】Freefall 对无障碍用户的照顾：确认请求用 `Announcer` 朗读（VoiceOver）；命令框设 `setAccessibilityLabel`；动效遵循 `accessibilityDisplayShouldReduceMotion`、对比度与透明度偏好。— [BuddyModel.swift L192-L196](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/BuddyModel.swift#L192-L196)；[Theme.swift L78, L114-L115](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Theme.swift#L78)

### Inferences
- 三种全局输入机制的分工很清晰：Carbon 热键（零权限、可靠、有按下/抬起，但必须含非修饰键）→ 召唤与 push-to-talk；`CGEventTap` listen-only（需要 Accessibility 或 Input Monitoring）→ 纯修饰键 PTT 和接管检测；`NSEvent` 全局监视器 → 降级兜底。一个产品通常三者都要。
- ⌃Space 与 macOS「切换输入法」默认快捷键冲突，对中文用户是高概率问题——Skydive 默认 ⌃Space 并提醒换键，Freefall 则在代码里探测冲突并自动回退。面向中文用户应默认其他组合、照搬 Freefall 的探测逻辑，或像 Mars-CRM 那样用单修饰键轻点/按住。
- HUD 面板在「用户打字时」应从截图中排除（benson 的做法），否则用户输入的草稿会进模型帧。
- 把状态显示挂在 agent 光标旁（Freefall）能让用户视线不离开操作点；Skydive 的 orb/顶部面板是固定位置。两者不冲突，但固定 orb 的开源参考实现基本没有。

### Gaps
- 没有找到与 Skydive「蓝色悬浮 orb」形态一致的开源实现；orb 的状态动画（听/想/做）只能参考 Freefall 的 `BuddyViews.swift`，本次未逐行读。
- cua 的 `spaces-notch-swift/NotchPanel.swift`（刘海面板）只在文件清单中看到，未读。
- 各项目的实时字幕（live caption）渲染细节只读了 Freefall 的气泡与 MiniSkydive 的文件名（`SkydiveCaptions.swift`），未深入。

---

## 4. 语音：流式识别器选型、VAD、按住说话 vs 常开麦、barge-in、在话没说完时就行动

### Takeaway
三类路线并存：① 语音直进实时多模态模型（OpenAI Realtime / Gemini Live，barge-in 由服务端 VAD 完成，最接近 Skydive）；② 本地 STT + 文本模型，其中**中文首选 sherpa-onnx 的 SenseVoice-Small（离线、按停顿出字）或流式 zipformer 中英模型**，英文首选 Parakeet；③ Apple `SpeechAnalyzer`（macOS 26+）作为零下载兜底。被调研仓库里**没有一个用 WhisperKit**。「没说完就开工」靠的是对 partial transcript 做一次廉价的「是否已构成完整指令」判定。未找到任何可靠的 Mac 上中文流式识别延迟基准。

### Cited Findings

**识别器选型（按仓库）**

- 【代码】对本次克隆的 40 余个仓库 grep：`WhisperKit` 命中 0 个仓库；`sherpa` 命中 localdive、Mars-CRM、MiniSkydive、deepseek-harness 等；`SpeechAnalyzer|SpeechTranscriber` 命中 benson、nafisfaysal/OpenSkydive、Mars-CRM、Nexting-ai；`FluidAudio|parakeet` 命中 benson、freefall 系、Steelman-Labs、jasonkneen/openclicky 等。（本地 grep 结果；各仓库链接见综合节表格）— [freefall](https://github.com/walidboulanouar/freefall)、[benson](https://github.com/kenveroworks/benson)、[localdive](https://github.com/EschatiaLabs/localdive)
- 【代码】Freefall 的 STT 可插拔：`openai:<model>`（如 `gpt-4o-mini-transcribe`）、`groq:`、`gemini:`、`whisper-local`（本机 whisper.cpp / faster-whisper 服务，仅回环地址）、`deepseek:asr`（单次 ≤120 s）、以及本机模型 `parakeet:v3`、`canary:180m-flash`、`whisper:small`、`whisper:turbo`（经 onnx-asr 在 CPU 上跑 ONNX Runtime，`THREADS = 4`，注释："more is slower for Parakeet on the machines measured"；模型文件按 SHA-256 校验）。— [audio/stt.py L1-L18](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/stt.py#L1-L18)；[audio/local_speech.py L1-L33](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/local_speech.py#L1-L33)
- 【代码】Freefall 按住说话的降级链：`configured → downloadedLocal → appleOnDevice → setUp`；最后一级是 Apple 语音识别且**始终** `requiresOnDeviceRecognition`，设备端不支持的语言绝不改发 Apple 服务器；首次启用时提示一次。客户端录 24 kHz 单声道 PCM16，20–40 ms 分块（默认 40 ms），回退用的录音上限 120 s。— [OnDeviceSpeech.swift L5-L48](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/OnDeviceSpeech.swift#L5-L48)；[Audio.swift L43-L52](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/Audio.swift#L43-L52)
- 【代码】benson 的 `SpeechAnalyzer` 用法（`@available(macOS 26.0, *)`）：`SpeechTranscriber(locale:, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [.audioTimeRange])`；用 `AssetInventory.reserve(locale:)` / `assetInstallationRequest(supporting:)` 装模型；用 `SpeechAnalyzer.bestAvailableAudioFormat` 取目标格式，麦克风 tap 格式变化（AEC 开关、蓝牙 HFP 切换）时在锁内重建 `AVAudioConverter`，全程不碰 `@MainActor`。— [ModernSpeechEngine.swift L10-L75, L159-L177](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/ModernSpeechEngine.swift#L10-L75)
- 【代码】nafisfaysal/OpenSkydive：`SpeechTranscriber(... reportingOptions: [.volatileResults, .fastResults])`，先用 `SpeechTranscriber.supportedLocale(equivalentTo:)` 校验语言；旧路径 `SFSpeech` 设 `shouldReportPartialResults = true`、`requiresOnDeviceRecognition = true`。— [SpeechSource.swift L49-L50, L191-L197](https://github.com/nafisfaysal/OpenSkydive/blob/cbc92f4fd0/Sources/OpenSkydive/SpeechSource.swift#L191-L197)
- 【代码】Mars-CRM-Agent/OpenSkydive 用的是 `DictationTranscriber(locale:, contentHints: [.shortForm], transcriptionOptions: [.punctuation], reportingOptions: [.volatileResults, .frequentFinalization])`，`SpeechAnalyzer(... options: .init(priority: .userInitiated, modelRetention: .lingering))`（注释：模型在一次录音后保持加载，下一次立刻开始）。— [AppleASR.swift L36-L60](https://github.com/Mars-CRM-Agent/OpenSkydive/blob/04c7fa704b/app/Sources/OpenSkydive/AppleASR.swift#L36-L60)
- 【代码】clicky：首选 AssemblyAI 流式 websocket（`wss://streaming.assemblyai.com/v3/ws`，客户端向自家 Cloudflare Worker 换短期 token，真实 key 不出服务器），回退 OpenAI 音频转写、再回退 Apple `SFSpeechRecognizer`。— [AssemblyAIStreamingTranscriptionProvider.swift L19-L24, L111](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/AssemblyAIStreamingTranscriptionProvider.swift#L19-L24)；[BuddyTranscriptionProvider.swift L34-L82](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/BuddyTranscriptionProvider.swift#L34-L82)

**中文相关证据**

- 【代码中的产品文案，非实测】Mars-CRM 的 sherpa-onnx 模型目录：`x-asr-zh-en`（160 ms 分块的流式 zipformer transducer，中英混说、带标点，int8，约 134 MB）标为 "Best for Chinese and English" 且 `recommended: true`；`sense-voice`（SenseVoice Small，中/英/粤/日/韩，带标点，约 166 MB，"the text appears after each pause"）标为 "Most accurate for Chinese"；`zipformer-zh-14m` 标 "Smallest"（仅中文、无标点）；Whisper large-v3 turbo 约 564 MB 标 "Most languages"、速度评 3/5。— [src/voice/catalog.js L41-L72](https://github.com/Mars-CRM-Agent/OpenSkydive/blob/04c7fa704b/src/voice/catalog.js#L41-L72)
- 【代码】MiniSkydive（南大团队）内置本地 ASR 就是 sherpa-onnx 的 SenseVoice-Small int8（`sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`），下载源首选 `hf-mirror.com`；类 docstring 自称 "~20ms partial"（**声明，未见测量**）；也支持远程 OpenAI 兼容 HTTP/WS 端点（包 docstring 提到 Qwen3-ASR-1.7B 服务）。— [audio/asr.py L1, L25-L26, L120-L121](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/src/skydive_agent/audio/asr.py#L120-L121)
- 【代码】localdive 的模型目录：SenseVoice small int8（zh en ja ko yue，许可证标注 "Custom, see the FunAudioLLM/SenseVoiceSmall model card"）；Parakeet TDT 0.6B v3 标注为 25 种欧洲语言（列表中**没有中文**，CC-BY-4.0，约 488 MB）；Whisper tiny/base；Moonshine tiny（英文，约 30 MB）；GigaAM v4（俄/英）。— [voice/models.py L60-L125](https://github.com/EschatiaLabs/localdive/blob/972af72863/src/localdive/voice/models.py#L60-L125)
- 【博客】`SpeechAnalyzer` 随 macOS 26 / iOS 26 提供；发布时支持粤语、中文、英、法、德、意、日、韩、葡、西；第三方测试称英文速度约为 Whisper Small 的 3 倍、比 Whisper Large V3 快 2.2 倍（2025-06 的一次测试）；该文未给绝对延迟数字，也未给 locale 代码。`DictationTranscriber` 是另一类，语言/模型/设备覆盖与旧的设备端 `SFSpeechRecognizer` 相同，优点是用户不必为该语言开启 Siri 或键盘听写。— [addpipe 博客](https://blog.addpipe.com/apple-speechanalyzer-api/)
- 【厂商声明，经搜索摘要转述】SenseVoice-Small 模型卡称处理 10 秒音频约 70 ms、比 Whisper-Large 快 15 倍（非流式）。— [FunAudioLLM/SenseVoiceSmall](https://huggingface.co/FunAudioLLM/SenseVoiceSmall)

**VAD 与端点判定**

- 【代码】Freefall `EnergyVAD`（纯 Python 能量门限）：高于自适应噪声底 `margin_db = 12` 且高于 `min_db = -45` dBFS 才算有声；`start_ms = 90` 开启；`hangover_ms = 500` 静音后关闭；`max_utterance_s = 20`；「噪声逃逸」：语音后声音比最响处低 ≥10 dB 且 750 ms 内波动 ≤6 dB 视为稳态噪声而结束。注释记录了一次实测结论："A shorter hangover was measured and dropped: below 500 ms it cut off words said after a short pause"。— [audio/vad.py L1-L52](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/vad.py#L1-L52)
- 【代码】benson：Silero VAD 经 `FluidAudio.VadManager` 跑 CoreML（`defaultThreshold: 0.32`、`computeUnits: .cpuOnly`、`minSpeechDuration: 0.08`、`minSilenceDuration: 0.0`——注释说端点静音计时由上层负责，避免再叠 768–1024 ms 的 Silero 尾延；按 4096 样本分块；状态用 `OSAllocatedUnfairLock` 暴露，实时音频回调不阻塞、不碰主 actor）；未下载时退回 RMS 迟滞 VAD。— [SileroVADController.swift L8-L14, L389-L397](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/SileroVADController.swift#L389-L397)
- 【代码】benson 可选「Smart Turn v3.2」CoreML 语义/韵律端点检测（来自 `pipecat-ai/smart-turn-v3`，约 16 MB，BSD-2）：输入最近 8 秒 16 kHz 音频，输出「说完了」的概率，阈值 0.5；默认关闭、不静默下载、失败时回退到静音计时器。— [SmartTurnController.swift L6-L18](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/SmartTurnController.swift#L6-L18)
- 【代码】MiniSkydive `VADConfig`：默认 Silero ONNX（不依赖 PyTorch），`silero_threshold = 0.5`、`frame_ms = 30`、`start_ms = 90`、`hangover_ms = 450`、`speech_dbfs = -38`（Silero 概率与能量门同时满足才算有声）；流式 partial：`partial_min_ms = 300`、`partial_interval_ms = 250`。— [config.py L109-L121](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/src/skydive_agent/config.py#L109-L121)；[audio/vad.py L250](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/src/skydive_agent/audio/vad.py#L250)
- 【代码】localdive 用 sherpa-onnx 自带的 `SileroVadModelConfig(threshold=…, min_silence_duration=0.1)`。— [voice/vad.py L25-L28](https://github.com/EschatiaLabs/localdive/blob/972af72863/src/localdive/voice/vad.py#L25-L28)

**话没说完就行动（partial → intent）**

- 【代码】Freefall `VoicePipeline`：说话期间每 `partial_every_s = 1.0` s 把「到目前为止的音频」转写一次；partial 至少 `min_words_for_intent = 4` 个词时，向廉价的 decider 模型一次问两个问题——`addressed_to_agent`（是不是在对 agent 说）与 `intent_complete`（"Does it already contain a complete, actionable request (what to do and on what), so an assistant could start acting now without waiting for the rest?"）——取两者概率的较小值，≥ `act_threshold = 0.7` 就触发 `on_intent(partial)` 让 brain 开工；最终转写稍后经 `on_final` 送达以便纠偏；decider 超时 5 s。— [audio/voice.py L1-L9, L26-L35, L77-L104](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/voice.py#L77-L104)
- 【代码】Freefall「提前转写」（`audio/early.py`）：说话人安静 `pause_ms = 250` 后就对已有音频开始转写；若录音随后只以安静收尾，则该结果直接作为答案（松键/hangover 不再额外叠一次转写）；若又开口则丢弃重来。判定「又开口」比判定语音更严（噪声底 + 6 dB）。`stt_early = auto` 时只对本机 STT 启用（云端可能被调用两次）。— [audio/early.py L1-L31, L80-L92](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/early.py#L1-L31)
- 【代码】benson 自带流式小模型 `EarlybirdEngine`（注释称 "Earlybird-29M"）：每 80 ms（1280 样本）出一次增量结果，带逐词置信度（子词概率乘积）与 `minWordConfidence`，供上层决定是否提前执行。— [EarlybirdEngine.swift L6-L36](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/EarlybirdEngine.swift#L6-L36)
- 【二手报道】Skydive："Speech streams to the model as you talk, and Skydive may begin before you finish"；"your voice goes straight into the model as a stream of audio tokens"。— [DataCamp](https://www.datacamp.com/blog/openai-skydive)；[MacStories](https://www.macstories.net/stories/openais-skydive-redefines-computer-use-again/)

**Barge-in（用户开口打断）**

- 【代码】Freefall 常开实时会话（`live/agent.py`）：麦克风 PCM 与屏幕帧同时送进实时模型（Gemini Live / OpenAI Realtime / Qwen），模型的函数调用变成 Freefall 行指令。收到「用户开始说话」活动事件时 `_barge_in()`：取消所有仍在跑的工具调用任务（它们在下一行指令前停下，并回给模型 `"stopped: the user started talking over you"`），若 agent 语音仍在播放则通知客户端丢弃；客户端 `VoicePlayer.flush()` = `node.stop(); node.play()` 清空已排队音频。— [live/agent.py L505-L544, L63](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/live/agent.py#L505-L544)；[LiveSupport.swift L228-L233](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/LiveSupport.swift#L228-L233)
- 【代码】Freefall OpenAI Realtime 后端：单条持久 WebSocket，`turn_detection: {type: "server_vad", silence_duration_ms, interrupt_response: true}`，音频 24 kHz；因 Realtime 无视频输入，每帧屏幕作为单独的 `input_image` 条目，默认 `max_fps = 0.5`，动作后约 2 s 提到 `burst_fps = 2.5`，并删除旧图像条目防止塞满上下文。Gemini Live 用 `START_OF_ACTIVITY_INTERRUPTS`。— [live/openai.py L1-L8, L46-L50, L92-L96](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/live/openai.py#L1-L8)；[providers/gemini_live.py L77](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/providers/gemini_live.py#L77)
- 【代码】Freefall「口头停止」：整句话恰好是停止词（"stop"、"arrête"、"توقف" 等多语言）才算停止，效果等同双击 Esc，并在用户再次开口前拒绝模型的工具调用；"stop the timer" 这类仍是任务。— [audio/utterance.py L1-L13](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/utterance.py#L1-L13)；[live/agent.py L546-L556](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/live/agent.py#L546-L556)
- 【代码】MiniSkydive 的 barge-in 是「软暂停」：`set_soft_pause(True)` 清掉 `_resume_event`，动作派发立即暂停（docstring："without losing KV cache"）；新输入到来时 `stop_current(reason="superseded_by_new_input")` 取代旧任务；用户显式停止后往对话记忆里写一条「不要恢复/重试」的通知。— [agent/runtime.py L552-L600](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/src/skydive_agent/agent/runtime.py#L552-L600)
- 【代码】benson 的 TTS 期间 barge-in 靠硬件回声消除：对 `AVAudioEngine` 的输入/输出节点 `setVoiceProcessingEnabled(true)`（VoiceProcessingIO AEC），**默认关闭**；耳机/蓝牙输出时跳过（没有声学回声，且 VPIO 会劣化 A2DP）；不可用时退回「播报期间静音麦克风」；无 AEC 时截断播报后保留 140 ms 尾部门限防房间回声触发识别。设置文案注明只有 "stop" 或唤醒词能打断，不是任意语音。— [WakeAndSTTManager.swift L2054-L2075](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/WakeAndSTTManager.swift#L2054-L2075)；[DarianTTSPlayer.swift L318-L328, L431-L433](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/DarianTTSPlayer.swift#L318-L328)
- 【代码注释】localdive 自己写了回声消除（`voice/echo.py`）：频域分块自适应滤波器（Soo & Pang 1990），双副本（Ochiai 1977：一份持续学习，另一份只有在消除更多时才被替换），覆盖 0.4 s 历史，用首条回复的前 0.64 s 估计回声延迟——目的是不戴耳机也能边播边听。— [voice/echo.py L1-L36](https://github.com/EschatiaLabs/localdive/blob/972af72863/src/localdive/voice/echo.py#L1-L36)

### Inferences
- 要做到 Skydive 那种「语音直进模型、随时插话」，路线①最省事（服务端 VAD + `interrupt_response`），代价是依赖 OpenAI/Google 的实时 API，且 Realtime 没有视频输入、只能塞静态帧。路线②可完全本地、可换任意文本/视觉模型，但 barge-in、回声消除、端点判定全要自己做。
- 中文场景下，开源项目的一致选择是 sherpa-onnx：要逐字流式用流式 zipformer 中英模型，要准确率用 SenseVoice-Small（但它是整句离线模型，只能「停顿后出字」或做伪流式重复解码）。Parakeet v3 不含中文，面向中文用户不能照搬英文项目的默认值。Apple `SpeechAnalyzer` 支持中文与粤语、零下载，适合当默认兜底。
- 「partial + 一次小模型判定意图是否完整」是通用且模型无关的提前行动方案；阈值（≥4 词、p ≥ 0.7、每 1 s 一次）针对英文按词计，中文需改成按字数/时长。
- 开放麦克风必须解决「这句话是不是对我说的」：Freefall 用 decider 问 `addressed_to_agent`，benson 用唤醒词 + 说话人验证 + 直接称呼判定。按住说话没有这个问题，是最稳的默认。
- 外放场景下不做 AEC 就无法做任意语音打断（agent 自己的声音会触发 VAD）；benson 的折中（默认播报时静音麦、可选 VPIO、耳机时免 AEC）是务实的工程答案。

### Gaps
- **没有找到 Mac 上中文流式识别的可靠延迟/准确率基准**。`SpeechAnalyzer` 的中文表现只有搜索摘要转述的单次 FLEURS 数字（未打开原文核实，故未列入发现）；SenseVoice 的速度是厂商自报；MiniSkydive 的 "~20ms partial" 是 docstring 声明。需要自测。
- `SpeechTranscriber` 当前支持的确切 locale 列表（是否含 `zh_CN`/`zh_TW`/`yue_CN`）未在 Apple 文档原文中核实。
- FunASR 流式 Paraformer、WhisperKit 流式、云端实时 STT（如阿里/讯飞/Deepgram）在本次读到的仓库里没有实现可参考。
- Skydive 的语音打断机制本身（是否有本地 VAD/AEC）无公开技术细节。

---

## 5. 接管检测与停止：区分合成输入与物理输入、阈值、双击 Esc、暂停 vs 中止、安全释放按键

### Takeaway
所有读到的 macOS 项目都用同一招：**给自己发出的每个 CGEvent 写入 `eventSourceUserData` 标签**，再用 **listen-only `CGEventTap`** 观察全局输入，未带标签的就是用户。Freefall 的 `InputArbiter` 是最完整、可单测的参考：点击/按键/滚动/拖拽立即打断，纯鼠标移动需 0.25 s 内 ≥3 个事件（另有针对辅助设备的更宽容档位），Esc 1 秒内两次全停，停止时先把按住的鼠标键拖回按下点再松开、再按相反顺序松开按键，并在进程崩溃时也释放。

### Cited Findings

**标记与监听**

- 【代码】Freefall 发事件：`CGEventSource(stateID: .privateState)`，`source.userData = Freefall.eventTag`（`0x05C7_D1FE`），`source.localEventsSuppressionInterval = 0`（注释："Let our events through right after real user input."）；每个事件再 `setIntegerValueField(.eventSourceUserData, value: tag)`；drive 模式 `post(tap: .cghidEventTap)`，background 模式 `postToPid(pid)` 并手动写入窗口号字段（`CGEventField` 91/92，注释：发给进程的事件跳过了 window server 的命中测试，不写窗口号 AppKit 无法路由点击）。— [EventPoster.swift L37-L92](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/EventPoster.swift#L37-L92)；[Protocol.swift L710](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Protocol.swift#L710)
- 【代码】Freefall 监听：`CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, …)`，掩码含 keyDown/keyUp/flagsChanged、三种 mouseDown、leftMouseUp、mouseMoved、左右拖拽、scrollWheel；挂在主 run loop 的 `.commonModes`；回调里遇到 `tapDisabledByTimeout / tapDisabledByUserInput` 立即 `tapEnable(true)`；"It never modifies or blocks events."；创建失败时报 "cannot create the input tap (grant Accessibility or Input Monitoring)"。— [InputTap.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/InputTap.swift)
- 【代码】同一标签约定出现在：benson（`syntheticEventTag`）、MiniSkydive（`syntheticEventTag`）、nafisfaysal（`MacDesktop.eventTag`）、opendive（`InputDriver.tag`）、Doppio（`Input.tag`）、Peekaboo（`eventSourceUserData: marker`）、open-computer-use 的 LockedUse 实验。— [benson InputInjector.swift L633, L777](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Hands/InputInjector.swift#L633)；[MiniSkydive QuartzActionExecutor.swift L196](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/app/Sources/MiniSkydiveKit/Input/QuartzActionExecutor.swift#L196)；[opendive InputDriver.swift L104](https://github.com/zicojiao/opendive/blob/31e39f9ffc/Sources/DiveKit/Input/InputDriver.swift#L104)；[Doppio Input.swift L30](https://github.com/bigai-nlco/Doppio/blob/88d894023d/mac/Sources/Doppio/Input.swift#L30)；[Peekaboo UIAutomationService+ModifierClick.swift L433-L489](https://github.com/openclaw/Peekaboo/blob/fe9e779220/Core/PeekabooAutomationKit/Sources/PeekabooAutomationKit/Services/UI/UIAutomationService+ModifierClick.swift#L433-L489)

**判定规则与阈值**

- 【代码】Freefall `InputArbiter`（纯逻辑）：带标签事件 → 忽略；Esc → 喂给 `KillSwitch`（两次 keyDown 间隔 ≤ `window = 1.0` s → `.killAll`），单次 Esc 在 agent 忙时算 `.interrupt`；agent 忙时 `keyDown / mouseDown / scroll / mouseDrag / flagsChanged` → 立即 `.interrupt`；`mouseMove` → `moveWindow = 0.25` s 内累计 ≥ `moveThreshold = 3` 个事件才打断；`keyUp / mouseUp` 忽略；agent 不忙时一律忽略。— [Safety.swift L79-L154](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Safety.swift#L79-L154)
- 【代码】Freefall `PointerTolerance` 三档（设置 > Safety）：`sensitive` = 0.25 s 内 2 个移动事件；`standard`（默认）= 0.25 s 内 3 个、不看距离；`assistive` = 0.5 s 内 3 个且直线位移 ≥ 48 pt（为手柄、头控、眼动等会自行漂移抖动的指针设备）。只影响「移动」；点击/按键/滚动/拖拽在任何档位都打断。Background 模式固定用 standard。— [Safety.swift L156-L199](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Safety.swift#L156-L199)
- 【代码】Freefall 按模式决定是否「输入即打断」：注释 "nil = by mode: on for drive and dry-run, off for background"（后台模式下用户本来就在用电脑）。— [ClientSession.swift L37-L38](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/ClientSession.swift#L37-L38)
- 【代码】benson 的鼠标接管条件：未带标签的 `mouseMoved`，且距上一次合成事件 > `humanOverrideMinDelaySeconds = 0.035` s，且离上一次合成落点 > `humanOverrideMinDistance = 65` pt；空闲时的 mouseMoved 走一条只读一次 unfair lock 的快路径；tap 跑在独立的 `userInteractive` 线程自己的 run loop 上。— [InputInjector.swift L156-L157, L302-L304, L584-L645](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Hands/InputInjector.swift#L584-L645)
- 【代码】nafisfaysal/OpenSkydive 用 `NSEvent.addGlobalMonitorForEvents`（mouseMoved、左右键按下、滚轮、拖拽；有 AX 权限时加 keyDown）：忽略带标签事件与 `|deltaX| + |deltaY| < 1.5` 的微动；有待确认项时任何非移动事件直接 `stop()`，否则 `takeover()`；只在任务或语音会话进行时才装监视器；屏幕休眠/会话失活也触发处理。— [WindowController.swift L244-L275](https://github.com/nafisfaysal/OpenSkydive/blob/cbc92f4fd0/Sources/OpenSkydive/WindowController.swift#L244-L275)
- 【Issue + 代码】Freefall #371：Karabiner-Elements 运行时，任务一切换前台 app 就自停，因为键盘重映射器在前台 app 变化时会发出**不带标签**的 `flagsChanged`。修复体现在代码里：只比较设备无关的修饰位（caps/shift/control/option/command/fn，去掉左右侧与合并位），`flagsChanged` 的修饰状态与上次相同则忽略。— [freefall issue #371](https://github.com/walidboulanouar/freefall/issues/371)；[InputTap.swift L51-L57](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/InputTap.swift#L51-L57)；[Safety.swift L128-L132](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Safety.swift#L128-L132)

**停止、暂停与释放**

- 【代码】Freefall `halt(nack:)`：清空指令队列、取消预览、换一个新的 `generation`（让在途结果失效）、在输入队列上同步 `releaseAll()`，然后向 brain 发 `input.nack`，带 `scope`（`userInput` / `escape`）、被取消的指令 id 列表、被释放的键名列表；`userInput` 时置 `takeoverPending`；`escape` 时还 `voice.flush()`（掐掉语音）并清屏上墨迹。`.killAll` 后 overlay 显示 "Stopped"（`paused` 态）。— [ClientSession.swift L1349-L1389](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/ClientSession.swift#L1349-L1389)
- 【代码】Freefall `releaseAll`：先处理鼠标键——**先发一个 `mouseDrag` 回到按下点，再在该点 `mouseUp`**（注释："a button fires where it is released"），然后按**相反的按下顺序**逐个 `keyUp`；drive 模式下按键可能是发给特定进程的，释放也发到同一目标。— [EventPlan.swift L193-L212](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/EventPlan.swift#L193-L212)；[Executor.swift L1028-L1050](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/Executor.swift#L1028-L1050)
- 【代码】Freefall 崩溃保护：`atexit` 与 `SIGINT/SIGTERM/SIGHUP` 处理器里都调用 `executor.releaseAll()`，再恢复默认信号处理并重新 raise。— [ClientSession.swift L1391-L1402](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/ClientSession.swift#L1391-L1402)
- 【代码】Freefall 另有「过期目标」保护：指令所依据的帧若已超过 `staleMs = 1500` ms，且其后目标点 48 px 半径内有画面变化，则丢弃该指令。— [Safety.swift L201-L246](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Safety.swift#L201-L246)
- 【代码】Freefall 用文件锁保证同一台机器同一时刻只有一个 agent 在操作（`~/.freefall/acting.lock`，`flock`），避免两个 agent 抢屏幕，也防止模型往终端里敲命令再起一个 agent。— [safety/acting.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/safety/acting.py)
- 【设计文档】DSH 的 helper 维护「按住的键/按钮账本」，在记录它的锁内拒绝冲突的按下；释放类操作永不被拒绝、永不等待（"a release must never be held back"）；桌面操作队列里会确认「用户输入间隙」。— [DSH 架构笔记](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/.agents/notes/archived/architecture/2026-12-09-cua-animations-animator-process.md)
- 【二手报道】Skydive：移动鼠标即拿回控制，OpenAI 表示始终把用户输入置于 agent 输入之前；停止方式为 Stop 按钮、1 秒内按两次 Esc、或再按一次启动快捷键；若光标正在 Skydive 文本框里闪烁应改用 Stop（Esc 会清掉草稿）。OpenAI 帮助文档与公告表述有出入：帮助文档称移动鼠标 "can pause Skydive, but some actions may continue"；用户停手后 Skydive 可能重新接管指针。— [DataCamp](https://www.datacamp.com/blog/openai-skydive)

### Inferences
- Skydive 的「Esc 两次、1 秒内」与 Freefall `KillSwitch(window: 1.0)` 完全一致，可直接照搬；单次 Esc 留给「打断当前步骤 / 停止播报 / 清除标注」。
- 「暂停」与「中止」应是两个不同的结果：鼠标移动 → 暂停并把被取消的指令、已释放的键回报给模型（Freefall 的 `input.nack`），让模型知道世界状态变了；双击 Esc/Stop → 终止并在对话里写明「不要恢复」（MiniSkydive 的做法）。Skydive 帮助文档的措辞（"can pause… some actions may continue"）说明官方实现也是暂停语义。
- 纯「事件计数」阈值（Freefall）对触控板轻碰友好，「距离阈值」（benson 65 pt、Freefall assistive 48 pt）对漂移设备友好；最稳的是两者结合并做成可调档位。后台模式下（agent 不动真实指针）不应把鼠标移动当接管。
- 仅靠 `eventSourceUserData` 不够：第三方重映射器（Karabiner、可能还有输入法切换器、BetterTouchTool）会注入不带标签的合成事件，必须对「无状态变化的 flagsChanged」等噪声做去抖。
- 输入监听与事件发送最好放在持有 Accessibility 授权的 helper 进程里，覆盖层进程不需要任何权限（DSH 的拆法），这样改动画不必重签 helper。

### Gaps
- 没有在已读代码中确认有人用 `CGEventSource` 的 state ID / `secondsSinceLastEventType(.hidSystemState)` 来区分物理输入；open-computer-use 的 `InputSimulation.swift` 等文件对相关关键词有命中但未读。
- 后台模式（`postToPid`）下「用户正在同一个 app 里操作」的冲突如何处理，Freefall 的 issue #1297、#1051 显示仍有未解决问题，未深入。— [freefall issues](https://github.com/walidboulanouar/freefall/issues/1051)
- Skydive「停手后重新接管指针」的判定条件（空闲多久）无公开数据；Freefall 有 `idleFor(now:)` 但未追踪其使用处。

---

## 6. 高风险动作的确认 UX：倒计时 / 按住确认，以及风险如何被识别

### Takeaway
风险识别普遍是**规则优先 + 小模型打分 + 目标元素名兜底**的三层结构，不依赖主模型自报。UX 有两种相反的默认：Freefall 是「必须批准，超时视为拒绝」（60 s 倒计时），benson 对发消息/打开链接采用「3 秒倒计时后自动继续，除非取消」——后者才是 Skydive「暂停几秒供检查」的形态。Freefall 另外做了一整套「agent 不能自己点掉确认框」的防护，值得照搬。

### Cited Findings

- 【代码注释】Freefall `SafetyGate` 检查顺序：① 硬拒绝（危险 shell 文本、往终端敲 `sudo`、带关闭检查参数启动 Freefall 自身）；② 必确认规则（删除文件/退出 app/关窗口或标签页的组合键、发送快捷键、**含换行的输入文本**——中途按下 Return 可能把消息发出去）；③ 对有副作用的指令让 decider 模型打 `risk` 分（带超时，慢或失败时用离线启发式），问题只针对不可逆高风险动作：发消息/邮件、删除、购买付款、输入凭据；④ 兜底：**目标元素自身名字是风险词**（按钮 "Delete selected"、"Send"、"Submit"、"Pay"）即使分数低也要问，因为 "the decider's score for the same press varies from call to call"；对话框里文字有风险的按钮也问，除非是 Cancel 这类退出按钮。低分永远不能覆盖 ①② 和兜底。— [safety/gate.py L1-L52](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/safety/gate.py#L1-L52)
- 【代码注释】Freefall 的「快速通道」：仅对无障碍表里普通的具名文本框/搜索框上的 `press #N`（只移动焦点）和单行纯文本 `type #N "..."` 免打分；像素点击与像素输入永不走快速通道；按住修饰键、文本含换行/控制字符、文本区（文档/终端/编辑器）、组合框、密码框、无名元素、对话框内元素、名字里含风险词/凭据/支付/身份词根的都不走。— [safety/gate.py L27-L39](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/safety/gate.py#L27-L39)
- 【代码】Freefall 风险词匹配会做四种读法以防同形字绕过：原样、去组合符号（如 SUBMİT）、以及把西里尔/希腊形近字母当拉丁字母。— [decide/local.py L196-L199](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/decide/local.py#L196-L199)
- 【代码】Freefall 确认流程：brain 发 `confirm.request`（`confirm_id`、`cmd_id`、`summary`、`countdown_s=60`），摘要里写明落点（例如 `press space (button "Delete selected")`）和当前按住的键；客户端显示 pill 并把状态置为 `waiting`（"Waiting for you"），VoiceOver 播报；**超时等于否**（"time-out means no"）；鼠标悬停在 pill 上时倒计时暂停；被拒/超时则取消已预览的那一步。— [server/dispatch.py L168-L190](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/server/dispatch.py#L168-L190)；[BuddyModel.swift L60-L65, L192-L221, L389](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/BuddyModel.swift#L192-L221)
- 【代码】Freefall 防「agent 自己批准自己」的四道防线：(a) 覆盖层 `sendEvent` 丢弃所有带 Freefall 标签的键鼠事件（"the agent cannot answer its own question"）；(b) pill 出现后 `approveSettle = 0.5` s 内的批准不算（防止 agent 刚敲的 Return 或刚好落在 pill 位置的点击）；(c) 执行器正在发输入、或刚结束不足 `InjectedInput.grace = 0.3` s 时的批准不算；(d) 每次批准记录来源（click / key / accessibility action / program）。拒绝则永远有效。— [Overlay.swift L35-L49](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Overlay.swift#L35-L49)；[BuddyModel.swift L161-L212](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/BuddyModel.swift#L161-L212)；[InjectedInput.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/InjectedInput.swift)
- 【代码注释】Freefall 用户可关闭确认（`confirmations=False`），此时所有 `confirm` 变 `allow`，但退出/关闭类快捷键（`CLOSE_COMBOS`）仍然问，拒绝规则仍然生效。— [safety/gate.py L41-L43](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/safety/gate.py#L41-L43)
- 【Issue】Freefall #2048："Return after `type` always asks for confirmation, even in Chrome's address bar"——规则过严导致的过度确认。— [freefall issue #2048](https://github.com/walidboulanouar/freefall/issues/2048)
- 【代码】benson `SafetyRisk` 结构：`hardBlocked`（钥匙串/SSH 窃取、自我篡改、macOS 认证对话框、不安全 URL scheme——即使关闭确认也拒绝）；`autoProceedSeconds`（注释："the action is shown with a short countdown and proceeds by itself unless the user cancels (used for sending a message and for opening an unrequested link). Nil means the user must approve."），常量 `autoProceedCountdownSeconds = 3.0`；`allowSessionRemember`（对受网页内容污染或高权限/代码执行类风险为 false，使「本次会话都允许」不能静默放行后续不同载荷）；`ignoresGlobalToggle`（提示注入防护：屏幕上出现过不可信网页/消息内容之后提出的任何要求，即使用户关了确认也要问）；`targetRect`（执行前高亮目标框）。— [SafetyGate.swift L5-L47, L106](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Security/SafetyGate.swift#L5-L47)
- 【代码】localdive 确认控件：默认超时 15 s（`DEFAULT_TIMEOUT = 15.0`，100 ms 一跳）；支持**口头回答**，词表 YES = {yes, yeah, yep, sure, allow, ok, okay, y, go, ahead}，NO = {no, nope, deny, cancel, n, stop, don't, dont}；有内嵌在回复卡片里的和独立的两种形态，可键盘操作。— [overlay/confirm.py L14-L30](https://github.com/EschatiaLabs/localdive/blob/972af72863/src/localdive/overlay/confirm.py#L14-L30)
- 【二手报道】Skydive 在发送消息、永久删除文件等动作前请用户检查并暂停 "a few seconds"（未给确切秒数）。— [DataCamp](https://www.datacamp.com/blog/openai-skydive)；[MacStories](https://www.macstories.net/stories/openais-skydive-redefines-computer-use-again/)

### Inferences
- 要复刻 Skydive 的体验，应采用 benson 式的分级：不可逆且常见的动作（发消息、开链接）→ 短倒计时自动继续 + 可取消；更高风险（删除、付款、凭据、终端命令）→ 必须显式批准、超时即拒；少数动作硬拒绝。Freefall 的「一律 60 s 且超时即拒」更安全但更打断。
- 「目标元素名兜底」解决了小模型打分不稳定的问题，且成本为零；前提是点击前能拿到落点的 AX 元素（像素点击也要反查元素）。
- 确认 UI 一旦可被键鼠触发，就必须防 agent 自己的合成事件——Freefall 的四道防线（标签过滤、0.5 s 稳定期、0.3 s 宽限、来源日志）是目前见到的最完整实现；本项目已打算做的「安全确认」应把这一点列为硬要求。
- 提示注入场景下（屏幕上有不可信内容后才提出的动作）应绕过「用户已关闭确认」的全局开关（benson 的 `ignoresGlobalToggle`）。

### Gaps
- 没有在任何已读仓库里看到「按住确认（hold-to-confirm）」的实现；全部是点击/按键/口头/倒计时。
- 没有项目使用独立训练的风险分类器；都是规则 + 通用小模型打分。
- Freefall 设置里有一个可调的「Countdown」秒数（[SettingsView.swift L134](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallApp/SettingsView.swift#L134)），它与 brain 侧写死的 `countdown_s=60` 的关系未追踪清楚。
- Skydive 的确切暂停秒数、其风险识别方式（模型自报还是规则）无公开信息。

---

## 7. 权限与引导：Screen Recording / Accessibility / Microphone / Input Monitoring

### Takeaway
成熟做法是「先无提示预检、缺什么在用户发起请求的那一刻就地说清楚、并用真实截图帧来证明 Screen Recording 确实生效」。两个容易忽略的点：macOS 27.3（Apple 于 2026-11-16 随 beta 2 公布）把原权限拆成了「System & App Protection Override」与「Accessibility」并允许用户只授权给指定 app；以及接管检测所需的事件 tap 要 Accessibility 或 Input Monitoring，拿不到时必须有降级路径。

### Cited Findings

- 【代码】Freefall 无提示预检：`CGPreflightScreenCaptureAccess()`、`AXIsProcessTrusted()`、麦克风授权状态（allowed / not-asked / denied / restricted）；请求时才调 `CGRequestScreenCaptureAccess()`、`AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true])`、`AVCaptureDevice.requestAccess(for: .audio)`，并用 `x-apple.systempreferences:com.apple.preference.security?<pane>` 直接打开对应设置页。— [AppState.swift L1572-L1622](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallApp/AppState.swift#L1572-L1622)
- 【代码】Freefall 不单信预检结果：注释说 `CGPreflightScreenCaptureAccess()` "can say no while capture works (right after a grant, or after an update), so it is never the only evidence"；另设 `screenFramesSeen`——最近 5 秒内（`framesSeenWindow = 5`）从截图流收到过**真实帧**（不是灰色自检帧）就视为已授权，因为 "ScreenCaptureKit delivers no frame without the grant"。— [InputReadiness.swift L21-L55](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/InputReadiness.swift#L21-L55)
- 【代码】Freefall 在**用户发出请求时**检查就绪状态，把缺的权限写进回答卡片而不是让请求石沉大海；文案明确是 Freefall（而不是终端）需要开关，并要求 "then quit and reopen Freefall"。注释点出典型事故：由别人或终端里的 AI agent 代装时，权限落在了终端上而不是 Freefall.app 上。— [InputReadiness.swift L3-L10, L62-L70](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/InputReadiness.swift#L3-L10)
- 【代码】Freefall 的 CLI 自检把「监听输入」单列一项：`CGPreflightListenEventAccess()`，说明文字 "needed to stop when you touch the mouse or keyboard"；发事件前用 `CGPreflightPostEventAccess()` 判断。— [Connect.swift L133-L136](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/freefall-client/Connect.swift#L133-L136)；[EventPoster.swift L50](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/EventPoster.swift#L50)
- 【代码】Freefall 已适配 macOS 27.3 的改名：`ControlPermission.name()` 在 27.3+ 返回 "System & App Protection Override"，并提示用户 "You can choose only the apps Freefall may control (Ask First or At Any Time) instead of Bypass System Protections."（注释引用 support.apple.com/149699 与其 issue #1508）。— [ControlPermission.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/ControlPermission.swift)
- 【Apple 官方】2026-11-16 Apple 开发者新闻（随 macOS 27.3 beta 2）："Device Control and Data Access" 拆成 "System & App Protection Override" 与 "Accessibility" 两项；新增「从列表里选择请求的 app」的统一授权方式；鼓励用户只授权给工作流需要的特定 app；可设置为每次都询问；当一个 app 正通过 System & App Protection Override 控制另一个 app 时显示透明度指示器；"All app permissions previously granted by users will remain in effect."；"Developers should be prepared to adjust how they onboard users and make sure their apps can gracefully handle having access to only a limited set of folders or apps when utilizing these APIs."；提供辅助技术的 app 可申请 entitlement（细节待公布）。该页未说明 CGEvent 发送、AX 调用、事件 tap 各归哪一类。— [Apple Developer News](https://developer.apple.com/news?id=oqng0zjk)
- 【代码】cua 的桌面 app 内置（vendored）开源库 PermissionFlow 2.11.4（MIT，`jaywcjlove/PermissionFlow`）：一个 `[.borderless, .nonactivatingPanel]` 的浮动面板停靠在「系统设置」窗口内容区下方，引导用户把 app 图标**拖进权限列表**（原版文案 "Drag … to the list above"）；用 `SettingsWindowTracker` 跟踪系统设置窗口，Space/屏幕变化及每秒 `refit()` 一次；cua 的改动之一是修正全屏 Space 下 `NSScreen.visibleFrame` 不含 Dock 导致面板被挤出屏幕的问题（CUA-3551）；带 zh-Hans / zh-Hant 等 11 种本地化。— [Vendor/PermissionFlow/README.md](https://github.com/trycua/cua/blob/555661a29b/apps/cua-spaces-macos/Vendor/PermissionFlow/README.md)；[FloatingDropPanel.swift](https://github.com/trycua/cua/blob/555661a29b/apps/cua-spaces-macos/Vendor/PermissionFlow/Sources/PermissionFlow/UI/FloatingDropPanel.swift)
- 【代码】降级路径：Mars-CRM 的语音键在拿不到 HID 事件 tap 时退回 `NSEvent` 全局监视器；nafisfaysal 只有在 `AXIsProcessTrusted()` 为真时才监听 `keyDown`；Carbon 热键不需要任何权限（localdive 注释）。— [VoiceKey.swift L3-L5](https://github.com/Mars-CRM-Agent/OpenSkydive/blob/04c7fa704b/app/Sources/OpenSkydive/VoiceKey.swift#L3-L5)；[WindowController.swift L250-L253](https://github.com/nafisfaysal/OpenSkydive/blob/cbc92f4fd0/Sources/OpenSkydive/WindowController.swift#L250-L253)；[hotkeys/macos.py L1](https://github.com/EschatiaLabs/localdive/blob/972af72863/src/localdive/hotkeys/macos.py#L1)
- 【代码】clicky 的权限轮询每几秒刷新一次，并因此要求事件 tap 的 `start()` 幂等（否则会打断正在进行的按住说话）。— [GlobalPushToTalkShortcutMonitor.swift L30-L35](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/GlobalPushToTalkShortcutMonitor.swift#L30-L35)
- 【设计文档】DSH 把权限持有方与绘制方分进程：macOS Computer Use helper 是签名并公证的 app、持有 Accessibility 授权；截图由 capture companion 以持有 Screen Recording 授权的 app 身份启动；animator 不需要任何授权。— [DSH 架构笔记](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/.agents/notes/archived/architecture/2026-12-09-cua-animations-animator-process.md)
- 【README】benson 引导顺序：API key → 三项权限（Microphone、Accessibility、Screen Recording）→ 声音；更准的语音包（约 632 MB）后台下载且可跳过，设置先完成。未公证的 app 需要用户去 Privacy & Security 点 "Open Anyway" 或 `xattr -dr com.apple.quarantine`。— [benson README](https://github.com/kenveroworks/benson/blob/7db3641638/README.md)
- 【二手报道】Skydive 需要 Screen Recording 与 Accessibility（或 "Device Control and Data Access"），Microphone 可选。— [DataCamp](https://www.datacamp.com/blog/openai-skydive)

### Inferences
- 权限检查应挂在「每次用户发起请求」的路径上并给出可执行的修复文案，而不是只在首次引导里做一次——升级、重签、TCC 重置后权限会悄悄失效。
- macOS 27.3 之后，用户可能只把控制权授给个别 app；agent 必须能优雅处理「对某些 app 无权操作」，并把原因告诉用户/模型，而不是静默失败。面向 2027 年的产品应把「按 app 授权」当成常态来设计引导。
- 「拖拽 app 到权限列表」的悬浮引导（PermissionFlow）是现成且有中文本地化的 MIT 组件，可直接采用。
- 未签名/未公证会让首次打开体验很差，且每次重建都可能让 TCC 授权失效；DSH 的「稳定签名的 helper 持权限、易变的绘制代码放无权限进程」拆分同时解决了权限稳定性和迭代速度。

### Gaps
- Apple 尚未（在已读页面中）说明 `CGEventTap` listen-only、`CGEvent.post`、AX API 在 27.3 新权限模型下各自对应哪一项，以及「仅授权部分 app」时这些 API 的具体失败表现；需在 27.3 正式版上实测。27.3 正式版的发布日期只在搜索摘要里见到「2026-12-14」，未打开原文核实。
- Input Monitoring 与 Accessibility 对 listen-only tap 的要求差异，各项目只在错误文案里并列提及，未见系统性说明。
- 未读 benson 的 `OnboardingWindowController.swift`（1617 行）和 Freefall `OnboardingView.swift` 的具体交互流程。

---

## 8. 综合：每项能力的最佳参考实现与踩坑清单

### Takeaway
交互外壳层面，**Freefall 是目前最完整的单一参考**（覆盖层、标注 DSL、接管仲裁、确认防自答、语音提前行动、权限就绪检查全有且可单测）；后台虚拟光标与运动规划看 **cua-driver**；语音本地化（尤其中文）看 **MiniSkydive / Mars-CRM / localdive 的 sherpa-onnx 用法**与 **benson 的 SpeechAnalyzer + AEC**；「短倒计时自动继续」的确认形态看 **benson**。Skydive 发布才 6 天，这些克隆项目几乎都只有一周历史，代码质量参差，应当作技术点索引而不是可依赖的上游。

### Cited Findings

**仓库清单（GitHub API，2026-12-20）**

| 仓库 | ★ | 创建 | 最近提交 | 许可证 | 主语言 | 本次用途 |
|---|---|---|---|---|---|---|
| [walidboulanouar/freefall](https://github.com/walidboulanouar/freefall) | 34,950 | 2026-12-15 | 2026-12-18 | MIT | Python + Swift | 全能力主参考 |
| [trycua/cua](https://github.com/trycua/cua)（`libs/cua-driver`） | 36,476 | 2025-01-31 | 2026-12-20 | MIT | Rust | 后台光标、运动规划、截图排除、权限引导 |
| [farzaa/clicky](https://github.com/farzaa/clicky) | 8,186 | 2026-04-07 | 2026-10-28 | MIT | Swift | 指向型 cursor buddy、PTT |
| [iFurySt/open-computer-use](https://github.com/iFurySt/open-computer-use) | 3,309 | 2026-04-17 | 2026-12-13 | MIT | Swift | 贴窗口软件光标 |
| [openclaw/Peekaboo](https://github.com/openclaw/Peekaboo)（原 steipete/Peekaboo） | 5,645 | 2025-05-22 | 2026-12-19 | MIT | Swift | 可视化反馈 |
| [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)（`packages/computer-use/cua-animations`） | 297,783 | 2026-08-13 | 2026-12-17 | MIT | TypeScript + Swift | 现有实现的来源；prepare 握手 |
| [kenveroworks/benson](https://github.com/kenveroworks/benson) | 156 | 2026-12-16 | 2026-12-19 | MIT | Swift | SpeechAnalyzer、Silero、AEC barge-in、3 s 自动继续 |
| [MiG-NJU/MiniSkydive](https://github.com/MiG-NJU/MiniSkydive) | 292 | 2026-12-16 | 2026-12-20 | Apache-2.0 | Python + Swift | SenseVoice、软暂停 barge-in、Metal 墨迹 |
| [EschatiaLabs/localdive](https://github.com/EschatiaLabs/localdive) | 515 | 2026-12-15 | 2026-12-20 | Apache-2.0 | Python | sherpa-onnx 目录、自研回声消除、口头确认 |
| [Mars-CRM-Agent/OpenSkydive](https://github.com/Mars-CRM-Agent/OpenSkydive) | 155 | 2026-12-15 | 2026-12-20 | MIT | JS + Swift | 中文语音模型目录、单修饰键语音键 |
| [nafisfaysal/OpenSkydive](https://github.com/nafisfaysal/OpenSkydive) | 179 | 2026-12-15 | 2026-12-18 | MIT | Swift | SpeechTranscriber fastResults、NSEvent 接管 |
| [bytedance/UI-TARS-desktop](https://github.com/bytedance/UI-TARS-desktop) | 39,603 | 2025-01-19 | 2026-10-09 | Apache-2.0 | TypeScript | Electron 屏幕标记（对照） |
| [zicojiao/opendive](https://github.com/zicojiao/opendive) / [bigai-nlco/Doppio](https://github.com/bigai-nlco/Doppio) | 178 / 133 | 2026-12-15 / 12-17 | 2026-12-17 / 12-20 | MIT | Swift / Python | 仅核对事件标签约定 |

- Freefall 开放 issue 计数 2,128、cua 1,761（GitHub API 的 `open_issues_count`，含 PR）。— [freefall](https://github.com/walidboulanouar/freefall)；[cua](https://github.com/trycua/cua)

**各能力的最佳参考**

| 能力 | 首选参考 | 关键文件 | 备选/补充 |
|---|---|---|---|
| 后台 agent 光标窗口 | cua-driver | [platform-macos/src/cursor/overlay.rs](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/platform-macos/src/cursor/overlay.rs) | [open-computer-use SoftwareCursorOverlay.swift](https://github.com/iFurySt/open-computer-use/blob/9cd68cdb86/packages/OpenComputerUseKit/Sources/OpenComputerUseKit/SoftwareCursorOverlay.swift)（Swift 原生，同一思路） |
| 光标运动规划 / 可调速度 | cua-cursor-motion | [README](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cua-cursor-motion/README.md) | [Freefall Flight.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Flight.swift)（70 行、够用） |
| 动画与输入同步 | DSH prepare 握手（要等）/ Freefall 预飞（不等） | [DSH 笔记](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/.agents/notes/archived/architecture/2026-12-09-cua-animations-animator-process.md) | [Freefall ClientSession.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/ClientSession.swift#L993-L1001) |
| 标注 DSL 与渲染 | Freefall | [draw.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/draw.py)、[DrawOverlay.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/DrawOverlay.swift) | [clicky `[POINT:…]`](https://github.com/farzaa/clicky/blob/e71105ce09/leanring-buddy/CompanionManager.swift#L560-L580)（最小可行版本） |
| 截图排除覆盖层 | cua-driver 语义 + Freefall 过滤器 | [capture_exclusion.rs](https://github.com/trycua/cua/blob/555661a29b/libs/cua-driver/rust/crates/cursor-overlay/src/capture_exclusion.rs)、[Capture.swift L417-L430](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/Capture.swift#L417-L430) | — |
| HUD 状态 / 命令框 / 热键 | Freefall | [main.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallApp/main.swift)、[Shortcuts.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Shortcuts.swift) | [benson StatusPillController.swift](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/UI/StatusPillController.swift)；[Mars-CRM VoiceKey.swift](https://github.com/Mars-CRM-Agent/OpenSkydive/blob/04c7fa704b/app/Sources/OpenSkydive/VoiceKey.swift) |
| 语音直进模型 + barge-in | Freefall live | [live/agent.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/live/agent.py)、[live/openai.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/live/openai.py) | — |
| 本地 STT（中文） | MiniSkydive / Mars-CRM | [asr.py](https://github.com/MiG-NJU/MiniSkydive/blob/bb66330329/src/skydive_agent/audio/asr.py)、[catalog.js](https://github.com/Mars-CRM-Agent/OpenSkydive/blob/04c7fa704b/src/voice/catalog.js) | [benson ModernSpeechEngine.swift](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/ModernSpeechEngine.swift)（Apple SpeechAnalyzer） |
| partial 提前行动 | Freefall | [audio/voice.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/voice.py)、[audio/early.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/early.py) | — |
| 外放下的打断（AEC） | benson（VPIO） | [WakeAndSTTManager.swift L2054](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/WakeAndSTTManager.swift#L2054-L2075) | [localdive echo.py](https://github.com/EschatiaLabs/localdive/blob/972af72863/src/localdive/voice/echo.py)（自研滤波器） |
| 接管检测 / 双击 Esc / 释放 | Freefall | [Safety.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Safety.swift)、[InputTap.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/InputTap.swift)、[EventPlan.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/EventPlan.swift#L193-L212) | [benson InputInjector.swift](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Hands/InputInjector.swift#L584-L645)（距离阈值） |
| 风险识别 | Freefall | [safety/gate.py](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/safety/gate.py) | [benson SafetyGate.swift](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Security/SafetyGate.swift) |
| 确认 UX（Skydive 式短暂停） | benson | [SafetyGate.swift L19-L23, L106](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Security/SafetyGate.swift#L19-L23) | [Freefall BuddyModel.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/BuddyModel.swift#L161-L221)（防自答） |
| 权限就绪与引导 | Freefall + PermissionFlow | [InputReadiness.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/InputReadiness.swift) | [cua Vendor/PermissionFlow](https://github.com/trycua/cua/blob/555661a29b/apps/cua-spaces-macos/Vendor/PermissionFlow/README.md) |

**代码与 issue 暴露的坑**

- 抢焦点 / 自答确认：覆盖层为了接 Esc 把 `canBecomeKey` 设为 true 后，必须在 `sendEvent` 里丢弃 agent 自己的合成事件，并加 0.5 s 稳定期，否则 agent 敲的 Return 会按掉确认。— [Overlay.swift L31-L49](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/UI/Overlay.swift#L31-L49)
- 覆盖层进截图：`sharingType = .none` 在 macOS 15.4+ 被报告不再对 ScreenCaptureKit 生效，Apple 回复称没有阻止截屏的公开 API；需用 `SCContentFilter` 显式排除。— [Apple Forums #792152](https://developer.apple.com/forums/thread/792152)
- 覆盖层挡住 agent 的点击：全屏覆盖层上任何会接收点击的区域都必须让执行器知道（Freefall 的 `OwnWindows.setTakingClicks`），否则 agent 会点到自家 pill/标注上。— [OwnWindows.swift](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/OwnWindows.swift)
- 窗口枚举被自家覆盖层污染：贴窗口方案的覆盖层在窗口列表里紧挨目标窗口，helper 读「最前窗口」时必须跳过（DSH 按可执行文件名 `dsh-cua-animator` 识别）。— [DSH 架构笔记](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a095561/.agents/notes/archived/architecture/2026-12-09-cua-animations-animator-process.md)
- 假接管：Karabiner-Elements 等重映射器发出的无标签 `flagsChanged` 会让任务自停。— [freefall #371](https://github.com/walidboulanouar/freefall/issues/371)
- 事件 tap 被系统停用：回调必须处理 `tapDisabledByTimeout / tapDisabledByUserInput` 并重新启用（Freefall、clicky、benson 都有这段）。— [InputTap.swift L81-L84](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/InputTap.swift#L81-L84)
- 热键冲突：⌃Space 与 macOS 输入法切换冲突（装了多个输入源的用户必中，Freefall 为此读系统快捷键表并自动回退到 ⌃⇧Space）；⌃⌥ 是 VoiceOver 键；`RegisterEventHotKey` 返回非 `noErr` 表示已被占用。clicky 的按住说话组合有 issue 抱怨「要三根手指」。— [Shortcuts.swift L57-L62, L152-L168](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/Shortcuts.swift#L152-L168)；[clicky #35](https://github.com/farzaa/clicky/issues/35)
- 键盘布局：虚拟键码是位置不是字母，AZERTY 上键码 0 是 "q"，盲发 `cmd+a` 会变成 `cmd+q`；Carbon TIS API 必须在主线程调用，Freefall 在主线程建表并监听 `kTISNotifySelectedKeyboardInputSourceChanged` 刷新，文本输入走 `keyboardSetUnicodeString` 绕开布局。— [KeyboardLayout.swift L15-L26](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/KeyboardLayout.swift#L15-L26)；[EventPoster.swift L137-L146](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallClient/EventPoster.swift#L137-L146)
- 多显示器坐标：clicky 有未关闭的 "not working on multiple monitors"（#24）与「模型返回轻微负坐标时跳过指向」（#128）；Freefall 有「目标窗口被遮挡或在副屏时规划器打转」（#1051）。AppKit（左下原点）与 Quartz/截图（左上原点）之间的翻转要以**主屏高度**为基准。— [clicky #24](https://github.com/farzaa/clicky/issues/24)；[clicky #128](https://github.com/farzaa/clicky/issues/128)；[freefall #1051](https://github.com/walidboulanouar/freefall/issues/1051)
- 主线程死锁：Freefall #1855 报告首次请求时主线程在 SwiftUI 布局锁上等待、后台线程在安全字段扫描里触碰 SwiftUI 属性图而死锁——覆盖层用 SwiftUI 时，后台线程不要读任何 SwiftUI/AppKit 状态（`OwnWindows` 的「主线程发布、后台读快照」就是为此）。— [freefall #1855](https://github.com/walidboulanouar/freefall/issues/1855)
- 过度确认：「`type` 之后的 Return 总是要确认，连 Chrome 地址栏也是」。— [freefall #2048](https://github.com/walidboulanouar/freefall/issues/2048)
- 语音：hangover 低于 500 ms 会截断短停顿后的词；云端 STT 做提前转写会被计费两次；外放不做 AEC 时 agent 会听到自己；VPIO 在蓝牙上会劣化 A2DP；clicky 有「开始说话后停不下来」（#36）。— [vad.py L11-L12](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/vad.py#L11-L12)；[early.py L26-L30](https://github.com/walidboulanouar/freefall/blob/67d3757134/src/freefall/audio/early.py#L26-L30)；[WakeAndSTTManager.swift L2054-L2064](https://github.com/kenveroworks/benson/blob/7db3641638/Sources/Jarvis/Audio/WakeAndSTTManager.swift#L2054-L2064)；[clicky #36](https://github.com/farzaa/clicky/issues/36)
- 权限落错对象：由终端/别的 agent 代装时授权落在终端上；`CGPreflightScreenCaptureAccess()` 在刚授权或升级后会误报为否。— [InputReadiness.swift L6-L9, L23-L25](https://github.com/walidboulanouar/freefall/blob/67d3757134/app/Sources/FreefallCore/InputReadiness.swift#L6-L9)
- Windows 对应物的坑：后台模式下 UIA 动作会抢前台焦点（Freefall #747）；`type` 动作在真实屏幕上被误判为 "interrupted by the user"（#2178，报告者怀疑与焦点/IME 有关）。— [freefall #747](https://github.com/walidboulanouar/freefall/issues/747)；[freefall #2178](https://github.com/walidboulanouar/freefall/issues/2178)

### Inferences
- 对本项目（已有 Swift helper + 独立覆盖层进程、沿用 DSH 的贴窗口面板）而言，差距主要不在「光标」，而在 Skydive 外壳的另外五块：标注层、HUD/召唤、语音（含打断）、接管仲裁、确认。这五块都能在 Freefall 找到可单测的纯逻辑模块（`InputArbiter`、`KillSwitch`、`DrawParser`、`Flight`、`InputReadiness`、`Shortcut`），结构上适合直接移植进 Swift helper。
- Freefall 采用「Python brain + Swift 客户端 + 线协议」的拆分，把交互外壳的全部状态（指令确认、nack、预览、标注）都协议化了；这比 DSH 的「helper 发 prepare 帧」更完整，可作为「外壳 ↔ 大脑」协议的设计蓝本。
- Anil-matcha/open-skydive 与 lancelin111/open-skydive 的目录与模块划分（`XCore / XClient / XApp`、`src/x/{act,audio,capture,decide,live,point,providers,safety}`）与 Freefall 逐一对应，后者甚至直接保留了 `FreefallClient` 模块名，应是 Freefall 的派生；参考时以 Freefall 为准即可。（依据：本地目录结构对比）
- 这批仓库大多创建于 12-14 至 12-17，star 增速与 issue 数量异常，README 中的 "#1"、"fastest" 等自称不应采信；但源码里的常量、注释中记录的实测结论（如 hangover 500 ms、线程数 4）和对应 issue 编号是可核对的工程信息。

### Gaps
- OpenAI 官方 Skydive 公告/帮助文档/system card 的原始链接未取到，Skydive 行为描述均来自 DataCamp 与 MacStories 的二手报道，两者在界面形态上还不一致（一个说顶部小窗，一个说蓝色悬浮 orb）。
- 以下仓库已克隆或尝试克隆但未读外壳代码：Valen-Team/open-skydive（克隆未完成）、wr-web/openskydive（克隆未完成）、saadkamal/opensky（★6,378，JS）、web-casa/divemakeup（★1,121，Go，grep 显示有大量 barge-in 相关代码）、ThinkFlowLab/openSkydive、Steelman-Labs/open-skydive、UllrAI/OpenSkydive、jasonkneen/openclicky。其中 divemakeup 的 barge-in 实现值得补读。
- IME：没有找到任何项目专门处理中文输入法组合态（marked text）下的合成输入；benson 与 DSH 的 computer-use 代码对 "IME / input method / TIS" 关键词零命中。中文输入法开启时 `keyboardSetUnicodeString` 与按键式输入的实际行为需自测。
- 所有结论都来自静态读码，没有运行任何项目；窗口层级、截图排除、事件 tap 在 macOS 27.x 上的实际行为未做实验验证。
