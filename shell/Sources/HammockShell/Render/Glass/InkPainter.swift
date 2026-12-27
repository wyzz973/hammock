import AppKit
import ShellCore

/// 墨的画法：屏幕上的图层和离线截图用的是同一段代码，所以截图里是什么样，屏幕上就是什么样。
/// 坐标是全局点（y 向下）。一笔切成几小段，一段一张图：
/// - 边画边长的时候只重画笔尖所在的那一段，一笔再长每一帧的活也就这么多；
/// - 绕回来、交叉的地方，后画的一段连同它的白边和投影盖在前面画的上面，看得出谁在上。
/// 相邻两段沿着垂直于笔画的一条线切开，按像素算这边归谁：两边正好互补，不留缝也不重叠。
enum InkPainter {
    /// 一次画哪几样：几笔合成的东西（箭头）要先铺全部的白边和投影，再上墨。
    enum Pass { case all, under, ink }

    static func passes(_ ink: InkDrawing) -> [Pass] { ink.joined ? [.under, .ink] : [.all] }

    /// 白边和投影往外多出来的地方。
    static let spill: CGFloat = 9
    /// 算白边和投影时，要看到切口外面这么长的笔画，切口两边的影子才接得上。
    static let beyond = 14.0

    /// 这一小段的图放在哪（对齐到整点）。
    static func frame(_ stroke: InkStroke, piece: Int) -> CGRect {
        let range = stroke.pieces[piece]
        let box = range.reduce(CGRect.null) { box, i in
            let r = CGFloat(stroke.radii[i])
            return box.union(CGRect(x: stroke.points[i].x - r, y: stroke.points[i].y - r, width: 2 * r, height: 2 * r))
        }
        return box.insetBy(dx: -spill, dy: -spill).integral
    }

    /// 画一小段，笔走到了 `travelled`（弧长）。还没走到这一段时返回 nil。
    static func image(_ ink: InkDrawing, stroke index: Int, piece: Int, pass: Pass = .all, travelled: Double, style: InkStyle, scale: CGFloat) -> CGImage? {
        let stroke = ink.strokes[index], range = stroke.pieces[piece]
        guard travelled > stroke.lengths[range.lowerBound] else { return nil }
        let box = frame(stroke, piece: piece)
        guard let ctx = PaintKit.bitmap(size: box.size, scale: scale) else { return nil }
        ctx.saveGState()
        ctx.translateBy(x: -box.minX, y: -box.minY)
        paint(ink, stroke: stroke, piece: piece, pass: pass, travelled: travelled, style: style, scale: scale, in: ctx)
        ctx.restoreGState()
        if piece > 0 { trim(ctx, box, scale, stroke, at: range.lowerBound, keepAhead: true) }
        // 笔尖还在这一段里时不切后面：圆的笔尖会伸过切口一点点。
        if piece < stroke.pieces.count - 1, travelled >= stroke.lengths[range.upperBound] {
            trim(ctx, box, scale, stroke, at: range.upperBound, keepAhead: false)
        }
        return ctx.makeImage()
    }

    private static func paint(_ ink: InkDrawing, stroke: InkStroke, piece: Int, pass: Pass, travelled: Double, style: InkStyle, scale: CGFloat, in ctx: CGContext) {
        let range = stroke.pieces[piece]
        let from = stroke.lengths[range.lowerBound], to = stroke.lengths[range.upperBound]
        let a = stroke.points[range.lowerBound], b = stroke.points[range.upperBound]
        func color(_ s: Double) -> CGColor {
            style.color(ink.tone, at: stroke.colors.from + (stroke.colors.to - stroke.colors.from) * s / max(0.001, stroke.length)).cgColor
        }
        let gradient = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [color(from), color((from + to) / 2), color(to)] as CFArray,
                                  locations: [0, 0.5, 1])

