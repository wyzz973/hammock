import AppKit
import ObjectiveC

/// 照读屏念出来的名字去按一样东西。不送按键、不用当最前面的窗，按过以后还能接着出图。
@MainActor
public enum Finger {
    /// 按叫这个名字的那个。回按到了没有：没有它，或者它按不了。
    @discardableResult public static func press(_ name: String, in window: NSWindow) -> Bool {
        guard let found = controls(in: window).first(where: { $0.name == name && $0.enabled && ["AXButton", "AXCheckBox"].contains($0.role) }) else { return false }
        _ = found.node.perform(NSSelectorFromString("accessibilityPerformPress"))
        Offscreen.spin(0.1)
        return true
    }

    /// 按开一个弹出选择，挑名字是 item 的那项。回菜单里都有什么；一样都没按到是空的。
    @discardableResult public static func choose(_ item: String, from name: String, in window: NSWindow) -> [String] {
        let seen = Seen()
        keepMenusShut { menu in
            @MainActor func walk(_ menu: NSMenu) {
                for (n, row) in menu.items.enumerated() {
                    seen.titles.append(row.title)
                    if let inner = row.submenu { walk(inner) } else if row.title == item, row.isEnabled { menu.performActionForItem(at: n) }
                }
            }
            walk(menu)
        }
        press(name, in: window)
        return seen.titles
    }

    @MainActor private final class Seen { var titles: [String] = [] }

    /// 从这儿起，这个进程里的菜单都不会真的弹到屏幕上，改成交给 look 看。
    public static func keepMenusShut(_ look: @escaping @MainActor (NSMenu) -> Void = { _ in }) {
        let instead: @convention(block) (NSMenu, NSMenuItem?, NSPoint, NSView?) -> Bool = { menu, _, _, _ in
            MainActor.assumeIsolated { look(menu) }
            return true
        }
        class_replaceMethod(NSMenu.self, #selector(NSMenu.popUp(positioning:at:in:)), imp_implementationWithBlock(instead), "B@:@{CGPoint=dd}@")
    }

    /// 能按能填的一样。
    package struct Control {
        fileprivate let node: NSObject
        package let role: String, name: String, enabled: Bool
        /// 键盘在它这一组。
        package let focused: Bool
        /// 从窗口左下角算起。
        package let frame: NSRect
    }

    /// 窗口里能按能填的，按读屏念的先后。
    package static func controls(in window: NSWindow) -> [Control] {
        NSApp.perform(NSSelectorFromString("accessibilitySetValue:forAttribute:"), with: true, with: "AXEnhancedUserInterface")
        Offscreen.spin(0.03)
        var out: [Control] = []
        func ask(_ node: NSObject, _ what: String) -> Any? { node.responds(to: NSSelectorFromString(what)) ? node.value(forKey: what) : nil }
        func walk(_ node: Any) {
            guard let node = node as? NSObject, !(node is NSScroller) else { return } // 系统的滚动条里头有几个没名字也按不了的
            if let role = ask(node, "accessibilityRole") as? String, ["AXButton", "AXCheckBox", "AXTextField"].contains(role) {
                out.append(Control(node: node, role: role, name: ask(node, "accessibilityLabel") as? String ?? "", enabled: ask(node, "isAccessibilityEnabled") as? Bool ?? true, focused: ask(node, "isAccessibilityFocused") as? Bool ?? false,
                                   frame: window.convertFromScreen((ask(node, "accessibilityFrame") as? NSValue)?.rectValue ?? .zero)))
            }
            for child in ask(node, "accessibilityChildren") as? [Any] ?? [] { walk(child) }
        }
        if let content = window.contentView { walk(content) }
        return out
    }

    /// 焦点在谁身上：按钮看焦点圈画在哪儿，输入框看键盘归谁。没有是 nil。told：读屏那边也知道在这儿的；几样里挑一样的，整组都算。shown：整个露在外面，没被那一页的边切掉。
    package static func focus(in window: NSWindow) -> (name: String, told: [String], shown: Bool)? {
        func ring(_ view: NSView) -> NSView? { String(describing: type(of: view)) == "Spot" ? view : view.subviews.lazy.compactMap(ring).first }
        let field = (window.firstResponder as? NSTextView)?.delegate as? NSView
        guard let mark = field ?? window.contentView.flatMap(ring) else { return nil }
        let frame = mark.convert(mark.bounds, to: nil), page = mark.enclosingScrollView.map { $0.convert($0.bounds, to: nil) } ?? window.contentView!.frame
        func far(_ one: Control) -> CGFloat { hypot(one.frame.midX - frame.midX, one.frame.midY - frame.midY) }
        let all = controls(in: window)
        guard let nearest = all.min(by: { far($0) < far($1) }) else { return nil }
        return (nearest.name, all.filter(\.focused).map(\.name), page.insetBy(dx: 0, dy: -1).contains(frame))
    }
}
