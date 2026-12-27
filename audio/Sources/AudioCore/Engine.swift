import Foundation

/// 一次对话（一次 start 到 stop）里的全部声音逻辑，跑在工作线程上，不碰设备。
///
/// 上行：设备的麦克风采样 → 音量计 → 换算到主机要的采样率 → 切成 20 毫秒一帧 → 静音或暂时不听时丢掉，否则上送。
///   帧的 seq 从 0 起，只给真正发出去的帧编号。
///   暂时不听放开时用户已经说了一半：报 clipped，等到一次停顿再送（ResumeGuard）。静音放开是用户自己点的，马上就送。
/// 下行：主机给的声音 → 播放队列（按句子记账）→ 设备。
/// 音量：按麦克风采样计时，每 1/30 秒报一次；静音时“你的音量”报 0。
public final class Engine {
    public let params: StartParams
    public private(set) var deviceInputRate: Int
    public private(set) var deviceOutputRate: Int
    public let queue: PlaybackQueue

    public var muted = false {
        didSet {
            guard muted != oldValue else { return }
            if muted {
                inputMeter.reset()
                resume.open()
            } else if gated {
                resume.close()
            }
        }
    }
    public var gated = false {
        didSet {
            guard gated != oldValue, !muted else { return }
            if gated { resume.close() } else { pass(resume.release()) }
        }
    }

    private var captureResampler: StreamingResampler
    private var framer: Framer
    private var resume: ResumeGuard
    private var inputMeter: LevelMeter
    private var outputMeter: LevelMeter
    private var levelInterval: Int
    private var sinceLevel = 0
    private var seq = 0
    private var outbox: [HelperMessage] = []
    private var scratch: [Float] = []

    private var midway = false
    private var logs: [String] = []

    private var framesSeen = 0
    public private(set) var framesSent = 0
    public var framesHeld: Int { framesSeen - framesSent }
    public private(set) var inputFramesSeen: Int64 = 0

    public init(params: StartParams, deviceInputRate: Int, deviceOutputRate: Int, tuning: PlaybackTuning = PlaybackTuning()) {
        self.params = params
        self.deviceInputRate = deviceInputRate
        self.deviceOutputRate = deviceOutputRate
        queue = PlaybackQueue(sourceRate: params.outputRate, deviceRate: deviceOutputRate, tuning: tuning)
        captureResampler = StreamingResampler(inputRate: deviceInputRate, outputRate: params.inputRate)
        framer = Framer(frameSize: params.frameSamples)
        resume = ResumeGuard(sampleRate: params.inputRate, frameMs: params.frameMs)
        inputMeter = LevelMeter(sampleRate: deviceInputRate)
        outputMeter = LevelMeter(sampleRate: deviceOutputRate)
        levelInterval = max(1, deviceInputRate / 30)
    }

    // MARK: - 上行

    public func capture(_ samples: UnsafeBufferPointer<Float>) {
        inputFramesSeen += Int64(samples.count)
        var offset = 0
        while offset < samples.count {
            let n = min(samples.count - offset, levelInterval - sinceLevel)
            let chunk = UnsafeBufferPointer(rebasing: samples[offset..<(offset + n)])
            if !muted { inputMeter.process(chunk) }
            scratch.removeAll(keepingCapacity: true)
            captureResampler.process(chunk, into: &scratch)
            for frame in framer.push(scratch) {
                framesSeen += 1
                if !muted { pass(resume.push(frame, echo: queue.isSounding)) }   // 静音时连看都不看
            }
            sinceLevel += n
            offset += n
            if sinceLevel >= levelInterval {
                sinceLevel = 0
                outbox.append(.level(input: muted ? 0 : inputMeter.level, output: outputMeter.level))
            }
        }
    }

    public func capture(_ samples: [Float]) {
        samples.withUnsafeBufferPointer { capture($0) }
    }

    private func pass(_ events: [ResumeGuard.Event]) {
        for event in events {
            switch event {
            case .send(let frame):
                outbox.append(.audio(seq: seq, pcm: frame))
                seq += 1
                framesSent += 1
            case .clipped:
                outbox.append(.clipped)
                logs.append("恢复收音时用户的话已经说了一半：剩下的不送，等他停一下")
            case .gaveUp:
                midway = true
                logs.append("等了很久没等到停顿，照常上送")
            }
        }
    }

    /// 接下来送的声音是不是从一句话的中间开始的（等停顿等得太久，不等了）。问过就清掉。
    func takeMidway() -> Bool {
        defer { midway = false }
        return midway
    }

    // MARK: - 下行

    public func play(stream: String, pcm: [Int16]) { queue.play(stream: stream, pcm: pcm) }
    public func end(stream: String) { queue.end(stream: stream) }

    /// clear 一定回且只回一条 played（done 为 false）。
    @discardableResult
    public func clear(stream: String?) -> (stream: String, ms: Int) {
        let reply = queue.clear(stream: stream)
        outbox.append(.played(stream: reply.stream, ms: reply.ms, done: false))
        return reply
    }

    public func render(into out: UnsafeMutableBufferPointer<Float>) {
        queue.render(into: out)
        outputMeter.process(UnsafeBufferPointer(out))
    }

    public func acknowledge(playedUpTo position: Int64) { queue.acknowledge(playedUpTo: position) }
    public func armRamp() { queue.armRamp() }
    public var hasRenderableAudio: Bool { queue.hasRenderableAudio }
    public var timelineWritten: Int64 { queue.written }

    /// 设备重新打开、采样率变了。
    public func changeDeviceRates(input: Int, output: Int) {
        if input != deviceInputRate {
            deviceInputRate = input
            captureResampler = StreamingResampler(inputRate: input, outputRate: params.inputRate)
            inputMeter = LevelMeter(sampleRate: input)
            levelInterval = max(1, input / 30)
            sinceLevel = 0
        }
        if output != deviceOutputRate {
            deviceOutputRate = output
            queue.changeDeviceRate(output)
            outputMeter = LevelMeter(sampleRate: output)
        }
    }

    public func takeOutbox() -> [HelperMessage] {
        let events = queue.takeEvents()
        defer { outbox.removeAll(keepingCapacity: true) }
        return events.isEmpty ? outbox : outbox + events
    }

    public func takeLogs() -> [String] {
        defer { logs.removeAll() }
        return logs + queue.takeLogs()
    }
}
