// 一点附近有哪些图形、边在哪儿：图标、勾选框、开关（glyph），按钮、输入框、格子（box）。只看这一小片原始像素，几毫秒算完。
//
// 不认颜色、不认应用，只认“底”和“底上的东西”：
// 1. 挨着的像素差得很少就连成一片，叫“面”。慢慢变的渐变、阴影是一片面，笔画、边框不是。
// 2. 一片面里被它整个围住的，就是放在它上面的东西：一笔一画、一个带边框的按钮。时钟的圈和针天然是一个东西。
// 3. 按钮里面又是一片面，上面又有东西：一层一层往里看。
// 4. 同一片面上断开的几笔，隔得比自己还近的合成一个图标；长得整的两个，挨着也不合。
// 底是照片时围不成面，就什么也不报：宁可少报，不报一堆碎块。
import CoreGraphics
import Foundation
import simd

struct ScreenShape: Sendable, Equatable {
    enum Kind: String, Sendable { case glyph, box }
    var kind: Kind
    /// 画面上的像素。
    var bounds: PixelRect
    /// 离那一点多远，像素；点在里面是 0。
    var distance: Double
}

/// 长短都按点算。
enum ScreenShapes {
    static let limit = 12
    /// 图标、勾选框、色块最大这么大；再大的整块颜色算 box。
    static let glyphMost = 48.0
    static let glyphLeast = 4.0
    /// 不到这么大的，不管里面还有没有东西，整个算一个：勾选框里的勾、圈里的问号不单独报。
    static let whole = 20.5
    /// 比上面大、不到这么大的，可能是一个大图标，也可能是一个放着图标的按钮，要看里面。
    static let iconMost = 34.0

    /// `texts`：认出来的字占的地方，落在里面的笔画不算图形。
    static func near(x: Double, y: Double, radius: Double, scale: Double, in view: PixelView, texts: [CGRect] = []) -> [ScreenShape] {
        // 图标要看得见整个，框要看得更远些。
        let reach = (across: max(radius + glyphMost, 170) * scale, down: max(radius + glyphMost, 110) * scale)
        let window = PixelRect(covering: CGRect(x: x - reach.across, y: y - reach.down, width: reach.across * 2, height: reach.down * 2)).intersection(view.bounds)
        guard window.width > 4, window.height > 4 else { return [] }
        let point = CGPoint(x: x - Double(window.x), y: y - Double(window.y)), within = radius * scale
        let scene = ShapeScene(ShapeField(view, window), around: CGRect(origin: point, size: .zero).insetBy(dx: -within, dy: -within), scale: scale,
                               texts: texts.map { $0.offsetBy(dx: -Double(window.x), dy: -Double(window.y)) })
        func away(_ rect: PixelRect) -> Double { hypot(max(Double(rect.x) - point.x, 0, point.x - Double(rect.maxX)), max(Double(rect.y) - point.y, 0, point.y - Double(rect.maxY))) }
        func centre(_ rect: PixelRect) -> Double { hypot(rect.rect.midX - point.x, rect.rect.midY - point.y) }
        let found = scene.glyphs.map { (ScreenShape.Kind.glyph, $0) } + scene.boxes.map { (.box, $0) }
        return found.filter { away($0.1) <= within }.sorted { (away($0.1), centre($0.1), $0.1.area) < (away($1.1), centre($1.1), $1.1.area) }.prefix(limit).map { kind, box in
            ScreenShape(kind: kind, bounds: PixelRect(x: box.x + window.x, y: box.y + window.y, width: box.width, height: box.height), distance: away(box))
        }
    }
}

// ───── 面 ─────

/// 一片面。
struct ShapeSurface: Sendable { var id: Int32, box: PixelRect, area: Int }

/// 放在一片面上的一个东西。
struct ShapeThing: Sendable, Equatable { var box: PixelRect, area: Int }

