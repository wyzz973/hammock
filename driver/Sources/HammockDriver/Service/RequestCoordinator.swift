// 一条连接：整块屏那一组方法交给 ScreenLane，在读线程上就地分流；其余的（授权、屏幕流）在这里一次做一个，回复写完才接下一个。
import Foundation
import Dispatch

@MainActor final class RequestCoordinator {
    private let configuration: HelperConfiguration
    private let cancellation: CancellationLatch
    private let permissions: SystemPermissions
    private let connectionID: UUID
    private let input: JSONLInput
    private let writer: JSONLWriter
    private let channel: SharedSocket
    private let onClose: @MainActor @Sendable () -> Void
    private let onFatal: @Sendable (NativeFailure, Double) -> Void
    private var deadline: NativeDeadline?
    private var active: UUID?
    private var operation: Task<Void, Never>?
    private var stopping = false
    private var requestControl: NativeRequestControl?
    private var activeRequestID: String?
    private var replying = false
    private var nextFrame: Data?
    private var nextSequence: UInt64 = 0
    private var nextCancelled = false
    /// 谁连着、有没有操作在途；带外停止和两次 Esc 从这里落到各条连接上。
    private let hub: LiveHub
    /// 屏幕流（语音前台给语音模型看屏幕用）。流属于这条连接，连接断了就停。
    private let screens: ScreenStreamHub
    /// 整块屏那一组方法（docs/dev/screen.md）：不排队，不经过主线程。
    private let screen: ScreenServices
    private let lane: ScreenLane
    private let sequencer: FrameSequencer
    private let activeBox: ActiveRequestBox
    private let stopper: ConnectionStopper
    private var countedOperation = false

    init(configuration: HelperConfiguration, channel: SharedSocket, cancellation: CancellationLatch, held: HeldInputs, writer: JSONLWriter,
         permissions: SystemPermissions, connectionID: UUID, hub: LiveHub, screens: ScreenStreamHub, screen: ScreenServices,
         onClose: @escaping @MainActor @Sendable () -> Void,
         onFatal: @escaping @Sendable (NativeFailure, Double) -> Void) {
        let sequencer = FrameSequencer()
        let activeBox = ActiveRequestBox()
        let grace = configuration.shutdownGraceSeconds
        let axTimeout = Double(configuration.axTimeoutSeconds)
        self.hub = hub
        self.screens = screens
        self.sequencer = sequencer
        self.activeBox = activeBox
        stopper = ConnectionStopper(connectionID: connectionID, latch: cancellation, sequencer: sequencer, active: activeBox, held: held) { control, failure in
            control.cancel(failure, grace: grace, axTimeout: axTimeout, unresponsive: {
                onFatal(NativeFailure(code: "NATIVE_UNRESPONSIVE", message: "Native operation did not stop after cancellation"), grace)
            }, blockedReply: { channel.shutdown() })
        }
        self.screen = screen
        let real = screen.real
        // 真在动用户的电脑时，两次 Esc 急停要开着；合成的那一套不去听用户的键盘。
        let guarding: @Sendable (Bool) -> Void = { on in
            guard real else { return }
            if on { hub.operationStarted() } else { hub.operationFinished() }
        }
        lane = ScreenLane(connectionID: connectionID, stopper: stopper, sink: writer,
                          routes: screen.routes(connectionID: connectionID, sink: writer, hold: guarding),
                          started: { guarding(true) }, finished: { guarding(false) })
        self.configuration = configuration
        self.permissions = permissions
        self.connectionID = connectionID
        self.cancellation = cancellation
        self.channel = channel
        self.onClose = onClose
        self.onFatal = onFatal
        input = JSONLInput(limit: configuration.maxRequestBytes, cancellation: cancellation, channel: channel)
        self.writer = writer
        hub.register(LiveConnection(id: connectionID, writer: writer, stopper: stopper))
    }
    func start() {
        let latch = cancellation
        let sequencer = self.sequencer
        let stopper = self.stopper
        let hub = self.hub
        let writer = self.writer
        let connectionID = self.connectionID
        let lane = self.lane
        input.start(onFrame: { [weak self] frame in
            // 每一帧在读线程上按到达顺序编号。停止帧就地处理，不进主线程、不排队。
            let sequence = sequencer.next()
            if let stop = StopRequest(frame: frame) {
                Self.performStop(stop, sequence: sequence, stopper: stopper, hub: hub, writer: writer, connectionID: connectionID)
                return
            }
            if lane.accept(frame, sequence: sequence) { return }
            DispatchQueue.main.async { self?.receive(frame, sequence: sequence) }
        }, onEOF: { [weak self] in
            latch.cancel()
            lane.disconnect()
            DispatchQueue.main.async { self?.shutdown() }
        }, onFailure: { [weak self] failure in
            latch.cancel()
            lane.disconnect()
            DispatchQueue.main.async { self?.transportFailed(failure) }
        })
    }
    /// 停止帧在读线程上执行：先给在途和排队的请求立栅栏，再按安全顺序释放按住的输入，最后回一个 stopped 帧。
    private nonisolated static func performStop(_ stop: StopRequest, sequence: UInt64, stopper: ConnectionStopper, hub: LiveHub,
                                                writer: JSONLWriter, connectionID: UUID) {
        let start = EventClock.uptimeNanoseconds()
        let reports: [StopReport]
        switch stop.scope {
        case .connection: reports = [stopper.stop(through: sequence, start: start)]
        case .all: reports = hub.stopAll(source: "client", requester: connectionID, start: start)
        }
        writer.interim(stoppedFrame(stop, reports: reports, start: start))
    }

