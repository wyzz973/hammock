// `openForward`、`raiseWindow`：照用户嘴里的名字找到应用，打开，拿到最前面。
// 这个文件是找名字和等它到前面的先后；真的去打开的在 ScreenAppWorld.swift，测试给假的，什么都不会打开。
import CoreGraphics
import Foundation

/// 装在电脑上的一个应用，和它可能被叫的名字。
struct KnownApp: Sendable, Equatable {
    var path: String
    var bundleID: String?
    /// 第一个是给人看的（跟着系统语言），后面是别的语言里的名字和文件名。
    var names: [String]
    var name: String { names.first ?? bundleID ?? path }
}

struct RunningApp: Sendable, Equatable {
    var pid: Int32
    var path: String?
    var bundleID: String?
    /// 有程序坞图标的普通应用。
    var regular = true

    func isSame(as app: KnownApp) -> Bool { path == app.path || (bundleID != nil && bundleID == app.bundleID) }
}

// ───── 认名字 ─────

enum AppNames {
    enum Match: Equatable {
        case found(KnownApp)
        /// 没找到，附上几个最像的。
        case none(like: [KnownApp])
    }

    /// 应用自己的名字里没有的叫法。只收大家真的这么叫的。
    static let aliases: [String: [String]] = [
        "谷歌浏览器": ["com.google.Chrome"], "谷歌": ["com.google.Chrome"], "chrome浏览器": ["com.google.Chrome"], "edge浏览器": ["com.microsoft.edgemac"],
        "微软浏览器": ["com.microsoft.edgemac"], "火狐": ["org.mozilla.firefox"], "firefox浏览器": ["org.mozilla.firefox"], "arc浏览器": ["company.thebrowser.Browser"], "vscode": ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders"], "ppt": ["com.microsoft.Powerpoint", "com.apple.iWork.Keynote"],
        "设置": ["com.apple.systempreferences"], "系统偏好设置": ["com.apple.systempreferences"], "偏好设置": ["com.apple.systempreferences"], "systempreferences": ["com.apple.systempreferences"],
        "settings": ["com.apple.systempreferences"], "文件管理器": ["com.apple.finder"], "记事本": ["com.apple.TextEdit"], "命令行": ["com.apple.Terminal"], "短信": ["com.apple.MobileSMS"],
        "imessage": ["com.apple.MobileSMS"], "日程": ["com.apple.iCal"], "任务管理器": ["com.apple.ActivityMonitor"], "截图": ["com.apple.screenshot.launcher"], "邮箱": ["com.apple.mail"],
        "wechat": ["com.tencent.xinWeChat"], "微信": ["com.tencent.xinWeChat"], "钉钉": ["com.alibaba.DingTalkMac"], "画板": ["com.apple.freeform"], "画图": ["com.apple.freeform"], "画图板": ["com.apple.freeform"], "白板": ["com.apple.freeform"], "飞书": ["com.electron.lark", "com.bytedance.macos.feishu"],
        "feishu": ["com.electron.lark", "com.bytedance.macos.feishu"], "企业微信": ["com.tencent.WeWorkMac"], "网易云": ["com.netease.163music"], "腾讯会议": ["com.tencent.meeting"],
    ]
    /// 说的是缺省浏览器。
    static let browsers: Set<String> = ["浏览器", "网页浏览器", "默认浏览器", "缺省浏览器", "browser", "webbrowser", "defaultbrowser"]
    /// 说名字时顺口带上的。“浏览器”不在里面：没装 QQ 浏览器的，不能给他打开 QQ。
    private static let endings = ["应用程序", "应用", "软件", "程序", "客户端", "电脑版", "桌面版", "mac版", "application", "app"]