/// 一小片像素（也可以是整块屏）分成的一片片面。坐标都从这一片的左上角算起。
///
/// 一行一行地记“从哪儿到哪儿是一段”，不一个像素一个像素地记：界面上大片大片是平的，两倍像素的整块大屏也就二三十万段，五毫秒分完。
struct ShapeField: Sendable {
    /// 挨着的两个像素差不过这么多级，算同一片面。
    static let smooth = 5
    /// 比这还小的面里放不下东西。
    static let least = 100

    let width: Int
    let height: Int
    /// 够大的那些，从大到小。
    private(set) var surfaces: [ShapeSurface] = []
    private let view: PixelView
    private let window: PixelRect
    /// 第 y 行的段是 `rows[y]..<rows[y + 1]`；每一段从哪儿起，属于哪一片。一段一直到下一段起头的地方。
    private var rows: [Int32] = [0]
    private var starts: [UInt16] = []
    private var marks: [Int32] = []

    init(_ view: PixelView, _ window: PixelRect) {
        self.view = view
        self.window = window
        (width, height) = (window.width, window.height)
        let count = split()
        measure(count)
    }

    private func end(_ index: Int, _ rowEnd: Int) -> Int { index + 1 < rowEnd ? Int(starts[index + 1]) : width }

    // ───── 分 ─────

    /// 分成段，挨着的段连成片。返回一共编了多少号。
    private mutating func split() -> Int {
        let width = self.width, words = (width + 63) / 64, room = width * height / 24
        var parent: [Int32] = []
        rows.reserveCapacity(height + 1); starts.reserveCapacity(room); marks.reserveCapacity(room); parent.reserveCapacity(room)
        /// 一位一个像素：和左边那个不是一片、和上面那个不是一片。
        var cuts = [UInt64](repeating: 0, count: words), lifts = cuts
        func root(_ index: Int32) -> Int32 {
            var index = index
            while parent[Int(index)] != index { parent[Int(index)] = parent[Int(parent[Int(index)])]; index = parent[Int(index)] }
            return index
        }
        for y in 0..<height {
            let line = view.row(window.y + y) + window.x * 4, up = y > 0 ? view.row(window.y + y - 1) + window.x * 4 : nil
            for word in 0..<words {
                (cuts[word], lifts[word]) = (0, 0)
                for x in stride(from: word * 64, to: min(width, word * 64 + 64), by: 16) {
                    let shift = UInt64(x & 63)
                    if x > 0, x + 16 <= width {
                        cuts[word] |= Self.differ(line + x * 4, line + x * 4 - 4) << shift
                        if let up { lifts[word] |= Self.differ(line + x * 4, up + x * 4) << shift }
                    } else {
                        for each in x..<min(width, x + 16) {
                            if each == 0 || Ink.apart(line + each * 4, line + each * 4 - 4) > Self.smooth { cuts[word] |= 1 << UInt64(each & 63) }
                            if let up, Ink.apart(line + each * 4, up + each * 4) > Self.smooth { lifts[word] |= 1 << UInt64(each & 63) }
                        }
                    }
                }
            }
            let first = starts.count
            var above = y > 0 ? Int(rows[y - 1]) : 0
            for word in 0..<words { var bits = cuts[word]; while bits != 0 { starts.append(UInt16(word * 64 + bits.trailingZeroBitCount)); bits &= bits - 1 } }
            for index in first..<starts.count {
                let from = Int(starts[index]), to = end(index, starts.count)
                var own: Int32 = -1
                while y > 0, above < first {
                    let limit = end(above, first), left = max(from, Int(starts[above])), right = min(to, limit)
                    if left < right, Self.isLinked(lifts, left, right) {
                        let other = root(marks[above])
                        if own < 0 { own = other } else if own != other { parent[Int(max(own, other))] = min(own, other); own = min(own, other) }
                    }
                    if limit > to { break }
                    above += 1
                    if limit == to { break }
                }
                if own < 0 { own = Int32(parent.count); parent.append(own) }
                marks.append(own)
            }
            rows.append(Int32(starts.count))
        }
        for index in parent.indices { parent[index] = root(Int32(index)) }
        for index in marks.indices { marks[index] = parent[Int(marks[index])] }
        return parent.count
    }

