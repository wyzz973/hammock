/// 把连续的采样切成固定长度的帧（主机要的 20 毫秒）。不满一帧的留到下一次；reset 时丢掉。
public struct Framer {
    public let frameSize: Int
    private var pending: [Float] = []

    public init(frameSize: Int) {
        precondition(frameSize > 0)
        self.frameSize = frameSize
        pending.reserveCapacity(frameSize * 2)
    }

    /// 手里攒着、还不满一帧的采样个数。
    public var pendingCount: Int { pending.count }

    /// 送进一段采样，返回这次凑满的帧（PCM16）。
    public mutating func push(_ samples: [Float]) -> [[Int16]] {
        var frames: [[Int16]] = []
        var index = 0
        while index < samples.count {
            let take = min(frameSize - pending.count, samples.count - index)
            pending.append(contentsOf: samples[index..<(index + take)])
            index += take
            if pending.count == frameSize {
                frames.append(PCM.int16s(pending))
                pending.removeAll(keepingCapacity: true)
            }
        }
        return frames
    }

    public mutating func reset() {
        pending.removeAll(keepingCapacity: true)
    }
}