    /// 比名字用的样子：全半角当一样，不分大小写，去掉空白和标点。
    static func key(_ text: String) -> String {
        let folded = text.precomposedStringWithCompatibilityMapping.lowercased()
        let kept = String(String.UnicodeScalarView(folded.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }))
        return kept.isEmpty ? folded.filter { !$0.isWhitespace } : kept
    }

    /// 拆成词：“Google Chrome” 是两个，“QQ音乐” 是 qq 和 音乐。
    static func words(_ text: String) -> [String] {
        var words: [String] = [], current = "", kind = 0
        for scalar in text.precomposedStringWithCompatibilityMapping.lowercased().unicodeScalars {
            let now = !CharacterSet.alphanumerics.contains(scalar) ? 0 : scalar.value < 0x2E80 ? 1 : 2
            if now != kind, !current.isEmpty { words.append(current); current = "" }
            if now != 0 { current.unicodeScalars.append(scalar) }
            kind = now
        }
        return current.isEmpty ? words : words + [current]
    }

    /// 在这些应用里找。`running` 说谁开着：几个都像时，多半说的是开着的那个。
    static func find(_ query: String, in apps: [KnownApp], running: (KnownApp) -> Bool = { _ in false }) -> Match {
        let raw = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if let app = pick(apps.filter { $0.bundleID?.caseInsensitiveCompare(raw) == .orderedSame || $0.path == raw }, running) { return .found(app) }
        var key = key(raw), text = raw
        for round in 0..<2 {
            if let app = pick(apps.filter { $0.names.contains { self.key($0) == key } }, running) { return .found(app) }
            for id in aliases[key] ?? [] {
                if let app = pick(apps.filter { $0.bundleID == id }, running) { return .found(app) }
            }
            if let app = byWords(text, apps, running) { return .found(app) }
            // “打开微信应用”“Obsidian 软件”：去掉顺口带上的再找一遍。
            guard round == 0, let ending = endings.first(where: { key.count > $0.count && key.hasSuffix($0) }) else { break }
            key = String(key.dropLast(ending.count))
            text = key
        }
        if let app = byPart(self.key(raw), apps, running) { return .found(app) }
        return .none(like: like(self.key(raw), apps))
    }

    private static func pick(_ apps: [KnownApp], _ running: (KnownApp) -> Bool) -> KnownApp? { apps.first(where: running) ?? apps.first }

    /// 名字里有一段正好是这几个词：“Chrome” 说的是 “Google Chrome”。几个都有的，取词最少的；一样少的，取开着的；还分不出来就不猜。
    private static func byWords(_ text: String, _ apps: [KnownApp], _ running: (KnownApp) -> Bool) -> KnownApp? {
        let wanted = words(text)
        guard !wanted.isEmpty, wanted.joined().count >= 2 else { return nil }
        var found: [(app: KnownApp, extra: Int)] = []
        for app in apps {
            let extra = app.names.compactMap { name -> Int? in
                let words = words(name)
                guard words.count >= wanted.count, (0...(words.count - wanted.count)).contains(where: { Array(words[$0..<($0 + wanted.count)]) == wanted }) else { return nil }
                return words.count - wanted.count
            }.min()
            if let extra { found.append((app, extra)) }
        }
        guard let least = found.map(\.extra).min() else { return nil }
        return only(found.filter { $0.extra == least }.map(\.app), running)
    }

    /// 只说了名字的开头：“网易云”“剪映”。要占到名字的三分之一以上。好几个都这么开头的不猜；在中间、在后面的不算：“微信”不是“企业微信”。
    private static func byPart(_ key: String, _ apps: [KnownApp], _ running: (KnownApp) -> Bool) -> KnownApp? {
        guard key.count >= (key.unicodeScalars.allSatisfy(\.isASCII) ? 3 : 2) else { return nil }
        let found = apps.filter { $0.names.contains { self.key($0).hasPrefix(key) } }
        guard let app = only(found, running), app.names.contains(where: { self.key($0).hasPrefix(key) && Double(key.count) >= 0.34 * Double(self.key($0).count) }) else { return nil }
        return app
    }

    /// 只剩一个（装了两份的算一个），或者只有一个开着。
    private static func only(_ apps: [KnownApp], _ running: (KnownApp) -> Bool) -> KnownApp? {
        if apps.count == 1 || (apps.first?.bundleID != nil && Set(apps.map(\.bundleID)).count == 1) { return pick(apps, running) }
        let open = apps.filter(running)
        return open.count == 1 ? open[0] : nil
    }

    /// 几个最像的：挨着的两个字有多少一样。
    static func like(_ key: String, _ apps: [KnownApp], limit: Int = 5) -> [KnownApp] {
        func pairs(_ text: String) -> Set<String> {
            let letters = Array(text)
            guard letters.count > 1 else { return Set(letters.map(String.init)) }
            return Set((0..<(letters.count - 1)).map { String(letters[$0...($0 + 1)]) })
        }
        let wanted = pairs(key)
        guard !wanted.isEmpty else { return [] }
        let scored = apps.map { app -> (app: KnownApp, score: Double) in
            let score = app.names.map { name -> Double in
                let name = self.key(name), other = pairs(name)
                let shared = Double(2 * wanted.intersection(other).count) / Double(wanted.count + other.count)
                return shared + (name.contains(key) || (name.count > 1 && key.contains(name)) ? 0.5 : 0)
            }.max() ?? 0
            return (app, score)
        }
        return scored.filter { $0.score >= 0.3 }.sorted { ($0.score, $1.app.name) > ($1.score, $0.app.name) }.prefix(limit).map(\.app)
    }
}

// ───── 打开，等它到前面 ─────

