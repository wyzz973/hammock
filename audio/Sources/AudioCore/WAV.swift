import Foundation

/// 文件设备读写的声音文件：WAV（PCM16、PCM24、PCM32、Float32，单声道或多声道）和裸 PCM16。
public enum WAV {
    public struct Audio: Equatable, Sendable {
        public var sampleRate: Int
        /// 单声道浮点采样（多声道时取各声道的平均）。
        public var samples: [Float]
    }

    public enum DecodeError: Error, Equatable, CustomStringConvertible {
        case notWAV
        case missingChunk(String)
        case unsupported(String)

        public var description: String {
            switch self {
            case .notWAV: "不是 WAV 文件"
            case .missingChunk(let c): "WAV 里缺 \(c) 块"
            case .unsupported(let why): "不支持的 WAV：\(why)"
            }
        }
    }

    /// 写 PCM16 单声道 WAV 的 44 字节文件头。
    public static func header(sampleRate: Int, dataBytes: Int, channels: Int = 1) -> Data {
        var d = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        let blockAlign = channels * 2
        d.append(contentsOf: Array("RIFF".utf8))
        u32(UInt32(clamping: 36 + dataBytes))
        d.append(contentsOf: Array("WAVE".utf8))
        d.append(contentsOf: Array("fmt ".utf8))
        u32(16)
        u16(1)
        u16(UInt16(channels))
        u32(UInt32(sampleRate))
        u32(UInt32(sampleRate * blockAlign))
        u16(UInt16(blockAlign))
        u16(16)
        d.append(contentsOf: Array("data".utf8))
        u32(UInt32(clamping: dataBytes))
        return d
    }

    public static func encode(_ samples: [Int16], sampleRate: Int) -> Data {
        var d = header(sampleRate: sampleRate, dataBytes: samples.count * 2)
        d.append(PCM.littleEndianBytes(samples))
        return d
    }

    public static func decode(_ data: Data) throws -> Audio {
        let bytes = [UInt8](data)
        guard bytes.count >= 12, String(decoding: bytes[0..<4], as: UTF8.self) == "RIFF",
              String(decoding: bytes[8..<12], as: UTF8.self) == "WAVE" else { throw DecodeError.notWAV }
        func u16(_ at: Int) -> Int { Int(bytes[at]) | Int(bytes[at + 1]) << 8 }
        func u32(_ at: Int) -> Int { u16(at) | u16(at + 2) << 16 }

        var format: (tag: Int, channels: Int, rate: Int, bits: Int)? = nil
        var dataRange: Range<Int>? = nil
        var offset = 12
        while offset + 8 <= bytes.count {
            let id = String(decoding: bytes[offset..<offset + 4], as: UTF8.self)
            let size = u32(offset + 4)
            let body = offset + 8
            let end = min(bytes.count, body + size)
            if id == "fmt " {
                guard size >= 16, body + 16 <= bytes.count else { throw DecodeError.unsupported("fmt 块太短") }
                var tag = u16(body)
                if tag == 0xFFFE, size >= 40, body + 26 <= bytes.count {
                    tag = u16(body + 24)   // WAVE_FORMAT_EXTENSIBLE：子格式 GUID 的前两个字节
                }
                format = (tag, u16(body + 2), u32(body + 4), u16(body + 14))
            } else if id == "data" {
                dataRange = body..<end   // 截断的文件：有多少用多少
            }
            offset = body + size + (size & 1)   // 块按偶数对齐
        }
        guard let fmt = format else { throw DecodeError.missingChunk("fmt") }
        guard let range = dataRange else { throw DecodeError.missingChunk("data") }
        guard fmt.channels >= 1, fmt.channels <= 8 else { throw DecodeError.unsupported("\(fmt.channels) 个声道") }
        guard fmt.rate >= 1000, fmt.rate <= 384_000 else { throw DecodeError.unsupported("采样率 \(fmt.rate)") }

        let bytesPerSample: Int
        let read: (Int) -> Float
        switch (fmt.tag, fmt.bits) {
        case (1, 16):
            bytesPerSample = 2
            read = { at in Float(Int16(bitPattern: UInt16(bytes[at]) | UInt16(bytes[at + 1]) << 8)) / 32768 }
        case (1, 24):
            bytesPerSample = 3
            read = { at in
                let v = Int32(bytes[at]) | Int32(bytes[at + 1]) << 8 | Int32(bytes[at + 2]) << 16
                return Float((v << 8) >> 8) / 8_388_608
            }
        case (1, 32):
            bytesPerSample = 4
            read = { at in Float(Int32(bitPattern: UInt32(u32(at)))) / 2_147_483_648 }
        case (3, 32):
            bytesPerSample = 4
            read = { at in Float(bitPattern: UInt32(u32(at))) }
        default:
            throw DecodeError.unsupported("格式 \(fmt.tag)、\(fmt.bits) 位")
        }
        let frameBytes = bytesPerSample * fmt.channels
        let frames = range.count / frameBytes
        var samples = [Float](repeating: 0, count: frames)
        for i in 0..<frames {
            var sum: Float = 0
            let base = range.lowerBound + i * frameBytes
            for c in 0..<fmt.channels { sum += read(base + c * bytesPerSample) }
            samples[i] = sum / Float(fmt.channels)
        }
        return Audio(sampleRate: fmt.rate, samples: samples)
    }

    /// 裸 PCM16 小端单声道。
    public static func decodeRaw(_ data: Data, sampleRate: Int) -> Audio {
        Audio(sampleRate: sampleRate, samples: PCM.floats(PCM.int16(littleEndian: data)))
    }
}

/// 边写边记长度的 PCM16 单声道 WAV。每次 finalize 都把文件头里的长度改对，进程意外结束时也只丢最后一段。
public final class WAVFileWriter {
    public let url: URL
    public let sampleRate: Int
    private let handle: FileHandle
    public private(set) var samplesWritten = 0

    public init(url: URL, sampleRate: Int) throws {
        self.url = url
        self.sampleRate = sampleRate
        FileManager.default.createFile(atPath: url.path, contents: WAV.header(sampleRate: sampleRate, dataBytes: 0))
        guard let h = FileHandle(forWritingAtPath: url.path) else {
            throw CocoaError(.fileWriteNoPermission, userInfo: [NSFilePathErrorKey: url.path])
        }
        handle = h
        handle.seekToEndOfFile()
    }

    public func write(_ samples: UnsafeBufferPointer<Float>) {
        guard !samples.isEmpty else { return }
        var bytes = [UInt8](repeating: 0, count: samples.count * 2)
        for (i, f) in samples.enumerated() {
            let u = UInt16(bitPattern: PCM.int16(f))
            bytes[2 * i] = UInt8(u & 0xFF)
            bytes[2 * i + 1] = UInt8(u >> 8)
        }
        handle.write(Data(bytes))
        samplesWritten += samples.count
    }

    /// 把文件头里的长度改成已经写了的长度。可以反复调用。
    public func finalize() {
        let end = handle.offsetInFile
        handle.seek(toFileOffset: 0)
        handle.write(WAV.header(sampleRate: sampleRate, dataBytes: samplesWritten * 2))
        handle.seek(toFileOffset: end)
        try? handle.synchronize()
    }

    public func close() {
        finalize()
        try? handle.close()
    }
}
