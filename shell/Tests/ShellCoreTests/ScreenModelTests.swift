import CoreGraphics
import Testing
@testable import ShellCore

// 它动真鼠标时的状态机：光跟着真鼠标，胶囊跟着它干活的那块屏；还有只听不说的小胶囊。

private struct Harness {
    var model = ShellModel()
    var reducer = ShellReducer()
    var effects: [ShellEffect] = []

    mutating func send(_ event: ShellEvent) { effects += reducer.reduce(&model, event) }
    mutating func inbound(_ message: InboundMessage, at t: Double) { send(.inbound(message, at: t)) }

    var sent: [OutboundMessage] { effects.compactMap { if case .send(let m) = $0 { m } else { nil } } }
    var glows: [RealPointer] { effects.compactMap { if case .glow(let p) = $0 { p } else { nil } } }
    var glowOffs: Int { effects.filter { $0 == .glowOff }.count }
    var places: [CapsulePlace] { effects.compactMap { if case .place(let p) = $0 { p } else { nil } } }

    func scheduled(_ id: TimerID) -> Double? {
        effects.reversed().compactMap { if case .schedule(id, let at) = $0 { at } else { nil } }.first
    }

    func scene(at t: Double) -> BarScene { BarSceneBuilder.build(model, now: t) }

    /// 开始做事。
    static func working(display: UInt32? = 1, at t: Double = 0) -> Harness {
        var h = Harness()
        h.inbound(.state(StateMessage(state: .acting, display: display)), at: t)
        return h
    }

    /// 只听不说，麦克风开着。
    static func ear(at t: Double = 0) -> Harness {
        var h = Harness()
        h.inbound(.voice(VoiceMessage(available: true, state: .live, local: true)), at: t)
        return h
    }
}

private func pointer(_ x: Double, _ y: Double, _ gesture: PointerGesture = .click, ms: Int? = 200) -> InboundMessage {
    .pointer(PointerMessage(point: CGPoint(x: x, y: y), gesture: gesture, ms: ms))
}

@Suite("在屏幕上动手")
struct ScreenHandsTests {
    @Test("停下、待命的消息没写 display 时，还是原来那块屏")
    func displaySticks() {
        var h = Harness.working(display: 2)
        h.inbound(.state(StateMessage(state: .idle)), at: 1)
        #expect(h.model.display == 2)
    }

    @Test("真鼠标：光跟着它走")
    func realPointerLightsUp() {
        var h = Harness.working()
        h.inbound(pointer(300, 200, .click, ms: 240), at: 1)
        #expect(h.glows == [RealPointer(point: CGPoint(x: 300, y: 200), gesture: .click, seconds: 0.24)])
        h.inbound(pointer(310, 200, .type, ms: nil), at: 2)
        #expect(h.glows.last?.seconds == 0 && h.glows.last?.gesture == .type)
    }

    @Test("停手、让出、等你确认、做完：光熄掉；之后迟到的 pointer 不再点亮")
    func glowGoesOut() {
        let stops: [(String, InboundMessage)] = [
            ("让出", .state(StateMessage(state: .yielded))), ("停了", .state(StateMessage(state: .stopped))),
            ("等确认", .confirm(ConfirmMessage(id: "c", title: "发送？", reason: ""))), ("做完", .done(DoneMessage(summary: "好了"))),
            ("做不到", .fail(FailMessage(message: "不行"))), ("待命", .state(StateMessage(state: .idle))),
        ]
        for (name, message) in stops {
            var h = Harness.working()
            h.inbound(pointer(1, 1), at: 1)
            #expect(h.glowOffs == 0)
            h.inbound(message, at: 2)
            #expect(h.glowOffs == 1, "\(name)")
            if ["让出", "停了", "等确认", "做不到"].contains(name) {
                h.inbound(pointer(2, 2), at: 2.1)
                #expect(h.glows.count == 1, "\(name)之后还亮了")
            }
        }
        var h = Harness.working()
        h.inbound(pointer(1, 1), at: 1)
        h.send(.action(.stop, origin: .physical, at: 2))
        #expect(h.glowOffs == 1, "点停止不等主机回话")
    }

    @Test("胶囊跟着它干活的那块屏：换了屏才动，一件事开始时也看一眼")
    func capsuleFollowsDisplay() {
        var h = Harness.working(display: 1)
        #expect(h.places == [.display(1)])
        h.inbound(.state(StateMessage(state: .planning, display: 1)), at: 1)
        #expect(h.places.count == 1, "没换屏不动")
        h.inbound(.state(StateMessage(state: .acting, display: 2)), at: 2)
        #expect(h.places == [.display(1), .display(2)])
        // 没说是哪块屏：跟着鼠标要去的地方。
        var m = Harness.working(display: nil)
        #expect(m.places.isEmpty)
        m.inbound(pointer(2000, 40), at: 1)
        #expect(m.places == [.point(CGPoint(x: 2000, y: 40))])
    }