    /// 十六个像素和另外十六个，一个对一个，差得过了的那几位是 1。
    @inline(__always) private static func differ(_ a: UnsafePointer<UInt8>, _ b: UnsafePointer<UInt8>) -> UInt64 {
        typealias Bytes = SIMD64<UInt8>
        typealias Pixels = SIMD16<UInt32>
        let p = UnsafeRawPointer(a).loadUnaligned(as: Bytes.self), q = UnsafeRawPointer(b).loadUnaligned(as: Bytes.self), limit = Bytes(repeating: UInt8(smooth))
        let over = unsafeBitCast(simd_max(simd_max(p, q) &- simd_min(p, q), limit) &- limit, to: Pixels.self) & Pixels(repeating: 0x00FF_FFFF)
        let bits = Pixels(1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768)
        return UInt64(Pixels(repeating: 0).replacing(with: bits, where: over .!= Pixels(repeating: 0)).wrappedSum())
    }

    /// 这几个像素里，有没有一个和上面那个是一片。
    @inline(__always) private static func isLinked(_ lifts: [UInt64], _ from: Int, _ to: Int) -> Bool {
        var x = from
        while x < to {
            let word = x >> 6, end = min(to, (word + 1) << 6), count = end - x
            if ~lifts[word] & ((count == 64 ? ~0 : (1 << UInt64(count)) - 1) << UInt64(x & 63)) != 0 { return true }
            x = end
        }
        return false
    }

    private mutating func measure(_ count: Int) {
        var areas = [Int32](repeating: 0, count: count), slots = [Int32](repeating: -1, count: count)
        for y in 0..<height {
            let last = Int(rows[y + 1])
            for index in Int(rows[y])..<last { areas[Int(marks[index])] += Int32(end(index, last) - Int(starts[index])) }
        }
        for y in 0..<height {
            let last = Int(rows[y + 1])
            for index in Int(rows[y])..<last {
                let mark = Int(marks[index])
                guard areas[mark] >= Self.least else { continue }
                let from = Int(starts[index]), to = end(index, last)
                if slots[mark] < 0 {
                    slots[mark] = Int32(surfaces.count)
                    surfaces.append(ShapeSurface(id: Int32(mark), box: PixelRect(from: from, y, to: to, y + 1), area: Int(areas[mark])))
                } else {
                    let slot = Int(slots[mark]), box = surfaces[slot].box
                    if from < box.x || to > box.maxX || y >= box.maxY { surfaces[slot].box = PixelRect(from: min(from, box.x), box.y, to: max(to, box.maxX), y + 1) }
                }
            }
        }
        surfaces.sort { ($0.area, $0.id) > ($1.area, $1.id) }
    }

    // ───── 上面有什么 ─────

