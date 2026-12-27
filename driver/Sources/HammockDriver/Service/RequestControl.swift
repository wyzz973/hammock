// 一个请求的时限和取消：到点还没完就取消；取消之后再过一会儿还不肯停，断开连接，或者整个进程退出重来。
import Foundation
import Dispatch

final class NativeDeadline: @unchecked Sendable {
    private let lock = NSLock()
    private var pending = true

    init(seconds: Double, expired: @escaping @Sendable () -> Void) {
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + seconds) { [self] in
            if take() { expired() }
        }
    }
    func cancel() { _ = take() }
    private func take() -> Bool {
        lock.withLock {
            guard pending else { return false }
            pending = false
            return true
        }
    }
}

final class NativeRequestControl: @unchecked Sendable {
    private let lock = NSLock()
    private var task: Task<Void, Never>?
    private var reason: NativeFailure?
    private var operationStarted = false
    private var operationDone = false
    private var completed = false

    var failure: NativeFailure? { lock.withLock { reason } }
    func attach(_ task: Task<Void, Never>) {
        let cancel = lock.withLock { self.task = task; return reason != nil }
        if cancel { task.cancel() }
    }
    func finishOperation() { lock.withLock { operationDone = true } }
    func startOperation() { lock.withLock { operationStarted = true } }
    func finish() { lock.withLock { completed = true; task = nil } }

    func cancel(_ failure: NativeFailure, grace: Double, axTimeout: Double,
                unresponsive: @escaping @Sendable () -> Void, blockedReply: @escaping @Sendable () -> Void) {
        let cancellation: (Bool, Task<Void, Never>?) = lock.withLock {
            guard !completed, reason == nil else { return (false, nil) }
            reason = failure
            return (true, task)
        }
        guard cancellation.0 else { return }
        cancellation.1?.cancel()
        _ = NativeDeadline(seconds: grace) { [self] in
            let state = lock.withLock { (completed, operationStarted, operationDone) }
            if !state.0 && (!state.1 || state.2) { blockedReply() }
        }
        _ = NativeDeadline(seconds: axTimeout + grace) { [self] in
            let state = lock.withLock { (completed, operationStarted, operationDone) }
            guard !state.0 else { return }
            if state.1 && !state.2 { unresponsive() }
            else { blockedReply() }
        }
    }
}