    @Test("停手连画在屏幕上的一起擦掉；做完了不擦")
    func stopClearsInk() {
        let ink = InboundMessage.ink(InkMessage(id: "a", shape: .circle, rect: CGRect(x: 0, y: 0, width: 50, height: 20)))
        for stop in [ShellEvent.action(.stop, origin: .physical, at: 3), .inbound(.state(StateMessage(state: .stopped)), at: 3)] {
            var h = Harness.working()
            h.inbound(ink, at: 1)
            h.send(stop)
            #expect(h.model.ink.entries.allSatisfy { $0.fade == InkFade(start: 3, duration: 0.25) } && !h.model.ink.entries.isEmpty)
            #expect(h.scheduled(.ink) == 3.25)
        }
        var h = Harness.working()
        h.inbound(ink, at: 1)
        h.inbound(.done(DoneMessage(summary: "好了")), at: 3)
        #expect(h.model.ink.entries.first?.fade == nil)
    }
}

@Suite("只听不说")
struct EarTests {
    @Test("开着就是一颗小胶囊：光珠和小麦克风，没有别的")
    func smallCapsule() {
        var h = Harness()
        h.inbound(.voice(VoiceMessage(available: true, state: .connecting, local: true)), at: 0)
        #expect(h.scene(at: 0).kind == .ear && h.scene(at: 0).voice?.mic == .connecting)
        h.inbound(.voice(VoiceMessage(state: .live)), at: 1)
        let s = h.scene(at: 1)
        #expect(s.kind == .ear && s.voice?.mic == .live && s.voice?.local == true, "没写 local 沿用上一次的")
        #expect(s.beadAction == nil, "没有停嘴")
        #expect(s.actions.map(\.id) == [.muteVoice, .more, .summon], "麦克风钮、“⋯”；别处点一下和待命的胶囊一样，打开输入")
        #expect(s.cancelAction == nil, "esc 不会把听写关了")
        #expect(!s.isWorking)
        #expect(s.accessibilityLabel == "正在聆听")
    }

    @Test("你一开口变成对话条，写你说的话；说完 2.5 秒没事做就缩回去")
    func growsWhileYouTalk() {
        var h = Harness.ear()
        h.inbound(.voiceText(text: "把这张", final: false, turnId: "t1"), at: 1)
        var s = h.scene(at: 1)
        #expect(s.kind == .conversation && s.talk?.text == "把这张")
        #expect(s.actions.map(\.id) == [.muteVoice, .more], "没有结束钮")
        #expect(s.beadAction == nil && s.cancelAction == nil)
        h.inbound(.voiceText(text: "把这张图导出来", final: true, turnId: "t1"), at: 2)
        #expect(h.scheduled(.talkHold) == 4.5)
        h.send(.timer(.talkHold, at: 4.5))
        s = h.scene(at: 4.5)
        #expect(s.kind == .ear && h.model.voice.line.isEmpty)
        // 平常的对话还是 2 秒，对话条不收。
        var talk = Harness()
        talk.inbound(.voice(VoiceMessage(available: true, state: .live)), at: 0)
        talk.inbound(.voiceText(text: "好", final: true, turnId: "t1"), at: 2)
        #expect(talk.scheduled(.talkHold) == 4)
        talk.send(.timer(.talkHold, at: 4))
        #expect(talk.scene(at: 4).kind == .conversation)
    }

    @Test("手上有事：状态条带小麦克风和停止；边说边做时对话条右边是停止")
    func workingKeepsStatusBar() {
        var h = Harness.ear()
        h.inbound(.state(StateMessage(state: .acting)), at: 1)
        var s = h.scene(at: 1)
        #expect(s.kind == .acting && s.actions.map(\.id) == [.muteVoice, .stop])
        #expect(s.beadAction == nil && s.cancelAction == .stop)
        h.inbound(.voiceText(text: "停一下", final: false, turnId: "t2"), at: 2)
        s = h.scene(at: 2)
        #expect(s.kind == .conversation && s.actions.map(\.id) == [.muteVoice, .stop] && s.isWorking)
        h.inbound(.voiceText(text: "停一下", final: true, turnId: "t2"), at: 3)
        h.send(.timer(.talkHold, at: 5.5))
        #expect(h.scene(at: 5.5).kind == .acting)
        h.inbound(.state(StateMessage(state: .idle)), at: 6)
        #expect(h.scene(at: 6).kind == .ear)
    }

