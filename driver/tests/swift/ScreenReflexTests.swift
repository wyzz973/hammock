// `reflex`：看见一个点一个。先单独测记账（挑谁、什么时候不再点），再拿一块假屏幕从头跑到尾：灯点了会灭、会换一盏、会闪一下又回来，也可能没反应。
// 画面、桌面、键鼠、用户都是假的，不采真实屏幕，不发真事件；时间是真的。
import CoreGraphics
import CoreVideo
import Foundation
import Testing
@testable import HammockDriver

// ───── 记账 ─────

private func seen(_ boxes: [(Double, Double)], size: Double = 20, score: Double = 0.95) -> [ScreenAlike.Match] {
    boxes.map { ScreenAlike.Match(bounds: CGRect(x: $0.0 - size / 2, y: $0.1 - size / 2, width: size, height: size), score: score) }
}

private extension ReflexTrack {
    /// 来了一帧，这几处和样子一样。返回有没有新的。
    mutating func see(_ boxes: [(Double, Double)], _ time: Double = 0, size: Double = 20, score: Double = 0.95) -> Bool { see(seen(boxes, size: size, score: score), at: time) }
}

/// 从这儿看，下一个点哪儿：`"100,50"`，或者 `again`、`wait`。
private func next(_ track: ReflexTrack, from cursor: (Double, Double) = (0, 0), except blocked: Set<Int> = []) -> String {
    switch track.choose(from: CGPoint(x: cursor.0, y: cursor.1), except: { blocked.contains($0) }) {
    case .strike(let spot): "\(Int(spot.middle.x)),\(Int(spot.middle.y))"
    case .again: "again"
    case .wait: "wait"
    }
}

/// 点一下它挑的那个。
private func strike(_ track: inout ReflexTrack, from cursor: (Double, Double) = (0, 0), _ time: Double = 0) {
    guard case .strike(let spot) = track.choose(from: CGPoint(x: cursor.0, y: cursor.1), except: { _ in false }) else { Issue.record("没有可点的"); return }
    track.struck(spot.id, at: spot.middle, time)
}

@Test func theNearestOneIsNextAndOneThatDoesNotReactIsPassedOver() {
    var track = ReflexTrack(same: 1), isNew = track.see([(300, 50), (100, 50), (200, 50)], 1000)
    #expect(isNew && next(track) == "100,50" && next(track, from: (260, 50)) == "300,50")
    strike(&track)
    // 点了还是老样子：不是新的，轮到别的。
    isNew = track.see([(300, 50), (100, 50), (200, 50)], 1050)
    #expect(!isNew && next(track, from: (100, 50)) == "200,50")
    strike(&track, from: (100, 50))
    strike(&track, from: (200, 50))
    #expect(next(track) == "wait" && track.spots.count == 3)
    // 都没了，也还是等着。
    isNew = track.see([], 1100)
    #expect(!isNew && next(track) == "wait" && track.spots.isEmpty)
}

@Test func aPlaceIsPressedOnlySoManyTimesHoweverTheOthersComeAndGo() {
    for same in 1...3 {
        var track = ReflexTrack(same: same), count = 0
        // 两盏点了没用的灯，点一下闪一下又回来：甲乙轮着来，也不会没完。
        while count < 50 {
            _ = track.see([(100, 50), (200, 50)])
            if next(track, from: (100, 50)) == "again" { break }
            strike(&track, from: count % 2 == 0 ? (100, 50) : (200, 50))
            count += 1
            _ = track.see(count % 2 == 0 ? [(100, 50)] : [(200, 50)])
        }
        #expect(count == same * 2, "same \(same)")
    }
}

@Test func aWornPlaceWaitsWhileThereIsSomethingElse() {
    var track = ReflexTrack(same: 1)
    _ = track.see([(100, 50)])
    strike(&track)
    _ = track.see([])
    // 100 那儿又冒出来了（差不到 4 点也算同一处），可 200 还没点过：先点它。
    _ = track.see([(102, 51), (200, 50)])
    #expect(next(track, from: (100, 50)) == "200,50")
    // 被挡着、点不到：等一等，不算点完了。
    #expect(next(track, from: (100, 50), except: Set(track.spots.map(\.id))) == "wait")
    strike(&track, from: (200, 50))
    // 200 还没变样，100 已经点够了又回来：该停了。
    #expect(next(track) == "again")
    // 差出 4 点就是另一处。
    _ = track.see([(110, 50)])
    #expect(next(track) == "110,50")
}

