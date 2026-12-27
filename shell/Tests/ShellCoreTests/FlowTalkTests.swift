import Testing
@testable import ShellCore

// 边说边做的形态：什么时候是对话条、什么时候变成状态条、最右边是停止还是结束、做完了怎么收（docs/UX.md 第 6 节“边说边做”）。

/// 带时钟的小驱动：计时器和真的外壳一样，时间走到了就按先后触发。
private struct Shell {
    var model = ShellModel()
    let reducer = ShellReducer()
    var effects: [ShellEffect] = []
    var timers: [TimerID: Double] = [:]
    var now = 0.0

    mutating func send(_ event: ShellEvent) {
        for effect in reducer.reduce(&model, event) {
            effects.append(effect)
            switch effect {
            case .schedule(let id, let at): timers[id] = at
            case .cancel(let id): timers[id] = nil
            default: break
            }
        }
    }

    mutating func wait(until t: Double) {
        while let next = timers.min(by: { $0.value < $1.value }), next.value <= t {
            timers[next.key] = nil
            now = next.value
            send(.timer(next.key, at: next.value))
        }
        now = t
    }

    mutating func at(_ t: Double, _ messages: InboundMessage...) {
        wait(until: t)
        for m in messages { send(.inbound(m, at: t)) }
    }

    mutating func click(_ action: BarAction, at t: Double) {
        wait(until: t)
        send(.action(action, origin: .physical, at: t))
    }

    var scene: BarScene { BarSceneBuilder.build(model, now: now) }
    var kind: BarScene.Kind { scene.kind }
    var buttons: [BarAction] { scene.actions.map(\.id) }
    var line: String { model.voice.line.text }

    var announcements: [String] {
        effects.compactMap { if case .announce(let s) = $0 { return s } else { return nil } }
    }

    var menuShown: Bool { effects.contains { if case .showMenu = $0 { true } else { false } } }

    var sent: [OutboundMessage] {
        effects.compactMap { if case .send(let m) = $0 { return m } else { return nil } }
    }
}

private let b = Behavior.standard

private func text(_ s: String, final: Bool = false, _ id: String? = "a") -> InboundMessage { .voiceText(text: s, final: final, turnId: id) }
private func intent(_ s: String, final: Bool = false, _ id: String? = "a") -> InboundMessage { .voiceIntent(text: s, mode: .act, turnId: id, final: final) }
private func state(_ s: SessionState) -> InboundMessage { .state(StateMessage(state: s, display: 1)) }
private func done(_ s: String = "已批量通过") -> InboundMessage { .done(DoneMessage(summary: s)) }
private func voice(_ s: VoiceState, muted: Bool? = nil) -> InboundMessage { .voice(VoiceMessage(available: true, state: s, muted: muted)) }

/// 对话开着，手上没有事。
private func talking() -> Shell {
    var s = Shell()
    s.at(0, .voice(VoiceMessage(available: true, state: .off)))
    s.at(1, voice(.connecting))
    s.at(1.5, voice(.live))
    s.effects = []
    return s
}

private let whole = "把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过。"

/// 说到第二段，第一段已经交出去、正在做。
private func midway() -> Shell {
    var s = talking()
    s.at(2, state(.listening), text("把状态筛"))
    s.at(3, text("把状态筛选切到待审批，勾选赵"), intent("把状态筛选切到待审批，"))
    s.at(3.1, state(.acting))
    return s
}

/// 整句定稿、都交出去了，还在做。定稿在 5。
private func allSaid() -> Shell {
    var s = midway()
    s.at(5, text(whole, final: true), intent(whole, final: true))
    return s
}

/// 说了第一段停了一下，那一段定稿、交出去、做完了；同一句又接着往下说。
private func oneDone() -> Shell {
    var s = talking()
    s.at(2, text("把状态筛选切到待"))
    s.at(2.4, text("把状态筛选切到待审批，", final: true), intent("把状态筛选切到待审批，", final: true), state(.acting))
    s.at(3, state(.idle), .done(DoneMessage(summary: "好了", quiet: true)))
    s.at(3.6, text("把状态筛选切到待审批，勾选赵"))
    return s
}

