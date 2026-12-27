// 一块屏的常驻画面流：第一次有人看才开，断了重开，要等的在这里等。等的人用条件变量挂着，来了新画面或者被叫停马上醒。
import CoreVideo
import Foundation

final class LookFeed: @unchecked Sendable {
    typealias Open = @Sendable (LookDisplay, Set<Int32>) async throws -> any LookSource

    /// 看到的一眼。
    struct Glance: @unchecked Sendable {
        let pixels: CVPixelBuffer
        /// 第几帧、这一帧什么时候出现的。光标闪一下不算新的一张，但画面是新的一帧。
        let frame: Int
        let frameAt: Double
        let shot: LookShot
        var fresh = true
        var quiet = false
        var change: LookChange?
        var trail: [LookShot] = []

        func withView<Result>(_ body: (PixelView) throws -> Result) rethrows -> Result? { try LookFeed.withView(pixels, body) }
    }

    /// 直接看这一帧的原始像素。只在里面看，别带出去。
    static func withView<Result>(_ pixels: CVPixelBuffer, _ body: (PixelView) throws -> Result) rethrows -> Result? {
        guard CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_32BGRA, CVPixelBufferLockBaseAddress(pixels, .readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pixels) else { return nil }
        return try body(PixelView(base: UnsafePointer(base.assumingMemoryBound(to: UInt8.self)), width: CVPixelBufferGetWidth(pixels), height: CVPixelBufferGetHeight(pixels), stride: CVPixelBufferGetBytesPerRow(pixels)))
    }

    /// 不能进画面、此刻屏幕上又开着窗口的进程。
    struct Intruders: Sendable, Equatable {
        var all: Set<Int32> = []
        /// 里面有窗口没声明“不许采”的。
        var bare: Set<Int32> = []
    }

    private enum Phase {
        case idle
        case opening(since: Double)
        case live
        case broken(NativeFailure, at: Double)
    }

    /// 开流到第一帧最多等这么久。系统开一条流通常一两百毫秒。
    static let openTimeoutMs = 3000.0
    /// 流断了隔这么久再开；一次看最多重开这么多回。
    static let reopenDelayMs = 300.0
    static let reopenLimit = 2

    let display: LookDisplay
    /// 这块屏认字的账。画面一扔，它也清空。
    let page = ReadPage()
    private let open: Open
    private let clock: @Sendable () -> Double
    private let nextSeq: @Sendable () -> Int
    private let intruders: @Sendable () -> Intruders
    private let condition = NSCondition()
    private var phase = Phase.idle
    /// 第几次开流。上一条流晚到的帧和报错都不认。
    private var round = 0
    /// 第几次被叫停。看到一半被 `stopScreen` 停掉的，不能自己又把流开起来。
    private var stops = 0
    private var source: (any LookSource)?
    private var wanted: Set<Int32> = []
    /// 现在这条流开的时候要求排除的。
    private var asked: Set<Int32> = []
    private var track = LookTrack()
    private var pixels: CVPixelBuffer?
    /// 交给别人看过的那几张的原样：说“第几张画面里的这一块”，要从里面取。
    private var handed: [(seq: Int, pixels: CVPixelBuffer, shown: Bool)] = []
    private var frame = 0
    private var frameAt = 0.0
    private var hurried = false
    private var usedAt = 0.0
    private var watchers = 0

    init(display: LookDisplay, open: @escaping Open, clock: @escaping @Sendable () -> Double, nextSeq: @escaping @Sendable () -> Int,
         intruders: @escaping @Sendable () -> Intruders) {
        self.display = display
        self.open = open
        self.clock = clock
        self.nextSeq = nextSeq
        self.intruders = intruders
    }

    // ───── 看 ─────

