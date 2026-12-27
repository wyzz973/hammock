import AppCore
import AppKit

/// 引导要碰系统的几扇门：麦克风、这台 Mac 的听写、系统设置的窗口、贴在它旁边的浮条。带他给权限的那几扇，设置窗口也用。
/// 真的从系统来；测试和出图里全换成假的，所以整条路走完，既不开麦克风，也不往屏幕上摆东西。
@MainActor
package struct Doors {
    package var microphone: any Microphone
    package var dictation: any Dictation
    package var finder: any SettingsFinder
    package var bar: (TrayScene) -> any TrayBar
    /// 要拖进列表的那个文件：这个应用自己。
    package var app: URL
    /// 在访达里指给他看，一次能指同一个目录里的几个。
    package var reveal: ([URL]) -> Void
    /// 系统设置里配的代理。
    package var proxy: () -> SystemProxy
    /// 打开日志。
    package var log: () -> Void
    /// 退出，再自己打开。
    package var reopen: () -> Void
    /// 做事的时候让到一边（true），做完了回来（false）。
    package var aside: (RoomWindow, Bool) -> Void
    /// 放在桌面、“下载”这些地方的，录屏给了也得重新打开一次才认得出来（为什么见 PermissionProbe.run）。
    package var mustReopen: Bool
    package var waits: Waits

    package init(microphone: any Microphone, dictation: any Dictation, finder: any SettingsFinder, bar: @escaping (TrayScene) -> any TrayBar, app: URL,
                 reveal: @escaping ([URL]) -> Void, proxy: @escaping () -> SystemProxy, log: @escaping () -> Void, reopen: @escaping () -> Void, aside: @escaping (RoomWindow, Bool) -> Void, mustReopen: Bool = false, waits: Waits = Waits()) {
        self.microphone = microphone
        self.dictation = dictation
        self.finder = finder
        self.bar = bar
        self.app = app
        self.reveal = reveal
        self.proxy = proxy
        self.log = log
        self.reopen = reopen
        self.aside = aside
        self.mustReopen = mustReopen
        self.waits = waits
    }

    package static func live() -> Doors {
        let app = Bundle.main.bundleURL, home = FileManager.default.homeDirectoryForCurrentUser
        return Doors(microphone: SystemMicrophone(), dictation: SystemDictation(), finder: SystemSettingsFinder(), bar: { TrayPanels($0) }, app: app,
                     reveal: { NSWorkspace.shared.activateFileViewerSelecting($0) }, proxy: { .current() },
                     log: { NSWorkspace.shared.open(AppPaths(contents: app.appendingPathComponent("Contents"), home: home, name: Product(info: Bundle.main.infoDictionary ?? [:]).name).logFile) },
                     reopen: { if (try? Reopening.wait(for: getpid(), thenOpen: app)) != nil { NSApp.terminate(nil) } },
                     aside: { $1 ? $0.stepAside() : $0.comeBack() },
                     mustReopen: Place.of(app, home: home) != .fine)
    }
}

/// 退出再打开自己。同一时间只许开一份，所以要有人在外面等这一份走了再开。
enum Reopening {
    /// 起一个小脚本等着，自己接着就可以退出了。半分钟还没走掉的，就算了。
    @discardableResult static func wait(for pid: pid_t, thenOpen app: URL, with opener: String = "/usr/bin/open") throws -> Process {
        let waiter = Process()
        waiter.executableURL = URL(fileURLWithPath: "/bin/sh")
        waiter.arguments = ["-c", #"n=0; while kill -0 "$0" 2>/dev/null; do n=$((n+1)); [ $n -gt 300 ] && exit 1; sleep 0.1; done; exec "$1" "$2""#, "\(pid)", opener, app.path]
        try waiter.run()
        return waiter
    }
}

/// 几处“过一会儿”各是几秒。测试里都改得很短。
package struct Waits: Sendable {
    /// 隔多久问一次权限给了没有。
    package var ask = 1.2
    /// 浮条隔多久看一眼系统设置那扇窗还在不在。他正拖着它走的时候另外跟，不靠这个。
    package var look = 0.25
    /// 系统设置这么久还没出来，浮条先到屏幕底下等着。
    package var patience = 3.0
    /// 打的勾停多久再收。
    package var nod = 1.2
    /// “已授权”停多久，自己往下走。
    package var stay = 2.6
    /// 这么久没听见声音，提醒他一句。
    package var quiet = 7.0
    /// 替他说了一句，这么久还没动静，就当没说出去。
    package var answer = 3.0
    /// 开始做了，停多久再让开：让他看清是这一句。
    package var beat = 0.8
    /// 没事了，再等多久才算完：“做完了”那一声可能晚一点到。
    package var settle = 0.25
    /// 让开了的，做完以后留多久给他看结果，再回来。
    package var glance = 2.0
    /// “已完成”亮多久。
    package var proud = 6.0

    package init() {}
}
