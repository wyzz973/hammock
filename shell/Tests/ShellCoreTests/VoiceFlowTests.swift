import CoreGraphics
import Testing
@testable import ShellCore

/// 一个小驱动：按顺序喂事件，收集发出去的消息和副作用（和 ShellModelTests 里的一样，对话的测试自己带一份）。
private struct Harness {
    var model = ShellModel()
    var reducer = ShellReducer()
    var effects: [ShellEffect] = []

    mutating func send(_ event: ShellEvent) {
        effects += reducer.reduce(&model, event)
    }

    mutating func inbound(_ message: InboundMessage, at t: Double) {
        send(.inbound(message, at: t))
    }

    mutating func voice(_ v: VoiceMessage, at t: Double) {
        inbound(.voice(v), at: t)
    }

    mutating func click(_ action: BarAction, at t: Double, origin: InputOrigin = .physical) {
        send(.action(action, origin: origin, at: t))
    }

    var sent: [OutboundMessage] {
        effects.compactMap { if case .send(let m) = $0 { return m } else { return nil } }
    }

    var announcements: [String] {
        effects.compactMap { if case .announce(let s) = $0 { return s } else { return nil } }
    }

    func scheduled(_ id: TimerID) -> Double? {
        effects.reversed().compactMap { if case .schedule(id, let at) = $0 { return at } else { return nil } }.first
    }

    func cancelled(_ id: TimerID) -> Bool {
        effects.contains(.cancel(id))
    }

    func scene(at t: Double) -> BarScene { BarSceneBuilder.build(model, now: t) }

    mutating func clear() { effects = [] }
}

private let behavior = Behavior.standard

private func available(_ t: Double = 0) -> InboundMessage { .voice(VoiceMessage(available: true, state: .off)) }

private func status(_ state: VoiceState, muted: Bool? = nil, gated: Bool? = nil) -> VoiceMessage {
    VoiceMessage(available: true, state: state, muted: muted, gated: gated)
}

private func ended(_ reason: VoiceEndReason, code: String? = nil) -> VoiceMessage {
    VoiceMessage(available: true, state: .ended, reason: reason, error: code.map { VoiceError(code: VoiceErrorCode(raw: $0)) })
}

private func acting() -> InboundMessage { .state(StateMessage(state: .acting)) }

/// 接了语音模型、召唤、点麦克风钮、主机报 live：对话开着、手上没有事在做。
private func liveConversation() -> Harness {
    var h = Harness()
    h.inbound(available(), at: 0)
    h.send(.summon(at: 1))
    h.click(.startVoice, at: 1.2)
    h.voice(status(.connecting), at: 1.3)
    h.voice(status(.live), at: 1.6)
    return h
}

@Suite("对话：麦克风钮画不画")
struct VoiceAvailabilityTests {
    @Test func noVoiceModelNoMicButton() {
        var h = Harness()
        h.send(.summon(at: 1))
        #expect(!h.scene(at: 1).actions.contains { $0.id == .startVoice }, "没接语音模型时这些东西都不出现")
        h.inbound(.voice(VoiceMessage(available: false, state: .off)), at: 2)
        #expect(!h.scene(at: 2).actions.contains { $0.id == .startVoice })
    }

    @Test func voiceModelAddsTheMicLeftOfStart() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        let scene = h.scene(at: 1)
        #expect(scene.kind == .listening)
        let ids = scene.actions.map(\.id)
        #expect(ids.contains(.startVoice))
        let mic = scene.actions.first { $0.id == .startVoice }
        #expect(mic?.role == .icon)
        #expect(mic?.accessibilityLabel == "开始聆听，或按住 ⌃⇧ 空格")
        #expect(scene.voice == nil, "对话还没开")
    }

    @Test func availabilityIsKeptWhenAMessageDoesNotSay() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.voice(VoiceMessage(muted: false), at: 1)
        #expect(h.model.voice.available)
        h.voice(VoiceMessage(available: false), at: 2)
        #expect(!h.model.voice.available)
    }

    @Test func awaitingReplyBarHasNoMicUntilYouTakeIt() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.inbound(.state(StateMessage(state: .listening)), at: 1)
        #expect(!h.scene(at: 1).actions.contains { $0.id == .startVoice }, "规格：召唤出来的输入条上才有")
        h.send(.summon(at: 2))
        #expect(h.scene(at: 2).actions.contains { $0.id == .startVoice })
    }
}

