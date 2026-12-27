import CoreGraphics
import Foundation

// 墨的形状、轻重和节奏：把一条 ink 消息变成几笔，每一笔是一串采样点，带着到起笔的弧长和笔的半径。
// 纯计算，坐标照消息里的全局点（y 向下），所以一笔跨两块屏时两边算出来的是同一笔。
//
// 笔的轻重（头尾渐细、中间略粗、快了变细）、两头慢中间快的落笔、向心 Catmull-Rom 样条，
// 改编自 MiniSkydive（Apache-2.0，提交 c12346c）的 app/Sources/MiniSkydiveKit/Overlay/SkydiveMetalInk.swift，有改动：
// 形状由外壳自己生成，采样按弧长均匀，切成小段分别画，不用 Metal。

/// 一笔。
public struct InkStroke: Sendable, Equatable {
    /// 毛笔一样有粗细的笔头，或者荧光笔的扁头。
    public enum Tip: Sendable, Equatable { case brush, marker }
    /// 荧光笔的扁头两端斜着切，斜出去的是笔宽一半的几成。
    public static let slant = 0.16

    /// 一头怎么变细：最细到几成、在多长的一段里变（不超过全长的 `share`）。
    struct Taper {
        var least: Double
        var length: Double
        var share: Double

        /// 落笔：笔头是圆的，很快就压实。
        static let nib = Taper(least: 0.38, length: 12, share: 0.24)
        /// 提笔：拖得长一点，收得尖一点。
        static let lift = Taper(least: 0.13, length: 28, share: 0.36)
        /// 箭头的尖端：三笔在这里会合，略收一点，尖端才不会鼓成一个球。
        static let joint = Taper(least: 0.74, length: 10, share: 0.4)
        /// 箭头往后撇的一笔：一路变细。
        static let sweep = Taper(least: 0.34, length: 60, share: 0.92)

        /// 离这一头 `s`，全长 `total`。开头变得快、到头平着接上，看不出从哪儿开始变的。
        func pressure(_ s: Double, _ total: Double) -> Double {
            least + (1 - least) * sin(.pi / 2 * min(1, max(0, s / max(0.001, min(length, total * share)))))
        }
    }

    public private(set) var points: [CGPoint]
    /// 每个点到起笔的弧长。
    public private(set) var lengths: [Double]
    public private(set) var radii: [Double]
    public private(set) var tip: Tip
    /// 从这样东西出现算起，什么时候落笔、画多久。
    public internal(set) var start: Double
    public internal(set) var duration: Double
    /// 起笔和收笔各在渐变的什么位置。
    public private(set) var colors: (from: Double, to: Double)
    /// 沿着笔画切成的小段（采样点下标，首尾相接）。一段一张小图：画的时候只重画笔尖所在的那一段，
    /// 而且绕回来的一段自然盖在前面画的上面。一段里拐弯不超过 60 度，切口才不会切到自己。
    public private(set) var pieces: [ClosedRange<Int>]

    public var length: Double { lengths[lengths.count - 1] }

    public static func == (a: InkStroke, b: InkStroke) -> Bool {
        a.points == b.points && a.radii == b.radii && a.tip == b.tip && a.start == b.start && a.duration == b.duration && a.colors == b.colors
    }

    /// 笔尖走到第几个点附近的方向（单位向量）。
    public func direction(_ i: Int) -> CGPoint {
        let a = points[max(0, i - 1)], b = points[min(points.count - 1, i + 1)]
        let d = max(1e-6, hypot(b.x - a.x, b.y - a.y))
        return CGPoint(x: (b.x - a.x) / d, y: (b.y - a.y) / d)
    }

    /// 出现 `t` 秒之后笔走了多长；还没落笔是 nil。
    public func travelled(at t: Double) -> Double? {
        guard t >= start else { return nil }
        guard duration > 0, t < start + duration else { return length }
        return Self.eased((t - start) / duration) * length
    }

