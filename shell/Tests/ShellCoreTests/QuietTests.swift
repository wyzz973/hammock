import CoreGraphics
import Testing
@testable import ShellCore

/// docs/UX.md 第 6 节“边说边做”：“让它闭嘴和让它停手是两件事”，以及光珠上的开关。
@Suite("对话：不出声")
struct QuietTests {
    private struct Harness {
        var model = ShellModel()
        var reducer = ShellReducer()
        var effects: [ShellEffect] = []

        mutating func send(_ event: ShellEvent) { effects += reducer.reduce(&model, event) }
        mutating func voice(_ v: VoiceMessage, at t: Double) { send(.inbound(.voice(v), at: t)) }
        mutating func click(_ action: BarAction, at t: Double, origin: InputOrigin = .physical) { send(.action(action, origin: origin, at: t)) }
        var sent: [OutboundMessage] { effects.compactMap { if case .send(let m) = $0 { return m } else { return nil } } }
        var announcements: [String] { effects.compactMap { if case .announce(let s) = $0 { return s } else { return nil } } }
        func scheduled(_ id: TimerID) -> Double? {
            effects.reversed().compactMap { if case .schedule(id, let at) = $0 { return at } else { return nil } }.first
        }
        func scene(at t: Double) -> BarScene { BarSceneBuilder.build(model, now: t) }
        /// 光珠上现在有没有小喇叭。
        func marked(at t: Double) -> Bool { scene(at: t).voice?.quiet == true }
        mutating func clear() { effects = [] }
    }

    private static func live(quiet: Bool? = nil, gated: Bool? = nil) -> VoiceMessage {
        VoiceMessage(available: true, state: .live, gated: gated, quiet: quiet)
    }

    /// 对话开着、手上没有事在做。
    private func conversation(quiet: Bool? = nil) -> Harness {
        var h = Harness()
        h.voice(VoiceMessage(available: true, state: .off), at: 0)
        h.send(.summon(at: 0.5))
        h.click(.startVoice, at: 1)
        h.voice(Self.live(quiet: quiet), at: 1.4)
        h.clear()
        return h
    }

    private static func acting(_ h: inout Harness, at t: Double) {
        h.send(.inbound(.state(StateMessage(state: .acting)), at: t))
    }

    // MARK: 主机说了算

    @Test("主机说不出声就画标记；没写 quiet 等于没有，标记拿掉")
    func theConductorDecides() {
        var h = conversation()
        #expect(!h.marked(at: 2))
        h.voice(Self.live(quiet: true), at: 2)
        #expect(h.marked(at: 2))
        h.voice(Self.live(), at: 3)
        #expect(!h.marked(at: 3), "带着状态的消息是一份完整的报告")
        h.voice(Self.live(quiet: true), at: 4)
        h.voice(VoiceMessage(muted: true), at: 5)
        #expect(h.marked(at: 5), "只说了静音、没带状态的，不算说过")
        h.voice(VoiceMessage(quiet: false), at: 6)
        #expect(!h.marked(at: 6))
    }

    // MARK: 点光珠

    @Test("点光珠：标记立刻出来，发 quiet_on；再点一下拿掉，发 quiet_off")
    func clickingTheBeadToggles() {
        var h = conversation()
        #expect(h.scene(at: 2).beadAction?.id == .quietOn)
        #expect(h.scene(at: 2).beadAction?.label == "关闭声音")
        h.click(.quietOn, at: 2)
        #expect(h.sent == [.voice(.quietOn)])
        #expect(h.announcements == ["已关闭声音"])
        #expect(h.scheduled(.voiceQuietSettle) == 2 + Behavior.standard.optimisticTimeout)
        #expect(h.marked(at: 2), "不等回音")
        #expect(h.scene(at: 2).beadAction?.id == .quietOff)
        #expect(h.scene(at: 2).beadAction?.label == "打开声音")
        #expect(h.scene(at: 2).beadAction?.accessibilityLabel == "打开声音", "读屏用同样的字")

        h.voice(Self.live(quiet: true), at: 2.1)
        #expect(h.effects.contains(.cancel(.voiceQuietSettle)))
        h.clear()
        h.click(.quietOff, at: 5)
        #expect(h.sent == [.voice(.quietOff)])
        #expect(h.announcements == ["已打开声音"])
        #expect(!h.marked(at: 5))
    }

