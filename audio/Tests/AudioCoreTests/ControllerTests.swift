import Foundation
import Synchronization
import Testing
@testable import AudioCore

/// 假设备：只记账，不碰硬件。回调由测试代替：往 io 里推麦克风采样、从 io 里取要放的采样。
final class FakeDevice: AudioDevice, @unchecked Sendable {
    var onChange: (@Sendable () -> Void)?
    var probeValue = DeviceProbe(hasInput: true, route: .speaker, fingerprint: "built-in")
    var voiceProcessingError: DeviceError?
    var plainError: DeviceError?
    var inputOnlyError: DeviceError?
    var rates = (input: 16000, output: 24000)
    private(set) var opens: [DevicePath] = []
    private(set) var closes = 0

    func probe() -> DeviceProbe { probeValue }

    func open(path: DevicePath, io: DeviceIO) throws(DeviceError) -> OpenedDevice {
        opens.append(path)
        if path == .voiceProcessing, let e = voiceProcessingError { throw e }
        if path == .plain, let e = plainError { throw e }
        if path == .inputOnly, let e = inputOnlyError { throw e }
        return OpenedDevice(path: path, inputRate: rates.input, outputRate: rates.output, aec: path == .voiceProcessing, watchdog: true)
    }

    func close() { closes += 1 }
}

final class FakeAuthorizer: MicAuthorizer, @unchecked Sendable {
    var value: MicAuthorization
    var pending: (@Sendable (Bool) -> Void)?
    init(_ value: MicAuthorization) { self.value = value }
    func status() -> MicAuthorization { value }
    func request(_ completion: @escaping @Sendable (Bool) -> Void) { pending = completion }
}

/// 假听写：只记账。
final class FakeEar: EarListening {
    enum Call: Equatable { case begin(EarParams, Int, Int), hear([Int16], Double), discard, missed, end }
    private(set) var calls: [Call] = []
    func begin(_ params: EarParams, inputRate: Int, frameMs: Int) { calls.append(.begin(params, inputRate, frameMs)) }
    func hear(_ frame: [Int16], at ms: Double) { calls.append(.hear(frame, ms)) }
    func discard() { calls.append(.discard) }
    func missed() { calls.append(.missed) }
    func end() { if calls.last != .end { calls.append(.end) } }
    func take() -> [Call] { defer { calls = [] }; return calls }
}

final class Harness: @unchecked Sendable {
    let device = FakeDevice()
    let ear = FakeEar()
    let authorizer: FakeAuthorizer
    let io = DeviceIO()
    var clock = 0.0
    let posted = Mutex<[ControllerEvent]>([])
    var logs: [String] = []
    var silenceSeconds: Double? = 3
    lazy var controller: Controller = {
        var o = ControllerOptions()
        o.outputLeadMs = 25
        o.silenceSeconds = silenceSeconds
        o.productName = "Hammock"
        return Controller(device: device, authorizer: authorizer, io: io, options: o,
                          now: { [unowned self] in clock },
                          post: { [unowned self] e in posted.withLock { $0.append(e) } },
                          log: { [unowned self] in logs.append($0) },
                          ear: ear)
    }()

    init(_ auth: MicAuthorization = .authorized) { authorizer = FakeAuthorizer(auth) }

    func send(_ c: HostCommand) { controller.handle(c) }

    /// 把别的线程交来的事交回给状态机（模拟工作线程的下一轮）。
    func deliverPosted() {
        let events = posted.withLock { list in defer { list.removeAll() }; return list }
        for e in events { controller.handle(e) }
    }

    /// 到第 t 秒为止，每 0.1 秒来 10 毫秒的麦克风采样，全是 value。
    func hear(_ value: Float, until t: Double) {
        while clock < t - 0.001 {
            clock = min(clock + 0.1, t)
            io.pushInput([Float](repeating: value, count: 160))
            controller.pump()
        }
    }

    func out() -> [HelperMessage] { controller.takeOutbox() }
    func statuses(_ messages: [HelperMessage]) -> [AudioStatus] { messages.compactMap(\.statusValue) }
}

private let params = StartParams(inputRate: 16000, outputRate: 24000)

@Suite("主状态机")
struct ControllerTests {
    @Test func startOnSpeakersUsesVoiceProcessing() throws {
        let h = Harness()
        h.send(.start(params))
        let st = try #require(h.statuses(h.out()).last)
        #expect(st == AudioStatus(mic: .ok, aec: true, route: .speaker))
        #expect(h.device.opens == [.voiceProcessing])
        #expect(h.controller.engine?.queue.rampRemaining == 4800, "回声消除刚打开：头 200 毫秒淡入（24k）")
        #expect(h.io.speakerFill == 600, "开了就先垫 25 毫秒")
    }

