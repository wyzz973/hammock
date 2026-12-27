import Foundation

// 外壳的状态机。纯值类型：事件进，副作用出；时间由调用方传入，计时器也作为副作用交给调用方。
// 会话状态以主机为准；外壳本地只多做几件事：召唤后的聆听、打勾和停止的短暂停留、气泡的逐字和消失、
// 做不到的卡片、用户点按钮后在主机回话之前先行切换显示（optimistic）。
// 接管不由外壳判定：驱动在本机检测到你碰了正在操作的窗口，主机用 state=yielded 告诉外壳。

public struct ShellModel: Sendable, Equatable {
    public var session: SessionState = .idle
    /// 它停下的真实原因（state 的 pause.message）；nil 时 yielded 的意思是用户自己在操作。
    public var pauseMessage: String?
    /// 停下是因为缺系统权限：卡片给“打开系统设置”“取消”，给了权限主机自己接着做。
    public var pauseForPermission = false
    /// 停下的原因要在我们自己的设置里补，在哪一页：卡片给“打开设置”“取消”。
    public var pausePage: SettingsPage?
    /// 状态条上那句“正在……”。
    public var stepTitle: String?
    public var caption: CaptionModel?
    public var listening: ListeningModel?
    public var confirm: ConfirmModel?
    /// 做不到的卡片上写的那一句；nil 就是没有这张卡。
    public var fail: String?
    public var stoppedAt: Double?
    public var notice: HotkeyNotice?
    public var mode: IntentMode = .act
    public var lastIntentText: String?
    public var cancelledListeningAt: Double?
    public var hotkey = Shortcut.summonDefault
    /// 召唤键登记上了没有。没登记上的，不能叫用户去按它。
    public var hotkeyWorks = true
    public var hotkeyDisplay: String { hotkey.display }
    /// 有没有我们自己的设置窗口可开：由启动器起的才有，从仓库里直接跑的没有。
    public var hasSettings = true
    /// 先行切换的显示，等主机的 state 确认。
    public var optimistic: SessionState?
    /// 用户主动把键盘交给了胶囊（确认卡不会自己抢键盘）。
    public var keyboardGrant = false
    /// 对话（全双工语音）。
    public var voice = VoiceModel()
    /// 它在看哪块屏。
    public var display: UInt32?
    /// 会话报过状态了，也就是动过手了：从这以后气泡都用宽的。
    public var hasWorked = false
    /// 画在屏幕上的墨和标签。
    public var ink = InkBoard()
    /// 刚做完：光珠上打个勾，停一小会儿。
    public var tickedAt: Double?
    /// 手上的事刚做完：这个时刻之前点“⋯”、按 esc 结束对话都不算（Behavior.endGuard）。
    var endGuardUntil = -Double.infinity
    /// 用户把胶囊藏起来了。只管这一次运行；藏着的时候麦克风一定是关的。
    public var hidden = false
    /// 刚藏，“已隐藏”那一句还在写；写完才淡出。
    public var hiding = false
    var captionCounter = 0

    public init() {}

    /// 它说完话在等你回答：输入条是主机让显示的（listening），不是你召唤出来的，所以胶囊还没有键盘。
    /// 这时点一下胶囊或按召唤键就能接着说：要是什么都不做，看起来像卡死。
    public var awaitingReply: Bool {
        if let l = listening { return !l.summonedLocally }
        return false
    }

    /// 点胶囊（空白处、文字区域、没填字时的开始钮）该做什么。
    public var capsuleClick: CapsuleClick {
        if listening?.summonedLocally == true { return .focusInput }
        if awaitingReply, confirm?.isPending != true, fail == nil { return .openReply }
        return .grantKeyboard
    }

    /// 胶囊要不要拿键盘：你召唤出来正在输入，或者你主动把键盘交给了它。
    /// 确认卡出现时不抢键盘：↩ 和 esc 只在胶囊有键盘时生效，可以直接点按钮，或先按召唤键把键盘交给胶囊。
    public var wantsKeyboard: Bool {
        if let l = listening, l.summonedLocally { return true }
        return keyboardGrant
    }

    /// 显示上用的会话状态：先行切换的优先。
    /// 边听边做时，你还没说完、它手上又暂时没有步骤可做，会话报的是 listening。可这句话已经交出去了，事情并没有完，
    /// 所以照“正在做”显示：停止钮和流光不在两步之间来回闪。
    public var displayedSession: SessionState {
        if let optimistic { return optimistic }
        if session == .listening, voice.isOpen, voice.line.inFlight { return .acting }
        return session
    }

    /// 手上有事在做：胶囊最右边是停止，没有事才是“⋯”。
    public var working: Bool {
        stoppedAt == nil && fail == nil && displayedSession.isTaskActive
    }

    /// 有东西可停：手上有事，或者一张确认卡在等。
    public var canStop: Bool { working || confirm?.isPending == true }

    /// 有事要用户拿主意：要确认、停下了、问了一句在等回答。这时藏不起来。
    var asking: Bool { confirm != nil || displayedSession == .yielded || awaitingReply }

