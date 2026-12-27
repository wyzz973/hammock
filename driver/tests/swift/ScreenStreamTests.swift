// 屏幕流整条链路：合成画面 → 隐私暂停和节奏 → 真实的 VideoToolbox 编码 → 推送事件。
// 画面源、系统状态（安全输入、最前面的应用）和推送出口是假的；不碰屏幕，不读用户的真实状态。
import CoreVideo
import Darwin
import Foundation
import Testing
@testable import HammockDriver

/// 手动出帧的画面源：测试决定什么时候来一帧（模拟画面变了才出帧的系统采集）。
private final class ManualSource: ScreenFrameSource, @unchecked Sendable {
    let width: Int
    let height: Int
    let details: [String: JSONValue] = ["manual": .bool(true)]
    private let pool: CVPixelBufferPool
    private let lock = NSLock()
    private var deliver: (@Sendable (ScreenSourceFrame) -> Void)?
    private var ended: (@Sendable (String) -> Void)?
    private(set) var stopped = false

    init(width: Int = 320, height: Int = 200) throws {
        self.width = width
        self.height = height
        pool = try TestPatternSource.makePool(width: width, height: height)
    }

    func start(deliver: @escaping @Sendable (ScreenSourceFrame) -> Void, ended: @escaping @Sendable (String) -> Void) async throws {
        lock.withLock { self.deliver = deliver; self.ended = ended }
    }

    func stop() { lock.withLock { stopped = true; deliver = nil; ended = nil } }

    var isStopped: Bool { lock.withLock { stopped } }

    func push(_ index: UInt64, uptime: UInt64 = EventClock.uptimeNanoseconds()) {
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &buffer)
        guard let buffer else { return }
        TestPatternSource.render(index: index, into: buffer)
        lock.withLock { deliver }?(ScreenSourceFrame(pixelBuffer: buffer, uptime: uptime))
    }

    func fail(_ reason: String) { lock.withLock { ended }?(reason) }
}

/// 收集推送事件的出口。可以让帧“写不完”（压住完成回调），或者让写入失败。
private final class CollectingSink: ScreenEventSink, @unchecked Sendable {
    private let lock = NSLock()
    private var events: [JSONValue] = []
    private var held: [@Sendable (Bool) -> Void] = []
    private var holding = false
    private var failing = false

    func send(_ event: JSONValue, done: @escaping @Sendable (Bool) -> Void) {
        let (hold, fail): (Bool, Bool) = lock.withLock {
            events.append(event)
            let hold = holding && event["event"] == .string("screen.frame")
            if hold { held.append(done) }
            return (hold, failing)
        }
        if !hold { DispatchQueue.global().async { done(!fail) } }
    }

    func hold() { lock.withLock { holding = true } }
    func failWrites() { lock.withLock { failing = true } }
    func release() {
        let pending: [@Sendable (Bool) -> Void] = lock.withLock {
            holding = false
            defer { held = [] }
            return held
        }
        for done in pending { done(true) }
    }

    var all: [JSONValue] { lock.withLock { events } }
    var frames: [JSONValue] { all.filter { $0["event"] == .string("screen.frame") } }
    var states: [JSONValue] { all.filter { $0["event"] == .string("screen.state") } }

