/// 启动时要不要重新执行自己一次，让 macOS 把麦克风的使用记在这个程序名下，而不是记在启动这一串进程的应用名下。
///
/// 重新执行用 posix_spawn 加 POSIX_SPAWN_SETEXEC（同一个进程号、同一套标准输入输出），并调用私有的
/// responsibility_spawnattrs_setdisclaim 放弃对启动者的“责任”继承。这只是让系统的授权询问写对名字；
/// 用户看到的仍然是系统标准的询问。
///
/// 例外：可执行文件放在受保护或同步的文件夹里（桌面、文稿、下载、iCloud 云盘、别的云盘、外接卷）时不重新执行。
/// 以自己的名义启动后，系统要单独检查这个程序能不能读这些文件夹里的文件（连它自己的可执行文件也算）：
/// 本机实测启动卡在 dyld 打开自己那一步，系统的隐私服务弹出询问等人回答。这种位置就沿用启动者的身份；
/// 想以自己的名义运行，把可执行文件放到这些文件夹之外（见 audio/README.md）。
public enum IdentityPolicy {
    /// 设成 1 时不重新执行，沿用启动者的身份。
    public static let inheritKey = "HAMMOCK_AUDIO_INHERIT_IDENTITY"
    /// 重新执行时加在环境变量里的记号，防止反复重新执行。
    public static let markerKey = "HAMMOCK_AUDIO_REEXECED"

    public enum Decision: Equatable, Sendable {
        case reexec
        case skip(String)
    }

    /// executablePath：解析过符号链接的可执行文件路径；homeDirectory：用户的主目录。
    public static func decide(environment: [String: String], executablePath: String? = nil, homeDirectory: String? = nil) -> Decision {
        if environment[inheritKey] == "1" { return .skip("\(inheritKey)=1，沿用启动者的身份") }
        if environment[markerKey] != nil { return .skip("已经重新执行过") }
        if let path = executablePath, let folder = protectedFolder(containing: path, home: homeDirectory) {
            return .skip("可执行文件在\(folder)里：以自己的名义启动会让系统单独询问能不能访问这个文件夹，所以沿用启动者的身份")
        }
        return .reexec
    }

    /// 路径落在哪个受保护或同步的文件夹里；不在任何一个里时是 nil。
    public static func protectedFolder(containing path: String, home: String?) -> String? {
        if path.hasPrefix("/Volumes/") { return "外接或网络卷" }
        guard let home, !home.isEmpty else { return nil }
        let base = home.hasSuffix("/") ? String(home.dropLast()) : home
        let folders: [(String, String)] = [
            ("/Desktop/", "桌面"),
            ("/Documents/", "文稿"),
            ("/Downloads/", "下载"),
            ("/Library/Mobile Documents/", "iCloud 云盘"),
            ("/Library/CloudStorage/", "云盘"),
        ]
        for (suffix, name) in folders where path.hasPrefix(base + suffix) {
            return name
        }
        return nil
    }

    /// 写进 hello 的 identity。
    public static func identity(environment: [String: String]) -> String {
        environment[markerKey] == "1" ? "own" : "inherited"
    }
}