    /// 有事要用户处理：要他拿主意，或者出错了。
    var needsUser: Bool { asking || fail != nil || voice.failure != nil }

    /// 胶囊该不该看得见。藏起来以后，有事要用户处理照样出来，处理完再收；“已隐藏”没写完、麦克风还没关上，也不收：
    /// 麦克风开着，屏幕上就一定看得到麦克风钮。
    public var isShown: Bool { !hidden || hiding || voice.isOpen || needsUser }

    /// 你在说话（或者刚说完不到 2 秒），胶囊就保持对话条，哪怕事情正在做（规格第 6 节“边说边做”）。
    /// 你接手了、停了、正在指给你看的除外；确认卡、做不到这些更优先的由 BarSceneBuilder 先挑走。
    public var talkHoldsBar: Bool {
        guard voice.holdsBar else { return false }
        switch displayedSession {
        case .yielded, .stopped: return false
        case .acting: return mode != .guide
        case .idle, .listening, .planning: return true
        }
    }

    /// 它正动着手：光只在这时跟着真鼠标。等你确认时鼠标是你的。
    public var handsOn: Bool {
        guard stoppedAt == nil, fail == nil, confirm?.isPending != true else { return false }
        switch displayedSession {
        case .planning, .acting: return true
        default: return false
        }
    }

    mutating func resetTask() {
        stepTitle = nil
        confirm = nil
        pauseMessage = nil
        pauseForPermission = false
        pausePage = nil
        optimistic = nil
        // 执行还是指引，是这一件事的模式，事情结束就回到默认。
        mode = .act
        lastIntentText = nil
        keyboardGrant = false
    }
}

public struct ShellReducer: Sendable {
    public var behavior: Behavior

    public init(behavior: Behavior = .standard) {
        self.behavior = behavior
    }

    var inputGuard: ConfirmInputGuard { ConfirmInputGuard(settle: behavior.confirmSettle) }

    public func reduce(_ m: inout ShellModel, _ event: ShellEvent) -> [ShellEffect] {
        let wasWorking = m.working, handsWereOn = m.handsOn
        var effects = apply(&m, event)
        clearHandedOverLine(&m)
        // 手上的事刚完：停止变成了“⋯”，esc 也从停止变成了结束对话，这一小会儿里都不算。
        if wasWorking, !m.working, let now = event.time { m.endGuardUntil = now + behavior.endGuard }
        if m.voice.timeUp, wasWorking != m.working, let now = event.time {
            // “已聆听 30 分钟”手上有事时看不到：事情完了才露面，从这时起留够时间。露过面、又有新的事开始了，就不再回来。
            if m.working { m.voice.phase = .off }
            effects.append(m.working ? .cancel(.voiceEndedDismiss) : .schedule(.voiceEndedDismiss, at: now + behavior.voiceTimeUpDisplay))
        }
        if handsWereOn, !m.handsOn { effects.append(.glowOff) }
        return effects
    }

    /// 对话开着、有事在做、又不再因为你说话而保持对话条：变成状态条了，你说的那一行清掉，下次从头开始（规格第 6 节“边说边做”）。
    private func clearHandedOverLine(_ m: inout ShellModel) {
        guard m.voice.isOpen, !m.voice.line.isEmpty, !m.voice.holdsBar, m.displayedSession.isTaskActive else { return }
        m.voice.line.clear()
    }

    private func apply(_ m: inout ShellModel, _ event: ShellEvent) -> [ShellEffect] {
        switch event {
        case .inbound(let message, let now):
            return inbound(&m, message, now)

        case .summon(let now):
            return summon(&m, now)

        case .inputChanged(let text):
            guard var l = m.listening else { return [] }
            l.text = text
            m.listening = l
            return []

        case .submit(let now):
            return submit(&m, now)

        case .cancel(let now):
            return cancelListening(&m, now)

        case .toggleMode:
            guard var l = m.listening else { return [] }
            l.mode = l.mode.toggled
            m.listening = l
            return []

        case .action(let action, let origin, let now):
            return perform(&m, action, origin: origin, now: now)

        case .timer(let id, let now):
            return timer(&m, id, now)

        case .hotkeyConflict(let notice, let now):
            m.notice = notice
            guard notice != nil else { return [.cancel(.noticeDismiss)] }
            return [.schedule(.noticeDismiss, at: now + behavior.noticeDuration)]

        case .hotkeyApplied(let shortcut, let works):
            (m.hotkey, m.hotkeyWorks) = (shortcut, works)
            return []

        case .focusCapsule:
            // 有东西可以用键盘操作时才接：确认卡、进行中的事（停止、继续、执行）、做不到的卡片、召唤键冲突的提示，
            // 开着的对话（麦克风钮、“⋯”，esc 结束对话）和对话出错的卡片。
            if m.confirm?.isPending == true || m.displayedSession.isTaskActive || m.notice != nil || m.fail != nil
                || m.voice.isOpen || m.voice.failure != nil {
                m.keyboardGrant = true
            }
            return []

        case .releaseFocus:
            m.keyboardGrant = false
            return []

        case .openMenu(let origin, _):
            if case .synthetic(let pid) = origin { return [.log("忽略了进程 \(pid) 合成的输入（菜单）")] }
            return [.showMenu(CapsuleMenu.build(m))]

        case .command(let command, let origin, let now):
            return run(&m, command, origin: origin, now: now)
        }
    }

