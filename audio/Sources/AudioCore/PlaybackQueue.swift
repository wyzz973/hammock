import Foundation

public struct PlaybackTuning: Sendable, Equatable {
    /// 一句话开头先攒这么多再开始放，抗网络抖动。
    public var prebufferMs: Double = 60
    /// 攒不够也最多等这么久（从第一段声音到达算起）。
    public var prebufferTimeoutMs: Double = 120
    /// 放到一半断粮之后，再攒这么多才接着放。
    public var rebufferMs: Double = 40
    public var rebufferTimeoutMs: Double = 80
    /// clear 的淡出长度。
    public var fadeOutMs: Double = 60
    /// 语音处理刚打开时回声消除还没收敛：这段时间里放出的头这么多毫秒做淡入。
    public var rampInMs: Double = 200
    /// 队列里最多攒多少秒没放的声音，超过就丢掉新来的并报错。
    public var maxBufferedSeconds: Double = 120
    /// 尽快跑的文件设备用：一句话收到 end（声音全部到齐）才开始放，输出和声音到达的快慢无关。
    public var startOnlyWhenEnded = false

    public init() {}
}

/// 播放队列：按句子（stream）排队，记账“这一句实际放出了多少毫秒”。
///
/// 时间线：render 每产出一个采样（声音或静音）时间线就前进一格，单位是设备输出的采样。
/// 设备真正放到了哪儿由 acknowledge 告诉队列（工作线程从环形缓冲的读位置算出来）；
/// 一句话收到 end 并且最后一个采样已经被设备取走，才报 played（done 为 true）。
///
/// 规则：
///  - 句子按到达顺序放，一句放完（收到 end 且放空）紧接着放下一句，中间不留空。
///  - 收到新一句的声音，说明前面没结束的句子不会再有声音了：它们按收到 end 处理。
///  - 已经放完、清掉、结束的句子再来声音：丢掉（服务器常在打断之后还补发几段）。
///  - clear 正在放的句子：剩下的声音在 60 毫秒内淡出到零，回答里的毫秒数包括淡出那一段。
///  - armRamp 之后放出的头 200 毫秒声音做淡入（只算声音，不算中间的静音）。
public final class PlaybackQueue {
    public let sourceRate: Int
    public private(set) var deviceRate: Int
    public let tuning: PlaybackTuning
    /// 时间线上已经产出的采样数。
    public private(set) var written: Int64 = 0
    /// 时间线上最后一个有声音的采样之后的位置，和设备放到的位置。
    private var soundEnd: Int64 = 0
    private var played: Int64 = 0
    /// 交给设备的声音还没放完。
    public var isSounding: Bool { played < soundEnd }

    private final class Stream {
        let id: String
        var fifo = SampleFIFO()
        var resampler: StreamingResampler?
        var ended = false
        var started = false
        var rebuffering = false
        var waitingSince: Int64
        var renderedMs: Double = 0
        var lastAudioEnd: Int64 = 0
        var fadeTotal = 0
        var fadeLeft = 0
        var fading: Bool { fadeTotal > 0 }

        init(id: String, at position: Int64, resampler: StreamingResampler?) {
            self.id = id
            waitingSince = position
            self.resampler = resampler
        }
    }

    private struct Finished {
        var id: String
        var end: Int64
        var ms: Double
    }

    private var streams: [Stream] = []
    private var awaitingDone: [Finished] = []
    private var tombstones = BoundedSet(limit: 512)
    private var noted = BoundedSet(limit: 512)
    private var rampTotal = 0
    private var rampPos = 0
    private var events: [HelperMessage] = []
    private var logs: [String] = []
    private var scratch: [Float] = []

    public init(sourceRate: Int, deviceRate: Int, tuning: PlaybackTuning = PlaybackTuning()) {
        self.sourceRate = sourceRate
        self.deviceRate = deviceRate
        self.tuning = tuning
    }

    // MARK: - 命令

