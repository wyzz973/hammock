// 按着没松的鼠标键都记在这一本台账上。登记和按下在同一把锁里：连接断了、被叫停，都知道有哪个键要松。
import CoreGraphics
import Foundation

final class HeldInputs: @unchecked Sendable {
    private struct Press {
        let connection: UUID
        let button: CGMouseButton
        /// 被叫停时拿它把按住的键拖回按下的地方，在那里松开。
        let down: CGEvent
        let up: CGEvent
        let post: (CGEvent) -> Void
        let prepareRelease: (CGEvent) -> Void
    }
    private let lock = NSLock()
    private var pressed: [Press] = []
    // 正在发输入的动作按连接计数。被叫停时等它们发完自己的松开事件，再来松台账上的。
    private let flightCondition = NSCondition()
    private var flights: [UUID: Int] = [:]

    func buttons(heldBy connection: UUID) -> [CGMouseButton] {
        lock.withLock { pressed.filter { $0.connection == connection }.map(\.button) }
    }

    /// 别的连接按着任何一个键，或者自己已经按着这个键，就不能再按。真按下时在锁里还要再查一遍。
    func requireAvailable(_ button: CGMouseButton, for connection: UUID) throws {
        try lock.withLock { try checkAvailable(button, connection) }
    }

    private func checkAvailable(_ button: CGMouseButton, _ connection: UUID) throws {
        if pressed.contains(where: { $0.connection != connection || $0.button == button }) {
            throw NativeFailure(code: "INPUT_BUSY", message: "A mouse button is held; release it before dispatching a conflicting gesture")
        }
    }

    /// `prepareRelease`：正常松开之前改一改松开事件，好松在现在的位置上。
    func pointerDown(connection: UUID, button: CGMouseButton, down: CGEvent, up: CGEvent, post: @escaping (CGEvent) -> Void,
                     prepareRelease: @escaping (CGEvent) -> Void) throws {
        try lock.withLock {
            try checkAvailable(button, connection)
            pressed.append(Press(connection: connection, button: button, down: down, up: up, post: post, prepareRelease: prepareRelease))
            post(down)
        }
    }

    func pointerUp(connection: UUID, button: CGMouseButton) throws {
        try lock.withLock {
            guard let index = pressed.firstIndex(where: { $0.connection == connection && $0.button == button }) else {
                throw RequestParameters.invalid("Release the mouse button through the same connection, application and window that pressed it")
            }
            let press = pressed.remove(at: index)
            press.prepareRelease(press.up)
            press.post(press.up)
        }
    }

    // ───────────────────────── 被叫停、连接断开 ─────────────────────────

    /// 一个会发出成对按下和松开事件的操作开始了。必须与 `endFlight` 成对调用。
    func beginFlight(_ connection: UUID) {
        flightCondition.lock()
        flights[connection, default: 0] += 1
        flightCondition.unlock()
    }

    func endFlight(_ connection: UUID) {
        flightCondition.lock()
        let remaining = (flights[connection] ?? 1) - 1
        if remaining > 0 { flights[connection] = remaining } else { flights.removeValue(forKey: connection) }
        flightCondition.broadcast()
        flightCondition.unlock()
    }

    /// 等 `connection` 正在进行的输入操作发完各自的松开事件，最多等 `timeout` 秒。返回是否等到了。
    @discardableResult
    func waitForFlights(_ connection: UUID, timeout: TimeInterval) -> Bool {
        let deadline = Date(timeIntervalSinceNow: timeout)
        flightCondition.lock()
        defer { flightCondition.unlock() }
        while (flights[connection] ?? 0) > 0 {
            if !flightCondition.wait(until: deadline) { return (flights[connection] ?? 0) == 0 }
        }
        return true
    }

    /// 松开 `connection` 按着的每一个键：后按的先松，先拖回按下的地方，停一下（`settle`）让应用处理完，再在那里松开。
    @discardableResult
    func releaseForStop(connection: UUID, settle: () -> Void = { Thread.sleep(forTimeInterval: 0.016) }) -> [JSONValue] {
        lock.withLock {
            let presses = pressed.filter { $0.connection == connection }
            pressed.removeAll { $0.connection == connection }
            return presses.reversed().map { press in
                guard let back = press.down.copy(), let up = press.down.copy() else {
                    press.post(press.up)
                    return Self.record(press.button, returned: false)
                }
                back.type = PointerInput.dragged(press.button)
                up.type = PointerInput.up(press.button)
                press.post(back)
                settle()
                press.post(up)
                return Self.record(press.button, returned: true)
            }
        }
    }

    /// 停止回执里的一条。`appHandle`、`windowId`、`mode` 是协议里定下的字段；整块屏的动作不属于哪个窗口，写的是固定值。
    private static func record(_ button: CGMouseButton, returned: Bool) -> JSONValue {
        .object(["appHandle": .string("screen"), "kind": .string("mouse"), "button": .string(button == .left ? "left" : button == .right ? "right" : "middle"),
                 "windowId": .string("0"), "mode": .string("system"), "returnedToPress": .bool(returned)])
    }
}