    @Test("让它闭嘴不是让它停手：手上的事接着做，最右边还是停止")
    func quietIsNotStop() {
        var h = conversation()
        h.send(.inbound(.voiceText(text: "把状态切到待审批，", final: false, turnId: "v1"), at: 2))
        Self.acting(&h, at: 2.1)
        h.clear()
        h.click(.quietOn, at: 2.5)
        #expect(h.sent == [.voice(.quietOn)], "没有发停止")
        let scene = h.scene(at: 2.5)
        #expect(h.model.session == .acting)
        #expect(scene.kind == .conversation && scene.isWorking)
        #expect(scene.actions.last?.id == .stop)
        #expect(scene.talk?.text == "把状态切到待审批，", "你说的那一行不动")
    }

    @Test("点了还没等到回音时，先到的旧消息不让标记闪回去")
    func anOlderReportDoesNotMakeItFlicker() {
        var h = conversation()
        h.click(.quietOn, at: 2)
        // 它正好说完一句，主机在收到这一下之前报了“在听”。
        h.voice(Self.live(gated: false), at: 2.02)
        #expect(h.marked(at: 2.02))
        #expect(!h.effects.contains(.cancel(.voiceQuietSettle)), "还没等到回音，计时不停")
        h.voice(Self.live(quiet: true), at: 2.05)
        #expect(h.marked(at: 2.05))
        #expect(h.model.voice.pendingQuiet == nil)
        // 之后你说了“你说吧”。
        h.voice(Self.live(quiet: false), at: 4)
        #expect(!h.marked(at: 4), "等到过回音，就以它报的为准")
    }

    @Test("连点两下：回音一条一条来，标记不来回跳")
    func quickDoubleClick() {
        var h = conversation()
        h.click(.quietOn, at: 2)
        h.click(.quietOff, at: 2.1)
        #expect(h.sent == [.voice(.quietOn), .voice(.quietOff)])
        h.voice(Self.live(quiet: true), at: 2.15)
        #expect(!h.marked(at: 2.15), "这是第一下的回音")
        h.voice(Self.live(quiet: false), at: 2.2)
        #expect(!h.marked(at: 2.2) && h.model.voice.pendingQuiet == nil)
    }

    @Test("一直没有回音：回到主机最后报告的样子")
    func unconfirmedToggleFallsBack() {
        var h = conversation()
        h.click(.quietOn, at: 2)
        h.send(.timer(.voiceQuietSettle, at: 2 + Behavior.standard.optimisticTimeout))
        #expect(!h.marked(at: 6), "它还会出声，就不能标着不出声")
        var q = conversation(quiet: true)
        q.click(.quietOff, at: 2)
        q.send(.timer(.voiceQuietSettle, at: 2 + Behavior.standard.optimisticTimeout))
        #expect(q.marked(at: 6))
    }

    @Test("谁按都算：不打开什么，也不让它动手")
    func anyoneMayPressIt() {
        #expect(!BarAction.quietOn.requiresHumanInput && !BarAction.quietOff.requiresHumanInput)
        var h = conversation()
        h.click(.quietOn, at: 2, origin: .synthetic(pid: 77))
        #expect(h.sent == [.voice(.quietOn)])
    }

    // MARK: 只管这一次对话

    @Test("不出声只管这一次对话：结束、出错、新开一次都清掉")
    func itLastsForOneConversation() {
        var ended = conversation(quiet: true)
        ended.click(.endVoice, at: 3)
        #expect(!ended.model.voice.effectiveQuiet)
        #expect(ended.effects.contains(.cancel(.voiceQuietSettle)))

        var failed = conversation(quiet: true)
        failed.voice(VoiceMessage(available: true, state: .ended, reason: .error, error: VoiceError(code: .connect)), at: 3)
        #expect(!failed.model.voice.effectiveQuiet)

        var again = conversation(quiet: true)
        again.voice(VoiceMessage(available: true, state: .ended, reason: .idle), at: 3)
        again.voice(Self.live(), at: 9)
        #expect(!again.marked(at: 9))

        // 点了还没回音就结束了：下一次对话不能带着它。
        var pending = conversation()
        pending.click(.quietOn, at: 2)
        pending.click(.endVoice, at: 2.1)
        pending.voice(Self.live(), at: 5)
        #expect(!pending.marked(at: 5))
    }

