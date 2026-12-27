// 真的去找应用、打开应用，给 ScreenApps.swift 用。
import AppKit
import ApplicationServices
import Foundation

/// 装了哪些应用，每个可能被叫什么。从应用包里读各种语言的名字：系统语言是英文的人也会说“备忘录”。
final class AppIndex: @unchecked Sendable {
    private let lock = NSLock()
    private var apps: [KnownApp] = []
    private var stamp: [String: Date] = [:]
    private let roots: [URL]
    private let singles: [URL]
    private let languages: [String]

    static var folders: [URL] {
        let paths = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", "/System/Cryptexes/App/System/Applications", "/System/Library/CoreServices/Applications"]
        return paths.map { URL(fileURLWithPath: $0, isDirectory: true) } + [FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications", isDirectory: true)]
    }

    init(roots: [URL] = AppIndex.folders, singles: [URL] = [URL(fileURLWithPath: "/System/Library/CoreServices/Finder.app")], languages: [String] = Locale.preferredLanguages) {
        self.roots = roots
        self.singles = singles
        self.languages = languages
    }

    /// 文件夹没动过就用上次看的。装了、删了应用，文件夹的修改时间会变。
    func all() -> [KnownApp] {
        lock.withLock {
            let now = Dictionary(uniqueKeysWithValues: roots.map { ($0.path, (try? FileManager.default.attributesOfItem(atPath: $0.path)[.modificationDate] as? Date) ?? .distantPast) })
            if !apps.isEmpty, now == stamp { return apps }
            stamp = now
            apps = scan()
            return apps
        }
    }

    private func scan() -> [KnownApp] {
        let manager = FileManager.default
        var found: [URL] = singles, seen: Set<String> = []
        func list(_ folder: URL, depth: Int) {
            for url in (try? manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])) ?? [] {
                if url.pathExtension.lowercased() == "app" { found.append(url) }
                // 有的装在自己的文件夹里，再往里看一层。
                else if depth > 0, (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true { list(url, depth: depth - 1) }
            }
        }
        for root in roots { list(root, depth: 1) }
        return found.map { $0.resolvingSymlinksInPath() }.filter { seen.insert($0.path).inserted }.compactMap { Self.read($0, languages: languages) }
    }

    static func read(_ url: URL, languages: [String]) -> KnownApp? {
        guard let info = CFBundleCopyInfoDictionaryInDirectory(url as CFURL) as? [String: Any], info["CFBundleExecutable"] != nil else { return nil }
        let file = url.deletingPathExtension().lastPathComponent
        var names: [String] = []
        func add(_ name: Any?) {
            guard let name = (name as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty, !names.contains(name) else { return }
            names.append(name)
        }
        let table = localized(url)
        // 给人看的名字：访达里显示的那个。
        let shown = FileManager.default.displayName(atPath: url.path)
        add(shown.hasSuffix(".app") ? String(shown.dropLast(4)) : shown)
        for language in wanted(languages) {
            let strings = table[language]
            add(strings?["CFBundleDisplayName"])
            add(strings?["CFBundleName"])
        }
        add(info["CFBundleDisplayName"])
        add(info["CFBundleName"])
        add(file)
        return names.isEmpty ? nil : KnownApp(path: url.path, bundleID: info["CFBundleIdentifier"] as? String, names: names)
    }

    /// 用户用的语言，加上中文和英文。各家写法不一样，都试。
    private static func wanted(_ languages: [String]) -> [String] {
        languages.prefix(3).flatMap { [$0, $0.replacingOccurrences(of: "-", with: "_"), String($0.prefix { $0 != "-" && $0 != "_" })] }
            + ["zh-Hans", "zh_CN", "zh", "Chinese", "zh-Hant", "zh_TW", "zh_HK", "en", "English", "Base"]
    }

    /// 应用包里各种语言的名字。系统应用放在一张总表里，别家的一种语言一个文件。
    private static func localized(_ url: URL) -> [String: [String: Any]] {
        let resources = url.appendingPathComponent("Contents/Resources", isDirectory: true)
        func plist(_ file: URL) -> [String: Any]? {
            guard let data = try? Data(contentsOf: file) else { return nil }
            return (try? PropertyListSerialization.propertyList(from: data, format: nil)) as? [String: Any]
        }
        var result = (plist(resources.appendingPathComponent("InfoPlist.loctable")) ?? [:]).compactMapValues { $0 as? [String: Any] }
        for folder in (try? FileManager.default.contentsOfDirectory(atPath: resources.path)) ?? [] where folder.hasSuffix(".lproj") {
            let language = String(folder.dropLast(6))
            guard language.hasPrefix("zh") || language.hasPrefix("en") || language == "Chinese" || language == "English" || language == "Base" || Locale.preferredLanguages.contains(where: { $0.hasPrefix(language) }),
                  let strings = plist(resources.appendingPathComponent(folder).appendingPathComponent("InfoPlist.strings")) else { continue }
            result[language, default: [:]].merge(strings) { $1 }
        }
        return result
    }
}

/// 窗口在别的桌面空间里：找到它，跟过去。
enum SpaceFollow {
    /// 一个应用的窗口里，不在它那块屏现在这个空间、也没有最小化的，最前面的那个。
    static func window(of pid: Int32) -> UInt32? {
        let rows = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let ids = rows.compactMap { row -> UInt32? in
            // 有的应用每块屏顶上都留着一条看不见的窗口，太矮的不算。
            guard row[kCGWindowOwnerPID as String] as? Int32 == pid, row[kCGWindowLayer as String] as? Int == 0, (row[kCGWindowAlpha as String] as? Double ?? 1) > 0.01,
                  let bounds = row[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: bounds), frame.width >= 120, frame.height >= 80 else { return nil }
            return row[kCGWindowNumber as String] as? UInt32
        }
        guard !ids.isEmpty else { return nil }
        let spaces = WindowSpaces(), places = spaces.memberships(windowIDs: ids)
        return ids.first { places[$0]?.onCurrentSpace == false && spaces.isOrderedIn($0) != false }
    }

