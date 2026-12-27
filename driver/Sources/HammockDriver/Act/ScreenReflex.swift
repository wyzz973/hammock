// `reflex`：本机自己盯着做。每来一张新画面就照样子找，看见一个点一个，不用再问模型：一盏盏亮起来的灯、冒出头的地鼠、没勾上的框。
//
// 和 screenInput 走同一条队、守同一套规矩，也是同一双手点的（ScreenHands.strike）。它不经过模型、不经过确认就连着按，所以停得要快：
// 用户一动键鼠、说好的那个窗口不在最前面了，马上停手；同一处点了没用的，不会没完没了地点。
import CoreGraphics
import CoreVideo
import Foundation

struct ReflexOptions: Sendable, Equatable {
    var sample: LikeOptions.Sample
    /// 看见了怎么点。
    var click = ScreenInput(.click)
    /// 只在这一块里找，全局屏幕点。不给就是那个窗口，也没说窗口就是整块屏。
    var region: CGRect?
    /// 这个窗口在最前面的时候才点。
    var windowID: UInt32?
    /// 同一处最多点几次。
    var same = 1
    var limit = 1000
    var idleMs = 2500.0
    var totalMs = 60_000.0
    var gapMs = 0.0

    init(_ sample: LikeOptions.Sample) { self.sample = sample }

    init(_ params: RequestParameters) throws {
        sample = try LikeOptions.sample(params)
        var fields: [String: JSONValue] = ["do": .string("click")]
        switch params.values["act"] {
        case nil: break
        case .object(let act)? where Set(act.keys).isSubset(of: ["button", "count", "modifiers", "holdMs"]): fields.merge(act) { $1 }
        default: throw RequestParameters.invalid("act must be { button?, count?, modifiers?, holdMs? }")
        }
        fields["onlyBundleIds"] = params.values["onlyBundleIds"]
        click = try ScreenInput(RequestParameters(values: fields))
        _ = try PointerInput.button(click.button)
        region = try LookOptions.rect(params.values["region"], "region")
        windowID = try params.optionalWindowID()
        if params.contains("same") { same = try params.integer("same", in: 1...99) }
        if params.contains("max") { limit = try params.integer("max", in: 1...1000) }
        if params.contains("idleMs") { idleMs = try params.within("idleMs", 50...60_000) }
        if params.contains("totalMs") { totalMs = try params.within("totalMs", 100...60_000) }
        if params.contains("gapMs") { gapMs = try params.within("gapMs", 0...10_000) }
    }
}

/// 盯着的时候记的账：和样子一样的现在都在哪儿，哪些点过了还没变样，每一处点过几次。只记、只挑，不碰画面和键鼠。
struct ReflexTrack: Sendable {
    struct Spot: Sendable, Equatable {
        let id: Int
        /// 全局屏幕点。
        private(set) var box: CGRect
        /// 最先看见它、最近看见它的那一帧，各是什么时候的。
        let seenAt: Double
        private(set) var at: Double
        /// 点过了，到现在还没变样。
        fileprivate(set) var isStruck = false
        /// 按在哪儿、什么时候按的；和那一刻它是不是已经从底下走开了。
        fileprivate var press: (point: CGPoint, at: Double)?
        fileprivate var isMissed = false
        /// 走得多快，点每毫秒；是不是一直这么走着。
        private var pace = CGVector.zero
        private var isSteady = false

        init(id: Int, box: CGRect, seenAt: Double) { (self.id, self.box, self.seenAt, at) = (id, box, seenAt, seenAt) }

        var middle: CGPoint { CGPoint(x: box.midX, y: box.midY) }

        /// 又看见它了。
        mutating func move(to new: CGRect, at time: Double) {
            let gone = max(1, time - at), now = CGVector(dx: (new.midX - middle.x) / gone, dy: (new.midY - middle.y) / gone)
            if let press, press.at <= time {
                let part = min(1, max(0, (press.at - at) / gone)), then = CGPoint(x: middle.x + (new.midX - middle.x) * part, y: middle.y + (new.midY - middle.y) * part)
                isMissed = abs(press.point.x - then.x) > new.width / 2 + 1 || abs(press.point.y - then.y) > new.height / 2 + 1
                self.press = nil
            }
            isSteady = hypot(now.dx - pace.dx, now.dy - pace.dy) <= hypot(now.dx, now.dy) / 2
            (box, at, pace) = (new, time, now)
        }

        /// 这一刻它该到哪儿了：一直在走的，照着往前推一点。一下子跳到位的（底下几行补上来）不推；好一会儿没有新的一帧，是画面停了，也不推。
        func middle(at time: Double) -> CGPoint {
            guard isSteady, time > at, time - at < 50 else { return middle }
            return CGPoint(x: middle.x + pace.dx * (time - at), y: middle.y + pace.dy * (time - at))
        }

