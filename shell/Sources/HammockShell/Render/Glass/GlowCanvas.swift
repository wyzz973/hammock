import AppKit
import QuartzCore
import ShellCore

/// 真鼠标的光怎么画：一团柔光，外面一圈流光环。图各画一次，之后只转、只挪、只改大小，不再重画。
/// 截图用的是同一批图。
enum GlowPaint {
    /// 一张图连四周的留白有多大。
    static func side(_ s: InkStyle) -> CGFloat { CGFloat(s.glowDiameter) + 8 }

    /// 柔光：薄荷、湖蓝、雾紫绕一圈，中心最浓，到边上正好没有。
    static func halo(style g: GlassStyle, scale: CGFloat) -> CGImage? {
        let s = g.screenInk, side = side(s), c = CGPoint(x: side / 2, y: side / 2), r = CGFloat(s.glowDiameter) / 2
        guard let ctx = PaintKit.bitmap(size: CGSize(width: side, height: side), scale: scale), let colors = GlassPaint.gradient(s.glowStops(g)) else { return nil }
        CGContextDrawConicGradient(ctx, colors, c, -.pi / 2)
        // 从中心往外按平方淡下去，边上没有一圈看得见的界线。
        let steps = (0...12).map { Double($0) / 12 }
        let fall = steps.map { CGColor(gray: 0, alpha: s.glowOpacity * pow(1 - $0 * $0, 1.6)) }
        guard let radial = CGGradient(colorsSpace: CGColorSpaceCreateDeviceGray(), colors: fall as CFArray, locations: steps.map { CGFloat($0) }) else { return nil }
        ctx.setBlendMode(.destinationIn)
        ctx.drawRadialGradient(radial, startCenter: c, startRadius: 0, endCenter: c, endRadius: r, options: [.drawsAfterEndLocation])
        return ctx.makeImage()
    }

    /// 流光环：和胶囊、窗口外缘同一束光。底下一道很细的白，深色浅色画面上都看得见。
    static func ring(style g: GlassStyle, scale: CGFloat) -> CGImage? {
        let s = g.screenInk, side = side(s), c = CGPoint(x: side / 2, y: side / 2), r = CGFloat(s.ringDiameter) / 2
        guard let ctx = PaintKit.bitmap(size: CGSize(width: side, height: side), scale: scale), let colors = GlassPaint.gradient(g.rimStops) else { return nil }
        let circle = CGPath(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r), transform: nil)
        ctx.saveGState()
        ctx.setShadow(offset: .zero, blur: 3 * scale, color: g.aquaDeep.withAlpha(0.45).cgColor)
        PaintKit.stroke(circle, RGBA(1, 1, 1, 0.55), width: CGFloat(s.ringWidth) + 1, in: ctx)
        ctx.restoreGState()
        ctx.addPath(circle)
        ctx.setLineWidth(CGFloat(s.ringWidth))
        ctx.replacePathWithStrokedPath()
        ctx.clip()
        CGContextDrawConicGradient(ctx, colors, c, -.pi / 2)
        return ctx.makeImage()
    }

    /// 截图：把这一刻的光画进 `ctx`（全局坐标，翻转）。
    @MainActor static func draw(_ f: GlowFrame, style g: GlassStyle, scale: CGFloat, in ctx: CGContext) {
        guard let halo = halo(style: g, scale: scale), let ring = ring(style: g, scale: scale) else { return }
        let side = side(g.screenInk)
        func put(_ image: CGImage, _ at: CGPoint, _ k: Double, _ alpha: Double) {
            ctx.saveGState()
            ctx.translateBy(x: at.x, y: at.y)
            ctx.rotate(by: CGFloat(f.degrees) * .pi / 180)
            ctx.scaleBy(x: CGFloat(k), y: CGFloat(k))
            ctx.setAlpha(alpha)
            PaintKit.draw(image, in: CGRect(x: -side / 2, y: -side / 2, width: side, height: side), in: ctx)
            ctx.restoreGState()
        }
        for (i, ghost) in f.trail.enumerated().reversed() { put(halo, ghost.point, shrink(i), f.level * ghost.opacity / g.screenInk.glowOpacity) }
        for r in f.ripples { GlassSnapshot.drawRipple(ctx, center: r.center, progress: r.progress, style: g, scale: scale) }
        put(halo, f.center, f.scale, f.level)
        put(ring, f.center, f.scale * f.ring, f.level)
    }

    /// 光影一个比一个小。
    static func shrink(_ i: Int) -> Double { 0.92 - 0.08 * Double(i) }
}

