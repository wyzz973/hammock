// Pointer event fields and pacing follow DSH's MIT-licensed Cua Driver adaptation.
import CoreGraphics
import Foundation

/// 鼠标事件怎么造。
enum PointerInput {
    static func event(_ type: CGEventType, at screen: CGPoint, button: CGMouseButton, group: Int64, flags: CGEventFlags, clickState: Int64) throws -> CGEvent {
        guard let event = CGEvent(mouseEventSource: try CGEventSource.agentInput(), mouseType: type, mouseCursorPosition: screen, mouseButton: button) else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Could not create system mouse event")
        }
        event.flags = flags
        event.setIntegerValueField(.mouseEventNumber, value: group)
        event.setIntegerValueField(.mouseEventClickState, value: type == .mouseMoved ? 0 : clickState)
        return event
    }

    /// 用户自己正按着鼠标键（不算 `owned` 里我们按着的），这时插手会搅乱他的拖拽。
    static func requireReleasedButtons(except owned: [CGMouseButton], isPressed: (CGMouseButton) -> Bool) throws {
        if [CGMouseButton.left, .right, .center].contains(where: { !owned.contains($0) && isPressed($0) }) {
            throw NativeFailure(code: "INPUT_BUSY", message: "Wait for the held mouse button to be released before requesting system mouse input")
        }
    }

    static func button(_ name: String) throws -> CGMouseButton {
        switch name {
        case "left": return .left
        case "right": return .right
        case "middle": return .center
        default: throw NativeFailure(code: "INVALID_ARGUMENT", message: "Unsupported mouse button")
        }
    }
    static func down(_ button: CGMouseButton) -> CGEventType {
        button == .left ? .leftMouseDown : button == .right ? .rightMouseDown : .otherMouseDown
    }
    static func up(_ button: CGMouseButton) -> CGEventType {
        button == .left ? .leftMouseUp : button == .right ? .rightMouseUp : .otherMouseUp
    }
    static func dragged(_ button: CGMouseButton) -> CGEventType {
        button == .left ? .leftMouseDragged : button == .right ? .rightMouseDragged : .otherMouseDragged
    }
}
