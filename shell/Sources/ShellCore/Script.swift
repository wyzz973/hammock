import Foundation

// --replay 和 --demo 用的消息脚本：一行一个 JSON。
// - 普通行就是主机发给外壳的消息（contract 形态），原样喂给外壳。
// - 带 "$" 的行是脚本指令，只有回放器认识，用来模拟人手：
//     {"$":"wait","ms":800}                 等一会儿
//     {"$":"summon"}                        按召唤键
//     {"$":"type","text":"……"}              在输入框里打字（逐字）
//     {"$":"key","key":"return"}            按键（胶囊有键盘焦点时）：return / escape / tab
//     {"$":"click","action":"approve"}      点胶囊上的按钮（按人手输入算）
//     {"$":"note","text":"……"}              在标准错误上打一行说明
//     {"$":"capture","name":"……"}           截一张图（只在演示带 --capture 时生效）
// - 任何一行都可以带 "$delay": 毫秒，表示执行这一行之前先等多久。
// - 空行和以 # 或 // 开头的行忽略。

public enum ScriptDirective: Sendable, Equatable {
    case wait(ms: Int)
    case summon
    case type(String)
    case key(String)
    case click(BarAction)
    case note(String)
    case capture(String)
}

public struct ScriptStep: Sendable, Equatable {
    public enum Item: Sendable, Equatable {
        case message(InboundMessage)
        case directive(ScriptDirective)
    }

    public var line: Int
    public var delayMs: Int
    public var item: Item
}

public struct ScriptError: Error, Equatable, CustomStringConvertible {
    public var line: Int
    public var reason: String

    public var description: String { "第 \(line) 行：\(reason)" }
}

public enum ScriptParser {
    public static let keys: Set<String> = ["return", "escape", "tab"]

    public static func parse(_ text: String) -> Result<[ScriptStep], ScriptError> {
        var steps: [ScriptStep] = []
        for (offset, raw) in text.components(separatedBy: .newlines).enumerated() {
            let lineNumber = offset + 1
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line.hasPrefix("#") || line.hasPrefix("//") { continue }
            guard let value = JSONValue.parse(line), case .object(var fields) = value else {
                return .failure(ScriptError(line: lineNumber, reason: "不是 JSON 对象"))
            }
            var delay = 0
            if let d = fields.removeValue(forKey: "$delay") {
                guard let n = d.numberValue, n >= 0, n.isFinite else { return .failure(ScriptError(line: lineNumber, reason: "$delay 必须是非负数")) }
                delay = Int(n)
            }
            if let directive = fields["$"] {
                guard let name = directive.stringValue else { return .failure(ScriptError(line: lineNumber, reason: "$ 必须是字符串")) }
                switch parseDirective(name, fields) {
                case .success(let d): steps.append(ScriptStep(line: lineNumber, delayMs: delay, item: .directive(d)))
                case .failure(let reason): return .failure(ScriptError(line: lineNumber, reason: reason.description))
                }
                continue
            }
            switch InboundParser.parse(.object(fields)) {
            case .success(let message): steps.append(ScriptStep(line: lineNumber, delayMs: delay, item: .message(message)))
            case .failure(let error): return .failure(ScriptError(line: lineNumber, reason: error.description))
            }
        }
        return .success(steps)
    }

    struct Reason: Error, CustomStringConvertible {
        var description: String
    }

    static func parseDirective(_ name: String, _ f: [String: JSONValue]) -> Result<ScriptDirective, Reason> {
        switch name {
        case "wait":
            guard let ms = f["ms"]?.numberValue, ms >= 0 else { return .failure(Reason(description: "wait 需要 ms")) }
            return .success(.wait(ms: Int(ms)))
        case "summon":
            return .success(.summon)
        case "type":
            guard let text = f["text"]?.stringValue else { return .failure(Reason(description: "type 需要 text")) }
            return .success(.type(text))
        case "key":
            guard let key = f["key"]?.stringValue, keys.contains(key) else {
                return .failure(Reason(description: "key 只能是 \(keys.sorted().joined(separator: "、"))"))
            }
            return .success(.key(key))
        case "click":
            guard let raw = f["action"]?.stringValue, let action = BarAction(rawValue: raw) else {
                return .failure(Reason(description: "click 需要 action，可选：\(BarAction.allCases.map(\.rawValue).joined(separator: "、"))"))
            }
            return .success(.click(action))
        case "note":
            return .success(.note(f["text"]?.stringValue ?? ""))
        case "capture":
            guard let name = f["name"]?.stringValue, !name.isEmpty, !name.contains("/") else { return .failure(Reason(description: "capture 需要 name")) }
            return .success(.capture(name))
        default:
            return .failure(Reason(description: "未知的指令：\(name)"))
        }
    }
}
