// Read-only WindowServer queries adapted from DSH's MIT-licensed Cua Driver integration.
import ApplicationServices
import CoreFoundation
import Darwin
import Foundation

/// A window's Space list and the active Space on its associated display.
struct WindowSpaceMembership: Sendable {
    let spaceIDs: [UInt64]?
    let currentSpaceID: UInt64?

    var onCurrentSpace: Bool? {
        guard let spaceIDs, !spaceIDs.isEmpty, let currentSpaceID, currentSpaceID != 0 else { return nil }
        return spaceIDs.contains(currentSpaceID)
    }
}

/// Instance-owned, read-only SPI queries. No foreground or Space state is cached.
final class WindowSpaces {
    private typealias ConnectionID = @convention(c) () -> UInt32
    private typealias CopySpaces = @convention(c) (UInt32, Int32, CFArray) -> UnsafeMutableRawPointer?
    private typealias CopyDisplay = @convention(c) (UInt32, UInt32) -> UnsafeMutableRawPointer?
    private typealias DisplaySpace = @convention(c) (UInt32, CFString) -> UInt64
    private typealias OrderedIn = @convention(c) (UInt32, UInt32, UnsafeMutablePointer<Bool>) -> Int32
    private typealias FrontProcess = @convention(c) (UnsafeMutablePointer<ProcessSerialNumber>) -> OSStatus
    private typealias ProcessPID = @convention(c) (UnsafePointer<ProcessSerialNumber>, UnsafeMutablePointer<pid_t>) -> OSStatus

    private let library: UnsafeMutableRawPointer?
    private let connectionID: ConnectionID?
    private let copySpaces: CopySpaces?
    private let copyDisplay: CopyDisplay?
    private let displaySpace: DisplaySpace?
    private let orderedIn: OrderedIn?
    private let frontProcess: FrontProcess?
    private let processPID: ProcessPID?

    private static let framework = "/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight"

    /// SkyLight 第一次回答“窗口在哪个空间”时要建一个全进程共用的管理对象，这一步它没有防着几个线程同时来：一个线程刚建好的
    /// 被另一个换掉、正在释放，又被拿去登记弱引用，系统当场中止整个进程（2026-12-23 跑全量测试时崩过一次；离屏复现，两个线程
    /// 撞在第一次，100 次里一两次，六个线程 5 到 8 次）。先让一个线程单独问一遍，之后一齐问就没有事了。
    /// `static let` 只跑一次，跑完之前别的线程都等着。
    private static let prepared: Void = {
        let library = dlopen(framework, RTLD_LAZY | RTLD_LOCAL)
        defer { if let library { dlclose(library) } }
        guard let connection = symbol(["CGSMainConnectionID"], library: library).map({ unsafeBitCast($0, to: ConnectionID.self) }),
              let copySpaces = symbol(["SLSCopySpacesForWindows", "CGSCopySpacesForWindows"], library: library)
                .map({ unsafeBitCast($0, to: CopySpaces.self) }) else { return }
        // 问的是哪个窗口、答的是什么都不要紧，要的是它把那个对象建好。
        if let raw = copySpaces(connection(), 0x7, [NSNumber(value: 1)] as CFArray) { Unmanaged<CFArray>.fromOpaque(raw).release() }
    }()

    /// helper 在主线程上、别的线程还没有起来的时候先叫一次，这样连系统自己在主线程上走到同一处也撞不上。
    static func prepare() { _ = prepared }

    init() {
        Self.prepare()
        let library = dlopen(Self.framework, RTLD_LAZY | RTLD_LOCAL)
        self.library = library
        func load<T>(_ names: [String], as type: T.Type) -> T? {
            Self.symbol(names, library: library).map { unsafeBitCast($0, to: type) }
        }
        connectionID = load(["CGSMainConnectionID"], as: ConnectionID.self)
        copySpaces = load(["SLSCopySpacesForWindows", "CGSCopySpacesForWindows"], as: CopySpaces.self)
        copyDisplay = load(["SLSCopyManagedDisplayForWindow", "CGSCopyManagedDisplayForWindow"], as: CopyDisplay.self)
        displaySpace = load(["SLSManagedDisplayGetCurrentSpace", "CGSManagedDisplayGetCurrentSpace"], as: DisplaySpace.self)
        orderedIn = load(["SLSWindowIsOrderedIn", "CGSWindowIsOrderedIn"], as: OrderedIn.self)
        frontProcess = load(["_SLPSGetFrontProcess"], as: FrontProcess.self)
        // ApplicationServices/HIServices/Processes.h defines this public read-only conversion.
        processPID = load(["GetProcessPID"], as: ProcessPID.self)
    }

