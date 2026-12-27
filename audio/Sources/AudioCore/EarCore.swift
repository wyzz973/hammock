/// 本机听写的参数（start 的 ear）。
public struct EarParams: Equatable, Sendable {
    public var locale: String
    /// 停顿满这么多毫秒，这一段就定稿。
    public var endMs: Int
    /// 开口、停顿满了时各报一条 speaking。
    public var speaking: Bool

    public init(locale: String = "zh-CN", endMs: Int = 200, speaking: Bool = false) {
        self.locale = locale
        self.endMs = endMs
        self.speaking = speaking
    }
}

public struct EarTuning: Equatable, Sendable {
    /// 每一段话前面至少要有多少安静。没有的话第一个字容易听错。
    public var leadMs = 300
    /// 催定稿之后马上再补这么多静音：识别器要收到后面的声音才肯把前面的定下来，
    /// 等下一帧真的声音要 20 毫秒，直接补上就省掉了；暂时没有声音可送（静音、暂时不听）时也不会卡住。
    public var pushMs = 40
    /// 识别器说定完了、字却还没到：再等这么久。两样从不同的路回来，偶尔差不到 1 毫秒。
    public var graceMs: Double = 40
    /// 催了这么久还没定完：识别器坏了（例如系统把它杀了）。
    public var stuckMs: Double = 3_000
    /// 一段话最长多久。一直有起伏的声音（放着音乐）时不让一段无限长下去。
    public var maxSegmentMs = 30_000

    public init() {}
}

/// 本机听写里和系统框架无关的部分：什么时候给识别器送声音、什么时候催它定稿、什么时候往外发什么。
/// 只算账，不碰线程和时钟：时刻都从外面给（毫秒，同一个时钟）。
///
/// 没人说话时一个字节都不送，识别器完全歇着（不占 CPU，也不会把噪声听成字）。开口时先补上开口之前那一小段
/// （开头的轻声都在里面），停顿满了就催它定稿：
///
///     识别器的时间线  0 ─── 第一段 ───┤ 补 40 毫秒 │ 开口前的安静 ── 第二段 ───┤ …
///                                 催到这里为止                          催到这里为止
///
/// 识别器给的每个结果都带着它管的是哪一截声音，按这一截的开头归到各段，不按到达的先后猜。
///
/// 作废（静音、暂时不听、停止、丢过声音）也走“催定稿”，只是结果不要。不用系统的 cancelAnalysis：
/// 实测它不清掉已经听到的，作废的半句话会混进下一段的开头。
/// 作废的一段照样占一个编号：主机看到编号跳了，就知道中间少听了一段。
public final class EarCore {
    /// 识别器吃的采样率。
    public static let rate = 16_000

    public enum Action: Equatable, Sendable {
        case feed([Int16])
        /// 把到第几个采样为止的定下来（之前的都已经送了）。
        case settle(through: Int64)
        case heard(n: Int, text: String, final: Bool, silenceMs: Int)
    }

    private struct Segment {
        let from: Int64
        var lastVoicedAt: Double
        /// 催到哪个采样、什么时候催的。空的：还在说。
        var through: Int64?
        var askedAt: Double = 0
        var settledAt: Double?
        /// 已经定下来的、还会变的、上次发出去的。
        var settled = ""
        var pending = ""
        var sent = ""
        /// 定下来的字已经管到催的那一刻。
        var covered = false
        /// 编号，第一次往外发（或者作废）时才给：什么都没听出来的一段（咳嗽、关门）不占。
        var number: Int?
        var void = false

        var text: String { settled + pending }
    }

    private let tuning: EarTuning
    private var detector: PauseDetector
    private var spans: SpeechSpans
    private let resampler: StreamingResampler
    private let frameMs: Int
    private let leadFrames: Int
    private let maxFrames: Int
    private let endFrames: Int
    private let withdraws: Bool

    /// 没人说话时最近的几帧，开口时补给识别器。
    private var quiet: [[Int16]] = []
    private var segments: [Segment] = []
    private var fed: Int64 = 0
    private var mark: Int64 = 0
    private var segmentFrames = 0
    private var nextNumber: Int
    /// 还要再安静几帧才重新听。这期间一有声音就改成等满一次停顿。
    private var quietNeeded = 0

