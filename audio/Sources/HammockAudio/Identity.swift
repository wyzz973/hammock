import AVFoundation
import AudioCore
import Darwin
import Foundation

/// 让 macOS 把麦克风的使用记在 hammock-audio 自己名下。
///
/// 系统的隐私授权（TCC）问的是“负责的进程”：从终端或别的应用里启动的子进程，默认算在那个应用头上，
/// 授权询问写的是那个应用的名字，授权也记在它名下。这里在启动时用 posix_spawn 加 POSIX_SPAWN_SETEXEC
/// 原地重新执行自己（进程号不变、标准输入输出原样保留），并通过 dlsym 找到私有函数
/// responsibility_spawnattrs_setdisclaim 声明“不继承启动者的责任”。LLDB、Chromium、Qt Creator 用的是同一个办法。
///
/// 找不到这个函数就跳过（照旧运行，身份沿用启动者）。HAMMOCK_AUDIO_INHERIT_IDENTITY=1 关掉这一步。
/// 环境变量里的记号 HAMMOCK_AUDIO_REEXECED 防止反复重新执行。
/// 可执行文件在桌面、文稿、下载、云盘、外接卷里时也跳过（见 IdentityPolicy）：那样会多出一个文件夹的授权询问。
enum Identity {
    private typealias SetDisclaim = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
    private typealias ResponsiblePid = @convention(c) (pid_t) -> pid_t

    private static var defaultHandle: UnsafeMutableRawPointer? { UnsafeMutableRawPointer(bitPattern: -2) }   // RTLD_DEFAULT

    /// 成功时不返回（进程映像已经换成新的）。返回说明没有重新执行，参数是原因。
    static func reexecIfNeeded() -> String {
        let environment = ProcessInfo.processInfo.environment
        guard let path = executablePath() else { return "取不到可执行文件的路径" }
        if case .skip(let why) = IdentityPolicy.decide(environment: environment, executablePath: path, homeDirectory: NSHomeDirectory()) {
            return why
        }
        guard let symbol = dlsym(defaultHandle, "responsibility_spawnattrs_setdisclaim") else {
            return "系统里没有 responsibility_spawnattrs_setdisclaim，跳过"
        }
        let setDisclaim = unsafeBitCast(symbol, to: SetDisclaim.self)

        var attr: posix_spawnattr_t? = nil
        guard posix_spawnattr_init(&attr) == 0 else { return "posix_spawnattr_init 失败" }
        defer { posix_spawnattr_destroy(&attr) }
        guard posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETEXEC)) == 0 else { return "posix_spawnattr_setflags 失败" }
        let rc = setDisclaim(&attr, 1)
        guard rc == 0 else { return "responsibility_spawnattrs_setdisclaim 返回 \(rc)" }

        // 环境变量原样带上，再加一个记号。
        var envStrings: [String] = []
        var cursor = environ
        while let entry = cursor.pointee {
            let s = String(cString: entry)
            if !s.hasPrefix(IdentityPolicy.markerKey + "=") { envStrings.append(s) }
            cursor += 1
        }
        envStrings.append(IdentityPolicy.markerKey + "=1")
        var envp: [UnsafeMutablePointer<CChar>?] = envStrings.map { strdup($0) }
        envp.append(nil)
        defer { for p in envp { free(p) } }

        // 不给文件操作：所有没有设 FD_CLOEXEC 的描述符（标准输入、输出、错误）原样留给新的映像。
        var pid: pid_t = 0
        let err = path.withCString { cpath in
            envp.withUnsafeMutableBufferPointer { envBuf in
                posix_spawn(&pid, cpath, nil, &attr, CommandLine.unsafeArgv, envBuf.baseAddress)
            }
        }
        return "posix_spawn 失败（\(err)：\(String(cString: strerror(err)))），沿用启动者的身份"
    }

    static func executablePath() -> String? {
        var size: UInt32 = 0
        _ = _NSGetExecutablePath(nil, &size)
        guard size > 0 else { return nil }
        var buffer = [CChar](repeating: 0, count: Int(size) + 1)
        guard _NSGetExecutablePath(&buffer, &size) == 0 else { return nil }
        let raw = buffer.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
        guard let resolved = realpath(raw, nil) else { return raw }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    /// 系统认为谁对这个进程负责（私有函数，查不到时是 nil）。
    static func responsiblePid(for pid: pid_t) -> pid_t? {
        guard let symbol = dlsym(defaultHandle, "responsibility_get_pid_responsible_for_pid") else { return nil }
        let fn = unsafeBitCast(symbol, to: ResponsiblePid.self)
        let r = fn(pid)
        return r > 0 ? r : nil
    }

    /// 只读的身份检查：不弹窗、不打开设备。用来确认重新执行是不是真的换了身份。
    static func checkReport(note: String?) -> String {
        let pid = getpid()
        let environment = ProcessInfo.processInfo.environment
        let responsible = responsiblePid(for: pid)
        let status: String
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: status = "authorized"
        case .notDetermined: status = "notDetermined"
        case .denied: status = "denied"
        case .restricted: status = "restricted"
        @unknown default: status = "unknown"
        }
        var parts = [
            "\"pid\":\(pid)",
            "\"ppid\":\(getppid())",
            "\"identity\":\"\(IdentityPolicy.identity(environment: environment))\"",
            "\"responsiblePid\":\(responsible.map(String.init) ?? "null")",
            "\"selfResponsible\":\(responsible == pid)",
            "\"micAuthorization\":\"\(status)\"",
        ]
        if let r = responsible, let name = processName(r) { parts.append("\"responsibleName\":\"\(JSONText.quote(name))\"") }
        if let path = executablePath() { parts.append("\"executable\":\"\(JSONText.quote(path))\"") }
        if let note { parts.append("\"note\":\"\(JSONText.quote(note))\"") }
        return "{" + parts.joined(separator: ",") + "}"
    }

    private static func processName(_ pid: pid_t) -> String? {
        var buffer = [CChar](repeating: 0, count: 4096)
        let n = proc_pidpath(pid, &buffer, UInt32(buffer.count))
        guard n > 0 else { return nil }
        return buffer.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
    }
}
