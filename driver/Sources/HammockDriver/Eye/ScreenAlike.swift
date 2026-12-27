// 照样子找：一样东西认准过一次，就记住它长什么样，以后在画面里把长得一样的都找出来。只看像素，不认识是什么应用、什么控件。
//
// 1. 整块屏先分成面、面上的东西（ScreenShapes.swift），每一样都可能是它。
// 2. 样子缩成十来格见方的小图，所以大小不一样也比得了；每一格记着有多少是它自己、多少是透出来的底，底色换了照样比得了。
// 3. 一格一格比颜色。同样的形状换了颜色（亮着的灯和灭了的灯，勾上的和没勾的）就不算一样。
import CoreGraphics
import Foundation
import simd

/// 一样东西长什么样。
struct Likeness: Sendable, Equatable {
    /// 缩成几格见方。小的那个只有十来个像素宽时，格子分得太细，比的全是毛边。
    static let sides = [12, 8, 6]
    static func grid(_ pixels: Double) -> Int { pixels >= 30 ? 0 : pixels >= 18 ? 1 : 2 }

    struct Look: Sendable, Equatable {
        /// 每一格的颜色（蓝、绿、红，0 到 255），最后一个数是这一格有多少是它自己，剩下的是底色。
        var cells: [SIMD4<Float>]
        /// 颜色和底色一样、可是被它整个围在里头的：空心的圈里头。可能是透出来的底，也可能本来就这个颜色。
        var inside: [Bool]
    }

    /// 从哪儿认起：它整个，或者它身上最长的那一块。
    struct Anchor: Sendable, Equatable {
        enum Kind: Sendable { case thing, face }
        var kind: Kind
        /// 占整样东西的哪一块，0 到 1。
        var place: CGRect
        /// 宽 / 高，和它准到几成：只有十来个像素宽时，差一个像素就差一成。
        var aspect: Double
        var slack: Double
        var isWhole: Bool
    }

    /// 有一圈细边的，去掉边以后的里面，和上、下、左、右四条边的颜色。东西大了小了，边往往还是那么粗，得分开比。
    struct Lining: Sendable, Equatable { var looks: [Look], rims: [SIMD4<Float>] }

    var looks: [Look]
    var lining: Lining?
    /// 学的时候它四周的底色，和它自己的平均颜色。
    var ground: SIMD4<Float>
    var middle: SIMD4<Float>
    /// 宽和高，点；学的时候长边有多少像素。
    var size: CGSize
    var pixels: Double
    var anchors: [Anchor]
    /// 是断开的几笔合起来的。
    var isLoose: Bool
}

/// 一片画面里所有可能的地方：放在面上的一个个东西，和一片片面自己。位置是整张画面上的像素，从上到下排。
/// 同一帧里找几样东西，只用分一次。
struct ShapeCatalog: Sendable {
    let things: [PixelRect]
    let faces: [PixelRect]
    /// 外面只包着薄薄一圈边的面：那是一样东西的里面，不单独算一样东西。
    let isLining: [Bool]
    /// 有一圈细边的东西，边里头是哪一块。
    let linings: [PixelRect: PixelRect]

    init(_ view: PixelView, _ area: PixelRect, scale: Double) {
        let field = ShapeField(view, area)
        func onScreen(_ box: PixelRect) -> PixelRect { PixelRect(x: box.x + area.x, y: box.y + area.y, width: box.width, height: box.height) }
        let things = field.surfaces.flatMap { field.things(on: $0) }.map { onScreen($0.box) }.sorted { $0.y < $1.y }
        let faces = field.surfaces.map { onScreen($0.box) }.sorted { $0.y < $1.y }
        let border = Int((ShapeScene.border * scale).rounded())
        var isLining = [Bool](repeating: false, count: faces.count), linings: [PixelRect: PixelRect] = [:]
        for (index, face) in faces.enumerated() {
            for boxes in [things, faces] {
                for other in Self.band(boxes, face.y - border, face.y + 1) {
                    let box = boxes[other]
                    guard box != face, box.contains(face), face.x - box.x <= border, box.maxX - face.maxX <= border, box.maxY - face.maxY <= border else { continue }
                    isLining[index] = true
                    if face.x > box.x, face.y > box.y, face.maxX < box.maxX, face.maxY < box.maxY, face.area * 5 > box.area * 2, face.area > linings[box]?.area ?? 0 { linings[box] = face }
                }
            }
        }
        (self.things, self.faces, self.isLining, self.linings) = (things, faces, isLining, linings)
    }

