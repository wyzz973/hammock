// 一个进程服务所有连接：画面、鼠标键盘、授权引导都只有一份；每条连接有自己的取消和屏幕流。
import Foundation
import AppKit
import Dispatch
import Darwin

final class SharedHelperLifetime: @unchecked Sendable {
    private let lock = NSLock()
    private var clients: [UUID: (SharedSocket, CancellationLatch, Double)] = [:]
    private var stopping = false
    private var status: Int32 = 0
    private let startupTimeout: Double

    init(startupTimeout: Double) { self.startupTimeout = startupTimeout }

    func add(_ id: UUID, channel: SharedSocket, cancellation: CancellationLatch) -> Bool {
        lock.withLock {
            guard !stopping else { return false }
            clients[id] = (channel, cancellation, startupTimeout)
            return true
        }
    }
    func remove(_ id: UUID) { _ = lock.withLock { clients.removeValue(forKey: id) } }
    func configure(_ id: UUID, grace: Double) {
        lock.withLock {
            guard let client = clients[id] else { return }
            clients[id] = (client.0, client.1, grace)
        }
    }
    var shutdownGrace: Double { lock.withLock { clients.values.map { $0.2 }.max() ?? startupTimeout } }
    func exitStatusIfEmpty() -> Int32? {
        lock.withLock {
            guard clients.isEmpty else { return nil }
            stopping = true
            return status
        }
    }
    var isStopping: Bool { lock.withLock { stopping } }
    func abort(grace: Double, status: Int32 = 1) {
        let owned: [(SharedSocket, CancellationLatch, Double)]? = lock.withLock {
            guard !stopping else { return nil }
            stopping = true
            self.status = status
            return Array(clients.values)
        }
        guard let owned else { return }
        for (channel, cancellation, _) in owned { cancellation.cancel(); channel.shutdown() }
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + grace) { _exit(status) }
    }
}

final class NativeSignals {
    private let queue = DispatchQueue(label: "hammock.driver.signals")
    private var sources: [DispatchSourceSignal] = []

    init(onSignal: @escaping @Sendable (Int32) -> Void) {
        signal(SIGPIPE, SIG_IGN)
        for number in [SIGTERM, SIGINT] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: queue)
            // Construction outside MainActor prevents Swift 6 from isolating the dispatch closure.
            source.setEventHandler(handler: { @Sendable in onSignal(number) })
            source.resume()
            sources.append(source)
        }
    }
    deinit { sources.forEach { $0.cancel() } }
}

// Blocking accepts own only Sendable state; server access belongs to the MainActor callback.
private func acceptConnections(listener: SharedSocket, lifetime: SharedHelperLifetime,
                               onAccept: @escaping @MainActor @Sendable (UUID, SharedSocket, CancellationLatch) -> Void) {
    while !lifetime.isStopping {
        let descriptor = accept(listener.descriptor, nil, nil)
        if descriptor < 0 && errno == EINTR { continue }
        guard descriptor >= 0 else {
            if !lifetime.isStopping { lifetime.abort(grace: lifetime.shutdownGrace) }
            return
        }
        let channel = SharedSocket(descriptor: descriptor)
        var uid: uid_t = 0
        var gid: gid_t = 0
        guard getpeereid(descriptor, &uid, &gid) == 0, uid == getuid() else { channel.shutdown(); continue }
        let id = UUID()
        let cancellation = CancellationLatch()
        guard lifetime.add(id, channel: channel, cancellation: cancellation) else { channel.shutdown(); return }
        Task { @MainActor [onAccept, id, channel, cancellation] in
            onAccept(id, channel, cancellation)
        }
    }
}

@MainActor final class SharedHelperServer {
    private let options: SharedHelperOptions
    /// 直接起的才有：起它的那个进程，和它给的口令。
    private let launcher: pid_t?
    private let token: String?
    private let versionLock: SharedHelperLock
    private let executableLock: SharedHelperLock
    private let listener: SharedSocket
    private let lifetime: SharedHelperLifetime
    private let held = HeldInputs()
    private let permissions = SystemPermissions()
    /// 两次 Esc 急停和跨连接停止。
    private let hub = LiveHub()
    /// 屏幕流（H.264），每路属于发起它的连接。
    private let screens = ScreenStreamHub()
    /// 整块屏那一组方法，所有连接共用。
    private lazy var screen = ScreenServices.system(held: held)
    private let instanceID = UUID().uuidString
    private var connections: [UUID: RequestCoordinator] = [:]
    private var startupDeadline: NativeDeadline?
    private var signals: NativeSignals?

    init?(options: SharedHelperOptions) throws {
        self.options = options
        let parent = getppid() // 等口令之前就记下：起它的那个要是中途退了，它会改挂到别的进程下面
        token = try options.readToken()
        launcher = token == nil ? nil : parent
        try SharedHelperOptions.requireToken(token, application: Bundle.main.bundleURL)
        lifetime = SharedHelperLifetime(startupTimeout: options.startupTimeout)
        try options.prepareDirectory()
        guard let versionLock = try SharedHelperLock(path: options.versionLockPath) else {
            // 正开着的那个要的是别的口令，把它的就绪记录报出去也接不上。
            guard token == nil else { throw NativeFailure(code: "NATIVE_RUNTIME_CONFLICT", message: "An earlier instance of this helper is still running") }
            try FileHandle.standardOutput.write(contentsOf: options.existingReady(deadline: options.startupDeadline()))
            return nil
        }
        self.versionLock = versionLock
        guard let executableLock = try SharedHelperLock(path: options.executableLockPath()) else {
            throw NativeFailure(code: "NATIVE_RUNTIME_CONFLICT", message: "Another helper version is using this executable path; close its clients before switching versions")
        }
        self.executableLock = executableLock
        if unlink(options.readyPath) != 0 && errno != ENOENT { throw SharedSocket.failure("Removing stale helper readiness record") }
        listener = try SharedSocket.listen(path: options.socketPath)
    }

