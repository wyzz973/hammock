// 带外停止：帧序号栅栏、等在途输入结束、停止回执。松开的顺序在 HeldInputTests.swift。
import Foundation
import Testing
@testable import HammockDriver

extension CancellationLatch {
    /// 现在正做着的请求是不是被叫停了。
    var isStopped: Bool {
        do { try check(); return false } catch { return (error as? NativeFailure)?.code == "NATIVE_STOPPED" }
    }
}

/// 线程安全的事件记录。
private final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [String] = []
    func append(_ item: String) { lock.withLock { items.append(item) } }
    var values: [String] { lock.withLock { items } }
}

@Test func stopFramesAreRecognizedOnlyByTheirTypeAndDefaultToThisConnection() {
    #expect(StopRequest(frame: Data(#"{"type":"stop","id":"s1"}"#.utf8)) == StopRequest(id: "s1", scope: .connection))
    #expect(StopRequest(frame: Data(#"{"type":"stop","id":"s2","scope":"all"}"#.utf8)) == StopRequest(id: "s2", scope: .all))
    // 宁可多停：缺 id 或 scope 不认识时仍然停本连接。
    #expect(StopRequest(frame: Data(#"{"type":"stop"}"#.utf8)) == StopRequest(id: nil, scope: .connection))
    #expect(StopRequest(frame: Data(#"{"type":"stop","id":"x","scope":"everything"}"#.utf8))?.scope == .connection)
    // 请求帧和别的控制帧不是停止帧，即使文本里出现 stop。
    #expect(StopRequest(frame: Data(#"{"id":"1","method":"screenInput","params":{"do":"type","text":"\"stop\""}}"#.utf8)) == nil)
    #expect(StopRequest(frame: Data(#"{"type":"cancel","id":"stop"}"#.utf8)) == nil)
    #expect(StopRequest(frame: Data("not json \"stop\"".utf8)) == nil)
}

@Test func theFenceCancelsOnlyRequestsThatArrivedBeforeTheStop() throws {
    let latch = CancellationLatch()
    latch.beginRequest(sequence: 3)
    try latch.check()
    latch.stop(through: 5)
    #expect(latch.isStopped)
    #expect(latch.stopsRequest(sequence: 4))
    #expect(!latch.stopsRequest(sequence: 6))
    do { try latch.check(); Issue.record("A stopped request continued") }
    catch let failure as NativeFailure { #expect(failure.code == "NATIVE_STOPPED") }
    // 停止帧之后到达的请求照常执行，连接本身没有被取消。
    latch.beginRequest(sequence: 6)
    try latch.check()
    #expect(!latch.isStopped && !latch.isCancelled)
}

@Test func stopWaitsForInFlightInputToPostItsOwnRelease() async throws {
    let held = HeldInputs()
    let connection = UUID()
    #expect(held.waitForFlights(connection, timeout: 0))
    held.beginFlight(connection)
    held.beginFlight(connection)
    #expect(!held.waitForFlights(connection, timeout: 0.01))
    let started = Date()
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.03) {
        held.endFlight(connection)
        held.endFlight(connection)
    }
    #expect(held.waitForFlights(connection, timeout: 2))
    #expect(Date().timeIntervalSince(started) < 1 * slack)
}

@Test func connectionStopperCancelsTheActiveRequestAndReportsTiming() throws {
    let held = HeldInputs()
    let connection = UUID()
    let latch = CancellationLatch()
    let sequencer = FrameSequencer()
    let active = ActiveRequestBox()
    let cancelled = Recorder()
    let stopper = ConnectionStopper(connectionID: connection, latch: latch, sequencer: sequencer, active: active, held: held) { _, failure in
        cancelled.append(failure.code)
    }
    let request = sequencer.next()
    latch.beginRequest(sequence: request)
    let control = NativeRequestControl()
    active.begin(control, sequence: request, id: "req-1")
    let stop = sequencer.next()
    let report = stopper.stop(through: stop)
    #expect(report.cancelled == ["req-1"])
    #expect(cancelled.values == ["NATIVE_STOPPED"])
    #expect(latch.isStopped)
    #expect(report.inputQuiet)
    #expect(report.fenceMs <= report.quietMs && report.quietMs <= report.releaseMs)
    // 停止帧之后的请求不受影响，也不会被同一次停止再取消。
    let later = sequencer.next()
    latch.beginRequest(sequence: later)
    active.end(control)
    active.begin(NativeRequestControl(), sequence: later, id: "req-2")
    #expect(stopper.fence(through: stop).isEmpty)
    #expect(!latch.isStopped)
}

@Test func stoppedFrameSummarizesEveryConnection() throws {
    var first = StopReport(connectionID: UUID())
    first.cancelled = ["a"]
    first.released = [.object(["kind": .string("mouse")])]
    first.fenceMs = 0.1
    first.releaseMs = 3
    var second = StopReport(connectionID: UUID())
    second.inputQuiet = false
    second.releaseMs = 5
    let frame = RequestCoordinator.stoppedFrame(StopRequest(id: "s", scope: .all), reports: [first, second], start: EventClock.uptimeNanoseconds())
    #expect(frame["type"] == .string("stopped") && frame["id"] == .string("s") && frame["scope"] == .string("all"))
    #expect(frame["connections"] == .number(2) && frame["cancelled"] == .array([.string("a")]))
    #expect(frame["inputQuiet"] == .bool(false))
    #expect(frame["timing"]["releasedMs"] == .number(5))
}
