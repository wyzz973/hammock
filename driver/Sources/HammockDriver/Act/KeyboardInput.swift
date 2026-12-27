// Keyboard semantics follow DSH's MIT-licensed Cua Driver adaptation.
import CoreGraphics
import Foundation

/// 键名对应哪个键、键盘事件怎么造。
enum KeyboardInput {
    private struct Key {
        let keyCode: CGKeyCode
        let flag: CGEventFlags
    }

    static func keyEvent(
        source: CGEventSource, code: CGKeyCode, down: Bool, flags: CGEventFlags
    ) throws -> CGEvent {
        // CoreGraphics creates FlagsChanged for modifier virtual keys.
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Could not create keyboard event")
        }
        event.flags = flags
        return event
    }

    private static func namedModifier(_ name: String) -> Key? {
        switch name.lowercased() {
        case "command", "cmd": return Key(keyCode: 55, flag: .maskCommand)
        case "shift": return Key(keyCode: 56, flag: .maskShift)
        case "option", "alt": return Key(keyCode: 58, flag: .maskAlternate)
        case "control", "ctrl": return Key(keyCode: 59, flag: .maskControl)
        case "fn": return Key(keyCode: 63, flag: .maskSecondaryFn)
        default: return nil
        }
    }

    private static func modifier(_ name: String) throws -> Key {
        guard let modifier = namedModifier(name) else {
            throw NativeFailure(code: "INVALID_ARGUMENT", message: "Unsupported key modifier: \(name)")
        }
        return modifier
    }

    static func modifierFlags(_ names: [String]) throws -> CGEventFlags {
        try names.reduce(into: CGEventFlags()) { flags, name in flags.formUnion(try modifier(name).flag) }
    }

    /// 要按哪个键，要不要另外按上档。打得出字的键按现在的布局找；布局上没有、或者要按着上档才打得出的，还是美式键盘的位置。
    /// 加号在美式键盘上是上档加等号；德语这类布局上它自己有一个键，直接按。
    static func place(_ name: String, command: Bool, layout: () -> KeyboardLayout?) throws -> (code: CGKeyCode, shift: Bool) {
        let plus = name == "+" || name.lowercased() == "plus"
        let usual = try keyCode(plus ? "=" : name)
        guard plus || name.count == 1, let layout = layout() else { return (usual, plus) }
        if let code = layout.key(typing: plus ? "+" : name.lowercased(), command: command, usual: usual) { return (code, false) }
        guard plus else { return (usual, false) }
        return (layout.key(typing: "+", shift: true, command: command, usual: usual) ?? usual, true)
    }

    /// 键名在美式键盘上的位置。
    static func keyCode(_ key: String) throws -> CGKeyCode {
        if let modifier = namedModifier(key) { return modifier.keyCode }
        switch key.lowercased() {
        case "kp_0": return 82
        case "kp_1": return 83
        case "kp_2": return 84
        case "kp_3": return 85
        case "kp_4": return 86
        case "kp_5": return 87
        case "kp_6": return 88
        case "kp_7": return 89
        case "kp_8": return 91
        case "kp_9": return 92
        case "kp_decimal": return 65
        case "kp_separator": return 95
        case "kp_multiply": return 67
        case "kp_add": return 69
        case "kp_clear": return 71
        case "kp_divide": return 75
        case "kp_enter": return 76
        case "kp_subtract": return 78
        case "kp_equal": return 81
        case "return", "enter": return 36
        case "tab": return 48
        case "space": return 49
        case "delete", "backspace": return 51
        case "escape", "esc": return 53
        case "capslock": return 57
        case "home": return 115
        case "pageup": return 116
        case "del", "forward_delete": return 117
        case "end": return 119
        case "pagedown": return 121
        case "left", "left_arrow": return 123
        case "right", "right_arrow": return 124
        case "down", "down_arrow": return 125
        case "up", "up_arrow": return 126
        case "f1": return 122
        case "f2": return 120
        case "f3": return 99
        case "f4": return 118
        case "f5": return 96
        case "f6": return 97
        case "f7": return 98
        case "f8": return 100
        case "f9": return 101
        case "f10": return 109
        case "f11": return 103
        case "f12": return 111
        case "a": return 0
        case "s": return 1
        case "d": return 2
        case "f": return 3
        case "h": return 4
        case "g": return 5
        case "z": return 6
        case "x": return 7
        case "c": return 8
        case "v": return 9
        case "b": return 11
        case "q": return 12
        case "w": return 13
        case "e": return 14
        case "r": return 15
        case "y": return 16
        case "t": return 17
        case "1": return 18
        case "2": return 19
        case "3": return 20
        case "4": return 21
        case "6": return 22
        case "5": return 23
        case "=": return 24
        case "9": return 25
        case "7": return 26
        case "-": return 27
        case "8": return 28
        case "0": return 29
        case "]": return 30
        case "o": return 31
        case "u": return 32
        case "[": return 33
        case "i": return 34
        case "p": return 35
        case "l": return 37
        case "j": return 38
        case "'": return 39
        case "k": return 40
        case ";": return 41
        case "\\": return 42
        case ",": return 43
        case "/": return 44
        case "n": return 45
        case "m": return 46
        case ".": return 47
        case "`": return 50
        default: throw RequestParameters.invalid("Unknown key name: \(key)")
        }
    }
}
