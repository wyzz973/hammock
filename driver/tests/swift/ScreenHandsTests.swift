// 真鼠标、真键盘发什么、什么时候发、停下来怎么收尾。事件全进假的出口，时钟也是假的：一个真事件都不发，间隔可以精确核对。
import AppKit
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

private final class FakeDesk: @unchecked Sendable {
    struct Posted {
        let type: CGEventType
        let point: CGPoint
        let button: Int64
        let click: Int64
        let group: Int64
        let flags: CGEventFlags
        let code: Int64
        let text: String
        let wheel: CGVector
        let continuous: Bool
        let tagged: Bool
        /// 媒体键：哪个键、按下还是松开。
        let media: Int?
        /// 从头算起多少毫秒。
        let at: Double
    }

    private var time: UInt64 = 5_000_000_000
    private(set) var posted: [Posted] = []
    private var plans: [(at: UInt64, action: () -> Void)] = []
    var cursor = CGPoint(x: 100, y: 100)
    var locked: Bool? = false
    var trusted = true
    var secure = false
    var front: String? = "com.example.editor"
    var windows: (CGPoint) -> String? = { _ in "com.example.editor" }
    var userButtons: Set<UInt32> = []
    var userKeys: Set<CGKeyCode> = []
    private(set) var bypassed = 0
    private(set) var restored = 0
    let held = HeldInputs()
    let ticket = ScreenTicket()
    private(set) lazy var hands = ScreenHands(held: held, world: world)
    private lazy var events = SystemInputEvents(deliver: { [unowned self] in record($0) })

    /// 从头算起到第几毫秒时做一件事。
    func plan(_ milliseconds: Double, _ action: @escaping () -> Void) {
        plans.append((5_000_000_000 + UInt64(milliseconds * 1_000_000), action))
    }

    private var world: ScreenHandsWorld {
        var world = ScreenHandsWorld(
            locked: { [unowned self] in locked }, trusted: { [unowned self] in trusted }, secureInput: { [unowned self] in secure }, cursor: { [unowned self] in cursor },
            displays: { [CGRect(x: 0, y: 0, width: 1440, height: 900), CGRect(x: -1920, y: 0, width: 1920, height: 1080)] },
            isButtonDown: { [unowned self] in userButtons.contains($0.rawValue) }, isKeyDown: { [unowned self] in userKeys.contains($0) },
            bundleAtPoint: { [unowned self] in windows($0) }, frontBundle: { [unowned self] in front }, post: { [unowned self] in events.post($0) },
            bypassInputMethod: { [unowned self] in bypassed += 1; return { [unowned self] in restored += 1 } })
        world.now = { [unowned self] in time }
        world.sleep = { [unowned self] until, ticket in
            while let next = plans.enumerated().filter({ $0.element.at <= until }).min(by: { $0.element.at < $1.element.at }) {
                plans.remove(at: next.offset)
                time = max(time, next.element.at)
                next.element.action()
                try ticket?.check()
            }
            try ticket?.check()
            time = max(time, until)
        }
        world.epoch = { 1_800_000_000_000 + (Double($0) - 5_000_000_000) / 1_000_000 }
        return world
    }

    private func record(_ event: CGEvent) {
        var length = 0
        var units = [UniChar](repeating: 0, count: 64)
        if event.type == .keyDown || event.type == .keyUp { event.keyboardGetUnicodeString(maxStringLength: 64, actualStringLength: &length, unicodeString: &units) }
        let system = event.type.rawValue == 14 ? NSEvent(cgEvent: event) : nil
        posted.append(Posted(type: event.type, point: event.location, button: event.getIntegerValueField(.mouseEventButtonNumber),
                             click: event.getIntegerValueField(.mouseEventClickState), group: event.getIntegerValueField(.mouseEventNumber), flags: event.flags,
                             code: event.getIntegerValueField(.keyboardEventKeycode), text: String(decoding: units.prefix(length), as: UTF16.self),
                             wheel: CGVector(dx: Double(event.getIntegerValueField(.scrollWheelEventPointDeltaAxis2)), dy: Double(event.getIntegerValueField(.scrollWheelEventPointDeltaAxis1))),
                             continuous: event.getIntegerValueField(.scrollWheelEventIsContinuous) != 0,
                             tagged: event.getIntegerValueField(.eventSourceUserData) == AgentInputTag.value, media: system.flatMap { $0.subtype.rawValue == 8 ? $0.data1 : nil }, at: (Double(time) - 5_000_000_000) / 1_000_000))
        if system == nil, ![.keyDown, .keyUp, .flagsChanged, .scrollWheel].contains(event.type) { cursor = event.location }
    }

