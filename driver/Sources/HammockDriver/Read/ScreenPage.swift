// `screenText`：一块屏上的字全认出来，现成的先给，只补认变了的；`shapesAt`：一点附近的图标、勾选框、按钮，边在哪儿。
// 模型认字认得对，位置常写偏；读不到控件的网页、画布里，拿这两样去对。
// `lookScreen` 说一声 `text`，模型还在看图，字就先在后台认起来了。
//
// 画面和认出来的字只在内存里：不落盘、不进日志，那条画面流一停就一起扔掉。不许看的应用、外壳自己本来就不在画面里。
// 认字一次只发一个请求：同时发两个并不更快，六个以上系统会崩。`locateText` 另有一个队列，两边加起来最多同时两个。
import CoreGraphics
import CoreVideo
import Foundation

struct TextOptions: Sendable, Equatable {
    var display = LookOptions.Display.front
    /// 只要这一块，全局屏幕点。
    var region: CGRect?
    /// 等到这么久，有多少给多少。0 是先准备着，马上就回。
    var timeoutMs = 600.0

    init() {}

    init(_ params: RequestParameters) throws {
        display = try LookOptions.display(params)
        region = try LookOptions.rect(params.values["region"], "region")
        if params.contains("timeoutMs") { timeoutMs = try params.within("timeoutMs", 0...5000) }
    }
}

struct ShapeOptions: Sendable, Equatable {
    var point: CGPoint
    var radius = 40.0
    /// 这一带的字还没认过，最多等它这么久。图形自己几毫秒就算完。
    var timeoutMs = 60.0

    init(_ point: CGPoint) { self.point = point }

    init(_ params: RequestParameters) throws {
        point = CGPoint(x: try params.number("x"), y: try params.number("y"))
        if params.contains("radius") { radius = try params.within("radius", 8...200) }
        if params.contains("timeoutMs") { timeoutMs = try params.within("timeoutMs", 0...5000) }
    }
}

/// 一块屏认字的账，和还等着认的。跟着那条画面流走：流停了，账也清空。
final class ReadPage: @unchecked Sendable {
    /// 要认哪一块；没有就是整块屏。
    struct Goal { var region: PixelRect?; var until: Double }

    enum Next { case read([Bool], InkCells, turn: Int), wait(until: Double), old, done }

    private let condition = NSCondition()
    private var ledger = ReadLedger()
    /// 账对到第几帧了。
    private var frame = 0
    private var goals: [Goal] = []
    private var isReading = false
    /// 切好了还没认的几块。画面没变就照着认完，不用每认一块重切一遍。
    private var plan: (turn: Int, tiles: [ReadTile]) = (-1, [])
    /// 每有一点进展就加一：等的人靠它知道该再看一眼了。
    private var news = 0
    private var failure: NativeFailure?

    /// 拿这一帧对账。对过的、比账上还旧的就不对了。
    func look(_ glance: LookFeed.Glance, now: Double) {
        guard condition.withLock({ glance.frame > frame }), let cells = glance.withView({ InkCells($0) }) else { return }
        condition.withLock {
            guard glance.frame > frame else { return }
            frame = glance.frame
            ledger.look(cells, at: glance.frameAt, now: now)
        }
    }

    /// 这一块还有没有要认的，或者还在动、要等它停的。
    func isSettled(_ region: PixelRect?, now: Double) -> (settled: Bool, news: Int) {
        condition.withLock { (ledger.cells != nil && ledger.pending(in: region, now: now) == nil && ledger.waiting(in: region, now: now) == nil, news) }
    }

    /// 记下要认的。返回 true：没有人在认，要去叫一个。
    func want(_ goal: Goal) -> Bool {
        condition.withLock {
            if let index = goals.firstIndex(where: { $0.region == goal.region }) { goals[index].until = max(goals[index].until, goal.until) } else { goals.append(goal) }
            guard !isReading else { return false }
            (isReading, failure) = (true, nil)
            return true
        }
    }

    /// 等到有进展，或者 `until`。`since` 是刚才看到的进展。
    func wait(since: Int, until: Double) throws {
        condition.lock()
        defer { condition.unlock() }
        while news == since, condition.wait(until: Date(timeIntervalSince1970: until / 1000)) {}
        if let failure { throw failure }
    }

    func wake() {
        condition.withLock { news += 1; condition.broadcast() }
    }

    /// 接下来认哪些格子。只要一小块的排在前面。
    func next(frame: Int, now: Double) -> Next {
        condition.withLock {
            guard frame == self.frame, let cells = ledger.cells else { return .old }
            goals.removeAll { $0.until < now }
            for goal in goals.sorted(by: { $0.region != nil && $1.region == nil }) {
                if let open = ledger.pending(in: goal.region, now: now) { return .read(open, cells, turn: ledger.lookTurn) }
            }
            if let until = goals.compactMap({ ledger.waiting(in: $0.region, now: now) }).min() { return .wait(until: until) }
            finish()
            return .done
        }
    }

