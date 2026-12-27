import CoreGraphics
import Testing
@testable import ShellCore

/// 一个小驱动：按顺序喂事件，收集发出去的消息和副作用。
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

    var sent: [OutboundMessage] {
        effects.compactMap { if case .send(let m) = $0 { return m } else { return nil } }
    }

    var announcements: [String] {
        effects.compactMap { if case .announce(let s) = $0 { return s } else { return nil } }
    }

    func scheduled(_ id: TimerID) -> Double? {
        effects.reversed().compactMap { if case .schedule(id, let at) = $0 { return at } else { return nil } }.first
    }

    func scene(at t: Double) -> BarScene { BarSceneBuilder.build(model, now: t) }

    mutating func clear() { effects = [] }
}

private func acting() -> InboundMessage { .state(StateMessage(state: .acting)) }

@Suite("召唤、输入和取消")
struct ListeningFlowTests {
    @Test func summonTypeAndSubmit() {
        var h = Harness()
        h.send(.summon(at: 1))
        #expect(h.model.wantsKeyboard)
        #expect(h.scene(at: 1).kind == .listening)
        #expect(h.sent == [.summon], "一按下就告诉主机，好让它先准备")

        h.send(.inputChanged("把这封邮件转发给张三"))
        h.send(.toggleMode)
        h.send(.toggleMode)
        h.clear()
        h.send(.submit(at: 2))
        #expect(h.sent == [.intent(text: "把这封邮件转发给张三", final: true, mode: .act)])
        #expect(!h.model.wantsKeyboard, "发出后把键盘还给原来的窗口")
        #expect(h.scene(at: 2).kind == .planning, "主机回话之前先显示规划")
        #expect(h.scene(at: 2).title == "正在读取屏幕")
        #expect(h.scheduled(.optimisticTimeout) == 2 + Behavior.standard.optimisticTimeout)
    }

    @Test func emptySubmitDoesNothing() {
        var h = Harness()
        h.send(.summon(at: 1))
        h.send(.inputChanged("   "))
        h.clear()
        h.send(.submit(at: 2))
        #expect(h.sent.isEmpty)
        #expect(h.model.listening != nil)
    }

    @Test func guideModeIntent() {
        var h = Harness()
        h.send(.summon(at: 1))
        h.send(.toggleMode)
        h.send(.inputChanged("怎么导出 PDF"))
        h.send(.submit(at: 2))
        #expect(h.sent.last == .intent(text: "怎么导出 PDF", final: true, mode: .guide))
        #expect(h.model.mode == .guide)
    }

    @Test func escapeSendsCancelNotStop() {
        var h = Harness()
        h.send(.summon(at: 1))
        h.inbound(.state(StateMessage(state: .listening)), at: 1.05)
        h.clear()
        h.send(.cancel(at: 2))
        #expect(h.sent == [.cancel], "聆听时按 esc，而且没有事在做：发 cancel，不再发 stop")
        #expect(h.model.listening == nil)
        h.inbound(.state(StateMessage(state: .stopped)), at: 2.1)
        #expect(h.scene(at: 2.1).kind == .idle, "只是取消聆听，不显示“已停止”")
        #expect(h.announcements.isEmpty)
    }

    @Test func escapeBeforeConductorAnswersStillCancels() {
        var h = Harness()
        h.send(.summon(at: 1))
        h.clear()
        h.send(.cancel(at: 2))
        #expect(h.sent == [.cancel], "召唤消息已经发了，主机可能在准备")
        #expect(h.scene(at: 2).kind == .idle)
    }

    @Test func summonAgainToggles() {
        var h = Harness()
        h.send(.summon(at: 1))
        h.send(.summon(at: 2))
        #expect(h.model.listening == nil)
        #expect(h.sent == [.summon, .cancel])
    }

    @Test func summonAlwaysPrecedesIntent() {
        var h = Harness()
        h.send(.summon(at: 0))
        h.send(.inputChanged("转发给张三"))
        h.send(.submit(at: 0.05))
        #expect(h.sent == [.summon, .intent(text: "转发给张三", final: true, mode: .act)])
    }

    @Test func summonMidTaskKeepsTaskAndDoesNotStopIt() {
        var h = Harness()
        h.inbound(acting(), at: 0)
        h.inbound(.step(StepMessage(title: "正在打开转发")), at: 0.1)
        h.send(.summon(at: 1))
        #expect(h.scene(at: 1).kind == .listening)
        h.inbound(acting(), at: 1.5)
        #expect(h.scene(at: 1.5).kind == .listening, "你在打字时任务状态更新不收起输入框")
        h.clear()
        h.send(.cancel(at: 2))
        #expect(h.sent.isEmpty, "有事在做时 esc 只收起输入框，不发 cancel")
        #expect(h.scene(at: 2).kind == .acting)
        #expect(h.scene(at: 2).title == "正在打开转发")
    }
}