    @discardableResult
    func run(_ params: String, ticket: ScreenTicket? = nil, verify: (LookExpectation, CGPoint) throws -> Void = { _, _ in }) throws -> JSONValue {
        let request = try NativeRequest(data: Data(#"{"id":"1","method":"screenInput","params":\#(params)}"#.utf8))
        return try hands.perform(ScreenInput(RequestParameters(request)), ticket: ticket ?? self.ticket, verify: verify)
    }

    /// 报这个错，而不是别的。
    func refuses(_ params: String, _ code: String, verify: (LookExpectation, CGPoint) throws -> Void = { _, _ in }) -> Bool {
        do { try run(params, verify: verify); return false } catch { return (error as? NativeFailure)?.code == code }
    }

    var types: [CGEventType] { posted.map(\.type) }
    var times: [Double] { posted.map { ($0.at * 10).rounded() / 10 } }
}

private let stopped = CancellationLatch.stopped

// ───── 点击 ─────

@Test func aClickMovesPressesAndReleasesInRhythm() throws {
    let desk = FakeDesk()
    let reply = try desk.run(#"{"do":"click","x":300,"y":200}"#)
    #expect(desk.types == [.mouseMoved, .leftMouseDown, .leftMouseUp])
    #expect(desk.times == [0, 12, 34])
    #expect(desk.posted.allSatisfy { $0.point == CGPoint(x: 300, y: 200) && $0.tagged && $0.flags.isEmpty })
    #expect(desk.posted[1].click == 1 && desk.posted[2].click == 1 && desk.posted[1].group == desk.posted[2].group)
    // 起作用的是按下那一刻，不是先移过去的那一下。
    #expect(reply["from"].number == 1_800_000_000_012 && reply["at"].number == 1_800_000_000_034)
    #expect(reply["ok"] == .bool(true) && reply["cursor"] == .object(["x": .number(300), "y": .number(200)]))
}

@Test func clicksInARowCountUp() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"click","x":300,"y":200,"count":3}"#)
    #expect(desk.types == [.mouseMoved, .leftMouseDown, .leftMouseUp, .leftMouseDown, .leftMouseUp, .leftMouseDown, .leftMouseUp])
    #expect(desk.posted.dropFirst().map(\.click) == [1, 1, 2, 2, 3, 3])
    #expect(desk.times == [0, 12, 34, 79, 101, 146, 168])
}

@Test func rightAndMiddleButtonsUseTheirOwnEvents() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"click","x":300,"y":200,"button":"right"}"#)
    try desk.run(#"{"do":"click","x":300,"y":200,"button":"middle"}"#)
    #expect(desk.types == [.mouseMoved, .rightMouseDown, .rightMouseUp, .mouseMoved, .otherMouseDown, .otherMouseUp])
    #expect(desk.posted[4].button == 2)
}

@Test func modifiersAreHeldAroundTheClickAndCarriedByIt() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"click","x":300,"y":200,"modifiers":["command","shift"]}"#)
    #expect(desk.types == [.mouseMoved, .flagsChanged, .flagsChanged, .leftMouseDown, .leftMouseUp, .flagsChanged, .flagsChanged])
    #expect([1, 2, 5, 6].map { desk.posted[$0].code } == [55, 56, 56, 55])
    #expect(desk.posted[3].flags == [.maskCommand, .maskShift] && desk.posted[4].flags == [.maskCommand, .maskShift])
    #expect(desk.posted[5].flags == .maskCommand && desk.posted[6].flags.isEmpty)
}

