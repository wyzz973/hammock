import AppKit
import ShellCore
import Testing

@testable import HammockShell

/// 对话开着时光珠是一个钮：点它让它安静，再点一下让它说话（docs/UX.md 第 6 节“边说边做”、第 12 节）。
///
/// 一个真的胶囊，放在所有屏幕之外，全程不拿键盘：点击和按键直接交给面板，不往应用的事件队列里放事件。
@MainActor
@Suite("不出声：点光珠、键盘和读屏", .serialized)
struct QuietBeadTests {
    private let s = SnapshotScenes.Sentence()

    /// 对话开着，你刚说了半句；`quiet` 是主机报的。
    private func talking(quiet: Bool) -> BarScene {
        flowScene(SnapshotScenes.talking + [s.heard("那下午的会呢", at: 2), SnapshotScenes.voiceStatus(2.1, quiet: quiet)], at: 2.5)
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

    private func press(_ key: UInt16, _ characters: String, on bar: BarController) throws -> Bool {
        let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                  windowNumber: bar.panel.windowNumber, context: nil, characters: characters,
                                                  charactersIgnoringModifiers: characters, isARepeat: false, keyCode: key))
        let handler = try #require(bar.panel.onKeyDown)
        return handler(event)
    }

    @Test("点光珠是让它安静，再点一下是让它说话；点在右下角的小喇叭上也一样")
    func clickingTheBead() throws {
        let bar = try makeHiddenBar(talking(quiet: false))
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = [], elsewhere = 0
        bar.onAction = { action, _ in received.append(action) }
        bar.onBackgroundClick = { elsewhere += 1 }
        let bead = try #require(frame(bar, .quietOn))
        try click(bar, at: CGPoint(x: bead.midX, y: bead.midY))
        #expect(received == [.quietOn])

        bar.show(talking(quiet: true), transition: .none)
        #expect(frame(bar, .quietOff) == bead, "钮不动")
        #expect(frame(bar, .quietOn) == nil)
        // 小喇叭最靠外的那一点。
        let g = Theme.standard.glass
        let corner = g.quietOffset + (g.quietBadge / 2 - 1) / 2.0.squareRoot()
        try click(bar, at: CGPoint(x: bead.midX + corner, y: bead.midY + corner))
        #expect(received == [.quietOn, .quietOff])
        #expect(elsewhere == 0, "不是点胶囊")
        #expect(!bar.panel.isKeyWindow, "测试全程不碰键盘")
    }

    /// 鼠标停在这个钮的正中间时，提示写什么。
    private func tip(_ bar: BarController, _ action: BarAction) throws -> String {
        let spot = try #require(frame(bar, action)).center
        return bar.view(bar.root, stringForToolTip: 0, point: spot, userData: nil)
    }

    @Test("没在对话时点光珠照旧是点胶囊；停在上面也没有提示")
    func clickingTheBeadWithoutAConversation() throws {
        let scene = flowScene([SnapshotScenes.acting(at: 1)], at: 1.5)
        #expect(scene.kind == .acting && scene.voice == nil)
        let bar = try makeHiddenBar(scene)
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = [], elsewhere = 0
        bar.onAction = { action, _ in received.append(action) }
        bar.onBackgroundClick = { elsewhere += 1 }
        // 光珠在胶囊里的位置；胶囊在哪，拿停止钮比出来。
        let layout = GlassBarLayoutEngine(theme: .standard).layout(scene)
        let spot = try #require(layout.bead), stop = try #require(frame(bar, .stop)), local = try #require(layout.hits.first { $0.action == .stop }?.frame)
        let bead = CGPoint(x: stop.minX - local.minX + spot.midX, y: stop.minY - local.minY + spot.midY)
        try click(bar, at: bead)
        #expect(received.isEmpty)
        #expect(elsewhere == 1)
        #expect(bar.tips.map(\.button) == [.more], "只有停止钮有提示")
        #expect(bar.view(bar.root, stringForToolTip: 0, point: bead, userData: nil).isEmpty)
    }

    @Test("对话开着时按召唤键打字：光珠还能点，点击区域不压在输入框上")
    func theBeadNextToTheInput() throws {
        let scene = flowScene(SnapshotScenes.talking + [.summon(at: 2)], at: 2.5)
        #expect(scene.kind == .listening && scene.voice != nil)
        let bar = try makeHiddenBar(scene)
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }
        let bead = try #require(frame(bar, .quietOn))
        #expect(!bar.input.isHidden)
        #expect(bead.maxX <= bar.input.frame.minX)
        try click(bar, at: CGPoint(x: bead.midX, y: bead.midY))
        #expect(received == [.quietOn])
        #expect(!bar.panel.isKeyWindow)
    }

    @Test("⇥ 选中光珠，空格切换，焦点还在它上面")
    func keyboard() throws {
        let bar = try makeHiddenBar(talking(quiet: false))
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, _ in received.append(action) }
        #expect(try press(Shortcut.tab, "\t", on: bar))
        #expect(bar.renderer.focusedAction == .quietOn, "从左到右，光珠是第一个")
        #expect(try press(49, " ", on: bar))
        bar.show(talking(quiet: true), transition: .none)
        #expect(bar.renderer.focusedAction == .quietOff)
        #expect(try press(49, " ", on: bar))
        #expect(received == [.quietOn, .quietOff])
    }

    @Test("读屏：光珠是第一个元素，读“关闭声音”“打开声音”；换了字还是同一个元素")
    func screenReader() throws {
        let bar = try makeHiddenBar(talking(quiet: false))
        defer { bar.panel.orderOut(nil) }
        var received: [BarAction] = []
        bar.onAction = { action, origin in
            #expect(origin == .accessibility)
            received.append(action)
        }
        func first() -> BarActionElement? { bar.accessibilityElements().compactMap { $0 as? BarActionElement }.first }
        let before = try #require(first())
        #expect(before.accessibilityLabel() == "关闭声音")
        #expect(before.accessibilityPerformPress())
        bar.show(talking(quiet: true), transition: .none)
        let after = try #require(first())
        #expect(after === before)
        #expect(after.accessibilityLabel() == "打开声音")
        #expect(after.accessibilityPerformPress())
        #expect(received == [.quietOn, .quietOff])
    }

    @Test("停在光珠上的提示和读屏用同样的字；外壳不在前台也能出")
    func toolTip() throws {
        let bar = try makeHiddenBar(talking(quiet: false))
        defer { bar.panel.orderOut(nil) }
        #expect(bar.panel.allowsToolTipsWhenApplicationIsInactive)
        #expect(try tip(bar, .quietOn) == "关闭声音")
        bar.show(talking(quiet: true), transition: .none)
        #expect(try tip(bar, .quietOff) == "打开声音")
    }

    @Test("只有图标的钮都有提示，写的是点下去会怎样；有字的钮没有")
    func everyIconHasATip() throws {
        let watching = SnapshotScenes.talking + [SnapshotScenes.voiceStatus(1.9, screen: .on)]
        let bar = try makeHiddenBar(flowScene(watching, at: 2))
        defer { bar.panel.orderOut(nil) }
        #expect(try [BarAction.quietOn, .screenOff, .muteVoice, .endVoice, .more].map { try tip(bar, $0) } == ["关闭声音", "停止读取屏幕", "静音", "结束对话", "更多"])
        bar.show(flowScene(watching + [SnapshotScenes.voiceStatus(2, muted: true, screen: .off), SnapshotScenes.acting(at: 2.1)], at: 2.5), transition: .none)
        #expect(try [BarAction.screenOn, .unmuteVoice, .stop].map { try tip(bar, $0) } == ["读取屏幕", "取消静音", "停止"])
        let card = flowScene([.inbound(.confirm(ConfirmMessage(id: "c1", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 1)], at: 1.1)
        bar.show(card, transition: .none)
        #expect(bar.tips.isEmpty)
    }

    @Test("提示挂在钮上：换了形态跟着钮走，钮没有了就拿掉")
    func toolTipFollowsTheBead() throws {
        let bar = try makeHiddenBar(talking(quiet: false))
        defer { bar.panel.orderOut(nil) }
        func beadTip() -> CGRect? { bar.tips.first { $0.button == BarAction.quietOn.button }?.frame }
        let before = try #require(beadTip())
        #expect(before == frame(bar, .quietOn))
        let status = flowScene(SnapshotScenes.talking + [SnapshotScenes.acting(at: 2)], at: 2.5)
        #expect(status.kind == .acting)
        bar.show(status, transition: .none)
        #expect(beadTip() == frame(bar, .quietOn) && beadTip() != before)
        bar.show(flowScene([SnapshotScenes.voiceStatus(0, state: .off)], at: 0), transition: .none)
        #expect(beadTip() == nil && bar.tips.map(\.button) == [.more])
    }

    @Test("快照里对话开着的每一种画面：有光珠就能点，没有就没有这个钮；只听不说的本来就不出声，光珠不是钮")
    func everyShapeAgrees() {
        let engine = GlassBarLayoutEngine(theme: .standard)
        let samples = (SnapshotScenes.bar() + SnapshotScenes.ears() + SnapshotScenes.flow()).filter { $0.scene.voice != nil }
        #expect(samples.count { $0.scene.voice?.local == false } > 20 && samples.count { $0.scene.voice?.local == true } > 5)
        for sample in samples {
            let layout = engine.layout(sample.scene)
            #expect((sample.scene.beadAction != nil) == (layout.bead != nil && sample.scene.voice?.local == false), "\(sample.id)")
            #expect(layout.hits.map(\.action).contains(.quietOn) == (sample.scene.beadAction?.id == .quietOn), "\(sample.id)")
        }
    }
}

/// 小喇叭怎么画。给定时刻离屏画出来，按像素核对：走的是真界面那条路（状态机、场景、图层、逐帧）。
@MainActor
@Suite("不出声：光珠右下角的小喇叭怎么画", .serialized)
struct QuietDrawingTests {
    private let g = Theme.standard.glass

    /// 开着的对话，走到第 2 秒。
    private func conversation(reducedMotion: Bool = false) -> OffscreenBar {
        let bar = OffscreenBar(theme: .standard, reducedMotion: reducedMotion)
        for event in SnapshotScenes.talking { bar.send(event) }
        bar.advance(to: 2)
        return bar
    }

    private func picture(_ bar: OffscreenBar, at t: Double) throws -> Pixels {
        let ctx = try #require(PaintKit.bitmap(size: OffscreenBar.size, scale: 2))
        bar.draw(at: t, in: ctx)
        return try Pixels(#require(ctx.makeImage()))
    }

    /// 一边走一边喂音量（主机每秒最多 30 次）。
    private func speak(_ bar: OffscreenBar, until t: Double, input: Double = 0, output: Double = 0) {
        while bar.clock < t {
            bar.renderer.setVoiceLevel(input: input, output: output)
            bar.advance(to: min(t, bar.clock + 1.0 / 30))
        }
    }

    /// 光珠的正中。
    private func middle(_ bar: OffscreenBar) throws -> CGPoint {
        let frame = try #require(bar.renderer.actionFrames().first { $0.action.button == .quietOn }?.frame)
        return CGPoint(x: frame.midX, y: frame.midY)
    }

    /// 从光珠中心往右下 45° 走 `d`。
    private func along(_ c: CGPoint, _ d: CGFloat) -> CGPoint { CGPoint(x: c.x + d / 2.0.squareRoot(), y: c.y + d / 2.0.squareRoot()) }

    private func alpha(_ p: Pixels, _ at: CGPoint) -> Double { p.dot(Int(at.x * p.scale), Int(at.y * p.scale)).a }

    private func away(_ x: Int, _ y: Int, from c: CGPoint) -> CGFloat { hypot((CGFloat(x) + 0.5) / 2 - c.x, (CGFloat(y) + 0.5) / 2 - c.y) }

    /// 小喇叭和缝对不对：圆片直径 16、是实的；外面 1.5 的一圈里没有光珠（只有圆片自己的影子）；再往外光珠还在。
    private func expectBitten(_ p: Pixels, around bead: CGPoint, beadRadius: CGFloat, _ comment: Comment, sourceLocation: SourceLocation = #_sourceLocation) {
        let badge = CGPoint(x: bead.x + 9.5, y: bead.y + 9.5)
        let near = p.dots(CGRect(x: badge.x - 12, y: badge.y - 12, width: 24, height: 24)).map { (d: away($0.x, $0.y, from: badge), c: away($0.x, $0.y, from: bead), a: $0.dot.a) }
        let disc = near.filter { $0.d < 7.5 }, gap = near.filter { $0.d > 8.4 && $0.d < 9.1 }, rest = near.filter { $0.d > 9.9 && $0.c < beadRadius - 0.6 }
        #expect(disc.allSatisfy { $0.a > 0.98 }, comment, sourceLocation: sourceLocation)
        #expect(gap.map(\.a).max() ?? 1 < 0.4, comment, sourceLocation: sourceLocation)
        #expect(!rest.isEmpty && rest.allSatisfy { $0.a > 0.9 }, comment, sourceLocation: sourceLocation)
    }

    @Test("直径 16 的小圆片在光珠右下角，外面留 1.5 的缝，光珠在那儿被咬掉")
    func theBadgeBitesTheBead() throws {
        let bar = conversation()
        let c = try middle(bar)
        #expect(g.quietBadge == 16 && g.quietGap == 1.5 && g.quietGlyph == 9)
        #expect(alpha(try picture(bar, at: 2), along(c, 11)) > 0.98, "没让它安静的时候光珠是完整的")
        bar.send(.action(.quietOn, origin: .physical, at: 2))
        let p = try picture(bar, at: 2.5)
        // 白边在 24 的光珠外面 1.5。
        expectBitten(p, around: c, beadRadius: 13.5, "对话条")
        // 上半边、左半边一点没动。
        #expect(alpha(p, CGPoint(x: c.x - 11, y: c.y)) > 0.98 && alpha(p, CGPoint(x: c.x, y: c.y - 11)) > 0.98)
    }

    @Test("小喇叭是灰的，和静音的麦克风钮同一套颜色")
    func theBadgeUsesTheMutedGrey() throws {
        let bar = conversation()
        let c = try middle(bar)
        bar.send(.action(.quietOn, origin: .physical, at: 2))
        bar.send(SnapshotScenes.voiceStatus(2.1, muted: true, quiet: true))
        let p = try picture(bar, at: 3)
        let mic = try #require(bar.renderer.actionFrames().first { $0.action == .unmuteVoice }?.frame)
        let badge = CGPoint(x: c.x + 9.5, y: c.y + 9.5)
        // 圆片的底：图案外面、边以内。
        let disc = p.dots(CGRect(x: badge.x - 8, y: badge.y - 8, width: 16, height: 16)).filter { (6.3...7.0).contains(away($0.x, $0.y, from: badge)) }.map(\.dot)
        let button = p.dots(mic).filter { (13...15).contains(away($0.x, $0.y, from: CGPoint(x: mic.midX, y: mic.midY))) }.map(\.dot)
        func mean(_ dots: [Pixels.Dot]) -> RGBA {
            let n = Double(dots.count)
            return RGBA(dots.map(\.r).reduce(0, +) / n, dots.map(\.g).reduce(0, +) / n, dots.map(\.b).reduce(0, +) / n, 1)
        }
        let a = mean(disc), b = mean(button)
        #expect(abs(a.r - b.r) < 0.02 && abs(a.g - b.g) < 0.02 && abs(a.b - b.b) < 0.02, "\(a) \(b)")
        // 图案：最深的地方是次要字色。
        let darkest = p.dots(CGRect(x: badge.x - 5, y: badge.y - 5, width: 10, height: 10)).map(\.dot).min { $0.r < $1.r }
        #expect(darkest?.isClose(to: g.ink2) == true, "\(String(describing: darkest))")
    }

    @Test("0.2 秒淡入、0.15 秒淡出，缝跟着圆片一起来一起走")
    func theBadgeAndTheGapFadeTogether() throws {
        let bar = conversation()
        let c = try middle(bar)
        // 圆片上光珠外面的一点；缝里、原来是光珠的一点。
        let onBadge = along(c, 9.5 * 2.0.squareRoot() + 6), inGap = along(c, 9.5 * 2.0.squareRoot() - 8.75)
        let glow = alpha(try picture(bar, at: 2), onBadge)
        bar.send(.action(.quietOn, origin: .physical, at: 2))
        #expect(alpha(try picture(bar, at: 2), inGap) > 0.98, "刚点下去，还没开始")
        let half = try picture(bar, at: 2.1), full = try picture(bar, at: 2.22)
        #expect(alpha(half, onBadge) > glow + 0.2 && alpha(half, onBadge) < 0.85, "\(alpha(half, onBadge))")
        #expect(alpha(half, inGap) > 0.4 && alpha(half, inGap) < 0.75, "\(alpha(half, inGap))")
        #expect(alpha(full, onBadge) > 0.98 && alpha(full, inGap) < 0.4)

        bar.send(.action(.quietOff, origin: .physical, at: 3))
        let leaving = try picture(bar, at: 3.075), gone = try picture(bar, at: 3.17)
        #expect(alpha(leaving, onBadge) < 0.85 && alpha(leaving, onBadge) > glow + 0.2)
        #expect(alpha(leaving, inGap) > 0.4 && alpha(leaving, inGap) < 0.85)
        #expect(alpha(gone, inGap) > 0.98, "光珠又完整了")
        #expect(abs(alpha(gone, onBadge) - glow) < 0.02)
    }

    /// 设置里没开“说出声”时点开对话：外壳先行显示，主机紧跟着回一条 connecting，带着 quiet。手上有没有事在做，画的是两种形态。
    private func opening(quiet: Bool, working: Bool, reducedMotion: Bool = false) -> OffscreenBar {
        let bar = OffscreenBar(theme: .standard, reducedMotion: reducedMotion)
        let before: [ShellEvent] = working ? [SnapshotScenes.acting(at: 0.1)] : []
        for event in [SnapshotScenes.voiceStatus(0, state: .off)] + before + [.summon(at: 0.2), .action(.startVoice, origin: .physical, at: 1),
                                                                             SnapshotScenes.voiceStatus(1.005, state: .connecting, quiet: quiet)] { bar.send(event) }
        return bar
    }

    @Test("点开就不出声的：光珠露出来的第一帧起，小喇叭和缝就在", arguments: [false, true])
    func quietFromTheFirstFrame(working: Bool) throws {
        // 减少动态效果时光珠不上下移，每一帧都问同一个点。
        let bar = opening(quiet: true, working: working, reducedMotion: true)
        #expect(bar.scene?.kind == (working ? .acting : .conversation) && bar.scene?.voice?.mic == .connecting)
        let c = try middle(bar), inGap = along(c, 9.5 * 2.0.squareRoot() - 8.75), bead = CGPoint(x: c.x - 11, y: c.y)
        var shown = 0
        for frame in 1...36 {
            let p = try picture(bar, at: 1.005 + Double(frame) / 60)
            guard alpha(p, bead) > 0.05 else { continue }
            shown += 1
            #expect(alpha(p, inGap) < alpha(p, bead) * 0.4, "第 \(frame) 帧：\(alpha(p, inGap)) \(alpha(p, bead))")
        }
        #expect(shown > 20)
    }

    @Test("点开就不出声的：别的照原来那样淡入，不会因为多了一条消息就一下子全冒出来", arguments: [false, true])
    func theRestFadesInAsBefore(working: Bool) throws {
        let hushed = opening(quiet: true, working: working), loud = opening(quiet: false, working: working)
        let c = try middle(hushed)
        #expect(try middle(loud) == c)
        // 小喇叭连影子占到的左右两边。
        let left = c.x + 9.5 - 16, right = c.x + 9.5 + 16
        for frame in stride(from: 1, through: 41, by: 2) {
            let t = 1.005 + Double(frame) / 60
            let a = try picture(hushed, at: t), b = try picture(loud, at: t)
            let off = zip(a.dots(a.bounds), b.dots(b.bounds)).filter { !(left..<right).contains(CGFloat($0.0.x) / 2) }.map { abs($0.0.dot.a - $0.1.dot.a) }.max() ?? 1
            #expect(off < 0.02, "第 \(frame) 帧")
        }
    }

    @Test("不出声时来了新字、做完一段、换了句子：小喇叭一直在，不跟着闪")
    func theBadgeStaysWhileTheTextChanges() throws {
        let bar = conversation(), s = SnapshotScenes.Sentence()
        let c = try middle(bar), inGap = along(c, 9.5 * 2.0.squareRoot() - 8.75)
        let badge = CGRect(x: c.x + 9.5 - 5.5, y: c.y + 9.5 - 5.5, width: 11, height: 11)
        bar.send(.action(.quietOn, origin: .physical, at: 2))
        let settled = try picture(bar, at: 2.5)
        let first: [ShellEvent] = [s.heard("切到待审批，", at: 3), s.given("切到待审批，", at: 3.02), SnapshotScenes.acting(at: 3.04)]
        let events = first + s.done("切到待审批，", at: 3.06) + [s.heard("切到待审批，勾选赵桂英", at: 3.08), SnapshotScenes.Sentence(turn: "v2").heard("再往下", at: 3.1)]
        for (i, event) in events.enumerated() {
            bar.send(event)
            let p = try picture(bar, at: event.time ?? 0)
            #expect(p.same(as: settled, in: badge), "第 \(i + 1) 条")
            #expect(alpha(p, inGap) < 0.4, "第 \(i + 1) 条")
        }
    }

    @Test("状态条上换了一步、⇥ 换了焦点：小喇叭一直在，不重新淡入")
    func theBadgeStaysWhileTheStatusBarChanges() throws {
        let bar = conversation(), s = SnapshotScenes.Sentence()
        bar.send(.action(.quietOn, origin: .physical, at: 2))
        for event in [s.heard("翻到下一页", final: true, at: 3), s.given("翻到下一页", final: true, at: 3), SnapshotScenes.acting(at: 3.1), .timer(.talkHold, at: 5.1)] { bar.send(event) }
        // 两步的字一样多：胶囊的宽度不变，光珠就不会挪动，好逐像素比。
        bar.send(.inbound(.step(StepMessage(title: "正在翻到下一页")), at: 5.2))
        bar.advance(to: 6)
        #expect(bar.scene?.kind == .acting)
        let c = try middle(bar), badge = CGRect(x: c.x + 9.5 - 5.5, y: c.y + 9.5 - 5.5, width: 11, height: 11)
        let settled = try picture(bar, at: 6)
        #expect(alpha(settled, along(c, 9.5 * 2.0.squareRoot() + 6)) > 0.98)
        bar.send(.inbound(.step(StepMessage(title: "正在打开下一页")), at: 6.1))
        #expect(try picture(bar, at: 6.1).same(as: settled, in: badge), "换了一步")
        for action in [BarAction.quietOn, .stop, nil] {
            bar.renderer.focusedAction = action
            #expect(try picture(bar, at: 6.2).same(as: settled, in: badge), "焦点在 \(String(describing: action))")
        }
    }

    @Test("不出声时不放细环：它的音量再大，也和没有声音时一模一样；开了减少动态效果也是")
    func noRingsWhileQuiet() throws {
        for reducedMotion in [false, true] {
            func shot(quiet: Bool, output: Double) throws -> (Pixels, CGPoint) {
                let bar = conversation(reducedMotion: reducedMotion)
                if quiet { bar.send(.action(.quietOn, origin: .physical, at: 2)) }
                speak(bar, until: 4, output: output)
                return (try picture(bar, at: 4), try middle(bar))
            }
            let (loud, c) = try shot(quiet: false, output: 0.9), (silent, _) = try shot(quiet: false, output: 0)
            let around = CGRect(x: c.x - 26, y: c.y - 26, width: 52, height: 52)
            #expect(!loud.same(as: silent, in: around), "会出声的时候看得见它在说话")
            let (quietLoud, _) = try shot(quiet: true, output: 0.9), (quietSilent, _) = try shot(quiet: true, output: 0)
            #expect(quietLoud.same(as: quietSilent, in: around), "减少动态效果：\(reducedMotion)")
        }
    }

    @Test("正放着环时让它安静：已经放出去的几圈跟着小喇叭淡掉，不突然没了")
    func ringsFadeWithTheBadge() throws {
        /// 光珠左边、环扫过的地方有多少墨。
        func ink(_ p: Pixels, _ c: CGPoint) -> Double { p.ink(in: CGRect(x: c.x - 24, y: c.y - 8, width: 9, height: 16)) }
        let bar = conversation(), still = conversation()
        let c = try middle(bar)
        speak(bar, until: 4, output: 0.9)
        speak(still, until: 4.2, output: 0)
        let floor = ink(try picture(still, at: 4.2), c)
        bar.send(.action(.quietOn, origin: .physical, at: 4))
        let before = ink(try picture(bar, at: 4), c) - floor
        speak(bar, until: 4.1, output: 0.9)
        let middle = ink(try picture(bar, at: 4.1), c) - floor
        speak(bar, until: 4.22, output: 0.9)
        let after = ink(try picture(bar, at: 4.22), c) - floor
        #expect(before > 5 && middle > before * 0.15 && middle < before * 0.9, "\(before) \(middle) \(after)")
        #expect(abs(after) < 0.5)
    }

    @Test("你说话时光珠照样鼓起来，缝还是 1.5，小喇叭不动")
    func theBeadStillSwellsWhenYouSpeak() throws {
        func shot(input: Double) throws -> (Pixels, CGPoint) {
            let bar = conversation()
            bar.send(.action(.quietOn, origin: .physical, at: 2))
            speak(bar, until: 4, input: input)
            return (try picture(bar, at: 4), try middle(bar))
        }
        let (loud, c) = try shot(input: 1), (silent, _) = try shot(input: 0)
        // 平时光珠连白边半径 13.5；鼓起来是 13.5 × 1.14。
        let edge = CGPoint(x: c.x - 14.6, y: c.y)
        #expect(alpha(loud, edge) > 0.9 && alpha(silent, edge) < 0.8, "\(alpha(loud, edge)) \(alpha(silent, edge))")
        expectBitten(loud, around: c, beadRadius: 13.5 * 1.14, "鼓起来的时候")
        let badge = CGRect(x: c.x + 9.5 - 5.5, y: c.y + 9.5 - 5.5, width: 11, height: 11)
        #expect(loud.same(as: silent, in: badge))
    }

    @Test("状态条上也有；卡片上没有")
    func otherShapes() throws {
        let s = SnapshotScenes.Sentence()
        let status = conversation()
        status.send(.action(.quietOn, origin: .physical, at: 2))
        status.send(SnapshotScenes.voiceStatus(2.1, quiet: true))
        for event in [s.heard("翻到下一页", final: true, at: 3), s.given("翻到下一页", final: true, at: 3), SnapshotScenes.acting(at: 3.1), .timer(.talkHold, at: 5.1)] { status.send(event) }
        status.advance(to: 7.5)
        #expect(status.scene?.kind == .acting)
        expectBitten(try picture(status, at: 7.5), around: try middle(status), beadRadius: 13.5, "状态条")

        let engine = GlassBarLayoutEngine(theme: .standard)
        let asking = flowScene(SnapshotScenes.talking + [SnapshotScenes.voiceStatus(2, quiet: true), SnapshotScenes.acting(at: 2.1),
                                                         .inbound(.confirm(ConfirmMessage(id: "c1", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 3)], at: 3.1)
        #expect(asking.kind == .confirming && asking.voice?.quiet == true)
        #expect(engine.layout(asking).quietBadge(g) == nil, "确认卡上没有光珠")
        #expect(engine.layout(flowScene([SnapshotScenes.voiceStatus(0, state: .off)], at: 0)).quietBadge(g) == nil, "待命的小圆片不画")
    }

    @Test("状态条变成确认卡：小喇叭和光珠一起淡掉，不先走一步")
    func theBadgeLeavesWithTheBead() throws {
        let bar = conversation(), s = SnapshotScenes.Sentence()
        bar.send(.action(.quietOn, origin: .physical, at: 2))
        for event in [s.heard("翻到下一页", final: true, at: 3), s.given("翻到下一页", final: true, at: 3), SnapshotScenes.acting(at: 3.1), .timer(.talkHold, at: 5.1)] { bar.send(event) }
        bar.advance(to: 6)
        let c = try middle(bar), badge = along(c, 9.5 * 2.0.squareRoot() + 6), bead = CGPoint(x: c.x - 11, y: c.y)
        bar.send(.inbound(.confirm(ConfirmMessage(id: "c1", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 6))
        // 光珠 4 帧淡完，每画一次走一帧。
        let frames = try (0..<5).map { n -> (badge: Double, bead: Double) in
            let p = try picture(bar, at: 6 + Double(n) * 0.004)
            return (alpha(p, badge), alpha(p, bead))
        }
        #expect(frames[0].badge > 0.3, "\(frames)")
        #expect(frames.allSatisfy { abs($0.badge - $0.bead) < 0.25 }, "\(frames)")
        #expect(frames[4].badge < 0.05 && frames[4].bead < 0.05, "\(frames)")
    }

    @Test("快照里画的和真界面一样：圆片逐像素相同，缝也在同一个地方")
    func theSnapshotMatchesTheRunningBar() throws {
        let bar = conversation()
        let c = try middle(bar)
        let whole = try picture(bar, at: 2)
        bar.send(SnapshotScenes.voiceStatus(2, quiet: true))
        let running = try picture(bar, at: 3)

        let renderer = GlassBarRenderer(theme: .standard)
        func snapshot(quiet: Bool) throws -> Pixels {
            let scene = flowScene(SnapshotScenes.talking + [SnapshotScenes.voiceStatus(2, quiet: quiet)], at: 3)
            let ctx = try #require(PaintKit.bitmap(size: OffscreenBar.size, scale: 2))
            let size = renderer.capsuleSize(for: scene)
            renderer.drawSnapshot(scene, in: ctx, capsule: CGRect(x: (OffscreenBar.size.width - size.width) / 2, y: 0, width: size.width, height: size.height),
                                  time: 2, backdrop: nil, scale: 2)
            return try Pixels(#require(ctx.makeImage()))
        }
        let still = try snapshot(quiet: true), stillWhole = try snapshot(quiet: false)
        let badge = CGPoint(x: c.x + 9.5, y: c.y + 9.5)
        let near = CGRect(x: badge.x - 10, y: badge.y - 10, width: 20, height: 20)
        for (a, b) in zip(running.dots(near), still.dots(near)) where away(a.x, a.y, from: badge) < 7.5 {
            #expect(abs(a.dot.r - b.dot.r) < 0.02 && abs(a.dot.g - b.dot.g) < 0.02 && abs(a.dot.b - b.dot.b) < 0.02, "(\(a.x), \(a.y)) \(a.dot) \(b.dot)")
        }
        // 缝里原来是光珠那一圈彩色的地方。
        func colour(_ p: Pixels) -> Double {
            let dots = p.dots(near).filter { (8.4...9.1).contains(away($0.x, $0.y, from: badge)) && (8...10.5).contains(away($0.x, $0.y, from: c)) }.map(\.dot)
            return dots.map { (max($0.r, $0.g, $0.b) - min($0.r, $0.g, $0.b)) * $0.a }.reduce(0, +) / Double(dots.count)
        }
        #expect(colour(running) < colour(whole) * 0.4, "\(colour(running)) \(colour(whole))")
        #expect(colour(still) < colour(stillWhole) * 0.4, "\(colour(still)) \(colour(stillWhole))")
    }
}