@Suite("对话：开始和接通")
struct VoiceStartTests {
    @Test func clickingTheMicStartsOptimistically() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        h.send(.inputChanged("把这封"))
        h.clear()
        h.click(.startVoice, at: 1.5)
        #expect(h.sent == [.voice(.start)], "不发 cancel：主机那边等着的话原样留着")
        #expect(h.model.listening == nil, "输入条原地换成对话条")
        #expect(h.model.voice.draft == "把这封", "打了的字留着")
        #expect(h.scheduled(.voiceConnectTimeout) == 1.5 + behavior.voiceConnectTimeout)
        #expect(h.announcements == ["正在连接"])
        #expect(!h.model.wantsKeyboard, "对话不拿键盘，还给原来的窗口")
        let scene = h.scene(at: 1.5)
        #expect(scene.kind == .conversation)
        #expect(scene.voice?.mic == .connecting)
        #expect(scene.talk?.placeholder == "正在连接")
        #expect(scene.actions.map(\.id) == [.muteVoice, .endVoice, .more])
        #expect(scene.actions.map(\.accessibilityLabel) == ["麦克风，正在连接", "结束对话", "更多"])
    }

    @Test func otherProcessesCannotOpenTheMicrophone() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        h.clear()
        h.click(.startVoice, at: 1.5, origin: .synthetic(pid: 4321))
        #expect(h.sent.isEmpty)
        #expect(h.model.voice.phase == .off)
        #expect(BarAction.startVoice.requiresHumanInput && BarAction.unmuteVoice.requiresHumanInput && BarAction.retryVoice.requiresHumanInput)
        #expect(!BarAction.muteVoice.requiresHumanInput && !BarAction.endVoice.requiresHumanInput, "静音、结束往安全的方向，谁按都算")
    }

    @Test func withoutAVoiceModelStartDoesNothing() {
        var h = Harness()
        h.send(.summon(at: 1))
        h.clear()
        h.click(.startVoice, at: 1.5)
        #expect(h.sent.isEmpty)
        #expect(h.model.listening != nil)
    }

    @Test func connectingReplyStopsTheTimeoutAndLiveShowsTheBar() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        h.click(.startVoice, at: 1.2)
        h.clear()
        h.voice(status(.connecting), at: 1.3)
        #expect(h.cancelled(.voiceConnectTimeout), "主机回了 connecting（例如在等你回答麦克风授权）：一直等")
        h.send(.timer(.voiceConnectTimeout, at: 9.2))
        #expect(h.model.voice.failure == nil)
        #expect(h.scene(at: 9.2).voice?.mic == .connecting, "你回答之前一直是“正在连接”的样子")
        h.clear()
        h.voice(status(.live), at: 10)
        #expect(h.announcements == ["正在聆听"])
        let scene = h.scene(at: 10)
        #expect(scene.kind == .conversation)
        #expect(scene.voice?.mic == .live)
        #expect(scene.talk?.placeholder == "正在聆听")
        #expect(scene.actions.first?.id == .muteVoice)
        #expect(scene.actions.first?.accessibilityLabel == "麦克风，正在聆听")
        #expect(scene.accessibilityLabel == "正在聆听")
    }

    @Test func noAnswerMeansNotConnected() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        h.click(.startVoice, at: 1.2)
        // hello 之后那条状态消息和 start 撞车：不算回音，接着等。
        h.voice(status(.off), at: 1.25)
        #expect(h.model.voice.isOpen)
        #expect(!h.cancelled(.voiceConnectTimeout))
        h.clear()
        h.send(.timer(.voiceConnectTimeout, at: 1.2 + behavior.voiceConnectTimeout))
        #expect(h.sent == [.voice(.stop)], "让主机别再接了：麦克风开着而屏幕上没有麦克风钮是不允许的")
        let scene = h.scene(at: 9.3)
        #expect(scene.kind == .voiceFailed)
        #expect(scene.title == "无法连接语音服务" && scene.subtitle == nil)
        #expect(scene.actions.map(\.label) == ["重试", "取消"])
        #expect(h.announcements.last == "无法连接语音服务")
        // 它过后真接通了：对话条再出来，卡片收起。
        h.voice(status(.live), at: 12)
        #expect(h.scene(at: 12).kind == .conversation)
        #expect(h.model.voice.failure == nil)
    }

    @Test func conductorMayStartAConversationItself() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.inbound(.state(StateMessage(state: .listening)), at: 1)
        #expect(h.model.awaitingReply)
        h.voice(status(.live), at: 2)
        #expect(h.model.listening == nil, "它在等你回答的输入条让给对话条")
        #expect(h.effects.contains(.cancel(.replyTimeout)))
        #expect(h.scene(at: 2).kind == .conversation)
    }

    @Test func holdingTheSummonKeyStartsFromTheInputBar() {
        // 按下召唤键照旧立刻召唤；0.35 秒后键还按着，控制层发 startVoice（来源算人手）。
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        #expect(h.scene(at: 1).kind == .listening, "召唤的延迟不变：先出输入条")
        h.click(.startVoice, at: 1.35)
        #expect(h.scene(at: 1.4).kind == .conversation)
        // 已经开着时再按住，不会再开一次。
        h.clear()
        h.click(.startVoice, at: 3)
        #expect(h.sent.isEmpty)
    }
}

@Suite("对话：静音和暂时不听")
struct VoiceMuteTests {
    @Test func muteIsOptimisticThenFollowsTheConductor() {
        var h = liveConversation()
        h.clear()
        h.click(.muteVoice, at: 3)
        #expect(h.sent == [.voice(.mute)])
        #expect(h.announcements == ["已静音"])
        var scene = h.scene(at: 3)
        #expect(scene.voice?.mic == .muted, "界面立刻变")
        #expect(scene.talk?.placeholder == "已静音")
        #expect(scene.actions.first?.id == .unmuteVoice)
        #expect(scene.actions.first?.accessibilityLabel == "麦克风，已静音")
        #expect(h.scheduled(.voiceMuteSettle) == 3 + behavior.optimisticTimeout)
        h.voice(status(.live, muted: true), at: 3.1)
        #expect(h.model.voice.muted && h.model.voice.pendingMuted == nil)
        #expect(h.cancelled(.voiceMuteSettle))
        h.clear()
        h.click(.unmuteVoice, at: 4)
        #expect(h.sent == [.voice(.unmute)])
        #expect(h.announcements == ["正在聆听"])
        scene = h.scene(at: 4)
        #expect(scene.voice?.mic == .live)
        h.voice(status(.live, muted: false), at: 4.1)
        #expect(!h.model.voice.effectiveMuted)
    }

