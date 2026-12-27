import Foundation
import Testing
@testable import AudioCore

@Suite("切帧")
struct FramerTests {
    @Test func cutsExactFramesAndCarriesTheRest() {
        var f = Framer(frameSize: 320)
        let x = (0..<1000).map { Float($0) / 32768 }
        let frames = f.push(x)
        #expect(frames.count == 3)
        #expect(frames.flatMap { $0 } == (0..<960).map { Int16($0) })
        #expect(f.pendingCount == 40)
        let more = f.push((1000..<1280).map { Float($0) / 32768 })
        #expect(more.count == 1)
        #expect(more[0] == (960..<1280).map { Int16($0) })
        #expect(f.pendingCount == 0)
    }

    @Test(arguments: [1, 7, 319, 320, 321, 4096])
    func chunkSizeDoesNotMatter(_ chunk: Int) {
        var f = Framer(frameSize: 480)
        let x = (0..<10_000).map { Float($0 % 30_000) / 32768 }
        var frames: [[Int16]] = []
        var i = 0
        while i < x.count {
            let n = min(chunk, x.count - i)
            frames += f.push(Array(x[i..<(i + n)]))
            i += n
        }
        #expect(frames.count == 10_000 / 480)
        #expect(frames.allSatisfy { $0.count == 480 })
        #expect(frames.flatMap { $0 } == x.prefix(frames.count * 480).map { PCM.int16($0) })
    }

    @Test func resetDropsThePartialFrame() {
        var f = Framer(frameSize: 4)
        _ = f.push([0.1, 0.2, 0.3])
        f.reset()
        #expect(f.push([0.5, 0.5, 0.5, 0.5]).first == PCM.int16s([0.5, 0.5, 0.5, 0.5]))
    }
}

@Suite("音量计")
struct LevelMeterTests {
    /// 常数（直流）的均方根就是它本身，阶跃最好算。
    private func dc(_ value: Float, seconds: Double, rate: Int) -> [Float] {
        [Float](repeating: value, count: Int(seconds * Double(rate)))
    }

    @Test func mapping() {
        let m = LevelMeter(sampleRate: 16000)
        #expect(m.map(rms: 0) == 0)
        #expect(m.map(rms: 0.0001) == 0, "-80 dB 以下是 0")
        #expect(m.map(rms: 1) == 1)
        #expect(abs(m.map(rms: pow(10, -35.0 / 20)) - 0.5) < 1e-9, "-35 dB 正好在中间")
    }

    @Test func attackIs60msAndReleaseIs220ms() {
        let rate = 16000
        let amp = Float(pow(10, -35.0 / 20))   // 目标 0.5
        var m = LevelMeter(sampleRate: rate)
        m.process(dc(amp, seconds: 0.030, rate: rate))
        let at30 = m.level
        m.process(dc(amp, seconds: 0.030, rate: rate))
        let at60 = m.level
        #expect(at30 < 0.5 * 0.5, "30 毫秒时还没到 50%（\(at30)）")
        #expect(abs(at60 - 0.5 * (1 - exp(-1))) < 0.02, "60 毫秒走完 63%（\(at60)）")
        m.process(dc(amp, seconds: 0.300, rate: rate))
        #expect(abs(m.level - 0.5) < 0.005, "稳定在目标值")

        m.process(dc(0, seconds: 0.110, rate: rate))
        let fall110 = m.level
        m.process(dc(0, seconds: 0.110, rate: rate))
        let fall220 = m.level
        #expect(abs(fall220 - 0.5 * exp(-1)) < 0.02, "落 220 毫秒剩 37%（\(fall220)）")
        #expect(fall110 > fall220)
        #expect(fall110 < 0.5)
        m.process(dc(0, seconds: 2, rate: rate))
        #expect(m.level == 0)
    }

    @Test func staysInZeroToOne() {
        var m = LevelMeter(sampleRate: 48000)
        m.process(dc(1, seconds: 1, rate: 48000))
        #expect(m.level <= 1)
        #expect(m.level > 0.99)
        m.process(Signal.sine(frequency: 3000, rate: 48000, count: 48000, amplitude: 4))   // 过载也不超过 1
        #expect(m.level <= 1)
        m.reset()
        #expect(m.level == 0)
    }
}

@Suite("淡入淡出曲线")
struct CurveTests {
    @Test func fadeOutEndsAtExactlyZero() {
        let n = 2646
        #expect(Curves.fadeOut(n - 1, of: n) == 0)
        #expect(Curves.fadeOut(0, of: n) > 0.999)
        var last: Float = 1
        for i in 0..<n {
            let g = Curves.fadeOut(i, of: n)
            #expect(g <= last)
            last = g
        }
        #expect(Curves.fadeOut(5, of: 0) == 0)
    }

    @Test func fadeInStartsAtZero() {
        #expect(Curves.fadeIn(0, of: 100) == 0)
        #expect(abs(Curves.fadeIn(50, of: 100) - 0.5) < 1e-6)
        #expect(Curves.fadeIn(100, of: 100) == 1)
        #expect(Curves.fadeIn(3, of: 0) == 1)
    }
}
