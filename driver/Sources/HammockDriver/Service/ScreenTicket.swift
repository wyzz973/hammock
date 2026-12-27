// 整块屏那一组方法的一次请求。带外停止、两次 Esc、取消、断线都经它叫停：正在睡的、正在等画面的立刻醒。
import Foundation

final class ScreenTicket: @unchecked Sendable {
    let requestID: String
    let connectionID: UUID
    private let condition = NSCondition()
    private var failure: NativeFailure?
    private var wakers: [Int: @Sendable () -> Void] = [:]
    private var nextWaker = 0

    init(requestID: String = "", connectionID: UUID = UUID()) {
        self.requestID = requestID
        self.connectionID = connectionID
    }

    /// 叫停。先到的原因算数。可以在任何线程上调用，不等对方收完尾。
    func cancel(_ reason: NativeFailure) {
        condition.lock()
        let first = failure == nil
        if first { failure = reason }
        let waking = first ? Array(wakers.values) : []
        condition.broadcast()
        condition.unlock()
        for wake in waking { wake() }
    }

    var isCancelled: Bool {
        condition.lock()
        defer { condition.unlock() }
        return failure != nil
    }

    func check() throws {
        condition.lock()
        defer { condition.unlock() }
        if let failure { throw failure }
    }

    /// 睡到开机后的这一刻（纳秒）。中途被叫停就马上抛错。
    func sleep(until uptime: UInt64) throws {
        condition.lock()
        defer { condition.unlock() }
        while true {
            if let failure { throw failure }
            let now = EventClock.uptimeNanoseconds()
            guard now < uptime else { return }
            _ = condition.wait(until: Date(timeIntervalSinceNow: Double(uptime - now) / 1_000_000_000))
        }
    }

    /// 等在别的锁上的，登记一个被叫停时去敲醒它的办法。返回的闭包撤销登记。已经被叫停时不登记，调用方接下来的 `check` 会抛错。
    func onCancel(_ wake: @escaping @Sendable () -> Void) -> @Sendable () -> Void {
        condition.lock()
        defer { condition.unlock() }
        guard failure == nil else { return {} }
        nextWaker += 1
        let id = nextWaker
        wakers[id] = wake
        return { [self] in
            condition.lock()
            wakers.removeValue(forKey: id)
            condition.unlock()
        }
    }
}
