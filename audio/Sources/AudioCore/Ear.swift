import Synchronization

/// 工作线程看到的听写。每个方法都只是放一件事进队列，从不等：听写再慢、再坏，收音和播放也不受影响。
public protocol EarListening: AnyObject {
    /// 开始听（start 带了 ear）。参数和正在用的一样时不重开，只把状态再报一次。
    func begin(_ params: EarParams, inputRate: Int, frameMs: Int)
    /// 一帧真正上送了的声音；ms 是它到手的时刻。
    func hear(_ frame: [Int16], at ms: Double)
    /// 静音、暂时不听：听到一半的那段作废。
    func discard()
    /// 接下来的声音和前面的接不上，而且从一句话的中间开始：先等到一次停顿再听。
    func missed()
    func end()
}

/// 识别器：吃 16 kHz 的声音，吐字。真的那个是系统的 SpeechAnalyzer（HammockAudio/SpeechRecognizer.swift），测试里是假的。
/// 方法都不等结果，要报的事从打开时给的 report 回来。
public protocol EarRecognizer: Sendable {
    func feed(_ samples: [Int16])
    /// 把到第几个采样为止的定下来。做完报 settled。
    func settle(through sample: Int64)
    func close()
}

public enum RecognizerEvent: Equatable, Sendable {
    /// from、to：管的是哪一截声音（采样，从这个识别器吃的第一个数起）。
    case result(from: Int64, to: Int64, text: String, final: Bool)
    case settled(through: Int64)
    case failed(String)
}

/// 这台机器上开不了，再试也没用：系统太旧、模型没装、语言不支持。
public struct EarUnavailable: Error, Equatable, Sendable {
    public var reason: String
    public init(_ reason: String) { self.reason = reason }
}

public typealias OpenRecognizer = @Sendable (_ locale: String, _ report: @escaping @Sendable (RecognizerEvent) -> Void) async throws -> any EarRecognizer

/// 本机听写的主体：一个任务按顺序处理所有的事（声音、作废、识别器报回来的），状态都在它手里，不用锁。
///
/// 坏了怎么办：
///   识别器报错、催了 3 秒还没定完 → 重开一次，听到一半的作废；5 分钟内又坏 → 报 ear unavailable，不再试。
///   处理不过来（积压超过 3 秒）→ 丢掉新来的声音，听到一半的作废。丢的只是听写这一份，上送的那份不受影响。
/// 识别器还没开好时声音先攒着（最多 3 秒），开好了从头补上，所以刚开始对话就说的那句也听得到。
/// 丢过声音之后先等到一次停顿再听：掐了头的半句话不能当成一句发出去。静音、暂时不听之后送来的声音已经是从一句话的开头起的，直接听。
public final class Ear: EarListening {
    public struct Limits: Sendable {
        public var backlogFrames = 150
        public var retryAfterMs: Double = 300_000
        public var openTimeoutMs: Double = 15_000
        public init() {}
    }

    /// 工作线程和处理任务共用的几个数。
    private final class Shared: Sendable {
        let backlog = Atomic<Int>(0)
        /// 作废的次数。工作线程一处理静音、停止就加一；处理任务发字之前对一下，还没轮到处理那次作废时不发。
        let epoch = Atomic<Int>(0)
        let dropped = Atomic<Int>(0)
        let stats = Mutex(EarStats())
    }

    fileprivate enum Event: Sendable {
        case begin(EarParams, inputRate: Int, frameMs: Int, epoch: Int)
        case frame([Int16], at: Double)
        /// 前面少了一截声音。dropped：是听写自己处理不过来丢的。
        case gap(dropped: Bool)
        case discard(epoch: Int)
        case end(epoch: Int)
        case opened(Int, any EarRecognizer)
        case openFailed(Int, reason: String, hopeless: Bool)
        case recognizer(Int, RecognizerEvent)
        case tick
    }