/// 真的动系统的那几下。
struct ScreenAppsWorld: Sendable {
    var locked: @Sendable () -> Bool?
    var installed: @Sendable () -> [KnownApp]
    var running: @Sendable () -> [RunningApp]
    var browser: @Sendable () -> KnownApp?
    var frontPID: @Sendable () -> Int32?
    /// 屏幕上的窗口，从前到后。
    var windows: @Sendable () -> [DeskWindow]
    var owner: @Sendable (UInt32) -> Int32?
    /// 交给系统打开：没在运行就启动，在运行就和点程序坞图标一样。不等，办好了（或者办不成）再说。
    var open: @Sendable (KnownApp, URL?, @escaping @Sendable (Result<Int32, any Error>) -> Void) -> Void
    /// 叫一个进程到前面来。系统有时不理后台进程的请求，一次比一次用力。
    var activate: @Sendable (Int32, Int) -> Void
    /// 像点程序坞图标那样，让没有窗口的应用开一个。
    var reopen: @Sendable (Int32) -> Void
    /// 还原一个最小化了的窗口；一个都没有是 false。
    var restore: @Sendable (Int32) -> Bool
    /// 把这个窗口提到它自己的应用最前面，最小化了的先还原。在别的桌面空间、无障碍里找不到，是 false。
    var raise: @Sendable (UInt32, Int32) -> Bool
    /// 它开在别的桌面空间里的窗口，最前面的那个；没有是 nil。
    var elsewhere: @Sendable (Int32) -> UInt32? = { _ in nil }
    /// 点名要这个窗口到前面来，系统会跟着切到它那个空间。
    var follow: @Sendable (UInt32, Int32) -> Void = { _, _ in }
    var now: @Sendable () -> UInt64 = { EventClock.uptimeNanoseconds() }
    var sleep: @Sendable (UInt64, ScreenTicket) throws -> Void = { try $1.sleep(until: $0) }
}

final class ScreenApps: @unchecked Sendable {
    static let patience: UInt64 = 2_500_000_000
    private static let poll: UInt64 = 12_000_000

    private let world: ScreenAppsWorld
    init(world: ScreenAppsWorld = .system()) { self.world = world }

    /// 先把装了哪些应用看一遍：头一回要一两百毫秒，不该等到用户说“打开”的时候。
    func prepare() { DispatchQueue.global(qos: .utility).async { [world] in _ = world.installed() } }

    // ───── openForward ─────

    func open(_ params: RequestParameters, ticket: ScreenTicket) throws -> JSONValue {
        let name = try params.optionalString("app"), link = try params.optionalString("url")
        let only = params.contains("onlyBundleIds") ? Set(try params.strings("onlyBundleIds")) : nil
        guard name != nil || link != nil else { throw RequestParameters.invalid("openForward needs app or url") }
        let url = try link.map(Self.web)
        try NativePlatform.requireUnlocked(world.locked())
        let app = try target(name)
        if let only, !(app.bundleID.map(only.contains) ?? false) {
            throw NativeFailure(code: "APP_NOT_ALLOWED", message: "\(app.name) is not in onlyBundleIds; nothing was opened", details: ["bundleId": app.bundleID.map(JSONValue.string) ?? .null])
        }
        try ticket.check()
        return try bring(app, url: url, ticket: ticket)
    }

