import AppCore
import AppKit
import AppUI

/// 启动器和两扇窗会碰到屏幕、碰到系统的，都从这里拿。测试换成假的：什么都不上屏，不问权限，也不真的退出。
@MainActor
struct Reach {
    /// 两扇窗要的，和它们各自要的。
    var outside: Outside
    var doors: Doors
    var own: SettingsOutside
    var login: LoginItem
    /// 菜单栏上的一格。
    var statusItem: () -> NSStatusItem?
    /// 这会儿 Option 按着没有。
    var optionHeld: () -> Bool
    /// 系统说改名以前的那个应用开着的话，它在哪儿；没开着是 nil。
    var oldApp: () -> URL?
    /// 有应用开了、退了，叫一声。拿着它回的这个，才一直叫。
    var watchApps: (@escaping @MainActor () -> Void) -> NSObjectProtocol?
    /// 拦在前面问一句。回他点的是不是头一个按钮；问着问着 over 了，不用他点，也当是。
    var ask: (NSAlert, _ over: @escaping @MainActor () -> Bool) -> Bool
    var quit: () -> Void
    /// 该收的都收干净了，可以退了。
    var gone: () -> Void

    static func live(_ product: Product) -> Reach {
        Reach(
            outside: .live(product), doors: .live(), own: .live, login: LoginItem(),
            statusItem: { NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength) },
            optionHeld: { NSEvent.modifierFlags.contains(.option) },
            oldApp: { NSWorkspace.shared.runningApplications.first { $0.bundleIdentifier == OldApp.identifier }?.bundleURL },
            // 只待在菜单栏的应用开起来，系统不发通知，得盯着开着的应用那份名单
            watchApps: { heard in
                NSWorkspace.shared.observe(\.runningApplications) { _, _ in RunLoop.main.perform(inModes: [.common]) { MainActor.assumeIsolated(heard) } }
            },
            ask: { alert, over in
                // 自己排的计时在问话的那一节里也走；从计时里收，只能用 abortModal
                let look = Timer(timeInterval: 0.5, repeats: true) { _ in MainActor.assumeIsolated { if over() { NSApp.abortModal() } } }
                RunLoop.main.add(look, forMode: .common)
                NSApp.activate(ignoringOtherApps: true)
                let answer = alert.runModal()
                look.invalidate()
                alert.window.orderOut(nil)
                return answer != .alertSecondButtonReturn
            },
            quit: { NSApp.terminate(nil) }, gone: { NSApp.reply(toApplicationShouldTerminate: true) })
    }
}
