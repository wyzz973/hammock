import CoreGraphics

/// 浮条摆在哪儿，箭头从哪儿画到哪儿。只算，不碰屏幕；坐标是屏幕的，左下角起。
///
/// 先放系统设置那扇窗的下面，放不下就上面、右边、左边；两边都窄就换成窄的那种；还放不下，盖在它左边那一栏的底下。
/// 右边的列表和按钮，哪一种都不挡。
package struct TrayPlace: Equatable, Sendable {
    package enum Side: Sendable, CaseIterable {
        case below, above, right, left
        /// 盖在系统设置左边那一栏上。
        case inside
        /// 没找到那扇窗：在屏幕底下正中等着，不画箭头。
        case alone
    }

    package struct Arrow: Equatable, Sendable {
        package var from: CGPoint, to: CGPoint
        /// 见 PenArrow。
        package var bow: CGFloat
    }

    package var side: Side
    /// 图标在上、字在下的那一种。
    package var narrow: Bool
    package var bar: CGRect
    package var arrow: Arrow?

    /// 和系统设置之间留的缝。
    static let gap: CGFloat = 16
    /// 左右两边留宽一点：浮条的影子不能落到它的滚动条上。
    static let sideGap: CGFloat = 26
    /// 离屏幕边至少这么远。
    static let edge: CGFloat = 10

    /// wide、narrow：两种浮条各有多大。steps：箭头指列表下面的加号，不是列表。
    package static func of(_ settings: CGRect?, on screens: [CGRect], wide: CGSize, narrow: CGSize, steps: Bool = false) -> TrayPlace {
        let screen = settings.flatMap { window in screens.max { area($0, window) < area($1, window) } } ?? screens.first ?? .zero
        let room = screen.insetBy(dx: edge, dy: edge)
        func inside(_ x: CGFloat, _ width: CGFloat) -> CGFloat { min(max(x, room.minX), max(room.minX, room.maxX - width)) }
        guard let window = settings else {
            return TrayPlace(side: .alone, narrow: false, bar: CGRect(origin: CGPoint(x: inside(room.midX - wide.width / 2, wide.width), y: room.minY + 30), size: wide))
        }
        // 列表大概在哪儿：左边一栏过去一点，离窗口顶不远。窗口再高，列表也还是从上面排起
        let down = steps ? min(window.height * 0.51, 240) : min(window.height * 0.59, 270)
        let list = CGPoint(x: window.minX + window.width * 0.35, y: window.maxY - down)

        for size in [wide, narrow] {
            let thin = size == narrow
            let x = inside(window.midX - size.width / 2, size.width)
            let y = min(max(list.y - size.height * 0.62, room.minY), max(room.minY, room.maxY - size.height))
            let spots: [(Side, CGPoint)] = [
                (.below, CGPoint(x: x, y: window.minY - gap - size.height)), (.above, CGPoint(x: x, y: window.maxY + gap)),
                (.right, CGPoint(x: window.maxX + sideGap, y: y)), (.left, CGPoint(x: window.minX - sideGap - size.width, y: y)),
            ]
            for (side, origin) in spots where room.insetBy(dx: -0.5, dy: -0.5).contains(CGRect(origin: origin, size: size)) {
                let bar = CGRect(origin: origin, size: size)
                return TrayPlace(side: side, narrow: thin, bar: bar, arrow: arrow(side, bar, narrow: thin, list: list, window: window, steps: steps))
            }
        }
        let corner = CGPoint(x: inside(window.minX + 6, narrow.width), y: min(max(window.minY + 6, room.minY), max(room.minY, room.maxY - narrow.height)))
        let bar = CGRect(origin: corner, size: narrow)
        return TrayPlace(side: .inside, narrow: true, bar: bar, arrow: arrow(.inside, bar, narrow: true, list: list, window: window, steps: steps))
    }

    private static func area(_ a: CGRect, _ b: CGRect) -> CGFloat {
        let both = a.intersection(b)
        return both.isNull ? 0 : both.width * both.height
    }

    /// 尾巴都藏在浮条底下一点，看着像从它那儿伸出去的。
    private static func arrow(_ side: Side, _ bar: CGRect, narrow: Bool, list: CGPoint, window: CGRect, steps: Bool) -> Arrow {
        // 宽的，图标在左头；窄的，图标在上面正中
        let icon = narrow ? CGPoint(x: bar.midX, y: bar.maxY - 57) : CGPoint(x: bar.minX + 59, y: bar.midY)
        func from(_ x: CGFloat, _ y: CGFloat, to: CGPoint = list, _ bend: CGFloat) -> Arrow {
            Arrow(from: CGPoint(x: x, y: y), to: to, bow: (hypot(to.x - x, to.y - y) * bend).rounded())
        }
        // 在右边的，指到列表靠右那一头就够了，不用横穿过去
        let near = CGPoint(x: window.maxX - window.width * 0.2, y: list.y)
        return switch side {
        case .below where steps: from(min(bar.minX + 326, bar.maxX - 40), bar.maxY - 20, -0.05)
        case .below: from(icon.x - 17, bar.maxY - 18, 0.25)
        // 从右半边绕下去：那儿在名字和开关中间，压不着字
        case .above: from(min(bar.minX + 410, bar.maxX - 40), bar.minY + 18, to: CGPoint(x: steps ? list.x + 16 : window.minX + window.width * 0.62, y: list.y), steps ? 0.2 : 0.18)
        case .right where steps: from(bar.minX + 12, icon.y - 30, to: CGPoint(x: list.x + 16, y: list.y), 0.1)
        case .right: from(bar.minX + 12, icon.y, to: near, -0.16)
        case .left: from(bar.maxX - 12, icon.y, 0.16)
        case .inside, .alone: from(icon.x + 30, bar.maxY - 16, 0.18)
        }
    }
}

extension TrayPlace.Arrow {
    /// 弯出去的那个点（PenArrow 的画法，倒成左下角起）。
    private var bend: CGPoint {
        let dx = to.x - from.x, dy = from.y - to.y, long = max(1, hypot(dx, dy))
        return CGPoint(x: (from.x + to.x) / 2 + dy / long * bow * 2, y: (from.y + to.y) / 2 + dx / long * bow * 2)
    }

    /// 画得下整条箭头的一块，连笔画的粗细和影子。
    package var frame: CGRect {
        let xs = [from.x, to.x, bend.x], ys = [from.y, to.y, bend.y]
        return CGRect(x: xs.min()!, y: ys.min()!, width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!).insetBy(dx: -44, dy: -44).integral
    }

    /// 挪到这一块里面，左上角起。
    func inside(_ frame: CGRect) -> (from: CGPoint, to: CGPoint) {
        func flip(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x - frame.minX, y: frame.maxY - p.y) }
        return (flip(from), flip(to))
    }
}
