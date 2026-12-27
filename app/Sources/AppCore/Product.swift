import Foundation

/// 这个包是谁：名字、版本、标识。都从它自己的 Info.plist 来，那里面的是打包脚本照 packaging/product.json 写的。
public struct Product: Equatable, Sendable {
    public var name: String
    public var version: String
    /// 每发一版加一，有没有新版本只比它。没写或者写的不是数就是 nil。
    public var build: Int?
    public var identifier: String
    /// 驱动由主机直接从包里起（DriverInPlace）：权限都记在这个应用名下。没有的话，录屏和控制电脑记在驱动自己名下。
    public var driverInPlace: Bool

    public init(info: [String: Any]) {
        name = info["CFBundleDisplayName"] as? String ?? info["CFBundleName"] as? String ?? "Hammock"
        version = info["CFBundleShortVersionString"] as? String ?? "?"
        build = (info["CFBundleVersion"] as? String).flatMap { Int($0) }
        identifier = info["CFBundleIdentifier"] as? String ?? "io.github.wyzz973.hammock"
        driverInPlace = info["DriverInPlace"] as? Bool ?? false
    }

    /// 在哪儿发布：product.json 的 repository。空着就是没有。
    public func repository(in file: URL) -> String? {
        guard let data = try? Data(contentsOf: file), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return (json["repository"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }
}

/// 改名以前的那个应用。它有它的名字和锁，拦不住这一份，可是一起开就会一起听、一起动鼠标。
/// 名字和标识是已经装在别人电脑上的那一份的，不能跟着改。
public enum OldApp {
    public static let name = "Skydive"
    public static let identifier = "ai.skydive.app"

    /// 等那一份退出时，问话的标题、菜单上、窗口里写的都是它。
    public static let waiting = "请先退出 \(name)"

    /// 问话里标题底下的：怎么退出，是哪一份。版本、位置问得到的才写。
    public static func howToQuit(version: String?, path: String?) -> String {
        let which = [version.map { "版本 \($0)" }, path.map { "位于 \($0)" }].compactMap { $0 }.joined(separator: "，")
        return ["从菜单栏退出后将自动继续。", which].filter { !$0.isEmpty }.joined(separator: "\n")
    }
}