    /// 顶边落在这两行之间的。
    private static func band(_ boxes: [PixelRect], _ top: Int, _ bottom: Int) -> Range<Int> {
        func first(_ y: Int) -> Int {
            var low = 0, high = boxes.count
            while low < high { let middle = (low + high) / 2; if boxes[middle].y < y { low = middle + 1 } else { high = middle } }
            return low
        }
        return first(top)..<max(first(top), first(bottom))
    }

    /// 整个落在这个框里的几笔，合起来占哪儿。
    func gathered(_ rect: CGRect) -> CGRect? {
        let area = PixelRect(covering: rect)
        return Self.band(things, area.y, area.maxY).lazy.map { things[$0] }.filter { area.contains($0) }.reduce(nil) { $0?.union($1) ?? $1 }?.rect
    }
}

/// 一帧接一帧地找同一样东西。只重看变了的那几处：整块大屏也就两三毫秒，一秒六十帧跟得上。
struct AlikeTrail: Sendable {
    let like: Likeness
    /// 像到这个程度的都给出来。
    let enough: Double
    private var area = PixelRect(x: 0, y: 0, width: 0, height: 0)
    private var found: [ScreenAlike.Match] = []

    init(_ like: Likeness, enough: Double) { (self.like, self.enough) = (like, enough) }

    /// `before` 是上一次看的那一帧。`region`：正中间落在这里面的才算，画面上的像素。
    mutating func look(_ view: PixelView, before: PixelView, region: CGRect, scale: Double) -> [ScreenAlike.Match] {
        let area = ScreenAlike.Search(region: region).area(in: view.bounds, scale: scale), isSame = area == self.area && before.width == view.width && before.height == view.height
        self.area = area
        if !isSame || !relook(view, before, scale) { found = ScreenAlike.find(like, in: view, ShapeCatalog(view, area, scale: scale), scale: scale, enough: enough) }
        return found.filter { region.contains(CGPoint(x: $0.bounds.midX, y: $0.bounds.midY)) }
    }

    /// 只重看变了的。变得太多、分开看反而慢的，返回 false。
    private mutating func relook(_ view: PixelView, _ before: PixelView, _ scale: Double) -> Bool {
        let changed = Ink.changes(view, before, area)
        if changed.isEmpty { return true }
        // 压着变了的地方的那一样要看得见整个，再多看一圈，才知道边在哪儿。
        let reach = Int(((max(like.size.width, like.size.height) * ScreenAlike.ratio + ScreenAlike.Search.margin) * scale).rounded(.up))
        let parts = changed.map { $0.grown(reach, reach).intersection(area) }
        guard parts.reduce(0, { $0 + $1.area }) * 2 < area.area else { return false }
        // 挨着的也重认：断开的几笔合不合成一样，看的是离得多近。
        let near = Int(12 * scale), touched = changed.map { $0.grown(near, near).rect }
        func isTouched(_ match: ScreenAlike.Match) -> Bool { touched.contains { $0.intersects(match.bounds) } }
        let again = parts.flatMap { ScreenAlike.find(like, in: view, ShapeCatalog(view, $0, scale: scale), scale: scale, enough: enough) }.filter(isTouched)
        found = ScreenAlike.distinct(found.filter { !isTouched($0) } + again)
        return true
    }
}

enum ScreenAlike {
    struct Match: Sendable, Equatable {
        /// 画面上的像素。
        var bounds: CGRect
        /// 0 到 1，1 是一模一样。
        var score: Double
    }

    /// 差多少，0 是一点不差。
    struct Gaps: Sendable, Equatable {
        /// 差掉的颜色，占两边和底色差出来的颜色的几成。
        var whole = 0.0
        /// 差得最多的那一角。
        var local = 0.0
        /// 那一角差的，跟它自己里头的花样比有多大：整体反差大的东西，花样换了也显不出来。
        var pattern = 0.0
        var score: Double { max(0, 1 - max(whole, local * 0.5, pattern * 0.4)) }
    }

    /// 到这个分才算一样。随机界面上量的：一样的 99% 在它上面，不一样的一万六千对里只有一个单选圆点碰巧过线。
    static let enough = 0.78
    /// 比样子大、比样子小这么多倍以内的都认。
    static let ratio = 3.7
    /// 再小就看不出是什么了，点。
    static let leastSide = 5.0

    // ───── 找 ─────

