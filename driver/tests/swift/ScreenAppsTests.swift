// 认应用的名字、打开、等它到前面。全是假的应用和假的钟，什么都不会打开；只有一条去读这台电脑上真的装了什么，只读不开。
import CoreGraphics
import Foundation
import Testing
@testable import HammockDriver

private func app(_ bundleID: String, _ names: String...) -> KnownApp { KnownApp(path: "/Applications/\(names.last ?? bundleID).app", bundleID: bundleID, names: names) }

private let shelf = [
    app("com.apple.Notes", "备忘录", "Notes"), app("com.apple.calculator", "计算器", "Calculator"), app("com.apple.systempreferences", "系统设置", "System Settings"),
    app("com.apple.SystemProfiler", "系统信息", "System Information"), app("com.apple.finder", "访达", "Finder"), app("com.apple.Safari", "Safari浏览器", "Safari"),
    app("com.google.Chrome", "Google Chrome"), app("com.google.Chrome.canary", "Google Chrome Canary"), app("com.microsoft.VSCode", "Visual Studio Code"),
    app("com.microsoft.Word", "Microsoft Word"), app("com.microsoft.Excel", "Microsoft Excel"), app("com.netease.163music", "网易云音乐", "NeteaseMusic"),
    app("com.tencent.qq", "QQ"), app("com.tencent.QQMusicMac", "QQ音乐", "QQMusic"), app("com.tencent.WeWorkMac", "企业微信", "WeCom"), app("us.zoom.xos", "zoom.us"),
]

private func found(_ name: String, in apps: [KnownApp] = shelf, running: Set<String> = []) -> String? {
    guard case .found(let app) = AppNames.find(name, in: apps, running: { $0.bundleID.map(running.contains) ?? false }) else { return nil }
    return app.bundleID
}

private func like(_ name: String) -> [String] {
    guard case .none(let like) = AppNames.find(name, in: shelf) else { return ["找到了"] }
    return like.map(\.name)
}

// ───── 名字 ─────

