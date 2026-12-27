import Foundation
import ShellCore

/// 标准输出：一行一个 contract 消息。可能从任何线程调用，用锁保证一行不被拆开。
final class LineWriter: @unchecked Sendable {
    private let lock = NSLock()
    private let handle: FileHandle
    /// 回放和演示时也把发出的消息打到这里，便于看。
    var echo: ((String) -> Void)?

    init(handle: FileHandle = .standardOutput) {
        self.handle = handle
    }

    func send(_ message: OutboundMessage) {
        write(message.line)
    }

    func write(_ line: String) {
        lock.lock()
        defer { lock.unlock() }
        var data = Data(line.utf8)
        data.append(0x0A)
        // 主机退出后管道会断；忽略 SIGPIPE 后这里只是写失败，不让进程崩掉。
        try? handle.write(contentsOf: data)
        echo?(line)
    }
}

/// 标准输入：后台线程逐行读，交回主线程处理。读到结尾说明主机走了。
enum LineReader {
    static func start(onLine: @escaping @MainActor (String) -> Void, onEnd: @escaping @MainActor () -> Void) {
        let thread = Thread {
            while let line = readLine(strippingNewline: true) {
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                guard !trimmed.isEmpty else { continue }
                DispatchQueue.main.async { MainActor.assumeIsolated { onLine(trimmed) } }
            }
            DispatchQueue.main.async { MainActor.assumeIsolated { onEnd() } }
        }
        thread.name = "hammock-shell.stdin"
        thread.qualityOfService = .userInteractive
        thread.start()
    }
}
