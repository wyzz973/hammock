import AppKit
import Carbon.HIToolbox
import ShellCore

/// 把状态机、标准输入输出、面板机制和绘制层接起来。状态机是纯的，这里负责副作用：
/// 发消息、播报、计时器、点亮真鼠标的光、注册快捷键，以及每次状态变化后把场景交给绘制层。
@MainActor final class ShellController {
    private(set) var model = ShellModel()
    let reducer: ShellReducer
    private(set) var theme: Theme
    private let baseTheme: Theme
    let writer: LineWriter
    let bar: BarController
    let hub: OverlayHub
    private(set) var settings: ShellSettings
    /// 设置存在哪；nil 是不存（演示、回放、量延迟）。
    let settingsFile: URL?
    private var timers: [TimerID: DispatchWorkItem] = [:]
    private var lastScene: BarScene?
    private var lastHello: [UInt32]?
    private var liveTimer: Timer?
    private var hotkey: Shortcut
    /// 召唤延迟的测量：按键时间 → 处理 → 提交到渲染 → 第一帧上屏。
    private(set) var summonSamples: [SummonSample] = []
    var onSceneKindChanged: ((BarScene.Kind) -> Void)?
    var onSummonSample: ((SummonSample) -> Void)?
    /// 日志里说一声。测试用。
    var warn: (String) -> Void = Log.warn

    struct SummonSample {
        var eventTime: Double
        var handled: Double
        var committed: Double
        var displayed: Double?
        /// 各段用时（秒）：准备输入框、归约和渲染、拿键盘、提交事务。
        var phases: [Double] = []

        var toCommit: Double { committed - eventTime }
        var toDisplay: Double? { displayed.map { $0 - eventTime } }
    }

    /// `hidden`：上一个外壳没了的时候胶囊藏着，这一个接着藏。`hasSettings`：有没有设置窗口可开（由启动器起的才有）。
    init(settings: ShellSettings, theme base: Theme, behavior: Behavior = .standard, writer: LineWriter, settingsFile: URL?,
         hidden: Bool = false, hasSettings: Bool = true) {
        self.settings = settings
        self.settingsFile = settingsFile
        self.writer = writer
        reducer = ShellReducer(behavior: behavior)
        baseTheme = base
        SystemPreferences.shared.chosenReduceMotion = settings.reduceMotion
        theme = SystemPreferences.shared.theme(from: base)
        hotkey = settings.shortcut
        bar = BarController(theme: theme, anchor: settings.anchor)
        hub = OverlayHub(theme: theme)
        OverlayHub.shared = hub
        OverlayHub.bar = bar
        model.hotkey = hotkey
        model.hidden = hidden
        model.hasSettings = hasSettings
        wire()
    }

    // MARK: 启动

    func start(registerHotkeys: Bool) {
        SystemPreferences.shared.start()
        SystemPreferences.shared.onChange = { [weak self] in self?.preferencesChanged() }
        preferencesChanged()
        hub.rebuild()
        bar.place(on: screenUnderMouse())
        bar.startMouseTracking()
        render(transition: .appear)
        sendHelloIfChanged()
        ownsHotkey = registerHotkeys
        if registerHotkeys { registerSummon(hotkey, checkConflicts: true) }
    }

