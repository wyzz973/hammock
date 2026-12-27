import Darwin
import Foundation

/// 看着主机进程：起它、掉了等一会儿重起、改了设置换一个新的、停的时候收干净。
///
/// 主机自己又会起外壳和音频进程，它们和主机在同一个进程组里。主机无论怎么没的，
/// 都先把这一组剩下的清掉，再说别的：胶囊不能没人管地留在屏幕上，麦克风也不能还开着。
/// （驱动不在这一组：它由系统代为启动，主机一断开它自己就退出。）
///
/// 所有状态都只在 queue 上读写；回调也在 queue 上。
public final class Supervisor: @unchecked Sendable {
    public enum Status: Equatable, Sendable {
        case starting
        /// 主机报了“我在听这个端口”。
        case ready
        /// 掉了，等这么多秒后重起；failures 是连着失败的次数。
        case waiting(TimeInterval, failures: Int)
        case stopped
        /// 停着，等他退出改名以前的那个应用。看护自己不报这一种，是启动器说的。
        case yielding

        /// 连着几次都没起来。偶尔掉一次自己就重起了，不算。
        public var isDown: Bool { if case .waiting(_, let failures) = self { failures >= 4 } else { false } }
    }

    public struct Options: Sendable {
        public var backoff = Backoff.standard
        /// 就绪之后撑过这么久才算稳定，下次掉了从最短的等待重新算起。
        public var stableAfter: TimeInterval = 60
        /// 起来之后这么久还没就绪，当作卡死，收掉重来。
        public var readyTimeout: TimeInterval = 60
        /// 停的时候先好好说，等这么久还不走就强行结束。
        public var termGrace: TimeInterval = 6
        /// 主机没了以后，给它留下的孩子这么久自己退出。
        public var leftoverGrace: TimeInterval = 1.5
        public init() {}
    }

    private let queue = DispatchQueue(label: "hammock.app.supervisor")
    private let options: Options
    private let makeCommand: @Sendable () throws -> HostCommand
    private let isReady: @Sendable (String) -> Bool
    private let isBusy: @Sendable (String) -> Bool?
    private let onLine: @Sendable (HostStream, String) -> Void
    private let onStatus: @Sendable (Status) -> Void

    private var backoff: Backoff
    private var child: ChildProcess?
    /// 要不要它跑着：start 是要，stop 是不要。
    private var wanted = false
    /// 现在这个已经被请走了，等着它收拾完。
    private var leaving = false
    /// 请走它是因为 stop：收干净要回话。
    private var stopping = false
    /// 请走它是为了换一个：收干净马上起，不算失败。
    private var replacing = false
    /// 主机说它手上有事。
    private var busy = false
    private var restartWhenIdle = false
    private var readyAt: DispatchTime?
    private var generation = 0
    private var stopWaiters: [@Sendable () -> Void] = []

    /// isBusy 从主机的一行话里认它手上有没有事；和这个无关的行回 nil。
    public init(options: Options = Options(),
                makeCommand: @escaping @Sendable () throws -> HostCommand,
                isReady: @escaping @Sendable (String) -> Bool,
                isBusy: @escaping @Sendable (String) -> Bool? = { _ in nil },
                onLine: @escaping @Sendable (HostStream, String) -> Void,
                onStatus: @escaping @Sendable (Status) -> Void) {
        self.options = options
        self.backoff = options.backoff
        self.makeCommand = makeCommand
        self.isReady = isReady
        self.isBusy = isBusy
        self.onLine = onLine
        self.onStatus = onStatus
    }

    /// 起。停了以后还能再起；正在停的，收干净了接着起。
    public func start() {
        queue.async { [self] in
            guard !wanted else { return }
            wanted = true
            backoff.reset()
            if child == nil { launch() }
        }
    }

    /// 换一个新的（改了设置）：收干净再起，不算失败。手上有事就等它做完，now 为 true 时不等；正在等退避的，直接起。
    /// 没 start 过、已经 stop 的不管：下次起来读到的本来就是新设置，退出的时候也不能被它又带起来。
    public func restart(now: Bool = false) {
        queue.async { [self] in
            guard wanted else { return }
            if busy, !now { restartWhenIdle = true } else { replace() }
        }
    }

