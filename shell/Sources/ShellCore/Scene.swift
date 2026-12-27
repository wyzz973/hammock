import Foundation

// 胶囊“要显示什么”的逻辑描述，是状态机和绘制层之间唯一的接口。
// 这里只有内容和语义（标题、哪些按钮、什么语气），没有任何颜色、尺寸和排版；
// 绘制层拿它去画，换外观只换绘制层。

public struct BarScene: Sendable, Equatable {
    public enum Kind: String, Sendable, CaseIterable, Equatable {
        case idle, notice, listening, planning, acting, guiding, confirming, yielded, failed, stopped
        /// 刚藏起来：写一句怎么叫回来，写完淡出。
        case hidden
        /// 对话条：对话开着，你在说话（哪怕事情正在做），或者手上没有事在做。
        case conversation
        /// 只听不说、你没在说话、手上也没有事：一颗小胶囊，光珠和小麦克风。
        case ear
        /// “对话已结束”，停一会儿回到待命。满三十分钟停下的有第二行，画成卡片。
        case voiceEnded
        /// 对话出错的卡片：“麦克风未授权”“无法连接语音服务”。缺系统权限停下的那张是同一种，也画成它。
        case voiceFailed
    }

    /// 对话开着时的麦克风：对话条上的麦克风钮（34），别的形态上的小麦克风（26）。
    public struct Voice: Sendable, Equatable {
        public enum Mic: String, Sendable, CaseIterable, Equatable {
            /// 对话还没开（输入条上的麦克风钮，灰色）。
            case off
            /// 正在连接：转圈。
            case connecting
            /// 在听：薄荷色，外缘有音量弧。
            case live
            /// 静音：灰色加一道斜线。
            case muted
            /// 暂时不听（它在说话而回声消不掉）：半透明的薄荷色，没有音量弧。
            case gated
        }

        /// 屏幕钮（34）或小屏幕（26）的样子：它能看屏幕时才有，画在麦克风钮左边。
        public enum Screen: String, Sendable, CaseIterable, Equatable {
            /// 它在看：薄荷色。
            case on
            /// 没给它看：灰色加一道斜线。
            case off
            /// 暂时没在看（你在输密码、列出的应用在最前面）：半亮。
            case paused
        }

        public var mic: Mic
        /// 它在想：光珠的流光转快。
        public var thinking: Bool
        /// 中途断了在重新接。
        public var reconnecting: Bool
        /// 屏幕钮；nil 是这个语音模型看不了屏幕，不画。
        public var screen: Screen?
        /// 你让它别出声：光珠右下角画一个带斜线的小喇叭，光珠不放细环（规格第 6 节“边说边做”）。
        public var quiet: Bool
        /// 只听不说：光珠不是钮，也不放细环。
        public var local: Bool

        public init(mic: Mic, thinking: Bool = false, reconnecting: Bool = false, screen: Screen? = nil, quiet: Bool = false, local: Bool = false) {
            self.mic = mic
            self.thinking = thinking
            self.reconnecting = reconnecting
            self.screen = screen
            self.quiet = quiet
            self.local = local
        }
    }

    /// 对话条上你说的那一行。三种深浅从左到右（规格第 6 节“边说边做”）：doneEnd 之前是做完的（次要字色），
    /// heardEnd 之前是听清了还没做完的（主文字色），后面是还在听的（弱字色）。位置是 UTF-16 下标，不含右端。
    public struct Talk: Sendable, Equatable {
        /// 定稿的部分。
        public var finalText: String
        /// 还没定稿的部分。
        public var partialText: String
        /// 没开口、静音、正在连接时这一行写的状态（弱字色）；有它时不显示你说的话。
        public var placeholder: String?
        /// 第几句。
        public var serial: Int
        public var doneEnd: Int
        public var heardEnd: Int
        /// 从左到右的勾；每个顶替掉一段标点，或者插在字中间。
        public var ticks: [TalkTick]
        /// 事情在对话条上就做完了：这一行停一会儿淡掉，流光亮一下。
        public var finished: Bool