    /// 在哪儿找、要几个。位置都是画面上的像素。
    struct Search: Sendable, Equatable {
        /// 正中间落在这里面的才算。不给就是整张。
        var region: CGRect?
        /// 离这一点 `radius` 以内的，从近到远排。
        var near: CGPoint?
        var radius: Double?
        var limit = 40
        /// 四周多看一圈：压着边的要看得见整个，才知道边在哪儿。
        static let margin = 60.0

        func area(in bounds: PixelRect, scale: Double) -> PixelRect {
            let reach = near.flatMap { near in radius.map { CGRect(origin: near, size: .zero).insetBy(dx: -$0, dy: -$0) } }, wanted = [region, reach].compactMap { $0 }
            guard let first = wanted.first else { return bounds }
            return PixelRect(covering: wanted.dropFirst().reduce(first) { $0.intersection($1) }.insetBy(dx: -Self.margin * scale, dy: -Self.margin * scale)).intersection(bounds)
        }
    }

    /// 找，连离那一点多远一起给（像素；点在里面是 0）。
    static func find(_ like: Likeness, _ search: Search, in view: PixelView, _ catalog: ShapeCatalog, scale: Double, isLate: () -> Bool = { false }) -> [(match: Match, distance: Double?)] {
        func away(_ box: CGRect) -> Double? { search.near.map { hypot(max(box.minX - $0.x, 0, $0.x - box.maxX), max(box.minY - $0.y, 0, $0.y - box.maxY)) } }
        var found = find(like, in: view, catalog, scale: scale, isLate: isLate).map { ($0, away($0.bounds)) }
        if let region = search.region { found.removeAll { !region.contains(CGPoint(x: $0.0.bounds.midX, y: $0.0.bounds.midY)) } }
        if let radius = search.radius { found.removeAll { $0.1 ?? 0 > radius } }
        if search.near != nil { found.sort { ($0.1 ?? 0, $1.0.score) < ($1.1 ?? 0, $0.0.score) } }
        return Array(found.prefix(search.limit))
    }

    /// 长得一样的，最像的排前面。
    static func find(_ like: Likeness, in view: PixelView, _ catalog: ShapeCatalog, scale: Double, enough: Double = ScreenAlike.enough, isLate: () -> Bool = { false }) -> [Match] {
        distinct(candidates(like, in: view, catalog, scale: scale, isLate: isLate).filter { $0.score >= enough })
    }

    /// 同一样东西会从几个地方认出来，留最像的。
    static func distinct(_ matches: [Match]) -> [Match] {
        var kept: [Match] = []
        for match in matches.sorted(by: { ($0.score, $0.bounds.width) > ($1.score, $1.bounds.width) }) {
            let isTaken = kept.contains { other in
                let both = other.bounds.intersection(match.bounds)
                return !both.isNull && both.width * both.height > 0.35 * min(other.bounds.width * other.bounds.height, match.bounds.width * match.bounds.height)
            }
            if !isTaken { kept.append(match) }
        }
        return kept
    }

    /// 看着有几分像的地方，各有多像。`isLate` 说到点了，就不再往下看。
    static func candidates(_ like: Likeness, in view: PixelView, _ catalog: ShapeCatalog, scale: Double, isLate: () -> Bool = { false }) -> [Match] {
        let long = max(like.size.width, like.size.height) * scale, least = max(long / ratio, min(leastSide * scale, long * 0.7))
        var seen = Set<PixelRect>(), found: [Match] = []
        for anchor in like.anchors {
            let place = anchor.place, length = max(place.width * like.size.width, place.height * like.size.height)
            func isShaped(_ size: CGSize, _ aspect: Double) -> Bool { abs(log(size.width / size.height / aspect)) <= 0.08 + anchor.slack + 1.2 / min(size.width, size.height) }
            for (index, box) in (anchor.kind == .thing ? catalog.things : catalog.faces).enumerated() where !(anchor.isWhole && anchor.kind == .face && catalog.isLining[index]) {
                let own = box.rect
                if index % 128 == 127, isLate() { return found }
                guard isShaped(own.size, anchor.aspect) else { continue }
                var rect = own
                if !anchor.isWhole {
                    let zoom = max(own.width, own.height) / length, whole = CGSize(width: like.size.width * zoom, height: like.size.height * zoom)
                    guard max(whole.width, whole.height) >= least * 0.8, max(whole.width, whole.height) <= long * ratio else { continue }
                    rect = CGRect(x: own.midX - place.midX * whole.width, y: own.midY - place.midY * whole.height, width: whole.width, height: whole.height)
                    if like.isLoose {
                        // 从一笔推出来的整个不会很准，收到旁边那几笔的边上。
                        let slack = 1.5 + max(whole.width, whole.height) * 0.12
                        guard let all = catalog.gathered(rect.insetBy(dx: -slack, dy: -slack)), isShaped(all.size, like.size.width / like.size.height) else { continue }
                        rect = all
                    }
                }
                let size = max(rect.width, rect.height), inner = anchor.isWhole ? catalog.linings[box]?.rect : nil
                guard size >= least, size <= long * ratio, seen.insert(PixelRect(covering: rect)).inserted, isPlausible(like, rect, inner, in: view) else { continue }
                var score = compare(like, rect, inner, in: view).score
                // 缩到不到一半、又只剩二十来个像素的，看着像的多半是一个字母：得更像才算。
                if size < long * 0.5, size < 24 { score -= 0.1 }
                found.append(Match(bounds: rect, score: score))
            }
        }
        return found
    }

