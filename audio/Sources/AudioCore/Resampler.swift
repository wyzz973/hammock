import Foundation

/// 流式采样率换算：加窗 sinc（Kaiser 窗）多相插值，位置用整数有理数推进，不会累积漂移。
///
/// 第 k 个输出对应输入时间 t = k · 输入率 / 输出率。算它要用到 t 前后各 halfWidth 个输入，
/// 所以输出比输入晚 halfWidth 个输入采样（16k 以上不到 3 毫秒）。
/// 输入按任意大小分块送进来，结果和一次送完逐个采样相同（测试里有对照）。
///
/// 两个采样率相同时原样拷贝，一个采样都不改。
/// 降采样时截止频率取输出奈奎斯特频率的 95%，先滤掉会混叠的高频；升采样时取输入奈奎斯特频率的 95%。
/// flush 之后（把末尾补零算完）总输出个数是 ceil(输入个数 · 输出率 / 输入率)。
public final class StreamingResampler {
    public let inputRate: Int
    public let outputRate: Int
    public var isPassthrough: Bool { up == down }

    private let up: Int64     // 输出率 / 最大公约数
    private let down: Int64   // 输入率 / 最大公约数
    private let halfWidth: Int
    private let phases: Int
    private let table: [Float]

    private var history: [Float] = []
    private var base: Int64 = 0       // history[0] 的绝对下标
    private var received: Int64 = 0   // 一共收了多少输入
    private var produced: Int64 = 0   // 下一个输出的序号
    private var flushed = false

    public init(inputRate: Int, outputRate: Int, zeroCrossings: Int = 16, rolloff: Double = 0.95, phases: Int = 256) {
        precondition(inputRate > 0 && outputRate > 0)
        self.inputRate = inputRate
        self.outputRate = outputRate
        let g = Self.gcd(inputRate, outputRate)
        up = Int64(outputRate / g)
        down = Int64(inputRate / g)
        self.phases = phases
        if up == down {
            halfWidth = 0
            table = []
            return
        }
        // 截止频率（每个输入采样多少周）
        let fc = 0.5 * min(1.0, Double(outputRate) / Double(inputRate)) * rolloff
        let hw = Int((Double(zeroCrossings) / (2 * fc)).rounded(.up))
        halfWidth = hw
        let beta = 8.6
        let i0beta = Self.besselI0(beta)
        var t = [Float](repeating: 0, count: hw * phases + 2)
        for i in 0..<(hw * phases + 1) {
            let x = Double(i) / Double(phases)          // 离中心多少个输入采样
            let r = x / Double(hw)
            let window = r >= 1 ? 0 : Self.besselI0(beta * (1 - r * r).squareRoot()) / i0beta
            let arg = 2 * fc * x
            let sinc = arg == 0 ? 1 : sin(Double.pi * arg) / (Double.pi * arg)
            t[i] = Float(2 * fc * sinc * window)
        }
        table = t
    }

    /// 送进一段输入，把能算出来的输出追加到 out。
    public func process(_ input: UnsafeBufferPointer<Float>, into out: inout [Float]) {
        precondition(!flushed, "flush 之后要先 reset")
        if isPassthrough {
            out.append(contentsOf: input)
            received += Int64(input.count)
            produced += Int64(input.count)
            return
        }
        history.append(contentsOf: input)
        received += Int64(input.count)
        produce(limit: nil, into: &out)
        trim()
    }

    public func process(_ input: [Float], into out: inout [Float]) {
        input.withUnsafeBufferPointer { process($0, into: &out) }
    }

    /// 输入到头了：末尾补零，把剩下的输出算完。之后要 reset 才能再用。
    public func flush(into out: inout [Float]) {
        guard !flushed else { return }
        flushed = true
        guard !isPassthrough else { return }
        let total = Self.outputCount(inputCount: received, up: up, down: down)
        history.append(contentsOf: repeatElement(0, count: halfWidth + 1))
        produce(limit: total, into: &out)
        history.removeAll(keepingCapacity: true)
    }

    public func reset() {
        history.removeAll(keepingCapacity: true)
        base = 0
        received = 0
        produced = 0
        flushed = false
    }

    /// 把 count 个输入全部换算完（含末尾）应该得到多少个输出。
    public static func outputCount(inputCount: Int, inputRate: Int, outputRate: Int) -> Int {
        let g = gcd(inputRate, outputRate)
        return Int(outputCount(inputCount: Int64(inputCount), up: Int64(outputRate / g), down: Int64(inputRate / g)))
    }

    /// 一次性换算一整段（带 flush）。
    public static func convert(_ samples: [Float], from inputRate: Int, to outputRate: Int) -> [Float] {
        let r = StreamingResampler(inputRate: inputRate, outputRate: outputRate)
        var out: [Float] = []
        out.reserveCapacity(outputCount(inputCount: samples.count, inputRate: inputRate, outputRate: outputRate))
        r.process(samples, into: &out)
        r.flush(into: &out)
        return out
    }

    // MARK: - 内部

    private static func outputCount(inputCount: Int64, up: Int64, down: Int64) -> Int64 {
        guard inputCount > 0 else { return 0 }
        return (inputCount * up + down - 1) / down
    }

    /// 算出所有已经有足够输入的输出（limit 不为空时最多算到第 limit 个，用于 flush）。
    private func produce(limit: Int64?, into out: inout [Float]) {
        let hw = Int64(halfWidth)
        let available = base + Int64(history.count)   // 已经有的输入（含 flush 补的零）的绝对上界
        history.withUnsafeBufferPointer { hist in
            table.withUnsafeBufferPointer { tab in
                while true {
                    if let limit, produced >= limit { break }
                    let num = produced * down
                    let i0 = num / up
                    if i0 + hw >= available { break }
                    if limit == nil && i0 + hw >= received { break }
                    let frac = Double(num % up) / Double(up)
                    var acc: Float = 0
                    let first = i0 - hw + 1
                    for m in 0..<(2 * halfWidth) {
                        let j = first + Int64(m)
                        if j < 0 { continue }
                        let x = hist[Int(j - base)]
                        if x == 0 { continue }
                        let d = abs(frac + Double(halfWidth - 1 - m)) * Double(phases)
                        let idx = Int(d)
                        if idx + 1 >= tab.count { continue }
                        let w = Float(d - Double(idx))
                        acc += x * (tab[idx] + (tab[idx + 1] - tab[idx]) * w)
                    }
                    out.append(acc)
                    produced += 1
                }
            }
        }
    }

    /// 丢掉以后用不到的旧输入。攒够一段再丢，免得每次都整体搬动。
    private func trim() {
        let hw = Int64(halfWidth)
        let nextI0 = (produced * down) / up
        let keepFrom = max(0, nextI0 - hw)   // 留一点余量
        let drop = Int(keepFrom - base)
        if drop > 4096 && drop <= history.count {
            history.removeFirst(drop)
            base += Int64(drop)
        }
    }

    private static func gcd(_ a: Int, _ b: Int) -> Int {
        var (x, y) = (a, b)
        while y != 0 { (x, y) = (y, x % y) }
        return x
    }

    /// 第一类零阶修正贝塞尔函数（Kaiser 窗用）。
    private static func besselI0(_ x: Double) -> Double {
        var sum = 1.0
        var term = 1.0
        let half = x / 2
        for k in 1..<50 {
            term *= (half / Double(k)) * (half / Double(k))
            sum += term
            if term < sum * 1e-12 { break }
        }
        return sum
    }
}