@Test func namesInAnyLanguageAreUnderstood() {
    for name in ["备忘录", "Notes", "notes", " NOTES ", "com.apple.Notes", "COM.APPLE.NOTES", "“备忘录”", "ｎｏｔｅｓ"] { #expect(found(name) == "com.apple.Notes", "\(name)") }
    #expect(found("系统设置") == "com.apple.systempreferences")
    #expect(found("systemsettings") == "com.apple.systempreferences")
    #expect(found("设置") == "com.apple.systempreferences")
    #expect(found("Safari") == "com.apple.Safari")
}

@Test func partOfANameIsEnoughWhenOnlyOneFits() {
    #expect(found("Chrome") == "com.google.Chrome") // 不是 Canary
    #expect(found("canary") == "com.google.Chrome.canary")
    #expect(found("word") == "com.microsoft.Word")
    #expect(found("VS Code") == "com.microsoft.VSCode")
    #expect(found("网易云") == "com.netease.163music")
    #expect(found("zoom") == "us.zoom.xos")
    #expect(found("备忘录应用") == "com.apple.Notes")
    #expect(found("谷歌浏览器") == "com.google.Chrome")
    // 别的应用名字中间也有这几个字，不妨碍。
    #expect(found("剪映", in: [app("com.example.tool", "小剪映工具"), app("com.example.cut", "剪映专业版")]) == "com.example.cut")
}

/// 没有真叫“画板”的应用，说的是系统自带的那个；有就开那个。
@Test func theDrawingBoardIsTheOneThatComesWithTheSystem() {
    let board = app("com.apple.freeform", "无边记")
    for name in ["画板", "画图", "白板", "无边记"] { #expect(found(name, in: [board, app("com.apple.Notes", "备忘录")]) == "com.apple.freeform") }
    #expect(found("画板", in: [board, app("com.example.paint", "画板")]) == "com.example.paint")
}

/// 猜错了会打开别的应用，比说没有更糟。
@Test func aDifferentApplicationIsNotGuessed() {
    #expect(found("微信") == nil)
    #expect(like("微信").first == "企业微信")
    #expect(found("QQ浏览器") == nil)
    #expect(found("QQ") == "com.tencent.qq")
    #expect(found("system") == nil)
    #expect(Set(like("system")) == ["系统设置", "系统信息"])
    #expect(found("microsoft") == nil)
    #expect(found("microsoft", running: ["com.microsoft.Excel"]) == "com.microsoft.Excel")
    #expect(like("备忘本").contains("备忘录"))
    #expect(like("根本没有这个").isEmpty)
    #expect(found("") == nil && found("  ") == nil)
}

@Test func theRunningCopyWins() {
    let old = KnownApp(path: "/Applications/旧/便笺.app", bundleID: "com.example.memo", names: ["便笺"]), new = KnownApp(path: "/Applications/便笺.app", bundleID: "com.example.memo2", names: ["便笺"])
    #expect(found("便笺", in: [old, new]) == "com.example.memo")
    #expect(found("便笺", in: [old, new], running: ["com.example.memo2"]) == "com.example.memo2")
}

/// 这台电脑上真的装了什么：只读应用包里的名字，不打开。
@Test func theApplicationsOnThisMacAreNamedInChineseAndEnglish() {
    let apps = AppIndex().all()
    for (names, id) in [(["备忘录", "Notes"], "com.apple.Notes"), (["计算器", "Calculator"], "com.apple.calculator"), (["系统设置", "System Settings"], "com.apple.systempreferences"),
                        (["访达", "Finder"], "com.apple.finder"), (["文本编辑", "TextEdit"], "com.apple.TextEdit"), (["终端", "Terminal"], "com.apple.Terminal")] {
        for name in names {
            guard case .found(let app) = AppNames.find(name, in: apps) else { Issue.record("认不出 \(name)"); continue }
            #expect(app.bundleID == id, "\(name)")
        }
    }
}

@Test func theIndexFollowsTheFolder() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("hammock-apps-\(UUID().uuidString)", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    func install(_ path: String, _ id: String, chinese: String) throws {
        let contents = folder.appendingPathComponent(path).appendingPathComponent("Contents", isDirectory: true)
        let words = contents.appendingPathComponent("Resources/zh-Hans.lproj", isDirectory: true)
        try FileManager.default.createDirectory(at: words, withIntermediateDirectories: true)
        try PropertyListSerialization.data(fromPropertyList: ["CFBundleIdentifier": id, "CFBundleExecutable": "x", "CFBundleName": "Plain"], format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))
        try PropertyListSerialization.data(fromPropertyList: ["CFBundleDisplayName": chinese], format: .binary, options: 0).write(to: words.appendingPathComponent("InfoPlist.strings"))
    }
    try install("Paper.app", "com.example.paper", chinese: "稿纸")
    try install("画图套件/Brush.app", "com.example.brush", chinese: "画笔")
    let index = AppIndex(roots: [folder], singles: [], languages: ["en-US"])
    #expect(Set(index.all().compactMap(\.bundleID)) == ["com.example.paper", "com.example.brush"])
    #expect(found("稿纸", in: index.all()) == "com.example.paper")
    #expect(found("画笔", in: index.all()) == "com.example.brush")
    #expect(found("paper", in: index.all()) == "com.example.paper")
    // 装了新的，下一次就看得见。
    try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -100)], ofItemAtPath: folder.path)
    _ = index.all()
    try install("Ruler.app", "com.example.ruler", chinese: "尺子")
    #expect(found("尺子", in: index.all()) == "com.example.ruler")
}

// ───── 打开 ─────

/// 假的电脑：钟是拨着走的，到点发生什么写在 `plan` 里。
private final class ToyMac: @unchecked Sendable {
    var time: UInt64 = 1_000_000_000
    var plan: [(at: Double, what: () -> Void)] = []
    var running: [RunningApp] = []
    var windows: [DeskWindow] = []
    var front: Int32 = 1
    var browser: KnownApp? = app("com.apple.Safari", "Safari浏览器", "Safari")
    var locked = false
    var log: [String] = []
    /// 打开之后多久答复、给哪个进程号；nil 是一直不答。
    var answer: (ms: Double, result: Result<Int32, any Error>)?
    var hasMinimized = false
    var onActivate: (Int) -> Void = { _ in }
    var onRestore: () -> Void = {}
    var raisable = true
    var onRaise: () -> Void = {}
    /// 开在别的桌面空间里的窗口。
    var away: UInt32?
    var onFollow: () -> Void = {}

    var elapsed: Double { Double(time - 1_000_000_000) / 1_000_000 }
    func after(_ ms: Double, _ what: @escaping () -> Void) { plan.append((elapsed + ms, what)) }

    func window(_ id: UInt32, _ pid: Int32) -> DeskWindow { DeskWindow(id: id, pid: pid, title: "窗口", frame: CGRect(x: 0, y: 0, width: 600, height: 400)) }

