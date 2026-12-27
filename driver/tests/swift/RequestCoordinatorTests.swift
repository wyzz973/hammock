// 一条连接上排队的那条路：授权、屏幕流一次做一个；取消、停止、到点、断线各怎么收场。
// 套接字是现造的一对，授权、画面源、键鼠全是假的：不问系统，不碰桌面。
#if HAMMOCK_SCREEN_TEST_PATTERN
import Darwin
import Foundation
import Testing
@testable import HammockDriver

private func ask(_ id: String, _ method: String, _ params: String = "{}") -> String { #"{"id":"\#(id)","method":"\#(method)","params":\#(params)}"# }
private func cancel(_ id: String) -> String { #"{"type":"cancel","id":"\#(id)"}"# }

/// 套接字的另一头。
private final class Client: @unchecked Sendable {
    let channel: SharedSocket
    // 下面两个只在 queue 上碰：读是阻塞的，不占测试的协作线程。
    private let queue = DispatchQueue(label: "hammock.test.coordinator-client")
    private var buffer = Data()

    init(_ channel: SharedSocket) { self.channel = channel }

    func send(_ frames: String...) throws { try channel.write(Data(frames.map { $0 + "\n" }.joined().utf8), timeout: 5) }

    enum Turn: Equatable { case frame(JSONValue), ended, silent }

    func turn(within seconds: Double = 10) async -> Turn {
        await withCheckedContinuation { continuation in queue.async { [self] in continuation.resume(returning: read(seconds)) } }
    }

    /// 对面开始往这边写了，还没去读。
    func waitUntilReadable() async {
        await withCheckedContinuation { continuation in
            queue.async { [self] in
                var item = pollfd(fd: channel.descriptor, events: Int16(POLLIN), revents: 0)
                _ = poll(&item, 1, 10_000)
                continuation.resume(returning: ())
            }
        }
    }

    /// 下一帧。连接断了、等不来就算没过。
    func next() async throws -> JSONValue {
        guard case .frame(let frame) = await turn() else { throw NativeFailure(code: "NO_FRAME", message: "The connection sent nothing more") }
        return frame
    }

    private func read(_ seconds: Double) -> Turn {
        let deadline = Date(timeIntervalSinceNow: seconds)
        while true {
            if let newline = buffer.firstIndex(of: 10) {
                let line = Data(buffer[..<newline])
                buffer.removeSubrange(...newline)
                return (try? JSONDecoder().decode(JSONValue.self, from: line)).map(Turn.frame) ?? .ended
            }
            let left = deadline.timeIntervalSinceNow
            guard left > 0 else { return .silent }
            var item = pollfd(fd: channel.descriptor, events: Int16(POLLIN), revents: 0)
            guard poll(&item, 1, Int32(left * 1000) + 1) > 0 else { continue }
            var chunk = [UInt8](repeating: 0, count: 65536)
            let count = chunk.withUnsafeMutableBytes { Darwin.read(channel.descriptor, $0.baseAddress, $0.count) }
            guard count > 0 else { return .ended }
            buffer.append(contentsOf: chunk.prefix(count))
        }
    }
}

@MainActor private final class Guide: PermissionGuidePresenting {
    private(set) var owner: UUID?
    private(set) var closed: [UUID] = []
    func show(application: PermissionGuideApplication, text: PermissionGuideText, owner: UUID, interval: TimeInterval, granted: @escaping @MainActor () -> Bool) throws(NativeFailure) { self.owner = owner }
    func reportSettingsFailure() {}
    func dismiss() {}
    func close(owner: UUID) { closed.append(owner) }
}

/// 另起进程去问权限的那一步，换成一件做不完的事。`stubborn`：叫它停也不停，要等 `letGo`。
private actor SlowProbe {
    private var waiting: (count: Int, continuation: CheckedContinuation<Void, Never>)?
    private var runs = 0
    private var held: CheckedContinuation<Void, Never>?
    private var isReleased = false

    func run(stubborn: Bool) async -> PermissionAnswer? {
        runs += 1
        if let waiting, runs >= waiting.count { self.waiting = nil; waiting.continuation.resume() }
        if stubborn { await withCheckedContinuation { if isReleased { $0.resume() } else { held = $0 } } } else { try? await Task.sleep(for: .seconds(60)) }
        return nil
    }
    /// 等到问过这么多次了。
    func waitUntilRunning(_ count: Int = 1) async { if runs < count { await withCheckedContinuation { waiting = (count, $0) } } }
    func letGo() { isReleased = true; held?.resume(); held = nil }
}

private final class NoTap: InputTap {
    func start(_ deliver: @escaping @Sendable (InputMoment) -> Void) throws {}
    func stop() {}
}

/// 一条连接的两头，和它碰得到的假东西。
@MainActor private final class Bench {
    let client: Client
    let id = UUID()
    let guide = Guide()
    let probe = SlowProbe()
    private(set) var opened: [URL] = []
    private(set) var isClosed = false
    private(set) var fatal: [String] = []
    private var coordinator: RequestCoordinator?
    private let log = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-coordinator-\(UUID().uuidString)").path

    init(_ arguments: [String] = [], stubborn: Bool = false) throws {
        var descriptors: [Int32] = [0, 0]
        guard socketpair(AF_UNIX, SOCK_STREAM, 0, &descriptors) == 0 else { throw SharedSocket.failure("socketpair") }
        let channel = SharedSocket(descriptor: descriptors[0]), probe = self.probe
        client = Client(SharedSocket(descriptor: descriptors[1]))
        let configuration = try HelperConfiguration(arguments: arguments)
        let writer = JSONLWriter(limit: configuration.maxResponseBytes, channel: channel, writeTimeout: 5)
        let permissions = SystemPermissions(application: .object(["name": .string("Helper.app"), "path": .string("/generation/Helper.app"), "bundleId": .string("test.helper")]),
            actions: SystemPermissionActions(accessibility: { true }, screenRecording: { false }, open: { [weak self] in self?.opened.append($0); return true },
                                             probe: { await probe.run(stubborn: stubborn) }), guide: guide)
        let screens = ScreenStreamHub(makeSource: { _ in throw NativeFailure(code: "CAPTURE_FAILED", message: "No picture here") })
        let hub = LiveHub(monitorGrace: 0.05, createTap: false)
        let close: @MainActor @Sendable () -> Void = { [weak self] in channel.shutdown(); self?.isClosed = true }
        let onFatal: @Sendable (NativeFailure, Double) -> Void = { [weak self] failure, _ in Task { @MainActor in self?.fatal.append(failure.code) } }
        let held = HeldInputs()
        coordinator = RequestCoordinator(configuration: configuration, channel: channel, cancellation: CancellationLatch(), held: held, writer: writer, permissions: permissions,
                                         connectionID: id, hub: hub, screens: screens, screen: Self.services(held, log: log), onClose: close, onFatal: onFatal)
        coordinator?.start()
    }

    private static func services(_ held: HeldInputs, log: String) -> ScreenServices {
        let screen = SyntheticScreen(log: log), looks = ScreenLooks(desktop: screen.desktop, open: screen.open, locked: { false }), pages = ScreenPages(looks: looks)
        let knob = VolumeKnob(level: { 0.5 }, turn: { _ in true }, muted: { false }, mute: { _ in true })
        return ScreenServices(held: held, looks: looks, hands: ScreenHands(held: held, world: screen.world), elements: ScreenElements(desktop: screen.desktop, source: screen.elements, locked: { false }),
                              texts: ScreenText(desktop: screen.desktop, source: screen.texts, patch: { try looks.patch($0, on: $1, $2, ticket: $3) }, ready: { pages.ready($0, on: $1, $2, ticket: $3) }, locked: { false }),
                              pages: pages, apps: ScreenApps(world: screen.apps), watch: ScreenInputWatch(tap: NoTap()), volume: SystemVolume(knob: { knob }), real: false)
    }

    /// 断开，等它收拾完。
    func leave() async {
        client.channel.shutdown()
        for _ in 0..<500 where !isClosed { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(isClosed)
        try? FileManager.default.removeItem(atPath: log)
    }
}

@Test(.timeLimit(.minutes(1))) @MainActor func theQueuedPathAnswersPermissionsStreamsAndMistakes() async throws {
    let bench = try Bench(), client = bench.client
    func answer(_ frame: String) async throws -> JSONValue { try client.send(frame); return try await client.next() }
    let status = try await answer(ask("a", "permissionStatus"))
    #expect(status["id"] == .string("a") && status["result"]["accessibility"] == .bool(true) && status["result"]["screenRecording"] == .bool(false))
    #expect(status["result"]["launchApplication"]["name"] == .string("Helper.app"))
    let guided = #"{"permission":"screenRecording","instruction":"i","backLabel":"b","finderLabel":"f","unavailableMessage":"u","settingsMessage":"s","pollIntervalMs":100}"#
    #expect(try await answer(ask("b", "requestPermission", guided))["result"]["screenRecording"] == .bool(false))
    #expect(bench.guide.owner == bench.id && bench.opened.count == 1)
    #expect(try await answer(ask("c", "openPermissionSettings", #"{"permission":"accessibility","settingsMessage":"s"}"#))["error"] == .null)
    #expect(bench.opened.count == 2)
    // 屏幕流的三个走同一条路。
    #expect(try await answer(ask("d", "startScreenStream", #"{"fps":5,"maxLongSide":960,"bitrateKbps":1200,"keyframeIntervalMs":2000}"#))["error"]["code"] == .string("CAPTURE_FAILED"))
    #expect(try await answer(ask("e", "requestScreenKeyframe", #"{"streamId":"s9"}"#))["result"] == .object(["requested": .bool(false)]))
    #expect(try await answer(ask("f", "stopScreenStream", #"{"streamId":"s9"}"#))["result"] == .object(["stopped": .bool(false)]))
    for (frame, id, code) in [("{", JSONValue.null, "INVALID_REQUEST"), (ask("g", "absent"), .string("g"), "UNSUPPORTED"), (ask("h", "permissionStatus", "[]"), .string("h"), "INVALID_ARGUMENT"),
                              (ask("i", "permissionStatus", #"{"fresh":1}"#), .string("i"), "INVALID_ARGUMENT"), (ask("j", "requestPermission", #"{"permission":"accessibility"}"#), .string("j"), "INVALID_ARGUMENT")] {
        let reply = try await answer(frame)
        #expect(reply["id"] == id && reply["error"]["code"] == .string(code), "\(frame)")
    }
    // 出过错的连接照常用。
    #expect(try await answer(ask("k", "permissionStatus"))["result"]["control"] == .string("all"))
    await bench.leave()
    #expect(bench.guide.closed == [bench.id] && bench.fatal.isEmpty)
}

@Test(.timeLimit(.minutes(1))) @MainActor func aRunningRequestIsCancelledStoppedOrTimedOutAndTheConnectionStaysUsable() async throws {
    let bench = try Bench(["--timeout-ms", "20000"]), client = bench.client
    try client.send(ask("a", "permissionStatus", #"{"fresh":true}"#))
    await bench.probe.waitUntilRunning()
    // 取消别的编号不算数。
    try client.send(cancel("other"), cancel("a"))
    let cancelled = try await client.next()
    #expect(cancelled["id"] == .string("a") && cancelled["error"]["code"] == .string("NATIVE_CANCELLED"))
    // 停止帧先回执，再是在途那个的错误。
    try client.send(ask("b", "permissionStatus", #"{"fresh":true}"#))
    await bench.probe.waitUntilRunning(2)
    try client.send(#"{"type":"stop","id":"halt"}"#)
    let frames = [try await client.next(), try await client.next()]
    let stopped = try #require(frames.first { $0["type"] == .string("stopped") }), refused = try #require(frames.first { $0["id"] == .string("b") })
    #expect(stopped["id"] == .string("halt") && stopped["cancelled"] == .array([.string("b")]) && stopped["released"] == .array([]) && stopped["failures"] == .array([]) && stopped["inputQuiet"] == .bool(true))
    #expect(refused["error"]["code"] == .string("NATIVE_STOPPED"))
    try client.send(ask("c", "permissionStatus"))
    #expect(try await client.next()["result"]["accessibility"] == .bool(true))
    await bench.leave()

    let hurried = try Bench(["--timeout-ms", "1000"])
    try hurried.client.send(ask("d", "permissionStatus", #"{"fresh":true}"#))
    #expect(try await hurried.client.next()["error"]["code"] == .string("NATIVE_TIMEOUT"))
    try hurried.client.send(ask("e", "permissionStatus"))
    #expect(try await hurried.client.next()["id"] == .string("e"))
    await hurried.leave()
    #expect(bench.fatal.isEmpty && hurried.fatal.isEmpty)
}

@Test(.timeLimit(.minutes(1))) @MainActor func oneMoreRequestWaitsForTheReplyBeingWrittenAndCanBeCancelledThere() async throws {
    let bench = try Bench(), client = bench.client
    // 回复里带着方法名：这么长的一条套接字装不下，写的那边要等客户端来读。
    try client.send(ask("a", "absent-" + String(repeating: "x", count: 900_000)))
    await client.waitUntilReadable()
    try client.send(ask("b", "permissionStatus", #"{"fresh":true}"#), cancel("b"))
    let first = try await client.next(), second = try await client.next()
    #expect(first["id"] == .string("a") && first["error"]["code"] == .string("UNSUPPORTED"))
    #expect(second["id"] == .string("b") && second["error"]["code"] == .string("NATIVE_CANCELLED"))
    await bench.leave()
}

@Test(.timeLimit(.minutes(1))) @MainActor func aSecondRequestWhileOneIsRunningOrOneThatIgnoresCancellationClosesTheConnection() async throws {
    let crowded = try Bench()
    try crowded.client.send(ask("a", "permissionStatus", #"{"fresh":true}"#), ask("b", "permissionStatus"))
    #expect(await crowded.client.turn() == .ended)
    await crowded.leave()

    let stuck = try Bench(["--shutdown-grace-ms", "100", "--ax-timeout-ms", "100"], stubborn: true)
    try stuck.client.send(ask("c", "permissionStatus", #"{"fresh":true}"#))
    await stuck.probe.waitUntilRunning()
    try stuck.client.send(cancel("c"))
    // 过了宽限还不肯停：断开这一条，整个进程不受影响。
    #expect(await stuck.client.turn() == .ended)
    await stuck.probe.letGo()
    await stuck.leave()
    #expect(crowded.fatal.isEmpty && stuck.fatal.isEmpty)
}
#endif