    @Test func headphonesAndBluetoothSkipVoiceProcessing() throws {
        for route in [Route.headphones, .bluetooth] {
            let h = Harness()
            h.device.probeValue.route = route
            h.send(.start(params))
            let st = try #require(h.statuses(h.out()).last)
            #expect(st == AudioStatus(mic: .ok, aec: false, route: route))
            #expect(h.device.opens == [.plain])
        }
    }

    @Test func voiceProcessingFailureFallsBackToPlain() throws {
        let h = Harness()
        h.device.voiceProcessingError = DeviceError(code: -10875, message: "语音处理单元初始化失败")
        h.send(.start(params))
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .ok)
        #expect(!st.aec)
        #expect(st.detail?.contains("-10875") == true)
        #expect(h.device.opens == [.voiceProcessing, .plain])
        #expect(h.device.closes >= 1, "失败的那次要收掉")
        #expect(h.controller.engine?.queue.rampRemaining == 0, "没有回声消除就不用淡入")
    }

    @Test func bothPathsFail() throws {
        let h = Harness()
        h.device.voiceProcessingError = DeviceError(code: -10875, message: "x")
        h.device.plainError = DeviceError(code: -50, message: "输入单元初始化失败")
        h.send(.start(params))
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .error)
        #expect(!h.controller.isRunning)
    }

    @Test func noMicrophone() throws {
        let h = Harness()
        h.device.probeValue.hasInput = false
        h.send(.start(params))
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .unavailable)
        #expect(h.device.opens.isEmpty)
    }

    @Test func deniedAndRestricted() throws {
        for auth in [MicAuthorization.denied, .restricted] {
            let h = Harness(auth)
            h.send(.start(params))
            let st = try #require(h.statuses(h.out()).last)
            #expect(st.mic == .denied)
            #expect(h.device.opens.isEmpty, "没有授权就不打开设备")
            if auth == .denied { #expect(st.detail == "系统设置里没有允许 Hammock 使用麦克风") }
        }
    }

    @Test func productNameComesFromTheEnvironment() {
        #expect(ControllerOptions.productName(in: ["HAMMOCK_PRODUCT_NAME": " Hammock\n"]) == "Hammock")
        for none in [[:], ["HAMMOCK_PRODUCT_NAME": " "]] { #expect(ControllerOptions.productName(in: none) == "Hammock") }
    }

    @Test func askingThenGranted() throws {
        let h = Harness(.notDetermined)
        h.send(.start(params))
        let first = h.out()
        #expect(first == [.permission(mic: "asking")], "先告诉主机在等授权，不报 status")
        #expect(h.controller.isAuthorizing)
        h.authorizer.value = .authorized
        h.authorizer.pending?(true)
        h.deliverPosted()
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .ok)
    }

    @Test func askingThenDenied() throws {
        let h = Harness(.notDetermined)
        h.send(.start(params))
        _ = h.out()
        h.authorizer.pending?(false)
        h.deliverPosted()
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .denied)
        #expect(st.detail == "你没有允许 Hammock 使用麦克风")
        #expect(h.device.opens.isEmpty)
    }

    @Test func stopWhileAskingIgnoresTheLateAnswer() {
        let h = Harness(.notDetermined)
        h.send(.start(params))
        h.send(.stop)
        h.authorizer.pending?(true)
        h.deliverPosted()
        _ = h.out()
        #expect(h.device.opens.isEmpty)
        #expect(!h.controller.isRunning)
    }

    @Test func sameStartTwiceRepeatsTheStatus() throws {
        let h = Harness()
        h.send(.start(params))
        _ = h.out()
        h.send(.start(params))
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .ok)
        #expect(h.device.opens.count == 1)
        h.send(.start(StartParams(inputRate: 24000, outputRate: 24000)))
        #expect(h.device.opens.count == 2, "参数变了：关掉重开")
        #expect(h.controller.engine?.params.inputRate == 24000)
    }

    @Test func micFramesFlowThroughTheRing() throws {
        let h = Harness()
        h.send(.start(params))
        _ = h.out()
        h.io.pushInput([Float](repeating: 0.1, count: 1600))   // 100 毫秒
        h.controller.pump()
        let frames = h.out().compactMap(\.audioFrame)
        #expect(frames.count == 5)
        #expect(frames.allSatisfy { $0.pcm.allSatisfy { $0 == PCM.int16(0.1) } })
    }

    @Test func playbackAccountingThroughTheRing() throws {
        let h = Harness()
        h.device.probeValue.route = .headphones   // 不开语音处理：没有头 200 毫秒的淡入，逐个采样好比
        h.send(.start(params))
        _ = h.out()
        let tone = Signal.constant(8192, count: 2400)   // 100 毫秒（24k，和设备一样，不换算）
        h.send(.play(stream: "r1", seq: 0, pcm: tone))
        h.send(.end(stream: "r1"))
        var heard: [Float] = []
        var done: [(String, Int, Bool)] = []
        for _ in 0..<20 {
            h.controller.pump()
            done += h.out().compactMap(\.playedValue).map { ($0.stream, $0.ms, $0.done) }
            heard += h.io.pullOutput(count: 240)   // 设备每次取 10 毫秒
        }
        #expect(done.count == 1)
        #expect(done.first.map { $0.0 == "r1" && $0.1 == 100 && $0.2 } == true)
        let audio = heard.filter { $0 != 0 }
        #expect(audio.count == 2400)
        #expect(h.io.underrunFrames == 0, "工作线程一直垫在设备前面")
    }

    @Test func clearAndEndBeforeStart() {
        let h = Harness()
        h.send(.clear(stream: nil))
        h.send(.end(stream: "x"))
        h.send(.play(stream: "x", seq: 0, pcm: [1, 2, 3]))
        let out = h.out().compactMap(\.playedValue)
        #expect(out.count == 2)
        #expect(out[0].stream == "" && !out[0].done)
        #expect(out[1].stream == "x" && out[1].done && out[1].ms == 0)
    }

    @Test func watchdogFallsBackWhenVoiceProcessingGivesNoInput() throws {
        let h = Harness()
        h.send(.start(params))
        _ = h.out()
        h.clock = 1.0
        h.controller.pump()
        #expect(h.statuses(h.out()).isEmpty)
        h.clock = 1.6
        h.controller.pump()
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .ok && !st.aec)
        #expect(st.detail?.contains("没有数据") == true)
        #expect(h.device.opens == [.voiceProcessing, .plain])
        h.clock = 3.2
        h.controller.pump()
        let st2 = try #require(h.statuses(h.out()).last)
        #expect(st2.mic == .error, "普通通路也没有数据：报错")
        #expect(!h.controller.isRunning)
    }

    @Test func watchdogPassesOnceInputArrives() {
        let h = Harness()
        h.send(.start(params))
        _ = h.out()
        h.io.pushInput([Float](repeating: 0.01, count: 160))
        h.controller.pump()
        h.clock = 5
        h.controller.pump()
        #expect(h.statuses(h.out()).isEmpty)
        #expect(h.device.opens == [.voiceProcessing])
    }

    @Test func deviceChangeReopensAndReportsAgain() throws {
        let h = Harness()
        h.send(.start(params))
        _ = h.out()
        h.io.pushInput([Float](repeating: 0.01, count: 160))
        h.controller.pump()
        h.device.probeValue = DeviceProbe(hasInput: true, route: .headphones, fingerprint: "headphones")
        h.controller.handle(.deviceChanged)
        h.clock = 0.1
        h.controller.pump()
        #expect(h.statuses(h.out()).isEmpty, "等通知停下来再看")
        h.clock = 0.5
        h.controller.pump()
        let st = try #require(h.statuses(h.out()).last)
        #expect(st == AudioStatus(mic: .ok, aec: false, route: .headphones))
        #expect(h.device.opens == [.voiceProcessing, .plain])
    }

    @Test func deviceChangeWithSameDevicesIsIgnored() {
        let h = Harness()
        h.send(.start(params))
        _ = h.out()
        h.controller.handle(.deviceChanged)
        h.clock = 1
        h.io.pushInput([Float](repeating: 0.01, count: 160))
        h.controller.pump()
        #expect(h.statuses(h.out()).isEmpty)
        #expect(h.device.opens.count == 1)
    }

    @Test func stopResetsMuteAndGate() {
        let h = Harness()
        h.send(.start(params))
        h.send(.mute(true))
        h.send(.stop)
        h.send(.start(params))
        _ = h.out()
        h.io.pushInput([Float](repeating: 0.1, count: 320))
        h.controller.pump()
        #expect(h.out().compactMap(\.audioFrame).count == 1, "新的一次对话不带上次的静音")
    }

    @Test func badLinesBecomeErrors() {
        let h = Harness()
        h.controller.handle(.badLine("缺少 type"))
        #expect(h.out() == [.error(code: "bad_message", message: "缺少 type")])
    }
}

