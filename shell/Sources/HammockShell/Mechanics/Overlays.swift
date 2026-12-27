import AppKit
import QuartzCore
import ShellCore

// 覆盖面板的机制，和外观无关：点击穿透，不拿焦点；屏幕边缘的流光每块屏幕一个。画在屏幕上的墨和光见 InkOverlays.swift。
// 面板的 sharingType 是 .readOnly：用户自己录屏时看得见（规格第 13 节）；发给模型的截图不能靠共享属性，
// 它们的窗口编号随 hello 发给主机，驱动截图时显式排除。截图选择器（⇧⌘4 选窗口）也请它跳过这些面板。

@MainActor final class OverlayPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }

    static func make(level: NSWindow.Level, behavior: NSWindow.CollectionBehavior) -> OverlayPanel {
        let panel = OverlayPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.sharingType = .readOnly  // 用户自己录屏时看得见；发给模型的截图由驱动按 hello 里的窗口编号显式排除（规格第 13 节）
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .none
        panel.level = level
        panel.collectionBehavior = behavior
        let host = NSView()
        host.wantsLayer = true
        host.layer = CALayer()
        panel.contentView = host
        if let warning = WindowServer.shared.excludeFromScreenshotSelection(panel.windowNumber) {
            Log.info("覆盖面板 \(panel.windowNumber)：\(warning)")
        }
        return panel
    }
}

extension NSScreen {
    /// 系统的显示器编号（主机说的 display）。
    var displayNumber: UInt32? { (deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value }

    var info: ScreenInfo {
        ScreenInfo(frame: frame, visibleFrame: visibleFrame, safeTopInset: safeAreaInsets.top)
    }

    static var primaryHeight: CGFloat {
        (NSScreen.screens.first { $0.frame.origin == .zero } ?? NSScreen.screens.first)?.frame.height ?? 0
    }
}

// MARK: - 屏幕边缘流光层

/// 每块屏幕一个全屏、点击穿透的面板，画边缘流光。层级在胶囊之下、所有普通窗口之上。
@MainActor final class AmbientLayerManager {
    private struct ScreenPanel {
        var screen: NSScreen
        var panel: OverlayPanel
        var visuals: AmbientVisuals
    }

    private var panels: [ScreenPanel] = []
    private var mode: AmbientMode = .off
    /// 只亮它干活的那块屏幕（AppKit 的范围）；nil 是每块都亮。
    private var only: CGRect?
    /// 它在看的那块屏幕（胶囊所在的那块，按屏幕的范围认）：那块屏幕四边一圈很淡的静止流光。
    private var watching: CGRect?
    var theme: Theme {
        didSet { panels.forEach { $0.visuals.theme = theme } }
    }
    var onPanelsChanged: (() -> Void)?
    static let level = NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue - 1)

    init(theme: Theme) {
        self.theme = theme
    }

    var panelNumbers: [UInt32] { panels.compactMap { UInt32(exactly: $0.panel.windowNumber) } }

    func rebuild() {
        for p in panels {
            p.panel.orderOut(nil)
            p.panel.close()
        }
        panels = NSScreen.screens.map { screen in
            let panel = OverlayPanel.make(level: Self.level, behavior: [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle])
            panel.setFrame(screen.frame, display: false)
            let visuals = Appearance.makeAmbientVisuals(theme: theme)
            // 光熄灭了就把全屏面板收起来，窗口服务器不用一直合成一块透明的全屏窗口。
            visuals.onIdle = { [weak panel] in panel?.orderOut(nil) }
            panel.contentView?.layer?.addSublayer(visuals.layer)
            if let host = panel.contentView { visuals.attach(to: host) }
            visuals.update(bounds: CGRect(origin: .zero, size: screen.frame.size), scale: screen.backingScaleFactor)
            return ScreenPanel(screen: screen, panel: panel, visuals: visuals)
        }
        onPanelsChanged?()
        apply(mode, only: only)
        setWatching(screenFrame: watching)
    }

    /// `only` 不是 nil 时只亮那一块屏幕。它动手时边上淡一半，不晃眼；等你确认时才那么亮。
    func apply(_ newMode: AmbientMode, only screenFrame: CGRect?) {
        mode = newMode
        only = screenFrame
        for p in panels {
            let on = newMode != .off && lights(p.screen)
            p.visuals.setStrength(newMode == .cool ? 0.5 : 1)
            p.visuals.setMode(on ? newMode : .off)
            if on, !p.panel.isVisible, !LoginSession.isLocked() { p.panel.orderFrontRegardless() }
        }
    }

    /// 那块屏幕已经拔掉了的话，每块都亮，好过一块都不亮。
    private func lights(_ screen: NSScreen) -> Bool {
        guard let only, panels.contains(where: { $0.screen.frame == only }) else { return true }
        return screen.frame == only
    }

    /// 它在看哪块屏幕（nil：没在看）：那块屏幕亮淡的那一档。
    func setWatching(screenFrame: CGRect?) {
        watching = screenFrame
        for p in panels {
            let on = screenFrame == p.screen.frame
            if on, !p.panel.isVisible, !LoginSession.isLocked() { p.panel.orderFrontRegardless() }
            p.visuals.setWatching(on)
        }
    }

    func flash() {
        for p in panels where lights(p.screen) {
            if !p.panel.isVisible { p.panel.orderFrontRegardless() }
            p.visuals.flash()
        }
    }
}

/// 把几种覆盖层和屏幕、桌面的变化接在一起。
@MainActor final class OverlayHub {
    static var shared: OverlayHub?
    /// 胶囊（鼠标监听的回调里用；回调不能直接捕获 self）。
    static weak var bar: BarController?

    let ambient: AmbientLayerManager
    let ink: InkLayerManager
    let glow: GlowLayerManager

    init(theme: Theme) {
        ambient = AmbientLayerManager(theme: theme)
        ink = InkLayerManager(theme: theme)
        glow = GlowLayerManager(theme: theme)
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { OverlayHub.shared?.screensChanged() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { OverlayHub.shared?.ink.refresh() }
        }
    }

    func rebuild() {
        ambient.rebuild()
        ink.rebuild()
        glow.rebuild()
    }

    func screensChanged() {
        rebuild()
        ink.refresh()
    }

    /// 外壳画在屏幕上的全部面板。驱动截图时按编号排除它们。
    var panelNumbers: [UInt32] {
        ambient.panelNumbers + ink.panelNumbers + glow.panelNumbers
    }

    func hideAll() {
        ink.hideAll()
        glow.hideAll()
    }
}