    /// withdraws：先给过字、定稿时却什么也不是的一段，补一条空的定稿。不补的话主机只看得到编号跳了，以为漏听了一段。
    public init(endMs: Int, inputRate: Int, frameMs: Int, firstNumber: Int = 0, withdraws: Bool = false,
                tuning: EarTuning = EarTuning(), pause: PauseTuning = PauseTuning()) {
        self.tuning = tuning
        self.frameMs = frameMs
        self.withdraws = withdraws
        nextNumber = firstNumber
        detector = PauseDetector(sampleRate: inputRate, tuning: pause)
        spans = SpeechSpans(endMs: endMs, frameMs: frameMs)
        resampler = StreamingResampler(inputRate: inputRate, outputRate: Self.rate)
        leadFrames = max(1, (tuning.leadMs + frameMs - 1) / frameMs)
        maxFrames = max(1, tuning.maxSegmentMs / frameMs)
        endFrames = SpeechSpans.frames(endMs, frameMs)
    }

    /// 下一段会用的编号。编号在整个进程里一直往下数，重开、停止之后也不回头。
    public var upcomingNumber: Int { nextNumber }
    public var speaking: Bool { spans.speaking }

    // MARK: - 进来的

    /// 一帧真正上送了的声音。ms：它到手的时刻。
    public func hear(_ frame: [Int16], at ms: Double, now: Double) -> [Action] {
        guard !frame.isEmpty else { return [] }
        let voiced = detector.push(frame, speaking: spans.speaking || quietNeeded > 0)
        let audio = converted(frame)
        if quietNeeded > 0 {
            quietNeeded = voiced ? endFrames : quietNeeded - 1
            if voiced { quiet.removeAll(keepingCapacity: true) } else { keepQuiet(audio) }
            return flush(now: now)
        }
        var out: [Action] = []
        switch spans.push(voiced: voiced) {
        case .began(let ago):
            keepQuiet(audio)
            // 开口之前的安静，多的不要，不够补零。上一段刚结束又开口时，quiet 里是那段停顿的声音。
            let missing = leadFrames - (quiet.count - 1 - ago)
            if missing > 0 { out.append(feed([Int16](repeating: 0, count: missing * frameMs * Self.rate / 1000))) }
            out.append(feed(quiet.dropFirst(max(0, -missing)).flatMap { $0 }))
            quiet.removeAll(keepingCapacity: true)
            segments.append(Segment(from: mark, lastVoicedAt: ms))
            segmentFrames = 0
        case .ended:
            out.append(feed(audio))
            keepQuiet(audio)
            out += close(now: now)
        case .none where spans.speaking:
            out.append(feed(audio))
            segmentFrames += 1
            if spans.quietFrames == 0 {
                segments[segments.count - 1].lastVoicedAt = ms
                quiet.removeAll(keepingCapacity: true)
            } else if spans.quietFrames > SpeechSpans.frames(60, frameMs) {
                keepQuiet(audio)   // 字尾的余音不要，后面真正安静的留着
            }
            if segmentFrames >= maxFrames {
                spans.reset()
                quiet.removeAll(keepingCapacity: true)
                out += close(now: now)
            }
        case .none:
            keepQuiet(audio)
        }
        return out + flush(now: now)
    }

    /// 识别器给了一截字。from、to：管的是哪一截声音（采样）。
    public func result(from: Int64, to: Int64, text: String, final: Bool, now: Double) -> [Action] {
        // 时间在框架里转过一道，开头可能差几个采样：放宽 10 毫秒。
        let start = from + Int64(Self.rate / 100)
        guard let i = segments.lastIndex(where: { $0.from <= start }) else { return [] }   // 那一段已经发完了
        if final {
            segments[i].settled += text
            segments[i].pending = ""
            if let through = segments[i].through, to >= through - Int64(Self.rate / 10) { segments[i].covered = true }
        } else {
            segments[i].pending = text
        }
        return flush(now: now)
    }

    /// 识别器说到这个采样为止的都定完了。
    public func settled(through: Int64, now: Double) -> [Action] {
        for i in segments.indices {
            if let t = segments[i].through, t <= through, segments[i].settledAt == nil { segments[i].settledAt = now }
        }
        return flush(now: now)
    }

    /// 到了 deadline 叫一次。
    public func tick(now: Double) -> [Action] { flush(now: now) }