@Test func aModifierTheUserIsHoldingIsNeitherPressedNorReleased() throws {
    let desk = FakeDesk()
    desk.userKeys = [58]
    try desk.run(#"{"do":"click","x":300,"y":200,"modifiers":["option"]}"#)
    #expect(desk.types == [.mouseMoved, .leftMouseDown, .leftMouseUp])
    #expect(desk.posted[1].flags == .maskAlternate)
}

@Test func withoutAPointTheClickLandsWhereTheMouseIs() throws {
    let desk = FakeDesk()
    desk.cursor = CGPoint(x: -400, y: 700)
    try desk.run(#"{"do":"click"}"#)
    #expect(desk.posted.allSatisfy { $0.point == CGPoint(x: -400, y: 700) })
}

@Test func stoppingWhileTheButtonIsDownReleasesItAtOnce() throws {
    let desk = FakeDesk()
    desk.plan(20) { desk.ticket.cancel(stopped) }
    #expect(desk.refuses(#"{"do":"click","x":300,"y":200,"count":2}"#, "NATIVE_STOPPED"))
    #expect(desk.types == [.mouseMoved, .leftMouseDown, .leftMouseUp])
    #expect(desk.times.last == 20)
}

@Test func stoppingBeforeThePressSendsNoPress() throws {
    let desk = FakeDesk()
    desk.plan(5) { desk.ticket.cancel(stopped) }
    #expect(desk.refuses(#"{"do":"click","x":300,"y":200,"modifiers":["command"]}"#, "NATIVE_STOPPED"))
    // 命令键刚按下去，松开；鼠标键没按过。
    #expect(desk.types == [.mouseMoved, .flagsChanged, .flagsChanged])
}

// ───── 照样子点（reflex） ─────

@Test func aStrikeAsksWhereToPressAtTheLastMoment() throws {
    let place = CGPoint(x: 300, y: 200)
    /// 从头点一下，按之前问到的是 `aim`。返回叫了几声、各在哪儿和什么时候。
    func strike(_ desk: FakeDesk, _ aim: CGPoint?) throws -> [(point: CGPoint, at: Double)] {
        var pressed: [(point: CGPoint, at: Double)] = []
        defer { told = pressed }
        try desk.hands.strike(ScreenInput(.click), at: place, ticket: desk.ticket, aim: { rest in try rest(); return aim }, pressed: { pressed.append(($0, $1 - 1_800_000_000_000)) })
        return pressed
    }
    var told: [(point: CGPoint, at: Double)] = []
    // 没动地方：和普通的点一下一模一样。
    let still = FakeDesk(), hit = try strike(still, place)
    #expect(still.types == [.mouseMoved, .leftMouseDown, .leftMouseUp] && still.times == [0, 12, 34])
    #expect(hit.count == 1 && hit[0].point == place && hit[0].at == 12)
    // 挪开了几点：跟过去再按，不多等。
    let moved = FakeDesk(), spot = CGPoint(x: 306, y: 197), other = try strike(moved, spot)
    #expect(moved.types == [.mouseMoved, .mouseMoved, .leftMouseDown, .leftMouseUp] && moved.times == [0, 12, 12, 34])
    #expect(moved.posted.dropFirst().allSatisfy { $0.point == spot } && other.first?.point == spot)
    // 没了：只是移过去，不按。
    let gone = FakeDesk()
    #expect(try strike(gone, nil).isEmpty && gone.types == [.mouseMoved])
    // 按着的时候被叫停：松开，也算按过。
    let halted = FakeDesk()
    halted.plan(20) { halted.ticket.cancel(stopped) }
    #expect(performing: { try strike(halted, place) }, throws: { ($0 as? NativeFailure)?.code == "NATIVE_STOPPED" })
    #expect(halted.types == [.mouseMoved, .leftMouseDown, .leftMouseUp] && halted.times.last == 20 && told.count == 1)
    // 挪过去的那一点上是不许动的应用：不按。
    let barred = FakeDesk()
    barred.windows = { $0 == spot ? "com.apple.SecurityAgent" : "com.example.editor" }
    #expect(performing: { try strike(barred, spot) }, throws: { ($0 as? NativeFailure)?.code == "SYSTEM_DIALOG" })
    #expect(barred.types == [.mouseMoved])
}

// ───── 移动、拖动 ─────

@Test func aTimedMoveEasesAlongALineAtScreenRate() throws {
    let desk = FakeDesk()
    let reply = try desk.run(#"{"do":"move","x":700,"y":400,"durationMs":300}"#)
    #expect(desk.posted.count == 36 && desk.types.allSatisfy { $0 == .mouseMoved })
    #expect(desk.posted.last?.point == CGPoint(x: 700, y: 400))
    let gaps = zip(desk.posted, desk.posted.dropFirst()).map { $1.at - $0.at }
    #expect(gaps.allSatisfy { abs($0 - 300.0 / 36) < 0.01 })
    let steps = zip([CGPoint(x: 100, y: 100)] + desk.posted.map(\.point), desk.posted.map(\.point)).map { hypot($1.x - $0.x, $1.y - $0.y) }
    #expect(steps[0] < 2 && steps[35] < 2 && steps[17] > 30)
    // 走的是直线。
    #expect(desk.posted.allSatisfy { abs(($0.point.x - 100) - ($0.point.y - 100) * 2) < 0.01 })
    #expect(reply["from"].number == 1_800_000_000_000)
}

@Test func anInstantMoveIsOneEvent() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"move","x":700,"y":400}"#)
    #expect(desk.types == [.mouseMoved])
}

@Test func aStopInterruptsAMoveMidway() throws {
    let desk = FakeDesk()
    desk.plan(100) { desk.ticket.cancel(stopped) }
    #expect(desk.refuses(#"{"do":"move","x":700,"y":400,"durationMs":1000}"#, "NATIVE_STOPPED"))
    #expect((11...13).contains(desk.posted.count) && desk.cursor.x < 200)
}

@Test func aDragPressesWalksThroughEveryCornerAndReleasesAtTheEnd() throws {
    let desk = FakeDesk()
    let reply = try desk.run(#"{"do":"drag","path":[[200,200],[400,200],[400,300]]}"#)
    #expect(desk.types.prefix(2) == [.mouseMoved, .leftMouseDown] && desk.types.last == .leftMouseUp)
    let walk = desk.posted.dropFirst(2).dropLast()
    #expect(walk.count == 20 && walk.allSatisfy { $0.type == .leftMouseDragged })
    #expect(walk.contains { $0.point == CGPoint(x: 400, y: 200) } && walk.last?.point == CGPoint(x: 400, y: 300))
    // 移到起点 15 毫秒后按下，按住 25 毫秒才走，8 毫秒一步，到了停 15 毫秒再松。
    #expect(desk.times.prefix(4) == [0, 15, 40, 48] && desk.times.last == 40 + 19 * 8 + 15)
    #expect(desk.posted.last?.point == CGPoint(x: 400, y: 300))
    #expect(Set(desk.posted.dropFirst().map(\.group)).count == 1)
    #expect(reply["from"].number == 1_800_000_000_015)
}

/// 画画：先按住一会儿，每个尖角停一下（真机上的画板会吃掉落笔、收笔时的小折线，尖角落在两帧中间就成了圆的）。
@Test func aPenStrokeWaitsBeforeMovingAndAtEveryCorner() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"drag","path":[[200,200],[240,200],[240,240],[280,241]],"durationMs":120,"holdMs":120,"cornerMs":24}"#)
    // 15 按下，按住 120，一段 5 步每步 8；两个直角各多停 24。最后停 24 再松。
    let walk = desk.posted.dropFirst(2).dropLast()
    let expected = [135, 199, 263].flatMap { start in stride(from: start, to: start + 40, by: 8) }
    #expect(walk.map { Int($0.at) } == expected)
    #expect(desk.times.last == 319)
    // 弯得很慢的曲线不停。
    let curve = FakeDesk()
    try curve.run(#"{"do":"drag","path":[[200,200],[240,200],[280,210],[320,230]],"durationMs":120,"cornerMs":24}"#)
    let steps = curve.posted.dropFirst(2).dropLast().map { Int($0.at) }
    #expect(Set(zip(steps, steps.dropFirst()).map { $1 - $0 }) == [8])
}

/// 鼠标停在胶囊上时，它那块透明的大面板连没画东西的地方也接着鼠标：底下的才是要点的。
@Test func ourOwnPanelsAreLookedThrough() {
    let owners: [UInt32: (pid: Int32, bundle: String?)] = [9: (70, nil), 8: (70, nil), 5: (42, "com.example.board"), 4: (43, "com.apple.UserNotificationCenter")]
    func bundle(_ stack: [Int], shell: Set<Int32> = [70]) -> String? {
        TouchTarget.bundle(skipping: shell, window: { below in below == 0 ? stack.first ?? 0 : stack.drop { $0 != below }.dropFirst().first ?? 0 }, owner: { owners[$0] })
    }
    #expect(bundle([5]) == "com.example.board" && bundle([9, 8, 5, 4]) == "com.example.board")
    // 系统弹窗正好在胶囊那块面板底下，也认得出来。
    #expect(bundle([9, 4, 5]) == "com.apple.UserNotificationCenter")
    // 不知道哪个是外壳、底下什么都没有、窗口刚好没了：说不上来。
    #expect(bundle([9, 5], shell: []) == nil && bundle([9]) == nil && bundle([]) == nil && bundle([7]) == nil)
    // 系统老是还同一个窗口，也不会转不出来。
    #expect(TouchTarget.bundle(skipping: [70], window: { _ in 9 }, owner: { owners[$0] }) == nil)
}

@Test func aSlowDragTakesTheAskedTime() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"drag","path":[[200,200],[600,200]],"durationMs":400}"#)
    #expect(desk.posted.count == 2 + 50 + 1)
}

