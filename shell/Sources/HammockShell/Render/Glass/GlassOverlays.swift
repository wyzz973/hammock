import AppKit
import QuartzCore
import ShellCore

// 覆盖层（docs/ux/v4/index.html）：
// - 屏幕边缘：18pt 的柔光加 4pt 的亮边，执行期间呼吸，开始和完成时亮一下，确认时换暖色。
// - 点击的涟漪，和截图用的画法（彩色箭头、涟漪、屏幕边缘、气泡）。

/// 一束会转的 conic 渐变，用遮罩决定它出现在哪（环、框、柔边）。
final class ConicSweep {
    let container = CALayer()
    private let gradient = CAGradientLayer()

    init(stops: [GradientStop]) {
        gradient.type = .conic
        gradient.startPoint = CGPoint(x: 0.5, y: 0.5)
        gradient.endPoint = CGPoint(x: 0.5, y: 0)
        gradient.contentsScale = 0.5
        setStops(stops)
        container.addSublayer(gradient)
        for l in [container, gradient] as [CALayer] {
            l.actions = ["transform": NSNull(), "bounds": NSNull(), "position": NSNull(), "opacity": NSNull(), "contents": NSNull()]
        }
    }

    func setStops(_ stops: [GradientStop]) {
        gradient.colors = stops.map(\.color.cgColor)
        gradient.locations = stops.map { NSNumber(value: $0.location) }
    }

    /// 铺满 `bounds`，渐变绕 `center` 转到 `degrees`（CSS 的 from 角，顺时针）。
    func update(bounds: CGRect, center: CGPoint, degrees: Double) {
        container.frame = bounds
        let side = 2 * max(hypot(center.x - bounds.minX, center.y - bounds.minY), hypot(bounds.maxX - center.x, bounds.maxY - center.y))
        gradient.bounds = CGRect(x: 0, y: 0, width: side, height: side)
        gradient.position = CGPoint(x: center.x - bounds.minX, y: center.y - bounds.minY)
        gradient.transform = CATransform3DMakeRotation(-CGFloat(degrees) * .pi / 180, 0, 0, 1)
    }
}

enum GlassMasks {
    /// 贴着屏幕四边的一圈光：边缘往里 `width` 宽的框，高斯模糊 σ = `sigma`，整体虚化。最外面最亮，往里平滑地没了。
    /// 按公式一个像素一个像素地算：用投影画的话，框本身和它的影子之间有一道台阶，一直亮着时像屏幕里套着一个框。
    static func edgeFrame(size: CGSize, width: CGFloat, sigma: CGFloat, scale: CGFloat) -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: size, scale: scale), let data = ctx.data else { return nil }
        // 模糊过的框 = 1 − 横竖两个方向上“在框里面多少”的乘积；屏幕边上正好归到 1。
        func inside(_ count: Int, _ length: CGFloat) -> [Double] {
            func passed(_ d: Double) -> Double { 0.5 * (1 + erf((d - Double(width)) / Double(sigma) / 2.0.squareRoot())) }
            let edge = passed(0)
            return (0..<count).map { i in
                let d = (Double(i) + 0.5) / Double(scale)
                return max(0, (passed(min(d, Double(length) - d)) - edge) / (1 - edge))
            }
        }
        let across = inside(ctx.width, size.width), down = inside(ctx.height, size.height)
        for (row, y) in down.enumerated() {
            let line = (data + row * ctx.bytesPerRow).assumingMemoryBound(to: UInt32.self)
            for (column, x) in across.enumerated() {
                // 只有不透明度有用，颜色留黑。
                line[column] = CFSwapInt32HostToBig(UInt32((255 * (1 - x * y)).rounded()))
            }
        }
        return ctx.makeImage()
    }
}

/// 涟漪的 24 帧（半径 5→32pt）：描边和外发光的宽度不随半径缩放（原型里涟漪是改尺寸的圆，1.5pt 的边一直是 1.5pt）。
/// 在后台线程上画，第一次点击之前就画好了。
final class RippleFrames: @unchecked Sendable {
    static let count = 24
    let scale: CGFloat
    let side: CGFloat
    private let lock = NSLock()
    private var images: [CGImage?] = Array(repeating: nil, count: RippleFrames.count)
    private let from: Double
    private let to: Double

