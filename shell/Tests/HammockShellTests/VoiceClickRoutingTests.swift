import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 对话的几个钮：点下去送到了哪里，走系统真正的分发（和 BarClickRoutingTests 一样的办法）。
///
/// 一个真的胶囊，放在所有屏幕之外（用户看不到），面板全程不是 key window（不碰用户的键盘），
/// 鼠标事件直接交给面板，不动用户的鼠标；不往应用的事件队列里放事件，也不从里面取。
/// 每次点之前先确认这次点击归胶囊：点击要是落进文字编辑器，它会原地等一个永远不来的“松开”，测试就卡死了。
@MainActor
@Suite("对话的钮上的点击", .serialized)
struct VoiceClickRoutingTests {
    private func makeBar(_ scene: BarScene) throws -> BarController {
        _ = NSApplication.shared
        let screen = try #require(NSScreen.main, "需要一块屏幕来算胶囊的尺寸")
            let bar = BarController(theme: .standard, anchor: .top)
        bar.place(on: screen)  // 只算好窗口的尺寸；这时还没有场景，面板不上屏
        bar.panel.setFrameOrigin(NSPoint(x: -30000, y: -30000))
        bar.show(scene, transition: .none)  // 上屏，位置在所有屏幕之外
        return bar
    }

    private func scene(_ events: [ShellEvent], at t: Double) -> BarScene {
        var model = ShellModel()
        let reducer = ShellReducer()
        for event in events { _ = reducer.reduce(&model, event) }
        return BarSceneBuilder.build(model, now: t)
    }

    private let available = ShellEvent.inbound(.voice(VoiceMessage(available: true, state: .off)), at: 0)
    private let live = ShellEvent.inbound(.voice(VoiceMessage(available: true, state: .live)), at: 1)

    private func hit(_ bar: BarController, at point: CGPoint) -> NSView? {
        bar.root.hitTest(bar.root.superview.map { bar.root.convert(point, to: $0) } ?? point)
    }

