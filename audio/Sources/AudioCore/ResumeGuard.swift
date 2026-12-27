public struct ResumeTuning: Equatable, Sendable {
    /// 没有声音满这么久，算一次停顿。和听写的 endMs 无关：没开听写也照样要等。
    public var pauseMs = 200
    /// 最多等这么久。旁边一直有人说话、放着音乐时，不能再也听不见。
    public var patienceMs = 5_000
    /// 它自己的声音放完之后，还会从麦克风里冒出来这么久（声卡的缓冲，加上声音走过来）。
    public var echoMs = 60
    /// 再往后是房间里的余音，至少每 100 毫秒落这么多分贝（混响时间 1 秒的房间，已经很空旷）。
    public var tailFallDb: Double = 6
    /// 余音一帧一帧也有点起伏：比预计的响这么多，才算不是余音。
    public var tailSlackDb: Double = 5
    /// 安静满这么久，余音就算过去了。
    public var tailQuietMs = 100
    /// 开始听时往前补多少，免得丢了开头的轻声。
    public var leadMs = 100

    public init() {}
}

/// 暂时不听（gate）放开之后，从哪儿开始听。
///
/// 没有回声消除时，它说话期间麦克风不上送。放开的时候用户可能已经说了一半，剩下的半句意思会反过来
/// （“不要点通过”只剩“点通过”），照着做比没听见糟得多。所以放开那一刻看一眼：
///
///     没人在说               → 马上照常听，一帧也不耽误
///     正说着                 → 报一次 clipped，等到一次停顿再听，这半句不要
///     它的余音还没散，分不清 → 先攒着，看清了再定；是余音就把攒的补上
///     它的声音还在放         → 马上照常听：正常放完才放开，这是用户点了麦克风钮打断它，他知道从哪儿开始说
///     等了 5 秒还没有停顿    → 照常听
///
/// 为了在放开那一刻就知道有没有人在说，不听的时候也一帧不漏地看着，只是不往外送。
/// 只看能量（PauseDetector），不靠识别：没开听写、听写不可用时一样管用。
///
/// 难处是这时麦克风里还有它自己的声音，不能当成用户在说，不然它每说完一句都要误报一次：
///   - 它的声音还在放、刚放完：分不清，不算。底噪这时也不学，免得把它说话的空隙当成房间的安静；
///   - 之后先当成房间里的余音。余音只会一直变轻，人说话一起一伏：声音比“一直在变轻”该有的响，就是有人在说。
public struct ResumeGuard {
    public enum Event: Equatable, Sendable {
        /// 这一帧可以送。
        case send([Int16])
        /// 放开时用户那句话已经说了一半，不送了。一次放开最多报一次。
        case clipped
        /// 等得太久，不等了：后面送的声音是从一句话的中间开始的。
        case gaveUp
    }

    private enum State: Equatable {
        case open
        case closed
        /// 放开了，还分不清。数字是放开之后过了几帧。
        case unsure(Int)
        /// 在等停顿。
        case waiting(Int)
    }

    private struct Heard {
        let frame: [Int16]
        /// 有声音；有声音而且不是它自己的。
        let voiced: Bool
        var someone: Bool
    }

    private let echoFrames: Int
    private let quietFrames: Int
    private let patienceFrames: Int
    private let leadFrames: Int
    private let onsetFrames: Int
    private let fallPerFrame: Double
    private let slack: Double

    private var state: State = .open
    private var detector: PauseDetector
    private var spans: SpeechSpans
    /// 它自己的声音放完之后，还要再过几帧才开始看。
    private var echoLeft = 0
    /// 余音还没散：是余音的话，下一帧最响能有多响。它的声音还在放、刚放完时是无穷大。
    private var ceiling: Double?
    private var before = Double.infinity
    private var above = 0
    private var quiet = 0
    /// 最近几帧。放开之后没看清之前，攒的也在这里。
    private var recent: [Heard] = []

