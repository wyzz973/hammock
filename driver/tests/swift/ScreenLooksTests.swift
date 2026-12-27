// `lookScreen` 从头到尾：开流、等画面、断了重开、换屏、不该看的应用、凑近看、停。
// 画面源是假的，画面是合成的，桌面也是假的：不采真实屏幕，不碰窗口服务器。
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import Testing
@testable import HammockDriver

/// 假的画面源：测试说什么时候来一帧、什么时候断。
private final class FakeSource: LookSource, @unchecked Sendable {
    let display: LookDisplay
    let excluded: Set<Int32>
    private let lock = NSLock()
    private var deliver: (@Sendable (LookFrame) -> Void)?
    private var ended: (@Sendable (NativeFailure) -> Void)?
    private(set) var stopped = false
    private(set) var paces: [Bool] = []
    private let first: LookFrame?

    init(_ display: LookDisplay, excluded: Set<Int32>, first: LookFrame?) {
        self.display = display
        self.excluded = excluded
        self.first = first
    }

    func start(deliver: @escaping @Sendable (LookFrame) -> Void, ended: @escaping @Sendable (NativeFailure) -> Void) async throws {
        lock.withLock { self.deliver = deliver; self.ended = ended }
        if let first { deliver(first) }
    }

    func stop() { lock.withLock { stopped = true; deliver = nil; ended = nil } }
    func hurry(_ on: Bool) { lock.withLock { paces.append(on) } }
    func push(_ pixels: CVPixelBuffer, at: Double = EventClock.epochMilliseconds()) { lock.withLock { deliver }?(LookFrame(pixels: pixels, at: at)) }
    func fail(_ code: String = "CAPTURE_FAILED") { lock.withLock { ended }?(NativeFailure(code: code, message: "broken")) }
}

private let left = LookDisplay(id: 1, frame: CGRect(x: 0, y: 0, width: 300, height: 200), scale: 2, main: true, builtin: true)
private let right = LookDisplay(id: 2, frame: CGRect(x: 300, y: -50, width: 400, height: 250), scale: 1)

private func now() -> Double { EventClock.epochMilliseconds() }

/// 一块屏大小的画面，左上角起有个色块。
private func paint(_ display: LookDisplay, block: CGRect? = nil) throws -> CVPixelBuffer {
    let width = Int(display.frame.width * display.scale), height = Int(display.frame.height * display.scale)
    return try lookPixels(width: width, height: height) { canvas in
        if let block { canvas.fill(Int(block.minX), Int(block.minY), Int(block.width), Int(block.height), (200, 30, 30)) }
    }
}

private final class Bench: @unchecked Sendable {
    private let lock = NSLock()
    private(set) var sources: [FakeSource] = []
    var windows: [DeskWindow] = [DeskWindow(id: 10, pid: 100, owner: "备忘录", title: "清单", frame: CGRect(x: 20, y: 20, width: 200, height: 150))]
    var front: Int32? = 100
    var cursor = CGPoint(x: 50, y: 50)
    var locked = false
    var bundles: [Int32: String] = [100: "com.example.notes", 200: "com.example.secrets", 900: "com.example.shell"]
    var owners: [UInt32: Int32] = [:]
    /// 开着、但没有窗口的应用。
    var background: [String: [Int32]] = [:]
    /// 开流时先给的那一帧；nil 是一直不来。
    var first: (LookDisplay) throws -> CVPixelBuffer? = { try paint($0) }
    /// 开第几次流时报错。
    var refuses: [Int: NativeFailure] = [:]
    /// 这些进程怎么也排除不掉。
    var stubborn: Set<Int32> = []
    let ticket = ScreenTicket()
    private(set) var looks: ScreenLooks!

    init(idleMs: Double = 60_000) {
        let desktop = ScreenDesktop(displays: { [left, right] }, cursor: { [unowned self] in cursor }, frontPID: { [unowned self] in front },
                                    windows: { [unowned self] in windows }, application: { [unowned self] in DeskApplication(bundleID: bundles[$0], name: nil) },
                                    owner: { [unowned self] id in owners[id] ?? windows.first { $0.id == id }?.pid }, running: { [unowned self] in background[$0] ?? [] })
        looks = ScreenLooks(desktop: desktop, open: { [unowned self] in try opened($0, $1) }, locked: { [unowned self] in locked }, idleMs: idleMs)
    }