@Suite("边说边做：你在说话时一定是对话条")
struct TalkHoldTests {
    @Test("你在说话：会话在规划、动手还是在听，都是对话条，看得到自己的话", arguments: [SessionState.planning, .acting, .listening, .idle])
    func alwaysTheTalkBarWhileYouSpeak(_ session: SessionState) {
        var s = talking()
        s.at(2, text("把状态筛选切到"))
        s.at(2.2, state(session))
        #expect(s.kind == .conversation)
        #expect(s.scene.talk?.text == "把状态筛选切到")
        #expect(s.scene.talk?.placeholder == nil)
        #expect(s.buttons.first == .muteVoice, "麦克风钮照旧是大的那个，不变成小的")
    }

    @Test("说完 2 秒内还是对话条；2 秒还没做完，变成状态条，那一行清掉")
    func twoSecondsAfterYouFinish() {
        var s = allSaid()
        #expect(s.timers[.talkHold] == 5 + b.talkHold && b.talkHold == 2)
        s.wait(until: 6.99)
        #expect(s.kind == .conversation && s.line == whole)
        s.at(6.995, .step(StepMessage(title: "正在批量通过")))
        s.wait(until: 7)
        #expect(s.kind == .acting)
        #expect(s.scene.title == "正在批量通过")
        #expect(s.buttons == [.muteVoice, .stop], "停止钮左边多一个小麦克风")
        #expect(s.scene.talk == nil && !s.scene.working)
        #expect(s.model.voice.line.isEmpty)
    }

    @Test("变成状态条之后又开口：变回对话条；上一句迟到的消息不把旧的字带回来")
    func speakingAgainComesBack() {
        var s = allSaid()
        s.wait(until: 8)
        s.at(8, text(whole, final: true), intent(whole, final: true))
        #expect(s.kind == .acting && s.line.isEmpty)
        s.at(8.5, text("再往下", "b"))
        #expect(s.kind == .conversation && s.scene.talk?.text == "再往下")
        #expect(s.buttons == [.muteVoice, .stop], "手上的事还在做")
    }

    @Test("一直在说：说多久都是对话条")
    func aLongSentence() {
        var s = midway()
        for i in 0..<20 { s.at(4 + Double(i), text("把状态筛选切到待审批，勾选赵" + String(repeating: "桂", count: i))) }
        #expect(s.kind == .conversation)
        #expect(!s.model.voice.line.closed)
    }

    @Test("说到一半 15 秒没有动静：不再占着，事情还在做就变成状态条；你接着说还看得到前面的话")
    func silentHalfway() {
        var s = midway()
        s.wait(until: 3 + b.talkStale - 0.01)
        #expect(s.kind == .conversation)
        s.wait(until: 3 + b.talkStale)
        #expect(s.kind == .acting && s.line.isEmpty)
        s.at(20, text("把状态筛选切到待审批，勾选赵桂英"))
        #expect(s.kind == .conversation && s.line == "把状态筛选切到待审批，勾选赵桂英")
    }

    @Test("手上没有事：说完 2 秒以后那一行还在，到下一句才换")
    func nothingToDoKeepsTheLine() {
        var s = talking()
        s.at(2, text("今天几号", final: true))
        s.wait(until: 9)
        #expect(s.kind == .conversation && s.scene.talk?.text == "今天几号")
        #expect(s.buttons == [.muteVoice, .endVoice, .more])
    }

    @Test("定稿之后又改了几个字：换字，2 秒不重新算")
    func revisionDoesNotExtend() {
        var s = allSaid()
        s.at(6.5, text(whole.replacingOccurrences(of: "郭明", with: "郭敏"), final: true))
        #expect(s.line.contains("郭敏"))
        s.wait(until: 7)
        #expect(s.kind == .acting)
    }

    @Test("静音了：那一行写的是已静音，不再占着对话条")
    func mutedDoesNotHold() {
        var s = midway()
        s.click(.muteVoice, at: 4)
        #expect(s.kind == .acting)
    }

    @Test("打字提交了：接下来做的是打的那一句，直接是状态条")
    func typingReleasesTheHold() {
        var s = midway()
        s.at(3.5, state(.idle))
        s.wait(until: 4)
        s.send(.summon(at: 4))
        #expect(s.kind == .listening)
        s.send(.inputChanged("点导出"))
        s.send(.submit(at: 4.5))
        s.now = 4.5
        #expect(s.kind == .planning && s.model.voice.line.isEmpty)
    }
}

