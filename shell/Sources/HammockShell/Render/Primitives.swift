import AppKit
import CoreImage
import CoreText
import QuartzCore
import ShellCore

// 绘制基础件，和具体外观无关：
// - FrameClock：逐帧动画的时钟（显示器刷新驱动，可降帧）。
// - ShapePath：圆角矩形路径，元素个数固定，可以在不同大小、圆角之间平滑插值。
// - Flipper、FlippedView：原点在左上角的坐标怎么落到图层和视图上。
// - MaterialBackdropView：模糊材质（或新系统的玻璃）叠加着色，按任意圆角矩形裁剪，可逐帧改形状。
// - PaintKit：Core Graphics 的画法（文字、形状、阴影、模糊）。

// MARK: - 逐帧时钟

@MainActor final class FrameClock: NSObject {
    private weak var host: NSView?
    private var link: CADisplayLink?
    private var subscribers: [String: (Double) -> Bool] = [:]
    private var preferred: [String: Float] = [:]

    init(host: NSView) {
        self.host = host
    }

    /// 订阅逐帧回调；回调返回 false 表示动画结束、自动退订。`fps` 是期望帧率，不写就跟显示器。
    func run(_ key: String, fps: Float? = nil, _ tick: @escaping (Double) -> Bool) {
        subscribers[key] = tick
        preferred[key] = fps
        start()
    }

    func stop(_ key: String) {
        subscribers[key] = nil
        preferred[key] = nil
        if subscribers.isEmpty { link?.invalidate(); link = nil }
    }

    var isRunning: Bool { link != nil }

    private func start() {
        guard link == nil, let host else { return }
        let link = host.displayLink(target: self, selector: #selector(frame(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
        updateRate()
    }

    private func updateRate() {
        guard let link else { return }
        if preferred.values.contains(where: { $0 <= 0 }) || preferred.count < subscribers.count {
            link.preferredFrameRateRange = .default
        } else if let top = preferred.values.max() {
            link.preferredFrameRateRange = CAFrameRateRange(minimum: min(top, 15), maximum: top, preferred: top)
        }
    }

    @objc private func frame(_ link: CADisplayLink) {
        let now = link.targetTimestamp
        for (key, tick) in subscribers where !tick(now) {
            subscribers[key] = nil
            preferred[key] = nil
        }
        if subscribers.isEmpty {
            link.invalidate()
            self.link = nil
        } else {
            updateRate()
        }
    }
}

// MARK: - 路径

enum ShapePath {
    /// 圆角矩形。无论大小和圆角怎么变，元素都是“4 段直线 + 4 段三次曲线”，Core Animation 能在两条路径之间插值。
    static func roundedRect(_ rect: CGRect, radius: CGFloat) -> CGPath {
        let r = max(0, min(radius, rect.width / 2, rect.height / 2))
        let k: CGFloat = 0.552_284_75 * r
        let (x0, y0, x1, y1) = (rect.minX, rect.minY, rect.maxX, rect.maxY)
        let path = CGMutablePath()
        path.move(to: CGPoint(x: x0 + r, y: y0))
        path.addLine(to: CGPoint(x: x1 - r, y: y0))
        path.addCurve(to: CGPoint(x: x1, y: y0 + r), control1: CGPoint(x: x1 - r + k, y: y0), control2: CGPoint(x: x1, y: y0 + r - k))
        path.addLine(to: CGPoint(x: x1, y: y1 - r))
        path.addCurve(to: CGPoint(x: x1 - r, y: y1), control1: CGPoint(x: x1, y: y1 - r + k), control2: CGPoint(x: x1 - r + k, y: y1))
        path.addLine(to: CGPoint(x: x0 + r, y: y1))
        path.addCurve(to: CGPoint(x: x0, y: y1 - r), control1: CGPoint(x: x0 + r - k, y: y1), control2: CGPoint(x: x0, y: y1 - r + k))
        path.addLine(to: CGPoint(x: x0, y: y0 + r))
        path.addCurve(to: CGPoint(x: x0 + r, y: y0), control1: CGPoint(x: x0, y: y0 + r - k), control2: CGPoint(x: x0 + r - k, y: y0))
        path.closeSubpath()
        return path
    }