    /// 鼠标所在的那块屏幕（规格第 4 节：召唤那一刻鼠标所在的屏幕）。
    private func screenUnderMouse() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { $0.frame.contains(mouse) } ?? NSScreen.main
    }

    private func wire() {
        bar.onAction = { [weak self] action, origin in
            guard let self else { return }
            if action == .summon {
                self.summon(eventTime: Clock.now)
            } else if action == .submitIntent, self.model.capsuleClick == .openReply {
                // 它在等你回答、你还没打字：点开始钮也是“我要接着说”
                self.summon(eventTime: Clock.now)
            } else {
                self.dispatch(.action(action, origin: origin, at: Clock.now))
            }
        }
        bar.onInputChanged = { [weak self] text in self?.dispatch(.inputChanged(text)) }
        bar.onSubmit = { [weak self] in self?.dispatch(.submit(at: Clock.now)) }
        bar.onCancel = { [weak self] in self?.dispatch(.cancel(at: Clock.now)) }
        bar.onToggleMode = { [weak self] in self?.dispatch(.toggleMode) }
        bar.onFocusLost = { [weak self] in
            // 用户点了别的地方：聆听时没打字就收起，打了字就留着（点回来接着打，esc 取消）；别的情况把键盘交还。
            guard let self else { return }
            if let l = self.model.listening, l.summonedLocally {
                if l.typed.isEmpty { self.dispatch(.cancel(at: Clock.now)) }
            } else {
                self.dispatch(.releaseFocus)
            }
        }
        bar.onReleaseFocus = { [weak self] in self?.dispatch(.releaseFocus) }
        bar.onMenu = { [weak self] origin in self?.dispatch(.openMenu(origin: origin, at: Clock.now)) }
        bar.onCommand = { [weak self] command, origin in self?.dispatch(.command(command, origin: origin, at: Clock.now)) }
        bar.onBackgroundClick = { [weak self] in
            guard let self else { return }
            switch self.model.capsuleClick {
            case .focusInput:
                self.bar.setKeyboardFocus(true, focusInput: true, force: true)
            case .openReply:
                // 它说完话在等你回答：点一下胶囊就打开输入、拿到键盘，和按召唤键一样
                self.summon(eventTime: Clock.now)
            case .grantKeyboard:
                self.dispatch(.focusCapsule(at: Clock.now))
            }
        }
        bar.onAnchorChanged = { [weak self] anchor in
            guard let self else { return }
            self.settings.anchor = anchor
            self.saveSettings()
        }
        MotionPreference.reduced = { SystemPreferences.shared.reduceMotion }
        hub.ambient.onPanelsChanged = { [weak self] in self?.sendHelloIfChanged() }
        hub.ink.onPanelsChanged = { [weak self] in self?.sendHelloIfChanged() }
        hub.glow.onPanelsChanged = { [weak self] in self?.sendHelloIfChanged() }
        hub.ink.occupied = { [weak self] in
            let geometry = DesktopGeometry(primaryHeight: NSScreen.primaryHeight)
            return self?.bar.footprint.map(geometry.quartz(fromAppKit:)) ?? []
        }
        bar.onMouseMoved = { [weak self] byAgent in self?.hub.glow.mouseMoved(byAgent: byAgent) }
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { ShellApp.controller?.bar.screensChanged() }
        }
    }

    private func saveSettings() {
        if let settingsFile { settings.save(to: settingsFile) }
    }

    /// 设置窗口改了召唤键、动画（prefs）：当场换上，存好。没变的不动。
    private func take(_ prefs: PrefsMessage) {
        let before = settings
        settings.take(prefs)
        if settings.shortcut != before.shortcut, !changeSummon(to: settings.shortcut) { settings.hotkey = before.hotkey }
        if settings.reduceMotion != before.reduceMotion {
            SystemPreferences.shared.chosenReduceMotion = settings.reduceMotion
            preferencesChanged()
        }
        if settings != before { saveSettings() }
    }

    private func preferencesChanged() {
        theme = SystemPreferences.shared.theme(from: baseTheme)
        bar.setTheme(theme)
        bar.setReducedMotion(SystemPreferences.shared.reduceMotion)
        hub.ambient.theme = theme
        hub.ink.theme = theme
        hub.glow.theme = theme
    }

    // MARK: hello

    /// 外壳自己的全部窗口编号。驱动截图时按它排除外壳的窗口（规格第 13 节）。
    var ownWindowNumbers: [UInt32] {
        Array(Set(bar.windowNumbers + hub.panelNumbers)).sorted()
    }

    func sendHelloIfChanged() {
        let ids = ownWindowNumbers
        guard ids != lastHello else { return }
        lastHello = ids
        writer.send(.hello(pid: ProcessInfo.processInfo.processIdentifier, windowIds: ids))
    }

    // MARK: 召唤

    /// 这次运行占不占全局的召唤键（演示、回放和 --no-hotkey 不占）。
    var ownsHotkey = false
    /// 向系统登记召唤键。测试换成自己的，不占用户的键。
    lazy var claimHotkey: (Shortcut) -> OSStatus = { [weak self] shortcut in
        HotkeyCenter.shared.register(.summon, shortcut, action: { time in self?.summonPressed(at: time) }, released: { _ in self?.summonReleased() })
    }

    /// 换召唤键，和启动时走一条路：有冲突就出那张提示卡。新的登记不上就接着用原来的，不能换完哪个都按不了；返回换成了没有。
    private func changeSummon(to shortcut: Shortcut) -> Bool {
        let current = hotkey
        dispatch(.hotkeyConflict(nil, at: Clock.now))
        if !ownsHotkey {
            hotkey = shortcut
            dispatch(.hotkeyApplied(shortcut))
            return true
        }
        guard registerSummon(shortcut, checkConflicts: true) else {
            registerSummon(current, checkConflicts: false)
            return false
        }
        Announcer.announce(Copy.hotkeyChanged(shortcut.spoken))
        return true
    }

    /// 返回登记上了没有。
    @discardableResult func registerSummon(_ shortcut: Shortcut, checkConflicts: Bool) -> Bool {
        let status = claimHotkey(shortcut)
        let registered = status == noErr
        if !registered { Log.warn("召唤键 \(shortcut.display) 注册失败（状态 \(status)）") } else { Log.info("召唤键 \(shortcut.display) 注册好了") }
        hotkey = shortcut
        dispatch(.hotkeyApplied(shortcut, works: registered))
        guard checkConflicts else { return registered }
        let conflicts = HotkeyCenter.shared.conflicts(for: shortcut, registrationStatus: status)
        guard !conflicts.isEmpty else { return registered }
        let suggestion = HotkeyCenter.shared.suggestion(avoiding: shortcut)
        Log.warn("召唤键 \(shortcut.display) 有冲突：\(conflicts.map(\.message).joined(separator: "；"))")
        dispatch(.hotkeyConflict(HotkeyNotice(shortcut: shortcut.display, reasons: conflicts.map(\.message), suggestion: suggestion?.display,
                                              suggestionConfig: suggestion?.configString), at: Clock.now))
        return registered
    }

    // MARK: 按住召唤键

    /// 按住召唤键 0.35 秒开始对话（规格第 10 节）。按下照旧立刻召唤，召唤的延迟不变；到点时键还按着才开始。
    private var hold = SummonHold()
    private var holdWork: DispatchWorkItem?

    private func summonPressed(at time: Double) {
        summon(eventTime: time)
        let generation = hold.press(at: time)
        holdWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated { self?.summonHeld(generation) }
        }
        holdWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, time + reducer.behavior.summonHold - Clock.now), execute: work)
    }

    private func summonReleased() {
        hold.release()
        holdWork?.cancel()
        holdWork = nil
    }

    private func summonHeld(_ generation: Int) {
        holdWork = nil
        // 松开的消息万一丢了：修饰键也松开了就不算按住，不能因此误开麦克风。
        guard hold.fire(generation: generation, at: Clock.now, hold: reducer.behavior.summonHold, modifiersHeld: HotkeyCenter.modifiersHeld(hotkey)) else { return }
        guard model.voice.available, !model.voice.isOpen else { return }
        Log.info("按住召唤键 \(reducer.behavior.summonHold) 秒：开始对话")
        dispatch(.action(.startVoice, origin: .physical, at: Clock.now))
    }

    /// 按下召唤键。先让胶囊出来（不等模型、不等网络），再拿键盘。
    func summon(eventTime: Double) {
        let handled = Clock.now
        let wasListening = model.listening?.summonedLocally == true
        if !wasListening {
            // 胶囊出现在召唤那一刻鼠标所在的屏幕上；任务进行中不换屏（规格第 4 节）。
            if !model.displayedSession.isTaskActive { bar.moveToMouseScreen() }
            // 新的一次召唤清空输入框；开始对话时还没发出去的字接着打（状态机会把它放进这次的输入）。
            bar.setInputText(model.voice.draft ?? "")
        }
        let prepared = Clock.now
        deferringFocus = true
        dispatch(.summon(at: handled))
        deferringFocus = false
        let rendered = Clock.now
        // 先把胶囊这一帧交出去，再拿键盘：让输入框成为第一响应者要和输入法服务通信，放在第一帧之后。
        // 人按下召唤键到开始打字远不止这几毫秒，按键不会落到别处。
        CATransaction.flush()
        let committed = Clock.now
        let opened = model.listening?.summonedLocally == true
        let index = summonSamples.count
        if opened {
            // 第一帧上屏的时间：提交之后的第一次刷新回调给出的目标时间。紧跟着提交挂上，免得拿键盘的时间把它推到下一帧。
            var sample = SummonSample(eventTime: eventTime, handled: handled, committed: committed, displayed: nil)
            sample.phases = [prepared - handled, rendered - prepared, committed - rendered]
            summonSamples.append(sample)
            FirstFrame.observe(on: bar.root) { [weak self] displayed in
                guard let self, index < self.summonSamples.count else { return }
                self.summonSamples[index].displayed = displayed
                self.onSummonSample?(self.summonSamples[index])
            }
        }
        if model.wantsKeyboard {
            bar.setKeyboardFocus(true, focusInput: opened && model.confirm == nil, force: true)
        } else {
            bar.setKeyboardFocus(false, focusInput: false)
        }
        guard opened else { return }
        summonSamples[index].phases.append(Clock.now - committed)
    }

    // MARK: 消息

    /// 标准输入的一行。不合 contract 的行写到标准错误，不影响后面的行。
    func handle(line: String) {
        switch InboundParser.parse(line: line) {
        case .success(let message):
            receive(message)
        case .failure:
            // 不写原文，也不写哪儿不对：里面可能是他说的话。
            let type = JSONValue.parse(line)?["type"]?.stringValue.flatMap { $0.wholeMatch(of: /[a-z_]{1,32}/) == nil ? nil : $0 }
            warn("看不懂主机的一行（\(type ?? "说不出是哪一种")，\(line.utf8.count) 字节）")
        }
    }

    /// 主机的一条消息（标准输入来的，或者回放脚本里的）。
    func receive(_ message: InboundMessage) {
        if case .voiceLevel(let input, let output) = message {
            // 每秒最多 30 条，只驱动光珠和音量弧的动画：不进状态机，不重新排版，也不记日志。
            bar.setVoiceLevel(input: input, output: output)
            return
        }
        Log.info("收到 \(message.typeName)")
        dispatch(.inbound(message, at: Clock.now))
    }

    func dispatch(_ event: ShellEvent) {
        let effects = reducer.reduce(&model, event)
        apply(effects)
        render()
    }

    private func apply(_ effects: [ShellEffect]) {
        for effect in effects {
            switch effect {
            case .send(let message):
                writer.send(message)
            case .announce(let text):
                Announcer.announce(text)
            case .schedule(let id, let at):
                schedule(id, at: at)
            case .cancel(let id):
                timers.removeValue(forKey: id)?.cancel()
            case .glow(let pointer):
                // 先让路再点亮：它最快 40 毫秒就按下了。
                bar.makeWay(for: DesktopGeometry(primaryHeight: NSScreen.primaryHeight).appKit(fromQuartz: pointer.area))
                hub.ink.makeWay(for: pointer.area)
                hub.glow.begin(pointer)
            case .glowOff:
                hub.glow.end()
                bar.handsOff()
            case .place(let place):
                bar.go(to: place)
            case .applyHotkey(let config):
                guard let shortcut = Shortcut(parsing: config) else { continue }
                registerSummon(shortcut, checkConflicts: false)
                settings.hotkey = config
                saveSettings()
                Announcer.announce(Copy.hotkeyChanged(shortcut.spoken))
            case .log(let text):
                Log.warn(text)
            case .openMicrophoneSettings:
                // 只在用户点了“打开系统设置”时走到这里。
                if let url = URL(string: VoiceLinks.microphoneSettings) { NSWorkspace.shared.open(url) }
            case .applyPrefs(let prefs):
                take(prefs)
            case .showMenu(let menu):
                bar.showMenu(menu)
            case .openInput:
                summon(eventTime: Clock.now)
            }
        }
    }

    private func schedule(_ id: TimerID, at: Double) {
        timers.removeValue(forKey: id)?.cancel()
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.timers[id] = nil
                self.dispatch(.timer(id, at: max(at, Clock.now)))
            }
        }
        timers[id] = work
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, at - Clock.now), execute: work)
    }

    // MARK: 显示

    /// 把状态机的结果交给绘制层和覆盖层。
    func render(transition requested: BarTransition? = nil) {
        let now = Clock.now
        let scene = BarSceneBuilder.build(model, now: now, behavior: reducer.behavior)
        if !model.isShown {
            // 就照现在的样子淡没。
            bar.leave()
        } else if scene != lastScene || bar.stage.isAway {
            let transition: BarTransition
            if let requested {
                transition = requested
            } else if let last = lastScene, last.kind == scene.kind, bar.renderer.capsuleSize(for: last) == bar.renderer.capsuleSize(for: scene) {
                transition = .none
            } else {
                transition = .morph
            }
            if lastScene?.kind != scene.kind {
                Log.info("胶囊：\(scene.kind.rawValue)")
                onSceneKindChanged?(scene.kind)
            }
            if bar.stage.isAway { bar.comeBack(scene) } else { bar.show(scene, transition: transition) }
            lastScene = scene
        }
        if !deferringFocus {
            bar.setKeyboardFocus(model.wantsKeyboard, focusInput: model.listening?.summonedLocally == true && model.confirm == nil)
        }
        hub.ink.update(model.ink.entries)
        bar.showCaption(model.caption, interval: reducer.behavior.captionCharInterval)
        updateAmbient(scene)
        prewarmSummon()
        updateLiveRefresh(scene)
    }

    /// 确认卡的倒计时一直在走，每秒刷新几十次场景。
    private func updateLiveRefresh(_ scene: BarScene) {
        let live = scene.kind == .confirming && (model.confirm?.isPending ?? false)
        if live, liveTimer == nil {
            let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { _ in
                MainActor.assumeIsolated { ShellApp.controller?.render() }
            }
            // 菜单开着的时候细条也接着走。
            RunLoop.main.add(timer, forMode: .common)
            liveTimer = timer
        } else if !live, let timer = liveTimer {
            timer.invalidate()
            liveTimer = nil
        }
    }

    /// 召唤时先交第一帧、再拿键盘：这期间 render() 不碰键盘。
    private var deferringFocus = false

    /// 召唤之后的那一帧提前画好：在模型的副本上走一遍“召唤”（归约是纯函数），得到召唤后的场景，空闲时画进缓存。
    private var prewarmedScene: BarScene?
    private func prewarmSummon() {
        guard model.listening == nil, model.confirm == nil else { return }
        var probe = model
        _ = reducer.reduce(&probe, .summon(at: Clock.now))
        guard probe.listening != nil else { return }
        let scene = BarSceneBuilder.build(probe, now: Clock.now, behavior: reducer.behavior)
        guard scene != prewarmedScene else { return }
        prewarmedScene = scene
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.bar.prewarm(scene) }
        }
    }

    /// 屏幕边缘流光：执行期间冷色呼吸，等你确认时暖色；开始执行和完成时各亮一次。
    /// 边说边做时胶囊一直是对话条，流光照样从开始干活亮到做完。
    private var lastAmbient: AmbientMode = .off
    private var lastFinished = false
    private func updateAmbient(_ scene: BarScene) {
        let mode: AmbientMode
        if model.confirm?.isPending == true {
            mode = .warm
        } else if scene.isWorking {
            mode = .cool
        } else {
            mode = .off
        }
        // 只有它干活的那块屏亮，动手期间一直淡淡的。
        let only = workScreen?.frame
        if mode != lastAmbient || only != lastWorkScreen {
            let starts = mode == .cool && lastAmbient == .off
            hub.ambient.apply(mode, only: only)
            if starts { hub.ambient.flash() }
            lastAmbient = mode
            lastWorkScreen = only
        }
        if scene.isFinished, !lastFinished { hub.ambient.flash() }
        lastFinished = scene.isFinished
        // 它在看屏幕时，胶囊所在的那块屏幕四边一圈很淡的静止流光；动手时以更亮的那一档为准，做完回到淡的这一档。
        let watching = model.voice.watching ? bar.currentScreen?.frame : nil
        if watching != lastWatching {
            lastWatching = watching
            hub.ambient.setWatching(screenFrame: watching)
        }
    }
    private var lastWatching: CGRect?
    private var lastWorkScreen: CGRect?

    /// 它在哪块屏上干活：会话说的那块；没说就是胶囊所在的那块。
    private var workScreen: NSScreen? {
        NSScreen.screens.first { $0.displayNumber != nil && $0.displayNumber == model.display } ?? bar.currentScreen
    }

    /// 主机断开（标准输入结束）：收起所有覆盖层，退出。
    func shutdown() {
        hub.hideAll()
        bar.setKeyboardFocus(false, focusInput: false)
        HotkeyCenter.shared.unregister(.summon)
    }
}

/// 量“第一帧上屏”：提交之后，下一次显示器刷新回调的目标时间就是这批改动出现在屏幕上的时间。
@MainActor final class FirstFrame: NSObject {
    private static var pending: [FirstFrame] = []
    private var link: CADisplayLink?
    private let done: (Double) -> Void

    private init(done: @escaping (Double) -> Void) {
        self.done = done
    }

    static func observe(on view: NSView, _ done: @escaping (Double) -> Void) {
        let observer = FirstFrame(done: done)
        let link = view.displayLink(target: observer, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
        observer.link = link
        pending.append(observer)
    }

    @objc private func tick(_ link: CADisplayLink) {
        link.invalidate()
        self.link = nil
        // CACurrentMediaTime 和开机以来的秒数同一个基准（都来自 mach 时间）。
        done(link.targetTimestamp - CACurrentMediaTime() + Clock.now)
        Self.pending.removeAll { $0 === self }
    }
}

/// 全局入口：事件监听和计时器的回调不能直接捕获 MainActor 上的对象，通过这里找到控制器。
@MainActor enum ShellApp {
    static var controller: ShellController?
}
