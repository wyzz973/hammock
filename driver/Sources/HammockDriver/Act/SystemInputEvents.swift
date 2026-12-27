// 发真的键鼠事件：每个都打上驱动的标签，监听方据此分得出人和驱动。
import CoreGraphics
import Foundation

/// 动作和急停的松开在不同的线程上发，靠这把锁一个一个来。
final class SystemInputEvents: @unchecked Sendable {
    private let lock = NSLock()
    private let deliver: (CGEvent) -> Void

    init(deliver: @escaping (CGEvent) -> Void = { $0.post(tap: .cghidEventTap) }) { self.deliver = deliver }

    func post(_ event: CGEvent) {
        lock.withLock {
            event.timestamp = DispatchTime.now().uptimeNanoseconds
            AgentInputTag.stamp(event)
            deliver(event)
        }
    }
}

extension CGEventSource {
    /// Generate Agent input with the login session’s event source.
    static func agentInput() throws -> CGEventSource {
        guard let source = CGEventSource(stateID: .combinedSessionState) else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Could not create an Agent input event source")
        }
        // 这个事件源创建的每个事件都带 helper 的标签，监听方据此排除 helper 自己的输入。
        source.userData = AgentInputTag.value
        return source
    }
}