/// 麦克风有数据、却一直是 0：语音处理那条自己坏了、麦克风被静音、选了没声音的设备，或者系统静默地拒绝了。
@Suite("麦克风开着，收到的全是 0")
struct SilentInputTests {
    /// 已经开始、把开头的 status 取走的。
    private func started(_ route: Route = .speaker) -> Harness {
        let h = Harness()
        h.device.probeValue.route = route
        h.send(.start(params))
        _ = h.out()
        return h
    }

    /// 走语音处理的：换成不带回声消除的通路再听。还没查完，先不说。
    @Test func triesThePlainPathFirst() throws {
        let h = started()
        h.hear(0, until: 2.9)
        #expect(h.device.opens == [.voiceProcessing])
        h.hear(0, until: 3.2)
        #expect(h.device.opens == [.voiceProcessing, .plain])
        let out = h.out()
        let st = try #require(h.statuses(out).last)
        #expect(st.mic == .ok && !st.aec)
        #expect(st.detail?.contains("全是 0") == true)
        #expect(!out.contains(.silent))
    }

    /// 换过去有声音了：就这么用着。之后没人说话，安静不等于没声音，不再管。
    @Test func staysOnThePlainPathOnceItHearsSomething() {
        let h = started()
        h.hear(0, until: 3.2)
        h.hear(0.001, until: 3.4)
        _ = h.out()
        h.hear(0, until: 60)
        let out = h.out()
        #expect(h.device.opens == [.voiceProcessing, .plain])
        #expect(h.statuses(out).isEmpty)
        #expect(!out.contains(.silent))
    }