@Suite("任务进行中")
struct TaskFlowTests {
    @Test func planningActingAndStepTitle() {
        var h = Harness()
        h.inbound(.state(StateMessage(state: .planning)), at: 0)
        #expect(h.announcements == ["正在执行"])
        #expect(h.scene(at: 0).kind == .planning)
        #expect(h.scene(at: 0).title == "正在读取屏幕")
        h.inbound(acting(), at: 1)
        h.inbound(.step(StepMessage(title: "正在填写抄送人")), at: 1)
        let scene = h.scene(at: 2)
        #expect(scene.kind == .acting)
        #expect(scene.title == "正在填写抄送人")
        #expect(scene.actions.map(\.id) == [.stop])
    }

    @Test func yieldedOffersContinueAndEnd() {
        var h = Harness()
        h.inbound(acting(), at: 0)
        h.inbound(.state(StateMessage(state: .yielded)), at: 1)
        #expect(h.announcements.last == "已暂停：检测到你在操作")
        let scene = h.scene(at: 1)
        #expect(scene.kind == .yielded)
        #expect(scene.title == "已暂停：检测到你在操作")
        #expect(scene.actions.map(\.label) == ["继续", "停止"])
        #expect(scene.defaultAction == .resume, "胶囊有键盘焦点时回车就是继续")
        h.clear()
        h.send(.action(.resume, origin: .physical, at: 2))
        #expect(h.sent == [.resume])
        #expect(h.scene(at: 2).kind == .planning, "继续后先重新看一遍屏幕")
        h.inbound(.state(StateMessage(state: .yielded)), at: 3)
        h.clear()
        h.send(.action(.end, origin: .physical, at: 4))
        #expect(h.sent == [.stop])
        #expect(h.scene(at: 4).kind == .stopped)
    }

    @Test func pausedForAnotherReasonSaysTheRealReason() {
        // 停下不是因为你接手：写成“检测到你在操作”，你只会一遍遍点“继续”。
        var h = Harness()
        h.inbound(acting(), at: 0)
        let why = "无法读取屏幕。请退出隐藏的应用后继续"
        h.inbound(.state(StateMessage(state: .yielded, pauseMessage: why)), at: 1)
        #expect(h.announcements.last == why, "读屏也报真实原因")
        var scene = h.scene(at: 1)
        #expect(scene.kind == .yielded)
        #expect(scene.title == "无法读取屏幕")
        #expect(scene.subtitle == "请退出隐藏的应用后继续。")
        #expect(scene.actions.map(\.label) == ["继续", "停止"])
        #expect(scene.defaultAction == .resume)
        // 同一个原因重发不重复播报；原因变了再报一次。
        let before = h.announcements.count
        h.inbound(.state(StateMessage(state: .yielded, pauseMessage: why)), at: 1.5)
        #expect(h.announcements.count == before)
        h.inbound(.state(StateMessage(state: .yielded)), at: 2)
        #expect(h.announcements.last == "已暂停：检测到你在操作")
        scene = h.scene(at: 2)
        #expect(scene.title == "已暂停：检测到你在操作")
        #expect(scene.subtitle == nil)
        // 它自己接着做了：原因清掉。
        h.inbound(.state(StateMessage(state: .yielded, pauseMessage: why)), at: 3)
        h.inbound(.state(StateMessage(state: .planning)), at: 4)
        #expect(h.model.pauseMessage == nil)
        #expect(h.scene(at: 4).kind == .planning)
    }

    @Test func pauseMessageSplitsIntoWhatHappenedAndWhatNext() {
        #expect(Copy.pauseParts("DeepSeek 额度已用尽。请充值后继续") == ("DeepSeek 额度已用尽", "请充值后继续。"))
        #expect(Copy.pauseParts("无法读取屏幕。请退出隐藏的应用后继续。") == ("无法读取屏幕", "请退出隐藏的应用后继续。"), "带不带句号，写出来一样")
        #expect(Copy.pauseParts("只有一句话") == ("只有一句话", nil))
        // 没有第二句就只有标题和钮，不拿一句没用的凑两行。
        var h = Harness()
        h.inbound(.state(StateMessage(state: .yielded, pauseMessage: "只有一句话")), at: 0)
        #expect(h.scene(at: 0).title == "只有一句话" && h.scene(at: 0).subtitle == nil)
        #expect(h.scene(at: 0).accessibilityLabel == "只有一句话")
    }