    private let shared = Shared()
    private let events: AsyncStream<Event>.Continuation
    private let limits: Limits
    // 这两个只在工作线程上用。
    private var on = false
    private var gap = false

    /// clock：毫秒，和 hear 的 ms 是同一个时钟。send：往主机发（任何线程都能调）。
    public init(clock: @escaping @Sendable () -> Double, open: @escaping OpenRecognizer,
                send: @escaping @Sendable ([HelperMessage]) -> Void, log: @escaping @Sendable (String) -> Void,
                limits: Limits = Limits(), tuning: EarTuning = EarTuning()) {
        let (stream, continuation) = AsyncStream<Event>.makeStream()
        events = continuation
        self.limits = limits
        let shared = self.shared
        Task(priority: .userInitiated) {
            let loop = Loop(shared: shared, events: continuation, clock: clock, open: open, send: send, log: log, limits: limits, tuning: tuning)
            for await event in stream { loop.handle(event) }
            loop.closeAll()
        }
    }

    deinit { events.finish() }

    public func begin(_ params: EarParams, inputRate: Int, frameMs: Int) {
        on = true
        gap = false
        events.yield(.begin(params, inputRate: inputRate, frameMs: frameMs, epoch: shared.epoch.load(ordering: .relaxed)))
    }

    public func hear(_ frame: [Int16], at ms: Double) {
        guard on else { return }
        guard shared.backlog.load(ordering: .relaxed) < limits.backlogFrames else {
            gap = true
            shared.dropped.add(1, ordering: .relaxed)
            return
        }
        if gap {
            gap = false
            events.yield(.gap(dropped: true))
        }
        shared.backlog.add(1, ordering: .relaxed)
        events.yield(.frame(frame, at: ms))
    }

    public func discard() {
        guard on else { return }
        events.yield(.discard(epoch: bump()))
    }

    public func missed() {
        guard on else { return }
        events.yield(.gap(dropped: false))
    }

    public func end() {
        guard on else { return }
        on = false
        events.yield(.end(epoch: bump()))
    }

    private func bump() -> Int { shared.epoch.add(1, ordering: .sequentiallyConsistent).newValue }

    /// 到现在为止的统计（--stats）。只有条数和时长，没有字。
    public var stats: EarStats {
        var s = shared.stats.withLock { $0 }
        s.droppedFrames = shared.dropped.load(ordering: .relaxed)
        return s
    }

    // MARK: - 处理任务

    private final class Loop {
        private enum State {
            case off
            case opening
            case on(any EarRecognizer)
            case broken(String)
        }

        private let shared: Shared
        private let events: AsyncStream<Event>.Continuation
        private let clock: @Sendable () -> Double
        private let open: OpenRecognizer
        private let send: @Sendable ([HelperMessage]) -> Void
        private let log: @Sendable (String) -> Void
        private let limits: Limits
        private let tuning: EarTuning

        private var state = State.off
        private var params: EarParams?
        private var core: EarCore?
        private var number = 0
        /// 每开一个识别器加一：旧的那个晚到的消息据此丢掉。
        private var generation = 0
        private var epoch = 0
        private var restartedAt: Double?
        private var announced = false
        private var wakeAt: Double?
        /// 识别器没开好之前到的声音。
        private var waiting: [(frame: [Int16], at: Double)] = []
        /// 攒着的那些前面丢过一截。
        private var beheaded = false
        /// 报出去的 speaking。
        private var spoke = false

        init(shared: Shared, events: AsyncStream<Event>.Continuation, clock: @escaping @Sendable () -> Double, open: @escaping OpenRecognizer,
             send: @escaping @Sendable ([HelperMessage]) -> Void, log: @escaping @Sendable (String) -> Void, limits: Limits, tuning: EarTuning) {
            self.shared = shared
            self.events = events
            self.clock = clock
            self.open = open
            self.send = send
            self.log = log
            self.limits = limits
            self.tuning = tuning
        }