@Suite("边说边做：更优先的照旧")
struct TalkExceptionTests {
    @Test("确认卡")
    func confirmWins() {
        var s = midway()
        s.at(4, .confirm(ConfirmMessage(id: "c", title: "要批量通过吗？", primary: "通过", secondary: "不通过")), text("把状态筛选切到待审批，勾选赵桂英"))
        #expect(s.kind == .confirming)
        s.at(4.5, .confirmClear(id: "c"), state(.acting))
        #expect(s.kind == .conversation && s.line == "把状态筛选切到待审批，勾选赵桂英", "卡片收起，你还在说")
    }

    @Test("做不到：那一行清掉")
    func failWins() {
        var s = midway()
        s.at(4, .fail(FailMessage(message: "这个按钮是灰的。")))
        #expect(s.kind == .failed && s.line.isEmpty)
        #expect(!s.model.voice.talking)
    }

    @Test("语音出错的卡片")
    func voiceFailureWins() {
        var s = midway()
        s.at(4, .voice(VoiceMessage(available: true, state: .ended, reason: .error, error: VoiceError(code: VoiceErrorCode(raw: "dropped")))))
        #expect(s.kind == .voiceFailed)
    }

    @Test("你接手了：说着话也是它停下来的那条")
    func yieldedWins() {
        var s = midway()
        s.at(4, state(.yielded), text("把状态筛选切到待审批，勾选赵桂英"))
        #expect(s.kind == .yielded)
        #expect(s.buttons == [.resume, .end, .muteVoice])
    }

    @Test("已停止：停满 1.5 秒，那一行清掉，再回到“正在聆听”")
    func stoppedWins() {
        var s = midway()
        s.click(.stop, at: 4)
        #expect(s.kind == .stopped && s.line.isEmpty)
        s.at(4.1, state(.stopped))
        s.wait(until: 5.5)
        #expect(s.kind == .conversation && s.scene.talk?.placeholder == Copy.talkListening)
    }

    @Test("说一声“停”，主机报已停止：也一样")
    func stoppedByVoice() {
        var s = midway()
        s.at(4, text("停", "b"), state(.stopped))
        #expect(s.kind == .stopped && s.line.isEmpty)
        #expect(s.announcements.filter { $0 == Copy.announceStopped }.count == 1)
    }

    @Test("正在指给你看")
    func guidingWins() {
        var s = talking()
        s.at(2, text("怎么导出 PDF", final: true), .voiceIntent(text: "怎么导出 PDF", mode: .guide, turnId: "a", final: true), state(.acting))
        #expect(s.kind == .guiding)
    }

    @Test("你按了召唤键在打字：输入条不让位")
    func typingWins() {
        var s = midway()
        s.wait(until: 4)
        s.send(.summon(at: 4))
        s.at(4.2, text("把状态筛选切到待审批，勾选赵桂英"))
        #expect(s.kind == .listening)
        #expect(s.buttons.last == .stop, "手上有事：输入条最右边也是停止")
        s.send(.cancel(at: 4.4))
        #expect(s.kind == .conversation)
    }
}

@Suite("边说边做：这句话交给会话")
struct TalkHandOverTests {
    @Test("带编号的：不清那一行，不先行跳到规划")
    func flowing() {
        var s = talking()
        s.at(2, text("把状态筛选切到待审批，勾选"), intent("把状态筛选切到待审批，"))
        #expect(s.kind == .conversation && s.line == "把状态筛选切到待审批，勾选")
        #expect(s.model.optimistic == nil && s.timers[.optimisticTimeout] == nil)
        #expect(s.model.lastIntentText == "把状态筛选切到待审批，")
        #expect(s.sent.isEmpty, "主机已经交给会话了，外壳不再发一遍")
    }

    @Test("只交了前几段：光珠的“在想”不动；整句都交出去了才停")
    func thinkingStopsOnlyWhenAllHandedOver() {
        var s = talking()
        s.at(2, text(whole, final: true))
        #expect(s.scene.voice?.thinking == true)
        s.at(2.05, intent("把状态筛选切到待审批，"))
        #expect(s.scene.voice?.thinking == true)
        s.at(2.1, intent(whole, final: true))
        #expect(s.scene.voice?.thinking == false)
    }

