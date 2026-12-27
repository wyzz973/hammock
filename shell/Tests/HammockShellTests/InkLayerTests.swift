import AppKit
import ShellCore
import Testing

@testable import HammockShell

// 画在屏幕上的两层：墨和标签、跟着真鼠标的光。面板全放在所有屏幕之外，鼠标和时间都是假的。

/// 两块并排的假屏幕：左边一块、右边一块，都在用户看不到的地方。
@MainActor private let spots = [ScreenSpot(frame: CGRect(x: -30000, y: -30000, width: 600, height: 400), scale: 2),
                                ScreenSpot(frame: CGRect(x: -29400, y: -30000, width: 600, height: 400), scale: 2)]
@MainActor private var geometry: DesktopGeometry { DesktopGeometry(primaryHeight: NSScreen.primaryHeight) }
/// 左边那块屏幕的左上角（屏幕点坐标，y 向下）。
@MainActor private var corner: CGPoint { geometry.quartz(fromAppKit: spots[0].frame).origin }

@MainActor private func stroke(_ shape: InkShape, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, text: String? = nil, id: String = "a", ttlMs: Int = 0) -> InboundMessage {
    .ink(InkMessage(id: id, shape: shape, rect: CGRect(x: corner.x + x, y: corner.y + y, width: w, height: h), text: text, ttlMs: ttlMs))
}

@MainActor private final class Board {
    var now = 50.0
    var board = InkBoard()
    let layer = InkLayerManager(theme: .standard)

    init() {
        _ = NSApplication.shared
        MotionPreference.reduced = { false }
        layer.screens = { spots }
        layer.isLocked = { false }
        layer.time = { [weak self] in self?.now ?? 0 }
        layer.rebuild()
    }

    func add(_ message: InboundMessage) {
        switch message {
        case .ink(let m): board.add(.stroke(m), at: now, .standard)
        case .label(let m): board.add(.label(m), at: now, .standard)
        default: break
        }
        layer.update(board.entries)
    }

    func clear() {
        board.clear(ids: nil, at: now, .standard)
        layer.update(board.entries)
    }

    /// 过 `seconds` 秒，一帧一帧地画；和真界面一样，不用画了就停。
    func run(_ seconds: Double) {
        let end = now + seconds
        while now < end {
            now += 1.0 / 60
            for p in layer.panels { p.canvas.step(now) }
        }
        board.tick(now, .standard)
        layer.update(board.entries)
    }

    var painted: Int { layer.panels.map(\.canvas.painted).reduce(0, +) }
    var visible: [Bool] { layer.panels.map(\.panel.isVisible) }

    /// 两块屏幕上画出来的墨，拼在一张图里。
    func picture() throws -> Pixels {
        let ctx = try #require(PaintKit.bitmap(size: CGSize(width: 1200, height: 400), scale: 2))
        ctx.translateBy(x: -corner.x, y: -corner.y)
        for p in layer.panels {
            ctx.saveGState()
            ctx.clip(to: p.canvas.area)
            p.canvas.render(in: ctx)
            ctx.restoreGState()
        }
        return try Pixels(try #require(ctx.makeImage()))
    }

    func close() { layer.panels.forEach { $0.panel.orderOut(nil) } }
}

@MainActor
@Suite("墨和标签那一层", .serialized)
struct InkLayerTests {
    @Test("没有东西时面板收着、编号照样报；画在哪块屏就只亮哪块；擦掉以后收起来")
    func panelsComeAndGo() {
        let b = Board()
        defer { b.close() }
        #expect(b.layer.panelNumbers.count == 2 && Set(b.layer.panelNumbers).count == 2)
        #expect(b.visible == [false, false])
        b.add(stroke(.circle, x: 100, y: 100, w: 200, h: 80))
        #expect(b.visible == [true, false])
        b.run(1)
        b.clear()
        b.run(0.1)
        #expect(b.visible == [true, false], "还在化")
        b.run(0.4)
        #expect(b.visible == [false, false])
    }

    @Test("落笔时一帧一帧地画，画完就一张都不再画；连帧都不要了")
    func paintsOnlyWhileMoving() {
        let b = Board()
        defer { b.close() }
        b.add(stroke(.circle, x: 100, y: 100, w: 200, h: 80, text: "看这里"))
        b.run(0.3)
        let half = b.painted
        #expect(half > 10)
        b.run(1.2)
        let done = b.painted
        #expect(done > half)
        #expect(b.layer.panels.allSatisfy { !$0.canvas.step(b.now) }, "没有东西在动，不再要下一帧")
        b.run(3)
        #expect(b.painted == done)
        // 再来一笔：先前那笔不重画。
        b.add(stroke(.underline, x: 100, y: 260, w: 120, h: 20, id: "b"))
        b.run(1)
        #expect(b.painted - done < done)
    }

    @Test("一笔跨两块屏：两边各画各的，交界处接得上")
    func acrossTwoScreens() throws {
        let b = Board()
        defer { b.close() }
        b.add(stroke(.box, x: 480, y: 120, w: 240, h: 100))
        b.run(1.5)
        #expect(b.visible == [true, true])
        let p = try b.picture()
        // 上边那条横线在 y ≈ 120 附近：交界（x = 600）两边的墨一样多，中间没有缺口。
        let columns = stride(from: 590.0, to: 610, by: 0.5).map { p.ink(in: CGRect(x: $0, y: 100, width: 0.5, height: 40)) }
        #expect(columns.min()! > 0.8 * columns.max()!, "\(columns.map { Int($0) })")
    }

