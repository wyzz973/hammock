// 用户自己动了键鼠要说一声：哪些算、多久说一次、什么时候开始听和停。监视是假的，不听真的键鼠；事件只在本地造，不发出去。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

private let ms: UInt64 = 1_000_000

private func told(_ moments: [(Double, InputMoment)]) -> [String] {
    var gate = InputGate()
    return moments.compactMap { at, moment in gate.passes(moment, at: 10_000 * ms + UInt64(at * 1_000_000)) ? "\(moment.kind.rawValue)@\(Int(at))" : nil }
}

@Test func aNudgedMouseIsNotTheUser() {
    // 抖几下，一共不到 24 点。
    #expect(told([(0, .init(kind: .move, travel: 8)), (50, .init(kind: .move, travel: 8)), (100, .init(kind: .move, travel: 8))]).isEmpty)
    // 够远了才算。
    #expect(told([(0, .init(kind: .move, travel: 10)), (100, .init(kind: .move, travel: 10)), (200, .init(kind: .move, travel: 10))]) == ["move@200"])
    // 慢慢蹭的，300 毫秒之前的不攒着。
    #expect(told((0..<10).map { (Double($0) * 200, .init(kind: .move, travel: 11)) }).isEmpty)
}

@Test func theSameThingIsNotSaidTooOften() {
    let dragging = (0..<20).map { (Double($0) * 50, InputMoment(kind: .move, travel: 40)) }
    #expect(told(dragging) == ["move@0", "move@200", "move@400", "move@600", "move@800"])
    #expect(told([(0, .init(kind: .key)), (100, .init(kind: .key)), (150, .init(kind: .click)), (200, .init(kind: .scroll))]) == ["key@0", "scroll@200"])
}

/// 会话听到动鼠标只是让一让，听到点击才停手：紧跟着的点击不能被刚说过的那条挡掉。
@Test func aClickRightAfterAMoveStillCounts() {
    #expect(told([(0, .init(kind: .move, travel: 60)), (90, .init(kind: .click)), (120, .init(kind: .move, travel: 60))]) == ["move@0", "click@90"])
}

private func key(_ code: CGKeyCode, down: Bool = true) throws -> CGEvent { try #require(CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)) }

@Test func eventsAreSortedIntoKinds() throws {
    let move = try #require(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: 900, y: 500), mouseButton: .left))
    move.setIntegerValueField(.mouseEventDeltaX, value: 3)
    move.setIntegerValueField(.mouseEventDeltaY, value: -4)
    // 走了多远看设备报的位移，不看位置：我们刚把鼠标挪走的那一段不算他的。
    let own = Int32.max
    #expect(InputMoment(move, type: .mouseMoved, ownPID: own) == InputMoment(kind: .move, travel: 5))
    #expect(InputMoment(move, type: .leftMouseDragged, ownPID: own)?.kind == .move)
    #expect(InputMoment(move, type: .rightMouseDown, ownPID: own)?.kind == .click)
    #expect(InputMoment(move, type: .scrollWheel, ownPID: own)?.kind == .scroll)
    #expect(InputMoment(try key(0), type: .keyDown, ownPID: own)?.kind == .key)
    // 松开、只按修饰键的不算。
    #expect(InputMoment(try key(0, down: false), type: .keyUp, ownPID: own) == nil)
    #expect(InputMoment(try key(55), type: .flagsChanged, ownPID: own) == nil)
    #expect(InputMoment(move, type: .leftMouseUp, ownPID: own) == nil)
}

@Test func ourOwnEventsAreNotTheUser() throws {
    let event = try key(0)
    AgentInputTag.stamp(event)
    #expect(InputMoment(event, type: .keyDown, ownPID: .max) == nil)
    // 没带标记，但是本进程造的。
    let bare = try key(0)
    bare.setIntegerValueField(.eventSourceUnixProcessID, value: 4242)
    #expect(InputMoment(bare, type: .keyDown, ownPID: 4242) == nil)
    #expect(InputMoment(bare, type: .keyDown, ownPID: 4243) != nil)
}

private final class ToyTap: InputTap, @unchecked Sendable {
    var starts = 0, stops = 0, refused = false
    private var deliver: (@Sendable (InputMoment) -> Void)?
    func start(_ deliver: @escaping @Sendable (InputMoment) -> Void) throws {
        if refused { throw NativeFailure(code: "PERMISSION_DENIED", message: "没有权限") }
        starts += 1
        self.deliver = deliver
    }
    func stop() { stops += 1; deliver = nil }
    func feel(_ moment: InputMoment) { deliver?(moment) }
}

private final class Heard: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String] = []
    var list: [String] { lock.withLock { items } }
    func add(_ item: String) { lock.withLock { items.append(item) } }
}

@Test func everyListenerHearsAndTheLastOneTurnsItOff() throws {
    let tap = ToyTap(), heard = Heard(), a = UUID(), b = UUID()
    let watch = ScreenInputWatch(tap: tap)
    try watch.set(true, connection: a, hold: { heard.add("a 急停 \($0)") }) { kind, at in heard.add("a \(kind.rawValue)"); #expect(abs(at - EventClock.epochMilliseconds()) < 2000 && at == at.rounded()) }
    try watch.set(true, connection: b) { kind, _ in heard.add("b \(kind.rawValue)") }
    // 再开一次不重复。
    try watch.set(true, connection: a) { _, _ in heard.add("重复") }
    tap.feel(InputMoment(kind: .click))
    #expect(Set(heard.list) == ["a 急停 true", "a click", "b click"])
    try watch.set(false, connection: a) { _, _ in }
    #expect(tap.starts == 1 && tap.stops == 0)
    #expect(heard.list.last == "a 急停 false")
    // 连接断了等于关掉。
    watch.forget(b)
    watch.forget(b)
    #expect(tap.stops == 1)
    tap.feel(InputMoment(kind: .click))
    #expect(heard.list.count == 4)
}

@Test func talkingToTheShellIsNotTakingOver() throws {
    let tap = ToyTap(), heard = Heard(), clock = Heard()
    let watch = ScreenInputWatch(tap: tap, shell: { [66] }, clock: { clock.add("嘀"); return UInt64(clock.list.count) * 1_000 * ms })
    try watch.set(true, connection: UUID()) { kind, _ in heard.add(kind.rawValue) }
    tap.feel(InputMoment(kind: .click, target: 66))
    tap.feel(InputMoment(kind: .key, target: 66))
    #expect(heard.list.isEmpty)
    tap.feel(InputMoment(kind: .key, target: 7))
    tap.feel(InputMoment(kind: .move, travel: 50, target: 66))
    #expect(heard.list == ["key", "move"])
}

@Test func withoutPermissionNothingIsLeftOn() {
    let tap = ToyTap(), heard = Heard(), id = UUID()
    let watch = ScreenInputWatch(tap: tap)
    tap.refused = true
    #expect { try watch.set(true, connection: id, hold: { _ in heard.add("急停") }) { _, _ in } } throws: { ($0 as? NativeFailure)?.code == "PERMISSION_DENIED" }
    watch.forget(id)
    #expect(tap.stops == 0 && heard.list.isEmpty)
}
