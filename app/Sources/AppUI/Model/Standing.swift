import AppCore
import Foundation

/// 现在的状态，用的是谁：设置窗口左下角那两行，菜单栏里状态那一行写的也是头一句。少了哪一样、哪一页要处理，也在这儿定。
public struct Standing: Equatable, Sendable {
    public var title: String
    public var detail: String
    /// 光珠亮着：正在聆听，说了也有模型来执行。
    public var lit: Bool
    /// 标题说的那件事，到哪一页去看、去改；用不着他管的是 nil。
    public var page: SettingsPage?
    /// 侧栏上要点一个小点的页。
    public var attention: Set<SettingsPage> = []

    package init(title: String, detail: String, lit: Bool = true, attention: Set<SettingsPage> = [], page: SettingsPage? = nil) {
        self.title = title
        self.detail = detail
        self.lit = lit
        self.page = page
        self.attention = attention
    }

    /// host 是 nil：主机没起。permissions 是 nil：问不到，就不乱说。
    public init(host: Supervisor.Status?, voice: VoiceStatus?, permissions: Permissions?, status: SettingsStatus?, on system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion) {
        (title, detail, lit) = ("正在启动…", Self.who(status), false)
        if let status {
            // 用不上：没有密钥，或者他挑的和主模型搭不到一起
            func lost(_ role: SettingsStatus.Role) -> Bool {
                if let id = role.using { return status.choice(id)?.ready != true }
                return role.value != nil && [.missing, .noKey, .noVision, .otherSpace].contains(role.why)
            }
            if !status.handsReady || [status.roles.careful, status.roles.standby].contains(where: lost) { attention.insert(.model) }
            // 没挑过的也会是 noKey：缺省想用的服务商没有密钥，用本机识别顶着。那不用他管
            if status.voice.value != nil, [.noKey, .unknown].contains(status.voice.why) { attention.insert(.voice) }
        }
        let missing = Self.missing(permissions, voice: status?.voice.mode, on: system)
        if !missing.isEmpty { attention.insert(.access) }
        // 他退了那一份才往下走，别的都先不用他管
        if host == .yielding { title = OldApp.waiting; return }
        if !missing.isEmpty {
            (title, detail, page) = ("需要授权", missing.count == 1 ? missing[0] : "\(missing.count) 项", .access) // 几个名字都写，那一小条放不下
            return
        }
        switch host {
        case nil: title = "未启动"
        case .starting, .yielding: break
        case .stopped: title = "正在退出…"
        // 偶尔掉一次不用吓人；连着几次才说失败
        case .waiting(_, let failures): (title, detail) = failures < 4 ? ("正在重新连接…", detail) : ("启动失败", "稍后自动重试")
        case .ready:
            (title, lit, page) = Self.hearing(voice, status)
            if let page { attention.insert(page) }
            // 听得见，可说了也没有模型来执行：先写这个，听得怎么样放到小字里
            if let status, !status.handsReady { (title, detail, lit, page) = (Self.unconnected, title, false, .model) }
        }
    }

    private static let unconnected = "未连接模型"

    /// 语音怎么样。
    private static func hearing(_ voice: VoiceStatus?, _ status: SettingsStatus?) -> (String, Bool, SettingsPage?) {
        guard let voice else { return ("正在启动…", false, nil) }
        guard voice.available else { return voice.reason == "disabled" ? ("仅文字输入", false, nil) : (Trouble.noVoice.what, false, .voice) }
        switch voice.state {
        case "connecting": return ("正在连接麦克风…", false, nil)
        case "live": return voice.muted ? ("已静音", false, nil) : ("正在聆听", true, nil)
        default:
            guard voice.reason == "error" else { return ("未聆听", false, nil) }
            return ((status?.trouble(voice.code) ?? Trouble(voice: voice.code)).what, false, voice.code == "mic_denied" ? .access : .voice)
        }
    }

    /// “DeepSeek，本机识别”。实时语音在前。
    private static func who(_ status: SettingsStatus?) -> String {
        guard let status else { return "" }
        let hands = status.handsReady ? status.choice(status.roles.hands.using).map(status.maker) : unconnected, voice = status.choice(status.voice.using)
        switch status.voice.mode {
        case .live: return [voice?.name, hands].compactMap { $0 }.joined(separator: "，")
        // 两样是同一个服务商的，写一遍
        case .ear: return [hands, voice.map { $0.id == SettingsStatus.onDevice ? $0.name : status.maker(of: $0) }].compactMap { $0 }.uniqued().joined(separator: "，")
        case .off, .unknown: return hands ?? ""
        }
    }

    /// 还没授权的几样，叫法跟着系统版本。
    private static func missing(_ permissions: Permissions?, voice: SettingsStatus.Voice.Mode?, on system: OperatingSystemVersion) -> [String] {
        guard let permissions else { return [] }
        let off = [(Permission.microphone, voice != .off && permissions.mic != .granted), (.screenRecording, !permissions.screenRecording), (.control, permissions.control != .all)]
        return off.filter(\.1).map { PermissionPage.of($0.0, on: system).name }
    }
}

extension MenuModel {
    /// 状态那一行和设置窗口左下角写的是同一句。settings 是 nil：还没问到，先不写是哪个服务商。
    public init(host: Supervisor.Status?, voice: VoiceStatus?, settings: SettingsStatus?, mustMove: Bool = false) {
        let now = Standing(host: host, voice: voice, permissions: nil, status: settings)
        self.init(status: host, voice: voice, title: now.title, page: now.page, mustMove: mustMove)
    }
}