    @Test func unconfirmedMuteFallsBackToWhatTheConductorSaid() {
        var h = liveConversation()
        h.click(.muteVoice, at: 3)
        h.send(.timer(.voiceMuteSettle, at: 3 + behavior.optimisticTimeout))
        #expect(h.scene(at: 7.1).voice?.mic == .live)
    }

    @Test func aMessageWithoutMutedKeepsIt() {
        var h = liveConversation()
        h.voice(status(.live, muted: true), at: 3)
        h.voice(VoiceMessage(available: true), at: 4)
        #expect(h.model.voice.muted)
        h.voice(status(.live), at: 5)
        #expect(h.model.voice.muted, "没写静音就是没说")
    }

    @Test func gatedLooksHalfLitAndClickingAsksToTalk() {
        var h = liveConversation()
        h.voice(status(.live, gated: true), at: 3)
        var scene = h.scene(at: 3)
        #expect(scene.voice?.mic == .gated)
        #expect(scene.talk?.placeholder == "正在回答", "还没开口时这一行不能写“正在聆听”")
        #expect(scene.actions.first?.id == .unmuteVoice)
        #expect(scene.actions.first?.accessibilityLabel == "麦克风，已暂停聆听")
        h.clear()
        h.click(.unmuteVoice, at: 3.2)
        #expect(h.sent == [.voice(.unmute)], "我要说话：打不打断它由主机决定")
        #expect(h.model.voice.gated, "没在听的时候不能显示正在聆听：等主机的消息")
        // 带着状态的消息没写暂时不听，就是没有。
        h.voice(status(.live), at: 3.5)
        scene = h.scene(at: 3.5)
        #expect(scene.voice?.mic == .live)
        // 你说过话之后暂时不听，那一行照旧是你说的话。
        h.inbound(.voiceText(text: "转发给张三", final: true), at: 4)
        h.voice(status(.live, gated: true), at: 4.5)
        #expect(h.scene(at: 4.5).talk?.placeholder == nil)
        #expect(h.scene(at: 4.5).talk?.finalText == "转发给张三")
    }

    @Test func mutedWinsOverGated() {
        var h = liveConversation()
        h.voice(status(.live, muted: true, gated: true), at: 3)
        #expect(h.scene(at: 3).voice?.mic == .muted)
    }
}

@Suite("对话：结束")
struct VoiceEndTests {
    @Test func endButtonShowsEndedThenIdle() {
        var h = liveConversation()
        h.clear()
        h.click(.endVoice, at: 5)
        #expect(h.sent == [.voice(.stop)])
        #expect(h.announcements == ["对话已结束"])
        let scene = h.scene(at: 5)
        #expect(scene.kind == .voiceEnded)
        #expect(scene.title == "对话已结束")
        #expect(scene.voice == nil, "麦克风关了，不再画麦克风")
        #expect(h.scheduled(.voiceEndedDismiss) == 5 + behavior.voiceEndedDisplay)
        // 主机随后报 ended：已经显示过了，不再显示一遍，也不出卡片（就算它报了错）。
        h.clear()
        h.voice(ended(.user), at: 5.2)
        h.voice(ended(.error, code: "dropped"), at: 5.3)
        #expect(h.model.voice.failure == nil)
        #expect(h.scheduled(.voiceEndedDismiss) == nil)
        h.send(.timer(.voiceEndedDismiss, at: 6.5))
        #expect(h.scene(at: 6.5).kind == .idle)
        #expect(h.model.voice.phase == .off)
    }

    @Test func escEndsTheConversationWhenNothingElseNeedsIt() {
        var h = liveConversation()
        #expect(h.scene(at: 2).cancelAction == .endVoice)
        #expect(h.scene(at: 2).defaultAction == nil)
        h.inbound(acting(), at: 3)
        #expect(h.scene(at: 3).cancelAction == .stop, "手上有事在做时 esc 跟着停止钮走，不把对话关了")
        h.inbound(.confirm(ConfirmMessage(id: "c", title: "要发送吗？", primary: "发送", secondary: "取消")), at: 4)
        #expect(h.scene(at: 4.6).cancelAction == .deny, "确认卡上 esc 是不做")
        h.inbound(.confirmClear(id: "c"), at: 5)
        h.send(.summon(at: 6))
        #expect(h.scene(at: 6).kind == .listening)
        #expect(h.scene(at: 6).cancelAction == nil, "打字时 esc 归输入框：收起输入")
    }

    @Test func itEndsByItselfOrSaysGoodbye() {
        for reason in [VoiceEndReason.agent, .idle, .user] {
            var h = liveConversation()
            h.clear()
            h.voice(ended(reason), at: 5)
            #expect(h.scene(at: 5).kind == .voiceEnded, "\(reason)")
            #expect(h.scene(at: 5).title == "对话已结束" && h.scene(at: 5).subtitle == nil && h.scene(at: 5).actions.isEmpty)
            #expect(h.scheduled(.voiceEndedDismiss) == 5 + behavior.voiceEndedDisplay)
            #expect(h.announcements == ["对话已结束"])
        }
    }