    // MARK: 菜单、藏起来、退出

    /// 菜单里选的那一项。菜单开着的时候情况可能变了，每一项都按现在的样子再看一遍。
    func run(_ m: inout ShellModel, _ command: CapsuleCommand, origin: InputOrigin, now: Double) -> [ShellEffect] {
        switch origin {
        case .synthetic(let pid): return [.log("忽略了进程 \(pid) 合成的输入（菜单里的 \(command.rawValue)）")]
        // 说不清是谁选的：停手照做，别的不做。
        case .unknown where command != .stop: return [.log("说不清菜单里的 \(command.rawValue) 是谁选的，没有照做")]
        default: break
        }
        switch command {
        case .stop: return m.canStop ? perform(&m, .stop, origin: origin, now: now) : []
        case .mute: return perform(&m, .muteVoice, origin: origin, now: now)
        case .unmute: return perform(&m, .unmuteVoice, origin: origin, now: now)
        case .listen: return perform(&m, .startVoice, origin: origin, now: now)
        // 和按召唤键走一条路：清空输入框、换屏、拿键盘都在控制层。
        case .type: return m.listening?.summonedLocally == true ? [] : [.openInput]
        case .model: return [.send(.open(.model))]
        case .settings: return [.send(.open(nil))]
        case .hide: return m.asking ? [] : hide(&m, now)
        // 手上有事的，先停手再退。
        case .quit: return (m.canStop ? perform(&m, .stop, origin: origin, now: now) : []) + [.send(.quit)]
        }
    }

    /// 藏起来：先告诉主机（它关麦克风，记住刚才在不在听），写一句怎么叫回来，再淡出。
    /// 出错的卡片一起收掉；要他拿主意的留着（菜单栏里点的隐藏才会走到这儿），处理完了胶囊才走。
    func hide(_ m: inout ShellModel, _ now: Double) -> [ShellEffect] {
        let already = m.hidden
        var effects: [ShellEffect] = [.send(.capsule(hidden: true))]
        effects += perform(&m, .dismiss, origin: .physical, now: now)
        m.voice.failure = nil
        if m.notice != nil {
            m.notice = nil
            effects.append(.cancel(.noticeDismiss))
        }
        if m.listening?.summonedLocally == true { effects += cancelListening(&m, now) }
        m.keyboardGrant = false
        m.hidden = true
        guard !already, !m.asking else { return effects }
        m.hiding = true
        return effects + [.schedule(.hideDismiss, at: now + behavior.hiddenNotice), .announce(Copy.hiddenNotice(m.hotkeyWorks ? m.hotkey.spoken : nil))]
    }

    /// 叫回来：按了召唤键、点了菜单栏里的“显示胶囊”、又打开了一次应用。原来在听的由主机接着听。
    func reveal(_ m: inout ShellModel) -> [ShellEffect] {
        guard m.hidden else { return [] }
        (m.hidden, m.hiding) = (false, false)
        return [.send(.capsule(hidden: false)), .cancel(.hideDismiss)]
    }

    // MARK: 主机的消息

    func inbound(_ m: inout ShellModel, _ message: InboundMessage, _ now: Double) -> [ShellEffect] {
        switch message {
        case .state(let s):
            return state(&m, s, now)

        case .caption(let c):
            return caption(&m, c, now)

        case .step(let step):
            let title = step.title.trimmingCharacters(in: .whitespacesAndNewlines)
            m.stepTitle = title.isEmpty ? nil : title
            return []

        case .pointer(let p):
            guard m.stoppedAt == nil, m.displayedSession != .yielded, m.displayedSession != .stopped else { return [] }
            // 等你确认、做不到：鼠标是你的，迟到的这一条不点亮。
            guard m.confirm?.isPending != true, m.fail == nil else { return [] }
            // 没说在哪块屏上干活：胶囊跟着鼠标要去的地方。
            return (m.display == nil ? [.place(.point(p.point))] : [])
                + [.glow(RealPointer(point: p.point, gesture: p.gesture, seconds: Double(p.ms ?? 0) / 1000, rect: p.rect))]

        case .confirm(let c):
            var effects: [ShellEffect] = []
            if let old = m.confirm, old.id != c.id {
                effects += [.cancel(.confirmExpire(old.id)), .cancel(.confirmLinger(old.id))]
            }
            let model = ConfirmModel(message: c, shownAt: now)
            m.confirm = model
            m.stoppedAt = nil
            effects.append(.announce(Copy.announceConfirm(c.title)))
            effects.append(.schedule(.confirmExpire(c.id), at: model.countdown.deadline))
            return effects

        case .confirmClear(let id):
            guard m.confirm?.id == id else { return [] }
            m.confirm = nil
            m.keyboardGrant = false
            return [.cancel(.confirmExpire(id)), .cancel(.confirmLinger(id))]

        case .done(let d):
            return done(&m, d, now)

        case .fail(let f):
            var effects = clearTransients(&m)
            if m.voice.line.handedOver { effects += dropLine(&m) }
            if let c = m.confirm { effects += [.cancel(.confirmExpire(c.id)), .cancel(.confirmLinger(c.id))] }
            m.confirm = nil
            if let l = m.listening, !l.summonedLocally { m.listening = nil }
            m.optimistic = nil
            m.fail = f.message
            effects.append(.announce(Copy.announceFail(f.message)))
            return effects

        case .voice(let v):
            return voice(&m, v, now)

        case .voiceLevel:
            // 音量只驱动光珠和音量弧的动画，由控制层直接交给绘制层，不改状态、不重新排版。
            return []

        case .voiceText(let text, let final, let turnId):
            return voiceText(&m, text, final: final, turnId: turnId, now)

        case .voiceIntent(let text, let mode, let turnId, let final):
            return voiceIntent(&m, text, mode: mode, turnId: turnId, final: final, now)

        case .ink(let ink):
            return changeInk(&m, now) { $0.add(.stroke(ink), at: now, behavior) }

        case .label(let label):
            return changeInk(&m, now) { $0.add(.label(label), at: now, behavior) }

        case .inkClear(let ids):
            return changeInk(&m, now) { $0.clear(ids: ids, at: now, behavior) }

        case .prefs(let prefs):
            return [.applyPrefs(prefs)]

        case .capsule(let hidden):
            if hidden { return hide(&m, now) }
            // 本来就在的也回一声：那边记的可能不一样。
            return m.hidden ? reveal(&m) : [.send(.capsule(hidden: false))]
        }
    }