/// 一块屏幕上真鼠标的光。只是把 GlowFrame 摆成图层，规则都在 GlowTrack 里。
@MainActor final class GlowCanvas: NSView {
    var theme: Theme {
        didSet { if theme != oldValue { load() } }
    }

    /// 这块屏幕的范围（屏幕点坐标，y 向下）。
    private(set) var screen: CGRect = .zero
    private var scale: CGFloat = 2
    private let group = CALayer()
    private let halo = CALayer()
    private let ring = CALayer()
    private var ghosts: [CALayer] = []
    private var ripples: [CALayer] = []
    private var frames: RippleFrames?

    init(theme: Theme) {
        self.theme = theme
        super.init(frame: .zero)
        layer = CALayer()
        wantsLayer = true
        let quiet: [String: any CAAction] = ["position": NSNull(), "bounds": NSNull(), "opacity": NSNull(), "contents": NSNull(), "transform": NSNull(), "hidden": NSNull()]
        ghosts = (0..<max(0, theme.glass.ghostCount)).map { _ in CALayer() }
        ripples = (0..<3).map { _ in CALayer() }
        for l in ghosts.reversed() + ripples + [group] {
            l.actions = quiet
            l.isHidden = true
            layer?.addSublayer(l)
        }
        for l in [halo, ring] {
            l.actions = quiet
            group.addSublayer(l)
        }
        group.actions = quiet
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func place(screen: CGRect, scale: CGFloat) {
        self.screen = screen
        self.scale = scale
        frame = CGRect(origin: .zero, size: screen.size)
        load()
    }

    /// 图各画一次。
    private func load() {
        let g = theme.glass, side = GlowPaint.side(g.screenInk), box = CGRect(x: 0, y: 0, width: side, height: side)
        let glow = GlowPaint.halo(style: g, scale: scale)
        frames = RippleFrames(style: g, scale: scale)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (l, image) in [(halo, glow), (ring, GlowPaint.ring(style: g, scale: scale))] + ghosts.map({ ($0, glow) }) {
            l.bounds = box
            l.contentsScale = scale
            l.contents = image
        }
        halo.position = .zero
        ring.position = .zero
        CATransaction.commit()
    }

    /// 摆成这一刻的样子；nil 是熄了。返回这块屏幕上现在有没有东西。
    @discardableResult func show(_ f: GlowFrame?) -> Bool {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        guard let f, screen.insetBy(dx: -80, dy: -80).contains(f.center) || f.ripples.contains(where: { screen.insetBy(dx: -60, dy: -60).contains($0.center) }) else {
            for l in ghosts + ripples + [group] { l.isHidden = true }
            return false
        }
        func up(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x - screen.minX, y: screen.maxY - p.y) }
        func turned(_ k: Double) -> CATransform3D { CATransform3DScale(CATransform3DMakeRotation(-CGFloat(f.degrees) * .pi / 180, 0, 0, 1), CGFloat(k), CGFloat(k), 1) }
        group.isHidden = f.level <= 0
        group.position = up(f.center)
        group.opacity = Float(f.level)
        halo.transform = turned(f.scale)
        ring.transform = turned(f.scale * f.ring)
        for (i, l) in ghosts.enumerated() {
            guard i < f.trail.count else { l.isHidden = true; continue }
            l.isHidden = false
            l.position = up(f.trail[i].point)
            l.opacity = Float(f.level * f.trail[i].opacity / theme.glass.screenInk.glowOpacity)
            l.transform = turned(GlowPaint.shrink(i))
        }
        for (i, l) in ripples.enumerated() {
            guard i < f.ripples.count, let frames else { l.isHidden = true; continue }
            let r = GlassMotion.ripple(f.ripples[i].progress, from: theme.glass.rippleFrom, to: theme.glass.rippleTo)
            l.isHidden = r.opacity <= 0
            l.bounds = CGRect(x: 0, y: 0, width: frames.side, height: frames.side)
            l.contents = frames.image(radius: r.radius)
            l.position = up(f.ripples[i].center)
            l.opacity = Float(r.opacity)
        }
        return true
    }
}
