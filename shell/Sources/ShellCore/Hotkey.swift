import Foundation

// 召唤键的规则（规格第 10 节）：可以改；启动时检查是否和系统快捷键冲突，冲突就提示换一个。
// 注册用 Carbon 的 RegisterEventHotKey，不需要任何系统权限。这里只有纯逻辑：解析、显示、冲突判断。

public struct Shortcut: Sendable, Hashable, Codable {
    public struct Modifiers: OptionSet, Sendable, Hashable, Codable {
        public let rawValue: UInt8
        public init(rawValue: UInt8) { self.rawValue = rawValue }
        public static let control = Modifiers(rawValue: 1 << 0)
        public static let option = Modifiers(rawValue: 1 << 1)
        public static let shift = Modifiers(rawValue: 1 << 2)
        public static let command = Modifiers(rawValue: 1 << 3)
    }

    public var keyCode: UInt16
    public var modifiers: Modifiers

    public init(keyCode: UInt16, modifiers: Modifiers) {
        self.keyCode = keyCode
        self.modifiers = modifiers
    }

    public static let space: UInt16 = 49
    public static let returnKey: UInt16 = 36
    public static let escape: UInt16 = 53
    public static let tab: UInt16 = 48

    /// 默认召唤键 ⌃⇧ 空格（⌃⌥ 空格是系统“切换到下一个输入法”的默认快捷键，开着旁白时 ⌃⌥ 又是旁白键）。
    public static let summonDefault = Shortcut(keyCode: space, modifiers: [.control, .shift])
    /// 冲突时建议的备选，按顺序试。
    public static let summonFallbacks = [
        Shortcut(keyCode: space, modifiers: [.shift, .command]),
        Shortcut(keyCode: space, modifiers: [.control, .shift, .command]),
    ]

    /// Carbon 修饰键位：cmdKey 0x100、shiftKey 0x200、optionKey 0x800、controlKey 0x1000。
    public var carbonModifiers: UInt32 {
        var m: UInt32 = 0
        if modifiers.contains(.command) { m |= 0x0100 }
        if modifiers.contains(.shift) { m |= 0x0200 }
        if modifiers.contains(.option) { m |= 0x0800 }
        if modifiers.contains(.control) { m |= 0x1000 }
        return m
    }

    /// 从 CGEventFlags / NSEvent.ModifierFlags 的位读修饰键（系统快捷键表里存的是这种位）。
    public static func modifiers(fromEventFlags raw: UInt64) -> Modifiers {
        var m: Modifiers = []
        if raw & 0x0002_0000 != 0 { m.insert(.shift) }
        if raw & 0x0004_0000 != 0 { m.insert(.control) }
        if raw & 0x0008_0000 != 0 { m.insert(.option) }
        if raw & 0x0010_0000 != 0 { m.insert(.command) }
        return m
    }

    static let keyNames: [String: UInt16] = [
        "space": 49, "空格": 49, "return": 36, "enter": 36, "↩": 36, "tab": 48, "⇥": 48, "escape": 53, "esc": 53,
        "delete": 51, "left": 123, "right": 124, "down": 125, "up": 126, "→": 124, "←": 123,
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13,
        "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26,
        "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46,
        "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109,
        "f11": 103, "f12": 111,
    ]

    /// 解析 "ctrl+option+space"、"control+shift+space"、"⌃⌥空格" 这类写法。必须有且只有一个非修饰键。
    public init?(parsing text: String) {
        var modifiers: Modifiers = []
        var key: UInt16?
        var rest = text.lowercased()
        for (symbol, modifier) in [("⌃", Modifiers.control), ("⌥", .option), ("⇧", .shift), ("⌘", .command)] {
            if rest.contains(symbol) {
                modifiers.insert(modifier)
                rest = rest.replacingOccurrences(of: symbol, with: "+")
            }
        }
        let tokens = rest.split(whereSeparator: { $0 == "+" || $0 == "-" || $0 == " " }).map(String.init)
        for token in tokens {
            switch token {
            case "ctrl", "control", "ctl": modifiers.insert(.control)
            case "alt", "opt", "option": modifiers.insert(.option)
            case "shift": modifiers.insert(.shift)
            case "cmd", "command", "meta": modifiers.insert(.command)
            default:
                guard key == nil, let code = Self.keyNames[token] else { return nil }
                key = code
            }
        }
        guard let key else { return nil }
        self.init(keyCode: key, modifiers: modifiers)
    }