@Test func aMovingThingStaysTheSameThing() {
    var track = ReflexTrack(same: 1), news = 0
    _ = track.see([(100, 50), (160, 120)])
    strike(&track)
    // 一帧挪八点，还变大了：还是点过的那个。
    for step in 1...10 { if track.see(seen([(100 + Double(step) * 8, 50 + Double(step) * 3)], size: 20 + Double(step)) + seen([(160, 120)]), at: 0) { news += 1 } }
    #expect(news == 0 && next(track) == "160,120" && track.spots.first { $0.isStruck }?.middle == CGPoint(x: 180, y: 80))
    // 一下子到了别处：是另一个。
    let isNew = track.see([(400, 300)])
    #expect(isNew && next(track) == "400,300")
}

@Test func aSteadyMoverIsLedAndAMissIsNotAPress() {
    // 每帧（16 毫秒）走 4 点：两段一样快了，才照着往前推。
    var track = ReflexTrack(same: 1)
    for step in 0...2 { _ = track.see([(100 + Double(step) * 4, 50)], Double(step) * 16) }
    #expect(track.spots[0].middle(at: 40) == CGPoint(x: 110, y: 50) && track.spots[0].middle(at: 32) == CGPoint(x: 108, y: 50))
    // 好一会儿没有新的一帧，是停下来了。
    #expect(track.spots[0].middle(at: 200) == CGPoint(x: 108, y: 50))
    // 一下子跳到位的不推。
    var jump = ReflexTrack(same: 1)
    for (x, time) in [(100.0, 0.0), (100, 16), (109, 32)] { _ = jump.see([(x, 50)], time) }
    #expect(jump.spots.count == 1 && jump.spots[0].middle(at: 40).x == 109)

    // 按的时候它已经走开了：等过以后还能再点。按中了的不行。
    for (point, isMissed) in [(90.0, true), (106, false)] {
        var run = track
        run.struck(run.spots[0].id, at: CGPoint(x: point, y: 50), 40)
        _ = run.see([(112, 50)], 48)
        #expect(run.isStuck(run.spots[0].id))
        run.settle(run.spots[0].id)
        #expect(next(run) == (isMissed ? "112,50" : "wait"))
    }
}

@Test func aScoreThatWaversIsNotADisappearance() {
    // 没盯上过的，不够像就不算。
    var track = ReflexTrack(same: 5), news = track.see([(100, 50)], score: 0.74) ? 1 : 0
    #expect(news == 0 && track.spots.isEmpty)
    _ = track.see([(100, 50)])
    strike(&track)
    for score in [0.74, 0.9, 0.71, 0.8] where track.see([(100, 50)], score: score) { news += 1 }
    #expect(news == 0 && next(track) == "wait")
}

// ───── 从头跑到尾 ─────

private let screen = LookDisplay(id: 1, frame: CGRect(x: 0, y: 0, width: 600, height: 400), scale: 2, main: true, builtin: true)
private let app = DeskWindow(id: 7, pid: 70, title: "灯", frame: CGRect(x: 0, y: 0, width: 600, height: 300))

/// 一排灯：点中了按 `react` 说的变。底下还有一块（y 过了 300）是别的应用的。
private final class ReflexBench: @unchecked Sendable {
    enum Glow { case off, on, red }
    struct Press { let point: CGPoint, lamp: Int?, at: Double }

    private let lock = NSRecursiveLock(), queue = DispatchQueue(label: "reflex-bench", qos: .userInteractive)
    private var lamps: [(box: CGRect, glow: Glow)]
    private var stream: StillSource?
    private var place = CGPoint(x: 10, y: 60)
    private var pressed: [Press] = [], kinds: [CGEventType] = []
    let ticket = ScreenTicket()
    let tap = HandTap()
    private(set) var likes: ScreenLikes!
    private(set) var reflex: ScreenReflex!
    private var hands: ScreenHands!
    /// 点中第几盏以后怎么变。在 `queue` 上调用。
    var react: @Sendable (Int) -> Void = { _ in }
    var moved: (CGPoint) -> Void = { _ in }
    var windows = [app], front: Int32 = 70
    var owner: (CGPoint) -> (pid: Int32, isShell: Bool)? = { _ in (70, false) }
    var bundle: (CGPoint) -> String? = { _ in "com.example.lamps" }
    var isUserHolding = false