    /// `handing`：这一张要交给模型，编号得记牢；自己拿来认字的不算。`showing`：图也一起给。
    func look(_ wish: LookWish, since: Int?, trail: Int, excluding: Intruders, handing: Bool = true, showing: Bool = false, ticket: ScreenTicket) throws -> Glance {
        let forget = ticket.onCancel { [self] in
            condition.lock()
            condition.broadcast()
            condition.unlock()
        }
        defer { forget() }
        condition.lock()
        defer { condition.unlock() }
        let start = clock(), stops = self.stops
        var reopened = 0
        watchers += 1
        defer { watchers -= 1; usedAt = clock() }
        wanted.formUnion(excluding.all)
        while true {
            try ticket.check()
            guard stops == self.stops else { throw NativeFailure(code: "NATIVE_CANCELLED", message: "The screen capture was stopped while looking") }
            let now = clock()
            switch phase {
            case .idle:
                reopen()
            case .broken(let failure, let at):
                guard failure.code == "CAPTURE_FAILED", reopened < Self.reopenLimit else { phase = .idle; throw failure }
                if now < at + Self.reopenDelayMs { wait(until: at + Self.reopenDelayMs); continue }
                reopened += 1
                reopen()
            case .opening(let since):
                guard now < since + Self.openTimeoutMs else {
                    close()
                    throw NativeFailure(code: "CAPTURE_FAILED", message: "The screen capture delivered no picture")
                }
                wait(until: since + Self.openTimeoutMs)
            case .live:
                guard keepsOut(excluding) else {
                    // 以前看的那位没说不许看它：没交出去过的画面里可能有它，都扔掉。
                    track.dropUnseen()
                    page.forget()
                    continue
                }
                guard let verdict = track.verdict(wish, start: start, now: now), let shot = track.last, let pixels else { reopen(); continue }
                switch verdict {
                case .wait(let until): wait(until: until)
                case .go(let fresh, let quiet):
                    let change = since.flatMap { track.changes(since: $0, now: now) }
                    let passed = since.map { trail > 0 ? track.trail(since: $0, max: trail) : [] } ?? []
                    if handing { track.hand(shot.seq, shown: showing); keep(shot.seq, pixels, shown: showing) }
                    return Glance(pixels: pixels, frame: frame, frameAt: frameAt, shot: shot, fresh: fresh, quiet: quiet, change: change, trail: passed)
                }
            }
        }
    }

    private func wait(until time: Double) {
        _ = condition.wait(until: Date(timeIntervalSince1970: time / 1000))
    }

    /// 手头这一帧，没有就算了：不等，也不开流。后台接着认字用：别人叫停了，它不能自己又把流开起来。
    func current() -> Glance? {
        let intruders = self.intruders()
        condition.lock()
        defer { condition.unlock() }
        guard case .live = phase, intruders.all.subtracting(source?.excluded ?? []).isDisjoint(with: intruders.bare), let shot = track.last, let pixels else { return nil }
        return Glance(pixels: pixels, frame: frame, frameAt: frameAt, shot: shot)
    }

    // ───── 盯着看 ─────

    /// 出帧勤些。中间断了重开的那一条也照这个来。
    func hurry(_ on: Bool) {
        condition.lock()
        defer { condition.unlock() }
        hurried = on
        source?.hurry(on)
    }

    /// 比第 `frame` 帧新的一帧，最多等到 `until`，没有就是 nil。叫停过、流断了就抛错，不自己重开：这一路没说过不许看谁，开出来的画面里可能有不该看的。
    func next(after frame: Int, until: Double, ticket: ScreenTicket) throws -> Glance? {
        let forget = ticket.onCancel { [self] in
            condition.lock()
            condition.broadcast()
            condition.unlock()
        }
        defer { forget() }
        condition.lock()
        defer { condition.unlock() }
        watchers += 1
        defer { watchers -= 1; usedAt = clock() }
        while true {
            try ticket.check()
            switch phase {
            case .idle: throw NativeFailure(code: "NATIVE_CANCELLED", message: "The screen capture was stopped while looking")
            case .broken(let failure, _): throw failure
            case .live where self.frame > frame: if let shot = track.last, let pixels { return Glance(pixels: pixels, frame: self.frame, frameAt: frameAt, shot: shot) }
            case .live, .opening: break
            }
            guard clock() < until else { return nil }
            wait(until: until)
        }
    }

    /// 留最近交出去的两张，和最近带图的那一张。系统总共就备着八张画布，攥多了它没有空的可画。
    private func keep(_ seq: Int, _ pixels: CVPixelBuffer, shown: Bool) {
        let shown = handed.first { $0.seq == seq }?.shown == true || shown
        handed.removeAll { $0.seq == seq }
        handed.append((seq, pixels, shown))
        let recent = handed.suffix(2).map(\.seq), picture = handed.last { $0.shown }?.seq
        handed.removeAll { !recent.contains($0.seq) && $0.seq != picture }
    }

    /// 编号是 `seq` 的那张画面的原样。没留着的是 nil。
    func picture(_ seq: Int) -> CVPixelBuffer? {
        condition.lock()
        defer { condition.unlock() }
        return handed.first { $0.seq == seq }?.pixels ?? (track.last?.seq == seq ? pixels : nil)
    }

    // ───── 不该看的 ─────

