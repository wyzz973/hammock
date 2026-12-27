// 按着没松的鼠标键那本台账：谁能再按、怎么松。事件只记下来，不发到桌面。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

private final class Desk {
    let held = HeldInputs()
    private(set) var posted: [(type: CGEventType, x: CGFloat)] = []
    var types: [CGEventType] { posted.map(\.type) }

    private func event(_ type: CGEventType, _ button: CGMouseButton) throws -> CGEvent {
        try #require(CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: 40, y: 10), mouseButton: button))
    }
    func press(_ button: CGMouseButton, by connection: UUID, releaseAt x: CGFloat = 90) throws {
        try held.pointerDown(connection: connection, button: button, down: event(PointerInput.down(button), button), up: event(PointerInput.up(button), button),
                             post: { [self] in posted.append(($0.type, $0.location.x)) }, prepareRelease: { $0.location.x = x })
    }
}

@Test func onlyTheHolderMayPressAnotherButton() throws {
    let desk = Desk(), owner = UUID(), other = UUID()
    try desk.press(.left, by: owner)
    #expect(desk.held.buttons(heldBy: owner) == [.left] && desk.held.buttons(heldBy: other).isEmpty)
    try desk.held.requireAvailable(.right, for: owner)
    for (button, connection) in [(CGMouseButton.left, owner), (.left, other), (.right, other)] {
        #expect(throws: NativeFailure.self) { try desk.held.requireAvailable(button, for: connection) }
        #expect(throws: NativeFailure.self) { try desk.press(button, by: connection) }
    }
    // 没按成的不记，也不发。
    #expect(desk.types == [.leftMouseDown] && desk.held.buttons(heldBy: other).isEmpty)
    try desk.press(.right, by: owner)
    try desk.held.pointerUp(connection: owner, button: .left)
    #expect(desk.held.buttons(heldBy: owner) == [.right])
    desk.held.releaseForStop(connection: owner, settle: {})
    try desk.held.requireAvailable(.left, for: other)
}

@Test func aNormalReleaseGoesWhereTheHolderSaysAndHappensOnce() throws {
    let desk = Desk(), owner = UUID()
    try desk.press(.left, by: owner, releaseAt: 300)
    #expect(throws: NativeFailure.self) { try desk.held.pointerUp(connection: UUID(), button: .left) }
    #expect(throws: NativeFailure.self) { try desk.held.pointerUp(connection: owner, button: .right) }
    try desk.held.pointerUp(connection: owner, button: .left)
    #expect(desk.types == [.leftMouseDown, .leftMouseUp] && desk.posted.last?.x == 300)
    #expect(throws: NativeFailure.self) { try desk.held.pointerUp(connection: owner, button: .left) }
    #expect(desk.held.releaseForStop(connection: owner, settle: {}).isEmpty && desk.posted.count == 2)
}

@Test func aStopDragsEveryButtonBackAndReleasesTheLastPressFirst() throws {
    let desk = Desk(), owner = UUID()
    try desk.press(.left, by: owner)
    try desk.press(.center, by: owner)
    #expect(desk.held.releaseForStop(connection: UUID(), settle: {}).isEmpty)
    var settled: [Int] = []
    let released = desk.held.releaseForStop(connection: owner, settle: { settled.append(desk.posted.count) })
    // 先拖回按下的地方，停一下，再在那里松开。
    #expect(desk.types.dropFirst(2) == [.otherMouseDragged, .otherMouseUp, .leftMouseDragged, .leftMouseUp])
    #expect(desk.posted.dropFirst(2).allSatisfy { $0.x == 40 } && settled == [3, 5])
    #expect(released == ["middle", "left"].map { button in
        .object(["appHandle": .string("screen"), "kind": .string("mouse"), "button": .string(button), "windowId": .string("0"), "mode": .string("system"), "returnedToPress": .bool(true)])
    })
    #expect(desk.held.buttons(heldBy: owner).isEmpty)
}