        func handle(_ event: Event) {
            switch event {
            case .begin(let p, let rate, let frameMs, let epoch):
                self.epoch = epoch
                begin(p, rate: rate, frameMs: frameMs)
            case .frame(let frame, let at):
                shared.backlog.subtract(1, ordering: .relaxed)
                switch state {
                case .on: run(core?.hear(frame, at: at, now: clock()))
                case .opening:
                    waiting.append((frame, at))
                    if waiting.count > limits.backlogFrames {
                        waiting.removeFirst(waiting.count - limits.backlogFrames)
                        beheaded = true
                    }
                case .off, .broken: break
                }
            case .gap(let dropped):
                if dropped { log("听写处理不过来，丢了一段声音（只是听写的那份）") }
                waiting = []
                beheaded = true
                run(core?.discard(now: clock(), lost: true))
            case .discard(let epoch):
                self.epoch = epoch
                waiting = []
                beheaded = false
                run(core?.discard(now: clock()))
            case .end(let epoch):
                self.epoch = epoch
                shut()
                state = .off
                reportSpeaking()
                params = nil
            case .opened(let g, let recognizer):
                guard g == generation, case .opening = state else { recognizer.close(); return }
                state = .on(recognizer)
                if !announced {
                    announced = true
                    send([.ear(.ok, detail: nil)])
                }
                let late = waiting
                waiting = []
                if beheaded { run(core?.discard(now: clock(), lost: true)) }
                beheaded = false
                for w in late { run(core?.hear(w.frame, at: w.at, now: clock())) }
            case .openFailed(let g, let reason, let hopeless):
                guard g == generation, case .opening = state else { return }
                failed(reason, hopeless: hopeless)
            case .recognizer(let g, let event):
                guard g == generation else { return }
                let now = clock()
                switch event {
                case .result(let from, let to, let text, let final): run(core?.result(from: from, to: to, text: text, final: final, now: now))
                case .settled(let through):
                    shared.stats.withLock { $0.settled(at: now) }
                    run(core?.settled(through: through, now: now))
                case .failed(let reason): failed(reason, hopeless: false)
                }
            case .tick:
                wakeAt = nil
                run(core?.tick(now: clock()))
            }
            watch()
            reportSpeaking()
        }

        /// 开口、停顿满了各报一条（ear.speaking）。听写关了、坏了也收口，免得主机以为一直有人在说。
        /// 一口气补上的那几帧里开口又停的不报：字马上就到。
        private func reportSpeaking() {
            guard params?.speaking == true else { return }
            let speaking = if case .on = state { core?.speaking ?? false } else { false }
            guard speaking != spoke else { return }
            spoke = speaking
            send([.speaking(speaking)])
        }

        func closeAll() { shut() }

        private func begin(_ p: EarParams, rate: Int, frameMs: Int) {
            if params == p {   // 重复的 start：只重报
                switch state {
                case .on: send([.ear(.ok, detail: nil)])
                case .broken(let reason): send([.ear(.unavailable, detail: reason)])
                case .off, .opening: break
                }
                return
            }
            shut()
            params = p
            announced = false
            restartedAt = nil
            core = EarCore(endMs: p.endMs, inputRate: rate, frameMs: frameMs, firstNumber: number, withdraws: p.speaking, tuning: tuning)
            openRecognizer(p)
        }

        private func openRecognizer(_ p: EarParams) {
            state = .opening
            generation += 1
            let (g, open, events, timeout) = (generation, self.open, self.events, limits.openTimeoutMs)
            Task {
                try? await Task.sleep(for: .milliseconds(timeout))
                events.yield(.openFailed(g, reason: "\(Int(timeout / 1000)) 秒还没打开", hopeless: false))
            }
            Task(priority: .userInitiated) {
                do {
                    events.yield(.opened(g, try await open(p.locale) { events.yield(.recognizer(g, $0)) }))
                } catch let e as EarUnavailable {
                    events.yield(.openFailed(g, reason: e.reason, hopeless: true))
                } catch {
                    events.yield(.openFailed(g, reason: "听写打不开：\(error)", hopeless: false))
                }
            }
        }

