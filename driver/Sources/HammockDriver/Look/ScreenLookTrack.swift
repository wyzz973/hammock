// 一块屏的画面按先后排成的一串：哪些留着、动没动、停没停、等够了没有。
// 只记账、只判断：画面和时刻都由外面给，所以每一种情况都能用合成的画面和假的时刻测。时刻一律是墙上时钟毫秒。
import CoreGraphics
import Foundation

/// 留着的一张。
struct LookShot: Sendable {
    let seq: Int
    /// 这个样子出现在屏幕上的时刻。
    let at: Double
    let picture: LookPicture
    /// 比起上一次明显动过之后的样子，这一张又明显动了。`trail` 只挑这样的。
    let moved: Bool
    /// 交出去过：`lookScreen` 返回过这个编号，模型可能正照着它想下一步。
    var handed = false
    /// 连图一起交出去的：模型手里拿着的就是它。
    var shown = false
}

/// `lookScreen` 要等到什么时候。
struct LookWish: Sendable, Equatable {
    /// 要这一刻之后的样子。
    var after: Double?
    /// 还要连续这么久没有明显变化。
    var quietMs: Double?
    var timeoutMs: Double = 0
}

enum LookVerdict: Equatable {
    case go(fresh: Bool, quiet: Bool)
    /// 到这一刻再看；中间来了新画面也要再看。
    case wait(until: Double)
}

struct LookTrack: Sendable {
    /// 最近的留这么多张；更早的里面，交出去过的再多留 `handedLimit` 张。
    /// 画面一直在动时 24 张只有一秒多，而模型想一步要好几秒：没有后面这几张，`expect` 就全认不得了。
    static let recentLimit = 24
    static let handedLimit = 8
    /// 连图交出去的另外多留几张。一口气做二三十步，中间每一步都看几眼：只按先后留，模型照着写的那一张早被挤掉了。
    static let shownLimit = 4
    /// 比这个多的格子变了才算“明显动了”。
    static let movedShare = 0.004
    /// 没说 `quietMs` 时，回复里的 `quiet` 按这么久算。
    static let defaultQuietMs = 300.0
    /// 不肯等的时候（`timeoutMs` 为 0）：过了这么久还没有新画面，就当画面没动。采一帧加送过来最多要这么久。
    static let settleMs = 100.0

    private(set) var shots: [LookShot] = []
    /// 手头最新的画面。光标闪一下不算新的一张，但画面以它为准。
    private(set) var current: LookPicture?
    /// 上一次明显动的时刻。
    private(set) var movedAt = -Double.infinity
    /// 上一次明显动过之后的样子。和它比，慢慢变的也攒得出来。
    private var reference: LookPicture?
    private var blinks = LookBlinks()

    var last: LookShot? { shots.last }

    /// 来了一帧。和上一张比没有真的变化（一模一样、只是光标闪了一下）时不算新的一张，返回 false。
    @discardableResult
    mutating func add(_ picture: LookPicture, at: Double, seq: () -> Int) -> Bool {
        guard let last, let small = LookCompare.changes(last.picture, picture) else {
            // 第一张；或者分辨率变了，从头来。
            shots.removeAll()
            blinks = LookBlinks()
            append(picture, at: at, seq: seq(), moved: true)
            return true
        }
        current = picture
        let blinking = blinks.active(at: at)
        guard !small.isNone else {
            // 有新的一帧却和上一张一样：闪着的那一处又闪回来了。
            blinks.stayed(at: at)
            return false
        }
        guard !blinks.note(small, at: at, known: blinking),
              LookCompare.changes(last.picture, picture, ignoring: blinking)?.isNone == false else { return false }
        let moved = reference.flatMap { LookCompare.changes($0, picture, ignoring: blinking) }.map { $0.share > Self.movedShare } ?? true
        append(picture, at: at, seq: seq(), moved: moved)
        return true
    }

    private mutating func append(_ picture: LookPicture, at: Double, seq: Int, moved: Bool) {
        shots.append(LookShot(seq: seq, at: at, picture: picture, moved: moved))
        current = picture
        if moved { movedAt = at; reference = picture }
        trim()
    }

    /// 这一张交出去了。
    mutating func hand(_ seq: Int, shown: Bool = false) {
        guard let index = shots.firstIndex(where: { $0.seq == seq }) else { return }
        shots[index].handed = true
        if shown { shots[index].shown = true }
    }

    private mutating func trim() {
        guard shots.count > Self.recentLimit else { return }
        let older = shots.dropLast(Self.recentLimit)
        let kept = Set((older.filter(\.handed).suffix(Self.handedLimit) + older.filter(\.shown).suffix(Self.shownLimit)).map(\.seq))
        shots = older.filter { kept.contains($0.seq) } + shots.suffix(Self.recentLimit)
    }

    /// 只留交出去过的：不进画面的应用变了，之前没交出去的那些里面可能有它。
    mutating func dropUnseen() {
        shots.removeAll { !$0.handed }
    }