    private func missing(_ permission: String, voice: Bool = false) -> Harness {
        var h = Harness()
        if voice {
            h.inbound(.voice(VoiceMessage(available: true, state: .live)), at: 0)
        }
        h.inbound(acting(), at: 0.5)
        h.inbound(.state(StateMessage(state: .yielded, pauseMessage: "需要“\(permission)”权限。点按“+”选择 Hammock，再选“绕过系统保护”",
                                      pauseForPermission: true)), at: 1)
        return h
    }

    @Test(arguments: ["辅助功能", "屏幕录制"])
    func missingPermissionSaysWhichOneAndOffersSystemSettings(_ permission: String) {
        // 不写“点击‘继续’重试”：缺的是权限，点多少次都没有用。
        let h = missing(permission)
        #expect(h.announcements.last == "需要“\(permission)”权限。点按“+”选择 Hammock，再选“绕过系统保护”")
        let scene = h.scene(at: 1)
        #expect(scene.title == "需要“\(permission)”权限")
        #expect(scene.subtitle == "点按“+”选择 Hammock，再选“绕过系统保护”。")
        #expect(scene.actions.map(\.label) == ["打开系统设置", "取消"])
        #expect(scene.actions.map(\.id) == [.openPermissionSettings, .end])
        #expect(scene.defaultAction == .openPermissionSettings, "回车是主按钮")
        #expect(scene.cancelAction == .end, "esc 是取消")
        // 和“麦克风未授权”是同一种卡片，只有字不一样。
        let mic = BarSceneBuilder.voiceFailed(VoiceFailure(code: .micDenied))
        #expect(scene.kind == mic.kind && scene.tone == mic.tone)
        #expect(scene.actions.map(\.role) == mic.actions.map(\.role))
        #expect(scene.actions.map(\.shortcut) == mic.actions.map(\.shortcut))
    }

    @Test func openingSystemSettingsIsOnlyEverYourOwnClick() {
        var h = missing("辅助功能")
        #expect(!h.sent.contains(.openSettings), "它不会自己打开")
        h.clear()
        h.send(.action(.openPermissionSettings, origin: .synthetic(pid: 1), at: 2))
        #expect(h.sent.isEmpty, "别的进程不能替你点")
        h.send(.action(.openPermissionSettings, origin: .physical, at: 2))
        #expect(h.sent == [.openSettings])
        #expect(!h.model.wantsKeyboard)
        #expect(h.scene(at: 2).subtitle == "点按“+”选择 Hammock，再选“绕过系统保护”。", "卡片留着：它在等你给，没找着还能再点一次")
        // 给了：主机自己接着做，卡片收起。
        h.inbound(.state(StateMessage(state: .planning)), at: 5)
        #expect(!h.model.pauseForPermission)
        #expect(h.scene(at: 5).kind == .planning)
        h.clear()
        h.send(.action(.openPermissionSettings, origin: .physical, at: 6))
        #expect(h.sent.isEmpty, "卡片已经不在了")
    }

    @Test func decliningThePermissionStopsTheTask() {
        var h = missing("屏幕录制")
        h.clear()
        h.send(.action(.end, origin: .physical, at: 2))
        #expect(h.sent == [.stop])
        #expect(h.scene(at: 2).kind == .stopped)
    }

    @Test func otherPausesDoNotOfferSystemSettings() {
        // 权限给了却还没生效：打开系统设置没有用，又回到“继续”“结束”。
        var h = missing("屏幕录制")
        h.inbound(.state(StateMessage(state: .yielded, pauseMessage: "“屏幕录制”权限给了，还没生效。重新打开 Hammock 再说一遍")), at: 2)
        #expect(h.scene(at: 2).kind == .yielded)
        #expect(h.scene(at: 2).actions.map(\.id) == [.resume, .end])
        h.clear()
        h.send(.action(.openPermissionSettings, origin: .physical, at: 3))
        #expect(h.sent.isEmpty)
    }

    @Test func theMicrophoneButtonStaysOnThePermissionCard() {
        // 对话开着：麦克风还开着，卡片上就一定看得到麦克风钮。
        let h = missing("辅助功能", voice: true)
        let scene = h.scene(at: 1)
        #expect(scene.title == "需要“辅助功能”权限")
        #expect(scene.actions.map(\.id).contains(.muteVoice))
        #expect(scene.defaultAction == .openPermissionSettings)
        #expect(scene.cancelAction == .end)
    }

    @Test func syntheticInputCannotResume() {
        var h = Harness()
        h.inbound(.state(StateMessage(state: .yielded)), at: 0)
        h.clear()
        h.send(.action(.resume, origin: .synthetic(pid: 4321), at: 1))
        #expect(h.sent.isEmpty)
        h.send(.action(.stop, origin: .synthetic(pid: 4321), at: 1))
        #expect(h.sent == [.stop], "停止往安全的方向，谁按都算")
    }

