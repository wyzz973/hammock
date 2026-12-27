import Foundation

/// PCM16 和浮点之间的换算。两个方向都用 32768 做比例，PCM16 → 浮点 → PCM16 逐个采样不变。
public enum PCM {
    @inline(__always)
    public static func float(_ s: Int16) -> Float { Float(s) / 32768 }

    @inline(__always)
    public static func int16(_ f: Float) -> Int16 {
        let v = (f * 32768).rounded()
        if v >= 32767 { return 32767 }
        if v <= -32768 { return -32768 }
        if v.isNaN { return 0 }
        return Int16(v)
    }

    public static func floats(_ samples: [Int16]) -> [Float] {
        samples.map { float($0) }
    }

    public static func int16s(_ samples: UnsafeBufferPointer<Float>) -> [Int16] {
        samples.map { int16($0) }
    }

    public static func int16s(_ samples: [Float]) -> [Int16] {
        samples.withUnsafeBufferPointer { int16s($0) }
    }

    /// 小端字节 → 采样。单数个字节时最后一个丢掉。
    public static func int16(littleEndian bytes: Data) -> [Int16] {
        let count = bytes.count / 2
        guard count > 0 else { return [] }
        var out = [Int16](repeating: 0, count: count)
        bytes.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            out.withUnsafeMutableBufferPointer { dst in
                for i in 0..<count {
                    let lo = UInt16(raw[2 * i])
                    let hi = UInt16(raw[2 * i + 1])
                    dst[i] = Int16(bitPattern: lo | (hi << 8))
                }
            }
        }
        return out
    }

    public static func littleEndianBytes(_ samples: [Int16]) -> Data {
        var data = Data(count: samples.count * 2)
        data.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) in
            for (i, s) in samples.enumerated() {
                let u = UInt16(bitPattern: s)
                raw[2 * i] = UInt8(u & 0xFF)
                raw[2 * i + 1] = UInt8(u >> 8)
            }
        }
        return data
    }

    public static func base64(_ samples: [Int16]) -> String {
        littleEndianBytes(samples).base64EncodedString()
    }

    /// 解不开时返回 nil。
    public static func fromBase64(_ text: String) -> [Int16]? {
        guard let data = Data(base64Encoded: text, options: [.ignoreUnknownCharacters]) else { return nil }
        return int16(littleEndian: data)
    }
}
