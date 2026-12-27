// `lookScreen` 和 `stopScreen`：挑哪块屏、排除谁、把看到的一眼编成回复；`screenInput` 的落点核对也到这里来问。
// 不等画面时整个调用十毫秒上下：编 JPEG 占大头，问桌面和它同时做。
import CoreGraphics
import CoreVideo
import Foundation

struct LookOptions: Sendable, Equatable {
    enum Display: Sendable, Equatable { case front, cursor, main, id(UInt32) }
    struct Image: Sendable, Equatable {
        /// 只要这一块，全局屏幕点。
        var region: CGRect?
        var maxLongSide = 1600
        var quality = 0.6
    }
    struct Trail: Sendable, Equatable {
        var max = 3
        var maxLongSide = 640
        var quality = 0.5
    }
    var display = Display.front
    var image: Image? = Image()
    var wish = LookWish()
    var since: Int?
    var trail: Trail?
    var excludeWindowIDs: Set<UInt32> = []
    var excludeBundleIDs: Set<String> = []
    /// 顺便在后台把这一眼里的字认起来，等会儿 `screenText` 来要就有。
    var text = false

    init() {}

    init(_ params: RequestParameters) throws {
        display = try Self.display(params)
        switch params.values["image"] {
        case nil, .bool(true)?: break
        case .bool(false)?, .null?: image = nil
        case .object(let fields)?: image = try Self.image(fields)
        default: throw RequestParameters.invalid("image must be false or an object")
        }
        if params.contains("after") { wish.after = try params.number("after") }
        if params.contains("quietMs") { wish.quietMs = try params.within("quietMs", 0...60000) }
        if params.contains("timeoutMs") { wish.timeoutMs = try params.within("timeoutMs", 0...60000) }
        if params.contains("since") { since = try params.integer("since", in: 0...Int(Int32.max)) }
        switch params.values["trail"] {
        case nil, .bool(false)?, .null?: break
        case .object(let fields)?: trail = try Self.trail(fields)
        default: throw RequestParameters.invalid("trail must be an object")
        }
        excludeWindowIDs = Set(try Self.windowIDs(params, "excludeWindowIds"))
        if params.contains("excludeBundleIds") { excludeBundleIDs = Set(try params.strings("excludeBundleIds")) }
        text = try params.optionalBoolean("text") ?? false
    }

    /// 哪块屏。没给是最前面那个窗口在的那块。
    static func display(_ params: RequestParameters) throws -> Display {
        switch params.values["display"] {
        case nil, .string("front")?: return .front
        case .string("cursor")?: return .cursor
        case .string("main")?: return .main
        case .number?: return .id(UInt32(try params.integer("display", in: 1...Int(UInt32.max))))
        default: throw RequestParameters.invalid("display must be front, cursor, main or a display id")
        }
    }

    /// 窗口编号平时是十进制字符串；数字也收。
    static func windowIDs(_ params: RequestParameters, _ key: String) throws -> [UInt32] {
        guard let raw = params.values[key] else { return [] }
        guard case .array(let items) = raw, items.count <= 256 else { throw RequestParameters.invalid("\(key) must be an array of window ids") }
        return try items.map { item in
            let id: UInt32? = item.string.flatMap { UInt32($0) } ?? item.number.flatMap { UInt32(exactly: $0) }
            guard let id, id > 0 else { throw RequestParameters.invalid("\(key) must contain window ids") }
            return id
        }
    }