    var apps: ScreenApps {
        ScreenApps(world: ScreenAppsWorld(
            locked: { [self] in locked }, installed: { shelf }, running: { [self] in running }, browser: { [self] in browser }, frontPID: { [self] in front }, windows: { [self] in windows },
            owner: { [self] id in windows.first { $0.id == id }?.pid ?? (id == 99 ? 7 : nil) },
            open: { [self] app, url, done in
                log.append("open \(app.bundleID ?? "")\(url.map { " \($0.absoluteString)" } ?? "")")
                if let answer { after(answer.ms) { done(answer.result) } }
            },
            activate: { [self] pid, attempt in log.append("activate \(pid) \(attempt)"); onActivate(attempt) },
            reopen: { [self] pid in log.append("reopen \(pid)") },
            restore: { [self] pid in
                guard hasMinimized else { return false }
                log.append("restore \(pid)")
                onRestore()
                return true
            },
            raise: { [self] id, pid in log.append("raise \(id)"); if raisable { onRaise() }; return raisable },
            elsewhere: { [self] _ in away },
            follow: { [self] id, pid in log.append("follow \(id)"); onFollow() },
            now: { [self] in time },
            sleep: { [self] until, ticket in
                time = max(time, until)
                let due = plan.filter { $0.at <= elapsed }
                plan.removeAll { $0.at <= elapsed }
                for item in due { item.what() }
                try ticket.check()
            }))
    }

    func open(_ params: [String: JSONValue], ticket: ScreenTicket = ScreenTicket()) throws -> [String: JSONValue] {
        try apps.open(request("openForward", params), ticket: ticket).object ?? [:]
    }
    func raise(_ id: String, ticket: ScreenTicket = ScreenTicket()) throws -> [String: JSONValue] {
        try apps.raise(request("raiseWindow", ["windowId": .string(id)]), ticket: ticket).object ?? [:]
    }
    private func request(_ method: String, _ params: [String: JSONValue]) throws -> RequestParameters {
        try RequestParameters(NativeRequest(data: JSONEncoder().encode(JSONValue.object(["id": .string("a"), "method": .string(method), "params": .object(params)]))))
    }
}

private func code(_ body: () throws -> Void) -> String? {
    do { try body(); return nil } catch { return (error as? NativeFailure)?.code }
}

@Test func anApplicationAlreadyInFrontIsLeftAlone() throws {
    let mac = ToyMac()
    mac.running = [RunningApp(pid: 7, bundleID: "com.apple.Notes")]
    mac.front = 7
    mac.windows = [mac.window(10, 7)]
    let reply = try mac.open(["app": .string("备忘录")])
    #expect(reply["front"] == .bool(true) && reply["launched"] == .bool(false) && reply["pid"]?.number == 7 && reply["name"]?.string == "备忘录")
    #expect(mac.log.isEmpty && mac.elapsed == 0)
}

@Test func launchingWaitsUntilTheWindowIsThere() throws {
    let mac = ToyMac()
    mac.answer = (200, .success(8))
    mac.after(400) { mac.front = 8 }
    mac.after(600) { mac.windows = [mac.window(11, 8)] }
    let reply = try mac.open(["app": .string("计算器")])
    #expect(reply["launched"] == .bool(true) && reply["front"] == .bool(true) && reply["pid"]?.number == 8 && reply["bundleId"]?.string == "com.apple.calculator")
    #expect(mac.elapsed >= 600 && mac.elapsed < 630)
    #expect(mac.log.first == "open com.apple.calculator")
}

@Test func minimisedWindowsAreBroughtBack() throws {
    let mac = ToyMac()
    mac.running = [RunningApp(pid: 7, bundleID: "com.apple.Notes")]
    mac.answer = (20, .success(7))
    mac.after(50) { mac.front = 7 }
    mac.hasMinimized = true
    mac.onRestore = { mac.after(200) { mac.windows = [mac.window(10, 7)] } }
    let reply = try mac.open(["app": .string("Notes")])
    #expect(reply["front"] == .bool(true) && reply["launched"] == .bool(false))
    #expect(mac.log == ["open com.apple.Notes", "restore 7"])
    #expect(mac.elapsed < 700)
}

/// 访达、备忘录关掉了窗口还在运行：像点程序坞图标一样，让它开一个。
@Test func anApplicationWithoutWindowsIsReopenedOnce() throws {
    let mac = ToyMac()
    mac.running = [RunningApp(pid: 7, bundleID: "com.apple.finder")]
    mac.front = 7
    mac.answer = (20, .success(7))
    let reply = try mac.open(["app": .string("访达")])
    #expect(mac.log == ["open com.apple.finder", "reopen 7"])
    // 一直没有窗口的也不用等满两秒半。
    #expect(reply["front"] == .bool(true) && mac.elapsed < 1400)
}