    /// 被这一片面整个围住的东西。
    func things(on surface: ShapeSurface) -> [ShapeThing] {
        struct Piece { var x0: Int32, y0: Int32, x1: Int32, y1: Int32, area: Int32 }
        let box = surface.box
        var parent: [Int32] = [], pieces: [Piece] = []
        func root(_ index: Int32) -> Int32 {
            var index = index
            while parent[Int(index)] != index { parent[Int(index)] = parent[Int(parent[Int(index)])]; index = parent[Int(index)] }
            return index
        }
        // 上一行、这一行里不是它的那几截。
        var above: [(from: Int, to: Int, piece: Int32)] = [], here = above
        for y in box.y..<box.maxY {
            let first = Int(rows[y]), last = Int(rows[y + 1])
            swap(&above, &here)
            here.removeAll(keepingCapacity: true)
            var index = first, high = last
            while index < high { let middle = (index + high) / 2; if end(middle, last) <= box.x { index = middle + 1 } else { high = middle } }
            var seen = 0
            while index < last, Int(starts[index]) < box.maxX {
                guard marks[index] != surface.id else { index += 1; continue }
                let from = max(Int(starts[index]), box.x)
                while index + 1 < last, marks[index + 1] != surface.id, Int(starts[index + 1]) < box.maxX { index += 1 }
                let to = min(end(index, last), box.maxX)
                index += 1
                // 斜着碰上的也算连着。
                while seen < above.count, above[seen].to < from { seen += 1 }
                var own: Int32 = -1, next = seen
                while next < above.count, above[next].from <= to {
                    let other = root(above[next].piece)
                    if own < 0 { own = other } else if own != other {
                        let (keep, drop) = (min(own, other), max(own, other)), more = pieces[Int(drop)], have = pieces[Int(keep)]
                        parent[Int(drop)] = keep
                        pieces[Int(keep)] = Piece(x0: min(have.x0, more.x0), y0: min(have.y0, more.y0), x1: max(have.x1, more.x1), y1: max(have.y1, more.y1), area: have.area + more.area)
                        own = keep
                    }
                    next += 1
                }
                if own < 0 {
                    own = Int32(parent.count)
                    parent.append(own)
                    pieces.append(Piece(x0: Int32(from), y0: Int32(y), x1: Int32(to), y1: Int32(y + 1), area: Int32(to - from)))
                } else {
                    let have = pieces[Int(own)]
                    pieces[Int(own)] = Piece(x0: min(have.x0, Int32(from)), y0: have.y0, x1: max(have.x1, Int32(to)), y1: Int32(y + 1), area: have.area + Int32(to - from))
                }
                here.append((from, to, own))
            }
        }
        return parent.indices.compactMap { index in
            let piece = pieces[index]
            // 碰着边的是在外面，不是在上面。
            guard parent[index] == Int32(index), Int(piece.x0) > box.x, Int(piece.y0) > box.y, Int(piece.x1) < box.maxX, Int(piece.y1) < box.maxY else { return nil }
            return ShapeThing(box: PixelRect(from: Int(piece.x0), Int(piece.y0), to: Int(piece.x1), Int(piece.y1)), area: Int(piece.area))
        }
    }

    /// 这个像素属于哪一片。
    private func mark(_ x: Int, _ y: Int) -> Int32 {
        var low = Int(rows[y]), high = Int(rows[y + 1])
        while high - low > 1 { let middle = (low + high) / 2; if Int(starts[middle]) <= x { low = middle } else { high = middle } }
        return marks[low]
    }

    /// 从四边往里走 `depth` 个像素，碰到 `inside` 那片面就停：一路上和外面差得最多的颜色，就是它的笔画（或者边框）的颜色。
    func ink(of box: PixelRect, depth: Int, until inside: Int32? = nil) -> (color: SIMD4<Int32>, contrast: Int32)? {
        func color(_ x: Int, _ y: Int) -> SIMD4<Int32> {
            let pixel = view.row(window.y + y) + (window.x + x) * 4
            return SIMD4(Int32(pixel[0]), Int32(pixel[1]), Int32(pixel[2]), 0)
        }
        var best: (color: SIMD4<Int32>, contrast: Int32)?
        func walk(_ x: Int, _ y: Int, _ dx: Int, _ dy: Int, _ length: Int) {
            guard x - dx >= 0, y - dy >= 0, x - dx < width, y - dy < height else { return }
            let outside = color(x - dx, y - dy)
            for step in 0..<min(depth, length) {
                let (px, py) = (x + dx * step, y + dy * step)
                if let inside, mark(px, py) == inside { return }
                let own = color(px, py), contrast = Self.apart(own, outside)
                if contrast > best?.contrast ?? 0 { best = (own, contrast) }
            }
        }
        for part in 1...3 {
            let x = box.x + box.width * part / 4, y = box.y + box.height * part / 4
            walk(box.x, y, 1, 0, box.width)
            walk(box.maxX - 1, y, -1, 0, box.width)
            walk(x, box.y, 0, 1, box.height)
            walk(x, box.maxY - 1, 0, -1, box.height)
        }
        return best
    }

    static func apart(_ a: SIMD4<Int32>, _ b: SIMD4<Int32>) -> Int32 {
        let gap = a &- b
        return max(abs(gap[0]), abs(gap[1]), abs(gap[2]))
    }
}