    init(_ lamps: [(Double, Double, Glow)], size: Double = 24) {
        self.lamps = lamps.map { (CGRect(x: $0.0 - size / 2, y: $0.1 - size / 2, width: size, height: size), $0.2) }
        let desktop = ScreenDesktop(displays: { [screen] }, cursor: { [self] in cursor }, frontPID: { [self] in locked { front } }, windows: { [self] in locked { windows } }, application: { _ in DeskApplication() },
                                    owner: { _ in nil }, running: { _ in [] })
        let looks = ScreenLooks(desktop: desktop, open: { [self] _, excluded in
            let source = StillSource(try paint(), excluded: excluded)
            locked { stream = source }
            return source
        }, locked: { false })
        var world = ScreenHandsWorld(locked: { false }, trusted: { true }, secureInput: { false }, cursor: { [self] in cursor }, displays: { [screen.frame] }, isButtonDown: { [self] _ in locked { isUserHolding } }, isKeyDown: { _ in false },
                                     bundleAtPoint: { [self] point in locked { bundle }(point) }, frontBundle: { nil }, post: { [self] in receive($0) }, bypassInputMethod: { nil })
        world.ownerAtPoint = { [self] point in locked { owner }(point) }
        hands = ScreenHands(held: HeldInputs(), world: world)
        likes = ScreenLikes(looks: looks)
        reflex = ScreenReflex(looks: looks, likes: likes, hands: hands, watch: ScreenInputWatch(tap: tap))
        self.looks = looks
    }
    private var looks: ScreenLooks!

    private func locked<Result>(_ body: () -> Result) -> Result { lock.withLock(body) }
    var cursor: CGPoint { locked { place } }
    var presses: [Press] { locked { pressed } }
    var events: [CGEventType] { locked { kinds } }
    var pace: [Bool] { locked { stream }?.pace ?? [] }

    private func paint() throws -> CVPixelBuffer {
        let canvas = EyeCanvas(600, 400, scale: 2, 0xF3F5F9)
        for lamp in locked({ lamps }) {
            canvas.fill(lamp.box.minX, lamp.box.minY, lamp.box.width, lamp.box.height, lamp.glow == .on ? 0xFF9F0A : lamp.glow == .red ? 0xD8322A : 0xB4C4D6, corner: lamp.box.width / 4)
        }
        return try canvas.pixels()
    }

    /// 换个样子，出一帧。`at`：这一帧算什么时候拍的。
    func show(_ changes: [Int: Glow] = [:], move: [Int: CGRect] = [:], at: Double? = nil) {
        locked { for (index, glow) in changes { lamps[index].glow = glow }; for (index, box) in move { lamps[index].box = box } }
        guard let source = locked({ stream }), let pixels = try? paint() else { return }
        source.push(pixels, at: at ?? EventClock.epochMilliseconds())
    }
    func later(_ milliseconds: Double, _ action: @escaping () -> Void) {
        let work = DispatchWorkItem(block: action)
        queue.asyncAfter(deadline: .now() + milliseconds / 1000, execute: work)
    }
    func box(_ index: Int) -> CGRect { locked { lamps[index].box } }

    private func receive(_ event: CGEvent) {
        let type = event.type, point = event.location
        let hit = locked { () -> Int?? in
            kinds.append(type)
            guard [.mouseMoved, .leftMouseDown, .rightMouseDown, .leftMouseUp, .rightMouseUp].contains(type) else { return nil }
            place = point
            guard type == .leftMouseDown || type == .rightMouseDown else { return nil }
            let lamp = lamps.firstIndex { $0.box.contains(point) && $0.glow == .on }
            pressed.append(Press(point: point, lamp: lamp, at: EventClock.epochMilliseconds()))
            return .some(lamp)
        }
        if type == .mouseMoved { moved(point) }
        if let hit, let lamp = hit { let react = locked { self.react }; queue.async { react(lamp) } }
    }