    public func play(stream id: String, pcm: [Int16]) {
        guard !pcm.isEmpty else { return }
        if tombstones.contains(id) {
            note(id, "丢掉句子 \(id) 迟到的声音（它已经放完或被清掉）")
            return
        }
        let stream: Stream
        if let existing = streams.first(where: { $0.id == id }) {
            if existing.ended {
                note(id, "丢掉句子 \(id) 在 end 之后到的声音")
                return
            }
            stream = existing
        } else {
            for s in streams where !s.ended { finishInput(s) }
            stream = Stream(id: id, at: written, resampler: makeResampler())
            streams.append(stream)
        }
        let floats = PCM.floats(pcm)
        let incoming = Int(Double(floats.count) * Double(deviceRate) / Double(sourceRate))
        if bufferedFrames + incoming > Int(tuning.maxBufferedSeconds * Double(deviceRate)) {
            if !noted.contains("full:" + id) {
                noted.insert("full:" + id)
                events.append(.error(code: "queue_full", message: "播放队列攒了太多没放的声音，丢掉了句子 \(id) 的一段"))
            }
            return
        }
        append(floats, to: stream)
    }

    public func end(stream id: String) {
        if tombstones.contains(id) { return }
        if let s = streams.first(where: { $0.id == id }) {
            if !s.ended { finishInput(s) }
            return
        }
        // 没收到过声音的一句：当作空句排进去，轮到它时报 0 毫秒。
        let s = Stream(id: id, at: written, resampler: nil)
        s.ended = true
        streams.append(s)
    }

    /// 返回回答 played（done 为 false）用的句子和毫秒数；这次没有清掉任何句子时句子是空字符串。
    /// 已经在淡出的句子（上一次 clear 清的）不再报一遍：淡出照常走完，免得语音前台为同一次打断告诉服务器两次。
    public func clear(stream target: String?) -> (stream: String, ms: Int) {
        if let id = target {
            defer { tombstones.insert(id) }
            if let index = streams.firstIndex(where: { $0.id == id }) {
                let s = streams[index]
                if s.fading { return ("", 0) }
                if index == 0 && s.started {
                    let ms = beginFade(s)
                    if s.fadeLeft == 0 { streams.remove(at: index) }   // 没有可淡出的声音了：现在就收
                    return (id, Self.round(ms))
                }
                streams.remove(at: index)
                return (id, Self.round(s.renderedMs))
            }
            if let index = awaitingDone.firstIndex(where: { $0.id == id }) {
                let f = awaitingDone.remove(at: index)
                return (id, Self.round(f.ms))
            }
            return ("", 0)
        }

        // 不指定句子：正在放的那一句淡出；排着的全部丢掉。回答说的是“听得见的那一句”。
        var reply: (String, Double)? = nil
        var keep: Stream? = nil
        if let head = streams.first, head.fading {
            keep = head.fadeLeft > 0 ? head : nil
        } else if let head = streams.first, head.started {
            reply = (head.id, beginFade(head))
            if head.fadeLeft > 0 { keep = head }
        }
        if reply == nil, let last = awaitingDone.last {
            reply = (last.id, last.ms)
        }
        if reply == nil, let waiting = streams.first(where: { !$0.fading }) {
            reply = (waiting.id, waiting.renderedMs)
        }
        for s in streams where s !== keep { tombstones.insert(s.id) }
        for f in awaitingDone { tombstones.insert(f.id) }
        streams = keep.map { [$0] } ?? []
        awaitingDone.removeAll()
        guard let reply else { return ("", 0) }
        return (reply.0, Self.round(reply.1))
    }

    /// 语音处理刚打开：接下来放出的 rampInMs 毫秒声音做淡入。
    public func armRamp() {
        rampTotal = frames(ms: tuning.rampInMs)
        rampPos = 0
    }

    public var rampRemaining: Int { max(0, rampTotal - rampPos) }

    // MARK: - 产出

