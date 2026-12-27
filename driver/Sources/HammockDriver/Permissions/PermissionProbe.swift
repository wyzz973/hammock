// 起一个短命的自己去问权限。录屏那一项每个进程只问系统一次，之后一直是旧答案：开着的时候用户去打开了开关，这个进程自己看不见。
import ApplicationServices
import Darwin
import Foundation

/// 三样答案。都是现问系统，不弹询问。
struct PermissionAnswer: Codable, Equatable, Sendable {
    var accessibility: Bool
    var control: ControlAccess
    var screenRecording: Bool
}

enum PermissionProbe {
    /// 问哪几样，就是命令行上的参数。
    enum Question: String {
        /// 三样都问。沿用起它的那个进程的身份。
        case everything = "--permission-probe"
        /// 只问录屏。自己负责，不算在起它的那个进程头上。
        case screenRecording = "--screen-permission-probe"
    }

    /// 短命进程里跑的：打印一行就退，不出界面。
    static func answer(_ question: Question) {
        let trusted = question == .everything && AXIsProcessTrusted()
        let answer = PermissionAnswer(accessibility: trusted, control: ControlAccess(trusted: trusted, everywhere: ControlAccess.everywhere),
                                      screenRecording: CGPreflightScreenCaptureAccess())
        if let data = try? JSONEncoder().encode(answer) { try? FileHandle.standardOutput.write(contentsOf: data + Data([10])) }
    }

    /// 答不上来（起不来、超时、话不对）是 nil。
    static func fresh(timeout: Double = 2) async -> PermissionAnswer? {
        guard let executable = NativePlatform.executablePath(getpid()) else { return nil }
        async let screen = isGuarded(executable) ? nil : run(executable, .screenRecording, timeout: timeout)
        let everything = await run(executable, .everything, timeout: timeout)
        return combine(everything, screen: await screen)
    }

    /// 起两个，是因为系统认这两样的办法不一样：
    /// - 控制电脑认的是离负责的进程最近的那个应用。从别的应用包里直接起的驱动，自己负责就认成包里这一层了，所以只能沿用身份来问。
    ///   换个身份连问都不能问：光是问一句，系统就给问的那个应用记一行“没给”，用户会在设置的列表里多看到一个驱动；
    /// - 录屏认最外面的应用，自己负责也认得对。算在老进程头上的可能还拿到老进程的旧答案，所以多问一个自己负责的，有一个说有就算有。
    static func combine(_ everything: PermissionAnswer?, screen: PermissionAnswer?) -> PermissionAnswer? {
        guard var answer = everything else { return nil }
        if screen?.screenRecording == true { answer.screenRecording = true }
        return answer
    }

    /// 放在这些文件夹里时不能让它自己负责：系统要先单独问它能不能读这个文件夹，它就卡在加载自己那一步等人回答。
    static func isGuarded(_ path: String, home: String = NSHomeDirectory()) -> Bool {
        path.hasPrefix("/Volumes/") || ["Desktop", "Documents", "Downloads", "Library/Mobile Documents", "Library/CloudStorage"].contains { path.hasPrefix("\(home)/\($0)/") }
    }

    static func run(_ executable: String, _ question: Question, timeout: Double) async -> PermissionAnswer? {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                done.resume(returning: ask(executable, question, deadline: .now() + .milliseconds(Int(timeout * 1000))))
            }
        }
    }

    private static func ask(_ executable: String, _ question: Question, deadline: DispatchTime) -> PermissionAnswer? {
        let output = Pipe()
        guard let pid = spawn(executable, question, output: output.fileHandleForWriting) else { return nil }
        output.fileHandleForWriting.closeFile()
        let data = read(output.fileHandleForReading.fileDescriptor, until: deadline)
        // 答完它自己就退了；没答完的不等。
        if data == nil { kill(pid, SIGKILL) }
        var status: Int32 = 0
        while waitpid(pid, &status, 0) < 0 && errno == EINTR {}
        return data.flatMap { try? JSONDecoder().decode(PermissionAnswer.self, from: $0) }
    }

    /// 读到对方说完为止；到点了还没说完是 nil。
    private static func read(_ descriptor: Int32, until deadline: DispatchTime) -> Data? {
        var data = Data(), chunk = [UInt8](repeating: 0, count: 1024)
        while true {
            let now = DispatchTime.now()
            guard now < deadline, data.count < 4096 else { return nil }
            var item = pollfd(fd: descriptor, events: Int16(POLLIN), revents: 0)
            let ready = poll(&item, 1, Int32((deadline.uptimeNanoseconds - now.uptimeNanoseconds) / 1_000_000) + 1)
            if ready < 0 && errno == EINTR { continue }
            guard ready > 0 else { return nil }
            let count = Darwin.read(descriptor, &chunk, chunk.count)
            if count < 0 && errno == EINTR { continue }
            guard count >= 0 else { return nil }
            if count == 0 { return data }
            data.append(contentsOf: chunk[..<count])
        }
    }

    private static func spawn(_ executable: String, _ question: Question, output: FileHandle) -> pid_t? {
        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0)
        posix_spawn_file_actions_adddup2(&actions, output.fileDescriptor, STDOUT_FILENO)
        posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0)
        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        // 这个进程的锁和套接字一个都不带过去。
        posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_CLOEXEC_DEFAULT))
        // 让它自己负责。私有函数，找不到就照常起。
        if question == .screenRecording, let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") {
            typealias SetDisclaim = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
            _ = unsafeBitCast(symbol, to: SetDisclaim.self)(&attributes, 1)
        }
        let argv = [strdup(executable), strdup(question.rawValue), nil]
        defer { for pointer in argv { free(pointer) } }
        var pid: pid_t = 0
        return posix_spawn(&pid, executable, &actions, &attributes, argv, environ) == 0 ? pid : nil
    }
}