    // ───── 比 ─────

    /// 粗粗看一眼。差得远的不用细比，一屏上千个地方里绝大多数到这儿就走了。
    private static func isPlausible(_ like: Likeness, _ rect: CGRect, _ inner: CGRect?, in view: PixelView) -> Bool {
        if isPlausible(like, like.looks, rect, rect, in: view) { return true }
        // 大小不一样、有一圈细边的：小的那个，边占得多，要里面和里面比。
        guard let inner, let lining = like.lining, isResized(like, rect) else { return false }
        return isPlausible(like, lining.looks, inner, rect, in: view)
    }

    /// 每一格只取四个点。
    private static func isPlausible(_ like: Likeness, _ looks: [Likeness.Look], _ rect: CGRect, _ whole: CGRect, in view: PixelView) -> Bool {
        let grid = Likeness.sides.count - 1, side = Likeness.sides[grid], look = looks[grid], step = CGSize(width: rect.width / Double(side * 2), height: rect.height / Double(side * 2))
        func at(_ x: Double, _ y: Double) -> SIMD4<Float> { color(view, min(max(Int(x), 0), view.width - 1), min(max(Int(y), 0), view.height - 1)) }
        let ground = ground([at(whole.midX, whole.minY - 1.5), at(whole.midX, whole.maxY + 1.5), at(whole.minX - 1.5, whole.midY), at(whole.maxX + 1.5, whole.midY)], every: 1), shift = ground - like.ground
        var clear: Float = 0, solid: Float = 0, all: Float = 0
        for y in 0..<side { for x in 0..<side {
            var their = SIMD4<Float>.zero
            for j in 0..<2 { for i in 0..<2 { their += at(rect.minX + (Double(x * 2 + i) + 0.5) * step.width, rect.minY + (Double(y * 2 + j) + 0.5) * step.height) } }
            their /= 4
            let mine = look.cells[y * side + x]
            clear += most(mine + shift * (1 - mine[3]) - their)
            solid += most(mine - their)
            all += max(most(mine - like.ground), most(their - ground), most(mine - like.middle), 6)
        } }
        return min(clear, solid) <= all * 0.7
    }

    /// 仔细比。`inner`：有一圈细边的，边里头是哪一块。
    private static func compare(_ like: Likeness, _ rect: CGRect, _ inner: CGRect?, in view: PixelView) -> Gaps {
        let pixels = max(rect.width, rect.height)
        var box = pixels < 100 ? tight(rect, in: view) : rect, best = gaps(like, box, in: view)
        if let inner, let lined = lined(like, rect, inner, in: view), lined.score > best.score { best = lined }
        guard pixels < 50, best.score > 0.5, best.score < 0.95 else { return best }
        // 东西小的时候，边上差半个像素就差出一截来：四条边各挪半个像素试试。
        for side in 0..<4 {
            for step in [-0.5, 0.5] {
                var moved = box
                switch side {
                case 0: moved.origin.x += step; moved.size.width -= step
                case 1: moved.size.width += step
                case 2: moved.origin.y += step; moved.size.height -= step
                default: moved.size.height += step
                }
                let other = gaps(like, moved, in: view)
                if other.score > best.score { (box, best) = (moved, other); break }
            }
        }
        return best
    }