    /// 在某个按钮的正中按下再松开，返回控制层收到的按钮。
    private func click(_ bar: BarController, _ action: BarAction) throws -> [BarAction] {
        let frame = try #require(bar.renderer.actionFrames().first { $0.action == action }?.frame, "场景里要有这个钮：\(action)")
        let point = CGPoint(x: frame.midX, y: frame.midY)
        try #require(hit(bar, at: point) === bar.root, "这次点击不归胶囊，不发")
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }
        let location = bar.root.convert(point, to: nil)
        func event(_ type: NSEvent.EventType) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                               windowNumber: bar.panel.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0)!
        }
        bar.panel.sendEvent(event(.leftMouseDown))
        bar.panel.sendEvent(event(.leftMouseUp))
        return received
    }

    @Test func micButtonOnTheInputBarStartsTheConversation() throws {
        let s = scene([available, .summon(at: 0.5)], at: 0.6)
        #expect(s.kind == .listening)
        let bar = try makeBar(s)
        defer { bar.panel.orderOut(nil) }
        #expect(!bar.input.isHidden, "召唤出来的输入条，文字区域上盖着输入框")
        // 麦克风钮在输入框右边，不在文字区域里。
        let mic = try #require(bar.renderer.actionFrames().first { $0.action == .startVoice }?.frame)
        #expect(mic.minX >= bar.input.frame.maxX, "麦克风钮不压在输入框上")
        #expect(try click(bar, .startVoice) == [.startVoice])
        #expect(!bar.panel.isKeyWindow, "测试全程不碰键盘")
    }

    @Test func endButtonOnTheConversationBarEndsIt() throws {
        let s = scene([available, .summon(at: 0.2), .action(.startVoice, origin: .physical, at: 0.5), live], at: 1.2)
        #expect(s.kind == .conversation)
        let bar = try makeBar(s)
        defer { bar.panel.orderOut(nil) }
        #expect(bar.input.isHidden, "对话条上没有输入框")
        #expect(try click(bar, .endVoice) == [.endVoice])
        // 麦克风钮也送得到：在听时点它是静音。
        #expect(try click(bar, .muteVoice) == [.muteVoice])
        #expect(try click(bar, .more) == [.more])
        #expect(!bar.panel.isKeyWindow)
    }

    @Test func smallMicOnTheStatusBarMutes() throws {
        let s = scene([available, .summon(at: 0.2), .action(.startVoice, origin: .physical, at: 0.5), live,
                       .inbound(.state(StateMessage(state: .acting)), at: 2),
                       .inbound(.step(StepMessage(title: "正在填写收件人")), at: 2.1)], at: 3)
        #expect(s.kind == .acting)
        #expect(s.actions.map(\.id) == [.muteVoice, .stop])
        let bar = try makeBar(s)
        defer { bar.panel.orderOut(nil) }
        let frames = Dictionary(bar.renderer.actionFrames().map { ($0.action, $0.frame) }, uniquingKeysWith: { a, _ in a })
        let mic = try #require(frames[.muteVoice])
        let stop = try #require(frames[.stop])
        #expect(abs(mic.width - 26) < 0.5, "小麦克风 26")
        #expect(abs((stop.minX - mic.maxX) - 6) < 0.5, "在停止钮左边，间距 6")
        #expect(try click(bar, .muteVoice) == [.muteVoice])
        #expect(try click(bar, .stop) == [.stop], "停止钮照旧")
        #expect(!bar.panel.isKeyWindow)
    }

    @Test func screenButtonLeftOfTheMicTurnsWatchingOff() throws {
        let watching = ShellEvent.inbound(.voice(VoiceMessage(available: true, state: .live, screen: .on)), at: 1)
        let s = scene([available, .summon(at: 0.2), .action(.startVoice, origin: .physical, at: 0.5), watching], at: 1.2)
        #expect(s.actions.map(\.id) == [.screenOff, .muteVoice, .endVoice, .more])
        let bar = try makeBar(s)
        defer { bar.panel.orderOut(nil) }
        let frames = Dictionary(bar.renderer.actionFrames().map { ($0.action, $0.frame) }, uniquingKeysWith: { a, _ in a })
        let screen = try #require(frames[.screenOff])
        let mic = try #require(frames[.muteVoice])
        #expect(abs(screen.width - 34) < 0.5 && screen.maxX < mic.minX, "屏幕钮（34）在麦克风钮左边")
        #expect(try click(bar, .screenOff) == [.screenOff])
        let labels = bar.accessibilityElements().compactMap { ($0 as? NSAccessibilityElement)?.accessibilityLabel() }
        #expect(labels.contains("屏幕，正在读取"))
        #expect(!bar.panel.isKeyWindow)
    }

    @Test func micButtonOnTheTimeUpCardStartsAgain() throws {
        let over = ShellEvent.inbound(.voice(VoiceMessage(available: true, state: .ended, reason: .limit)), at: 1800)
        let s = scene([available, live, over], at: 1801)
        #expect(s.kind == .voiceEnded && s.actions.map(\.id) == [.startVoice])
        let bar = try makeBar(s)
        defer { bar.panel.orderOut(nil) }
        #expect(try click(bar, .startVoice) == [.startVoice])
        let labels = bar.accessibilityElements().compactMap { ($0 as? NSAccessibilityElement)?.accessibilityLabel() }
        #expect(labels.contains(Copy.startTalkLabel(Shortcut.summonDefault.display)), "\(labels)")
        #expect(!bar.panel.isKeyWindow)
    }

    @Test func voiceButtonsHaveScreenReaderNames() throws {
        let s = scene([available, .summon(at: 0.2), .action(.startVoice, origin: .physical, at: 0.5), live], at: 1.2)
        let bar = try makeBar(s)
        defer { bar.panel.orderOut(nil) }
        let labels = bar.accessibilityElements().compactMap { ($0 as? NSAccessibilityElement)?.accessibilityLabel() }
        #expect(["麦克风，正在聆听", "结束对话", "更多"].allSatisfy(labels.contains), "\(labels)")
    }
}