    @Test("满三十分钟：说清为什么停，旁边就是接着听的麦克风，不当成出错")
    func timeUpSaysWhyAndOffersTheMicrophone() {
        var h = liveConversation()
        h.clear()
        h.voice(ended(.limit), at: 1800)
        let scene = h.scene(at: 1800)
        #expect(scene.kind == .voiceEnded && scene.tone == .stopped, "和平常结束一个颜色")
        #expect(scene.title == "已聆听 30 分钟")
        #expect(scene.subtitle == "为避免持续计费已自动停止。")
        #expect(scene.actions.map(\.id) == [.startVoice])
        #expect(scene.voice == nil && h.model.voice.failure == nil)
        #expect(h.announcements == ["已聆听 30 分钟 · 为避免持续计费已自动停止。"])
        #expect(h.scheduled(.voiceEndedDismiss) == 1800 + behavior.voiceTimeUpDisplay)
        #expect(behavior.voiceTimeUpDisplay > behavior.answerNotice + behavior.answerPerChar * Double((scene.title! + scene.subtitle!).count) + 3, "读得完，还来得及去点")
        var gone = h
        gone.send(.timer(.voiceEndedDismiss, at: 1812))
        #expect(gone.scene(at: 1812).kind == .idle)
        // 点卡片上的麦克风就接着听，卡片到点的计时跟着取消。
        h.clear()
        h.click(.startVoice, at: 1805)
        #expect(h.sent == [.voice(.start)])
        #expect(h.effects.contains(.cancel(.voiceEndedDismiss)))
        #expect(h.scene(at: 1805).kind == .conversation)
    }

    @Test("满三十分钟时手上还有事：做完了才露面，从那时起留够时间；又有新的事开始就不再回来")
    func timeUpWaitsForTheTask() {
        var h = liveConversation()
        h.inbound(acting(), at: 1795)
        h.voice(ended(.limit), at: 1800)
        #expect(h.scene(at: 1800).kind == .acting, "正在做的事不受影响")
        h.send(.timer(.voiceEndedDismiss, at: 1812))
        h.clear()
        h.inbound(.done(DoneMessage(summary: "存好了")), at: 1830)
        #expect(h.scene(at: 1830).title == "已聆听 30 分钟")
        #expect(h.scheduled(.voiceEndedDismiss) == 1830 + behavior.voiceTimeUpDisplay)
        h.inbound(acting(), at: 1835)
        h.inbound(.state(StateMessage(state: .idle)), at: 1838)
        #expect(h.scene(at: 1838).kind == .idle)
    }

    @Test func goingOffWithoutSayingEndedStillEnds() {
        var h = liveConversation()
        h.voice(status(.off), at: 5)
        #expect(h.scene(at: 5).kind == .voiceEnded)
    }

    @Test func endingDuringATaskJustDropsTheSmallMic() {
        var h = liveConversation()
        h.inbound(acting(), at: 3)
        h.inbound(.step(StepMessage(title: "正在填写收件人")), at: 3.1)
        #expect(h.scene(at: 3.1).actions.map(\.id) == [.muteVoice, .stop])
        h.clear()
        h.voice(ended(.agent), at: 4)
        let scene = h.scene(at: 4)
        #expect(scene.kind == .acting, "正在做的事不受影响，状态条照旧")
        #expect(scene.actions.map(\.id) == [.stop])
        #expect(h.announcements == ["对话已结束"])
    }

    @Test func endedKeyboardGoesBack() {
        var h = liveConversation()
        h.send(.focusCapsule(at: 3))
        #expect(h.model.wantsKeyboard, "对话开着时点胶囊把键盘交给它（esc 结束、⇥ 选按钮）")
        h.click(.endVoice, at: 4)
        #expect(!h.model.wantsKeyboard)
    }
}

@Suite("对话：出错的卡片")
struct VoiceFailureTests {
    private func failed(_ code: String) -> Harness {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        h.click(.startVoice, at: 1.2)
        h.voice(status(.connecting), at: 1.3)
        h.clear()
        h.voice(ended(.error, code: code), at: 2)
        return h
    }

    @Test func microphoneDenied() {
        var h = failed("mic_denied")
        let scene = h.scene(at: 2)
        #expect(scene.kind == .voiceFailed)
        #expect(scene.title == "麦克风未授权" && scene.subtitle == nil, "下一步就写在钮上")
        #expect(scene.actions.map(\.label) == ["打开系统设置", "取消"])
        #expect(scene.defaultAction == .openMicSettings)
        #expect(scene.cancelAction == .dismissVoice)
        #expect(h.announcements == ["麦克风未授权"])
        #expect(!h.effects.contains(.openMicrophoneSettings), "不在别的时机打开系统设置")
        h.clear()
        h.click(.openMicSettings, at: 3, origin: .synthetic(pid: 1))
        #expect(h.effects.isEmpty || !h.effects.contains(.openMicrophoneSettings), "别的进程不能替你点")
        h.click(.openMicSettings, at: 3)
        #expect(h.effects.contains(.openMicrophoneSettings))
        #expect(h.scene(at: 3).kind == .idle)
    }

    @Test(arguments: [("mic_unavailable", "未找到可用的麦克风"), ("audio", "无法使用麦克风")])
    func noUsableMicrophone(_ code: String, _ title: String) {
        let h = failed(code)
        let scene = h.scene(at: 2)
        #expect(scene.title == title && scene.subtitle == nil)
        #expect(scene.actions.map(\.id) == [.openMicSettings, .dismissVoice])
    }

    @Test(arguments: [("connect", "无法连接语音服务"), ("dropped", "语音连接已断开"), ("no_key", "语音服务缺少密钥"), ("quota", "语音连接失败")])
    func notConnected(_ code: String, _ title: String) {
        let h = failed(code)
        let scene = h.scene(at: 2)
        #expect(scene.title == title && scene.subtitle == nil)
        #expect(scene.actions.map(\.id) == [.retryVoice, .dismissVoice])
        #expect(scene.defaultAction == .retryVoice)
        #expect(scene.tone == .caution)
    }

