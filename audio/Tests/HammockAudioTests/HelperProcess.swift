import AudioCore
import Foundation
import Synchronization

/// 整进程测试用：起一个 hammock-audio 子进程（一律用文件设备），往标准输入写一行一行的 JSON，收标准输出的消息。
final class HelperProcess: @unchecked Sendable {
    struct Received: @unchecked Sendable {
        let at: Double
        let json: [String: Any]
        var type: String { json["type"] as? String ?? "" }
    }

    let process = Process()
    private let stdin = Pipe()
    private let stdout = Pipe()
    private let stderr = Pipe()
    private final class Inbox: @unchecked Sendable {
        let state = Mutex<(messages: [Received], buffer: Data, errors: String)>(([], Data(), ""))
    }
    private let inbox = Inbox()
    let started = Date()

    init(arguments: [String], environment: [String: String] = [:]) throws {
        process.executableURL = try TestBinary.url()
        process.arguments = arguments
        var env = ProcessInfo.processInfo.environment
        for (k, v) in environment { env[k] = v }
        process.environment = env
        process.standardInput = stdin
        process.standardOutput = stdout
        process.standardError = stderr
        let begin = started
        let inbox = self.inbox
        // 管道的写端关掉之后 Foundation 会不停地用空数据调用处理函数：读到空就把自己摘掉，免得空转。
        stdout.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            guard !chunk.isEmpty else { handle.readabilityHandler = nil; return }
            inbox.state.withLock { s in
                s.buffer.append(chunk)
                while let nl = s.buffer.firstIndex(of: 0x0A) {
                    let line = s.buffer.subdata(in: s.buffer.startIndex..<nl)
                    s.buffer.removeSubrange(s.buffer.startIndex...nl)
                    if let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any] {
                        s.messages.append(Received(at: Date().timeIntervalSince(begin), json: obj))
                    } else {
                        s.messages.append(Received(at: Date().timeIntervalSince(begin), json: ["type": "__unparsable__", "line": String(decoding: line, as: UTF8.self)]))
                    }
                }
            }
        }
        stderr.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            guard !chunk.isEmpty else { handle.readabilityHandler = nil; return }
            inbox.state.withLock { $0.errors += String(decoding: chunk, as: UTF8.self) }
        }
        try process.run()
    }

    var elapsed: Double { Date().timeIntervalSince(started) }

    func send(_ json: String) {
        stdin.fileHandleForWriting.write(Data((json + "\n").utf8))
    }

    func send(_ object: [String: Any]) {
        let data = try! JSONSerialization.data(withJSONObject: object)
        stdin.fileHandleForWriting.write(data + Data([0x0A]))
    }

    /// output 为 false：只收不放；speaking：听写顺便报开口和停顿。
    func start(inputRate: Int = 16000, outputRate: Int = 24000, frameMs: Int = 20, ear: (locale: String, endMs: Int)? = nil, output: Bool = true, speaking: Bool = false) {
        var message: [String: Any] = ["type": "start", "inputRate": inputRate, "outputRate": outputRate, "frameMs": frameMs]
        if let ear { message["ear"] = ["locale": ear.locale, "endMs": ear.endMs].merging(speaking ? ["speaking": true] : [:]) { $1 } as [String: Any] }
        if !output { message["output"] = false }
        send(message)
    }

    func play(_ stream: String, _ samples: [Int16], chunk: Int = 480) {
        var seq = 0
        var i = 0
        while i < samples.count {
            let n = min(chunk, samples.count - i)
            send(["type": "play", "stream": stream, "seq": seq, "pcm": PCM.base64(Array(samples[i..<(i + n)]))])
            seq += 1
            i += n
        }
    }

    var messages: [Received] { inbox.state.withLock { $0.messages } }
    var errors: String { inbox.state.withLock { $0.errors } }
    func of(_ type: String) -> [Received] { messages.filter { $0.type == type } }

    /// 等到条件成立；超时返回 false。
    @discardableResult
    func wait(timeout: Double = 5, _ condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            Thread.sleep(forTimeInterval: 0.005)
        }
        return condition()
    }

    func waitFor(_ type: String, count: Int = 1, timeout: Double = 5) -> [Received] {
        wait(timeout: timeout) { of(type).count >= count }
        return of(type)
    }

    /// 失败时附在断言上：子进程的状态、收到了什么、标准错误。
    var diagnosis: String {
        let types = messages.map(\.type)
        let summary = Dictionary(grouping: types, by: { $0 }).map { "\($0.key)×\($0.value.count)" }.sorted().joined(separator: " ")
        return "running=\(process.isRunning) elapsed=\(String(format: "%.2f", elapsed))s received=[\(summary)] stderr=\(errors.suffix(800))"
    }

    /// 关标准输入（主机走了），等它退出。返回退出码。
    @discardableResult
    func finish(timeout: Double = 5) -> Int32 {
        try? stdin.fileHandleForWriting.close()
        wait(timeout: timeout) { !process.isRunning }
        if process.isRunning { process.terminate() }
        wait(timeout: 2) { !process.isRunning }
        if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        process.waitUntilExit()
        Thread.sleep(forTimeInterval: 0.05)   // 让读的那边把最后一点收完
        stdout.fileHandleForReading.readabilityHandler = nil
        stderr.fileHandleForReading.readabilityHandler = nil
        return process.terminationStatus
    }

    deinit {
        if process.isRunning { process.terminate() }
        stdout.fileHandleForReading.readabilityHandler = nil
        stderr.fileHandleForReading.readabilityHandler = nil
    }
}

