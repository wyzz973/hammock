import Foundation

/// 对话的样子，由主机报上来（host/app/launcher.mjs）。
public struct VoiceStatus: Equatable, Sendable {
    public var available: Bool
    /// off、connecting、live、ended
    public var state: String
    public var muted: Bool
    /// ended 时为什么结束（user、idle、limit、error……）；没有对话时是 disabled，说明是用户自己选了不听。
    public var reason: String?
    /// reason 是 error 时，具体是哪一种（mic_denied、ear_missing、connect……）。
    public var code: String?

    public init(available: Bool, state: String, muted: Bool, reason: String? = nil, code: String? = nil) {
        self.available = available
        self.state = state
        self.muted = muted
        self.reason = reason
        self.code = code
    }
}

/// 胶囊藏起来之前在不在听：叫回来的时候照原样接着，主机重起时也带给它。
public enum Listening: String, Sendable { case live, muted, off }

/// 设置窗口的几页。
public enum SettingsPage: String, CaseIterable, Sendable { case general, model, voice, access, privacy, about }

/// 外壳管的两样，设置窗口改了发给主机，由它转给外壳：当场换上，不用重启，外壳自己存（约定第 6 节）。现在的值在 SettingsStatus.shell。
public enum ShellPref: Equatable, Sendable {
    /// 召唤键，cmd+shift+k 这样；nil 是恢复缺省。
    case hotkey(String?)
    /// 少一点动画；false 是跟着系统走。
    case reduceMotion(Bool)

    /// 发给主机的那一行。
    public var line: String {
        let (name, value): (String, Any) = switch self {
        case .hotkey(let key): ("hotkey", key ?? NSNull())
        case .reduceMotion(let less): ("reduceMotion", less ? true : NSNull())
        }
        return String(decoding: try! JSONSerialization.data(withJSONObject: ["type": "prefs", name: value], options: .sortedKeys), as: UTF8.self)
    }
}

/// 替他说的一句（引导最后一屏的那几句），发给主机的那一行。主机当成他在胶囊里打的，走同一条路，该出确认卡还是出。
public enum Saying {
    /// 再长主机也不收。
    static let longest = 200
    /// 空的、太长的说不了，是 nil。
    public static func line(_ words: String) -> String? {
        let words = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, words.unicodeScalars.count <= longest else { return nil }
        return String(decoding: try! JSONSerialization.data(withJSONObject: ["type": "say", "text": words], options: .sortedKeys), as: UTF8.self)
    }
}

/// 主机标准输出里给启动器看的行；其余的都只是日志。
public enum HostEvent: Equatable, Sendable {
    case listening(port: Int)
    case voice(VoiceStatus)
    /// 手上有没有事在做。
    case activity(busy: Bool)
    /// 做完了一件事。
    case done
    /// 用户在卡片上、胶囊的菜单里点了要开设置窗口。nil：上次看的那一页。
    case open(SettingsPage?)
    /// 胶囊藏起来了；nil 是出来了。
    case capsule(hidden: Listening?)
    /// 用户在胶囊的菜单里点了退出。
    case quit
    /// 是说给启动器听的，但这一版不认识。只留种类：原文里可能有用户的话，不能进日志。
    case unknown(type: String)

    static let prefix = "@hammock "

    public static func parse(_ line: String) -> HostEvent? {
        if line.hasPrefix(prefix) { return message(Data(line.dropFirst(prefix.count).utf8)) }
        guard let r = line.range(of: "] listening on http://127.0.0.1:") else { return nil }
        return Int(line[r.upperBound...].prefix { $0.isNumber }).map { .listening(port: $0) }
    }

    private static func message(_ data: Data) -> HostEvent {
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let type = json["type"] as? String ?? ""
        switch type {
        case "voice":
            guard let state = json["state"] as? String else { break }
            return .voice(VoiceStatus(available: json["available"] as? Bool ?? false, state: state, muted: json["muted"] as? Bool ?? false,
                                      reason: json["reason"] as? String, code: json["code"] as? String))
        case "activity":
            guard let busy = json["busy"] as? Bool else { break }
            return .activity(busy: busy)
        case "done": return .done
        case "open": return .open((json["page"] as? String).flatMap(SettingsPage.init))
        case "capsule":
            guard let hidden = json["hidden"] as? Bool else { break }
            return .capsule(hidden: hidden ? (json["listening"] as? String).flatMap(Listening.init) ?? .off : nil)
        case "quit": return .quit
        default: break
        }
        let named = !type.isEmpty && type.count <= 40 && type.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "_.-".contains($0)) }
        return .unknown(type: named ? type : "?")
    }
}
