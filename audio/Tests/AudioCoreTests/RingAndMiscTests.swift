import CAudioRT
import Foundation
import Testing
@testable import AudioCore

@Suite("实时线程那一段（C）")
struct RingTests {
    @Test func capacityRoundsUpToPowerOfTwo() throws {
        let ring = try #require(ar_ring_create(1000))
        defer { ar_ring_destroy(ring) }
        #expect(ar_ring_capacity(ring) == 1024)
        #expect(ar_ring_create(0) == nil)
    }

    @Test func wrapAroundKeepsOrder() throws {
        let ring = try #require(ar_ring_create(8))
        defer { ar_ring_destroy(ring) }
        var next: Float = 0
        var expected: Float = 0
        for round in 0..<50 {
            let n = (round % 5) + 1
            let input = (0..<n).map { _ -> Float in defer { next += 1 }; return next }
            #expect(ar_ring_write(ring, input, UInt32(n)) == UInt32(n))
            var out = [Float](repeating: -1, count: n)
            #expect(ar_ring_read(ring, &out, UInt32(n)) == UInt32(n))
            for v in out {
                #expect(v == expected)
                expected += 1
            }
        }
        #expect(ar_ring_total_written(ring) == ar_ring_total_read(ring))
    }

    @Test func fullAndEmpty() throws {
        let ring = try #require(ar_ring_create(4))
        defer { ar_ring_destroy(ring) }
        #expect(ar_ring_write(ring, [1, 2, 3, 4, 5, 6], 6) == 4, "满了就只写得进容量那么多")
        #expect(ar_ring_writable(ring) == 0)
        var out = [Float](repeating: 0, count: 6)
        #expect(ar_ring_read(ring, &out, 6) == 4)
        #expect(Array(out[0..<4]) == [1, 2, 3, 4])
        #expect(ar_ring_read(ring, &out, 1) == 0)
    }

    /// 一个线程写、一个线程读，几十万个数顺序不乱、一个不丢。
    @Test func concurrentProducerAndConsumer() async throws {
        let ring = try #require(ar_ring_create(256))
        defer { ar_ring_destroy(ring) }
        let total = 300_000
        let box = RingBox(ring)
        let producer = Task.detached {
            var i = 0
            var chunk = [Float](repeating: 0, count: 37)
            while i < total {
                let n = min(37, total - i)
                for k in 0..<n { chunk[k] = Float(i + k) }
                var off = 0
                while off < n {
                    off += Int(chunk.withUnsafeBufferPointer { ar_ring_write(box.ring, $0.baseAddress! + off, UInt32(n - off)) })
                    if off < n { await Task.yield() }
                }
                i += n
            }
        }
        var expected = 0
        var buffer = [Float](repeating: 0, count: 53)
        var mismatches = 0
        while expected < total {
            let got = Int(ar_ring_read(box.ring, &buffer, 53))
            for k in 0..<got where buffer[k] != Float(expected + k) { mismatches += 1 }
            expected += got
            if got == 0 { await Task.yield() }
        }
        await producer.value
        #expect(mismatches == 0)
        #expect(expected == total)
    }

    @Test func deviceSideCountsUnderrunsAndOverflows() {
        let io = DeviceIO(micCapacity: 16, speakerCapacity: 16, maxCallbackFrames: 64)
        io.pushInput([Float](repeating: 0.5, count: 20))
        #expect(io.overflowFrames == 4)
        #expect(io.inputCallbacks == 1)
        #expect(io.inputFrames == 20)
        let silent = io.pullOutput(count: 8)
        #expect(silent == [Float](repeating: 0, count: 8))
        #expect(io.underrunFrames == 8)
        let samples: [Float] = [0.1, 0.2, 0.3]
        _ = samples.withUnsafeBufferPointer { io.writeSpeaker($0) }
        let out = io.pullOutput(count: 5)
        #expect(out == [0.1, 0.2, 0.3, 0, 0])
        #expect(io.underrunFrames == 10)
        #expect(io.speakerRead == 3)
        #expect(io.maxOutputCallbackFrames == 8)
        io.reset()
        #expect(io.inputFrames == 0 && io.underrunFrames == 0 && io.speakerRead == 0 && io.micReadable == 0)
    }

    @Test func wakeAndKick() {
        let io = DeviceIO()
        #expect(!io.wait(seconds: 0.01))
        io.signal()
        io.signal()
        #expect(io.wait(seconds: 0.01))
        io.drainSignals()
        #expect(!io.wait(seconds: 0.01), "积攒的叫醒清掉了")
        io.kick()
        #expect(!io.waitKick(seconds: 0.01), "没打开时 kick 不生效")
        io.setKickEnabled(true)
        io.kick()
        #expect(io.waitKick(seconds: 0.01))
        io.outputActive = true
        #expect(io.outputActive)
    }

