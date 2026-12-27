import AppCore
import Observation

/// 最后一步“试一句”：主机怎么样了，替他说一句，做完了没有，这扇窗要不要先让开。
///
/// 点了一句，看清是哪一句以后窗口就让开，别挡着它做事；做完了，留一会儿给他看结果，再带着“已完成”回来。
/// 他自己开口说的不让：那几句话他正照着念。
@MainActor
@Observable
package final class Trying {
    /// 它现在怎么样。标题、左边胶囊里的字、底下那一行都照它写，三处不会各说各的。
    package enum Now: Equatable, Sendable {
        /// 主机头一回起。
        case waking
        /// 起了没起来，又在起。
        case retrying
        /// 好好的又重起。dropped：是它自己掉的。
        case restarting(dropped: Bool)
        /// 几回都没起来，隔一阵自己再试。
        case down
        /// 停着，等他退出改名以前的那个应用。
        case held
        case quitting
        /// 手上有事。yielding：是替他说的那一句，这扇窗要让开了。
        case working(yielding: Bool)
        /// 点的那句没说出去。
        case unsaid
        /// 刚做好一件。
        case done
        // 闲着，看麦克风
        case connecting, listening, muted, resting
        /// 他没开听，打字用。
        case typing
        case trouble(String?)
    }

    /// nil：主机还没起。
    package private(set) var host: Supervisor.Status?
    package private(set) var voice: VoiceStatus?
    package private(set) var busy = false
    /// 刚做好一件。亮几秒就收；麦克风一变、又有事了，也收。
    package private(set) var tried = false
    /// 正替他说的是哪一句：从点下去，到做完了、窗回来。
    package private(set) var saying: String?

    /// 手上有事，或者刚没事、还在等“做完了”那一声。
    private var working = false
    private var unsaid = false
    /// 窗让开了。
    private var away = false
    /// 主机起来过。
    private var woke = false
    /// 连着几回没起来。
    private var failures = 0

    /// 过一会儿要做的：没动静就当没说出去、让开、收尾、把“已完成”收掉。
    private enum Later { case miss, aside, end, fade }
    @ObservationIgnored private var later: [Later: Task<Void, Never>] = [:]
    /// 让到一边、再回来。
    @ObservationIgnored var aside: (_ away: Bool) -> Void = { _ in }
    @ObservationIgnored private let launcher: any OnboardingLauncher
    @ObservationIgnored private let waits: Waits

    init(_ launcher: any OnboardingLauncher, _ waits: Waits) {
        self.launcher = launcher
        self.waits = waits
    }

    package var now: Now {
        switch host {
        case .ready: break
        case .stopped: return .quitting
        case .yielding: return .held
        default: return failures >= 4 ? .down : woke ? .restarting(dropped: failures > 0) : failures > 0 ? .retrying : .waking
        }
        if working { return .working(yielding: saying != nil && !away) }
        if tried { return .done }
        if unsaid { return .unsaid }
        guard let voice else { return .connecting }
        guard voice.available else { return voice.reason == "disabled" ? .typing : .trouble(voice.code) }
        return switch voice.state {
        case "connecting": .connecting
        case "live": voice.muted ? .muted : .listening
        default: voice.reason == "error" ? .trouble(voice.code) : .resting
        }
    }

    /// 麦克风真的开着、听得见他。
    package var hears: Bool { host == .ready && voice?.available == true && voice?.state == "live" && voice?.muted == false }

    /// 说得出去：主机好了，手上没事。
    package var ready: Bool { host == .ready && !working }

    // MARK: 主机说的

    func hostChanged(_ status: Supervisor.Status) {
        host = status
        switch status {
        case .ready: (woke, failures) = (true, 0)
        case .waiting(_, let times): failures = times
        case .starting, .stopped, .yielding: break
        }
        guard status != .ready else { return }
        (voice, busy, tried, unsaid) = (nil, false, false, false)
        if working { over() }
    }

    func hostSaid(_ event: HostEvent) {
        switch event {
        case .voice(let now):
            if now != voice, !working { (tried, unsaid) = (false, false) }
            voice = now
        case .activity(let now):
            busy = now
            if now { begin() } else if working { over() }
        case .done:
            tried = true
            if !working { fade() } else if !busy { over() }
        default: break
        }
    }

    // MARK: 替他说一句

    package func say(_ words: String) {
        guard ready else { return }
        begin()
        guard launcher.say(words) else { return missed() }
        saying = words
        // 主机没收下是不吭声的（胶囊还没出来、手上正好有事）
        after(.miss, waits.answer) { if !$0.busy { $0.missed() } }
    }

    private func missed() {
        (working, saying, unsaid) = (false, nil, true)
        fade()
    }

    /// 手上有事了。
    private func begin() {
        drop(.miss, .end, .fade)
        (working, tried, unsaid) = (true, false, false)
        guard saying != nil, !away, later[.aside] == nil else { return }
        after(.aside, waits.beat) {
            guard $0.busy else { return }
            $0.away = true
            Aloud.say("正在执行，完成后返回此窗口")
            $0.aside(true)
        }
    }

    /// 手上没事了。“没事了”和“做完了”谁先到不一定，等一小会儿再一起看。
    private func over() {
        drop(.miss, .aside)
        after(.end, away ? waits.glance : waits.settle) {
            ($0.working, $0.saying) = (false, nil)
            if $0.away {
                $0.away = false
                $0.aside(false)
            }
            $0.fade()
        }
    }

    /// 做好了、没说出去：过几秒收掉。
    private func fade() { after(.fade, waits.proud) { ($0.tried, $0.unsaid) = (false, false) } }

    /// 走开了、关窗了。
    func leave() {
        drop(.miss, .aside, .end, .fade)
        (working, saying, tried, unsaid, away) = (busy, nil, false, false, false)
    }

    private func after(_ what: Later, _ seconds: Double, _ act: @escaping @MainActor (Trying) -> Void) {
        drop(what)
        later[what] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard let self, !Task.isCancelled else { return }
            later[what] = nil
            act(self)
        }
    }

    private func drop(_ all: Later...) { for what in all { later.removeValue(forKey: what)?.cancel() } }
}
