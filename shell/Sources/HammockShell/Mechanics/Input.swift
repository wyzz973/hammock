import AppKit
import ShellCore

/// 判断一次输入是人按的还是别的进程合成的。驱动发出的事件在 eventSourceUserData 里带着标签（InputOriginRule.agentInputTag），
/// 也带着它自己的进程号；硬件事件的事件源进程号是 0。确认卡只认人按的（规格第 6 节）。
enum InputProvenance {
    static func origin(of event: NSEvent?) -> InputOrigin {
        guard let event, let cg = event.cgEvent else { return .unknown }
        return InputOriginRule.origin(sourcePID: cg.getIntegerValueField(.eventSourceUnixProcessID),
                                      userData: cg.getIntegerValueField(.eventSourceUserData))
    }

    /// 菜单里的一项是谁选的：选中它的那一下点击或按键。读屏直接按的没有对应的事件，手上的是更早的、不相干的一个；
    /// 它这会儿又正动着鼠标的话，就说不清是谁。
    static func ofPick(_ event: NSEvent?, agentIsMoving: Bool) -> InputOrigin {
        guard let event, [.leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .keyDown, .keyUp].contains(event.type) else {
            return agentIsMoving ? .unknown : .accessibility
        }
        return origin(of: event)
    }

    /// 是不是它自己发的（带着它的标签）。
    static func isAgent(_ event: NSEvent) -> Bool {
        event.cgEvent.map { InputOriginRule.isAgent(userData: $0.getIntegerValueField(.eventSourceUserData)) } ?? false
    }
}

/// 读屏播报（规格第 12 节）：开始、需要确认、暂停、停止、完成。
@MainActor enum Announcer {
    nonisolated(unsafe) static var muted = false
    static var last: (text: String, at: Double)?

    static func announce(_ text: String) {
        guard !muted, !text.isEmpty else { return }
        // 同一句话短时间内不重复。
        if let last, last.text == text, Clock.now - last.at < 0.5 { return }
        last = (text, Clock.now)
        Log.info("播报：\(text)")
        guard let app = NSApp else { return }
        NSAccessibility.post(element: app, notification: .announcementRequested, userInfo: [
            NSAccessibility.NotificationUserInfoKey.announcement: text,
            NSAccessibility.NotificationUserInfoKey.priority: NSAccessibilityPriorityLevel.high.rawValue,
        ])
    }
}
