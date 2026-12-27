import Foundation
@testable import AudioCore

enum Signal {
    static func sine(frequency: Double, rate: Int, count: Int, amplitude: Double = 0.5, phase: Double = 0) -> [Float] {
        (0..<count).map { Float(amplitude * sin(2 * Double.pi * frequency * Double($0) / Double(rate) + phase)) }
    }

    static func rms(_ x: ArraySlice<Float>) -> Double {
        guard !x.isEmpty else { return 0 }
        return (x.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(x.count)).squareRoot()
    }

    static func rms(_ x: [Float]) -> Double { rms(x[...]) }

    /// 某个频率上的幅度（Goertzel）。
    static func magnitude(_ x: ArraySlice<Float>, frequency: Double, rate: Int) -> Double {
        let w = 2 * Double.pi * frequency / Double(rate)
        let coeff = 2 * cos(w)
        var s1 = 0.0, s2 = 0.0
        for v in x {
            let s = Double(v) + coeff * s1 - s2
            s2 = s1
            s1 = s
        }
        let power = s1 * s1 + s2 * s2 - coeff * s1 * s2
        return power.squareRoot() * 2 / Double(x.count)
    }

    static func pcm(_ x: [Float]) -> [Int16] { PCM.int16s(x) }

    static func constant(_ value: Int16, count: Int) -> [Int16] { [Int16](repeating: value, count: count) }
}

extension PlaybackQueue {
    func render(_ count: Int) -> [Float] {
        var out = [Float](repeating: 0, count: count)
        out.withUnsafeMutableBufferPointer { render(into: $0) }
        return out
    }
}

extension Engine {
    func render(_ count: Int) -> [Float] {
        var out = [Float](repeating: 0, count: count)
        out.withUnsafeMutableBufferPointer { render(into: $0) }
        return out
    }
}

extension HelperMessage {
    var audioFrame: (seq: Int, pcm: [Int16])? {
        if case .audio(let seq, let pcm) = self { return (seq, pcm) }
        return nil
    }

    var levelValue: (input: Double, output: Double)? {
        if case .level(let i, let o) = self { return (i, o) }
        return nil
    }

    var statusValue: AudioStatus? {
        if case .status(let s) = self { return s }
        return nil
    }

    var playedValue: (stream: String, ms: Int, done: Bool)? {
        if case .played(let s, let ms, let done) = self { return (s, ms, done) }
        return nil
    }
}

/// 造声音：20 毫秒一帧，16 kHz。有声音的用 300 Hz 的正弦，电平按分贝给，最后 10 毫秒收小（硬切断的正弦会让高通滤波多响一帧）。
enum Sound {
    static func amplitude(_ db: Double) -> Double { pow(10, db / 20) * 2.0.squareRoot() }

    static func voice(_ ms: Int, db: Double = -20, rate: Int = 16_000) -> [Int16] {
        let (n, fade) = (ms * rate / 1000, rate / 100)
        return (0..<n).map { i in
            Int16(32767 * amplitude(db) * min(1, Double(n - i) / Double(fade)) * sin(2 * Double.pi * 300 * Double(i) / Double(rate)))
        }
    }

    /// 像说话那样一个字一个字的：160 毫秒有声音，40 毫秒空隙，最后落在有声音的地方。
    static func talk(_ words: Int, db: Double = -20) -> [Int16] {
        Array((0..<words).map { _ in voice(160, db: db) }.joined(separator: quiet(40)))
    }

    /// 房间里的余音：一直变轻的噪声，seconds 秒里落 60 分贝。
    static func tail(_ ms: Int, from db: Double, seconds: Double) -> [Int16] {
        zip(0..., noise(ms, db: 0)).map { i, v in
            Int16(max(-32768, min(32767, (v * pow(10, (db - 60 * Double(i) / (seconds * 16_000)) / 20) * 32768).rounded())))
        }
    }

    static func add(_ a: [Int16], _ b: [Int16]) -> [Int16] {
        (0..<max(a.count, b.count)).map { Int16(clamping: ($0 < a.count ? Int(a[$0]) : 0) + ($0 < b.count ? Int(b[$0]) : 0)) }
    }

    static func quiet(_ ms: Int, rate: Int = 16_000) -> [Int16] { [Int16](repeating: 0, count: ms * rate / 1000) }

    /// 固定种子的白噪声；pink 为 true 时压掉高频，近似粉噪声。
    static func noise(_ ms: Int, db: Double, pink: Bool = false) -> [Double] {
        var seed: UInt64 = 88_172_645_463_325_252
        func next() -> Double {
            seed ^= seed << 13
            seed ^= seed >> 7
            seed ^= seed << 17
            return Double(seed % 2_000_001) / 1_000_000 - 1
        }
        var low = 0.0
        var x = (0..<(ms * 16)).map { _ -> Double in
            let w = next()
            guard pink else { return w }
            low = 0.95 * low + 0.05 * w
            return low * 6 + w * 0.3
        }
        let rms = (x.reduce(0) { $0 + $1 * $1 } / Double(x.count)).squareRoot()
        let gain = pow(10, db / 20) / rms
        for i in x.indices { x[i] *= gain }
        return x
    }

    static func mix(_ a: [Int16], _ b: [Double]) -> [Int16] {
        zip(a, b).map { Int16(max(-32768, min(32767, (Double($0) + $1 * 32768).rounded()))) }
    }

    static func frames(_ s: [Int16], size: Int = 320) -> [[Int16]] {
        stride(from: 0, to: s.count - size + 1, by: size).map { Array(s[$0..<($0 + size)]) }
    }
}
