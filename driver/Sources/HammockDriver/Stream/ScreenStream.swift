// 屏幕流：画面源 → 隐私暂停和出帧节奏 → H.264 编码 → screen.frame 推送。语音前台把它转给能看屏幕共享的语音模型。
// 流属于发起它的那条连接，连接断了就停。帧不进日志，画面不落盘。
import AppKit
import Carbon.HIToolbox
import CoreVideo
import Foundation

/// startScreenStream 的参数。
struct ScreenStreamOptions: Sendable, Equatable {
    enum Source: String, Sendable { case screen, testPattern = "test-pattern" }
    enum Display: Sendable, Equatable { case main, cursor, id(UInt32) }

    var source = Source.screen
    var display = Display.main
    var windowID: UInt32?
    var fps = 5
    var maxLongSide = 960
    var bitrateKbps = 1200
    var keyframeIntervalMs = 2000
    var excludeWindowIDs: [UInt32] = []
    var pauseForBundleIDs: Set<String> = []

    init() {}

    init(_ params: RequestParameters) throws {
        if let name = try params.optionalString("source") {
            guard let value = Source(rawValue: name) else { throw RequestParameters.invalid("source must be screen or test-pattern") }
            source = value
        }
        fps = try params.integer("fps", in: 1...30)
        maxLongSide = try params.integer("maxLongSide", in: 64...4096)
        bitrateKbps = try params.integer("bitrateKbps", in: 50...20_000)
        keyframeIntervalMs = try params.integer("keyframeIntervalMs", in: 200...60_000)
        windowID = try params.optionalWindowID()
        if let value = params.values["display"] {
            guard windowID == nil else { throw RequestParameters.invalid("display and windowId cannot be combined") }
            switch value {
            case .string("main"): display = .main
            case .string("cursor"): display = .cursor
            case .number(let number):
                guard let id = UInt32(exactly: number), id > 0 else { throw RequestParameters.invalid("display must be main, cursor or a display id") }
                display = .id(id)
            default: throw RequestParameters.invalid("display must be main, cursor or a display id")
            }
        }
        if params.contains("excludeWindowIds") {
            excludeWindowIDs = try params.strings("excludeWindowIds").map { text in
                guard let id = UInt32(text), id > 0, String(id) == text else {
                    throw RequestParameters.invalid("excludeWindowIds must contain canonical decimal window ids")
                }
                return id
            }
            guard excludeWindowIDs.count <= 256 else { throw RequestParameters.invalid("excludeWindowIds lists at most 256 windows") }
        }
        if params.contains("pauseForBundleIds") {
            let ids = try params.strings("pauseForBundleIds")
            guard ids.count <= 256 else { throw RequestParameters.invalid("pauseForBundleIds lists at most 256 applications") }
            pauseForBundleIDs = Set(ids)
        }
    }
}

/// 屏幕流看系统状态和时钟的口子；测试里换成假的。
struct ScreenStreamEnvironment: Sendable {
    var secureInput: @Sendable () -> Bool
    var frontBundleID: @Sendable () -> String?
    var uptime: @Sendable () -> UInt64
    var epochMilliseconds: @Sendable (UInt64) -> Double
    /// 检查隐私状态和补帧的周期。
    var tickMs = 100
    /// 画面不变时多久补一帧。
    var repeatIntervalMs = 1000

    static var system: ScreenStreamEnvironment {
        let front = FrontApplication()
        return ScreenStreamEnvironment(secureInput: { IsSecureEventInputEnabled() }, frontBundleID: { front.bundleIdentifier() },
                                       uptime: { EventClock.uptimeNanoseconds() },
                                       epochMilliseconds: { EventClock.epochMilliseconds(uptime: $0) })
    }
}

/// 一路屏幕流。除标明的以外，所有状态只在 queue 上访问。
final class ScreenStream: @unchecked Sendable {
    struct Stats: Sendable {
        var captured = 0
        var frames = 0
        var keyframes = 0
        var repeats = 0
        var bytes = 0
        /// 采到了但没编码就被新帧替换的（上一帧还没写完时只留最新的）。
        var replaced = 0
        /// 暂停期间采到、没有发出的。
        var pausedFrames = 0
        var pauses = 0
        var encodeFailures = 0
        var writeFailures = 0
        var encodeMs: [Double] = []