    @Test("不带编号的：先行显示有事在做，那一行留到变成状态条")
    func oldFormat() {
        var s = talking()
        s.at(2, text("帮我把邮件转发给张三", final: true, nil))
        s.at(3, intent("把邮件转发给张三", final: true, nil))
        #expect(s.kind == .conversation && s.line == "帮我把邮件转发给张三")
        #expect(s.buttons == [.muteVoice, .stop])
        s.wait(until: 4)
        #expect(s.kind == .planning && s.line.isEmpty)
    }

    @Test("不带编号的，说完两秒多才交：直接变成状态条")
    func oldFormatLate() {
        var s = talking()
        s.at(2, text("帮我把邮件转发给张三", final: true, nil))
        s.at(4.5, intent("把邮件转发给张三", final: true, nil))
        #expect(s.kind == .planning && s.line.isEmpty)
    }

    @Test("两段之间手上暂时没有步骤（会话报在听）：还算在做，停止钮和流光不来回闪")
    func betweenSteps() {
        var s = midway()
        s.at(3.6, state(.listening))
        #expect(s.scene.working && s.buttons.last == .stop)
        s.at(4, text("把状态筛选切到待审批，勾选赵桂英，点"), intent("把状态筛选切到待审批，勾选赵桂英，"), state(.acting))
        #expect(s.scene.working)
        #expect(s.announcements.isEmpty, "一段段接着做不播报“正在执行”")
    }

    @Test("整句都交出去了又报在听：是停下来问你，最右边变回“⋯”")
    func asksBack() {
        var s = allSaid()
        s.at(5.5, state(.listening))
        #expect(!s.scene.working && s.buttons.suffix(2) == [.endVoice, .more])
        s.at(6, text("郭明，二月的那个", "b"))
        #expect(s.kind == .conversation && s.line == "郭明，二月的那个")
    }

    @Test("这句话不算数（回到待命、没有 done）：不打勾，字留着，最右边变回“⋯”")
    func retracted() {
        var s = midway()
        s.at(4, state(.idle))
        #expect(s.kind == .conversation && s.line == "把状态筛选切到待审批，勾选赵")
        #expect(!s.scene.working && s.buttons.suffix(2) == [.endVoice, .more])
        #expect(!s.scene.ticked && s.scene.talk?.ticks.isEmpty == true)
    }

    @Test("打字交代的事照常播报“正在执行”")
    func typedTaskStillAnnounces() {
        var s = talking()
        s.at(2, state(.acting))
        #expect(s.announcements == [Copy.announceStarted(nil)])
    }
}

@Suite("边说边做：做完了怎么收")
struct TalkDoneTests {
    @Test("在对话条上做完：勾打在末尾；画完再停 1.4 秒，淡掉，回到“正在聆听”；结果播报一次")
    func finishesInPlace() {
        var s = allSaid()
        s.effects = []
        s.at(5.8, done())
        #expect(s.kind == .conversation && !s.scene.ticked, "光珠上不再另打一个")
        #expect(s.announcements == [Copy.announceDone("已批量通过")])
        let talk = s.scene.talk
        #expect(talk?.finished == true && talk?.doneEnd == whole.utf16.count, "没有深色的字了")
        #expect(talk?.ticks.count == 1)
        #expect(!s.scene.working && s.buttons.suffix(2) == [.endVoice, .more])
        s.at(5.85, state(.idle))
        #expect(s.line == whole)
        // 勾 0.3 秒画完，再停 1.4 秒。
        let gone = 5.8 + b.tickDraw + b.talkDoneLinger
        s.wait(until: gone - 0.01)
        #expect(s.line == whole)
        let key = s.scene.talk?.key
        s.wait(until: gone + 0.001)
        #expect(s.scene.talk?.placeholder == Copy.talkListening && s.scene.talk?.key != key)
        #expect(s.kind == .conversation)
        #expect(s.announcements.count == 1)
    }

