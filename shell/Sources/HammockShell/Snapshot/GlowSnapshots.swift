import AppKit
import ShellCore

/// 真鼠标的光：两种画法并排。“给真鼠标镀一层光”是用着的，“把彩色箭头垫在系统指针下面”只画在这张图里，留着对照。
/// 系统的指针永远画在最上面，截图里也照样合成上去。
@MainActor struct GlowSnapshots {
    let theme: Theme
    let scale: CGFloat

    private var g: GlassStyle { theme.glass }

    /// 四个时刻：停着、移动、按下、打字。
    private struct Moment {
        var title: String
        var cursor: NSCursor
        var frame: (CGPoint) -> GlowFrame
    }

    private var moments: [Moment] {
        let still = Moment(title: "停着", cursor: .arrow) { GlowFrame(center: $0, degrees: 20) }
        let moving = Moment(title: "移动", cursor: .arrow) { c in
            GlowFrame(center: c, trail: (1...4).map { k in
                let d = Double(k) * 17
                return GlowFrame.Ghost(point: CGPoint(x: Double(c.x) - d, y: Double(c.y) + d * 0.42 + 0.006 * d * d), opacity: 0.3 - 0.06 * Double(k - 1))
            }, degrees: 70)
        }
        let press = Moment(title: "按下", cursor: .pointingHand) { c in
            GlowFrame(center: c, scale: 0.86, ripples: [GlowFrame.Ripple(center: c, progress: 0.3)], degrees: 150)
        }
        let typing = Moment(title: "打字", cursor: .iBeam) { GlowFrame(center: $0, ring: 1.09, degrees: 230) }
        return [still, moving, press, typing]
    }

    /// 两种做法 × 四个时刻，浅色深色各一半。
    func comparison() -> CGImage? {
        // 没有应用对象时拿不到系统指针的图。这个应用设成“不许露面”，只为取图。
        NSApplication.shared.setActivationPolicy(.prohibited)
        let cell = CGSize(width: 230, height: 170), left: CGFloat = 176, top: CGFloat = 40
        let moments = moments
        let size = CGSize(width: left + cell.width * CGFloat(moments.count), height: top + cell.height * 4)
        guard let ctx = PaintKit.bitmap(size: size, scale: scale) else { return nil }
        ctx.setFillColor(CGColor(gray: 1, alpha: 1))
        ctx.fill(CGRect(origin: .zero, size: size))
        for (i, m) in moments.enumerated() {
            let t = PaintKit.line(m.title, font: .systemFont(ofSize: 14, weight: .semibold), color: RGBA(hex: 0x17333C).cgColor)
            PaintKit.draw(t, at: CGPoint(x: left + cell.width * (CGFloat(i) + 0.5) - t.width / 2, y: 0), lineHeight: top, in: ctx)
        }
        for (row, (title, note, arrow, dark)) in [("一、镀一层光", "浅色画面", false, false), ("一、镀一层光", "深色画面", false, true),
                                                  ("二、垫彩色箭头", "浅色画面", true, false), ("二、垫彩色箭头", "深色画面", true, true)].enumerated() {
            let y = top + cell.height * CGFloat(row)
            PaintKit.draw(PaintKit.line(title, font: .systemFont(ofSize: 15, weight: .semibold), color: RGBA(hex: 0x17333C).cgColor),
                          at: CGPoint(x: 20, y: y + cell.height / 2 - 24), lineHeight: 24, in: ctx)
            PaintKit.draw(PaintKit.line(note, font: .systemFont(ofSize: 13), color: RGBA(hex: 0x55727B).cgColor),
                          at: CGPoint(x: 20, y: y + cell.height / 2), lineHeight: 22, in: ctx)
            for (i, m) in moments.enumerated() {
                let box = CGRect(x: left + cell.width * CGFloat(i), y: y, width: cell.width, height: cell.height)
                ctx.saveGState()
                ctx.clip(to: box)
                background(box, dark: dark, typing: m.title == "打字", in: ctx)
                let tip = CGPoint(x: box.midX + (m.title == "移动" ? 24 : 0), y: box.midY - 6)
                let f = m.frame(tip)
                if arrow { drawArrow(f, in: ctx) } else { GlowPaint.draw(f, style: g, scale: scale, in: ctx) }
                Self.drawCursor(m.cursor, at: tip, scale: scale, in: ctx)
                ctx.restoreGState()
            }
        }
        return ctx.makeImage()
    }

    /// 第二种：彩色箭头垫在下面，尖端对齐；身后的光影和涟漪和第一种一样。
    private func drawArrow(_ f: GlowFrame, in ctx: CGContext) {
        for ghost in f.trail.reversed() {
            GlassSnapshot.drawCursor(ctx, tip: ghost.point, k: 1, degrees: 0, alpha: ghost.opacity, blurred: true, style: g, scale: scale)
        }
        for r in f.ripples { GlassSnapshot.drawRipple(ctx, center: r.center, progress: r.progress, style: g, scale: scale) }
        GlassSnapshot.drawCursor(ctx, tip: f.center, k: CGFloat(f.scale), degrees: 0, alpha: 1, blurred: false, style: g, scale: scale)
    }

    private func background(_ box: CGRect, dark: Bool, typing: Bool, in ctx: CGContext) {
        ctx.setFillColor((dark ? RGBA(hex: 0x14181D) : RGBA(hex: 0xFFFFFF)).cgColor)
        ctx.fill(box)
        let ink = dark ? RGBA(hex: 0xC9D2D8) : RGBA(hex: 0x39464D)
        let lines: [String] = typing ? ["收件人：张三", "主题：Q4 评审材料", "正文写到这里"] : ["新版引导上线之后，次日留存从", "31% 回到了 38%，样本都超过了", "四千人，结论比较稳。"]
        for (i, line) in lines.enumerated() {
            PaintKit.draw(PaintKit.line(line, font: .systemFont(ofSize: 14), color: ink.cgColor), at: CGPoint(x: box.minX + 18, y: box.minY + 44 + CGFloat(i) * 25), lineHeight: 25, in: ctx)
        }
    }

    /// 系统的指针（1 倍大小），热点对准 `at`。
    static func drawCursor(_ cursor: NSCursor, at: CGPoint, scale: CGFloat, in ctx: CGContext) {
        let image = cursor.image
        var box = CGRect(origin: .zero, size: image.size)
        let hints: [NSImageRep.HintKey: Any] = [.ctm: AffineTransform(scale: scale)]
        guard let cg = image.cgImage(forProposedRect: &box, context: nil, hints: hints) else { return }
        PaintKit.draw(cg, in: CGRect(x: at.x - cursor.hotSpot.x, y: at.y - cursor.hotSpot.y, width: image.size.width, height: image.size.height), in: ctx)
    }
}
