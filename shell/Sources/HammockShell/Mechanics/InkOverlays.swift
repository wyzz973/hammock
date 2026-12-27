import AppKit
import QuartzCore
import ShellCore

// 它画在屏幕上的两层，每块屏幕各一块面板，全都不拿焦点、点击穿透、在所有桌面和全屏应用上都看得见：
// - 墨和小标签（InkLayerManager）：圈、线、箭头、荧光笔、手绘。
// - 跟着真鼠标的光（GlowLayerManager）：在墨的上面；系统的指针永远在最上面。
// 没有东西的时候面板收起来，窗口服务器不用合成一块透明的全屏窗口；没有东西在动的时候逐帧的钟是停的。
// 改编自 MiniSkydive（Apache-2.0，提交 c12346c）的 OverlayCoordinator.swift，有改动：面板的层级和行为照它，画法和摆法是自己的。

/// 一块屏幕：在哪（AppKit 的范围）、多少倍。测试换成屏幕之外的地方，不在用户屏幕上弹面板。
struct ScreenSpot: Equatable {
    var frame: CGRect
    var scale: CGFloat

    @MainActor static func all() -> [ScreenSpot] { NSScreen.screens.map { ScreenSpot(frame: $0.frame, scale: $0.backingScaleFactor) } }
}

@MainActor private func makeScreenPanel(_ screen: ScreenSpot, level: NSWindow.Level, view: NSView) -> OverlayPanel {
    let panel = OverlayPanel.make(level: level, behavior: [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle])
    // 标签是浅色的玻璃，不跟随系统的深色模式。
    panel.appearance = NSAppearance(named: .aqua)
    panel.setFrame(screen.frame, display: false)
    panel.contentView?.addSubview(view)
    return panel
}

@MainActor final class InkLayerManager {
    private(set) var panels: [(panel: OverlayPanel, canvas: InkCanvas)] = []
    private var entries: [InkEntry] = []
    private var aims: [(area: CGRect, until: Double)] = []
    private var check: DispatchWorkItem?
    var theme: Theme {
        didSet { if theme != oldValue { panels.forEach { $0.canvas.theme = theme }; refresh() } }
    }
    /// 胶囊、字幕占着的地方（屏幕点坐标，y 向下）：标签让开它们。
    var occupied: () -> [CGRect] = { [] }
    var screens: @MainActor () -> [ScreenSpot] = { ScreenSpot.all() }
    var isLocked: () -> Bool = { LoginSession.isLocked() }
    /// 现在几点。测试换成自己的钟。
    var time: () -> Double = { CACurrentMediaTime() }
    var onPanelsChanged: (() -> Void)?

    /// 在菜单之上：指的常常就是菜单项。
    static let level = NSWindow.Level(rawValue: NSWindow.Level.popUpMenu.rawValue + 1)

    init(theme: Theme) { self.theme = theme }

    var panelNumbers: [UInt32] { panels.compactMap { UInt32(exactly: $0.panel.windowNumber) } }

    func rebuild() {
        for p in panels {
            p.panel.orderOut(nil)
            p.panel.close()
        }
        let geometry = DesktopGeometry(primaryHeight: NSScreen.primaryHeight), spots = screens()
        let frames = spots.map { geometry.quartz(fromAppKit: $0.frame) }
        panels = zip(spots, frames).map { screen, frame in
            let canvas = InkCanvas(theme: theme)
            canvas.others = frames.filter { $0 != frame }
            canvas.time = { [weak self] in self?.time() ?? CACurrentMediaTime() }
            canvas.place(screen: frame, scale: screen.scale)
            return (makeScreenPanel(screen, level: Self.level, view: canvas), canvas)
        }
        onPanelsChanged?()
        refresh()
    }

    func update(_ newEntries: [InkEntry]) {
        guard newEntries != entries else { return }
        entries = newEntries
        refresh()
    }

    /// 它要点这儿：正好压在上面的标签淡一会儿，看得见下面是什么。标签本来就点得穿。
    func makeWay(for area: CGRect) {
        let now = time()
        aims.removeAll { $0.until <= now }
        aims.append((area, now + CapsuleDodge.hold))
        refresh()
        check?.cancel()
        let work = DispatchWorkItem { [weak self] in MainActor.assumeIsolated { self?.refresh() } }
        check = work
        DispatchQueue.main.asyncAfter(deadline: .now() + CapsuleDodge.hold + 0.01, execute: work)
    }

