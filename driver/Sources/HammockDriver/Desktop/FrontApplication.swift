// 最前面的是哪个应用。按键之前、共享屏幕的时候反复要问，不能慢，也不能问到旧的。
import AppKit
import Foundation

/// 最前面的应用的包标识：直接读窗口服务器（不等 NSWorkspace 的缓存刷新），进程号到包标识的换算缓存一份。
final class FrontApplication: @unchecked Sendable {
    private let lock = NSLock()
    private let spaces = WindowSpaces()
    private var cached: (pid: Int32, bundleID: String?)?

    func bundleIdentifier() -> String? {
        lock.withLock {
            guard let pid = spaces.frontPID() else { return nil }
            if let cached, cached.pid == pid { return cached.bundleID }
            let bundleID = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier
            cached = (pid, bundleID)
            return bundleID
        }
    }
}
