import Foundation

public struct ControllerOptions: Sendable {
    public var policy: VoiceProcessingPolicy = .auto
    /// 工作线程往设备前面垫多少毫秒的声音（至少两个回调的量）。clear 的淡出在这之后开始。
    public var outputLeadMs: Double = 25
    /// 硬件时钟的设备打开后这么久还没有麦克风数据，就算这条通路坏了。
    public var watchdogSeconds: Double = 1.5
    /// 打开后这么久、收到的全是 0，就算没收到声音：真的麦克风在再安静的房间里也不会一直是 0。nil 不查。
    public var silenceSeconds: Double? = 3
    /// 只收不放时麦克风整天开着：中途这么久没来数据（睡眠唤醒之后、驱动出错）就重新打开。
    public var stallSeconds: Double = 3
    /// 设备变化的通知常常一来一串：等这么久再看。
    public var changeDebounceSeconds: Double = 0.3
    public var tuning = PlaybackTuning()
    /// 话里叫它什么。启动器写在环境里，主机起音频进程时原样带过来；没有（例如直接从终端起）就是 Hammock。
    public var productName = ControllerOptions.productName(in: ProcessInfo.processInfo.environment)

    public init() {}

    static func productName(in environment: [String: String]) -> String {
        let given = environment["HAMMOCK_PRODUCT_NAME"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return given.isEmpty ? "Hammock" : given
    }
}

/// 从别的线程交给工作线程的事。
public enum ControllerEvent: Sendable {
    case command(HostCommand)
    /// 一行解析不了。只带原因，不带原文。
    case badLine(String)
    case permission(granted: Bool, generation: Int)
    case deviceChanged
}

/// 主状态机，只在工作线程上用。
///
///   start → 看麦克风授权 → 按声音出口选通路 → 打开设备 → 报 status
///     语音处理打不开（例如输入输出不是同一个设备，-10875）→ 退回普通通路，status 里 aec 为 false 并说明原因
///     打开后一段时间没有麦克风数据（看门狗）→ 语音处理退回普通通路；普通通路报 mic 'error'
///     有数据、但一直全是 0 → 语音处理换成普通通路再听；还是全 0 就换回来，报 silent（见 heardOnlyZeros）
///     设备变了（插拔耳机、换默认设备）→ 重新打开，重报 status
///   start 带 output: false（只收不放）→ 只开麦克风这一条通路：不开语音处理，不往扬声器环里写，打不开也不退到别的通路；
///     只有麦克风变了才重新打开；中途不来数据了也重新打开
///   stop → 关设备，回到空闲；静音和暂时不听也一并复位
///
/// 每轮 pump：把麦克风环里的采样交给 Engine，把 Engine 产出的声音补进扬声器环，让设备放到哪儿就记账到哪儿。
public final class Controller {
    private let device: AudioDevice
    private let authorizer: MicAuthorizer
    private let io: DeviceIO
    public let options: ControllerOptions
    private let now: () -> Double
    private let post: @Sendable (ControllerEvent) -> Void
    private let log: (String) -> Void
    private let ear: EarListening?

    private enum State: Equatable {
        case idle
        case authorizing(StartParams)
        case running
    }

    /// 收到的一直全是 0 时，查到哪一步了。出现过一个非零的采样就不再查；重新开始、换了设备从头来。
    private enum SilenceCheck {
        case notYet
        /// 语音处理那条听到的全是 0，正在不带回声消除的通路上再听。
        case tryingPlain
        /// 没有别的通路可试了，已经报给主机。
        case reported
    }

    private var state: State = .idle
    private var generation = 0
    private var muted = false
    private var gated = false

    private var params: StartParams?
    public private(set) var engine: Engine?
    public private(set) var opened: OpenedDevice?
    private var probe: DeviceProbe?
    private var openedAt: Double = 0
    private var lastInputAt: Double = 0
    private var watchdogPassed = false
    private var nonZeroInputSeen = false
    private var silence = SilenceCheck.notYet
    private var playedBase: Int64 = 0
    private var pendingCheckAt: Double?
    public private(set) var lastStatus: AudioStatus?
    private var droppedWhileIdle = 0

