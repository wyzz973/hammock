import Foundation

/// 音量计：给外壳的动画用，输出 0 到 1。
///
/// 每 5 毫秒取一次均方根，换成分贝后线性映射到 0…1（-60 dBFS 及以下是 0，-10 dBFS 及以上是 1），
/// 再用一阶平滑跟随：变大时时间常数 60 毫秒（起），变小时 220 毫秒（落）。
/// “时间常数”的意思是：阶跃之后 60 毫秒走完差距的 63%，三倍时间走完 95%。
public struct LevelMeter {
    public let sampleRate: Int
    public var attackSeconds: Double
    public var releaseSeconds: Double
    public var floorDb: Double
    public var ceilingDb: Double
    public private(set) var level: Double = 0

    private let blockSize: Int
    private var blockSum: Double = 0
    private var blockCount = 0

    public init(sampleRate: Int, attackSeconds: Double = 0.060, releaseSeconds: Double = 0.220, floorDb: Double = -60, ceilingDb: Double = -10) {
        self.sampleRate = sampleRate
        self.attackSeconds = attackSeconds
        self.releaseSeconds = releaseSeconds
        self.floorDb = floorDb
        self.ceilingDb = ceilingDb
        blockSize = max(1, sampleRate / 200)
    }

    /// 均方根 → 0…1。
    public func map(rms: Double) -> Double {
        guard rms > 0 else { return 0 }
        let db = 20 * log10(rms)
        return min(1, max(0, (db - floorDb) / (ceilingDb - floorDb)))
    }

    public mutating func process(_ samples: UnsafeBufferPointer<Float>) {
        for s in samples {
            blockSum += Double(s) * Double(s)
            blockCount += 1
            if blockCount == blockSize {
                step(target: map(rms: (blockSum / Double(blockCount)).squareRoot()), seconds: Double(blockCount) / Double(sampleRate))
                blockSum = 0
                blockCount = 0
            }
        }
    }

    public mutating func process(_ samples: [Float]) {
        samples.withUnsafeBufferPointer { process($0) }
    }

    public mutating func reset() {
        level = 0
        blockSum = 0
        blockCount = 0
    }

    private mutating func step(target: Double, seconds: Double) {
        let tau = target > level ? attackSeconds : releaseSeconds
        let coef = exp(-seconds / tau)
        level = target + (level - target) * coef
        if level < 1e-4 { level = 0 }
    }
}