    /// 屏幕上的墨变了：下一次到点（该化了、化完了）重新定。没有墨了就不再定时。
    func changeInk(_ m: inout ShellModel, _ now: Double, _ change: (inout InkBoard) -> Void) -> [ShellEffect] {
        change(&m.ink)
        guard let next = m.ink.nextDeadline else { return [.cancel(.ink)] }
        return [.schedule(.ink, at: next)]
    }

    /// 停手：画在屏幕上的也一起擦掉，一下就把屏幕还给你。
    func wipeInk(_ m: inout ShellModel, _ now: Double) -> [ShellEffect] {
        m.ink.entries.isEmpty ? [] : changeInk(&m, now) { $0.clear(ids: nil, at: now, behavior) }
    }

    func caption(_ m: inout ShellModel, _ c: CaptionMessage, _ now: Double) -> [ShellEffect] {
        let text = c.text.trimmingCharacters(in: .whitespacesAndNewlines)
        var effects: [ShellEffect] = []
        if c.spoken || m.voice.local, m.voice.thinkingSince != nil {
            // 它开口了（只听不说时，写出来就是开口）：不再“在想”。
            m.voice.thinkingSince = nil
            effects.append(.cancel(.voiceThinking))
        }
        if let old = m.caption { effects.append(.cancel(.captionDismiss(old.id))) }
        guard !text.isEmpty else {
            m.caption = nil
            return effects
        }
        if var old = m.caption, !old.final, text.hasPrefix(old.text) {
            // 同一句话在往后长：接着逐字出。
            old.text = text
            old.final = c.final
            old.spoken = c.spoken
            m.caption = old
        } else {
            m.captionCounter += 1
            m.caption = CaptionModel(id: m.captionCounter, text: text, final: c.final, spoken: c.spoken,
                                     wide: m.voice.local || m.hasWorked, startedAt: now)
        }
        guard let caption = m.caption else { return effects }
        let linger = !caption.final ? behavior.captionPartialLinger : caption.spoken ? behavior.captionLinger : max(behavior.captionLinger, toRead(text))
        effects.append(.schedule(.captionDismiss(caption.id), at: max(now, caption.typedAt(interval: behavior.captionCharInterval)) + linger))
        return effects
    }