        if stroke.tip == .marker {
            ctx.setAlpha(ink.opacity)
            ctx.beginTransparencyLayer(auxiliaryInfo: nil)
            let band = markerBand(stroke, from: max(0, from - 24), to: min(travelled, to + 24))
            ctx.setFillColor(color(from))
            ctx.setStrokeColor(color(from))
            ctx.setLineJoin(.round)
            ctx.setLineWidth(2 * band.corner)
            ctx.addPath(band.path)
            ctx.drawPath(using: .fillStroke)
            if let gradient, ink.tone != .lemon {
                ctx.setBlendMode(.sourceIn)
                ctx.drawLinearGradient(gradient, start: a, end: b, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
            }
            ctx.endTransparencyLayer()
            return
        }

        if pass != .ink {
            let near = (max(0, from - beyond), min(travelled, to + beyond))
            // 很轻的投影，再是白色柔边。都是把形状画到图外面去，只让影子落进来：边是真的柔，不是一圈硬线。
            for (grow, offset, blur, color) in [(0.6, style.shadowOffset, style.shadowBlur, CGColor(gray: 0, alpha: style.shadowOpacity)),
                                                (style.edgeWidth * 0.62, 0, style.edgeWidth * 1.5, CGColor(gray: 1, alpha: min(1, style.edgeOpacity * 1.3)))] {
                let away: CGFloat = 4000
                ctx.saveGState()
                ctx.setShadow(offset: CGSize(width: -away * scale, height: -offset * scale), blur: blur * scale, color: color)
                ctx.translateBy(x: away, y: 0)
                ctx.addPath(body(stroke, from: near.0, to: near.1, grow: grow))
                ctx.setFillColor(CGColor(gray: 0, alpha: 1))
                ctx.fillPath()
                ctx.restoreGState()
            }
        }
        if pass != .under {
            // 按形状裁一次再上色，抗锯齿只做一次，边才干净。
            ctx.saveGState()
            ctx.addPath(body(stroke, from: max(0, from - 3), to: min(travelled, to + 3), grow: 0))
            ctx.clip()
            if let gradient { ctx.drawLinearGradient(gradient, start: a, end: b, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]) }
            ctx.restoreGState()
        }
    }

    /// 从 `from` 到 `to` 这一截笔画的外形，整体再胖 `grow`。一串首尾相接的四边形加两头的圆，转向全都一致，按非零规则填就是它们的并集。
    private static func body(_ stroke: InkStroke, from: Double, to: Double, grow: Double) -> CGPath {
        let path = CGMutablePath()
        let rim = samples(stroke, from: from, to: to)
        guard let first = rim.first, let last = rim.last else { return path }
        func circle(_ s: Sample) {
            let r = s.r + CGFloat(grow)
            path.addEllipse(in: CGRect(x: s.p.x - r, y: s.p.y - r, width: 2 * r, height: 2 * r))
        }
        circle(first)
        for (a, b) in zip(rim, rim.dropFirst()) {
            let ra = a.r + CGFloat(grow), rb = b.r + CGFloat(grow)
            let quad = [CGPoint(x: a.p.x - a.d.y * ra, y: a.p.y + a.d.x * ra), CGPoint(x: b.p.x - b.d.y * rb, y: b.p.y + b.d.x * rb),
                        CGPoint(x: b.p.x + b.d.y * rb, y: b.p.y - b.d.x * rb), CGPoint(x: a.p.x + a.d.y * ra, y: a.p.y - a.d.x * ra)]
            // addEllipse 在这个坐标里的转向是面积为正；四边形照着它来，急弯处翻过来的要反着走。
            var area: CGFloat = 0
            for i in 0..<4 { area += quad[i].x * quad[(i + 1) % 4].y - quad[(i + 1) % 4].x * quad[i].y }
            path.addLines(between: area >= 0 ? quad : quad.reversed())
            path.closeSubpath()
            // 拐得急的地方补一个圆，外侧不缺角。
            if a.d.x * b.d.x + a.d.y * b.d.y < 0.97 { circle(b) }
        }
        circle(last)
        return path
    }

    /// 荧光笔的扁头：两端是斜着切的，角上圆一点（用圆角的描边补上）。
    private static func markerBand(_ stroke: InkStroke, from: Double, to: Double) -> (path: CGPath, corner: CGFloat) {
        let half = CGFloat(stroke.radii[0])
        let corner = min(5, half * 0.45), slant = Double(half) * InkStroke.slant
        let start = from == 0 ? Double(corner) : from, end = max(start + 0.5, to - Double(corner))
        func edge(_ side: CGFloat, _ shift: Double) -> [CGPoint] {
            samples(stroke, from: max(0, start + shift), to: max(start + shift + 0.5, end + shift), clamp: false).map {
                let r = ($0.r - corner) * side
                return CGPoint(x: $0.p.x + $0.d.y * r, y: $0.p.y - $0.d.x * r)
            }
        }
        let path = CGMutablePath()
        path.addLines(between: edge(1, slant) + edge(-1, -slant).reversed())
        path.closeSubpath()
        return (path, corner)
    }

    private struct Sample {
        var p: CGPoint
        var d: CGPoint
        var r: CGFloat
    }

    /// 一截笔画上的采样点，两头按弧长插值，正好停在 `from` 和 `to`。`clamp` 为 false 时可以顺着方向伸出头去。
    private static func samples(_ stroke: InkStroke, from: Double, to: Double, clamp: Bool = true) -> [Sample] {
        func at(_ s: Double) -> Sample {
            let step = stroke.length / Double(stroke.points.count - 1)
            let x = min(Double(stroke.points.count - 1), max(0, s / step))
            let i = min(stroke.points.count - 2, Int(x)), t = CGFloat(x - Double(i))
            let a = stroke.points[i], b = stroke.points[i + 1], da = stroke.direction(i), db = stroke.direction(i + 1)
            var d = CGPoint(x: da.x + (db.x - da.x) * t, y: da.y + (db.y - da.y) * t)
            let l = max(1e-6, hypot(d.x, d.y))
            d = CGPoint(x: d.x / l, y: d.y / l)
            var p = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
            if !clamp, s > stroke.length { p = CGPoint(x: p.x + d.x * CGFloat(s - stroke.length), y: p.y + d.y * CGFloat(s - stroke.length)) }
            return Sample(p: p, d: d, r: CGFloat(stroke.radii[i]) + CGFloat(stroke.radii[i + 1] - stroke.radii[i]) * t)
        }
        guard to > from else { return [at(from)] }
        let inner = stroke.lengths.indices.filter { stroke.lengths[$0] > from + 0.01 && stroke.lengths[$0] < to - 0.01 }
        return [at(from)] + inner.map { Sample(p: stroke.points[$0], d: stroke.direction($0), r: CGFloat(stroke.radii[$0])) } + [at(to)]
    }

    /// 沿着第 `i` 个采样点上垂直于笔画的线切开，只留前面或者后面。
    /// 每个像素看中心在线的哪边，相邻两段用同一个式子，一个像素只归一边。CoreGraphics 关掉抗锯齿的裁剪做不到：碰到边的像素两边都会要。
    private static func trim(_ ctx: CGContext, _ box: CGRect, _ scale: CGFloat, _ stroke: InkStroke, at i: Int, keepAhead: Bool) {
        guard let data = ctx.data else { return }
        let p = stroke.points[i], d = stroke.direction(i), width = ctx.width, rowBytes = ctx.bytesPerRow
        for row in 0..<ctx.height {
            let y = box.minY + (CGFloat(row) + 0.5) / scale
            func ahead(_ column: Int) -> Bool { (box.minX + (CGFloat(column) + 0.5) / scale - p.x) * d.x + (y - p.y) * d.y >= 0 }
            // 一行里至多变一次：找到变的那一格，把不要的那头清掉。
            let first = ahead(0)
            var lo = 0, hi = width
            while lo < hi {
                let mid = (lo + hi) / 2
                if ahead(mid) == first { lo = mid + 1 } else { hi = mid }
            }
            let drop = first == keepAhead ? lo..<width : 0..<lo
            if !drop.isEmpty { memset(data + row * rowBytes + drop.lowerBound * 4, 0, drop.count * 4) }
        }
    }

    // MARK: 化掉

    /// 化到 `progress`（0…1）时，笔画上 `u`（0 起笔，1 收笔）处还剩多少：一道软边从起笔处往收笔处走过去。
    static func remaining(at u: Double, progress: Double) -> Double {
        let soft = 0.5
        let x = min(1, max(0, (progress * (1 + soft) - u) / soft))
        return 1 - x * x * (3 - 2 * x)
    }

    /// 这一小段两头在整幅里的位置（按画的先后，0…1），给化掉用。
    static func span(_ ink: InkDrawing, stroke index: Int, piece: Int) -> (from: Double, to: Double) {
        let total = max(0.001, ink.strokes.reduce(0) { $0 + $1.length })
        let before = ink.strokes[..<index].reduce(0) { $0 + $1.length }
        let stroke = ink.strokes[index], range = stroke.pieces[piece]
        return ((before + stroke.lengths[range.lowerBound]) / total, (before + stroke.lengths[range.upperBound]) / total)
    }

    // MARK: 截图

    /// 整幅画进 `ctx`（全局坐标，翻转），`elapsed` 是出现之后多少秒，`fading` 是化掉的进度。
    static func draw(_ ink: InkDrawing, elapsed: Double = .infinity, fading: Double = 0, style: InkStyle, scale: CGFloat, in ctx: CGContext) {
        for pass in passes(ink) {
            for (i, stroke) in ink.strokes.enumerated() {
                guard let travelled = stroke.travelled(at: elapsed) else { continue }
                for piece in stroke.pieces.indices {
                    guard let image = image(ink, stroke: i, piece: piece, pass: pass, travelled: travelled, style: style, scale: scale) else { continue }
                    let box = frame(stroke, piece: piece)
                    PaintKit.draw(fading > 0 ? faded(image, ink, stroke: i, piece: piece, progress: fading, box: box, scale: scale) ?? image : image, in: box, in: ctx)
                }
            }
        }
    }

    private static func faded(_ image: CGImage, _ ink: InkDrawing, stroke index: Int, piece: Int, progress: Double, box: CGRect, scale: CGFloat) -> CGImage? {
        guard let ctx = PaintKit.bitmap(size: box.size, scale: scale) else { return nil }
        PaintKit.draw(image, in: CGRect(origin: .zero, size: box.size), in: ctx)
        let stroke = ink.strokes[index], range = stroke.pieces[piece], u = span(ink, stroke: index, piece: piece)
        let alphas = [u.from, (u.from + u.to) / 2, u.to].map { CGColor(gray: 0, alpha: remaining(at: $0, progress: progress)) }
        guard let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceGray(), colors: alphas as CFArray, locations: [0, 0.5, 1]) else { return nil }
        ctx.setBlendMode(.destinationIn)
        let a = stroke.points[range.lowerBound], b = stroke.points[range.upperBound]
        ctx.drawLinearGradient(g, start: CGPoint(x: a.x - box.minX, y: a.y - box.minY), end: CGPoint(x: b.x - box.minX, y: b.y - box.minY),
                               options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        return ctx.makeImage()
    }
}