    @Test func stoppedShowsForAWhileThenIdle() {
        var h = Harness()
        h.inbound(acting(), at: 0)
        h.inbound(.step(StepMessage(title: "正在找联系人")), at: 0)
        h.inbound(.state(StateMessage(state: .stopped)), at: 1)
        #expect(h.announcements.contains("已停止"))
        #expect(h.scene(at: 1).kind == .stopped)
        let at = h.scheduled(.stoppedDismiss)
        #expect(at == 1 + Behavior.standard.stoppedDisplay)
        h.inbound(.state(StateMessage(state: .idle)), at: 1.2)
        #expect(h.scene(at: 1.2).kind == .stopped, "停留期间来的 idle 不打断")
        h.send(.timer(.stoppedDismiss, at: at!))
        #expect(h.scene(at: at!).kind == .idle)
        #expect(h.model.stepTitle == nil)
    }

    @Test func stopButtonIsImmediateAndNotRepeated() {
        var h = Harness()
        h.inbound(acting(), at: 0)
        h.clear()
        h.send(.action(.stop, origin: .physical, at: 1))
        #expect(h.sent == [.stop])
        #expect(h.scene(at: 1).kind == .stopped)
        h.inbound(.state(StateMessage(state: .stopped)), at: 1.1)
        #expect(h.announcements == ["已停止"], "主机的 stopped 不再重复播报")
    }
}

@Suite("气泡")
struct CaptionTests {
    @Test func typesOutThenLingersFourSeconds() {
        var h = Harness()
        let interval = Behavior.standard.captionCharInterval
        h.inbound(.caption(CaptionMessage(text: "我先打开邮件")), at: 10)
        let c = h.model.caption!
        #expect(c.text == "我先打开邮件")
        #expect(c.visibleCount(at: 10, interval: interval) == 1)
        #expect(c.visibleCount(at: 10 + interval * 3.5, interval: interval) == 4)
        #expect(c.visibleCount(at: 20, interval: interval) == 6)
        let at = h.scheduled(.captionDismiss(c.id))!
        #expect(abs(at - (10 + 6 * interval + 4)) < 1e-9, "最后一个字出现 4 秒后消失")
        h.send(.timer(.captionDismiss(c.id), at: at))
        #expect(h.model.caption == nil)
    }

    /// 只写不念的长话，留够读完的时间；它念过的听得到，还是 4 秒。
    @Test func unspokenWordsStayLongEnoughToRead() {
        let interval = Behavior.standard.captionCharInterval
        func linger(_ text: String, spoken: Bool) -> Double {
            var h = Harness()
            h.inbound(.caption(CaptionMessage(text: text, spoken: spoken)), at: 0)
            #expect(h.model.caption?.spoken == spoken)
            return h.scheduled(.captionDismiss(h.model.caption!.id))! - Double(text.count) * interval
        }
        let long = String(repeating: "采购部有徐勇、", count: 10)
        #expect(abs(linger(long, spoken: true) - 4) < 1e-9)
        #expect(abs(linger(long, spoken: false) - (1.2 + 0.125 * 70)) < 1e-9)
        #expect(abs(linger("好了", spoken: false) - 4) < 1e-9)
        // 两百个字也留够，读得完。
        #expect(abs(linger(String(repeating: "长", count: 200), spoken: false) - (1.2 + 0.125 * 200)) < 1e-9)
        #expect(abs(linger(String(repeating: "长", count: 400), spoken: false) - 30) < 1e-9, "再长也不能一直挂着")
    }

    @Test func streamingKeepsTypingAndNewWordsReplaceTheOld() {
        var h = Harness()
        h.inbound(.caption(CaptionMessage(text: "我先", final: false)), at: 0)
        let first = h.model.caption!.id
        h.inbound(.caption(CaptionMessage(text: "我先打开邮件", final: true)), at: 0.05)
        #expect(h.model.caption?.id == first, "同一句往后长，接着逐字出")
        #expect(h.model.caption?.startedAt == 0)
        #expect(h.effects.contains(.cancel(.captionDismiss(first))))
        h.inbound(.caption(CaptionMessage(text: "找到了，正在填写")), at: 1)
        #expect(h.model.caption?.id != first, "来了新的话，旧的立刻让位")
        #expect(h.model.caption?.startedAt == 1)
        // 旧气泡的计时器到点时不影响新气泡。
        h.send(.timer(.captionDismiss(first), at: 5))
        #expect(h.model.caption?.text == "找到了，正在填写")
        h.inbound(.caption(CaptionMessage(text: " ")), at: 2)
        #expect(h.model.caption == nil, "空话清掉气泡")
    }
}

