import Darwin
import Foundation

/// 怎么起一个子进程。
public struct HostCommand: Sendable, Equatable {
    public var executable: String
    public var arguments: [String]
    public var environment: [String: String]
    public var workingDirectory: String?

    public init(executable: String, arguments: [String], environment: [String: String], workingDirectory: String?) {
        self.executable = executable
        self.arguments = arguments
        self.environment = environment
        self.workingDirectory = workingDirectory
    }
}

public enum HostStream: Sendable { case out, err }

struct SpawnError: Error, CustomStringConvertible {
    let description: String
}

/// 一个子进程，连同它后来起的整组进程。
///
/// 不用 Foundation 的 Process，是因为要三样它不给的东西：子进程自成一个进程组（好整组收掉）、
/// 除了标准输入输出以外什么文件都不漏给它（锁文件漏出去，启动器退了锁还占着）、
/// 先知道它死了、过后再收尸（收尸之前这个组号不会被别的进程用走，整组发信号才安全）。
final class ChildProcess: @unchecked Sendable {
    let pid: pid_t
    private let input: Int32
    private var inputOpen = true
    private var readers: [LineReader] = []
    private var reaped = false

    /// 起一个。onLine、onExit 都在 queue 上调用；onExit 的时候它还没被收尸，要调 reap()。
    /// maxLine 是一行最长多少字节，再长就切断。ownIdentity 见 PermissionProbe。
    static func spawn(_ command: HostCommand, ownIdentity: Bool = false, maxLine: Int = 64 * 1024, queue: DispatchQueue,
                      onLine: @escaping @Sendable (HostStream, String) -> Void,
                      onExit: @escaping @Sendable (ChildProcess) -> Void) throws -> ChildProcess {
        var fds: [Int32] = []
        func pipePair() throws -> (read: Int32, write: Int32) {
            var p: [Int32] = [-1, -1]
            guard pipe(&p) == 0 else { throw SpawnError(description: "开管道失败：\(String(cString: strerror(errno)))") }
            fds += p
            return (p[0], p[1])
        }
        do {
            let stdin = try pipePair(), stdout = try pipePair(), stderr = try pipePair()

            var actions: posix_spawn_file_actions_t?
            posix_spawn_file_actions_init(&actions)
            defer { posix_spawn_file_actions_destroy(&actions) }
            posix_spawn_file_actions_adddup2(&actions, stdin.read, 0)
            posix_spawn_file_actions_adddup2(&actions, stdout.write, 1)
            posix_spawn_file_actions_adddup2(&actions, stderr.write, 2)
            if let dir = command.workingDirectory { posix_spawn_file_actions_addchdir_np(&actions, dir) }

            var attr: posix_spawnattr_t?
            posix_spawnattr_init(&attr)
            defer { posix_spawnattr_destroy(&attr) }
            // 自成一组；没点名的文件一律不带；信号恢复成缺省（启动器自己忽略的信号不能传下去）
            posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK))
            posix_spawnattr_setpgroup(&attr, 0)
            var all = sigset_t(), none = sigset_t()
            sigfillset(&all)
            sigemptyset(&none)
            posix_spawnattr_setsigdefault(&attr, &all)
            posix_spawnattr_setsigmask(&attr, &none)
            if ownIdentity { disclaim(&attr) }

            var argv: [UnsafeMutablePointer<CChar>?] = ([command.executable] + command.arguments).map { strdup($0) } + [nil]
            var envp: [UnsafeMutablePointer<CChar>?] = command.environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
            defer { (argv + envp).forEach { free($0) } }

            var pid: pid_t = 0
            let rc = posix_spawn(&pid, command.executable, &actions, &attr, &argv, &envp)
            guard rc == 0 else { throw SpawnError(description: "起不来 \(command.executable)：\(String(cString: strerror(rc)))") }