        var json: JSONValue {
            let sorted = encodeMs.sorted()
            func percentile(_ p: Double) -> JSONValue {
                sorted.isEmpty ? .null : .number((sorted[min(sorted.count - 1, Int(Double(sorted.count - 1) * p))] * 100).rounded() / 100)
            }
            let average: JSONValue = sorted.isEmpty ? .null : .number((sorted.reduce(0, +) / Double(sorted.count) * 100).rounded() / 100)
            return .object(["captured": .number(Double(captured)), "frames": .number(Double(frames)), "keyframes": .number(Double(keyframes)),
                            "repeats": .number(Double(repeats)), "bytes": .number(Double(bytes)), "replaced": .number(Double(replaced)),
                            "pausedFrames": .number(Double(pausedFrames)), "pauses": .number(Double(pauses)),
                            "encodeFailures": .number(Double(encodeFailures)), "writeFailures": .number(Double(writeFailures)),
                            "encodeMs": .object(["avg": average, "p50": percentile(0.5), "p95": percentile(0.95),
                                                 "max": sorted.last.map { .number(($0 * 100).rounded() / 100) } ?? .null])])
        }
    }

    let id: String
    let connectionID: UUID
    let options: ScreenStreamOptions
    let source: ScreenFrameSource
    private let encoder: H264StreamEncoder
    private let sink: ScreenEventSink
    private let environment: ScreenStreamEnvironment
    private let queue: DispatchQueue
    private let onEnd: @Sendable (String) -> Void
    private var pacer: ScreenFramePacer
    private var gate: ScreenPrivacyGate
    private var latest: ScreenSourceFrame?
    /// latest 还没送去编码。
    private var latestFresh = false
    /// latest 是在暂停期间（或者恢复之前）采到的：恢复后不立刻发，等补帧的时间到了才发（那时它就是屏幕上此刻的样子）。
    private var latestDuringPause = false
    private var resumedAt: UInt64 = 0
    /// requestScreenKeyframe：马上用最近一帧出一个关键帧，不等下一帧。
    private var keyframeNow = false
    private var encoding = false
    private var consecutiveFailures = 0
    private var inFlight = 0
    private var deferred: DispatchWorkItem?
    private var timer: DispatchSourceTimer?
    private var sequence: UInt64 = 0
    private var ended = false
    private var stats = Stats()

    var width: Int { source.width }
    var height: Int { source.height }

    init(id: String, connectionID: UUID, options: ScreenStreamOptions, source: ScreenFrameSource, encoder: H264StreamEncoder,
         sink: ScreenEventSink, environment: ScreenStreamEnvironment, onEnd: @escaping @Sendable (String) -> Void) {
        self.id = id
        self.connectionID = connectionID
        self.options = options
        self.source = source
        self.encoder = encoder
        self.sink = sink
        self.environment = environment
        self.onEnd = onEnd
        queue = DispatchQueue(label: "hammock.driver.screen.\(id)", qos: .userInitiated)
        pacer = ScreenFramePacer(fps: options.fps, keyframeIntervalMs: options.keyframeIntervalMs,
                                 repeatIntervalMs: environment.repeatIntervalMs, start: environment.uptime())
        gate = ScreenPrivacyGate(pauseForBundleIDs: options.pauseForBundleIDs)
    }