        public init(finalText: String = "", partialText: String = "", placeholder: String? = nil, serial: Int = 0,
                    doneEnd: Int = 0, heardEnd: Int? = nil, ticks: [TalkTick] = [], finished: Bool = false) {
            self.finalText = finalText
            self.partialText = partialText
            self.placeholder = placeholder
            self.serial = serial
            self.doneEnd = doneEnd
            self.heardEnd = heardEnd ?? finalText.utf16.count
            self.ticks = ticks
            self.finished = finished
        }

        public var text: String { finalText + partialText }

        /// 这一行换没换：换了的话旧的一行上浮淡出、新的一行从下方落下。同一句往后长不算换。
        public var key: String { placeholder.map { "p:" + $0 } ?? "u\(serial)" }
    }

    public enum ActionRole: Sendable, Equatable {
        case primary          // 主按钮（继续、发送、重试）
        case secondary        // 次按钮（取消、停止、关闭）
        case destructiveIcon  // 停止（手上有事时，它在“⋯”的位置上）
        case surface          // 整个胶囊就是按钮（待命时点一下打开输入）
        case icon             // 胶囊里的小圆钮：麦克风、更多、结束对话（绘制层按 id 选样子）
    }

    public struct Action: Sendable, Equatable {
        public var id: BarAction
        public var label: String
        public var role: ActionRole
        public var shortcut: String?
        public var accessibilityLabel: String
        public var enabled: Bool

        public init(id: BarAction, label: String, role: ActionRole, shortcut: String? = nil, accessibilityLabel: String? = nil, enabled: Bool = true) {
            self.id = id
            self.label = label
            self.role = role
            self.shortcut = shortcut
            self.accessibilityLabel = accessibilityLabel ?? label
            self.enabled = enabled
        }
    }

    public struct Listening: Sendable, Equatable {
        public var text: String
        public var placeholder: String
    }

    public var kind: Kind
    public var tone: Tone
    public var title: String?
    /// 第二行：确认卡的原因、停下的原因、召唤键冲突的原因。
    public var subtitle: String?
    public var actions: [Action]
    public var facts: [ConfirmFact]
    /// 确认卡底部的一句话（“超时不会发送”），旁边是倒计时细条。
    public var hint: String?
    /// 倒计时细条还剩多少，1 到 0；没有倒计时是 nil。
    public var countdown: Double?
    public var listening: Listening?
    public var accessibilityLabel: String
    /// 对话开着：画麦克风（对话条上的麦克风钮，或别的形态上的小麦克风），光珠跟着声音动。
    public var voice: Voice?
    /// 对话条上你说的那一行。
    public var talk: Talk?
    /// 对话条在（或者藏着）、手上也有事在做：流光照着干活的样子亮。别的形态看 kind 就知道，不设它。
    public var working: Bool
    /// 刚做完：光珠（待命时是箭头）上轻轻打个勾。
    public var ticked = false

    public init(kind: Kind, tone: Tone, title: String? = nil, subtitle: String? = nil, actions: [Action] = [],
                facts: [ConfirmFact] = [], hint: String? = nil, countdown: Double? = nil, listening: Listening? = nil, accessibilityLabel: String? = nil,
                voice: Voice? = nil, talk: Talk? = nil, working: Bool = false) {
        self.kind = kind
        self.tone = tone
        self.title = title
        self.subtitle = subtitle
        self.actions = actions
        self.facts = facts
        self.hint = hint
        self.countdown = countdown
        self.listening = listening
        self.accessibilityLabel = accessibilityLabel ?? Copy.joined([title, subtitle])
        self.voice = voice
        self.talk = talk
        self.working = working
    }