    func state(_ m: inout ShellModel, _ s: StateMessage, _ now: Double) -> [ShellEffect] {
        let previous = m.displayedSession
        // 胶囊本来就是对话条、之后也还是：键盘焦点留在原处（停止钮上的焦点落到结束钮上）。
        let keepsKeyboard = s.state == .idle && m.keyboardGrant && BarSceneBuilder.build(m, now: now, behavior: behavior).kind == .conversation
        m.session = s.state
        m.optimistic = nil
        m.hasWorked = true
        var effects: [ShellEffect] = [.cancel(.optimisticTimeout)]
        if let display = s.display {
            // 换了屏，或者一件事刚开始：胶囊去它干活的那块屏。同一块屏上的后续消息不再管，你挪开了就不拽回来。
            if display != m.display || (s.state.isTaskActive && !previous.isTaskActive) { effects.append(.place(.display(display))) }
            m.display = display
        }
        let previousPause = m.pauseMessage
        m.pauseMessage = s.state == .yielded ? s.pauseMessage : nil
        m.pauseForPermission = m.pauseMessage != nil && s.pauseForPermission
        m.pausePage = s.pausePage

        switch s.state {
        case .idle:
            m.voice.line.settle()
            if let l = m.listening, !l.summonedLocally { m.listening = nil }
            if m.stoppedAt == nil {
                m.resetTask()
                m.keyboardGrant = keepsKeyboard
            }

        case .listening:
            m.voice.line.waitsForAnswer()
            // 对话开着时不出“点这里回答”的输入条：你直接说就行，胶囊照旧是对话条。
            if m.listening == nil, !m.voice.isOpen {
                m.listening = ListeningModel(summonedLocally: false, taskWasRunning: previous.isTaskActive, mode: m.mode)
                // 它在等你回答：等太久就收回待命，不一直占着屏幕
                effects.append(.schedule(.replyTimeout, at: now + behavior.replyTimeout))
            }
            effects += clearTransients(&m)

        case .planning, .acting:
            effects += clearTransients(&m)
            if let l = m.listening, !l.summonedLocally { m.listening = nil }
            // 边听边做的不报“正在执行”：你还在说话。
            if !previous.isTaskActive, !m.voice.line.inFlight {
                effects.append(.announce(Copy.announceStarted(m.stepTitle)))
            }

        case .yielded:
            effects += clearTransients(&m)
            // 停下的原因变了也要再报一次（例如先是你接手，后来是窗口被切走）。
            if previous != .yielded || previousPause != m.pauseMessage {
                effects.append(.announce(m.pauseMessage ?? Copy.announceYielded))
            }

        case .stopped:
            m.voice.line.settle()
            if let c = m.confirm { effects += [.cancel(.confirmExpire(c.id)), .cancel(.confirmLinger(c.id))] }
            m.confirm = nil
            m.keyboardGrant = false
            if let l = m.listening, !l.summonedLocally { m.listening = nil }
            if let cancelled = m.cancelledListeningAt, now - cancelled <= behavior.listeningCancelSuppression {
                // 只是取消了聆听，不显示“已停止”。
                m.cancelledListeningAt = nil
                m.session = .idle
                m.resetTask()
                return effects
            }
            effects += dropLine(&m)
            effects += wipeInk(&m, now)
            if m.stoppedAt == nil {
                m.stoppedAt = now
                effects.append(.announce(Copy.announceStopped))
                effects.append(.schedule(.stoppedDismiss, at: now + behavior.stoppedDisplay))
            }
        }
        return effects
    }

    /// 做完了：不出卡片。话在字幕上（quiet 是已经写过了，不顶掉它），看得到你说的那一行就把勾打在那一行上，
    /// 不然光珠上轻轻打个勾。
    func done(_ m: inout ShellModel, _ d: DoneMessage, _ now: Double) -> [ShellEffect] {
        let onTalkBar = showsLine(m, now)
        var effects: [ShellEffect] = []
        if let c = m.confirm { effects += [.cancel(.confirmExpire(c.id)), .cancel(.confirmLinger(c.id))] }
        m.confirm = nil
        m.fail = nil
        if let l = m.listening, !l.summonedLocally { m.listening = nil }
        m.stoppedAt = nil
        m.optimistic = nil
        // 事情到这里就完了，不等会话随后报的 idle：这一小段里手上已经没有事了，最右边不该还是停止。
        m.session = .idle
        m.voice.line.settle()
        effects.append(.announce(Copy.announceDone(d.summary)))
        let keyboard = m.keyboardGrant
        m.resetTask()
        m.keyboardGrant = keyboard
        // 那一行不是这件事的（你已经在说下一句了）就不动它。
        if onTalkBar, m.voice.line.handedOver, m.voice.line.closed {
            let lastTick = m.voice.line.finish(now: now)
            m.voice.talking = false
            effects += [.cancel(.talkHold), .schedule(.talkFade(m.voice.line.serial), at: max(now, lastTick + behavior.tickDraw) + behavior.talkDoneLinger)]
        } else {
            m.tickedAt = now
            effects.append(.schedule(.tickDismiss, at: now + behavior.tickHold))
        }
        guard !d.quiet, !Copy.saysNothing(d.summary) else { return effects }
        if let old = m.caption { effects.append(.cancel(.captionDismiss(old.id))) }
        m.captionCounter += 1
        let caption = CaptionModel(id: m.captionCounter, text: d.summary, final: true, wide: true, startedAt: now)
        m.caption = caption
        effects.append(.schedule(.captionDismiss(caption.id), at: caption.typedAt(interval: behavior.captionCharInterval) + max(behavior.doneWords, toRead(caption.text))))
        return effects
    }

    /// 只写不念的一句，打完字以后还要留多久才读得完：先看到它要一会儿，再一个字一个字读。
    func toRead(_ text: String) -> Double {
        min(behavior.captionReadMax, behavior.answerNotice + (behavior.answerPerChar - behavior.captionCharInterval) * Double(text.count))
    }

    /// 胶囊现在是对话条，而且那一行写的是你说的话（不是“正在聆听”“已静音”这类提示）。
    func showsLine(_ m: ShellModel, _ now: Double) -> Bool {
        let scene = BarSceneBuilder.build(m, now: now, behavior: behavior)
        return scene.kind == .conversation && scene.talk?.placeholder == nil
    }