    static func rect(_ value: JSONValue?, _ key: String) throws -> CGRect? {
        guard let value, value != .null else { return nil }
        guard case .array(let items) = value, items.count == 4 else { throw RequestParameters.invalid("\(key) must be [x, y, width, height]") }
        let numbers = items.compactMap(\.number).filter(\.isFinite)
        guard numbers.count == 4, numbers[2] > 0, numbers[3] > 0 else { throw RequestParameters.invalid("\(key) must be [x, y, width, height]") }
        return CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3])
    }

    private static func image(_ fields: [String: JSONValue]) throws -> Image {
        guard Set(fields.keys).isSubset(of: ["region", "maxLongSide", "quality"]) else { throw RequestParameters.invalid("Unknown image option") }
        var image = Image()
        image.region = try rect(fields["region"], "image.region")
        if let value = fields["maxLongSide"] { image.maxLongSide = try side(value, "image.maxLongSide") }
        if let value = fields["quality"] { image.quality = try quality(value, "image.quality") }
        return image
    }

    private static func trail(_ fields: [String: JSONValue]) throws -> Trail {
        guard Set(fields.keys).isSubset(of: ["max", "maxLongSide", "quality"]) else { throw RequestParameters.invalid("Unknown trail option") }
        var trail = Trail()
        if let value = fields["max"] {
            guard let number = value.number, let count = Int(exactly: number), (1...5).contains(count) else { throw RequestParameters.invalid("trail.max must be within 1...5") }
            trail.max = count
        }
        if let value = fields["maxLongSide"] { trail.maxLongSide = try side(value, "trail.maxLongSide") }
        if let value = fields["quality"] { trail.quality = try quality(value, "trail.quality") }
        return trail
    }

    private static func side(_ value: JSONValue, _ key: String) throws -> Int {
        guard let number = value.number, let side = Int(exactly: number), (16...8192).contains(side) else { throw RequestParameters.invalid("\(key) must be within 16...8192") }
        return side
    }

    private static func quality(_ value: JSONValue, _ key: String) throws -> Double {
        guard let number = value.number, number > 0, number <= 1 else { throw RequestParameters.invalid("\(key) must be within 0...1") }
        return number
    }
}

/// 动手之前要核对的：落点周围和模型看的那一张一不一样。
struct LookExpectation: Sendable, Equatable {
    var seq: Int
    /// 不给就是落点。
    var point: CGPoint?
    /// 点。
    var radius = 28.0
    var tolerance = 0.25
}

final class ScreenLooks: @unchecked Sendable {
    /// 没人看多久就停。
    static let idleMs = 60_000.0

    private let desktop: ScreenDesktop
    private let open: LookFeed.Open
    private let clock: @Sendable () -> Double
    private let locked: @Sendable () -> Bool?
    private let idleMs: Double
    private let lock = NSLock()
    private var feeds: [UInt32: LookFeed] = [:]
    private let sequence = LookSequence()
    /// 看过的连接。都走了就停，不等那一分钟：屏幕上的录屏标记该灭了。
    private var viewers: Set<UUID> = []
    /// 外壳的进程，从 `excludeWindowIds` 认出来的。`elementAt` 和落点的应用名单也不该算上它们。
    private var shell: Set<Int32> = []
    /// 上一次看的时候说了不进画面的应用。自己拿画面来认字时照样不看它们。
    private var kept: Set<String> = []
    private var idleTimer: DispatchSourceTimer?

    init(desktop: ScreenDesktop = .system, open: @escaping LookFeed.Open = ScreenLookSource.open,
         clock: @escaping @Sendable () -> Double = { EventClock.epochMilliseconds() },
         locked: @escaping @Sendable () -> Bool? = { NativePlatform.sessionLocked() }, idleMs: Double = ScreenLooks.idleMs) {
        self.desktop = desktop
        self.open = open
        self.clock = clock
        self.locked = locked
        self.idleMs = idleMs
    }

    deinit { idleTimer?.cancel() }

    var shellProcesses: Set<Int32> { lock.withLock { shell } }
    /// 不进画面的应用。它们的控件也不该读出来：密码管理器里的字，看不见画面也一样是漏。
    var hiddenBundles: Set<String> { lock.withLock { kept } }

    // ───── lookScreen ─────

