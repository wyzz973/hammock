import AppKit

/// 像读屏那样把一扇没上屏的窗念一遍，看每样东西有没有名字。
@MainActor
public enum Reader {
    public struct Heard: Equatable, Sendable {
        /// AXButton、AXCheckBox、AXTextField、AXStaticText……
        public var role: String
        public var name: String
        public var value: String
        public var hint: String
        public var selected: Bool
        /// 键盘在它身上。
        public var focused = false

        /// 能按、能填的。
        public var isControl: Bool { ["AXButton", "AXCheckBox", "AXRadioButton", "AXTextField", "AXPopUpButton", "AXMenuButton", "AXLink"].contains(role) }
    }

    public static func read(_ window: NSWindow) -> [Heard] {
        // 没有读屏开着时 SwiftUI 不建这棵树，要先说一声“有人在听”
        NSApp.perform(NSSelectorFromString("accessibilitySetValue:forAttribute:"), with: true, with: "AXEnhancedUserInterface")
        Offscreen.spin(0.1)
        var out: [Heard] = []
        func ask(_ node: NSObject, _ what: String) -> Any? { node.responds(to: NSSelectorFromString(what)) ? node.value(forKey: what) : nil }
        func walk(_ node: Any) {
            guard let node = node as? NSObject else { return }
            let heard = Heard(role: ask(node, "accessibilityRole") as? String ?? "", name: ask(node, "accessibilityLabel") as? String ?? "", value: ask(node, "accessibilityValue").map { "\($0)" } ?? "",
                              hint: ask(node, "accessibilityHelp") as? String ?? "", selected: ask(node, "isAccessibilitySelected") as? Bool ?? false, focused: ask(node, "isAccessibilityFocused") as? Bool ?? false)
            if heard.isControl || !heard.name.isEmpty || !heard.value.isEmpty { out.append(heard) }
            for child in ask(node, "accessibilityChildren") as? [Any] ?? [] { walk(child) }
        }
        if let content = window.contentView { walk(content) }
        return out
    }
}