    @Test("静音：小胶囊里的麦克风灰掉，点“⋯”以外的地方都恢复")
    func muted() {
        var h = Harness.ear()
        h.send(.action(.muteVoice, origin: .physical, at: 1))
        let s = h.scene(at: 1)
        #expect(s.kind == .ear && s.voice?.mic == .muted)
        #expect(s.actions.map(\.id) == [.unmuteVoice, .more] && s.surfaceAction == .unmuteVoice, "“⋯”以外都是恢复")
        h.send(.action(.unmuteVoice, origin: .physical, at: 2))
        #expect(h.sent == [.voice(.mute), .voice(.unmute)])
        #expect(h.scene(at: 2).voice?.mic == .live)
    }

    @Test("说到一半静音：不留在对话条上")
    func mutedMidSentence() {
        var h = Harness.ear()
        h.inbound(.voiceText(text: "等一下我", final: false, turnId: "t1"), at: 1)
        h.send(.action(.muteVoice, origin: .physical, at: 2))
        #expect(h.scene(at: 2).kind == .ear)
    }

    @Test("它的话只在气泡里：不念也算开口了，不再“在想”；新的一句换掉旧的")
    func captionEndsThinking() {
        var h = Harness.ear()
        h.inbound(.voiceText(text: "几点了", final: true, turnId: "t1"), at: 1)
        #expect(h.model.voice.thinkingSince != nil)
        h.inbound(.caption(CaptionMessage(text: "三点一刻。")), at: 2)
        #expect(h.model.voice.thinkingSince == nil)
        let first = h.model.caption?.id
        h.inbound(.caption(CaptionMessage(text: "还有别的吗？")), at: 2.5)
        #expect(h.model.caption?.id != first && h.model.caption?.text == "还有别的吗？")
        // 平常的对话里，不念的字幕不算开口。
        var talk = Harness()
        talk.inbound(.voice(VoiceMessage(available: true, state: .live)), at: 0)
        talk.inbound(.voiceText(text: "几点了", final: true, turnId: "t1"), at: 1)
        talk.inbound(.caption(CaptionMessage(text: "三点一刻。")), at: 2)
        #expect(talk.model.voice.thinkingSince != nil)
    }

    @Test("在对话条上就做完了：勾停一会儿，再缩回小胶囊")
    func finishesOnTheBar() {
        var h = Harness.ear()
        h.inbound(.voiceText(text: "打开日历", final: true, turnId: "t1"), at: 1)
        h.inbound(.voiceIntent(text: "打开日历", mode: .act, turnId: "t1", final: true), at: 1.1)
        h.inbound(.state(StateMessage(state: .acting)), at: 1.2)
        h.inbound(.done(DoneMessage(summary: "打开了")), at: 2)
        #expect(h.scene(at: 2).kind == .conversation && h.scene(at: 2).talk?.finished == true)
        let fade = h.effects.reversed().compactMap { if case .schedule(.talkFade(let n), _) = $0 { TimerID.talkFade(n) } else { nil } }.first
        h.send(.timer(fade!, at: 4))
        #expect(h.scene(at: 4).kind == .ear)
    }

    @Test("关了：直接回待命，不说“对话已结束”")
    func turnedOff() {
        var h = Harness.ear()
        h.inbound(.voice(VoiceMessage(state: .off)), at: 5)
        #expect(h.scene(at: 5).kind == .idle && h.scheduled(.voiceEndedDismiss) == nil)
        #expect(h.scene(at: 5).voice == nil)
    }

    @Test("安静的标记不画：它本来就不出声")
    func noQuietBadge() {
        var h = Harness.ear()
        h.inbound(.voice(VoiceMessage(state: .live, quiet: true, local: true)), at: 1)
        #expect(h.scene(at: 1).voice?.quiet == false)
    }

    @Test("打字：输入条上麦克风还在，没有结束钮；收起来回到小胶囊")
    func typing() {
        var h = Harness.ear()
        h.send(.summon(at: 1))
        let s = h.scene(at: 1)
        #expect(s.kind == .listening && s.voice?.mic == .live)
        #expect(!s.actions.contains { $0.id == .endVoice || $0.id == .stop })
        #expect(s.actions.contains { $0.id == .muteVoice })
        h.send(.cancel(at: 2))
        #expect(h.scene(at: 2).kind == .ear)
    }
}