    /// `seen`：看到了就叫一声，不等图编好。
    func look(_ options: LookOptions, ticket: ScreenTicket, seen: (LookFeed) -> Void = { _ in }) throws -> JSONValue {
        try ticket.check()
        // 锁着屏的时候流不出新帧，手头那张是锁屏以前的，不能当成现在的样子交出去。
        try NativePlatform.requireUnlocked(locked())
        let desk = desktop.snapshot()
        let shell = noteShell(options.excludeWindowIDs)
        lock.withLock { kept = options.excludeBundleIDs }
        let display = try pick(options.display, desk, shell)
        if let region = options.image?.region {
            // 先查一遍：整块在屏外的，不必等画面就能说。
            _ = try Self.crop(region, display, pixels: (Int(display.frame.width * display.scale), Int(display.frame.height * display.scale)))
        }
        let feed = self.feed(display, viewer: ticket.connectionID)
        let asked = clock()
        let glance = try feed.look(options.wish, since: options.since, trail: options.trail?.max ?? 0,
                                   excluding: intruders(options.excludeBundleIDs, desk.windows, shell), showing: options.image != nil, ticket: ticket)
        seen(feed)
        // 等了一会儿的，桌面可能已经换了样；没等的，刚才问到的就是现在的。
        let known = clock() - asked > 8 ? nil : desk
        let jobs = ScreenJobs(count: 2 + glance.trail.count)
        jobs.run { index in
            switch index {
            case 0: return try options.image.map { try Self.picture($0, glance, display) } ?? .null
            case 1: return self.describe(known, options, shell)
            default: return try Self.trailPicture(glance.trail[index - 2], options.trail ?? LookOptions.Trail())
            }
        }
        let results = try jobs.results()
        var reply = results[1].object ?? [:]
        reply["seq"] = .number(Double(glance.shot.seq))
        reply["at"] = .number(glance.shot.at.rounded())
        reply["fresh"] = .bool(glance.fresh)
        reply["quiet"] = .bool(glance.quiet)
        reply["display"] = display.json
        reply["image"] = results[0]
        reply["changed"] = glance.change.map { Self.changed($0, glance.shot.picture, display) } ?? .null
        reply["trail"] = .array(Array(results.dropFirst(2)))
        return .object(reply)
    }

    private func pick(_ choice: LookOptions.Display, _ desk: DeskSnapshot, _ shell: Set<Int32>) throws -> LookDisplay {
        let display: LookDisplay?
        switch choice {
        case .main: display = desk.mainDisplay
        case .cursor: display = desk.display(at: desk.cursor) ?? desk.mainDisplay
        case .id(let id): display = desk.displays.first { $0.id == id }
        case .front: display = desk.front(excluding: shell.union(desktop.guardians(desk))).flatMap { desk.display(of: $0.frame) } ?? desk.display(at: desk.cursor) ?? desk.mainDisplay
        }
        guard let display else { throw NativeFailure(code: "DISPLAY_UNAVAILABLE", message: "The requested display is not available") }
        return display
    }

    /// 屏幕上有窗口、又不能进画面的进程。
    private func intruders(_ bundles: Set<String>, _ windows: [DeskWindow], _ shell: Set<Int32>) -> LookFeed.Intruders {
        var result = LookFeed.Intruders(), known: [Int32: Bool] = [:]
        for window in windows {
            let isOut = known[window.pid] ?? (shell.contains(window.pid) || (!bundles.isEmpty && desktop.application(window.pid).bundleID.map(bundles.contains) == true))
            known[window.pid] = isOut
            guard isOut else { continue }
            result.all.insert(window.pid)
            if !window.protected { result.bare.insert(window.pid) }
        }
        return result
    }

    /// 每来一帧问一次，照上一次看的时候给的名单。外壳一直是那一个进程，开流的时候就排除了，这里不问。
    private func intruders() -> LookFeed.Intruders {
        let bundles = hiddenBundles
        return bundles.isEmpty ? LookFeed.Intruders() : intruders(bundles, desktop.windows(), [])
    }

    /// 不该看、正在运行的，有没有窗口都算。密码管理器多半一直在后台：开流的时候就排除，它的窗口出来时不用再换。
    private func background() -> Set<Int32> { Set(hiddenBundles.flatMap { desktop.running($0) }) }

    private func noteShell(_ windowIDs: Set<UInt32>) -> Set<Int32> {
        let owners = Set(windowIDs.compactMap { desktop.owner($0) })
        return lock.withLock {
            // 气泡关了、换了一个，编号就变了；进程还是那个，记着不放。
            if !owners.isEmpty { shell = owners }
            return shell
        }
    }

