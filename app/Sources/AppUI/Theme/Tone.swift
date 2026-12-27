import SwiftUI

/// 颜色，只此一处。
///
/// 每一个都有浅深两种，跟着环境自己换；系统开了“增强对比度”，字和线再深一档。
/// 浅深都一样的那几个（渐变、光珠、胶囊上的字）在 Dye。
public struct Tone: ShapeStyle, Hashable, Sendable {
    private let light: Color, dark: Color
    private let strongLight: Color, strongDark: Color

    private init(_ light: Color, _ dark: Color, strong: (Color, Color)? = nil) {
        (self.light, self.dark) = (light, dark)
        (strongLight, strongDark) = strong ?? (light, dark)
    }

    public func resolve(in environment: EnvironmentValues) -> Color {
        color(dark: environment.colorScheme == .dark, strong: environment.look.strong)
    }

    public func color(dark: Bool, strong: Bool = false) -> Color {
        strong ? (dark ? strongDark : strongLight) : (dark ? self.dark : light)
    }

    // 字
    public static let text = Tone(Dye.ink, Color(hex: 0xEAF3F5), strong: (Color(hex: 0x0B2229), .white))
    public static let text2 = Tone(Dye.ink2, Color(hex: 0xA9BDC3), strong: (Color(hex: 0x2B4851), Color(hex: 0xDCE8EB)))
    public static let text3 = Tone(Color(hex: 0x6F8890), Color(hex: 0x8BA1A8), strong: (Color(hex: 0x3D5A63), Color(hex: 0xC8D7DB)))
    public static let link = Tone(Color(hex: 0x16799F), Color(hex: 0x7CCBF0), strong: (Color(hex: 0x0A5776), Color(hex: 0xA9E0FA)))
    public static let ok = Tone(Color(hex: 0x1C9E80), Color(hex: 0x5FDDBD), strong: (Color(hex: 0x0E6B55), Color(hex: 0x8FF0D6)))
    /// 一句“成了”，比 ok 再沉一点。
    public static let done = Tone(Color(hex: 0x137A62), Color(hex: 0x5FDDBD), strong: (Color(hex: 0x0B5846), Color(hex: 0x8FF0D6)))
    public static let warn = Tone(Color(hex: 0xB8562F), Color(hex: 0xFFB294), strong: (Color(hex: 0x8A3614), Color(hex: 0xFFCDB8)))

    // 底
    public static let bg = Tone(Color(hex: 0xF7FAFB), Color(hex: 0x1B2529))
    public static let side = Tone(Color(hex: 0xEDF4F6), Color(hex: 0x20292D))
    public static let card = Tone(.white, Color(hex: 0x253136))
    public static let selected = Tone(Dye.mintDeep.opacity(0.16), Color(hex: 0x5FDDBD, 0.18), strong: (Dye.mintDeep.opacity(0.3), Color(hex: 0x5FDDBD, 0.34)))
    /// 引导右边那一半。
    public static let pane = Tone(Color(hex: 0xFBFDFD), Color(hex: 0x1B2529))
    /// 引导里能挑的块，挑中了换 tileOn。
    public static let tile = Tone(Color(hex: 0xF0F6F7), Color(hex: 0x253136))
    public static let tileOn = Tone(.white, Color(hex: 0x2C3A40))
    /// 画“系统设置”那一小块的底。
    public static let well = Tone(Color(hex: 0xEEF4F6), Color(hex: 0x222D32))
    /// 四样东西里还没轮到的。
    public static let idle = Tone(Color(hex: 0xEBF2F4), Color(hex: 0x2A373D))
    public static let idleInk = Tone(Dye.ink3, Color(hex: 0x7F959C), strong: (Color(hex: 0x4D6972), Color(hex: 0xC8D7DB)))

    /// 挑中的、正轮到的，外面圈的那一圈。蓝圈只说键盘在这儿。
    public static let chosen = Tone(Dye.mintDeep, Dye.mintDeep, strong: (Color(hex: 0x0E6B55), Color(hex: 0x8FF0D6)))

    // 线
    public static let line = Tone(Dye.ink.opacity(0.09), .white.opacity(0.08), strong: (Dye.ink.opacity(0.4), .white.opacity(0.42)))
    public static let fieldLine = Tone(Dye.ink.opacity(0.18), .white.opacity(0.2), strong: (Dye.ink.opacity(0.62), .white.opacity(0.66)))

    // 控件
    /// 按不了的大按钮。
    public static let off = Tone(Color(hex: 0xE6EEF0), Color(hex: 0x2A373D))
    public static let offInk = Tone(Color(hex: 0x7F959C), Color(hex: 0x7E959E), strong: (Color(hex: 0x4D6972), Color(hex: 0xC0D0D5)))
    /// 关着的开关。
    public static let switchOff = Tone(Color(hex: 0xCBD8DC), Color(hex: 0x4A5B62), strong: (Color(hex: 0x7F959C), Color(hex: 0x8BA1A8)))
    /// 鼠标停在上面时盖的一层。
    public static let hover = Tone(Dye.ink.opacity(0.045), .white.opacity(0.06))
    /// 要他留神的那一条的底。
    public static let alarm = Tone(Color(hex: 0xFFF1EA), Color(hex: 0x3B2F2B))
    /// 小窗后面压暗的一层。
    public static let scrim = Tone(Color(hex: 0x12262E, 0.24), .black.opacity(0.32))
}

/// 浅深都一样的颜色。
public enum Dye {
    public static let ink = Color(hex: 0x17333C)
    public static let ink2 = Color(hex: 0x55727B)
    public static let ink3 = Color(hex: 0x8FA6AD)
    public static let mintDeep = Color(hex: 0x35CDA9)
    public static let aqua = Color(hex: 0x88D4F8)
    public static let aquaDeep = Color(hex: 0x43AEEE)
    public static let irisDeep = Color(hex: 0x8E9CF6)
    public static let peach = Color(hex: 0xFFCBB3)
    public static let peachDeep = Color(hex: 0xFF9F7C)
    /// 薄荷渐变上的字。
    public static let onTint = Color(hex: 0x0D4A46)

    /// 主按钮。
    public static let tint = LinearGradient(colors: [Color(hex: 0x9AF0DB), Color(hex: 0x7FD6F6)], startPoint: .top, endPoint: .bottom)
    /// 成了的那个圆、亮着的麦克风。
    public static let lit = LinearGradient(colors: [Color(hex: 0xA6F3DE), Color(hex: 0x6FDDBF)], startPoint: .top, endPoint: .bottom)
    /// 四样东西里已经给了的。
    public static let given = LinearGradient(colors: [Color(hex: 0xB4F3E2), Color(hex: 0x9ADFF6)], startPoint: .top, endPoint: .bottom)
    /// 音量条。
    public static let sound = LinearGradient(colors: [mintDeep, aquaDeep], startPoint: .top, endPoint: .bottom)
    /// 虚拟鼠标。
    public static let cursor = LinearGradient(stops: [.init(color: Color(hex: 0x3FE0BA), location: 0), .init(color: Color(hex: 0x48C2EE), location: 0.55), .init(color: Color(hex: 0x7AA6FF), location: 1)],
                                              startPoint: .topLeading, endPoint: .bottomTrailing)
    /// 光珠转一圈的颜色。
    public static let bead = [mintDeep, aquaDeep, irisDeep, peach, mintDeep]
}

extension Color {
    public init(hex: UInt32, _ opacity: Double = 1) {
        self.init(.sRGB, red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
}
