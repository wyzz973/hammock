import CoreGraphics
import Testing
@testable import ShellCore

// 做完了：不出卡片。话写在字幕上，光珠上轻轻打个勾。

private struct Harness {
    var model = ShellModel()
    var reducer = ShellReducer()
    var effects: [ShellEffect] = []

    mutating func send(_ event: ShellEvent) { effects += reducer.reduce(&model, event) }
    mutating func inbound(_ message: InboundMessage, at t: Double) { send(.inbound(message, at: t)) }
    func scheduled(_ id: TimerID) -> Double? {
        effects.reversed().compactMap { if case .schedule(id, let at) = $0 { at } else { nil } }.first
    }
    func scene(at t: Double) -> BarScene { BarSceneBuilder.build(model, now: t) }

    /// 做到一半；会话先报 idle，再报 done。
    static func finishing(_ done: DoneMessage, saying caption: String? = nil, ear: Bool = true) -> Harness {
        var h = Harness()
        if ear { h.inbound(.voice(VoiceMessage(available: true, state: .live, local: true)), at: 0) }
        h.inbound(.state(StateMessage(state: .acting, display: 1)), at: 1)
        if let caption { h.inbound(.caption(CaptionMessage(text: caption, final: true)), at: 4.9) }
        h.inbound(.state(StateMessage(state: .idle, display: 1)), at: 5)
        h.effects = []
        h.inbound(.done(done), at: 5)
        return h
    }
}

@Suite("做完了")
struct ScreenDoneTests {
    @Test("话已经写在字幕上了（quiet）：字幕不动，胶囊缩回去，光珠上打个勾，一会儿就收")
    func quiet() {
        var h = Harness.finishing(DoneMessage(summary: "三处都改成 38% 了", quiet: true), saying: "三处都改成 38% 了")
        #expect(h.model.caption?.id == 1 && h.model.caption?.text == "三处都改成 38% 了")
        #expect(h.scheduled(.captionDismiss(1)) == nil, "字幕按它自己的时间收走")
        #expect(h.scene(at: 5).kind == .ear && h.scene(at: 5).ticked && h.scene(at: 5).isFinished)
        let off = h.scheduled(.tickDismiss)!
        #expect(off > 6 && off < 7.5)
        h.send(.timer(.tickDismiss, at: off))
        #expect(!h.scene(at: off).ticked && h.model.caption != nil)
    }

    @Test("没写过的话（改好了）：用字幕那块玻璃写出来，3 秒左右收走；换掉旧的，不另开一条")
    func words() {
        let h = Harness.finishing(DoneMessage(summary: "改好了"), saying: "我来改")
        #expect(h.model.caption?.text == "改好了" && h.model.caption?.id == 2)
        let off = h.scheduled(.captionDismiss(2))!
        #expect(off > 7.9 && off < 8.5)
        #expect(h.scene(at: 5).kind == .ear && h.scene(at: 5).ticked)
    }

    @Test("长的一句留够读完的时间")
    func longWords() {
        let text = String(repeating: "已经把三月和四月的数据合在一张表里", count: 4)
        let h = Harness.finishing(DoneMessage(summary: text))
        #expect(h.scheduled(.captionDismiss(1))! - 5 > 8)
    }

    @Test("没有话，或者只是“已完成”“好了”：只打勾，不出字，也不动正写着的字幕")
    func justATick() {
        for summary in ["", "已完成", "完成", "好了", " 好了。"] {
            let bare = Harness.finishing(DoneMessage(summary: summary))
            #expect(bare.model.caption == nil && bare.scene(at: 5).ticked)
            let h = Harness.finishing(DoneMessage(summary: summary), saying: "都发出去了")
            #expect(h.model.caption?.text == "都发出去了")
        }
    }

    @Test("没开麦克风时，待命的胶囊上也打个勾")
    func withoutVoice() {
        let h = Harness.finishing(DoneMessage(summary: "", quiet: true), ear: false)
        #expect(h.scene(at: 5).kind == .idle && h.scene(at: 5).ticked)
    }

    @Test("看得到你说的那一行：勾打在那一行上，光珠不再另打一个")
    func onTheTalkBar() {
        var h = Harness()
        h.inbound(.voice(VoiceMessage(available: true, state: .live, local: true)), at: 0)
        h.inbound(.voiceText(text: "把它改成三点", final: true, turnId: "1"), at: 1)
        h.inbound(.voiceIntent(text: "把它改成三点", mode: .act, turnId: "1", final: true), at: 1)
        h.inbound(.state(StateMessage(state: .acting, display: 1)), at: 1.2)
        h.inbound(.state(StateMessage(state: .idle, display: 1)), at: 2)
        h.inbound(.done(DoneMessage(summary: "改好了")), at: 2)
        let scene = h.scene(at: 2)
        #expect(scene.kind == .conversation && scene.talk?.finished == true && !scene.ticked && scene.isFinished)
        #expect(h.model.caption?.text == "改好了")
    }

    @Test("又有新的事：勾马上让开")
    func nextTask() {
        var h = Harness.finishing(DoneMessage(summary: "", quiet: true))
        h.inbound(.state(StateMessage(state: .planning, display: 1)), at: 5.3)
        #expect(!h.scene(at: 5.3).ticked)
        h.inbound(.state(StateMessage(state: .idle, display: 1)), at: 5.6)
        #expect(!h.scene(at: 5.6).ticked)
    }

    @Test("没写 summary 的也不丢：只打勾")
    func withoutSummary() {
        guard case .success(.done(let d)) = InboundParser.parse(line: #"{"type":"done","quiet":true}"#) else {
            Issue.record("没写 summary 的 done 被丢掉了")
            return
        }
        #expect(d.summary.isEmpty && d.quiet)
        let h = Harness.finishing(d)
        #expect(h.scene(at: 5).ticked && h.model.caption == nil)
    }
}
