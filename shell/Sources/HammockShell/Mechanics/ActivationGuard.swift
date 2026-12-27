import AppKit

/// 外壳从来不该是前台应用：面板都不激活应用，聆听时把键盘交给面板也不激活应用。
/// 实测从前台应用的进程里启动外壳、第一次摆出面板时，系统会顺手把外壳激活（前台从用户的应用换成外壳）。
/// 这里兜底：外壳被激活、又没有面板拿着键盘时，立刻把前台还给之前的应用；交还键盘时如果外壳还是前台，也还回去。
@MainActor final class ActivationGuard {
    static let shared = ActivationGuard()

    /// 最近一个不是外壳的前台应用。
    private var previous: NSRunningApplication?
    private var observers: [NSObjectProtocol] = []
    /// 交还过几次（召唤计时里报告）。
    private(set) var handBacks = 0
    /// 菜单开着。
    private var menuIsOpen = false

    func start() {
        guard observers.isEmpty else { return }
        if let front = NSWorkspace.shared.frontmostApplication, front != NSRunningApplication.current { previous = front }
        observers.append(NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
            MainActor.assumeIsolated {
                if app != NSRunningApplication.current { self?.previous = app }
            }
        })
        observers.append(NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                // 有面板拿着键盘（聆听、确认卡）、菜单开着时先不动，等交还键盘、菜单关上时再还：这时换前台会把菜单一起收掉。
                guard NSApp.keyWindow == nil, self?.menuIsOpen == false else { return }
                self?.handBack()
            }
        })
    }

    /// 弹菜单，关上才返回。弹菜单不该激活外壳；万一激活了，关上以后再还。
    func whileMenuIsOpen(_ show: () -> Void) {
        menuIsOpen = true
        show()
        menuIsOpen = false
        handBackIfActive()
    }

    /// 外壳是前台的话，把前台还给之前的应用。
    func handBackIfActive() {
        if NSApp.isActive { handBack() }
    }

    private func handBack() {
        handBacks += 1
        Log.info("外壳被系统激活了，把前台还给之前的应用")
        if let previous, !previous.isTerminated, previous.activate(from: .current, options: []) { return }
        NSApp.deactivate()
    }
}
