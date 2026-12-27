import Foundation

/// 工作线程每一轮处理花了多久（只记时长，不记内容）。--stats 时退出前写一行到标准错误。
public struct WorkerStats: Sendable {
    public private(set) var passes = 0
    public private(set) var busyMicros: Double = 0
    public private(set) var inputFrames: Int64 = 0
    public private(set) var outputFrames: Int64 = 0
    private var samples: [Double] = []
    private let cap = 400_000

    public init() {}

    public mutating func record(micros: Double, inputFrames: Int, outputFrames: Int) {
        passes += 1
        busyMicros += micros
        self.inputFrames += Int64(inputFrames)
        self.outputFrames += Int64(outputFrames)
        if samples.count < cap { samples.append(micros) }
    }

    public func percentile(_ p: Double) -> Double {
        guard !samples.isEmpty else { return 0 }
        let sorted = samples.sorted()
        let index = min(sorted.count - 1, max(0, Int((p * Double(sorted.count - 1)).rounded())))
        return sorted[index]
    }

    /// 一行 JSON。perFrameMicros：平均每处理 frameMs 毫秒的麦克风声音（连同同一段时间里的播放）花的微秒数。
    public func summary(inputRate: Int, frameMs: Int) -> String {
        let audioSeconds = inputRate > 0 ? Double(inputFrames) / Double(inputRate) : 0
        let frames = audioSeconds * 1000 / Double(max(1, frameMs))
        let perFrame = frames > 0 ? busyMicros / frames : 0
        func f(_ v: Double) -> String { String(format: "%.1f", v) }
        return "{\"passes\":\(passes),\"audioSeconds\":\(f(audioSeconds)),\"busyMs\":\(f(busyMicros / 1000)),"
            + "\"perPassMicros\":{\"mean\":\(f(passes > 0 ? busyMicros / Double(passes) : 0)),\"p50\":\(f(percentile(0.5))),\"p99\":\(f(percentile(0.99))),\"max\":\(f(percentile(1)))},"
            + "\"perFrameMicros\":\(f(perFrame)),\"frameMs\":\(frameMs)}"
    }
}