    /// 两头慢、中间快。
    static func eased(_ p: Double) -> Double { p - 0.58 * sin(2 * .pi * p) / (2 * .pi) }

    /// 笔快了压得轻，线就细一点。`speed` 是每秒多少点。
    static func pressure(speed: Double) -> Double { 1.10 - 0.26 * speed / (speed + 900) }

    /// `path` 是密一些的折线。
    init(path: [CGPoint], width: Double, tip: Tip, start: Double, duration: Double?, head: Taper = .nib, tail: Taper = .lift,
         colors: (from: Double, to: Double) = (0, 1), style: InkStyle) {
        let line = Polyline(path)
        let total = line.length
        self.tip = tip
        self.start = start
        self.colors = colors
        let seconds = duration ?? min(style.longestStroke, max(style.shortestStroke, total / style.penSpeed))
        self.duration = seconds

        guard total >= 1 else {
            // 只是一个点：点一下。
            let p = path.first ?? .zero
            points = [p, CGPoint(x: p.x + 0.5, y: p.y)]
            lengths = [0, 0.5]
            radii = [width / 2, width / 2]
            pieces = [0...1]
            return
        }
        let step = max(tip == .marker ? 4 : 1.6, total / 1800)
        let count = max(8, Int((total / step).rounded(.up)))
        lengths = (0...count).map { total * Double($0) / Double(count) }
        points = lengths.map(line.point)

        var radii: [Double] = []
        radii.reserveCapacity(count + 1)
        let average = total / max(0.001, seconds)
        var p = 0.0
        for s in lengths {
            let undulation = sin(0.052 * s) + 0.5 * sin(0.121 * s)
            if tip == .marker {
                radii.append(width * (0.5 + 0.007 * undulation))
                continue
            }
            // 走到这里时的快慢：先找出是在什么时候走到的。
            while p < 1, Self.eased(p) * total < s { p += 0.004 }
            let speed = average * (1 - 0.58 * cos(2 * .pi * min(1, p)))
            let belly = 0.90 + 0.16 * sin(.pi * s / total)
            let full = width / 2 * Self.pressure(speed: speed) * belly * (1 + 0.022 * undulation)
            radii.append(max(0.3, full * head.pressure(s, total) * tail.pressure(total - s, total)))
        }
        self.radii = radii
        pieces = []
        var first = 0
        for i in 1...count {
            let a = direction(first), b = direction(i)
            // 拐过了 60 度就在前一个点切开：急弯一步就能拐过去，切在这个点上就晚了。
            if i - first >= 2, Double(a.x * b.x + a.y * b.y) < 0.5 {
                pieces.append(first...(i - 1))
                first = i - 1
            }
            if i == count || lengths[i] - lengths[first] >= 156 {
                pieces.append(first...i)
                first = i
            }
        }
    }
}

/// 一条 ink 消息画出来的全部几笔。
public struct InkDrawing: Sendable, Equatable {
    public private(set) var strokes: [InkStroke]
    public private(set) var tone: InkTone
    public private(set) var opacity: Double
    /// 全部画完要多久。
    public private(set) var duration: Double
    /// 标签什么时候出来（从出现算起）。
    public private(set) var labelAt: Double
    /// 墨占的地方（含粗细，不含白边和投影）。
    public private(set) var bounds: CGRect
    /// 几笔合成一样东西（箭头）：先铺好全部的白边和投影，再一起上墨，会合的地方才不会露出白线。
    /// 一笔绕回来的（圈）正好相反，后画的要盖在前面画的上面。
    public var joined: Bool { strokes.count > 1 && strokes[0].tip == .brush }
    /// 它指的是哪儿：标签不能盖住。
    public private(set) var target: CGRect?
    /// 箭头的尾巴在哪、从尾巴往外是哪个方向：标签贴在那头。
    public private(set) var tail: Tail?

