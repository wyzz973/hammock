// Bounded line I/O and cooperative termination.
import Foundation
import Dispatch
import Darwin

final class CancellationLatch: @unchecked Sendable {
    private let lock = NSLock()
    private var cancelled = false
    // 带外停止的栅栏：连接上每一帧都有递增的序号。序号小于最近一次停止帧的请求一律作废，之后到达的请求不受影响。
    private var executing: UInt64 = 0
    private var stoppedThrough: UInt64 = 0
    func cancel() { lock.withLock { cancelled = true } }
    func check() throws {
        let (cancelled, stopped) = lock.withLock { (self.cancelled, stoppedThrough > executing) }
        if stopped { throw Self.stopped }
        if Task.isCancelled || cancelled { throw NativeFailure(code: "NATIVE_CANCELLED", message: "Helper operation cancelled") }
    }
    var isCancelled: Bool { lock.withLock { cancelled } }

    static var stopped: NativeFailure {
        NativeFailure(code: "NATIVE_STOPPED", message: "Stopped out of band; held inputs were released. Observe fresh state before acting again")
    }

    /// 主线程在接纳一个请求时登记它所在帧的序号。
    func beginRequest(sequence: UInt64) { lock.withLock { executing = sequence } }

    /// 作废序号小于 `sequence` 的所有请求。可以在任何线程调用，立即生效。
    func stop(through sequence: UInt64) { lock.withLock { stoppedThrough = max(stoppedThrough, sequence) } }

    /// 序号为 `sequence` 的帧是否在某次停止之前到达。
    func stopsRequest(sequence: UInt64) -> Bool { lock.withLock { sequence < stoppedThrough } }
}

struct HelperConfiguration: Sendable {
    var maxRequestBytes = 1024 * 1024
    var maxResponseBytes = 32 * 1024 * 1024
    var axTimeoutSeconds: Float = 30
    var shutdownGraceSeconds: Double = 3
    var timeoutSeconds: Double = 30
    /// 走标准输入输出的那条路（SharedHelperProxy）到哪儿找共用的那一个。缺省和主机认的是同一处（host/native/native-helper.mjs），两边一起改。
    /// 换了地方也一样要是自己的、别人进不去的真目录（SharedHelperOptions.prepareDirectory）。
    var runtimeDirectory = "/tmp/hammock-driver-\(getuid())"

    init(arguments: [String]) throws {
        var index = 0
        while index < arguments.count {
            guard index + 1 < arguments.count else { throw RequestParameters.invalid("Missing value for \(arguments[index])") }
            let key = arguments[index]
            let text = arguments[index + 1]
            switch key {
            case "--max-request-bytes", "--max-response-bytes":
                guard let value = Int(text), value >= 1024, value < Int.max else { throw RequestParameters.invalid("\(key) must be a positive byte limit") }
                if key == "--max-request-bytes" { maxRequestBytes = value } else { maxResponseBytes = value }
            case "--ax-timeout-ms":
                guard let value = Float(text), value.isFinite, value > 0 else { throw RequestParameters.invalid("AX timeout must be positive") }
                axTimeoutSeconds = value / 1000
            case "--shutdown-grace-ms":
                guard let value = Double(text), value.isFinite, value > 0 else { throw RequestParameters.invalid("Shutdown grace must be positive") }
                shutdownGraceSeconds = value / 1000
            case "--timeout-ms":
                guard let value = Double(text), value.isFinite, value > 0 else { throw RequestParameters.invalid("Operation timeout must be positive") }
                timeoutSeconds = value / 1000
            case "--runtime-directory": runtimeDirectory = text
            default: throw RequestParameters.invalid("Unknown helper option \(key)")
            }
            index += 2
        }
    }

    /// `token`：带着口令起的驱动，握手里也要有同一个口令；没有就照旧。
    init(hello: Data, runtimeKey: String, token: String? = nil) throws {
        let decoded = try JSONDecoder().decode(JSONValue.self, from: hello)
        if let token {
            guard case .string(let given)? = decoded.object?["token"], given.utf8.count == token.utf8.count,
                  zip(given.utf8, token.utf8).reduce(0, { $0 | ($1.0 ^ $1.1) }) == 0 else {
                throw NativeFailure(code: "NATIVE_TOKEN", message: "This helper only serves the application that started it")
            }
        }
        guard let fields = decoded.object, Set(fields.keys) == Set(["type", "protocol", "runtimeKey", "config"] + (token == nil ? [] : ["token"])),
              fields["type"] == .string("hello"), fields["protocol"] == .number(1),
              fields["runtimeKey"] == .string(runtimeKey), let config = fields["config"]?.object,
              Set(config.keys) == ["maxRequestBytes", "maxResponseBytes", "axTimeoutMs", "timeoutMs", "graceMs"] else {
            throw NativeFailure(code: "NATIVE_PROTOCOL", message: "Expected shared helper protocol 1 hello for this runtime")
        }
        func number(_ name: String) throws -> String {
            guard let number = config[name]?.number, number.isFinite else { throw RequestParameters.invalid("\(name) must be finite") }
            if ["maxRequestBytes", "maxResponseBytes"].contains(name) {
                guard let integer = Int(exactly: number) else { throw RequestParameters.invalid("\(name) must be an integer") }
                return String(integer)
            }
            return String(number)
        }
        try self.init(arguments: [
            "--max-request-bytes", number("maxRequestBytes"), "--max-response-bytes", number("maxResponseBytes"),
            "--ax-timeout-ms", number("axTimeoutMs"), "--timeout-ms", number("timeoutMs"), "--shutdown-grace-ms", number("graceMs"),
        ])
    }
}

