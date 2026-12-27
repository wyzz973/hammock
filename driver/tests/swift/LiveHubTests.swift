// 两次 Esc 急停和跨连接停止。输入事件在进程内构造后直接送进监视器，不创建系统事件监视器。
import CoreGraphics
import Darwin
import Foundation
import Testing
@testable import HammockDriver

/// 从 socketpair 另一端按行读帧。
private final class FrameReader {
    let channel: SharedSocket
    private var buffer = Data()
    init(_ channel: SharedSocket) { self.channel = channel }

    func next(timeout: TimeInterval) -> JSONValue? {
        let deadline = Date(timeIntervalSinceNow: timeout)
        while true {
            if let newline = buffer.firstIndex(of: 10) {
                let line = Data(buffer[..<newline])
                buffer.removeSubrange(...newline)
                return try? JSONDecoder().decode(JSONValue.self, from: line)
            }
            let remaining = deadline.timeIntervalSinceNow
            guard remaining > 0 else { return nil }
            var item = pollfd(fd: channel.descriptor, events: Int16(POLLIN), revents: 0)
            guard poll(&item, 1, Int32(remaining * 1000) + 1) > 0 else { continue }
            var bytes = [UInt8](repeating: 0, count: 65536)
            let count = bytes.withUnsafeMutableBytes { Darwin.read(channel.descriptor, $0.baseAddress, $0.count) }
            guard count > 0 else { return nil }
            buffer.append(contentsOf: bytes.prefix(count))
        }
    }

    /// 读到第一个满足条件的帧；中间的帧记进 `skipped`。
    func first(timeout: TimeInterval, skipped: inout [JSONValue], where match: (JSONValue) -> Bool) -> JSONValue? {
        let deadline = Date(timeIntervalSinceNow: timeout)
        while deadline.timeIntervalSinceNow > 0 {
            guard let frame = next(timeout: deadline.timeIntervalSinceNow) else { return nil }
            if match(frame) { return frame }
            skipped.append(frame)
        }
        return nil
    }
}

private func pair() throws -> (JSONLWriter, FrameReader, () -> Void) {
    var descriptors: [Int32] = [0, 0]
    guard socketpair(AF_UNIX, SOCK_STREAM, 0, &descriptors) == 0 else { throw SharedSocket.failure("socketpair") }
    let writerSide = SharedSocket(descriptor: descriptors[0]), readerSide = SharedSocket(descriptor: descriptors[1])
    return (JSONLWriter(limit: 1 << 20, channel: writerSide, writeTimeout: 1), FrameReader(readerSide), {
        writerSide.shutdown(); readerSide.shutdown()
    })
}

private final class Journal: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [CGEventType] = []
    func note(_ type: CGEventType) { lock.withLock { values.append(type) } }
    var types: [CGEventType] { lock.withLock { values } }
}

/// 替一条连接按住左键不放。
private func hold(_ held: HeldInputs, _ connection: UUID, post: @escaping (CGEvent) -> Void = { _ in }) throws {
    func event(_ type: CGEventType) throws -> CGEvent {
        try #require(CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: .zero, mouseButton: .left))
    }
    try held.pointerDown(connection: connection, button: .left, down: event(.leftMouseDown), up: event(.leftMouseUp), post: post, prepareRelease: { _ in })
}

@Test(.needsDesktop, .timeLimit(.minutes(1))) func twoPhysicalEscapesStopEveryConnectionAndPushAStopEvent() async throws {
    let (writer, reader, close) = try pair()
    defer { close() }
    let hub = LiveHub(monitorGrace: 0.05, createTap: false)
    let held = HeldInputs()
    let connection = UUID()
    let latch = CancellationLatch()
    let sequencer = FrameSequencer()
    _ = sequencer.next()
    latch.beginRequest(sequence: 1)
    let stopper = ConnectionStopper(connectionID: connection, latch: latch, sequencer: sequencer, active: ActiveRequestBox(), held: held) { _, _ in }
    hub.register(LiveConnection(id: connection, writer: writer, stopper: stopper))
    let journal = Journal()
    try hold(held, connection) { journal.note($0.type) }
    func escape(synthetic: Bool = false) throws -> CGEvent {
        let source = try #require(CGEventSource(stateID: synthetic ? .combinedSessionState : .hidSystemState))
        let event = try #require(CGEvent(keyboardEventSource: source, virtualKey: 53, keyDown: true))
        event.setIntegerValueField(.eventSourceUnixProcessID, value: 1)
        return event
    }
    // 合成的 Esc 不算；一次物理 Esc 也不够。
    hub.monitor.inject(try escape(synthetic: true), type: .keyDown)
    hub.monitor.inject(try escape(), type: .keyDown)
    try await Task.sleep(for: .milliseconds(100))
    #expect(!latch.isStopped)
    hub.monitor.inject(try escape(), type: .keyDown)
    var skipped: [JSONValue] = []
    let stop = try #require(reader.first(timeout: 2, skipped: &skipped) { $0["event"] == .string("stop") })
    #expect(stop["source"] == .string("esc"))
    #expect(latch.isStopped)
    #expect(journal.types == [.leftMouseDown, .leftMouseDragged, .leftMouseUp])
    guard case .array(let records) = stop["released"] else { Issue.record("No released list"); return }
    #expect(records.count == 1)
    #expect(stop["timing"]["releasedMs"].number != nil)
    // 只急停了这一次，也没有别的事件。
    #expect(skipped.isEmpty && reader.next(timeout: 0.1) == nil)
}