@Suite("做完了：读屏播报")
struct DoneAnnouncementTests {
    @Test func saysWhatHappened() {
        var h = Harness()
        h.inbound(acting(), at: 10)
        h.inbound(.done(DoneMessage(summary: "已转发给张三，抄送李四")), at: 19)
        #expect(h.announcements.last == "已完成：已转发给张三，抄送李四")
        h.inbound(.done(DoneMessage(summary: "", quiet: true)), at: 21)
        #expect(h.announcements.last == "已完成")
    }
}

@Suite("做不到")
struct FailTests {
    @Test func cardSaysWhyAndStays() {
        var h = Harness()
        h.inbound(acting(), at: 0)
        h.inbound(.fail(FailMessage(message: "邮件没有打开，我先停在这里。")), at: 1)
        let scene = h.scene(at: 1)
        #expect(scene.kind == .failed)
        #expect(scene.title == "邮件没有打开，我先停在这里。")
        #expect(scene.actions.map(\.label) == ["关闭"])
        #expect(scene.defaultAction == .dismiss)
        #expect(scene.cancelAction == .dismiss)
        #expect(h.announcements.last == "无法完成：邮件没有打开，我先停在这里。")
        h.inbound(.state(StateMessage(state: .idle)), at: 1.1)
        #expect(h.scene(at: 1.1).kind == .failed, "卡片留着，等你看完")
    }

    @Test func dismissGoesBackToIdle() {
        var h = Harness()
        h.inbound(.fail(FailMessage(message: "找不到这个窗口。")), at: 1)
        h.send(.summon(at: 1.5))
        #expect(h.model.wantsKeyboard, "召唤键把键盘交给卡片")
        #expect(h.model.listening == nil)
        h.clear()
        h.send(.action(.dismiss, origin: .physical, at: 2))
        #expect(h.sent == [.dismiss])
        #expect(h.scene(at: 2).kind == .idle)
        #expect(!h.model.wantsKeyboard)
    }

    @Test func aNewTaskClearsTheCard() {
        var h = Harness()
        h.inbound(.fail(FailMessage(message: "没找到。")), at: 1)
        h.inbound(.state(StateMessage(state: .planning)), at: 2)
        #expect(h.model.fail == nil)
        #expect(h.scene(at: 2).kind == .planning)
    }
}

@Suite("确认卡")
struct ConfirmFlowTests {
    private func pending(_ h: inout Harness, at t: Double = 10) {
        h.inbound(acting(), at: t - 1)
        h.inbound(.step(StepMessage(title: "正在发送")), at: t - 1)
        h.inbound(.confirm(ConfirmMessage(id: "c_1", title: "要发送这封邮件吗？", reason: "发送后无法撤回。",
                                          facts: [ConfirmFact(label: "收件人", value: "张三"), ConfirmFact(label: "抄送", value: "李四"), ConfirmFact(label: "主题", value: "转发：Q4 评审材料")],
                                          primary: "发送", secondary: "取消", timeoutMs: 30000)), at: t)
    }

    @Test func cardContent() {
        var h = Harness()
        pending(&h)
        let scene = h.scene(at: 10.6)
        #expect(scene.kind == .confirming)
        #expect(scene.title == "要发送这封邮件吗？")
        #expect(scene.subtitle == "发送后无法撤回。")
        #expect(scene.hint == "超时不会发送")
        #expect(scene.facts.count == 3)
        #expect(scene.actions.map(\.label) == ["发送", "取消"])
        #expect(!h.model.wantsKeyboard, "确认卡出现时不抢键盘")
        #expect(h.announcements.last == "需要确认：要发送这封邮件吗？")
        #expect(h.scheduled(.confirmExpire("c_1")) == 40)
        #expect(abs((h.scene(at: 16).countdown ?? 0) - 0.8) < 1e-9, "倒计时细条走了六秒")
    }

    @Test func defaults() {
        let m = ConfirmModel(message: ConfirmMessage(id: "c", title: "要删除这个文件吗"), shownAt: 0)
        #expect((m.approveLabel, m.denyLabel) == ("删除", "取消"))
        #expect(m.reason == "此操作需要确认。")
        #expect(m.countdown.timeout == 30 && m.facts.isEmpty)
        let custom = ConfirmModel(message: ConfirmMessage(id: "c", title: "要提交吗", facts: [ConfirmFact(label: "金额", value: "¥120")], primary: "提交"), shownAt: 0)
        #expect(custom.facts == [ConfirmFact(label: "金额", value: "¥120")])
        #expect((custom.approveLabel, custom.denyLabel) == ("提交", "取消"))
    }

