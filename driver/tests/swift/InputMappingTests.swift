// Native input identities retain keypad keys and button/modifier distinctions.
import CoreGraphics
import Testing
@testable import HammockDriver

@Test(arguments: [("KP_0", 82), ("KP_1", 83), ("KP_9", 92), ("KP_Enter", 76),
                  ("KP_Add", 69), ("KP_Subtract", 78), ("KP_Multiply", 67), ("KP_Divide", 75),
                  ("KP_Decimal", 65), ("KP_Separator", 95), ("KP_Equal", 81), ("KP_Clear", 71)])
func keypadKeysRetainTheirPhysicalIdentity(_ key: String, _ code: UInt16) throws {
    #expect(try KeyboardInput.keyCode(key) == code)
}

@Test func keypadEnterDiffersFromReturnAndKeypadZeroDiffersFromZero() throws {
    #expect(try KeyboardInput.keyCode("KP_Enter") != KeyboardInput.keyCode("Return"))
    #expect(try KeyboardInput.keyCode("KP_0") != KeyboardInput.keyCode("0"))
    #expect(try KeyboardInput.modifierFlags(["shift", "cmd"]) == [.maskShift, .maskCommand])
    #expect(throws: NativeFailure.self) { try KeyboardInput.modifierFlags(["unsupported"]) }
}

@Test func middleGestureRetainsItsButtonAndEventFamily() throws {
    let button = try PointerInput.button("middle")
    #expect(button == .center)
    #expect(PointerInput.down(button) == .otherMouseDown)
    #expect(PointerInput.dragged(button) == .otherMouseDragged)
    #expect(PointerInput.up(button) == .otherMouseUp)
    #expect(throws: NativeFailure.self) { try PointerInput.button("unsupported") }
}

@Test func everyDeclaredPointerButtonHasANativeMapping() throws {
    let buttons = try #require(NativeProtocol.stringEnums["screenInput"]?["button"])
    for button in buttons { _ = try PointerInput.button(button) }
}

@Test func macOSPointerModifiersMapToTheirEventFlags() throws {
    let modifiers: [(String, CGEventFlags)] = [
        ("command", .maskCommand), ("control", .maskControl), ("ctrl", .maskControl),
        ("option", .maskAlternate), ("alt", .maskAlternate), ("shift", .maskShift), ("fn", .maskSecondaryFn),
    ]
    for (name, flag) in modifiers { #expect(try KeyboardInput.modifierFlags([name]) == flag) }
    do {
        _ = try KeyboardInput.modifierFlags(["win"])
        Issue.record("Accepted the Win modifier on macOS")
    } catch let error as NativeFailure {
        #expect(error.code == "INVALID_ARGUMENT")
    }
}

@Test func pointerEventsCarryTheirClickCountGestureAndModifiers() throws {
    let event = try PointerInput.event(.leftMouseDown, at: CGPoint(x: 3, y: 4), button: .left, group: 7, flags: .maskShift, clickState: 2)
    #expect(event.getIntegerValueField(.mouseEventClickState) == 2 && event.getIntegerValueField(.mouseEventNumber) == 7)
    #expect(event.flags.contains(.maskShift))
}

@Test func syntheticPointerMovementUsesTheSessionSourceAndCountsNoClick() throws {
    let event = try PointerInput.event(.mouseMoved, at: .zero, button: .left, group: 0, flags: [], clickState: 1)
    #expect(CGEventSource(event: event)?.sourceStateID == .combinedSessionState)
    #expect(event.getIntegerValueField(.mouseEventClickState) == 0)
}