    /// 存配置用的写法："ctrl+option+space"。
    public var configString: String {
        var parts: [String] = []
        if modifiers.contains(.control) { parts.append("ctrl") }
        if modifiers.contains(.option) { parts.append("option") }
        if modifiers.contains(.shift) { parts.append("shift") }
        if modifiers.contains(.command) { parts.append("cmd") }
        parts.append(Self.configName(keyCode))
        return parts.joined(separator: "+")
    }

    /// 给人看的写法：“⌃⌥ 空格”。
    public var display: String {
        var mods = ""
        if modifiers.contains(.control) { mods += "⌃" }
        if modifiers.contains(.option) { mods += "⌥" }
        if modifiers.contains(.shift) { mods += "⇧" }
        if modifiers.contains(.command) { mods += "⌘" }
        let key = Self.displayKey(keyCode)
        if key.count > 1, !mods.isEmpty { return mods + " " + key }
        return mods + key
    }

    /// 不带修饰键的那个键叫什么。
    public var keyName: String { Self.displayKey(keyCode) }

    /// 给读屏用的写法：“Control Option 空格”。
    public var spoken: String {
        var parts: [String] = []
        if modifiers.contains(.control) { parts.append("Control") }
        if modifiers.contains(.option) { parts.append("Option") }
        if modifiers.contains(.shift) { parts.append("Shift") }
        if modifiers.contains(.command) { parts.append("Command") }
        parts.append(Self.displayKey(keyCode))
        return parts.joined(separator: " ")
    }

    /// 配置里用的键名：每个键码取一个固定的 ASCII 名字。
    static func configName(_ code: UInt16) -> String {
        let preferred: [UInt16: String] = [49: "space", 36: "return", 48: "tab", 53: "escape", 51: "delete", 123: "left", 124: "right", 125: "down", 126: "up"]
        if let name = preferred[code] { return name }
        let candidates = keyNames.filter { $0.value == code && $0.key.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) } }.map(\.key)
        return candidates.sorted { ($0.count, $0) < ($1.count, $1) }.first ?? "key\(code)"
    }

    static func displayKey(_ code: UInt16) -> String {
        switch code {
        case 49: return "空格"
        case 36: return "↩"
        case 48: return "⇥"
        case 53: return "esc"
        case 51: return "⌫"
        case 123: return "←"
        case 124: return "→"
        case 125: return "↓"
        case 126: return "↑"
        default:
            if let name = keyNames.first(where: { $0.value == code && $0.key.count <= 3 && $0.key.allSatisfy(\.isASCII) })?.key {
                return name.uppercased()
            }
            return "键\(code)"
        }
    }
}

public struct HotkeyConflict: Sendable, Equatable {
    public enum Reason: Sendable, Equatable {
        /// 系统用它切换输入法（只在启用了不止一个键盘输入源时生效）。
        case inputSource
        /// 开着旁白时，⌃⌥ 是旁白键。
        case voiceOver
        /// 系统的其他快捷键（聚焦、访达搜索、表情与符号……）。
        case system(String)
        /// 别的应用已经注册了同一组合（RegisterEventHotKey 返回 eventHotKeyExistsErr）。
        case takenByAnotherApp
        /// 没有修饰键，平常打字会误触发。
        case noModifier
    }

    public var reason: Reason
    public var message: String

    public init(reason: Reason, message: String) {
        self.reason = reason
        self.message = message
    }
}

public enum HotkeyConflicts {
    /// 系统快捷键表 com.apple.symbolichotkeys 里与空格有关的几项，以及从没改过时的默认值。
    /// 60：选择上一个输入法 ⌃空格；61：选择输入法菜单中的下一个输入法 ⌃⌥空格；64：聚焦搜索 ⌘空格；65：访达搜索 ⌥⌘空格。
    static let symbolicDefaults: [(id: String, shortcut: Shortcut, name: String, inputSource: Bool)] = [
        ("60", Shortcut(keyCode: 49, modifiers: [.control]), "切换到上一个输入法", true),
        ("61", Shortcut(keyCode: 49, modifiers: [.control, .option]), "切换到下一个输入法", true),
        ("64", Shortcut(keyCode: 49, modifiers: [.command]), "聚焦搜索", false),
        ("65", Shortcut(keyCode: 49, modifiers: [.option, .command]), "访达搜索", false),
    ]