    private func describe(_ known: DeskSnapshot?, _ options: LookOptions, _ shell: Set<Int32>) -> JSONValue {
        let desk = known ?? desktop.snapshot()
        let dialogs = desktop.systemDialogs(desk)
        let aside = shell.union(desktop.guardians(desk))
        let frontWindow = desk.front(excluding: aside)
        var front: JSONValue = .null
        /// 不进画面的应用，标题也不该漏出去；位置要说：画面上那里看着是别的东西，点下去却是它。
        func masked(_ fields: [String: JSONValue]) -> [String: JSONValue] {
            guard let bundleID = fields["bundleId"]?.string, options.excludeBundleIDs.contains(bundleID) else { return fields }
            return fields.merging(["title": .string(""), "hidden": .bool(true)]) { $1 }
        }
        // 键盘不在它那儿（系统弹窗、外壳抢走了）：要按键、打字，得先把它拿回来。
        if let frontWindow { front = .object(masked(desktop.json(frontWindow)).merging(["active": .bool(desk.frontPID == frontWindow.pid)]) { $1 }) }
        else if let pid = desk.frontPID, !aside.contains(pid) {
            // 应用在最前面但没有窗口（访达只剩桌面）：说清楚是谁，窗口那几样空着。
            let application = desktop.application(pid)
            front = .object(["pid": .number(Double(pid)), "bundleId": application.bundleID.map(JSONValue.string) ?? .null,
                             "name": .string(application.name ?? ""), "windowId": .null, "title": .string(""),
                             "x": .number(0), "y": .number(0), "width": .number(0), "height": .number(0)])
        }
        func listed(_ window: DeskWindow) -> JSONValue {
            var fields = masked(desktop.json(window))
            fields["displayId"] = desk.display(of: window.frame).map { .number(Double($0.id)) } ?? .null
            return .object(fields)
        }
        var reply: [String: JSONValue] = ["displays": .array(desk.displays.map(\.listing)), "cursor": Self.point(desk.cursor), "front": front,
                                          "windows": .array(desk.visible(excluding: aside).map(listed))]
        if !dialogs.isEmpty { reply["systemDialogs"] = .array(dialogs.map(listed)) }
        return .object(reply)
    }

    static func point(_ point: CGPoint) -> JSONValue { .object(["x": .number(point.x), "y": .number(point.y)]) }

    // ───── 图 ─────

    /// 全局屏幕点的一块对应哪些像素。往外取整，免得边上的字缺一条；超出这块屏的裁掉。
    static func crop(_ region: CGRect, _ display: LookDisplay, pixels: (width: Int, height: Int)) throws -> LookCrop {
        let inside = region.intersection(display.frame)
        guard !inside.isNull, inside.width > 0, inside.height > 0 else {
            throw NativeFailure(code: "INVALID_PARAMS", message: "The region is outside the display", details: ["display": display.json])
        }
        let across = Double(pixels.width) / display.frame.width, down = Double(pixels.height) / display.frame.height
        let left = max(0, Int(((inside.minX - display.frame.minX) * across).rounded(.down))), top = max(0, Int(((inside.minY - display.frame.minY) * down).rounded(.down)))
        let right = min(pixels.width, Int(((inside.maxX - display.frame.minX) * across).rounded(.up)))
        let bottom = min(pixels.height, Int(((inside.maxY - display.frame.minY) * down).rounded(.up)))
        return LookCrop(x: min(left, pixels.width - 1), y: min(top, pixels.height - 1), width: max(1, right - left), height: max(1, bottom - top))
    }

    private static func picture(_ options: LookOptions.Image, _ glance: LookFeed.Glance, _ display: LookDisplay) throws -> JSONValue {
        let size = (width: CVPixelBufferGetWidth(glance.pixels), height: CVPixelBufferGetHeight(glance.pixels))
        let crop = try options.region.map { try Self.crop($0, display, pixels: size) } ?? LookCrop(x: 0, y: 0, width: size.width, height: size.height)
        let jpeg = try LookPixels.jpeg(glance.pixels, crop: crop, maxLongSide: options.maxLongSide, quality: options.quality)
        var fields: [String: JSONValue] = ["data": .string(jpeg.data.base64EncodedString()), "width": .number(Double(jpeg.width)),
                                           "height": .number(Double(jpeg.height)), "mime": .string("image/jpeg")]
        if options.region != nil {
            let across = display.frame.width / Double(size.width), down = display.frame.height / Double(size.height)
            let actual: [Double] = [display.frame.minX + Double(crop.x) * across, display.frame.minY + Double(crop.y) * down,
                                    Double(crop.width) * across, Double(crop.height) * down]
            fields["region"] = .array(actual.map { .number($0) })
        }
        return .object(fields)
    }

    private static func trailPicture(_ shot: LookShot, _ options: LookOptions.Trail) throws -> JSONValue {
        let jpeg = try LookPixels.jpeg(shot.picture, maxLongSide: options.maxLongSide, quality: options.quality)
        return .object(["seq": .number(Double(shot.seq)), "at": .number(shot.at.rounded()), "data": .string(jpeg.data.base64EncodedString()),
                        "width": .number(Double(jpeg.width)), "height": .number(Double(jpeg.height)), "mime": .string("image/jpeg")])
    }

