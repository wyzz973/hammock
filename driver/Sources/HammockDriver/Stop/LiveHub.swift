// 停止的总调度：两次 Esc 急停、客户端要的跨连接停止。不经过主线程。
import ApplicationServices
import CoreGraphics
import Darwin
import Foundation

/// 有自己 CFRunLoop 的后台线程。事件监视器挂在这里，主线程忙的时候也照常收信号。
final class LiveRunLoop: @unchecked Sendable {
    private final class Box: @unchecked Sendable { var loop: CFRunLoop? }
    private let loop: CFRunLoop

    init(name: String) {
        let box = Box()
        let ready = DispatchSemaphore(value: 0)
        let thread = Thread {
            box.loop = CFRunLoopGetCurrent()
            // 没有任何源时 CFRunLoopRun 会立即返回；挂一个很远的定时器让它常驻。
            let keepAlive = CFRunLoopTimerCreateWithHandler(nil, CFAbsoluteTimeGetCurrent() + 1e9, 1e9, 0, 0) { _ in }
            CFRunLoopAddTimer(CFRunLoopGetCurrent(), keepAlive, .commonModes)
            ready.signal()
            while true { CFRunLoopRun() }
        }
        thread.name = name
        thread.qualityOfService = .userInteractive
        thread.start()
        ready.wait()
        loop = box.loop!
    }

    func perform(_ block: @escaping @Sendable () -> Void) {
        CFRunLoopPerformBlock(loop, CFRunLoopMode.commonModes.rawValue, block)
        CFRunLoopWakeUp(loop)
    }

    func add(_ source: CFRunLoopSource) { CFRunLoopAddSource(loop, source, .commonModes) }
    func remove(_ source: CFRunLoopSource) { CFRunLoopRemoveSource(loop, source, .commonModes) }
}

/// 一个已连接的客户端：用于停止和推送连接级事件。
struct LiveConnection: Sendable {
    let id: UUID
    let writer: JSONLWriter
    let stopper: ConnectionStopper
}

/// 只监听的会话事件监视器，挂在 live 线程上：检测两次物理 Esc。
/// 只在有操作在途时启用；停用时既不拦截也不看任何按键。
final class LiveInputMonitor: @unchecked Sendable {
    private let runLoop: LiveRunLoop
    // 只在 live 线程上访问。
    private var tap: CFMachPort?
    private var wanted = false
    private var chord = EscapeChord()
    private let onEscape: @Sendable (_ eventUptime: UInt64?, _ received: UInt64) -> Void

    /// 为 false 时从不创建系统事件监视器（单元测试用），事件只能通过 `inject` 送进来。
    private let createTap: Bool

    init(runLoop: LiveRunLoop, createTap: Bool = true, onEscape: @escaping @Sendable (UInt64?, UInt64) -> Void) {
        self.runLoop = runLoop
        self.createTap = createTap
        self.onEscape = onEscape
    }

    func setEnabled(_ enabled: Bool) {
        runLoop.perform { [self] in apply(enabled) }
    }

    /// 在 live 线程上执行。
    private func apply(_ enabled: Bool) {
        wanted = enabled
        if !enabled {
            chord.reset()
            if let tap { CGEvent.tapEnable(tap: tap, enable: false) }
            return
        }
        if tap == nil {
            // 先查权限。没有就不去建：建也建不成，还会弹系统的询问。
            guard createTap, AXIsProcessTrusted() || CGPreflightListenEventAccess() else { return }
            guard let created = CGEvent.tapCreate(tap: .cgAnnotatedSessionEventTap, place: .tailAppendEventTap, options: .listenOnly,
                                                  eventsOfInterest: CGEventMask(1) << CGEventType.keyDown.rawValue, callback: { _, type, event, context in
                    if let context { Unmanaged<LiveInputMonitor>.fromOpaque(context).takeUnretainedValue().receive(type, event) }
                    return Unmanaged.passUnretained(event)
                }, userInfo: Unmanaged.passUnretained(self).toOpaque()),
                  let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, created, 0) else { return }
            tap = created
            runLoop.add(source)
        }
        if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
    }

    /// 在 live 线程上执行。只取判定需要的字段，不记录按键内容。
    private func receive(_ type: CGEventType, _ event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if wanted, let tap { CGEvent.tapEnable(tap: tap, enable: true) }
            return
        }
        let received = EventClock.uptimeNanoseconds()
        guard InputSample(event, type: type).isEscape(ownPID: getpid()), chord.press(at: received) else { return }
        onEscape(EventClock.uptimeNanoseconds(fromEventTimestamp: event.timestamp, now: received), received)
    }

    /// 测试用：把一个事件当成监视器收到的处理，不经过系统。
    func inject(_ event: CGEvent, type: CGEventType) {
        struct Carried: @unchecked Sendable { let event: CGEvent }
        let carried = Carried(event: event)
        runLoop.perform { [self] in receive(type, carried.event) }
    }
}

