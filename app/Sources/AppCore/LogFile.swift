import Darwin
import Foundation

/// 一个会自己换页的日志文件。只有自己能读（目录 0700，文件 0600）。
public final class LogFile: @unchecked Sendable {
    private let queue = DispatchQueue(label: "hammock.app.log")
    private let directory: URL
    private let name: String
    private let maxBytes: Int
    private let keep: Int
    private var fd: Int32 = -1
    private var size = 0
    private let clock: DateFormatter

    /// 最多留 keep 份旧的：host.log 满了变成 host.1.log，再满变成 host.2.log。
    public init(directory: URL, name: String, maxBytes: Int = 5 * 1024 * 1024, keep: Int = 3) throws {
        self.directory = directory
        self.name = name
        self.maxBytes = maxBytes
        self.keep = keep
        clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        open()
        guard fd >= 0 else { throw SpawnError(description: "写不了日志 \(directory.path)/\(name)：\(String(cString: strerror(errno)))") }
    }

    public func write(_ line: String) {
        let now = Date()
        queue.async { [self] in
            let bytes = Array("\(clock.string(from: now)) \(Redactor.clean(line))\n".utf8)
            if size > 0, size + bytes.count > maxBytes { rotate() }
            size += max(0, Darwin.write(fd, bytes, bytes.count))
        }
    }

    public func flush() { queue.sync {} }

    private func file(_ index: Int) -> String {
        guard index > 0 else { return directory.appendingPathComponent(name).path }
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
        return directory.appendingPathComponent("\(base).\(index).\(ext)").path
    }

    private func open() {
        fd = Darwin.open(file(0), O_CREAT | O_WRONLY | O_APPEND | O_CLOEXEC, 0o600)
        if fd >= 0 { size = Int(lseek(fd, 0, SEEK_END)) }
    }

    private func rotate() {
        close(fd)
        unlink(file(keep))
        for i in stride(from: keep - 1, through: 0, by: -1) { rename(file(i), file(i + 1)) }
        open()
    }

    deinit { if fd >= 0 { close(fd) } }
}

/// 写日志之前把像密钥的东西抹掉。主机按理不打印密钥，这是最后一道。
public enum Redactor {
    private static let rules: [(NSRegularExpression, String)] = [
        (#"\b(?:sk|pk|rk|xai|gsk|ghp|gho|github_pat|AIza|AKIA)[-_A-Za-z0-9]{16,}"#, "***"),
        (#"\bAQ\.[-_A-Za-z0-9]{16,}"#, "***"), // 谷歌新发的
        (#"(?i)\b(bearer|basic)\s+[-._~+/=A-Za-z0-9]{8,}"#, "$1 ***"),
        (#"(?i)([-_A-Za-z0-9]*(?:key|token|secret|password|passwd)[-_A-Za-z0-9]*"?\s*[=:]\s*"?)[^\s"'&,}]{8,}"#, "$1***"),
    ].map { (try! NSRegularExpression(pattern: $0.0), $0.1) }

    public static func clean(_ line: String) -> String {
        rules.reduce(line) { text, rule in
            rule.0.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: rule.1)
        }
    }
}