    public init(sampleRate: Int, frameMs: Int, tuning: ResumeTuning = ResumeTuning(), pause: PauseTuning = PauseTuning()) {
        echoFrames = SpeechSpans.frames(tuning.echoMs, frameMs)
        quietFrames = SpeechSpans.frames(tuning.tailQuietMs, frameMs)
        patienceFrames = SpeechSpans.frames(tuning.patienceMs, frameMs)
        leadFrames = SpeechSpans.frames(tuning.leadMs, frameMs)
        onsetFrames = SpeechSpans.frames(100, frameMs)
        fallPerFrame = tuning.tailFallDb * Double(frameMs) / 100
        slack = tuning.tailSlackDb
        detector = PauseDetector(sampleRate: sampleRate, tuning: pause)
        spans = SpeechSpans(endMs: tuning.pauseMs, frameMs: frameMs)
    }

    public var isWaiting: Bool { if case .waiting = state { true } else { false } }

    /// 开始暂时不听。
    public mutating func close() { state = .closed }

    /// 放开，看用户是不是正说着。
    public mutating func release() -> [Event] {
        guard state == .closed else { return [] }
        return decide(after: 0)
    }

    /// 不用等，马上听（静音放开：用户自己点的，他知道从哪儿开始说）。之前听到的都忘掉，底噪留着。
    public mutating func open() {
        state = .open
        spans.reset()
        recent.removeAll(keepingCapacity: true)
        ceiling = nil
        echoLeft = 0
    }

    /// 麦克风的一帧。echo：它自己的声音还在往外放。
    public mutating func push(_ frame: [Int16], echo: Bool) -> [Event] {
        let event = watch(frame, echo: echo)
        var keep = leadFrames + onsetFrames
        if case .unsure(let n) = state { keep += n + 1 }
        if recent.count > keep { recent.removeFirst(recent.count - keep) }

        switch state {
        case .open:
            return [.send(frame)]
        case .closed:
            return []
        case .unsure(let n):
            return decide(after: n + 1)
        case .waiting(let n):
            if event == .ended {
                state = .open
                return recent.suffix(leadFrames).map { .send($0.frame) }   // 停顿末尾这点安静一起补上
            }
            guard n + 1 < patienceFrames else {
                state = .open
                return [.gaveUp, .send(frame)]
            }
            state = .waiting(n + 1)
            return []
        }
    }

    /// 放开之后过了 n 帧：听、不听，还是再看看。
    private mutating func decide(after n: Int) -> [Event] {
        if spans.speaking {
            state = .waiting(n)
            return [.clipped]
        }
        if let ceiling, ceiling < .infinity {
            state = .unsure(n)
            return []
        }
        state = .open
        // 放开之后的都补上。放开前刚要开口、还没数够（不到 60 毫秒）的：整句话都在手里，从开口之前补起，不算说了一半。
        let released = recent.count - n
        let onset = recent[max(0, released - onsetFrames)..<released].firstIndex(where: \.someone)
        return recent[(onset.map { max(0, $0 - leadFrames) } ?? released)...].map { .send($0.frame) }
    }

    /// 看一帧：里面有没有人在说话。它自己的声音和余音不算。
    private mutating func watch(_ frame: [Int16], echo: Bool) -> SpeechSpans.Event {
        if echo {
            echoLeft = echoFrames
        } else if echoLeft > 0 {
            echoLeft -= 1
        }
        let own = echo || echoLeft > 0
        let voiced = detector.push(frame, speaking: spans.speaking, learning: !own)
        guard !own, let limit = ceiling else {
            if own {
                ceiling = .infinity
                before = .infinity
                above = 0
                quiet = 0
            }
            recent.append(Heard(frame: frame, voiced: voiced && !own, someone: voiced && !own))
            return spans.push(voiced: voiced && !own)
        }

        recent.append(Heard(frame: frame, voiced: voiced, someone: false))
        above = voiced && detector.level > limit ? above + 1 : 0
        quiet = voiced ? 0 : quiet + 1
        // 只凹下去一帧的不算变轻了：余音里几个声音互相抵消，常有这样的一帧。
        ceiling = min(limit, max(detector.level, before) + slack) - fallPerFrame
        before = detector.level
        if above >= 2 {
            // 不是余音，是有人在说：前面几帧当时没敢算，现在补算。
            ceiling = nil
            var event = SpeechSpans.Event.none
            for i in recent.indices.suffix(onsetFrames) {
                recent[i].someone = recent[i].voiced
                event = spans.push(voiced: recent[i].voiced)
            }
            return event
        }
        if quiet >= quietFrames { ceiling = nil }
        return spans.push(voiced: false)
    }
}