    static func lerp(_ a: CGRect, _ b: CGRect, _ t: CGFloat) -> CGRect {
        CGRect(x: a.minX + (b.minX - a.minX) * t, y: a.minY + (b.minY - a.minY) * t,
               width: a.width + (b.width - a.width) * t, height: a.height + (b.height - a.height) * t)
    }
}

// MARK: - 翻转坐标

/// 覆盖层里的计算都用“翻转坐标”（原点在左上角，y 向下，和窗口内坐标一致），
/// 但图层本身不用 isGeometryFlipped（嵌套图层和图片内容在翻转几何下会上下颠倒），这里统一换成 Core Animation 的标准坐标。
struct Flipper {
    var height: CGFloat

    func point(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x, y: height - p.y) }
    func rect(_ r: CGRect) -> CGRect { CGRect(x: r.minX, y: height - r.maxY, width: r.width, height: r.height) }
}

/// 翻转坐标的容器视图。
@MainActor final class FlippedView: NSView {
    var onLayout: (() -> Void)?
    override var isFlipped: Bool { true }
    override func layout() {
        super.layout()
        onLayout?()
    }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

// MARK: - 模糊材质叠加着色

/// 胶囊后面的材质：模糊（NSVisualEffectView）、玻璃（macOS 26 起的 NSGlassEffectView）或不透明底，上面叠一层着色，
/// 按圆角矩形裁剪。形状可以逐帧改（变形动画）。运行时的模糊由窗口服务器做，快照里用 GlassPaint.simulateGlass 模拟。
@MainActor final class MaterialBackdropView: NSView {
    private var effect: NSView?
    private let tint = CAShapeLayer()
    private let mask = CAShapeLayer()
    private(set) var style: MaterialStyle
    private var shapeRect: CGRect = .zero
    private var shapeRadius: CGFloat = 0
    /// 玻璃在老系统上退回模糊材质时用浅色。
    private var lightFallback = false

    init(style: MaterialStyle) {
        self.style = style
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = false
        rebuild()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }

    func apply(_ newStyle: MaterialStyle) {
        guard newStyle != style else { return }
        style = newStyle
        rebuild()
    }

    private func rebuild() {
        effect?.removeFromSuperview()
        effect = nil
        tint.removeFromSuperlayer()
        switch style.kind {
        case .blur:
            let v = NSVisualEffectView()
            v.material = lightFallback ? .popover : .hudWindow
            v.blendingMode = .behindWindow
            v.state = .active
            v.appearance = NSAppearance(named: lightFallback ? .aqua : .darkAqua)
            v.wantsLayer = true
            v.layer?.mask = mask
            addSubview(v)
            effect = v
        case .glass:
            if #available(macOS 26.0, *) {
                let g = NSGlassEffectView()
                g.style = .regular
                g.appearance = NSAppearance(named: .aqua)
                // 不设着色（或极淡），玻璃本身的样子交给系统。
                g.tintColor = style.tint.a > 0.001 ? style.tint.nsColor : nil
                addSubview(g)
                effect = g
            } else {
                var fallback = style
                fallback.kind = .blur
                style = fallback
                lightFallback = true
                rebuild()
                return
            }
        case .opaque:
            break
        }
        tint.fillColor = style.tint.cgColor
        tint.actions = ["path": NSNull(), "fillColor": NSNull()]
        mask.actions = ["path": NSNull()]
        layer?.addSublayer(tint)
        setShape(shapeRect, radius: shapeRadius)
    }