/// 谁连着、有没有操作在途；两次 Esc 和客户端要的停止，落到每一条连接上。
final class LiveHub: @unchecked Sendable {
    private let queue = DispatchQueue(label: "hammock.driver.live", qos: .userInteractive)
    private let stopQueue = DispatchQueue(label: "hammock.driver.live.stop", qos: .userInteractive)
    private(set) var monitor: LiveInputMonitor!
    // hub 队列上的状态
    private var idleGeneration: UInt64 = 0
    private var monitorEnabled = false
    // 任意线程可访问的状态
    private let lock = NSLock()
    private var connections: [UUID: LiveConnection] = [:]
    private var activeOperations = 0
    /// 没有操作在途之后，监视器再保持这么久才停用，免得每个请求都开关一次。
    let monitorGrace: TimeInterval

    init(monitorGrace: TimeInterval = 1.5, createTap: Bool = true) {
        self.monitorGrace = monitorGrace
        monitor = LiveInputMonitor(runLoop: LiveRunLoop(name: "hammock.driver.live-runloop"), createTap: createTap, onEscape: { [weak self] event, received in
            guard let self else { return }
            self.stopQueue.async {
                _ = self.stopAll(source: "esc", requester: nil, start: received, eventUptime: event)
            }
        })
    }

    // ───── 连接 ─────

    func register(_ connection: LiveConnection) { lock.withLock { connections[connection.id] = connection } }

    func unregister(_ id: UUID) { lock.withLock { _ = connections.removeValue(forKey: id) } }

    func operationStarted() {
        lock.withLock { activeOperations += 1 }
        updateMonitor()
    }

    func operationFinished() {
        lock.withLock { activeOperations = max(0, activeOperations - 1) }
        updateMonitor()
    }

    /// 有操作在途时启用监视器；没有之后再等 `monitorGrace` 秒才停用。
    private func updateMonitor() {
        let needed = lock.withLock { activeOperations > 0 }
        queue.async { [self] in
            idleGeneration &+= 1
            if needed {
                if !monitorEnabled { monitorEnabled = true; monitor.setEnabled(true) }
                return
            }
            let generation = idleGeneration
            queue.asyncAfter(deadline: .now() + monitorGrace) { [self] in
                guard generation == idleGeneration, monitorEnabled, lock.withLock({ activeOperations == 0 }) else { return }
                monitorEnabled = false
                monitor.setEnabled(false)
            }
        }
    }

    // ───── 停止 ─────

    /// 停止所有连接：先给每个连接立栅栏，再并行等在途输入结束并释放按住的输入，最后向除发起者以外的连接推送 stop 事件。
    func stopAll(source: String, requester: UUID?, start: UInt64, eventUptime: UInt64? = nil) -> [StopReport] {
        let targets = lock.withLock { Array(connections.values) }
        final class Reports: @unchecked Sendable {
            let lock = NSLock()
            var values: [UUID: StopReport] = [:]
        }
        let reports = Reports()
        for connection in targets {
            var report = StopReport(connectionID: connection.id)
            report.cancelled = connection.stopper.fence()
            report.fenceMs = ConnectionStopper.elapsed(since: start)
            reports.lock.withLock { reports.values[connection.id] = report }
        }
        DispatchQueue.concurrentPerform(iterations: targets.count) { index in
            let connection = targets[index]
            var report = reports.lock.withLock { reports.values[connection.id]! }
            connection.stopper.release(into: &report, start: start)
            reports.lock.withLock { reports.values[connection.id] = report }
        }
        let finished = reports.lock.withLock { targets.map { reports.values[$0.id]! } }
        for (connection, report) in zip(targets, finished) where connection.id != requester {
            connection.writer.interim(Self.stopEvent(source: source, report: report, start: start, eventUptime: eventUptime))
        }
        return finished
    }

    static func stopEvent(source: String, report: StopReport, start: UInt64, eventUptime: UInt64?) -> JSONValue {
        var timing = report.timing.object ?? [:]
        if let eventUptime, start >= eventUptime {
            let lead = Double(start - eventUptime) / 1_000_000
            timing["eventToFenceMs"] = .number(StopReport.round(lead + report.fenceMs))
            timing["eventToReleasedMs"] = .number(StopReport.round(lead + report.releaseMs))
        }
        return .object(["type": .string("event"), "event": .string("stop"), "source": .string(source),
                        "t": .number(EventClock.epochMilliseconds()), "at": .number(EventClock.epochMilliseconds(uptime: start)),
                        "cancelled": .array(report.cancelled.map(JSONValue.string)), "released": .array(report.released),
                        "inputQuiet": .bool(report.inputQuiet), "timing": .object(timing)])
    }
}