    /// 切好的里面拿下一块；画面变过了，或者切好的认完了，就用 `cut` 重切。
    func tile(turn: Int, _ cut: () -> [ReadTile]) -> ReadTile? {
        condition.withLock {
            if plan.turn != turn || plan.tiles.isEmpty { plan = (turn, cut()) }
            return plan.tiles.isEmpty ? nil : plan.tiles.removeFirst()
        }
    }

    func file(_ lines: [ReadLine], tile: ReadTile, from: InkCells, turn: Int, bounds: PixelRect) {
        condition.withLock {
            ledger.file(lines, tile: tile, from: from, turn: turn, frame: bounds)
            news += 1
            condition.broadcast()
        }
    }

    func fail(_ error: NativeFailure) {
        condition.withLock {
            // 等着的人都会看到；下次有人来要，从头再试。
            failure = error
            finish()
        }
    }

    /// 画面扔了，认出来的字也扔掉。
    func forget() {
        condition.withLock {
            ledger = ReadLedger()
            frame = 0
            finish()
        }
    }

    /// 握着锁调用。
    private func finish() {
        goals = []
        plan = (-1, [])
        isReading = false
        news += 1
        condition.broadcast()
    }

    /// 这一块里现在作数的行。
    func lines(in region: PixelRect?) -> [ReadLine] {
        let lines = condition.withLock { ledger.lines }
        guard let region else { return lines }
        return lines.filter { !region.intersection(PixelRect(covering: $0.bounds)).isEmpty }
    }

    var isBlank: Bool { condition.withLock { ledger.cells == nil } }
}

final class ScreenPages: @unchecked Sendable {
    typealias Recognise = @Sendable (ReadCrop) throws -> [ReadLine]
    /// 没人等了，后台最多再接着认这么久：画面一直在变时不能没完没了。
    static let afterMs = 4000.0

    private let looks: ScreenLooks
    private let recognise: Recognise
    private let clock: @Sendable () -> Double
    private let queue = DispatchQueue(label: "hammock.screen.page", qos: .userInitiated)

    init(looks: ScreenLooks, clock: @escaping @Sendable () -> Double = { EventClock.epochMilliseconds() }, recognise: @escaping Recognise = { try Reading.lines($0) }) {
        self.looks = looks
        self.clock = clock
        self.recognise = recognise
    }

    // ───── screenText ─────

    func read(_ options: TextOptions, ticket: ScreenTicket) throws -> JSONValue {
        let start = clock()
        let first = try looks.sight(options.display, ticket: ticket), display = first.feed.display
        let region = try options.region.map { try Self.pixels($0, display, first.glance) }
        let (glance, complete) = try settle(first, region, until: start + options.timeoutMs, ticket)
        let place = Self.place(display, glance)
        let lines = first.feed.page.lines(in: region).map { line -> JSONValue in
            var fields: [String: JSONValue] = ["text": .string(line.text), "bounds": Self.box(place(line.bounds)), "confidence": .number((line.confidence * 100).rounded() / 100)]
            if !line.breaks.isEmpty { fields["words"] = .array(line.words.map { .object(["text": .string($0.text), "bounds": Self.box(place($0.bounds))]) }) }
            return .object(fields)
        }
        return .object(["seq": .number(Double(glance.shot.seq)), "at": .number(glance.shot.at.rounded()), "display": display.json, "complete": .bool(complete),
                        "tookMs": .number(((clock() - start) * 10).rounded() / 10), "lines": .array(lines)])
    }

    /// 看完一眼，在后台把整块屏的字认起来。
    func prepare(_ feed: LookFeed) { want(.init(region: nil, until: clock() + Self.afterMs), feed) }

    /// 等这一块认全，或者到点；到点还没认全的留给后台接着认。返回最后对的那一帧。
    private func settle(_ first: ScreenLooks.Sight, _ region: PixelRect?, until deadline: Double, _ ticket: ScreenTicket) throws -> (LookFeed.Glance, complete: Bool) {
        let feed = first.feed, page = feed.page
        var glance = first.glance
        let forget = ticket.onCancel { page.wake() }
        defer { forget() }
        while true {
            try ticket.check()
            page.look(glance, now: clock())
            let now = clock(), state = page.isSettled(region, now: now)
            if state.settled { return (glance, true) }
            want(.init(region: region, until: deadline + Self.afterMs), feed)
            guard now < deadline else { return (glance, false) }
            try page.wait(since: state.news, until: deadline)
            // 等的工夫画面可能又变了：给出去的要和现在的对得上。流断了的等它重开；被叫停的不能自己又开起来。
            if let next = feed.current() { glance = next } else {
                guard feed.isRunning, let next = try? looks.sight(on: feed.display, ticket: ticket), next.feed === feed else {
                    try ticket.check()
                    throw NativeFailure(code: "NATIVE_CANCELLED", message: "The screen capture was stopped while reading")
                }
                glance = next.glance
            }
        }
    }

    // ───── 后台认 ─────

    private func want(_ goal: ReadPage.Goal, _ feed: LookFeed) {
        if feed.page.want(goal) { queue.async { [self] in step(feed) } }
    }