    /// 左边有光珠的形态：对话条、对话时的输入条、状态条。待命和卡片没有。
    private var hasBead: Bool {
        switch kind {
        case .conversation, .ear, .listening, .planning, .acting, .guiding, .stopped, .voiceEnded, .hidden: true
        case .yielded: subtitle == nil  // 说得清为什么停下的那种是卡片
        case .idle, .notice, .confirming, .failed, .voiceFailed: false
        }
    }

    /// 对话开着时光珠也是一个钮：点一下让它安静，再点一下让它说话。没在对话、或者它本来就不出声时没有，点光珠就是点胶囊。
    /// 它不在 `actions` 里：那些是右边的钮，光珠的位置和样子由形态决定。
    public var beadAction: Action? {
        guard let voice, !voice.local, hasBead else { return nil }
        return Action(id: voice.quiet ? .quietOff : .quietOn, label: Copy.quietLabel(voice.quiet), role: .icon)
    }

    /// 点胶囊上没有钮的地方是什么；nil 是由控制层看情况（打开输入、把键盘拿回来）。
    /// 小胶囊静音着的时候，点哪儿都是恢复：你会去点它，就是要它听。
    public var surfaceAction: BarAction? {
        switch kind {
        case .idle: .summon
        case .ear: voice?.mic == .muted ? .unmuteVoice : .summon
        default: nil
        }
    }

    /// 胶囊上能按的东西，从左到右：光珠，然后是各个钮。键盘的 ⇥ 和读屏按这个顺序走。
    public var controls: [Action] { (beadAction.map { [$0] } ?? []) + actions }

    /// 它在干活：流光照着干活的样子亮。对话条上看 working，别的形态看 kind 就知道。
    public var isWorking: Bool {
        working || [.planning, .acting, .guiding].contains(kind)
    }

    /// 事情做完了：勾打在了你说的那一行上，或者光珠上。流光在它变真的时候亮一下。
    public var isFinished: Bool { talk?.finished == true || ticked }

    /// 回车对应的按钮（胶囊有键盘焦点、又没有用 ⇥ 选中别的按钮时）。
    public var defaultAction: BarAction? {
        switch kind {
        case .confirming: actions.first { $0.id == .approve && $0.enabled }?.id
        case .yielded: .resume
        case .failed: .dismiss
        case .notice: actions.first { $0.id == .useSuggestedHotkey }?.id
        case .listening: .submitIntent
        case .voiceFailed: actions.first { $0.role == .primary }?.id ?? .dismissVoice
        default: nil
        }
    }

    /// esc 对应的按钮；nil 表示 esc 只是把键盘交还。
    /// 对话开着、当下没有别的东西要 esc 处理时：胶囊上有停止钮（手上有事在做）就是停止，
    /// 没有就是结束对话（规格第 6 节“边说边做”、第 10 节）。打字时 esc 归输入框（收起输入，回到对话条）。
    public var cancelAction: BarAction? {
        switch kind {
        case .confirming: actions.first { $0.id == .deny && $0.enabled }?.id
        case .failed: .dismiss
        case .notice: .keepHotkey
        case .voiceFailed: actions.first { $0.role == .secondary }?.id ?? .dismissVoice
        case .listening: nil
        // 只听不说的没有“结束”：esc 不会悄悄把听写关掉。
        default: voice.flatMap { v in actions.contains { $0.id == .stop } ? .stop : v.local ? nil : .endVoice }
        }
    }
}

public enum BarSceneBuilder {
    public static func build(_ m: ShellModel, now: Double, behavior: Behavior = .standard) -> BarScene {
        var s = content(m, now: now, behavior)
        // 打勾只在没有别的话要说的胶囊上：小胶囊、待命、对话条、输入条。
        s.ticked = m.tickedAt != nil && [.ear, .idle, .conversation, .listening].contains(s.kind)
        return s
    }

