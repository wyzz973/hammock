import AppCore
import Foundation

/// 一件没做成的事：发生了什么，下一步做什么。所有出错代号的话都在这个文件里，别处不另写。
public struct Trouble: Error, Equatable, Sendable {
    /// 发生了什么，一句。
    public var what: String
    /// 下一步做什么；他自己取消的没有。
    public var next: String?
    /// 坏的是哪个文件：旁边给一个“在访达中显示”。
    public var file: URL?

    /// 一行写完：“密钥无效。从 OpenAI 重新复制完整密钥”。
    public var line: String { next.map { "\(what)。\($0)" } ?? what }

    init(_ what: String, _ next: String? = nil) {
        self.what = what
        self.next = next
    }

    /// 设置命令说的。who 是哪个服务商；own：是他自己填地址的，没有网页可回；proxied：正走着系统代理；message 是那边的原话，只有说不清的才用得上；path 是坏了的那个文件。
    public init(_ code: SettingsCode, who: String? = nil, own: Bool = false, proxied: Bool = false, message: String = "", path: String? = nil) {
        let them = who ?? "服务商"
        self = switch code {
        case .noKey where own: Trouble("此服务需要 API 密钥", "输入密钥后重试")
        case .badKey where own: Trouble("密钥无效", "检查密钥是否完整")
        case .noAccess where own: Trouble("密钥无权使用此模型", "更换模型或密钥")
        case .offline where own: Trouble("无法连接 \(them)", "检查服务是否运行，地址是否正确")
        case .noKey: Trouble("缺少 \(them) 的 API 密钥", "输入密钥后重试")
        case .badKey: Trouble("密钥无效", "从 \(them) 重新复制完整密钥")
        case .noMoney: Trouble("\(them) 额度已用尽", "充值或更换服务商")
        case .region: Trouble("\(them) 不支持当前地区", "更换服务商")
        case .noAccess: Trouble("密钥无权使用此模型", "在 \(them) 开通，或更换模型")
        case .noModel: Trouble("找不到此模型", "检查名称，或从列表中选择")
        case .tooLong: Trouble("内容超出模型上限", "更换支持更长内容的模型")
        case .noVision: Trouble("此模型不支持图像", "更换支持图像的模型")
        case .noWords: Trouble("未识别到语音", "重试，或更换服务商")
        case .noTask: Trouble("已识别语音，但未收到指令", "重试，或更换模型")
        case .earMissing: Trouble("缺少语音组件", "下载后可用")
        case .earUnsupported: Trouble("本机识别不可用", "更换语言，或使用键盘输入")
        // 系统代理的地址是启动时读的，改了要重新打开
        case .offline where proxied: Trouble("无法连接 \(them)", "检查代理，然后重新打开应用")
        case .offline: Trouble("无法连接 \(them)", "检查网络，或打开“\(Wording.proxy)”")
        case .certificate: Trouble("\(them) 的证书不受信任", "打开“\(Wording.certificates)”后重试")
        case .slow: Trouble("\(them) 响应超时", "稍后重试，或更换服务商")
        case .busy: Trouble("\(them) 繁忙", "一分钟后重试")
        case .down: Trouble("\(who.map { "\($0) " } ?? "")服务异常", "稍后重试，或更换服务商")
        case .refused: Trouble("\(them) 拒绝了此请求", "更换说法或模型")
        case .settingsBroken: Trouble("\(path.map { "文件 \(Wording.place($0)) " } ?? "设置文件")已损坏，未保存更改", "修复该文件，或在“关于”中还原")
        case .notSaved: Trouble("未能保存", "检查磁盘空间和文件夹权限")
        case .inUse: Trouble("正在使用，无法移除", "先选择其他模型")
        case .cancelled: Trouble("已取消")
        case .badRequest where !message.isEmpty: Trouble(said: message)
        case .badRequest: Trouble("\(them) 无法处理此请求", "检查地址和模型名称")
        case .unknown: Trouble("操作未完成", "请重试")
        }
        (what, next, file) = (what.snug, next?.snug, path.map { URL(fileURLWithPath: $0) })
    }

    /// 设置命令的原话，写法一样：句号前面是发生了什么，后面是下一步。没写下一步的，都是填的东西不对。
    private init(said message: String) {
        let parts = message.split(separator: "。", maxSplits: 1).map(String.init)
        self.init(parts.first ?? message, parts.count > 1 ? parts[1].trimmingCharacters(in: ["。"]) : "修改后重试")
    }

