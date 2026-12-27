import AppKit
import SwiftUI

/// 把浮条和箭头摆到屏幕上的那一头。
@MainActor
package protocol TrayBar: AnyObject {
    func size(narrow: Bool) -> CGSize
    /// 照 scene.place 摆好，紧挨在 window 上面；window 是 nil 就放到最前面。
    func show(above window: CGWindowID?)
    func hide()
    func close()
}

/// 真的：两扇没有边框的小窗。都不激活应用、不要键盘，所以系统设置还是最前面的那个；箭头那扇点得穿。
@MainActor
final class TrayPanels: TrayBar {
    private let scene: TrayScene
    let bar = TrayPanel(), pen = TrayPanel()
    /// 上次排好以后，系统设置上面挨着哪几扇。
    private var stack: [Int] = []

    init(_ scene: TrayScene) {
        self.scene = scene
        bar.title = scene.name
        bar.contentView = Host(rootView: AnyView(Looking { TrayView(scene) }))
        pen.contentView = Host(rootView: AnyView(Looking { TrayArrow(scene) }))
        pen.ignoresMouseEvents = true
    }

    func size(narrow: Bool) -> CGSize { TrayView.size(scene, narrow: narrow) }

    /// 两扇窗各开在哪儿，不碰先后。
    func arrange() {
        guard let place = scene.place else { return }
        move(bar, to: TrayView.frame(place))
        if let arrow = place.arrow { move(pen, to: arrow.frame) }
    }

    func show(above window: CGWindowID?) {
        arrange()
        if scene.place?.arrow == nil { pen.orderOut(nil) }
        guard let window else {
            if !bar.isVisible { bar.orderFrontRegardless() }
            return
        }
        // 他点了系统设置，它就跑到我们上面去了。先后没变过就别动，免得一直重排
        guard Self.over(window) != stack else { return }
        bar.order(.above, relativeTo: Int(window))
        if scene.place?.arrow != nil { pen.order(.above, relativeTo: Int(window)) } // 夹在中间：尾巴藏在浮条底下
        stack = Self.over(window)
    }

    /// 这扇窗上面的几扇，从近到远。
    private static func over(_ window: CGWindowID) -> [Int] {
        let rows = CGWindowListCopyWindowInfo([.optionOnScreenAboveWindow], window) as? [[String: Any]] ?? []
        return rows.reversed().prefix(4).compactMap { $0[kCGWindowNumber as String] as? Int }
    }

    func hide() {
        [bar, pen].forEach { $0.orderOut(nil) }
        stack = []
    }
    func close() { [bar, pen].forEach { $0.close() } }

    private func move(_ panel: NSPanel, to frame: CGRect) {
        if panel.frame.size != frame.size { panel.setFrame(frame, display: true) } else if panel.frame.origin != frame.origin { panel.setFrameOrigin(frame.origin) }
    }

    /// 应用没激活时，头一下点击也要算数。
    private final class Host: NSHostingView<AnyView> {
        required init(rootView: AnyView) {
            super.init(rootView: rootView)
            sizingOptions = []
        }
        required init?(coder: NSCoder) { fatalError("不从归档里读") }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    }
}

final class TrayPanel: NSPanel {
    init() {
        super.init(contentRect: CGRect(x: 0, y: 0, width: 10, height: 10), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        level = .normal
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        isMovable = false
        animationBehavior = .none
        sharingType = .none
        collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary, .ignoresCycle]
    }

    /// 键盘一直归系统设置。只用键盘的走引导窗口里的“在访达中显示”。
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}