            close(stdin.read); close(stdout.write); close(stderr.write)
            let child = ChildProcess(pid: pid, input: stdin.write)
            child.readers = [(stdout.read, HostStream.out), (stderr.read, .err)].map { fd, stream in
                LineReader(fd: fd, maxLine: maxLine, queue: queue) { onLine(stream, $0) }
            }
            // 等它死的线程。WNOWAIT：只看，不收尸。
            Thread.detachNewThread { [id = id_t(pid)] in
                var info = siginfo_t()
                while waitid(P_PID, id, &info, WEXITED | WNOWAIT) == -1 && errno == EINTR {}
                queue.async { onExit(child) }
            }
            return child
        } catch {
            fds.forEach { close($0) }
            throw error
        }
    }

    private init(pid: pid_t, input: Int32) {
        self.pid = pid
        self.input = input
        _ = fcntl(input, F_SETNOSIGPIPE, 1)
        _ = fcntl(input, F_SETFL, fcntl(input, F_GETFL) | O_NONBLOCK)
    }

    /// 让子进程自己负责，不算在启动它的这个进程头上（系统记权限认的就是“谁负责”）。私有函数，找不到就照常起。
    private static func disclaim(_ attr: inout posix_spawnattr_t?) {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") else { return } // RTLD_DEFAULT
        typealias SetDisclaim = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
        _ = unsafeBitCast(symbol, to: SetDisclaim.self)(&attr, 1)
    }

    /// 往它的标准输入写一行。
    func send(_ line: String) -> Bool {
        guard inputOpen else { return false }
        let bytes = Array((line + "\n").utf8)
        return write(input, bytes, bytes.count) == bytes.count
    }

    /// 只给主机自己发信号（它会按顺序收自己的孩子）。
    func signal(_ sig: Int32) { kill(pid, sig) }

    /// 给整组发信号；组里已经没有活着的进程时返回 false。收了尸以后这个组号可能已经是别人的，不再发。
    @discardableResult
    func signalGroup(_ sig: Int32) -> Bool { !reaped && kill(-pid, sig) == 0 }

    /// 挂断：关掉它的标准输入。
    func hangUp() {
        guard inputOpen else { return }
        inputOpen = false
        close(input)
    }

    /// 收尸，并关掉管道。只在 onExit 之后调用一次。
    func reap() {
        // 先把管道里剩下的读完：“它死了”的消息可能跑在它最后几句话前面，而崩溃的原因就在那几句里
        readers.forEach { $0.finish() }
        var status: Int32 = 0
        while waitpid(pid, &status, 0) == -1 && errno == EINTR {}
        reaped = true
        hangUp()
    }
}

/// 从一根管道里一行一行地读。太长的行切断，坏字节换成替代字符。
private final class LineReader: @unchecked Sendable {
    private let fd: Int32
    private let maxLine: Int
    private let source: DispatchSourceRead
    private let emit: (String) -> Void
    private var line: [UInt8] = []
    private var chunk = [UInt8](repeating: 0, count: 65536)

    init(fd: Int32, maxLine: Int, queue: DispatchQueue, emit: @escaping (String) -> Void) {
        self.fd = fd
        self.maxLine = maxLine
        self.emit = emit
        _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
        source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        source.setEventHandler { [weak self] in if self?.readSome() == .ended { self?.finish() } }
        source.setCancelHandler { close(fd) }
        source.resume()
    }

    /// 读完剩下的，连没有换行的最后一行也交出去，然后关掉。
    func finish() {
        guard !source.isCancelled else { return }
        while readSome() == .got {}
        if !line.isEmpty { take() }
        source.cancel()
    }

    private enum Outcome { case got, nothingYet, ended }

    private func readSome() -> Outcome {
        let n = read(fd, &chunk, chunk.count)
        guard n > 0 else { return n < 0 && (errno == EAGAIN || errno == EINTR) ? .nothingYet : .ended }
        for byte in chunk[0..<n] {
            if byte == 10 { take(); continue }
            line.append(byte)
            if line.count >= maxLine { take() }
        }
        return .got
    }

    private func take() {
        emit(String(decoding: line, as: UTF8.self))
        line.removeAll(keepingCapacity: true)
    }
}
