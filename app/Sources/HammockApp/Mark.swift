import AppKit

/// 菜单栏上的标志：应用图标里的那张吊床和躺着的光标（docs/ux/setup/icon.html），只留轮廓，单色，深色浅色由系统上色。
@MainActor
enum Mark {
    static let size = NSSize(width: 18, height: 18)

    /// alert：右下角加一个小点。says：读屏念的。
    static func image(alert: Bool, says: String) -> NSImage {
        let image = NSImage(size: size, flipped: true) { _ in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            draw(in: context, alert: alert)
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = says
        return image
    }

    /// 画在 18×18 里，左上角起。
    private static func draw(in context: CGContext, alert: Bool) {
        let left = CGPoint(x: 2.4, y: 9.4), right = CGPoint(x: 15.6, y: 9.4)
        context.addPath(pointer)
        context.move(to: left)
        context.addCurve(to: right, control1: CGPoint(x: 5.2, y: 13.6), control2: CGPoint(x: 12.8, y: 13.6))
        context.addCurve(to: left, control1: CGPoint(x: 14.5, y: 18.8), control2: CGPoint(x: 3.5, y: 18.8))
        context.closePath()
        for knot in [left, right] { context.addEllipse(in: CGRect(x: knot.x - 1.2, y: knot.y - 1.2, width: 2.4, height: 2.4)) }
        context.fillPath()
        // 两头的绳子
        context.setLineWidth(1.2)
        context.setLineCap(.round)
        context.move(to: CGPoint(x: 0.7, y: 7.4))
        context.addLine(to: left)
        context.move(to: CGPoint(x: 17.3, y: 7.4))
        context.addLine(to: right)
        context.strokePath()
        guard alert else { return }
        // 点的四周空出一圈，不然和吊床糊成一块
        let dot = CGRect(x: 13.4, y: 13.2, width: 4.4, height: 4.4)
        context.setBlendMode(.clear)
        context.fillEllipse(in: dot.insetBy(dx: -1.1, dy: -1.1))
        context.setBlendMode(.normal)
        context.fillEllipse(in: dot)
    }

    /// 图标里的那只光标，缩小、斜着放。
    private static let pointer: CGPath = {
        let path = CGMutablePath()
        path.move(to: CGPoint(x: 7.6, y: 5.2))
        path.addLine(to: CGPoint(x: 27.6, y: 13.5))
        path.addCurve(to: CGPoint(x: 27.4, y: 17), control1: CGPoint(x: 29.2, y: 14.2), control2: CGPoint(x: 29.1, y: 16.5))
        path.addLine(to: CGPoint(x: 19.7, y: 19.3))
        path.addLine(to: CGPoint(x: 16.4, y: 26.7))
        path.addCurve(to: CGPoint(x: 12.9, y: 26.4), control1: CGPoint(x: 15.7, y: 28.3), control2: CGPoint(x: 13.4, y: 28.1))
        path.addLine(to: CGPoint(x: 5, y: 7.8))
        path.addCurve(to: CGPoint(x: 7.6, y: 5.2), control1: CGPoint(x: 4.5, y: 6.1), control2: CGPoint(x: 6, y: 4.6))
        path.closeSubpath()
        var place = CGAffineTransform(translationX: 4.7, y: 0.6).rotated(by: -6 * .pi / 180).scaledBy(x: 0.46, y: 0.46).translatedBy(x: -5, y: -5)
        return path.copy(using: &place)!
    }()
}