    private static func content(_ m: ShellModel, now: Double, _ behavior: Behavior) -> BarScene {
        // 对话开着时，别的形态上多一个小麦克风：麦克风开着，屏幕上就一定看得到麦克风钮（规格第 6 节“对话”）。
        let voice = voiceBadge(m)
        if let c = m.confirm { return with(voice, confirm(c, now)) }
        if let f = m.fail { return with(voice, failed(f)) }
        if let vf = m.voice.failure { return voiceFailed(vf) }
        // 藏起来了，又没有事要你处理：只有“已隐藏”这一句，麦克风还没关上的话，钮还在。
        if m.hidden, !m.needsUser { return with(voice, hidden(m)) }
        if m.stoppedAt != nil { return with(voice, stopped()) }
        if let l = m.listening, l.summonedLocally || m.session == .listening { return listening(l, m) }
        // 你在说话，或者刚说完：一定是对话条，看得到自己的话，哪怕事情正在做（规格第 6 节“边说边做”）。
        if m.talkHoldsBar { return conversation(m) }
        if !m.displayedSession.isTaskActive {
            // 对话开着、手上没有事在做：对话条，不回待命的小圆片。
            // 只听不说时，那一行空着（或者静音了）就缩成一颗小胶囊。
            if m.voice.isOpen { return m.voice.local && (m.voice.line.isEmpty || m.voice.effectiveMuted) ? ear(m) : conversation(m) }
            if m.voice.isEnded { return voiceEnded(m) }
        }
        if let n = m.notice, !m.displayedSession.isTaskActive { return notice(n) }

        switch m.displayedSession {
        case .idle, .listening:
            return idle(m)
        case .planning:
            return with(voice, status(.planning, title: stepTitle(m)))
        case .acting:
            return with(voice, m.mode == .guide ? guiding(m) : status(.acting, title: stepTitle(m)))
        case .yielded:
            return with(voice, yielded(m))
        case .stopped:
            return with(voice, stopped())
        }
    }

    // MARK: 对话

    /// 对话开着时麦克风（和屏幕钮）的样子；没开着为 nil。
    static func voiceBadge(_ m: ShellModel) -> BarScene.Voice? {
        guard let mic = m.voice.mic else { return nil }
        return BarScene.Voice(mic: mic, thinking: m.voice.thinkingSince != nil, reconnecting: m.voice.isReconnecting, screen: m.voice.screenLook,
                              quiet: !m.voice.local && m.voice.effectiveQuiet, local: m.voice.local)
    }

    /// 麦克风钮：点一下静音，再点恢复。暂时不听时点它是“我要说话”（发 unmute，由主机决定打不打断它）。
    static func micAction(_ v: BarScene.Voice) -> BarScene.Action {
        let id: BarAction = v.mic == .muted || v.mic == .gated ? .unmuteVoice : .muteVoice
        return BarScene.Action(id: id, label: Copy.micButton, role: .icon, accessibilityLabel: Copy.micLabel(v.mic))
    }

    /// 屏幕钮：在看（或暂时没在看）时点它就不给它看了，没在看时点它恢复。
    static func screenAction(_ screen: BarScene.Voice.Screen) -> BarScene.Action {
        BarScene.Action(id: screen == .off ? .screenOn : .screenOff, label: Copy.screenButton, role: .icon, accessibilityLabel: Copy.screenLabel(screen))
    }

    /// 对话的几个小圆钮，从左到右：屏幕钮（能看屏幕时才有）、麦克风钮。
    static func voiceActions(_ v: BarScene.Voice) -> [BarScene.Action] {
        (v.screen.map { [screenAction($0)] } ?? []) + [micAction(v)]
    }

    static var endTalkAction: BarScene.Action { BarScene.Action(id: .endVoice, label: Copy.endTalk, role: .icon) }

    /// “⋯”：设置、隐藏、退出都在它的菜单里（CapsuleMenu）。
    static var moreAction: BarScene.Action { BarScene.Action(id: .more, label: Copy.more, role: .icon) }