    @Test func summonKeyHandsTheKeyboardToTheCardAndAnsweringGivesItBack() {
        var h = Harness()
        pending(&h)
        h.clear()
        h.send(.summon(at: 11))
        #expect(h.model.wantsKeyboard, "召唤键把键盘交给胶囊")
        #expect(h.model.listening == nil, "不打开输入框")
        #expect(h.scene(at: 11).defaultAction == .approve)
        #expect(h.scene(at: 11).cancelAction == .deny)
        h.send(.action(.approve, origin: .physical, at: 12))
        #expect(h.sent == [.confirmResult(id: "c_1", decision: .approve)])
        #expect(!h.model.wantsKeyboard, "回答之后把键盘还回去")
    }

    @Test func clickingTheCapsuleAlsoHandsOverTheKeyboard() {
        var h = Harness()
        pending(&h)
        h.send(.focusCapsule(at: 11))
        #expect(h.model.wantsKeyboard)
        h.send(.releaseFocus)
        #expect(!h.model.wantsKeyboard)
        h.send(.focusCapsule(at: 12))
        h.inbound(.confirmClear(id: "c_1"), at: 13)
        #expect(!h.model.wantsKeyboard, "确认卡收起时也还回去")
        var idle = Harness()
        idle.send(.focusCapsule(at: 0))
        #expect(!idle.model.wantsKeyboard, "待命时没有可以用键盘操作的东西")
    }

    @Test func inputDuringFirstHalfSecondIsIgnored() {
        var h = Harness()
        pending(&h)
        h.clear()
        h.send(.action(.approve, origin: .physical, at: 10.3))
        h.send(.action(.deny, origin: .physical, at: 10.49))
        #expect(h.sent.isEmpty)
        h.send(.action(.approve, origin: .physical, at: 10.5))
        #expect(h.sent == [.confirmResult(id: "c_1", decision: .approve)])
    }

    @Test func syntheticInputNeverConfirms() {
        var h = Harness()
        pending(&h)
        h.clear()
        h.send(.action(.approve, origin: .synthetic(pid: 999), at: 15))
        h.send(.action(.approve, origin: .unknown, at: 15))
        #expect(h.sent.isEmpty)
        h.send(.action(.approve, origin: .accessibility, at: 15))
        #expect(h.sent == [.confirmResult(id: "c_1", decision: .approve)], "旁白的“按下”算人")
    }

    @Test func answeredOnceThenClearedByConductor() {
        var h = Harness()
        pending(&h)
        h.send(.action(.deny, origin: .physical, at: 12))
        h.clear()
        h.send(.action(.approve, origin: .physical, at: 12.2))
        #expect(h.sent.isEmpty, "回答过了，不能再按")
        #expect(h.scene(at: 12.2).subtitle == "已取消")
        #expect(h.scene(at: 12.2).defaultAction == nil)
        h.inbound(.confirmClear(id: "c_1"), at: 12.3)
        #expect(h.model.confirm == nil)
        #expect(h.scene(at: 12.3).kind == .acting)
    }

    @Test func countdownRunningOutMeansNo() {
        var h = Harness()
        pending(&h)
        h.send(.timer(.confirmExpire("c_1"), at: 40))
        #expect(h.scheduled(.confirmLinger("c_1")) == 40 + Behavior.standard.confirmLinger)
        #expect(h.scene(at: 40).subtitle == "超时，已取消")
        h.clear()
        h.send(.action(.approve, origin: .physical, at: 40.2))
        #expect(h.sent.isEmpty, "走完之后不能再批准")
        h.send(.timer(.confirmLinger("c_1"), at: 41))
        #expect(h.sent == [.confirmResult(id: "c_1", decision: .deny)], "主机没收起就按“不做”回答")
        #expect(h.model.confirm == nil)
    }

    @Test func conductorTimeoutClearsBeforeOurs() {
        var h = Harness()
        pending(&h)
        h.inbound(.confirmClear(id: "c_1"), at: 39.9)
        h.clear()
        h.send(.timer(.confirmExpire("c_1"), at: 40))
        h.send(.timer(.confirmLinger("c_1"), at: 41))
        #expect(h.sent.isEmpty)
    }

    @Test func fallbackLabels() {
        #expect(Copy.confirmVerb(title: "要删除吗") == "删除" && Copy.confirmDeny(verb: "删除") == "取消")
        #expect(Copy.confirmVerb(title: "要提交这个表单吗") == "提交" && Copy.confirmDeny(verb: "提交") == "取消")
        #expect(Copy.confirmVerb(title: "确定吗") == "继续" && Copy.confirmDeny(verb: "继续") == "取消")
        // 要确认的就是取消（退订、撤单）：次按钮再写“取消”，分不清点了是取消哪一个。
        #expect(Copy.confirmVerb(title: "要取消这个订单吗") == "取消" && Copy.confirmDeny(verb: "取消") == "不取消")
        #expect(Copy.confirmHint(verb: "取消") == "超时不会取消")
    }
}

