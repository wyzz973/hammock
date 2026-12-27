import CoreGraphics
import Testing
@testable import ShellCore

/// docs/UX.md “对话”里的“它在看屏幕”：屏幕钮、小屏幕、屏幕四边很淡的流光。
@Suite("对话：它在看屏幕")
struct VoiceScreenTests {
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
        mutating func clear() { effects = [] }
    }

    private static func status(_ state: VoiceState = .live, screen: VoiceScreen? = nil) -> VoiceMessage {
        VoiceMessage(available: true, state: state, screen: screen)
    }

    /// 对话开着、手上没有事在做；screen 是主机报的。
    private func conversation(screen: VoiceScreen?) -> Harness {
        var h = Harness()
        h.voice(VoiceMessage(available: true, state: .off), at: 0)
        h.send(.summon(at: 0.5))
        h.click(.startVoice, at: 1)
        h.voice(Self.status(screen: screen), at: 1.4)
        return h
    }

    @Test func noScreenButtonWhenItCannotSee() {
        for screen in [nil, VoiceScreen.unavailable] {
            let h = conversation(screen: screen)
            let scene = h.scene(at: 2)
            #expect(scene.voice?.screen == nil, "screen 为 unavailable 或缺省时不画")
            #expect(scene.actions.map(\.id) == [.muteVoice, .endVoice, .more])
            #expect(!h.model.voice.watching)
        }
    }

    @Test func watchingShowsAMintButtonLeftOfTheMic() {
        let h = conversation(screen: .on)
        let scene = h.scene(at: 2)
        #expect(scene.voice?.screen == .on)
        #expect(scene.actions.map(\.id) == [.screenOff, .muteVoice, .endVoice, .more], "屏幕钮在麦克风钮左边")
        #expect(scene.actions.first?.accessibilityLabel == "屏幕，正在读取")
        #expect(scene.actions.first?.role == .icon)
        #expect(h.model.voice.watching, "它在看的时候屏幕上一定有标记：四边的淡流光")
    }

    @Test func clickingTurnsItOffOptimisticallyThenFollowsTheConductor() {
        var h = conversation(screen: .on)
        h.clear()
        h.click(.screenOff, at: 3)
        #expect(h.sent == [.voice(.screenOff)])
        #expect(h.announcements == ["屏幕，已停止读取"])
        var scene = h.scene(at: 3)
        #expect(scene.voice?.screen == .off, "界面立刻变")
        #expect(scene.actions.first?.id == .screenOn)
        #expect(scene.actions.first?.accessibilityLabel == "屏幕，已停止读取")
        #expect(!h.model.voice.watching, "四边的流光消失")
        #expect(h.scheduled(.voiceScreenSettle) == 3 + Behavior.standard.optimisticTimeout)
        h.voice(Self.status(screen: .off), at: 3.1)
        #expect(h.model.voice.screen == .off && h.model.voice.pendingScreen == nil)
        #expect(h.effects.contains(.cancel(.voiceScreenSettle)))
        h.clear()
        h.click(.screenOn, at: 4)
        #expect(h.sent == [.voice(.screenOn)])
        scene = h.scene(at: 4)
        #expect(scene.voice?.screen == .on)
        #expect(h.model.voice.watching)
    }

    @Test func onlyAPersonCanTurnItOn() {
        var h = conversation(screen: .off)
        h.clear()
        h.click(.screenOn, at: 3, origin: .synthetic(pid: 77))
        #expect(h.sent.isEmpty, "别的进程不能替你打开")
        #expect(BarAction.screenOn.requiresHumanInput)
        #expect(!BarAction.screenOff.requiresHumanInput, "不给它看往安全的方向，谁按都算")
        var on = conversation(screen: .on)
        on.clear()
        on.click(.screenOff, at: 3, origin: .synthetic(pid: 77))
        #expect(on.sent == [.voice(.screenOff)])
    }

    @Test func unconfirmedToggleFallsBack() {
        var h = conversation(screen: .on)
        h.click(.screenOff, at: 3)
        h.send(.timer(.voiceScreenSettle, at: 7))
        #expect(h.scene(at: 7).voice?.screen == .on, "回到主机最后报告的样子：它还在看，标记就得在")
        #expect(h.model.voice.watching)
    }

    @Test func pausedIsHalfLitAndNotWatching() {
        var h = conversation(screen: .paused)
        let scene = h.scene(at: 2)
        #expect(scene.voice?.screen == .paused)
        #expect(scene.actions.first?.id == .screenOff, "点它就是不给它看了")
        #expect(scene.actions.first?.accessibilityLabel == "屏幕，已暂停读取")
        #expect(!h.model.voice.watching, "暂时没在发画面")
        h.clear()
        h.click(.screenOff, at: 3)
        #expect(h.sent == [.voice(.screenOff)])
        #expect(h.scene(at: 3).voice?.screen == .off)
    }

    @Test func aMessageWithoutScreenKeepsTheMark() {
        var h = conversation(screen: .on)
        h.voice(VoiceMessage(available: true, state: .live, muted: true), at: 3)
        #expect(h.model.voice.watching, "不能因为一条没写 screen 的消息就把“在看”的标记拿掉")
    }

    @Test func endingTheConversationStopsWatching() {
        var h = conversation(screen: .on)
        h.click(.endVoice, at: 3)
        #expect(!h.model.voice.watching, "结束对话的同时停止")
        #expect(h.model.voice.screen == .off, "记得它能看，下次先画成没在看")
        h.voice(VoiceMessage(available: true, state: .ended, screen: .on, reason: .user), at: 3.1)
        #expect(h.model.voice.screen == .off, "结束那一条里带的 on 不算")
        // 下一次对话：主机报 on 才算在看。
        h.send(.timer(.voiceEndedDismiss, at: 5))
        h.send(.summon(at: 6))
        h.click(.startVoice, at: 6.2)
        #expect(h.scene(at: 6.3).voice?.screen == .off)
        h.voice(Self.status(screen: .on), at: 6.5)
        #expect(h.model.voice.watching)
    }

    @Test func smallScreenSitsLeftOfTheSmallMicEverywhere() {
        var h = conversation(screen: .on)
        h.send(.inbound(.state(StateMessage(state: .acting)), at: 3))
        #expect(h.scene(at: 3).actions.map(\.id) == [.screenOff, .muteVoice, .stop])
        #expect(h.model.voice.watching, "动手时也一直有标记")
        h.send(.inbound(.state(StateMessage(state: .yielded)), at: 4))
        #expect(h.scene(at: 4).actions.map(\.id) == [.resume, .end, .screenOff, .muteVoice])
        h.send(.inbound(.confirm(ConfirmMessage(id: "c", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 5))
        #expect(h.scene(at: 5.6).actions.map(\.id) == [.approve, .deny, .screenOff, .muteVoice])
        h.send(.inbound(.confirmClear(id: "c"), at: 6))
        h.send(.inbound(.done(DoneMessage(summary: "已发送")), at: 7))
        #expect(h.scene(at: 7).actions.map(\.id) == [.screenOff, .muteVoice, .endVoice, .more])
        h.send(.summon(at: 8))
        #expect(h.scene(at: 8).actions.map(\.id) == [.submitIntent, .screenOff, .muteVoice, .endVoice, .more], "打字时屏幕钮也留着")
    }

    @Test func edgeGlowHasTwoBrightnesses() {
        let g = GlassStyle()
        #expect(g.edgeWatchOpacity == 0.18 && g.edgeWatchFadeIn == 0.6 && g.edgeWatchFadeOut == 0.3)
        // 动手时以更亮的那一档为准；做完回到淡的这一档，不熄灭。
        #expect(EdgeGlowLevels.opacity(active: 0.58, watching: 0.18) == 0.58)
        #expect(EdgeGlowLevels.opacity(active: 0, watching: 0.18) == 0.18)
        #expect(EdgeGlowLevels.opacity(active: 0.1, watching: 0.18) == 0.18)
        #expect(EdgeGlowLevels.opacity(active: 0, watching: 0) == 0)
        let slow = g.slowed(2)
        #expect(slow.edgeWatchFadeIn == 1.2 && slow.edgeWatchFadeOut == 0.6)
    }

    @Test func screenWords() {
        #expect(Copy.screenLabel(.on) == "屏幕，正在读取")
        #expect(Copy.screenLabel(.off) == "屏幕，已停止读取")
        #expect(Copy.screenLabel(.paused) == "屏幕，已暂停读取")
    }
}
