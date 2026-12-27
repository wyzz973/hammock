import AppKit
import ShellCore
import Testing

@testable import HammockShell

// 胶囊的菜单、藏起来和回来，用一个真的胶囊，放在所有屏幕之外，全程不拿键盘。
// 系统菜单只做出来对着看，从不真的弹：popUp 换成测试自己的。

private let idle = [ShellEvent]()
private func ear(at t: Double = 0) -> ShellEvent { .inbound(.voice(VoiceMessage(available: true, state: .live, local: true)), at: t) }

/// 交给面板分发的一次点击：带着窗口和位置，来历是测试进程自己。
@MainActor private func click(_ type: NSEvent.EventType, at point: CGPoint, on bar: BarController, flags: NSEvent.ModifierFlags = []) throws -> NSEvent {
    try #require(NSEvent.mouseEvent(with: type, location: bar.root.convert(point, to: nil), modifierFlags: flags,
                                    timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: bar.panel.windowNumber, context: nil,
                                    eventNumber: 1, clickCount: 1, pressure: 1))
}

/// 从硬件来的一次点击；`agent` 是它自己动鼠标点的，带着它的标签。没有窗口，直接交给处理函数。
private func input(_ type: CGEventType, flags: CGEventFlags = [], agent: Bool = false) throws -> NSEvent {
    let button: CGMouseButton = type == .rightMouseDown ? .right : .left
    let cg = try #require(CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: .zero, mouseButton: button))
    cg.flags = flags
    cg.setIntegerValueField(.eventSourceUnixProcessID, value: 0)
    cg.setIntegerValueField(.eventSourceUserData, value: agent ? InputOriginRule.agentInputTag : 0)
    return try #require(NSEvent(cgEvent: cg))
}

@MainActor private func press(_ key: UInt16, _ characters: String, flags: NSEvent.ModifierFlags = [], on bar: BarController) throws -> Bool {
    let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime,
                                              windowNumber: bar.panel.windowNumber, context: nil, characters: characters,
                                              charactersIgnoringModifiers: characters, isARepeat: false, keyCode: key))
    let handler = try #require(bar.panel.onKeyDown)
    return handler(event)
}

@MainActor private func capsule(of bar: BarController) -> CGRect {
    bar.windowLayout.capsuleRect(size: bar.renderer.capsuleSize(for: bar.scene ?? flowScene([], at: 0)), anchor: .top)
}

@MainActor
@Suite("胶囊的菜单：怎么要、弹在哪、选了送到哪", .serialized)
struct CapsuleMenuPanelTests {
    /// 记下要了几次菜单、按了哪些钮。
    @MainActor private final class Desk {
        let bar: BarController
        var asked: [InputOrigin] = []
        var pressed: [BarAction] = []
        var picked: [(CapsuleCommand, InputOrigin)] = []
        var popped: [(menu: NSMenu, spot: CGPoint)] = []
        /// 等这一轮事件走完再做的。
        var later: [@MainActor () -> Void] = []

        init(_ events: [ShellEvent]) throws {
            bar = try makeHiddenBar(flowScene(events, at: 1))
            bar.onMenu = { [weak self] in self?.asked.append($0) }
            bar.onAction = { [weak self] action, _ in self?.pressed.append(action) }
            bar.onCommand = { [weak self] in self?.picked.append(($0, $1)) }
            bar.popUp = { [weak self] in self?.popped.append(($0, $1)) }
            bar.afterEvent = { [weak self] in self?.later.append($0) }
        }

        func settle() {
            let work = later
            later = []
            work.forEach { $0() }
        }

        func close() {
            #expect(!bar.panel.isKeyWindow, "测试全程不碰键盘")
            bar.panel.orderOut(nil)
        }
    }

    @Test("右键、按住 Control 点：胶囊上哪儿都行，点在钮上也是要菜单，不按那个钮；胶囊外面不算")
    func rightClickAnywhere() throws {
        let desk = try Desk([ear()])
        defer { desk.close() }
        let rect = capsule(of: desk.bar)
        for x in [10.0, 40, 82, 116, 134] {
            let spot = CGPoint(x: rect.minX + x, y: rect.midY)
            desk.bar.panel.sendEvent(try click(.rightMouseDown, at: spot, on: desk.bar))
            desk.bar.panel.sendEvent(try click(.leftMouseDown, at: spot, on: desk.bar, flags: .control))
        }
        #expect(desk.asked.count == 10 && desk.pressed.isEmpty)
        desk.bar.panel.sendEvent(try click(.rightMouseDown, at: CGPoint(x: rect.minX - 20, y: rect.midY), on: desk.bar))
        #expect(desk.asked.count == 10)
    }

