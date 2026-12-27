import AppKit
import ShellCore
import Testing

@testable import HammockShell

// 只听不说的小胶囊（138 × 44）：排版、点哪儿是什么、静音时一动不动、和对话条之间怎么变形；
// 还有整台电脑模式做完时光珠上那个轻的勾、宽一些的气泡。全部离屏。

private let g = Theme.standard.glass

private func voice(_ state: VoiceState, muted: Bool? = nil, at t: Double) -> ShellEvent {
    .inbound(.voice(VoiceMessage(available: true, state: state, muted: muted, local: true)), at: t)
}

private func heard(_ text: String, final: Bool = false, at t: Double) -> ShellEvent {
    .inbound(.voiceText(text: text, final: final, turnId: "t1"), at: t)
}

@MainActor private func ear(muted: Bool = false) -> BarScene {
    flowScene([voice(.live, muted: muted, at: 0)], at: 1)
}

/// 离屏的胶囊这一刻的样子（只有胶囊里的内容，没有玻璃）。
@MainActor private func shot(_ bar: OffscreenBar, at t: Double) throws -> Pixels {
    let ctx = try #require(PaintKit.bitmap(size: OffscreenBar.size, scale: 2))
    bar.draw(at: t, in: ctx)
    return try Pixels(try #require(ctx.makeImage()))
}

/// 138 宽的小胶囊在离屏画布（600 宽）上的位置。
private let spot = CGRect(x: 231, y: 0, width: 138, height: 44)
private let beadBox = CGRect(x: 231 + 8, y: 8, width: 28, height: 28)

@MainActor
@Suite("只听不说的小胶囊")
struct EarCapsuleTests {
    @Test("138 × 44：左边光珠，右边小麦克风和“⋯”；光珠和“⋯”各自和胶囊的圆头同心")
    func layout() throws {
        let l = GlassBarLayoutEngine(theme: .standard).layout(ear())
        #expect(l.form == .ear && l.size == CGSize(width: 138, height: 44) && l.radius == 22)
        #expect(l.bead?.center == CGPoint(x: 22, y: 22) && l.bead?.width == 24)
        let mic = try #require(l.micButton)
        #expect(mic.rect.center == CGPoint(x: 82, y: 22) && mic.rect.width == 26 && mic.look == .live)
        let more = try #require(l.round(.last))
        #expect(more.rect.center == CGPoint(x: 116, y: 22) && more.rect.width == 26 && more.icon == .more)
        #expect(l.buttons.map(\.action) == [.muteVoice, .more], "光珠不是钮：它本来就不出声")
        // 点得到的地方上下到边，左右分到两个钮的正中间，中间没有空当。
        #expect(l.hits.map(\.frame) == [CGRect(x: 65, y: 0, width: 34, height: 44), CGRect(x: 99, y: 0, width: 39, height: 44)])
        #expect(GlassBarLayoutEngine(theme: .standard).layout(ear(muted: true)).micButton?.look == .muted)
        #expect(GlassBarRenderer(theme: .standard).capsuleSize(for: ear()) == CGSize(width: 138, height: 44))
    }

    @Test("待命的 92 × 44：左边箭头，右边“⋯”，别处点了都是打开输入")
    func idleLayout() throws {
        let scene = flowScene([], at: 0), l = GlassBarLayoutEngine(theme: .standard).layout(scene)
        #expect(l.form == .idle && l.size == CGSize(width: 92, height: 44) && l.micButton == nil)
        #expect(l.round(.last)?.rect.center == CGPoint(x: 70, y: 22) && l.round(.last)?.icon == .more)
        #expect(l.checkSpot?.center == CGPoint(x: 22, y: 22), "打勾的圆片盖在箭头上")
        let bar = try makeHiddenBar(scene)
        defer { bar.panel.orderOut(nil) }
        let capsule = bar.windowLayout.capsuleRect(size: g.idleSize, anchor: .top)
        for (x, expected) in [(8.0, BarAction.summon), (30, .summon), (48, .summon), (55, .more), (70, .more), (90, .more)] {
            #expect(bar.renderer.hitTest(CGPoint(x: capsule.minX + x, y: capsule.midY)) == .action(expected), "\(x)")
        }
    }

    @Test("平时光珠慢慢转；静音以后一动不动，也不再要逐帧的钟；恢复时从停的地方接着转")
    func mutedIsStill() throws {
        let bar = OffscreenBar(theme: .standard)
        bar.send(voice(.live, at: 0))
        let a = try shot(bar, at: 2), b = try shot(bar, at: 2.5)
        #expect(!a.same(as: b, in: beadBox), "在听：光珠在转")
        #expect(bar.renderer.needsClock)
        bar.send(voice(.live, muted: true, at: 3))
        let c = try shot(bar, at: 5), d = try shot(bar, at: 7.3)
        #expect(c.same(as: d, in: spot), "静音：一动不动")
        #expect(!bar.renderer.needsClock)
        // 停了很久再打开：光珠不会突然跳一个角度。
        bar.send(voice(.live, muted: false, at: 60))
        let e = try shot(bar, at: 60.02)
        let moved = zip(e.dots(beadBox), d.dots(beadBox)).map { abs($0.dot.r - $1.dot.r) + abs($0.dot.b - $1.dot.b) }.max() ?? 1
        #expect(moved < 0.12, "接着转，不跳：\(moved)")
    }

    @Test("有声音时才跟满 60 帧；没声音只有光珠在转，15 帧")
    func quietIsCheap() throws {
        let bar = OffscreenBar(theme: .standard)
        bar.send(voice(.live, at: 0))
        bar.advance(to: 4)
        #expect(bar.renderer.frameRate == 15)
        bar.renderer.setVoiceLevel(input: 0.5, output: 0)
        bar.advance(to: 4.1)
        #expect(bar.renderer.frameRate == 60)
        bar.advance(to: 6)
        #expect(bar.renderer.frameRate == 15)
    }

    @Test("一开口顺着变成对话条：光珠一直在、一直贴着左边走，不会先没了再冒出来")
    func growsIntoTheTalkBar() throws {
        let bar = OffscreenBar(theme: .standard)
        bar.send(voice(.live, at: 0))
        bar.advance(to: 2)
        bar.send(heard("把这一页", at: 2.01))
        #expect(bar.scene?.kind == .conversation)
        var lefts: [CGFloat] = []
        for k in 1...40 {
            let p = try shot(bar, at: 2.01 + Double(k) / 60)
            let rect = bar.renderer.shownRect
            // 光珠是实心的一颗：在胶囊左边 40 点以内一直看得到。
            let near = CGRect(x: rect.minX + 4, y: rect.midY - 14, width: 40, height: 28)
            #expect(p.ink(in: near) > 900, "第 \(k) 帧光珠不见了")
            lefts.append(rect.minX)
        }
        #expect(lefts.first! > 180 && lefts.last! < 6, "\(lefts.first!) \(lefts.last!)")
    }

    @Test("说完缩回去：麦克风和“⋯”一直贴着右边，不断")
    func shrinksBack() throws {
        let bar = OffscreenBar(theme: .standard)
        bar.send(voice(.live, at: 0))
        bar.send(heard("算了", final: true, at: 1))
        bar.advance(to: 3)
        // 那一行收走了，缩回小胶囊。
        bar.send(.timer(.talkHold, at: 4))
        #expect(bar.scene?.kind == .ear)
        for k in 1...30 {
            let p = try shot(bar, at: 4 + Double(k) / 60)
            let rect = bar.renderer.shownRect
            #expect(p.ink(in: CGRect(x: rect.maxX - 96, y: rect.midY - 17, width: 92, height: 34)) > 1000, "第 \(k) 帧麦克风和“⋯”不见了")
        }
    }

    @Test("缩回去时不会挤成一团：最窄也差不多是它自己那么宽；刚才那行字先走，光珠不从字上碾过去")
    func shrinksCleanly() throws {
        let bar = OffscreenBar(theme: .standard)
        bar.send(voice(.live, at: 0))
        bar.send(heard("把这份周报导出来，再发给陈丽和郭明", final: true, at: 1))
        bar.advance(to: 3)
        bar.send(.timer(.talkHold, at: 4))
        var narrowest = CGFloat.infinity
        for k in 1...45 {
            bar.renderer.advance(to: 4 + Double(k) / 60)
            narrowest = min(narrowest, bar.renderer.shownRect.width)
        }
        #expect(narrowest > 130, "最窄 \(narrowest)")

        let again = OffscreenBar(theme: .standard)
        again.send(voice(.live, at: 0))
        again.send(heard("把这份周报导出来，再发给陈丽和郭明", final: true, at: 1))
        again.advance(to: 3)
        again.send(.timer(.talkHold, at: 4))
        let p = try shot(again, at: 4.1), rect = again.renderer.shownRect
        // 光珠和右边两个钮之间，只剩空的。
        #expect(p.ink(in: CGRect(x: rect.minX + 60, y: 0, width: rect.width - 60 - 100, height: 60)) == 0, "字还在")
    }

    @Test("减少动态效果：直接换过去")
    func reducedMotion() throws {
        let bar = OffscreenBar(theme: .standard, reducedMotion: true)
        bar.send(voice(.live, at: 0))
        bar.send(heard("把这一页", at: 1))
        bar.advance(to: 1.02)
        #expect(bar.renderer.shownRect.width == 600)
    }
}

@MainActor
@Suite("小胶囊上的点击", .serialized)
struct EarClickTests {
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

    @Test("点麦克风静音，点“⋯”是菜单，点别处打开输入；静音时点别处都是恢复")
    func clicks() throws {
        let bar = try makeHiddenBar(ear())
        defer { bar.panel.orderOut(nil) }
        var got: [BarAction] = []
        bar.onAction = { action, _ in got.append(action) }
        let layout = bar.windowLayout.capsuleRect(size: g.earSize, anchor: .top)
        let mic = CGPoint(x: layout.maxX - 56, y: layout.midY), bead = CGPoint(x: layout.minX + 22, y: layout.midY)
        try click(bar, at: mic)
        try click(bar, at: CGPoint(x: layout.maxX - 22, y: layout.midY))
        try click(bar, at: CGPoint(x: layout.maxX - 5, y: layout.midY))
        try click(bar, at: bead)
        #expect(got == [.muteVoice, .more, .more, .summon], "“⋯”那一头整块都好点")
        got = []
        bar.show(ear(muted: true), transition: .none)
        try click(bar, at: mic)
        try click(bar, at: bead)
        try click(bar, at: CGPoint(x: layout.maxX - 22, y: layout.midY))
        #expect(got == [.unmuteVoice, .unmuteVoice, .more], "静音着也点得到“⋯”")
    }
}

@MainActor
@Suite("做完时光珠上的勾")
struct BeadCheckTests {
    private func done(at t: Double) -> ShellEvent { .inbound(.done(DoneMessage(summary: "好了", quiet: true)), at: t) }

    @Test("小胶囊上：光珠换成完成的圆片，勾画出来；到时间收掉，光珠回来")
    func onTheEar() throws {
        let bar = OffscreenBar(theme: .standard)
        bar.send(voice(.live, at: 0))
        bar.send(.inbound(.state(StateMessage(state: .acting, display: 1)), at: 1))
        bar.send(.inbound(.state(StateMessage(state: .idle, display: 1)), at: 3))
        bar.send(done(at: 3))
        #expect(bar.scene?.kind == .ear && bar.scene?.ticked == true)
        let early = try shot(bar, at: 3.05), late = try shot(bar, at: 4)
        /// 圆片正中间那几笔深色的勾。
        func dark(_ p: Pixels) -> Int { p.dots(CGRect(x: 231 + 16, y: 16, width: 12, height: 12)).filter { $0.dot.a > 0.8 && $0.dot.r < 0.35 && $0.dot.g < 0.45 }.count }
        #expect(dark(early) == 0)
        #expect(dark(late) > 20, "勾画出来了：\(dark(late))")
        bar.send(.timer(.tickDismiss, at: 5))
        #expect(bar.scene?.ticked == false)
        #expect(dark(try shot(bar, at: 5.6)) == 0)
    }

    @Test("待命的箭头上：箭头让位，收掉以后回来")
    func onTheArrow() throws {
        let bar = OffscreenBar(theme: .standard)
        bar.send(.inbound(.state(StateMessage(state: .acting, display: 1)), at: 0))
        bar.send(.inbound(.state(StateMessage(state: .idle, display: 1)), at: 1))
        bar.advance(to: 3)
        let before = try shot(bar, at: 3)
        bar.send(done(at: 3.01))
        let ticked = try shot(bar, at: 4)
        #expect(!before.same(as: ticked, in: CGRect(x: 254, y: 0, width: 44, height: 44)))
        bar.send(.timer(.tickDismiss, at: 4.6))
        let after = try shot(bar, at: 6)
        #expect(after.ink(in: CGRect(x: 258, y: 6, width: 36, height: 32)) > 100, "箭头回来了")
    }
}

@MainActor
@Suite("宽一些的气泡")
struct WideCaptionTests {
    private let sentence = "这一页一共有三十行，待审批的有十二行，金额加起来是三千五百二十四块五。"

    private func size(_ text: String, events: [ShellEvent]) -> CGSize {
        var model = ShellModel()
        let reducer = ShellReducer()
        for e in events + [.inbound(.caption(CaptionMessage(text: text, final: true)), at: 9)] { _ = reducer.reduce(&model, e) }
        let words = CaptionText(style: g)
        if let caption = model.caption { words.set(caption) }
        return words.size
    }

    @Test("只听不说和整台电脑模式：最宽 560，最多六行；别的照旧 432、八行")
    func sizes() {
        let long = String(repeating: sentence, count: 12)
        let six = CGFloat(6 * g.bubbleLineHeight + 2 * g.bubblePadding.height), eight = CGFloat(8 * g.bubbleLineHeight + 2 * g.bubblePadding.height)
        let quiet = size(long, events: [voice(.live, at: 0)])
        #expect(quiet.width > 520 && quiet.width <= 560 && quiet.height == six)
        let screen = size(long, events: [.inbound(.state(StateMessage(state: .acting, display: 1)), at: 0)])
        #expect(screen.width > 520 && screen.height == six)
        let window = size(long, events: [])
        #expect(window.width <= 434 && window.height == eight)
        #expect(size("好了", events: [voice(.live, at: 0)]).width < 100, "短话还是短的")
    }

    @Test("胶囊在屏幕角上时，气泡不会伸出去")
    func staysInside() throws {
        let bar = try makeHiddenBar(ear())
        defer { bar.panel.orderOut(nil) }
        bar.showCaption(CaptionModel(id: 1, text: String(repeating: sentence, count: 4), final: true, wide: true, startedAt: 0), interval: 0)
        let layout = bar.windowLayout
        for anchor in [BarAnchor.topLeft, .top, .topRight] {
            let capsule = layout.capsuleRect(size: g.earSize, anchor: anchor)
            let words = try #require(bar.renderer.captionRect(below: capsule))
            #expect(words.minX >= layout.margin && words.maxX <= layout.windowSize.width - layout.margin, "\(anchor)")
            #expect(words.minY == capsule.maxY + g.hangGap && words.width > 500)
        }
    }
}
