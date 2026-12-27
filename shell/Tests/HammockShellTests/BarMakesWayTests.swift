import AppKit
import ShellCore
import Testing

@testable import HammockShell

// 它用的是用户的真鼠标：要点的地方不能被胶囊、字幕挡着，它的点击也不能落在胶囊上。
// 一个真的胶囊，放在所有屏幕之外；“那块屏幕”、鼠标在哪、现在几点都是假的，不碰用户的鼠标和键盘。

/// 胶囊此刻在“屏幕”上的哪儿（AppKit 全局坐标）。
@MainActor private func capsuleRect(of bar: BarController) -> CGRect {
    guard let scene = bar.scene else { return .zero }
    let rect = bar.windowLayout.capsuleRect(size: bar.renderer.capsuleSize(for: scene), anchor: .top)
    return CGRect(origin: bar.windowLayout.screenPoint(CGPoint(x: rect.minX, y: rect.maxY), windowFrame: bar.panel.frame), size: rect.size)
}

@MainActor private final class FakeDesk {
    let bar: BarController
    /// 胶囊所在的那块“屏幕”：胶囊在它上边正中。
    let screen: CGRect
    var now = 100.0
    var mouse = CGPoint(x: -1, y: -1)

    init(_ scene: BarScene, width: CGFloat = 1440) throws {
        bar = try makeHiddenBar(scene)
        let capsule = capsuleRect(of: bar)
        let desk = CGRect(x: capsule.midX - width / 2, y: capsule.maxY + 10 - 900, width: width, height: 900)
        screen = desk
        bar.stageBounds = { desk }
        bar.time = { [weak self] in self?.now ?? 0 }
        bar.stage.time = bar.time
        bar.mouseLocation = { [weak self] in self?.mouse ?? .zero }
    }

    var capsule: CGRect { capsuleRect(of: bar) }

    /// 过 `seconds` 秒，面板一帧一帧地走。
    func run(_ seconds: Double) {
        let end = now + seconds
        while now < end {
            now += 1.0 / 60
            bar.stage.step(now)
        }
    }

    func moveMouse(to point: CGPoint, byAgent: Bool) {
        mouse = point
        bar.mouseMoved(byAgent: byAgent)
    }

    func close() { bar.panel.orderOut(nil) }
}

@MainActor private func working() -> BarScene {
    flowScene([.inbound(.state(StateMessage(state: .acting, display: 1)), at: 0)], at: 1)
}

@MainActor
@Suite("给它自己要点的地方让路：真的胶囊", .serialized)
struct BarMakesWayTests {
    @Test("要点胶囊底下：当场就点得穿，然后横着滑开，上下不动；1.2 秒后回来")
    func slidesAside() throws {
        let desk = try FakeDesk(working())
        defer { desk.close() }
        let home = desk.capsule
        desk.moveMouse(to: home.center, byAgent: false)
        #expect(!desk.bar.panel.ignoresMouseEvents, "人的鼠标停在上面：接点击")

        let target = CGRect(x: home.midX + 10, y: home.midY - 10, width: 60, height: 24)
        desk.bar.makeWay(for: target)
        #expect(desk.bar.panel.ignoresMouseEvents, "还没开始挪，点击已经穿得过去了")
        #expect(desk.capsule == home, "动画随后")
        desk.run(0.05)
        let early = desk.capsule
        #expect(early.minX != home.minX, "50 毫秒时已经在走")
        desk.run(0.5)
        let aside = desk.capsule
        #expect(!aside.intersects(target.insetBy(dx: -CapsuleDodge.gap, dy: -CapsuleDodge.gap)))
        #expect(aside.minY == home.minY && aside.size == home.size)
        #expect(desk.bar.panel.alphaValue == 1)

        desk.now += 1
        desk.bar.look()
        desk.run(0.6)
        #expect(desk.capsule == home, "1.2 秒没有新的，回原处")
    }