    func refresh() {
        let shown = isLocked() ? [] : entries
        let now = time(), clearing = aims.filter { $0.until > now }.map(\.area), taken = occupied()
        for p in panels {
            p.canvas.occupied = taken
            p.canvas.clearing = clearing
            p.canvas.show(shown)
            if p.canvas.isEmpty {
                if p.panel.isVisible { p.panel.orderOut(nil) }
            } else if !p.panel.isVisible {
                p.panel.orderFrontRegardless()
            }
        }
    }

    func hideAll() {
        entries = []
        refresh()
    }
}

@MainActor final class GlowLayerManager {
    private(set) var panels: [(panel: OverlayPanel, canvas: GlowCanvas)] = []
    private var track: GlowTrack
    private var clock: FrameClock?
    private var agentMoving = false
    var theme: Theme {
        didSet {
            guard theme != oldValue else { return }
            track.style = theme.glass
            panels.forEach { $0.canvas.theme = theme }
        }
    }
    var onPanelsChanged: (() -> Void)?
    /// 真鼠标在哪（屏幕点坐标，y 向下）。每一帧都问，不自己算路线。
    var mouse: () -> CGPoint = { DesktopGeometry(primaryHeight: NSScreen.primaryHeight).quartz(fromAppKit: NSEvent.mouseLocation) }
    var screens: @MainActor () -> [ScreenSpot] = { ScreenSpot.all() }
    var isLocked: () -> Bool = { LoginSession.isLocked() }
    var time: () -> Double = { CACurrentMediaTime() }

    static let level = NSWindow.Level(rawValue: InkLayerManager.level.rawValue + 1)

    init(theme: Theme) {
        self.theme = theme
        track = GlowTrack(style: theme.glass)
    }

    var panelNumbers: [UInt32] { panels.compactMap { UInt32(exactly: $0.panel.windowNumber) } }

    func rebuild() {
        clock?.stop("glow")
        clock = nil
        for p in panels {
            p.panel.orderOut(nil)
            p.panel.close()
        }
        let geometry = DesktopGeometry(primaryHeight: NSScreen.primaryHeight)
        panels = screens().map { screen in
            let canvas = GlowCanvas(theme: theme)
            canvas.place(screen: geometry.quartz(fromAppKit: screen.frame), scale: screen.scale)
            return (makeScreenPanel(screen, level: Self.level, view: canvas), canvas)
        }
        onPanelsChanged?()
        if track.isLit { wake() }
    }

    /// 它要用真鼠标做一下什么：亮起来，跟上去。
    func begin(_ pointer: RealPointer) {
        guard !isLocked() else { return }
        track.reducedMotion = MotionPreference.reduced()
        track.begin(pointer, at: time())
        wake()
    }

    /// 停手、让出：熄掉。
    func end() {
        track.end(at: time())
        if track.needsFrames { wake() }
    }

    /// 鼠标动了。歇着的时候钟是停的，靠它叫醒；不亮的时候什么都不做。
    func mouseMoved(byAgent: Bool) {
        agentMoving = byAgent
        if track.isLit { wake() }
    }

    private func wake() {
        guard clock?.isRunning != true, let first = panels.first else { return }
        // 逐帧的回调跟鼠标所在的那块屏走。
        let at = mouse()
        let host = panels.first { $0.canvas.screen.contains(at) } ?? first
        if !host.panel.isVisible { host.panel.orderFrontRegardless() }
        let clock = FrameClock(host: host.canvas)
        self.clock = clock
        clock.run("glow") { [weak self] now in self?.step(now) ?? false }
    }

    @discardableResult func step(_ now: Double) -> Bool {
        let frame = track.frame(at: now, mouse: mouse(), agentMoving: agentMoving)
        for p in panels {
            let on = p.canvas.show(frame)
            if on, !p.panel.isVisible { p.panel.orderFrontRegardless() }
            if !on, p.panel.isVisible, frame == nil || !track.needsFrames { p.panel.orderOut(nil) }
        }
        return track.needsFrames
    }

    func hideAll() {
        clock?.stop("glow")
        clock = nil
        track = GlowTrack(style: theme.glass)
        for p in panels {
            p.canvas.show(nil)
            p.panel.orderOut(nil)
        }
    }
}