/// 找要测的可执行文件：环境变量 HAMMOCK_AUDIO_TEST_BINARY；否则在一个单独的构建目录里编一份最新的（swift test 自己不编可执行文件）。
/// 构建目录放在系统的临时目录里，不放仓库里：仓库在 iCloud 同步的桌面上时，本机实测过刚编出来的可执行文件
/// 在启动时卡在 open() 里好几分钟（文件提供程序或系统的安全检查拿着文件不放）。
enum TestBinary {
    static let packageDirectory = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private static let built: Result<URL, BuildError> = {
        if let path = ProcessInfo.processInfo.environment["HAMMOCK_AUDIO_TEST_BINARY"], !path.isEmpty {
            let binary = URL(fileURLWithPath: path)
            if let problem = warmUp(binary) { return .failure(BuildError(output: problem)) }
            return .success(binary)
        }
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-audio-process-tests-build")
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        p.arguments = ["swift", "build", "--product", "hammock-audio", "--package-path", packageDirectory.path, "--scratch-path", scratch.path]
        let out = Pipe()
        p.standardOutput = out
        p.standardError = out
        do { try p.run() } catch { return .failure(BuildError(output: "\(error)")) }
        let log = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        guard p.terminationStatus == 0 else { return .failure(BuildError(output: String(decoding: log, as: UTF8.self))) }
        let binary = scratch.appendingPathComponent("debug/hammock-audio")
        if let problem = warmUp(binary) { return .failure(BuildError(output: problem)) }
        return .success(binary)
    }()

    /// 新编出来的可执行文件第一次启动时系统要先检查一遍（临时目录里本机实测约 0.6 秒，忙的时候更久），
    /// 之后再启动快得多。先空跑一次，免得第一个测试被这一下拖超时。--version 也会先重新执行自己。
    /// 卡住超过 30 秒就放弃，返回原因（测试据此直接报错，不一个一个地等超时）。
    private static func warmUp(_ binary: URL) -> String? {
        let p = Process()
        p.executableURL = binary
        p.arguments = ["--version"]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        do { try p.run() } catch { return "启动不了 \(binary.path)：\(error)" }
        let deadline = Date().addingTimeInterval(30)
        while p.isRunning && Date() < deadline { Thread.sleep(forTimeInterval: 0.02) }
        guard p.isRunning else { return nil }
        p.terminate()
        return "\(binary.path) 启动后 30 秒还没退出（--version）：系统还在检查这个新编的文件，或者文件被同步程序拿着"
    }

    struct BuildError: Error, CustomStringConvertible {
        let output: String
        var description: String { "准备不好 hammock-audio：\n\(output.suffix(2000))" }
    }

    static func url() throws -> URL { try built.get() }
}

/// 每个测试自己的临时目录。
func temporaryDirectory() throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-audio-test-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}