        static func == (a: Spot, b: Spot) -> Bool { (a.id, a.box, a.isStruck) == (b.id, b.box, b.isStruck) }
    }

    enum Choice: Sendable, Equatable { case strike(Spot), again, wait }

    /// 正中间差不到这么多点的，算同一处。
    static let place = 4.0
    /// 已经盯上的，像到这个程度就还是它：分数在线上下抖一抖，不能当成没了又来了。
    static let still = 0.7

    let same: Int
    private(set) var spots: [Spot] = []
    private var strikes: [(place: CGPoint, count: Int)] = []
    private var count = 0

    init(same: Int) { self.same = same }

    /// 新的一帧里，和样子像到 `still` 以上的都在这儿。返回有没有新冒出来的。
    mutating func see(_ found: [ScreenAlike.Match], at time: Double) -> Bool {
        // 老的先认，离得近的先配。两帧之间走不出自己的一半；跑到那么远的，是另一个。
        var pairs: [(far: Double, spot: Int, match: Int)] = []
        for (index, spot) in spots.enumerated() {
            let middle = spot.middle(at: time)
            for (other, match) in found.enumerated() {
                let far = hypot(match.bounds.midX - middle.x, match.bounds.midY - middle.y)
                if far <= max(Self.place, min(spot.box.width, spot.box.height, match.bounds.width, match.bounds.height) / 2) { pairs.append((far, index, other)) }
            }
        }
        var kept: [Int: Int] = [:], taken = Set<Int>()
        for pair in pairs.sorted(by: { $0.far < $1.far }) where kept[pair.spot] == nil && taken.insert(pair.match).inserted { kept[pair.spot] = pair.match }
        spots = spots.indices.compactMap { index in
            guard let match = kept[index] else { return nil }
            var spot = spots[index]
            spot.move(to: found[match].bounds, at: time)
            return spot
        }
        let new = found.indices.filter { !taken.contains($0) && found[$0].score >= ScreenAlike.enough }
        for index in new {
            count += 1
            spots.append(Spot(id: count, box: found[index].bounds, seenAt: time))
        }
        return !new.isEmpty
    }

    /// 刚点了它，按在 `point` 上。
    mutating func struck(_ id: Int, at point: CGPoint, _ time: Double) {
        if let index = spots.firstIndex(where: { $0.id == id }) { (spots[index].isStruck, spots[index].press) = (true, (point, time)) }
        if let index = strikes.firstIndex(where: { Self.isSame($0.place, point) }) { strikes[index].count += 1 } else { strikes.append((point, 1)) }
    }

    /// 点过它了，它还是老样子。
    func isStuck(_ id: Int) -> Bool { spots.contains { $0.id == id && $0.isStruck } }

    /// 等过了还是老样子：要是按下去的那一刻它已经走开了，就不算点过。
    mutating func settle(_ id: Int) {
        if let index = spots.firstIndex(where: { $0.id == id }), spots[index].isMissed { (spots[index].isStruck, spots[index].isMissed) = (false, false) }
    }

    /// 下一个点谁：没点够次数的里头离鼠标最近的。没有这样的，可有点够了、没了又冒出来的，就不该再点下去了。
    func choose(from cursor: CGPoint, except isBlocked: (Int) -> Bool) -> Choice {
        let fresh = spots.filter { !$0.isStruck }, open = fresh.filter { !isWorn($0.middle) }
        func far(_ spot: Spot) -> Double { hypot(spot.middle.x - cursor.x, spot.middle.y - cursor.y) }
        if let next = open.filter({ !isBlocked($0.id) }).min(by: { far($0) < far($1) }) { return .strike(next) }
        return open.isEmpty && !fresh.isEmpty ? .again : .wait
    }

    /// 这一处点够了。
    private func isWorn(_ point: CGPoint) -> Bool { strikes.contains { Self.isSame($0.place, point) && $0.count >= same } }
    private static func isSame(_ a: CGPoint, _ b: CGPoint) -> Bool { hypot(a.x - b.x, a.y - b.y) < place }
}

final class ScreenReflex: @unchecked Sendable {
    /// 停下来的原因：一会儿没有新的、点够了数、到时间了、用户自己动了键鼠、最前面不是说好的那个窗口了、剩下的都是点够了又冒出来的。
    enum End: String, Sendable { case idle, max, time, user, window, again }

    /// 点完等它变样，最多等这么久：点一下别处会跟着挪的，要照挪完的位置点下一个。
    static let reactMs = 250.0
    /// 外壳正挡着的，隔这么久再试：它让开了，画面上看不出来。
    static let retryMs = 100.0

