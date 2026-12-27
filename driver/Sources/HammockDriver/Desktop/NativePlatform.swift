// Value-only macOS process, session and WindowServer observations.
import Foundation
import AppKit
import ApplicationServices
import Darwin
import UniformTypeIdentifiers

/// 授权引导和权限状态里给人认的应用图标。
@MainActor enum ApplicationIcon {
    /// A bounded PNG for human recognition.
    static func png(at path: String) -> String? {
        var url = URL(fileURLWithPath: path)
        while url.path != "/" && url.pathExtension != "app" { url.deleteLastPathComponent() }
        let artworkPath = url.pathExtension == "app" ? url.path : path
        // A vanished bundle or executable must read as unavailable rather than as a generic document.
        guard FileManager.default.fileExists(atPath: artworkPath) else { return nil }
        return encode(NSWorkspace.shared.icon(forFile: artworkPath))
    }
    /// The system's generic application bundle artwork, used when a live process has no readable on-disk bundle or executable.
    static let generic: String? = encode(NSWorkspace.shared.icon(for: .applicationBundle))
    private static func encode(_ image: NSImage) -> String? {
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 64, pixelsHigh: 64,
                                            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: bitmap) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSGraphicsContext.current = context
        image.draw(in: NSRect(x: 0, y: 0, width: 64, height: 64), from: .zero, operation: .copy, fraction: 1)
        return bitmap.representation(using: .png, properties: [:]).map { "data:image/png;base64," + $0.base64EncodedString() }
    }
}

enum NativePlatform {
    /// Optional libSystem SPI: unavailable attribution stays unknown rather than guessing from parentage.
    static func responsiblePID(_ pid: Int32) -> Int32? {
        typealias Resolve = @convention(c) (pid_t) -> pid_t
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { return nil }
        let resolve = unsafeBitCast(symbol, to: Resolve.self)
        let responsible = resolve(pid)
        return responsible > 0 ? responsible : nil
    }
    static func executablePath(_ pid: Int32) -> String? {
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { return nil }
        return String(decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }
    static func processIdentityFailure(_ error: Int32) -> NativeFailure {
        if error == ESRCH {
            return NativeFailure(code: "APP_UNAVAILABLE", message: "macOS could not find the application process; select the application again")
        }
        if error == 0 {
            return NativeFailure(code: "PROCESS_INSPECTION_FAILED", message: "macOS returned incomplete application process information; check system access before selecting it again")
        }
        return NativeFailure(code: "PROCESS_INSPECTION_FAILED", message: "Cannot verify the application process identity (errno \(error): \(String(cString: strerror(error)))). Check system access and resources before selecting it again")
    }
    static func identity(_ pid: Int32) throws -> ProcessIdentity {
        var info = proc_bsdinfo()
        let size = MemoryLayout<proc_bsdinfo>.stride
        errno = 0
        let copied = withUnsafeMutablePointer(to: &info) { pointer in
            proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, pointer, Int32(size))
        }
        guard copied == Int32(size) else { throw processIdentityFailure(copied == 0 ? errno : 0) }
        return ProcessIdentity(pid: pid, startedSeconds: info.pbi_start_tvsec, startedMicroseconds: info.pbi_start_tvusec)
    }
    static func verify(_ identity: ProcessIdentity) throws {
        guard try self.identity(identity.pid) == identity else { throw NativeFailure(code: "STALE_APP", message: "The application process has changed") }
    }
    static func sessionLocked() -> Bool? {
        guard let dictionary = CGSessionCopyCurrentDictionary() as? [String: Any] else { return nil }
        func flag(_ key: String) -> Bool? {
            guard let value = dictionary[key], CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID() else { return nil }
            return (value as? NSNumber)?.boolValue
        }
        if flag("CGSSessionScreenIsLocked") == true { return true }
        return flag("kCGSSessionOnConsoleKey") == true && flag("kCGSessionLoginDoneKey") == true ? false : nil
    }
    static func requireUnlocked(_ value: Bool?) throws {
        guard value == false else {
            throw NativeFailure(code: value == true ? "SESSION_LOCKED" : "SESSION_UNAVAILABLE",
                                message: value == true ? "macOS is locked; unlock it and read fresh state before resuming" : "No unlocked console session could be verified")
        }
    }
    static func frontPID() -> Int32? { WindowSpaces().frontPID() }
    /// AppKit excludes input-transparent windows and transparent regions, including system overlays.
    /// `below`：只看这个窗口底下的；0 是从最上面看起。
    @MainActor static func mouseWindow(at quartzPoint: CGPoint, below: Int = 0) -> Int {
        let point = appKitPoint(quartzPoint, mainDisplayHeight: CGDisplayBounds(CGMainDisplayID()).height)
        return NSWindow.windowNumber(at: point, belowWindowWithWindowNumber: below)
    }
    /// Quartz and AppKit use opposite Y directions anchored to the primary display, including on other displays.
    static func appKitPoint(_ point: CGPoint, mainDisplayHeight: CGFloat) -> CGPoint {
        CGPoint(x: point.x, y: mainDisplayHeight - point.y)
    }
}

/// 只问需要的那一个窗口。列出整张窗口表的开销随全系统的窗口数增长：一千个窗口时一次要 9 到 11 毫秒。
/// 只要编号是 0.1 毫秒，描述一个窗口也是 0.1 毫秒，内容与整张表里的那一行完全一样。
struct WindowDirectory: Sendable {
    typealias Row = [String: Any]
    static let shared = WindowDirectory(list: WindowDirectory.systemList, describe: WindowDirectory.systemRows)

    let list: @Sendable () -> [UInt32]?
    let describe: @Sendable ([UInt32]) -> [Row]?

    /// 一个窗口的描述；窗口不在表里时是空数组。系统接口不可用时返回 nil。
    func rows(of id: UInt32) -> [Row]? {
        guard let ids = list() else { return nil }
        return ids.contains(id) ? describe([id]) : []
    }

    private typealias ListFunction = @convention(c) (UInt32, UInt32) -> Unmanaged<CFArray>?
    /// 公开的 C 接口，Swift 把它标成不可用（数组里放的是裸编号，不能桥接），所以按名字取。
    private static let listFunction: ListFunction? = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreate")
        .map { unsafeBitCast($0, to: ListFunction.self) }

    @Sendable private static func systemList() -> [UInt32]? {
        guard let array = listFunction?(CGWindowListOption.excludeDesktopElements.rawValue, kCGNullWindowID)?.takeRetainedValue() else { return nil }
        return (0..<CFArrayGetCount(array)).compactMap { UInt32(exactly: UInt(bitPattern: CFArrayGetValueAtIndex(array, $0))) }
    }

    @Sendable private static func systemRows(_ ids: [UInt32]) -> [Row]? {
        var values = ids.map { UnsafeRawPointer(bitPattern: UInt($0)) }
        guard let array = CFArrayCreate(nil, &values, values.count, nil) else { return nil }
        return CGWindowListCreateDescriptionFromArray(array) as? [Row]
    }
}
