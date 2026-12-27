import Foundation

/// 停顿判断的几个门槛，单位都是分贝（dBFS，满幅的正弦波约为 -3）。
public struct PauseTuning: Equatable, Sendable {
    /// 比这还轻的一律不算有声音（刚开口时、说话中间）。安静房间里靠它，底噪是绝对的零也没关系。
    public var onsetFloorDb: Double = -52
    public var speechFloorDb: Double = -57
    /// 比底噪高多少才算有声音（刚开口时、说话中间）。说话中间放低一点，免得轻的字尾被当成停顿。
    public var onsetAboveNoiseDb: Double = 9
    public var speechAboveNoiseDb: Double = 6
    /// 比刚才最响的地方低这么多，就当成房间里的余音，不算在说。
    public var tailBelowPeakDb: Double = 20
    /// “刚才最响的地方”每秒往回落多少：余音 0.1 秒就掉几十分贝，靠它分得开；
    /// 一句话越说越轻则是慢慢的，回落之后就不会被当成余音切断。
    public var peakFallDbPerSecond: Double = 10
    /// 底噪看最近多久。也是风扇突然打开之后，多久不再把它当成说话。
    public var noiseWindowMs = 2_000
    /// 先滤掉这个频率以下的（风扇、桌子震动、手碰到机身）。
    public var highPassHz: Double = 120

    public init() {}
}

/// 这 20 毫秒里有没有人在说话。只看能量，门槛跟着环境的底噪走。
///
/// 底噪取最近两秒里最安静的一帧：人说话时字和字之间总有很短的空隙会落回底噪，稳定的噪声没有起伏，
/// 所以“最近最安静的一帧”两种情况下都是底噪。底噪变小立刻跟上，变大要等两秒的窗口走完。
///
/// 为什么不用系统的 SpeechDetector：它的结果目前只用来报错（苹果文档写明，2026-12-22 实测一条也不报），
/// 而且只能和识别一起用，拿不到“停了多久”。
public struct PauseDetector {
    public let sampleRate: Int
    public let tuning: PauseTuning
    /// 刚处理的这一帧的电平、此刻的底噪和门槛。测试和日志用。
    public private(set) var level: Double = -120
    public private(set) var noise: Double = -120
    public private(set) var threshold: Double = 0

    private var peak: Double = -120
    private var filter: HighPass
    // 底噪的窗口：每 200 毫秒一格，记这一格里最安静的一帧。
    private var cells: [Double] = []
    private var cellMin = Double.infinity
    private var cellMs: Double = 0
    private let maxCells: Int

    private static let cellLength: Double = 200

    public init(sampleRate: Int, tuning: PauseTuning = PauseTuning()) {
        self.sampleRate = sampleRate
        self.tuning = tuning
        filter = HighPass(hz: tuning.highPassHz, sampleRate: sampleRate)
        maxCells = max(1, Int((Double(tuning.noiseWindowMs) / Self.cellLength).rounded()))
    }

    /// 处理一帧。speaking：此刻正处在一段话里（门槛放低、并且开始看余音）。返回这一帧有没有声音。
    /// learning 为 false：这一帧里有不该算进底噪的声音（我们自己正在放的），底噪先不动。
    public mutating func push(_ frame: [Int16], speaking: Bool, learning: Bool = true) -> Bool {
        guard !frame.isEmpty else { return false }
        var sum = 0.0
        for s in frame {
            let v = filter.step(Double(s) / 32768)
            sum += v * v
        }
        level = 10 * log10(max(sum / Double(frame.count), 1e-12))
        let milliseconds = Double(frame.count) * 1000 / Double(sampleRate)
        if learning { track(milliseconds: milliseconds) }

        if speaking {
            peak = max(level, peak - tuning.peakFallDbPerSecond * milliseconds / 1000)
            threshold = max(tuning.speechFloorDb, noise + tuning.speechAboveNoiseDb, peak - tuning.tailBelowPeakDb)
        } else {
            peak = level
            threshold = max(tuning.onsetFloorDb, noise + tuning.onsetAboveNoiseDb)
        }
        return level > threshold
    }

    private mutating func track(milliseconds: Double) {
        cellMin = min(cellMin, level)
        cellMs += milliseconds
        noise = min(cellMin, cells.min() ?? cellMin)
        if cellMs >= Self.cellLength {
            cells.append(cellMin)
            if cells.count > maxCells { cells.removeFirst(cells.count - maxCells) }
            cellMin = .infinity
            cellMs = 0
        }
    }

    /// 二阶巴特沃斯高通。
    private struct HighPass {
        private let b0, b1, b2, a1, a2: Double
        private var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0

        init(hz: Double, sampleRate: Int) {
            let w = 2 * Double.pi * hz / Double(sampleRate)
            let alpha = sin(w) / 2.0.squareRoot()
            let c = cos(w)
            let a0 = 1 + alpha
            b0 = (1 + c) / 2 / a0
            b1 = -(1 + c) / a0
            b2 = b0
            a1 = -2 * c / a0
            a2 = (1 - alpha) / a0
        }

        mutating func step(_ x: Double) -> Double {
            let y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2 = x1
            x1 = x
            y2 = y1
            y1 = y
            return y
        }
    }
}