    @Test func retryStartsAgainAndDismissGoesIdle() {
        var h = failed("connect")
        h.clear()
        h.click(.retryVoice, at: 3)
        #expect(h.sent == [.voice(.start)])
        #expect(h.scene(at: 3).voice?.mic == .connecting)
        h.voice(ended(.error, code: "connect"), at: 4)
        h.clear()
        h.click(.dismissVoice, at: 5)
        #expect(h.sent.isEmpty)
        #expect(h.scene(at: 5).kind == .idle)
    }

    @Test func summonKeyHandsTheKeyboardToTheCard() {
        var h = failed("mic_denied")
        h.send(.summon(at: 3))
        #expect(h.model.listening == nil)
        #expect(h.model.wantsKeyboard)
        h.click(.dismissVoice, at: 4)
        #expect(!h.model.wantsKeyboard)
    }

    @Test func droppedDuringATaskShowsTheCardAndTheTaskGoesOn() {
        var h = liveConversation()
        h.inbound(acting(), at: 3)
        h.voice(status(.connecting), at: 4)
        #expect(h.scene(at: 4).voice?.mic == .connecting, "中途断了：麦克风钮转圈")
        #expect(h.scene(at: 4).voice?.reconnecting == true)
        h.voice(ended(.error, code: "dropped"), at: 9)
        #expect(h.scene(at: 9).kind == .voiceFailed)
        #expect(h.model.session == .acting, "正在做的事不受影响")
        h.click(.dismissVoice, at: 10)
        #expect(h.scene(at: 10).kind == .acting)
        #expect(h.scene(at: 10).voice == nil)
    }

    @Test func retryWhenTheVoiceModelIsGoneKeepsTheCard() {
        var h = failed("connect")
        h.voice(VoiceMessage(available: false), at: 2.5)
        h.clear()
        h.click(.retryVoice, at: 3)
        #expect(h.sent.isEmpty)
        #expect(h.scene(at: 3).kind == .voiceFailed)
    }
}

@Suite("对话：你说的那一行")
struct VoiceLineTests {
    @Test func eachSentenceFromScratch() {
        var line = VoiceLine()
        line.apply("把这封", final: false, turnId: nil)
        #expect(line.partialText == "把这封" && line.finalText.isEmpty && line.serial == 0)
        line.apply("把这封邮件转发给张三", final: false, turnId: nil)
        line.apply("把这封邮件转发给张三。", final: true, turnId: nil)
        #expect(line.finalText == "把这封邮件转发给张三。" && line.partialText.isEmpty && line.closed)
        #expect(line.serial == 0, "同一句往后长不算换句")
        line.apply("然后关掉窗口", final: false, turnId: nil)
        #expect(line.serial == 1, "定稿之后下一句从头开始")
        #expect(line.finalText.isEmpty && line.partialText == "然后关掉窗口")
    }

    @Test func wholeTurnCumulativeKeepsTheFinalPart() {
        var line = VoiceLine()
        line.apply("把这封邮件转发给张三，", final: true, turnId: nil)
        line.apply("把这封邮件转发给张三，抄送李四", final: false, turnId: nil)
        #expect(line.finalText == "把这封邮件转发给张三，")
        #expect(line.partialText == "抄送李四")
        #expect(line.serial == 0)
        line.apply("把这封邮件转发给张三，抄送李四", final: true, turnId: nil)
        #expect(line.text == "把这封邮件转发给张三，抄送李四" && line.partialText.isEmpty)
    }

    @Test func emptyAndDuplicateUpdates() {
        var line = VoiceLine()
        line.apply("好的", final: true, turnId: nil)
        line.apply("好的", final: true, turnId: nil)
        #expect(line.serial == 0 && line.finalText == "好的")
        line.apply("  ", final: false, turnId: nil)
        #expect(line.serial == 0 && line.finalText == "好的", "空的更新不换句")
        line.clear()
        #expect(line.isEmpty && line.serial == 1)
        line.clear()
        #expect(line.serial == 1, "空的时候清不加")
    }

    @Test func sceneShowsTheLineWithTwoColours() {
        var h = liveConversation()
        h.inbound(.voiceText(text: "把这封邮件转发给张三，", final: true), at: 2)
        h.inbound(.voiceText(text: "把这封邮件转发给张三，抄送李", final: false), at: 2.2)
        let scene = h.scene(at: 2.2)
        #expect(scene.talk?.finalText == "把这封邮件转发给张三，")
        #expect(scene.talk?.partialText == "抄送李")
        #expect(scene.talk?.placeholder == nil)
        #expect(scene.title == "把这封邮件转发给张三，抄送李")
        #expect(scene.accessibilityLabel == "你说：把这封邮件转发给张三，抄送李")
        let key = scene.talk?.key
        h.inbound(.voiceText(text: "把这封邮件转发给张三，抄送李四", final: true), at: 2.4)
        #expect(h.scene(at: 2.4).talk?.key == key, "同一句往后长：原地换字，不做换句的动效")
        h.inbound(.voiceText(text: "顺便存到桌面", final: false), at: 3)
        #expect(h.scene(at: 3).talk?.key != key, "换成下一句")
    }