    nonisolated static func stoppedFrame(_ stop: StopRequest, reports: [StopReport], start: UInt64) -> JSONValue {
        let timing: [String: JSONValue] = [
            "fenceMs": .number(StopReport.round(reports.map(\.fenceMs).max() ?? 0)),
            "inputQuietMs": .number(StopReport.round(reports.map(\.quietMs).max() ?? 0)),
            "releasedMs": .number(StopReport.round(reports.map(\.releaseMs).max() ?? 0)),
            "ackMs": .number(StopReport.round(ConnectionStopper.elapsed(since: start))),
        ]
        return .object(["type": .string("stopped"), "id": stop.id.map(JSONValue.string) ?? .null, "scope": .string(stop.scope.rawValue),
                        "source": .string("client"), "connections": .number(Double(reports.count)),
                        "cancelled": .array(reports.flatMap(\.cancelled).map(JSONValue.string)),
                        "released": .array(reports.flatMap(\.released)), "failures": .array([]),
                        "inputQuiet": .bool(reports.allSatisfy(\.inputQuiet)), "timing": .object(timing),
                        "t": .number(EventClock.epochMilliseconds())])
    }

    private func receive(_ data: Data, sequence: UInt64) {
        guard !stopping else { return }
        if let control = try? JSONDecoder().decode(JSONValue.self, from: data).object,
           Set(control.keys) == ["type", "id"], control["type"] == .string("cancel"), let id = control["id"]?.string {
            if id == activeRequestID { cancelRequest(NativeFailure(code: "NATIVE_CANCELLED", message: "Native operation cancelled")) }
            if let nextFrame, (try? NativeRequest(data: nextFrame).id) == id { nextCancelled = true }
            return
        }
        if active != nil, replying, nextFrame == nil { nextFrame = data; nextSequence = sequence; return }
        guard active == nil else { transportFailed(NativeFailure(code: "NATIVE_PROTOCOL", message: "Concurrent helper request admission")); return }
        let token = UUID()
        active = token
        let parsed = try? NativeRequest(data: data)
        activeRequestID = parsed?.id
        let control = NativeRequestControl()
        requestControl = control
        // 带外停止按帧序号作废请求：登记这个请求的序号，读线程据此取消它。
        cancellation.beginRequest(sequence: sequence)
        activeBox.begin(control, sequence: sequence, id: parsed?.id)
        // 屏幕流的三个方法不碰桌面，不算在途操作，也就不为它们启用输入事件监视器。
        if !countedOperation && !ScreenStreamHub.methods.contains(parsed?.method ?? "") {
            countedOperation = true
            hub.operationStarted()
        }
        let stoppedBeforeAdmission = cancellation.stopsRequest(sequence: sequence)
        let grace = configuration.shutdownGraceSeconds
        let axTimeout = Double(configuration.axTimeoutSeconds)
        let onFatal = self.onFatal
        let channel = self.channel
        deadline = NativeDeadline(seconds: configuration.timeoutSeconds) {
            control.cancel(NativeFailure(code: "NATIVE_TIMEOUT", message: "Native operation exceeded its deadline"), grace: grace, axTimeout: axTimeout,
                unresponsive: {
                    onFatal(NativeFailure(code: "NATIVE_UNRESPONSIVE", message: "Native operation did not stop after cancellation"), grace)
                }, blockedReply: { channel.shutdown() })
        }
        operation = Task { [weak self] in
            guard let self else { return }
            defer { control.finish() }
            var requestID: JSONValue = .null
            let response: JSONValue
            do {
                let request = try NativeRequest(data: data)
                requestID = .string(request.id)
                // 在停止帧之前到达、但这时才轮到的请求不执行。
                if stoppedBeforeAdmission { throw CancellationLatch.stopped }
                let params = try RequestParameters(request)
                let result: JSONValue
                switch request.method {
                case "startScreenStream":
                    let options = try ScreenStreamOptions(params)
                    result = try await self.screens.start(connectionID: connectionID, sink: self.writer, options: options)
                    // 建立期间请求被取消或停止：回复会是错误，客户端拿不到编号，这路流不能留下。
                    if control.failure != nil, let id = result["streamId"].string {
                        _ = self.screens.stop(connectionID: connectionID, id: id)
                    }
                case "stopScreenStream":
                    result = self.screens.stop(connectionID: connectionID, id: try params.string("streamId"))
                case "requestScreenKeyframe":
                    let requested = self.screens.requestKeyframe(connectionID: connectionID, id: try params.string("streamId"))
                    result = .object(["requested": .bool(requested)])
                case "permissionStatus" where try params.optionalBoolean("fresh") == true:
                    result = await self.permissions.freshStatus()
                default:
                    try self.cancellation.check()
                    control.startOperation()
                    result = try self.perform(request.method, params)
                }
                if let failure = control.failure { throw failure }
                response = .object(["id": requestID, "result": result])
            } catch let error as NativeFailure {
                let failure = control.failure ?? error
                response = .object(["id": requestID, "error": failure.body])
            } catch {
                let failure = control.failure ?? NativeFailure(code: requestID == .null ? "INVALID_REQUEST" : "NATIVE_ERROR", message: error.localizedDescription)
                response = .object(["id": requestID, "error": .object([
                    "code": .string(failure.code), "message": .string(failure.message)])])
            }
            control.finishOperation()
            // 操作已经结束：之后的停止不再取消它的回复，它也不再算在途操作。
            self.activeBox.end(control)
            if self.countedOperation {
                self.countedOperation = false
                self.hub.operationFinished()
            }
            guard !self.stopping, self.active == token else { return }
            self.replying = true
            do { try await self.writer.write(response) }
            catch let failure as NativeFailure {
                if failure.code == "NATIVE_RESPONSE_LIMIT" {
                    // The bounded writer rejects before emitting any bytes, so one small
                    // error frame can identify the limit before this helper is invalidated.
                    try? await self.writer.write(.object(["id": requestID, "error": .object([
                        "code": .string(failure.code), "message": .string(failure.message),
                    ])]))
                }
                self.transportFailed(failure)
                return
            }
            catch { self.transportFailed(NativeFailure(code: "NATIVE_IO", message: error.localizedDescription)); return }
            guard !self.stopping, self.active == token else { return }
            self.deadline?.cancel()
            self.deadline = nil
            self.active = nil
            self.activeRequestID = nil
            self.requestControl = nil
            self.operation = nil
            self.replying = false
            if let next = self.nextFrame {
                self.nextFrame = nil
                let cancelled = self.nextCancelled
                self.nextCancelled = false
                self.receive(next, sequence: self.nextSequence)
                if cancelled { self.cancelRequest(NativeFailure(code: "NATIVE_CANCELLED", message: "Native operation cancelled")) }
            }
        }
        if let operation { control.attach(operation) }
    }