    /// 开始出帧，返回开始时的状态（live，或者带原因的 paused：开始时就在输密码，第一帧要等恢复之后）。
    func start() async throws -> (state: String, reason: String?) {
        let initial: (String, String?) = queue.sync {
            let now = environment.uptime()
            _ = updateGate(now: now, announce: false)
            if gate.paused { stats.pauses += 1 }
            return gate.reason.map { ("paused", $0.rawValue) } ?? ("live", nil)
        }
        try await source.start(deliver: { [weak self] frame in
            guard let self else { return }
            self.queue.async { self.received(frame) }
        }, ended: { [weak self] reason in
            guard let self else { return }
            self.queue.async { self.end(reason) }
        })
        queue.async { [self] in
            guard !ended else { return }
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now() + .milliseconds(environment.tickMs), repeating: .milliseconds(environment.tickMs),
                           leeway: .milliseconds(5))
            timer.setEventHandler { [weak self] in self?.pump() }
            self.timer = timer
            timer.resume()
        }
        return initial
    }

    /// 停止并返回统计。可以重复调用。
    func stop() -> JSONValue {
        let (summary, first): (JSONValue, Bool) = queue.sync {
            let first = !ended
            if first { shutDown() }
            return (stats.json, first)
        }
        if first {
            source.stop()
            encoder.invalidate()
        }
        return summary
    }

    /// 让下一帧出关键帧；画面不变时马上用最近一帧出一个，不等补帧。
    func requestKeyframe() {
        queue.async { [self] in
            guard !ended else { return }
            pacer.requestKeyframe()
            keyframeNow = true
            pump()
        }
    }

    /// 诊断：当前状态。
    func snapshot() -> JSONValue {
        queue.sync {
            .object(["streamId": .string(id), "width": .number(Double(width)), "height": .number(Double(height)),
                     "state": .string(ended ? "ended" : gate.paused ? "paused" : "live"), "stats": stats.json])
        }
    }

    // ───── 以下都在 queue 上 ─────

    private func received(_ frame: ScreenSourceFrame) {
        guard !ended else { return }
        stats.captured += 1
        let now = environment.uptime()
        _ = updateGate(now: now, announce: true)
        if latestFresh { stats.replaced += 1 }
        latest = frame
        if gate.paused || frame.uptime < resumedAt {
            // 暂停期间采到的画面不发。恢复之后它只能作为“补帧”在补帧时间到了以后发出。
            latestFresh = false
            latestDuringPause = true
            stats.pausedFrames += 1
        } else {
            latestFresh = true
            latestDuringPause = false
        }
        pump(now: now, gateChecked: true)
    }

    private func pump() { pump(now: environment.uptime(), gateChecked: false) }

    /// 出帧的唯一入口：检查隐私状态，再按背压、帧率上限、补帧和关键帧请求决定要不要送一帧去编码。
    private func pump(now: UInt64, gateChecked: Bool) {
        guard !ended else { return }
        if !gateChecked { _ = updateGate(now: now, announce: true) }
        guard !gate.paused else { return }
        // 背压：上一帧还在编码或者还没写完时不送新帧；写完之后再看最新的那一帧（中间被替换的帧没有编码，码流不断）。
        guard !encoding, inFlight == 0, let frame = latest else { return }
        let repeating: Bool
        if latestFresh { repeating = false }
        else if keyframeNow && !latestDuringPause { repeating = true }
        else if pacer.repeatDue(at: now) { repeating = true }
        else { return }
        if let earliest = pacer.earliestEmit(at: now) {
            schedule(at: earliest)
            return
        }
        emit(frame, repeating: repeating, now: now)
    }

    private func schedule(at time: UInt64) {
        guard deferred == nil else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.deferred = nil
            self.pump()
        }
        deferred = work
        let delay = time > environment.uptime() ? Int(time - environment.uptime()) : 0
        queue.asyncAfter(deadline: .now() + .nanoseconds(delay), execute: work)
    }

    private func emit(_ frame: ScreenSourceFrame, repeating: Bool, now: UInt64) {
        let keyframe = pacer.wantsKeyframe(at: now)
        // 补发的帧代表“到此刻为止屏幕没变”，时刻记成现在。
        let time = repeating ? now : frame.uptime
        pacer.emitted(at: now)
        latestFresh = false
        keyframeNow = false
        encoding = true
        encoder.encode(frame.pixelBuffer, at: time, forceKeyframe: keyframe) { [weak self] result in
            guard let self else { return }
            self.queue.async { self.encoded(result, repeating: repeating, submittedAt: now, wantedKeyframe: keyframe) }
        }
    }

    private func encoded(_ result: Result<EncodedScreenFrame, NativeFailure>, repeating: Bool, submittedAt: UInt64, wantedKeyframe: Bool) {
        encoding = false
        guard !ended else { return }
        switch result {
        case .failure(let failure):
            stats.encodeFailures += 1
            consecutiveFailures += 1
            if wantedKeyframe { pacer.requestKeyframe() }
            // 偶尔丢一帧照常继续；编码器关了或者连续失败说明它坏了，这路流结束。
            if failure.code == "ENCODER_CLOSED" || consecutiveFailures >= 10 { end("encoder_failed"); return }
        case .success(let frame):
            consecutiveFailures = 0
            if frame.keyframe { pacer.producedKeyframe(at: submittedAt) }
            else if wantedKeyframe { pacer.requestKeyframe() }
            sequence += 1
            stats.frames += 1
            stats.bytes += frame.data.count
            if frame.keyframe { stats.keyframes += 1 }
            if repeating { stats.repeats += 1 }
            if stats.encodeMs.count >= 600 { stats.encodeMs.removeFirst(300) }
            stats.encodeMs.append(Double(frame.encodeNanoseconds) / 1_000_000)
            let event: JSONValue = .object([
                "type": .string("event"), "event": .string("screen.frame"), "streamId": .string(id), "seq": .number(Double(sequence)),
                "keyframe": .bool(frame.keyframe), "captureMs": .number(environment.epochMilliseconds(frame.presentation)),
                "data": .string(frame.data.base64EncodedString()),
            ])
            inFlight += 1
            sink.send(event) { [weak self] ok in
                guard let self else { return }
                self.queue.async { self.written(ok) }
            }
        }
        pump()
    }

    private func written(_ ok: Bool) {
        inFlight = max(0, inFlight - 1)
        guard !ended else { return }
        if !ok {
            // 连接已经写不进去了（客户端断开或者长时间不读）：这路流没有意义了。
            stats.writeFailures += 1
            end("disconnected")
            return
        }
        pump()
    }

    /// 按此刻的状态更新隐私暂停；状态变了时推送 screen.state。返回是否有变化。
    private func updateGate(now: UInt64, announce: Bool) -> Bool {
        let secure = environment.secureInput()
        let front = gate.needsFrontApplication ? environment.frontBundleID() : nil
        guard let transition = gate.update(secureInput: secure, frontBundleID: front) else { return false }
        switch transition {
        case .paused(let reason):
            if announce { stats.pauses += 1 }
            keyframeNow = false
            if announce { sendState("paused", reason: reason.rawValue) }
        case .resumed:
            resumedAt = now
            pacer.resumed(at: now)
            if announce { sendState("live", reason: nil) }
        }
        return true
    }

    private func sendState(_ state: String, reason: String?) {
        var event: [String: JSONValue] = ["type": .string("event"), "event": .string("screen.state"), "streamId": .string(id),
                                          "state": .string(state), "t": .number(EventClock.epochMilliseconds())]
        if let reason { event["reason"] = .string(reason) }
        sink.send(.object(event)) { _ in }
    }

    private func shutDown() {
        ended = true
        timer?.cancel()
        timer = nil
        deferred?.cancel()
        deferred = nil
        latest = nil
    }

    /// 流自己结束（画面源出错、显示器没了、权限被收回、编码器坏了、连接写不进去）：推送 ended，交还资源。
    private func end(_ reason: String) {
        guard !ended else { return }
        shutDown()
        sendState("ended", reason: reason)
        let source = self.source, encoder = self.encoder, onEnd = self.onEnd
        DispatchQueue.global(qos: .utility).async {
            source.stop()
            encoder.invalidate()
            onEnd(reason)
        }
    }
}

