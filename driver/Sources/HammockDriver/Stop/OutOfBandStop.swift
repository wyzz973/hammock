// 带外停止：不排队、不经过主线程。读线程收到停止帧后立即作废在途和排队的请求，再按安全顺序释放按住的输入。
import Foundation
import Dispatch

/// 连接上读到的每一帧按顺序编号。读线程是唯一递增它的地方，别的线程只读当前值。
final class FrameSequencer: @unchecked Sendable {
    private let lock = NSLock()
    private var value: UInt64 = 0
    func next() -> UInt64 { lock.withLock { value += 1; return value } }
    var current: UInt64 { lock.withLock { value } }
}

/// 停止帧：`{"type":"stop","id":"…","scope":"connection"|"all"}`。
/// 只要 type 是 stop 就按停止处理，宁可多停：缺 id 时回执的 id 为 null，不认识的 scope 只停本连接。
struct StopRequest: Equatable, Sendable {
    enum Scope: String, Sendable { case connection, all }
    let id: String?
    let scope: Scope

    init(id: String?, scope: Scope) { self.id = id; self.scope = scope }

    init?(frame: Data) {
        // 请求帧可能很大（长文本），先用字节特征排除，只有短帧才解析。
        guard frame.count <= 4096, frame.range(of: Data("\"stop\"".utf8)) != nil,
              let object = (try? JSONDecoder().decode(JSONValue.self, from: frame))?.object,
              object["type"] == .string("stop") else { return nil }
        id = object["id"]?.string
        scope = object["scope"]?.string.flatMap(Scope.init(rawValue:)) ?? .connection
    }
}

/// 连接上正在执行的请求，供读线程在不经过主线程的情况下取消它。
final class ActiveRequestBox: @unchecked Sendable {
    private struct Entry {
        let control: NativeRequestControl
        let sequence: UInt64
        let id: String?
    }
    private let lock = NSLock()
    private var entry: Entry?

    func begin(_ control: NativeRequestControl, sequence: UInt64, id: String?) {
        lock.withLock { entry = Entry(control: control, sequence: sequence, id: id) }
    }

    func end(_ control: NativeRequestControl) {
        lock.withLock { if entry?.control === control { entry = nil } }
    }

    /// 序号小于 `sequence` 的在途请求；没有时返回 nil。
    func request(before sequence: UInt64) -> (control: NativeRequestControl, id: String?)? {
        lock.withLock {
            guard let entry, entry.sequence < sequence else { return nil }
            return (entry.control, entry.id)
        }
    }
}

/// 一次停止在一个连接上的结果。时间都相对于收到停止的时刻，单位毫秒。
struct StopReport: Sendable {
    let connectionID: UUID
    var cancelled: [String] = []
    var released: [JSONValue] = []
    /// 在途的输入操作是否在等待时限内发完了自己的松开事件。
    var inputQuiet = true
    var fenceMs: Double = 0
    var quietMs: Double = 0
    var releaseMs: Double = 0

    var timing: JSONValue {
        .object(["fenceMs": .number(Self.round(fenceMs)), "inputQuietMs": .number(Self.round(quietMs)),
                 "releasedMs": .number(Self.round(releaseMs))])
    }

    static func round(_ value: Double) -> Double { (value * 1000).rounded() / 1000 }
}

/// 一个连接的停止执行者。所有方法都可以在任意线程调用。
final class ConnectionStopper: @unchecked Sendable {
    let connectionID: UUID
    private let latch: CancellationLatch
    private let sequencer: FrameSequencer
    private let active: ActiveRequestBox
    private let held: HeldInputs
    private let cancel: @Sendable (NativeRequestControl, NativeFailure) -> Void
    private let flightTimeout: TimeInterval
    private let lock = NSLock()
    private var outliving: [String: (sequence: UInt64, request: String, halt: @Sendable () -> Void)] = [:]

    init(connectionID: UUID, latch: CancellationLatch, sequencer: FrameSequencer, active: ActiveRequestBox, held: HeldInputs,
         flightTimeout: TimeInterval = 0.25, cancel: @escaping @Sendable (NativeRequestControl, NativeFailure) -> Void) {
        self.connectionID = connectionID
        self.latch = latch
        self.sequencer = sequencer
        self.active = active
        self.held = held
        self.flightTimeout = flightTimeout
        self.cancel = cancel
    }

    /// 不归 RequestCoordinator 管的请求（整块屏那一组）登记在这里：它的帧在哪次停止之前到，那次停止就在立栅栏的同一刻叫停它。
    /// 登记之前已经被停过，或者连接已经断了，返回 false，这件事不能开始。
    /// `request`：这个请求的编号，停止的回执里要列出它。
    func outlive(_ id: String, sequence: UInt64, request: String, halt: @escaping @Sendable () -> Void) -> Bool {
        lock.withLock { outliving[id] = (sequence, request, halt) }
        // 先登记再查：和 fence 里先记停止再看登记正好相反，两边不会都漏掉。
        guard latch.stopsRequest(sequence: sequence) || latch.isCancelled else { return true }
        forget(id)
        return false
    }

    func forget(_ id: String) { lock.withLock { _ = outliving.removeValue(forKey: id) } }

    /// 第一步，立即生效：作废序号小于 `through` 的请求（缺省为到目前为止读到的全部帧），叫停登记在这里的请求，并取消在途请求的任务。
    /// 返回被取消的在途请求编号。
    func fence(through sequence: UInt64? = nil) -> [String] {
        let through = sequence ?? (sequencer.current + 1)
        latch.stop(through: through)
        let halted = lock.withLock { outliving.values.filter { $0.sequence < through } }
        for item in halted { item.halt() }
        let requests = halted.sorted { $0.sequence < $1.sequence }.map(\.request)
        guard let request = active.request(before: through) else { return requests }
        cancel(request.control, CancellationLatch.stopped)
        return [request.id ?? ""] + requests
    }

    /// 第二步：等在途的输入操作发完各自的松开事件（有上限），再松开台账里按住的鼠标键（拖回按下点再松开）。
    func release(into report: inout StopReport, start: UInt64) {
        report.inputQuiet = held.waitForFlights(connectionID, timeout: flightTimeout)
        report.quietMs = Self.elapsed(since: start)
        report.released = held.releaseForStop(connection: connectionID)
        report.releaseMs = Self.elapsed(since: start)
    }

    /// 两步连做，供只停一个连接的场合使用。
    func stop(through sequence: UInt64?, start: UInt64 = EventClock.uptimeNanoseconds()) -> StopReport {
        var report = StopReport(connectionID: connectionID)
        report.cancelled = fence(through: sequence)
        report.fenceMs = Self.elapsed(since: start)
        release(into: &report, start: start)
        return report
    }

    static func elapsed(since start: UInt64) -> Double {
        Double(EventClock.uptimeNanoseconds() &- start) / 1_000_000
    }
}
