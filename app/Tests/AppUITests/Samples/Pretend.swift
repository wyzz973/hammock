import AppKit
import ObjectiveC

/// 让一扇没有上屏的窗以为自己在最前面、键盘在它这儿，好把按键送进去，看 Tab 走得通不通、焦点画得对不对。
/// 只换掉这个进程里“你在最前面吗”这几句的回答：不激活应用，不碰别的应用的焦点，也不把窗口摆出来。
@MainActor
public enum Pretend {
    private static weak var front: NSWindow?

    public static func front(_ window: NSWindow) {
        front = window
        let mine: @convention(block) (AnyObject) -> Bool = { asked in MainActor.assumeIsolated { asked === front } }
        let active: @convention(block) (AnyObject) -> Bool = { _ in true }
        let key: @convention(block) (AnyObject) -> NSWindow? = { _ in MainActor.assumeIsolated { front } }
        let app: AnyClass = object_getClass(NSApplication.shared)!, kind: AnyClass = object_getClass(window)!
        class_replaceMethod(app, #selector(getter: NSApplication.isActive), imp_implementationWithBlock(active), "B@:")
        class_replaceMethod(app, #selector(getter: NSApplication.keyWindow), imp_implementationWithBlock(key), "@@:")
        for question in [#selector(getter: NSWindow.isKeyWindow), #selector(getter: NSWindow.isMainWindow), #selector(getter: NSWindow.canBecomeKey)] {
            class_replaceMethod(kind, question, imp_implementationWithBlock(mine), "B@:")
        }
        NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: window)
        Offscreen.spin(0.05)
    }

    public enum Key: Sendable {
        case tab, backTab, space, enter, escape, up, down, left, right
        case command(Character)
    }

    /// 按一下。回有没有人接（⌘ 开头的才有意义）。
    @discardableResult public static func press(_ key: Key, in window: NSWindow) -> Bool {
        func arrow(_ code: Int) -> String { String(UnicodeScalar(code)!) }
        let (code, text, flags): (UInt16, String, NSEvent.ModifierFlags) = switch key {
        case .tab: (48, "\t", [])
        case .backTab: (48, "\u{19}", .shift)
        case .space: (49, " ", [])
        case .enter: (36, "\r", [])
        case .escape: (53, "\u{1b}", [])
        case .up: (126, arrow(NSUpArrowFunctionKey), [.function, .numericPad])
        case .down: (125, arrow(NSDownArrowFunctionKey), [.function, .numericPad])
        case .left: (123, arrow(NSLeftArrowFunctionKey), [.function, .numericPad])
        case .right: (124, arrow(NSRightArrowFunctionKey), [.function, .numericPad])
        case .command(let letter): (0, String(letter), .command)
        }
        var took = true
        for phase in [NSEvent.EventType.keyDown, .keyUp] {
            let event = NSEvent.keyEvent(with: phase, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
                                         characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code)!
            if case .command = key { if phase == .keyDown { took = window.performKeyEquivalent(with: event) } } else { window.sendEvent(event) }
        }
        Offscreen.spin(0.05)
        return took
    }

    /// 在现在的输入框里打字。
    public static func write(_ text: String, in window: NSWindow) {
        (window.firstResponder as? NSTextView)?.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
        Offscreen.spin(0.05)
    }
}