    /// 轮询等待条件成立。
    func wait(timeout: TimeInterval = 5, _ condition: (CollectingSink) -> Bool) async -> Bool {
        let deadline = Date(timeIntervalSinceNow: timeout)
        while Date() < deadline {
            if condition(self) { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return condition(self)
    }
}

/// 假的系统状态。
private final class FakeSystem: @unchecked Sendable {
    private let lock = NSLock()
    private var secure = false
    private var front: String?
    private(set) var frontQueries = 0

    func setSecureInput(_ value: Bool) { lock.withLock { secure = value } }
    func setFront(_ value: String?) { lock.withLock { front = value } }
    var queries: Int { lock.withLock { frontQueries } }

    func environment(tickMs: Int = 20, repeatIntervalMs: Int = 250) -> ScreenStreamEnvironment {
        ScreenStreamEnvironment(secureInput: { self.lock.withLock { self.secure } },
                                frontBundleID: { self.lock.withLock { self.frontQueries += 1; return self.front } },
                                uptime: { EventClock.uptimeNanoseconds() },
                                epochMilliseconds: { EventClock.epochMilliseconds(uptime: $0) },
                                tickMs: tickMs, repeatIntervalMs: repeatIntervalMs)
    }
}

private func options(fps: Int = 10, keyframeIntervalMs: Int = 2000, pauseFor: Set<String> = []) -> ScreenStreamOptions {
    var options = ScreenStreamOptions()
    options.fps = fps
    options.maxLongSide = 320
    options.bitrateKbps = 400
    options.keyframeIntervalMs = keyframeIntervalMs
    options.pauseForBundleIDs = pauseFor
    return options
}

private func makeStream(_ source: ManualSource, _ sink: CollectingSink, _ system: FakeSystem, options: ScreenStreamOptions = options(),
                        repeatIntervalMs: Int = 250, onEnd: @escaping @Sendable (String) -> Void = { _ in }) throws -> ScreenStream {
    let encoder = try H264StreamEncoder(ScreenEncoderSettings(width: source.width, height: source.height, fps: options.fps,
                                                              bitrateKbps: options.bitrateKbps, keyframeIntervalMs: options.keyframeIntervalMs))
    return ScreenStream(id: "s1", connectionID: UUID(), options: options, source: source, encoder: encoder, sink: sink,
                        environment: system.environment(repeatIntervalMs: repeatIntervalMs), onEnd: onEnd)
}

private func decoded(_ event: JSONValue) -> Data? { event["data"].string.flatMap { Data(base64Encoded: $0) } }

/// 实时测试（真实编码器、真实定时器）等测试进程刚启动的高峰过去再开始。几百个测试同时开始的那几百毫秒里，
/// 包里对时间敏感的测试（SpaceShowTests 用 50 毫秒的动画时长、16 毫秒一次的轮询）经不起再多的负载。
enum RealtimeTestGate {
    /// 第一次访问时取值，也就是第一项实时测试开始的时刻。
    static let firstUse = ContinuousClock.now

    static func afterStartupBurst() async {
        let ready = firstUse + .milliseconds(1500)
        if ContinuousClock.now < ready { try? await Task.sleep(until: ready, clock: .continuous) }
    }
}

/// 跨线程读写的一个值。
private final class Locked<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Value
    init(_ value: Value) { self.value = value }
    func set(_ newValue: Value) { lock.withLock { value = newValue } }
    func get() -> Value { lock.withLock { value } }
}

// ───── 登记处和参数 ─────

private func request(_ params: String, method: String = "startScreenStream") throws -> RequestParameters {
    try RequestParameters(NativeRequest(data: Data(#"{"id":"1","method":"\#(method)","params":\#(params)}"#.utf8)))
}

@Test func startParametersAreValidated() throws {
    let base = #""fps":5,"maxLongSide":960,"bitrateKbps":1200,"keyframeIntervalMs":2000"#
    let parsed = try ScreenStreamOptions(request("{\(base),\"display\":\"cursor\",\"excludeWindowIds\":[\"12\",\"7\"],\"pauseForBundleIds\":[\"com.example.bank\"]}"))
    #expect(parsed.display == .cursor && parsed.excludeWindowIDs == [12, 7] && parsed.pauseForBundleIDs == ["com.example.bank"])
    #expect(parsed.source == .screen && parsed.fps == 5 && parsed.maxLongSide == 960 && parsed.bitrateKbps == 1200 && parsed.keyframeIntervalMs == 2000)
    #expect(try ScreenStreamOptions(request("{\(base),\"display\":69733382}")).display == .id(69_733_382))
    #expect(try ScreenStreamOptions(request("{\(base),\"windowId\":\"42\",\"source\":\"test-pattern\"}")).windowID == 42)
    #expect(try ScreenStreamOptions(request("{\(base)}")).display == .main)
    for bad in ["{\(base),\"display\":\"left\"}", "{\(base),\"display\":-1}", "{\(base),\"display\":1.5}",
                "{\(base),\"display\":\"main\",\"windowId\":\"4\"}", "{\(base),\"excludeWindowIds\":[\"007\"]}",
                "{\(base),\"pauseForBundleIds\":[\"\"]}", "{\"fps\":0,\"maxLongSide\":960,\"bitrateKbps\":1200,\"keyframeIntervalMs\":2000}",
                "{\"fps\":5,\"maxLongSide\":960,\"bitrateKbps\":1200}", "{\"fps\":5,\"maxLongSide\":32,\"bitrateKbps\":1200,\"keyframeIntervalMs\":2000}"] {
        #expect(throws: NativeFailure.self, "\(bad)") { try ScreenStreamOptions(request(bad)) }
    }
    // 协议表拦掉未知参数和不认识的画面源。
    #expect(throws: NativeFailure.self) { try request("{\(base),\"source\":\"camera\"}") }
    #expect(throws: NativeFailure.self) { try request("{\(base),\"quality\":1}") }
    _ = try request(#"{"streamId":"s1"}"#, method: "stopScreenStream")
    _ = try request(#"{"streamId":"s1"}"#, method: "requestScreenKeyframe")
    #expect(throws: NativeFailure.self) { try request(#"{"streamId":"s1","extra":1}"#, method: "stopScreenStream") }
}

/// 这些测试用真实的编码器和定时器，一个接一个跑，免得和别的对时间敏感的测试同时抢 CPU。
@Suite(.serialized) struct ScreenStreamTests {
    @Test(.timeLimit(.minutes(1))) func framesArePushedAsAnnexBWithTheFirstOneAKeyframe() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system)
        let initial = try await stream.start()
        #expect(initial.state == "live" && initial.reason == nil)
        let before = EventClock.epochMilliseconds()
        for index in 0..<3 {
            source.push(UInt64(index))
            #expect(await sink.wait { $0.frames.count == index + 1 })
            try await Task.sleep(for: .milliseconds(110))
        }
        let frames = sink.frames
        #expect(frames.map { $0["seq"].number } == [1, 2, 3])
        #expect(frames.map { $0["keyframe"] } == [.bool(true), .bool(false), .bool(false)])
        #expect(frames.allSatisfy { $0["type"] == .string("event") && $0["streamId"] == .string("s1") })
        for frame in frames {
            let data = try #require(decoded(frame))
            #expect(Array(data.prefix(5)) == [0, 0, 0, 1, 9])
            let capture = try #require(frame["captureMs"].number)
            #expect(capture >= before - 50 && capture <= EventClock.epochMilliseconds() + 1)
        }
        let first = try #require(decoded(frames[0]))
        #expect(H264.parseAnnexB(first).compactMap(H264.type).prefix(3) == [9, 7, 8])
        let stats = stream.stop()
        #expect(stats["frames"] == .number(3) && stats["keyframes"] == .number(1))
        #expect(source.isStopped)
    }

    @Test(.timeLimit(.minutes(1))) func aStillScreenIsRepeatedAndStillGetsPeriodicKeyframes() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system, options: options(keyframeIntervalMs: 600), repeatIntervalMs: 150)
        _ = try await stream.start()
        source.push(0)
        // 之后不再来新帧：每 150 毫秒补发一次上一帧，满 600 毫秒出一个关键帧。
        #expect(await sink.wait { $0.frames.count >= 9 })
        let stats = stream.stop()
        let frames = sink.frames
        #expect((stats["repeats"].number ?? 0) >= 8)
        #expect(stats["captured"] == .number(1))
        let keyframes = frames.enumerated().filter { $0.element["keyframe"] == .bool(true) }.map(\.offset)
        #expect(keyframes.first == 0 && keyframes.count >= 2)
        // 补发的帧时刻是补发的时刻：单调递增。
        let captures = frames.compactMap { $0["captureMs"].number }
        #expect(zip(captures, captures.dropFirst()).allSatisfy { $0 < $1 })
        // 两帧之间不超过补帧间隔太多（每秒至少一帧的规则在生产配置里是 1000 毫秒）。
        #expect(zip(captures, captures.dropFirst()).allSatisfy { $1 - $0 < 150 + 120 })
    }

    @Test(.timeLimit(.minutes(1))) func secureInputPausesAndTheFirstFrameAfterResumingIsAKeyframe() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system, repeatIntervalMs: 400)
        _ = try await stream.start()
        source.push(0)
        #expect(await sink.wait { $0.frames.count == 1 })
        try await Task.sleep(for: .milliseconds(120))
        source.push(1)
        #expect(await sink.wait { $0.frames.count == 2 })

        system.setSecureInput(true)
        #expect(await sink.wait { $0.states.last?["state"] == .string("paused") })
        #expect(sink.states.last?["reason"] == .string("secure_input"))
        let framesWhenPaused = sink.frames.count
        // 暂停期间采到的帧不发，也不补帧。
        source.push(2)
        try await Task.sleep(for: .milliseconds(120))
        source.push(3)
        try await Task.sleep(for: .milliseconds(600))
        #expect(sink.frames.count == framesWhenPaused)

        system.setSecureInput(false)
        #expect(await sink.wait { $0.states.last?["state"] == .string("live") })
        let resumedAt = EventClock.epochMilliseconds()
        // 暂停期间采到的那一帧不会在恢复的一瞬间发出去。
        try await Task.sleep(for: .milliseconds(150))
        #expect(sink.frames.count == framesWhenPaused)
        source.push(4)
        #expect(await sink.wait { $0.frames.count == framesWhenPaused + 1 })
        let resumed = try #require(sink.frames.last)
        #expect(resumed["keyframe"] == .bool(true))
        #expect((resumed["captureMs"].number ?? 0) >= resumedAt)
        let stats = stream.stop()
        #expect(stats["pausedFrames"] == .number(2) && stats["pauses"] == .number(1))
    }