    /// 你说的那一行不再显示（停了、没做成）：下次从头开始。
    func dropLine(_ m: inout ShellModel) -> [ShellEffect] {
        m.voice.line.clear()
        guard m.voice.talking else { return [] }
        m.voice.talking = false
        return [.cancel(.talkHold)]
    }

    /// 新的事开始了：光珠上的勾、“已停止”和做不到的卡片立即结束。
    func clearTransients(_ m: inout ShellModel) -> [ShellEffect] {
        var effects: [ShellEffect] = []
        if m.stoppedAt != nil {
            m.stoppedAt = nil
            effects.append(.cancel(.stoppedDismiss))
        }
        if m.tickedAt != nil {
            m.tickedAt = nil
            effects.append(.cancel(.tickDismiss))
        }
        m.fail = nil
        return effects
    }

    // MARK: 召唤和输入

    func summon(_ m: inout ShellModel, _ now: Double) -> [ShellEffect] {
        if let l = m.listening, l.summonedLocally {
            // 再按一次召唤键等于取消。
            return cancelListening(&m, now)
        }
        // 藏着的时候按它，胶囊就回来。
        let back = reveal(&m)
        if m.confirm?.isPending == true || m.fail != nil || m.voice.failure != nil {
            // 确认卡在等、或者做不到的卡片在：召唤键把键盘交给胶囊，好用 ↩ / esc 回答，不打开输入框。
            m.keyboardGrant = true
            return back
        }
        var effects = back + clearTransients(&m)
        effects.append(.cancel(.replyTimeout))
        if m.notice != nil {
            m.notice = nil
            effects.append(.cancel(.noticeDismiss))
        }
        let running = m.displayedSession.isTaskActive
        if !running { m.resetTask() }
        var listening = ListeningModel(summonedLocally: true, taskWasRunning: running, mode: running ? m.mode : .act)
        // 开始对话时没发出去的字：接着打（对话开着时，对话条的那一行变成输入框，麦克风不关）。
        if let draft = m.voice.draft {
            listening.text = draft
            m.voice.draft = nil
        }
        m.listening = listening
        effects.append(.send(.summon))
        return effects
    }

    func submit(_ m: inout ShellModel, _ now: Double) -> [ShellEffect] {
        guard let l = m.listening else { return [] }
        let text = l.typed
        guard !text.isEmpty else { return [] }
        m.listening = nil
        m.mode = l.mode
        m.lastIntentText = text
        var effects: [ShellEffect] = []
        // 接下来做的是你打的这一句：不再因为刚才说过话而保持对话条。
        if m.voice.talking {
            m.voice.talking = false
            effects.append(.cancel(.talkHold))
        }
        effects.append(.send(.intent(text: text, final: true, mode: l.mode)))
        if !l.taskWasRunning {
            m.optimistic = .planning
            effects.append(.schedule(.optimisticTimeout, at: now + behavior.optimisticTimeout))
        }
        return effects
    }

    func cancelListening(_ m: inout ShellModel, _ now: Double) -> [ShellEffect] {
        guard let l = m.listening else { return [] }
        m.listening = nil
        // 没有事在做：告诉主机不用等了。有事在做时只是收起输入框，不打断。
        if !l.taskWasRunning {
            m.cancelledListeningAt = now
            return [.send(.cancel)]
        }
        return []
    }

    // MARK: 按钮

