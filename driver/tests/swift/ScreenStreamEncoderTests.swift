// 屏幕流的编码：合成的像素缓冲走真实的 VideoToolbox 编码，再用自己的 NAL 解析核对码流：
// 每帧以 AUD 开头、关键帧带 SPS/PPS、没有 B 帧、Constrained Baseline、关键帧间隔、码率大致不超。不碰屏幕。
import CoreVideo
import Darwin
import Foundation
import Testing
@testable import HammockDriver

private let ms: UInt64 = 1_000_000

private struct EncodeRun {
    var frames: [EncodedScreenFrame]
    var cpuMs: Double
    var wallMs: Double
}

private func cpuMilliseconds() -> Double {
    var usage = rusage()
    getrusage(RUSAGE_SELF, &usage)
    return Double(usage.ru_utime.tv_sec + usage.ru_stime.tv_sec) * 1000 + Double(usage.ru_utime.tv_usec + usage.ru_stime.tv_usec) / 1000
}

/// 按真实的节奏逻辑（ScreenFramePacer）决定关键帧，把 `count` 帧测试图案依次送进编码器（媒体时间按 fps 递增，不等真实时间）。
private func encode(_ settings: ScreenEncoderSettings, count: Int, busy: Bool) async throws -> EncodeRun {
    let encoder = try H264StreamEncoder(settings)
    defer { encoder.invalidate() }
    let pool = try TestPatternSource.makePool(width: settings.width, height: settings.height)
    let interval = 1_000_000_000 / UInt64(settings.fps)
    var pacer = ScreenFramePacer(fps: settings.fps, keyframeIntervalMs: settings.keyframeIntervalMs, start: 0)
    var frames: [EncodedScreenFrame] = []
    let cpuStart = cpuMilliseconds(), wallStart = EventClock.uptimeNanoseconds()
    for index in 0..<count {
        var created: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &created)
        let buffer = try #require(created)
        TestPatternSource.render(index: UInt64(index), into: buffer, busy: busy)
        let now = UInt64(index) * interval
        let keyframe = pacer.wantsKeyframe(at: now)
        pacer.emitted(at: now)
        let frame: EncodedScreenFrame = try await withCheckedThrowingContinuation { continuation in
            encoder.encode(buffer, at: now, forceKeyframe: keyframe) { result in
                switch result {
                case .success(let frame): continuation.resume(returning: frame)
                case .failure(let failure): continuation.resume(throwing: failure)
                }
            }
        }
        if frame.keyframe { pacer.producedKeyframe(at: now) }
        frames.append(frame)
    }
    return EncodeRun(frames: frames, cpuMs: cpuMilliseconds() - cpuStart, wallMs: Double(EventClock.uptimeNanoseconds() - wallStart) / 1e6)
}