    private var outbox: [HelperMessage] = []
    private var micBuffer: [Float] = []
    private var renderBuffer: [Float] = []
    public private(set) var stats = WorkerStats()

    public init(device: AudioDevice, authorizer: MicAuthorizer, io: DeviceIO, options: ControllerOptions = ControllerOptions(),
                now: @escaping () -> Double, post: @escaping @Sendable (ControllerEvent) -> Void, log: @escaping (String) -> Void,
                ear: EarListening? = nil) {
        self.device = device
        self.authorizer = authorizer
        self.io = io
        self.options = options
        self.now = now
        self.post = post
        self.log = log
        self.ear = ear
    }

    /// 只收不放（start 的 output 为 false）。
    private var receiveOnly: Bool { params?.output == false }
    /// 能放音的引擎：还没开始、只收不放时是 nil。
    private var player: Engine? { receiveOnly ? nil : engine }

    public var isRunning: Bool { state == .running }
    public var isAuthorizing: Bool { if case .authorizing = state { true } else { false } }

    // MARK: - 事件

    public func handle(_ event: ControllerEvent) {
        switch event {
        case .command(let command):
            handle(command)
        case .badLine(let why):
            outbox.append(.error(code: "bad_message", message: why))
        case .permission(let granted, let gen):
            guard gen == generation, case .authorizing(let p) = state else { return }
            if granted {
                open(p)
            } else {
                state = .idle
                emitStatus(.denied, aec: false, route: device.probe().route, detail: "你没有允许 \(options.productName) 使用麦克风")
            }
        case .deviceChanged:
            if state == .running { pendingCheckAt = now() + options.changeDebounceSeconds }
        }
    }

    public func handle(_ command: HostCommand) {
        switch command {
        case .start(let p):
            switch state {
            case .running where params.map({ $0.sameAudio(as: p) }) ?? false:
                params = p
                if let lastStatus { outbox.append(.status(lastStatus)) }
                startEar(p)   // 只有听写变了也走这里：不用关麦克风重开
                return
            case .authorizing:
                state = .authorizing(p)   // 还在等用户答授权询问：换成新的参数接着等
                return
            case .running:
                closeDevice()   // 参数变了：关掉重开
                state = .idle
            case .idle:
                break
            }
            generation += 1
            switch authorizer.status() {
            case .authorized:
                open(p)
            case .notDetermined:
                state = .authorizing(p)
                outbox.append(.permission(mic: "asking"))
                let gen = generation
                let post = self.post
                authorizer.request { granted in post(.permission(granted: granted, generation: gen)) }
            case .denied:
                emitStatus(.denied, aec: false, route: device.probe().route, detail: "系统设置里没有允许 \(options.productName) 使用麦克风")
            case .restricted:
                emitStatus(.denied, aec: false, route: device.probe().route, detail: "麦克风被系统限制使用")
            }
        case .stop:
            stop()
        case .play(let stream, _, let pcm):
            if let player {
                player.play(stream: stream, pcm: pcm)
            } else {
                droppedWhileIdle += 1
                if droppedWhileIdle == 1 { log(receiveOnly ? "只收不放，丢掉播放的声音" : "还没有 start，丢掉播放的声音") }
            }
        case .end(let stream):
            if let player { player.end(stream: stream) } else { outbox.append(.played(stream: stream, ms: 0, done: true)) }
        case .clear(let stream):
            if let engine = player, let o = opened {
                let reply = engine.clear(stream: stream)
                // 淡出从工作线程写到的位置开始；设备前面已经垫着的那一点会先放完。记下来，真机验证时看。
                let ahead = engine.timelineWritten - (playedBase + io.speakerRead)
                if !reply.stream.isEmpty {
                    log("clear：句子 \(reply.stream) 放了 \(reply.ms) 毫秒（含淡出），设备前面还垫着 \(Int(Double(ahead) * 1000 / Double(o.outputRate))) 毫秒")
                }
            } else {
                outbox.append(.played(stream: "", ms: 0, done: false))
            }
        case .mute(let m):
            muted = m
            engine?.muted = m
            if m { dropHeard() }
        case .gate(let g):
            gated = g
            engine?.gated = g
            if g { dropHeard() }
        }
    }

