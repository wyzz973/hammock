import CoreGraphics
import Foundation

// 状态机进出的东西：能点的钮、事件、副作用、计时器，和界面上几样小东西的内容。状态和怎么变在 ShellModel.swift。

/// 胶囊上可以点的东西。
public enum BarAction: String, Sendable, CaseIterable, Equatable {
    case summon
    case stop
    /// 让出时的两个按钮。
    case resume, end
    /// 缺系统权限停下时的主按钮，代替“继续”（另一个“取消”就是 end）。
    case openPermissionSettings
    case approve, deny
    /// 指给你看时的“执行”。
    case switchToAct
    case useSuggestedHotkey, keepHotkey
    /// 输入框旁边的开始钮（和回车一样）。
    case submitIntent
    /// 做不到卡片上的“关闭”。
    case dismiss
    /// 对话：输入条上的麦克风钮（开始对话）、麦克风钮静音和恢复、结束钮。
    case startVoice, muteVoice, unmuteVoice, endVoice
    /// 对话出错的卡片：没接通的重试、用不了麦克风的打开系统设置，和每张卡上的取消（没有能做的那张上是关闭）。
    case retryVoice, openMicSettings, dismissVoice
    /// 打开我们自己的设置：没装听写、没填密钥这类。去哪一页看是哪张卡片。
    case openAppSettings
    /// 屏幕钮：给它看屏幕、不给它看。
    case screenOn, screenOff
    /// 光珠：让它安静、让它说话。
    case quietOn, quietOff
    /// “⋯”：弹出菜单（CapsuleMenu）。手上有事时这个位置是停止。
    case more

    /// 会让它继续动手的按钮，不接受别的进程合成的输入（它自己发出的点击和按键不能触发）。
    /// 会打开麦克风或给它看屏幕的（开始聆听、取消静音、重试、读取屏幕）也一样：别的进程不能替你打开。
    /// 打开系统设置去给权限的、打开我们自己的设置的、弹出菜单的也是。
    /// 静音、不给它看、结束往安全的方向，谁按都算；让它安静还是说话，不影响它动手，也不打开什么。
    public var requiresHumanInput: Bool {
        switch self {
        case .approve, .deny, .resume, .switchToAct, .useSuggestedHotkey, .submitIntent: true
        case .startVoice, .unmuteVoice, .retryVoice, .openMicSettings, .screenOn, .openPermissionSettings, .openAppSettings, .more: true
        default: false
        }
    }

    /// 胶囊上有几个钮会换用处而不换地方：停止和更多、静音和恢复、不给它看和恢复、让它安静和让它说话。这里给出代表那个钮的一个编号。
    /// 键盘焦点、读屏的元素跟着钮走，不跟着它此刻的用处走：钮上的图标换了，焦点还在它上面。
    public var button: BarAction {
        switch self {
        case .stop: .more
        case .unmuteVoice: .muteVoice
        case .screenOff: .screenOn
        case .quietOff: .quietOn
        default: self
        }
    }
}

public struct ListeningModel: Sendable, Equatable {
    public var text = ""
    public var mode: IntentMode = .act
    /// 用户按召唤键（或点待命的胶囊）打开的；主机自己切到聆听的为 false。
    public var summonedLocally: Bool
    /// 召唤时是不是已经有事在做。
    public var taskWasRunning: Bool

    public init(summonedLocally: Bool, taskWasRunning: Bool, mode: IntentMode = .act) {
        self.summonedLocally = summonedLocally
        self.taskWasRunning = taskWasRunning
        self.mode = mode
    }

    /// 回车时发出去的文字。
    public var typed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// 气泡：它说的话，逐字出现，最后一个字出现 4 秒后消失；来了新的话，旧的立刻让位。
public struct CaptionModel: Sendable, Equatable {
    /// 每来一句新的话加一；同一句往后长（流式）时不变。
    public var id: Int
    public var text: String
    public var final: Bool
    /// 它正在念，或者念过了。不念的气泡要大一些、留久一些，让你一次读完。
    public var spoken: Bool
    /// 宽一些的气泡：只听不说，或者已经动过手了，它要说的全在这儿。
    public var wide: Bool
    /// 这一句开始逐字出现的时刻。
    public var startedAt: Double

    public init(id: Int, text: String, final: Bool, spoken: Bool = false, wide: Bool = false, startedAt: Double) {
        self.id = id
        self.text = text
        self.final = final
        self.spoken = spoken
        self.wide = wide
        self.startedAt = startedAt
    }

    /// 最后一个字出现的时刻。
    public func typedAt(interval: Double) -> Double {
        startedAt + Double(text.count) * interval
    }

    /// 到 `now` 为止该显示几个字。
    public func visibleCount(at now: Double, interval: Double) -> Int {
        guard interval > 0 else { return text.count }
        return min(text.count, max(0, Int(((now - startedAt) / interval).rounded(.down)) + 1))
    }
}

public struct HotkeyNotice: Sendable, Equatable {
    public var shortcut: String
    public var reasons: [String]
    public var suggestion: String?
    public var suggestionConfig: String?