// ───── 是图标还是框 ─────

struct ShapeScene {
    /// 框的边最多这么粗。
    static let border = 3.0
    static let boxLeast = 12.0

    private(set) var glyphs: [PixelRect] = []
    private(set) var boxes: [PixelRect] = []
    private let field: ShapeField
    private let scale: Double

    init(_ field: ShapeField, around: CGRect, scale: Double, texts: [CGRect]) {
        (self.field, self.scale) = (field, scale)
        func isNear(_ box: PixelRect) -> Bool { box.rect.insetBy(dx: -1, dy: -1).intersects(around) }
        // 大半在字里才算笔画：按钮的正中间也是字，可按钮不是。
        func isText(_ box: PixelRect) -> Bool {
            let own = box.rect
            return texts.contains { let both = $0.intersection(own); return !both.isNull && both.width * both.height > own.width * own.height * 0.55 }
        }
        // 已经整个算成一个图标的地方，里面的面不再往下看。
        var closed: [PixelRect] = [], framed: [PixelRect] = []
        for surface in field.surfaces where isNear(surface.box) && !closed.contains(where: { $0.contains(surface.box) }) {
            let things = field.things(on: surface), edge = surface.box
            // 一片围得方方正正的面，就是一个框的里面。
            if edge.x > 0, edge.y > 0, edge.maxX < field.width, edge.maxY < field.height, least(edge) >= Self.boxLeast, Double(surface.area + things.reduce(0) { $0 + $1.area }) > Double(edge.area) * 0.74 {
                let frame = framed.filter { $0.contains(edge) && Double(max(edge.x - $0.x, edge.y - $0.y, $0.maxX - edge.maxX, $0.maxY - edge.maxY)) <= Self.border * scale }.min { $0.area < $1.area }
                boxes.append(frame ?? edge)
            }
            var parts: [ShapeThing] = []
            for thing in things where !isText(thing.box) {
                let box = thing.box
                framed.append(box)
                guard most(box) <= ScreenShapes.glyphMost, !isRule(box) else { continue }
                if isIcon(thing) { closed.append(box); parts.append(thing) }
            }
            glyphs += ShapeCluster.merge(parts, scale).filter { most($0.box) >= ScreenShapes.glyphLeast && !($0.count == 1 && isCaret($0.box)) && isNear($0.box) }.map(\.box)
        }
        var seen = Set(glyphs)
        boxes = boxes.filter { isNear($0) && seen.insert($0).inserted }
    }

    private func most(_ box: PixelRect) -> Double { Double(max(box.width, box.height)) / scale }
    private func least(_ box: PixelRect) -> Double { Double(min(box.width, box.height)) / scale }

    /// 分隔线、格子线：又细又长。
    private func isRule(_ box: PixelRect) -> Bool { least(box) <= 3 && most(box) >= 30 || least(box) <= 1.2 && most(box) >= 20 }
    /// 细细一竖的是光标，或者工具栏里隔开两组的线。
    private func isCaret(_ box: PixelRect) -> Bool { Double(box.width) / scale <= 2.2 && Double(box.height) / scale >= 10 }

    /// 整个算一个图标，还是一个里面另有东西的框。
    private func isIcon(_ thing: ShapeThing) -> Bool {
        let box = thing.box
        if most(box) <= ScreenShapes.whole || isSwitch(box) { return true }
        // 里面没有大半都是它的一片面：是笔画围出来的，不是框。
        guard let filling = field.surfaces.first(where: { box.contains($0.box) && $0.area * 2 > box.area }) else { return true }
        let inner = field.things(on: filling)
        guard let first = inner.first else { return true }
        guard most(box) <= ScreenShapes.iconMost, most(box) <= least(box) * 1.8 else { return false }
        // 大图标里的东西和它的圈是一笔画的：同一种颜色、不在正中间、或者撑满了。按钮里的图标在正中间，四周留着空。
        let content = inner.dropFirst().reduce(first.box) { $0.union($1.box) }
        let off = max(abs(content.rect.midX - box.rect.midX), abs(content.rect.midY - box.rect.midY)) / scale
        if off > max(1.5, most(box) * 0.07) || Double(content.width) > Double(box.width) * 0.78 && Double(content.height) > Double(box.height) * 0.78 { return true }
        guard let ring = field.ink(of: box, depth: Int(4 * scale), until: filling.id), let ink = field.ink(of: content, depth: max(content.width, content.height)) else { return false }
        return ShapeField.apart(ring.color, ink.color) <= 40 && ring.contrast * 10 >= ink.contrast * 7
    }