    /// 变了多少、变了的那一块、分成哪几处（全局屏幕点）。没变时 `box` 的宽高是 0，`parts` 是空的。
    static func changed(_ change: LookChange, _ picture: LookPicture, _ display: LookDisplay) -> JSONValue {
        let across = display.frame.width / Double(picture.width), down = display.frame.height / Double(picture.height)
        func place(_ box: CGRect) -> JSONValue {
            .array([(display.frame.minX + box.minX * across).rounded(.down), (display.frame.minY + box.minY * down).rounded(.down),
                    (box.width * across).rounded(.up), (box.height * down).rounded(.up)].map { .number($0) })
        }
        return .object(["share": .number((change.share * 10000).rounded(.up) / 10000), "box": change.box.map(place) ?? .array([0, 0, 0, 0].map { .number($0) }),
                        "parts": .array(change.parts.map(place))])
    }

    // ───── 自己拿来看的 ─────

    /// 现在这一帧，自己拿来认字、找图形用：不编号、不交出去，用完就没了。
    struct Sight { let feed: LookFeed; let glance: LookFeed.Glance }

    func sight(_ choice: LookOptions.Display, ticket: ScreenTicket) throws -> Sight {
        try NativePlatform.requireUnlocked(locked())
        let desk = desktop.snapshot()
        return try sight(on: pick(choice, desk, shellProcesses), desk, ticket: ticket)
    }

    /// 这一点在的那块屏。
    func sight(at point: CGPoint, ticket: ScreenTicket) throws -> Sight {
        try NativePlatform.requireUnlocked(locked())
        let desk = desktop.snapshot()
        guard let display = desk.display(at: point) else { throw NativeFailure(code: "INVALID_PARAMS", message: "The point is outside every display") }
        return try sight(on: display, desk, ticket: ticket)
    }

    func sight(on display: LookDisplay, _ desk: DeskSnapshot? = nil, ticket: ScreenTicket) throws -> Sight {
        try ticket.check()
        let (shell, bundles) = lock.withLock { (self.shell, kept) }, feed = self.feed(display, viewer: ticket.connectionID)
        return Sight(feed: feed, glance: try feed.look(LookWish(), since: nil, trail: 0, excluding: intruders(bundles, desk?.windows ?? desktop.windows(), shell), handing: false, ticket: ticket))
    }

    /// 其中的一块，原始像素。
    func patch(_ box: CGRect, on display: LookDisplay, _ desk: DeskSnapshot, ticket: ScreenTicket) throws -> TextPatch {
        let glance = try sight(on: display, desk, ticket: ticket).glance
        let size = (width: CVPixelBufferGetWidth(glance.pixels), height: CVPixelBufferGetHeight(glance.pixels))
        let crop = try Self.crop(box, display, pixels: size)
        guard let bytes = LookPixels.scaled(glance.pixels, crop: crop, width: crop.width, height: crop.height) else {
            throw NativeFailure(code: "CAPTURE_FAILED", message: "Cannot read the captured screen picture")
        }
        let across = display.frame.width / Double(size.width), down = display.frame.height / Double(size.height)
        return TextPatch(width: crop.width, height: crop.height, bytes: bytes,
                         frame: CGRect(x: display.frame.minX + Double(crop.x) * across, y: display.frame.minY + Double(crop.y) * down, width: Double(crop.width) * across, height: Double(crop.height) * down))
    }

    // ───── 还是不是那个窗口 ─────

    /// 一个窗口现在的处境。
    struct Stage: Sendable {
        let window: DeskWindow
        /// 占得最多的那块屏。
        let display: UInt32?
        let isFront: Bool
        /// 同一个应用压在它上面的对话框、菜单、弹出框，和开着的系统弹窗。小的（提示条）不算。
        let over: Set<UInt32>
    }

    /// 窗口关了、藏起来了是 nil。
    func stage(of windowID: UInt32) -> Stage? {
        let desk = desktop.snapshot()
        guard let index = desk.windows.firstIndex(where: { $0.id == windowID }) else { return nil }
        let window = desk.windows[index]
        let over = desk.windows[..<index].filter { $0.pid == window.pid && $0.alpha > 0.01 && $0.frame.width >= 100 && $0.frame.height >= 60 && $0.frame.intersects(window.frame) } + desktop.systemDialogs(desk)
        return Stage(window: window, display: desk.display(of: window.frame)?.id, isFront: desk.front(excluding: shellProcesses)?.id == windowID, over: Set(over.map(\.id)))
    }