    func shot(_ seq: Int) -> LookShot? { shots.first { $0.seq == seq } }

    // ───── 等够了没有 ─────

    /// 现在能不能回。`start` 是这次调用开始等的时刻。还没有画面时返回 nil。
    func verdict(_ wish: LookWish, start: Double, now: Double) -> LookVerdict? {
        guard let last else { return nil }
        let deadline = start + wish.timeoutMs
        let renewed = wish.after.map { last.at > $0 } ?? true
        // 安静要从 `after` 之后算起：动手之前屏幕本来就没动，那一段不能算进去。
        let still = max(movedAt, wish.after ?? -.infinity)
        let quiet = now - still >= (wish.quietMs ?? Self.defaultQuietMs)
        let expired = now >= deadline
        if (renewed && (wish.quietMs == nil || quiet)) || expired {
            // 等满了还没有新画面，说明画面没动过，手头这张就是 `after` 之后的样子。
            let settled = expired && (wish.timeoutMs > 0 || now - (wish.after ?? now) >= Self.settleMs)
            return .go(fresh: renewed || settled, quiet: quiet)
        }
        guard renewed, let quietMs = wish.quietMs else { return .wait(until: deadline) }
        return .wait(until: min(deadline, still + quietMs))
    }

    // ───── 和从前比 ─────

    /// 现在的画面和 `seq` 那张比；认不得那个编号时是 nil。
    func changes(since seq: Int, now: Double) -> LookChange? {
        guard let old = shot(seq), let current else { return nil }
        return LookCompare.changes(old.picture, current, ignoring: blinks.active(at: now))
    }

    /// `seq` 之后明显动过的里面按时间匀着挑几张，不含最后这一张。
    func trail(since seq: Int, max count: Int) -> [LookShot] {
        guard count > 0, let last else { return [] }
        let candidates = shots.filter { $0.seq > seq && $0.seq < last.seq && $0.moved }
        guard candidates.count > count, let first = candidates.first, let end = candidates.last else { return candidates }
        guard count > 1 else { return [candidates[candidates.count / 2]] }
        var picked: [LookShot] = []
        for step in 0..<count {
            let target = first.at + (end.at - first.at) * Double(step) / Double(count - 1)
            let left = candidates.filter { shot in !picked.contains { $0.seq == shot.seq } }
            if let nearest = left.min(by: { abs($0.at - target) < abs($1.at - target) }) { picked.append(nearest) }
        }
        return picked.sorted { $0.seq < $1.seq }
    }

    /// 落点周围和 `seq` 那张差了多少。点和半径是缩小画面上的像素。认不得那个编号时是 nil。
    func difference(from seq: Int, x: Double, y: Double, radius: Double) -> Double? {
        guard let old = shot(seq), let current else { return nil }
        return LookCompare.difference(old.picture, current, x: x, y: y, radius: radius)
    }
}

/// 一闪一闪的地方：终端里的方块光标、秒钟的冒号。细竖条光标按样子就认得出来（见 `LookCompare`），这里认的是别的样子的。
/// 同一小块地方隔不到一秒多又变、连着三次，就当它在闪；停了一会儿不闪，就不再特殊对待。
struct LookBlinks: Sendable {
    /// 比这个大的不会是光标，缩小画面上的像素。
    static let maxSize = CGSize(width: 14, height: 24)
    static let gapMs = 1300.0
    static let times = 3

    private struct Spot: Sendable {
        var box: CGRect
        var times: Int
        var at: Double
    }
    private var spots: [Spot] = []

    /// 正在闪的地方。
    func active(at now: Double) -> [CGRect] {
        spots.filter { $0.times >= Self.times && now - $0.at <= Self.gapMs }.map { $0.box.insetBy(dx: -1, dy: -1) }
    }

    /// 记下一次小变化。返回 true 表示它就是正在闪的那一处。
    mutating func note(_ change: LookChange, at now: Double, known: [CGRect]) -> Bool {
        spots.removeAll { now - $0.at > Self.gapMs }
        guard let box = change.box, box.width <= Self.maxSize.width, box.height <= Self.maxSize.height else { return false }
        if let index = spots.firstIndex(where: { Self.same($0.box, box) }) {
            spots[index].times += 1
            spots[index].at = now
            return spots[index].times > Self.times
        }
        if known.contains(where: { $0.contains(box) }) { return true }
        spots.append(Spot(box: box, times: 1, at: now))
        return false
    }

    /// 画面回到了上一张的样子：最近在闪的那一处还在闪。
    mutating func stayed(at now: Double) {
        guard let index = spots.indices.max(by: { spots[$0].at < spots[$1].at }), spots[index].times >= Self.times,
              now - spots[index].at <= Self.gapMs else { return }
        spots[index].at = now
    }

    private static func same(_ a: CGRect, _ b: CGRect) -> Bool {
        abs(a.minX - b.minX) <= 2 && abs(a.minY - b.minY) <= 2 && abs(a.maxX - b.maxX) <= 2 && abs(a.maxY - b.maxY) <= 2
    }
}