    public struct Tail: Sendable, Equatable {
        public var point: CGPoint
        public var outward: CGPoint
    }

    public init(_ message: InkMessage, style: InkStyle) {
        tone = message.tone ?? (message.shape == .mark ? .lemon : .cool)
        opacity = message.shape == .mark ? style.markerOpacity : 1
        var seed = InkSeed(message.id)
        let rect = message.rect ?? .zero
        switch message.shape {
        case .circle:
            strokes = [Self.brush(InkShapes.circle(rect, style, &seed), style)]
            target = rect
        case .underline:
            strokes = [Self.brush(InkShapes.underline(rect, style, &seed), style)]
            target = rect
        case .box:
            strokes = [Self.brush(InkShapes.box(rect, style, &seed), style)]
            target = rect
        case .mark:
            strokes = InkShapes.mark(rect, style, &seed)
            target = rect
        case .path:
            strokes = [Self.brush(InkShapes.spline(message.points), style)]
        case .arrow:
            let body = InkShapes.arrowBody(message.points, &seed)
            let line = Polyline(body)
            let end = body[body.count - 1]
            let before = line.point(max(0, line.length - 14))
            let heading = atan2(Double(end.y - before.y), Double(end.x - before.x))
            var stroke = InkStroke(path: body, width: style.width, tip: .brush, start: 0, duration: nil, tail: .joint, style: style)
            strokes = [stroke]
            for side in [-1.0, 1.0] {
                let barb = InkShapes.barb(tip: end, heading: heading, side: side, length: line.length, &seed)
                let previous = stroke
                stroke = InkStroke(path: barb, width: style.width, tip: .brush, start: previous.start + previous.duration, duration: style.barbDuration,
                                   head: .joint, tail: .sweep, colors: (1, 0.82), style: style)
                strokes.append(stroke)
            }
            // 尖端前面那一小块就是它指的东西。
            target = CGRect(x: end.x + 20 * cos(heading) - 28, y: end.y + 20 * sin(heading) - 20, width: 56, height: 40)
            let first = body[0], next = line.point(min(line.length, 14))
            let d = max(1e-6, hypot(first.x - next.x, first.y - next.y))
            tail = Tail(point: first, outward: CGPoint(x: (first.x - next.x) / d, y: (first.y - next.y) / d))
        }
        duration = strokes.map { $0.start + $0.duration }.max() ?? 0
        labelAt = style.labelMoment * duration
        bounds = strokes.reduce(CGRect.null) { box, s in
            zip(s.points, s.radii).reduce(box) { $0.union(CGRect(x: $1.0.x - $1.1, y: $1.0.y - $1.1, width: 2 * $1.1, height: 2 * $1.1)) }
        }
    }

    private static func brush(_ path: [CGPoint], _ style: InkStyle) -> InkStroke {
        InkStroke(path: path, width: style.width, tip: .brush, start: 0, duration: nil, style: style)
    }
}

/// 用 id 当种子的随机数：同一笔每次画得一样，外壳重启之后也一样（系统的 Hasher 每次启动都不同，不能用）。
struct InkSeed {
    private var state: UInt64

    init(_ id: String) {
        state = id.utf8.reduce(0xCBF2_9CE4_8422_2325) { ($0 ^ UInt64($1)) &* 0x100_0000_01B3 }
    }

    /// 0…1。
    mutating func next() -> Double {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return Double((z ^ (z >> 31)) >> 11) / Double(1 << 53)
    }

    mutating func pick(_ range: ClosedRange<Double>) -> Double { range.lowerBound + (range.upperBound - range.lowerBound) * next() }

    /// 手抖：几个频率不成整数比的正弦加起来，大小不超过 1。`cycles` 是主要的那个在 0…1 里起伏几次。
    mutating func wave(cycles: Double) -> @Sendable (Double) -> Double {
        let parts = [(1.0, 0.56), (1.73, 0.29), (2.9, 0.15)].map { (cycles * $0.0 * pick(0.92...1.08), $0.1, pick(0...(2 * .pi))) }
        return { u in parts.reduce(0) { $0 + $1.1 * sin(2 * .pi * $1.0 * u + $1.2) } }
    }
}