/// 屏幕流的登记处。每条连接最多一路，整个 helper 最多四路。
final class ScreenStreamHub: @unchecked Sendable {
    static let maxPerConnection = 1
    static let maxTotal = 4
    /// 屏幕流的协议方法。它们不碰桌面，也不算在途操作。
    static let methods: Set<String> = ["startScreenStream", "stopScreenStream", "requestScreenKeyframe"]
    typealias SourceFactory = @Sendable (ScreenStreamOptions) async throws -> ScreenFrameSource

    private let lock = NSLock()
    private var streams: [String: ScreenStream] = [:]
    /// 正在建立、还没登记的流占的名额（连接 → 个数）。
    private var reserved: [UUID: Int] = [:]
    private var next: UInt64 = 0
    private let environment: @Sendable () -> ScreenStreamEnvironment
    private let makeSource: SourceFactory

    init(environment: @escaping @Sendable () -> ScreenStreamEnvironment = { .system },
         makeSource: @escaping SourceFactory = ScreenStreamHub.defaultSource) {
        self.environment = environment
        self.makeSource = makeSource
    }

    static func defaultSource(_ options: ScreenStreamOptions) async throws -> ScreenFrameSource {
        switch options.source {
        case .screen:
            return try await ScreenCaptureSource.prepare(options)
        case .testPattern:
            #if HAMMOCK_SCREEN_TEST_PATTERN
            return TestPatternSource(maxLongSide: options.maxLongSide, fps: options.fps)
            #else
            throw NativeFailure(code: "UNSUPPORTED", message: "The test-pattern source exists only in debug builds of the helper")
            #endif
        }
    }

