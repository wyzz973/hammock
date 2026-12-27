// 按现在的键盘布局找键：美式、ABC、拼音底下每个键都和写死的那张表一样，别的布局按它自己的位置。
// 只读系统自带的布局数据，不切输入法，不发按键。
import Carbon.HIToolbox
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

/// 打得出字的键在美式键盘上的位置。
private let printable: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33,
    "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
]
/// 别的键：不管什么布局都在这儿。
private let fixed: [String: CGKeyCode] = [
    "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51, "escape": 53, "esc": 53, "capslock": 57,
    "command": 55, "cmd": 55, "shift": 56, "option": 58, "alt": 58, "control": 59, "ctrl": 59, "fn": 63,
    "home": 115, "pageup": 116, "del": 117, "forward_delete": 117, "end": 119, "pagedown": 121,
    "left": 123, "left_arrow": 123, "right": 124, "right_arrow": 124, "down": 125, "down_arrow": 125, "up": 126, "up_arrow": 126,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    "kp_0": 82, "kp_1": 83, "kp_2": 84, "kp_3": 85, "kp_4": 86, "kp_5": 87, "kp_6": 88, "kp_7": 89, "kp_8": 91, "kp_9": 92,
    "kp_decimal": 65, "kp_separator": 95, "kp_multiply": 67, "kp_add": 69, "kp_clear": 71, "kp_divide": 75, "kp_enter": 76, "kp_subtract": 78, "kp_equal": 81,
]

@Test func everyKeyNameKeepsItsPlaceOnTheUSKeyboard() throws {
    #expect(printable.count == 47 && fixed.count == 62)
    for (name, code) in printable.merging(fixed, uniquingKeysWith: { first, _ in first }) {
        #expect(try KeyboardInput.keyCode(name) == code, "\(name)")
        #expect(try KeyboardInput.keyCode(name.uppercased()) == code, "\(name.uppercased())")
    }
    for name in ["", "+", "plus", "?", "é", "ａ", "f13", "kp_", "volumeup"] {
        #expect(throws: NativeFailure.self, "\(name)") { try KeyboardInput.keyCode(name) }
    }
}

@MainActor private func layout(_ id: String) throws -> KeyboardLayout {
    let filter = [kTISPropertyInputSourceID as String: "com.apple.keylayout.\(id)"] as CFDictionary
    let sources = try #require(TISCreateInputSourceList(filter, true)?.takeRetainedValue() as? [TISInputSource])
    let source = try #require(sources.first)
    return try #require(KeyboardLayout(source))
}

/// 拼音输入法垫着的是它自己那张布局：不按 ⌘ 时标点打出来是中文的，也不能因此换地方。
@MainActor @Test(arguments: ["US", "ABC", "PinyinKeyboard", "TraditionalPinyinKeyboard"])
func usAndPinyinLayoutsKeepEveryKeyWhereItWas(_ id: String) throws {
    let layout = try layout(id)
    for command in [false, true] {
        for (name, code) in printable.merging(fixed, uniquingKeysWith: { first, _ in first }) {
            for name in [name, name.uppercased()] {
                let place = try KeyboardInput.place(name, command: command, layout: { layout })
                #expect(place.code == code && !place.shift, "\(name) \(command)")
            }
        }
        for name in ["+", "plus", "PLUS"] {
            let place = try KeyboardInput.place(name, command: command, layout: { layout })
            #expect(place.code == 24 && place.shift, "\(name) \(command)")
        }
    }
    for modifiers in [[], ["command"], ["command", "shift"], ["control"], ["option"], ["shift"]] {
        for name in Array(printable.keys) + Array(fixed.keys) + ["+", "plus"] {
            #expect(try ScreenKey(name, modifiers: modifiers, layout: { layout }) == ScreenKey(name, modifiers: modifiers), "\(modifiers) \(name)")
        }
    }
}

@MainActor @Test func shortcutsFollowTheLayoutThatTheApplicationReadsThemWith() throws {
    /// 只写挪了的；别的都还在美式键盘的位置。
    func check(_ id: String, command: Bool = true, moved: [String: CGKeyCode], plus: (code: CGKeyCode, shift: Bool)) throws {
        let layout = try layout(id)
        for (name, usual) in printable {
            let place = try KeyboardInput.place(name, command: command, layout: { layout })
            #expect(place.code == moved[name] ?? usual && !place.shift, "\(id) \(name) \(place)")
        }
        for (name, code) in fixed { #expect(try KeyboardInput.place(name, command: command, layout: { layout }).code == code, "\(id) \(name)") }
        let found = try KeyboardInput.place("+", command: command, layout: { layout })
        #expect(found.code == plus.code && found.shift == plus.shift, "\(id) \(found)")
    }
    // 法语：照美式键盘的位置按，⌘A 就成了退出、⌘Z 成了关窗口。数字要按着上档才打得出，还按上面那一排。
    let azerty: [String: CGKeyCode] = ["a": 12, "q": 0, "z": 13, "w": 6, "m": 41, ",": 46, ";": 43, "-": 24, "=": 44, "'": 21, "`": 42]
    try check("French", moved: azerty, plus: (44, true))
    try check("French", command: false, moved: azerty, plus: (44, true))
    // 德语：加号自己有一个键，不用按上档。
    try check("German", moved: ["z": 16, "y": 6, "-": 44], plus: (30, false))
    // 瑞士德语：加号在 1 那个键的上档。
    try check("SwissGerman", moved: ["z": 16, "y": 6, "-": 44, "'": 27], plus: (18, true))
    let dvorak: [String: CGKeyCode] = [
        "s": 41, "d": 4, "f": 16, "h": 38, "g": 32, "z": 44, "x": 11, "c": 34, "v": 47, "b": 45, "q": 7, "w": 43, "e": 2, "r": 31, "y": 17, "t": 40,
        "=": 30, "-": 39, "]": 24, "o": 1, "u": 3, "[": 27, "i": 5, "p": 15, "l": 35, "j": 8, "'": 12, "k": 9, ";": 6, ",": 13, "/": 33, "n": 37, ".": 14,
    ]
    try check("Dvorak", moved: dvorak, plus: (30, true))
    // 按着 ⌘ 时换回美式位置的那种：单按还是 Dvorak 的。
    try check("DVORAK-QWERTYCMD", moved: [:], plus: (24, true))
    try check("DVORAK-QWERTYCMD", command: false, moved: dvorak, plus: (30, true))
    // 俄语：字母只有按着 ⌘ 才打得出，都在美式的位置；单按打不出的也留在原处。
    try check("Russian", moved: [:], plus: (24, true))
    try check("Russian", command: false, moved: ["]": 50], plus: (24, true))
}

@MainActor @Test func aFrenchSelectAllPressesTheKeyThatTypesA() throws {
    let french = try layout("French")
    #expect(try ScreenKey("A", modifiers: ["cmd"], layout: { french }).code == 12)
    let german = try layout("German")
    #expect(try ScreenKey("plus", modifiers: ["command"], layout: { german }).modifiers == ["command"])
    #expect(try ScreenKey("plus", modifiers: ["command", "shift"], layout: { german }).modifiers == ["command", "shift"])
}

/// 真的在用的那一套接着系统现在的布局，主线程上、别的线程上都问得到。
@Test func theRealWorldReadsTheCurrentLayout() async {
    let here = KeyboardLayout.current() != nil
    let main = await MainActor.run { KeyboardLayout.current() != nil }
    #expect(here && main)
    #expect(ScreenHandsWorld.system(events: SystemInputEvents()).layout() != nil)
}