    @Test("短口令：说完就做完，一个勾，停一会儿淡掉")
    func shortCommand() {
        var s = talking()
        s.at(2, text("点下一页"), state(.listening))
        s.at(2.4, text("点下一页", final: true), intent("点下一页", final: true), state(.acting))
        s.at(2.8, state(.idle), .done(DoneMessage(summary: "好了", quiet: true)))
        #expect(s.kind == .conversation && s.scene.talk?.ticks.count == 1)
        #expect(s.scene.accessibilityLabel == "你说：点下一页。已全部完成")
        s.wait(until: 2.8 + 0.3 + 1.41)
        #expect(s.scene.talk?.placeholder == Copy.talkListening)
    }

    @Test("不带编号的：做完了一样在末尾打勾")
    func oldFormatGetsATick() {
        var s = talking()
        s.at(2, text("打开备忘录", final: true, nil), intent("打开备忘录", final: true, nil), state(.acting))
        s.at(3, done("已打开备忘录"))
        #expect(s.kind == .conversation)
        #expect(s.scene.talk?.ticks.map(\.range) == [5..<5])
        #expect(s.timers[.talkFade(s.model.voice.line.serial)] == 3 + b.tickDraw + b.talkDoneLinger)
    }

    @Test("停着的时候又开口：直接换成新的一句，过后到点的不把它清掉")
    func speakingDuringTheLinger() {
        var s = allSaid()
        s.at(5.8, done(), state(.idle))
        s.at(6.3, text("再往下滚", "b"))
        #expect(s.scene.talk?.text == "再往下滚" && s.scene.talk?.ticks.isEmpty == true)
        s.wait(until: 9)
        #expect(s.line == "再往下滚")
    }

    @Test("已经变成状态条才做完：回到对话条，光珠上打个勾，一会儿收走")
    func doneFromTheStatusBar() {
        var s = allSaid()
        s.wait(until: 8)
        #expect(s.kind == .acting)
        s.at(8, done(), state(.idle))
        #expect(s.kind == .conversation && s.scene.ticked && s.scene.talk?.placeholder == Copy.talkListening)
        s.wait(until: 8 + b.tickHold)
        #expect(s.kind == .conversation && !s.scene.ticked)
    }

    @Test("你在说下一句时上一件事做完了：正在说的那一行不动，最右边变回“⋯”")
    func finishedWhileSayingTheNext() {
        var s = allSaid()
        s.at(6, text("然后往下", "b"))
        s.at(6.2, done())
        #expect(s.kind == .conversation && s.scene.talk?.text == "然后往下")
        #expect(s.scene.talk?.ticks.isEmpty == true && s.scene.talk?.finished == false)
        #expect(s.buttons.suffix(2) == [.endVoice, .more])
        s.at(6.4, text("然后往下滚一点", "b"))
        s.wait(until: 9)
        #expect(s.line == "然后往下滚一点")
    }

    @Test("你说到一半它才报做完：结果写在字幕上，正在说的那一行照样往后长，盖不掉它")
    func resultStaysVisibleMidSentence() {
        var s = allSaid()
        s.at(6, text("然后往下", "b"))
        s.at(6.2, done())
        s.at(6.5, text("然后往下滚", "b"))
        #expect(s.kind == .conversation && s.line == "然后往下滚")
        #expect(s.model.caption?.text == "已批量通过")
    }

    @Test("胶囊有键盘焦点时在对话条上做完：焦点留在原处")
    func keyboardStays() {
        var s = allSaid()
        s.send(.focusCapsule(at: 5.2))
        s.at(5.8, done(), state(.idle))
        #expect(s.model.wantsKeyboard)
    }

    @Test("外壳算“勾画完”用的时间，和画法里的是同一个")
    func sameTimings() {
        #expect(b.tickDraw == GlassStyle().tickDraw)
    }
}

@Suite("边说边做：最右边的钮")
struct TalkRightmostButtonTests {
    @Test("有事在做是停止，没有事是“⋯”；esc 是停止或者结束对话")
    func stopOrMore() {
        var s = talking()
        s.at(2, text("把状态筛选切到待审批，"))
        #expect(s.buttons == [.muteVoice, .endVoice, .more] && s.scene.cancelAction == .endVoice)
        s.at(3, intent("把状态筛选切到待审批，"), state(.acting))
        #expect(s.buttons == [.muteVoice, .stop] && s.scene.cancelAction == .stop)
        #expect(s.scene.actions.last?.accessibilityLabel == "停止")
        s.click(.stop, at: 3.5)
        #expect(s.sent == [.stop], "发的就是现有的停止消息，对话不关")
        #expect(s.model.voice.isOpen)
    }

