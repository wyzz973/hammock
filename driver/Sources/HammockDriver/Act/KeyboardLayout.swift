// 键盘布局：一个字现在在哪个键上。系统按布局解释键码，键码写死成美式键盘的位置，换了布局快捷键就按错了：法语键盘上 ⌘A 会变成 ⌘Q。
import Carbon.HIToolbox
import CoreGraphics
import Foundation

struct KeyboardLayout: Sendable {
    /// 系统的布局数据（UCKeyboardLayout）。
    private let data: Data

    init?(_ source: TISInputSource) {
        guard let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
        data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    }

    /// 现在用着的布局；开着拼音这类输入法时，是它垫着的那个。
    @Sendable static func current() -> KeyboardLayout? {
        // 这几个接口只能在主线程上调用。
        func read() -> KeyboardLayout? {
            guard let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue() else { return nil }
            return KeyboardLayout(source)
        }
        return Thread.isMainThread ? read() : DispatchQueue.main.sync(execute: read)
    }

    /// 打得出这个字的键；打不出是 nil。好几个键都行时，`usual` 行就还用它。
    /// `command`：按着 Command 时布局可能换一副样子（俄语布局这时候才打得出字母），先看那一副。
    func key(typing character: String, shift: Bool = false, command: Bool, usual: CGKeyCode) -> CGKeyCode? {
        let shifted = shift ? shiftKey : 0
        for modifiers in command ? [cmdKey | shifted, shifted] : [shifted] {
            if let code = ([usual] + Self.typing).first(where: { text($0, modifiers) == character }) { return code }
        }
        return nil
    }

    /// 主键区里打得出字的键。小键盘不算：法语布局的数字不按上档只有小键盘打得出，可应用认的是上面那一排。
    private static let typing: [CGKeyCode] = (0...50).filter { ![36, 48, 49].contains($0) }

    private func text(_ code: CGKeyCode, _ modifiers: Int) -> String {
        data.withUnsafeBytes { bytes in
            guard let layout = bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return "" }
            var dead: UInt32 = 0, count = 0, units = [UniChar](repeating: 0, count: 4)
            let status = UCKeyTranslate(layout, code, UInt16(kUCKeyActionDown), UInt32(modifiers >> 8), Self.shape,
                                        OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, units.count, &count, &units)
            return status == noErr ? String(utf16CodeUnits: units, count: count) : ""
        }
    }

    /// 键盘的形状一律按美式算（系统头文件里的 gestaltThirdPartyANSIKbd）。常用的布局在欧式键盘上算出来一样；
    /// 日文键盘把方括号挪了位置，写死的表从来没管过它，这里也不管。
    private static let shape: UInt32 = 40
}