    /// 关设备，回到空闲。
    public func stop() {
        closeDevice()
        generation += 1
        state = .idle
        muted = false
        gated = false
    }

    // MARK: - 每一轮

    public func pump() {
        guard state == .running, let first = engine else { return }
        let started = DispatchTime.now().uptimeNanoseconds
        var inputFrames = 0
        while true {
            let n = io.drainMic(into: &micBuffer)
            if n == 0 { break }
            micBuffer.withUnsafeBufferPointer { buf in
                let chunk = UnsafeBufferPointer(rebasing: buf[0..<n])
                if !nonZeroInputSeen, chunk.contains(where: { $0 != 0 }) { nonZeroInputSeen = true }
                first.capture(chunk)
            }
            inputFrames += n
        }
        first.acknowledge(playedUpTo: playedBase + io.speakerRead)
        let outputFrames = topUp()
        first.acknowledge(playedUpTo: playedBase + io.speakerRead)

        if inputFrames > 0 { lastInputAt = now() }
        if let o = opened, o.watchdog, !watchdogPassed {
            if io.inputFrames > 0 {
                watchdogPassed = true
            } else if now() - openedAt > options.watchdogSeconds {
                watchdogFired()
            }
        } else if receiveOnly, opened?.watchdog == true, now() - lastInputAt > options.stallSeconds {
            inputStalled()
        }
        if let limit = options.silenceSeconds, watchdogPassed, !nonZeroInputSeen, silence != .reported, now() - openedAt > limit {
            heardOnlyZeros()
        }
        if let at = pendingCheckAt, now() >= at {
            pendingCheckAt = nil
            recheckDevice()
        }

        for line in first.takeLogs() { log(line) }
        forward(first)
        if let current = engine, current !== first {
            outbox.append(contentsOf: current.takeOutbox())
        }
        io.outputActive = engine?.hasRenderableAudio ?? false
        let elapsed = Double(DispatchTime.now().uptimeNanoseconds - started) / 1000
        stats.record(micros: elapsed, inputFrames: inputFrames, outputFrames: outputFrames)
        io.kick()
    }

    public func takeOutbox() -> [HelperMessage] {
        defer { outbox.removeAll(keepingCapacity: true) }
        return outbox
    }

    /// 把引擎要往外发的收过来，顺手喂听写。听写吃的就是真正上送的那几帧：静音、暂时不听、等用户停一下的时候没有帧，它自然也听不到。
    private func forward(_ engine: Engine) {
        let messages = engine.takeOutbox()
        if let ear, params?.ear != nil {
            if engine.takeMidway() { ear.missed() }
            let at = now() * 1000
            for case .audio(_, let pcm) in messages { ear.hear(pcm, at: at) }
        }
        outbox.append(contentsOf: messages)
    }

    /// 静音、暂时不听：之前收到的先交出去，再让听写把听到一半的作废。
    private func dropHeard() {
        if let engine { forward(engine) }
        ear?.discard()
    }

    // MARK: - 打开和关闭

    private func open(_ p: StartParams) {
        let probe = device.probe()
        guard probe.hasInput else {
            state = .idle
            emitStatus(.unavailable, aec: false, route: probe.route, detail: probe.detail ?? "没有找到麦克风")
            return
        }
        guard let (opened, note) = openWithFallback(route: probe.route, output: p.output) else {
            state = .idle
            return
        }
        let engine = Engine(params: p, deviceInputRate: opened.inputRate, deviceOutputRate: opened.outputRate, tuning: options.tuning)
        engine.muted = muted
        engine.gated = gated
        if opened.aec { engine.armRamp() }
        self.engine = engine
        params = p
        state = .running
        silence = .notYet
        adopt(opened, probe: probe)
        playedBase = 0
        topUp()
        emitStatus(.ok, aec: opened.aec, route: probe.route, detail: Self.join(opened.detail, note))
        startEar(p)
    }