    @Test("状态条、确认卡上也能右键；点“⋯”走的是钮那条路")
    func everyShape() throws {
        let confirm = ShellEvent.inbound(.confirm(ConfirmMessage(id: "c1", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 0.5)
        for events in [idle, [SnapshotScenes.acting(at: 0)], [confirm]] {
            let desk = try Desk(events)
            defer { desk.close() }
            let rect = capsule(of: desk.bar)
            desk.bar.panel.sendEvent(try click(.rightMouseDown, at: CGPoint(x: rect.minX + 30, y: rect.minY + 20), on: desk.bar))
            #expect(desk.asked.count == 1)
        }
        let desk = try Desk(idle)
        defer { desk.close() }
        let more = try #require(desk.bar.renderer.actionFrames().first { $0.action == .more }?.frame)
        desk.bar.panel.sendEvent(try click(.leftMouseDown, at: more.center, on: desk.bar))
        #expect(desk.pressed == [.more] && desk.asked.isEmpty)
    }

    @Test("人点的算人点的；它自己动鼠标点到的不算：左键、右键、按住 Control 都是")
    func theAgentsClicksDoNothing() throws {
        let desk = try Desk([ear()])
        defer { desk.close() }
        let rect = capsule(of: desk.bar)
        func clickEverywhere(agent: Bool) throws {
            for x in [30.0, 82, 116] {
                let spot = CGPoint(x: rect.minX + x, y: rect.midY)
                desk.bar.mouseDown(try input(.leftMouseDown, agent: agent), at: spot)
                desk.bar.mouseUp(try input(.leftMouseUp, agent: agent), at: spot)
                desk.bar.mouseDown(try input(.leftMouseDown, flags: .maskControl, agent: agent), at: spot)
                desk.bar.menuClick(try input(.rightMouseDown, agent: agent), at: spot)
            }
        }
        try clickEverywhere(agent: true)
        #expect(desk.asked.isEmpty && desk.pressed.isEmpty)
        try clickEverywhere(agent: false)
        #expect(desk.asked == Array(repeating: .physical, count: 6) && desk.pressed == [.summon, .muteVoice, .more])
    }

    @Test("菜单里的一项是谁选的：点击和按键看它们自己的来历；没有对应的事件是读屏选的，它正动着鼠标时就说不清")
    func whoPicked() throws {
        #expect(InputProvenance.ofPick(try input(.leftMouseUp), agentIsMoving: true) == .physical)
        #expect(InputProvenance.ofPick(try input(.leftMouseUp, agent: true), agentIsMoving: false) == .synthetic(pid: 0), "它自己点到菜单上的认得出来")
        for event in [try input(.mouseMoved), nil] {
            #expect(InputProvenance.ofPick(event, agentIsMoving: false) == .accessibility)
            #expect(InputProvenance.ofPick(event, agentIsMoving: true) == .unknown)
        }
    }

    @Test("等这一轮事件走完再弹：点“⋯”的挂在它下面，右键的在鼠标那儿；开着的时候不再弹第二张")
    func whereItOpens() throws {
        let desk = try Desk(idle)
        defer { desk.close() }
        let rect = capsule(of: desk.bar), more = try #require(desk.bar.renderer.actionFrames().first { $0.action == .more }?.frame)
        let menu = CapsuleMenu.build(ShellModel())
        desk.bar.showMenu(menu)
        desk.bar.showMenu(menu)
        #expect(desk.popped.isEmpty && desk.later.count == 1)
        desk.settle()
        #expect(desk.popped.map(\.spot) == [CGPoint(x: more.minX, y: rect.maxY + 6)])
        // 右键：控制层收到以后当场就叫 showMenu，这时还记得点在哪。
        desk.bar.onMenu = { [weak desk] _ in desk?.bar.showMenu(menu) }
        let spot = CGPoint(x: rect.minX + 12, y: rect.midY)
        desk.bar.panel.sendEvent(try click(.rightMouseDown, at: spot, on: desk.bar))
        desk.settle()
        #expect(desk.popped.map(\.spot).last == spot)
        // 读屏要的：没有鼠标，挂在“⋯”下面。
        #expect(desk.bar.root.accessibilityPerformShowMenu())
        desk.settle()
        #expect(desk.popped.count == 3 && desk.popped.last?.spot == desk.popped.first?.spot)
    }

    @Test("做成系统菜单：名字、快捷键、能不能点、分组都照着来；选了哪一项就送哪一项")
    func nativeMenu() throws {
        let desk = try Desk(idle)
        defer { desk.close() }
        var model = ShellModel()
        let reducer = ShellReducer()
        for event in [ear(), SnapshotScenes.acting(at: 1), .inbound(.confirm(ConfirmMessage(id: "c1", title: "要发送吗？")), at: 2)] { _ = reducer.reduce(&model, event) }
        desk.bar.showMenu(CapsuleMenu.build(model))
        desk.settle()
        let native = try #require(desk.popped.first?.menu)
        let lines = native.items.map { $0.isSeparatorItem ? "———" : ($0.isEnabled ? $0.title : "（\($0.title)）") }
        #expect(lines == ["停止", "静音", "（输入指令…）", "———", "更换模型…", "设置…", "———", "（隐藏胶囊）", "退出 Hammock"])
        #expect(!native.autoenablesItems)
        for item in native.items where !item.isSeparatorItem && item.isEnabled {
            #expect(NSApp.sendAction(try #require(item.action), to: item.target, from: item))
        }
        #expect(desk.picked.map(\.0) == [.stop, .mute, .model, .settings, .quit])
        #expect(desk.picked.allSatisfy { $0.1 == .accessibility }, "没有对应的事件")
    }

    @Test("快捷键写成系统菜单认的样子；没有的不写")
    func shortcuts() throws {
        let cases: [(config: String, key: String, flags: NSEvent.ModifierFlags)] = [
            ("ctrl+shift+space", " ", [.control, .shift]), ("option+space", " ", .option), ("cmd+shift+k", "k", [.command, .shift]),
            ("ctrl+option+f5", "\u{F708}", [.control, .option]), ("cmd+left", "\u{F702}", .command),
        ]
        for (config, key, flags) in cases {
            let shortcut = try #require(Shortcut(parsing: config), "\(config)")
            let menu = NativeMenu.make(CapsuleMenu(groups: [[CapsuleMenu.Item(.type, "输入指令…", shortcut: shortcut), CapsuleMenu.Item(.quit, "退出")]]),
                                       target: NSObject(), action: #selector(NSText.selectAll(_:)))
            #expect(menu.items[0].keyEquivalent == key && menu.items[0].keyEquivalentModifierMask == flags, "\(config)")
            #expect(menu.items[1].keyEquivalent.isEmpty)
        }
    }

    @Test("键盘走得到“⋯”：⇥ 选中，空格按下；正在打字时 ⇧⇥ 从输入框走到钮上，esc 回到输入框接着打")
    func keyboard() throws {
        let desk = try Desk([.inbound(.voice(VoiceMessage(available: true, state: .off)), at: 0), .summon(at: 0.5)])
        defer { desk.close() }
        let bar = desk.bar
        #expect(!bar.input.isHidden && bar.scene?.actions.map(\.id) == [.submitIntent, .startVoice, .more])
        bar.setInputText("写到一半")
        #expect(bar.panel.makeFirstResponder(bar.input))
        let editor = try #require(bar.input.currentEditor() as? NSTextView)
        #expect(bar.control(bar.input, textView: editor, doCommandBy: #selector(NSResponder.insertBacktab(_:))))
        #expect(bar.renderer.focusedAction == .more && bar.panel.firstResponder === bar.root)
        #expect(try press(49, " ", on: bar))
        #expect(desk.pressed == [.more])
        #expect(try press(Shortcut.tab, "\t", flags: .shift, on: bar))
        #expect(bar.renderer.focusedAction == .startVoice)
        #expect(try press(Shortcut.escape, "\u{1B}", on: bar))
        #expect(bar.renderer.focusedAction == nil && bar.input.currentEditor() != nil && bar.input.stringValue == "写到一半")
        #expect(bar.input.currentEditor()?.selectedRange == NSRange(location: 4, length: 0), "光标在最后，接着打")
    }

    @Test("读屏：“⋯”读“更多”，是个会弹菜单的钮")
    func screenReader() throws {
        let desk = try Desk([ear()])
        defer { desk.close() }
        let more = try #require(desk.bar.accessibilityElements().compactMap { $0 as? BarActionElement }.first { $0.action == .more })
        #expect(more.accessibilityLabel() == "更多" && more.accessibilityRole() == .menuButton && more.isAccessibilityEnabled())
        #expect(more.accessibilityPerformPress())
        #expect(desk.pressed == [.more])
    }
}

@MainActor
@Suite("藏起来和回来：真的胶囊", .serialized)
struct CapsuleHidePanelTests {
    /// 一个真的胶囊，和它自己的钟。
    @MainActor private final class Stage {
        let bar: BarController
        var now = 100.0

        init(_ events: [ShellEvent]) throws {
            bar = try makeHiddenBar(flowScene(events, at: 1))
            bar.stage.time = { [weak self] in self?.now ?? 0 }
            let spot = bar.panel.convertPoint(toScreen: bar.root.convert(capsule(of: bar).center, to: nil))
            bar.mouseLocation = { spot }
            bar.updateMouseIgnoring()
        }

        /// 过 `seconds` 秒，一帧一帧地走。返回每一帧有多实。
        @discardableResult func run(_ seconds: Double) -> [CGFloat] {
            let end = now + seconds
            var alphas: [CGFloat] = []
            while now < end {
                now += 1.0 / 60
                bar.stage.step(now)
                alphas.append(bar.panel.alphaValue)
            }
            return alphas
        }
    }

    @Test("原地淡没 0.25 秒，离开屏幕，哪儿都不占、不接点击；叫回来就是那一刻的样子，0.2 秒淡出来")
    func leavesAndComesBack() throws {
        let stage = try Stage([ear()])
        defer { stage.bar.panel.orderOut(nil) }
        let bar = stage.bar, place = bar.panel.frame
        #expect(!bar.panel.ignoresMouseEvents && !bar.footprint.isEmpty)
        bar.leave()
        #expect(bar.panel.isVisible && bar.panel.ignoresMouseEvents && bar.footprint.isEmpty, "一说藏就不接点击了")
        let out = stage.run(0.2)
        #expect(out == out.sorted(by: >) && bar.panel.isVisible && out.last! > 0)
        stage.run(0.1)
        #expect(!bar.panel.isVisible && bar.panel.alphaValue == 0)
        bar.leave()
        #expect(!bar.panel.isVisible, "再说一遍也没事")

        bar.comeBack(flowScene([SnapshotScenes.acting(at: 0)], at: 1))
        #expect(bar.panel.isVisible && bar.panel.frame == place && bar.scene?.kind == .acting)
        let drawn = try #require(bar.renderer as? GlassBarRenderer).shownRect.size, scene = try #require(bar.scene)
        #expect(drawn == bar.renderer.capsuleSize(for: scene), "不从藏之前的样子变过来")
        let back = stage.run(0.25)
        #expect(back == back.sorted() && back.last == 1 && !bar.panel.ignoresMouseEvents)
    }

    @Test("还没淡没就叫回来：不离开屏幕，从现在的深浅往回走")
    func turnsAround() throws {
        let stage = try Stage([ear()])
        defer { stage.bar.panel.orderOut(nil) }
        stage.bar.leave()
        let half = stage.run(0.12).last!
        #expect(half > 0.2 && half < 0.8)
        stage.bar.comeBack(flowScene([ear()], at: 1))
        let back = stage.run(0.2)
        #expect(stage.bar.panel.isVisible && back.first! > half - 0.05 && back.last == 1)
    }

    @Test("没有显示器的回调（锁了屏）：到点照样藏掉、照样回得来")
    func withoutTheDisplay() async throws {
        let stage = try Stage(idle)
        defer { stage.bar.panel.orderOut(nil) }
        stage.bar.leave()
        try await waitUntil { !stage.bar.panel.isVisible }
        stage.bar.comeBack(flowScene([], at: 1))
        try await waitUntil { stage.bar.panel.alphaValue == 1 }
        #expect(stage.bar.panel.isVisible)
    }

    private func waitUntil(_ done: () -> Bool) async throws {
        for _ in 0..<60 where !done() { try await Task.sleep(for: .milliseconds(50)) }
        #expect(done())
    }
}

/// 从状态机到面板整条走一遍：控制层是真的，面板在所有屏幕之外，发出去的消息从管子里读回来。
@MainActor
@Suite("藏起来：从菜单到面板", .serialized)
struct CapsuleHideControllerTests {
    @MainActor private final class Shell {
        let controller: ShellController
        var now = 100.0
        private let output = Pipe()

        init(hidden: Bool = false) throws {
            _ = NSApplication.shared
            Announcer.muted = true
            let screen = try #require(NSScreen.main, "需要一块屏幕来算胶囊的尺寸")
            controller = ShellController(settings: ShellSettings(), theme: .standard, writer: LineWriter(handle: output.fileHandleForWriting), settingsFile: nil, hidden: hidden)
            controller.bar.place(on: screen)  // 只算好窗口的尺寸；这时还没有场景，面板不上屏
            controller.bar.panel.setFrameOrigin(NSPoint(x: -30000, y: -30000))
            controller.bar.stage.time = { [weak self] in self?.now ?? 0 }
            controller.render()
        }

        var bar: BarController { controller.bar }
        func line(_ text: String) { controller.handle(line: text) }
        func pick(_ command: CapsuleCommand) { controller.dispatch(.command(command, origin: .physical, at: Clock.now)) }

        func run(_ seconds: Double) {
            let end = now + seconds
            while now < end {
                now += 1.0 / 60
                bar.stage.step(now)
            }
        }

        /// 到现在为止发出去的，按先后；读过的不再给。
        func sent() -> [String] {
            let data = output.fileHandleForReading.availableData
            return String(decoding: data, as: UTF8.self).split(separator: "\n").map(String.init).filter { !$0.contains("\"hello\"") }
        }

        func close() {
            #expect(!bar.panel.isKeyWindow, "全程不碰用户的键盘")
            #expect(NSScreen.screens.allSatisfy { !$0.frame.intersects(bar.panel.frame) }, "也没有回到屏幕上")
            bar.panel.orderOut(nil)
            OverlayHub.shared = nil
            MotionPreference.reduced = { false }
        }
    }

    @Test("选了隐藏：发消息，写一句，淡没；要确认时自己出来，答完又走；主机让它回来就回来")
    func theWholeWay() throws {
        let shell = try Shell()
        defer { shell.close() }
        #expect(shell.bar.panel.isVisible && shell.bar.scene?.kind == .idle)
        shell.pick(.hide)
        #expect(shell.sent() == [#"{"type":"capsule","hidden":true}"#])
        #expect(shell.bar.panel.isVisible && shell.bar.scene?.kind == .hidden)
        shell.controller.dispatch(.timer(.hideDismiss, at: Clock.now))
        shell.run(0.4)
        #expect(!shell.bar.panel.isVisible)

        shell.line(#"{"type":"confirm","id":"c1","title":"要发送吗？","primary":"发送","secondary":"取消"}"#)
        shell.run(0.3)
        #expect(shell.bar.panel.isVisible && shell.bar.panel.alphaValue == 1 && shell.bar.scene?.kind == .confirming)
        shell.line(#"{"type":"confirm_clear","id":"c1"}"#)
        #expect(shell.bar.scene?.kind == .confirming, "照着卡片的样子淡没，不先变成别的")
        shell.run(0.4)
        #expect(!shell.bar.panel.isVisible)

        shell.line(#"{"type":"capsule","hidden":false}"#)
        shell.run(0.3)
        #expect(shell.bar.panel.isVisible && shell.bar.scene?.kind == .idle)
        #expect(shell.sent() == [#"{"type":"capsule","hidden":false}"#])
    }

    @Test("起来时就藏着（上一个外壳没了）：一下都不上屏，主机说话也不出来")
    func startsHidden() throws {
        let shell = try Shell(hidden: true)
        defer { shell.close() }
        #expect(!shell.bar.panel.isVisible)
        shell.line(#"{"type":"voice","available":true,"state":"off","local":true}"#)
        shell.line(#"{"type":"state","state":"idle"}"#)
        shell.run(0.5)
        #expect(!shell.bar.panel.isVisible)
        shell.line(#"{"type":"capsule","hidden":false}"#)
        shell.run(0.3)
        #expect(shell.bar.panel.isVisible && shell.bar.panel.alphaValue == 1)
    }
}