    @Test func textIsIgnoredWhenNoConversationIsOpen() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.inbound(.voiceText(text: "你好", final: true), at: 1)
        #expect(h.model.voice.line.isEmpty)
        #expect(h.scene(at: 1).kind == .idle)
    }

    @Test func thinkingFromYourLastWordUntilItSpeaks() {
        var h = liveConversation()
        h.inbound(.voiceText(text: "今天几号", final: false), at: 2)
        #expect(h.scene(at: 2).voice?.thinking == false)
        h.inbound(.voiceText(text: "今天几号", final: true), at: 2.5)
        #expect(h.scene(at: 2.5).voice?.thinking == true, "它在想：光珠的流光转快")
        #expect(h.scheduled(.voiceThinking) == 2.5 + behavior.voiceThinkingLimit)
        h.inbound(.caption(CaptionMessage(text: "今天是", final: false, spoken: true)), at: 3)
        #expect(h.scene(at: 3).voice?.thinking == false, "它开口了")
        #expect(h.model.caption?.text == "今天是", "它说的话照常进气泡")
        h.inbound(.voiceText(text: "那明天呢", final: true), at: 4)
        h.send(.timer(.voiceThinking, at: 14))
        #expect(h.scene(at: 14).voice?.thinking == false, "转得够久了就停")
    }
}

@Suite("对话：边说边做")
struct VoiceTaskTests {
    @Test func handedOverSentenceIsLikeSubmitting() {
        var h = liveConversation()
        h.inbound(.voiceText(text: "帮我把这封邮件转发给张三", final: true), at: 2)
        h.clear()
        h.inbound(.voiceIntent(text: "把这封邮件转发给张三", mode: .act), at: 2.2)
        #expect(h.model.lastIntentText == "把这封邮件转发给张三")
        #expect(h.sent.isEmpty, "这句话主机已经交给会话了，外壳不再发 intent")
        var scene = h.scene(at: 2.2)
        #expect(scene.kind == .conversation, "刚说完：还是对话条，看得到自己的话")
        #expect(scene.talk?.finalText == "帮我把这封邮件转发给张三", "那一行不清")
        #expect(scene.actions.map(\.id) == [.muteVoice, .stop], "先行显示有事在做：最右边是停止")
        #expect(scene.voice?.mic == .live)
        #expect(scene.voice?.thinking == false)
        #expect(h.scheduled(.optimisticTimeout) == 2.2 + behavior.optimisticTimeout)
        // 说完 2 秒还没做完：变成状态条。
        h.send(.timer(.talkHold, at: 4))
        scene = h.scene(at: 4)
        #expect(scene.kind == .planning)
        #expect(scene.actions.map(\.id) == [.muteVoice, .stop], "停止钮左边多一个小麦克风")
        #expect(h.model.voice.line.isEmpty, "变成状态条才清，下次从头开始")
    }

    @Test func guideModeFromVoice() {
        var h = liveConversation()
        h.inbound(.voiceIntent(text: "怎么导出 PDF", mode: .guide), at: 2)
        h.inbound(acting(), at: 2.5)
        let scene = h.scene(at: 2.5)
        #expect(scene.kind == .guiding)
        #expect(scene.title == "指引：怎么导出 PDF")
        #expect(scene.actions.map(\.id) == [.switchToAct, .muteVoice, .stop], "小麦克风在停止钮左边，和平常的状态条一样")
        #expect(scene.cancelAction == .stop)
    }

    @Test func doneGoesBackToTheConversationBar() {
        var h = liveConversation()
        h.inbound(.voiceIntent(text: "打开 Q4 评审材料", mode: .act), at: 2)
        h.inbound(acting(), at: 2.5)
        #expect(h.scene(at: 2.5).kind == .acting)
        h.inbound(.done(DoneMessage(summary: "已打开 Q4 评审材料")), at: 5)
        var scene = h.scene(at: 5)
        #expect(scene.kind == .conversation && scene.ticked, "做完了回到对话条，光珠上打着勾，不回待命")
        #expect(scene.actions.map(\.id) == [.muteVoice, .endVoice, .more])
        #expect(scene.talk?.placeholder == "正在聆听")
        h.inbound(.state(StateMessage(state: .idle)), at: 5.1)
        h.send(.timer(.tickDismiss, at: 8))
        scene = h.scene(at: 8)
        #expect(scene.kind == .conversation && !scene.ticked)
    }

    @Test func stoppingTheTaskKeepsTheConversation() {
        var h = liveConversation()
        h.inbound(acting(), at: 2)
        h.clear()
        h.click(.stop, at: 3)
        #expect(h.sent == [.stop], "停止的是正在做的事，对话不关")
        #expect(h.scene(at: 3).kind == .stopped)
        #expect(h.scene(at: 3).actions.map(\.id) == [.muteVoice])
        h.inbound(.state(StateMessage(state: .stopped)), at: 3.1)
        h.send(.timer(.stoppedDismiss, at: 4.5))
        #expect(h.scene(at: 4.5).kind == .conversation)
    }

    @Test func cardsCarryTheSmallMicToo() {
        var h = liveConversation()
        h.inbound(acting(), at: 2)
        h.inbound(.confirm(ConfirmMessage(id: "c_1", title: "要发送这封邮件吗？", primary: "发送", secondary: "取消")), at: 3)
        let confirm = h.scene(at: 3.6)
        #expect(confirm.kind == .confirming)
        #expect(confirm.actions.map(\.id) == [.approve, .deny, .muteVoice])
        #expect(confirm.voice != nil)
        h.inbound(.confirmClear(id: "c_1"), at: 4)
        h.inbound(.fail(FailMessage(message: "邮件一直没有打开。")), at: 5)
        #expect(h.scene(at: 5).actions.map(\.id) == [.dismiss, .muteVoice])
        h.inbound(.state(StateMessage(state: .idle)), at: 5.1)
        h.click(.dismiss, at: 6)
        #expect(h.scene(at: 6).kind == .conversation)
    }

