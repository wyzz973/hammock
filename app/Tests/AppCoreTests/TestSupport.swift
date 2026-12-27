import Darwin
import Foundation
@testable import AppCore

let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
/// PATH 里的 node；没有的话，要用它的测试跳过。
let node: String? = {
    let env = ProcessInfo.processInfo.environment
    return ([env["HAMMOCK_NODE"] ?? ""] + (env["PATH"] ?? "").split(separator: ":").map { "\($0)/node" })
        .first { !$0.isEmpty && FileManager.default.isExecutableFile(atPath: $0) }
}()

/// 每个测试自己的临时目录，用完删掉。
final class TempDir {
    let url: URL
    init() {
        url = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-app-test-\(UUID().uuidString)")
        try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }
    deinit { try? FileManager.default.removeItem(at: url) }

    func file(_ name: String) -> URL { url.appendingPathComponent(name) }

    /// 写一个假的子进程（sh 脚本），返回怎么起它。
    func script(_ body: String, name: String = "child.sh") -> HostCommand {
        let path = file(name)
        try! "#!/bin/sh\n\(body)\n".write(to: path, atomically: true, encoding: .utf8)
        return HostCommand(executable: "/bin/sh", arguments: [path.path], environment: ["PATH": "/usr/bin:/bin", "DIR": url.path], workingDirectory: url.path)
    }

    func read(_ name: String) -> String { (try? String(contentsOf: file(name), encoding: .utf8)) ?? "" }
}

/// 把看护进程报出来的东西按顺序记下来，测试在这里等。
final class Recorder: @unchecked Sendable {
    private let lock = NSCondition()
    private var _statuses: [Supervisor.Status] = []
    private var _lines: [String] = []

    var statuses: [Supervisor.Status] { lock.withLock { _statuses } }
    var lines: [String] { lock.withLock { _lines } }

    func status(_ s: Supervisor.Status) { lock.lock(); _statuses.append(s); lock.broadcast(); lock.unlock() }
    func line(_ s: String) { lock.lock(); _lines.append(s); lock.broadcast(); lock.unlock() }

    /// 等到条件成立；超时返回 false。
    @discardableResult
    func wait(_ seconds: TimeInterval = 5, until ok: ([Supervisor.Status], [String]) -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        lock.lock(); defer { lock.unlock() }
        while !ok(_statuses, _lines) { if !lock.wait(until: deadline) { return ok(_statuses, _lines) } }
        return true
    }
}

func isAlive(_ pid: pid_t) -> Bool { pid > 0 && kill(pid, 0) == 0 }

/// 最多等这么久，等到条件成立。
/// 放开了锁、端口再去看，也要用它等一小会儿：别的测试正好在起子进程的话，会把我们开着的文件一起捏住一瞬间。
func eventually(_ seconds: TimeInterval = 5, _ ok: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while Date() < deadline { if ok() { return true }; usleep(20_000) }
    return ok()
}

/// 和 eventually 一样，但等的时候让开主线程：要等的事得在主线程上做时用它。
@MainActor
func soon(_ seconds: TimeInterval = 5, _ ok: () -> Bool) async throws -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while Date() < deadline { if ok() { return true }; try await Task.sleep(for: .milliseconds(20)) }
    return ok()
}

func makeSupervisor(_ recorder: Recorder, _ command: @escaping @Sendable () throws -> HostCommand, _ tweak: (inout Supervisor.Options) -> Void = { _ in }) -> Supervisor {
    var options = Supervisor.Options()
    options.backoff = Backoff(delays: [0.05, 0.1, 0.2])
    options.termGrace = 1
    options.leftoverGrace = 0.5
    tweak(&options)
    return Supervisor(options: options, makeCommand: command, isReady: { $0.hasPrefix("ready") },
                      isBusy: { ["busy": true, "idle": false][$0] },
                      onLine: { _, line in recorder.line(line) }, onStatus: { recorder.status($0) })
}

func stopAndWait(_ supervisor: Supervisor, _ seconds: TimeInterval = 8) -> Bool {
    let done = DispatchSemaphore(value: 0)
    supervisor.stop { done.signal() }
    return done.wait(timeout: .now() + seconds) == .success
}

/// 只听在这台电脑自己身上的假网站：照着路径回，记下别人要过什么。没有的一律 404。
final class FakeSite: @unchecked Sendable {
    enum Page { case text(String), moved(to: String) }
    let port: Int
    private let fd: Int32
    private let lock = NSLock()
    private var pages: [String: Page] = [:]
    private var _asked: [String] = []
    /// 依次要过的路径。
    var asked: [String] { lock.withLock { _asked } }

    init() {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = INADDR_LOOPBACK.bigEndian
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafeMutablePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, size) == 0 && getsockname(fd, $0, &size) == 0 } }
        precondition(bound && listen(fd, 8) == 0)
        (self.fd, port) = (fd, Int(in_port_t(bigEndian: address.sin_port)))
        Thread.detachNewThread { [weak self] in
            while case let client = accept(fd, nil, nil), client >= 0 { self?.answer(client); close(client) }
        }
    }
    deinit { shutdown(fd, SHUT_RDWR); close(fd) }

    func put(_ page: Page, at path: String) { lock.withLock { pages[path] = page } }

    private func answer(_ client: Int32) {
        var on: Int32 = 1
        setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, 4)
        var said = [UInt8](repeating: 0, count: 8192)
        let count = read(client, &said, said.count)
        guard count > 0, let path = String(decoding: said[..<count], as: UTF8.self).split(separator: " ").dropFirst().first.map(String.init) else { return }
        let page = lock.withLock { _asked.append(path); return pages[path] }
        let reply = switch page {
        case .text(let text): "HTTP/1.1 200 OK\r\nContent-Length: \(text.utf8.count)\r\nConnection: close\r\n\r\n\(text)"
        case .moved(let to): "HTTP/1.1 302 Found\r\nLocation: \(to)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        case nil: "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        }
        var rest = Array(reply.utf8)[...]
        while !rest.isEmpty, case let sent = rest.withUnsafeBytes({ write(client, $0.baseAddress, $0.count) }), sent > 0 { rest = rest.dropFirst(sent) }
    }
}
