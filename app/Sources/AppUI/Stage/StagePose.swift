import CoreGraphics
import Foundation

/// 舞台上每样东西此刻的样子。只由“四样各给到几成、现在几点、声音多大”算出来，所以能停在任何一格，也能倒着走。
///
/// 每样走到头（1）就是设计稿里给了的样子，在起点（0）就是还没给的样子。
struct StagePose: Equatable {
    // 想：光珠亮起来，快转一圈，胶囊过一道光
    var beadLit = 0.0
    var beadTurn = 0.0
    var beadScale = 1.0
    var glint: Double?
    // 听：麦克风变薄荷色，外面长出一圈
    var hearing = 0.0
    var sweep = 0.0
    var micScale = 1.0
    /// 从麦克风荡开的一圈。
    var micRipple: Ripple?
    // 看：睁眼
    var sight = 0.0
    /// 眼皮张开多少：0 合着，1 全张开，盖住整台小电脑。
    var lids = 0.0
    /// 刚睁开时还没对上焦。
    var defocus = 0.0
    // 动：鼠标醒过来，飞到按钮上，点下去
    var cursors: [Cursor] = []
    var button = 0.0
    var ring: Ripple?
    var burst: Ripple?
    var glow = 0.0

    struct Ripple: Equatable {
        var radius: Double
        var opacity: Double
    }

    struct Cursor: Equatable {
        var at: CGPoint
        var tint: Double
        var opacity: Double
        var scale = 1.0
        var tilt = 0.0
    }

    /// 鼠标睡着时在哪儿、最后停在哪儿（34 格的框放大到 44 宽以后，框的左上角）。
    static let asleep = CGPoint(x: 214, y: 372), landed = CGPoint(x: 356, y: 452)
    /// 点下去的那一点。
    static let target = CGPoint(x: 364, y: 459)

    /// 一样从头走到尾要几秒。
    static func seconds(_ gift: Gift) -> Double {
        switch gift {
        case .think: 1.5
        case .hear: 1.1
        case .see: 1.9
        case .act: 2.2
        }
    }

    /// done：每样给到几成（0…1，匀速）。level：现在的音量，nil 是没在量，外圈就画一个固定的长短。
    init(_ done: [Gift: Double], clock t: Double, level: Double? = nil, calm: Bool = false) {
        let think = done[.think] ?? 0, hear = done[.hear] ?? 0, see = done[.see] ?? 0, act = done[.act] ?? 0
        let loud = level.map { 0.06 + 0.69 * min(1, max(0, $0)) } ?? 0.62
        guard !calm else {
            // 少一点动画：只有淡入淡出，没有飞、没有眨
            (beadLit, hearing, sweep, sight, lids, glow, button) = (think, hear, loud * hear, see, 1, act, 0)
            cursors = [Cursor(at: Self.asleep, tint: 0, opacity: 0.55 * (1 - act)), Cursor(at: Self.landed, tint: 1, opacity: act)].filter { $0.opacity > 0 }
            ring = act > 0 ? Ripple(radius: 33, opacity: 0.55 * act) : nil
            return
        }

        beadLit = Pace.hand(Pace.part(think, 0.04, 0.5))
        beadTurn = 360 * Pace.easeOut(Pace.part(think, 0, 0.85))
        beadScale = 1 + 0.16 * Self.bump(think, 0, 0.55)
        glint = Self.running(think, 0.36, 0.92)

        hearing = Pace.hand(Pace.part(hear, 0, 0.5))
        sweep = loud * Pace.easeOut(Pace.part(hear, 0.22, 1))
        micScale = 1 + 0.12 * Self.bump(hear, 0, 0.5)
        micRipple = Self.running(hear, 0.12, 0.8).map { Ripple(radius: 18 + 22 * Pace.easeOut($0), opacity: 0.5 * pow(1 - $0, 1.4)) }

        sight = see
        lids = Self.lids(see)
        defocus = 1 - Pace.hand(Pace.part(see, 0.12, 0.86))

        let woken = Pace.hand(Pace.part(act, 0, 0.16)), flown = Pace.part(act, 0.1, 0.56), going = sin(.pi * flown)
        cursors = [Cursor(at: Pace.bow(from: Self.asleep, to: Self.landed, Pace.hand(flown), height: 24), tint: woken, opacity: 0.55 + 0.45 * woken,
                          scale: 1 + 0.1 * Self.bump(act, 0, 0.16) - 0.14 * Self.bump(act, 0.56, 0.68), tilt: 7 * going)]
        button = Self.bump(act, 0.6, 0.86)
        if act > 0.62 {
            let spread = Pace.easeOut(Pace.part(act, 0.62, 0.9)), settled = Pace.part(act, 0.9, 1)
            // 停下来以后跟着呼吸轻轻起伏；走到头那一刻正好是设计稿的大小和浓淡
            let breath = settled * (Pace.breathe(t) - 0.5)
            ring = Ripple(radius: 10 + 23 * spread + 1.6 * breath, opacity: 0.55 * min(1, spread * 1.6) + 0.12 * breath)
        }
        burst = Self.running(act, 0.64, 1).map { Ripple(radius: 14 + 52 * Pace.easeOut($0), opacity: 0.5 * pow(1 - $0, 1.6)) }
        glow = Pace.hand(Pace.part(act, 0.64, 1))
    }