    @Test func yieldedPutsTheMicLast() {
        var h = liveConversation()
        h.inbound(acting(), at: 2)
        h.inbound(.state(StateMessage(state: .yielded)), at: 3)
        #expect(h.scene(at: 3).actions.map(\.id) == [.resume, .end, .muteVoice])
    }

    @Test func itAsksBackAndYouAnswerByVoice() {
        // 规划时想问你的话由它说出来，你直接回答：不出“点这里回答”的输入条，也不收回待命。
        var h = liveConversation()
        h.inbound(.voiceIntent(text: "转发给张三", mode: .act), at: 2)
        h.inbound(.state(StateMessage(state: .planning)), at: 2.1)
        h.clear()
        h.inbound(.state(StateMessage(state: .listening)), at: 4)
        #expect(h.model.listening == nil)
        #expect(h.scheduled(.replyTimeout) == nil)
        #expect(h.scene(at: 4).kind == .conversation)
    }

    @Test func noIdleCapsuleWhileTheMicIsOpen() {
        var h = liveConversation()
        for state in [SessionState.idle, .listening] {
            h.inbound(.state(StateMessage(state: state)), at: 3)
            #expect(h.scene(at: 3).kind == .conversation, "麦克风开着，屏幕上就一定看得到麦克风钮")
        }
        h.inbound(.voice(status(.connecting)), at: 4)
        #expect(h.scene(at: 4).kind == .conversation)
    }
}

@Suite("对话：开着的时候打字")
struct VoiceTypingTests {
    @Test func summonTurnsTheLineIntoAnInputAndKeepsTheMic() {
        var h = liveConversation()
        h.clear()
        h.send(.summon(at: 3))
        #expect(h.sent == [.summon])
        #expect(h.model.wantsKeyboard)
        var scene = h.scene(at: 3)
        #expect(scene.kind == .listening)
        #expect(scene.voice?.mic == .live, "麦克风不关")
        #expect(scene.actions.map(\.id) == [.submitIntent, .muteVoice, .endVoice, .more])
        h.send(.inputChanged("顺便存到桌面"))
        h.send(.submit(at: 4))
        #expect(h.sent.suffix(1) == [.intent(text: "顺便存到桌面", final: true, mode: .act)])
        scene = h.scene(at: 4)
        #expect(scene.kind == .planning, "提交之后回到状态条（有事在做）")
        #expect(scene.voice != nil)
    }

    @Test func escapeGoesBackToTheConversationBar() {
        var h = liveConversation()
        h.send(.summon(at: 3))
        h.send(.cancel(at: 3.5))
        #expect(h.scene(at: 3.5).kind == .conversation)
        // 再按一次召唤键也一样。
        h.send(.summon(at: 4))
        h.send(.summon(at: 4.2))
        #expect(h.scene(at: 4.2).kind == .conversation)
    }

    @Test func whatYouTypedBeforeTalkingComesBack() {
        var h = Harness()
        h.inbound(available(), at: 0)
        h.send(.summon(at: 1))
        h.send(.inputChanged("把这封邮件"))
        h.click(.startVoice, at: 1.5)
        h.voice(status(.live), at: 2)
        h.send(.summon(at: 3))
        #expect(h.model.listening?.text == "把这封邮件")
        #expect(h.model.voice.draft == nil)
        // 对话结束之后召唤，也接着打。
        var later = Harness()
        later.inbound(available(), at: 0)
        later.send(.summon(at: 1))
        later.send(.inputChanged("草稿"))
        later.click(.startVoice, at: 1.5)
        later.click(.endVoice, at: 2)
        later.send(.timer(.voiceEndedDismiss, at: 3.5))
        later.send(.summon(at: 4))
        #expect(later.model.listening?.text == "草稿")
    }
}

@Suite("对话：音量")
struct VoiceLevelTests {
    @Test func levelsNeverTouchTheModel() {
        var h = liveConversation()
        let before = h.model
        let scene = h.scene(at: 3)
        h.clear()
        for i in 0..<30 { h.inbound(.voiceLevel(input: Double(i) / 30, output: 0.5), at: 3 + Double(i) / 30) }
        #expect(h.effects.isEmpty)
        #expect(h.model == before, "音量只驱动动画：不改状态")
        #expect(h.scene(at: 3) == scene, "不重新排版、不重画胶囊")
    }

    @Test func capsuleClickDuringTheConversationGrantsTheKeyboard() {
        var h = liveConversation()
        #expect(h.model.capsuleClick == .grantKeyboard)
        h.send(.focusCapsule(at: 3))
        #expect(h.model.wantsKeyboard)
        h.send(.releaseFocus)
        #expect(!h.model.wantsKeyboard)
    }
}

@Suite("按住召唤键")
struct SummonHoldTests {
    @Test func heldLongEnoughStartsOnce() {
        var hold = SummonHold()
        let g = hold.press(at: 10)
        let early = hold.fire(generation: g, at: 10.2, hold: 0.35, modifiersHeld: true)
        let onTime = hold.fire(generation: g, at: 10.35, hold: 0.35, modifiersHeld: true)
        let again = hold.fire(generation: g, at: 10.4, hold: 0.35, modifiersHeld: true)
        #expect(!early, "还没到")
        #expect(onTime)
        #expect(!again, "每次按下最多一次")
        hold.release()
        #expect(hold.pressedAt == nil)
    }