    /// 换过去还是全 0：换回带回声消除的，报一次。用户可能是自己按了静音：对话不断，有声音了照常听。
    @Test func goesBackAndReportsWhenBothAreSilent() throws {
        let h = started()
        h.hear(0, until: 6.0)
        #expect(!h.out().contains(.silent), "普通通路也要听满 3 秒")
        h.hear(0, until: 6.4)
        #expect(h.device.opens == [.voiceProcessing, .plain, .voiceProcessing])
        let out = h.out()
        let st = try #require(h.statuses(out).last)
        #expect(st.mic == .ok && st.aec)
        #expect(out.filter { $0 == .silent }.count == 1)
        h.hear(0, until: 60)
        let later = h.out()
        #expect(h.device.opens.count == 3, "不来回换")
        #expect(!later.contains(.silent) && h.statuses(later).isEmpty)
        h.hear(0.1, until: 60.5)
        #expect(h.out().compactMap(\.audioFrame).contains { $0.pcm.contains { $0 != 0 } })
        #expect(h.controller.isRunning)
    }

    /// 一打开走的就是普通通路：没有别的可换，直接报。
    @Test(arguments: [Route.bluetooth, .headphones])
    func reportsRightAwayWithoutVoiceProcessing(_ route: Route) {
        let h = started(route)
        h.hear(0, until: 2.9)
        #expect(!h.out().contains(.silent))
        h.hear(0, until: 30)
        let out = h.out()
        #expect(out.filter { $0 == .silent }.count == 1)
        #expect(h.statuses(out).isEmpty)
        #expect(h.device.opens == [.plain])
    }

    @Test func reportsRightAwayWhenVoiceProcessingNeverOpened() {
        let h = Harness()
        h.device.voiceProcessingError = DeviceError(code: -10875, message: "语音处理单元初始化失败")
        h.send(.start(params))
        h.hear(0, until: 3.2)
        #expect(h.out().filter { $0 == .silent }.count == 1)
        #expect(h.device.opens == [.voiceProcessing, .plain])
    }

    @Test func oneSampleIsEnough() {
        let h = started()
        h.io.pushInput([0, 0, 0.00001, 0])
        h.controller.pump()
        h.hear(0, until: 30)
        #expect(h.device.opens == [.voiceProcessing])
        #expect(!h.out().contains(.silent))
    }

    /// 在 Hammock 里点了静音、或者暂时不听：麦克风照样有声音，不算。
    @Test func mutingInsideTheAppDoesNotCount() {
        for command in [HostCommand.mute(true), .gate(true)] {
            let h = started()
            h.send(command)
            h.hear(0.01, until: 10)
            #expect(h.device.opens == [.voiceProcessing])
            #expect(!h.out().contains(.silent))
        }
    }

    /// 换了设备、新的一次对话：从头查。
    @Test func startsOverWithANewDeviceOrConversation() {
        let h = started()
        h.hear(0, until: 6.4)
        #expect(h.out().contains(.silent))
        h.device.probeValue = DeviceProbe(hasInput: true, route: .headphones, fingerprint: "headphones")
        h.controller.handle(.deviceChanged)
        h.hear(0, until: 9.5)   // 6.7 秒左右重新打开的
        #expect(h.device.opens.last == .plain)
        #expect(!h.out().contains(.silent))
        h.hear(0, until: 10.2)
        #expect(h.out().filter { $0 == .silent }.count == 1)

        h.device.probeValue = DeviceProbe(hasInput: true, route: .speaker, fingerprint: "built-in")
        h.send(.stop)
        h.send(.start(params))
        let opens = h.device.opens.count
        h.hear(0, until: 16.8)
        #expect(h.device.opens.dropFirst(opens) == [.plain, .voiceProcessing])
        #expect(h.out().filter { $0 == .silent }.count == 1)
    }

