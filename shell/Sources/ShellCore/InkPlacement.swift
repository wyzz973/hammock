import CoreGraphics
import Foundation

/// 小标签贴在哪。坐标和墨一样（全局点，y 向下）；`screen` 是标签所在那块屏能用的地方。
public enum InkPlacement {
    /// 先右上，再右下、左上、左下、正上、正下，挑第一个不出屏、不盖住目标、不压别的标签的；箭头先试尾巴那头。
    /// 都不行就挑压得最少的，夹在屏幕里。
    public static func label(size: CGSize, for ink: InkDrawing, in screen: CGRect, avoiding taken: [CGRect], gap: Double) -> CGRect {
        let area = ink.bounds
        // 离目标至少留一线，字不挨着字。
        let target = ink.target?.insetBy(dx: -4, dy: -4)
        // 笔走过的每一处占多大：毛笔是一个圆，荧光笔的扁头是横在笔画上的一道，往前后只多出斜切的那一点。
        let nibs = ink.strokes.flatMap { s in
            s.points.indices.map { i -> (box: CGRect, radius: Double) in
                let p = s.points[i], r = s.radii[i]
                guard s.tip == .marker else { return (CGRect(origin: p, size: .zero), r) }
                let d = s.direction(i), x = CGFloat(r) * (abs(d.y) + InkStroke.slant * abs(d.x)), y = CGFloat(r) * (abs(d.x) + InkStroke.slant * abs(d.y))
                return (CGRect(x: p.x - x, y: p.y - y, width: 2 * x, height: 2 * y), 0)
            }
        }
        func clear(_ r: CGRect) -> Bool {
            if let target, r.intersects(target) { return false }
            return !nibs.contains { n in
                Double(hypot(max(r.minX - n.box.maxX, 0, n.box.minX - r.maxX), max(r.minY - n.box.maxY, 0, n.box.minY - r.maxY))) < gap + n.radius
            }
        }
        /// 从外面往墨那边挪，贴到刚好 `gap`。
        func snug(_ r: CGRect, dx: CGFloat, dy: CGFloat, limit: Int) -> CGRect {
            var best = r
            for i in 1...max(1, limit) {
                let next = r.offsetBy(dx: dx * CGFloat(i), dy: dy * CGFloat(i))
                guard clear(next) else { break }
                best = next
            }
            return best
        }
        let g = CGFloat(gap)
        // 都落在整点上，一点一点地挪：挪完不用再取整，字不发虚，间距也不会少半点。
        let high = (area.minY - size.height * 0.45).rounded(), low = (area.maxY - size.height * 0.55).rounded()
        let right = (area.maxX + g + 1).rounded(.up), left = (area.minX - g - 1 - size.width).rounded(.down)
        let half = Int(area.width / 2)
        var spots: [CGRect] = []
        if let tail = ink.tail {
            // 斜着的箭头，光按方向退开还不够远：接着往外挪，直到离墨有 gap。
            var r = behind(tail, size: size)
            for _ in 0..<80 where !clear(r) { r = r.offsetBy(dx: tail.outward.x, dy: tail.outward.y) }
            spots.append(CGRect(origin: CGPoint(x: r.minX.rounded(), y: r.minY.rounded()), size: size))
        }
        spots += [
            snug(CGRect(origin: CGPoint(x: right, y: high), size: size), dx: -1, dy: 0, limit: half),
            snug(CGRect(origin: CGPoint(x: right, y: low), size: size), dx: -1, dy: 0, limit: half),
            snug(CGRect(origin: CGPoint(x: left, y: high), size: size), dx: 1, dy: 0, limit: half),
            snug(CGRect(origin: CGPoint(x: left, y: low), size: size), dx: 1, dy: 0, limit: half),
            CGRect(origin: CGPoint(x: (area.midX - size.width / 2).rounded(), y: (area.minY - g - size.height).rounded(.down)), size: size),
            CGRect(origin: CGPoint(x: (area.midX - size.width / 2).rounded(), y: (area.maxY + g).rounded(.up)), size: size),
        ]
        func free(_ r: CGRect) -> Bool {
            screen.contains(r) && !(target?.intersects(r) ?? false) && !taken.contains { $0.insetBy(dx: -g / 2, dy: -g / 2).intersects(r) }
        }
        if let first = spots.first(where: free) { return first }
        func overlap(_ r: CGRect) -> CGFloat {
            (taken + (ink.target.map { [$0] } ?? [])).reduce(0) { sum, other in
                let both = r.intersection(other)
                return both.isNull ? sum : sum + both.width * both.height
            }
        }
        return spots.map { clamped($0, in: screen) }.min { overlap($0) < overlap($1) } ?? CGRect(origin: area.origin, size: size)
    }