    init(style g: GlassStyle, scale: CGFloat) {
        self.scale = scale
        from = g.rippleFrom
        to = g.rippleTo
        side = CGFloat(g.rippleTo + 20) * 2
        let side = self.side
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            for i in 0..<Self.count {
                let r = CGFloat(from + (to - from) * Double(i) / Double(Self.count - 1))
                guard let ctx = PaintKit.bitmap(size: CGSize(width: side, height: side), scale: scale) else { continue }
                let c = CGPoint(x: side / 2, y: side / 2)
                let circle = CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r)
                // 外发光：0 0 16px rgba(143,232,208,.7)，只在圆外。
                PaintKit.outerShadow(CGPath(ellipseIn: circle, transform: nil), color: g.mint.withAlpha(0.7), offsetY: 0, blur: 16, scale: scale, in: ctx)
                // 里面：radial-gradient(circle, 透明 52%, rgba(255,255,255,.4) 100%)。
                let colors = [RGBA(1, 1, 1, 0).cgColor, RGBA(1, 1, 1, 0).cgColor, RGBA(1, 1, 1, 0.4).cgColor] as CFArray
                if let radial = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors, locations: [0, 0.52, 1]) {
                    ctx.saveGState()
                    ctx.addPath(CGPath(ellipseIn: circle, transform: nil))
                    ctx.clip()
                    ctx.drawRadialGradient(radial, startCenter: c, startRadius: 0, endCenter: c, endRadius: r, options: [])
                    ctx.restoreGState()
                }
                // inset 0 0 0 1.5px 白边，0 0 0 1.5px 湖蓝外边。
                PaintKit.stroke(CGPath(ellipseIn: circle.insetBy(dx: 0.75, dy: 0.75), transform: nil), RGBA(1, 1, 1, 0.95), width: 1.5, in: ctx)
                PaintKit.stroke(CGPath(ellipseIn: circle.insetBy(dx: -0.75, dy: -0.75), transform: nil), g.aquaDeep.withAlpha(0.55), width: 1.5, in: ctx)
                let image = ctx.makeImage()
                lock.withLock { images[i] = image }
            }
        }
    }

    /// 离半径 `r` 最近的一帧（还没画好时返回 nil）。
    func image(radius r: Double) -> CGImage? {
        let i = Int(((r - from) / (to - from) * Double(Self.count - 1)).rounded())
        return lock.withLock { images[min(Self.count - 1, max(0, i))] }
    }
}

// MARK: - 屏幕边缘的流光

@MainActor final class GlassAmbientVisuals: AmbientVisuals {
    let layer = CALayer()
    var theme: Theme

    private let coolSoft: ConicSweep
    private let coolBright: ConicSweep
    private let warmSoft: ConicSweep
    private let warmBright: ConicSweep
    private let masks = (coolSoft: CALayer(), coolBright: CALayer(), warmSoft: CALayer(), warmBright: CALayer())
    private var size: CGSize = .zero
    private var mode: AmbientMode = .off
    private var cool = 0.0
    private var warm = 0.0
    /// 动手时那一档有多亮（现在的、要去的）。
    private var strength = 1.0
    private var strengthGoal = 1.0
    private var flashStart: Double?
    private var spinStart: Double?
    private var clock: FrameClock?
    private let started = CACurrentMediaTime()
    /// 它在看这块屏幕：很淡的一档（0…1，乘 edgeWatchOpacity）。
    private var watching = false
    private var faint = 0.0
    /// 开始看时沿边走一圈（和淡入同时，约 0.6 秒）。
    private var walkStart: Double?
    /// 不转的时候停在哪个角度（停转时接着上一刻的角度，不跳）；再转起来时也从这里接着转。
    private var restAngle = 0.0
    private var rotationOffset = 0.0

    private var g: GlassStyle { theme.glass }

    init(theme: Theme) {
        self.theme = theme
        coolSoft = ConicSweep(stops: theme.glass.edgeStops)
        coolBright = ConicSweep(stops: theme.glass.edgeStops)
        warmSoft = ConicSweep(stops: theme.glass.warmStops)
        warmBright = ConicSweep(stops: theme.glass.warmStops)
        for (sweep, mask) in [(coolSoft, masks.coolSoft), (coolBright, masks.coolBright), (warmSoft, masks.warmSoft), (warmBright, masks.warmBright)] {
            mask.actions = ["contents": NSNull(), "frame": NSNull(), "bounds": NSNull(), "position": NSNull()]
            sweep.container.mask = mask
            sweep.container.opacity = 0
            layer.addSublayer(sweep.container)
        }
    }

    var onIdle: (() -> Void)?

    func attach(to view: NSView) {
        clock = FrameClock(host: view)
    }

    private func wake() {
        guard let clock, !clock.isRunning else { return }
        clock.run("ambient", fps: 30) { [weak self] now in
            guard let self else { return false }
            let busy = self.step(now)
            // 静止的淡流光不用逐帧画，但还亮着：时钟停，面板留着。
            if !busy, !self.isVisible { self.onIdle?() }
            return busy
        }
    }

