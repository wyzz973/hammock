import AppKit
import SwiftUI

/// 一种字：多大、多粗、行多高。名字说的是用在哪儿，数字照设计稿。
public struct Lettering: Sendable {
    public var size: CGFloat
    public var weight: Font.Weight
    /// 行高是字号的几倍（CSS 的 line-height）。
    public var leading: CGFloat
    public var tracking: CGFloat

    public init(size: CGFloat, weight: Font.Weight = .regular, leading: CGFloat = 1.55, tracking: CGFloat = 0) {
        self.size = size
        self.weight = weight
        self.leading = leading
        self.tracking = tracking
    }

    // 20 号以上的系统字，里面的中文会被缩小约二十分之一：设计稿的 29 要写 30.5，21 要写 22，看着才一样大。
    // 引导
    public static let title = Lettering(size: 30.5, weight: .semibold, leading: 36.25 / 30.5, tracking: -0.44)
    public static let lead = Lettering(size: 15, leading: 1.62)
    public static let hint = Lettering(size: 12.5, leading: 1.6)
    public static let tile = Lettering(size: 14.5, weight: .semibold, leading: 1.35)
    public static let tileNote = Lettering(size: 12, leading: 18.9 / 12)
    public static let go = Lettering(size: 15.5, weight: .semibold)
    public static let link = Lettering(size: 14)
    public static let field = Lettering(size: 14, tracking: 0.28)

    // 设置
    public static let heading = Lettering(size: 22, weight: .semibold, leading: 32.55 / 22, tracking: -0.21)
    /// 和 heading 一样大，写英文名字用。
    public static let name = Lettering(size: 21, weight: .semibold)
    public static let sheetHeading = Lettering(size: 18, weight: .semibold, tracking: 0.15)
    public static let intro = Lettering(size: 13)
    public static let group = Lettering(size: 13, weight: .semibold)
    public static let note = Lettering(size: 12)
    public static let row = Lettering(size: 14)
    public static let rowNote = Lettering(size: 12, leading: 1.45)
    public static let control = Lettering(size: 13)
    public static let controlStrong = Lettering(size: 13, weight: .semibold)
    public static let side = Lettering(size: 13.5)
    public static let sideStrong = Lettering(size: 13.5, weight: .semibold)
    public static let tag = Lettering(size: 12.5)

    // 两边都有
    public static let capsule = Lettering(size: 16, weight: .semibold)
    public static let capsuleSoft = Lettering(size: 16, weight: .medium)

    @MainActor private static let thinned: Void = UserDefaults.standard.register(defaults: ["AppleFontSmoothing": 0])
    /// 系统缺省会把字的笔画描粗一点，小号中文就糊成一片，和设计稿也不一样。只在这个应用里关掉：登记的是进程自己的缺省值，不存盘，用户自己设过的仍然算数。
    /// 要在头一个字画出来之前叫。
    @MainActor package static func thin() { thinned }

    /// 系统字一行自己有多高：照 SwiftUI 取整的办法算（它在 21 号前后换了一种取法）。
    static func natural(_ size: CGFloat) -> CGFloat {
        let font = NSFont.systemFont(ofSize: size)
        return font.ascender.rounded() + (-font.descender).rounded(size > 21 ? .toNearestOrAwayFromZero : .up)
    }
}

extension View {
    /// 用这种字写。会跟着系统的“文字大小”放大。
    public func lettering(_ kind: Lettering, _ tone: some ShapeStyle = Tone.text) -> some View {
        modifier(Lettered(kind: kind)).foregroundStyle(tone)
    }
}

private struct Lettered: ViewModifier {
    let kind: Lettering
    @Environment(\.look) private var look

    func body(content: Content) -> some View {
        let size = kind.size * look.scale
        let extra = size * kind.leading - Lettering.natural(size)
        content
            .font(.system(size: size, weight: kind.weight))
            .tracking(kind.tracking)
            .lineSpacing(max(0, extra))
            .padding(.vertical, extra / 2)
    }
}