    /// 单独一张标签：贴在它指着的那个点上面，居中，离它 `gap`；靠着屏幕边就横着挪回来。`target` 是那个东西占的地方，给了就不盖住它。
    /// 上面放不下、被占了，依次试右边、左边、下面；都不行就挪到最近的空处。
    public static func standalone(size: CGSize, at point: CGPoint, target: CGRect?, in screen: CGRect, avoiding taken: [CGRect], gap: Double) -> CGRect {
        let g = CGFloat(gap), thing = target ?? CGRect(origin: point, size: .zero), keep = thing.insetBy(dx: -g / 2, dy: -g / 2)
        func spot(_ x: CGFloat, _ y: CGFloat) -> CGRect {
            CGRect(x: max(screen.minX, min(x.rounded(), screen.maxX - size.width)), y: y.rounded(), width: size.width, height: size.height)
        }
        func free(_ r: CGRect) -> Bool { screen.contains(r) && !keep.intersects(r) && !taken.contains { $0.intersects(r) } }
        let above = spot(thing.midX - size.width / 2, thing.minY - g - size.height)
        let around = [above, spot(thing.maxX + g, thing.midY - size.height / 2), spot(thing.minX - g - size.width, thing.midY - size.height / 2),
                      spot(thing.midX - size.width / 2, thing.maxY + g)]
        if let first = around.first(where: free) { return first }
        let home = clamped(above, in: screen)
        let moves = taken.flatMap { other in
            [CGRect(x: home.minX, y: other.maxY + g, width: size.width, height: size.height),
             CGRect(x: home.minX, y: other.minY - g - size.height, width: size.width, height: size.height),
             CGRect(x: other.maxX + g, y: home.minY, width: size.width, height: size.height),
             CGRect(x: other.minX - g - size.width, y: home.minY, width: size.width, height: size.height)]
        }
        return moves.filter(free).min { hypot($0.minX - home.minX, $0.minY - home.minY) < hypot($1.minX - home.minX, $1.minY - home.minY) } ?? home
    }

    /// 箭尾后面：沿着尾巴的方向，标签的边刚好碰到尾巴。横着的箭头碰的是左右边，竖着的碰的是上下边。
    private static func behind(_ tail: InkDrawing.Tail, size: CGSize) -> CGRect {
        let o = tail.outward
        let reach = min(abs(o.x) > 1e-3 ? size.width / 2 / abs(o.x) : .infinity, abs(o.y) > 1e-3 ? size.height / 2 / abs(o.y) : .infinity)
        let c = CGPoint(x: tail.point.x + o.x * reach, y: tail.point.y + o.y * reach)
        return CGRect(x: c.x - size.width / 2, y: c.y - size.height / 2, width: size.width, height: size.height)
    }

    static func clamped(_ r: CGRect, in screen: CGRect) -> CGRect {
        CGRect(x: max(screen.minX, min(r.minX, screen.maxX - r.width)), y: max(screen.minY, min(r.minY, screen.maxY - r.height)), width: r.width, height: r.height)
    }
}