    func start(connectionID: UUID, sink: ScreenEventSink, options: ScreenStreamOptions) async throws -> JSONValue {
        let id: String = try lock.withLock {
            let owned = streams.values.filter { $0.connectionID == connectionID }.count + reserved[connectionID, default: 0]
            guard owned < Self.maxPerConnection else {
                throw NativeFailure(code: "LIMIT_EXCEEDED", message: "This connection already has a screen stream; stop it first")
            }
            guard streams.count + reserved.values.reduce(0, +) < Self.maxTotal else {
                throw NativeFailure(code: "LIMIT_EXCEEDED", message: "The helper already runs \(Self.maxTotal) screen streams")
            }
            reserved[connectionID, default: 0] += 1
            next += 1
            return "s\(next)"
        }
        defer {
            lock.withLock {
                reserved[connectionID, default: 1] -= 1
                if reserved[connectionID] == 0 { reserved.removeValue(forKey: connectionID) }
            }
        }
        let source = try await makeSource(options)
        let encoder: H264StreamEncoder
        do {
            encoder = try H264StreamEncoder(ScreenEncoderSettings(width: source.width, height: source.height, fps: options.fps,
                                                                  bitrateKbps: options.bitrateKbps, keyframeIntervalMs: options.keyframeIntervalMs))
        } catch {
            source.stop()
            throw error
        }
        let stream = ScreenStream(id: id, connectionID: connectionID, options: options, source: source, encoder: encoder, sink: sink,
                                  environment: environment(), onEnd: { [weak self] _ in self?.remove(id) })
        lock.withLock { streams[id] = stream }
        let initial: (state: String, reason: String?)
        do { initial = try await stream.start() }
        catch {
            _ = stream.stop()
            remove(id)
            throw error
        }
        var reply: [String: JSONValue] = source.details
        reply["streamId"] = .string(id)
        reply["width"] = .number(Double(source.width))
        reply["height"] = .number(Double(source.height))
        reply["fps"] = .number(Double(options.fps))
        reply["codec"] = .string("h264")
        reply["bitrateKbps"] = .number(Double(options.bitrateKbps))
        reply["keyframeIntervalMs"] = .number(Double(options.keyframeIntervalMs))
        reply["source"] = .string(options.source.rawValue)
        reply["state"] = .string(initial.state)
        if let reason = initial.reason { reply["reason"] = .string(reason) }
        return .object(reply)
    }

    /// 停止这条连接的一路流，返回统计；没有这路流时 stopped 为 false。
    func stop(connectionID: UUID, id: String) -> JSONValue {
        guard let stream = lock.withLock({ streams[id].flatMap { $0.connectionID == connectionID ? $0 : nil } }) else {
            return .object(["stopped": .bool(false)])
        }
        remove(id)
        return .object(["stopped": .bool(true), "stats": stream.stop()])
    }

    func requestKeyframe(connectionID: UUID, id: String) -> Bool {
        guard let stream = lock.withLock({ streams[id].flatMap { $0.connectionID == connectionID ? $0 : nil } }) else { return false }
        stream.requestKeyframe()
        return true
    }

    /// 连接断开：停掉它的所有流。
    func unregister(_ connectionID: UUID) {
        let owned: [ScreenStream] = lock.withLock {
            let owned = streams.values.filter { $0.connectionID == connectionID }
            for stream in owned { streams.removeValue(forKey: stream.id) }
            return owned
        }
        guard !owned.isEmpty else { return }
        DispatchQueue.global(qos: .utility).async { for stream in owned { _ = stream.stop() } }
    }

    var count: Int { lock.withLock { streams.count } }

    private func remove(_ id: String) { _ = lock.withLock { streams.removeValue(forKey: id) } }
}