/// 折线按弧长取点。
struct Polyline {
    let points: [CGPoint]
    private let lengths: [Double]

    init(_ points: [CGPoint]) {
        var total = 0.0
        var lengths = [0.0]
        for (a, b) in zip(points, points.dropFirst()) {
            total += Double(hypot(b.x - a.x, b.y - a.y))
            lengths.append(total)
        }
        self.points = points.isEmpty ? [.zero] : points
        self.lengths = lengths
    }

    var length: Double { lengths[lengths.count - 1] }

    func point(_ s: Double) -> CGPoint {
        guard points.count > 1, s > 0 else { return points[0] }
        guard s < length else { return points[points.count - 1] }
        var lo = 0, hi = lengths.count - 1
        while hi - lo > 1 {
            let mid = (lo + hi) / 2
            if lengths[mid] <= s { lo = mid } else { hi = mid }
        }
        let t = CGFloat((s - lengths[lo]) / max(1e-9, lengths[hi] - lengths[lo]))
        return CGPoint(x: points[lo].x + (points[hi].x - points[lo].x) * t, y: points[lo].y + (points[hi].y - points[lo].y) * t)
    }
}

enum InkShapes {
    private static func smooth(_ x: Double) -> Double {
        let u = min(1, max(0, x))
        return u * u * (3 - 2 * u)
    }

    // MARK: 圈

    static func circle(_ rect: CGRect, _ style: InkStyle, _ seed: inout InkSeed) -> [CGPoint] {
        let a = max(14, Double(rect.width) / 2 + style.circlePad), b = max(14, Double(rect.height) / 2 + style.circlePad)
        let c = CGPoint(x: rect.midX, y: rect.midY)
        // 笔有粗细，手还会抖：算会不会压到角上的字时，先从外扩的 10 点里扣掉。
        let slack = style.width / 2 + 1.4 + shaking(hypot(a, b), style)
        let loop = Polyline(max(a, b) >= style.circleLongest * min(a, b) ? track(a, b, rect.size, slack) : oval(a, b, rect.size, slack))
        let wobble = seed.wave(cycles: 1.3)
        // 右手画的圈略微往右上翘；长的翘得少，两端才不会偏出去。
        let tilt = -min(1.8 * .pi / 180, 1.6 / a) * seed.pick(0.6...1)
        let outside = seed.pick(5.2...6.4)
        let count = max(96, Int(loop.length * style.circleTurns / 1.5))
        return (0...count).map { i in
            let u = style.circleTurns * Double(i) / Double(count)
            let s = u.truncatingRemainder(dividingBy: 1) * loop.length
            let p = loop.point(s), q = loop.point((s + 0.8).truncatingRemainder(dividingBy: loop.length))
            let d = max(1e-6, Double(hypot(q.x - p.x, q.y - p.y)))
            // 顺时针走（y 向下），左手边是外面。
            let nx = Double(q.y - p.y) / d, ny = -Double(q.x - p.x) / d
            let shake = shaking(Double(hypot(p.x, p.y)), style) * wobble(u)
            // 收笔往外飘：重叠的那一小段错开，看得出是手画的，也不往里压到字。
            let drift = outside * smooth((u - 0.88) / (style.circleTurns - 0.88))
            let x = Double(p.x) + nx * (shake + drift), y = Double(p.y) + ny * (shake + drift)
            return CGPoint(x: Double(c.x) + x * cos(tilt) - y * sin(tilt), y: Double(c.y) + x * sin(tilt) + y * cos(tilt))
        }
    }

    /// 离圈心 `r` 的地方手抖多大：半径的 1.5% 左右，小圈也看得出一点，大圈不散。
    private static func shaking(_ r: Double, _ style: InkStyle) -> Double { min(3, max(0.9, style.circleWobble * r)) }