    func perform(_ m: inout ShellModel, _ action: BarAction, origin: InputOrigin, now: Double) -> [ShellEffect] {
        if action.requiresHumanInput, case .synthetic(let pid) = origin {
            return [.log("忽略了进程 \(pid) 合成的输入（\(action.rawValue)）")]
        }
        switch action {
        case .summon:
            return summon(&m, now)

        case .stop, .end:
            m.keyboardGrant = false
            var effects: [ShellEffect] = [.send(.stop)]
            if let c = m.confirm { effects += [.cancel(.confirmExpire(c.id)), .cancel(.confirmLinger(c.id))] }
            m.confirm = nil
            effects += dropLine(&m)
            effects += wipeInk(&m, now)
            if let l = m.listening, !l.summonedLocally { m.listening = nil }
            m.optimistic = nil
            if m.stoppedAt == nil {
                m.stoppedAt = now
                effects.append(.announce(Copy.announceStopped))
                effects.append(.schedule(.stoppedDismiss, at: now + behavior.stoppedDisplay))
            }
            return effects

        case .resume:
            guard m.displayedSession == .yielded else { return [] }
            m.keyboardGrant = false
            m.optimistic = .planning
            return [.send(.resume), .schedule(.optimisticTimeout, at: now + behavior.optimisticTimeout)]

        case .openPermissionSettings:
            // 卡片留着：给了权限主机自己接着做；没找着那一项，还能再点一次。
            guard m.displayedSession == .yielded, m.pauseForPermission else { return [] }
            m.keyboardGrant = false
            return [.send(.openSettings)]

        case .openAppSettings:
            if case .settings(let page)? = m.voice.failure?.kind {
                m.voice.failure = nil
                m.keyboardGrant = false
                return [.send(.open(page))]
            }
            // 停下的那张和上面一样留着：它在等你补，没补完还能再点一次。
            guard m.displayedSession == .yielded, let page = m.pausePage else { return [] }
            m.keyboardGrant = false
            return [.send(.open(page))]

        case .more:
            // 这个位置刚才还是停止：多半是想停手上的事，事情却先做完了。不弹出一张菜单来。
            guard now >= m.endGuardUntil else { return [.log("“⋯”刚从停止变过来不到 \(behavior.endGuard) 秒，忽略这一下")] }
            return [.showMenu(CapsuleMenu.build(m))]

        case .approve, .deny:
            guard var c = m.confirm, c.isPending else { return [] }
            guard !c.countdown.isExpired(at: now) else { return [] }
            guard inputGuard.accepts(origin: origin, at: now, shownAt: c.countdown.shownAt) else {
                return [.log("确认卡出现不到 \(behavior.confirmSettle) 秒或输入来源不明，忽略这次输入")]
            }
            let decision: ConfirmDecision = action == .approve ? .approve : .deny
            c.phase = .answered(decision)
            m.confirm = c
            m.keyboardGrant = false
            return [
                .send(.confirmResult(id: c.id, decision: decision)),
                .cancel(.confirmExpire(c.id)),
                .schedule(.confirmLinger(c.id), at: now + behavior.confirmLinger),
            ]

        case .switchToAct:
            guard m.mode == .guide, let text = m.lastIntentText else { return [] }
            m.mode = .act
            return [.send(.intent(text: text, final: true, mode: .act))]

        case .useSuggestedHotkey:
            guard let config = m.notice?.suggestionConfig else { return [] }
            m.notice = nil
            return [.applyHotkey(config: config), .cancel(.noticeDismiss)]

        case .keepHotkey:
            m.notice = nil
            return [.cancel(.noticeDismiss)]

        case .submitIntent:
            return submit(&m, now)

        case .dismiss:
            guard m.fail != nil else { return [] }
            m.fail = nil
            m.keyboardGrant = false
            if !m.session.isTaskActive {
                m.session = .idle
                m.resetTask()
            }
            return [.send(.dismiss)]

        case .startVoice:
            return startVoice(&m, now)

        case .muteVoice:
            guard m.voice.isOpen, !m.voice.effectiveMuted else { return [] }
            // 界面立刻变（先行），之后以 voice 消息里的 muted 为准。
            m.voice.pendingMuted = true
            return [.send(.voice(.mute)), .schedule(.voiceMuteSettle, at: now + behavior.optimisticTimeout), .announce(Copy.announceMuted)]

        case .unmuteVoice:
            guard m.voice.isOpen else { return [] }
            if m.voice.effectiveMuted {
                m.voice.pendingMuted = false
                return [.send(.voice(.unmute)), .schedule(.voiceMuteSettle, at: now + behavior.optimisticTimeout), .announce(Copy.announceUnmuted)]
            }
            // 没静音、暂时不听（它在说话）：告诉主机“我要说话”。打不打断它由主机决定，显示等它的 voice 消息，
            // 不先行改成“在听”——没在听的时候不能显示在听。
            guard m.voice.gated else { return [] }
            return [.send(.voice(.unmute))]

        case .endVoice:
            guard m.voice.isOpen else { return [] }
            // esc 刚才还是停止：多半是想停手上的事，事情却先做完了。不能因此把对话关了。
            guard now >= m.endGuardUntil else { return [.log("手上的事刚做完不到 \(behavior.endGuard) 秒，这一下结束不算")] }
            m.voice.endedByUser = true
            return [.send(.voice(.stop))] + endConversation(&m, now)

        case .retryVoice:
            guard m.voice.failure?.kind == .connection else { return [] }
            // 主机说已经没接语音模型了：卡片留着，再试也接不上。
            guard m.voice.available else { return [.log("没接语音模型，不重试")] }
            m.voice.failure = nil
            m.keyboardGrant = false
            return startVoice(&m, now)

        case .openMicSettings:
            guard m.voice.failure?.kind == .microphone else { return [] }
            m.voice.failure = nil
            m.keyboardGrant = false
            return [.openMicrophoneSettings]

        case .dismissVoice:
            guard m.voice.failure != nil else { return [] }
            m.voice.failure = nil
            m.keyboardGrant = false
            return []

        case .screenOff:
            // 在看（或暂时没在看）时点屏幕钮：不给它看了。界面立刻变（先行），之后以 voice 消息里的 screen 为准。
            guard m.voice.isOpen, m.voice.effectiveScreen == .on || m.voice.effectiveScreen == .paused else { return [] }
            m.voice.pendingScreen = .off
            return [.send(.voice(.screenOff)), .schedule(.voiceScreenSettle, at: now + behavior.optimisticTimeout), .announce(Copy.screenLabel(.off))]

        case .screenOn:
            guard m.voice.isOpen, m.voice.effectiveScreen == .off else { return [] }
            m.voice.pendingScreen = .on
            return [.send(.voice(.screenOn)), .schedule(.voiceScreenSettle, at: now + behavior.optimisticTimeout), .announce(Copy.screenLabel(.on))]

        case .quietOn:
            // 让它闭嘴，不是让它停手：手上的事接着做，要说的写在气泡里。界面立刻变（先行），之后以 voice 消息里的 quiet 为准。
            guard m.voice.isOpen, !m.voice.effectiveQuiet else { return [] }
            m.voice.pendingQuiet = true
            return [.send(.voice(.quietOn)), .schedule(.voiceQuietSettle, at: now + behavior.optimisticTimeout), .announce(Copy.announceQuiet)]

        case .quietOff:
            guard m.voice.isOpen, m.voice.effectiveQuiet else { return [] }
            m.voice.pendingQuiet = false
            return [.send(.voice(.quietOff)), .schedule(.voiceQuietSettle, at: now + behavior.optimisticTimeout), .announce(Copy.announceSpeaking)]
        }
    }