    @Test("变成状态条以后，esc 也还是停止")
    func escStaysStop() {
        var s = allSaid()
        #expect(s.scene.cancelAction == .stop)
        s.wait(until: 7.5)
        #expect(s.kind == .acting && s.scene.cancelAction == .stop)
    }

    @Test("刚从停止变回“⋯”的 0.5 秒里点它不算，结束对话也不算：想停的那一下不会弹菜单、不会把对话关了")
    func guardAfterTheSwap() {
        var s = allSaid()
        s.at(5.8, done())
        s.effects = []
        s.click(.endVoice, at: 6.29)
        s.click(.more, at: 6.29)
        #expect(s.model.voice.isOpen && s.sent.isEmpty && !s.menuShown)
        s.click(.more, at: 6.31)
        #expect(s.menuShown)
        s.effects = []
        s.click(.endVoice, at: 6.31)
        #expect(!s.model.voice.isOpen && s.sent == [.voice(.stop)])
    }

    @Test("一直没有事在做：结束钮、“⋯”随时能点")
    func noGuardOtherwise() {
        var s = talking()
        s.at(2, text("你好", final: true))
        s.click(.more, at: 2.005)
        #expect(s.menuShown)
        s.click(.endVoice, at: 2.01)
        #expect(!s.model.voice.isOpen)
    }

    @Test("麦克风钮不受这 0.5 秒影响")
    func guardIsOnlyForTheEndButton() {
        var s = allSaid()
        s.at(5.8, done())
        s.click(.muteVoice, at: 5.9)
        #expect(s.model.voice.effectiveMuted)
    }
}

@Suite("边说边做：读屏")
struct TalkAccessibilityTests {
    @Test("标签说清楚说了什么、做到哪")
    func labels() {
        #expect(midway().scene.accessibilityLabel == "你说：把状态筛选切到待审批，勾选赵")
        var s = oneDone()
        #expect(s.scene.accessibilityLabel == "你说：把状态筛选切到待审批，勾选赵。已完成一段")
        s.at(4, text("把状态筛选切到待审批，勾选赵桂英和郭明，", final: true), intent("把状态筛选切到待审批，勾选赵桂英和郭明，", final: true), state(.acting))
        s.at(4.6, state(.idle), .done(DoneMessage(summary: "好了", quiet: true)))
        s.at(4.8, text("把状态筛选切到待审批，勾选赵桂英和郭明，点批量"))
        #expect(s.scene.accessibilityLabel == "你说：把状态筛选切到待审批，勾选赵桂英和郭明，点批量。已完成两段")
        s.at(5, text(whole, final: true), intent(whole, final: true), state(.acting))
        #expect(s.scene.accessibilityLabel == "你说：把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过。已完成两段")
        s.at(5.5, state(.idle), done())
        #expect(s.scene.accessibilityLabel == "你说：把状态筛选切到待审批，勾选赵桂英和郭明，点批量通过。已全部完成")
        #expect(drawn(s.model.voice.line) == "【把状态筛选切到待审批✓勾选赵桂英和郭明✓点批量通过✓】")
    }

    @Test("数字：两段、三段……十以上用数字")
    func numbers() {
        #expect(Copy.youSaid("a", doneClauses: 0, allDone: false) == "你说：a")
        #expect(Copy.youSaid("a，", doneClauses: 3, allDone: false) == "你说：a。已完成三段")
        #expect(Copy.youSaid("a", doneClauses: 10, allDone: false) == "你说：a。已完成十段")
        #expect(Copy.youSaid("a", doneClauses: 12, allDone: false) == "你说：a。已完成12段")
    }
}

@Suite("边说边做：对话开始和结束")
struct TalkSessionTests {
    @Test("对话中途结束：事情接着做，那一行和各种计时都清掉")
    func endingResets() {
        var s = midway()
        s.at(4, voice(.ended))
        #expect(s.kind == .acting && s.model.voice.line.isEmpty && !s.model.voice.talking)
        #expect(s.timers[.talkHold] == nil)
    }