    /// 做设置里的事时抛出来的任何错。
    public init(_ error: any Error, who: String? = nil, own: Bool = false, proxied: Bool = false) {
        self = switch error {
        case let trouble as Trouble: trouble
        case SettingsClient.Failure.refused(let code, let message, let path): Trouble(code, who: who, own: own, proxied: proxied, message: message, path: path)
        case is CancellationError: Trouble(.cancelled)
        default: Trouble(.unknown)
        }
    }

    /// 语音那边报上来的（VoiceStatus.code）。who 是现在用着的服务商，own 是他自己填地址的。
    public init(voice code: String?, who: String? = nil, own: Bool = false, proxied: Bool = false) {
        self = switch code {
        case "mic_denied": Trouble("麦克风未授权", "在“权限”中授权")
        case "mic_unavailable": Trouble("麦克风不可用", "检查连接，或退出占用麦克风的应用")
        case "connect": Trouble("语音连接失败", "检查网络后，再次点按麦克风")
        case "dropped": Trouble("语音连接中断", "再次点按胶囊上的麦克风")
        case "audio": Trouble("音频出错", "再次点按麦克风，或重新打开应用")
        default:
            // 服务商怎么了、本机识别怎么了，和设置命令用的是同一套代号
            if let code = code.flatMap(SettingsCode.init(rawValue:)) { Trouble(code, who: who, own: own, proxied: proxied) } else { Trouble("语音已断开", "再次点按胶囊上的麦克风") }
        }
    }

    /// 听和说的那一半没起来。
    static let noVoice = Trouble("语音未启动", "请重试，或重新打开应用")
    /// 设置里写着的那个语音模型，已经没有这一个了。
    static func gone(_ name: String) -> Trouble { Trouble("找不到语音模型“\(name)”", "请重新选择") }
    /// 密钥填了，差这个服务商另外要的那一格。
    static func lacking(_ field: String) -> Trouble { Trouble("缺少 \(field)".snug, "填写后可用") }

    // 引导里没有代号的几样
    static let noMicrophone = Trouble("未检测到麦克风", "请连接设备")
    static let faint = Trouble("声音太小", "请靠近麦克风，或更换设备")
    static let micRestricted = Trouble("管理员已禁用麦克风", "可使用键盘输入")
    static let notToldYet = Trouble("无法确认授权状态", "如已开启，请点按“跳过”")
    static let onlySomeApps = Trouble("仅授权了部分应用", "请移除后重新添加，选择“绕过系统保护”")

    /// 引导里还没有设置窗口：叫他去那边哪一页的，换成眼前做得到的。引导里显示的都过这一道。
    /// fix：底下跟着一个替他打开开关的按钮（SettingsStatus.remedy），不用再说打开什么。
    func inGuide(fix: Bool = false) -> Trouble {
        let here: String? = switch next {
        case Trouble(.offline).next: fix ? "检查网络" : "检查网络后重试"
        case Trouble(.certificate).next: fix ? nil : "更换网络后重试"
        case Trouble(.settingsBroken).next: "修复该文件后重试"
        case Trouble(voice: "mic_denied").next: "在系统设置中授权，然后重新打开应用"
        case Trouble(.earUnsupported).next: "请选择“实时语音”"
        default: next
        }
        var trouble = self
        trouble.next = here
        return trouble
    }

    // 没有代号的几件，都是设置窗口自己做的事

    /// 外壳去登记，系统没让：别的应用先占了。
    static func taken(_ key: SummonKey) -> Trouble { Trouble("\(key.shown) 已被其他应用占用", "更换组合键") }
    static let motionNotSaved = Trouble("未能更改“减少动画”", Trouble(.unknown).next)
    static let login = Trouble("未能更改“登录时启动”", "在系统设置的“登录项与扩展”中更改")
    static func nameless(_ app: String) -> Trouble { Trouble("无法隐藏“\(app)”，该应用缺少标识符", "使用前请先退出该应用") }
    static let updates = Trouble("检查更新失败", "检查网络后重试")
    static let ear = Trouble("语音组件下载失败", "检查网络和磁盘空间后重试")

    /// 语音那边会报的（host/voice/front/errors.mjs）。
    static let voiceCodes = ["mic_denied", "mic_unavailable", "ear_missing", "ear_unsupported", "connect", "dropped", "audio",
                             "no_key", "bad_key", "no_money", "region", "no_access", "no_model", "busy", "offline", "certificate", "down"]
}