    /// 从第几盏的样子学，跑一回。
    func run(like index: Int, _ extra: String = "") throws -> JSONValue {
        let box = box(index), look = try looks.look(LookOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"lookScreen","params":{"image":{"maxLongSide":300}}}"#.utf8)))), ticket: ticket)
        return try run(#"{"seq":\#(Int(look["seq"].number ?? 0)),"rect":[\#(box.minX),\#(box.minY),\#(box.width),\#(box.height)]}"#, extra)
    }
    func run(_ sample: String, _ extra: String) throws -> JSONValue {
        let params = #"{"sample":\#(sample)\#(extra)}"#
        return try hands.queue.sync { try reflex.run(ReflexOptions(RequestParameters(NativeRequest(data: Data(#"{"id":"r","method":"reflex","params":\#(params)}"#.utf8)))), ticket: ticket) { [self] point, at in locked { told.append(point) } } }
    }
    private(set) var told: [CGPoint] = []

    /// 一排灯，从 60 起每隔 `step` 一盏，头 `on` 盏亮着。
    static func row(_ count: Int, on: Int, step: Double = 65) -> ReflexBench { ReflexBench((0..<count).map { index -> (Double, Double, Glow) in (60 + Double(index) * step, 60, index < on ? .on : .off) }) }
}

/// 假的用户：说动就动。
private final class HandTap: InputTap, @unchecked Sendable {
    private let lock = NSLock()
    private var deliver: (@Sendable (InputMoment) -> Void)?
    private(set) var isOn = false
    func start(_ deliver: @escaping @Sendable (InputMoment) -> Void) throws { lock.withLock { self.deliver = deliver; isOn = true } }
    func stop() { lock.withLock { deliver = nil; isOn = false } }
    func act(_ moment: InputMoment) { lock.withLock { deliver }?(moment) }
}

private func list(_ value: JSONValue) -> [JSONValue] { if case .array(let items) = value { items } else { [] } }
private func code(_ what: String) -> (any Error) -> Bool { { ($0 as? NativeFailure)?.code == what } }

@Test func everyLampIsPressedInItsMiddleNearestFirst() throws {
    let bench = ReflexBench([(300, 60, .on), (100, 60, .on), (200, 60, .off), (400, 60, .on)])
    bench.react = { lamp in bench.later(20) { bench.show([lamp: .off]) } }
    let reply = try bench.run(like: 0, #","idleMs":400"#)
    #expect(reply["ended"] == .string("idle") && list(reply["left"]).isEmpty && reply["seq"].number! > 0 && !(reply["sample"].string ?? "").isEmpty)
    #expect(bench.presses.map(\.lamp) == [1, 0, 3] && bench.told.count == 3)
    let done = list(reply["done"])
    #expect(done.count == 3)
    for (press, hit) in zip(bench.presses, done) {
        #expect(abs(press.point.x - bench.box(press.lamp!).midX) <= 0.5 && abs(press.point.y - 60) <= 0.5)
        #expect(abs(hit["x"].number! - press.point.x) <= 0.1 && abs(hit["at"].number! - press.at) < 50 && hit["seenAt"].number! <= hit["at"].number!)
    }
    // 只在盯着的时候看得勤；用户的键鼠也只在这时候听。
    #expect(bench.pace == [true, false] && !bench.tap.isOn)
}

@Test func aLampThatLightsUpLaterIsPressedAsSoonAsItIsSeen() throws {
    let bench = ReflexBench.row(8, on: 1)
    bench.react = { lamp in bench.show([lamp: .off]); bench.later(60) { bench.show([(lamp + 3) % 8: .on]) } }
    let reply = try bench.run(like: 0, #","max":6,"idleMs":2000"#), done = list(reply["done"])
    #expect(reply["ended"] == .string("max") && bench.presses.map(\.lamp) == [0, 3, 6, 1, 4, 7] && list(reply["left"]).isEmpty)
    // 从画面里出现到按下去。准确的数在端到端里量，这里和几百个测试挤在一起跑，放得宽些。
    let waits = done.dropFirst().map { $0["at"].number! - $0["seenAt"].number! }.sorted()
    #expect(waits.count == 5 && waits[2] < 80 * slack, "\(waits)")
}

@Test func whatDoesNotReactIsLeftAloneAndReported() throws {
    let bench = ReflexBench([(100, 60, .on), (200, 60, .on), (300, 60, .on)])
    bench.react = { lamp in if lamp != 0 { bench.show([lamp: .off]) } }
    let reply = try bench.run(like: 0, #","idleMs":300"#)
    #expect(bench.presses.map(\.lamp) == [0, 1, 2] && reply["ended"] == .string("idle"))
    guard let left = list(reply["left"]).first.map(list)?.compactMap(\.number), list(reply["left"]).count == 1 else { Issue.record("该剩一盏"); return }
    #expect(abs(left[0] + left[2] / 2 - 100) <= 0.5 && abs(left[1] + left[3] / 2 - 60) <= 0.5 && abs(left[2] - 24) <= 1)
}

@Test func lampsThatFlashAndComeBackAreNotPressedForever() throws {
    // 点错了点法：闪一下红，又变回原样。
    for same in [1, 3] {
        let bench = ReflexBench([(100, 60, .on), (200, 60, .on), (300, 60, .on)])
        bench.react = { lamp in bench.show([lamp: .red]); bench.later(60) { bench.show([lamp: .on]) } }
        let reply = try bench.run(like: 0, #","idleMs":2000,"same":\#(same)"#)
        #expect(reply["ended"] == .string("again") && !list(reply["left"]).isEmpty)
        // 每盏最多点这么多下。有一盏点够了又回来、别的正好都灭着，也停：所以不一定盏盏点满。
        let counts = Dictionary(grouping: bench.presses.compactMap(\.lamp)) { $0 }.mapValues(\.count)
        #expect(counts.count == 3 && counts.values.max() == same, "same \(same)：\(counts)")
    }
}

@Test func theUserTakingOverEndsIt() throws {
    let bench = ReflexBench.row(8, on: 8)
    bench.react = { lamp in
        bench.show([lamp: .off])
        if bench.presses.count == 3 { bench.tap.act(InputMoment(kind: .move, travel: 60)) }
    }
    let reply = try bench.run(like: 0)
    #expect(reply["ended"] == .string("user") && list(reply["done"]).count == bench.presses.count && (3...4).contains(bench.presses.count))
    // 按下去的都松开了。
    #expect(bench.events.last != .leftMouseDown && bench.events.filter { $0 == .leftMouseDown }.count == bench.events.filter { $0 == .leftMouseUp }.count)
    // 他正按着鼠标键：一下都不点。
    let held = ReflexBench([(100, 60, .on)])
    held.isUserHolding = true
    #expect(try held.run(like: 0)["ended"] == .string("user") && held.presses.isEmpty)
}

@Test func itStopsWhenTheWindowIsNoLongerInFront() throws {
    let sheet = DeskWindow(id: 9, pid: 70, title: "确定吗", frame: CGRect(x: 150, y: 80, width: 300, height: 160)), other = DeskWindow(id: 8, pid: 80, title: "别的", frame: app.frame)
    let tip = DeskWindow(id: 10, pid: 70, frame: CGRect(x: 90, y: 80, width: 120, height: 22), layer: 25)
    let ends: [(String, @Sendable (ReflexBench) -> Void)] = [
        ("别的应用跳到前面", { $0.windows = [other, app]; $0.front = 80 }), ("弹出对话框", { $0.windows = [sheet, app] }),
        ("弹出菜单", { $0.windows = [DeskWindow(id: 11, pid: 70, frame: sheet.frame, layer: 101), app] }), ("窗口关了", { $0.windows = [other]; $0.front = 80 }),
    ]
    for (name, change) in ends {
        let bench = ReflexBench.row(5, on: 5, step: 90)
        bench.react = { lamp in if bench.presses.count == 2 { change(bench) }; bench.show([lamp: .off]) }
        let reply = try bench.run(like: 0, #","windowId":"7""#)
        #expect(reply["ended"] == .string("window") && bench.presses.count == 2 && list(reply["left"]).count == 3, "\(name)")
    }
    // 一小条提示不算；一开始就开着的面板也不算。
    let calm = ReflexBench([(60, 60, .on), (150, 60, .on)])
    calm.windows = [sheet, app]
    calm.windows[0] = DeskWindow(id: 9, pid: 70, frame: sheet.frame)
    calm.react = { lamp in calm.windows.insert(tip, at: 0); calm.show([lamp: .off]) }
    #expect(try calm.run(like: 0, #","windowId":"7","idleMs":300"#)["ended"] == .string("idle") && calm.presses.count == 2)
    // 一上来就不是它，或者没有这个窗口：一下都不点。
    for id in ["8", "99"] {
        let bench = ReflexBench([(60, 60, .on)])
        bench.windows = [app, other]
        #expect(try bench.run(like: 0, #","windowId":"\#(id)""#)["ended"] == .string("window") && bench.presses.isEmpty && bench.cursor == CGPoint(x: 10, y: 60))
    }
}

@Test func onlyTheWindowIsSearchedAndItIsFollowed() throws {
    // 第三盏在窗口外面。窗口往右挪了一截，露出来的第四盏才算在里头。
    let bench = ReflexBench([(60, 60, .on), (150, 60, .on), (100, 350, .on), (450, 60, .on)])
    bench.windows = [DeskWindow(id: 7, pid: 70, title: "灯", frame: CGRect(x: 0, y: 0, width: 300, height: 300))]
    bench.react = { lamp in
        if bench.presses.count == 2 { bench.windows = [DeskWindow(id: 7, pid: 70, title: "灯", frame: CGRect(x: 0, y: 0, width: 600, height: 300))] }
        bench.show([lamp: .off])
        // 窗口挪了，要到下一次动手之前才问得到：再给它一盏。
        if bench.presses.count == 2 { bench.later(30) { bench.show([0: .on]) } }
    }
    #expect(try bench.run(like: 0, #","windowId":"7","idleMs":500,"same":2"#)["ended"] == .string("idle"))
    #expect(bench.presses.map(\.lamp) == [0, 1, 0, 3])
    // 自己说了找哪儿，就只找那儿。
    let small = ReflexBench([(60, 60, .on), (150, 60, .on), (450, 60, .on)])
    small.react = { lamp in small.show([lamp: .off]) }
    #expect(try small.run(like: 0, #","region":[100,0,100,100],"idleMs":300"#)["ended"] == .string("idle") && small.presses.map(\.lamp) == [1])
}

@Test func aStopIsObeyedAtOnceAndTheButtonIsReleased() throws {
    let bench = ReflexBench([(60, 60, .on), (150, 60, .on)])
    bench.react = { _ in bench.later(40) { bench.ticket.cancel(CancellationLatch.stopped) } }
    let start = EventClock.epochMilliseconds()
    #expect(performing: { try bench.run(like: 0, #","act":{"holdMs":5000}"#) }, throws: code("NATIVE_STOPPED"))
    #expect(EventClock.epochMilliseconds() - start < 3000 && bench.events.suffix(2) == [.leftMouseDown, .leftMouseUp] && bench.presses.count == 1)
    // 正等着新的一帧，也马上醒。
    let idle = ReflexBench([(60, 60, .on)])
    idle.react = { lamp in idle.show([lamp: .off]); idle.later(50) { idle.ticket.cancel(NativeFailure(code: "NATIVE_CANCELLED", message: "")) } }
    #expect(performing: { try idle.run(like: 0, #","idleMs":20000"#) }, throws: code("NATIVE_CANCELLED"))
}

@Test func whatOurOwnWindowCoversIsNotPressedUntilItMovesAway() throws {
    let bench = ReflexBench([(60, 60, .on), (150, 60, .on)]), cleared = EventClock.epochMilliseconds() + 700
    bench.owner = { point in (70, point.x < 100 && EventClock.epochMilliseconds() < cleared) }
    bench.react = { lamp in bench.show([lamp: .off]) }
    let reply = try bench.run(like: 0, #","idleMs":1500"#)
    #expect(bench.presses.map(\.lamp) == [1, 0] && bench.presses[1].at >= cleared && reply["ended"] == .string("idle"))
    // 盖在上面的是别的应用的窗口：一直不点，也不停下来等模型。
    let other = ReflexBench([(60, 60, .on), (150, 60, .on)])
    other.owner = { point in (point.x < 100 ? 80 : 70, false) }
    other.react = { lamp in other.show([lamp: .off]) }
    let left = try other.run(like: 0, #","windowId":"7","idleMs":300"#)
    #expect(other.presses.map(\.lamp) == [1] && left["ended"] == .string("idle") && list(left["left"]).count == 1)
}

@Test func theRulesOfTheInputQueueHold() throws {
    let bench = ReflexBench([(60, 60, .on), (150, 60, .on)])
    #expect(performing: { try bench.run(like: 0, #","onlyBundleIds":["com.example.other"]"#) }, throws: { ($0 as? NativeFailure)?.code == "APP_NOT_ALLOWED" && ($0 as? NativeFailure)?.details?["done"] == nil })
    #expect(bench.presses.isEmpty)
    // 点到一半，底下换成了授权弹窗：点过的那一下也说清楚。
    bench.bundle = { point in point.x > 100 ? "com.apple.UserNotificationCenter" : "com.example.lamps" }
    bench.react = { lamp in bench.show([lamp: .off]) }
    #expect(performing: { try bench.run(like: 0) }, throws: { error in
        guard let failure = error as? NativeFailure, failure.code == "SYSTEM_DIALOG", case .array(let done)? = failure.details?["done"] else { return false }
        return done.count == 1 && failure.details?["bundleId"] == .string("com.apple.UserNotificationCenter")
    })
    #expect(bench.presses.map(\.lamp) == [0])
}

@Test func theClickIsTheOneAskedFor() throws {
    let bench = ReflexBench([(60, 60, .on)])
    bench.react = { lamp in bench.later(120) { bench.show([lamp: .off]) } }
    _ = try bench.run(like: 0, #","act":{"button":"right","count":2,"modifiers":["command"]},"idleMs":200"#)
    #expect(bench.events == [.mouseMoved, .flagsChanged, .rightMouseDown, .rightMouseUp, .rightMouseDown, .rightMouseUp, .flagsChanged])
}

@Test func aMovingAndGrowingThingIsHitWhereItIs() throws {
    let bench = ReflexBench([(100, 100, .on)]), start = EventClock.epochMilliseconds(), running = Flag()
    /// 来回跑，最快每秒 250 点；大小在 20 到 40 之间变。
    @Sendable func place() -> CGRect {
        let time = (EventClock.epochMilliseconds() - start) / 1000, size = 30 + 10 * sin(time * 5)
        return CGRect(x: 300 + 125 * sin(time * 2) - size / 2, y: 150 + 60 * cos(time * 1.4) - size / 2, width: size, height: size)
    }
    let mover = Thread {
        while !running.isSet { let now = EventClock.epochMilliseconds(); bench.show(move: [0: place()], at: now); Thread.sleep(forTimeInterval: 0.012) }
    }
    bench.react = { _ in bench.show([0: .off]); bench.later(70) { bench.show([0: .on]) } }
    let known = try bench.run(like: 0, #","max":1"#)["sample"].string ?? ""
    mover.start()
    defer { running.set() }
    let reply = try bench.run(#"{"id":"\#(known)"}"#, #","max":12,"same":99,"idleMs":3000"#)
    #expect(reply["ended"] == .string("max") && bench.presses.count == 13)
    // 单独跑十二下全中；和几百个测试挤在一起时，画面自己会晚到；虚拟机上更晚，只看点得中。
    let hits = bench.presses.dropFirst().filter { $0.lamp == 0 }.count
    #expect(hits >= (slack > 1 ? 1 : 9), "十二下里点中 \(hits) 下")
}

@Test func aThingGoneJustBeforeThePressIsNotPressed() throws {
    // 鼠标刚移过去，来了一帧：拍的时候鼠标还没到，那儿已经灭了。
    let bench = ReflexBench([(60, 60, .on)])
    bench.moved = { _ in bench.show([0: .off], at: EventClock.epochMilliseconds() - 8) }
    let gone = try bench.run(like: 0, #","idleMs":200"#)
    #expect(bench.presses.isEmpty && gone["ended"] == .string("idle") && list(gone["left"]).isEmpty)
    // 鼠标到了以后才变的样，是停在上面的样子：照点。
    let hover = ReflexBench([(60, 60, .on)])
    hover.moved = { _ in hover.show([0: .red], at: EventClock.epochMilliseconds() + 60) }
    _ = try hover.run(like: 0, #","idleMs":200"#)
    #expect(hover.presses.count == 1)
}

@Test func timeAndTheGapBetweenPressesAreKept() throws {
    let bench = ReflexBench.row(8, on: 1)
    bench.react = { lamp in bench.show([lamp: .off, (lamp + 1) % 8: .on]) }
    let start = EventClock.epochMilliseconds(), reply = try bench.run(like: 0, #","same":99,"totalMs":900,"gapMs":120"#), took = EventClock.epochMilliseconds() - start
    #expect(reply["ended"] == .string("time") && took >= 890 && took < 2500 && bench.presses.count >= 3)
    #expect(zip(bench.presses, bench.presses.dropFirst()).allSatisfy { $1.at - $0.at >= 118 })
}

@Test func badReflexRequestsAreRefused() throws {
    let bench = ReflexBench([(60, 60, .on)])
    for extra in [#","act":{"x":5}"#, #","act":[]"#, #","act":{"button":"side"}"#, #","act":{"count":4}"#, #","act":{"modifiers":["hyper"]}"#, #","act":{"holdMs":-1}"#, #","same":0"#, #","same":1.5"#, #","max":0"#, #","idleMs":1"#,
                  #","totalMs":600000"#, #","gapMs":-5"#, #","windowId":"x""#, #","region":[0,0,0,0]"#, #","onlyBundleIds":"com.example""#, #","like":[0,0,5,5]"#] {
        #expect("\(extra)", performing: { try bench.run(like: 0, extra) }, throws: code("INVALID_ARGUMENT"))
    }
    #expect(performing: { try bench.reflex.run(ReflexOptions(.known("s999")), ticket: bench.ticket) { _, _ in } }, throws: code("LOOK_CHANGED"))
    #expect(bench.presses.isEmpty && bench.events.isEmpty)
}

final class Flag: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    var isSet: Bool { lock.withLock { value } }
    func set() { lock.withLock { value = true } }
}

// ───── 一帧接一帧 ─────

@Test func lookingOnlyAtWhatChangedFindsTheSame() throws {
    let colors: [UInt32] = [0xFF9F0A, 0xB4C4D6, 0xD8322A, 0x2E9E6B]
    var cells = (0..<60).map { ($0 * 7) % 4 }
    func paint() throws -> CVPixelBuffer {
        let canvas = EyeCanvas(900, 600, scale: 2, 0xF3F5F9)
        for (index, color) in cells.enumerated() { canvas.fill(40 + Double(index % 10) * 84, 40 + Double(index / 10) * 90, 22, 22, colors[color], corner: 6) }
        return try canvas.pixels()
    }
    var before = try paint()
    let like = try #require(LookFeed.withView(before) { ScreenAlike.learn(CGRect(x: 80, y: 80, width: 44, height: 44), in: $0, scale: 2) } ?? nil)
    var trail = AlikeTrail(like, enough: 0.7), region = CGRect(x: 0, y: 0, width: 1800, height: 1200)
    func look(_ now: CVPixelBuffer) -> (quick: [ScreenAlike.Match], whole: [ScreenAlike.Match]) {
        let quick = LookFeed.withView(now) { view in LookFeed.withView(before) { trail.look(view, before: $0, region: region, scale: 2) } } ?? nil
        let whole = LookFeed.withView(now) { view in ScreenAlike.find(like, in: view, ShapeCatalog(view, view.bounds, scale: 2), scale: 2, enough: 0.7) }
        before = now
        return (quick ?? [], (whole ?? []).filter { region.contains(CGPoint(x: $0.bounds.midX, y: $0.bounds.midY)) })
    }
    #expect(look(before).quick.count == 15)
    for step in 0..<12 {
        // 一次换一两格；没换的那一帧，结果也得还在。换了找的范围，要整个重找。
        if step % 4 != 3 { cells[(step * 17) % 60] = step % 3 == 0 ? 0 : 1; cells[(step * 23 + 5) % 60] = 0 }
        if step == 8 { region = CGRect(x: 300, y: 200, width: 900, height: 700) }
        let (quick, whole) = look(try paint())
        func places(_ found: [ScreenAlike.Match]) -> Set<String> { Set(found.map { "\(Int($0.bounds.midX.rounded())),\(Int($0.bounds.midY.rounded()))" }) }
        #expect(places(quick) == places(whole) && quick.count == whole.count && !quick.isEmpty, "第 \(step) 帧")
    }
}

@Test func changedPlacesAreGroupedByWhereTheyAre() {
    let width = 640, height = 480, old = UnsafeMutablePointer<UInt8>.allocate(capacity: width * height * 4), new = UnsafeMutablePointer<UInt8>.allocate(capacity: width * height * 4)
    defer { old.deallocate(); new.deallocate() }
    old.initialize(repeating: 200, count: width * height * 4)
    new.initialize(repeating: 200, count: width * height * 4)
    let before = PixelView(base: old, width: width, height: height, stride: width * 4), after = PixelView(base: new, width: width, height: height, stride: width * 4)
    #expect(Ink.changes(after, before, after.bounds).isEmpty)
    for (x, y) in [(5, 5), (50, 20), (600, 470)] { new[(y * width + x) * 4] = 201 }
    #expect(Ink.changes(after, before, after.bounds) == [PixelRect(x: 0, y: 0, width: 64, height: 32), PixelRect(x: 576, y: 448, width: 32, height: 32)])
    // 只看其中一块。
    #expect(Ink.changes(after, before, PixelRect(x: 100, y: 100, width: 540, height: 380)) == [PixelRect(x: 580, y: 452, width: 32, height: 28)])
    #expect(Ink.changes(after, before, PixelRect(x: 100, y: 100, width: 300, height: 300)).isEmpty)
}