    func update(bounds: CGRect, scale: CGFloat) {
        guard bounds.size != size else { return }
        size = bounds.size
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.frame = bounds
        let soft = GlassMasks.edgeFrame(size: size, width: g.edgeSoftWidth, sigma: g.edgeSoftBlur, scale: 0.25)
        let bright = GlassMasks.edgeFrame(size: size, width: g.edgeBrightWidth, sigma: g.edgeBrightBlur, scale: 0.5)
        for (mask, image) in [(masks.coolSoft, soft), (masks.warmSoft, soft), (masks.coolBright, bright), (masks.warmBright, bright)] {
            mask.frame = layer.bounds
            mask.contents = image
        }
        CATransaction.commit()
    }

    func setMode(_ newMode: AmbientMode) {
        if newMode == .cool, mode == .off { spinStart = CACurrentMediaTime() }
        // 从静止转起来：接着静止时的角度转，淡的那一档不会跳一下。
        if newMode != .off, mode == .off { rotationOffset = restAngle - (CACurrentMediaTime() - started) * g.degreesPerSecond }
        mode = newMode
        if newMode != .off { wake() }
    }

    func flash() {
        flashStart = CACurrentMediaTime()
        wake()
    }

    func setStrength(_ new: Double) { strengthGoal = new }

    func setWatching(_ on: Bool) {
        guard on != watching else { return }
        watching = on
        // 开始看：淡入的同时沿边走一圈之后静止；减少动态效果时不走，直接淡入（规格第 9 节）。
        walkStart = on && !MotionPreference.reduced() ? CACurrentMediaTime() : nil
        wake()
    }

    var isVisible: Bool { mode != .off || cool > 0.01 || warm > 0.01 || flashStart != nil || faint > 0.01 }

    /// 画一帧；返回还要不要接着画（静止的淡流光不用）。
    @discardableResult func step(_ now: Double) -> Bool {
        guard size != .zero else { return false }
        let reduced = MotionPreference.reduced()
        let t = now - started
        let breathe = reduced ? 0.5 : GlassMotion.breathe(t, period: g.breathePeriod)
        let fadeIn = 1 / (g.edgeFadeIn * 30), fadeOut = 1 / (g.edgeFadeOut * 30)
        // 正熄着的时候保持原来的亮度熄，不会突然亮一截。
        if mode != .off { strength = cool <= 0 ? strengthGoal : strength + max(-fadeIn, min(fadeIn, strengthGoal - strength)) }
        cool = mode == .cool ? min(1, cool + fadeIn) : max(0, cool - fadeOut)
        warm = mode == .warm ? min(1, warm + fadeIn) : max(0, warm - fadeOut)
        faint = watching ? min(1, faint + 1 / (g.edgeWatchFadeIn * 30)) : max(0, faint - 1 / (g.edgeWatchFadeOut * 30))
        var bloom = 0.0
        if let f = flashStart {
            let u = min(1, (now - f) / g.edgeFlashDuration)
            bloom = sin(u * .pi)
            if u >= 1 { flashStart = nil }
        }
        // 动手（或等你确认）时那一档会转；只剩它在看的那一档时静止，停在上一刻的角度。
        let rotating = mode != .off
        var angle: Double
        if rotating {
            angle = reduced ? 0 : t * g.degreesPerSecond + rotationOffset
            if let s = spinStart, !reduced { angle += 150 * Motion.easeOut(min(1, (now - s) / 1.15)) }
            restAngle = angle
            walkStart = nil
        } else {
            angle = restAngle
            if let w = walkStart {
                let u = min(1, (now - w) / g.edgeWatchFadeIn)
                angle += 360 * Motion.easeInOut(u)
                if u >= 1 { walkStart = nil }
            }
        }
        if reduced { bloom = 0 }
        let center = CGPoint(x: size.width / 2, y: size.height / 2)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        // 两档亮度同时有时以更亮的为准；淡的这一档不呼吸。
        let watch = faint * g.edgeWatchOpacity
        let coolOpacity = EdgeGlowLevels.opacity(active: strength * cool * (1 - warm) * (g.edgeOpacity + g.edgeBreathe * breathe) + bloom * g.edgeFlashBoost,
                                                 watching: watch * (1 - warm))
        let warmOpacity = EdgeGlowLevels.opacity(active: warm * (g.edgeOpacity + g.edgeBreathe * breathe), watching: watch * warm)
        for (sweep, o) in [(coolSoft, coolOpacity), (coolBright, coolOpacity), (warmSoft, warmOpacity), (warmBright, warmOpacity)] {
            sweep.update(bounds: layer.bounds, center: center, degrees: angle)
            sweep.container.opacity = Float(min(1, o))
        }
        CATransaction.commit()
        let fading = watching ? faint < 1 : faint > 0
        return rotating || cool > 0 || warm > 0 || flashStart != nil || walkStart != nil || fading
    }
}