    /// 给一个形态加上小麦克风（和小屏幕）：有停止钮时放在它左边，没有时放在最右边（卡片上画在右上角，顺序不影响位置）。
    static func with(_ voice: BarScene.Voice?, _ scene: BarScene) -> BarScene {
        guard let voice else { return scene }
        var s = scene
        s.voice = voice
        let extra = voiceActions(voice)
        if let i = s.actions.firstIndex(where: { $0.id == .stop }) { s.actions.insert(contentsOf: extra, at: i) } else { s.actions += extra }
        return s
    }

    /// 对话条（和对话开着时的输入条）右边的钮：最右边那个，手上有事在做是停止，没有事是“⋯”。
    /// 没有事的时候“⋯”左边还有结束对话；只听不说时没有：不想让它听就点麦克风静音。
    static func rightmostActions(_ m: ShellModel) -> [BarScene.Action] { m.working ? [stopAction] : (m.voice.local ? [] : [endTalkAction]) + [moreAction] }

    /// 整个胶囊就是一个钮：点一下打开输入。
    static func openAction(_ m: ShellModel) -> BarScene.Action {
        BarScene.Action(id: .summon, label: m.hotkeyDisplay, role: .surface, accessibilityLabel: Copy.openInput(m.hotkeyDisplay))
    }

    /// 只听不说时的小胶囊。点麦克风静音，点“⋯”出菜单；点别处和待命的胶囊一样，打开输入。静音时点别处是恢复。
    static func ear(_ m: ShellModel) -> BarScene {
        let v = voiceBadge(m) ?? BarScene.Voice(mic: .connecting, local: true)
        return BarScene(kind: .ear, tone: .normal, actions: [micAction(v), moreAction] + (v.mic == .muted ? [] : [openAction(m)]),
                        accessibilityLabel: v.mic == .muted ? Copy.talkMuted : v.mic == .connecting ? Copy.talkConnecting : Copy.talkListening, voice: v)
    }

    static func conversation(_ m: ShellModel) -> BarScene {
        let v = voiceBadge(m) ?? BarScene.Voice(mic: .connecting)
        let line = m.voice.line
        let placeholder: String?
        switch v.mic {
        case .muted: placeholder = Copy.talkMuted
        case .connecting: placeholder = line.isEmpty ? Copy.talkConnecting : nil
        case .gated: placeholder = line.isEmpty ? Copy.talkGated : nil
        case .live, .off: placeholder = line.isEmpty ? Copy.talkListening : nil
        }
        let talk = BarScene.Talk(finalText: line.finalText, partialText: line.partialText, placeholder: placeholder, serial: line.serial,
                                 doneEnd: line.doneEnd, heardEnd: line.heardEnd, ticks: line.ticks.filter { $0.end != nil }, finished: line.finished)
        return BarScene(kind: .conversation, tone: .normal, title: placeholder ?? line.text, actions: voiceActions(v) + rightmostActions(m),
                        accessibilityLabel: placeholder ?? Copy.youSaid(line.text, doneClauses: line.doneClauses, allDone: line.allDone),
                        voice: v, talk: talk, working: m.working)
    }

    /// 开始对话的麦克风钮：在输入条上，也在“已聆听 30 分钟”那张卡上。
    static func startTalkAction(_ m: ShellModel) -> BarScene.Action {
        BarScene.Action(id: .startVoice, label: Copy.micButton, role: .icon, accessibilityLabel: Copy.startTalkLabel(m.hotkeyDisplay))
    }

    /// 满三十分钟停下的不是出错，和平常结束一个颜色，只多一句为什么停，和接着听要点的那个麦克风。
    static func voiceEnded(_ m: ShellModel) -> BarScene {
        guard m.voice.timeUp else { return BarScene(kind: .voiceEnded, tone: .stopped, title: Copy.talkEnded) }
        return BarScene(kind: .voiceEnded, tone: .stopped, title: Copy.talkTimeUp, subtitle: Copy.talkTimeUpDetail, actions: [startTalkAction(m)])
    }