    /// 一格一格比。
    private static func gaps(_ like: Likeness, _ rect: CGRect, in view: PixelView) -> Gaps {
        let grid = Likeness.grid(min(like.pixels, max(rect.width, rect.height))), side = Likeness.sides[grid], look = like.looks[grid], count = side * side
        let theirs = shrink(rect, side, in: view), ground = ground(ring(rect, side, in: view)), shift = ground - like.ground
        /// 该是这些颜色，差多少。
        func measure(_ expected: [SIMD4<Float>]) -> Gaps {
            let gap = zip(expected, theirs).map { most($0 - $1) }, all = zip(look.cells, theirs).map { max(most($0 - like.ground), most($1 - ground), 6) }, full = all.reduce(0, +)
            return Gaps(whole: Double(gap.reduce(0, +) / full), local: worst(gap, all, side, least: full / Float(count)), pattern: pattern(expected, theirs, side).local)
        }
        func onGround(isClear: Bool) -> [SIMD4<Float>] { look.cells.indices.map { look.inside[$0] && !isClear ? look.cells[$0] : look.cells[$0] + shift * (1 - look.cells[$0][3]) } }

        var best = measure(onGround(isClear: true))
        func consider(_ other: Gaps) { if other.whole < best.whole { best = other } }
        // 圈里头是透出来的底，还是它自己的颜色：两种都试，取像的那种。
        if best.whole > 0.05, look.inside.contains(true), most(shift) > 2 { consider(measure(onGround(isClear: false))) }
        // 自己的边碰巧和学的时候的底色一样，上面就当成了底。
        if best.whole > 0.05 { let own = pattern(look.cells, theirs, side); consider(Gaps(whole: own.whole, local: own.local, pattern: own.local)) }
        return best
    }

    /// 不管底色，只比里头的花样：差掉的占它自己起伏的几成。
    private static func pattern(_ mine: [SIMD4<Float>], _ theirs: [SIMD4<Float>], _ side: Int) -> (whole: Double, local: Double) {
        let count = Float(side * side), middle = mine.reduce(.zero, +) / count, their = theirs.reduce(.zero, +) / count
        let gap = zip(mine, theirs).map { most($0 - $1) }, all = zip(mine, theirs).map { max(most($0 - middle), most($1 - their), 6) }, full = all.reduce(0, +)
        return (Double(gap.reduce(0, +) / full), worst(gap, all, side, least: max(full / count, 12)))
    }

    /// 差得最多的那一角：三分之一见方，占它该有的颜色的几成。`least`：一格至少按这么多算，免得空白处的一点毛刺也成了大事。
    private static func worst(_ gap: [Float], _ all: [Float], _ side: Int, least: Float) -> Double {
        let span = (side + 2) / 3
        var worst: Float = 0
        for y in 0...side - span { for x in 0...side - span {
            var own: Float = 0, full: Float = 0
            for j in y..<y + span { for i in x..<x + span { own += gap[j * side + i]; full += all[j * side + i] } }
            worst = max(worst, own / max(full, least * Float(span * span)))
        } }
        return Double(worst)
    }

    private static func isResized(_ like: Likeness, _ rect: CGRect) -> Bool { !(0.89...1.12).contains(max(rect.width, rect.height) / like.pixels) }

    /// 大小不一样、都有一圈细边的：里面和里面比，边和边比。
    private static func lined(_ like: Likeness, _ rect: CGRect, _ inner: CGRect, in view: PixelView) -> Gaps? {
        guard let lining = like.lining, isResized(like, rect) else { return nil }
        let grid = Likeness.grid(min(like.pixels, max(inner.width, inner.height))), side = Likeness.sides[grid], look = lining.looks[grid]
        let theirs = shrink(inner, side, in: view), ground = ground(ring(rect, side, in: view)), shift = ground - like.ground
        let shifted = look.cells.map { $0 + shift * (1 - $0[3]) }
        var solid: Float = 0, clear: Float = 0, all: Float = 0
        for (index, their) in theirs.enumerated() {
            solid += most(look.cells[index] - their)
            clear += most(shifted[index] - their)
            all += max(most(look.cells[index] - like.ground), most(their - ground), 6)
        }
        var rim: Float = 0, full: Float = 0
        for (mine, their) in zip(lining.rims, rims(rect, inner, in: view)) { rim += most(mine - their); full += max(most(mine - like.ground), most(their - ground), 6) }
        // 四条边一共算里面的三分之一：面积不大，可有的东西全靠它认。
        let weight = Float(side * side) / 12
        return Gaps(whole: Double((min(solid, clear) + rim * weight) / (all + full * weight)), local: Double(rim / full), pattern: pattern(solid < clear ? look.cells : shifted, theirs, side).local)
    }