    /// 播放回调：多个缓冲（双声道非交错）时每个都填同样的内容。
    @Test func renderCallbackFillsEveryBuffer() {
        let io = DeviceIO()
        let samples: [Float] = [0.5, -0.5, 0.25]
        _ = samples.withUnsafeBufferPointer { io.writeSpeaker($0) }
        let left = UnsafeMutablePointer<Float>.allocate(capacity: 4)
        let right = UnsafeMutablePointer<Float>.allocate(capacity: 4)
        defer { left.deallocate(); right.deallocate() }
        let list = AudioBufferList.allocate(maximumBuffers: 2)
        defer { free(list.unsafeMutablePointer) }
        list[0] = AudioBuffer(mNumberChannels: 1, mDataByteSize: 16, mData: left)
        list[1] = AudioBuffer(mNumberChannels: 1, mDataByteSize: 16, mData: right)
        var flags = AudioUnitRenderActionFlags()
        var ts = AudioTimeStamp()
        _ = ar_render_proc(UnsafeMutableRawPointer(io.raw), &flags, &ts, 0, 4, list.unsafeMutablePointer)
        #expect(Array(UnsafeBufferPointer(start: left, count: 4)) == [0.5, -0.5, 0.25, 0])
        #expect(Array(UnsafeBufferPointer(start: right, count: 4)) == [0.5, -0.5, 0.25, 0])
    }

    /// 输入回调在没有设单元时什么也不做（也不崩）。
    @Test func inputCallbackWithoutUnitIsANoOp() {
        let io = DeviceIO()
        var flags = AudioUnitRenderActionFlags()
        var ts = AudioTimeStamp()
        #expect(ar_input_proc(UnsafeMutableRawPointer(io.raw), &flags, &ts, 1, 512, nil) == 0)
        #expect(io.inputCallbacks == 0)
    }
}

final class RingBox: @unchecked Sendable {
    let ring: OpaquePointer
    init(_ ring: OpaquePointer) { self.ring = ring }
}

@Suite("声音出口、通路、身份、参数")
struct MiscTests {
    private func cc(_ s: String) -> UInt32 { RouteClassifier.fourCC(s) }

    @Test func routes() {
        #expect(RouteClassifier.classify(transport: cc("bltn"), dataSource: cc("ispk"), terminal: nil) == .speaker)
        #expect(RouteClassifier.classify(transport: cc("bltn"), dataSource: cc("hdpn"), terminal: nil) == .headphones)
        #expect(RouteClassifier.classify(transport: cc("bltn"), dataSource: nil, terminal: cc("hdph")) == .headphones)
        #expect(RouteClassifier.classify(transport: cc("bltn"), dataSource: nil, terminal: nil) == .speaker)
        #expect(RouteClassifier.classify(transport: cc("blue"), dataSource: cc("ispk"), terminal: nil) == .bluetooth, "蓝牙优先")
        #expect(RouteClassifier.classify(transport: cc("blea"), dataSource: nil, terminal: nil) == .bluetooth)
        #expect(RouteClassifier.classify(transport: cc("usb "), dataSource: nil, terminal: nil) == .unknown)
        #expect(RouteClassifier.classify(transport: cc("usb "), dataSource: nil, terminal: cc("hdph")) == .headphones)
        #expect(RouteClassifier.classify(transport: cc("usb "), dataSource: nil, terminal: cc("spkr")) == .speaker)
        #expect(RouteClassifier.classify(transport: cc("hdmi"), dataSource: nil, terminal: nil) == .speaker)
        #expect(RouteClassifier.classify(transport: cc("virt"), dataSource: nil, terminal: nil) == .unknown)
        #expect(RouteClassifier.classify(transport: 0, dataSource: nil, terminal: nil) == .unknown)
        #expect(RouteClassifier.fourCCString(cc("ispk")) == "ispk")
        #expect(RouteClassifier.fourCCString(7) == "7")
    }

    @Test func voiceProcessingPolicy() {
        #expect(VoiceProcessingPolicy.auto.path(for: .speaker) == .voiceProcessing)
        #expect(VoiceProcessingPolicy.auto.path(for: .unknown) == .voiceProcessing)
        #expect(VoiceProcessingPolicy.auto.path(for: .headphones) == .plain)
        #expect(VoiceProcessingPolicy.auto.path(for: .bluetooth) == .plain)
        #expect(VoiceProcessingPolicy.on.path(for: .bluetooth) == .voiceProcessing)
        #expect(VoiceProcessingPolicy.off.path(for: .speaker) == .plain)
    }