/// 这块屏正全屏放着别的应用：新开的窗口在旁边那个桌面空间里，最前面是它，屏幕上什么都没有。
@Test func aWindowOnAnotherSpaceIsFollowedThere() throws {
    let mac = ToyMac()
    mac.answer = (200, .success(8))
    mac.after(300) { mac.front = 8 }
    mac.after(900) { mac.away = 12 }
    // 切过去的动画要半秒多。
    mac.onFollow = { if mac.log.filter({ $0.hasPrefix("follow") }).count == 1 { mac.after(600) { mac.away = nil; mac.windows = [mac.window(12, 8)] } } }
    let reply = try mac.open(["app": .string("计算器")])
    #expect(reply["front"] == .bool(true) && reply["launched"] == .bool(true))
    #expect(mac.elapsed >= 1500 && mac.elapsed < 1750)
    #expect(Set(mac.log) == ["open com.apple.calculator", "follow 12"])
}

/// 本来就开着、窗口在别的空间里的：跟过去，不再叫它另开一个。
@Test func aRunningApplicationOnAnotherSpaceIsNotReopened() throws {
    let mac = ToyMac()
    mac.running = [RunningApp(pid: 7, bundleID: "com.apple.Notes")]
    mac.front = 7
    mac.away = 10
    mac.answer = (20, .success(7))
    mac.onFollow = { mac.after(400) { mac.away = nil; mac.windows = [mac.window(10, 7)] } }
    #expect(try mac.open(["app": .string("备忘录")])["front"] == .bool(true))
    #expect(!mac.log.contains { $0.hasPrefix("reopen") || $0.hasPrefix("restore") } && mac.log.contains("follow 10"))
    // 怎么也切不过去：试几下就算了，不会一直等。
    let stuck = ToyMac()
    stuck.running = [RunningApp(pid: 7, bundleID: "com.apple.Notes")]
    stuck.front = 7
    stuck.away = 10
    stuck.answer = (20, .success(7))
    _ = try stuck.open(["app": .string("备忘录")])
    #expect(stuck.log.filter { $0 == "follow 10" }.count == 4 && stuck.elapsed < 3000)
}

@Test func anApplicationThatStaysBehindIsPushed() throws {
    let mac = ToyMac()
    mac.running = [RunningApp(pid: 7, bundleID: "com.apple.Notes")]
    mac.windows = [mac.window(10, 7)]
    mac.answer = (20, .success(7))
    mac.onActivate = { if $0 == 1 { mac.front = 7 } }
    #expect(try mac.open(["app": .string("备忘录")])["front"] == .bool(true))
    #expect(mac.log == ["open com.apple.Notes", "activate 7 0", "activate 7 1"])
}

@Test func neverReachingTheFrontIsAdmitted() throws {
    let mac = ToyMac()
    mac.answer = (100, .success(8))
    let reply = try mac.open(["app": .string("计算器")])
    #expect(reply["front"] == .bool(false) && reply["pid"]?.number == 8)
    #expect(mac.elapsed >= 2500 && mac.elapsed < 2520)
}

@Test func whatIsNotOnTheListIsNeverOpened() throws {
    let mac = ToyMac()
    let only: JSONValue = .array([.string("com.apple.TextEdit")])
    #expect(code { _ = try mac.open(["app": .string("备忘录"), "onlyBundleIds": only]) } == "APP_NOT_ALLOWED")
    // 给网址时看的是要用的那个浏览器。
    #expect(code { _ = try mac.open(["url": .string("https://example.com"), "onlyBundleIds": only]) } == "APP_NOT_ALLOWED")
    #expect(code { _ = try mac.open(["app": .string("备忘录"), "onlyBundleIds": .array([])]) } == "APP_NOT_ALLOWED")
    #expect(mac.log.isEmpty)
    mac.answer = (10, .success(9))
    _ = try mac.open(["url": .string("https://example.com"), "onlyBundleIds": .array([.string("com.apple.Safari")])])
    #expect(mac.log.first == "open com.apple.Safari https://example.com")
}

