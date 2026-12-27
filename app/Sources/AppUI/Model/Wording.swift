import AppCore
import Foundation

/// 两扇窗共用的几句话，照 docs/dev/writing.md 写。只照现状说，不自己推断：什么发给谁，一律照 status.sees。
public enum Wording {
    /// 模型页最下面那一组和它的两个开关，出错的话里也会提到，名字只写在这儿。
    public static let network = "网络"
    public static let proxy = "使用系统代理"
    public static let certificates = "信任系统证书"

    /// 正在测试：现在在等哪一步。
    public static func trying(_ steps: [CheckStep], _ kind: ModelKind) -> String {
        switch steps.last?.step {
        case nil: "正在连接…"
        case .connect: "正在验证密钥…"
        case .key: kind == .model ? "正在检查图像支持…" : "正在识别语音…"
        case .words where kind == .live: "正在等待指令…"
        default: "正在完成测试…"
        }
    }

    /// 测试通过。
    public static func passed(_ result: CheckResult, _ kind: ModelKind) -> String {
        switch kind {
        case .model:
            let good = "连接成功" + (result.ms.map { "，\(seconds($0)) 秒" } ?? "")
            return result.precise == false ? "\(good)。定位精度较低，建议添加视觉模型" : good
        case .ear, .live:
            let heard = result.text.map { "识别为“\($0)”" } ?? "连接成功"
            return kind == .live && result.taskMs != nil ? "\(heard)，响应 \(seconds(result.taskMs!)) 秒" : heard
        }
    }

    private static func seconds(_ ms: Double) -> String { String(format: "%.1f", max(0.1, ms / 1000)) }

    /// 说到一个文件时，旁边那个按钮。
    static let reveal = "在访达中显示"

    /// 一个文件在哪儿，写给他看：家目录写成 ~。
    static func place(_ path: String) -> String { (path as NSString).abbreviatingWithTildeInPath }

    /// 设置文件读坏了，窗口顶上写清楚哪个坏了、现在用的是什么。一个文件一行。
    public static func broken(_ files: [SettingsStatus.Broken]) -> String {
        let names = ["config.json": "设置文件", "models.json": "服务商文件", "credentials.json": "密钥文件"]
        return (files.map { file in
            let what = "\(names[file.file] ?? "设置文件")已损坏（\(place(file.path))），"
            return switch file.using {
            case .backup: what + "正在使用上次的备份。"
            case .defaults where file.file == "credentials.json": what + "已保存的密钥不可用。"
            case .defaults where file.file == "models.json": what + "自定义服务商不可用。"
            case .defaults: what + "正在使用默认设置。"
            case .unknown: what + "当前设置可能不是最新。"
            }
        } + ["修复或还原之前，无法更改设置。"]).joined(separator: "\n")
    }

    /// 导入以前的设置，有几份没导入：到了什么、少了什么、接下来做什么。少的那几份不用告诉他，就是 nil。
    static func leftOut(_ now: SettingsStatus) -> String? {
        func left(_ files: String...) -> [SettingsStatus.Left] { now.left.filter { files.contains($0.file) } }
        let config = left("config.json"), keys = left("credentials.json", "secrets.env"), models = left("models.json"), shell = left("shell.json")
        // 到了没有，看现在有什么。写在环境变量里的那几把不是带过来的
        let some = now.connections.contains { $0.hasKey && $0.from != .env }, own = now.connections.contains { $0.vendor == "compatible" }
        if let config = config.first {
            let came = (some ? [keys.isEmpty ? "密钥" : "部分密钥"] : []) + (own ? ["自定义服务商"] : []), what = "设置文件\(config.why == .broken ? "已损坏" : "无法读取")"
            // 隐藏的应用没过来，不说的话他以为还藏着
            return came.isEmpty ? "\(what)，无法导入" : "\(what)，仅导入了\(names(came))。隐藏的应用需重新添加".snug
        }
        let lost = (keys.isEmpty ? [] : [some ? "部分密钥" : "密钥"]) + (models.isEmpty ? [] : ["自定义服务商"]) + (shell.isEmpty ? [] : ["快捷键"])
        guard !lost.isEmpty else { return nil }
        return "\(names(lost))未能导入，\(!models.isEmpty ? "请重新添加" : !keys.isEmpty ? "请重新输入" : "可在设置中更改")".snug
    }

    /// 被环境变量定死的那几项，旁边写这几个字。
    public static let fixedByEnvironment = "由环境变量指定，无法更改"

    // MARK: 什么会离开这台 Mac

    /// 表里的一行：一种数据，发给一家，在什么时候。
    public struct Flow: Equatable, Sendable, Identifiable {
        public var what: String
        /// 这种数据里都有什么；名字已经说清楚的是 nil。
        public var detail: String?
        public var to: String
        public var when: String
        /// 不离开这台 Mac。
        public var stays = false
        public var id: String { "\(what) \(to)" }
    }