/// 覆盖层的 Core Graphics 画法，快照用。
@MainActor enum GlassSnapshot {
    /// 彩色箭头：尖端在 `tip`，缩放 `k`、倾斜 `degrees`（顺时针）、不透明度 `alpha`。`blurred` 用于拖影。
    static func drawCursor(_ ctx: CGContext, tip: CGPoint, k: CGFloat, degrees: Double, alpha: Double, blurred: Bool, style g: GlassStyle, scale: CGFloat) {
        guard alpha > 0, let img = GlassPaint.cursorImage(style: g, size: g.cursorSize, scale: scale, blur: blurred ? g.ghostBlur : 0) else { return }
        ctx.saveGState()
        ctx.setAlpha(alpha)
        ctx.translateBy(x: tip.x, y: tip.y)
        ctx.rotate(by: CGFloat(degrees) * .pi / 180)
        ctx.scaleBy(x: k, y: k)
        ctx.translateBy(x: -img.tip.x, y: -img.tip.y)
        ctx.translateBy(x: 0, y: img.size.height)
        ctx.scaleBy(x: 1, y: -1)
        ctx.draw(img.image, in: CGRect(origin: .zero, size: img.size))
        ctx.restoreGState()
    }

    static func drawRipple(_ ctx: CGContext, center: CGPoint, progress u: Double, style g: GlassStyle, scale: CGFloat) {
        let r = GlassMotion.ripple(u, from: g.rippleFrom, to: g.rippleTo)
        guard r.opacity > 0 else { return }
        let circle = CGRect(x: center.x - r.radius, y: center.y - r.radius, width: 2 * r.radius, height: 2 * r.radius)
        ctx.saveGState()
        ctx.setAlpha(r.opacity)
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)
        PaintKit.outerShadow(CGPath(ellipseIn: circle, transform: nil), color: g.mint.withAlpha(0.7), offsetY: 0, blur: 16, scale: scale, in: ctx)
        PaintKit.stroke(CGPath(ellipseIn: circle.insetBy(dx: 0.75, dy: 0.75), transform: nil), RGBA(1, 1, 1, 0.95), width: 1.5, in: ctx)
        PaintKit.stroke(CGPath(ellipseIn: circle.insetBy(dx: -0.75, dy: -0.75), transform: nil), g.aquaDeep.withAlpha(0.55), width: 1.5, in: ctx)
        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }

    /// 屏幕边缘的流光：18pt 的柔光加 4pt 的亮边，贴着四边。
    static func drawEdge(_ ctx: CGContext, size: CGSize, angle: Double, warm: Bool, opacity: Double, style g: GlassStyle) {
        let stops = warm ? g.warmStops : g.edgeStops
        for (width, sigma) in [(g.edgeSoftWidth, g.edgeSoftBlur), (g.edgeBrightWidth, g.edgeBrightBlur)] {
            guard let mask = GlassMasks.edgeFrame(size: size, width: width, sigma: sigma, scale: 1), let grad = GlassPaint.gradient(stops) else { continue }
            ctx.saveGState()
            ctx.setAlpha(opacity)
            // 遮罩图是翻转坐标画的，裁剪前把坐标翻回来。
            ctx.translateBy(x: 0, y: size.height)
            ctx.scaleBy(x: 1, y: -1)
            ctx.clip(to: CGRect(origin: .zero, size: size), mask: mask)
            ctx.scaleBy(x: 1, y: -1)
            ctx.translateBy(x: 0, y: -size.height)
            CGContextDrawConicGradient(ctx, grad, CGPoint(x: size.width / 2, y: size.height / 2), CGFloat(GlassPaint.cssAngle(angle)))
            ctx.restoreGState()
        }
    }

    /// 气泡（快照画法）：它说的话挂在胶囊下方，模拟玻璃，和运行时用同一套排字。画的是全部打出来之后的样子。
    @discardableResult static func drawCaption(_ text: String, spoken: Bool = true, wide: Bool = false, below capsule: CGRect, style g: GlassStyle, scale: CGFloat, backdrop: CGImage?, backdropRect: CGRect, in ctx: CGContext) -> CGRect {
        let words = CaptionText(style: g)
        words.set(CaptionModel(id: 1, text: text, final: true, spoken: spoken, wide: wide, startedAt: 0))
        words.follow(visible: text.count, at: 0, reducedMotion: true)
        let size = words.size
        let frame = CGRect(x: (capsule.midX - size.width / 2).rounded(), y: capsule.maxY + CGFloat(g.hangGap), width: size.width, height: size.height)
        GlassPaint.simulateGlass(ctx, rect: frame, radius: min(frame.height / 2, CGFloat(g.bubbleRadius)), backdrop: backdrop, backdropRect: backdropRect, scale: scale)
        ctx.saveGState()
        ctx.translateBy(x: frame.minX, y: frame.minY)
        words.draw(visible: text.count, at: 0, in: ctx)
        ctx.restoreGState()
        return frame
    }
}