    /// 开关：一粒躺着的胶囊，圆钮偏在一头，直径差不多有胶囊那么高。
    private func isSwitch(_ box: PixelRect) -> Bool {
        let ratio = Double(box.width) / Double(box.height), tall = Double(box.height) / scale
        guard ratio > 1.4, ratio < 2.3, tall >= 10, tall <= 34 else { return false }
        return field.surfaces.contains { knob in
            let own = knob.box
            guard box.contains(own), own.width * 10 > box.height * 6, own.height * 10 > box.height * 6, own.width < box.height + 2, abs(own.width - own.height) <= max(4, own.height / 5) else { return false }
            let left = own.x - box.x, right = box.maxX - own.maxX, near = box.height / 4 + 2
            return min(left, right) <= near && max(left, right) > near * 2
        }
    }
}

// ───── 断开的几笔合成一个 ─────

struct ShapeCluster {
    private(set) var box: PixelRect
    /// 几笔合起来的。
    private(set) var count = 1

    /// 合起来最多这么大。
    private static let most = 34.0

    static func merge(_ parts: [ShapeThing], _ scale: Double) -> [ShapeCluster] {
        let (sets, others) = patterns(parts, scale)
        var clusters = sets.map { ShapeCluster(box: $0, count: 3) } + others.map { ShapeCluster(box: $0) }
        /// 两个合得起来的话，隔多远。
        func gap(_ a: Int, _ b: Int) -> Double? {
            let (p, q) = (clusters[a].box, clusters[b].box), gap = Self.gap(p, q) / scale
            guard gap <= 6, gap <= reach(clusters[a], clusters[b], scale) else { return nil }
            let both = p.union(q)
            return Double(max(both.width, both.height)) / scale <= most ? gap : nil
        }
        /// 每一个最该跟谁合。合掉一个只重看受影响的：阴影、花纹里常有几百个碎块，每回都从头两两比要一百多毫秒。
        func partner(_ a: Int) -> (gap: Double, index: Int)? {
            var best: (gap: Double, index: Int)?
            for b in clusters.indices where b != a && !gone[b] { if let gap = gap(a, b), gap < best?.gap ?? .infinity { best = (gap, b) } }
            return best
        }
        var gone = [Bool](repeating: false, count: clusters.count)
        var partners = clusters.indices.map(partner)
        while let a = partners.indices.filter({ partners[$0] != nil }).min(by: { partners[$0]!.gap < partners[$1]!.gap }), let b = partners[a]?.index {
            clusters[a] = ShapeCluster(box: clusters[a].box.union(clusters[b].box), count: clusters[a].count + clusters[b].count)
            (gone[b], partners[b]) = (true, nil)
            partners[a] = partner(a)
            for c in clusters.indices where c != a && !gone[c] {
                if let own = partners[c]?.index, own == a || own == b { partners[c] = partner(c) } else if let gap = gap(c, a), (gap, a) < (partners[c]?.gap ?? .infinity, partners[c]?.index ?? 0) { partners[c] = (gap, a) }
            }
        }
        return clusters.indices.filter { !gone[$0] }.map { clusters[$0] }
    }

    private static func gap(_ a: PixelRect, _ b: PixelRect) -> Double {
        hypot(Double(max(0, max(a.x, b.x) - min(a.maxX, b.maxX))), Double(max(0, max(a.y, b.y) - min(a.maxY, b.maxY))))
    }