    /// 产出 out.count 个采样（声音或静音），时间线前进同样多。
    public func render(into out: UnsafeMutableBufferPointer<Float>) {
        let n = out.count
        var i = 0
        while i < n {
            guard let s = streams.first else {
                zero(out, i, n - i)
                i = n
                break
            }
            let pos = written + Int64(i)

            if s.fading {
                let k = min(n - i, s.fadeLeft, s.fifo.count)
                if k > 0 {
                    s.fifo.read(into: out.baseAddress! + i, count: k)
                    let startIndex = s.fadeTotal - s.fadeLeft
                    for j in 0..<k { out[i + j] *= Curves.fadeOut(startIndex + j, of: s.fadeTotal) }
                    applyRamp(out, i, k)
                    s.fadeLeft -= k
                    i += k
                    soundEnd = pos + Int64(k)
                }
                if s.fadeLeft == 0 || s.fifo.count == 0 {
                    streams.removeFirst()   // 清掉的句子不报 done：回答 clear 时已经报过毫秒数
                }
                continue
            }

            if !s.started || s.rebuffering {
                if ready(s, at: pos) {
                    if s.ended && s.fifo.count == 0 {
                        complete(s, at: pos)
                        continue
                    }
                    s.started = true
                    s.rebuffering = false
                    continue
                }
                // 等：先放静音，等到超时那一刻再看（这一轮里不会有新声音进来）。
                let deadline = s.waitingSince + Int64(frames(ms: s.started ? tuning.rebufferTimeoutMs : tuning.prebufferTimeoutMs))
                var k = n - i
                if pos < deadline && !tuning.startOnlyWhenEnded { k = min(k, Int(deadline - pos)) }
                zero(out, i, k)
                i += k
                continue
            }

            if s.fifo.count > 0 {
                let k = min(n - i, s.fifo.count)
                s.fifo.read(into: out.baseAddress! + i, count: k)
                applyRamp(out, i, k)
                s.renderedMs += Double(k) * 1000 / Double(deviceRate)
                s.lastAudioEnd = pos + Int64(k)
                soundEnd = s.lastAudioEnd
                i += k
                continue
            }

            if s.ended {
                complete(s, at: pos)
                continue
            }
            // 断粮：标记重新缓冲，从此刻开始计超时。
            s.rebuffering = true
            s.waitingSince = pos
        }
        written += Int64(n)
    }

    /// 设备已经放到时间线的 position：放完的句子报 done。
    public func acknowledge(playedUpTo position: Int64) {
        played = max(played, position)
        while let f = awaitingDone.first, f.end <= position {
            awaitingDone.removeFirst()
            tombstones.insert(f.id)
            events.append(.played(stream: f.id, ms: Self.round(f.ms), done: true))
        }
    }

    /// 此刻有没有能放的声音，或者还有句子等着设备放完。尽快跑的文件设备据此决定时钟走不走。
    public var hasRenderableAudio: Bool {
        if !awaitingDone.isEmpty { return true }
        guard let s = streams.first else { return false }
        if s.fading { return s.fifo.count > 0 }
        if s.started && !s.rebuffering { return s.fifo.count > 0 || s.ended }
        if s.ended { return true }
        return s.fifo.count > 0 && ready(s, at: written)
    }

    /// 队列里还没放的声音（设备采样数）。
    public var bufferedFrames: Int { streams.reduce(0) { $0 + $1.fifo.count } }

    /// 正在排队或正在放的句子（诊断和测试用）。
    public var streamIDs: [String] { streams.map(\.id) }
    public var pendingDone: [String] { awaitingDone.map(\.id) }

    /// 设备换了、采样率变了：把还没放的声音换算到新的采样率，接着放。
    public func changeDeviceRate(_ newRate: Int) {
        guard newRate != deviceRate, newRate > 0 else { return }
        let ratio = Double(newRate) / Double(deviceRate)
        for s in streams {
            if s.fifo.count > 0 {
                let converted = StreamingResampler.convert(s.fifo.drainAll(), from: deviceRate, to: newRate)
                s.fifo.append(converted)
            }
            if !s.ended { s.resampler = sourceRate == newRate ? nil : StreamingResampler(inputRate: sourceRate, outputRate: newRate) }
            if s.fading {
                s.fadeTotal = max(1, Int(Double(s.fadeTotal) * ratio))
                s.fadeLeft = min(s.fifo.count, Int(Double(s.fadeLeft) * ratio))
            }
        }
        rampTotal = Int(Double(rampTotal) * ratio)
        rampPos = Int(Double(rampPos) * ratio)
        deviceRate = newRate
    }

    public func takeEvents() -> [HelperMessage] {
        defer { events.removeAll(keepingCapacity: true) }
        return events
    }

    public func takeLogs() -> [String] {
        defer { logs.removeAll() }
        return logs
    }

    // MARK: - 内部

    private func makeResampler() -> StreamingResampler? {
        sourceRate == deviceRate ? nil : StreamingResampler(inputRate: sourceRate, outputRate: deviceRate)
    }

    private func append(_ floats: [Float], to s: Stream) {
        if let r = s.resampler {
            scratch.removeAll(keepingCapacity: true)
            r.process(floats, into: &scratch)
            s.fifo.append(scratch)
        } else {
            s.fifo.append(floats)
        }
    }