    private func cancelRequest(_ failure: NativeFailure) {
        let grace = configuration.shutdownGraceSeconds
        let onFatal = self.onFatal
        let channel = self.channel
        requestControl?.cancel(failure, grace: grace, axTimeout: Double(configuration.axTimeoutSeconds), unresponsive: {
            onFatal(NativeFailure(code: "NATIVE_UNRESPONSIVE", message: "Native operation did not stop after cancellation"), grace)
        }, blockedReply: { channel.shutdown() })
    }

    /// 授权的三个方法，都在主线程上一口气做完。
    private func perform(_ method: String, _ params: RequestParameters) throws -> JSONValue {
        switch method {
        case "permissionStatus": return permissions.status()
        case "requestPermission":
            let text = try PermissionGuideText(instruction: params.string("instruction"), backLabel: params.string("backLabel"),
                finderLabel: params.string("finderLabel"), unavailableMessage: params.string("unavailableMessage"),
                settingsMessage: params.string("settingsMessage"))
            return try permissions.request(params.string("permission"), owner: connectionID, text: text,
                interval: Double(params.integer("pollIntervalMs", in: 100...Int(Int32.max))) / 1000)
        case "openPermissionSettings":
            return try permissions.openSettings(params.string("permission"), failureMessage: params.string("settingsMessage"))
        default: throw NativeFailure(code: "UNSUPPORTED", message: "Unsupported native operation: \(method)")
        }
    }

    private func transportFailed(_ failure: NativeFailure) {
        if let bytes = "\(failure.code): \(failure.message)\n".data(using: .utf8) { try? FileHandle.standardError.write(contentsOf: bytes) }
        shutdown()
    }
    func close() { shutdown() }

    private func shutdown() {
        guard !stopping else { return }
        stopping = true
        hub.unregister(connectionID)
        screens.unregister(connectionID)
        if countedOperation {
            countedOperation = false
            hub.operationFinished()
        }
        permissions.closeGuide(owner: connectionID)
        cancellation.cancel()
        lane.disconnect()
        deadline?.cancel()
        deadline = nil
        cancelRequest(NativeFailure(code: "NATIVE_CANCELLED", message: "Native client disconnected"))
        input.stop()
        active = nil
        let pending = operation
        operation = nil
        pending?.cancel()
        Task { [self] in
            await pending?.value
            deadline?.cancel()
            deadline = nil
            await screen.forget(connectionID)
            onClose()
        }
    }
}