    static func voiceFailed(_ f: VoiceFailure) -> BarScene {
        let (title, detail) = Copy.voiceFailure(f.code)
        switch f.kind {
        case .microphone:
            return settingsCard(title: title, detail: detail, open: .openMicSettings, dismiss: .dismissVoice)
        case .connection:
            return BarScene(kind: .voiceFailed, tone: .caution, title: title, subtitle: detail,
                            actions: [BarScene.Action(id: .retryVoice, label: Copy.retry, role: .primary, shortcut: "↩"),
                                      BarScene.Action(id: .dismissVoice, label: Copy.cancel, role: .secondary, shortcut: "esc")])
        case .settings:
            return settingsCard(title: title, detail: detail, open: .openAppSettings, label: Copy.openAppSettings, dismiss: .dismissVoice)
        case .dismissOnly:
            return BarScene(kind: .voiceFailed, tone: .caution, title: title, subtitle: f.code == .earMissing ? Copy.earMissingElsewhere : Copy.earUnsupportedElsewhere,
                            actions: [BarScene.Action(id: .dismissVoice, label: Copy.close, role: .secondary, shortcut: "esc")])
        }
    }

    /// 要你去设置里开点什么、补点什么的卡片：说清缺什么，一个“打开系统设置”（或“打开设置”）、一个“取消”。
    /// 用不了麦克风、没装语音组件、缺系统权限停下时都是这一张，只有字和按钮做的事不一样。
    static func settingsCard(title: String, detail: String?, open: BarAction, label: String = Copy.openSettings, dismiss: BarAction) -> BarScene {
        BarScene(kind: .voiceFailed, tone: .caution, title: title, subtitle: detail,
                 actions: [BarScene.Action(id: open, label: label, role: .primary, shortcut: "↩"),
                           BarScene.Action(id: dismiss, label: Copy.cancel, role: .secondary, shortcut: "esc")])
    }

    static var stopAction: BarScene.Action { BarScene.Action(id: .stop, label: Copy.stop, role: .destructiveIcon) }

    static func stepTitle(_ m: ShellModel) -> String {
        m.stepTitle ?? Copy.planningTitle
    }

    static func idle(_ m: ShellModel) -> BarScene {
        BarScene(kind: .idle, tone: .idle, actions: [moreAction, openAction(m)], accessibilityLabel: Copy.idleLabel(m.hotkeyDisplay))
    }

    static func hidden(_ m: ShellModel) -> BarScene {
        BarScene(kind: .hidden, tone: .stopped, title: Copy.hiddenNotice(m.hotkeyWorks ? m.hotkeyDisplay : nil), working: m.working)
    }

    static func notice(_ n: HotkeyNotice) -> BarScene {
        var actions: [BarScene.Action] = []
        if let s = n.suggestion { actions.append(BarScene.Action(id: .useSuggestedHotkey, label: Copy.useHotkey(s), role: .primary)) }
        actions.append(BarScene.Action(id: .keepHotkey, label: actions.isEmpty ? Copy.close : Copy.cancel, role: .secondary))
        return BarScene(kind: .notice, tone: .caution, title: Copy.hotkeyConflictTitle(n.shortcut),
                        subtitle: n.reasons.joined(separator: "；") + "。", actions: actions)
    }

