import AppKit
import SwiftUI

/// 系统里那几个辅助功能开关，加上字放大多少。整扇窗用同一份，由窗口的外壳填；零件只看这里，不各自去问系统。
public struct Look: Equatable, Sendable {
    /// 字放大几倍。
    public var scale: CGFloat
    /// 少一点动画：只留必要的变化。
    public var calm: Bool
    /// 降低透明度：半透明的换成实底。
    public var solid: Bool
    /// 增强对比度。
    public var strong: Bool
    /// 开着旁白。
    public var spoken: Bool

    public init(scale: CGFloat = 1, calm: Bool = false, solid: Bool = false, strong: Bool = false, spoken: Bool = false) {
        self.scale = scale
        self.calm = calm
        self.solid = solid
        self.strong = strong
        self.spoken = spoken
    }

    /// 系统里“文字大小”现在相当于几倍。只往大里放，不往小里缩。
    @MainActor public static var systemScale: CGFloat { min(1.35, max(1, NSFont.preferredFont(forTextStyle: .body).pointSize / 13)) }

    /// 控件的高：里面的字大了，它跟着高。
    func tall(_ height: CGFloat) -> CGFloat { (height * scale).rounded() }

    func motion(_ animation: Animation) -> Animation? { calm ? .easeInOut(duration: 0.18) : animation }
}

extension EnvironmentValues {
    @Entry public var look = Look()
}

/// 窗口最外面包一层：把系统的开关填进 look。fixed 是定死的（出图用），不看系统。
struct Looking<Content: View>: View {
    var fixed: Look?
    /// 用户在设置里关了动画。
    var calm = false
    @ViewBuilder let content: Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityVoiceOverEnabled) private var spoken
    @State private var scale = Look.systemScale

    var body: some View {
        content.environment(\.look, fixed ?? Look(scale: scale, calm: reduceMotion || calm, solid: reduceTransparency, strong: contrast == .increased, spoken: spoken))
            .typesettingLanguage(.explicit(Locale.Language(identifier: "zh-Hans"))) // 系统是英文的，引号会排成英文的斜撇
    }
}

/// 圆角。
public enum Round {
    public static let tray: CGFloat = 30
    public static let sheet: CGFloat = 20
    public static let desk: CGFloat = 16
    public static let well: CGFloat = 14
    public static let card: CGFloat = 13
    public static let field: CGFloat = 12
    public static let row: CGFloat = 10
    public static let item: CGFloat = 9
    public static let control: CGFloat = 8
}

/// 动画的快慢。和胶囊、虚拟鼠标是同一套手感（shell 的 Motion）。
public enum Pace {
    /// 换一样东西：大小、位置。回弹很小。
    public static let settle = Animation.spring(duration: 0.5, bounce: 0.13)
    /// 开关、分段这样的小东西。
    public static let snap = Animation.spring(duration: 0.28, bounce: 0.16)
    /// 鼠标移上去、按下去。
    public static let touch = Animation.easeOut(duration: 0.12)
    /// 旧的字先走，新的字晚一点来。
    public static let leave = Animation.easeIn(duration: 0.18)
    public static let arrive = Animation.easeOut(duration: 0.34).delay(0.1)
    /// 流光一秒转多少度。
    public static let flow = 67.5
    /// 呼吸一次几秒。
    public static let breath = 3.2

    static func breathe(_ t: Double) -> Double { 0.5 + 0.5 * sin(t / breath * 2 * .pi) }

    /// 像手一样起步和收尾。
    static func hand(_ u: Double) -> Double {
        let x = min(1, max(0, u))
        return x * x * x * (10 + x * (-15 + 6 * x))
    }

    static func easeOut(_ u: Double) -> Double {
        let left = 1 - min(1, max(0, u))
        return 1 - left * left * left
    }

    /// 在 a 到 b 这一段里走到了几成。
    static func part(_ u: Double, _ a: Double, _ b: Double) -> Double { min(1, max(0, (u - a) / (b - a))) }

    /// 带弧度的路线：从中点沿法线偏出一点。
    static func bow(from a: CGPoint, to b: CGPoint, _ t: Double, height: CGFloat) -> CGPoint {
        let dx = b.x - a.x, dy = b.y - a.y, d = max(1, hypot(dx, dy))
        let c = CGPoint(x: (a.x + b.x) / 2 - dy / d * height, y: (a.y + b.y) / 2 + dx / d * height)
        let s = 1 - t
        return CGPoint(x: s * s * a.x + 2 * s * t * c.x + t * t * b.x, y: s * s * a.y + 2 * s * t * c.y + t * t * b.y)
    }
}
