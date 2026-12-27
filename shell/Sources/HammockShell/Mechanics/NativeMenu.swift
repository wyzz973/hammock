import AppKit
import ShellCore

/// 把胶囊的菜单（有哪几项由 CapsuleMenu 定）做成系统菜单。
@MainActor enum NativeMenu {
    static func make(_ menu: CapsuleMenu, target: AnyObject, action: Selector) -> NSMenu {
        let native = NSMenu()
        native.autoenablesItems = false
        // 胶囊只有浅色一种样子，菜单跟系统走。
        native.appearance = NSApp.effectiveAppearance
        for (i, group) in menu.groups.enumerated() {
            if i > 0 { native.addItem(.separator()) }
            for item in group {
                let entry = NSMenuItem(title: item.title, action: action, keyEquivalent: item.shortcut.flatMap(key) ?? "")
                entry.keyEquivalentModifierMask = item.shortcut.map(modifiers) ?? []
                entry.target = target
                entry.isEnabled = item.enabled
                entry.representedObject = item.command.rawValue
                native.addItem(entry)
            }
        }
        return native
    }

    static func command(of item: NSMenuItem) -> CapsuleCommand? {
        (item.representedObject as? String).flatMap(CapsuleCommand.init(rawValue:))
    }

    /// 快捷键写在菜单右边要的那个字符；写不出来的是 nil，那一项就不写快捷键。
    private static func key(_ shortcut: Shortcut) -> String? {
        let special: [UInt16: Int] = [
            Shortcut.space: 0x20, Shortcut.returnKey: 0x0D, Shortcut.tab: 0x09, Shortcut.escape: 0x1B, 51: 0x08,
            123: NSLeftArrowFunctionKey, 124: NSRightArrowFunctionKey, 125: NSDownArrowFunctionKey, 126: NSUpArrowFunctionKey,
            122: NSF1FunctionKey, 120: NSF2FunctionKey, 99: NSF3FunctionKey, 118: NSF4FunctionKey, 96: NSF5FunctionKey, 97: NSF6FunctionKey,
            98: NSF7FunctionKey, 100: NSF8FunctionKey, 101: NSF9FunctionKey, 109: NSF10FunctionKey, 103: NSF11FunctionKey, 111: NSF12FunctionKey,
        ]
        if let code = special[shortcut.keyCode] { return UnicodeScalar(code).map { String(Character($0)) } }
        let name = shortcut.keyName
        return name.count == 1 ? name.lowercased() : nil
    }

    private static func modifiers(_ shortcut: Shortcut) -> NSEvent.ModifierFlags {
        let pairs: [(Shortcut.Modifiers, NSEvent.ModifierFlags)] = [(.control, .control), (.option, .option), (.shift, .shift), (.command, .command)]
        return pairs.reduce(into: []) { flags, pair in if shortcut.modifiers.contains(pair.0) { flags.insert(pair.1) } }
    }
}