    /// 现在这条流把它们都挡在外面了没有。没有的话就地换一条流；换过了还挡不住，这条流就算坏了，过一会儿再试（刚启动的应用，系统的名单里可能还没有它）。
    private func keepsOut(_ intruders: Intruders) -> Bool {
        let missing = intruders.all.subtracting(source?.excluded ?? [])
        if missing.isEmpty { return true }
        guard missing.isSubset(of: asked) else {
            wanted.formUnion(missing)
            reopen()
            return false
        }
        // 窗口自己声明了不许采的（1Password 缺省就这样），系统会挡住，名单里也可能没有它：不能因为它开着就什么都看不了。
        let leaking = missing.intersection(intruders.bare)
        if leaking.isEmpty { return true }
        broke(NativeFailure(code: "CAPTURE_FAILED", message: "Could not keep an excluded application out of the picture", details: ["pids": .array(leaking.sorted().map { .number(Double($0)) })]))
        return false
    }

    // ───── 核对落点 ─────

    /// 这个编号是不是这块屏的。
    func knows(_ seq: Int) -> Bool {
        condition.lock()
        defer { condition.unlock() }
        return track.shot(seq) != nil
    }

    /// 落点周围和 `seq` 那张差了多少；认不得那个编号、落点不在这块屏上、流正断着看不到现在的样子时是 nil。`radius` 是点。
    func difference(from seq: Int, at point: CGPoint, radius: Double) -> Double? {
        condition.lock()
        defer { condition.unlock() }
        guard case .live = phase, display.frame.contains(point), let current = track.current else { return nil }
        let across = Double(current.width) / display.frame.width, down = Double(current.height) / display.frame.height
        return track.difference(from: seq, x: (point.x - display.frame.minX) * across, y: (point.y - display.frame.minY) * down, radius: radius * across)
    }

    // ───── 开和停 ─────

    /// 停下来，手里的画面全扔掉。
    func stop() {
        condition.lock()
        defer { condition.unlock() }
        stops += 1
        close()
        track = LookTrack()
        handed = []
        page.forget()
        wanted = []
    }

    /// 没人在看、上一次看过了这么久，就停。返回停没停。
    func stopIfIdle(after idleMs: Double) -> Bool {
        condition.lock()
        defer { condition.unlock() }
        guard watchers == 0, clock() - usedAt >= idleMs else { return false }
        stops += 1
        close()
        track = LookTrack()
        handed = []
        page.forget()
        wanted = []
        return true
    }

    var isRunning: Bool {
        condition.lock()
        defer { condition.unlock() }
        if case .idle = phase { return false }
        return true
    }

    private func close() {
        round += 1
        source?.stop()
        source = nil
        pixels = nil
        phase = .idle
        condition.broadcast()
    }

    private func reopen() {
        close()
        phase = .opening(since: clock())
        asked = wanted
        let round = self.round, open = self.open, display = self.display, wanted = self.wanted
        Task.detached(priority: .userInitiated) { [weak self] in
            do {
                let source = try await open(display, wanted)
                guard let self, self.adopt(source, round) else { source.stop(); return }
                try await source.start(deliver: { [weak self] in self?.deliver($0, round) }, ended: { [weak self] in self?.fail($0, round) })
            } catch { self?.fail(ScreenLookSource.failure(error), round) }
        }
    }

    private func adopt(_ source: any LookSource, _ round: Int) -> Bool {
        condition.lock()
        defer { condition.unlock() }
        guard round == self.round else { return false }
        self.source = source
        if hurried { source.hurry(true) }
        return true
    }

    private func deliver(_ frame: LookFrame, _ round: Int) {
        // 缩小、问窗口都要一两毫秒，不占着锁。
        guard let picture = LookPicture(frame.pixels) else { return }
        let intruders = self.intruders()
        condition.lock()
        defer { condition.unlock() }
        // 每一帧都查：正等着画面停的时候、两眼之间没人看的时候，密码管理器都可能冒出来。有它的这一帧不要。
        guard round == self.round, keepsOut(intruders) else { return }
        track.add(picture, at: frame.at, seq: nextSeq)
        pixels = frame.pixels
        self.frame += 1
        frameAt = frame.at
        phase = .live
        condition.broadcast()
    }

    private func fail(_ failure: NativeFailure, _ round: Int) {
        condition.lock()
        defer { condition.unlock() }
        if round == self.round { broke(failure) }
    }

    /// 这条流不能用了。手头的画面留着认编号用，但它不再是“现在的样子”。
    private func broke(_ failure: NativeFailure) {
        round += 1
        source?.stop()
        source = nil
        phase = .broken(failure, at: clock())
        condition.broadcast()
    }
}