    /// 正在普通通路上试的时候换了设备：试的那次不算数。
    @Test func aNewDeviceDuringTheTrialStartsOver() {
        let h = started()
        h.hear(0, until: 3.2)
        h.device.probeValue = DeviceProbe(hasInput: true, route: .speaker, fingerprint: "monitor")
        h.controller.handle(.deviceChanged)
        h.hear(0, until: 6.4)   // 3.5 秒左右重新打开的，还没满 3 秒
        #expect(h.device.opens == [.voiceProcessing, .plain, .voiceProcessing])
        #expect(!h.out().contains(.silent))
        h.hear(0, until: 6.8)
        #expect(h.device.opens.last == .plain)
        #expect(!h.out().contains(.silent))
    }

    @Test func reportsWhenThePlainPathCannotBeOpened() throws {
        let h = started()
        h.device.plainError = DeviceError(code: -50, message: "输入单元初始化失败")
        h.hear(0, until: 3.2)
        #expect(h.device.opens == [.voiceProcessing, .plain, .voiceProcessing])
        let out = h.out()
        #expect(try #require(h.statuses(out).last) == AudioStatus(mic: .ok, aec: true, route: .speaker))
        #expect(out.filter { $0 == .silent }.count == 1)
        #expect(h.controller.isRunning)
    }

    /// 普通通路打开了却一个采样都不来：也是没声音，不能当成麦克风坏了把对话关掉。
    @Test func reportsWhenThePlainPathDeliversNothing() throws {
        let h = started()
        h.hear(0, until: 2.9)
        h.clock = 3.1
        h.controller.pump()
        #expect(h.device.opens == [.voiceProcessing, .plain], "换过去了，之后一个采样都没来")
        _ = h.out()
        h.clock = 5
        h.controller.pump()
        #expect(h.device.opens == [.voiceProcessing, .plain, .voiceProcessing])
        let out = h.out()
        #expect(try #require(h.statuses(out).last).aec)
        #expect(out.filter { $0 == .silent }.count == 1)
        #expect(h.controller.isRunning)
    }

    @Test func givesUpWhenNothingOpensOnTheWayBack() throws {
        let h = started()
        h.hear(0, until: 3.2)
        _ = h.out()
        h.device.voiceProcessingError = DeviceError(code: -10875, message: "x")
        h.device.plainError = DeviceError(code: -50, message: "输入单元初始化失败")
        h.hear(0, until: 6.4)
        let out = h.out()
        #expect(try #require(h.statuses(out).last).mic == .error)
        #expect(!out.contains(.silent))
        #expect(!h.controller.isRunning)
    }

    /// 来回换的时候它正在说话：接着放完，报的长度对得上。
    @Test func whatItIsSayingContinuesAcrossTheSwitch() {
        let h = started()
        h.send(.play(stream: "r1", seq: 0, pcm: Signal.constant(8192, count: 24_000 * 8)))
        h.send(.end(stream: "r1"))
        var played: [(String, Int, Bool)] = []
        for _ in 0..<900 {   // 9 秒，每次 10 毫秒
            h.clock += 0.01
            h.io.pushInput([Float](repeating: 0, count: 160))
            h.controller.pump()
            _ = h.io.pullOutput(count: 240)
            played += h.out().compactMap(\.playedValue).map { ($0.stream, $0.ms, $0.done) }
        }
        #expect(h.device.opens == [.voiceProcessing, .plain, .voiceProcessing])
        #expect(played.count == 1)
        #expect(played.first.map { $0.0 == "r1" && $0.1 == 8000 && $0.2 } == true)
    }

    /// 拿文件当麦克风时不查：文件里垫的静音就是 0。
    @Test func canBeTurnedOff() {
        let h = Harness()
        h.silenceSeconds = nil
        h.send(.start(params))
        h.hear(0, until: 30)
        #expect(h.device.opens == [.voiceProcessing])
        #expect(!h.out().contains(.silent))
    }
}

@Suite("主状态机和本机听写")
struct ControllerEarTests {
    private let ear = EarParams(locale: "zh-CN", endMs: 200)
    private var withEar: StartParams { StartParams(inputRate: 16000, outputRate: 24000, ear: ear) }