    /// 只收网页。别的协议能让别的应用做事，不归这里管。
    static func web(_ text: String) throws -> URL {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: text, encodingInvalidCharacters: true), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https", url.host()?.isEmpty == false else {
            throw RequestParameters.invalid("url must be an http or https address")
        }
        return url
    }

    private func target(_ name: String?) throws -> KnownApp {
        guard let name, !AppNames.browsers.contains(AppNames.key(name)) else {
            guard let browser = world.browser() else { throw NativeFailure(code: "APP_NOT_FOUND", message: "No default browser is set", details: ["candidates": .array([])]) }
            return browser
        }
        let running = world.running()
        switch AppNames.find(name, in: world.installed(), running: { app in running.contains { $0.isSame(as: app) } }) {
        case .found(let app): return app
        case .none(let like):
            let candidates = like.map { app -> JSONValue in .object(["name": .string(app.name), "bundleId": app.bundleID.map(JSONValue.string) ?? .null]) }
            throw NativeFailure(code: "APP_NOT_FOUND", message: "No application is called “\(name)”", details: ["candidates": .array(candidates)])
        }
    }

    private func bring(_ app: KnownApp, url: URL?, ticket: ScreenTicket) throws -> JSONValue {
        let start = world.now()
        var deadline = start + Self.patience
        func process() -> Int32? {
            let same = world.running().filter { $0.isSame(as: app) }
            return (same.first { $0.path == app.path } ?? same.first)?.pid
        }
        var pid = process()
        let launched = pid == nil
        func reply(_ front: Bool) -> JSONValue {
            .object(["pid": pid.map { .number(Double($0)) } ?? .null, "bundleId": app.bundleID.map(JSONValue.string) ?? .null, "name": .string(app.name),
                     "launched": .bool(launched), "front": .bool(front)])
        }
        // 已经在最前面、窗口也开着：不用再点一次，点了有的应用会多开一个窗口。
        if url == nil, let pid, world.frontPID() == pid, shows(pid) { return reply(true) }

        let answer = OpenAnswer()
        world.open(app, url) { answer.give($0) }
        var arrived: UInt64?, pushes = 0, mended = false, follows = 0, sought = start
        while true {
            try ticket.check()
            let now = world.now()
            switch answer.value {
            case .success(let opened)?: pid = opened
            case .failure(let error)?:
                throw error as? NativeFailure ?? NativeFailure(code: "APP_UNAVAILABLE", message: "macOS could not open \(app.name): \(error.localizedDescription)")
            case nil: if pid == nil { pid = process() }
            }
            if let pid {
                if world.frontPID() == pid {
                    if shows(pid) { return reply(true) }
                    // 到了前面，窗口还没出来。刚启动的给它一会儿；本来就开着的，多半是都最小化了，或者窗口关了。
                    let since = arrived ?? now
                    arrived = since
                    // 窗口开在别的桌面空间里：这块屏正全屏放着别的应用时，新开的窗口就在旁边那个空间。人自己点开的，系统会跟着切过去；
                    // 程序打开的不一定（真机上的“无边记”就停在原地，最前面是它，屏幕上却什么都没有）。点名要那个窗口，切的动画要半秒多。
                    if follows < 4, now >= sought + 90_000_000 {
                        sought = now
                        if let id = world.elsewhere(pid) {
                            world.follow(id, pid)
                            follows += 1
                            sought = now + 260_000_000
                            deadline = max(deadline, now + 1_500_000_000)
                        }
                    }
                    if follows == 0, !launched, !mended, now >= since + 250_000_000 {
                        mended = true
                        if !world.restore(pid) { world.reopen(pid) }
                    }
                    // 有的应用就是没有窗口（只在菜单栏里），不必等满。
                    if follows == 0, now >= since + (launched ? 1_800_000_000 : 1_200_000_000) { return reply(true) }
                } else {
                    arrived = nil
                    // 系统已经答应打开了，过一会儿还没到前面：再叫它。
                    if answer.value != nil, pushes < 3, now >= start + UInt64(300 + 400 * pushes) * 1_000_000 {
                        world.activate(pid, pushes)
                        pushes += 1
                    }
                }
            }
            guard now < deadline else { return reply(pid != nil && world.frontPID() == pid) }
            try world.sleep(min(now + Self.poll, deadline), ticket)
        }
    }

    /// 屏幕上有没有它的窗口。
    private func shows(_ pid: Int32) -> Bool {
        world.windows().contains { $0.pid == pid && $0.alpha > 0.01 && DeskSnapshot.layers.contains($0.layer) && $0.frame.width >= 40 && $0.frame.height >= 40 }
    }

    // ───── raiseWindow ─────

    func raise(_ params: RequestParameters, ticket: ScreenTicket) throws -> JSONValue {
        let text = try params.string("windowId")
        guard let id = UInt32(text), id > 0 else { throw RequestParameters.invalid("windowId must be a window id") }
        try NativePlatform.requireUnlocked(world.locked())
        try ticket.check()
        guard let pid = world.owner(id) else { throw NativeFailure(code: "WINDOW_NOT_FOUND", message: "Window \(id) no longer exists; look again") }
        let start = world.now(), deadline = start + 1_500_000_000
        // 先提窗口再叫应用：反过来，会先闪一下它原来在前面的那个窗口。
        var raised = world.raise(id, pid), pushes = 0
        while true {
            try ticket.check()
            let isFront = world.frontPID() == pid
            let top = world.windows().first { $0.pid == pid && $0.layer == 0 && $0.alpha > 0.01 && $0.frame.width >= 40 && $0.frame.height >= 40 }
            if isFront, top?.id == id { return .object(["ok": .bool(true), "front": .bool(true)]) }
            let now = world.now()
            guard now < deadline else { return .object(["ok": .bool(raised), "front": .bool(false)]) }
            if pushes < 4, now >= start + UInt64(300 * pushes) * 1_000_000 {
                // 在别的桌面空间的，要等应用到了前面、切过去之后，才提得到它。
                if pushes > 0, !raised || isFront { raised = world.raise(id, pid) || raised }
                if !isFront { world.activate(pid, pushes) }
                pushes += 1
            }
            try world.sleep(min(now + Self.poll, deadline), ticket)
        }
    }
}

/// 系统答复打开的结果。
private final class OpenAnswer: @unchecked Sendable {
    private let lock = NSLock()
    private var result: Result<Int32, any Error>?
    var value: Result<Int32, any Error>? { lock.withLock { result } }
    func give(_ result: Result<Int32, any Error>) { lock.withLock { if self.result == nil { self.result = result } } }
}
