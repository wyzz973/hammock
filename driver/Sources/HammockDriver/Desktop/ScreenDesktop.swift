// 桌面现在的样子：有哪几块屏、鼠标在哪、谁在最前面、看得见哪些窗口。
// 全都直接问窗口服务器，一两毫秒；不走无障碍接口，前面的应用卡住了也不耽误。坐标一律是全局屏幕点，主屏左上角是原点。
import AppKit
import CoreGraphics
import Foundation

struct LookDisplay: Sendable, Equatable {
    let id: UInt32
    let frame: CGRect
    /// 一个点几个像素。
    let scale: Double
    var main = false
    var builtin = false

    var json: JSONValue {
        .object(["id": .number(Double(id)), "x": .number(frame.minX), "y": .number(frame.minY), "width": .number(frame.width),
                 "height": .number(frame.height), "scale": .number(scale)])
    }
    var listing: JSONValue {
        .object(["id": .number(Double(id)), "x": .number(frame.minX), "y": .number(frame.minY), "width": .number(frame.width),
                 "height": .number(frame.height), "main": .bool(main), "builtin": .bool(builtin)])
    }
}

/// 屏幕上的一个窗口，窗口服务器说的。
struct DeskWindow: Sendable, Equatable {
    let id: UInt32
    let pid: Int32
    var owner = ""
    var title = ""
    var frame: CGRect
    var layer = 0
    var alpha = 1.0
    /// 声明了不许别人采的（1Password 缺省就这样）：系统会替它挡住。
    var protected = false
}

struct DeskApplication: Sendable, Equatable {
    var bundleID: String?
    var name: String?
}

/// 系统弹出来、要用户本人做主的窗口：授权、密码和指纹、来历不明的应用、定位。
/// 它们一弹出来就抢到最前面，却不给别人读。所以不算“最前面的窗口”（底下那个应用的控件还得读），键鼠也一律不许碰：不能替用户答应。
enum SystemDialogs {
    static let bundles: Set<String> = [
        "com.apple.UserNotificationCenter", "com.apple.tcc.AuthorizationPromptService", "com.apple.accessibility.universalAccessAuthWarn", "com.apple.CoreLocationAgent",
        "com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent", "com.apple.coreservices.uiagent", "com.apple.KeyboardAccessAgent",
        "com.apple.devicemanagementclient.alertagent",
    ]
    /// 有的不登记成应用，问不到包标识，只有窗口主人的名字。
    private static let owners = ["UserNotificationCenter": "com.apple.UserNotificationCenter", "AuthorizationPromptService": "com.apple.tcc.AuthorizationPromptService",
                                 "universalAccessAuthWarn": "com.apple.accessibility.universalAccessAuthWarn", "SecurityAgent": "com.apple.SecurityAgent",
                                 "coreautha": "com.apple.LocalAuthentication.UIAgent", "CoreServicesUIAgent": "com.apple.coreservices.uiagent"]

    static func bundle(_ bundleID: String?, owner: String?) -> String? { bundleID ?? owner.flatMap { owners[$0] } }
}

/// 问桌面的几句话。真的是 `system`，测试给假的。
struct ScreenDesktop: Sendable {
    var displays: @Sendable () -> [LookDisplay]
    var cursor: @Sendable () -> CGPoint
    var frontPID: @Sendable () -> Int32?
    /// 屏幕上的窗口，从前到后，哪一层的都有。
    var windows: @Sendable () -> [DeskWindow]
    var application: @Sendable (Int32) -> DeskApplication
    /// 窗口是哪个进程的，没显示在屏幕上的也问得到。
    var owner: @Sendable (UInt32) -> Int32?
    /// 正在运行的、包标识是这个的进程。
    var running: @Sendable (String) -> [Int32]

    static let system: ScreenDesktop = {
        let applications = DeskApplications(), dock = SystemProcess("com.apple.dock")
        return ScreenDesktop(displays: systemDisplays, cursor: { CGEvent(source: nil)?.location ?? .zero }, frontPID: { NativePlatform.frontPID() },
                             windows: { systemWindows(dock: dock.pid) }, application: { applications.application($0) },
                             owner: { id in WindowDirectory.shared.rows(of: id)?.first.flatMap { ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value } },
                             running: { NSRunningApplication.runningApplications(withBundleIdentifier: $0).map(\.processIdentifier) })
    }()