    /// 认一块，再排到队尾去：两块屏轮着来。
    private func step(_ feed: LookFeed) {
        let page = feed.page, now = clock()
        guard let glance = feed.current() else { return page.forget() }
        page.look(glance, now: now)
        switch page.next(frame: glance.frame, now: now) {
        case .done: return
        case .old: break
        case .wait(let until): return queue.asyncAfter(deadline: .now() + max(1, until - now) / 1000) { [self] in step(feed) }
        case .read(let open, let cells, let turn):
            guard let job = crop(glance, open, cells, turn, feed) else { return page.fail(NativeFailure(code: "CAPTURE_FAILED", message: "Cannot read the captured screen picture")) }
            do { page.file(try recognise(job.crop), tile: job.crop.tile, from: cells, turn: turn, bounds: job.bounds) } catch {
                return page.fail(error as? NativeFailure ?? NativeFailure(code: "TEXT_FAILED", message: "The text on the screen could not be read: \(error.localizedDescription)"))
            }
        }
        queue.async { [self] in step(feed) }
    }

    /// 把要认的那一块抄出来，抄完就放开这一帧：认一块要一百来毫秒，攥着它系统会没有空的可画。
    private func crop(_ glance: LookFeed.Glance, _ open: [Bool], _ cells: InkCells, _ turn: Int, _ feed: LookFeed) -> (crop: ReadCrop, bounds: PixelRect)? {
        let scale = Double(CVPixelBufferGetWidth(glance.pixels)) / feed.display.frame.width
        return glance.withView { view in
            feed.page.tile(turn: turn) { ReadPlan.tiles(open, cells, in: view, scale: scale) }.map { (ReadCrop($0, from: view, scale: scale), view.bounds) }
        } ?? nil
    }

    // ───── 给 locateText ─────

    /// 这一块在现在这一帧里已经全认过了，就把现成的给出来；没有是 nil，照旧自己去认。
    func ready(_ box: CGRect, on display: LookDisplay, _ desk: DeskSnapshot, ticket: ScreenTicket) -> [TextLine]? {
        guard looks.hasText(display), let sight = try? looks.sight(on: display, desk, ticket: ticket), let region = try? Self.pixels(box, display, sight.glance) else { return nil }
        let page = sight.feed.page
        page.look(sight.glance, now: clock())
        guard page.isSettled(region, now: clock()).settled else { return nil }
        let place = Self.place(display, sight.glance)
        return page.lines(in: region).map { line in TextLine(text: line.text, bounds: place(line.bounds)) { line.part($0).map(place) } }
    }

    // ───── shapesAt ─────

    func shapes(_ options: ShapeOptions, ticket: ScreenTicket) throws -> JSONValue {
        let start = clock(), sight = try looks.sight(at: options.point, ticket: ticket), display = sight.feed.display
        let reach = options.radius + ScreenShapes.glyphMost
        let region = try Self.pixels(CGRect(origin: options.point, size: .zero).insetBy(dx: -reach, dy: -reach), display, sight.glance)
        let (glance, known) = try settle(sight, region, until: start + options.timeoutMs, ticket)
        let place = Self.place(display, glance), scale = Double(CVPixelBufferGetWidth(glance.pixels)) / display.frame.width
        let texts = sight.feed.page.lines(in: region).flatMap(\.solid)
        guard let shapes = glance.withView({ view in
            ScreenShapes.near(x: (options.point.x - display.frame.minX) * scale, y: (options.point.y - display.frame.minY) * scale, radius: options.radius, scale: scale, in: view, texts: texts)
        }) else { throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot read the captured screen picture") }
        return .object(["seq": .number(Double(glance.shot.seq)), "at": .number(glance.shot.at.rounded()), "textKnown": .bool(known), "tookMs": .number(((clock() - start) * 10).rounded() / 10),
                        "shapes": .array(shapes.map { .object(["kind": .string($0.kind.rawValue), "bounds": Self.box(place($0.bounds.rect)), "distance": .number(($0.distance / scale * 10).rounded() / 10)]) })])
    }

    // ───── 坐标 ─────

    /// 全局屏幕点的一块在画面上是哪些像素。
    static func pixels(_ rect: CGRect, _ display: LookDisplay, _ glance: LookFeed.Glance) throws -> PixelRect {
        let crop = try ScreenLooks.crop(rect, display, pixels: (CVPixelBufferGetWidth(glance.pixels), CVPixelBufferGetHeight(glance.pixels)))
        return PixelRect(x: crop.x, y: crop.y, width: crop.width, height: crop.height)
    }

    static func place(_ display: LookDisplay, _ glance: LookFeed.Glance) -> @Sendable (CGRect) -> CGRect {
        let across = display.frame.width / Double(CVPixelBufferGetWidth(glance.pixels)), down = display.frame.height / Double(CVPixelBufferGetHeight(glance.pixels)), origin = display.frame.origin
        return { CGRect(x: origin.x + $0.minX * across, y: origin.y + $0.minY * down, width: $0.width * across, height: $0.height * down) }
    }

    static func box(_ rect: CGRect) -> JSONValue { .array([rect.minX, rect.minY, rect.width, rect.height].map { .number(($0 * 10).rounded() / 10) }) }
}