private func checkBitstream(_ frames: [EncodedScreenFrame], width: Int, height: Int, fps: Int) throws {
    for frame in frames {
        let units = H264.parseAnnexB(frame.data)
        let types = units.compactMap(H264.type)
        // 每帧以四字节起始码加 AUD 开头。
        #expect(Array(frame.data.prefix(5)) == [0, 0, 0, 1, 0x09])
        #expect(types.first == H264.NALType.aud && types.filter { $0 == H264.NALType.aud }.count == 1)
        if frame.keyframe {
            #expect(frame.data[5] == 0x10)
            #expect(Array(types.prefix(3)) == [H264.NALType.aud, H264.NALType.sps, H264.NALType.pps])
            #expect(types.contains(H264.NALType.idr) && !types.contains(H264.NALType.slice))
            let sps = try #require(H264.parseSPS(units[1]))
            #expect(sps.isConstrainedBaseline, "profile \(sps.profileIdc) constraints \(sps.constraintFlags)")
            #expect(sps.width == width && sps.height == height && sps.frameMbsOnly)
            // SPS 带上了 VUI：时间信息和帧率一致（场率记法）。
            #expect(sps.timing.map { $0.timeScale / max(1, $0.numUnitsInTick) } == 2 * fps)
        } else {
            #expect(frame.data[5] == 0x30)
            #expect(!types.contains(H264.NALType.sps) && !types.contains(H264.NALType.pps) && !types.contains(H264.NALType.idr))
            #expect(types.contains(H264.NALType.slice))
        }
        for slice in units where [H264.NALType.slice, H264.NALType.idr].contains(H264.type(slice) ?? 0) {
            let kind = try #require(H264.sliceType(slice))
            #expect(kind % 5 != 1, "B slice in the screen stream")
            if frame.keyframe { #expect(kind % 5 == 2) }
        }
    }
}

/// 编码测试一个接一个跑：它们占用硬件编码器和 CPU，并行跑会挤到别的对时间敏感的测试。
@Suite(.serialized) struct ScreenStreamEncoderTests {
    @Test(.timeLimit(.minutes(1))) func encodedFramesFollowTheVerifiedFormat() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let settings = ScreenEncoderSettings(width: 960, height: 600, fps: 5, bitrateKbps: 1200, keyframeIntervalMs: 2000)
        let run = try await encode(settings, count: 50, busy: false)
        #expect(run.frames.count == 50)
        try checkBitstream(run.frames, width: 960, height: 600, fps: 5)
        // 关键帧间隔 2 秒，每秒 5 帧：第 0、10、20、30、40 帧。
        #expect(run.frames.enumerated().filter { $0.element.keyframe }.map(\.offset) == [0, 10, 20, 30, 40])
        // 输出顺序就是输入顺序（不重排）。
        #expect(run.frames.map(\.presentation) == (0..<50).map { UInt64($0) * 200 * ms })
        let encodeMs = run.frames.map { Double($0.encodeNanoseconds) / 1e6 }.sorted()
        let bytes = run.frames.map(\.data.count)
        // 进程的 CPU 时间包括同时在跑的别的测试，只在单独运行这一项时有参考价值。
        print(String(format: "SCREEN-ENCODE 960x600 pattern: encode p50=%.2fms p95=%.2fms max=%.2fms wall=%.0fms process-cpu=%.0fms keyframe=%dB p-frame avg=%dB",
                     encodeMs[25], encodeMs[47], encodeMs[49], run.wallMs, run.cpuMs, bytes[0], bytes.dropFirst().reduce(0, +) / 49))
    }

    @Test(.timeLimit(.minutes(1))) func theBitrateStaysRoughlyWithinTheTarget() async throws {
        await RealtimeTestGate.afterStartupBurst()
        // 下三分之一每帧都是新噪声：比真实屏幕难压得多，码率控制必须顶住。
        let settings = ScreenEncoderSettings(width: 960, height: 600, fps: 5, bitrateKbps: 1200, keyframeIntervalMs: 2000)
        let run = try await encode(settings, count: 75, busy: true)
        try checkBitstream(run.frames, width: 960, height: 600, fps: 5)
        let bytes = run.frames.map(\.data.count)
        let averageKbps = Double(bytes.reduce(0, +) * 8) / (Double(run.frames.count) / 5) / 1000
        // 任意 1 秒（连续 5 帧）的码率。
        let windows = (0...(bytes.count - 5)).map { Double(bytes[$0..<($0 + 5)].reduce(0, +) * 8) / 1000 }
        print(String(format: "SCREEN-BITRATE busy 960x600@5 target=1200kbps average=%.0fkbps max1s=%.0fkbps keyframe=%dB",
                     averageKbps, windows.max() ?? 0, bytes[0]))
        #expect(averageKbps <= 1200 * 1.15)
        #expect((windows.max() ?? 0) <= 1200 * H264StreamEncoder.peakFactor * 1.2)
    }

    @Test(.timeLimit(.minutes(1))) func otherSizesAndRatesKeepTheFormat() async throws {
        await RealtimeTestGate.afterStartupBurst()
        for settings in [ScreenEncoderSettings(width: 960, height: 624, fps: 10, bitrateKbps: 800, keyframeIntervalMs: 1000),
                         ScreenEncoderSettings(width: 540, height: 960, fps: 2, bitrateKbps: 300, keyframeIntervalMs: 3000),
                         ScreenEncoderSettings(width: 64, height: 32, fps: 5, bitrateKbps: 100, keyframeIntervalMs: 2000)] {
            let run = try await encode(settings, count: 12, busy: false)
            try checkBitstream(run.frames, width: settings.width, height: settings.height, fps: settings.fps)
            let expected = (0..<12).filter { index in
                // 关键帧：第 0 帧，以及每满一个间隔（按帧时刻，容半个帧间隔）。
                index == 0 || (index * 1000 / settings.fps) % settings.keyframeIntervalMs == 0
            }
            #expect(run.frames.enumerated().filter { $0.element.keyframe }.map(\.offset) == expected, "\(settings)")
        }
    }

    @Test func encoderRejectsOddOrTinySizes() {
        #expect(throws: NativeFailure.self) { try H264StreamEncoder(ScreenEncoderSettings(width: 961, height: 600, fps: 5, bitrateKbps: 1200, keyframeIntervalMs: 2000)) }
        #expect(throws: NativeFailure.self) { try H264StreamEncoder(ScreenEncoderSettings(width: 16, height: 16, fps: 5, bitrateKbps: 1200, keyframeIntervalMs: 2000)) }
    }

    @Test(.timeLimit(.minutes(1))) func anInvalidatedEncoderReportsClosed() async throws {
        await RealtimeTestGate.afterStartupBurst()
        let encoder = try H264StreamEncoder(ScreenEncoderSettings(width: 64, height: 64, fps: 5, bitrateKbps: 200, keyframeIntervalMs: 2000))
        encoder.invalidate()
        let buffer = try TestPatternSource.makeBuffer(width: 64, height: 64)
        let code: String = await withCheckedContinuation { continuation in
            encoder.encode(buffer, at: 0, forceKeyframe: true) { result in
                if case .failure(let failure) = result { continuation.resume(returning: failure.code) } else { continuation.resume(returning: "ok") }
            }
        }
        #expect(code == "ENCODER_CLOSED")
    }
}