    @Test("没地方去：淡到 35%，点得穿；人的鼠标移上去也不接，直到它停手")
    func fadesWhenThereIsNoRoom() throws {
        let desk = try FakeDesk(working(), width: 260)
        defer { desk.close() }
        let home = desk.capsule
        desk.bar.makeWay(for: CGRect(x: home.midX - 20, y: home.midY - 10, width: 40, height: 20))
        desk.run(0.3)
        #expect(desk.capsule == home)
        #expect(abs(desk.bar.panel.alphaValue - 0.35) < 0.001)
        desk.moveMouse(to: home.center, byAgent: false)
        #expect(desk.bar.panel.ignoresMouseEvents)
        desk.bar.handsOff()
        #expect(!desk.bar.panel.ignoresMouseEvents, "它停手了：马上点得到")
        desk.run(0.4)
        #expect(desk.bar.panel.alphaValue == 1)
    }

    @Test("它要点的那一块，谁动的鼠标都点得穿：就算系统没把标签带过来")
    func clicksInTheTargetAlwaysPass() throws {
        let desk = try FakeDesk(working())
        defer { desk.close() }
        let home = desk.capsule
        desk.bar.makeWay(for: CGRect(x: home.midX - 5, y: home.midY - 5, width: 10, height: 10))
        // 胶囊刚开始挪，鼠标已经到了，而且看起来像是人动的。
        desk.moveMouse(to: home.center, byAgent: false)
        #expect(desk.bar.panel.ignoresMouseEvents)
    }

    @Test("字幕也算：点在字幕底下，胶囊带着字幕一起让")
    func captionCounts() throws {
        let desk = try FakeDesk(working())
        defer { desk.close() }
        desk.bar.showCaption(CaptionModel(id: 1, text: "左边这一列是这个月新增的，右边是上个月的，差得最多的是第三行。", final: true, wide: true, startedAt: 0), interval: 0)
        let home = desk.capsule, words = try #require(desk.bar.footprint.last)
        #expect(desk.bar.footprint.count == 2 && words.maxY < home.minY)
        desk.bar.makeWay(for: CGRect(x: words.midX, y: words.midY, width: 4, height: 4))
        desk.run(0.6)
        #expect(desk.capsule.minX != home.minX)
        #expect(desk.capsule.minY == home.minY)
    }

    @Test("离得远就不动；它的鼠标移进胶囊不接点击，停下一会儿就接")
    func agentMovesAreNotYours() throws {
        let desk = try FakeDesk(working())
        defer { desk.close() }
        let home = desk.capsule
        desk.bar.makeWay(for: CGRect(x: home.midX, y: home.minY - 300, width: 40, height: 20))
        desk.run(0.3)
        #expect(desk.capsule == home && desk.bar.panel.alphaValue == 1)
        desk.now += 5
        desk.moveMouse(to: home.center, byAgent: true)
        #expect(desk.bar.panel.ignoresMouseEvents)
        desk.now += 0.31
        desk.bar.look()
        #expect(!desk.bar.panel.ignoresMouseEvents, "它停下 0.3 秒以后，你直接点也点得到")
        desk.moveMouse(to: CGPoint(x: home.midX + 2, y: home.midY), byAgent: false)
        #expect(!desk.bar.panel.ignoresMouseEvents)
    }

    @Test("确认卡不让：开着的时候鼠标是你的")
    func cardsStay() throws {
        let desk = try FakeDesk(working())
        defer { desk.close() }
        desk.bar.makeWay(for: CGRect(origin: desk.capsule.center, size: CGSize(width: 4, height: 4)))
        desk.run(0.5)
        let card = flowScene([.inbound(.confirm(ConfirmMessage(id: "c", title: "把合同发给赵敏？", primary: "发送", secondary: "取消")), at: 0)], at: 1)
        desk.bar.show(card, transition: .morph)
        desk.run(0.6)
        let place = desk.capsule
        #expect(abs(place.midX - desk.screen.midX) < 1, "回到原处")
        desk.bar.makeWay(for: CGRect(origin: place.center, size: CGSize(width: 4, height: 4)))
        desk.run(0.5)
        #expect(desk.capsule == place && desk.bar.panel.alphaValue == 1)
        desk.moveMouse(to: place.center, byAgent: false)
        #expect(!desk.bar.panel.ignoresMouseEvents, "卡随时点得到")
    }