    /// 椭圆，从左上角开始顺时针。rect 大了以后标准椭圆会切掉四角的内容，那就鼓一点（超椭圆，指数 2 到 5）。
    private static func oval(_ a: Double, _ b: Double, _ size: CGSize, _ slack: Double) -> [CGPoint] {
        let keep = min(18, 0.12 * Double(min(size.width, size.height)))
        let x = max(0, Double(size.width) / 2 - keep) / (a - slack), y = max(0, Double(size.height) / 2 - keep) / (b - slack)
        var n = 2.0
        while n < 5, pow(x, n) + pow(y, n) > 1 { n += 0.1 }
        return (0...720).map { i in
            let t = -0.75 * .pi + 2 * .pi * Double(i) / 720
            func power(_ v: Double) -> Double { (v < 0 ? -1 : 1) * pow(abs(v), 2 / n) }
            return CGPoint(x: a * power(cos(t)), y: b * power(sin(t)))
        }
    }

    /// 跑道形：太扁太长的，标准椭圆会压到两头的字。角上也有字时圆角收小一点。
    private static func track(_ a: Double, _ b: Double, _ size: CGSize, _ slack: Double) -> [CGPoint] {
        let corner = (x: Double(size.width) / 2 - 3, y: Double(size.height) / 2 - 3)
        var r = min(a, b)
        while r > 13 {
            let dx = corner.x - (a - r), dy = corner.y - (b - r)
            if dx <= 0 || dy <= 0 || hypot(dx, dy) <= r - slack { break }
            r -= 1
        }
        var out: [CGPoint] = []
        func arc(_ cx: Double, _ cy: Double, _ from: Double, _ to: Double) {
            let steps = 40
            for i in 0...steps {
                let t = (from + (to - from) * Double(i) / Double(steps)) * .pi / 180
                out.append(CGPoint(x: cx + r * cos(t), y: cy + r * sin(t)))
            }
        }
        arc(r - a, r - b, 225, 270)
        arc(a - r, r - b, 270, 360)
        arc(a - r, b - r, 0, 90)
        arc(r - a, b - r, 90, 180)
        arc(r - a, r - b, 180, 225)
        return out
    }

    // MARK: 线、荧光笔、框

    static func underline(_ rect: CGRect, _ style: InkStyle, _ seed: inout InkSeed) -> [CGPoint] {
        let wave = seed.wave(cycles: max(0.8, min(2.4, Double(rect.width) / 170)))
        let y = Double(rect.maxY) + style.underlineGap, x0 = Double(rect.minX) - 2, x1 = Double(rect.maxX) + 3
        let count = max(24, Int((x1 - x0) / 3))
        return (0...count).map { i in
            let u = Double(i) / Double(count)
            // 收笔时手往上带一点。
            return CGPoint(x: x0 + (x1 - x0) * u, y: y + 1.05 * wave(u) - 1.0 * smooth((u - 0.72) / 0.28))
        }
    }

    static func mark(_ rect: CGRect, _ style: InkStyle, _ seed: inout InkSeed) -> [InkStroke] {
        let h = Double(rect.height)
        let lines = h > style.markSingleLine ? max(2, Int((h / style.markLineHeight).rounded())) : 1
        let line = h / Double(lines)
        // 多行时行高里有行距，字高大约是四分之三；一行一条，中间露一线缝。
        let width = (lines == 1 ? line : line * 0.76) + style.markExtra
        var paths: [[CGPoint]] = []
        for i in 0..<lines {
            let wave = seed.wave(cycles: max(0.7, Double(rect.width) / 260))
            let y = Double(rect.minY) + line * (Double(i) + 0.5)
            let x0 = Double(rect.minX) - 3 - seed.pick(0...2.5), x1 = Double(rect.maxX) + 3 + seed.pick(0...3)
            let count = max(8, Int((x1 - x0) / 6))
            paths.append((0...count).map { k in
                let u = Double(k) / Double(count)
                return CGPoint(x: x0 + (x1 - x0) * u, y: y + 0.5 * wave(u) + 0.5 - 1.0 * u)
            })
        }
        let seconds = paths.map { min(style.longestStroke, max(style.shortestStroke, Polyline($0).length / style.penSpeed)) }
        let squeeze = min(1, style.longestMark / max(0.001, seconds.reduce(0, +)))
        var start = 0.0
        return zip(paths, seconds).map { path, t in
            defer { start += t * squeeze }
            return InkStroke(path: path, width: width, tip: .marker, start: start, duration: t * squeeze, style: style)
        }
    }

