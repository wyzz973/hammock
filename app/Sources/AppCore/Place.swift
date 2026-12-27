import DiskArbitration
import Foundation

/// 应用现在放在哪儿，要不要请他挪一下。
public enum Place: Equatable, Sendable {
    case fine
    /// 能用，但放在系统看着的文件夹里（桌面、文稿、下载、iCloud、外接盘），系统可能多问一次能不能读：提一句，不拦。
    case better
    /// 不挪不行：地方是临时的，权限给了也留不住。
    case mustMove(Reason)

    public enum Reason: Equatable, Sendable {
        /// 下载来的没挪过，系统把它挪到一个随机的只读位置跑。原来放在哪儿，系统不说。
        case translocated
        /// 直接在安装映像里双击的，映像一弹出就没了。
        case diskImage
    }

    public static func of(_ app: URL, home: URL, isDiskImage: (URL) -> Bool = Place.isDiskImage) -> Place {
        let path = app.standardizedFileURL.path
        // 没有正式的办法问“是不是被隔离着跑”，只能认路径。认不出来就当没有，照样能用
        if path.contains("/AppTranslocation/") { return .mustMove(.translocated) }
        if path.hasPrefix("/Volumes/") { return isDiskImage(app) ? .mustMove(.diskImage) : .better }
        let watched = ["Desktop", "Documents", "Downloads", "Library/Mobile Documents", "Library/CloudStorage"]
        return watched.contains { path.hasPrefix(home.appendingPathComponent($0).path + "/") } ? .better : .fine
    }

    /// 菜单里请用户挪它的那一项。
    public static let move = "移到“应用程序”…"

    /// 这个位置所在的卷是不是一个打开的映像（和插着的移动硬盘分开）。
    public static func isDiskImage(_ url: URL) -> Bool {
        guard let volume = try? url.resourceValues(forKeys: [.volumeURLKey]).volume,
              let session = DASessionCreate(nil), let disk = DADiskCreateFromVolumePath(nil, session, volume as CFURL),
              let about = DADiskCopyDescription(disk) as? [CFString: Any] else { return false }
        return about[kDADiskDescriptionDeviceModelKey] as? String == "Disk Image"
    }
}
