/// 把一帧一帧的“有没有声音”（PauseDetector）连成一段一段的话：什么时候算开口，什么时候算停顿满了。
///
/// - 开口：最近 100 毫秒里有 60 毫秒有声音。敲一下键盘、碰一下桌子只有一两帧，不算。
///   晚这一点不要紧：送给识别器的声音从开口之前就开始（见 EarCore）。
/// - 停顿：从最后一帧有声音的算起，安静满 endMs。
/// - 停顿里孤零零的一帧有声音（鼠标咔哒一声）不算又开口了；紧跟在字尾后面的（隔不到 60 毫秒）算字尾。
///   数满的那一刻正好有一帧有声音：多等一帧再定，免得把刚接着说的切断。
public struct SpeechSpans: Sendable {
    public enum Event: Equatable, Sendable {
        case none
        /// 开口了。framesAgo：最早那帧有声音的在几帧之前（0 就是刚处理的这一帧）。
        case began(framesAgo: Int)
        /// 停顿满了，这一段到此为止。
        case ended
    }

    public private(set) var speaking = false
    /// 从最后一帧确认有声音的到现在过了几帧。只在 speaking 时有意义。
    public private(set) var quietFrames = 0

    private let endFrames: Int
    private let onsetWindow: Int
    private let onsetNeeded: Int
    private let tailGap: Int
    private let steadyRun: Int
    private var recent: [Bool] = []
    private var run = 0

    public init(endMs: Int, frameMs: Int = 20) {
        endFrames = Self.frames(endMs, frameMs)
        onsetWindow = Self.frames(100, frameMs)
        onsetNeeded = Self.frames(60, frameMs)
        tailGap = Self.frames(60, frameMs)
        steadyRun = Self.frames(40, frameMs)
    }

    /// 这么多毫秒至少要几帧。
    static func frames(_ ms: Int, _ frameMs: Int) -> Int { max(1, (ms + frameMs - 1) / frameMs) }

    public mutating func push(voiced: Bool) -> Event {
        run = voiced ? run + 1 : 0
        guard speaking else {
            recent.append(voiced)
            if recent.count > onsetWindow { recent.removeFirst() }
            guard voiced, recent.count(where: { $0 }) >= onsetNeeded, let first = recent.firstIndex(of: true) else { return .none }
            speaking = true
            quietFrames = 0
            let ago = recent.count - 1 - first
            recent.removeAll(keepingCapacity: true)
            return .began(framesAgo: ago)
        }
        quietFrames += 1
        if voiced, run >= steadyRun || quietFrames <= tailGap { quietFrames = 0 }
        guard !voiced, quietFrames >= endFrames else { return .none }
        speaking = false
        return .ended
    }

    /// 从头来：静音、暂时不听、停止。
    public mutating func reset() {
        speaking = false
        quietFrames = 0
        run = 0
        recent.removeAll(keepingCapacity: true)
    }
}