    static func box(_ rect: CGRect, _ style: InkStyle, _ seed: inout InkSeed) -> [CGPoint] {
        let r = rect.insetBy(dx: -style.boxPad, dy: -style.boxPad)
        let x0 = Double(r.minX), x1 = Double(r.maxX), y0 = Double(r.minY), y1 = Double(r.maxY), flare = style.boxFlare
        let c = min(11, Double(r.width) * 0.3, Double(r.height) * 0.3)
        let wave = seed.wave(cycles: 3.1)
        var out: [CGPoint] = []
        // 手快的时候四条边中间略微往里收，角上就显得出头。`t` 是走到这条边的几成，`k` 是第几条边。
        func away(_ t: Double, _ k: Double) -> Double { flare * (2 * t - 1) * (2 * t - 1) + 0.8 * sin(.pi * min(1, max(0, t))) * wave((k + t) / 4) }
        func side(from: Double, to: Double, _ point: (Double) -> CGPoint) {
            let count = max(10, Int(abs(to - from) / 4))
            for i in 0...count { out.append(point(from + (to - from) * Double(i) / Double(count))) }
        }
        func corner(_ cx: Double, _ cy: Double, _ from: Double) {
            for i in 1..<14 {
                let a = (from + 90 * Double(i) / 14) * .pi / 180
                out.append(CGPoint(x: cx + c * cos(a), y: cy + c * sin(a)))
            }
        }
        let w = x1 - x0, h = y1 - y0
        // 从左上角的外面起笔，顺时针一圈，最后从下往上穿过起笔的那一横。
        side(from: x0 - 5, to: x1 + flare - c) { CGPoint(x: $0, y: y0 - away(min(1, max(0, ($0 - x0) / w)), 0)) }
        corner(x1 + flare - c, y0 - flare + c, 270)
        side(from: y0 - flare + c, to: y1 + flare - c) { CGPoint(x: x1 + away(($0 - y0) / h, 1), y: $0) }
        corner(x1 + flare - c, y1 + flare - c, 0)
        side(from: x1 + flare - c, to: x0 - flare + c) { CGPoint(x: $0, y: y1 + away((x1 - $0) / w, 2)) }
        corner(x0 - flare + c, y1 + flare - c, 90)
        side(from: y1 + flare - c, to: y0 - 7) { CGPoint(x: x0 - away(min(1, (y1 - $0) / h), 3), y: $0) }
        return out
    }

    // MARK: 箭头

    /// 箭身：只给两个点时带一点弧度（往上拱），给了更多点就平滑地穿过去。
    static func arrowBody(_ points: [CGPoint], _ seed: inout InkSeed) -> [CGPoint] {
        guard points.count == 2 else { return spline(points) }
        let a = points[0], b = points[1]
        let dx = Double(b.x - a.x), dy = Double(b.y - a.y)
        let d = max(1, hypot(dx, dy))
        var normal = (x: dy / d, y: -dx / d)
        if normal.y > 0 || (abs(normal.y) < 0.08 && seed.next() < 0.5) { normal = (-normal.x, -normal.y) }
        let bow = min(30, d * 0.09) * seed.pick(0.85...1.15) * 2
        let c = CGPoint(x: Double(a.x + b.x) / 2 + normal.x * bow, y: Double(a.y + b.y) / 2 + normal.y * bow)
        let count = max(24, Int(d / 4))
        return (0...count).map { i in
            let t = CGFloat(i) / CGFloat(count), u = 1 - t
            return CGPoint(x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y)
        }
    }

