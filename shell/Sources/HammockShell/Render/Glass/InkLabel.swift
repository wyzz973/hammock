import AppKit
import QuartzCore
import ShellCore

/// 墨旁边的小标签：一小块原生玻璃，深色字，最多两行。
@MainActor struct InkLabelText {
    let lines: [PaintKit.TextLine]
    let size: CGSize
    private let style: InkStyle

    init(_ text: String, style: InkStyle, ink: RGBA) {
        self.style = style
        let room = CGFloat(style.labelMaxWidth - 2 * style.labelPadding)
        lines = PaintKit.wrapped(text.trimmingCharacters(in: .whitespacesAndNewlines), font: style.labelFont.nsFont, color: ink.cgColor,
                                 maxWidth: room, maxLines: style.labelMaxLines)
        let width = min(room, lines.map(\.width).max() ?? 0)
        size = CGSize(width: ceil(width) + 2 * CGFloat(style.labelPadding),
                      height: CGFloat(style.labelHeight + Double(max(0, lines.count - 1)) * style.labelLineHeight))
    }

    /// 字画在 `origin` 为左上角的标签里（翻转坐标）。
    func draw(at origin: CGPoint, in ctx: CGContext) {
        let h = CGFloat(style.labelLineHeight)
        let top = (size.height - h * CGFloat(lines.count)) / 2
        for (i, line) in lines.enumerated() {
            PaintKit.draw(line, at: CGPoint(x: origin.x + CGFloat(style.labelPadding), y: origin.y + top + CGFloat(i) * h), lineHeight: h, in: ctx)
        }
    }

    func image(scale: CGFloat) -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        draw(at: .zero, in: ctx)
        return ctx.makeImage()
    }
}

/// 标签出来的样子：缩放 0.92 → 1，略带回弹，同时淡入。
enum InkLabelMotion {
    static func appear(_ elapsed: Double, style: InkStyle, reducedMotion: Bool) -> (scale: CGFloat, opacity: Double) {
        guard elapsed > 0 else { return (CGFloat(style.labelScale), 0) }
        let u = min(1, elapsed / max(0.001, style.labelIn))
        if reducedMotion { return (1, u) }
        // 冲过一点再回来：时长里走完，不拖尾巴。
        let k = 1 + 2.2 * style.labelBounce * 6
        let back = 1 + (k + 1) * pow(u - 1, 3) + k * pow(u - 1, 2)
        return (CGFloat(style.labelScale + (1 - style.labelScale) * back), min(1, u * 1.6))
    }
}
