// 磁盘上的一个应用包：标识和可执行文件从它自己的清单里读。
import Foundation

struct InstalledApplication: Sendable, Equatable {
    let executablePath: String
    let bundleID: String?

    static func read(_ url: URL) -> InstalledApplication? {
        let url = url.resolvingSymlinksInPath()
        guard url.pathExtension.lowercased() == "app",
              let info = CFBundleCopyInfoDictionaryInDirectory(url as CFURL) as? [String: Any],
              let executableName = info["CFBundleExecutable"] as? String, !executableName.isEmpty,
              let bundle = CFBundleCreate(nil, url as CFURL),
              let executable = CFBundleCopyAuxiliaryExecutableURL(bundle, executableName as CFString) else { return nil }
        return InstalledApplication(executablePath: (executable as URL).resolvingSymlinksInPath().path, bundleID: info["CFBundleIdentifier"] as? String)
    }
}