    private let looks: ScreenLooks
    private let likes: ScreenLikes
    private let hands: ScreenHands
    private let watch: ScreenInputWatch
    private let clock: @Sendable () -> Double

    init(looks: ScreenLooks, likes: ScreenLikes, hands: ScreenHands, watch: ScreenInputWatch, clock: @escaping @Sendable () -> Double = { EventClock.epochMilliseconds() }) {
        self.looks = looks
        self.likes = likes
        self.hands = hands
        self.watch = watch
        self.clock = clock
    }

    /// 做到该停为止。只能在 `hands.queue` 上调用。`did`：每点一下说一声，点在哪儿、什么时候按下去的。
    func run(_ options: ReflexOptions, ticket: ScreenTicket, did: @escaping (CGPoint, Double) -> Void) throws -> JSONValue {
        let start = clock(), known = try likes.known(options.sample, ticket: ticket)
        // 连接正好在这时断了：`forget` 可能已经来过了，自己收掉。
        if ticket.isCancelled { likes.forget(ticket.connectionID) }
        // 用户一动手就停。另开一张票：叫停的那套办法（正睡着的醒过来、按着的松开）照用。
        let own = ScreenTicket(requestID: ticket.requestID, connectionID: ticket.connectionID), listener = UUID()
        let forget = ticket.onCancel { own.cancel(CancellationLatch.stopped) }
        defer { forget() }
        try watch.set(true, connection: listener) { _, _ in own.cancel(NativeFailure(code: "NATIVE_CANCELLED", message: "The user took over")) }
        defer { watch.forget(listener) }
        try ticket.check()

        let run = try Run(self, options, known, own, start, did)
        run.feed.hurry(true)
        defer { run.feed.hurry(false) }
        do { return run.reply(try run.go()) } catch {
            // 带外停止、取消、断线：照它们的原因报。
            try ticket.check()
            let failure = error as? NativeFailure
            // INPUT_BUSY：用户正按着鼠标键。
            if own.isCancelled || failure?.code == "INPUT_BUSY" { return run.reply(.user) }
            guard let failure, !run.done.isEmpty else { throw error }
            throw NativeFailure(code: failure.code, message: failure.message, details: (failure.details ?? [:]).merging(["done": run.hits]) { $1 })
        }
    }

    /// 从头到尾的一回。
    private final class Run {
        let feed: LookFeed
        private(set) var done: [(point: CGPoint, at: Double, seenAt: Double)] = []
        private let options: ReflexOptions, known: ScreenLikes.Known, ticket: ScreenTicket, did: (CGPoint, Double) -> Void
        private let looks: ScreenLooks, likes: ScreenLikes, hands: ScreenHands, clock: @Sendable () -> Double
        /// 开始时那个窗口的处境。
        private let stage: ScreenLooks.Stage?
        private var region: CGRect
        private var glance: LookFeed.Glance
        private var trail: AlikeTrail
        private var track: ReflexTrack
        private let start: Double, last: Double
        /// 最近一次有动静：冒出来一个新的，或者点了一下。
        private var news: Double
        private var blocked: [Int: Double] = [:]

        init(_ reflex: ScreenReflex, _ options: ReflexOptions, _ known: ScreenLikes.Known, _ ticket: ScreenTicket, _ start: Double, _ did: @escaping (CGPoint, Double) -> Void) throws {
            (self.options, self.known, self.ticket, self.did, self.start) = (options, known, ticket, did, start)
            (looks, likes, hands, clock) = (reflex.looks, reflex.likes, reflex.hands, reflex.clock)
            (last, news) = (start + options.totalMs, start)
            stage = options.windowID.flatMap { reflex.looks.stage(of: $0) }
            let sight: ScreenLooks.Sight
            if options.region == nil, let display = stage?.display { sight = try looks.sight(.id(display), ticket: ticket) }
            else { sight = try likes.sight(known, options.region.map { CGPoint(x: $0.midX, y: $0.midY) }, ticket: ticket) }
            (feed, glance) = (sight.feed, sight.glance)
            region = options.region ?? stage?.window.frame ?? sight.feed.display.frame
            trail = AlikeTrail(known.like, enough: ReflexTrack.still)
            track = ReflexTrack(same: options.same)
        }