    @Test(.timeLimit(.minutes(1))) func afterResumingAStillScreenIsRepeatedOnlyAfterTheRepeatInterval() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system, repeatIntervalMs: 300)
        system.setSecureInput(true)
        let initial = try await stream.start()
        // 开始时就在输密码：回复里是 paused，第一帧要等恢复之后。
        #expect(initial.state == "paused" && initial.reason == "secure_input")
        source.push(0)
        try await Task.sleep(for: .milliseconds(400))
        #expect(sink.frames.isEmpty)
        system.setSecureInput(false)
        #expect(await sink.wait { $0.states.last?["state"] == .string("live") })
        let resumedAt = EventClock.epochMilliseconds()
        // 没有新画面：补帧时间到了才把那一帧（就是屏幕此刻的样子）作为关键帧发出去。
        #expect(await sink.wait { $0.frames.count == 1 })
        let first = try #require(sink.frames.first)
        #expect(first["keyframe"] == .bool(true))
        #expect((first["captureMs"].number ?? 0) >= resumedAt + 250)
        _ = stream.stop()
    }

    @Test(.timeLimit(.minutes(1))) func listedAppsInFrontPauseTheStream() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system, options: options(pauseFor: ["com.example.bank"]))
        system.setFront("com.apple.TextEdit")
        _ = try await stream.start()
        source.push(0)
        #expect(await sink.wait { $0.frames.count == 1 })
        system.setFront("com.example.bank")
        #expect(await sink.wait { $0.states.last?["state"] == .string("paused") })
        #expect(sink.states.last?["reason"] == .string("app"))
        source.push(1)
        try await Task.sleep(for: .milliseconds(150))
        #expect(sink.frames.count == 1)
        system.setFront("com.apple.TextEdit")
        #expect(await sink.wait { $0.states.last?["state"] == .string("live") })
        source.push(2)
        #expect(await sink.wait { $0.frames.count == 2 })
        #expect(sink.frames.last?["keyframe"] == .bool(true))
        _ = stream.stop()
        #expect(system.queries > 0)
    }

    @Test(.timeLimit(.minutes(1))) func withoutAnAppListTheFrontApplicationIsNeverQueried() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system)
        _ = try await stream.start()
        source.push(0)
        #expect(await sink.wait { $0.frames.count == 1 })
        try await Task.sleep(for: .milliseconds(50))
        _ = stream.stop()
        #expect(system.queries == 0)
    }

    @Test(.timeLimit(.minutes(1))) func whileAFrameIsUnwrittenOnlyTheLatestCaptureIsKept() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system, options: options(fps: 30), repeatIntervalMs: 5000)
        _ = try await stream.start()
        sink.hold()
        source.push(0)
        #expect(await sink.wait { $0.frames.count == 1 })
        // 第一帧没写完：这期间来的帧只留最新的一帧，不编码、不排队。
        for index in 1...6 {
            source.push(UInt64(index))
            try await Task.sleep(for: .milliseconds(40))
        }
        #expect(sink.frames.count == 1)
        sink.release()
        #expect(await sink.wait { $0.frames.count == 2 })
        try await Task.sleep(for: .milliseconds(100))
        let stats = stream.stop()
        #expect(sink.frames.count == 2)
        #expect(stats["replaced"] == .number(5) && stats["captured"] == .number(7))
        // 被替换的帧从来没有编码过，所以码流是连着的：序号连续，第二帧是普通的 P 帧。
        #expect(sink.frames.map { $0["seq"].number } == [1, 2])
        #expect(sink.frames.last?["keyframe"] == .bool(false))
    }

    @Test(.timeLimit(.minutes(1))) func aRequestedKeyframeOnAStillScreenComesRightAway() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let stream = try makeStream(source, sink, system, options: options(keyframeIntervalMs: 60_000), repeatIntervalMs: 5000)
        _ = try await stream.start()
        source.push(0)
        #expect(await sink.wait { $0.frames.count == 1 })
        try await Task.sleep(for: .milliseconds(150))
        source.push(1)
        #expect(await sink.wait { $0.frames.count == 2 })
        #expect(sink.frames.last?["keyframe"] == .bool(false))
        try await Task.sleep(for: .milliseconds(150))
        let asked = EventClock.uptimeNanoseconds()
        stream.requestKeyframe()
        #expect(await sink.wait(timeout: 2) { $0.frames.count == 3 })
        #expect(Double(EventClock.uptimeNanoseconds() - asked) / 1_000_000 < 1000 * slack)
        #expect(sink.frames.last?["keyframe"] == .bool(true))
        _ = stream.stop()
    }

    @Test(.timeLimit(.minutes(1))) func aFailingSourceOrUnwritableConnectionEndsTheStream() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let source = try ManualSource(), sink = CollectingSink(), system = FakeSystem()
        let endedWith = Locked<String?>(nil)
        let stream = try makeStream(source, sink, system, onEnd: { endedWith.set($0) })
        _ = try await stream.start()
        source.fail("capture_failed")
        #expect(await sink.wait { $0.states.last?["state"] == .string("ended") })
        #expect(sink.states.last?["reason"] == .string("capture_failed"))
        #expect(await sink.wait { _ in endedWith.get() == "capture_failed" })
        #expect(source.isStopped)

        let source2 = try ManualSource(), sink2 = CollectingSink()
        let stream2 = try makeStream(source2, sink2, system)
        _ = try await stream2.start()
        sink2.failWrites()
        source2.push(0)
        #expect(await sink2.wait { $0.states.last?["reason"] == .string("disconnected") })
        _ = stream.stop()
        _ = stream2.stop()
    }

    @Test(.timeLimit(.minutes(1))) func theHubLimitsStreamsPerConnectionAndStopsThemWhenTheConnectionGoes() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let system = FakeSystem()
        let sources = Locked<[ManualSource]>([])
        let hub = ScreenStreamHub(environment: { system.environment() }, makeSource: { _ in
            let source = try ManualSource()
            sources.set(sources.get() + [source])
            return source
        })
        let connection = UUID(), other = UUID()
        let sink = CollectingSink()
        let reply = try await hub.start(connectionID: connection, sink: sink, options: options())
        #expect(reply["streamId"] == .string("s1") && reply["width"] == .number(320) && reply["height"] == .number(200))
        #expect(reply["codec"] == .string("h264") && reply["fps"] == .number(10) && reply["state"] == .string("live") && reply["manual"] == .bool(true))
        await #expect(throws: NativeFailure.self) { try await hub.start(connectionID: connection, sink: sink, options: options()) }
        // 别的连接动不了这路流。
        #expect(hub.stop(connectionID: other, id: "s1")["stopped"] == .bool(false))
        #expect(!hub.requestKeyframe(connectionID: other, id: "s1"))
        #expect(hub.requestKeyframe(connectionID: connection, id: "s1"))
        let second = try await hub.start(connectionID: other, sink: CollectingSink(), options: options())
        #expect(second["streamId"] == .string("s2") && hub.count == 2)
        hub.unregister(connection)
        #expect(hub.count == 1)
        #expect(await sink.wait { _ in sources.get().first?.isStopped == true })
        let stopped = hub.stop(connectionID: other, id: "s2")
        #expect(stopped["stopped"] == .bool(true) && stopped["stats"]["frames"] != .null)
        #expect(hub.count == 0)
        // 停掉以后这条连接又可以开新的。
        _ = try await hub.start(connectionID: connection, sink: sink, options: options())
        hub.unregister(connection)
    }

    @Test(.timeLimit(.minutes(1))) func theTestPatternSourceRunsTheWholeChainThroughAJSONLWriter() async throws {
        await RealtimeTestGate.afterStartupBurst()
        var descriptors: [Int32] = [0, 0]
        #expect(socketpair(AF_UNIX, SOCK_STREAM, 0, &descriptors) == 0)
        let writerSide = SharedSocket(descriptor: descriptors[0]), readerSide = SharedSocket(descriptor: descriptors[1])
        defer { writerSide.shutdown(); readerSide.shutdown() }
        let writer = JSONLWriter(limit: 32 << 20, channel: writerSide, writeTimeout: 1)
        let system = FakeSystem()
        let hub = ScreenStreamHub(environment: { system.environment() })
        var settings = ScreenStreamOptions()
        settings.source = .testPattern
        let connection = UUID()
        let reply = try await hub.start(connectionID: connection, sink: writer, options: settings)
        #expect(reply["width"] == .number(960) && reply["height"] == .number(600) && reply["testPattern"] == .bool(true))
        // 读 1.2 秒的推送帧（5 帧每秒）。阻塞的读放在后台线程上，不占测试的协作线程。
        let frames: [JSONValue] = await withCheckedContinuation { continuation in
            let descriptor = readerSide.descriptor
            DispatchQueue.global(qos: .utility).async {
                var buffer = Data()
                var frames: [JSONValue] = []
                let deadline = Date(timeIntervalSinceNow: 1.2)
                while Date() < deadline {
                    var item = pollfd(fd: descriptor, events: Int16(POLLIN), revents: 0)
                    guard poll(&item, 1, 50) > 0 else { continue }
                    var chunk = [UInt8](repeating: 0, count: 1 << 16)
                    let count = chunk.withUnsafeMutableBytes { Darwin.read(descriptor, $0.baseAddress, $0.count) }
                    guard count > 0 else { break }
                    buffer.append(contentsOf: chunk.prefix(count))
                    while let newline = buffer.firstIndex(of: 10) {
                        let line = Data(buffer[..<newline])
                        buffer.removeSubrange(...newline)
                        if let frame = try? JSONDecoder().decode(JSONValue.self, from: line) { frames.append(frame) }
                    }
                }
                continuation.resume(returning: frames)
            }
        }
        let stopped = hub.stop(connectionID: connection, id: try #require(reply["streamId"].string))
        let videos = frames.filter { $0["event"] == .string("screen.frame") }
        #expect(videos.count >= 5 && videos.count <= 8, "got \(videos.count)")
        #expect(videos.first?["keyframe"] == .bool(true))
        var stream = Data()
        for video in videos { stream.append(try #require(decoded(video))) }
        let units = H264.parseAnnexB(stream)
        let sps = try #require(units.first { H264.type($0) == H264.NALType.sps }.flatMap(H264.parseSPS))
        #expect(sps.width == 960 && sps.height == 600 && sps.isConstrainedBaseline)
        #expect(units.filter { H264.type($0) == H264.NALType.aud }.count == videos.count)
        #expect(stopped["stats"]["frames"].number.map { $0 >= Double(videos.count) } == true)
    }
}
