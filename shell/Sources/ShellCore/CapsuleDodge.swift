import CoreGraphics
import Foundation

/// 胶囊给它自己要点的地方让路。它动的是真鼠标，点的地方正好在胶囊、字幕下面时，胶囊横着挪开，
/// 不离开那条边；两边都没地方就留在原处变淡。只算该去哪儿，怎么滑过去由面板那边做。
public struct CapsuleDodge: Sendable {
    public struct Plan: Sendable, Equatable {
        /// 离原来的位置横着挪多少。
        public var shift: CGFloat
        /// 没地方去：变淡，鼠标点得穿。
        public var faded: Bool

        public init(shift: CGFloat = 0, faded: Bool = false) {
            self.shift = shift
            self.faded = faded
        }
    }

    /// 落点离胶囊、字幕不到这么远就让。
    public static let gap: CGFloat = 16
    /// 让开以后离它这么远：不贴着。
    public static let clearance: CGFloat = 24
    /// 离屏幕左右两边至少这么远。
    public static let edge: CGFloat = 8
    /// 这么久没有新的落在那一带，就回来。
    public static let hold = 1.2

    private var aims: [(area: CGRect, until: Double)] = []
    private var isHandsOff = false
    private var plan = Plan()

    public init() {}

    /// 它要点这儿。
    public mutating func aim(_ area: CGRect, at now: Double) {
        isHandsOff = false
        aims.append((area, now + Self.hold))
    }

    /// 它停手了、让出了：不再变淡，好让你点得到。挪开的到时间再回来，不在你伸手去点的时候跑掉。
    public mutating func handsOff() { isHandsOff = true }

    /// 出了要你回答的卡片：马上回原处。
    public mutating func clear() { aims = [] }

    /// 它正要点的那一带：落在这儿的点击一律穿过去，不管鼠标看起来是谁动的。
    public func covers(_ point: CGPoint) -> Bool {
        !isHandsOff && aims.contains { $0.area.insetBy(dx: -Self.gap, dy: -Self.gap).contains(point) }
    }

    /// 最早什么时候该再算一次；没有在让就是 nil。
    public var nextCheck: Double? { aims.map(\.until).min() }

    /// 该在哪儿。`parts` 是胶囊和字幕在原来的位置各占哪一块，`screen` 是那块屏幕；都用同一种全局坐标。
    public mutating func update(parts: [CGRect], screen: CGRect, at now: Double) -> Plan {
        aims.removeAll { $0.until <= now }
        plan = next(parts, screen)
        return plan
    }

    private func next(_ parts: [CGRect], _ screen: CGRect) -> Plan {
        func isClear(_ dx: CGFloat) -> Bool {
            parts.allSatisfy { p in aims.allSatisfy { !$0.area.insetBy(dx: -Self.gap, dy: -Self.gap).intersects(p.offsetBy(dx: dx, dy: 0)) } }
        }
        func fits(_ dx: CGFloat) -> Bool {
            parts.allSatisfy { $0.minX + dx >= screen.minX + Self.edge && $0.maxX + dx <= screen.maxX - Self.edge }
        }
        if isClear(0) { return Plan() }
        // 已经让开了、又没碍着新的：待在原地，不来回跳。
        if plan.shift != 0, isClear(plan.shift), fits(plan.shift) { return Plan(shift: plan.shift) }
        let ways = parts.flatMap { p in aims.flatMap { [$0.area.minX - Self.clearance - p.maxX, $0.area.maxX + Self.clearance - p.minX] } }
        if let best = ways.filter({ isClear($0) && fits($0) }).min(by: { abs($0) < abs($1) }) { return Plan(shift: best) }
        return Plan(shift: plan.shift, faded: !isHandsOff)
    }
}

/// 鼠标现在归谁动。它用的就是你的真鼠标：胶囊不接它的点击；你一动就还是你的。
public struct MouseOwner: Sendable, Equatable {
    /// 它动过之后这么久没有人动，都还当作它在动。
    public static let hold = 0.3

    private var agentAt = -Double.infinity
    /// 最近一次动它的是你。
    private var isYours = true

    public init() {}

    public mutating func moved(byAgent: Bool, at now: Double) {
        isYours = !byAgent
        if byAgent { agentAt = now }
    }

    public func agentIsMoving(at now: Double) -> Bool { !isYours && now - agentAt < Self.hold }
}

/// 临界阻尼的弹簧：起步快、不冲过头；半路改了去处，速度接得上，不顿。
public struct GlideSpring: Sendable, Equatable {
    public var value = 0.0
    public private(set) var velocity = 0.0
    public var target = 0.0
    /// 大约多久走到（秒）。
    public var response: Double

    public init(response: Double) { self.response = response }

    public var isSettled: Bool { value == target && velocity == 0 }

    public mutating func step(_ dt: Double) {
        let w = 2 * .pi / response, d = value - target, c = velocity + w * d, e = exp(-w * dt)
        value = target + (d + c * dt) * e
        velocity = (velocity - w * c * dt) * e
        if abs(value - target) < 0.25, abs(velocity) < 4 { jump(to: target) }
    }

    public mutating func jump(to place: Double) {
        value = place
        target = place
        velocity = 0
    }
}
