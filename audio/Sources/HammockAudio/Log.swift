import Foundation
import Synchronization

/// 标准错误：给人看的日志，一行一条。不写声音内容。
enum Log {
    private static let lock = Mutex(())
    nonisolated(unsafe) static var verbose = false

    static func write(_ line: String) {
        lock.withLock { _ in
            let text = "[hammock-audio] " + line.replacingOccurrences(of: "\n", with: " ") + "\n"
            FileHandle.standardError.write(Data(text.utf8))
        }
    }

    static func debug(_ line: @autoclosure () -> String) {
        if verbose { write(line()) }
    }
}
