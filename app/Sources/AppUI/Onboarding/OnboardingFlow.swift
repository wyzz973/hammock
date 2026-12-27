import AppCore
import Foundation
import Observation
import SwiftUI

/// 引导走到哪一屏，左边的画面亮到哪儿。
///
/// 停在哪一步由 AppCore 的 FirstRun 算，这里只管把现状问齐了送进去，和每一步里该做的事。
/// 主机到最后一步才起，所以在那之前不开麦、也不往外发东西；麦克风只在语音那一步量一下声音大小。
@MainActor
@Observable
package final class OnboardingFlow {
    package enum Start { case guide(resume: Bool), move(Place.Reason) }

    package enum Screen: Hashable, CaseIterable {
        case welcome, think, hear, see, act, ready
        /// 放的地方用不了：只有这一屏。
        case move
    }

    package private(set) var screen: Screen
    /// 刚才是往回走的。
    package private(set) var returning = false
    /// 舞台上已经亮了的。
    package private(set) var given: Set<Gift> = []

    package let start: Start
    package let thinking: Thinking
    package let hearing: Hearing
    package let trying: Trying
    /// 带他去系统设置里给权限。
    package let granting: Granting
    let model: SettingsModel
    let outside: Outside
    @ObservationIgnored let doors: Doors
    @ObservationIgnored let launcher: any OnboardingLauncher
    @ObservationIgnored private let record: FirstRun.Store
    /// 关掉窗口、把窗口带到最前面。
    @ObservationIgnored var finish: () -> Void = {}
    @ObservationIgnored var front: () -> Void = {}
    /// 应用要退了，窗是跟着关的。
    @ObservationIgnored var quitting = false

    // 现状
    /// 都问齐了。
    package private(set) var known = false
    /// 他点了“开始设置”，在等现状问齐，或者正把以前的设置带过来。
    package private(set) var waiting = false
    /// 刚才没问出现状，正在再问。
    package private(set) var asking = false
    /// 最近一次问到的权限。
    package private(set) var permissions = Permissions(mic: .notAsked, control: .none, screenRecording: false)
    /// 刚才没问出来。
    package private(set) var unanswered = false
    private var skipped: Set<FirstRun.Step>
    private var agreed: Bool
    /// 走完过的人，正重新走一遍。
    @ObservationIgnored private let again: Bool

    // 欢迎
    /// 上次没走完、接着来的，这一屏上没有要他做的：问清楚还差哪几样就过去。
    package var resuming: Bool { if case .guide(resume: true) = start { !offered && !known } else { false } }
    /// 左边演一遍它怎么用。
    var showing: Bool { screen == .welcome && !resuming }
    /// 改名以前的设置能带过来，问过他带不带。
    package private(set) var offered = false
    /// 这会儿还有得带：带过来了的，回到这一屏不再问。
    package var offering: Bool { offered && !facts.has(.bring) }
    /// 他要带。没动过那一块就是要。
    package private(set) var bringing = true
    /// 刚才没带过来。
    package private(set) var unbrought = false
    /// 带是带了，有几份没带成：该跟他说的那一句。他看过了，点“继续”才往下走。
    package private(set) var leftOut: String?

    // 屏幕和控制
    /// 打开过系统设置了。
    package var opened: Bool { granting.permission != nil }
    package var tray: TrayGuide? { granting.tray }
    @ObservationIgnored private var watching: Task<Void, Never>?

    // 试一句
    /// 主机起来以后又给了权限。正跑着的那一份看不见，要换一份。
    @ObservationIgnored private var stale = false
    package var host: Supervisor.Status? { trying.host }
    package var voice: VoiceStatus? { trying.voice }
    package var busy: Bool { trying.busy }
    package var tried: Bool { trying.tried }

    package init(_ start: Start, model: SettingsModel, outside: Outside, launcher: any OnboardingLauncher, record: FirstRun.Store, doors: Doors) {
        self.start = start
        self.model = model
        self.outside = outside
        self.launcher = launcher
        self.record = record
        self.doors = doors
        let before = record.read()
        skipped = before?.skipped ?? []
        agreed = before?.consent != nil
        again = before?.state == .finished
        thinking = Thinking(model, doors)
        hearing = Hearing(model, doors)
        trying = Trying(launcher, doors.waits)
        granting = Granting(outside, doors)
        screen = if case .move = start { .move } else { .welcome }
        granting.front = { [weak self] in self?.front() }
        thinking.connected = { [weak self] in
            guard let self else { return }
            // 换了服务商，以前点过的头不算：就这么关了窗，下次打开还会问
            agreed = false
            if record.read()?.consent != nil { write { $0.consent = nil } }
            wake()
        }
        hearing.given = { [weak self] in
            guard let self else { return }
            permissions.mic = .granted
            stale = host != nil
            wake()
        }
        hearing.refused = { [weak self] in self?.watch(.microphone) }
    }

    // MARK: 走到哪一步

    /// 窗口出来了：把现状问齐。接着上次走的，问齐了直接去那一步。
    package func begin() async {
        guard case .guide = start, !known else { return }
        async let asked: Void = ask()
        await model.load()
        if step == .bring { advance() } // 先亮出来给他看，别的接着问
        await hearing.check()
        await asked
        guard !Task.isCancelled else { return }
        let onward = resuming || waiting
        known = true
        if onward { setOff() }
    }

    /// 欢迎那一屏的“开始设置”“继续”。
    package func go() {
        if waiting { return }
        if known { setOff() } else { waiting = true }
    }

    /// 勾上，或者去掉。
    package func bring(_ yes: Bool) {
        if !waiting, leftOut == nil { (bringing, unbrought) = (yes, false) }
    }

    /// 离开欢迎那一屏。问了他带不带的：要带的先带过来，带成了才走；不带的记下来，以后不再问。
    private func setOff() {
        guard offered, !facts.has(.bring) else { return advance() }
        guard bringing, leftOut == nil else { return skip(.bring) } // 没带成的那份还在原处，不记下来会一直问
        (waiting, unbrought) = (true, false)
        // 带过来以后会发给谁可能就变了，上次点过的头不算。先收回再带：正带着他关了窗，也不会漏
        agreed = false
        write { $0.consent = nil }
        model.start { [weak self] model in
            let brought = await model.bringOld()
            await self?.hearing.check() // 带过来的，说的可能是另一种话
            guard let self, !Task.isCancelled else { return }
            leftOut = brought ? model.status.flatMap(Wording.leftOut) : nil
            if brought, leftOut == nil { advance() } else { (waiting, unbrought) = (false, !brought) }
        }
    }

    /// 往下走：去头一个还没有、也没跳过的。
    package func advance() { go(to: step) }

    private var step: FirstRun.Step { FirstRun.step(facts, skipped: skipped) }

    /// 不听，只打字。
    var typing: Bool { model.status?.voice.mode == .off || hearing.quiet }

    private var facts: FirstRun.Facts {
        let status = model.status
        let voice: FirstRun.Facts.Voice = typing ? .off : status?.voice.mode == .live ? .live : .dictation(hearing.ear ?? .missing)
        return FirstRun.Facts(importable: status?.importable == true && !again, model: status?.handsReady == true, agreed: agreed, voice: voice, permissions: permissions)
    }

    private func go(to step: FirstRun.Step) {
        let next: Screen = switch step {
        case .bring: .welcome
        case .think: .think
        case .hear: .hear
        case .see: .see
        case .act: .act
        case .attempt: .ready
        }
        show(next)
    }

    private func show(_ next: Screen, returning back: Bool = false) {
        leave()
        (returning, screen) = (back, next)
        defer { wake() }
        switch next {
        case .think: thinking.enter()
        case .hear: hearing.enter()
        case .see, .act:
            let permission: Permission = next == .see ? .screenRecording : .control
            // 回来看的，给过了就等他点“继续”，不自己往下走
            if !back || !permissions.has(permission) { watch(permission) }
        case .ready: arrive()
        case .welcome:
            waiting = false // 手快先点了“开始设置”的，也让他看见了，自己再点一次
            if !back { offered = true }
        case .move: break
        }
    }

    // MARK: 返回

    /// 上一步是哪一屏；头一屏、请他挪走的那一屏没有。
    private var previous: Screen? {
        switch screen {
        case .welcome, .move: nil
        case .think: .welcome
        case .hear: .think
        case .see: .hear
        case .act: .see
        case .ready: .act
        }
    }

    /// 回上一步，没有上一步是 nil。这一步里又进去了一层的，先退出来。
    package var back: (() -> Void)? {
        switch screen {
        case .think where !thinking.listing && !thinking.held.isEmpty: { [thinking] in thinking.another(false) }
        case .hear where hearing.stage == .joining: { [hearing] in hearing.back() }
        default:
            previous.map { before in { [weak self] in
                // 回到模型那一屏的可能要换一家：会发给谁，走的时候再点一次头
                if before == .think { self?.agreed = false }
                self?.show(before, returning: true)
            } }
        }
    }

    /// 从这一屏走开：停下它还在做的。
    private func leave() {
        watching?.cancel()
        watching = nil
        granting.close()
        thinking.leave()
        hearing.leave()
        trying.leave()
    }

    /// 窗口关了。最后一屏上关的也算走完了：四样都说清楚了，主机也已经在跑。走完过、又重新走的，他自己关了就是不走了。
    func closed() {
        leave()
        switch screen {
        case .ready: launcher.finishOnboarding()
        case .move: break // 引导还没走
        default: if !quitting, record.read()?.again == true { write { $0.again = false } }
        }
    }

    /// 左边照现在有的亮起来。
    private func wake() {
        guard screen != .welcome, screen != .move else { return given = [] }
        given = Set(Gift.allCases.filter { gift in
            switch gift {
            case .think: thinking.settled || facts.has(.think)
            case .hear: facts.has(.hear) && !typing
            case .see: facts.has(.see)
            case .act: facts.has(.act)
            }
        })
    }

    private func write(_ change: (inout FirstRun.Record) -> Void) {
        // 记不下来也接着走：下次打开会从现状再推一遍，顶多多问他一次
        try? record.update(change)
    }

    // MARK: 模型

    /// 没问出现状，再问一次。
    package func retry() {
        asking = true
        model.start { [weak self] model in
            await model.load()
            self?.asking = false
            guard let self, model.status != nil else { return }
            await hearing.check()
            advance() // 接着上次走的，可能早就过了这一步
        }
    }

    /// 看过了会发给谁，点了头。
    package func agree() {
        agreed = true
        write { $0.consent = FirstRun.Record.Consent(at: .now) }
        advance()
    }

    // MARK: 跳过

    package func later() {
        switch screen {
        case .hear:
            model.start { [weak self] _ in
                await self?.hearing.mute()
                if let self, screen == .hear { skip(.hear) }
            }
        case .see: skip(.see)
        case .act: skip(.act)
        default: break
        }
    }

    private func skip(_ step: FirstRun.Step) {
        skipped.insert(step)
        write { $0.skipped = skipped }
        advance()
    }

    /// 从最后一屏回去，把跳过的补上。
    package func fetch(_ step: FirstRun.Step) {
        skipped.remove(step)
        write { $0.skipped = skipped }
        go(to: step)
    }

    /// 还缺哪几样，按先后。
    package var missing: [FirstRun.Step] {
        [.hear, .see, .act].filter { !facts.has($0) || $0 == .hear && typing }
    }

    // MARK: 屏幕、控制，和拒绝过的麦克风

    private func ask() async {
        let now = await outside.permissions()
        if let now { permissions = now }
        unanswered = now == nil
        // 麦克风这个进程里自己就看得见，刚点的“允许”也算
        let own = doors.microphone.allowed
        if unanswered || own == .granted { permissions.mic = own }
    }

    /// 只在这一屏、窗口开着的时候，隔一会儿问一次。给了就打勾、回来、自己往下走。
    private func watch(_ permission: Permission) {
        watching?.cancel()
        watching = Task { [weak self, waits = doors.waits] in
            while let self, !Task.isCancelled {
                await ask()
                if Task.isCancelled { return }
                if permissions.has(permission) { return await got(permission) }
                try? await Task.sleep(for: .seconds(waits.ask))
            }
        }
    }

    private func got(_ permission: Permission) async {
        // 他人在系统设置里：先带回来，再让左边亮，这一下他才看得见
        await granting.given()
        guard !Task.isCancelled else { return }
        if permission == .microphone { return hearing.listen() }
        skipped.remove(permission == .screenRecording ? .see : .act)
        stale = host != nil
        wake()
        try? await Task.sleep(for: .seconds(doors.waits.stay))
        if !Task.isCancelled { advance() }
    }

    /// 那一页在这个系统上叫什么、收不收拖动。
    package func page(_ permission: Permission) -> PermissionPage { outside.page(permission) }

    /// 打开系统设置的那一页，旁边浮一条告诉他怎么做。
    package func openSettings(_ permission: Permission) { granting.open(permission, now: permissions) }

    /// 用哪个麦克风跟着系统走，要换就去系统的“声音”里换。
    package func chooseMicrophone() { URL(string: "x-apple.systempreferences:com.apple.Sound-Settings.extension?input").map(outside.open) }

    /// 拖不了的：在访达里指给他看，他自己从加号里选。
    package func reveal() { doors.reveal([doors.app]) }

    // MARK: 试一句

    private func arrive() {
        if host == nil || stale { model.hostIsNew() }
        if host == nil { launcher.startHost(quiet: hearing.quiet) } else if stale { launcher.restartHost(quiet: hearing.quiet) }
        stale = false
    }

    package func hostChanged(_ status: Supervisor.Status) { trying.hostChanged(status) }
    package func hostSaid(_ event: HostEvent) { trying.hostSaid(event) }

    /// 完成。
    package func done() { finish() }

    package func move() { launcher.revealForMoving() }

    /// 右边换一整屏的时候变：大步骤换了，或者这一步里又进去一层。
    package var leaf: String {
        switch screen {
        case .welcome where resuming: "welcome.resuming"
        case .think where thinking.listing: "think.held"
        case .hear where hearing.stage == .joining: "hear.joining"
        default: "\(screen)"
        }
    }

    // MARK: 舞台上写什么

    /// 语音设好了，可这会儿没在听（没接麦克风、静音了、主机还没起来）：左边的麦克风先暗着。
    package var hushed: Bool {
        switch screen {
        case .hear: !hearing.hears
        case .ready: !trying.hears
        default: false
        }
    }

    /// 胶囊里的字，用的是 docs/dev/writing.md 里的状态词。
    package var caption: String {
        switch screen {
        case .welcome: "正在启动…"
        case .move: "未启动"
        case .think: !given.contains(.think) ? "未连接模型" : thinking.proven ? "已连接" : "已添加"
        case .hear: hearing.hears ? "正在聆听" : hearing.stage == .heard ? "未检测到麦克风" : permissions.mic == .granted ? "已静音" : "需要授权"
        case .see, .act: given.contains(screen == .see ? .see : .act) ? "已授权" : "需要授权"
        case .ready: readyCaption
        }
    }

    private var readyCaption: String {
        // 在做事、刚做好，比还缺什么要紧；主机没起来，说缺什么也没用
        switch trying.now {
        case .waking, .retrying, .restarting(dropped: false): return "正在启动…"
        case .restarting(dropped: true): return "正在重新连接…"
        case .down: return "启动失败"
        case .held: return "未启动"
        case .quitting: return "正在退出…"
        case .working: return "正在执行"
        case .done: return "已完成"
        case .unsaid: return "未发送"
        default: break
        }
        if missing.contains(where: { $0 != .hear }) { return "需要授权" }
        return switch trying.now {
        case .connecting: "正在连接…"
        case .listening: "正在聆听"
        case .muted: "已静音"
        case .typing: "语音已关闭"
        case .resting: "已暂停"
        default: "语音不可用"
        }
    }

    /// 说的是还缺什么、还不行：用浅一点的字。
    package var soft: Bool {
        switch screen {
        case .welcome, .move: true
        case .think: !given.contains(.think)
        case .hear: !hearing.hears
        case .see: !given.contains(.see)
        case .act: !given.contains(.act)
        case .ready:
            switch trying.now {
            case .working, .done: false
            case .listening: !missing.isEmpty
            default: true
            }
        }
    }

    package var level: Double? { screen == .hear ? hearing.level : nil }
}
