import AppCore
import AppKit
import AppUI
import os

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation, OnboardingLauncher, SettingsLauncher {
    private let product: Product
    private let paths: AppPaths
    private let environment: [String: String]
    private let reach: Reach
    private let place: Place
    private let firstRun: FirstRun.Store
    /// 第二份开起来时喊这一声，然后自己退出；开着的那份听见，就和又双击了它一次一样。名字不能换：装着的旧版本喊的也是它。
    private let flashNotice: Notification.Name

    private(set) lazy var onboarding = OnboardingWindow(service: settingsClient(), outside: reach.outside, record: firstRun, doors: reach.doors)
    private(set) lazy var settings = SettingsWindow(
        service: settingsClient(), outside: reach.outside, own: reach.own, launcher: self, updates: updates.available ? updates : nil,
        showLog: { [weak self] in self?.chose(.log) }, guideAgain: { [weak self] in self?.guideAgain() }, login: reach.login, doors: reach.doors)

    private var instance: SingleInstance?
    private var log: LogFile?
    private(set) var supervisor: Supervisor?
    private(set) var menu: StatusMenu?
    /// 主机这一次听在哪个端口：点击精度测试的页面从它那儿开。
    private var port: Int?
    private var activity: NSObjectProtocol?
    private lazy var updates = Updates(product: product, paths: paths, allowed: { [weak self] in await self?.mayCheckForUpdates() ?? false }, note: { [weak self] in self?.note($0) })
    private var updateTimer: Timer?
    /// 引导还没走完。
    private var guiding = false
    /// 放的地方用不了，正请他挪走。
    private var moving: Place.Reason?
    /// 主机还没起来时改的，等它起来再送。
    private var unsent: [ShellPref] = []
    /// 改名以前的那个应用后开起来了，正请他先退出：在那之前主机不起。
    private var yielding = false { didSet { refresh() } }
    private var watching: NSObjectProtocol?
    /// 引导里说了先不听、可没存进设置：主机起来先不开麦，到他在设置里再改了什么为止。看护在自己的队列上读它。
    private let quiet = OSAllocatedUnfairLock(initialState: false)
    /// 胶囊藏着：藏之前在不在听，外壳报什么就是什么。主机重起时带给它，胶囊不会自己又冒出来。看护在自己的队列上读它。
    private let hidden = OSAllocatedUnfairLock<Listening?>(initialState: nil)
    /// 主机没起来时点了“显示胶囊”：起来以后再对它说一声。
    private var summoned = false

    /// nil：主机还没起。
    private var status: Supervisor.Status? { didSet { refresh() } }
    private var voice: VoiceStatus? { didSet { refresh() } }
    /// 主机这一次用的设置：菜单上那一句要说得出是哪一家、模型接上没有。nil：还没问到。
    private var known: SettingsStatus? { didSet { refresh() } }
    private var looking: Task<Void, Never>?
    /// 主机这一回起来过没有。
    private var wasReady = false
    /// 主机手上有没有事。它掉了，事也就没了。
    private var busy = false

    init(product: Product, paths: AppPaths, environment: [String: String], reach: Reach) {
        self.product = product
        self.paths = paths
        self.environment = environment
        self.reach = reach
        place = Place.of(paths.app, home: paths.home)
        firstRun = FirstRun.Store(file: paths.firstRun)
        flashNotice = Notification.Name(product.identifier + ".flash")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        log = try? LogFile(directory: paths.logs, name: paths.logFile.lastPathComponent)
        NSApp.mainMenu = mainMenu(product.name)
        let opening = FirstRun.opening(firstRun.read(), place: place)
        // 这一份什么都不起，所以不占锁，也不管别的份开没开着：升级时常常是旧的还开着，就在安装映像里双击了新的
        if case .move(let why) = opening {
            putInMenuBar()
            askToMove(why)
            return
        }
        do {
            instance = try SingleInstance.acquire(lockFile: paths.lockFile, as: SingleInstance.Holder(version: product.version, path: paths.app.path))
            if instance == nil {
                note("已经有一份开着（\(SingleInstance.holder(of: paths.lockFile).map { "版本 \($0.version)，在 \($0.path)" } ?? "早先的版本")），这一份不开了")
                DistributedNotificationCenter.default().postNotificationName(flashNotice, object: nil, userInfo: nil, deliverImmediately: true)
                return reach.quit()
            }
        } catch {
            // 锁文件都建不了：照样开，总比双击了没反应好
            note("\(error)")
        }
        note("启动器开了，版本 \(product.version)，应用在 \(paths.app.path)")

        guard oldAppClosed() else { return reach.quit() }
        watching = reach.watchApps { [weak self] in self?.yieldToOldApp() }

        DistributedNotificationCenter.default().addObserver(self, selector: #selector(openedAgain), name: flashNotice, object: nil, suspensionBehavior: .deliverImmediately)
        // 没有窗口的应用会被系统放慢，看护的计时就不准了
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "看着主机进程")

        putInMenuBar()
        keep { try FirstRun.begin(opening, firstRun) }
        if case .onboarding(let resume) = opening {
            guiding = true
            refresh()
            onboarding.show(resume: resume, launcher: self)
        } else {
            startHost()
            watchForUpdates()
            if opening == .again { onboarding.show(resume: true, launcher: self) }
        }
    }

    private func putInMenuBar() { menu = StatusMenu(reach.statusItem(), name: product.name, canMove: place != .fine, optionHeld: reach.optionHeld) { [weak self] in self?.chose($0) } }

    /// 放的地方用不了：只说怎么挪，什么都不起。他挪好了、打开了那一份，这一份就自己退。
    func askToMove(_ why: Place.Reason) {
        note("放的地方用不了（\(why)），不起主机，请他先挪到“应用程序”文件夹")
        moving = why
        refresh()
        onboarding.showMove(why, launcher: self)
        _ = Task { [lock = paths.lockFile, quit = reach.quit] in
            try await SingleInstance.newHolder(of: lock)
            quit()
        }
    }

    /// 双击已经开着的那份（同一个位置）、开着窗时点程序坞里的图标，系统走这里。窗收进程序坞了的，让系统照常放出来。
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        guard sender.windows.contains(where: \.isMiniaturized) else {
            openedAgain()
            return false
        }
        showCapsule()
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        note("退出")
        guard let supervisor else { // 主机没起过，没有东西要收
            log?.flush()
            return .terminateNow
        }
        onboarding.close()
        settings.close()
        supervisor.stop {
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    self.log?.flush()
                    self.reach.gone()
                }
            }
        }
        return .terminateLater
    }

    /// 改名以前的那个应用不能和这一份一起开：会同时听、同时动鼠标。它开着就说清楚是哪一份，请他先退出，不替他关。
    /// 他退了就接着往下走，不用再点。false：他选了退出这一份。
    private func oldAppClosed() -> Bool {
        while let old = openOldApp() {
            note("“\(OldApp.name)”开着，请他先退出")
            let alert = NSAlert()
            alert.messageText = OldApp.waiting
            alert.informativeText = OldApp.howToQuit(version: old.version, path: old.path)
            alert.addButton(withTitle: "重试")
            alert.addButton(withTitle: "退出 \(product.name)")
            guard reach.ask(alert, { [weak self] in self?.openOldApp() == nil }) else { return false }
        }
        return true
    }

    /// 改名以前的那个应用开着的话，是哪个版本、在哪儿，问得到的都有；没开着是 nil。
    /// 锁和系统的名单都看：刚开起来时锁还没占上，要退时名单里先没了它。
    private func openOldApp() -> (version: String?, path: String?)? {
        let lock = paths.lockFile(of: OldApp.name), app = reach.oldApp(), held = SingleInstance.isHeld(lock)
        guard held || app != nil else { return nil }
        let holder = held ? SingleInstance.holder(of: lock) : nil
        return (holder?.version, holder?.path ?? app?.path)
    }

    /// 有应用开了或者退了。是改名以前的那个开起来了，就和一开始发现它开着一样：主机先停下，请他退出那一份；他退了，主机接着起。
    private func yieldToOldApp() {
        guard !yielding, openOldApp() != nil else { return }
        yielding = true
        if let supervisor {
            supervisor.stop()
            changed(.yielding)
        }
        // 菜单正开着的，等它收了再问。不能排进主队列：问话不完，主队列后面的就都堵着
        RunLoop.main.perform {
            MainActor.assumeIsolated {
                let closed = self.oldAppClosed()
                self.yielding = false
                guard closed else { return self.reach.quit() }
                self.supervisor?.start()
            }
        }
    }

    // MARK: 主机

    func startHost() {
        guard supervisor == nil, moving == nil else { return }
        let paths = paths, environment = environment, product = product, log = log, quiet = quiet, hidden = hidden
        let given = HostLaunch.inherited(environment)
        let dropped = environment.keys.filter { $0.hasPrefix("HAMMOCK_") && given[$0] == nil }.sorted()
        if !dropped.isEmpty { note("外面带进来的这几个变量没有给主机：\(dropped.joined(separator: " "))") }

        let supervisor = Supervisor(
            makeCommand: {
                let base = HostLaunch.basePort(environment: environment)
                guard let port = PortPicker.firstFree(from: base) else { throw NoFreePort(base: base) }
                let hush = quiet.withLock { $0 }
                log?.write("[app] 起主机，端口 \(port)\(hush ? "，先不开麦：他说了先不听，没存进设置" : "")")
                return HostLaunch.command(base: hush ? environment.merging(["HAMMOCK_VOICE_PROFILE": "off"]) { $1 } : environment, paths: paths, product: product, proxy: .current(), port: port, hidden: hidden.withLock { $0 })
            },
            isReady: { if case .listening = HostEvent.parse($0) { true } else { false } },
            isBusy: { if case .activity(let busy) = HostEvent.parse($0) { busy } else { nil } },
            onLine: { [weak self] _, line in
                let event = HostEvent.parse(line)
                switch event {
                case nil, .listening: log?.write(line)
                case .unknown(let type): log?.write("[app] 主机说了一句这一版不认识的（\(type)），没理")
                default: break
                }
                guard let event else { return }
                DispatchQueue.main.async { MainActor.assumeIsolated { self?.heard(event) } }
            },
            onStatus: { [weak self] status in
                log?.write("[app] \(status)")
                DispatchQueue.main.async { MainActor.assumeIsolated { self?.changed(status) } }
            })
        self.supervisor = supervisor
        if yielding { return changed(.yielding) } // 他退了旧的那个，再起
        status = .starting
        supervisor.start()
    }

    func startHost(quiet: Bool) {
        self.quiet.withLock { $0 = quiet }
        startHost()
    }

    func restartHost(quiet: Bool) {
        self.quiet.withLock { $0 = quiet }
        supervisor?.restart()
    }

    func restartHost() { restartHost(quiet: false) }

    /// 说的是什么不进日志。
    func say(_ words: String) -> Bool {
        guard status == .ready, !busy, let line = Saying.line(words) else { return false }
        return supervisor?.send(line) == true
    }

    func send(_ pref: ShellPref) {
        unsent.append(pref)
        if !guiding { startHost() }
        if status == .ready { sendPrefs() }
    }

    private func sendPrefs() { unsent.removeAll { supervisor?.send($0.line) == true } }

    func finishOnboarding() {
        guiding = false
        keep { try firstRun.update { ($0.state, $0.again) = (.finished, false) } }
        startHost()
        watchForUpdates()
    }

    /// 设置里的“重新运行设置向导”：跳过的、点过头的都重新问。主机接着跑，走到一半关了，也还算走完过的。
    /// 走到一半应用退了的不算关了，所以记一笔，下次打开接着走。
    private func guideAgain() {
        keep { try firstRun.update { ($0.skipped, $0.consent, $0.again) = ([], nil, $0.state == .finished) } }
        onboarding.show(resume: false, launcher: self)
    }

    /// 引导的记录记不下来，不耽误往下走：下次打开再推一遍，顶多多问他一次。
    private func keep(_ write: () throws -> Void) { do { try write() } catch { note("引导的记录没写成：\(error)") } }

    func revealForMoving() {
        // 被隔离着跑时眼前这个位置是临时的，原来放在哪儿系统不说：只能把“应用程序”打开，请他自己拖
        if place == .mustMove(.translocated) { reach.outside.open(URL(fileURLWithPath: "/Applications")) } else { reach.doors.reveal([paths.app]) }
    }

    var olderIsOpen: Bool { SingleInstance.isHeld(paths.lockFile) }

    private func changed(_ now: Supervisor.Status) {
        // 让着改名以前的那个应用才停的，不是要退出：它一退，主机就接着起
        let now = yielding && now == .stopped ? .yielding : now
        var status = now
        // 从没起来过、才试了几次的，还算正在启动：说“重新连接”，他会以为刚才连上过
        if case .waiting = status, !wasReady, !status.isDown { status = .starting }
        if status == .ready { wasReady = true } else { (voice, busy) = (nil, false) }
        self.status = status
        if status == .ready {
            sendPrefs()
            if summoned { summoned = !tell(capsuleHidden: false) }
            look()
        }
        onboarding.hostChanged(now) // 引导最后一屏自己分得清是头一回起，还是在再试
        settings.hostChanged(status)
    }

    /// 问一次现在的设置。改了设置主机都要重起，所以主机每起来一次问一次就够。
    private func look() {
        looking?.cancel()
        looking = Task {
            let settings = settingsClient()
            defer { settings.close() }
            if let now = try? await settings.status() { known = now }
        }
    }

    private func heard(_ event: HostEvent) {
        switch event {
        case .voice(let voice): self.voice = voice
        case .listening(let port): self.port = port
        case .open(let page): openSettings(page)
        case .capsule(let listening):
            hidden.withLock { $0 = listening }
            refresh()
        case .quit: reach.quit()
        case .activity(let busy): self.busy = busy
        case .done, .unknown: break
        }
        onboarding.hostSaid(event)
        settings.hostSaid(event)
    }

    // MARK: 新版本

    /// 引导走完了才叫：在那之前不往外发任何东西。
    private func watchForUpdates() {
        guard updates.available, updateTimer == nil else { return }
        updates.changed = { [weak self] in self?.showUpdate() }
        showUpdate()
        // 刚开的时候要紧的是把主机起来，过一会儿再看。一开就是好几天，所以隔一阵还要再叫一次；一天看几次由它自己管
        let timer = Timer(fire: .now + 60, interval: 3600, repeats: true) { [weak self] _ in MainActor.assumeIsolated { _ = Task { await self?.updates.look() } } }
        timer.tolerance = 600
        RunLoop.main.add(timer, forMode: .common)
        updateTimer = timer
    }

    private func showUpdate() { menu?.show(update: updates.found.map { .found($0.version) } ?? .check) }

    private func mayCheckForUpdates() async -> Bool {
        let settings = settingsClient()
        defer { settings.close() }
        do { return try await settings.status().settings.checkUpdates.using } catch {
            note("设置问不出来，这次不看有没有新版本：\(error)")
            return false
        }
    }

    /// 和设置命令说话。谁用谁拿一个，用完 close。
    private func settingsClient() -> SettingsClient {
        let paths = paths, environment = environment, product = product, log = log
        return SettingsClient(makeCommand: { HostLaunch.settingsCommand(base: environment, paths: paths, product: product, proxy: .current()) }, note: { log?.write("[app] \($0)") })
    }

    // MARK: 菜单

    private func refresh() {
        var model = MenuModel(host: yielding ? .yielding : status, voice: voice, settings: known, mustMove: moving != nil)
        model.hidden = hidden.withLock { $0 } != nil
        menu?.show(model)
    }

    /// 没走完引导的、放的地方还用不了的，先接着那一屏。回有没有这回事。
    private func backToGuide() -> Bool {
        if let moving { onboarding.showMove(moving, launcher: self) } else if guiding { onboarding.show(resume: true, launcher: self) } else { return false }
        return true
    }

    /// page 是 nil 就停在上次那一页。引导走到最后一步才起主机，在那之前要改什么都在引导里改。
    private func openSettings(_ page: SettingsPage? = nil) {
        if supervisor == nil, backToGuide() { return }
        settings.show(page)
    }

    /// 主菜单里的“关于”和“设置…”。
    @objc func showAbout(_ sender: Any?) { openSettings(.about) }
    @objc func showSettings(_ sender: Any?) { openSettings() }

    /// 设置还打不开的时候，那两项是灰的。
    func validateMenuItem(_ item: NSMenuItem) -> Bool { supervisor != nil || !(guiding || moving != nil) }

    /// 又打开了一次：双击、启动台、程序坞，或者开起了第二份。引导没走完的接着走；别的打开设置，藏着的胶囊也出来。
    @objc private func openedAgain() {
        if backToGuide() { return }
        showCapsule()
        openSettings()
    }

    private func showCapsule() {
        guard hidden.withLock({ $0 }) != nil else { return }
        // 先记成出来了：主机正好掉了，重起的那一份也不再藏着
        hidden.withLock { $0 = nil }
        refresh()
        summoned = !tell(capsuleHidden: false)
    }

    /// 藏不藏由外壳说了算，它照做了会报回来。没送到是 false。
    private func tell(capsuleHidden hidden: Bool) -> Bool { status == .ready && supervisor?.send(#"{"type":"capsule","hidden":\#(hidden)}"#) == true }

    private func chose(_ item: StatusMenu.Choice) {
        switch item {
        case .toggle(let action): _ = supervisor?.send(#"{"type":"voice","action":"\#(action.rawValue)"}"#)
        case .aim: if let port, let page = URL(string: "http://127.0.0.1:\(port)/aim.html") { reach.outside.open(page) }
        case .fix(.microphoneSettings): reach.outside.openPage(.microphone)
        case .fix(.onboarding), .fix(.move): _ = backToGuide()
        case .fix(.settings(let page)): openSettings(page)
        case .fix(.retry): supervisor?.restart(now: true)
        case .capsule(let hidden): if hidden { _ = tell(capsuleHidden: true) } else { showCapsule() }
        case .model: openSettings(.model)
        case .settings: openSettings()
        case .checkUpdates: settings.checkUpdates()
        case .log: reach.outside.open(paths.logFile)
        case .move: revealForMoving()
        case .update: if let page = updates.found?.page { reach.outside.open(page) }
        case .quit: reach.quit()
        }
    }

    private func note(_ text: String) { log?.write("[app] \(text)") }
}

/// 开着窗的时候在屏幕顶上。输入框里的 ⌘C、⌘V 也是从这里认的，没有它就粘贴不了。
@MainActor
func mainMenu(_ name: String) -> NSMenu {
    let app = NSMenu(title: name), edit = NSMenu(title: "编辑"), window = NSMenu(title: "窗口")
    app.addItem(withTitle: "关于 \(name)", action: #selector(AppDelegate.showAbout), keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(withTitle: "设置…", action: #selector(AppDelegate.showSettings), keyEquivalent: ",")
    app.addItem(.separator())
    app.addItem(withTitle: "隐藏 \(name)", action: #selector(NSApplication.hide), keyEquivalent: "h")
    app.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications), keyEquivalent: "h").keyEquivalentModifierMask = [.command, .option]
    app.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications), keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(withTitle: "退出 \(name)", action: #selector(NSApplication.terminate), keyEquivalent: "q")
    edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
    edit.addItem(.separator())
    edit.addItem(withTitle: "剪切", action: #selector(NSText.cut), keyEquivalent: "x")
    edit.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste), keyEquivalent: "v")
    edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll), keyEquivalent: "a")
    window.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize), keyEquivalent: "m")
    window.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose), keyEquivalent: "w")
    let menu = NSMenu()
    for submenu in [app, edit, window] { menu.setSubmenu(submenu, for: menu.addItem(withTitle: submenu.title, action: nil, keyEquivalent: "")) }
    return menu
}

private struct NoFreePort: Error, CustomStringConvertible {
    let base: Int
    var description: String { "从 \(base) 往后都没有空端口" }
}