    /// 改材质的形状（view 坐标）。在 CATransaction 里关掉隐式动画后调用，逐帧调用也可以。
    func setShape(_ rect: CGRect, radius: CGFloat) {
        shapeRect = rect
        shapeRadius = radius
        let path = ShapePath.roundedRect(rect, radius: radius)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        tint.path = path
        tint.frame = bounds
        if let effect {
            if #available(macOS 26.0, *), let glass = effect as? NSGlassEffectView {
                glass.frame = rect
                glass.cornerRadius = radius
            } else {
                effect.frame = bounds
                mask.frame = effect.bounds
                mask.path = path
            }
        }
        CATransaction.commit()
    }

    override func layout() {
        super.layout()
        setShape(shapeRect, radius: shapeRadius)
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

// MARK: - Core Graphics 画法（快照和逐帧绘制共用）

enum PaintKit {
    /// 准备一个翻转的位图上下文（原点在左上角），`scale` 倍像素。
    static func bitmap(size: CGSize, scale: CGFloat) -> CGContext? {
        let w = Int((size.width * scale).rounded(.up)), h = Int((size.height * scale).rounded(.up))
        guard w > 0, h > 0, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.translateBy(x: 0, y: CGFloat(h))
        ctx.scaleBy(x: scale, y: -scale)
        return ctx
    }

    static func writePNG(_ image: CGImage, to url: URL) throws {
        guard let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(dest, image, nil)
        guard CGImageDestinationFinalize(dest) else { throw CocoaError(.fileWriteUnknown) }
    }

    // MARK: 文字

    struct TextLine {
        var line: CTLine
        var width: CGFloat
        var ascent: CGFloat
        var descent: CGFloat
        var height: CGFloat { ascent + descent }
    }

    static func line(_ text: String, font: NSFont, color: CGColor, maxWidth: CGFloat? = nil) -> TextLine {
        let attributed = NSAttributedString(string: text, attributes: [
            .font: font, .foregroundColor: NSColor(cgColor: color) ?? .white,
        ])
        var line = CTLineCreateWithAttributedString(attributed)
        if let maxWidth, CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)) > maxWidth {
            let ellipsis = CTLineCreateWithAttributedString(NSAttributedString(string: "…", attributes: [.font: font, .foregroundColor: NSColor(cgColor: color) ?? .white]))
            line = CTLineCreateTruncatedLine(line, Double(max(0, maxWidth)), .end, ellipsis) ?? line
        }
        var ascent: CGFloat = 0, descent: CGFloat = 0, leading: CGFloat = 0
        let width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
        return TextLine(line: line, width: width, ascent: ascent, descent: descent)
    }

    /// 按宽度折行，一行一段，合起来就是原文（换行符留在行末）。最多 `limit` 段，剩下的都在最后一段里。
    static func pieces(_ text: String, font: NSFont, maxWidth: CGFloat, limit: Int = .max) -> [String] {
        let attributed = NSAttributedString(string: text, attributes: [.font: font])
        let typesetter = CTTypesetterCreateWithAttributedString(attributed)
        let length = attributed.length
        var pieces: [String] = []
        var start = 0
        while start < length, pieces.count < limit {
            let count = pieces.count == limit - 1 ? length - start : CTTypesetterSuggestLineBreak(typesetter, start, Double(maxWidth))
            guard count > 0 else { break }
            pieces.append((text as NSString).substring(with: NSRange(location: start, length: count)))
            start += count
        }
        return pieces
    }

    /// 按宽度折行，最多 `maxLines` 行，放不下的最后一行末尾加省略号。
    static func wrapped(_ text: String, font: NSFont, color: CGColor, maxWidth: CGFloat, maxLines: Int) -> [TextLine] {
        pieces(text, font: font, maxWidth: maxWidth, limit: maxLines).map {
            line($0.trimmingCharacters(in: .newlines), font: font, color: color, maxWidth: maxWidth)
        }
    }

    static func width(_ text: String, font: NSFont) -> CGFloat {
        line(text, font: font, color: CGColor(gray: 1, alpha: 1)).width
    }

    /// 在翻转坐标里画一行字：`origin` 是这一行的左上角，`lineHeight` 是行高，字在行里垂直居中。
    static func draw(_ text: TextLine, at origin: CGPoint, lineHeight: CGFloat? = nil, in ctx: CGContext) {
        let h = lineHeight ?? text.height
        let baseline = origin.y + (h - text.height) / 2 + text.ascent
        ctx.saveGState()
        ctx.textMatrix = .identity
        ctx.translateBy(x: origin.x, y: baseline)
        ctx.scaleBy(x: 1, y: -1)
        ctx.textPosition = .zero
        CTLineDraw(text.line, ctx)
        ctx.restoreGState()
    }

    /// 在翻转坐标里画一张图，图的上边朝上。
    static func draw(_ image: CGImage, in rect: CGRect, in ctx: CGContext) {
        ctx.saveGState()
        ctx.translateBy(x: rect.minX, y: rect.maxY)
        ctx.scaleBy(x: 1, y: -1)
        ctx.draw(image, in: CGRect(origin: .zero, size: rect.size))
        ctx.restoreGState()
    }

    // MARK: 形状、阴影、光

    static func fill(_ path: CGPath, _ color: RGBA, in ctx: CGContext) {
        ctx.addPath(path)
        ctx.setFillColor(color.cgColor)
        ctx.fillPath()
    }

    static func stroke(_ path: CGPath, _ color: RGBA, width: CGFloat, in ctx: CGContext) {
        ctx.saveGState()
        ctx.addPath(path)
        ctx.setStrokeColor(color.cgColor)
        ctx.setLineWidth(width)
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.strokePath()
        ctx.restoreGState()
    }

    /// 只画在形状外面的阴影（CSS box-shadow 的画法：形状下面不变暗）。
    /// Core Graphics 的阴影偏移和模糊在基础空间里、不随 CTM 缩放，所以要乘 `scale`；翻转坐标下 y 偏移要取反。
    static func outerShadow(_ path: CGPath, color: RGBA, offsetY: CGFloat, blur: CGFloat, scale: CGFloat, in ctx: CGContext) {
        guard color.a > 0 else { return }
        ctx.saveGState()
        let clip = CGMutablePath()
        clip.addRect(path.boundingBoxOfPath.insetBy(dx: -blur * 3 - 40, dy: -blur * 3 - abs(offsetY) - 40))
        clip.addPath(path)
        ctx.addPath(clip)
        ctx.clip(using: .evenOdd)
        ctx.setShadow(offset: CGSize(width: 0, height: -offsetY * scale), blur: blur * scale, color: color.cgColor)
        ctx.addPath(path)
        ctx.setFillColor(CGColor(gray: 0, alpha: 1))
        ctx.fillPath()
        ctx.restoreGState()
    }

    /// 共用一个 Core Image 上下文：每次新建要几十毫秒。CIContext 可以在多个线程上同时用。
    private static let ciContext = CIContext(options: [.useSoftwareRenderer: false, .cacheIntermediates: false])

    static func blur(_ image: CGImage, radius: Double, saturation: Double) -> CGImage? {
        let input = CIImage(cgImage: image)
        let clamped = input.clampedToExtent()
        guard let gaussian = CIFilter(name: "CIGaussianBlur", parameters: [kCIInputImageKey: clamped, kCIInputRadiusKey: radius]),
              let blurred = gaussian.outputImage else { return nil }
        var output = blurred
        if saturation != 1, let controls = CIFilter(name: "CIColorControls", parameters: [kCIInputImageKey: blurred, kCIInputSaturationKey: saturation]),
           let saturated = controls.outputImage {
            output = saturated
        }
        return ciContext.createCGImage(output, from: input.extent)
    }
}
