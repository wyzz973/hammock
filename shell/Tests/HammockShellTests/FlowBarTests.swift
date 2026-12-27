import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 边说边做时最右边那个钮：手上有事是停止，没有事是“⋯”。点击区域、键盘焦点、无障碍名称跟着一起换（docs/UX.md 第 6 节、第 12 节）。
///
/// 一个真的胶囊，放在所有屏幕之外，全程不拿键盘：按键直接交给胶囊的处理函数，不往应用的事件队列里放事件。
@MainActor
@Suite("边说边做：最右边的钮、焦点和读屏", .serialized)
struct FlowBarTests {
    private let s = SnapshotScenes.Sentence()

    /// 你在说，它已经在做。
    private var working: [ShellEvent] {
        SnapshotScenes.talking + [s.heard("把状态切到待审批，勾选", at: 2), s.given("把状态切到待审批，", at: 2), SnapshotScenes.acting(at: 2.1)]
    }

    /// 说完了，也都做完了。
    private var finished: [ShellEvent] {
        let text = "把状态切到待审批，勾选赵桂英。"
        return working + [s.heard(text, final: true, at: 3), s.given(text, final: true, at: 3), .inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 3.5)]
    }

    private func press(_ key: UInt16, _ characters: String, on bar: BarController) throws -> Bool {
        let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                  windowNumber: bar.panel.windowNumber, context: nil, characters: characters,
                                                  charactersIgnoringModifiers: characters, isARepeat: false, keyCode: key))
        let handler = try #require(bar.panel.onKeyDown)
        return handler(event)
    }

    /// 一直按 ⇥，直到焦点停在 `action` 上。
    private func tab(to action: BarAction, on bar: BarController) throws {
        for _ in 0..<6 where bar.renderer.focusedAction != action { _ = try press(Shortcut.tab, "\t", on: bar) }
        try #require(bar.renderer.focusedAction == action)
    }

    private func frame(_ bar: BarController, _ action: BarAction) -> CGRect? {
        bar.renderer.actionFrames().first { $0.action == action }?.frame
    }

    private func click(_ bar: BarController, at point: CGPoint) throws {
        let hit = bar.root.hitTest(bar.root.superview.map { bar.root.convert(point, to: $0) } ?? point)
        try #require(hit === bar.root, "这次点击不归胶囊，不发")
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try #require(NSEvent.mouseEvent(with: type, location: bar.root.convert(point, to: nil), modifierFlags: [],
                                                        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: bar.panel.windowNumber, context: nil,
                                                        eventNumber: 1, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0))
            bar.panel.sendEvent(event)
        }
    }

    @Test("同一个圆：有事在做时点它是停止，做完了点它是“⋯”，位置一点不动；别的钮也不挪")
    func theSameCircleStopsOrOpensTheMenu() throws {
        let before = flowScene(working, at: 2.5), after = flowScene(finished, at: 4.5)
        #expect(before.kind == .conversation && after.kind == .conversation)
        #expect(before.actions.map(\.id) == [.muteVoice, .stop])
        #expect(after.actions.map(\.id) == [.muteVoice, .endVoice, .more])
        let bar = try makeHiddenBar(before)
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }

        let circle = try #require(frame(bar, .stop)), mic = try #require(frame(bar, .muteVoice))
        try click(bar, at: CGPoint(x: circle.midX, y: circle.midY))
        bar.show(after, transition: .none)
        #expect(frame(bar, .more) == circle && frame(bar, .muteVoice) == mic, "圆不动，麦克风也不动")
        #expect(frame(bar, .stop) == nil)
        try click(bar, at: CGPoint(x: circle.midX, y: circle.midY))
        #expect(received == [.stop, .more])
        let end = try #require(frame(bar, .endVoice))
        #expect(end.maxX < circle.minX && end.minX > mic.maxX, "结束对话在两个钮中间，手上有事时那儿空着")
        #expect(!bar.panel.isKeyWindow, "测试全程不碰键盘")
    }

    @Test("⇥ 选中停止钮，做完后焦点还在它上面，空格按下去是“⋯”")
    func keyboardFocusStaysOnTheCircle() throws {
        let bar = try makeHiddenBar(flowScene(working, at: 2.5))
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }

        // 从左到右：光珠、麦克风、最右边的钮。
        for expected in [BarAction.quietOn, .muteVoice, .stop] {
            _ = try press(Shortcut.tab, "\t", on: bar)
            #expect(bar.renderer.focusedAction == expected)
        }
        #expect(try press(49, " ", on: bar))
        bar.show(flowScene(finished, at: 4.5), transition: .none)
        #expect(bar.renderer.focusedAction == .more, "焦点环跟着那个圆")
        #expect(try press(49, " ", on: bar))
        #expect(received == [.stop, .more])
        // 再按一次 ⇥ 从头来。
        _ = try press(Shortcut.tab, "\t", on: bar)
        #expect(bar.renderer.focusedAction == .quietOn)
    }

    @Test("焦点在麦克风钮上时静音、恢复：焦点还在它上面")
    func keyboardFocusStaysOnTheMicrophone() throws {
        let bar = try makeHiddenBar(flowScene(working, at: 2.5))
        defer { bar.panel.orderOut(nil) }
        try tab(to: .muteVoice, on: bar)
        bar.show(flowScene(working + [.inbound(.voice(VoiceMessage(available: true, state: .live, muted: true)), at: 2.6)], at: 2.7), transition: .morph)
        #expect(bar.renderer.focusedAction == .unmuteVoice)
    }

    @Test("选中的钮没有了，焦点就没有了：空格不会按到确认卡的“发送”上")
    func focusNeverJumpsToAnotherButton() throws {
        let bar = try makeHiddenBar(flowScene(working, at: 2.5))
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }
        try tab(to: .stop, on: bar)

        let asking = flowScene(working + [.inbound(.confirm(ConfirmMessage(id: "c1", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 3)], at: 3.1)
        #expect(asking.kind == .confirming)
        bar.show(asking, transition: .morph)
        #expect(bar.renderer.focusedAction == nil)
        #expect(try !press(49, " ", on: bar), "空格谁也没按")
        #expect(received.isEmpty)
    }

    @Test("esc：有事在做是停止，没有事是结束对话")
    func escapeStopsOrEnds() throws {
        let bar = try makeHiddenBar(flowScene(working, at: 2.5))
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }
        #expect(try press(Shortcut.escape, "\u{1B}", on: bar))
        bar.show(flowScene(finished, at: 4.5), transition: .none)
        #expect(try press(Shortcut.escape, "\u{1B}", on: bar))
        #expect(received == [.stop, .endVoice])
    }

    @Test("读屏：还是同一个元素，名字从“停止”变成“更多”，按下去也跟着变")
    func screenReaderElementKeepsItsPlace() throws {
        let bar = try makeHiddenBar(flowScene(working, at: 2.5))
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }
        func last() -> BarActionElement? { bar.accessibilityElements().compactMap { $0 as? BarActionElement }.last }

        let before = try #require(last())
        #expect(before.accessibilityLabel() == Copy.stop)
        #expect(last() === before, "再问一次还是它")
        bar.show(flowScene(finished, at: 4.5), transition: .none)
        // 旁白手里还拿着原来的元素：不用重新问，按下去也是现在的用处。
        #expect(before.accessibilityPerformPress())
        #expect(received == [.more])
        let after = try #require(last())
        #expect(after === before)
        #expect(after.accessibilityLabel() == Copy.more && after.accessibilityRole() == .menuButton, "读得出来点了会出菜单")
    }

    @Test("读屏：文字一秒来好几次，不打断它；钮变了才说一声；读到的总是最新的那句")
    func screenReaderIsNotToldAboutEveryWord() throws {
        let bar = try makeHiddenBar(flowScene(SnapshotScenes.talking, at: 1.5))
        defer { bar.panel.orderOut(nil) }
        var told = 0
        bar.tellScreenReader = { _ in told += 1 }
        let text = "把状态切到待审批，勾选赵桂英，点批量通过"
        var events = SnapshotScenes.talking
        for n in 1...text.count {
            events.append(s.heard(String(text.prefix(n)), at: 2 + Double(n) * 0.1))
            bar.show(flowScene(events, at: 2 + Double(n) * 0.1), transition: .none)
        }
        #expect(told == 0, "只是多了几个字")
        #expect(bar.root.accessibilityLabel()?.contains(text) == true)

        events += [s.given("把状态切到待审批，", at: 5), SnapshotScenes.acting(at: 5)]
        bar.show(flowScene(events, at: 5), transition: .none)
        #expect(told == 1, "“⋯”变成了停止")
        events += [s.heard(text, final: true, at: 5.5), s.given(text, final: true, at: 5.5)]
        bar.show(flowScene(events, at: 5.5), transition: .none)
        #expect(told == 1, "定稿了也不说")
        events.append(.inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: 6))
        bar.show(flowScene(events, at: 6), transition: .none)
        #expect(told == 2, "停止变回了“⋯”")
        #expect(bar.root.accessibilityLabel()?.contains("已全部完成") == true, "停在上面时读得到做到哪了")
    }
}