@Suite("指给我看")
struct GuideFlowTests {
    @Test func guideBarHasStopAndDoItForMe() {
        var h = Harness()
        h.send(.summon(at: 0))
        h.send(.toggleMode)
        h.send(.inputChanged("导出为 PDF"))
        h.send(.submit(at: 1))
        h.inbound(acting(), at: 1.2)
        h.inbound(.step(StepMessage(title: "点“PDF…”")), at: 1.3)
        let scene = h.scene(at: 1.4)
        #expect(scene.kind == .guiding)
        #expect(scene.title == "指引：导出为 PDF")
        #expect(scene.actions.map(\.id) == [.switchToAct, .stop])
        #expect(scene.defaultAction == nil, "回车不替你按哪一个，和平常的状态条一样")
        h.send(.action(.switchToAct, origin: .physical, at: 3))
        #expect(h.sent.last == .intent(text: "导出为 PDF", final: true, mode: .act))
        #expect(h.model.mode == .act)
        #expect(h.scene(at: 3).kind == .acting)
    }

    @Test func stopEndsGuidingLikeAnyOtherTask() {
        var h = Harness()
        h.inbound(.voiceIntent(text: "主题在哪里改", mode: .guide), at: 1)
        h.inbound(acting(), at: 1.2)
        #expect(h.scene(at: 1.4).kind == .guiding)
        h.clear()
        h.send(.action(.stop, origin: .physical, at: 2))
        #expect(h.sent == [.stop])
        #expect(h.scene(at: 2.1).kind == .stopped)
    }
}

@Suite("一件事结束之后")
struct AfterTaskTests {
    @Test func guideModeDoesNotLeakIntoTheNextTask() {
        var h = Harness()
        h.send(.summon(at: 0))
        h.send(.toggleMode)
        h.send(.inputChanged("主题在哪里改"))
        h.send(.submit(at: 1))
        h.inbound(acting(), at: 1.2)
        #expect(h.scene(at: 1.2).kind == .guiding)
        h.inbound(.state(StateMessage(state: .idle)), at: 2)
        h.inbound(acting(), at: 3)
        #expect(h.scene(at: 3).kind == .acting, "下一件事回到执行")
        h.inbound(.state(StateMessage(state: .idle)), at: 4)
        h.send(.summon(at: 5))
        #expect(h.model.listening?.mode == .act)
    }
}

@Suite("快捷键冲突提示")
struct NoticeFlowTests {
    @Test func noticeOnlyWhenIdleAndAcceptApplies() {
        var h = Harness()
        let notice = HotkeyNotice(shortcut: "⌃⌥ 空格", reasons: ["已用于切换到下一个输入法"], suggestion: "⌃⇧ 空格", suggestionConfig: "ctrl+shift+space")
        h.send(.hotkeyConflict(notice, at: 0))
        var scene = h.scene(at: 0)
        #expect(scene.kind == .notice)
        #expect(scene.title == "⌃⌥ 空格 不可用" && scene.subtitle == "已用于切换到下一个输入法。")
        #expect(scene.actions.map(\.label) == ["改用 ⌃⇧ 空格", "取消"])
        #expect(scene.defaultAction == .useSuggestedHotkey && scene.cancelAction == .keepHotkey)
        h.inbound(acting(), at: 1)
        #expect(h.scene(at: 1).kind == .acting, "有事在做时不插提示")
        h.inbound(.state(StateMessage(state: .idle)), at: 2)
        scene = h.scene(at: 2)
        #expect(scene.kind == .notice)
        h.clear()
        h.send(.action(.useSuggestedHotkey, origin: .physical, at: 3))
        #expect(h.effects.contains(.applyHotkey(config: "ctrl+shift+space")))
        #expect(h.model.notice == nil)
        h.send(.hotkeyApplied(Shortcut(keyCode: Shortcut.space, modifiers: [.option, .shift])))
        #expect(h.scene(at: 3).accessibilityLabel.contains("⌥⇧ 空格"))
    }
}

/// 它说完一句话、在等你回答：主机发来 listening，输入条不是你召唤出来的，胶囊还没有键盘。
/// 例如你说了一句“你好”，它回了话。这时点胶囊要能接着说，什么都不发生的话看起来像卡死。
@Suite("它在等你回答")
struct AwaitingReplyTests {
    /// 你召唤、说了一句话，它回了一句、没有动手，主机回到 listening。
    private func afterItReplied() -> Harness {
        var h = Harness()
        h.send(.summon(at: 1))
        h.send(.inputChanged("你好"))
        h.send(.submit(at: 2))
        h.inbound(.state(StateMessage(state: .planning)), at: 2.1)
        h.inbound(.state(StateMessage(state: .listening)), at: 5)
        return h
    }

