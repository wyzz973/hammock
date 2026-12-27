import AppKit

/// 快捷键的一种组合：怎么写、怎么念、和谁冲突。登记它的是外壳，规则也照外壳的（shell/Sources/ShellCore/Hotkey.swift），有一条测试比着两边。
struct SummonKey: Equatable, Sendable {
    struct Modifiers: OptionSet, Sendable {
        let rawValue: Int
        static let control = Modifiers(rawValue: 1), option = Modifiers(rawValue: 2), shift = Modifiers(rawValue: 4), command = Modifiers(rawValue: 8)

        init(rawValue: Int) { self.rawValue = rawValue }
        init(_ flags: NSEvent.ModifierFlags) {
            self = [flags.contains(.control) ? .control : [], flags.contains(.option) ? .option : [], flags.contains(.shift) ? .shift : [], flags.contains(.command) ? .command : []]
        }

        /// also：手写设置文件时的别的叫法。
        fileprivate static let all: [(modifier: Modifiers, name: String, also: [String], symbol: String, spoken: String)] = [
            (.control, "ctrl", ["control", "ctl"], "⌃", "Control"), (.option, "option", ["alt", "opt"], "⌥", "Option"), (.shift, "shift", [], "⇧", "Shift"), (.command, "cmd", ["command", "meta"], "⌘", "Command"),
        ]
        /// ⌃⇧ 这样，次序和系统菜单里的一样。
        var symbols: String { Self.all.filter { contains($0.modifier) }.map(\.symbol).joined() }
    }

    let code: UInt16
    let modifiers: Modifiers

    init(_ code: UInt16, _ modifiers: Modifiers) {
        self.code = code
        self.modifiers = modifiers
    }

    /// 没改过时的那个。
    static let standard = SummonKey(49, [.control, .shift])