    /// 不在快捷键表里、但系统一直占着的组合。
    static let fixedSystem: [(shortcut: Shortcut, name: String)] = [
        (Shortcut(keyCode: 49, modifiers: [.control, .command]), "表情与符号"),
        (Shortcut(keyCode: 48, modifiers: [.command]), "切换应用"),
        (Shortcut(keyCode: 12, modifiers: [.command]), "退出"),
        (Shortcut(keyCode: 12, modifiers: [.control, .command]), "锁定屏幕"),
        (Shortcut(keyCode: 53, modifiers: [.option, .command]), "强制退出"),
    ]

    /// 启用的键盘输入源个数（键盘布局和输入法；表情面板、长按重音这类不算）。
    public static func keyboardSourceCount(_ enabled: [[String: Any]]?) -> Int {
        (enabled ?? []).filter { ($0["InputSourceKind"] as? String) != "Non Keyboard Input Method" }.count
    }

    /// 系统快捷键表里一项的当前值；表里没有这一项时用默认值。返回 nil 表示被关掉了。
    static func current(id: String, fallback: Shortcut, table: [String: Any]?) -> Shortcut? {
        guard let entry = table?[id] as? [String: Any] else { return fallback }
        let enabled = (entry["enabled"] as? NSNumber)?.boolValue ?? (entry["enabled"] as? Bool) ?? false
        guard enabled else { return nil }
        let parameters = ((entry["value"] as? [String: Any])?["parameters"] as? [Any]) ?? []
        let numbers = parameters.compactMap { ($0 as? NSNumber)?.int64Value ?? ($0 as? Int).map(Int64.init) }
        guard numbers.count >= 3, let key = UInt16(exactly: numbers[1]) else { return fallback }
        return Shortcut(keyCode: key, modifiers: Shortcut.modifiers(fromEventFlags: UInt64(max(0, numbers[2]))))
    }

    public static func detect(
        _ shortcut: Shortcut, symbolicHotKeys: [String: Any]?, enabledInputSources: [[String: Any]]?,
        voiceOverEnabled: Bool, registrationFailed: Bool
    ) -> [HotkeyConflict] {
        var conflicts: [HotkeyConflict] = []
        let strong = shortcut.modifiers.subtracting(.shift)
        if strong.isEmpty {
            conflicts.append(HotkeyConflict(reason: .noModifier, message: "需包含 ⌃、⌥ 或 ⌘"))
        }
        let sources = keyboardSourceCount(enabledInputSources)
        for entry in symbolicDefaults {
            guard let active = current(id: entry.id, fallback: entry.shortcut, table: symbolicHotKeys), active == shortcut else { continue }
            if entry.inputSource {
                guard sources > 1 else { continue }
                conflicts.append(HotkeyConflict(reason: .inputSource, message: "已用于\(entry.name)"))
            } else {
                conflicts.append(HotkeyConflict(reason: .system(entry.name), message: "已用于\(entry.name)"))
            }
        }
        for entry in fixedSystem where entry.shortcut == shortcut {
            conflicts.append(HotkeyConflict(reason: .system(entry.name), message: "已用于\(entry.name)"))
        }
        if voiceOverEnabled, shortcut.modifiers.isSuperset(of: [.control, .option]) {
            conflicts.append(HotkeyConflict(reason: .voiceOver, message: "已用于旁白"))
        }
        if registrationFailed {
            conflicts.append(HotkeyConflict(reason: .takenByAnotherApp, message: "已被其他应用占用"))
        }
        return conflicts
    }

    /// 第一个没有冲突的备选。
    public static func suggestion(
        avoiding current: Shortcut, candidates: [Shortcut] = Shortcut.summonFallbacks, symbolicHotKeys: [String: Any]?,
        enabledInputSources: [[String: Any]]?, voiceOverEnabled: Bool
    ) -> Shortcut? {
        candidates.first { candidate in
            candidate != current
                && detect(candidate, symbolicHotKeys: symbolicHotKeys, enabledInputSources: enabledInputSources,
                          voiceOverEnabled: voiceOverEnabled, registrationFailed: false).isEmpty
        }
    }
}