final class JSONLInput: Sendable {
    // Buffer and reads belong exclusively to queue; stop state uses the shared latch.
    private let queue = DispatchQueue(label: "hammock.driver.socket-input")
    private let cancellation: CancellationLatch
    private let limit: Int
    private let channel: SharedSocket
    init(limit: Int, cancellation: CancellationLatch, channel: SharedSocket) {
        self.limit = limit; self.cancellation = cancellation; self.channel = channel
    }
    func start(onFrame: @escaping @Sendable (Data) -> Void, onEOF: @escaping @Sendable () -> Void,
               onFailure: @escaping @Sendable (NativeFailure) -> Void) {
        queue.async {
            var buffer = Data()
            do {
                while !self.cancellation.isCancelled {
                    if let newline = buffer.firstIndex(of: 10) {
                        let frame = Data(buffer[..<newline])
                        buffer.removeSubrange(...newline)
                        guard frame.count + 1 <= self.limit else { throw NativeFailure(code: "NATIVE_REQUEST_LIMIT", message: "Request exceeded helper byte limit") }
                        onFrame(frame)
                        continue
                    }
                    guard buffer.count <= self.limit else { throw NativeFailure(code: "NATIVE_REQUEST_LIMIT", message: "Request exceeded helper byte limit") }
                    // POSIX read returns available socket bytes without waiting for full capacity.
                    var chunk = [UInt8](repeating: 0, count: min(65536, self.limit + 1 - buffer.count))
                    let count = try chunk.withUnsafeMutableBytes { try self.channel.read(into: $0) }
                    if count == 0 {
                        if !buffer.isEmpty { onFrame(buffer) }
                        onEOF()
                        return
                    }
                    buffer.append(contentsOf: chunk.prefix(count))
                }
            } catch let error as NativeFailure { onFailure(error) }
            catch { onFailure(NativeFailure(code: "NATIVE_IO", message: "Reading helper socket failed: \(error.localizedDescription)")) }
        }
    }
    func stop() { channel.stopReading() }
}

final class JSONLWriter: Sendable {
    private let queue = DispatchQueue(label: "hammock.driver.socket-output")
    let limit: Int
    private let channel: SharedSocket
    private let writeTimeout: Double
    init(limit: Int, channel: SharedSocket, writeTimeout: Double) {
        self.limit = limit; self.channel = channel; self.writeTimeout = writeTimeout
    }

    /// Writes a frame that is not the reply of the request in progress: a pushed event or a stop acknowledgement.
    func interim(_ value: JSONValue) {
        queue.async { [self] in
            // The operation reply owns transport failures; interim frames remain best effort.
            try? send(value)
        }
    }

    /// 写一个推送帧，写完或者写失败之后在写队列上调用 completion（参数是是否写成功）。屏幕流据此控制在途帧数，不让帧在队列里堆积。
    func interim(_ value: JSONValue, completion: @escaping @Sendable (Bool) -> Void) {
        queue.async { [self] in
            let written = (try? send(value)) != nil
            completion(written)
        }
    }

    private func send(_ value: JSONValue) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        var frame = try encoder.encode(value)
        frame.append(10)
        guard frame.count <= limit else { throw NativeFailure(code: "NATIVE_RESPONSE_LIMIT", message: "Reply exceeded helper byte limit") }
        try channel.write(frame, timeout: writeTimeout)
    }
    func write(_ response: JSONValue) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
            queue.async { [self] in
                do {
                    try send(response)
                    continuation.resume()
                } catch let error as NativeFailure { continuation.resume(throwing: error) }
                catch { continuation.resume(throwing: NativeFailure(code: "NATIVE_IO", message: "Encoding or writing helper reply failed")) }
            }
        }
    }
}

/// 推送帧的出口：生产环境是这条连接的 JSONLWriter，测试里换成收集器。写完（或失败）之后调用 done，屏幕流据此控制在途帧数。
protocol ScreenEventSink: Sendable {
    func send(_ event: JSONValue, done: @escaping @Sendable (Bool) -> Void)
}

extension JSONLWriter: ScreenEventSink {
    func send(_ event: JSONValue, done: @escaping @Sendable (Bool) -> Void) { interim(event, completion: done) }
}
