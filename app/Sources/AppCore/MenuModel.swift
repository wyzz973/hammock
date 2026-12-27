import Foundation

/// 菜单栏图标和它的菜单写什么，只由“主机怎么样了、对话怎么样了、胶囊藏没藏”决定。
/// 状态那一行不自己写：和设置窗口左下角是同一句，由界面那边给（AppUI 的 Standing）。
public struct MenuModel: Equatable, Sendable {
    public enum Action: String, Sendable { case mute, unmute, start }
    /// 状态说的那件事，下面那一行去哪儿处理。
    public enum Fix: Equatable, Sendable { case onboarding, move, microphoneSettings, settings(SettingsPage), retry }

    /// 头一行，点不了。图标上的提示也写它。
    public var status: String
    /// nil：这会儿没有麦克风可开可关。
    public var action: Action?
    /// nil：没有事要用户去处理。
    public var fix: Fix?
    /// 图标上要不要加一个小点：起不来，或者有事要用户去处理。
    public var alert: Bool
    /// 主机在跑：胶囊起来了，点击精度测试开得了。
    public var running = false
    /// 胶囊藏着。
    public var hidden = false

    /// 下面几个是各行的字，nil 就没有那一行。
    public var remedy: String? {
        switch fix {
        case nil: nil
        case .onboarding: "继续设置…"
        case .move: Place.move
        case .microphoneSettings: "打开系统设置…"
        case .settings(.model): "连接模型…"
        case .settings(.voice): "打开语音设置…"
        case .settings: "打开设置…"
        case .retry: "重试"
        }
    }
    public var toggle: String? {
        switch action {
        case nil: nil
        case .mute: "静音"
        case .unmute: "取消静音"
        case .start: "开始聆听"
        }
    }
    public var capsule: String? { hidden ? "显示胶囊" : running ? "隐藏胶囊" : nil }
    /// 还没有模型的，上面那一行就是去连接它，不再有“更换”。
    public var model: String? { hasSettings && fix != .settings(.model) ? "更换模型…" : nil }
    /// 引导没走完、放的地方用不了，都要先做完那一件，设置还打不开。
    public var hasSettings: Bool { fix != .onboarding && fix != .move }

    /// status 是 nil：引导还没走完，主机没起。mustMove：放的地方用不了，挪走之前主机不会起。
    /// title 是主机起来以后的那一句，page 是该去设置的哪一页处理；没有事要处理的是 nil。
    public init(status host: Supervisor.Status?, voice: VoiceStatus?, title: String, page: SettingsPage? = nil, mustMove: Bool = false) {
        (status, alert) = (title, false)
        if mustMove { (status, fix, alert) = ("无法在此位置运行", .move, true); return }
        switch host {
        case nil: (status, fix) = ("设置未完成", .onboarding); return
        case .starting, .stopped, .yielding: return
        case .waiting:
            if host?.isDown == true { (fix, alert) = (.retry, true) }
            return
        case .ready: running = true
        }
        if let voice, voice.available, voice.state != "connecting" {
            action = voice.state != "live" ? .start : voice.muted ? .unmute : .mute
        }
        guard let page else { return }
        // 麦克风的权限在系统设置里开，直接带他去那儿，不在我们的窗口里绕一圈
        (fix, alert) = (page == .access ? .microphoneSettings : .settings(page), true)
    }
}