    @Test func barSaysHowToAnswerAndDoesNotTakeTheKeyboard() {
        let h = afterItReplied()
        #expect(h.model.awaitingReply)
        #expect(!h.model.wantsKeyboard, "你没有召唤，不抢你的键盘")
        let scene = h.scene(at: 5)
        #expect(scene.kind == .listening)
        #expect(scene.listening?.placeholder == Copy.placeholderReply(h.model.hotkeyDisplay))
        #expect(scene.listening?.placeholder == "点按回答，或按 ⌃⇧ 空格")
    }

    @Test func summonOpensTheInputWithTheKeyboard() {
        var h = afterItReplied()
        h.clear()
        // 点一下胶囊和按召唤键走的是同一条路（外壳的控制层在这种状态下把点击当成召唤）
        h.send(.summon(at: 6))
        #expect(!h.model.awaitingReply)
        #expect(h.model.wantsKeyboard)
        let scene = h.scene(at: 6)
        #expect(scene.listening?.placeholder == Copy.placeholderAct)
        #expect(h.effects.contains { if case .cancel(.replyTimeout) = $0 { return true } else { return false } }, "接手输入之后不再计时")
        h.send(.inputChanged("帮我算一下 12 乘 34"))
        h.send(.submit(at: 9))
        #expect(h.sent.last == .intent(text: "帮我算一下 12 乘 34", final: true, mode: .act))
    }

    @Test func foldsBackWhenNobodyAnswers() {
        var h = afterItReplied()
        let behavior = Behavior()
        #expect(h.scheduled(.replyTimeout) == 5 + behavior.replyTimeout)
        h.clear()
        h.send(.timer(.replyTimeout, at: 5 + behavior.replyTimeout))
        #expect(h.model.listening == nil)
        #expect(h.sent == [.cancel], "告诉主机不用等了")
        h.inbound(.state(StateMessage(state: .idle)), at: 5 + behavior.replyTimeout + 0.1)
        #expect(h.scene(at: 70).kind == .idle)
    }

    @Test func timeoutDoesNothingOnceYouTookOver() {
        var h = afterItReplied()
        h.send(.summon(at: 6))
        h.clear()
        // 计时器已经取消；就算晚到一步触发了，也不能把你正在打字的输入条收走
        h.send(.timer(.replyTimeout, at: 65))
        #expect(h.model.listening?.summonedLocally == true)
        #expect(h.sent.isEmpty)
    }
}

/// 点胶囊（空白处、文字区域、没填字的开始钮）走同一个判断；外壳的控制层只照着它做。
@Suite("点胶囊该做什么")
struct CapsuleClickTests {
    @Test func opensTheReplyWhileItWaitsForYou() {
        var h = Harness()
        h.inbound(.state(StateMessage(state: .listening)), at: 1)
        #expect(h.model.capsuleClick == .openReply)
    }

    @Test func putsTheCursorBackWhenYouSummonedIt() {
        var h = Harness()
        h.send(.summon(at: 1))
        #expect(h.model.capsuleClick == .focusInput)
        // 等你回答时接手输入之后也一样
        var waiting = Harness()
        waiting.inbound(.state(StateMessage(state: .listening)), at: 1)
        waiting.send(.summon(at: 2))
        #expect(waiting.model.capsuleClick == .focusInput)
    }

    @Test func otherwiseOnlyHandsOverTheKeyboard() {
        var h = Harness()
        #expect(h.model.capsuleClick == .grantKeyboard, "待命时点胶囊由控制层直接召唤，不走这里")
        h.inbound(.state(StateMessage(state: .acting)), at: 1)
        #expect(h.model.capsuleClick == .grantKeyboard, "任务进行中：把键盘交给胶囊，好按停止")
        h.send(.focusCapsule(at: 2))
        #expect(h.model.wantsKeyboard)
    }

    @Test func aCardOnScreenComesFirst() {
        // 做不到的卡片还在时，主机又让显示输入条：先处理卡片，点击不打开输入
        var h = Harness()
        h.inbound(.state(StateMessage(state: .listening)), at: 1)
        h.inbound(.fail(FailMessage(message: "网络断了")), at: 2)
        // 卡片出来时输入条可能已经被收走；还留着的话，点击也不打开输入
        #expect(h.model.capsuleClick != .openReply)
    }
}