@Test func aStoppedDragGoesBackToWhereItWasPressed() throws {
    let desk = FakeDesk()
    desk.plan(100) { desk.ticket.cancel(stopped) }
    #expect(desk.refuses(#"{"do":"drag","path":[[200,200],[600,200]],"durationMs":400}"#, "NATIVE_STOPPED"))
    let tail = Array(desk.posted.suffix(2))
    #expect(tail.map(\.type) == [.leftMouseDragged, .leftMouseUp])
    #expect(tail.allSatisfy { $0.point == CGPoint(x: 200, y: 200) })
    #expect(tail[1].at - tail[0].at == 16)
}

// ───── 按住不放 ─────

@Test func aHeldButtonTurnsMovesIntoDragsUntilItIsReleased() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"down","x":200,"y":200}"#)
    desk.userButtons = [0] // 系统看来左键按着：是我们自己按的，不算用户的
    try desk.run(#"{"do":"move","x":300,"y":260}"#)
    #expect(desk.refuses(#"{"do":"click","x":10,"y":10}"#, "INPUT_BUSY"))
    try desk.run(#"{"do":"up","x":340,"y":260}"#)
    #expect(desk.types == [.mouseMoved, .leftMouseDown, .leftMouseDragged, .leftMouseDragged, .leftMouseUp])
    #expect(desk.posted.last?.point == CGPoint(x: 340, y: 260))
    #expect(Set(desk.posted.dropFirst().map(\.group)).count == 1)
    desk.userButtons = []
    #expect(desk.refuses(#"{"do":"up"}"#, "INVALID_ARGUMENT"))
}

@Test func anOutOfBandStopReleasesAHeldButtonWhereItWasPressed() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"down","x":200,"y":200}"#)
    try desk.run(#"{"do":"move","x":300,"y":260}"#)
    #expect(desk.held.releaseForStop(connection: desk.ticket.connectionID, settle: {}).count == 1)
    #expect(desk.types.suffix(2) == [.leftMouseDragged, .leftMouseUp])
    #expect(desk.posted.last?.point == CGPoint(x: 200, y: 200))
    // 松开之后照常能点，也不会再松一次。
    #expect(desk.refuses(#"{"do":"up"}"#, "INVALID_ARGUMENT"))
    try desk.run(#"{"do":"click","x":10,"y":10}"#)
    #expect(desk.types.last == .leftMouseUp)
}

@Test func aClosedConnectionReleasesItsButtonAndAnotherConnectionCannotTakeIt() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"down","x":200,"y":200}"#)
    let other = ScreenTicket()
    #expect(throws: NativeFailure.self) { try desk.run(#"{"do":"click","x":10,"y":10}"#, ticket: other) }
    #expect(throws: NativeFailure.self) { try desk.run(#"{"do":"up"}"#, ticket: other) }
    desk.held.releaseForStop(connection: desk.ticket.connectionID, settle: {})
    #expect(desk.types.last == .leftMouseUp && desk.posted.last?.point == CGPoint(x: 200, y: 200))
    try desk.run(#"{"do":"click","x":10,"y":10}"#, ticket: other)
}