    /// 麦克风开好之后才开听写；它开得好不好由它自己另外报，不耽误 status。
    private func startEar(_ p: StartParams) {
        if let e = p.ear { ear?.begin(e, inputRate: p.inputRate, frameMs: p.frameMs) } else { ear?.end() }
    }

    /// 按策略打开；语音处理打不开就退回普通通路。都打不开时报 status 并返回 nil。只收不放只有一条通路，不退。
    private func openWithFallback(route: Route, output: Bool) -> (OpenedDevice, String?)? {
        let path = output ? options.policy.path(for: route) : .inputOnly
        switch tryOpen(path) {
        case .success(let o):
            return (o, nil)
        case .failure(let e) where path == .voiceProcessing:
            let note = e.code == 0
                ? "\(e.message)；改用不带回声消除的通路"
                : "语音处理没能打开（\(e.code)）：\(e.message)；改用不带回声消除的通路"
            log(note)
            switch tryOpen(.plain) {
            case .success(let o): return (o, note)
            case .failure(let e2):
                emitStatus(e2.mic == .unavailable ? .unavailable : .error, aec: false, route: route, detail: e2.description)
                return nil
            }
        case .failure(let e):
            emitStatus(e.mic == .unavailable ? .unavailable : .error, aec: false, route: route, detail: e.description)
            return nil
        }
    }

    private func tryOpen(_ path: DevicePath) -> Result<OpenedDevice, DeviceError> {
        io.reset()
        do {
            return .success(try device.open(path: path, io: io))
        } catch {
            device.close()
            io.reset()
            return .failure(error)
        }
    }

    private func adopt(_ o: OpenedDevice, probe: DeviceProbe) {
        opened = o
        self.probe = probe
        openedAt = now()
        lastInputAt = openedAt
        watchdogPassed = false
        nonZeroInputSeen = false
    }

    /// 设备重新打开了（看门狗、收到的全是 0、设备变化）：引擎接着用，时间线重新对齐。
    private func reopened(_ o: OpenedDevice, probe: DeviceProbe, note: String?) {
        guard let engine else { return }
        engine.changeDeviceRates(input: o.inputRate, output: o.outputRate)
        playedBase = engine.timelineWritten   // 环清空了：之前交出去的都算放过了
        if o.aec { engine.armRamp() }
        adopt(o, probe: probe)
        topUp()
        emitStatus(.ok, aec: o.aec, route: probe.route, detail: Self.join(o.detail, note))
    }

    private func closeDevice() {
        ear?.end()
        if state == .running { device.close() }
        io.reset()
        io.outputActive = false
        engine = nil
        params = nil
        opened = nil
        probe = nil
        pendingCheckAt = nil
    }

    private func teardown() {
        closeDevice()
        state = .idle
    }

    private func watchdogFired() {
        guard let o = opened, let probe else { return }
        if silence == .tryingPlain {
            // 换过来试的这条一个采样都不来：也是没声音，不能当成麦克风坏了把对话关掉。
            backToVoiceProcessing(probe)
            return
        }
        let seconds = String(format: "%.1f", options.watchdogSeconds)
        device.close()
        io.reset()
        if o.path == .voiceProcessing {
            let note = "语音处理打开了，但 \(seconds) 秒内麦克风没有数据；改用不带回声消除的通路"
            log(note)
            switch tryOpen(.plain) {
            case .success(let n):
                reopened(n, probe: probe, note: note)
            case .failure(let e):
                teardown()
                emitStatus(.error, aec: false, route: probe.route, detail: e.description)
            }
        } else {
            teardown()
            emitStatus(.error, aec: false, route: probe.route, detail: "麦克风打开了，但 \(seconds) 秒内没有数据")
        }
    }

