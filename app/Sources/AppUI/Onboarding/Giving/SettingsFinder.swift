// 找系统设置的窗口、跟着它走的办法，改写自 DeepSeek Harness 的 PermissionGuide（MIT，许可声明在 driver/LICENSE.deepseek-harness）。
import AppKit

/// 系统设置开着的一扇窗。坐标是屏幕的，左下角起，和 NSScreen 一样。
package struct SettingsSpot: Equatable, Sendable {
    package var id: CGWindowID
    package var frame: CGRect
    /// 就在眼前：没最小化、没隐藏，也没在别的桌面上。
    package var visible: Bool

    package init(id: CGWindowID, frame: CGRect, visible: Bool = true) {
        self.id = id
        self.frame = frame
        self.visible = visible
    }
}

/// 系统设置的窗口在哪儿。只问窗口服务要位置，不看里面写了什么，所以什么权限都不用。
@MainActor
package protocol SettingsFinder: AnyObject {
    /// 眼前的几扇。小的是它弹出来的对话框，不算。
    func inSight() -> [SettingsSpot]
    /// 这一扇现在怎么样；关了是 nil。
    func spot(_ id: CGWindowID) -> SettingsSpot?
    /// 他拖着这扇窗走的时候叫 moved，一格画面最多一次。
    func follow(_ id: CGWindowID, moved: @escaping @MainActor () -> Void)
    func unfollow()
    /// 几块屏上放得了东西的地方（去掉菜单栏和程序坞），头一个是主屏。
    var screens: [CGRect] { get }
}

/// 真的那一个。
@MainActor
final class SystemSettingsFinder: NSObject, SettingsFinder {
    private var monitor: Any?
    private var link: CADisplayLink?
    private var moved: () -> Void = {}
    private var dragging = false

    var screens: [CGRect] { NSScreen.screens.map(\.visibleFrame) }

    func inSight() -> [SettingsSpot] {
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.systempreferences").first else { return [] }
        return Self.rows(.optionOnScreenOnly).filter { $0[kCGWindowOwnerPID as String] as? pid_t == app.processIdentifier && $0[kCGWindowLayer as String] as? Int == 0 }
            .compactMap(Self.spot).filter { $0.frame.width > 200 && $0.frame.height > 200 }
    }

    func spot(_ id: CGWindowID) -> SettingsSpot? { Self.rows(.optionIncludingWindow, id).first.flatMap(Self.spot) }

    private static func rows(_ which: CGWindowListOption, _ id: CGWindowID = kCGNullWindowID) -> [[String: Any]] { CGWindowListCopyWindowInfo(which, id) as? [[String: Any]] ?? [] }

    private static func spot(_ row: [String: Any]) -> SettingsSpot? {
        guard let id = row[kCGWindowNumber as String] as? CGWindowID, let bounds = row[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: bounds),
              let primary = NSScreen.screens.first else { return nil }
        // 窗口服务从主屏的左上角往下数
        let upright = CGRect(x: frame.minX, y: primary.frame.maxY - frame.maxY, width: frame.width, height: frame.height)
        return SettingsSpot(id: id, frame: upright, visible: row[kCGWindowIsOnscreen as String] as? Bool ?? false)
    }

    // MARK: 跟着走

    func follow(_ id: CGWindowID, moved: @escaping @MainActor () -> Void) {
        unfollow()
        self.moved = moved
        // 拖动的消息比画面来得勤：合到下一格画面再挪
        let link = NSScreen.main?.displayLink(target: self, selector: #selector(frame))
        link?.isPaused = true
        link?.add(to: .main, forMode: .common)
        self.link = link
        monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) { [weak self] event in
            guard let self else { return }
            if event.type == .leftMouseDragged, event.windowNumber == Int(id) {
                dragging = true
                self.link?.isPaused = false
            } else if event.type == .leftMouseUp, dragging {
                dragging = false
                self.link?.isPaused = true
                self.moved()
            }
        }
    }

    @objc private func frame() {
        link?.isPaused = true
        moved()
    }

    func unfollow() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        link?.invalidate()
        (monitor, link, dragging, moved) = (nil, nil, false, {})
    }
}
