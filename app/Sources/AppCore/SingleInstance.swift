import Darwin
import Foundation

/// 只允许开一份：占着一把文件锁。进程没了，系统自己放开，不会留下“其实没人、却打不开”的死锁。
public final class SingleInstance {
    /// 占着锁的是哪一份。写在锁文件里，给后开的那份看：两份版本、位置不一样时，好说清楚开着的是哪个。
    public struct Holder: Codable, Equatable, Sendable {
        public var version: String
        public var path: String

        public init(version: String, path: String) {
            self.version = version
            self.path = path
        }
    }

    private let fd: Int32

    /// 已经有一份开着时返回 nil，那一份是谁用 holder 问。
    public static func acquire(lockFile: URL, as holder: Holder) throws -> SingleInstance? {
        try FileManager.default.createDirectory(at: lockFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        let fd = open(lockFile.path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw SpawnError(description: "打不开锁文件 \(lockFile.path)：\(String(cString: strerror(errno)))") }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { close(fd); return nil }
        // 写不进去也不要紧，锁照样占着
        if let data = try? JSONEncoder().encode(holder), ftruncate(fd, 0) == 0 { _ = data.withUnsafeBytes { pwrite(fd, $0.baseAddress, $0.count, 0) } }
        return SingleInstance(fd: fd)
    }

    /// 锁现在有没有人占着。只看，一刻也不占：占一下再放开的话，那一份正好这时候开，会以为已经有一份开着，自己退掉。
    public static func isHeld(_ lockFile: URL) -> Bool {
        let fd = open(lockFile.path, O_RDONLY | O_CLOEXEC)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var lock = flock()
        lock.l_type = Int16(F_WRLCK)
        lock.l_whence = Int16(SEEK_SET)
        return fcntl(fd, F_GETLK, &lock) == 0 && lock.l_type != Int16(F_UNLCK)
    }

    /// 占着锁的是哪一份。早先的版本什么也不写，那就不知道。人走了，字还留着，所以只在锁有人占着的时候问。
    public static func holder(of lockFile: URL) -> Holder? {
        (try? Data(contentsOf: lockFile)).flatMap { try? JSONDecoder().decode(Holder.self, from: $0) }
    }

    /// 等到换了一份占着锁。现在就占着的那一份不算，它退了再开的算。
    public static func newHolder(of lockFile: URL, every pause: Duration = .seconds(1)) async throws {
        var old = isHeld(lockFile) ? holder(of: lockFile) : nil
        while true {
            try await Task.sleep(for: pause)
            guard isHeld(lockFile) else { old = nil; continue }
            if holder(of: lockFile) != old { return }
        }
    }

    private init(fd: Int32) { self.fd = fd }
    deinit { close(fd) }
}
