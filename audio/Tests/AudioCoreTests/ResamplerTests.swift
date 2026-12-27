import Foundation
import Testing
@testable import AudioCore

@Suite("采样率换算")
struct ResamplerTests {
    @Test func sameRateIsAnExactCopy() {
        let x = Signal.sine(frequency: 440, rate: 16000, count: 1234)
        let r = StreamingResampler(inputRate: 16000, outputRate: 16000)
        #expect(r.isPassthrough)
        var out: [Float] = []
        r.process(Array(x[0..<500]), into: &out)
        r.process(Array(x[500...]), into: &out)
        r.flush(into: &out)
        #expect(out == x)
    }

    @Test(arguments: [(44100, 16000), (48000, 16000), (44100, 24000), (24000, 44100), (16000, 48000), (24000, 48000), (48000, 24000), (22050, 16000)])
    func totalCountAfterFlush(_ rates: (Int, Int)) {
        for n in [0, 1, 2, 3, 441, 1000, 44100] {
            let x = [Float](repeating: 0.1, count: n)
            let out = StreamingResampler.convert(x, from: rates.0, to: rates.1)
            #expect(out.count == StreamingResampler.outputCount(inputCount: n, inputRate: rates.0, outputRate: rates.1), "\(rates) n=\(n)")
            #expect(out.count == Int((Double(n) * Double(rates.1) / Double(rates.0)).rounded(.up)))
        }
    }

    /// 分块方式不影响结果：一个采样一个采样地送、不规则地送、一次送完，逐个采样相同。
    @Test(arguments: [(44100, 16000), (24000, 44100), (48000, 24000)])
    func chunkingDoesNotChangeTheResult(_ rates: (Int, Int)) {
        let x = Signal.sine(frequency: 523.25, rate: rates.0, count: 3000, amplitude: 0.7)
        let whole = StreamingResampler.convert(x, from: rates.0, to: rates.1)
        for chunks in [[1], [7, 1, 128, 3], [441], [2999, 1]] {
            let r = StreamingResampler(inputRate: rates.0, outputRate: rates.1)
            var out: [Float] = []
            var i = 0
            var c = 0
            while i < x.count {
                let n = min(chunks[c % chunks.count], x.count - i)
                r.process(Array(x[i..<(i + n)]), into: &out)
                i += n
                c += 1
            }
            r.flush(into: &out)
            #expect(out == whole, "\(rates) 分块 \(chunks)")
        }
    }

    /// 流式（不 flush）时输出不会超过 flush 之后的总数，延迟只有半个滤波器那么长。
    @Test func streamingLagsByHalfTheFilter() {
        let r = StreamingResampler(inputRate: 44100, outputRate: 16000)
        var out: [Float] = []
        r.process([Float](repeating: 0, count: 44100), into: &out)
        let expected = 16000
        #expect(out.count < expected)
        #expect(expected - out.count < 40, "延迟不到 2.5 毫秒（16k 下 40 个采样）")
        r.flush(into: &out)
        #expect(out.count == expected)
    }

    @Test(arguments: [(44100, 16000, 1000.0), (48000, 16000, 3000.0), (24000, 44100, 1000.0), (16000, 48000, 440.0), (24000, 48000, 5000.0)])
    func keepsFrequencyAndLevel(_ c: (Int, Int, Double)) {
        let x = Signal.sine(frequency: c.2, rate: c.0, count: c.0, amplitude: 0.5)
        let y = StreamingResampler.convert(x, from: c.0, to: c.1)
        let mid = y[(y.count / 4)..<(3 * y.count / 4)]
        let level = Signal.magnitude(mid, frequency: c.2, rate: c.1)
        #expect(abs(level - 0.5) < 0.01, "\(c) 幅度 \(level)")
        #expect(abs(Signal.rms(mid) - 0.5 / 2.0.squareRoot()) < 0.01)
    }

    /// 降采样先滤掉会混叠的高频：48k 里 12 kHz 的音换到 16k 时（本来会折到 4 kHz）几乎听不见。
    @Test func downsamplingRemovesAliases() {
        let x = Signal.sine(frequency: 12000, rate: 48000, count: 48000, amplitude: 0.5)
        let y = StreamingResampler.convert(x, from: 48000, to: 16000)
        let mid = y[4000..<12000]
        let rms = Signal.rms(mid)
        #expect(rms < 0.5 / 2.0.squareRoot() / 100, "衰减超过 40 dB，实际 rms \(rms)")
        let x2 = Signal.sine(frequency: 9000, rate: 44100, count: 44100, amplitude: 0.5)
        let y2 = StreamingResampler.convert(x2, from: 44100, to: 16000)   // 9 kHz 在 16k 的奈奎斯特频率之上
        #expect(Signal.rms(y2[4000..<12000]) < 0.5 / 2.0.squareRoot() / 100)
    }

    @Test func dcGainIsOne() {
        for (a, b) in [(44100, 16000), (24000, 44100), (48000, 24000)] {
            let y = StreamingResampler.convert([Float](repeating: 0.25, count: a), from: a, to: b)
            let mid = y[(y.count / 4)..<(3 * y.count / 4)]
            #expect(mid.allSatisfy { abs($0 - 0.25) < 0.001 }, "\(a)→\(b)")
        }
    }

    @Test func resetStartsOver() {
        let r = StreamingResampler(inputRate: 24000, outputRate: 44100)
        let x = Signal.sine(frequency: 300, rate: 24000, count: 500)
        var first: [Float] = []
        r.process(x, into: &first)
        r.flush(into: &first)
        r.reset()
        var second: [Float] = []
        r.process(x, into: &second)
        r.flush(into: &second)
        #expect(first == second)
    }

    @Test func emptyInputIsFine() {
        let r = StreamingResampler(inputRate: 44100, outputRate: 16000)
        var out: [Float] = []
        r.process([], into: &out)
        r.flush(into: &out)
        #expect(out.isEmpty)
    }
}