@Test func droppingOnAnApplicationThatIsNotAllowedGoesBack() throws {
    let desk = FakeDesk()
    desk.windows = { $0.x < 500 ? "com.example.editor" : "com.example.mail" }
    try desk.run(#"{"do":"down","x":200,"y":200,"onlyBundleIds":["com.example.editor"]}"#)
    try desk.run(#"{"do":"move","x":300,"y":200,"onlyBundleIds":["com.example.editor"]}"#)
    #expect(desk.refuses(#"{"do":"up","x":800,"y":200,"onlyBundleIds":["com.example.editor"]}"#, "APP_NOT_ALLOWED"))
    #expect(desk.types.suffix(2) == [.leftMouseDragged, .leftMouseUp])
    #expect(desk.posted.last?.point == CGPoint(x: 200, y: 200))
}

// ───── 滚动 ─────

@Test func scrollingDownSendsNegativeWheelPixelsAfterMovingThere() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"scroll","x":500,"y":400,"dy":360,"dx":-30}"#)
    #expect(desk.types == [.mouseMoved, .scrollWheel, .scrollWheel, .scrollWheel, .scrollWheel])
    let wheels = desk.posted.dropFirst()
    #expect(wheels.reduce(0) { $0 + $1.wheel.dy } == -360 && wheels.reduce(0) { $0 + $1.wheel.dx } == 30)
    #expect(wheels.allSatisfy { $0.point == CGPoint(x: 500, y: 400) && $0.continuous && $0.tagged })
    #expect(desk.times == [0, 12, 20, 28, 36])
}

@Test func aLongScrollIsSplitWithoutLosingAPixel() {
    for value in [1.0, 99, 100, 101, 777, 5000, -4321] {
        let steps = ScreenPath.scrollSteps(CGVector(dx: value / 3, dy: value))
        #expect(steps.count <= 12)
        #expect(steps.reduce(0) { $0 + Int($1.dy) } == Int(value))
        #expect(steps.reduce(0) { $0 + Int($1.dx) } == Int((value / 3).rounded()))
    }
}

// ───── 键盘 ─────