    // ───── 核对落点 ─────

    /// 落点周围和模型看的那一张不一样了就抛 `LOOK_CHANGED`。认不得那个编号也抛：说不准就当变了。
    func verify(_ expectation: LookExpectation, at landing: CGPoint) throws {
        let feeds = lock.withLock { Array(self.feeds.values) }
        let difference = feeds.first { $0.knows(expectation.seq) }?.difference(from: expectation.seq, at: expectation.point ?? landing, radius: expectation.radius)
        if let difference, difference <= expectation.tolerance { return }
        throw NativeFailure(code: "LOOK_CHANGED", message: difference == nil ? "The picture this input was planned on is no longer known; look again" : "The screen around the target changed; look again",
                            details: ["difference": difference.map { .number(($0 * 1000).rounded() / 1000) } ?? .null, "seq": .number(Double(expectation.seq))])
    }

    // ───── 开和停 ─────

    private func feed(_ display: LookDisplay, viewer: UUID) -> LookFeed {
        lock.lock()
        defer { lock.unlock() }
        viewers.insert(viewer)
        startIdleTimer()
        if let feed = feeds[display.id] {
            if feed.display == display { return feed }
            // 换了分辨率、挪了位置：从头来。
            feed.stop()
        }
        let feed = LookFeed(display: display, open: { [weak self, open] in try await open($0, $1.union(self?.background() ?? [])) }, clock: clock, nextSeq: { [sequence] in sequence.next() },
                            intruders: { [weak self] in self?.intruders() ?? LookFeed.Intruders() })
        feeds[display.id] = feed
        return feed
    }

    func stop() {
        let stopping = lock.withLock { () -> [LookFeed] in
            defer { feeds.removeAll(); viewers.removeAll(); idleTimer?.cancel(); idleTimer = nil }
            return Array(feeds.values)
        }
        for feed in stopping { feed.stop() }
    }

    /// 连接断了。它是最后一个在看的就停。
    func forget(_ connection: UUID) {
        let last = lock.withLock { viewers.remove(connection) != nil && viewers.isEmpty }
        if last { stop() }
    }

    var isRunning: Bool { lock.withLock { Array(feeds.values) }.contains { $0.isRunning } }

    /// 记得这个编号的那块屏。
    func feed(knowing seq: Int) -> LookFeed? { lock.withLock { Array(feeds.values) }.first { $0.knows(seq) } }

    /// 这块屏的字认过没有。没认过就不必为了问一句去把整帧对一遍。
    func hasText(_ display: LookDisplay) -> Bool { lock.withLock { feeds[display.id] }.map { !$0.page.isBlank } ?? false }

    private func startIdleTimer() {
        guard idleTimer == nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
        let period = max(0.05, min(5, idleMs / 1000 / 4))
        timer.schedule(deadline: .now() + period, repeating: period, leeway: .milliseconds(100))
        timer.setEventHandler { [weak self] in self?.stopIdle() }
        idleTimer = timer
        timer.resume()
    }

    private func stopIdle() {
        let running = lock.withLock { feeds }
        for (id, feed) in running where feed.stopIfIdle(after: idleMs) {
            lock.withLock { if feeds[id] === feed { feeds.removeValue(forKey: id) } }
        }
        lock.withLock { if feeds.isEmpty { idleTimer?.cancel(); idleTimer = nil } }
    }
}

/// 画面的编号。所有屏共用，停了再开也接着往下数：旧编号绝不会指到新画面上。
/// 单独一把锁：取号的时候正握着某块屏的锁，不能再去等总管的。
final class LookSequence: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func next() -> Int { lock.withLock { value += 1; return value } }
}

/// 几件互不相干的活同时做，都做完再往下走。
final class ScreenJobs: @unchecked Sendable {
    private let lock = NSLock()
    private var done: [Result<JSONValue, any Error>?]
    private let count: Int

    init(count: Int) {
        self.count = count
        done = Array(repeating: nil, count: count)
    }

    func run(_ body: @Sendable (Int) throws -> JSONValue) {
        DispatchQueue.concurrentPerform(iterations: count) { index in
            let result = Result { try body(index) }
            lock.withLock { done[index] = result }
        }
    }

    func results() throws -> [JSONValue] {
        try lock.withLock { try done.map { try $0?.get() ?? .null } }
    }
}