    @Test("新的一次对话编号从头数：同一个编号是新的一句")
    func freshConversation() {
        var s = allSaid()
        s.at(5.8, done(), state(.idle))
        s.click(.endVoice, at: 7)
        s.at(8, voice(.connecting), voice(.live))
        s.at(9, text("往下滚"))
        #expect(s.line == "往下滚")
    }
}

@Suite("边说边做：交来的不是原话")
struct TalkRewrittenTests {
    @Test("语音模型自己交来的事：2 秒从你说完算起，不因为它动手了就再等")
    func rewrittenRequestKeepsTheClock() {
        var s = talking()
        s.at(2, text("就按刚才说的弄一下", final: true, "a"))
        s.at(3.5, .voiceIntent(text: "把状态筛选切换到“待审批”。", mode: .act, turnId: nil, final: true), state(.planning))
        s.at(3.9, state(.acting))
        #expect(s.kind == .conversation)
        s.wait(until: 4.1)
        #expect(s.kind == .acting)
    }

    @Test("“停，改成郭明。”：停下之后接着做的那件事，照样在这一行上打勾")
    func stopThenSomethingElse() {
        var s = midway()
        s.at(4, text("停，改成郭明。", final: true, "b"), state(.stopped))
        #expect(s.kind == .stopped)
        s.at(4.3, intent("改成郭明。", final: true, "said_2"), state(.planning))
        #expect(s.kind == .conversation && s.line == "改成郭明。")
        s.at(4.8, state(.acting))
        s.at(5.2, done("改好了"), state(.idle))
        #expect(s.kind == .conversation)
        #expect(drawn(s.model.voice.line) == "【改成郭明✓】")
        s.wait(until: 5.2 + b.tickDraw + b.talkDoneLinger + 0.01)
        #expect(s.line.isEmpty)
    }
}

/// 主机真的会按什么顺序发：起一份真的主机（真的语音前台和会话，假的听写、模型和屏幕），记下发给外壳的消息。
/// 每行是“毫秒 种类 编号 内容”，种类后面带 ! 的是定稿；没有内容的几种和这里无关，去掉了。
private struct Recording {
    var messages: [(at: Double, message: InboundMessage)] = []

    init(_ script: String) {
        for line in script.split(separator: "\n") {
            let part = line.split(separator: " ", maxSplits: 3).map(String.init)
            let final = part[1].hasSuffix("!")
            let message: InboundMessage = switch part[1] {
            case "text", "text!": text(part[3], final: final, part[2])
            case "intent", "intent!": intent(part[3], final: final, part[2])
            case "state": state(SessionState(rawValue: part[2])!)
            default: done("好了")
            }
            messages.append((2 + Double(part[0])! / 1000, message))
        }
    }

    /// 放一遍。返回每一刻那一行的样子（只记变了的），和从第一条到最后一条之间出现过的形态。
    func play() -> (lines: [String], kinds: Set<BarScene.Kind>, shell: Shell) {
        var s = talking(), lines: [String] = [], kinds: Set<BarScene.Kind> = []
        for m in messages {
            s.wait(until: m.at)
            kinds.insert(s.kind)
            s.send(.inbound(m.message, at: m.at))
            kinds.insert(s.kind)
            let now = drawn(s.model.voice.line)
            if now != lines.last ?? "" { lines.append(now) }
        }
        return (lines, kinds, s)
    }
}