    @Test("外壳中途接上一个正开着的对话：它报不出声就画标记")
    func joiningAQuietConversation() {
        var h = Harness()
        h.voice(Self.live(quiet: true), at: 0)
        #expect(h.scene(at: 0).kind == .conversation)
        #expect(h.marked(at: 0))
    }

    @Test("没在对话时点它什么都不发")
    func nothingWithoutAConversation() {
        var h = Harness()
        h.voice(VoiceMessage(available: true, state: .off), at: 0)
        h.click(.quietOn, at: 1)
        h.click(.quietOff, at: 1)
        #expect(h.sent.isEmpty && h.model.voice.pendingQuiet == nil)
    }

    // MARK: 在哪些形态上

    @Test("对话条、对话时的输入条、状态条、让出条上，光珠是一个钮，排在最前面")
    func whereTheBeadIsAButton() {
        var h = conversation(quiet: true)
        func expectBead(_ t: Double, _ kind: BarScene.Kind, _ comment: Comment) {
            let scene = h.scene(at: t)
            #expect(scene.kind == kind, comment)
            #expect(scene.beadAction?.id == .quietOff, comment)
            #expect(scene.controls.map(\.id) == [.quietOff] + scene.actions.map(\.id), comment)
            #expect(!scene.actions.contains { $0.id.button == .quietOn }, "右边那几个钮不受影响")
        }
        expectBead(2, .conversation, "对话条")
        h.send(.summon(at: 2.5))
        expectBead(2.6, .listening, "对话开着时按召唤键打字")
        h.send(.cancel(at: 2.8))
        Self.acting(&h, at: 3)
        expectBead(3, .acting, "状态条")
        h.send(.inbound(.state(StateMessage(state: .yielded)), at: 4))
        expectBead(4, .yielded, "你接手")
        Self.acting(&h, at: 5)
        h.send(.inbound(.done(DoneMessage(summary: "改好了")), at: 6))
        expectBead(6, .conversation, "做完了，光珠上打着勾")
        #expect(h.scene(at: 6).ticked)
        h.send(.inbound(.state(StateMessage(state: .stopped)), at: 8))
        expectBead(8, .stopped, "已停止")
    }

    @Test("卡片上没有光珠，也就没有这个钮；没开对话时点光珠就是点胶囊")
    func whereItIsNot() {
        var h = conversation(quiet: true)
        Self.acting(&h, at: 2)
        h.send(.inbound(.confirm(ConfirmMessage(id: "c1", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 3))
        #expect(h.scene(at: 3).kind == .confirming && h.scene(at: 3).beadAction == nil)
        h.send(.inbound(.confirmClear(id: "c1"), at: 4))
        h.send(.inbound(.fail(FailMessage(message: "一直没有打开")), at: 5))
        #expect(h.scene(at: 5).kind == .failed && h.scene(at: 5).beadAction == nil)

        var idle = Harness()
        idle.voice(VoiceMessage(available: true, state: .off), at: 0)
        #expect(idle.scene(at: 0).kind == .idle && idle.scene(at: 0).beadAction == nil)
        idle.send(.summon(at: 1))
        #expect(idle.scene(at: 1).kind == .listening && idle.scene(at: 1).beadAction == nil, "召唤出来打字，没在对话")
        idle.send(.cancel(at: 1.5))
        Self.acting(&idle, at: 2)
        #expect(idle.scene(at: 2).kind == .acting && idle.scene(at: 2).beadAction == nil)
        #expect(idle.scene(at: 2).controls == idle.scene(at: 2).actions)
    }
}