    static func listening(_ l: ListeningModel, _ m: ShellModel) -> BarScene {
        // 它在等你回答时胶囊没有键盘：↩ 不起作用，占位文字写的是怎么接着说（点一下，或按召唤键）。
        let scene = BarScene.Listening(
            text: l.text,
            placeholder: !l.summonedLocally ? Copy.placeholderReply(m.hotkeyDisplay) : l.mode == .act ? Copy.placeholderAct : Copy.placeholderGuide)
        var actions = [BarScene.Action(id: .submitIntent, label: Copy.start, role: .primary, shortcut: "↩")]
        let talking = voiceBadge(m)
        if let talking {
            // 对话开着时按召唤键：对话条的那一行变成输入框，屏幕钮、麦克风钮和右边的钮留着，麦克风不关。
            actions += voiceActions(talking) + rightmostActions(m)
        } else {
            // 接了语音模型时，召唤出来的输入条上开始钮左边多一个麦克风钮。
            if m.voice.available, l.summonedLocally { actions.append(startTalkAction(m)) }
            if !m.working { actions.append(moreAction) }
        }
        return BarScene(kind: .listening, tone: .normal, title: l.text.isEmpty ? nil : l.text, actions: actions, listening: scene,
                        accessibilityLabel: !l.summonedLocally ? Copy.awaitingReply : scene.placeholder,
                        voice: talking)
    }

    static func status(_ kind: BarScene.Kind, title: String) -> BarScene {
        BarScene(kind: kind, tone: .normal, title: title, actions: [stopAction])
    }

    /// 指给你看：和平常的状态条一样，最右边是停止，左边多一个“执行”。
    static func guiding(_ m: ShellModel) -> BarScene {
        let goal = m.lastIntentText ?? Copy.stripDoing(stepTitle(m))
        return BarScene(kind: .guiding, tone: .normal, title: Copy.guideTitle(goal),
                        actions: [BarScene.Action(id: .switchToAct, label: Copy.switchToAct, role: .secondary), stopAction])
    }

    static func confirm(_ c: ConfirmModel, _ now: Double) -> BarScene {
        let pending = c.isPending
        let subtitle = switch c.phase {
        case .pending: c.reason
        case .answered(let decision): decision == .approve ? Copy.confirmApproved : Copy.confirmDenied
        case .expired: Copy.confirmExpired
        }
        let actions = [
            BarScene.Action(id: .approve, label: c.approveLabel, role: .primary, shortcut: "↩", enabled: pending),
            BarScene.Action(id: .deny, label: c.denyLabel, role: .secondary, shortcut: "esc", enabled: pending),
        ]
        return BarScene(kind: .confirming, tone: .confirm, title: c.title, subtitle: subtitle, actions: actions, facts: c.facts,
                        hint: pending ? Copy.confirmHint(verb: c.approveLabel) : nil, countdown: c.phase == .expired ? 0 : c.countdown.fraction(at: now),
                        accessibilityLabel: Copy.joined([c.title, subtitle] + c.facts.map { Copy.joined([$0.label, $0.value]) }))
    }

    static func yielded(_ m: ShellModel) -> BarScene {
        // 停下不是因为你碰了窗口：第一句写发生了什么，后面写下一步做什么（有第二行，所以画成卡片）。
        let (title, detail) = m.pauseMessage.map(Copy.pauseParts) ?? (Copy.yieldedTitle, nil)
        // 缺系统权限、缺的要在我们自己的设置里补（例如密钥）：点“继续”没有用，去打开才有用。
        if m.pauseForPermission { return settingsCard(title: title, detail: detail, open: .openPermissionSettings, dismiss: .end) }
        if m.pausePage != nil { return settingsCard(title: title, detail: detail, open: .openAppSettings, label: Copy.openAppSettings, dismiss: .end) }
        return BarScene(kind: .yielded, tone: .released, title: title, subtitle: detail,
                        actions: [BarScene.Action(id: .resume, label: Copy.resume, role: .primary, shortcut: "↩"),
                                  BarScene.Action(id: .end, label: Copy.stop, role: .secondary)])
    }

    static func failed(_ message: String) -> BarScene {
        BarScene(kind: .failed, tone: .caution, title: message,
                 actions: [BarScene.Action(id: .dismiss, label: Copy.close, role: .secondary, shortcut: "esc")])
    }

    static func stopped() -> BarScene {
        BarScene(kind: .stopped, tone: .stopped, title: Copy.stoppedTitle)
    }
}