@Suite("边说边做：真的主机会按什么顺序发")
struct TalkRecordedOrderTests {
    @Test("一口气说两件事：说话的时候一直是对话条，做完了在末尾打一个勾")
    func twoThings() {
        let r = Recording("""
        296 text 1 把标题
        893 text 1 把标题改成周末计划
        1488 text 1 把标题改成周末计划，然后
        2087 text 1 把标题改成周末计划，然后点一下保存
        2687 text 1 把标题改成周末计划，然后点一下保存，
        2688 intent 1 把标题改成周末计划，然后点一下保存，
        2691 state planning
        2841 state acting
        3290 text! 1 把标题改成周末计划，然后点一下保存。
        3291 intent! 1 把标题改成周末计划，然后点一下保存。
        3427 state idle
        3427 done
        """).play()
        #expect(r.kinds == [.conversation])
        #expect(r.lines == [
            "（把标题）", "（把标题改成周末计划）",
            "把标题改成周末计划，（然后）",
            "把标题改成周末计划，（然后点一下保存）",
            "把标题改成周末计划，然后点一下保存，",
            "把标题改成周末计划，然后点一下保存。",
            "【把标题改成周末计划，然后点一下保存✓】",
        ])
    }

    @Test("做到一半喊停，再说别的：停的那一刻收起来，下一句从头开始")
    func stopAndSomethingElse() {
        let r = Recording("""
        297 text 1 把置顶
        791 text 1 把置顶弄成勾着的
        1291 intent 1 把置顶弄成勾着的
        1292 state planning
        2492 text! 1 把置顶弄成勾着的。
        2494 intent! 1 把置顶弄成勾着的。
        2821 state acting
        3088 text 2 停
        3388 text 2 停，
        3390 state stopped
        3991 text! 2 停。
        5388 text 3 点一下
        5889 text 3 点一下保存
        6388 text 3 点一下保存，
        6389 intent 3 点一下保存，
        6389 state planning
        6989 text! 3 点一下保存。
        6990 intent! 3 点一下保存。
        6991 state acting
        6996 state idle
        6996 done
        """).play()
        #expect(r.kinds == [.conversation, .stopped])
        #expect(r.lines == [
            "（把置顶）", "（把置顶弄成勾着的）", "把置顶弄成勾着的", "把置顶弄成勾着的。",
            "（停）", "停，", "", "停。",
            "（点一下）", "（点一下保存）", "点一下保存，", "点一下保存。", "【点一下保存✓】",
        ])
    }

    @Test("说完 2 秒还没做完：变成状态条，做完了回到对话条；下一句照样看得到")
    func slowThenAnother() {
        let r = Recording("""
        297 text 1 把标题改成周末
        892 text 1 把标题改成周末计划，
        893 intent 1 把标题改成周末计划，
        896 state planning
        1493 text! 1 把标题改成周末计划。
        1495 intent! 1 把标题改成周末计划。
        2225 state acting
        4831 state idle
        4832 done
        5188 text 2 再把置
        5687 text 2 再把置顶勾上
        6188 text 2 再把置顶勾上，
        6189 intent 2 再把置顶勾上，
        6189 state planning
        6196 state acting
        6790 text! 2 再把置顶勾上。
        6791 intent! 2 再把置顶勾上。
        6795 state idle
        6796 done
        """).play()
        #expect(r.kinds == [.conversation, .acting])
        #expect(r.lines == [
            "（把标题改成周末）", "把标题改成周末计划，", "把标题改成周末计划。", "",
            "（再把置）", "（再把置顶勾上）", "再把置顶勾上，", "再把置顶勾上。", "【再把置顶勾上✓】",
        ])
    }

    @Test("一句接一句：前一句的勾画完淡掉，后一句从头开始，一直是对话条")
    func oneAfterAnother() {
        let r = Recording("""
        297 text 1 点一下置
        790 text 1 点一下置顶
        1290 text 1 点一下置顶，
        1292 intent 1 点一下置顶，
        1295 state planning
        1305 state acting
        1893 text! 1 点一下置顶。
        1895 intent! 1 点一下置顶。
        1900 state idle
        1900 done
        3588 text 2 再点一下
        4187 text 2 再点一下保存
        4687 text 2 再点一下保存，
        4688 intent 2 再点一下保存，
        4688 state planning
        5289 text! 2 再点一下保存。
        5290 intent! 2 再点一下保存。
        5291 state acting
        5295 state idle
        5295 done
        """).play()
        #expect(r.kinds == [.conversation])
        #expect(r.lines == [
            "（点一下置）", "（点一下置顶）", "点一下置顶，", "点一下置顶。", "【点一下置顶✓】",
            "（再点一下）", "（再点一下保存）", "再点一下保存，", "再点一下保存。", "【再点一下保存✓】",
        ])
        #expect(r.shell.model.voice.line.ticks.map(\.startsAt) == [2 + 5.295])
    }
}
