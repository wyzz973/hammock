import AppKit
import SwiftUI

/// 引导和设置共用的窗口：大小固定，标题栏透明，录屏里看不见，关了就把里面整个拆掉。
package final class RoomWindow: NSWindow, NSWindowDelegate {
    package static let size = CGSize(width: 920, height: 600)

    package let keys = WindowKeys()
    private let clock = RoomClock()
    private var whenClosed: () -> Void = {}
    private var presented = false
    /// 让到一边时，原来在哪儿；没让开是 nil。
    private var home: CGRect?
    /// 少一点动画：让开和回来都直接切。
    private var calm: () -> Bool = { false }

    /// name：记住窗口位置用的名字。closed：窗口关了叫它。
    package convenience init(_ title: String, name: String, canMinimize: Bool, model: SettingsModel, look: Look? = nil, clock fixed: Clock? = nil, content: some View, closed: @escaping () -> Void) {
        Lettering.thin()
        let style: NSWindow.StyleMask = canMinimize ? [.titled, .closable, .miniaturizable, .fullSizeContentView] : [.titled, .closable, .fullSizeContentView]
        self.init(contentRect: CGRect(origin: .zero, size: Self.size), styleMask: style, backing: .buffered, defer: true)
        self.title = title
        identifier = NSUserInterfaceItemIdentifier(name)
        whenClosed = closed
        calm = { look?.calm ?? (NSWorkspace.shared.accessibilityDisplayShouldReduceMotion || model.status?.shell.reduceMotion == true) }
        // 密钥会填在这里面，不能被拍进画面，也不能被它自己看见
        sharingType = .none
        isReleasedWhenClosed = false
        titlebarAppearsTransparent = true
        titleVisibility = .hidden
        titlebarSeparatorStyle = .none
        // 空的工具栏：红绿灯往里挪，窗口的圆角也跟着大一号
        toolbar = NSToolbar(identifier: "\(name).bar")
        toolbarStyle = .unified
        isMovableByWindowBackground = true
        collectionBehavior = [.moveToActiveSpace, .fullScreenNone]
        tabbingMode = .disallowed
        backgroundColor = NSColor(name: nil) { NSColor(Tone.bg.color(dark: $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua)) }
        delegate = self
        if let fixed { clock.now = fixed }
        let host = NSHostingView(rootView: Room(clock: clock, keys: keys, model: model, look: look, content: content))
        host.sizingOptions = []
        contentView = host
        setFrame(CGRect(origin: .zero, size: Self.size), display: false)
        NotificationCenter.default.addObserver(self, selector: #selector(unhidden), name: NSApplication.didUnhideNotification, object: nil)
    }

    /// 摆到屏幕上。开着窗的时候应用进程序坞：他去系统设置里开开关，还要找得回来。
    func present() {
        let first = !isVisible && home == nil
        if first {
            setFrameAutosaveName(identifier?.rawValue ?? "")
            if !setFrameUsingName(frameAutosaveName) { center() }
        }
        presented = true
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        if isMiniaturized { deminiaturize(nil) }
        rise {
            makeKeyAndOrderFront(nil)
            orderFrontRegardless() // 他刚才点的是胶囊上的卡片、系统设置这些别的程序时，系统可能不让激活，窗就压在底下
        }
        if first { makeFirstResponder(nil) } // 刚打开谁都不占焦点，别一上来就有个圈；按 Tab 才走进去
    }

    // MARK: 让到一边

    /// 让到一边，别挡着它做事：往下沉一点、淡掉，再把整个应用藏起来，他刚才用的那个就回到最前面。程序坞里还有它，点一下也回来。
    func stepAside() {
        guard isVisible, home == nil else { return }
        home = frame
        if calm() { return vanish() }
        NSAnimationContext.runAnimationGroup {
            ($0.duration, $0.timingFunction) = (0.18, CAMediaTimingFunction(name: .easeIn))
            animator().alphaValue = 0
            animator().setFrame(frame.offsetBy(dx: 0, dy: -Self.sink), display: false)
        } completionHandler: { [weak self] in MainActor.assumeIsolated { self?.vanish() } }
    }

    private func vanish() {
        guard let home else { return } // 还没走完就又叫回来了
        orderOut(nil)
        setFrame(home, display: false)
        alphaValue = 1
        NSApp.hide(nil)
    }

    /// 让开以后回来。已经回来了的什么也不做；他正在用另一扇（从卡片上打开了设置），就排在它后面，不抢。
    func comeBack() {
        guard home != nil else { return }
        if let other = NSApp.keyWindow as? RoomWindow, other !== self { rise { order(.below, relativeTo: other.windowNumber) } } else { present() }
    }

    /// 他从程序坞、⌘Tab 里点了它。
    @objc private func unhidden() { comeBack() }

    private static let sink: CGFloat = 14

    /// 让开过的，从沉下去的地方浮回来；没让开的，直接 show。
    private func rise(_ show: () -> Void) {
        guard let there = home else { return show() }
        home = nil
        if NSApp.isHidden { NSApp.unhideWithoutActivation() } // 系统不让激活的时候，也得先露出来
        contentView?.layoutSubtreeIfNeeded() // 藏着的时候没有画：先换成现在的样子，别一回来还写着“在做了”
        let still = calm()
        if !still, !isVisible {
            alphaValue = 0
            setFrame(there.offsetBy(dx: 0, dy: -Self.sink), display: false)
        }
        show()
        NSAnimationContext.runAnimationGroup {
            ($0.duration, $0.timingFunction) = (still ? 0 : 0.34, CAMediaTimingFunction(name: .easeOut))
            animator().alphaValue = 1
            animator().setFrame(there, display: true)
        }
    }

    // MARK: 键盘

    package override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if event.modifierFlags.intersection([.command, .shift, .option, .control]) == .command, event.characters?.lowercased() == "w" {
            performClose(nil)
            return true
        }
        return super.performKeyEquivalent(with: event)
    }

    /// 走到这儿的键，里面没有人要：回车按往下走的那个，Esc 按取消；还没有谁占着焦点时，Tab 从头一个（⇧Tab 从末一个）开始。
    package override func keyDown(with event: NSEvent) {
        switch event.keyCode {
        case 48 where firstResponder === self:
            guard let contentView else { return }
            return event.modifierFlags.contains(.shift) ? selectKeyView(preceding: contentView) : selectKeyView(following: contentView)
        case 36, 76: if keys.press(.go) { return }
        case 53: if keys.press(.cancel) { return }
        default: break
        }
        super.keyDown(with: event)
    }

    /// 输入框里按 Esc 走这条路。
    package override func cancelOperation(_ sender: Any?) { keys.press(.cancel) }

    // MARK: 关窗、被挡住

    package func windowDidChangeOcclusionState(_ notification: Notification) { clock.seen(occlusionState.contains(.visible)) }
    package func windowDidMiniaturize(_ notification: Notification) { clock.seen(false) }

    package func windowWillClose(_ notification: Notification) {
        clock.seen(false)
        // 里面的动画、轮询、没做完的查询都挂在视图上，拆掉就都停了
        contentView = nil
        whenClosed()
        whenClosed = {}
        if presented, !NSApp.windows.contains(where: { $0 !== self && $0 is RoomWindow && $0.isVisible }) { NSApp.setActivationPolicy(.accessory) }
    }
}

/// 窗口看得见时走，看不见时停。
@MainActor
@Observable
final class RoomClock {
    var now = Clock.running
    func seen(_ visible: Bool) {
        if case .still = now { return }
        now = visible ? .running : .paused
    }
}

private struct Room<Content: View>: View {
    let clock: RoomClock
    let keys: WindowKeys
    let model: SettingsModel
    let look: Look?
    let content: Content

    var body: some View {
        Looking(fixed: look, calm: model.status?.shell.reduceMotion == true) { content.holdsSheets() }
            .frame(width: RoomWindow.size.width, height: RoomWindow.size.height)
            .ignoresSafeArea()
            .environment(\.windowKeys, keys)
            .environment(\.clock, clock.now)
    }
}