@Test func textIsTypedInSmallPiecesWithoutBreakingACharacter() throws {
    let desk = FakeDesk()
    let text = "你好，Hammock 会打字了👨‍👩‍👧‍👦e\u{301}!\n第二行\t完"
    try desk.run(#"{"do":"type","text":"\#(text.replacingOccurrences(of: "\n", with: "\\n").replacingOccurrences(of: "\t", with: "\\t"))"}"#)
    let downs = desk.posted.filter { $0.type == .keyDown }, ups = desk.posted.filter { $0.type == .keyUp }
    #expect(downs.count == ups.count && downs.count * 2 == desk.posted.count)
    let typed = downs.map { $0.code == 36 ? "\n" : $0.code == 48 ? "\t" : $0.text }
    #expect(typed.joined() == text)
    #expect(typed.allSatisfy { $0.utf16.count <= 16 })
    #expect(typed.contains { $0.contains("👨‍👩‍👧‍👦") } && typed.contains { $0.contains("e\u{301}") })
    #expect(desk.posted.allSatisfy { $0.flags.isEmpty && $0.tagged })
    // 按下 6 毫秒松开，隔 10 毫秒下一段。
    let start = desk.times[0]
    #expect(desk.times.prefix(4).map { $0 - start } == [0, 6, 16, 22])
}

@Test func aCharacterLongerThanOnePieceIsStillTypedWhole() {
    let long = "e" + String(repeating: "\u{301}", count: 40)
    let pieces = ScreenTextPiece.split("a" + long + "b")
    var units: [UInt16] = []
    for case .text(let part) in pieces {
        #expect((1...16).contains(part.count))
        units += part
    }
    #expect(String(decoding: units, as: UTF16.self) == "a" + long + "b")
    #expect(ScreenTextPiece.split("a\r\nb") == [.text([97]), .key(36), .text([98])])
}

@Test func englishGoesAroundTheInputMethodAndChineseDoesNotNeedTo() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"type","text":"只有汉字"}"#)
    #expect(desk.bypassed == 0)
    try desk.run(#"{"do":"type","text":"打开 GitHub"}"#)
    #expect(desk.bypassed == 1 && desk.restored == 1)
    desk.plan(desk.posted.last!.at + 200) { desk.ticket.cancel(stopped) }
    #expect(desk.refuses(#"{"do":"type","text":"\#(String(repeating: "abcdefgh", count: 40))"}"#, "NATIVE_STOPPED"))
    // 打到一半被叫停也要换回来。
    #expect(desk.bypassed == 2 && desk.restored == 2)
    #expect(desk.types.last == .keyUp)
}

@Test func typingStopsWhenAPasswordFieldOrAnotherApplicationComesForward() throws {
    let long = String(repeating: "一二三四五六七八", count: 6)
    let desk = FakeDesk()
    desk.plan(18) { desk.secure = true }
    #expect(desk.refuses(#"{"do":"type","text":"\#(long)"}"#, "SECURE_INPUT"))
    #expect(desk.posted.filter { $0.type == .keyDown }.count == 2)
    let other = FakeDesk()
    other.plan(18) { other.front = "com.example.chat" }
    #expect(other.refuses(#"{"do":"type","text":"\#(long)","onlyBundleIds":["com.example.editor"]}"#, "APP_NOT_ALLOWED"))
    #expect(other.posted.filter { $0.type == .keyDown }.count == 2)
}