    // MARK: 计时器

    func timer(_ m: inout ShellModel, _ id: TimerID, _ now: Double) -> [ShellEffect] {
        switch id {
        case .stoppedDismiss:
            guard m.stoppedAt != nil else { return [] }
            m.stoppedAt = nil
            if !m.session.isTaskActive {
                m.session = .idle
                m.resetTask()
            }
            return []

        case .confirmExpire(let cid):
            guard var c = m.confirm, c.id == cid, c.isPending else { return [] }
            c.phase = .expired
            m.confirm = c
            m.keyboardGrant = false
            return [.announce(Copy.confirmExpired), .schedule(.confirmLinger(cid), at: now + behavior.confirmLinger)]

        case .confirmLinger(let cid):
            guard let c = m.confirm, c.id == cid else { return [] }
            m.confirm = nil
            // 倒计时走完而主机没有收起：按“不做”回答，走完等于取消。
            if c.phase == .expired { return [.send(.confirmResult(id: cid, decision: .deny))] }
            return []

        case .noticeDismiss:
            m.notice = nil
            return []

        case .replyTimeout:
            // 还在等你回答、你也没有接手输入：收回待命，并告诉主机不用等了。
            // 不走 cancelListening：它在“之前有事在做”时不发 cancel，而这里之前的事正是停下来等你的那一件。
            guard let l = m.listening, !l.summonedLocally else { return [] }
            m.listening = nil
            m.cancelledListeningAt = now
            return [.send(.cancel)]

        case .optimisticTimeout:
            guard m.optimistic != nil else { return [] }
            m.optimistic = nil
            return [.log("主机没有回应，显示回到它最后报告的状态")]

        case .captionDismiss(let cid):
            guard m.caption?.id == cid else { return [] }
            m.caption = nil
            return []

        case .voiceConnectTimeout:
            // 发出 start 之后一直没有回音：按“语音连接失败”处理，并让主机别再接了——
            // 万一它过后接通了，麦克风开着而屏幕上没有麦克风钮是不允许的（它真接通了，会报 live，对话条会再出来）。
            guard case .connecting(_, false, _) = m.voice.phase else { return [] }
            return [.send(.voice(.stop))] + failConversation(&m, nil, now) + [.log("发出 voice start 之后 \(behavior.voiceConnectTimeout) 秒没有回音")]

        case .voiceEndedDismiss:
            // “已聆听 30 分钟”还没露面（手上的事没做完）就先留着。
            guard m.voice.isEnded, !(m.voice.timeUp && m.working) else { return [] }
            m.voice.phase = .off
            return []

        case .voiceMuteSettle:
            guard m.voice.pendingMuted != nil else { return [] }
            m.voice.pendingMuted = nil
            return [.log("静音没等到主机确认，显示回到它最后报告的样子")]

        case .voiceScreenSettle:
            guard m.voice.pendingScreen != nil else { return [] }
            m.voice.pendingScreen = nil
            return [.log("看不看屏幕没等到主机确认，显示回到它最后报告的样子")]

        case .voiceQuietSettle:
            guard m.voice.pendingQuiet != nil else { return [] }
            m.voice.pendingQuiet = nil
            return [.log("让不让它出声没等到主机确认，显示回到它最后报告的样子")]

        case .voiceThinking:
            m.voice.thinkingSince = nil
            return []

        case .talkHold:
            // 事情还没做完的话，胶囊这就变成状态条，那一行跟着清掉（见 keepTalkRules）。
            m.voice.talking = false
            // 只听不说时平常是一颗小胶囊：没事做就缩回去。在这儿做完了的那一行由 talkFade 收。
            if m.voice.local, !m.working, !m.voice.line.finished { m.voice.line.clear() }
            return []

        case .talkFade(let serial):
            guard m.voice.line.finished, m.voice.line.serial == serial else { return [] }
            m.voice.line.clear()
            return []

        case .ink:
            return changeInk(&m, now) { $0.tick(now, behavior) }

        case .tickDismiss:
            m.tickedAt = nil
            return []

        case .hideDismiss:
            m.hiding = false
            return []
        }
    }
}