    @Test("标签只在一块屏上出一张；它要点的地方压着标签，标签淡到 35%，过 1.2 秒回来")
    func labelsMakeWay() throws {
        let b = Board()
        defer { b.close() }
        b.add(stroke(.circle, x: 100, y: 150, w: 160, h: 60, text: "这个月新增的"))
        b.run(1.2)
        #expect(b.layer.panels.map { $0.canvas.labelFrames.count } == [1, 0])
        let label = try #require(b.layer.panels[0].canvas.label("a"))
        #expect(label.alphaValue == 1)
        b.layer.makeWay(for: CGRect(x: label.place.midX - 10, y: label.place.midY - 5, width: 20, height: 10))
        b.run(0.3)
        #expect(abs(label.alphaValue - 0.35) < 0.001)
        // 它正要点的地方，新标签不往上放。
        let area = CGRect(x: corner.x + 300, y: corner.y + 90, width: 200, height: 60)
        b.layer.makeWay(for: area)
        b.add(stroke(.underline, x: 200, y: 110, w: 90, h: 20, text: "上个月的", id: "b"))
        #expect(try #require(b.layer.panels[0].canvas.labelFrames["b"]).intersects(area) == false)
        b.run(1.3)
        b.layer.refresh()
        b.run(0.4)
        #expect(label.alphaValue == 1)
    }

    @Test("让开胶囊和字幕")
    func labelsAvoidTheCapsule() throws {
        let b = Board()
        defer { b.close() }
        let capsule = CGRect(x: corner.x + 180, y: corner.y + 90, width: 300, height: 60)
        b.layer.occupied = { [capsule] }
        b.add(stroke(.circle, x: 100, y: 150, w: 100, h: 40, text: "这个月新增的"))
        #expect(try #require(b.layer.panels[0].canvas.labelFrames["a"]).intersects(capsule) == false)
    }

    @Test("锁屏时收起来，解锁再出来，已经画好的不再重新落笔")
    func lockedScreen() throws {
        let b = Board()
        defer { b.close() }
        b.add(stroke(.circle, x: 100, y: 100, w: 200, h: 80))
        b.run(1.5)
        b.layer.isLocked = { true }
        b.layer.refresh()
        #expect(b.visible == [false, false])
        b.now += 30
        b.layer.isLocked = { false }
        b.layer.refresh()
        #expect(b.visible == [true, false])
        #expect(!b.layer.panels[0].canvas.step(b.now), "一下子就是画好的样子")
        #expect(try b.picture().ink(in: CGRect(x: 80, y: 80, width: 240, height: 120)) > 500)
    }
}

@MainActor private final class Hand {
    var now = 50.0
    var mouse = CGPoint(x: corner.x + 100, y: corner.y + 100)
    let layer = GlowLayerManager(theme: .standard)

    init() {
        _ = NSApplication.shared
        MotionPreference.reduced = { false }
        layer.screens = { spots }
        layer.isLocked = { false }
        layer.time = { [weak self] in self?.now ?? 0 }
        layer.mouse = { [weak self] in self?.mouse ?? .zero }
        layer.rebuild()
    }

    func say(_ x: CGFloat, _ y: CGFloat, _ gesture: PointerGesture = .click) {
        layer.begin(RealPointer(point: CGPoint(x: corner.x + x, y: corner.y + y), gesture: gesture, seconds: 0.12))
    }

    @discardableResult func run(_ seconds: Double, to x: CGFloat? = nil, _ y: CGFloat = 100) -> Bool {
        let from = mouse, start = now, end = now + seconds
        var more = true
        while now < end {
            now += 1.0 / 60
            if let x {
                let u = min(1, (now - start) / seconds)
                mouse = CGPoint(x: from.x + (corner.x + x - from.x) * u, y: from.y + (corner.y + y - from.y) * u)
            }
            more = layer.step(now)
        }
        return more
    }

    var visible: [Bool] { layer.panels.map(\.panel.isVisible) }
    func close() { layer.panels.forEach { $0.panel.orderOut(nil) } }
}

@MainActor
@Suite("真鼠标的光那一层", .serialized)
struct GlowLayerTests {
    @Test("说要动才亮，面板只在鼠标所在的那块屏上；歇稳了不再要下一帧；停手熄掉、收起来")
    func lifecycle() {
        let h = Hand()
        defer { h.close() }
        #expect(h.layer.panelNumbers.count == 2 && h.visible == [false, false])
        h.say(300, 100)
        h.run(0.12, to: 300)
        #expect(h.visible == [true, false])
        let resting = h.run(3)
        #expect(!resting, "歇着的时候一帧都不画")
        #expect(h.visible == [true, false], "还淡淡地亮着")
        h.layer.end()
        #expect(!h.run(0.4))
        #expect(h.visible == [false, false])
    }

    @Test("从一块屏走到另一块：光跟过去，走过来的那块歇下来就收掉")
    func followsAcrossScreens() {
        let h = Hand()
        defer { h.close() }
        h.say(900, 100)
        h.run(0.12, to: 900)
        h.run(0.1)
        #expect(h.visible == [true, true])
        h.run(3)
        #expect(h.visible == [false, true])
    }

    @Test("没有 pointer 消息，用户自己动鼠标：不亮")
    func yourOwnMouse() {
        let h = Hand()
        defer { h.close() }
        h.layer.mouseMoved(byAgent: false)
        h.run(0.3, to: 300)
        #expect(h.visible == [false, false])
    }
}