    static func to(_ id: UInt32, of pid: Int32) {
        try? ExactWindowFocus().focus(pid: pid, windowID: id)
        // 成了主窗口，无障碍里才看得见它；提一下，系统就切过去。
        for wait in [0, 30, 60] as [UInt32] {
            if wait > 0 { usleep(wait * 1000) }
            if ScreenAX.raise(id, of: pid) { return }
        }
    }
}

extension ScreenAppsWorld {
    static func system(index: AppIndex = AppIndex()) -> ScreenAppsWorld {
        ScreenAppsWorld(
            locked: { NativePlatform.sessionLocked() },
            installed: {
                // 从别处直接运行的（下载文件夹里、自己编的）也算。
                let known = index.all(), paths = Set(known.map(\.path))
                return known + NSWorkspace.shared.runningApplications.compactMap { app in
                    guard app.activationPolicy == .regular, let url = app.bundleURL?.resolvingSymlinksInPath(), !paths.contains(url.path) else { return nil }
                    return KnownApp(path: url.path, bundleID: app.bundleIdentifier, names: [app.localizedName, url.deletingPathExtension().lastPathComponent].compactMap { $0 })
                }
            },
            running: {
                NSWorkspace.shared.runningApplications.filter { !$0.isTerminated && $0.activationPolicy != .prohibited }.map {
                    RunningApp(pid: $0.processIdentifier, path: $0.bundleURL?.resolvingSymlinksInPath().path, bundleID: $0.bundleIdentifier, regular: $0.activationPolicy == .regular)
                }
            },
            browser: {
                guard let url = NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://example.com")!) else { return nil }
                return AppIndex.read(url.resolvingSymlinksInPath(), languages: Locale.preferredLanguages)
            },
            frontPID: { NativePlatform.frontPID() },
            windows: { ScreenDesktop.system.windows() },
            owner: { ScreenDesktop.system.owner($0) },
            open: { app, url, done in
                let configuration = NSWorkspace.OpenConfiguration()
                configuration.activates = true
                configuration.addsToRecentItems = false
                // 不许它弹“是不是要打开”之类的询问：没有人在看，会一直停在那儿。
                configuration.promptsUserIfNeeded = false
                let answer: @Sendable (NSRunningApplication?, (any Error)?) -> Void = { running, error in
                    if let running { done(.success(running.processIdentifier)) }
                    else { done(.failure(NativeFailure(code: "APP_UNAVAILABLE", message: "macOS could not open \(app.name): \(error?.localizedDescription ?? "unknown error")"))) }
                }
                let place = URL(fileURLWithPath: app.path)
                if let url { NSWorkspace.shared.open([url], withApplicationAt: place, configuration: configuration, completionHandler: answer) }
                else { NSWorkspace.shared.openApplication(at: place, configuration: configuration, completionHandler: answer) }
            },
            activate: { pid, attempt in
                guard let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated else { return }
                app.unhide()
                // 系统不一定理后台进程的请求：先按老办法要（原始值是“不管别的应用”，这个名字在新系统上标了过时），再走无障碍。
                if attempt % 2 == 0 { _ = app.activate(options: NSApplication.ActivationOptions(rawValue: 1 << 1)) }
                else { ScreenAX.bringForward(pid) }
            },
            reopen: { pid in
                if let owner = try? NativePlatform.identity(pid) { try? ApplicationReopen.send(to: owner) }
            },
            restore: { ScreenAX.restore($0) },
            raise: { ScreenAX.raise($0, of: $1) },
            elsewhere: { SpaceFollow.window(of: $0) },
            follow: { SpaceFollow.to($0, of: $1) })
    }
}