    /// 隐私页那张表。
    public static func flows(_ status: SettingsStatus) -> [Flow] {
        let mute = status.voice.mode == .off
        /// none：谁都不发的时候，为什么。没有这种数据就不占一行的是 nil。
        func rows(_ what: SettingsStatus.Seen.What, none: String? = nil) -> [Flow] {
            let sent = status.sees.filter { $0.what == what }.map { flow($0, typed: mute) }
            return sent.isEmpty ? none.map { [Flow(what: about(what, typed: mute).name, to: "不发送", when: $0, stays: true)] } ?? [] : sent
        }
        return rows(.screen, none: "未连接模型") + rows(.words, none: "未连接模型") + rows(.audio, none: mute ? "语音已关闭" : "使用本机识别")
            // 主机那边说了、这扇窗不认识的，也不能瞒着
            + rows(.names) + rows(.progress) + rows(.unknown) + [Flow(what: "API 密钥", detail: "仅保存在本机", to: "对应的服务商", when: "连接时")]
    }

    /// 一样一样写：什么数据、发给谁、什么时候。换模型时用它写清楚多了哪些。
    public static func each(_ sees: [SettingsStatus.Seen]) -> [Flow] { sees.map { flow($0, typed: false) } }

    /// 叫什么，里面都有什么。typed：语音关着，指令只有打字来的；开着的时候，旁边人说的也会听进去。
    private static func about(_ what: SettingsStatus.Seen.What, typed: Bool) -> (name: String, detail: String?) {
        switch what {
        case .screen: ("屏幕内容", "整个屏幕，不含隐藏的应用")
        case .words: ("指令内容", typed ? "文字" : "文字，含旁人说的话")
        case .audio: ("语音音频", nil)
        case .names: ("屏幕上的名称", "仅限读音相近的")
        case .progress: ("执行进度", "含界面名称和部分输入内容")
        case .unknown: ("其他数据", nil)
        }
    }

    private static func flow(_ one: SettingsStatus.Seen, typed: Bool) -> Flow {
        let steady = one.when.contains(.always) || one.when.contains(.listening) || one.when.isEmpty
        // 他一边说就一边看屏幕、问模型了，不是等到执行才发
        let usual = switch one.what {
        case .screen, .words: typed ? "输入和执行时" : "听到说话、输入和执行时"
        case .audio: one.when.contains(.always) ? "聆听期间持续发送" : "听到说话时"
        case .names: "听到说话时"
        case .progress: "执行时"
        case .unknown: "当前版本无法识别"
        }
        let about = about(one.what, typed: typed)
        return Flow(what: about.name, detail: about.detail, to: one.who, when: steady ? usual : when(one.when))
    }

    private static func when(_ times: [SettingsStatus.Seen.When]) -> String {
        let said = [times.contains(.icons) ? "识别图标" : nil, times.contains(.routes) ? "沿线拖动" : nil, times.contains(.stuck) ? "操作受阻" : nil, times.contains(.handsDown) ? "主模型不可用" : nil].compactMap(\.self)
        return said.isEmpty ? "特定情况下" : (said.count < 2 ? said[0] : said.dropLast().joined(separator: "、") + "或" + said.last!) + "时"
    }

    /// 屏幕内容和指令会发送给谁，一句写完。引导里请他点头时用。
    public static func leaving(_ sees: [SettingsStatus.Seen]) -> String? {
        func who(_ what: SettingsStatus.Seen.What) -> [String] { sees.filter { $0.what == what }.map(\.who).uniqued() }
        let screen = who(.screen), words = who(.words), audio = who(.audio)
        guard !screen.isEmpty else { return nil }
        let first = screen == words ? "屏幕内容和指令会发送给 \(names(screen))" : "屏幕内容会发送给 \(names(screen))" + (words.isEmpty ? "" : "，指令会发送给 \(names(words))")
        return (first + (audio.isEmpty ? "" : "，音频\(who(.names).isEmpty ? "" : "和屏幕上的部分名称")会发送给 \(names(audio))")).snug
    }

    public static func names(_ all: [String]) -> String {
        let all = all.uniqued()
        return all.count < 2 ? all.first ?? "" : all.dropLast().joined(separator: "、") + " 和 " + all.last!
    }
}

extension String {
    /// 名字填进句子里以后用：中英文之间空一格，中文和中文之间不空。写句子的时候不知道名字是哪一种，一律先空着。
    var snug: String { replacingOccurrences(of: "(?<=[\\p{Han}，。、）]) (?=[\\p{Han}（])", with: "", options: .regularExpression) }
}

extension Sequence where Element: Hashable {
    func uniqued() -> [Element] {
        var seen: Set<Element> = []
        return filter { seen.insert($0).inserted }
    }
}