    /// 外壳认得的键，每个键码一个写法。
    static let keys: [String: UInt16] = [
        "space": 49, "return": 36, "tab": 48, "escape": 53, "delete": 51, "left": 123, "right": 124, "down": 125, "up": 126,
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46,
        "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    ]
    static let aliases: [String: UInt16] = ["空格": 49, "enter": 36, "↩": 36, "⇥": 48, "esc": 53, "←": 123, "→": 124]
    private static let names = Dictionary(uniqueKeysWithValues: keys.map { ($1, $0) })
    private static let pictures = ["space": "空格", "return": "↩", "tab": "⇥", "escape": "esc", "delete": "⌫", "left": "←", "right": "→", "down": "↓", "up": "↑"]

    /// 从存着的写法读：ctrl+shift+space。没写、看不懂的，外壳用的是缺省那个。
    init(_ written: String?) {
        var rest = (written ?? "").lowercased(), modifiers: Modifiers = [], code: UInt16?
        for one in Modifiers.all where rest.contains(one.symbol) {
            modifiers.insert(one.modifier)
            rest = rest.replacingOccurrences(of: one.symbol, with: "+")
        }
        for word in rest.split(whereSeparator: { "+- ".contains($0) }).map(String.init) {
            if let one = Modifiers.all.first(where: { $0.name == word || $0.also.contains(word) }) { modifiers.insert(one.modifier) } else {
                guard code == nil, let key = Self.keys[word] ?? Self.aliases[word] else { self = .standard; return }
                code = key
            }
        }
        self = code.map { SummonKey($0, modifiers) } ?? .standard
    }

    /// 是外壳认得的键。
    var isKnown: Bool { Self.names[code] != nil }
    /// 字母、数字、回车、方向键这些平常就在用的。
    fileprivate var isOrdinary: Bool { Self.names[code].map { $0 != "space" && !($0.hasPrefix("f") && $0.count > 1) } ?? false }

    /// 存起来的写法。
    var written: String { (Modifiers.all.filter { modifiers.contains($0.modifier) }.map(\.name) + [Self.names[code] ?? ""]).joined(separator: "+") }

    private var key: String { Self.names[code].map { Self.pictures[$0] ?? $0.uppercased() } ?? "" }

    /// 给人看的：⌃⇧ 空格。
    var shown: String { modifiers.symbols + (key.count > 1 && !modifiers.isEmpty ? " " : "") + key }

    /// 给读屏念的：Control Shift 空格。
    var spoken: String { (Modifiers.all.filter { modifiers.contains($0.modifier) }.map(\.spoken) + [key]).joined(separator: " ") }
}

/// 系统这一刻占着哪些组合。真的从系统设置里读，测试给假的。
package struct SystemKeys: Sendable {
    /// 键盘输入法和布局有几种：只有一种时，切换输入法那两个键不起作用。
    private let inputSources: Int
    private let voiceOver: Bool
    /// 系统快捷键表里开着的。
    private let taken: [(key: SummonKey, use: String)]

    /// table 是系统快捷键表（AppleSymbolicHotKeys）；nil 是一项都没改过。
    package init(inputSources: Int = 1, voiceOver: Bool = false, table: [String: Any]? = nil) {
        self.inputSources = inputSources
        self.voiceOver = voiceOver
        taken = Self.read(table)
    }

    /// 表里用得着的四项：编号、没改过时是什么、拿来做什么。
    private static let slots: [(id: String, usual: SummonKey, use: String)] = [
        ("60", SummonKey(49, .control), switchInput), ("61", SummonKey(49, [.control, .option]), switchInput),
        ("64", SummonKey(49, .command), "聚焦搜索"), ("65", SummonKey(49, [.option, .command]), "访达搜索"),
    ]
    private static let switchInput = "切换输入法"
    /// 表里没有、但系统一直占着的。
    private static let fixed: [(key: SummonKey, use: String)] = [
        (SummonKey(49, [.control, .command]), "表情与符号"), (SummonKey(48, .command), "切换应用"), (SummonKey(12, .command), "退出应用"),
        (SummonKey(12, [.control, .command]), "锁定屏幕"), (SummonKey(53, [.option, .command]), "强制退出"),
    ]

    /// 关掉了的不算，表里没有的照没改过算。
    private static func read(_ table: [String: Any]?) -> [(key: SummonKey, use: String)] {
        slots.compactMap { slot in
            guard let entry = table?[slot.id] as? [String: Any] else { return (slot.usual, slot.use) }
            guard entry["enabled"] as? Bool == true else { return nil }
            let numbers = (entry["value"] as? [String: Any])?["parameters"] as? [Int] ?? []
            guard numbers.count >= 3, let code = UInt16(exactly: numbers[1]) else { return (slot.usual, slot.use) }
            return (SummonKey(code, SummonKey.Modifiers(NSEvent.ModifierFlags(rawValue: UInt(max(0, numbers[2]))))), slot.use)
        }
    }

    @MainActor static func current() -> SystemKeys {
        let table = CFPreferencesCopyAppValue("AppleSymbolicHotKeys" as CFString, "com.apple.symbolichotkeys" as CFString) as? [String: Any]
        let sources = CFPreferencesCopyAppValue("AppleEnabledInputSources" as CFString, "com.apple.HIToolbox" as CFString) as? [[String: Any]] ?? []
        return SystemKeys(inputSources: sources.count { $0["InputSourceKind"] as? String != "Non Keyboard Input Method" }, voiceOver: NSWorkspace.shared.isVoiceOverEnabled, table: table)
    }

    /// 用不了的话，为什么；能用是 nil。别的应用占没占着这里看不出来，要等外壳去登记。
    func objection(to key: SummonKey) -> String? {
        if !key.isKnown { return "不支持此按键" }
        if key.modifiers.isDisjoint(with: [.control, .option, .command]) { return "需包含 ⌃、⌥ 或 ⌘" }
        if let taken = (taken + Self.fixed).first(where: { $0.key == key }), taken.use != Self.switchInput || inputSources > 1 { return "\(key.shown) 已被系统用于\(taken.use)" }
        // ⌘C、⌃C 这样的，占了就谁都用不了；空格和 F1 到 F12 没有这回事
        if key.isOrdinary, key.modifiers.rawValue.nonzeroBitCount < 2 { return "与其他应用冲突，请再加 ⌃、⌥ 或 ⇧" }
        if voiceOver, key.modifiers.isSuperset(of: [.control, .option]) { return "⌃⌥ 已被旁白占用" }
        return nil
    }
}