    @Test("让开的时候变形、换字，不会跳回去；没在让的时候从不碰面板的位置")
    func scenesChangeWhileAside() throws {
        let desk = try FakeDesk(working())
        defer { desk.close() }
        let origin = desk.bar.panel.frame.origin
        desk.bar.show(working(), transition: .none)
        desk.run(0.1)
        #expect(desk.bar.panel.frame.origin == origin)
        desk.bar.makeWay(for: CGRect(origin: desk.capsule.center, size: CGSize(width: 4, height: 4)))
        desk.run(0.6)
        let aside = desk.bar.panel.frame.origin
        #expect(aside != origin)
        let ear = flowScene([.inbound(.voice(VoiceMessage(available: true, state: .live, local: true)), at: 0)], at: 1)
        desk.bar.show(ear, transition: .morph)
        desk.run(0.6)
        #expect(desk.bar.panel.frame.origin.y == origin.y)
        #expect(desk.bar.panel.frame.origin == aside, "换小了也不碍事，就待在让开的地方")
    }

    @Test("只是点一下、没拖：让开的位置不丢，到时间照样回来")
    func clickingWhileAside() throws {
        let desk = try FakeDesk(working())
        defer { desk.close() }
        let home = desk.capsule
        desk.bar.makeWay(for: CGRect(origin: home.center, size: CGSize(width: 4, height: 4)))
        desk.run(0.6)
        let event = try #require(NSEvent.mouseEvent(with: .leftMouseDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: desk.bar.panel.windowNumber,
                                                    context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
        let layout = desk.bar.windowLayout.capsuleRect(size: home.size, anchor: .top)
        let spot = CGPoint(x: layout.minX + 40, y: layout.midY)
        desk.bar.mouseDown(event, at: spot)
        desk.bar.mouseUp(event, at: spot)
        desk.now += 2
        desk.bar.look()
        desk.run(0.6)
        #expect(desk.capsule == home)
    }
}

@MainActor
@Suite("换屏", .serialized)
struct StageCrossingTests {
    @Test("在原地淡没，到了那边再淡出来：0.16 秒 + 0.22 秒，中间搬一次")
    func fadesAcross() throws {
        let bar = try makeHiddenBar(working())
        defer { bar.panel.orderOut(nil) }
        var now = 10.0, moves = 0
        bar.stage.time = { now }
        let start = bar.panel.frame.origin
        bar.stage.cross(out: 0.16, into: 0.22) {
            moves += 1
            bar.panel.setFrameOrigin(NSPoint(x: start.x - 3000, y: start.y))
        }
        var alphas: [(Double, CGFloat)] = []
        for _ in 0..<30 {
            now += 1.0 / 60
            bar.stage.step(now)
            alphas.append((bar.panel.frame.minX, bar.panel.alphaValue))
        }
        #expect(moves == 1)
        let before = alphas.filter { $0.0 == start.x }.map(\.1), after = alphas.filter { $0.0 != start.x }.map(\.1)
        #expect(before == before.sorted(by: >) && after == after.sorted(), "先一路变淡，再一路变实")
        #expect(before.count >= 8 && before.count <= 11 && after.first! < 0.05)
        #expect(bar.panel.alphaValue == 1)
    }
}

@MainActor
@Suite("外壳的层：都不拿焦点、都点得穿", .serialized)
struct OverlayPanelRulesTests {
    @Test func everyLayerIsClickThroughAndStaysOut() throws {
        _ = NSApplication.shared
        let panel = OverlayPanel.make(level: InkLayerManager.level, behavior: [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle])
        #expect(panel.ignoresMouseEvents && !panel.canBecomeKey && !panel.canBecomeMain)
        #expect(panel.styleMask.contains(.nonactivatingPanel))
        #expect(GlowLayerManager.level.rawValue > InkLayerManager.level.rawValue, "光在墨上面")
        #expect(GlowLayerManager.level.rawValue < Int(CGWindowLevelForKey(.cursorWindow)), "系统的指针永远在最上面")
    }
}