    // ───── 记住 ─────

    /// 这一块长什么样。框画得不太准的，收到最像的那样东西上。里面没有成形的东西就是 nil。
    static func learn(_ rect: CGRect, in view: PixelView, scale: Double) -> Likeness? {
        let margin = max(16 * scale, max(rect.width, rect.height) * 0.6), window = PixelRect(covering: rect.insetBy(dx: -margin, dy: -margin)).intersection(view.bounds)
        guard rect.width >= 3, rect.height >= 3, window.width > 8, window.height > 8 else { return nil }
        let catalog = ShapeCatalog(view, window, scale: scale), (box, isLoose) = snap(rect, catalog, view)
        var anchors: [Likeness.Anchor] = []
        func anchor(_ kind: Likeness.Anchor.Kind, _ own: CGRect, isWhole: Bool) {
            anchors.append(.init(kind: kind, place: CGRect(x: (own.minX - box.minX) / box.width, y: (own.minY - box.minY) / box.height, width: own.width / box.width, height: own.height / box.height),
                                 aspect: own.width / own.height, slack: 1 / min(own.width, own.height), isWhole: isWhole))
        }
        for (kind, boxes) in [(Likeness.Anchor.Kind.thing, catalog.things), (.face, catalog.faces)] {
            let inside = boxes.map(\.rect).filter { box.insetBy(dx: -1.5, dy: -1.5).contains($0) }, whole = inside.filter { overlap($0, box) > 0.9 }.max { overlap($0, box) < overlap($1, box) }
            if let whole { anchor(kind, whole, isWhole: true) }
            // 旁边挨着的东西不一样，同一样东西有时分得出整个，有时只分得出里面那一块：两种都记着。
            if kind == .face || whole == nil, let part = inside.filter({ overlap($0, box) <= 0.9 }).max(by: { max($0.width, $0.height) < max($1.width, $1.height) }),
               max(part.width, part.height) >= max(box.width, box.height) * 0.12 { anchor(kind, part, isWhole: false) }
        }
        guard !anchors.isEmpty else { return nil }
        let ground = ground(ring(box, 12, in: view))
        func looks(_ box: CGRect) -> [Likeness.Look] {
            Likeness.sides.map { side in
                let cells = shrink(box, side, in: view, on: ground)
                return Likeness.Look(cells: cells, inside: inside(cells, side))
            }
        }
        let own = looks(tight(box, in: view)), lining = catalog.linings.first { overlap($0.key.rect, box) > 0.98 }
        return Likeness(looks: own, lining: lining.map { .init(looks: looks($0.value.rect), rims: rims($0.key.rect, $0.value.rect, in: view)) }, ground: ground, middle: own[0].cells.reduce(.zero, +) / Float(own[0].cells.count),
                        size: CGSize(width: box.width / scale, height: box.height / scale), pixels: max(box.width, box.height), anchors: anchors, isLoose: isLoose)
    }

    /// 收到框里那样东西的边上。第二个数：是不是断开的几笔合起来的。
    private static func snap(_ rect: CGRect, _ catalog: ShapeCatalog, _ view: PixelView) -> (CGRect, Bool) {
        let spots = catalog.things.map(\.rect) + catalog.faces.indices.filter { !catalog.isLining[$0] }.map { catalog.faces[$0].rect }
        let best = spots.max { overlap($0, rect) < overlap($1, rect) }
        if let best, overlap(best, rect) >= 0.65 { return (best, false) }
        /// 框里、它外面，是不是空空的只有底色。
        func isAlone(_ box: CGRect) -> Bool {
            let ground = ground(ring(box, 12, in: view)), own = box.insetBy(dx: -1.5, dy: -1.5), area = PixelRect(covering: rect.insetBy(dx: 0.5, dy: 0.5)).intersection(view.bounds)
            var all = 0, empty = 0
            for y in area.y..<area.maxY { for x in area.x..<area.maxX where !own.contains(CGPoint(x: Double(x) + 0.5, y: Double(y) + 0.5)) {
                all += 1
                if isGround(color(view, x, y), ground) { empty += 1 }
            } }
            return empty * 100 >= all * 88
        }
        if let best, overlap(best, rect) >= (rect.insetBy(dx: -2, dy: -2).contains(best) ? 0.2 : 0.6), isAlone(best) { return (best, false) }
        let parts = catalog.things.map(\.rect).filter { let both = $0.intersection(rect); return !both.isNull && both.width * both.height >= $0.width * $0.height * 0.6 }
        if parts.count > 1 {
            let all = parts.dropFirst().reduce(parts[0]) { $0.union($1) }
            if overlap(all, rect) >= 0.2, isAlone(all) { return (all, true) }
        }
        return (rect, false)
    }