    /// 这一句不会再有声音了：把换算器里压着的尾巴放出来。
    private func finishInput(_ s: Stream) {
        s.ended = true
        if let r = s.resampler {
            scratch.removeAll(keepingCapacity: true)
            r.flush(into: &scratch)
            s.fifo.append(scratch)
            s.resampler = nil
        }
    }

    private func ready(_ s: Stream, at pos: Int64) -> Bool {
        if s.ended { return true }
        if tuning.startOnlyWhenEnded { return false }
        let threshold = frames(ms: s.started ? tuning.rebufferMs : tuning.prebufferMs)
        if s.fifo.count >= threshold { return true }
        let timeout = Int64(frames(ms: s.started ? tuning.rebufferTimeoutMs : tuning.prebufferTimeoutMs))
        return s.fifo.count > 0 && pos - s.waitingSince >= timeout
    }

    /// 开始淡出，返回这一句最终会放出的毫秒数（已经放的加上淡出那段）。
    private func beginFade(_ s: Stream) -> Double {
        if !s.fading {
            let length = min(frames(ms: tuning.fadeOutMs), s.fifo.count)
            s.ended = true
            s.resampler = nil
            s.fifo.truncate(to: length)
            s.fadeTotal = max(length, 1)
            s.fadeLeft = length
            if length > 0 {
                s.renderedMs += Double(length) * 1000 / Double(deviceRate)
            }
        }
        tombstones.insert(s.id)
        return s.renderedMs
    }

    private func complete(_ s: Stream, at pos: Int64) {
        streams.removeFirst()
        tombstones.insert(s.id)   // 已经全部交给设备：再来的声音都是迟到的
        let end = s.renderedMs > 0 ? s.lastAudioEnd : pos
        awaitingDone.append(Finished(id: s.id, end: end, ms: s.renderedMs))
    }

    private func applyRamp(_ out: UnsafeMutableBufferPointer<Float>, _ start: Int, _ count: Int) {
        guard rampPos < rampTotal else { return }
        for j in 0..<count {
            guard rampPos < rampTotal else { break }
            out[start + j] *= Curves.fadeIn(rampPos, of: rampTotal)
            rampPos += 1
        }
    }

    private func zero(_ out: UnsafeMutableBufferPointer<Float>, _ start: Int, _ count: Int) {
        guard count > 0 else { return }
        (out.baseAddress! + start).update(repeating: 0, count: count)
    }

    private func frames(ms: Double) -> Int { Int((ms * Double(deviceRate) / 1000).rounded()) }

    private func note(_ key: String, _ text: String) {
        guard !noted.contains(key) else { return }
        noted.insert(key)
        logs.append(text)
    }

    static func round(_ ms: Double) -> Int { Int(ms.rounded()) }
}

/// 先进先出的浮点队列。读走的部分攒多了再整体搬一次。
struct SampleFIFO {
    private var storage: [Float] = []
    private var head = 0

    var count: Int { storage.count - head }

    mutating func append(_ samples: [Float]) {
        storage.append(contentsOf: samples)
    }

    mutating func read(into dst: UnsafeMutablePointer<Float>, count n: Int) {
        precondition(n <= count)
        storage.withUnsafeBufferPointer { src in
            dst.update(from: src.baseAddress! + head, count: n)
        }
        head += n
        if head > 65_536 && head * 2 > storage.count {
            storage.removeFirst(head)
            head = 0
        }
    }

    mutating func truncate(to n: Int) {
        if n < count { storage.removeLast(count - n) }
    }

    mutating func drainAll() -> [Float] {
        defer { storage.removeAll(keepingCapacity: true); head = 0 }
        return Array(storage[head...])
    }
}

/// 只记最近 limit 个的集合。
struct BoundedSet {
    let limit: Int
    private var order: [String] = []
    private var members: Set<String> = []

    init(limit: Int) { self.limit = limit }

    func contains(_ s: String) -> Bool { members.contains(s) }

    mutating func insert(_ s: String) {
        guard !members.contains(s) else { return }
        members.insert(s)
        order.append(s)
        if order.count > limit {
            members.remove(order.removeFirst())
        }
    }

    mutating func removeAll() {
        order.removeAll()
        members.removeAll()
    }
}
