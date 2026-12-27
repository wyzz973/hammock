import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 胶囊上的点击到底送到了哪里，走系统真正的分发。
///
/// 它说完话在等你回答时最容易“点不动”，有两处要守住：点空白处，状态机要有动作；
/// 点文字区域（占大半个胶囊），系统会把点击交给输入框内部的编辑器，而面板那时不是 key window，
/// 输入框收不到按键，所以这时的点击要归胶囊。
///
/// 这里用一个真的胶囊，放在所有屏幕之外（用户看不到），面板全程不是 key window（不碰用户的键盘），
/// 鼠标事件直接交给面板，不动用户的鼠标。
@MainActor
@Suite("胶囊上的点击", .serialized)
struct BarClickRoutingTests {
    private func makeBar(_ scene: BarScene) throws -> BarController {
        _ = NSApplication.shared
        let screen = try #require(NSScreen.main, "需要一块屏幕来算胶囊的尺寸")
            let bar = BarController(theme: .standard, anchor: .top)
        bar.place(on: screen)  // 只算好窗口的尺寸；这时还没有场景，面板不上屏
        bar.panel.setFrameOrigin(NSPoint(x: -30000, y: -30000))
        bar.show(scene, transition: .none)  // 上屏，位置在所有屏幕之外
        return bar
    }

    /// 它说完一句话，在等你回答：主机让显示输入条，不是你召唤的。
    private func awaitingReply() -> (ShellModel, BarScene) {
        var model = ShellModel()
        let reducer = ShellReducer()
        _ = reducer.reduce(&model, .inbound(.state(StateMessage(state: .listening)), at: 1))
        return (model, BarSceneBuilder.build(model, now: 1))
    }

    /// 在胶囊的某一点按下再松开。
    ///
    /// 只在点击归胶囊时才发：点击要是落进文字编辑器，它会原地等一个永远不来的“松开”，测试就卡死了。
    /// 也不往应用的事件队列里放事件、不从队列里取事件：那会让测试进程的主循环提前结束，
    /// 进程以“成功”退出，而后面的测试根本没跑。
    private func click(_ bar: BarController, at point: CGPoint) throws {
        try #require(hit(bar, at: point) === bar.root, "这次点击不归胶囊，不发")
        let location = bar.root.convert(point, to: nil)
        func event(_ type: NSEvent.EventType) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                               windowNumber: bar.panel.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0)!
        }
        bar.panel.sendEvent(event(.leftMouseDown))
        bar.panel.sendEvent(event(.leftMouseUp))
    }

    private func hit(_ bar: BarController, at point: CGPoint) -> NSView? {
        bar.root.hitTest(bar.root.superview.map { bar.root.convert(point, to: $0) } ?? point)
    }

    @Test func clickingTheTextAreaWhileItWaitsReachesTheCapsule() throws {
        let (model, scene) = awaitingReply()
        let bar = try makeBar(scene)
        defer { bar.panel.orderOut(nil) }
        #expect(!bar.input.isHidden, "等你回答时画的是输入条，文字区域上盖着输入框")
        #expect(!bar.panel.isKeyWindow, "这时胶囊没有键盘")
        var clicks = 0
        bar.onBackgroundClick = { clicks += 1 }
        let textArea = CGPoint(x: bar.input.frame.midX, y: bar.input.frame.midY)
        #expect(hit(bar, at: textArea) === bar.root, "胶囊没有键盘时，文字区域上的点击归胶囊，不归输入框")
        try click(bar, at: textArea)
        #expect(clicks == 1, "点文字区域要送到控制层")
        #expect(model.capsuleClick == .openReply, "控制层拿到这次点击后打开输入、拿键盘")
        #expect(!bar.panel.isKeyWindow, "测试全程不碰键盘")
    }

    @Test func clickingBesideTheTextAlsoReachesTheCapsule() throws {
        let (_, scene) = awaitingReply()
        let bar = try makeBar(scene)
        defer { bar.panel.orderOut(nil) }
        var clicks = 0
        bar.onBackgroundClick = { clicks += 1 }
        // 输入框左边是光珠
        try click(bar, at: CGPoint(x: bar.input.frame.minX - 24, y: bar.input.frame.midY))
        #expect(clicks == 1)
    }

    @Test func theInputKeepsItsClicksWhileYouAreTyping() throws {
        let (_, scene) = awaitingReply()
        let bar = try makeBar(scene)
        defer { bar.panel.orderOut(nil) }
        // 胶囊有键盘时（你在打字）：点文字区域是放光标、选字，归输入框。这里不真的去拿键盘，只换掉判断。
        bar.root.capsuleTakesInputClicks = { false }
        let textArea = CGPoint(x: bar.input.frame.midX, y: bar.input.frame.midY)
        let target = try #require(hit(bar, at: textArea))
        #expect(target !== bar.root)
        #expect(target === bar.input || target.isDescendant(of: bar.input))
    }
}