    @Test func opensAfterTheMicrophoneAndDoesNotDelayStatus() {
        let h = Harness()
        h.send(.start(withEar))
        #expect(h.statuses(h.out()).count == 1)
        #expect(h.ear.take() == [.begin(ear, 16000, 20)])
    }

    @Test func noEarUnlessAskedAndNoneWithoutAMicrophone() {
        let h = Harness()
        h.send(.start(params))
        h.io.pushInput([Float](repeating: 0.1, count: 320))
        h.controller.pump()
        #expect(h.ear.take() == [.end], "没要听写：一帧都不给")

        let denied = Harness(.denied)
        denied.send(.start(withEar))
        #expect(denied.ear.take().isEmpty)

        let broken = Harness()
        broken.device.voiceProcessingError = DeviceError(code: -1, message: "x")
        broken.device.plainError = DeviceError(code: -2, message: "y")
        broken.send(.start(withEar))
        #expect(!broken.ear.take().contains(.begin(ear, 16000, 20)))
    }

    /// 听写吃的就是上送给主机的那几帧，时刻是到手的那一刻。
    @Test func hearsExactlyTheFramesSentToTheHost() {
        let h = Harness()
        h.send(.start(withEar))
        _ = h.out()
        _ = h.ear.take()
        h.clock = 1.25
        h.io.pushInput((0..<960).map { Float($0) / 2000 })
        h.controller.pump()
        let sent = h.out().compactMap(\.audioFrame).map(\.pcm)
        #expect(sent.count == 3)
        #expect(h.ear.take() == sent.map { .hear($0, 1250) })
    }

    @Test func mutedAndGatedSoundNeverReachesIt() {
        for (on, off) in [(HostCommand.mute(true), HostCommand.mute(false)), (.gate(true), .gate(false))] {
            let h = Harness()
            h.send(.start(withEar))
            _ = h.ear.take()
            h.send(on)
            #expect(h.ear.take() == [.discard], "听到一半的作废")
            h.io.pushInput([Float](repeating: 0.1, count: 1600))
            h.controller.pump()
            #expect(h.ear.take().isEmpty)
            h.send(off)
            h.io.pushInput([Float](repeating: 0.1, count: 320))
            h.controller.pump()
            #expect(h.ear.take().count == 1)
        }
    }

    private func feed(_ h: Harness, _ s: [Int16]) {
        for chunk in Sound.frames(s) {
            h.io.pushInput(PCM.floats(chunk))
            h.controller.pump()
        }
    }

    /// 暂时不听放开时用户说了一半：上送和听写都不要这半句。没要听写时上送也一样不要。
    @Test func neitherTheHostNorTheEarGetsHalfASentence() {
        for p in [withEar, params] {
            let h = Harness()
            h.send(.start(p))
            feed(h, Sound.quiet(500))
            h.send(.gate(true))
            feed(h, Sound.talk(3))
            _ = h.ear.take()
            _ = h.out()
            h.send(.gate(false))
            feed(h, Sound.quiet(40) + Sound.talk(3) + Sound.quiet(180))
            let waiting = h.out()
            #expect(waiting.filter { $0 == .clipped }.count == 1)
            #expect(waiting.compactMap(\.audioFrame).isEmpty)
            #expect(waiting.contains { $0.type == "level" })
            #expect(h.ear.take().isEmpty)
            #expect(h.logs.contains { $0.contains("说了一半") })
            let next = Sound.quiet(20) + Sound.talk(3)
            feed(h, next)
            let sent = h.out().compactMap(\.audioFrame).map(\.pcm)
            #expect(sent.flatMap { $0 } == Sound.quiet(80) + next)
            #expect(h.ear.take() == (p.ear == nil ? [] : sent.map { .hear($0, 0) }), "停顿之后直接听，不用再等")
        }
    }

    /// 等了 5 秒没等到停顿：照常上送；听写自己先等到一次停顿，掐了头的半句不能当成一句。
    @Test func afterGivingUpOnlyTheEarKeepsWaiting() throws {
        let h = Harness()
        h.send(.start(withEar))
        feed(h, Sound.quiet(500))
        h.send(.gate(true))
        feed(h, Sound.talk(2))
        h.send(.gate(false))
        _ = h.ear.take()
        _ = h.out()
        feed(h, Sound.talk(27))
        let sent = h.out().compactMap(\.audioFrame)
        #expect(sent.count == (27 * 200 - 40 - 4980) / 20)
        let calls = h.ear.take()
        #expect(calls.first == .missed)
        #expect(calls.count == sent.count + 1)
        #expect(calls.dropFirst().allSatisfy { if case .hear = $0 { true } else { false } })
    }