        /// 关掉识别器，还没处理的都不要了。编号留着，下次接着数（听到一半的那段占一个，和静音时一样）。
        private func shut() {
            generation += 1
            if case .on(let r) = state { r.close() }
            if let core {
                core.restart()
                number = core.upcomingNumber
            }
            core = nil
            waiting = []
            beheaded = false
            shared.stats.withLock { $0.forget() }
        }

        private func failed(_ reason: String, hopeless: Bool) {
            guard let params else { return }
            let now = clock()
            if case .on(let r) = state { r.close() }
            generation += 1
            if !hopeless, restartedAt.map({ now - $0 >= limits.retryAfterMs }) ?? true {
                restartedAt = now
                shared.stats.withLock { $0.restarts += 1; $0.forget() }
                log("听写出错，重开一次：\(reason)")
                core?.restart()
                openRecognizer(params)
            } else {
                log("听写不能用：\(reason)")
                state = .broken(reason)
                waiting = []
                send([.ear(.unavailable, detail: reason)])
            }
        }

        private func run(_ actions: [EarCore.Action]?) {
            guard let actions, case .on(let recognizer) = state else { return }
            for action in actions {
                switch action {
                case .feed(let samples): recognizer.feed(samples)
                case .settle(let through):
                    shared.stats.withLock { $0.asked(at: clock()) }
                    recognizer.settle(through: through)
                case .heard(let n, let text, let final, let silenceMs):
                    // 工作线程已经处理了静音或停止，只是还没轮到这边作废：不能再发。
                    guard shared.epoch.load(ordering: .sequentiallyConsistent) == epoch else { continue }
                    if final, !text.isEmpty { shared.stats.withLock { $0.segments += 1 } }
                    send([.heard(n: n, text: text, final: final, silenceMs: silenceMs)])
                }
            }
        }

        /// 有要等的（定稿的余量、催了不回）就定一个闹钟；真的催了不回就当它坏了。
        private func watch() {
            guard case .on = state, let core else { return }
            let now = clock()
            if core.isStuck(now: now) { return failed("催了 \(Int(tuning.stuckMs)) 毫秒还没定稿", hopeless: false) }
            guard let at = core.deadline, wakeAt.map({ at < $0 }) ?? true else { return }
            wakeAt = at
            let events = self.events
            Task {
                try? await Task.sleep(for: .milliseconds(max(1, (at - now).rounded(.up))))
                events.yield(.tick)
            }
        }
    }
}

/// 听写的统计：只有条数和时长。
public struct EarStats: Equatable, Sendable {
    public var segments = 0
    public var restarts = 0
    public var droppedFrames = 0
    public private(set) var settleMs: [Double] = []
    private var askedAt: [Double] = []

    public init() {}

    mutating func asked(at ms: Double) { askedAt.append(ms) }
    mutating func forget() { askedAt.removeAll() }

    mutating func settled(at ms: Double) {
        guard !askedAt.isEmpty else { return }
        settleMs.append(ms - askedAt.removeFirst())
        if settleMs.count > 2_000 { settleMs.removeFirst(1_000) }
    }

    /// 一行 JSON，和 WorkerStats 的写法一样。
    public var summary: String {
        let sorted = settleMs.sorted()
        func at(_ p: Double) -> Int { sorted.isEmpty ? 0 : Int(sorted[min(sorted.count - 1, Int(p * Double(sorted.count)))].rounded()) }
        return "{\"segments\":\(segments),\"settleMs\":{\"p50\":\(at(0.5)),\"max\":\(at(1))},\"restarts\":\(restarts),\"droppedFrames\":\(droppedFrames)}"
    }
}