@Test(.timeLimit(.minutes(1))) func aClientStopForAllConnectionsInformsTheOthersButNotTheRequester() async throws {
    let (writerA, readerA, closeA) = try pair()
    let (writerB, readerB, closeB) = try pair()
    defer { closeA(); closeB() }
    let hub = LiveHub(monitorGrace: 0.05, createTap: false)
    let held = HeldInputs()
    func register(_ writer: JSONLWriter) -> (UUID, CancellationLatch) {
        let id = UUID(), latch = CancellationLatch(), sequencer = FrameSequencer()
        _ = sequencer.next()
        latch.beginRequest(sequence: 1)
        hub.register(LiveConnection(id: id, writer: writer, stopper: ConnectionStopper(connectionID: id, latch: latch, sequencer: sequencer,
                                                                                    active: ActiveRequestBox(), held: held) { _, _ in }))
        return (id, latch)
    }
    let (a, latchA) = register(writerA)
    let (_, latchB) = register(writerB)
    let reports = hub.stopAll(source: "client", requester: a, start: EventClock.uptimeNanoseconds())
    #expect(reports.count == 2)
    #expect(latchA.isStopped && latchB.isStopped)
    var skipped: [JSONValue] = []
    let event = try #require(readerB.first(timeout: 2, skipped: &skipped) { $0["event"] == .string("stop") })
    #expect(event["source"] == .string("client"))
    #expect(readerA.next(timeout: 0.2) == nil)
    hub.unregister(a)
    #expect(hub.stopAll(source: "client", requester: nil, start: EventClock.uptimeNanoseconds()).count == 1)
}

/// 两次 Esc 急停的管线耗时（不含系统把按键送到事件监视器的那一段）：第二次 Esc 进入监视器 → 栅栏 → 等在途输入 → 释放 → 停止帧到达客户端套接字。
/// 每轮都有一个按住的鼠标键和一个正在发输入的在途操作，打印分布。
@Test(.needsDesktop, .timeLimit(.minutes(1))) func escapeStopPipelineLatency() async throws {
    let (writer, reader, close) = try pair()
    defer { close() }
    let hub = LiveHub(monitorGrace: 0.05, createTap: false)
    var readMs: [Double] = []
    var fenceMs: [Double] = []
    var quietMs: [Double] = []
    var releasedMs: [Double] = []
    for _ in 0..<30 {
        let held = HeldInputs()
        let connection = UUID()
        let latch = CancellationLatch()
        let sequencer = FrameSequencer()
        latch.beginRequest(sequence: sequencer.next())
        hub.register(LiveConnection(id: connection, writer: writer, stopper: ConnectionStopper(connectionID: connection, latch: latch,
            sequencer: sequencer, active: ActiveRequestBox(), held: held) { _, _ in }))
        try hold(held, connection)
        // 发输入的循环用阻塞的 sleep，放在 GCD 线程上跑，不占用 Swift 并发的协作线程池（否则会拖慢并行运行的其他测试）。
        let acting = DispatchGroup()
        held.beginFlight(connection)
        DispatchQueue.global(qos: .userInitiated).async(group: acting) {
            while !latch.isStopped { Thread.sleep(forTimeInterval: 0.0005) }
            held.endFlight(connection)
        }
        try await Task.sleep(for: .milliseconds(20))
        func escape() throws -> CGEvent {
            let event = try #require(CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 53, keyDown: true))
            event.setIntegerValueField(.eventSourceUnixProcessID, value: 1)
            return event
        }
        hub.monitor.inject(try escape(), type: .keyDown)
        try await Task.sleep(for: .milliseconds(30))
        let second = try escape()
        let started = DispatchTime.now().uptimeNanoseconds
        hub.monitor.inject(second, type: .keyDown)
        var skipped: [JSONValue] = []
        let frame = try #require(reader.first(timeout: 2, skipped: &skipped) { $0["event"] == .string("stop") })
        readMs.append(Double(DispatchTime.now().uptimeNanoseconds - started) / 1_000_000)
        fenceMs.append(frame["timing"]["fenceMs"].number ?? -1)
        quietMs.append(frame["timing"]["inputQuietMs"].number ?? -1)
        releasedMs.append(frame["timing"]["releasedMs"].number ?? -1)
        #expect(frame["inputQuiet"] == .bool(true))
        await withCheckedContinuation { continuation in acting.notify(queue: .global()) { continuation.resume() } }
        hub.unregister(connection)
    }
    func describe(_ values: [Double]) -> String {
        let sorted = values.sorted()
        return String(format: "p50=%.3f p90=%.3f max=%.3f", sorted[sorted.count / 2], sorted[sorted.count * 9 / 10], sorted.last!)
    }
    print("ESC-PIPELINE injectToClientFrameMs \(describe(readMs)) fenceMs \(describe(fenceMs)) inputQuietMs \(describe(quietMs)) releasedMs \(describe(releasedMs))")
    #expect(readMs.sorted()[readMs.count / 2] < 50 * slack)
}