@Test func unknownNamesComeWithCandidates() {
    let mac = ToyMac()
    do {
        _ = try mac.open(["app": .string("微信")])
        Issue.record("不该找到")
    } catch {
        let failure = error as? NativeFailure
        #expect(failure?.code == "APP_NOT_FOUND")
        guard case .array(let candidates)? = failure?.details?["candidates"] else { Issue.record("没有带像的"); return }
        #expect(candidates.first?["name"].string == "企业微信" && candidates.first?["bundleId"].string == "com.tencent.WeWorkMac")
    }
    #expect(mac.log.isEmpty)
}

@Test func onlyWebAddressesAreOpened() throws {
    let mac = ToyMac()
    for bad in ["file:///etc/passwd", "javascript:alert(1)", "example.com", "x-apple.systempreferences:", "https://", "ssh://host"] {
        #expect(code { _ = try mac.open(["url": .string(bad)]) } == "INVALID_ARGUMENT", "\(bad)")
    }
    #expect(code { _ = try mac.open([:]) } == "INVALID_ARGUMENT")
    #expect(mac.log.isEmpty)
    mac.answer = (10, .success(9))
    _ = try mac.open(["url": .string("https://example.com/搜索?q=天 气"), "app": .string("Chrome")])
    #expect(mac.log.first == "open com.google.Chrome https://example.com/%E6%90%9C%E7%B4%A2?q=%E5%A4%A9%20%E6%B0%94")
}

@Test func theDefaultBrowserHasACommonName() throws {
    let mac = ToyMac()
    mac.answer = (10, .success(9))
    #expect(try mac.open(["app": .string("浏览器")])["bundleId"]?.string == "com.apple.Safari")
    mac.browser = nil
    #expect(code { _ = try mac.open(["app": .string("浏览器")]) } == "APP_NOT_FOUND")
}

@Test func aFailureToOpenIsPassedOn() {
    let mac = ToyMac()
    mac.answer = (50, .failure(NativeFailure(code: "APP_UNAVAILABLE", message: "坏了")))
    #expect(code { _ = try mac.open(["app": .string("计算器")]) } == "APP_UNAVAILABLE")
}

@Test func openingNeedsAnUnlockedScreenAndCanBeStopped() {
    let mac = ToyMac()
    mac.locked = true
    #expect(code { _ = try mac.open(["app": .string("计算器")]) } == "SESSION_LOCKED")
    #expect(code { _ = try mac.raise("10") } == "SESSION_LOCKED")
    #expect(mac.log.isEmpty)
    mac.locked = false
    let ticket = ScreenTicket()
    mac.after(100) { ticket.cancel(CancellationLatch.stopped) }
    #expect(code { _ = try mac.open(["app": .string("计算器")], ticket: ticket) } == "NATIVE_STOPPED")
    #expect(mac.elapsed < 130)
}

// ───── 提窗口 ─────

@Test func raisingAWindowBringsItsApplicationAlong() throws {
    let mac = ToyMac()
    mac.windows = [mac.window(20, 1), mac.window(11, 7), mac.window(10, 7)]
    mac.onRaise = { mac.windows = [mac.window(20, 1), mac.window(10, 7), mac.window(11, 7)] }
    mac.onActivate = { _ in mac.after(80) { mac.front = 7; mac.windows = [mac.window(10, 7), mac.window(11, 7), mac.window(20, 1)] } }
    let reply = try mac.raise("10")
    #expect(reply["ok"] == .bool(true) && reply["front"] == .bool(true))
    #expect(mac.log == ["raise 10", "activate 7 0"])
}

/// 在别的桌面空间的窗口，要等应用到了前面才提得到。
@Test func aWindowElsewhereIsRaisedAgainOnceItsApplicationIsInFront() throws {
    let mac = ToyMac()
    mac.raisable = false
    mac.onActivate = { _ in mac.after(100) { mac.front = 7; mac.raisable = true } }
    mac.onRaise = { mac.after(50) { mac.windows = [mac.window(99, 7)] } }
    #expect(try mac.raise("99")["front"] == .bool(true))
    #expect(mac.log == ["raise 99", "activate 7 0", "raise 99"])
}

@Test func raisingSaysWhenItDidNotWork() throws {
    let mac = ToyMac()
    #expect(code { _ = try mac.raise("12345") } == "WINDOW_NOT_FOUND")
    #expect(code { _ = try mac.raise("abc") } == "INVALID_ARGUMENT")
    mac.raisable = false
    let reply = try mac.raise("99")
    #expect(reply["ok"] == .bool(false) && reply["front"] == .bool(false))
    #expect(mac.elapsed >= 1500 && mac.elapsed < 1520)
}