    deinit {
        if let library { dlclose(library) }
    }

    /// Return one entry per requested ID; missing SPI, malformed results and empty lists remain unknown.
    func memberships(windowIDs: [UInt32]) -> [UInt32: WindowSpaceMembership] {
        withExtendedLifetime(self) {
            var results: [UInt32: WindowSpaceMembership] = [:]
            guard !windowIDs.isEmpty else { return results }
            let connection = connectionID?()
            for windowID in windowIDs where results[windowID] == nil {
                guard let connection else {
                    results[windowID] = WindowSpaceMembership(spaceIDs: nil, currentSpaceID: nil)
                    continue
                }
                let spaces = spaces(for: windowID, connection: connection)
                let current = spaces == nil ? nil : currentSpace(for: windowID, connection: connection)
                results[windowID] = WindowSpaceMembership(spaceIDs: spaces, currentSpaceID: current)
            }
            return results
        }
    }

    /// Whether WindowServer displays the window on its Space. Minimized, hidden and closed windows are ordered out.
    func isOrderedIn(_ windowID: UInt32) -> Bool? {
        withExtendedLifetime(self) {
            guard let connection = connectionID?(), let orderedIn else { return nil }
            var ordered = false
            return orderedIn(connection, windowID, &ordered) == 0 ? ordered : nil
        }
    }

    /// Read WindowServer's current front PID directly, without NSWorkspace's activation cache.
    func frontPID() -> Int32? {
        withExtendedLifetime(self) {
            guard let frontProcess, let processPID else { return nil }
            var serial = ProcessSerialNumber(highLongOfPSN: 0, lowLongOfPSN: 0)
            var pid: pid_t = 0
            guard frontProcess(&serial) == 0, processPID(&serial, &pid) == 0, pid > 0 else { return nil }
            return pid
        }
    }

    private func spaces(for windowID: UInt32, connection: UInt32) -> [UInt64]? {
        guard let copySpaces else { return nil }
        // This SPI returns the union for all supplied windows, so each query contains exactly one ID.
        let windows = [NSNumber(value: windowID)] as CFArray
        guard let raw = copySpaces(connection, 0x7, windows) else { return nil }
        // Copy returns +1. Swift owns that retain through this local reference.
        let values = Unmanaged<CFArray>.fromOpaque(raw).takeRetainedValue()
        guard CFGetTypeID(values) == CFArrayGetTypeID() else { return nil }
        var result: [UInt64] = []
        for index in 0..<CFArrayGetCount(values) {
            guard let pointer = CFArrayGetValueAtIndex(values, index) else { return nil }
            let value = Unmanaged<CFTypeRef>.fromOpaque(pointer).takeUnretainedValue()
            guard CFGetTypeID(value) == CFNumberGetTypeID() else { return nil }
            let number = Unmanaged<CFNumber>.fromOpaque(pointer).takeUnretainedValue()
            var spaceID: Int64 = 0
            guard CFNumberGetValue(number, .sInt64Type, &spaceID), spaceID >= 0 else { return nil }
            if spaceID != 0 { result.append(UInt64(spaceID)) }
        }
        return result.isEmpty ? nil : result
    }

    private func currentSpace(for windowID: UInt32, connection: UInt32) -> UInt64? {
        guard let copyDisplay, let displaySpace,
              let raw = copyDisplay(connection, windowID) else { return nil }
        let display = Unmanaged<CFString>.fromOpaque(raw).takeRetainedValue()
        guard CFGetTypeID(display) == CFStringGetTypeID() else { return nil }
        let current = displaySpace(connection, display)
        return current == 0 ? nil : current
    }

    private static func symbol(_ names: [String], library: UnsafeMutableRawPointer?) -> UnsafeMutableRawPointer? {
        for name in names {
            if let library, let address = dlsym(library, name) { return address }
            if let address = dlsym(UnsafeMutableRawPointer(bitPattern: -2), name) { return address }
        }
        return nil
    }
}