@Test func aShortcutHoldsItsModifiersAroundTheKey() throws {
    let desk = FakeDesk()
    let reply = try desk.run(#"{"do":"key","key":"s","modifiers":["command","shift"]}"#)
    #expect(desk.types == [.flagsChanged, .flagsChanged, .keyDown, .keyUp, .flagsChanged, .flagsChanged])
    #expect(desk.posted[2].code == 1 && desk.posted[2].flags == [.maskCommand, .maskShift])
    #expect(desk.times == [0, 8, 16, 36, 36, 36])
    #expect(reply["from"].number == 1_800_000_000_016)
}

@Test func arrowsAndFunctionKeysCarryTheirOwnFlagsAndPlusIsShiftEquals() throws {
    let desk = FakeDesk()
    try desk.run(#"{"do":"key","key":"down"}"#)
    #expect(desk.posted[0].flags == [.maskNumericPad, .maskSecondaryFn] && desk.posted[0].code == 125)
    try desk.run(#"{"do":"key","key":"f5"}"#)
    #expect(desk.posted[2].flags == .maskSecondaryFn)
    try desk.run(#"{"do":"key","key":"return","holdMs":300}"#)
    #expect(desk.posted[4].flags.isEmpty && desk.posted[5].at - desk.posted[4].at == 300)
    #expect(try ScreenKey("+", modifiers: ["command"]) == ScreenKey("=", modifiers: ["command", "shift"]))
}

@Test func aHeldKeyIsReleasedWhenStopped() throws {
    let desk = FakeDesk()
    desk.plan(50) { desk.ticket.cancel(stopped) }
    #expect(desk.refuses(#"{"do":"key","key":"a","modifiers":["option"],"holdMs":3000}"#, "NATIVE_STOPPED"))
    #expect(desk.types == [.flagsChanged, .keyDown, .keyUp, .flagsChanged])
    #expect(desk.times.last == 50)
}

// ───── 不该动的时候 ─────

@Test func nothingIsSentWhenItMustNotBe() throws {
    let click = #"{"do":"click","x":300,"y":200}"#, type = #"{"do":"type","text":"好"}"#
    let desk = FakeDesk()
    desk.locked = true
    #expect(desk.refuses(click, "SESSION_LOCKED"))
    desk.locked = nil
    #expect(desk.refuses(click, "SESSION_UNAVAILABLE"))
    desk.locked = false
    desk.trusted = false
    #expect(desk.refuses(click, "PERMISSION_DENIED"))
    desk.trusted = true
    desk.secure = true
    #expect(desk.refuses(type, "SECURE_INPUT") && desk.refuses(#"{"do":"key","key":"a"}"#, "SECURE_INPUT"))
    desk.secure = false
    desk.userButtons = [0]
    #expect(desk.refuses(click, "INPUT_BUSY") && desk.refuses(#"{"do":"move","x":1,"y":1}"#, "INPUT_BUSY"))
    desk.userButtons = []
    #expect(desk.refuses(#"{"do":"click","x":5000,"y":200}"#, "INVALID_ARGUMENT"))
    #expect(desk.refuses(#"{"do":"click","x":300,"y":200,"onlyBundleIds":["com.example.other"]}"#, "APP_NOT_ALLOWED"))
    #expect(desk.refuses(#"{"do":"click","x":300,"y":200,"onlyBundleIds":[]}"#, "APP_NOT_ALLOWED"))
    #expect(desk.refuses(#"{"do":"type","text":"好","onlyBundleIds":["com.example.other"]}"#, "APP_NOT_ALLOWED"))
    // 拖动的每个拐点都要在名单里。
    desk.windows = { $0.x < 500 ? "com.example.editor" : nil }
    #expect(desk.refuses(#"{"do":"drag","path":[[100,100],[900,100]],"onlyBundleIds":["com.example.editor"]}"#, "APP_NOT_ALLOWED"))
    #expect(desk.posted.isEmpty)
}

/// 授权、密码这类系统弹窗：点它、拖过去、它在最前面时按回车打字，都不做。名单里写了它也不行。
@Test func systemDialogsAreNeverTouched() {
    let desk = FakeDesk()
    let dialog = "com.apple.UserNotificationCenter"
    desk.windows = { $0.x < 500 ? "com.example.editor" : dialog }
    for params in [#"{"do":"click","x":800,"y":200}"#, #"{"do":"click","x":800,"y":200,"onlyBundleIds":["com.apple.UserNotificationCenter"]}"#,
                   #"{"do":"down","x":800,"y":200}"#, #"{"do":"scroll","x":800,"y":200,"dy":30}"#, #"{"do":"drag","path":[[100,100],[900,100]]}"#] {
        #expect(desk.refuses(params, "SYSTEM_DIALOG"), "\(params)")
    }
    desk.front = dialog
    for params in [#"{"do":"key","key":"return"}"#, #"{"do":"key","key":"space"}"#, #"{"do":"type","text":"好"}"#] { #expect(desk.refuses(params, "SYSTEM_DIALOG"), "\(params)") }
    #expect(desk.posted.isEmpty)
    // 媒体键不是发给它的；弹窗旁边照常能点。
    #expect(throws: Never.self) { try desk.run(#"{"do":"key","key":"playpause"}"#) }
    #expect(throws: Never.self) { try desk.run(#"{"do":"click","x":100,"y":200}"#) }
}

/// 打到一半弹出来的：后面的字不再打，免得一个空格、一个回车替用户点了“允许”。
@Test func aSystemDialogAppearingMidwayStopsTheTyping() {
    let desk = FakeDesk()
    desk.plan(18) { desk.front = "com.apple.tcc.AuthorizationPromptService" }
    let long = String(repeating: "一段很长的话。", count: 20)
    #expect(desk.refuses(#"{"do":"type","text":"\#(long)"}"#, "SYSTEM_DIALOG"))
    #expect(desk.posted.filter { $0.type == .keyDown }.count == 2)
}

/// 还在核对名单，就被叫停了：一个事件都不发，鼠标也不先挪过去。
@Test func stoppingWhileThingsAreBeingCheckedSendsNothing() {
    let desk = FakeDesk()
    desk.windows = { [unowned desk] _ in desk.ticket.cancel(stopped); return "com.example.editor" }
    #expect(desk.refuses(#"{"do":"click","x":300,"y":200,"onlyBundleIds":["com.example.editor"]}"#, "NATIVE_STOPPED"))
    #expect(desk.posted.isEmpty)
}

@Test func aChangedTargetStopsTheActionBeforeAnyEvent() throws {
    let desk = FakeDesk()
    var asked: [(LookExpectation, CGPoint)] = []
    let changed: (LookExpectation, CGPoint) throws -> Void = { asked.append(($0, $1)); throw NativeFailure(code: "LOOK_CHANGED", message: "") }
    #expect(desk.refuses(#"{"do":"click","x":300,"y":200,"expect":{"seq":7}}"#, "LOOK_CHANGED", verify: changed))
    #expect(desk.refuses(#"{"do":"click","x":300,"y":200,"expect":{"seq":7,"x":310,"y":205,"radius":40,"tolerance":0.5}}"#, "LOOK_CHANGED", verify: changed))
    #expect(desk.posted.isEmpty)
    #expect(asked[0].0 == LookExpectation(seq: 7) && asked[0].1 == CGPoint(x: 300, y: 200))
    #expect(asked[1].0 == LookExpectation(seq: 7, point: CGPoint(x: 310, y: 205), radius: 40, tolerance: 0.5))
}

@Test func badParametersAreRefused() throws {
    let desk = FakeDesk()
    for params in [#"{"do":"fly"}"#, #"{"do":"click","x":1}"#, #"{"do":"click","x":1,"y":1,"count":4}"#, #"{"do":"drag","path":[[1,1]]}"#, #"{"do":"scroll","x":1,"y":1}"#,
                   #"{"do":"key"}"#, #"{"do":"key","key":"不存在"}"#, #"{"do":"type"}"#, #"{"do":"type","text":""}"#, #"{"do":"click","button":"left","expect":{"x":1}}"#,
                   #"{"do":"click","x":1,"y":1,"speed":3}"#, #"{"do":"click","x":1,"y":1,"button":"fourth"}"#, #"{"do":"click","x":1,"y":1,"modifiers":["hyper"]}"#] {
        #expect(desk.refuses(params, "INVALID_ARGUMENT"), "\(params)")
    }
    #expect(desk.posted.isEmpty)
}

// ───── 媒体键 ─────

@Test func mediaKeysArePressedAndReleasedOnce() throws {
    // 编号是系统头文件里定的。
    for (name, code) in [("playpause", 16), ("next", 17), ("previous", 18), ("volumeup", 0), ("volumedown", 1), ("mute", 7), ("brightnessup", 2), ("BrightnessDown", 3)] {
        let desk = FakeDesk()
        let reply = try desk.run(#"{"do":"key","key":"\#(name)"}"#)
        #expect(desk.posted.map(\.media) == [code << 16 | 0xA00, code << 16 | 0xB00], "\(name)")
        #expect(desk.posted.allSatisfy(\.tagged) && desk.times == [0, 20])
        #expect(reply["from"].number == 1_800_000_000_000 && reply["cursor"] == .object(["x": .number(100), "y": .number(100)]))
    }
}

/// 不是发给最前面那个应用的：名单、落点的样子、密码框都管不着。
@Test func mediaKeysDoNotCareWhatIsInFront() throws {
    let desk = FakeDesk()
    desk.secure = true
    try desk.run(#"{"do":"key","key":"mute","onlyBundleIds":[],"expect":{"seq":1,"x":5,"y":5}}"#) { _, _ in throw NativeFailure(code: "LOOK_CHANGED", message: "变了") }
    #expect(desk.posted.count == 2)
    #expect(desk.refuses(#"{"do":"key","key":"mute","modifiers":["shift"]}"#, "INVALID_ARGUMENT"))
    desk.locked = true
    #expect(desk.refuses(#"{"do":"key","key":"mute"}"#, "SESSION_LOCKED"))
    #expect(desk.posted.count == 2)
}

@Test func aStoppedMediaKeyIsStillReleased() {
    let desk = FakeDesk()
    desk.plan(300) { desk.ticket.cancel(stopped) }
    #expect(desk.refuses(#"{"do":"key","key":"volumeup","holdMs":2000}"#, "NATIVE_STOPPED"))
    #expect(desk.posted.map(\.media) == [0xA00, 0xB00] && desk.times == [0, 300])
}