    /// 长得整的：横竖都有个样子。零碎的一笔才往别人身上靠。
    private func isWhole(_ scale: Double) -> Bool { Double(min(box.width, box.height)) / scale >= (count == 1 ? 7.5 : 9) }

    /// 这两个隔多近算一个。一样大的几笔（列表图标的几条线）隔得开些也算。
    private static func reach(_ a: ShapeCluster, _ b: ShapeCluster, _ scale: Double) -> Double {
        let p = Double(max(a.box.width, a.box.height)) / scale, q = Double(max(b.box.width, b.box.height)) / scale
        if a.isWhole(scale), b.isWhole(scale) { return 2 }
        if a.isWhole(scale) || b.isWhole(scale) || max(p, q) > min(p, q) * 1.7 { return 3.2 }
        return min(6, max(2.5, min(p, q) * 1.1 + 0.8))
    }

    /// 靠摆法认出来的：三个小点排成一条是“更多”，四个一样大的占着四角是“全屏”“宫格”。只看远近，它们隔得太开，合不起来。
    private static func patterns(_ things: [ShapeThing], _ scale: Double) -> (sets: [PixelRect], others: [PixelRect]) {
        let parts = things.map(\.box)
        guard parts.count >= 3 else { return ([], parts) }
        let slack = max(2, Int(scale.rounded()))
        func alike(_ a: PixelRect, _ b: PixelRect) -> Bool { abs(a.width - b.width) <= slack && abs(a.height - b.height) <= slack }
        func size(_ box: PixelRect) -> Double { Double(max(box.width, box.height)) / scale }
        var sets: [PixelRect] = [], used = Set<PixelRect>()
        let small = parts.filter { size($0) <= 4.5 }
        for down in [false, true] where small.count >= 3 {
            /// 每个小点往右（往下）紧接着的是谁。
            let next = small.map { from in
                small.indices.filter { index in
                    let to = small[index], along = down ? to.y - from.y : to.x - from.x, off = down ? to.x - from.x : to.y - from.y
                    return along > 0 && Double(along) / scale <= 8.5 && abs(off) <= slack && alike(to, from)
                }.min { down ? small[$0].y < small[$1].y : small[$0].x < small[$1].x }
            }
            let followers = Set(next.compactMap { $0 })
            for (index, first) in small.enumerated() where !used.contains(first) && !followers.contains(index) {
                guard let one = next[index], let two = next[one], next[two] == nil else { continue }
                let second = small[one], third = small[two]
                guard used.isDisjoint(with: [second, third]) else { continue }
                let steps = down ? (second.y - first.y, third.y - second.y) : (second.x - first.x, third.x - second.x)
                guard abs(steps.0 - steps.1) <= slack else { continue }
                used.formUnion([first, second, third])
                sets.append(first.union(second).union(third))
            }
        }
        // 四角：左上那个往右、往下、往斜对角各有一个一样大的。折角是空心的，隔得开些也是一个；实心的几块要挨得近。
        let corners = things.filter { !used.contains($0.box) && (3...14).contains(size($0.box)) }
        for first in corners where !used.contains(first.box) {
            let own = first.box, most = Double(own.width) * (first.area * 10 < own.area * 6 ? 1.3 : 0.6)
            func partner(_ right: Bool, _ below: Bool) -> PixelRect? {
                corners.first { thing in
                    let other = thing.box, across = other.x - own.maxX, down = other.y - own.maxY
                    return other != own && !used.contains(other) && alike(other, own) && (right ? across > 0 && Double(across) <= most : abs(other.x - own.x) <= slack)
                        && (below ? down > 0 && Double(down) <= most : abs(other.y - own.y) <= slack)
                }?.box
            }
            guard let right = partner(true, false), let below = partner(false, true), let across = partner(true, true), abs(across.x - right.x) <= slack, abs(across.y - below.y) <= slack else { continue }
            let all = own.union(right).union(below).union(across)
            guard size(all) <= 30 else { continue }
            used.formUnion([own, right, below, across])
            sets.append(all)
        }
        return (sets, parts.filter { !used.contains($0) })
    }
}