    private static func overlap(_ a: CGRect, _ b: CGRect) -> Double {
        let both = a.intersection(b)
        guard !both.isNull else { return 0 }
        let shared = both.width * both.height
        return shared / (a.width * a.height + b.width * b.height - shared)
    }

    /// 从四边往里走，走不到的那些底色。
    private static func inside(_ cells: [SIMD4<Float>], _ side: Int) -> [Bool] {
        var inside = cells.map { $0[3] < 0.5 }, todo: [Int] = []
        func visit(_ x: Int, _ y: Int) {
            guard x >= 0, y >= 0, x < side, y < side, inside[y * side + x], cells[y * side + x][3] < 0.12 else { return }
            inside[y * side + x] = false
            todo.append(y * side + x)
        }
        for i in 0..<side { visit(i, 0); visit(i, side - 1); visit(0, i); visit(side - 1, i) }
        while let index = todo.popLast() { let (x, y) = (index % side, index / side); visit(x + 1, y); visit(x - 1, y); visit(x, y + 1); visit(x, y - 1) }
        return inside
    }

    // ───── 边 ─────

    /// 边到底在哪儿，准到不足一个像素：最外面那一排像素常常只盖住一部分，颜色淡多少就是空出多少。压缩留下的淡淡一圈毛边不算。
    private static func tight(_ box: CGRect, in view: PixelView) -> CGRect {
        let area = PixelRect(covering: box.insetBy(dx: 0.25, dy: 0.25)).intersection(view.bounds), depth = min(5, min(area.width, area.height) / 2)
        guard depth >= 2, area.x > 0, area.y > 0, area.maxX < view.width, area.maxY < view.height else { return box }
        /// 从外往里几排，和框外面那一排各差多少；空了几排才是它的边。
        func empty(_ count: Int, _ at: (Int, Int) -> UnsafePointer<UInt8>) -> Double {
            withUnsafeTemporaryAllocation(of: Int.self, capacity: depth) { rows in
                rows.initialize(repeating: 0)
                for index in stride(from: 0, to: count, by: count > 120 ? 2 : 1) { let outside = at(index, -1); for row in 0..<depth { rows[row] = max(rows[row], Ink.apart(at(index, row), outside)) } }
                let peak = rows.max() ?? 0, first = (0..<depth - 1).first { rows[$0] * 5 >= peak } ?? 0
                return Double(first) + (rows[first] >= rows[first + 1] ? 0 : 1 - Double(rows[first]) / Double(rows[first + 1]))
            }
        }
        func pixel(_ x: Int, _ y: Int) -> UnsafePointer<UInt8> { UnsafePointer(view.row(y) + x * 4) }
        let left = empty(area.height) { pixel(area.x + $1, area.y + $0) }, right = empty(area.height) { pixel(area.maxX - 1 - $1, area.y + $0) }
        let top = empty(area.width) { pixel(area.x + $0, area.y + $1) }, bottom = empty(area.width) { pixel(area.x + $0, area.maxY - 1 - $1) }
        return CGRect(x: Double(area.x) + left, y: Double(area.y) + top, width: max(2, Double(area.width) - left - right), height: max(2, Double(area.height) - top - bottom))
    }

    /// 上、下、左、右四条细边的颜色，各取正中间那一半，绕开圆角。
    private static func rims(_ box: CGRect, _ inner: CGRect, in view: PixelView) -> [SIMD4<Float>] {
        func average(_ x: Range<Int>, _ y: Range<Int>) -> SIMD4<Float> {
            var sum = SIMD4<Float>.zero, count: Float = 0
            for row in y { for column in stride(from: x.lowerBound, to: x.upperBound, by: x.count > 24 ? 3 : 1) { sum += color(view, column, row); count += 1 } }
            return sum / max(1, count)
        }
        let across = Int(box.minX + box.width / 4)..<Int(box.maxX - box.width / 4), down = Int(box.minY + box.height / 4)..<Int(box.maxY - box.height / 4)
        return [average(across, Int(box.minY)..<Int(inner.minY)), average(across, Int(inner.maxY)..<Int(box.maxY)), average(Int(box.minX)..<Int(inner.minX), down), average(Int(inner.maxX)..<Int(box.maxX), down)]
    }