    /// 刚放开又不听了：已经补送的那几帧先给听写，再让它作废，次序不能反。
    @Test func closingRightAwayDiscardsWhatWasJustSent() {
        let h = Harness()
        h.send(.start(withEar))
        feed(h, Sound.quiet(500))
        h.send(.gate(true))
        feed(h, Sound.quiet(300) + Sound.voice(40))
        _ = h.ear.take()
        _ = h.out()
        h.send(.gate(false))
        h.send(.gate(true))
        let calls = h.ear.take()
        #expect(calls.last == .discard)
        #expect(calls.count == h.out().compactMap(\.audioFrame).count + 1)
        h.controller.pump()
        #expect(h.ear.take().isEmpty)
    }

    @Test func changingOnlyTheEarKeepsTheMicrophoneOpen() {
        let h = Harness()
        h.send(.start(withEar))
        _ = h.out()
        _ = h.ear.take()
        h.send(.start(withEar))
        #expect(h.ear.take() == [.begin(ear, 16000, 20)], "重复的 start：状态再报一次")
        let faster = EarParams(locale: "zh-CN", endMs: 160)
        h.send(.start(StartParams(inputRate: 16000, outputRate: 24000, ear: faster)))
        #expect(h.ear.take() == [.begin(faster, 16000, 20)])
        h.send(.start(params))
        #expect(h.ear.take() == [.end])
        #expect(h.statuses(h.out()).count == 3)
        #expect(h.device.opens.count == 1)
        #expect(h.device.closes == 0)
    }

    @Test func stopAndDeviceLossEndIt() {
        let h = Harness()
        h.send(.start(withEar))
        _ = h.ear.take()
        h.send(.stop)
        #expect(h.ear.take() == [.end])

        h.send(.start(withEar))
        _ = h.ear.take()
        h.device.probeValue = DeviceProbe(hasInput: false, route: .unknown, fingerprint: "none")
        h.controller.handle(.deviceChanged)
        h.clock = 1
        h.controller.pump()
        #expect(h.ear.take() == [.end], "麦克风没了，听写也停")
    }

    /// 换了耳机：麦克风重新打开，听写接着用，不重开。
    @Test func deviceChangeKeepsListening() {
        let h = Harness()
        h.send(.start(withEar))
        _ = h.ear.take()
        h.device.probeValue = DeviceProbe(hasInput: true, route: .headphones, fingerprint: "headphones")
        h.controller.handle(.deviceChanged)
        h.clock = 1
        h.controller.pump()
        #expect(h.device.opens.count == 2)
        #expect(h.ear.take().isEmpty)
    }
}

/// start 带了 output: false：只开麦克风。不打开语音处理（它会压低别的应用的声音），扬声器一下都不碰。
@Suite("只收不放")
struct ReceiveOnlyTests {
    private let quietParams = StartParams(inputRate: 16000, outputRate: 24000, output: false)

    private func started() -> Harness {
        let h = Harness()
        h.send(.start(quietParams))
        _ = h.out()
        return h
    }

    @Test(arguments: [Route.speaker, .headphones, .bluetooth, .unknown])
    func opensOnlyTheMicrophone(_ route: Route) throws {
        let h = Harness()
        h.device.probeValue.route = route
        h.send(.start(quietParams))
        #expect(try #require(h.statuses(h.out()).last) == AudioStatus(mic: .ok, aec: false, route: route))
        #expect(h.device.opens == [.inputOnly])
        h.hear(0.1, until: 1)
        #expect(h.io.speakerWritten == 0, "一个采样都没往扬声器写")
        #expect(!h.io.outputActive)
        #expect(!h.out().compactMap(\.audioFrame).isEmpty, "收音照常")
    }

    /// 打不开就是打不开：不去试带语音处理的那条，也不去试要开扬声器的那条。
    @Test func neverFallsBackToAPathWithTheSpeaker() throws {
        for (error, mic) in [(DeviceError(code: -50, message: "输入单元初始化失败"), MicState.error), (DeviceError(message: "没有找到麦克风", mic: .unavailable), .unavailable)] {
            let h = Harness()
            h.device.inputOnlyError = error
            h.send(.start(quietParams))
            #expect(try #require(h.statuses(h.out()).last).mic == mic)
            #expect(h.device.opens == [.inputOnly])
            #expect(!h.controller.isRunning)
        }
    }

    /// 主机照样可能发来播放的命令：声音丢掉，该回的照样回，不让它等。
    @Test func playbackCommandsAreAnsweredWithoutSound() {
        let h = started()
        h.send(.play(stream: "r1", seq: 0, pcm: Signal.constant(8192, count: 2400)))
        h.send(.end(stream: "r1"))
        h.send(.clear(stream: nil))
        for _ in 0..<5 { h.controller.pump() }
        let played = h.out().compactMap(\.playedValue)
        #expect(played.count == 2)
        #expect(played[0].stream == "r1" && played[0].ms == 0 && played[0].done)
        #expect(played[1].stream == "" && played[1].ms == 0 && !played[1].done)
        #expect(h.io.speakerWritten == 0)
    }

