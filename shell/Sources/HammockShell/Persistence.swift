import Foundation
import ShellCore

/// 外壳自己的少量设置：胶囊吸附的位置、召唤键、要不要少一点动画。
/// 存在 $HAMMOCK_CONFIG_DIR/shell.json，没设就是 ~/.config/hammock/shell.json。
/// 不碰用户的 config.json。演示、回放、快照模式下不写盘。
struct ShellSettings: Codable, Equatable {
    var anchor: BarAnchor = .top
    var hotkey: String = Shortcut.summonDefault.configString
    /// nil 是跟着系统的“减少动态效果”走，这时文件里没有这个键。
    var reduceMotion: Bool?

    private enum CodingKeys: String, CodingKey, CaseIterable { case anchor, hotkey, reduceMotion }

    static func directory(environment: [String: String] = ProcessInfo.processInfo.environment) -> URL {
        if let dir = environment["HAMMOCK_CONFIG_DIR"], !dir.isEmpty {
            return URL(fileURLWithPath: (dir as NSString).expandingTildeInPath, isDirectory: true)
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/hammock", isDirectory: true)
    }

    static var fileURL: URL { directory().appendingPathComponent("shell.json") }

    static func load(from url: URL) -> ShellSettings {
        guard let data = try? Data(contentsOf: url) else { return ShellSettings() }
        do {
            return try JSONDecoder().decode(ShellSettings.self, from: data)
        } catch {
            Log.warn("读不懂 \(url.path)，用默认设置：\(error)")
            return ShellSettings()
        }
    }

    /// 只换自己的几个键；文件里别的键不认识，也给用户留着。设置目录里的东西只有他自己读得到，写松了的顺手收紧。
    func save(to url: URL) {
        do {
            let directory = url.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            chmod(directory.path, 0o700)
            func object(_ data: Data) -> [String: Any]? { (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] }
            var fields = (try? Data(contentsOf: url)).flatMap(object) ?? [:]
            for key in CodingKeys.allCases { fields[key.stringValue] = nil }
            fields.merge(object(try JSONEncoder().encode(self)) ?? [:]) { _, new in new }
            try Self.replace(url, with: JSONSerialization.data(withJSONObject: fields, options: [.prettyPrinted, .sortedKeys]))
        } catch {
            Log.warn("保存设置失败：\(error)")
        }
    }

    /// 整个换掉一份：旁边先写好、真的落到盘上，再改名。中途断电、磁盘满，原来那份都还在。是个链接的，换它指到的那份。
    /// 和 host/settings/store.mjs 写另外几份是同一个办法。
    /// - Parameter flush: 让写的真的落到盘上，回成没成。测试用。
    static func replace(_ url: URL, with data: Data, flush: (Int32) -> Bool = { fcntl($0, F_FULLFSYNC) == 0 || fsync($0) == 0 }) throws {
        let target = realpath(url.path, nil).map { path in defer { free(path) }; return String(cString: path) } ?? url.path
        let draft = "\(target).\(UUID().uuidString.prefix(8).lowercased()).tmp"
        func failed() -> POSIXError { POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        let file = open(draft, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard file >= 0 else { throw failed() }
        do {
            defer { close(file) }
            try FileHandle(fileDescriptor: file).write(contentsOf: data)
            guard flush(file) else { throw failed() }
            guard rename(draft, target) == 0 else { throw failed() }
        } catch {
            unlink(draft)
            throw error
        }
    }

    var shortcut: Shortcut { Shortcut(parsing: hotkey) ?? .summonDefault }

    /// 设置窗口改的（prefs）。没提到的不动；看不懂的召唤键不换。
    mutating func take(_ prefs: PrefsMessage) {
        switch prefs.hotkey {
        case nil: break
        case .some(nil): hotkey = Shortcut.summonDefault.configString
        case .some(let text?):
            if let shortcut = Shortcut(parsing: text) { hotkey = shortcut.configString } else { Log.warn("看不懂这个召唤键，不换：\(text)") }
        }
        if let reduce = prefs.reduceMotion { reduceMotion = reduce }
    }
}

extension ShellSettings {
    /// 少一个键、某个键写错了，只丢那一个。
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        func read<Value: Decodable>(_ key: CodingKeys) -> Value? {
            do {
                return try fields.decodeIfPresent(Value.self, forKey: key)
            } catch {
                Log.warn("shell.json 里的 \(key.stringValue) 写得不对，只有它用缺省的：\(error)")
                return nil
            }
        }
        self.init()
        anchor = read(.anchor) ?? anchor
        hotkey = read(.hotkey) ?? hotkey
        reduceMotion = read(.reduceMotion)
    }
}