    private func opened(_ display: LookDisplay, _ excluding: Set<Int32>) throws -> FakeSource {
        try lock.withLock {
            if let failure = refuses[sources.count + 1] {
                sources.append(FakeSource(display, excluded: [], first: nil))
                throw failure
            }
            let source = FakeSource(display, excluded: excluding.subtracting(stubborn), first: try first(display).map { LookFrame(pixels: $0, at: now()) })
            sources.append(source)
            return source
        }
    }

    var last: FakeSource { lock.withLock { sources.last! } }
    var opens: Int { lock.withLock { sources.count } }

    @discardableResult
    func look(_ params: String = "{}", ticket: ScreenTicket? = nil) throws -> JSONValue {
        let request = try NativeRequest(data: Data(#"{"id":"1","method":"lookScreen","params":\#(params)}"#.utf8))
        return try looks.look(LookOptions(RequestParameters(request)), ticket: ticket ?? self.ticket)
    }

    func failure(_ params: String = "{}", ticket: ScreenTicket? = nil) -> NativeFailure? {
        do { try look(params, ticket: ticket); return nil } catch { return error as? NativeFailure }
    }

    /// 过一会儿在别的线程上做一件事。
    func later(_ milliseconds: Double, _ action: @escaping @Sendable () -> Void) {
        DispatchQueue.global(qos: .userInteractive).asyncAfter(deadline: .now() + milliseconds / 1000, execute: action)
    }
}

private func jpegSize(_ image: JSONValue) throws -> (width: Int, height: Int) {
    let data = try #require(image["data"].string.flatMap { Data(base64Encoded: $0) })
    let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
    let decoded = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
    return (decoded.width, decoded.height)
}

private struct Shared<Value>: @unchecked Sendable { let value: Value }

// ───── 第一眼 ─────

@Test func theFirstLookOpensTheStreamAndDescribesTheDesktop() throws {
    let bench = Bench()
    let reply = try bench.look()
    #expect(bench.opens == 1 && reply["seq"].number == 1)
    #expect(reply["display"] == .object(["id": .number(1), "x": .number(0), "y": .number(0), "width": .number(300), "height": .number(200), "scale": .number(2)]))
    guard case .array(let displays) = reply["displays"] else { Issue.record("没有 displays"); return }
    #expect(displays.count == 2 && displays[0]["main"] == .bool(true) && displays[1]["main"] == .bool(false) && displays[0]["builtin"] == .bool(true))
    #expect(reply["cursor"] == .object(["x": .number(50), "y": .number(50)]))
    #expect(reply["front"]["windowId"] == .string("10") && reply["front"]["bundleId"] == .string("com.example.notes") && reply["front"]["title"] == .string("清单"))
    guard case .array(let windows) = reply["windows"] else { Issue.record("没有 windows"); return }
    #expect(windows.count == 1 && windows[0]["displayId"].number == 1 && windows[0]["name"] == .string("备忘录"))
    // 不放大：屏是 600 × 400 像素，图就是这么大。
    #expect(try jpegSize(reply["image"]) == (600, 400))
    #expect(reply["image"]["width"].number == 600 && reply["image"]["mime"] == .string("image/jpeg") && reply["image"]["region"] == .null)
    #expect(reply["changed"] == .null && reply["trail"] == .array([]) && reply["fresh"] == .bool(true))
}

@Test func aSecondLookReusesTheStreamAndTheNumberWhenNothingMoved() throws {
    let bench = Bench()
    let first = try bench.look(#"{"image":false}"#)
    let second = try bench.look(#"{"image":{"maxLongSide":120},"since":1}"#)
    #expect(bench.opens == 1 && first["image"] == .null)
    #expect(second["seq"] == first["seq"])
    #expect(second["changed"] == .object(["share": .number(0), "box": .array([0, 0, 0, 0].map { .number($0) }), "parts": .array([])]))
    #expect(try jpegSize(second["image"]) == (120, 80))
}

// ───── 等 ─────

@Test func waitingForAfterReturnsAsSoonAsANewPictureComes() throws {
    let bench = Bench()
    try bench.look(#"{"image":false}"#)
    let after = now()
    let moved = Shared(value: try paint(left, block: CGRect(x: 100, y: 100, width: 200, height: 100)))
    bench.later(60) { bench.last.push(moved.value) }
    let reply = try bench.look(#"{"image":false,"after":\#(after),"timeoutMs":3000,"since":1}"#)
    #expect(now() - after < 1500)
    #expect(reply["fresh"] == .bool(true) && reply["seq"].number == 2 && reply["at"].number! >= after.rounded(.down))
    // 变了的那一块：像素 (100,100,200,100) 在两倍屏上是点 (50,50,100,50)。
    guard case .array(let box) = reply["changed"]["box"] else { Issue.record("没有 box"); return }
    let numbers = box.compactMap(\.number)
    #expect(abs(numbers[0] - 50) <= 2 && abs(numbers[1] - 50) <= 2 && abs(numbers[2] - 100) <= 4 && abs(numbers[3] - 50) <= 4)
    #expect(reply["changed"]["share"].number! > 0.05)
    // 只有一处，换算和取整都和 box 一样。
    #expect(reply["changed"]["parts"] == .array([reply["changed"]["box"]]))
}

@Test func anUnchangedScreenIsFreshOnceTheWaitIsOver() throws {
    let bench = Bench()
    try bench.look(#"{"image":false}"#)
    let after = now()
    let reply = try bench.look(#"{"image":false,"after":\#(after),"timeoutMs":150,"since":1}"#)
    #expect(now() - after >= 145)
    #expect(reply["fresh"] == .bool(true) && reply["seq"].number == 1 && reply["changed"]["share"].number == 0)
}

@Test func quietWaitsUntilTheScreenStopsMoving() throws {
    let bench = Bench()
    try bench.look(#"{"image":false}"#)
    let frames = Shared(value: try (1...4).map { try paint(left, block: CGRect(x: $0 * 60, y: 100, width: 80, height: 80)) })
    for (index, _) in frames.value.enumerated() { bench.later(40 * Double(index + 1)) { bench.last.push(frames.value[index]) } }
    let start = now()
    let reply = try bench.look(#"{"image":false,"after":\#(start),"quietMs":150,"timeoutMs":5000}"#)
    // 四帧，最后一帧在 160 毫秒左右；停够 150 毫秒才算。
    #expect(reply["seq"].number == 5 && reply["quiet"] == .bool(true) && now() - start >= 300)
}

@Test func aStopWakesALookThatIsWaiting() throws {
    let bench = Bench()
    try bench.look(#"{"image":false}"#)
    bench.later(50) { bench.ticket.cancel(CancellationLatch.stopped) }
    let start = now()
    #expect(bench.failure(#"{"after":\#(start + 60000),"timeoutMs":10000}"#)?.code == "NATIVE_STOPPED")
    #expect(now() - start < 2000)
    // 只停了这一次看，流还在。
    try bench.look(#"{"image":false}"#, ticket: ScreenTicket())
    #expect(bench.opens == 1)
}

@Test func theTrailShowsWhatHappenedInBetween() throws {
    let bench = Bench()
    try bench.look(#"{"image":false}"#)
    for step in 1...3 { bench.last.push(try paint(left, block: CGRect(x: step * 100, y: 100, width: 90, height: 90)), at: now() + Double(step * 70)) }
    let reply = try bench.look(#"{"since":1,"trail":{"max":2,"maxLongSide":60}}"#)
    guard case .array(let trail) = reply["trail"] else { Issue.record("没有 trail"); return }
    #expect(reply["seq"].number == 4 && trail.count == 2)
    #expect(trail.allSatisfy { ($0["seq"].number ?? 9) < 4 && $0["width"].number == 60 && $0["mime"] == .string("image/jpeg") })
    #expect(try jpegSize(trail[0]) == (60, 40))
    // 认不得的编号：没有可比的，也没有中间那几张。
    let unknown = try bench.look(#"{"image":false,"since":999,"trail":{}}"#)
    #expect(unknown["changed"] == .null && unknown["trail"] == .array([]))
}

// ───── 哪块屏 ─────

@Test func theDisplayFollowsTheFrontWindowTheCursorOrTheAskedOne() throws {
    let bench = Bench()
    #expect(try bench.look(#"{"image":false}"#)["display"]["id"].number == 1)
    bench.windows[0].frame = CGRect(x: 350, y: 0, width: 200, height: 150)
    #expect(try bench.look(#"{"image":false}"#)["display"]["id"].number == 2)
    #expect(try bench.look(#"{"image":false,"display":"cursor"}"#)["display"]["id"].number == 1)
    bench.cursor = CGPoint(x: 500, y: -20)
    #expect(try bench.look(#"{"image":false,"display":"cursor"}"#)["display"]["id"].number == 2)
    #expect(try bench.look(#"{"image":false,"display":"main"}"#)["display"]["id"].number == 1)
    #expect(try bench.look(#"{"image":false,"display":2}"#)["display"]["id"].number == 2)
    // 没有窗口：看鼠标在哪。
    bench.windows = []
    #expect(try bench.look(#"{"image":false}"#)["display"]["id"].number == 2)
    #expect(bench.failure(#"{"display":7}"#)?.code == "DISPLAY_UNAVAILABLE")
    #expect(bench.opens == 2)
}

@Test func aNumberFromAnotherDisplayIsNotCompared() throws {
    let bench = Bench()
    let first = try bench.look(#"{"image":false,"display":1}"#)["seq"].number!
    let other = try bench.look(#"{"image":false,"display":2,"since":\#(first)}"#)
    #expect(other["changed"] == .null && other["seq"].number! > first)
}

@Test func aResizedDisplayStartsOver() throws {
    let bench = Bench()
    let old = try bench.look(#"{"image":false}"#)["seq"].number!
    bench.first = { _ in try lookPixels(width: 800, height: 500) { _ in } }
    bench.last.push(try lookPixels(width: 800, height: 500) { _ in })
    let reply = try bench.look(#"{"image":false,"since":\#(old)}"#)
    #expect(reply["seq"].number! > old && reply["changed"] == .null)
}

// ───── 流 ─────

@Test func aBrokenStreamIsReopenedOnTheNextLook() throws {
    let bench = Bench()
    try bench.look(#"{"image":false}"#)
    bench.last.fail()
    // 断了之后手头那张不是“现在的样子”了，拿它核对落点不算数。
    #expect(throws: NativeFailure.self) { try bench.looks.verify(LookExpectation(seq: 1), at: CGPoint(x: 100, y: 100)) }
    let reply = try bench.look(#"{"image":false,"since":1}"#)
    #expect(bench.opens == 2 && reply["changed"]["share"].number == 0)
}

@Test func aStreamThatKeepsFailingGivesUpWithTheReason() throws {
    let bench = Bench()
    for index in 1...6 { bench.refuses[index] = NativeFailure(code: "CAPTURE_FAILED", message: "no") }
    #expect(bench.failure()?.code == "CAPTURE_FAILED")
    #expect(bench.opens == 3)
    let denied = Bench()
    denied.refuses[1] = ScreenLookSource.permissionDenied()
    let failure = denied.failure()
    // 没有权限再试也没用，马上说。
    #expect(failure?.code == "PERMISSION_DENIED" && denied.opens == 1)
    #expect(failure?.details?["permission"] == .string("screenRecording"))
}

@Test func aLockedScreenIsNotLookedAt() {
    let bench = Bench()
    bench.locked = true
    #expect(bench.failure()?.code == "SESSION_LOCKED" && bench.opens == 0)
}

// ───── 不该看的 ─────

@Test func theShellAndExcludedApplicationsStayOutOfThePicture() throws {
    let bench = Bench()
    bench.windows += [DeskWindow(id: 90, pid: 900, owner: "Hammock", title: "胶囊", frame: CGRect(x: 0, y: 0, width: 100, height: 40), layer: 3),
                      DeskWindow(id: 20, pid: 200, owner: "密码", title: "我的银行", frame: CGRect(x: 200, y: 100, width: 100, height: 100))]
    bench.front = 900
    let reply = try bench.look(#"{"image":false,"excludeWindowIds":["90"],"excludeBundleIds":["com.example.secrets"]}"#)
    #expect(bench.last.excluded == [200, 900])
    // 外壳被点了一下成了最前面：最前面的窗口还是它后面那个。外壳自己不列。
    #expect(reply["front"]["windowId"] == .string("10"))
    guard case .array(let windows) = reply["windows"] else { Issue.record("没有 windows"); return }
    #expect(windows.map { $0["windowId"].string } == ["10", "20"])
    #expect(windows[1]["title"] == .string("") && windows[1]["hidden"] == .bool(true) && windows[0]["hidden"] == .null)
    #expect(bench.looks.shellProcesses == [900] && bench.looks.hiddenBundles == ["com.example.secrets"])
    // 它自己在最前面时，也只说是谁，不说标题。
    bench.front = 200
    let front = try bench.look(#"{"image":false,"excludeWindowIds":["90"],"excludeBundleIds":["com.example.secrets"]}"#)["front"]
    #expect(front["windowId"] == .string("20") && front["title"] == .string("") && front["hidden"] == .bool(true))
}

@Test func anExcludedApplicationThatOpensLaterNeverGetsIntoAPicture() throws {
    let bench = Bench()
    let options = #"{"image":false,"excludeBundleIds":["com.example.secrets"],"since":1}"#
    try bench.look(options)
    #expect(bench.opens == 1)
    bench.windows.append(secret)
    // 有它的那一帧一来就不要，换一条排除了它的流。
    bench.last.push(try paint(left, block: CGRect(x: 400, y: 200, width: 200, height: 200)))
    let reply = try bench.look(options)
    #expect(bench.opens == 2 && bench.sources[0].stopped && bench.last.excluded == [200])
    #expect(reply["changed"]["share"].number == 0)
    // 怎么也排除不掉就不给看，而不是照给。
    bench.windows.append(DeskWindow(id: 21, pid: 201, owner: "密码", title: "", frame: CGRect(x: 0, y: 100, width: 100, height: 100)))
    bench.bundles[201] = "com.example.secrets"
    bench.stubborn = [201]
    #expect(bench.failure(options)?.code == "CAPTURE_FAILED")
    // 窗口自己声明了不许别人采：系统会挡住，也可能根本不列它。不能因为它开着就什么都看不了。
    bench.windows[bench.windows.count - 1].protected = true
    #expect(bench.failure(options) == nil)
}

private let secret = DeskWindow(id: 20, pid: 200, owner: "密码", title: "", frame: CGRect(x: 200, y: 100, width: 100, height: 100))

/// 点了一下，密码管理器跳出来：这一眼还在等画面停，等到的也不能有它。
@Test func anExcludedApplicationThatAppearsDuringTheWaitIsKeptOut() throws {
    let bench = Bench()
    try bench.look(#"{"image":false,"excludeBundleIds":["com.example.secrets"]}"#)
    let shown = Shared(value: try paint(left, block: CGRect(x: 400, y: 200, width: 200, height: 200)))
    bench.later(30) { bench.windows.append(secret); bench.last.push(shown.value) }
    let reply = try bench.look(#"{"image":false,"excludeBundleIds":["com.example.secrets"],"after":\#(now()),"quietMs":60,"timeoutMs":3000,"since":1,"trail":{"max":5}}"#)
    #expect(bench.opens == 2 && bench.last.excluded == [200])
    #expect(reply["changed"]["share"].number == 0 && reply["trail"] == .array([]))
}

/// 两眼之间开了又关：现在屏幕上没有它，中间那几张小图里也不能有。
@Test func watchingFrameByFrameSurvivesANewStreamButNotAStop() throws {
    let bench = Bench(), ticket = bench.ticket
    try bench.look(#"{"excludeBundleIds":["com.example.secrets"]}"#)
    let sight = try bench.looks.sight(.main, ticket: ticket), feed = sight.feed, block = try paint(left, block: CGRect(x: 100, y: 100, width: 60, height: 60)), plain = try paint(left)
    #expect(try feed.next(after: sight.glance.frame, until: 0, ticket: ticket) == nil)
    let start = now()
    #expect(try feed.next(after: sight.glance.frame, until: start + 40, ticket: ticket) == nil && now() - start >= 38)
    let pushed = Shared(value: block)
    bench.later(30) { bench.last.push(pushed.value) }
    let second = try #require(try feed.next(after: sight.glance.frame, until: now() + 5000, ticket: ticket))
    #expect(second.frame == sight.glance.frame + 1)
    // 盯着的时候冒出来一个不该看的：换一条流，还是看得勤。
    feed.hurry(true)
    #expect(bench.last.paces == [true])
    bench.windows.insert(DeskWindow(id: 20, pid: 200, owner: "密码", title: "密码本", frame: CGRect(x: 30, y: 30, width: 100, height: 100)), at: 0)
    bench.last.push(plain)
    let third = try #require(try feed.next(after: second.frame, until: now() + 5000, ticket: ticket))
    #expect(bench.opens == 2 && bench.last.excluded.contains(200) && bench.last.paces == [true])
    // 叫停过，就不自己又开起来；流断了，也说清楚。
    bench.looks.stop()
    #expect(performing: { try feed.next(after: third.frame, until: now() + 5000, ticket: ticket) }, throws: { ($0 as? NativeFailure)?.code == "NATIVE_CANCELLED" })
    #expect(bench.opens == 2)
    let again = try bench.looks.sight(.main, ticket: ticket)
    bench.later(30) { bench.last.fail() }
    #expect(performing: { try again.feed.next(after: again.glance.frame, until: now() + 5000, ticket: ticket) }, throws: { ($0 as? NativeFailure)?.code == "CAPTURE_FAILED" })
}

@Test func anExcludedApplicationThatCameAndWentIsNotInTheTrail() throws {
    let bench = Bench()
    let options = #"{"image":false,"excludeBundleIds":["com.example.secrets"],"since":1,"trail":{"max":5}}"#
    try bench.look(options)
    bench.windows.append(secret)
    bench.last.push(try paint(left, block: CGRect(x: 400, y: 200, width: 200, height: 200)))
    bench.windows.removeLast()
    #expect(try bench.look(options)["trail"] == .array([]) && bench.opens == 2)
    bench.last.push(try paint(left, block: CGRect(x: 0, y: 0, width: 100, height: 100)))
    #expect(try bench.look(options)["trail"] == .array([]))
}

/// 前面看的那位没说不许看它；这一位说了。之前采到的那些里有它，都扔掉。
@Test func picturesFromBeforeTheExclusionAreDropped() throws {
    let bench = Bench()
    bench.windows.append(secret)
    try bench.look(#"{"image":false}"#)
    for x in [0, 200] { bench.last.push(try paint(left, block: CGRect(x: x, y: 100, width: 100, height: 100))) }
    let reply = try bench.look(#"{"image":false,"excludeBundleIds":["com.example.secrets"],"since":1,"trail":{"max":5}}"#)
    #expect(bench.opens == 2 && bench.last.excluded == [200] && reply["trail"] == .array([]))
}

/// 密码管理器多半一直在后台开着：开流的时候就排除掉，它的窗口出来时不用再换。
@Test func excludedApplicationsWithoutWindowsAreLeftOutFromTheStart() throws {
    let bench = Bench()
    bench.background = ["com.example.secrets": [200]]
    let options = #"{"image":false,"excludeBundleIds":["com.example.secrets"]}"#
    try bench.look(options)
    #expect(bench.last.excluded == [200])
    bench.windows.append(secret)
    bench.last.push(try paint(left, block: CGRect(x: 400, y: 200, width: 200, height: 200)))
    try bench.look(options)
    #expect(bench.opens == 1)
    // 没有窗口、系统也没列出来的，不碍事。
    let quiet = Bench()
    quiet.background = ["com.example.secrets": [200]]
    quiet.stubborn = [200]
    #expect(quiet.failure(options) == nil)
}

/// 刚启动的应用，系统一时还说不出它是谁：很快再问一次，不能记成“不知道”记好几秒。
@Test func anApplicationThatIsStillStartingIsAskedAgainSoon() {
    let clock = Shared(value: UnsafeMutablePointer<UInt64>.allocate(capacity: 2))
    defer { clock.value.deallocate() }
    clock.value[0] = 1_000_000_000
    clock.value[1] = 0
    let names = DeskApplications(clock: { clock.value[0] }) { _ in
        clock.value[1] += 1
        return clock.value[1] == 1 ? DeskApplication() : DeskApplication(bundleID: "com.example.secrets", name: "密码")
    }
    #expect(names.application(200).bundleID == nil && names.application(200).bundleID == nil && clock.value[1] == 1)
    clock.value[0] += 300_000_000
    #expect(names.application(200).bundleID == "com.example.secrets")
    clock.value[0] += 3_000_000_000
    #expect(names.application(200).bundleID == "com.example.secrets" && clock.value[1] == 2)
}

// ───── 凑近看 ─────

@Test func aRegionIsCutFromTheOriginalPixels() throws {
    let bench = Bench()
    let reply = try bench.look(#"{"image":{"region":[50,40,100,60]}}"#)
    #expect(try jpegSize(reply["image"]) == (200, 120))
    #expect(reply["image"]["region"] == .array([50, 40, 100, 60].map { .number($0) }))
    // 长边超过上限才缩小；露在屏外的裁掉。
    let edge = try bench.look(#"{"image":{"region":[250,-20,100,60],"maxLongSide":50}}"#)
    #expect(edge["image"]["region"] == .array([250, 0, 50, 40].map { .number($0) }))
    #expect(try jpegSize(edge["image"]) == (50, 40))
    #expect(bench.failure(#"{"image":{"region":[1000,1000,10,10]}}"#)?.code == "INVALID_PARAMS")
    #expect(bench.failure(#"{"image":{"region":[0,0,0,10]}}"#)?.code == "INVALID_ARGUMENT")
    // 编号还是整块屏那一张的。
    #expect(reply["seq"].number == 1 && edge["seq"].number == 1)
}

@Test func theRegionOfASecondaryDisplayUsesItsOwnOrigin() throws {
    let crop = try ScreenLooks.crop(CGRect(x: 310, y: -40, width: 20, height: 10), right, pixels: (400, 250))
    #expect(crop == LookCrop(x: 10, y: 10, width: 20, height: 10))
    // 半个像素往外取整，边上的字不缺。
    #expect(try ScreenLooks.crop(CGRect(x: 0.3, y: 0.3, width: 1, height: 1), left, pixels: (600, 400)) == LookCrop(x: 0, y: 0, width: 3, height: 3))
}

// ───── 核对落点 ─────

@Test func theTargetIsCheckedAgainstThePictureItWasPlannedOn() throws {
    let bench = Bench()
    bench.first = { try paint($0, block: CGRect(x: 180, y: 180, width: 60, height: 40)) }
    try bench.look(#"{"image":false}"#)
    let target = CGPoint(x: 105, y: 100)
    try bench.looks.verify(LookExpectation(seq: 1), at: target)
    // 别处变了不要紧。
    let elsewhere = try lookPixels(width: 600, height: 400) { $0.fill(180, 180, 60, 40, (200, 30, 30)); $0.fill(480, 20, 80, 60, (20, 20, 200)) }
    bench.last.push(elsewhere)
    try bench.looks.verify(LookExpectation(seq: 1), at: target)
    // 按钮没了。
    bench.last.push(try paint(left))
    do { try bench.looks.verify(LookExpectation(seq: 1), at: target); Issue.record("该报 LOOK_CHANGED") } catch let failure as NativeFailure {
        #expect(failure.code == "LOOK_CHANGED" && (failure.details?["difference"]?.number ?? 0) > 0.25)
    }
    // 指定了别的地方就看那个地方。
    try bench.looks.verify(LookExpectation(seq: 1, point: CGPoint(x: 20, y: 180)), at: target)
    // 认不得的编号。
    do { try bench.looks.verify(LookExpectation(seq: 77), at: target); Issue.record("该报 LOOK_CHANGED") } catch let failure as NativeFailure {
        #expect(failure.code == "LOOK_CHANGED" && failure.details?["difference"] == .null)
    }
}

// ───── 停 ─────

@Test func stopScreenStopsTheStreamAndForgetsThePictures() throws {
    let bench = Bench()
    try bench.look(#"{"image":false}"#)
    #expect(bench.looks.isRunning)
    bench.looks.stop()
    #expect(!bench.looks.isRunning && bench.last.stopped)
    let reply = try bench.look(#"{"image":false,"since":1}"#)
    #expect(bench.opens == 2 && reply["seq"].number == 2 && reply["changed"] == .null)
    // 正等着的那一次看也马上醒，而且不会自己又把流开起来。
    bench.later(40) { bench.looks.stop() }
    #expect(bench.failure(#"{"after":\#(now() + 60000),"timeoutMs":10000}"#)?.code == "NATIVE_CANCELLED")
    #expect(bench.opens == 2 && !bench.looks.isRunning)
}

@Test func theStreamStopsWhenNobodyLooksOrTheLastViewerLeaves() throws {
    let idle = Bench(idleMs: 120)
    try idle.look(#"{"image":false}"#)
    let deadline = Date(timeIntervalSinceNow: 5)
    while idle.looks.isRunning, Date() < deadline { Thread.sleep(forTimeInterval: 0.02) }
    #expect(!idle.looks.isRunning && idle.last.stopped)

    let bench = Bench()
    let other = ScreenTicket()
    try bench.look(#"{"image":false}"#)
    try bench.look(#"{"image":false}"#, ticket: other)
    bench.looks.forget(bench.ticket.connectionID)
    #expect(bench.looks.isRunning)
    bench.looks.forget(other.connectionID)
    #expect(!bench.looks.isRunning)
}

// ───── 桌面 ─────

@Test func coveredWindowsAndFurnitureAreNotListed() {
    func window(_ id: UInt32, _ frame: CGRect, layer: Int = 0, alpha: Double = 1, owner: String = "应用", pid: Int32 = 1) -> DeskWindow {
        DeskWindow(id: id, pid: pid, owner: owner, frame: frame, layer: layer, alpha: alpha)
    }
    let desk = DeskSnapshot(displays: [left, right], cursor: .zero, frontPID: 1, windows: [
        window(1, CGRect(x: 0, y: 0, width: 300, height: 24), layer: 25, owner: "系统界面"),
        window(2, CGRect(x: 0, y: 0, width: 300, height: 200), alpha: 0, owner: "蒙层"),
        window(3, CGRect(x: 10, y: 10, width: 200, height: 150)),
        window(4, CGRect(x: 20, y: 20, width: 100, height: 100)),
        window(5, CGRect(x: 100, y: 100, width: 180, height: 90)),
        window(6, CGRect(x: 0, y: 0, width: 10, height: 10)),
        window(7, CGRect(x: 0, y: 0, width: 300, height: 200), owner: "WindowManager"),
        window(8, CGRect(x: 2000, y: 0, width: 300, height: 200)),
        window(9, CGRect(x: 290, y: 0, width: 200, height: 100), pid: 2),
    ])
    // 4 被 3 整个盖住；5 露出一角；8 在所有屏幕外面。
    #expect(desk.visible(excluding: []).map(\.id) == [3, 5, 9])
    #expect(desk.visible(excluding: [2]).map(\.id) == [3, 5])
    #expect(desk.front(excluding: [])?.id == 3 && desk.front(excluding: [1])?.id == 9)
    #expect(desk.display(of: CGRect(x: 290, y: 0, width: 200, height: 100))?.id == 2)
}

/// 系统弹窗抢到最前面：最前面的还是底下那个应用，弹窗单独说，不混在窗口里。
@Test func aSystemDialogDoesNotTakeTheFront() throws {
    let bench = Bench()
    let dialog = DeskWindow(id: 77, pid: 700, owner: "UserNotificationCenter", frame: CGRect(x: 60, y: 40, width: 120, height: 90))
    bench.bundles[700] = "com.apple.UserNotificationCenter"
    bench.windows.insert(dialog, at: 0)
    bench.front = 700
    let reply = try bench.look(#"{"image":false}"#)
    #expect(reply["front"]["windowId"] == .string("10") && reply["front"]["bundleId"] == .string("com.example.notes"))
    guard case .array(let windows) = reply["windows"], case .array(let dialogs) = reply["systemDialogs"] else { Issue.record("没有列表"); return }
    #expect(windows.map { $0["windowId"].string } == ["10"])
    #expect(dialogs.count == 1 && dialogs[0]["windowId"] == .string("77") && dialogs[0]["x"].number == 60 && dialogs[0]["displayId"].number == 1)
    // 问不到包标识的（要密码的那种不登记成应用），靠主人的名字认；浮得再高也算。
    bench.bundles[700] = nil
    bench.windows[0] = DeskWindow(id: 78, pid: 701, owner: "SecurityAgent", frame: dialog.frame, layer: 2_147_483_000)
    #expect(try bench.look(#"{"image":false}"#)["systemDialogs"] != .null)
    // 它先抢到最前面，窗口还没出来（真机上隔了 0.2 秒）：最前面的照样是底下那个应用，只是键盘不在它那儿。
    bench.windows.removeFirst()
    bench.bundles[700] = "com.apple.UserNotificationCenter"
    let early = try bench.look(#"{"image":false}"#)
    #expect(early["front"]["windowId"] == .string("10") && early["front"]["active"] == .bool(false) && early.object?["systemDialogs"] == nil)
    bench.front = 100
    let calm = try bench.look(#"{"image":false}"#)
    #expect(calm["front"]["active"] == .bool(true) && calm.object?["systemDialogs"] == nil)
}

@Test func anApplicationInFrontWithoutWindowsIsStillNamed() throws {
    let bench = Bench()
    bench.front = 200
    let reply = try bench.look(#"{"image":false}"#)
    #expect(reply["front"]["pid"].number == 200 && reply["front"]["windowId"] == .null && reply["front"]["bundleId"] == .string("com.example.secrets"))
}

@Test func badLookParametersAreRefused() {
    let bench = Bench()
    for params in [#"{"display":"left"}"#, #"{"image":"yes"}"#, #"{"image":{"maxLongSide":5}}"#, #"{"image":{"quality":2}}"#, #"{"image":{"size":1}}"#, #"{"timeoutMs":-1}"#,
                   #"{"since":1.5}"#, #"{"trail":{"max":6}}"#, #"{"excludeWindowIds":["x"]}"#, #"{"excludeWindowIds":"9"}"#, #"{"region":[0,0,1,1]}"#] {
        #expect(bench.failure(params)?.code == "INVALID_ARGUMENT", "\(params)")
    }
    #expect(bench.opens == 0)
}