    @Sendable private static func systemDisplays() -> [LookDisplay] {
        var ids = [CGDirectDisplayID](repeating: 0, count: 16)
        var count: UInt32 = 0
        guard CGGetActiveDisplayList(UInt32(ids.count), &ids, &count) == .success else { return [] }
        let main = CGMainDisplayID()
        return ids.prefix(Int(count)).map { id in
            let frame = CGDisplayBounds(id)
            let pixels = CGDisplayCopyDisplayMode(id).map { Double($0.pixelWidth) } ?? frame.width
            return LookDisplay(id: id, frame: frame, scale: frame.width > 0 ? pixels / frame.width : 1, main: id == main, builtin: CGDisplayIsBuiltin(id) != 0)
        }
    }

    /// 窗口的主人叫什么，跟着系统的语言走：中文系统里程序坞叫“程序坞”。这里换回英文名，后面按名字认它。
    private static func systemWindows(dock: Int32?) -> [DeskWindow] {
        let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return rows.compactMap { row in
            guard let id = (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value, let pid = (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
                  let bounds = row[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: bounds) else { return nil }
            return DeskWindow(id: id, pid: pid, owner: pid == dock ? "Dock" : row[kCGWindowOwnerName as String] as? String ?? "", title: row[kCGWindowName as String] as? String ?? "",
                              frame: frame, layer: (row[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0,
                              alpha: (row[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1, protected: (row[kCGWindowSharingState as String] as? NSNumber)?.intValue == 0)
        }
    }

    func snapshot() -> DeskSnapshot {
        DeskSnapshot(displays: displays(), cursor: cursor(), frontPID: frontPID(), windows: windows())
    }

    /// 开着的系统弹窗，从前到后。哪一层的都算：要密码的那种浮得很高。
    func systemDialogs(_ desk: DeskSnapshot) -> [DeskWindow] {
        desk.windows.filter { window in
            window.alpha > 0.01 && window.frame.width >= 100 && window.frame.height >= 60
                && SystemDialogs.bundle(application(window.pid).bundleID, owner: window.owner).map(SystemDialogs.bundles.contains) == true
        }
    }

    /// 弹出系统弹窗的进程。它先抢到最前面，零点几秒之后窗口才出来；关了以后也还占着最前面：没看见窗口的也算。
    func guardians(_ desk: DeskSnapshot) -> Set<Int32> {
        var result = Set(systemDialogs(desk).map(\.pid))
        if let front = desk.frontPID, let bundleID = application(front).bundleID, SystemDialogs.bundles.contains(bundleID) { result.insert(front) }
        return result
    }

    func json(_ window: DeskWindow) -> [String: JSONValue] {
        let application = self.application(window.pid)
        return ["windowId": .string(String(window.id)), "pid": .number(Double(window.pid)), "bundleId": application.bundleID.map(JSONValue.string) ?? .null,
                "name": .string(application.name ?? window.owner), "title": .string(window.title), "x": .number(window.frame.minX),
                "y": .number(window.frame.minY), "width": .number(window.frame.width), "height": .number(window.frame.height)]
    }
}

/// 系统自己的一个进程，一直开着。重启过的话进程号会变，隔几秒再问一次。
final class SystemProcess: @unchecked Sendable {
    private let lock = NSLock()
    private let bundleID: String
    private var known: (pid: Int32?, at: UInt64)?

    init(_ bundleID: String) { self.bundleID = bundleID }

    var pid: Int32? {
        let now = EventClock.uptimeNanoseconds()
        if let known = lock.withLock({ known }), now - known.at < 5_000_000_000 { return known.pid }
        let pid = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first?.processIdentifier
        lock.withLock { known = (pid, now) }
        return pid
    }
}

/// 进程号到包标识和名字。一次几十微秒，窗口一多就攒成一两毫秒，所以记几秒；进程号被别的进程捡去用要隔很久，几秒之内不会错。
final class DeskApplications: @unchecked Sendable {
    private let lock = NSLock()
    private var known: [Int32: (application: DeskApplication, at: UInt64)] = [:]
    private static let lifetime: UInt64 = 5_000_000_000
    /// 说不出是谁的只记这么久：可能是正在启动，密码管理器刚打开的那一下不能漏。
    private static let unknownLifetime: UInt64 = 200_000_000
    private let clock: @Sendable () -> UInt64
    private let ask: @Sendable (Int32) -> DeskApplication

    init(clock: @escaping @Sendable () -> UInt64 = { EventClock.uptimeNanoseconds() }, ask: @escaping @Sendable (Int32) -> DeskApplication = {
        let running = NSRunningApplication(processIdentifier: $0)
        return DeskApplication(bundleID: running?.bundleIdentifier, name: running?.localizedName)
    }) {
        self.clock = clock
        self.ask = ask
    }

    func application(_ pid: Int32) -> DeskApplication {
        let now = clock()
        if let hit = lock.withLock({ known[pid] }), now - hit.at < (hit.application.bundleID == nil ? Self.unknownLifetime : Self.lifetime) { return hit.application }
        let application = ask(pid)
        lock.withLock {
            if known.count > 500 { known.removeAll() }
            known[pid] = (application, now)
        }
        return application
    }
}

/// 一刻的桌面。挑哪块屏、谁算最前面、哪些窗口看得见，都从这里算。
struct DeskSnapshot: Sendable {
    var displays: [LookDisplay]
    var cursor: CGPoint
    var frontPID: Int32?
    var windows: [DeskWindow]

    /// 普通窗口、浮动面板、对话框在这几层；再往上是程序坞、菜单栏、弹出菜单。
    static let layers = 0..<20
    static let listed = 40
    /// 这些进程的窗口不是用户的窗口：台前调度的遮罩。
    static let furniture: Set<String> = ["WindowManager", "Window Server", "Dock"]

    /// 最前面的应用最上面的那个窗口。外壳自己被点了一下、弹出了系统弹窗时，最前面的是它们：算后面的那个应用。
    func front(excluding shell: Set<Int32>) -> DeskWindow? {
        let candidates = windows.filter { $0.layer == 0 && $0.alpha > 0.01 && $0.frame.width > 1 && $0.frame.height > 1
            && !shell.contains($0.pid) && !Self.furniture.contains($0.owner) }
        guard let top = frontPID.flatMap({ shell.contains($0) ? nil : $0 }).map({ pid in candidates.first { $0.pid == pid } }) ?? candidates.first else { return nil }
        // 弹出框、附着的面板是单独的窗口，没有标题，压在主窗口上面：算主窗口在最前面，编号和标题才对得上人说的那个窗口。
        if top.title.isEmpty, let host = candidates.first(where: { $0.pid == top.pid && !$0.title.isEmpty }), host.frame.intersects(top.frame),
           host.frame.width * host.frame.height > top.frame.width * top.frame.height { return host }
        return top
    }

    func display(at point: CGPoint) -> LookDisplay? { displays.first { $0.frame.contains(point) } }

    /// 窗口占得最多的那块屏。
    func display(of frame: CGRect) -> LookDisplay? {
        func area(_ display: LookDisplay) -> Double {
            let part = display.frame.intersection(frame)
            return part.isNull ? 0 : part.width * part.height
        }
        return displays.max { area($0) < area($1) }.flatMap { area($0) > 0 ? $0 : nil }
    }

    var mainDisplay: LookDisplay? { displays.first(where: \.main) ?? displays.first }

    /// 看得见的窗口，从前到后。被前面的窗口整个盖住的不算：模型看不见它，也点不到它。
    func visible(excluding shell: Set<Int32>) -> [DeskWindow] {
        var result: [DeskWindow] = []
        var covers: [CGRect] = []
        for window in windows where window.alpha > 0.01 && Self.layers.contains(window.layer) && !shell.contains(window.pid) && !Self.furniture.contains(window.owner) {
            guard window.frame.width >= 40, window.frame.height >= 20 else { continue }
            if isExposed(window.frame, under: covers) { result.append(window) }
            if window.alpha > 0.9 { covers.append(window.frame) }
            if result.count == Self.listed { break }
        }
        return result
    }

    /// 在窗口上均匀取些点，有一个露着就算看得见。
    private func isExposed(_ frame: CGRect, under covers: [CGRect]) -> Bool {
        let steps = 7
        for row in 0..<steps {
            for column in 0..<steps {
                let point = CGPoint(x: frame.minX + frame.width * (Double(column) + 0.5) / Double(steps), y: frame.minY + frame.height * (Double(row) + 0.5) / Double(steps))
                if displays.contains(where: { $0.frame.contains(point) }), !covers.contains(where: { $0.contains(point) }) { return true }
            }
        }
        return false
    }
}