    /// 睁眼：先睁开一条缝，眨一下，再全睁开。
    private static func lids(_ u: Double) -> Double {
        if u <= 0.3 { return 0.34 * Pace.easeOut(Pace.part(u, 0, 0.3)) }
        if u <= 0.5 { return 0.34 - 0.29 * sin(.pi / 2 * Pace.part(u, 0.38, 0.5)) }
        return 0.05 + 0.95 * Pace.hand(Pace.part(u, 0.5, 0.97))
    }

    /// a 到 b 之间鼓起一下，两头是 0。
    private static func bump(_ u: Double, _ a: Double, _ b: Double) -> Double { sin(.pi * Pace.part(u, a, b)) }

    /// 只在 a 到 b 之间有的东西，走到了几成。
    private static func running(_ u: Double, _ a: Double, _ b: Double) -> Double? { u > a && u < b ? Pace.part(u, a, b) : nil }
}

/// 四样各自走到哪儿了。给了就往前走，被收回就倒着走，半路改主意也从当时的地方接着走，不会跳。
struct StageRun: Equatable {
    private struct Leg: Equatable {
        var from: Double, to: Double, since: Double
    }

    private var legs: [Gift: Leg] = [:]

    init(_ given: Set<Gift> = []) {
        for gift in Gift.allCases { legs[gift] = Leg(from: given.contains(gift) ? 1 : 0, to: given.contains(gift) ? 1 : 0, since: 0) }
    }

    mutating func aim(_ given: Set<Gift>, at now: Double) {
        for gift in Gift.allCases {
            let to = given.contains(gift) ? 1.0 : 0
            guard legs[gift]?.to != to else { continue }
            legs[gift] = Leg(from: progress(gift, at: now), to: to, since: now)
        }
    }

    func progress(_ gift: Gift, at now: Double) -> Double {
        guard let leg = legs[gift] else { return 0 }
        let moved = max(0, now - leg.since) / StagePose.seconds(gift)
        return leg.to > leg.from ? min(leg.to, leg.from + moved) : max(leg.to, leg.from - moved)
    }

    func all(at now: Double) -> [Gift: Double] { Dictionary(uniqueKeysWithValues: Gift.allCases.map { ($0, progress($0, at: now)) }) }

    /// 还要多久才都停下来。
    func remaining(at now: Double) -> Double {
        Gift.allCases.map { abs((legs[$0]?.to ?? 0) - progress($0, at: now)) * StagePose.seconds($0) }.max() ?? 0
    }
}