    /// 麦克风有数据、却一直全是 0。走语音处理的，先换成不带回声消除的通路再听：有声音就这么用着
    /// （它说话时先不听你说，主机本来就有这条退路）。还是全 0，或者本来就只有普通这一条，报给主机。
    private func heardOnlyZeros() {
        guard let o = opened, let probe else { return }
        if silence == .tryingPlain {
            backToVoiceProcessing(probe)
        } else if o.path == .voiceProcessing {
            let note = "语音处理打开了，但收到的全是 0；改用不带回声消除的通路再听"
            log(note)
            device.close()
            io.reset()
            guard case .success(let n) = tryOpen(.plain) else { return backToVoiceProcessing(probe) }
            silence = .tryingPlain
            reopened(n, probe: probe, note: note)
        } else {
            reportSilence()
        }
    }

    /// 不带回声消除的通路上也没有声音：换回来，报给主机。用户可能是自己按了静音，之后有声音了照常听。
    private func backToVoiceProcessing(_ probe: DeviceProbe) {
        device.close()
        io.reset()
        guard let (o, note) = openWithFallback(route: probe.route, output: !receiveOnly) else {
            teardown()
            return
        }
        reopened(o, probe: probe, note: note)
        reportSilence()
    }

    private func reportSilence() {
        silence = .reported
        log("麦克风开着，收到的全是 0：可能是麦克风被静音、选错了设备，或者系统把授权记在了别的程序名下、静默地拒绝了")
        outbox.append(.silent)
    }

    private func recheckDevice() {
        guard state == .running, let current = probe else { return }
        let fresh = device.probe()
        if receiveOnly, fresh.inputFingerprint == current.inputFingerprint {
            probe = fresh   // 换的是扬声器：麦克风接着开着，正在说的话不断
            return
        }
        guard fresh.fingerprint != current.fingerprint else { return }
        log("设备变了：\(current.fingerprint) → \(fresh.fingerprint)")
        reopen(fresh)
    }

    /// 只收不放：麦克风本来好好的，中途不来数据了。中间说了什么不知道，听到一半的那句不要。
    private func inputStalled() {
        let note = "麦克风 \(Int(options.stallSeconds)) 秒没有数据，重新打开"
        log(note)
        ear?.missed()
        reopen(device.probe(), note: note)
    }

    /// 关掉重开。打不开就回到空闲，status 里写明原因。
    private func reopen(_ fresh: DeviceProbe, note reason: String? = nil) {
        device.close()
        io.reset()
        guard fresh.hasInput else {
            teardown()
            emitStatus(.unavailable, aec: false, route: fresh.route, detail: fresh.detail ?? "麦克风不见了")
            return
        }
        guard let (o, note) = openWithFallback(route: fresh.route, output: !receiveOnly) else {
            teardown()
            return
        }
        silence = .notYet
        reopened(o, probe: fresh, note: Self.join(reason, note))
    }

    /// 把引擎产出的声音补进扬声器环，补到“垫着的量”为止。返回这次产出的采样数。只收不放时没有人取，不写。
    @discardableResult
    private func topUp() -> Int {
        guard let engine = player, let o = opened else { return 0 }
        let lead = max(Int(options.outputLeadMs * Double(o.outputRate) / 1000), 2 * io.maxOutputCallbackFrames)
        let fill = io.speakerFill
        guard fill < lead else { return 0 }
        let k = min(lead - fill, io.speakerSpace)
        guard k > 0 else { return 0 }
        if renderBuffer.count < k { renderBuffer = [Float](repeating: 0, count: max(k, 4096)) }
        renderBuffer.withUnsafeMutableBufferPointer { buf in
            let slice = UnsafeMutableBufferPointer(rebasing: buf[0..<k])
            engine.render(into: slice)
            _ = io.writeSpeaker(UnsafeBufferPointer(slice))
        }
        return k
    }

    private func emitStatus(_ mic: MicState, aec: Bool, route: Route, detail: String?) {
        let st = AudioStatus(mic: mic, aec: aec, route: route, detail: detail)
        lastStatus = st
        outbox.append(.status(st))
    }

    private static func join(_ a: String?, _ b: String?) -> String? {
        switch (a, b) {
        case (nil, nil): nil
        case (let x?, nil): x
        case (nil, let y?): y
        case (let x?, let y?): "\(x)；\(y)"
        }
    }
}