        func go() throws -> End {
            guard options.windowID == nil || stage != nil, isInFront() else { return .window }
            // 一开始就在的，从开始盯的时候算起。
            try see(glance, at: max(glance.frameAt, start))
            while true {
                try ticket.check()
                let now = clock()
                guard now < last else { return .time }
                blocked = blocked.filter { $0.value > now }
                switch track.choose(from: hands.cursor, except: { blocked[$0] != nil }) {
                case .again: return .again
                case .strike(let spot):
                    // 隔够了再点下一个；等着的时候照样看。
                    if let previous = done.last, now < previous.at + options.gapMs { _ = try look(until: min(previous.at + options.gapMs, last)); continue }
                    guard hands.reaches(spot.middle, stage?.window.pid) else { blocked[spot.id] = now + ScreenReflex.retryMs; continue }
                    guard try strike(spot) else { return .window }
                    if done.count >= options.limit { return .max }
                case .wait:
                    guard now < news + options.idleMs else { return .idle }
                    _ = try look(until: min(news + options.idleMs, last, blocked.values.min() ?? .infinity))
                }
            }
        }

        /// 点一下，等它变样。最前面已经不是那个窗口了是 false。
        private func strike(_ spot: ReflexTrack.Spot) throws -> Bool {
            let count = done.count
            var isInFront = true
            try hands.strike(options.click, at: spot.middle, ticket: ticket, aim: { rest in
                let moved = clock()
                isInFront = self.isInFront()
                guard isInFront else { return nil }
                try rest()
                return try aim(spot, moved)
            }, pressed: { [self] point, at in
                done.append((point, at, spot.seenAt))
                did(point, at)
            })
            guard isInFront else { return false }
            // 临到按下去它没了：照新的那一帧重新挑。
            guard done.count > count, let hit = done.last else { _ = try look(until: clock()); return true }
            track.struck(spot.id, at: hit.point, hit.at)
            let released = clock()
            news = released
            while track.isStuck(spot.id), try look(until: min(released + ScreenReflex.reactMs, last)) {}
            track.settle(spot.id)
            return true
        }

        /// 这一刻该按在哪儿：有更新的一帧，就照那一帧里它在的地方。没了是 nil。
        private func aim(_ spot: ReflexTrack.Spot, _ moved: Double) throws -> CGPoint? {
            guard let latest = try feed.next(after: glance.frame, until: 0, ticket: ticket) else { return spot.middle(at: clock()) }
            let reach = max(spot.box.width, spot.box.height, 24), middle = spot.middle(at: latest.frameAt)
            func far(_ box: CGRect) -> Double { hypot(box.midX - middle.x, box.midY - middle.y) }
            let near = try likes.matches(known, feed, latest, spot.box.insetBy(dx: -reach, dy: -reach), enough: ReflexTrack.still).map(\.bounds).min { far($0) < far($1) }
            if let near, far(near) <= max(ReflexTrack.place, min(spot.box.width, spot.box.height)) {
                var now = spot
                now.move(to: near, at: latest.frameAt)
                return now.middle(at: clock())
            }
            // 鼠标移上去以后才拍的，多半是停在上面才有的样子，不算没了。
            return latest.frameAt < moved ? nil : spot.middle
        }

        /// 等一帧新的，记到账上。到时间了还没有是 false。
        private func look(until: Double) throws -> Bool {
            guard let new = try feed.next(after: glance.frame, until: until, ticket: ticket) else { return false }
            try see(new, at: new.frameAt)
            return true
        }

        private func see(_ new: LookFeed.Glance, at time: Double) throws {
            let display = feed.display, place = ScreenPages.place(display, new), scale = Double(CVPixelBufferGetWidth(new.pixels)) / display.frame.width
            let region = try ScreenPages.pixels(self.region, display, new).rect
            guard let found = new.withView({ view in glance.withView { trail.look(view, before: $0, region: region, scale: scale) } }) ?? nil else {
                throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot read the captured screen picture")
            }
            glance = new
            if track.see(found.map { ScreenAlike.Match(bounds: place($0.bounds), score: $0.score) }, at: time) { news = clock() }
        }

        /// 说好的那个窗口还在不在最前面，上面有没有新冒出来的对话框。它自己挪了地方的，跟着它找。
        private func isInFront() -> Bool {
            guard let stage else { return true }
            guard let now = looks.stage(of: stage.window.id), now.isFront, now.display == stage.display, now.over.isSubset(of: stage.over) else { return false }
            if options.region == nil { region = now.window.frame }
            return true
        }

        var hits: JSONValue {
            .array(done.map { .object(["x": .number(($0.point.x * 10).rounded() / 10), "y": .number(($0.point.y * 10).rounded() / 10), "at": .number($0.at.rounded(.down)), "seenAt": .number($0.seenAt.rounded(.down))]) })
        }

        func reply(_ end: End) -> JSONValue {
            .object(["sample": .string(known.id), "seq": .number(Double(glance.shot.seq)), "ended": .string(end.rawValue), "done": hits, "left": .array(track.spots.map { ScreenPages.box($0.box) })])
        }
    }
}