    /// 听到一半的、催了还没定的全部作废：静音、暂时不听、停止。
    ///
    /// lost：中间丢过声音，接下来的可能从一句话的中间开始。剩下的半句意思会反过来（“不要点通过”只剩“点通过”），
    /// 照着做比不做糟得多，所以先等到一次停顿再听。静音、暂时不听之后不用这样：该不该等，送声音来的那边已经看过了（ResumeGuard）。
    public func discard(now: Double, lost: Bool = false) -> [Action] {
        if !abandon(), lost { nextNumber += 1 }   // 丢掉的声音里说了什么不知道，也算少听了一段
        let out = spans.speaking ? close(now: now) : []
        forget()
        quietNeeded = lost ? endFrames : 0
        return out + flush(now: now)
    }

    /// 换了一个新的识别器：它的时间线从头数，旧的那个欠着的都不要了。正说着话的时候换的，剩下的半句也不要。
    public func restart() {
        if spans.speaking { quietNeeded = endFrames }
        abandon()
        segments.removeAll()
        forget()
        fed = 0
        mark = 0
    }

    /// 还没定稿的都不要了，各占一个编号。返回有没有这样的。
    @discardableResult
    private func abandon() -> Bool {
        var any = false
        for i in segments.indices where !segments[i].void {
            segments[i].void = true
            _ = number(i)
            any = true
        }
        return any
    }

    private func forget() {
        spans.reset()
        quiet.removeAll(keepingCapacity: true)
        resampler.reset()
    }

    /// 到这个时刻要叫一次 tick。
    public var deadline: Double? {
        guard let s = segments.first, s.through != nil else { return nil }
        return s.settledAt.map { $0 + tuning.graceMs } ?? s.askedAt + tuning.stuckMs
    }

    /// 催了很久还没定完。
    public func isStuck(now: Double) -> Bool {
        guard let s = segments.first, s.through != nil, s.settledAt == nil else { return false }
        return now - s.askedAt >= tuning.stuckMs
    }

    // MARK: - 内部

    private func feed(_ samples: [Int16]) -> Action {
        fed += Int64(samples.count)
        return .feed(samples)
    }

    /// 这一段到此为止：催定稿，再补一点静音。
    private func close(now: Double) -> [Action] {
        segments[segments.count - 1].through = fed
        segments[segments.count - 1].askedAt = now
        mark = fed
        return [.settle(through: fed), feed([Int16](repeating: 0, count: tuning.pushMs * Self.rate / 1000))]
    }

    private func keepQuiet(_ audio: [Int16]) {
        quiet.append(audio)
        let most = leadFrames + SpeechSpans.frames(100, frameMs)
        if quiet.count > most { quiet.removeFirst(quiet.count - most) }
    }

    private func converted(_ frame: [Int16]) -> [Int16] {
        if resampler.isPassthrough { return frame }
        var out: [Float] = []
        resampler.process(PCM.floats(frame), into: &out)
        return PCM.int16s(out)
    }

    /// 能发的都发出去。前一段没定稿之前，后一段的字先留着：编号和先后次序不能乱。
    private func flush(now: Double) -> [Action] {
        var out: [Action] = []
        while let s = segments.first {
            let text = Self.trimmed(s.text)
            let silence = max(0, Int((now - s.lastVoicedAt).rounded()))
            if s.through != nil, s.covered || s.settledAt.map({ now - $0 >= tuning.graceMs }) ?? false {
                if !s.void, Self.hasWords(text) {
                    out.append(.heard(n: number(0), text: text, final: true, silenceMs: silence))
                } else if !s.void, withdraws, let n = s.number {
                    out.append(.heard(n: n, text: "", final: true, silenceMs: silence))
                }
                segments.removeFirst()
                continue
            }
            if !s.void, Self.hasWords(text), text != s.sent {
                segments[0].sent = text
                out.append(.heard(n: number(0), text: text, final: false, silenceMs: silence))
            }
            break
        }
        return out
    }

    /// 这一段的编号；还没有就给它一个。
    private func number(_ i: Int) -> Int {
        if let n = segments[i].number { return n }
        defer { nextNumber += 1 }
        segments[i].number = nextNumber
        return nextNumber
    }

    static func trimmed(_ s: String) -> String {
        var t = Substring(s)
        while let c = t.first, c.isWhitespace { t.removeFirst() }
        while let c = t.last, c.isWhitespace { t.removeLast() }
        return String(t)
    }

    /// 只有标点的不算有字。
    static func hasWords(_ s: String) -> Bool { s.contains { $0.isLetter || $0.isNumber } }
}