    public init(shortcut: String, reasons: [String], suggestion: String?, suggestionConfig: String?) {
        self.shortcut = shortcut
        self.reasons = reasons
        self.suggestion = suggestion
        self.suggestionConfig = suggestionConfig
    }
}

public enum TimerID: Hashable, Sendable {
    case stoppedDismiss
    case confirmExpire(String)
    case confirmLinger(String)
    case noticeDismiss
    case optimisticTimeout
    case captionDismiss(Int)
    /// 它在等你回答，太久没有动静（见 Behavior.replyTimeout）。
    case replyTimeout
    /// 发出 voice start 之后一直没有回音（见 Behavior.voiceConnectTimeout）。
    case voiceConnectTimeout
    /// “对话已结束”（或者“已聆听 30 分钟”）显示完了。
    case voiceEndedDismiss
    /// 先行显示的静音一直没等到主机确认。
    case voiceMuteSettle
    /// 先行显示的“看不看屏幕”一直没等到主机确认。
    case voiceScreenSettle
    /// 先行显示的“不出声”一直没等到主机确认。
    case voiceQuietSettle
    /// 光珠“在想”转得够久了。
    case voiceThinking
    /// 你说完 2 秒了（或者说到一半很久没有动静）：不再因为你在说话而保持对话条。
    case talkHold
    /// 在对话条上就做完了，那一行停够了，淡掉。带着是第几句：换成下一句之后到点的不算。
    case talkFade(Int)
    /// 画在屏幕上的东西到点了：该化掉，或者已经化完了。
    case ink
    /// 光珠上的勾停够了。
    case tickDismiss
    /// “已隐藏”那一句写够了，胶囊淡出。
    case hideDismiss
}

/// 它要用你的真鼠标做一下什么：走到哪、多久走到。外壳据此给真鼠标镀一层光，光的位置还是每一帧读真的。
public struct RealPointer: Sendable, Equatable {
    /// 屏幕点坐标。
    public var point: CGPoint
    public var gesture: PointerGesture
    /// 多久走到；走到了才按下。
    public var seconds: Double
    /// 要点的控件（屏幕点坐标）；不知道就没有。
    public var rect: CGRect?

    public init(point: CGPoint, gesture: PointerGesture, seconds: Double, rect: CGRect? = nil) {
        self.point = point
        self.gesture = gesture
        self.seconds = seconds
        self.rect = rect
    }

    /// 要给它让开的地方。一个控件看整块；高过这个数的是一整片（网页、文档），让也让不开，只看点下去的那儿。
    public static let tallest: CGFloat = 160
    public var area: CGRect {
        if let rect, rect.height <= Self.tallest { return rect }
        return CGRect(origin: point, size: .zero)
    }
}

/// 胶囊该在哪块屏上。
public enum CapsulePlace: Sendable, Equatable {
    /// 系统的显示器编号。
    case display(UInt32)
    /// 这个点（屏幕点坐标）所在的那块屏。
    case point(CGPoint)
}

public enum ShellEvent: Sendable, Equatable {
    case inbound(InboundMessage, at: Double)
    case summon(at: Double)
    case inputChanged(String)
    case submit(at: Double)
    case cancel(at: Double)
    case toggleMode
    case action(BarAction, origin: InputOrigin, at: Double)
    case timer(TimerID, at: Double)
    case hotkeyConflict(HotkeyNotice?, at: Double)
    /// works 是登记上了没有：没登记上的，不能叫用户去按它。
    case hotkeyApplied(Shortcut, works: Bool = true)
    /// 用户把键盘交给胶囊（点了胶囊，或者确认卡在等时按了召唤键）。
    case focusCapsule(at: Double)
    /// 胶囊交出键盘（按了 esc，或者用户点走了）。
    case releaseFocus
    /// 在胶囊上右键、按住 Control 点，或者读屏要菜单。
    case openMenu(origin: InputOrigin, at: Double)
    /// 菜单里选了一项。
    case command(CapsuleCommand, origin: InputOrigin, at: Double)
}

extension ShellEvent {
    /// 这件事发生的时刻；不带时刻的（改输入框里的字这类）为 nil。
    public var time: Double? {
        switch self {
        case .inbound(_, let t), .action(_, _, let t), .timer(_, let t), .hotkeyConflict(_, let t): t
        case .summon(let t), .submit(let t), .cancel(let t), .focusCapsule(let t), .openMenu(_, let t), .command(_, _, let t): t
        case .inputChanged, .toggleMode, .hotkeyApplied, .releaseFocus: nil
        }
    }
}

public enum ShellEffect: Sendable, Equatable {
    case send(OutboundMessage)
    case announce(String)
    case schedule(TimerID, at: Double)
    case cancel(TimerID)
    /// 真鼠标要动了：光跟上去。
    case glow(RealPointer)
    /// 它停手了、让出了、在等你：光熄掉。
    case glowOff
    /// 胶囊去这块屏的顶部；本来就在那儿就不动。
    case place(CapsulePlace)
    case applyHotkey(config: String)
    case log(String)
    /// 打开系统设置的“隐私与安全性 → 麦克风”。只在用户点了“打开系统设置”时出现。
    case openMicrophoneSettings
    /// 设置窗口改的召唤键、动画：换上、存好。
    case applyPrefs(PrefsMessage)
    /// 弹出胶囊的菜单。
    case showMenu(CapsuleMenu)
    /// 打开输入，和按了召唤键一样。
    case openInput
}

extension SessionState {
    /// 有事在做（胶囊上应该看到进度和停止按钮）。
    public var isTaskActive: Bool {
        switch self {
        case .planning, .acting, .yielded: true
        case .idle, .listening, .stopped: false
        }
    }
}

/// 点胶囊时的三种去向。
public enum CapsuleClick: Sendable, Equatable {
    /// 输入条是你召唤出来的：把键盘和光标放回输入框。
    case focusInput
    /// 它在等你回答：打开输入、拿到键盘，和按召唤键一样。
    case openReply
    /// 其余情况：有东西可以用键盘操作时，把键盘交给胶囊（见 focusCapsule）。
    case grantKeyboard
}