    func start() throws {
        let lifetime = self.lifetime
        let onStop: @MainActor @Sendable () -> Void = { [weak self] in
            guard let self else { return }
            self.closeConnections()
            self.exitIfEmpty()
        }
        signals = NativeSignals { [lifetime, onStop] number in
            lifetime.abort(grace: lifetime.shutdownGrace, status: 128 + number)
            Task { @MainActor [onStop] in onStop() }
        }
        let onIdle: @MainActor @Sendable () -> Void = { [weak self] in self?.exitIfEmpty() }
        startupDeadline = NativeDeadline(seconds: options.startupTimeout) { [onIdle] in
            Task { @MainActor [onIdle] in onIdle() }
        }
        let ready = options.ready(pid: getpid(), instanceID: instanceID)
        let data = try JSONEncoder().encode(ready)
        try data.write(to: URL(fileURLWithPath: options.readyPath), options: .atomic)
        guard chmod(options.readyPath, 0o600) == 0 else { throw SharedSocket.failure("Protecting helper readiness record") }
        try FileHandle.standardOutput.write(contentsOf: data + Data([10]))
        try FileHandle.standardOutput.close()
        let listener = self.listener
        let onAccept: @MainActor @Sendable (UUID, SharedSocket, CancellationLatch) -> Void = { [weak self] id, channel, cancellation in
            guard let self else {
                channel.shutdown()
                lifetime.remove(id)
                return
            }
            self.admit(id, channel: channel, cancellation: cancellation)
        }
        DispatchQueue.global(qos: .utility).async { [listener, lifetime, onAccept] in
            acceptConnections(listener: listener, lifetime: lifetime, onAccept: onAccept)
        }
    }

    private func admit(_ id: UUID, channel: SharedSocket, cancellation: CancellationLatch) {
        guard !lifetime.isStopping else { channel.shutdown(); disconnected(id); return }
        let options = self.options
        let launcher = self.launcher
        let token = self.token
        let lifetime = self.lifetime
        let onHello: @MainActor @Sendable (HelperConfiguration) async -> Void = { [weak self] configuration in
            guard let self else {
                channel.shutdown()
                lifetime.remove(id)
                return
            }
            await self.connected(id, channel: channel, cancellation: cancellation, configuration: configuration)
        }
        let onFailure: @MainActor @Sendable () -> Void = { [weak self] in
            lifetime.remove(id)
            self?.exitIfEmpty()
        }
        DispatchQueue.global(qos: .utility).async { [options, launcher, token, channel, onHello, onFailure] in
            do {
                // 不收的也先读完这一行：对方还在写就断开，它看不到为什么
                let hello = try channel.readHello(timeout: options.startupTimeout)
                if let launcher { try SharedHelperOptions.requireLauncher(launcher, on: channel) }
                let configuration = try HelperConfiguration(hello: hello, runtimeKey: options.runtimeKey, token: token)
                Task { @MainActor [onHello, configuration] in await onHello(configuration) }
            } catch {
                let failure = error as? NativeFailure ?? NativeFailure(code: "NATIVE_PROTOCOL", message: "Invalid shared helper hello")
                let response = JSONValue.object(["type": .string("error"), "code": .string(failure.code), "message": .string(failure.message)])
                if let data = try? JSONEncoder().encode(response) { try? channel.write(data + Data([10]), timeout: options.startupTimeout) }
                channel.shutdown()
                Task { @MainActor [onFailure] in onFailure() }
            }
        }
    }

    private func connected(_ id: UUID, channel: SharedSocket, cancellation: CancellationLatch, configuration: HelperConfiguration) async {
        guard !lifetime.isStopping else { channel.shutdown(); disconnected(id); return }
        lifetime.configure(id, grace: configuration.shutdownGraceSeconds)
        let writer = JSONLWriter(limit: configuration.maxResponseBytes, channel: channel, writeTimeout: configuration.shutdownGraceSeconds)
        do { try await writer.write(options.ready(pid: getpid(), instanceID: instanceID)) }
        catch { channel.shutdown(); disconnected(id); return }
        // Signal shutdown can run while the ready frame is being written.
        guard !lifetime.isStopping else { channel.shutdown(); disconnected(id); return }
        let lifetime = self.lifetime
        let onFatal: @MainActor @Sendable () -> Void = { [weak self] in self?.closeConnections() }
        let coordinator = RequestCoordinator(configuration: configuration, channel: channel, cancellation: cancellation, held: held, writer: writer,
            permissions: permissions, connectionID: id, hub: hub, screens: screens, screen: screen,
            onClose: { [weak self] in
                channel.shutdown()
                guard let self else { lifetime.remove(id); return }
                self.disconnected(id)
            }, onFatal: { [lifetime, onFatal] _, grace in
                lifetime.abort(grace: grace)
                Task { @MainActor [onFatal] in onFatal() }
            })
        connections[id] = coordinator
        startupDeadline?.cancel()
        coordinator.start()
    }

    private func disconnected(_ id: UUID) {
        connections.removeValue(forKey: id)
        lifetime.remove(id)
        exitIfEmpty()
    }

    private func closeConnections() { for coordinator in connections.values { coordinator.close() } }

    private func exitIfEmpty() {
        guard let status = lifetime.exitStatusIfEmpty() else { return }
        listener.shutdown()
        unlink(options.socketPath)
        unlink(options.readyPath)
        // The lock descriptors stay open until process exit.
        withExtendedLifetime((versionLock, executableLock)) { exit(status) }
    }
}
