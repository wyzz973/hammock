// 拖动的做法改写自 DeepSeek Harness 的 PermissionGuide（MIT，许可声明在 driver/LICENSE.deepseek-harness）。
import AppKit
import SwiftUI

/// 盖在图标上的一层：按住一拖，拖出去的就是这个应用自己的文件。
struct DragHandle: NSViewRepresentable {
    let scene: TrayScene
    @Environment(\.appIcon) private var icon

    func makeNSView(context: Context) -> DragView { DragView(scene, icon: icon ?? NSWorkspace.shared.icon(forFile: scene.app.path)) }
    func updateNSView(_ view: DragView, context: Context) {}
}

final class DragView: NSView, NSDraggingSource {
    private let scene: TrayScene
    private let icon: NSImage

    init(_ scene: TrayScene, icon: NSImage) {
        self.scene = scene
        self.icon = icon
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel("\(scene.name) 图标")
        setAccessibilityHelp("拖到系统设置的列表中。按下可\(Wording.reveal)")
        toolTip = "拖到系统设置的列表中"
    }
    required init?(coder: NSCoder) { fatalError("不从归档里读") }

    // 系统设置还在最前面，头一下就得算数；拖的是图标，不是这条浮条
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    override func mouseDown(with event: NSEvent) {}
    override func mouseDragged(with event: NSEvent) {
        guard scene.stage != .dragging else { return }
        beginDraggingSession(with: [Self.item(scene.app, icon, bounds)], event: event, source: self)
    }
    override func accessibilityPerformPress() -> Bool {
        scene.reveal()
        return true
    }

    static func item(_ app: URL, _ icon: NSImage, _ frame: CGRect) -> NSDraggingItem {
        let item = NSDraggingItem(pasteboardWriter: app as NSURL)
        item.setDraggingFrame(frame, contents: icon)
        return item
    }

    func draggingSession(_ session: NSDraggingSession, willBeginAt screenPoint: NSPoint) { scene.began() }
    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) { scene.ended(!operation.isEmpty) }
    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation { .copy }
    func ignoreModifierKeys(for session: NSDraggingSession) -> Bool { true }
}