    /// 紧挨着的外面那一圈：上、下、左、右，每边 `side` 个点。
    private static func ring(_ box: CGRect, _ side: Int, in view: PixelView) -> [SIMD4<Float>] {
        func at(_ x: Double, _ y: Double) -> SIMD4<Float> { color(view, min(max(Int(x.rounded(.down)), 0), view.width - 1), min(max(Int(y.rounded(.down)), 0), view.height - 1)) }
        var ring: [SIMD4<Float>] = []
        ring.reserveCapacity(side * 4)
        for index in 0..<side {
            let part = (Double(index) + 0.5) / Double(side)
            ring.append(at(box.minX + box.width * part, box.minY - 1.5)); ring.append(at(box.minX + box.width * part, box.maxY + 1.5))
            ring.append(at(box.minX - 1.5, box.minY + box.height * part)); ring.append(at(box.maxX + 1.5, box.minY + box.height * part))
        }
        return ring
    }

    /// 一圈里最多的那种颜色，就是四周的底色。
    private static func ground(_ ring: [SIMD4<Float>], every step: Int = 3) -> SIMD4<Float> {
        var best = 0, sum = SIMD4<Float>.zero
        for index in stride(from: 0, to: ring.count, by: step) {
            var same = 0, total = SIMD4<Float>.zero
            for other in ring where isGround(ring[index], other) { same += 1; total += other }
            if same > best { (best, sum) = (same, total) }
        }
        return best > 0 ? sum / Float(best) : .zero
    }

    // ───── 颜色 ─────

    @inline(__always) private static func color(_ view: PixelView, _ x: Int, _ y: Int) -> SIMD4<Float> {
        let pixel = view.row(y) + x * 4
        return SIMD4(Float(pixel[0]), Float(pixel[1]), Float(pixel[2]), 0)
    }

    /// 三样颜色里差得最多的那一样。
    @inline(__always) private static func most(_ color: SIMD4<Float>) -> Float { let size = simd_abs(color); return max(size[0], size[1], size[2]) }
    @inline(__always) private static func isGround(_ color: SIMD4<Float>, _ ground: SIMD4<Float>) -> Bool { most(color - ground) <= Float(Ink.edge) / 2 }

    /// 每个像素落在哪几格、各占多少。
    private static func shares(_ from: Double, _ length: Double, _ side: Int, _ limit: Int) -> [(pixel: Int, cell: Int, share: Float)] {
        let first = max(0, Int(from.rounded(.down))), last = min(limit, Int((from + length).rounded(.up))), step = max(1, Int(length) / (side * 6)), cell = length / Double(side)
        var shares: [(pixel: Int, cell: Int, share: Float)] = []
        shares.reserveCapacity(max(0, last - first) / step + side + 2)
        for pixel in stride(from: first, to: last, by: step) {
            let low = max(Double(pixel), from), high = min(Double(pixel + step), from + length)
            guard low < high else { continue }
            var at = min(side - 1, Int((low - from) / cell)), start = low
            while start < high - 1e-9, at < side { let stop = at == side - 1 ? high : min(high, from + Double(at + 1) * cell); shares.append((pixel, at, Float((stop - start) / cell))); start = stop; at += 1 }
        }
        return shares
    }

    /// 缩成 `side` 格见方，每一格是它盖住的那些像素的平均。给了底色的，最后一个数是有多少不是底色。
    private static func shrink(_ box: CGRect, _ side: Int, in view: PixelView, on ground: SIMD4<Float>? = nil) -> [SIMD4<Float>] {
        let columns = shares(box.minX, box.width, side, view.width), rows = shares(box.minY, box.height, side, view.height)
        var cells = [SIMD4<Float>](repeating: .zero, count: side * side)
        withUnsafeTemporaryAllocation(of: SIMD4<Float>.self, capacity: side) { line in
            var done = -1
            for row in rows {
                if row.pixel != done {
                    done = row.pixel
                    line.initialize(repeating: .zero)
                    for column in columns {
                        var color = color(view, column.pixel, row.pixel)
                        if let ground { color[3] = isGround(color, ground) ? 0 : 1 }
                        line[column.cell] += color * column.share
                    }
                }
                for index in 0..<side { cells[row.cell * side + index] += line[index] * row.share }
            }
        }
        return cells
    }
}