    /// 给主机递一行话。主机没在跑时返回 false。
    public func send(_ line: String) -> Bool { queue.sync { child?.send(line) ?? false } }

    /// 停下来，收干净之后调 done。可以重复调。
    public func stop(_ done: @escaping @Sendable () -> Void = {}) {
        queue.async { [self] in
            stopWaiters.append(done)
            wanted = false
            replacing = false
            restartWhenIdle = false
            generation += 1
            guard let child else { finishStop(); return }
            stopping = true
            end(child)
        }
    }

    // 以下都在 queue 上

    private func launch() {
        generation += 1
        let mine = generation
        readyAt = nil
        onStatus(.starting)
        do {
            let command = try makeCommand()
            child = try ChildProcess.spawn(command, queue: queue,
                onLine: { [weak self] stream, line in self?.received(stream, line, mine) },
                onExit: { [weak self] child in self?.exited(child) })
        } catch {
            onLine(.err, "\(error)")
            waitAndRelaunch()
            return
        }
        queue.asyncAfter(deadline: .now() + options.readyTimeout) { [weak self] in
            guard let self, self.generation == mine, self.readyAt == nil, let child = self.child else { return }
            self.onLine(.err, "等了 \(Int(self.options.readyTimeout)) 秒主机还没就绪，收掉重来")
            self.end(child)
        }
    }

    private func replace() {
        restartWhenIdle = false
        backoff.reset()
        generation += 1 // 等退避的那次计时、旧的那个再说什么，都不算数了
        guard let child else { launch(); return }
        replacing = true
        onStatus(.starting)
        end(child)
    }

    private func received(_ stream: HostStream, _ line: String, _ from: Int) {
        onLine(stream, line)
        guard from == generation else { return }
        if readyAt == nil, isReady(line) {
            readyAt = .now()
            onStatus(.ready)
        }
        if let busy = isBusy(line) {
            self.busy = busy
            if !busy, restartWhenIdle { replace() }
        }
    }

    private func exited(_ child: ChildProcess) {
        clearLeftovers(of: child, deadline: .now() + options.leftoverGrace) { [self] in
            child.reap()
            self.child = nil
            let stopped = stopping, replaced = replacing
            (leaving, stopping, replacing, busy, restartWhenIdle) = (false, false, false, false, false)
            if stopped { finishStop() }
            if stopped || replaced {
                if wanted { launch() }
                return
            }
            if let readyAt, seconds(since: readyAt) >= options.stableAfter { backoff.reset() }
            waitAndRelaunch()
        }
    }

    /// 主机已经死了、还没收尸：把它那一组剩下的清掉。先好好说，过了时间强行结束。
    private func clearLeftovers(of child: ChildProcess, deadline: DispatchTime, asked: Bool = false, _ done: @escaping @Sendable () -> Void) {
        let late = DispatchTime.now() >= deadline
        guard child.signalGroup(asked ? (late ? SIGKILL : 0) : SIGTERM) else { done(); return }
        queue.asyncAfter(deadline: .now() + 0.03) { [self] in clearLeftovers(of: child, deadline: deadline, asked: true, done) }
    }

    /// 请它走。只对主机说：它会按顺序关外壳、音频、驱动连接。对整组说的话，它会以为外壳是自己崩的，又起一个。
    private func end(_ child: ChildProcess) {
        guard !leaving else { return }
        leaving = true
        child.signal(SIGTERM)
        let pid = child.pid
        queue.asyncAfter(deadline: .now() + options.termGrace) { [weak self] in
            // 还是同一个、还没走：不再客气。onExit 之后 child 会换掉或清空
            guard let self, let now = self.child, now.pid == pid else { return }
            now.signalGroup(SIGKILL)
        }
    }

    private func waitAndRelaunch() {
        let delay = backoff.next()
        onStatus(.waiting(delay, failures: backoff.failures))
        let mine = generation
        queue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.generation == mine else { return }
            self.launch()
        }
    }

    private func finishStop() {
        let waiters = stopWaiters
        stopWaiters = []
        onStatus(.stopped)
        waiters.forEach { $0() }
    }

    private func seconds(since t: DispatchTime) -> TimeInterval {
        TimeInterval(DispatchTime.now().uptimeNanoseconds - t.uptimeNanoseconds) / 1e9
    }
}