    @Test func identityPolicy() {
        #expect(IdentityPolicy.decide(environment: [:]) == .reexec)
        #expect(IdentityPolicy.decide(environment: ["HAMMOCK_AUDIO_INHERIT_IDENTITY": "1"]) != .reexec)
        #expect(IdentityPolicy.decide(environment: ["HAMMOCK_AUDIO_INHERIT_IDENTITY": "0"]) == .reexec)
        #expect(IdentityPolicy.decide(environment: ["HAMMOCK_AUDIO_REEXECED": "1"]) != .reexec, "防止反复重新执行")
        #expect(IdentityPolicy.identity(environment: ["HAMMOCK_AUDIO_REEXECED": "1"]) == "own")
        #expect(IdentityPolicy.identity(environment: [:]) == "inherited")
    }

    /// 可执行文件在受保护或同步的文件夹里时不重新执行：以自己的名义启动会多出一个文件夹的授权询问（本机实测会卡住启动）。
    @Test func identityPolicySkipsProtectedFolders() {
        let home = "/Users/someone"
        for path in ["/Users/someone/Desktop/hammock/audio/.build/release/hammock-audio",
                     "/Users/someone/Documents/x/hammock-audio",
                     "/Users/someone/Downloads/hammock-audio",
                     "/Users/someone/Library/Mobile Documents/com~apple~CloudDocs/Desktop/hammock-audio",
                     "/Users/someone/Library/CloudStorage/Dropbox/hammock-audio",
                     "/Volumes/USB/hammock-audio"] {
            if case .skip(let why) = IdentityPolicy.decide(environment: [:], executablePath: path, homeDirectory: home) {
                #expect(why.contains("沿用启动者的身份"), "\(path)")
            } else {
                Issue.record("应该跳过：\(path)")
            }
        }
        for path in ["/Users/someone/Library/Application Support/Hammock/hammock-audio",
                     "/private/var/folders/xy/T/build/debug/hammock-audio",
                     "/Users/someone/src/hammock/audio/.build/release/hammock-audio",
                     "/Users/someone/DesktopStuff/hammock-audio",
                     "/usr/local/libexec/hammock-audio"] {
            #expect(IdentityPolicy.decide(environment: [:], executablePath: path, homeDirectory: home) == .reexec, "\(path)")
        }
        #expect(IdentityPolicy.protectedFolder(containing: "/Users/someone/Desktop/a", home: "/Users/someone/") == "桌面")
        #expect(IdentityPolicy.protectedFolder(containing: "/Users/someone/Desktop/a", home: nil) == nil)
    }

    @Test func options() throws {
        let o = try Options.parse(["x", "--input-file", "in.wav", "--output-file", "out.wav", "--fast", "--device-rate", "24000", "--route", "headphones", "--simulate-aec", "--simulate-mic", "ask-grant", "--stats"]).get()
        #expect(o.useFileDevice && o.fast && o.deviceRate == 24000 && o.route == .headphones && o.simulateAEC && o.simulateMic == .askGrant && o.stats)
        let real = try Options.parse(["x", "--voice-processing", "off", "--vpio-rate", "48000", "--agc"]).get()
        #expect(!real.useFileDevice && real.voiceProcessing == .off && real.vpioRate == 48000 && real.agc)
        #expect(try Options.parse(["x", "--identity-check"]).get().mode == .identityCheck)
        #expect(try Options.parse(["x", "--file-device"]).get().useFileDevice)
    }

    @Test func badOptions() {
        #expect(throws: Options.Problem.self) { try Options.parse(["x", "--fast"]).get() }   // 文件设备专用
        #expect(throws: Options.Problem.self) { try Options.parse(["x", "--input-file"]).get() }
        #expect(throws: Options.Problem.self) { try Options.parse(["x", "--route", "moon", "--file-device"]).get() }
        #expect(throws: Options.Problem.self) { try Options.parse(["x", "--device-rate", "abc", "--file-device"]).get() }
        #expect(throws: Options.Problem.self) { try Options.parse(["x", "--bogus"]).get() }
    }

    @Test func statsSummaryIsJSON() throws {
        var s = WorkerStats()
        for i in 0..<100 { s.record(micros: Double(i), inputFrames: 160, outputFrames: 240) }
        let json = s.summary(inputRate: 16000, frameMs: 20)
        let obj = try #require(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        #expect(obj["passes"] as? Int == 100)
        #expect((obj["audioSeconds"] as? Double) == 1.0)
        #expect(s.percentile(0.5) == 50 || s.percentile(0.5) == 49)
    }
}