    /// 箭头的一笔：从尖端往后撇，略微外弯。
    static func barb(tip: CGPoint, heading: Double, side: Double, length: Double, _ seed: inout InkSeed) -> [CGPoint] {
        let reach = min(27, max(min(15, length * 0.6), 14 + length * 0.04)) * seed.pick(0.95...1.05)
        let angle = heading + .pi + side * (35 + seed.pick(-2...2)) * .pi / 180
        let end = CGPoint(x: Double(tip.x) + reach * cos(angle), y: Double(tip.y) + reach * sin(angle))
        let bend = angle + side * .pi / 2
        let c = CGPoint(x: Double(tip.x + end.x) / 2 - 2.2 * cos(bend), y: Double(tip.y + end.y) / 2 - 2.2 * sin(bend))
        return (0...16).map { i in
            let t = CGFloat(i) / 16, u = 1 - t
            return CGPoint(x: u * u * tip.x + 2 * u * t * c.x + t * t * end.x, y: u * u * tip.y + 2 * u * t * c.y + t * t * end.y)
        }
    }

    // MARK: 平滑曲线

    /// 穿过每个点的平滑曲线（向心 Catmull-Rom，点挨得近时不会打圈）。
    static func spline(_ points: [CGPoint]) -> [CGPoint] {
        var knots: [CGPoint] = []
        for p in points where knots.last.map({ hypot(p.x - $0.x, p.y - $0.y) > 0.8 }) ?? true { knots.append(p) }
        guard knots.count > 1 else { return Array(points.prefix(1)) }
        if knots.count == 2 { return knots }
        func mirrored(_ a: CGPoint, _ b: CGPoint) -> CGPoint { CGPoint(x: 2 * a.x - b.x, y: 2 * a.y - b.y) }
        var out = [knots[0]]
        for i in 0..<(knots.count - 1) {
            let b = knots[i], c = knots[i + 1]
            let a = i > 0 ? knots[i - 1] : mirrored(b, c), d = i + 2 < knots.count ? knots[i + 2] : mirrored(c, b)
            func root(_ p: CGPoint, _ q: CGPoint) -> CGFloat { sqrt(max(0.01, hypot(q.x - p.x, q.y - p.y))) }
            let ab = root(a, b), bc = root(b, c), cd = root(c, d)
            func slope(_ k: KeyPath<CGPoint, CGFloat>) -> (CGFloat, CGFloat) {
                let cb = c[keyPath: k] - b[keyPath: k]
                let m = bc * ((b[keyPath: k] - a[keyPath: k]) / ab - (c[keyPath: k] - a[keyPath: k]) / (ab + bc)) + cb
                let n = bc * ((d[keyPath: k] - c[keyPath: k]) / cd - (d[keyPath: k] - b[keyPath: k]) / (bc + cd)) + cb
                return (m, n)
            }
            let (mx, nx) = slope(\.x), (my, ny) = slope(\.y)
            let steps = min(256, max(3, Int(bc * bc / 1.6)))
            for k in 1...steps {
                let t = CGFloat(k) / CGFloat(steps), u = 1 - t
                func at(_ p: CGFloat, _ q: CGFloat, _ m: CGFloat, _ n: CGFloat) -> CGFloat {
                    let line = p + (q - p) * (t * t * (3 - 2 * t))
                    return line + (m * u - n * t) * t * u
                }
                out.append(CGPoint(x: at(b.x, c.x, mx, nx), y: at(b.y, c.y, my, ny)))
            }
        }
        return out
    }
}