    @Test func releasedEarlyIsJustASummon() {
        var hold = SummonHold()
        let g = hold.press(at: 10)
        hold.release()
        let fired = hold.fire(generation: g, at: 10.35, hold: 0.35, modifiersHeld: true)
        #expect(!fired)
    }

    @Test func lostReleaseDoesNotOpenTheMicrophone() {
        var hold = SummonHold()
        let g = hold.press(at: 10)
        // 松开的消息丢了，但修饰键已经松开：不算按住。
        let fired = hold.fire(generation: g, at: 10.35, hold: 0.35, modifiersHeld: false)
        #expect(!fired)
        #expect(hold.pressedAt == nil)
    }

    @Test func aNewPressReplacesTheOldOne() {
        var hold = SummonHold()
        let first = hold.press(at: 10)
        let second = hold.press(at: 10.2)
        #expect(second == first + 1)
        let stale = hold.fire(generation: first, at: 10.35, hold: 0.35, modifiersHeld: true)
        let early = hold.fire(generation: second, at: 10.4, hold: 0.35, modifiersHeld: true)
        let onTime = hold.fire(generation: second, at: 10.55, hold: 0.35, modifiersHeld: true)
        #expect(!stale, "上一次按下的计时作废")
        #expect(!early)
        #expect(onTime)
    }

    @Test func holdTimeIsInBehavior() {
        #expect(behavior.summonHold == 0.35)
        #expect(behavior.voiceConnectTimeout == 8)
        #expect(behavior.voiceEndedDisplay == 1.5)
    }
}

@Suite("光珠和麦克风的动效公式")
struct VoiceMotionTests {
    @Test func envelopeRisesIn60msAndFallsIn220ms() {
        let g = GlassStyle()
        #expect(g.levelAttack == 0.06 && g.levelRelease == 0.22)
        var v = 0.0
        for _ in 0..<6 { v = VoiceEnvelope.step(v, toward: 1, dt: 0.01, attack: g.levelAttack, release: g.levelRelease) }
        #expect(abs(v - 1) < 1e-9, "60 毫秒从 0 到 1")
        v = VoiceEnvelope.step(1, toward: 0, dt: 0.11, attack: g.levelAttack, release: g.levelRelease)
        #expect(abs(v - 0.5) < 1e-9, "落得慢：110 毫秒落一半")
        #expect(VoiceEnvelope.step(0.3, toward: 0.3, dt: 0.1, attack: 0.06, release: 0.22) == 0.3)
        #expect(VoiceEnvelope.step(0.3, toward: 5, dt: 1, attack: 0.06, release: 0.22) == 1, "超出 0 到 1 的目标按边界")
        #expect(VoiceEnvelope.step(0.4, toward: 1, dt: 0, attack: 0.06, release: 0.22) == 0.4)
    }

    @Test func ringsComeFasterWhenLouderAndNeverMoreThanThree() {
        let g = GlassStyle()
        #expect(g.ringPeriod == 0.9 && g.ringFrom == 12 && g.ringTo == 23 && g.ringWidth == 1.5 && g.ringMax == 3)
        #expect(abs(VoiceRings.interval(level: 1, period: 0.9, maxRings: 3) - 0.3) < 1e-9)
        #expect(VoiceRings.interval(level: 0.1, period: 0.9, maxRings: 3) > 0.7)
        var rings = VoiceRings()
        var most = 0
        for frame in 0..<180 {
            rings.step(now: Double(frame) / 60, level: 1, period: 0.9, maxRings: 3)
            #expect(rings.starts.count <= 3)
            most = max(most, rings.starts.count)
        }
        #expect(most == 3, "最响时同时 3 圈")
        rings.step(now: 10, level: 0.02, period: 0.9, maxRings: 3)
        #expect(rings.starts.isEmpty, "底噪不出环，旧的扩完就没了")
        let start = VoiceRings.ring(start: 0, now: 0, period: 0.9, from: 12, to: 23)
        let end = VoiceRings.ring(start: 0, now: 0.9, period: 0.9, from: 12, to: 23)
        #expect(start.radius == 12 && start.opacity == 1)
        #expect(end.radius == 23 && end.opacity == 0, "从半径 12 扩到 23，由实到虚")
    }

    @Test func voiceNumbersFromTheSpec() {
        let g = GlassStyle()
        #expect(g.talkButton == 34 && g.miniMic == 26 && g.miniMicGap == 6 && g.cardMicInset == 12)
        #expect(g.beadSwell == 0.14)
        #expect(g.micArcSweep == 270 && g.micArcWidth == 2)
        #expect(g.connectDuration == 0.5)
        #expect(g.talkSwapOut == 0.16 && g.talkSwapIn == 0.24 && g.talkSwapDrift == 6)
        let slow = g.slowed(2)
        #expect(slow.ringPeriod == 1.8 && slow.talkSwapIn == 0.48 && slow.connectDuration == 1)
    }
}

@Suite("麦克风的隐私页")
struct VoiceLinkTests {
    @Test func settingsLinkIsThePrivacyMicrophonePage() {
        #expect(VoiceLinks.microphoneSettings.hasPrefix("x-apple.systempreferences:"))
        #expect(VoiceLinks.microphoneSettings.hasSuffix("Privacy_Microphone"))
    }
}