    @Test func levelsMuteAndEarWorkAsBefore() {
        let ear = EarParams(locale: "zh-CN", endMs: 200)
        let h = Harness()
        h.send(.start(StartParams(inputRate: 16000, outputRate: 24000, ear: ear, output: false)))
        #expect(h.ear.take() == [.begin(ear, 16000, 20)])
        h.hear(0.1, until: 0.5)
        let levels = h.out().compactMap(\.levelValue)
        #expect(!levels.isEmpty && levels.allSatisfy { $0.output == 0 })
        #expect(levels.last!.input > 0)
        #expect(!h.ear.take().isEmpty)
        h.send(.mute(true))
        #expect(h.ear.take() == [.discard])
        h.hear(0.1, until: 1)
        #expect(h.ear.take().isEmpty)
        #expect(h.out().compactMap(\.audioFrame).isEmpty)
    }

    /// 没有第二条通路可以换着听：听满 3 秒全是 0 就报，麦克风照常开着。
    @Test func reportsZerosWithoutReopening() {
        let h = started()
        h.hear(0, until: 2.9)
        #expect(!h.out().contains(.silent))
        h.hear(0, until: 10)
        #expect(h.out().filter { $0 == .silent }.count == 1)
        #expect(h.device.opens == [.inputOnly])
    }

    @Test func noDataAtAllIsAnError() throws {
        let h = started()
        h.clock = 1.6
        h.controller.pump()
        let st = try #require(h.statuses(h.out()).last)
        #expect(st.mic == .error && st.detail?.contains("没有数据") == true)
        #expect(h.device.opens == [.inputOnly])
    }

    /// 一直开着的麦克风，中途不来数据了（睡眠唤醒、驱动抽风）：自己重新打开一次；还是没有就报错，由主机过一会儿再开。
    @Test func reopensWhenTheDataStopsComing() throws {
        let h = started()
        h.hear(0.1, until: 1)
        _ = h.out()
        h.clock = 3.5
        h.controller.pump()
        #expect(h.device.opens.count == 1, "才停了 2.5 秒")
        h.clock = 4.2
        h.controller.pump()
        #expect(h.device.opens == [.inputOnly, .inputOnly])
        #expect(try #require(h.statuses(h.out()).last).mic == .ok)
        h.hear(0.1, until: 5)
        #expect(!h.out().compactMap(\.audioFrame).isEmpty, "接着听")
        h.clock = 8.2
        h.controller.pump()
        #expect(h.device.opens.count == 3)
        _ = h.out()
        h.clock = 9.8
        h.controller.pump()
        #expect(try #require(h.statuses(h.out()).last).mic == .error)
        #expect(!h.controller.isRunning)
    }

    /// 换扬声器、插只有听筒的耳机和收音没关系：不重开麦克风，正在说的话不断。换了麦克风才重开。
    @Test func onlyTheMicrophoneMattersWhenDevicesChange() {
        let h = Harness()
        h.device.probeValue = DeviceProbe(hasInput: true, route: .speaker, fingerprint: "mic|speaker", input: "mic")
        h.send(.start(quietParams))
        h.hear(0.1, until: 0.1)
        _ = h.out()
        h.device.probeValue = DeviceProbe(hasInput: true, route: .headphones, fingerprint: "mic|headphones", input: "mic")
        h.controller.handle(.deviceChanged)
        h.hear(0.1, until: 1)
        #expect(h.device.opens.count == 1)
        #expect(h.statuses(h.out()).isEmpty)
        h.device.probeValue = DeviceProbe(hasInput: true, route: .headphones, fingerprint: "headset|headphones", input: "headset")
        h.controller.handle(.deviceChanged)
        h.hear(0.1, until: 2)
        #expect(h.device.opens == [.inputOnly, .inputOnly])
        #expect(h.statuses(h.out()) == [AudioStatus(mic: .ok, aec: false, route: .headphones)])
    }

    /// 同一个进程里换开法：关掉重开，不是只重报一次。
    @Test func switchingReopens() {
        let h = started()
        h.send(.start(params))
        #expect(h.device.opens == [.inputOnly, .voiceProcessing])
        #expect(h.io.speakerFill > 0)
        h.send(.start(quietParams))
        #expect(h.device.opens == [.inputOnly, .voiceProcessing, .inputOnly])
        #expect(h.io.speakerFill == 0)
    }
}
